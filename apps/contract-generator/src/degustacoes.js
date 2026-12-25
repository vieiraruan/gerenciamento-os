'use strict';

/**
 * Degustações de buffet: cardápio provado, notas de cada pessoa, pratos escolhidos, ajustes a pedir e relatório em PDF.
 *
 * A equipe cria a degustação de um casal colando o cardápio do buffet (ou usando um cardápio já guardado). O casal e a
 * equipe avaliam ao mesmo tempo, cada um no próprio celular; tudo é salvo na hora.
 *
 * _DADOS DO SISTEMA/degustacoes/
 *   ├── <id>.json              uma degustação (cardápio, pessoas, notas, escolhas, ajustes)
 *   ├── fotos/<id>/<prato>.jpg foto de cada prato
 *   ├── cardapios/<nome>.json  cardápios guardados para reaproveitar
 *   └── apagadas/              degustações apagadas (nada some de vez)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { valorDe } = require('./financeiro');

const PASTA = 'degustacoes';
const REGRAS = ['ate', 'exato', 'livre', 'nao'];
const LIMITE_PRATOS = 300;
const LIMITE_PESSOAS = 12;
const LIMITE_FOTO = 8 * 1024 * 1024;

const novoId = (n = 6) => crypto.randomBytes(n).toString('hex');
const limpo = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, ' ').trim().toLowerCase();
const dir = (dados, ...p) => path.join(dados, PASTA, ...p);
const idValido = (id) => /^[a-f0-9]{12}$/.test(String(id || ''));
const pratosDe = (d) => d.categorias.flatMap((c) => c.pratos);

// ---------------------------------------------------------------------------
// Arquivos
// ---------------------------------------------------------------------------
function carregar(dados, id) {
  if (!idValido(id)) return null;
  try { return JSON.parse(fs.readFileSync(dir(dados, `${id}.json`), 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}
function gravar(dados, d) {
  fs.mkdirSync(dir(dados), { recursive: true });
  d.rev = (Number(d.rev) || 0) + 1;
  d.atualizado_em = new Date().toISOString();
  fs.writeFileSync(dir(dados, `${d.id}.json`), `${JSON.stringify(d, null, 2)}\n`);
  return d;
}
function listar(dados, arquivo = null) {
  let nomes = [];
  try { nomes = fs.readdirSync(dir(dados)).filter((f) => /^[a-f0-9]{12}\.json$/.test(f)); } catch { /* ainda não há */ }
  return nomes.map((f) => carregar(dados, f.slice(0, 12))).filter((d) => d && (!arquivo || d.arquivo === arquivo))
    .sort((a, b) => String(b.data).localeCompare(String(a.data)) || String(b.criado_em).localeCompare(String(a.criado_em)));
}
/** Sai da lista, mas o arquivo continua guardado em apagadas/. */
function apagar(dados, d) {
  fs.mkdirSync(dir(dados, 'apagadas'), { recursive: true });
  fs.renameSync(dir(dados, `${d.id}.json`), dir(dados, 'apagadas', `${d.id}.json`));
}

// ---------------------------------------------------------------------------
// Cardápio em texto ↔ categorias
// ---------------------------------------------------------------------------
const MARCADOR = /^\s*(?:[-–—•·*▪◦]|\d{1,2}[.)])\s+/;

/** "(Escolher até 03 opções)" → { regra: 'ate', n: 3 }; "(não entra na escolha)" → 'nao'; sem nada → 'livre'. */
function lerRegra(texto) {
  const t = norm(texto);
  if (/nao (entra|escolhe|faz parte|e para escolher)|sem escolha|so prova/.test(t)) return { regra: 'nao', n: 0 };
  const m = /(\d{1,2})/.exec(t);
  if (/escolh|opc|ate/.test(t) && m && Number(m[1]) > 0) return { regra: /\bate\b|maximo/.test(t) ? 'ate' : 'exato', n: Number(m[1]) };
  return { regra: 'livre', n: 0 };
}

