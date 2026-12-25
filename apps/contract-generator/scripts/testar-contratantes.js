#!/usr/bin/env node
/**
 * Contrato em nome dos dois (segundo contratante) e cessão de imagem restrita até o dia do evento.
 *   node scripts/testar-contratantes.js
 */
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const PizZip = require('pizzip');
const { assinar } = require('../src/auth');

let n = 0; const ok = (m) => { n++; console.log(`  ✓ ${m}`); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lotus-contratantes-'));
const dados = path.join(tmp, 'dados');
fs.mkdirSync(path.join(dados, 'clientes'), { recursive: true });
fs.writeFileSync(path.join(dados, 'empresa.json'), JSON.stringify({ razao_social: 'Tayná Alves Assessoria e Produção LTDA', cnpj: '00.000.000/0001-00',
  endereco: 'Rua X, 1, Recife - PE', representante: 'Tayná Alves', representante_nacionalidade: 'brasileira', representante_cargo: 'sócia', representante_estado_civil: 'casada', representante_cpf: '000.000.000-00', cidade: 'Recife', uf: 'PE', foro: 'Comarca do Recife', telefone: '(81) 90000-0000' }));
fs.writeFileSync(path.join(dados, 'sequencias.json'), JSON.stringify({ AS: 40, CE: 0 }));
fs.writeFileSync(path.join(dados, 'usuarios.json'), JSON.stringify({ usuarios: [] }));

const SEGREDO = 'z'.repeat(40); const PORTA = 3393; const URL_LOTUS = `http://localhost:${PORTA}`;
const env = { ...process.env, LOTUS_LOGIN: '1', LOTUS_SENHA_CASAL: '1', LOTUS_URL: URL_LOTUS, GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's',
  LOTUS_SESSAO_SEGREDO: SEGREDO, LOTUS_ADMINS: 'tayna@exemplo.com', CONTRATOS_DADOS: dados, CONTRATOS_SAIDA: path.join(tmp, 'saida'),
  SEM_ATUALIZAR: '1', PORTA: String(PORTA), HOST: '127.0.0.1' };
const ADMIN = `lotus_sessao=${encodeURIComponent(assinar(SEGREDO, { email: 'tayna@exemplo.com', nome: 'T', foto: '', v: 1, exp: Math.floor(Date.now() / 1000) + 600 }))}`;

function pedir(metodo, caminho, { cookie, corpo, form } = {}) {
  return new Promise((res, rej) => {
    const headers = { Cookie: cookie || '', Origin: URL_LOTUS }; let envio = '';
    if (form) { envio = new URLSearchParams(form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; headers['Content-Length'] = Buffer.byteLength(envio); }
    else if (corpo) { envio = JSON.stringify(corpo); headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(envio); }
    const r = http.request({ host: '127.0.0.1', port: PORTA, path: caminho, method: metodo, headers }, (x) => {
      let s = ''; x.on('data', (c) => { s += c; }); x.on('end', () => { try { res({ status: x.statusCode, h: x.headers, j: JSON.parse(s) }); } catch { res({ status: x.statusCode, h: x.headers, j: s }); } });
    });
    r.on('error', rej); r.end(envio);
  });
}
const loc = (r) => decodeURIComponent(r.h.location || '');
const ck = (r) => (r.h['set-cookie'] || []).map((c) => c.split(';')[0]).filter((c) => !/=$/.test(c)).join('; ');
/** Texto corrido do contrato gerado (.docx). */
function textoDocx(arq) {
  const xml = new PizZip(fs.readFileSync(arq)).file('word/document.xml').asText();
  return xml.replace(/<w:br\/>/g, '\n').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');
}
const contratoGerado = (pasta) => {
  const achar = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? achar(path.join(d, e.name)) : [path.join(d, e.name)]));
  return achar(pasta).filter((f) => /\/CT-.*\.docx$/.test(f)).sort().pop();
};

const UM = { nome: 'Alex Exemplo Um', cpf_cnpj: '529.982.247-25', profissao: 'Professor', estado_civil: 'solteiro', endereco: 'Rua A, 20, Cidade A - PE', telefone: '(81) 99999-0001', email: 'alex@exemplo.com' };
const DOIS = { nome: 'Sam Exemplo Dois', cpf_cnpj: '111.444.777-35', profissao: 'Engenheiro', endereco: 'Rua B, 222, Cidade B - PE', telefone: '(81) 98888-0002', email: 'sam@exemplo.com' };
const CONTRATO = { evento_tipo: 'casamento', evento_nomes: 'Alex e Sam', evento_periodo: 'janeiro de 2028', destination: 'nao', convidados: '200', qtd_equipe: '3', valor_total: '10300', servicos: 'so_vou_pra_casar' };

