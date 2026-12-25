#!/usr/bin/env node
/**
 * Entrar sem senha: Microsoft (contas pessoais) e link de acesso por e-mail (casais sem Google/Microsoft).
 *   node scripts/testar-acesso.js
 * Sem internet: "Apps Script" (e-mail) e "Microsoft" falsos. Dados fictícios.
 */
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { assinar } = require('../src/auth');

let n = 0; const ok = (m) => { n++; console.log(`  ✓ ${m}`); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lotus-acesso-'));
const dados = path.join(tmp, 'dados'); const saida = path.join(tmp, 'saida');
fs.mkdirSync(path.join(dados, 'clientes'), { recursive: true }); fs.mkdirSync(path.join(dados, 'integracoes'), { recursive: true });
fs.writeFileSync(path.join(dados, 'empresa.json'), JSON.stringify({ razao_social: 'Tayná Alves Assessoria e Produção LTDA', cnpj: '00.000.000/0001-00',
  endereco: 'Rua X, 1, Recife - PE', representante: 'Tayná Alves', representante_nacionalidade: 'brasileira', representante_cargo: 'sócia', representante_estado_civil: 'casada', representante_cpf: '000.000.000-00', cidade: 'Recife', uf: 'PE', foro: 'Comarca do Recife', telefone: '(81) 90000-0000' }));
fs.writeFileSync(path.join(dados, 'sequencias.json'), JSON.stringify({ AS: 10, CE: 0 }));
fs.writeFileSync(path.join(dados, 'usuarios.json'), JSON.stringify({ usuarios: [] }));

const SEGREDO = 'z'.repeat(40); const PORTA = 3395; const PORTA_F = 3396; const URL_LOTUS = `http://localhost:${PORTA}`;
fs.writeFileSync(path.join(dados, 'integracoes', 'google-planilhas.json'), JSON.stringify({ url: `http://127.0.0.1:${PORTA_F}/macros/s/t/exec`, chave: 'k' }));

// ---- falsos: Apps Script (e-mail) e Microsoft (token) ----
const emails = []; let emailFalha = false; let proximoMs = null;
const B64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const falso = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
    if (req.url === '/macros/s/t/exec') {
      const d = JSON.parse(b); if (d.acao === 'email' && !emailFalha) emails.push(d);
      res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(emailFalha ? { ok: false, erro: 'cota' } : { ok: true }));
    }
    if (req.url === '/ms/token') {
      const f = new URLSearchParams(b);
      if (f.get('client_secret') !== 'segredo-ms' || !f.get('code_verifier')) { res.writeHead(400); return res.end('{}'); }
      const tok = [B64({ alg: 'RS256' }), B64(proximoMs), 'assinatura'].join('.');
      res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ id_token: tok }));
    }
    res.writeHead(404); res.end();
  });
});

const env = { ...process.env, LOTUS_LOGIN: '1', LOTUS_URL: URL_LOTUS, GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's',
  MICROSOFT_CLIENT_ID: 'cliente-ms', MICROSOFT_CLIENT_SECRET: 'segredo-ms', LOTUS_TESTE_TOKEN_URL_MS: `http://127.0.0.1:${PORTA_F}/ms/token`,
  LOTUS_SESSAO_SEGREDO: SEGREDO, LOTUS_ADMINS: 'tayna@exemplo.com', CONTRATOS_DADOS: dados, CONTRATOS_SAIDA: saida,
  SEM_ATUALIZAR: '1', PORTA: String(PORTA), HOST: '127.0.0.1', LOTUS_AUTOMATICOS: '0', LOTUS_TESTE_GOOGLE_PLANILHAS: '1' };
const ADMIN = `lotus_sessao=${encodeURIComponent(assinar(SEGREDO, { email: 'tayna@exemplo.com', nome: 'T', foto: '', v: 1, exp: Math.floor(Date.now() / 1000) + 600 }))}`;