/** Lê o cardápio colado: linha de categoria (com a regra entre parênteses) e os pratos embaixo. */
function lerCardapio(texto) {
  const linhas = String(texto || '').replace(/\r/g, '').split('\n').map((l) => l.replace(/_{2,}/g, ' ').trimEnd()).filter((l) => l.trim());
  const comMarcador = linhas.some((l) => MARCADOR.test(l));
  const ehTitulo = (l) => !MARCADOR.test(l) && (comMarcador || /\((?=[^)]*(escolh|op[cç]|entra|livre))[^)]*\)\s*:?\s*$/i.test(l) || /:\s*$/.test(l));
  const cats = [];
  for (const l of linhas) {
    if (ehTitulo(l)) {
      const m = /^(.*?)\s*\(([^()]*)\)\s*:?\s*$/.exec(l.trim());
      const regra = m ? lerRegra(m[2]) : { regra: 'livre', n: 0 };
      const conhecida = m && (regra.regra !== 'livre' || /livre/i.test(m[2]));
      const nome = limpo((conhecida ? m[1] : l).replace(/:\s*$/, ''), 80);
      if (nome) cats.push({ id: novoId(4), nome, ...regra, pratos: [] });
    } else {
      const nome = limpo(l.replace(MARCADOR, ''), 160);
      if (!nome) continue;
      if (!cats.length) cats.push({ id: novoId(4), nome: 'Pratos', regra: 'livre', n: 0, pratos: [] });
      cats[cats.length - 1].pratos.push({ id: novoId(4), nome });
    }
  }
  const out = cats.filter((c) => c.pratos.length);
  const total = out.reduce((n, c) => n + c.pratos.length, 0);
  if (!total) throw new Error('Não achei nenhum prato. Escreva a categoria em uma linha e um prato por linha, começando com "-".');
  if (total > LIMITE_PRATOS) throw new Error(`O cardápio passa de ${LIMITE_PRATOS} pratos.`);
  return out;
}
const textoRegra = (c) => ({ ate: ` (escolher até ${c.n})`, exato: ` (escolher ${c.n})`, nao: ' (não entra na escolha)', livre: '' }[c.regra] || '');
const paraTexto = (categorias) => categorias.map((c) => `${c.nome}${textoRegra(c)}\n${c.pratos.map((p) => `- ${p.nome}`).join('\n')}`).join('\n\n');

const temAvaliacao = (d, id) => Boolean(d.escolhas[id] || d.ajustes[id] || Object.keys(d.notas[id] || {}).length || d.fotos[id]);

/**
 * Troca o cardápio sem perder o que já foi avaliado: prato com o mesmo nome continua o mesmo; se a categoria tem a
 * mesma quantidade de pratos, o nome novo na mesma posição é tratado como correção do nome.
 * Devolve os pratos avaliados que sairiam (a tela pede o motivo antes de confirmar).
 */
function trocarCardapio(d, novas) {
  const antigos = pratosDe(d);
  const usados = new Set();
  const achar = (nome) => { const p = antigos.find((x) => !usados.has(x.id) && norm(x.nome) === norm(nome)); if (p) usados.add(p.id); return p; };
  for (const c of novas) {
    const velha = d.categorias.find((x) => norm(x.nome) === norm(c.nome));
    if (velha) c.id = velha.id;
    for (const p of c.pratos) { const a = achar(p.nome); if (a) { p.id = a.id; p.achado = true; } }
  }
  for (const c of novas) {
    const velha = d.categorias.find((x) => x.id === c.id);
    if (velha && velha.pratos.length === c.pratos.length) {
      c.pratos.forEach((p, i) => { const a = velha.pratos[i]; if (!p.achado && !usados.has(a.id)) { p.id = a.id; usados.add(a.id); } });
    }
    c.pratos.forEach((p) => { delete p.achado; });
  }
  const saem = antigos.filter((p) => !usados.has(p.id) && temAvaliacao(d, p.id));
  const aplicar = () => {
    const ficam = new Set(novas.flatMap((c) => c.pratos.map((p) => p.id)));
    for (const mapa of [d.notas, d.escolhas, d.ajustes, d.fotos]) for (const id of Object.keys(mapa)) if (!ficam.has(id)) delete mapa[id];
    d.categorias = novas;
  };
  return { saem, aplicar };
}

