'use strict';

/**
 * Lista de convidados do casal (área do casal › Convidados).
 *
 * Campos inspirados na aba "Lista de Convidados" da planilha de assessoria: nome, de quem é o convidado (lado),
 * grupo, adulto/criança, gênero, confirmação, padrinho/madrinha, essencial, mora fora, convite, numeração do pé
 * (chinelos), mesa, telefone e observação.
 *
 * Fica em _DADOS DO SISTEMA/convidados/<contrato>.json — separado do evento (checklist) para que um salvamento
 * da equipe na tela do checklist nunca apague mudanças que o casal fez na lista ao mesmo tempo.
 *
 * O casal mexe na lista até o fim da antevéspera; a partir da véspera ela fecha para o casal (a equipe continua
 * podendo mexer) e o Lotus gera a lista final na pasta do casal (src/automaticos.js).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { criarXlsx } = require('./xlsx');

const LIMITE = 1500;
const DIAS_FECHA = 1; // fecha para o casal N dias antes (1 = na véspera)

const OPCOES = {
  lado: ['1', '2', 'ambos'],
  grupo: ['familia', 'amigos', 'trabalho', 'outros'],
  categoria: ['adulto', 'crianca', 'bebe'],
  genero: ['f', 'm'],
  confirmacao: ['aguardando', 'sim', 'nao'],
  convite: ['impresso', 'digital'],
};
const ROTULO = {
  grupo: { familia: 'Família', amigos: 'Amigos', trabalho: 'Trabalho', outros: 'Outros' },
  categoria: { adulto: 'Adulto', crianca: 'Criança', bebe: 'Bebê (0 a 3)' },
  genero: { f: 'Feminino', m: 'Masculino' },
  confirmacao: { aguardando: 'Aguardando', sim: 'Confirmado', nao: 'Não vai' },
  convite: { impresso: 'Impresso', digital: 'Digital' },
};
const BOOLS = ['padrinho', 'essencial', 'mora_fora'];
const TEXTOS = { nome: 120, numeracao_pe: 12, mesa: 30, telefone: 30, observacao: 300 };

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const novoId = () => crypto.randomBytes(6).toString('hex');

/** Os dois do casal, pelo nome do evento ("Juliana e Pedro" → ["Juliana", "Pedro"]). */
function ladosDoCasal(nomesEvento) {
  const partes = String(nomesEvento || '').split(/\s+(?:e|&|and|y|et|und)\s+/i).map((s) => s.trim()).filter(Boolean);
  if (partes.length === 2) return partes.map((p) => p.split(/\s+/)[0]);
  return ['Noiva(o) 1', 'Noiva(o) 2'];
}

function arquivoDe(dirDados, contratoArquivo) {
  return path.join(dirDados, 'convidados', String(contratoArquivo).replace(/\.txt$/i, '.json'));
}

function carregar(dirDados, contratoArquivo) {
  try {
    const d = JSON.parse(fs.readFileSync(arquivoDe(dirDados, contratoArquivo), 'utf8').replace(/^\uFEFF/, ''));
    return { convidados: Array.isArray(d.convidados) ? d.convidados : [], atualizado_em: d.atualizado_em || null };
  } catch { return { convidados: [], atualizado_em: null }; }
}

function gravar(dirDados, contratoArquivo, lista) {
  const arq = arquivoDe(dirDados, contratoArquivo);
  fs.mkdirSync(path.dirname(arq), { recursive: true });
  const d = { versao: 1, convidados: lista, atualizado_em: new Date().toISOString() };
  fs.writeFileSync(arq, `${JSON.stringify(d, null, 2)}\n`);
  return d;
}

const simNao = (v) => (typeof v === 'boolean' ? v : /^(true|verdadeiro|sim|s|x|✓|✔|1|yes|ja|oui|si|sí)$/i.test(String(v || '').trim()));

/** Limpa e valida um convidado vindo da tela. */
function normalizar(c = {}, anterior = {}) {
  const out = { ...anterior };
  for (const [k, max] of Object.entries(TEXTOS)) if (c[k] !== undefined) out[k] = String(c[k] || '').replace(/\s+/g, ' ').trim().slice(0, max);
  for (const [k, ops] of Object.entries(OPCOES)) if (c[k] !== undefined) out[k] = ops.includes(String(c[k])) ? String(c[k]) : '';
  for (const k of BOOLS) if (c[k] !== undefined) out[k] = simNao(c[k]);
  if (!out.confirmacao) out.confirmacao = 'aguardando';
  if (!out.categoria) out.categoria = 'adulto';
  return out;
}

