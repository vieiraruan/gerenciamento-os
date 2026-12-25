#!/usr/bin/env node
/**
 * Degustações de buffet: cardápio colado, notas de várias pessoas, escolhas com limite, ajustes, fotos, relatório e permissões.
 *   node scripts/testar-degustacoes.js
 * Dados fictícios.
 */
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { assinar } = require('../src/auth');
const deg = require('../src/degustacoes');

let n = 0; const ok = (m) => { n++; console.log(`  ✓ ${m}`); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lotus-degustacoes-'));
const dados = path.join(tmp, 'dados'); const saida = path.join(tmp, 'saida');
fs.mkdirSync(path.join(dados, 'clientes'), { recursive: true });
fs.writeFileSync(path.join(dados, 'empresa.json'), JSON.stringify({ razao_social: 'Tayná Alves Assessoria e Produção LTDA', cnpj: '00.000.000/0001-00',
  endereco: 'Rua X, 1, Recife - PE', representante: 'Tayná Alves', representante_nacionalidade: 'brasileira', representante_cargo: 'sócia', representante_estado_civil: 'casada', representante_cpf: '000.000.000-00', cidade: 'Recife', uf: 'PE', foro: 'Comarca do Recife', telefone: '(81) 90000-0000' }));
fs.writeFileSync(path.join(dados, 'sequencias.json'), JSON.stringify({ AS: 10, CE: 0 }));
fs.writeFileSync(path.join(dados, 'usuarios.json'), JSON.stringify({ usuarios: [{ email: 'equipe@exemplo.com', nome: 'E', papel: 'equipe' }] }));

const SEGREDO = 'y'.repeat(40); const PORTA = 3395; const URL_LOTUS = `http://localhost:${PORTA}`;
const env = { ...process.env, LOTUS_LOGIN: '1', LOTUS_SENHA_CASAL: '1', LOTUS_URL: URL_LOTUS, GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's',
  LOTUS_SESSAO_SEGREDO: SEGREDO, LOTUS_ADMINS: 'tayna@exemplo.com', CONTRATOS_DADOS: dados, CONTRATOS_SAIDA: saida,
  SEM_ATUALIZAR: '1', PORTA: String(PORTA), HOST: '127.0.0.1', LOTUS_TESTE: '1', LOTUS_AUTOMATICOS: '0', LOTUS_ALERTAS: '' };
const ADMIN = `lotus_sessao=${encodeURIComponent(assinar(SEGREDO, { email: 'tayna@exemplo.com', nome: 'T', foto: '', v: 1, exp: Math.floor(Date.now() / 1000) + 600 }))}`;

function pedir(metodo, caminho, { cookie, corpo, form, binario, bytes } = {}) {
  return new Promise((res, rej) => {
    const headers = { Cookie: cookie || '', Origin: URL_LOTUS }; let envio = '';
    if (form) { envio = new URLSearchParams(form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; headers['Content-Length'] = Buffer.byteLength(envio); }
    else if (corpo) { envio = JSON.stringify(corpo); headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(envio); }
    const r = http.request({ host: '127.0.0.1', port: PORTA, path: caminho, method: metodo, headers }, (x) => {
      const partes = []; x.on('data', (c) => partes.push(c)); x.on('end', () => {
        const buf = Buffer.concat(partes);
        if (binario) return res({ status: x.statusCode, h: x.headers, buf });
        const s = buf.toString(); try { res({ status: x.statusCode, h: x.headers, j: JSON.parse(s) }); } catch { res({ status: x.statusCode, h: x.headers, j: s }); }
      });
    });
    r.on('error', rej); r.end(bytes || envio);
  });
}
const loc = (r) => decodeURIComponent(r.h.location || '');
const ck = (r) => (r.h['set-cookie'] || []).map((c) => c.split(';')[0]).filter((c) => !/=$/.test(c)).join('; ');
const arquivos = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(path.join(d, e.name)) : [path.join(d, e.name)])) : []);
const sessao = (email) => `lotus_sessao=${encodeURIComponent(assinar(SEGREDO, { email, nome: 'T', foto: '', v: 1, exp: Math.floor(Date.now() / 1000) + 600 }))}`;
const EQUIPE = sessao('equipe@exemplo.com');
const CLI = { nome: 'Rui Exemplo', cpf_cnpj: '529.982.247-25', telefone: '(81) 99999-0001', email: 'rui@exemplo.com', endereco: 'Rua A, 1, Recife - PE' };
const CLI2 = { nome: 'Lia Exemplo', cpf_cnpj: '111.444.777-35', telefone: '(81) 99999-0002', email: 'lia@exemplo.com', endereco: 'Rua B, 2, Recife - PE' };
const CONTRATO = { evento_tipo: 'casamento', evento_nomes: 'Rui e Tom', evento_data: '20/11/2032', evento_horario: '16:00', evento_local: 'Espaço Exemplo',
  destination: 'nao', convidados: '100', qtd_equipe: '3', valor_total: '10300', servicos: 'so_vou_pra_casar' };