// cardápios guardados
const slug = (nome) => norm(nome).replace(/ /g, '-').slice(0, 60);
function cardapios(dados) {
  try {
    return fs.readdirSync(dir(dados, 'cardapios')).filter((f) => f.endsWith('.json'))
      .map((f) => { try { return JSON.parse(fs.readFileSync(dir(dados, 'cardapios', f), 'utf8')); } catch { return null; } })
      .filter((c) => c && c.nome && c.texto).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  } catch { return []; }
}
function guardarCardapio(dados, nome, categorias) {
  const s = slug(nome); if (!s) return;
  fs.mkdirSync(dir(dados, 'cardapios'), { recursive: true });
  fs.writeFileSync(dir(dados, 'cardapios', `${s}.json`), `${JSON.stringify({ nome: limpo(nome, 100), texto: paraTexto(categorias), atualizado_em: new Date().toISOString() }, null, 2)}\n`);
}

// ---------------------------------------------------------------------------
// Criar e avaliar
// ---------------------------------------------------------------------------
function dataValida(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''));
  const d = m && new Date(+m[1], +m[2] - 1, +m[3]);
  if (!d || d.getMonth() !== +m[2] - 1) throw new Error('Informe a data da degustação.');
  return m[0];
}
/** Nome, data e, para a comparação dos buffets, o valor por convidado e o que está incluído (opcionais). */
function dadosBasicos({ buffet, data, valor_pessoa, inclui }) {
  const b = limpo(buffet, 100);
  if (!b) throw new Error('Informe o nome do buffet.');
  const out = { buffet: b, data: dataValida(data) };
  if (valor_pessoa !== undefined) {
    const vazio = !String(valor_pessoa ?? '').trim(); const v = vazio ? null : valorDe(valor_pessoa);
    if (!vazio && !(v > 0 && v < 100000)) throw new Error('Valor por convidado: escreva só o número, como 230,00.');
    out.valor_pessoa = v;
  }
  if (inclui !== undefined) out.inclui = limpo(inclui, 400);
  return out;
}
function criar({ arquivo, buffet, data, valor_pessoa, inclui, texto, nomes = [], autor = '' }) {
  return {
    versao: 1, id: novoId(), arquivo, ...dadosBasicos({ buffet, data, valor_pessoa, inclui }), situacao: 'aberta', categorias: lerCardapio(texto),
    pessoas: nomes.filter(Boolean).slice(0, 2).map((nome) => ({ id: novoId(4), nome: limpo(nome, 40) })),
    notas: {}, escolhas: {}, ajustes: {}, fotos: {}, relatorio: null, criado_por: autor, criado_em: new Date().toISOString(), rev: 0,
  };
}
function acharPrato(d, id) {
  for (const c of d.categorias) { const p = c.pratos.find((x) => x.id === String(id || '')); if (p) return { prato: p, categoria: c }; }
  throw new Error('Prato não encontrado. Atualize a página.');
}
function avaliar(d, pratoId, pessoaId, { n, obs }) {
  const { prato } = acharPrato(d, pratoId);
  if (!d.pessoas.some((p) => p.id === pessoaId)) throw new Error('Pessoa não encontrada. Atualize a página.');
  const atual = { ...((d.notas[prato.id] || {})[pessoaId] || {}) };
  if (n !== undefined) { const v = Number(n); if (!Number.isInteger(v) || v < 0 || v > 5) throw new Error('A nota vai de 1 a 5.'); if (v) atual.n = v; else delete atual.n; }
  if (obs !== undefined) { const o = limpo(obs, 400); if (o) atual.obs = o; else delete atual.obs; }
  d.notas[prato.id] = d.notas[prato.id] || {};
  if (atual.n || atual.obs) d.notas[prato.id][pessoaId] = atual; else delete d.notas[prato.id][pessoaId];
}
function escolher(d, pratoId, valor) {
  const { prato, categoria } = acharPrato(d, pratoId);
  if (categoria.regra === 'nao') throw new Error('Os pratos desta categoria não entram na escolha.');
  if (['sim', 'nao'].includes(valor)) d.escolhas[prato.id] = valor; else delete d.escolhas[prato.id];
  return prato;
}
function ajustar(d, pratoId, texto) {
  const { prato } = acharPrato(d, pratoId);
  const t = limpo(texto, 300);
  if (t) d.ajustes[prato.id] = t; else delete d.ajustes[prato.id];
}
function salvarPessoa(d, { id, nome }) {
  const n = limpo(nome, 40);
  if (!n) throw new Error('Escreva o nome.');
  if (d.pessoas.some((p) => p.id !== id && norm(p.nome) === norm(n))) throw new Error('Já existe alguém com esse nome.');
  if (id) { const p = d.pessoas.find((x) => x.id === id); if (!p) throw new Error('Pessoa não encontrada. Atualize a página.'); p.nome = n; return p; }
  if (d.pessoas.length >= LIMITE_PESSOAS) throw new Error(`São no máximo ${LIMITE_PESSOAS} pessoas.`);
  const p = { id: novoId(4), nome: n }; d.pessoas.push(p); return p;
}
const pessoaAvaliou = (d, id) => Object.values(d.notas).some((x) => x[id]);
function tirarPessoa(d, id) {
  const p = d.pessoas.find((x) => x.id === id);
  if (!p) throw new Error('Pessoa não encontrada. Atualize a página.');
  d.pessoas = d.pessoas.filter((x) => x.id !== id);
  for (const x of Object.values(d.notas)) delete x[id];
  return p;
}