/** Período em que o casal pode mexer: até o fim do dia anterior ao fechamento. */
function prazo(dataEvento, hoje = new Date()) {
  if (!dataEvento) return { fecha_em: null, aberta: true };
  const fecha = new Date(dataEvento.getFullYear(), dataEvento.getMonth(), dataEvento.getDate() - DIAS_FECHA);
  const h = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const ultimo = new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate() - 1);
  return { fecha_em: iso(fecha), ultimo_dia: iso(ultimo), aberta: h < fecha };
}

/** Totais para a tela, o checklist e o painel do dia. */
function resumo(lista, limiteContrato = 0) {
  const vem = lista.filter((c) => c.confirmacao !== 'nao');
  const conf = lista.filter((c) => c.confirmacao === 'sim');
  const conta = (l, f) => l.filter(f).length;
  const limite = parseInt(String(limiteContrato || '').replace(/\D/g, ''), 10) || 0;
  return {
    total: lista.length,
    convidados: vem.length,
    confirmados: conf.length,
    aguardando: conta(lista, (c) => c.confirmacao === 'aguardando'),
    nao_vao: conta(lista, (c) => c.confirmacao === 'nao'),
    adultos: conta(vem, (c) => c.categoria === 'adulto'),
    criancas: conta(vem, (c) => c.categoria === 'crianca'),
    bebes: conta(vem, (c) => c.categoria === 'bebe'),
    confirmados_adultos: conta(conf, (c) => c.categoria === 'adulto'),
    confirmados_criancas: conta(conf, (c) => c.categoria !== 'adulto'),
    lado1: conta(vem, (c) => c.lado === '1'), lado2: conta(vem, (c) => c.lado === '2'), ambos: conta(vem, (c) => c.lado === 'ambos'),
    padrinhos: conta(vem, (c) => c.padrinho),
    essenciais: conta(vem, (c) => c.essencial),
    mora_fora: conta(vem, (c) => c.mora_fora),
    limite_contrato: limite,
    acima_do_contrato: limite ? Math.max(0, vem.length - limite) : 0,
  };
}

// ---------------------------------------------------------------------------
// Colar da planilha (Google Planilhas / Excel): linhas separadas por tab, com a linha de títulos
// ---------------------------------------------------------------------------
const CABECALHOS = [
  ['nome', /^(nome|convidado|convidados|nome completo|name)$/],
  ['genero', /^(genero|sexo)$/],
  ['categoria', /^(categoria|faixa|faixa etaria|idade|adulto crianca)$/],
  ['grupo', /^(grupo|tipo|relacao)$/],
  ['lado', /^(lista|lado|convidado de|de quem|noiva noivo)$/],
  ['confirmacao', /^(confirmado|confirmados|confirmacao|presenca|rsvp)$/],
  ['padrinho', /^(padrinho|padrinhos|madrinha|madrinhas|padrinhos madrinhas)$/],
  ['numeracao_pe', /^(numeracao pe|numeracao|numero pe|calcado|pe)$/],
  ['mora_fora', /^(mora fora|de fora|fora)$/],
  ['convite', /^(convite|convites)$/],
  ['essencial', /^(essencial|essenciais|prioridade)$/],
  ['mesa', /^(mesa)$/],
  ['telefone', /^(telefone|celular|whatsapp|contato)$/],
  ['observacao', /^(observacao|observacoes|obs|restricao|restricao alimentar)$/],
];
const chaveCab = (s) => norm(s).replace(/[?:.!/()-]/g, ' ').replace(/\s+/g, ' ').trim();