(async () => {
  const app = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'servidor.js'), '--sem-navegador'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; app.stdout.on('data', (d) => { log += d; }); app.stderr.on('data', (d) => { log += d; });
  try {
    for (let i = 0; i < 60; i++) { try { await pedir('GET', '/saude'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }

    // 1) contrato só com o 1º contratante e imagem liberada (padrão)
    let r = await pedir('POST', '/api/gerar', { cookie: ADMIN, corpo: { cliente: UM, contrato: CONTRATO, pdf: false } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.j));
    assert.strictEqual(r.j.numero, 'AS-0041'); assert.strictEqual(r.j.cliente2_arquivo, '');
    let t = textoDocx(contratoGerado(path.join(tmp, 'saida')));
    assert.match(t, /Alex Exemplo Um, Professor, solteiro, inscrito\(a\) no CPF sob o nº 529\.982\.247-25/);
    assert.match(t, /e-mail alex@exemplo\.com, denominado\(a\) CONTRATANTE/);
    assert.match(t, /A CONTRATANTE autoriza o uso e a veiculação de imagens dos noivos/);
    assert.ok(!/Sam Exemplo|denominados em conjunto|caráter íntimo/.test(t)); assert.ok(!/NÃO INFORMADO/.test(t), t.match(/\[\[[^\]]+\]\]/g));
    ok('um contratante: texto do contrato igual ao de antes (imagem liberada)');

    // 2) retificação: mesmo número, os dois contratantes e imagem restrita até o dia do evento
    const arqContrato = r.j.contrato_arquivo; const arqUm = r.j.cliente_arquivo;
    await new Promise((res) => setTimeout(res, 1100));
    r = await pedir('POST', '/api/gerar', { cookie: ADMIN, corpo: { cliente: UM, cliente2: DOIS, contrato: { ...CONTRATO, numero_os: 'AS-0041', imagem: 'restrita' },
      cliente_arquivo: arqUm, contrato_arquivo: arqContrato, pdf: false } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.j));
    assert.strictEqual(r.j.numero, 'AS-0041', 'mantém o número'); assert.strictEqual(r.j.cliente2_arquivo, 'sam-exemplo-dois.txt');
    const txt = fs.readFileSync(path.join(dados, arqContrato), 'utf8');
    assert.match(txt, /^cliente2: sam-exemplo-dois$/m); assert.match(txt, /^imagem: restrita$/m);
    t = textoDocx(contratoGerado(path.join(tmp, 'saida')));
    assert.match(t, /e-mail alex@exemplo\.com, e Sam Exemplo Dois, Engenheiro, inscrito\(a\) no CPF sob o nº 111\.444\.777-35, residente no endereço Rua B, 222, Cidade B - PE, telefone \(81\) 98888-0002 e e-mail sam@exemplo\.com, denominados em conjunto CONTRATANTE/);
    assert.match(t, /não divulgará, até a data do evento, em qualquer meio, inclusive em suas próprias redes sociais, os nomes, as imagens/);
    assert.match(t, /A partir da data do evento, inclusive no próprio dia, a CONTRATANTE autoriza/);
    assert.ok(!/A CONTRATANTE autoriza o uso e a veiculação de imagens dos noivos, bem como do evento, em material de divulgação da CONTRATADA\.\n/.test(t.replace(/A partir da data[^\n]*/, '')), 'só a versão restrita');
    assert.match(t, /CONTRATANTE\nAlex Exemplo Um\n\n\n_+\nCONTRATANTE\nSam Exemplo Dois/, 'duas assinaturas de contratante');
    assert.ok(!/NÃO INFORMADO/.test(t), t.match(/\[\[[^\]]+\]\]/g)); // estado civil do 2º contratante vazio: some do texto
    ok('retificação: mesmo número, 2º contratante (sem estado civil não aparece "NÃO INFORMADO"), duas assinaturas e imagem restrita até o dia do evento');

    r = await pedir('GET', `/api/contrato?arquivo=${encodeURIComponent(arqContrato)}`, { cookie: ADMIN });
    assert.strictEqual(r.j.cliente2.nome, 'Sam Exemplo Dois'); assert.strictEqual(r.j.cliente2_arquivo, 'sam-exemplo-dois.txt'); assert.strictEqual(r.j.campos.imagem, 'restrita');
    assert.strictEqual((await pedir('POST', '/api/gerar', { cookie: ADMIN, corpo: { cliente: UM, cliente2: { nome: 'Sem CPF' }, contrato: CONTRATO, pdf: false } })).status, 400);
    assert.strictEqual((await pedir('POST', '/api/gerar', { cookie: ADMIN, corpo: { cliente: UM, cliente2: { ...DOIS, cpf_cnpj: UM.cpf_cnpj }, contrato: CONTRATO, pdf: false } })).status, 400, 'mesmo CPF');
    r = await pedir('POST', '/api/previa', { cookie: ADMIN, corpo: { cliente: UM, cliente2: DOIS, contrato: { ...CONTRATO, numero_os: 'AS-0041' } } });
    assert.strictEqual(r.status, 200);
    ok('Contratos: carrega os dois contratantes; valida nome/CPF do 2º e CPF repetido');

    // 3) área do casal: cada um entra com o próprio e-mail e CPF
    r = await pedir('POST', '/auth/senha', { form: { email: 'sam@exemplo.com', senha: '52998224725' } });
    assert.match(loc(r), /^\/entrar\?erro=/, 'CPF do outro não vale');
    r = await pedir('POST', '/auth/senha', { form: { email: 'sam@exemplo.com', senha: '11144477735' } });
    assert.strictEqual(loc(r), '/auth/nova-senha', loc(r));
    r = await pedir('POST', '/auth/nova-senha', { cookie: ck(r), form: { senha: 'casamento-2028', confirmar: 'casamento-2028' } });
    assert.strictEqual(loc(r), '/meu-evento');
    const me = (await pedir('GET', '/api/meu-evento', { cookie: ck(r) })).j; assert.match(me.evento.nomes, /Alex e Sam/);
    r = await pedir('POST', '/auth/senha', { form: { email: 'alex@exemplo.com', senha: '52998224725' } });
    assert.strictEqual(loc(r), '/auth/nova-senha', 'o 1º contratante continua entrando com o CPF dele');
    ok('área do casal: os dois contratantes entram, cada um com o próprio e-mail e CPF');

    // 4) painel do casal: mostra e edita o 2º contratante
    let p = (await pedir('GET', `/api/casais/painel?arquivo=${encodeURIComponent(arqContrato)}`, { cookie: ADMIN })).j;
    assert.strictEqual(p.contrato.cliente2, 'Sam Exemplo Dois'); assert.strictEqual(p.contrato.acesso_casal2, true);
    const d = (await pedir('GET', `/api/casais/dados?arquivo=${encodeURIComponent(arqContrato)}`, { cookie: ADMIN })).j;
    assert.strictEqual(d.cliente2.email, 'sam@exemplo.com'); assert.strictEqual(d.tem_cliente2, true);
    r = await pedir('POST', '/api/casais/dados', { cookie: ADMIN, corpo: { arquivo: arqContrato, contrato: d.contrato, cliente: d.cliente,
      cliente2: { ...d.cliente2, telefone: '(81) 97777-0003' }, motivo: '2º contratante trocou de número' } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.j)); assert.deepStrictEqual(r.j.alterados, ['Telefone (2º contratante)']);
    assert.strictEqual(r.j.painel.contrato.telefone2, '(81) 97777-0003');
    // casal sem 2º contratante: incluir pelo Editar dados
    const so = await pedir('POST', '/api/gerar', { cookie: ADMIN, corpo: { cliente: { ...UM, nome: 'Ana Teste', cpf_cnpj: '390.533.447-05', email: 'ana@exemplo.com' }, contrato: { ...CONTRATO, evento_nomes: 'Ana e Bia' }, pdf: false } });
    const d2 = (await pedir('GET', `/api/casais/dados?arquivo=${encodeURIComponent(so.j.contrato_arquivo)}`, { cookie: ADMIN })).j;
    assert.strictEqual(d2.tem_cliente2, false);
    assert.strictEqual((await pedir('POST', '/api/casais/dados', { cookie: ADMIN, corpo: { arquivo: so.j.contrato_arquivo, contrato: d2.contrato, cliente: d2.cliente, cliente2: { nome: 'Bia Teste' }, motivo: 'incluir a Bia' } })).status, 400, 'precisa de CPF');
    r = await pedir('POST', '/api/casais/dados', { cookie: ADMIN, corpo: { arquivo: so.j.contrato_arquivo, contrato: d2.contrato, cliente: d2.cliente,
      cliente2: { nome: 'Bia Teste', cpf_cnpj: '275.484.389-23', email: 'bia@exemplo.com', telefone: '' }, motivo: 'incluir a Bia no contrato' } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.j)); assert.match(r.j.avisos.join(' '), /gere o contrato de novo/);
    assert.match(fs.readFileSync(path.join(dados, so.j.contrato_arquivo), 'utf8'), /^cliente2: bia-teste$/m);
    assert.strictEqual(r.j.painel.contrato.cliente2, 'Bia Teste');
    ok('painel do casal: mostra o 2º contratante, edita (com motivo) e inclui quando não havia');
    console.log(`\n✓ dois contratantes: ${n} verificações passaram`);
  } catch (e) {
    console.error(`✗ falhou: ${e.stack || e.message}\n--- log ---\n${log.slice(-2000)}`);
    process.exitCode = 1;
  } finally {
    app.kill(); fs.rmSync(tmp, { recursive: true, force: true });
  }
})();