// fotos dos pratos (a tela já manda em JPEG, reduzida)
const arqFoto = (dados, d, pratoId) => dir(dados, 'fotos', d.id, `${acharPrato(d, pratoId).prato.id}.jpg`);
function salvarFoto(dados, d, pratoId, conteudo) {
  if (!conteudo || conteudo.length < 4 || conteudo[0] !== 0xff || conteudo[1] !== 0xd8 || conteudo[2] !== 0xff) throw new Error('A foto precisa ser JPEG.');
  if (conteudo.length > LIMITE_FOTO) throw new Error('A foto passa de 8 MB.');
  const arq = arqFoto(dados, d, pratoId);
  fs.mkdirSync(path.dirname(arq), { recursive: true });
  fs.writeFileSync(arq, conteudo);
  d.fotos[pratoId] = Date.now();
}

// ---------------------------------------------------------------------------
// Resultado
// ---------------------------------------------------------------------------
function media(d, pratoId) {
  const ns = d.pessoas.map((p) => ((d.notas[pratoId] || {})[p.id] || {}).n).filter(Boolean);
  return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : 0;
}
/** Cardápio com média, escolhidos por categoria, preferido (onde não há escolha) e o que vale conferir antes de fechar. */
function resultado(d) {
  const atencao = [];
  const categorias = d.categorias.map((c) => {
    const pratos = c.pratos.map((p) => ({
      id: p.id, nome: p.nome, media: Math.round(media(d, p.id) * 10) / 10, escolha: d.escolhas[p.id] || '', ajuste: d.ajustes[p.id] || '', foto: d.fotos[p.id] || 0,
      notas: d.pessoas.map((q) => ({ pessoa: q.id, nome: q.nome, ...((d.notas[p.id] || {})[q.id] || {}) })).filter((x) => x.n || x.obs),
    }));
    const escolhidos = pratos.filter((p) => p.escolha === 'sim');
    let preferido = '';
    if (c.regra === 'nao') {
      const o = pratos.slice().sort((a, b) => b.media - a.media);
      if (o[0].media && (!o[1] || o[0].media > o[1].media)) preferido = o[0].id;
    } else {
      if (c.regra === 'exato' && escolhidos.length < c.n) atencao.push({ tipo: 'faltam', categoria: c.nome, n: c.n - escolhidos.length });
      if (c.regra === 'ate' && !escolhidos.length) atencao.push({ tipo: 'nenhum', categoria: c.nome });
      if (c.regra !== 'livre' && escolhidos.length > c.n) atencao.push({ tipo: 'passou', categoria: c.nome, n: escolhidos.length - c.n });
      for (const p of escolhidos) {
        const baixo = p.notas.filter((x) => x.n && x.n <= 2);
        if (baixo.length) atencao.push({ tipo: 'nota_baixa', prato: p.nome, quem: baixo.map((x) => x.nome).join(', ') });
        const melhor = pratos.filter((x) => x.escolha !== 'sim' && x.media > p.media).sort((a, b) => b.media - a.media)[0];
        if (p.media && melhor) atencao.push({ tipo: 'melhor_fora', prato: p.nome, outro: melhor.nome });
      }
    }
    return { id: c.id, nome: c.nome, regra: c.regra, n: c.n, escolhidos: escolhidos.length, preferido, pratos };
  });
  const todos = categorias.flatMap((c) => c.pratos);
  return { categorias, atencao, total: todos.length, avaliados: todos.filter((p) => p.media).length, escolhidos: todos.filter((p) => p.escolha === 'sim').length };
}