function valorImportado(campo, v, lados) {
  const t = norm(v);
  if (!t) return undefined;
  switch (campo) {
    case 'genero': return /^f/.test(t) ? 'f' : /^m/.test(t) ? 'm' : '';
    case 'categoria': return /crian|kid|child|infant/.test(t) ? 'crianca' : /beb|baby/.test(t) ? 'bebe' : 'adulto';
    case 'grupo': return /famil/.test(t) ? 'familia' : /amig|friend/.test(t) ? 'amigos' : /trab|work|colega/.test(t) ? 'trabalho' : 'outros';
    case 'lado': {
      const [a, b] = lados.map(norm);
      if (/ambos|os dois|casal|both/.test(t)) return 'ambos';
      if (a && t.startsWith(a)) return '1';
      if (b && t.startsWith(b)) return '2';
      return /^noiva/.test(t) ? '1' : /^noivo/.test(t) ? '2' : '';
    }
    case 'confirmacao': return /^(nao|no|false|falso)$/.test(t) || /nao vai|nao vem/.test(t) ? (/^(false|falso)$/.test(t) ? 'aguardando' : 'nao')
      : simNao(t) || /confirm/.test(t) ? 'sim' : 'aguardando';
    case 'convite': return /digital|online|whats|e-?mail/.test(t) ? 'digital' : /^(false|falso|nao|0)$/.test(t) ? '' : 'impresso';
    case 'numeracao_pe': return /^(false|falso)$/.test(t) ? '' : String(v).trim();
    case 'padrinho': case 'mora_fora': case 'essencial': return simNao(t);
    default: return String(v).trim();
  }
}

/** Lê o texto colado e devolve os convidados reconhecidos (sem gravar). */
function lerColado(texto, lados) {
  const linhas = String(texto || '').replace(/\r/g, '').split('\n').filter((l) => l.trim());
  if (!linhas.length) return { convidados: [], colunas: [] };
  const sep = linhas[0].includes('\t') ? '\t' : linhas[0].includes(';') ? ';' : '\t';
  const cab = linhas[0].split(sep).map(chaveCab);
  const mapa = cab.map((c) => (CABECALHOS.find(([, re]) => re.test(c)) || [null])[0]);
  let inicio = 1;
  if (!mapa.includes('nome')) {
    // sem títulos: uma coluna só = nomes
    if (linhas.every((l) => !l.includes(sep) || l.split(sep).filter((x) => x.trim()).length <= 1)) {
      return { convidados: linhas.map((l) => normalizar({ nome: l.split(sep).find((x) => x.trim()) || '' })).filter((c) => c.nome), colunas: ['nome'] };
    }
    throw new Error('Não achei a coluna "Nome". Copie junto a linha de títulos da planilha (Nome, Gênero, Categoria…).');
  }
  const convidados = [];
  for (const l of linhas.slice(inicio)) {
    const cel = l.split(sep);
    const c = {};
    mapa.forEach((campo, i) => { if (campo && c[campo] === undefined) { const v = valorImportado(campo, cel[i], lados); if (v !== undefined) c[campo] = v; } });
    if (!String(c.nome || '').trim()) continue;
    convidados.push(normalizar(c));
  }
  return { convidados, colunas: [...new Set(mapa.filter(Boolean))] };
}

/** Junta os importados com a lista atual: nome que já estava na lista atualiza (só o que veio preenchido), nome novo entra. */
function juntar(lista, novos, autor) {
  const porNome = new Map(lista.map((c) => [norm(c.nome), c]));
  let incluidos = 0; let atualizados = 0;
  const agora = new Date().toISOString();
  for (const n of novos) {
    const atual = porNome.get(norm(n.nome));
    if (atual) {
      const antes = JSON.stringify(atual);
      for (const [k, v] of Object.entries(n)) if (v !== '' && v !== undefined && !(v === false && atual[k])) atual[k] = v;
      if (JSON.stringify(atual) !== antes) { atual.atualizado_em = agora; atualizados++; }
    } else {
      if (lista.length >= LIMITE) throw new Error(`A lista chegou ao limite de ${LIMITE} convidados.`);
      const c = { id: novoId(), ...n, criado_por: autor, criado_em: agora };
      lista.push(c); incluidos++; // nomes repetidos no mesmo texto colado são pessoas diferentes
    }
  }
  return { incluidos, atualizados };
}

const ordenar = (lista) => lista.slice().sort((a, b) => norm(a.nome).localeCompare(norm(b.nome)));