const CARDAPIO = `Entradas Frias (Escolher até 02 Opções)
• Canapé de Teste ______
• Rolinho de Teste
• Trufa de Teste
Mini Empratado Frio (não entra na escolha)
• Salada (com maçã)
• Ceviche de Teste
Volante de Forno (Escolher 02 Opções)
• Folhado A
• Folhado B`;
// JPEG 1×1
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');

function unidade() {
  const c = deg.lerCardapio(CARDAPIO);
  assert.deepStrictEqual(c.map((x) => [x.nome, x.regra, x.n, x.pratos.length]), [['Entradas Frias', 'ate', 2, 3], ['Mini Empratado Frio', 'nao', 0, 2], ['Volante de Forno', 'exato', 2, 2]]);
  assert.strictEqual(c[0].pratos[0].nome, 'Canapé de Teste'); assert.strictEqual(c[1].pratos[0].nome, 'Salada (com maçã)');
  assert.deepStrictEqual(deg.lerCardapio(deg.paraTexto(c)).map((x) => [x.nome, x.regra, x.n, x.pratos.map((p) => p.nome)]), c.map((x) => [x.nome, x.regra, x.n, x.pratos.map((p) => p.nome)]), 'texto → cardápio → texto');
  assert.deepStrictEqual(deg.lerCardapio('Frios (escolher 1 opção)\nPrato A\nPrato B (150 g)\nQuentes:\nPrato C').map((x) => [x.nome, x.pratos.length]), [['Frios', 2], ['Quentes', 1]], 'sem marcador');
  assert.throws(() => deg.lerCardapio('  '), /nenhum prato/);
  ok('cardápio colado: categorias, regras (até, exato, não entra na escolha) e pratos');
}