/** O que entra na comparação dos buffets: médias (todos os pratos, só os escolhidos e por categoria), escolhidos, ajustes e valor. */
function comparativo(d) {
  const r = resultado(d);
  const med = (L) => { const ns = L.map((p) => media(d, p.id)).filter(Boolean); return ns.length ? Math.round((ns.reduce((a, b) => a + b, 0) / ns.length) * 10) / 10 : 0; };
  const todos = r.categorias.flatMap((c) => c.pratos); const sim = todos.filter((p) => p.escolha === 'sim');
  return {
    total: r.total, avaliados: r.avaliados, escolhidos: r.escolhidos, media: med(todos), media_escolhidos: med(sim),
    categorias: r.categorias.map((c) => ({ chave: norm(c.nome), nome: c.nome, media: med(c.pratos) })),
    pratos_escolhidos: sim.map((p) => p.nome), ajustes: todos.filter((p) => p.ajuste).map((p) => ({ prato: p.nome, texto: p.ajuste })),
    valor_pessoa: d.valor_pessoa || null, inclui: d.inclui || '',
  };
}

// ---------------------------------------------------------------------------
// Relatório em PDF
// ---------------------------------------------------------------------------
const TERRA = '#824634'; const TINTA = '#2b2220'; const SUAVE = '#6f625d'; const LINHA = '#eadcd4';
const dBr = (iso) => String(iso || '').split('-').reverse().join('/');
const f1 = (n) => n.toFixed(1).replace('.', ',').replace(',0', '');
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
function textoAtencao(a) {
  switch (a.tipo) {
    case 'faltam': return `${a.categoria}: falta escolher ${plural(a.n, 'prato', 'pratos')}.`;
    case 'nenhum': return `${a.categoria}: nenhum prato escolhido.`;
    case 'passou': return `${a.categoria}: ${plural(a.n, 'prato', 'pratos')} acima do limite do cardápio.`;
    case 'nota_baixa': return `${a.prato}: foi escolhido, mas teve nota baixa de ${a.quem}.`;
    case 'melhor_fora': return `${a.prato}: foi escolhido, mas ${a.outro} teve nota maior e ficou de fora.`;
    default: return '';
  }
}
const rotuloRegra = (c) => ({ ate: `Escolher até ${c.n}`, exato: `Escolher ${c.n}`, livre: 'Sem limite de escolha', nao: 'Não entra na escolha' }[c.regra]);