// ---------------------------------------------------------------------------
// Planilha (.xlsx) para baixar e para a pasta do casal
// ---------------------------------------------------------------------------
function planilha(lista, { nomes = '', data = '', lados = ['', ''], titulo = 'LISTA DE CONVIDADOS', limite = 0 } = {}) {
  const r = resumo(lista, limite);
  const lado = (c) => (c.lado === '1' ? lados[0] : c.lado === '2' ? lados[1] : c.lado === 'ambos' ? 'Os dois' : '');
  const sim = (b) => (b ? 'Sim' : '');
  const estilos = {
    titulo: { negrito: true, tamanho: 16, cor: '824634' },
    sub: { cor: '6F625D' },
    cab: { negrito: true, cor: 'FFFFFF', fundo: '824634', alinhar: 'center', quebrar: true, borda: 'thin' },
    cel: { borda: 'thin', quebrar: true, vertical: 'center' },
    num: { borda: 'thin', alinhar: 'center', vertical: 'center' },
    ok: { borda: 'thin', alinhar: 'center', cor: '2F7A4F', negrito: true },
    nao: { borda: 'thin', alinhar: 'center', cor: '9A9A9A' },
    agu: { borda: 'thin', alinhar: 'center', cor: '9A6400' },
    rot: { negrito: true, cor: '6F625D' },
    val: { negrito: true, cor: '824634' },
  };
  const COLS = ['Nº', 'Nome', 'Confirmação', 'De quem', 'Grupo', 'Categoria', 'Gênero', 'Padrinho/ madrinha', 'Essencial', 'Mora fora', 'Convite', 'Nº do pé', 'Mesa', 'Telefone', 'Observação', 'Chegou'];
  const L = 'ABCDEFGHIJKLMNOP'.split('');
  const linhas = [
    { n: 1, altura: 24, celulas: { A: { v: titulo, s: 'titulo' } } },
    { n: 2, celulas: { A: { v: [nomes, data].filter(Boolean).join(' · '), s: 'sub' } } },
    { n: 3, celulas: { A: { v: `Convidados: ${r.convidados}  ·  Confirmados: ${r.confirmados}  ·  Aguardando: ${r.aguardando}  ·  Não vão: ${r.nao_vao}  ·  Adultos: ${r.adultos}  ·  Crianças: ${r.criancas + r.bebes}${r.limite_contrato ? `  ·  Contrato: até ${r.limite_contrato}` : ''}`, s: 'rot' } } },
    { n: 5, altura: 30, celulas: Object.fromEntries(COLS.map((c, i) => [L[i], { v: c, s: 'cab' }])) },
  ];
  ordenar(lista).forEach((c, i) => {
    const st = c.confirmacao === 'sim' ? 'ok' : c.confirmacao === 'nao' ? 'nao' : 'agu';
    const vals = [i + 1, c.nome, ROTULO.confirmacao[c.confirmacao] || '', lado(c), ROTULO.grupo[c.grupo] || '', ROTULO.categoria[c.categoria] || '',
      ROTULO.genero[c.genero] || '', sim(c.padrinho), sim(c.essencial), sim(c.mora_fora), ROTULO.convite[c.convite] || '', c.numeracao_pe || '',
      c.mesa || '', c.telefone || '', c.observacao || '', ''];
    linhas.push({ n: 6 + i, celulas: Object.fromEntries(vals.map((v, k) => [L[k], { v, s: k === 2 ? st : k === 0 || (k >= 7 && k <= 12) ? 'num' : 'cel' }])) });
  });
  return criarXlsx({
    estilos,
    abas: [{
      nome: 'CONVIDADOS',
      colunas: { A: 5, B: 34, C: 13, D: 12, E: 11, F: 11, G: 11, H: 11, I: 10, J: 10, K: 10, L: 8, M: 8, N: 16, O: 34, P: 8 },
      congelar: 6,
      linhas,
    }],
  });
}

/** Convidados para o painel do dia (HTML) e o checklist: quem vem, em ordem alfabética. */
function paraPainel(lista, lados) {
  const lado = (c) => (c.lado === '1' ? lados[0] : c.lado === '2' ? lados[1] : c.lado === 'ambos' ? 'Os dois' : '');
  return ordenar(lista.filter((c) => c.confirmacao !== 'nao')).map((c) => ({
    id: c.id, nome: c.nome, confirmado: c.confirmacao === 'sim', mesa: c.mesa || '', lado: lado(c),
    detalhes: [c.categoria !== 'adulto' ? ROTULO.categoria[c.categoria] : '', c.padrinho ? 'Padrinho/madrinha' : '', c.essencial ? 'Essencial' : '',
      c.mora_fora ? 'Mora fora' : '', c.observacao || ''].filter(Boolean).join(' · '),
  }));
}

module.exports = {
  LIMITE, DIAS_FECHA, OPCOES, ROTULO, ladosDoCasal, arquivoDe, carregar, gravar, normalizar, prazo, resumo, lerColado, juntar, ordenar,
  planilha, paraPainel, novoId,
};