function pedir(metodo, caminho, { cookie, corpo, form, origem = URL_LOTUS, headers: extra = {} } = {}) {
  return new Promise((res, rej) => {
    const headers = { Cookie: cookie || '', ...(origem ? { Origin: origem } : {}), ...extra }; let envio = '';
    if (form) { envio = new URLSearchParams(form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    else if (corpo) { envio = JSON.stringify(corpo); headers['Content-Type'] = 'application/json'; }
    headers['Content-Length'] = Buffer.byteLength(envio);
    const r = http.request({ host: '127.0.0.1', port: PORTA, path: caminho, method: metodo, headers }, (x) => {
      let s = ''; x.on('data', (c) => { s += c; }); x.on('end', () => { let j; try { j = JSON.parse(s); } catch { j = s; } res({ status: x.statusCode, h: x.headers, j }); });
    });
    r.on('error', rej); r.end(envio);
  });
}
const loc = (r) => decodeURIComponent(r.h.location || '');
const ck = (r) => (r.h['set-cookie'] || []).map((c) => c.split(';')[0]).filter((c) => !/=$/.test(c)).join('; ');
const CLI = { nome: 'Rui Exemplo', cpf_cnpj: '529.982.247-25', telefone: '(81) 99999-0001', email: 'rui@provedor-exemplo.com.br', endereco: 'Rua A, 1, Recife - PE' };
const CLI2 = { nome: 'Tom Exemplo', cpf_cnpj: '111.444.777-35', telefone: '(81) 99999-0002', email: 'tom@hotmail-exemplo.com', endereco: 'Rua A, 1, Recife - PE' };
const CONTRATO = { evento_tipo: 'casamento', evento_nomes: 'Rui e Tom', evento_data: '10/10/2029', evento_horario: '16:00', evento_local: 'Espaço Exemplo',
  destination: 'nao', convidados: '100', qtd_equipe: '3', valor_total: '10300', servicos: 'so_vou_pra_casar' };

(async () => {
  await new Promise((r) => falso.listen(PORTA_F, '127.0.0.1', r));
  const app = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'servidor.js'), '--sem-navegador'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; app.stdout.on('data', (d) => { log += d; }); app.stderr.on('data', (d) => { log += d; });
  try {
    for (let i = 0; i < 60; i++) { try { await pedir('GET', '/saude'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    let r = await pedir('POST', '/api/gerar', { cookie: ADMIN, corpo: { cliente: CLI, cliente2: CLI2, contrato: CONTRATO, pdf: false } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.j));

    // 1) tela de entrar
    r = await pedir('GET', '/entrar');
    assert.match(r.j, /href="\/auth\/google"/); assert.match(r.j, /href="\/auth\/microsoft"/); assert.match(r.j, /action="\/auth\/link"/);
    assert.ok(!/action="\/auth\/senha"/.test(r.j)); assert.match(r.j, /Google ou Microsoft \(Hotmail, Outlook\)/);
    ok('tela de entrar: Google, Microsoft e "Outro e-mail? Receber link de acesso"; sem senha');

    // 2) link por e-mail
    r = await pedir('POST', '/auth/link', { form: { email: ' RUI@provedor-exemplo.com.br ' } });
    assert.match(loc(r), /^\/entrar\?aviso=link/);
    assert.strictEqual(emails.length, 1); const em = emails[0];
    assert.strictEqual(em.para, 'rui@provedor-exemplo.com.br'); assert.match(em.assunto, /área do casal/); assert.match(em.html, /Olá, Rui e Tom!/);
    const link = em.texto.match(/http:\/\/localhost:\d+\/auth\/link\?t=\S+/)[0];
    for (const e of ['ninguem@exemplo.com', 'tayna@exemplo.com']) {
      r = await pedir('POST', '/auth/link', { form: { email: e } });
      assert.match(loc(r), /^\/entrar\?aviso=link/, 'mesma resposta para quem não é casal');
    }
    assert.strictEqual(emails.length, 1, 'e-mail fora de contrato e da equipe não recebe link');
    assert.match((await pedir('GET', '/entrar?aviso=link')).j, /enviamos um link de acesso/);
    assert.strictEqual((await pedir('POST', '/auth/link', { form: { email: 'rui@provedor-exemplo.com.br' }, origem: 'https://outro.site' })).h.location, '/entrar', 'outra origem');
    ok('link por e-mail: só para o e-mail do contrato (equipe e desconhecidos não recebem; resposta igual)');

    // 3) abrir o link: página com botão (visitar não gasta); o botão entra
    const caminho = link.replace(URL_LOTUS, '');
    r = await pedir('GET', caminho); assert.strictEqual(r.status, 200); assert.match(r.j, /action="\/auth\/link\/entrar"/);
    r = await pedir('GET', caminho); assert.strictEqual(r.status, 200, 'abrir de novo (antivírus do e-mail) não gasta o link');
    const t = new URL(link).searchParams.get('t');
    assert.match(loc(await pedir('POST', '/auth/link/entrar', { form: { t: `${t}x` } })), /link_expirou/, 'link adulterado');
    r = await pedir('POST', '/auth/link/entrar', { form: { t } });
    assert.strictEqual(loc(r), '/meu-evento');
    const CASAL = ck(r);
    const me = await pedir('GET', '/api/meu-evento', { cookie: CASAL });
    assert.strictEqual(me.status, 200); assert.match(JSON.stringify(me.j), /Rui e Tom/);
    assert.match(loc(await pedir('POST', '/auth/link/entrar', { form: { t } })), /link_expirou/, 'uso único');
    assert.match(loc(await pedir('GET', caminho)), /link_expirou/);
    ok('link: abre página com botão, entra na área do casal, uso único, adulterado recusado');

    // 4) limites e falha no envio
    emailFalha = true;
    assert.match(loc(await pedir('POST', '/auth/link', { form: { email: 'tom@hotmail-exemplo.com' } })), /erro=link_envio/);
    emailFalha = false;
    for (let i = 0; i < 4; i++) await pedir('POST', '/auth/link', { form: { email: 'tom@hotmail-exemplo.com' } });
    assert.match(loc(await pedir('POST', '/auth/link', { form: { email: 'tom@hotmail-exemplo.com' } })), /erro=tentativas/);
    assert.match(loc(await pedir('POST', '/auth/link', { form: { email: 'nao-e-email' } })), /erro=link_email/);
    ok('falha no envio avisa; no máximo 5 pedidos por e-mail em 15 minutos; e-mail inválido');

    // 5) Microsoft (conta pessoal): 2º contratante entra
    const entrarMs = async (claims) => {
      const ini = await pedir('GET', '/auth/microsoft');
      const destino = new URL(ini.h.location);
      assert.strictEqual(destino.host, 'login.microsoftonline.com'); assert.match(destino.pathname, /^\/consumers\//);
      assert.strictEqual(destino.searchParams.get('redirect_uri'), `${URL_LOTUS}/auth/microsoft/retorno`);
      proximoMs = { iss: 'https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0', tid: '9188040d-6c67-4c5b-b112-36a304b66dad',
        aud: 'cliente-ms', exp: Math.floor(Date.now() / 1000) + 300, nonce: destino.searchParams.get('nonce'), name: 'Tom', ...claims };
      return pedir('GET', `/auth/microsoft/retorno?code=abc&state=${destino.searchParams.get('state')}`, { cookie: ck(ini) });
    };
    r = await entrarMs({ email: 'tom@hotmail-exemplo.com' });
    assert.strictEqual(loc(r), '/meu-evento'); const TOM = ck(r);
    assert.strictEqual((await pedir('GET', '/api/meu-evento', { cookie: TOM })).status, 200);
    r = await entrarMs({ email: 'tom@hotmail-exemplo.com', tid: '72f988bf-0000-0000-0000-000000000000', iss: 'https://login.microsoftonline.com/72f988bf-0000-0000-0000-000000000000/v2.0' });
    assert.match(loc(r), /conta pessoal da Microsoft/, 'conta de empresa (e-mail não confirmado) recusada');
    r = await entrarMs({ email: 'ninguem@exemplo.com' }); assert.match(loc(r), /não tem acesso/);
    r = await entrarMs({ email: 'tom@hotmail-exemplo.com', aud: 'outro-app' }); assert.match(loc(r), /outro aplicativo/);
    const ini = await pedir('GET', '/auth/microsoft');
    assert.match(loc(await pedir('GET', `/auth/microsoft/retorno?code=abc&state=errado`, { cookie: ck(ini) })), /expirou/);
    const usuarios = JSON.parse(fs.readFileSync(path.join(dados, 'usuarios.json'), 'utf8')).usuarios;
    assert.ok(usuarios.some((u) => u.email === 'tom@hotmail-exemplo.com' && u.papel === 'casal'));
    ok('Microsoft: conta pessoal do e-mail do contrato entra (2º contratante); conta de empresa, outro app, state errado e e-mail sem acesso recusados');

    console.log(`\n✓ acesso sem senha (Microsoft e link por e-mail): ${n} verificações passaram`);
  } catch (e) {
    console.error(`✗ falhou: ${e.stack || e.message}\n--- log ---\n${log.slice(-2000)}`);
    process.exitCode = 1;
  } finally {
    app.kill(); falso.close(); fs.rmSync(tmp, { recursive: true, force: true });
  }
})();