function gerarPdf(dados, d, { nomes = '', numero = '', agora = new Date() } = {}) {
  const PDFDocument = require('pdfkit');
  const r = resultado(d);
  return new Promise((ok, erro) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 46, bottom: 46, left: 50, right: 50 }, bufferPages: true, info: { Title: `Relatório da degustação - ${nomes}`, Author: 'Tayná Alves Assessoria' } });
    const partes = []; doc.on('data', (c) => partes.push(c)); doc.on('end', () => ok(Buffer.concat(partes))); doc.on('error', erro);
    const X = 50; const W = doc.page.width - 100; const FIM = doc.page.height - 56;
    const cabe = (h) => { if (doc.y + h > FIM) { doc.addPage(); doc.y = 46; } };
    const titulo = (t, dir2 = '', reserva = 60) => {
      cabe(30 + reserva); doc.y += 14; const y = doc.y;
      if (dir2) doc.font('Helvetica').fontSize(9.5).fillColor(SUAVE).text(dir2, X, y + 5, { width: W, align: 'right' });
      doc.font('Helvetica-Bold').fontSize(14).fillColor(TERRA).text(t, X, y, { width: dir2 ? W - 130 : W });
      doc.moveTo(X, doc.y + 4).lineTo(X + W, doc.y + 4).lineWidth(1.2).strokeColor(TERRA).stroke(); doc.y += 11;
    };
    const item = (txt, x = X, w = W) => {
      const h = doc.font('Helvetica').fontSize(10.5).heightOfString(txt, { width: w - 12 }); cabe(h + 4); const y = doc.y;
      doc.circle(x + 3, y + 5.5, 1.6).fill(TERRA); doc.fillColor(TINTA).text(txt, x + 12, y, { width: w - 12 }); doc.y += 3;
    };

    doc.font('Helvetica-Bold').fontSize(23).fillColor(TERRA).text('Relatório da degustação', X, 46);
    doc.moveDown(0.25).font('Helvetica').fontSize(10.5).fillColor(SUAVE).text([nomes, numero, d.buffet, dBr(d.data)].filter(Boolean).join('  ·  '), { width: W });
    doc.text('Tayná Alves Assessoria e Produção');
    doc.moveDown(0.8).fontSize(12).fillColor(TINTA).text(`${plural(r.avaliados, 'prato avaliado', 'pratos avaliados')} de ${r.total} e ${plural(r.escolhidos, 'escolhido', 'escolhidos')}.`, { width: W });

    titulo('Pratos escolhidos');
    for (const c of r.categorias) {
      const L = c.pratos.filter((p) => p.escolha === 'sim');
      cabe(34); doc.font('Helvetica-Bold').fontSize(10.5).fillColor(TINTA).text(c.nome, X, doc.y, { width: W }); doc.y += 3;
      if (L.length) L.forEach((p) => item(p.nome));
      else {
        const pref = c.pratos.find((p) => p.id === c.preferido);
        doc.font('Helvetica').fontSize(10.5).fillColor(SUAVE).text(c.regra === 'nao' ? `Não entra na escolha.${pref ? ` Preferido: ${pref.nome}.` : ''}` : 'A definir.', X + 12, doc.y, { width: W - 12 });
      }
      doc.y += 5;
    }
    if (r.atencao.length) { titulo('O que vale confirmar', '', 20); r.atencao.forEach((a) => item(textoAtencao(a))); }
    const aj = r.categorias.flatMap((c) => c.pratos).filter((p) => p.ajuste);
    if (aj.length) { titulo('Ajustes a combinar com o buffet', '', 20); aj.forEach((p) => item(`${p.nome}: ${p.ajuste}`)); }

    doc.addPage(); doc.y = 34;
    const FW = 92; const FH = 69; const DW = 84;
    for (const c of r.categorias) {
      titulo(c.nome, rotuloRegra(c), 80);
      const pratos = c.pratos.slice().sort((a, b) => (b.escolha === 'sim') - (a.escolha === 'sim') || b.media - a.media);
      for (const p of pratos) {
        let foto = null;
        if (p.foto) { try { foto = doc.openImage(arqFoto(dados, d, p.id)); } catch { /* foto fora do ar: segue sem ela */ } }
        const x = foto ? X + FW + 14 : X; const w = X + W - DW - 12 - x;
        const linhas = p.notas.map((q) => `${q.nome}: ${q.n ? `nota ${q.n}` : 'sem nota'}${q.obs ? `. ${q.obs}` : ''}`);
        if (p.ajuste) linhas.push(`Pedir ao buffet: ${p.ajuste}`);
        doc.font('Helvetica-Bold').fontSize(11); const hn = doc.heightOfString(p.nome, { width: w });
        doc.font('Helvetica').fontSize(9.5); const hl = linhas.reduce((s, l) => s + doc.heightOfString(l, { width: w }) + 2, 0);
        const h = Math.max(foto ? FH : 0, hn + 3 + hl, 32);
        if (doc.y + h + 14 > FIM) { doc.addPage(); doc.y = 46; }
        const y = doc.y;
        if (foto) { doc.save().roundedRect(X, y, FW, FH, 4).clip(); doc.image(foto, X, y, { cover: [FW, FH], align: 'center', valign: 'center' }); doc.restore(); }
        doc.font('Helvetica-Bold').fontSize(11).fillColor(TINTA).text(p.nome, x, y, { width: w }); doc.y += 3;
        doc.font('Helvetica').fontSize(9.5).fillColor(SUAVE); linhas.forEach((l) => { doc.text(l, x, doc.y, { width: w }); doc.y += 2; });
        const sit = p.escolha === 'sim' ? ['Escolhido', '#2f7a4f'] : p.id === c.preferido ? ['Preferido', '#2f7a4f'] : c.regra === 'nao' ? ['', SUAVE]
          : p.escolha === 'nao' ? ['Recusado', SUAVE] : ['Não escolhido', SUAVE];
        doc.font('Helvetica-Bold').fontSize(16).fillColor(TERRA).text(p.media ? f1(p.media) : '–', X + W - DW, y, { width: DW, align: 'right' });
        doc.fontSize(9.5).fillColor(sit[1]).text(sit[0], X + W - DW, y + 19, { width: DW, align: 'right' });
        doc.moveTo(X, y + h + 6).lineTo(X + W, y + h + 6).lineWidth(0.6).strokeColor(LINHA).stroke();
        doc.y = y + h + 13;
      }
    }
    const pag = doc.bufferedPageRange();
    const quando = agora.toLocaleString('pt-BR', { timeZone: 'America/Recife', dateStyle: 'short', timeStyle: 'short' });
    for (let i = 0; i < pag.count; i++) {
      doc.switchToPage(i); doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(8.5).fillColor(SUAVE).text(`Notas de 1 a 5 lidas em ${quando}  ·  página ${i + 1} de ${pag.count}`, X, doc.page.height - 34, { width: W, align: 'center', lineBreak: false });
    }
    doc.end();
  });
}

module.exports = {
  REGRAS, LIMITE_FOTO, carregar, gravar, listar, apagar, lerCardapio, paraTexto, trocarCardapio, cardapios, guardarCardapio, dadosBasicos, criar, acharPrato,
  avaliar, escolher, ajustar, salvarPessoa, pessoaAvaliou, tirarPessoa, arqFoto, salvarFoto, resultado, comparativo, textoAtencao, gerarPdf,
};