(async () => {
  unidade();
  const app = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'servidor.js'), '--sem-navegador'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; app.stdout.on('data', (d) => { log += d; }); app.stderr.on('data', (d) => { log += d; });
  try {
    for (let i = 0; i < 60; i++) { try { await pedir('GET', '/saude'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    let r = await pedir('POST', '/api/gerar', { cookie: ADMIN, corpo: { cliente: CLI, contrato: CONTRATO, pdf: false } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.j)); const arqA = r.j.contrato_arquivo;
    r = await pedir('POST', '/api/gerar', { cookie: ADMIN, corpo: { cliente: CLI2, contrato: { ...CONTRATO, evento_nomes: 'Lia e Bia', evento_data: '21/11/2032' }, pdf: false } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.j));
    const entrar = async (email, cpf) => {
      let x = await pedir('POST', '/auth/senha', { form: { email, senha: cpf } });
      x = await pedir('POST', '/auth/nova-senha', { cookie: ck(x), form: { senha: 'casamento-2032', confirmar: 'casamento-2032' } });
      assert.strictEqual(loc(x), '/meu-evento'); return ck(x);
    };
    const CASAL = await entrar('rui@exemplo.com', '52998224725'); const CASAL_B = await entrar('lia@exemplo.com', '11144477735');
    const gerir = (corpo, cookie = EQUIPE) => pedir('POST', '/api/degustacoes', { cookie, corpo });
    const aval = (corpo, cookie = CASAL) => pedir('POST', '/api/degustacoes/avaliar', { cookie, corpo });

    // 1) equipe cria; o casal vê na área dele; o cardápio fica guardado
    assert.strictEqual((await gerir({ op: 'criar', arquivo: arqA, buffet: 'Buffet Exemplo', data: '2032-13-01', texto: CARDAPIO })).status, 400, 'data inválida');
    r = await gerir({ op: 'criar', arquivo: arqA, buffet: 'Buffet Exemplo', data: '2032-01-10', texto: CARDAPIO, guardar: true });
    assert.strictEqual(r.status, 200, JSON.stringify(r.j)); const id = r.j.id; let d = r.j;
    assert.deepStrictEqual(d.pessoas.map((p) => p.nome), ['Rui', 'Tom']); assert.strictEqual(d.total, 7);
    assert.strictEqual((await pedir('GET', '/api/degustacoes/cardapios', { cookie: EQUIPE })).j.cardapios[0].nome, 'Buffet Exemplo');
    assert.strictEqual((await pedir('GET', '/api/meu-evento', { cookie: CASAL })).j.degustacoes[0].id, id);
    assert.strictEqual((await pedir('GET', '/api/degustacoes', { cookie: CASAL })).j.itens.length, 1);
    ok('equipe cria a degustação; aparece para o casal; cardápio guardado para os próximos');

    // 2) permissões
    assert.strictEqual((await pedir('GET', '/api/degustacoes', { cookie: CASAL_B })).j.itens.length, 0);
    assert.strictEqual((await pedir('GET', `/api/degustacoes/ver?id=${id}`, { cookie: CASAL_B })).status, 400, 'outro casal não vê');
    assert.strictEqual((await pedir('GET', `/api/degustacoes/relatorio.pdf?id=${id}`, { cookie: CASAL_B })).status, 400);
    assert.strictEqual((await gerir({ op: 'finalizar', id }, CASAL)).status, 403, 'casal não finaliza');
    assert.strictEqual((await pedir('GET', '/api/degustacoes/cardapios', { cookie: CASAL })).status, 403);
    assert.strictEqual((await gerir({ op: 'apagar', id, motivo: 'teste de permissão' })).status, 400, 'equipe não apaga');
    assert.strictEqual((await pedir('GET', '/api/degustacoes/ver?id=../usuarios', { cookie: ADMIN })).status, 400);
    assert.strictEqual((await pedir('GET', '/degustacoes', { cookie: CASAL })).status, 200);
    d = (await pedir('GET', `/api/degustacoes/ver?id=${id}`, { cookie: CASAL })).j; assert.strictEqual(d.arquivo, undefined); assert.strictEqual(d.equipe, false);
    ok('um casal não vê a degustação do outro; casal não finaliza; só admin apaga');

    // 3) notas, observações, escolhas e ajustes de duas pessoas
    const [rui, tom] = d.pessoas.map((p) => p.id); const P = d.categorias.map((c) => c.pratos.map((p) => p.id));
    await aval({ op: 'nota', id, prato: P[0][0], pessoa: rui, n: 5 }); await aval({ op: 'nota', id, prato: P[0][0], pessoa: tom, n: 2 }, EQUIPE);
    await aval({ op: 'nota', id, prato: P[0][0], pessoa: rui, obs: '  favorito   do Rui ' }); await aval({ op: 'nota', id, prato: P[0][1], pessoa: rui, n: 4 });
    await aval({ op: 'nota', id, prato: P[1][0], pessoa: rui, n: 3 }); await aval({ op: 'nota', id, prato: P[1][1], pessoa: rui, n: 2 });
    await aval({ op: 'ajuste', id, prato: P[0][0], texto: 'menos óleo' });
    r = await aval({ op: 'escolha', id, prato: P[0][0], valor: 'sim' }); d = r.j;
    let p0 = d.categorias[0].pratos[0]; assert.strictEqual(p0.media, 3.5); assert.strictEqual(p0.notas[0].obs, 'favorito do Rui'); assert.strictEqual(p0.notas[0].n, 5); assert.strictEqual(p0.ajuste, 'menos óleo');
    assert.strictEqual(d.categorias[1].preferido, P[1][0], 'preferido onde não há escolha');
    assert.strictEqual((await aval({ op: 'escolha', id, prato: P[1][0], valor: 'sim' })).status, 400, 'categoria sem escolha');
    assert.strictEqual((await aval({ op: 'nota', id, prato: P[0][0], pessoa: rui, n: 9 })).status, 400);
    assert.strictEqual((await aval({ op: 'nota', id, prato: '__proto__', pessoa: rui, n: 3 })).status, 400);
    const tipos = d.atencao.map((a) => a.tipo).sort(); assert.deepStrictEqual(tipos, ['faltam', 'melhor_fora', 'nota_baixa']);
    await aval({ op: 'escolha', id, prato: P[0][1], valor: 'sim' }); d = (await aval({ op: 'escolha', id, prato: P[0][2], valor: 'sim' })).j;
    assert.ok(d.atencao.some((a) => a.tipo === 'passou' && a.n === 1)); await aval({ op: 'escolha', id, prato: P[0][2], valor: '' });
    d = (await pedir('GET', `/api/degustacoes/ver?id=${id}`, { cookie: CASAL })).j;
    assert.deepStrictEqual((await pedir('GET', `/api/degustacoes/ver?id=${id}&rev=${d.rev}`, { cookie: CASAL })).j, { igual: true });
    ok('notas de duas pessoas ao mesmo tempo, média, escolhas com limite, preferido, ajustes e avisos do que conferir');

    // 4) pessoas e fotos
    r = await aval({ op: 'pessoa', id, nome: 'Mãe do Rui' }); assert.strictEqual(r.j.pessoas.length, 3); assert.strictEqual((await aval({ op: 'pessoa', id, nome: 'mae do rui' })).status, 400, 'nome repetido');
    assert.strictEqual((await aval({ op: 'pessoa', id, id_pessoa: r.j.pessoa, nome: 'Avó' })).j.pessoas[2].nome, 'Avó');
    assert.strictEqual((await aval({ op: 'tirar_pessoa', id, pessoa: r.j.pessoa })).j.pessoas.length, 2);
    assert.strictEqual((await aval({ op: 'tirar_pessoa', id, pessoa: tom })).status, 400, 'casal não retira quem já deu nota');
    assert.strictEqual((await aval({ op: 'tirar_pessoa', id, pessoa: tom }, EQUIPE)).status, 400, 'equipe precisa de motivo');
    const fotoUrl = `/api/degustacoes/foto?id=${id}&prato=${P[0][0]}`;
    assert.strictEqual((await pedir('POST', fotoUrl, { cookie: CASAL, bytes: Buffer.from('<svg></svg>') })).status, 400, 'só JPEG');
    r = await pedir('POST', fotoUrl, { cookie: CASAL, bytes: JPG }); assert.strictEqual(r.status, 200, JSON.stringify(r.j)); assert.ok(r.j.categorias[0].pratos[0].foto);
    r = await pedir('GET', fotoUrl, { cookie: CASAL, binario: true }); assert.strictEqual(r.h['content-type'], 'image/jpeg'); assert.ok(r.buf.equals(JPG));
    assert.strictEqual((await pedir('GET', fotoUrl, { cookie: CASAL_B })).status, 404);
    await aval({ op: 'tirar_foto', id, prato: P[0][0] });
    ok('pessoas (incluir, renomear, retirar) e fotos dos pratos (só JPEG, só do próprio casal)');

    // 5) trocar o cardápio sem perder notas; tirar prato avaliado pede motivo
    const base = { op: 'editar', id, buffet: 'Buffet Exemplo', data: '2032-01-10' };
    r = await gerir({ ...base, texto: CARDAPIO.replace('Canapé de Teste', 'Canapé Corrigido').replace('• Folhado B', '• Folhado B\n• Folhado C') });
    assert.strictEqual(r.status, 200, JSON.stringify(r.j)); p0 = r.j.categorias[0].pratos[0];
    assert.strictEqual(p0.id, P[0][0], 'nome corrigido mantém o prato'); assert.strictEqual(p0.media, 3.5); assert.strictEqual(r.j.total, 8);
    const semRolinho = CARDAPIO.replace('• Rolinho de Teste\n', '').replace('Canapé de Teste', 'Canapé Corrigido');
    r = await gerir({ ...base, texto: semRolinho }); assert.deepStrictEqual(r.j.confirmar, ['Rolinho de Teste']);
    assert.strictEqual((await pedir('GET', `/api/degustacoes/ver?id=${id}`, { cookie: ADMIN })).j.total, 8, 'nada muda sem o motivo');
    r = await gerir({ ...base, texto: semRolinho, motivo: 'saiu do cardápio' }); assert.strictEqual(r.j.total, 6);
    ok('editar o cardápio mantém as notas; tirar prato já avaliado pede motivo');

    // comparação dos buffets na área do casal: médias, categorias em comum e valor por convidado
    assert.strictEqual((await gerir({ op: 'criar', arquivo: arqA, buffet: 'Outro Buffet', data: '2032-02-10', texto: CARDAPIO, valor_pessoa: 'caro' })).status, 400, 'valor inválido');
    r = await gerir({ op: 'criar', arquivo: arqA, buffet: 'Outro Buffet', data: '2032-02-10', texto: CARDAPIO, valor_pessoa: '1.230,50', inclui: ' equipe  e louças ' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.j)); const id2 = r.j.id; const p2 = r.j.categorias[0].pratos; const q2 = r.j.pessoas[0].id;
    await aval({ op: 'nota', id: id2, prato: p2[0].id, pessoa: q2, n: 4 }); await aval({ op: 'nota', id: id2, prato: p2[1].id, pessoa: q2, n: 1 }); await aval({ op: 'escolha', id: id2, prato: p2[0].id, valor: 'sim' });
    const cmp = (await pedir('GET', '/api/meu-evento', { cookie: CASAL })).j.degustacoes; assert.strictEqual(cmp.length, 2);
    const o = cmp.find((x) => x.id === id2); assert.strictEqual(o.media, 2.5); assert.strictEqual(o.media_escolhidos, 4); assert.strictEqual(o.valor_pessoa, 1230.5); assert.strictEqual(o.inclui, 'equipe e louças');
    assert.deepStrictEqual(o.pratos_escolhidos, ['Canapé de Teste']); assert.strictEqual(o.categorias[0].chave, cmp.find((x) => x.id === id).categorias[0].chave, 'categorias de buffets diferentes casam pelo nome');
    r = await gerir({ op: 'editar', id: id2, buffet: 'Outro Buffet', data: '2032-02-10', texto: CARDAPIO }); assert.strictEqual(r.j.valor_pessoa, 1230.5, 'editar sem mandar o valor mantém');
    assert.strictEqual((await gerir({ op: 'editar', id: id2, buffet: 'Outro Buffet', data: '2032-02-10', texto: CARDAPIO, valor_pessoa: '' })).j.valor_pessoa, null);
    assert.strictEqual((await pedir('GET', '/api/meu-evento', { cookie: CASAL_B })).j.degustacoes.length, 0, 'outro casal não vê');
    assert.strictEqual((await gerir({ op: 'apagar', id: id2, motivo: 'fim da comparação' }, ADMIN)).status, 200);
    ok('comparação dos buffets: médias, escolhidos, categorias, valor por convidado; só do próprio casal');

    // 6) relatório na pasta do casal, finalizar, reabrir, apagar, registro
    r = await pedir('GET', `/api/degustacoes/relatorio.pdf?id=${id}`, { cookie: CASAL, binario: true });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.buf.slice(0, 5).toString(), '%PDF-');
    r = await gerir({ op: 'relatorio', id }); assert.strictEqual(r.status, 200, JSON.stringify(r.j)); await gerir({ op: 'relatorio', id });
    const rels = arquivos(saida).filter((f) => /Relatório da degustação - Buffet Exemplo - Rui e Tom\.pdf$/.test(f));
    assert.strictEqual(rels.length, 1, 'gerar de novo troca o mesmo arquivo'); assert.match(rels[0], /ASSESSORIA/);
    assert.strictEqual((await gerir({ op: 'finalizar', id })).j.pode_editar, false);
    r = await aval({ op: 'nota', id, prato: P[0][0], pessoa: rui, n: 1, idioma: 'en' }); assert.strictEqual(r.status, 400); assert.match(r.j.erro, /closed/);
    assert.strictEqual((await pedir('POST', fotoUrl, { cookie: CASAL, bytes: JPG })).status, 400);
    assert.strictEqual((await gerir({ op: 'reabrir', id })).j.pode_editar, true);
    assert.strictEqual((await gerir({ op: 'apagar', id }, ADMIN)).status, 400, 'apagar pede motivo');
    assert.strictEqual((await gerir({ op: 'apagar', id, motivo: 'degustação de teste' }, ADMIN)).status, 200);
    assert.strictEqual((await pedir('GET', '/api/degustacoes', { cookie: ADMIN })).j.itens.length, 0); assert.ok(fs.existsSync(path.join(dados, 'degustacoes', 'apagadas', `${id}.json`)));
    const reg = fs.readdirSync(path.join(dados, 'registro')).map((f) => fs.readFileSync(path.join(dados, 'registro', f), 'utf8')).join('');
    assert.match(reg, /Degustação criada: Buffet Exemplo/); assert.match(reg, /Canapé de Teste escolhido/); assert.match(reg, /saíram: Rolinho de Teste/); assert.match(reg, /Relatório da degustação salvo/); assert.match(reg, /Motivo: degustação de teste/);
    assert.ok(!/favorito/.test(reg), 'notas não enchem o registro');
    ok('relatório em PDF na pasta do casal (troca o anterior); finalizada só para leitura; apagar guarda cópia; registro');

    console.log(`\n✓ degustações: ${n} verificações passaram`);
  } catch (e) {
    console.error(`✗ falhou: ${e.stack || e.message}\n--- log ---\n${log.slice(-2000)}`);
    process.exitCode = 1;
  } finally {
    app.kill(); fs.rmSync(tmp, { recursive: true, force: true });
  }
})();
