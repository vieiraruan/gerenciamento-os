#!/usr/bin/env node
/**
 * Teste dos pedidos do site (sem internet): sobe o Lotus e um "Apps Script" falso (e-mail, horários e agenda) e
 * confere o fluxo: pedido → PDF por e-mail ao casal → alerta à Tayná → pedido de horário → confirmação na agenda.
 *   node scripts/testar-pedidos.js
 */
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lotus-pedidos-'));
const dados = path.join(tmp, 'dados');
fs.mkdirSync(path.join(dados, 'integracoes'), { recursive: true });
fs.writeFileSync(path.join(dados, 'ana-e-bia.txt'), 'evento_nomes: Ana e Bia\nevento_data: 10/10/2027\nnumero_os: AS-0999\nvalor_total: 5000\n');
fs.writeFileSync(path.join(dados, 'empresa.json'), JSON.stringify({ nome_fantasia: 'Teste', email: 'tayna@exemplo.com', cnpj: '00.000.000/0001-00' }));
const PORTA = 3395; const PORTA_G = 3394;
fs.writeFileSync(path.join(dados, 'integracoes', 'google-planilhas.json'), JSON.stringify({ url: `http://127.0.0.1:${PORTA_G}/macros/s/t/exec`, chave: 'k' }));

// horários no futuro (dias inteiros à frente, para o filtro de datas ocupadas valer)
const diaMais = (n, h) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return `${d.toISOString().slice(0, 10)}T${h}:00:00.000Z`; };
const H1 = diaMais(2, '22'); const H2 = diaMais(4, '13');
const MEET = 'https://meet.google.com/abc-defg-hij';
const recebidos = []; let resposta = null; let modoAgendar = 'ok';
const google = http.createServer((req, res) => {
  let corpo = ''; req.on('data', (c) => { corpo += c; });
  req.on('end', () => {
    if (req.method === 'POST') {
      const p = JSON.parse(corpo); recebidos.push(p);
      resposta = p.chave !== 'k' ? { erro: 'chave inválida' }
        : p.acao === 'horarios' ? { ok: true, horarios: [H1, H2] }
          : p.acao === 'agendar' ? ({ ok: { ok: true, evento: 'ev123', meet: p.meet ? MEET : '' }, falha: { erro: 'Google indisponível' },
            ocupado: { erro: 'já existe compromisso neste horário' } })[modoAgendar]
            : p.acao === 'eventos' ? { ok: true, eventos: [{ id: 'ev123@google.com', titulo: 'Reunião de alinhamento inicial: Marina', inicio: H1, fim: H1 },
              { id: 'x1', titulo: 'Dentista', inicio: H1.replace('T22', 'T15'), fim: H1.replace('T22', 'T16') }] }
              : { ok: true };
      res.writeHead(302, { Location: `http://127.0.0.1:${PORTA_G}/r` }); return res.end();
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(resposta));
  });
}).listen(PORTA_G);

const env = { ...process.env, CONTRATOS_DADOS: dados, CONTRATOS_SAIDA: path.join(tmp, 'saida'), SEM_ATUALIZAR: '1', PORTA: String(PORTA),
  LOTUS_TESTE_GOOGLE_PLANILHAS: '1', LOTUS_URL: 'https://lotus.exemplo.com.br' };
delete env.LOTUS_LOGIN; delete env.HOST;
const app = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'servidor.js'), '--sem-navegador'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; app.stdout.on('data', (d) => { log += d; }); app.stderr.on('data', (d) => { log += d; });

function pedir(metodo, caminho, corpo) {
  return new Promise((ok, erro) => {
    const envio = corpo ? JSON.stringify(corpo) : '';
    const r = http.request({ host: '127.0.0.1', port: PORTA, path: caminho, method: metodo,
      headers: corpo ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(envio) } : {} }, (res) => {
      const partes = []; res.on('data', (c) => partes.push(c));
      res.on('end', () => { const b = Buffer.concat(partes); let j = null; try { j = JSON.parse(b); } catch { /* binário */ } ok({ status: res.statusCode, j, b, tipo: res.headers['content-type'] }); });
    });
    r.on('error', erro); r.end(envio);
  });
}
const esperar = async (cond, ms = 8000) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error('tempo esgotado'); await new Promise((r) => setTimeout(r, 100)); } };
const FORM = { nome: 'Marina e Rafael', email: 'marina@exemplo.com', whatsapp: '(11) 98888-7777', data: '2027-10-10', convidados: '180',
  cidade: 'Porto de Galinhas', servico: 'so_vou_pra_casar', fora: true, mensagem: 'Pé na areia', consentimento: true };

async function principal() {
  for (let i = 0; i < 50; i++) { try { await pedir('GET', '/saude'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  let n = 0; const ok = (m) => { n++; console.log(`  ✓ ${m}`); };

  const sv = await pedir('GET', '/api/publico/servicos');
  assert.ok(sv.j.servicos.some((s) => s.id === 'nao_sei') && !JSON.stringify(sv.j).includes('preco'));
  assert.ok(!sv.j.servicos.some((s) => ['te_deixa_tranquila', 'sai_na_vassoura'].includes(s.id)), 'adicionais não vão para o formulário');
  ok('site lista os serviços, sem preços e sem os adicionais (negociados na conversa)');

  const h = await pedir('GET', '/api/publico/horarios');
  assert.strictEqual(h.j.horarios.length, 2); assert.ok(h.j.horarios[0].rotulo.includes('19:00'));
  ok('horários livres da agenda da Tayná (fuso do Recife)');

  const ruim = await pedir('POST', '/api/publico/orcamento', { ...FORM, email: 'sem-arroba' });
  assert.strictEqual(ruim.status, 400); assert.match(ruim.j.erro, /e-mail/);
  const semOk = await pedir('POST', '/api/publico/orcamento', { ...FORM, consentimento: false });
  assert.strictEqual(semOk.status, 400);
  ok('formulário inválido ou sem autorização é recusado');

  const { normalizarWhats, validar, formatarTelefone, linkWhatsCasal } = require('../src/pedidos');
  assert.strictEqual(normalizarWhats('99676-0320'), '+5581996760320');
  assert.strictEqual(normalizarWhats('+55 81 99676-0320'), '+5581996760320');
  assert.strictEqual(normalizarWhats('081 3333-4444'), '+558133334444');
  assert.strictEqual(normalizarWhats('+351 912 345 678'), '+351912345678');
  assert.strictEqual(normalizarWhats('+1 415 555 0123'), '+14155550123');
  assert.strictEqual(normalizarWhats('123'), '');
  assert.strictEqual(formatarTelefone('+5581996760320'), '+55 81 99676-0320');
  assert.strictEqual(formatarTelefone('8133334444'), '+55 81 3333-4444');
  assert.ok(linkWhatsCasal({ whatsapp: '+14155550123', nome: 'Ann e Bob' }).startsWith('https://wa.me/14155550123?'));
  assert.ok(linkWhatsCasal({ whatsapp: '81996760320', nome: 'Ana e Bia' }).startsWith('https://wa.me/5581996760320?'));
  assert.strictEqual(validar({ ...FORM, whatsapp: '', consentimento: true }).whatsapp, '');
  ok('WhatsApp não bloqueia o pedido (sem DDD assume 81; vazio é aceito, o orçamento vai por e-mail)');

  const robo = await pedir('POST', '/api/publico/orcamento', { ...FORM, site: 'http://spam' });
  assert.strictEqual(robo.status, 200);
  assert.ok(!fs.existsSync(path.join(dados, 'pedidos')), 'robô não grava pedido');
  ok('robô (campo escondido) não grava nada');

  const p = await pedir('POST', '/api/publico/orcamento', FORM);
  assert.strictEqual(p.status, 200, JSON.stringify(p.j));
  assert.ok(p.j.id && p.j.token && p.j.whatsapp.startsWith('https://wa.me/5581996760320?text='));
  assert.ok(!/R\$|total|preco|14\.2/.test(JSON.stringify(p.j)), 'resposta ao site sem valores');
  ok('pedido recebido: resposta ao site sem valores, com link do WhatsApp da Tayná');

  await esperar(() => recebidos.filter((r) => r.acao === 'email').length >= 2);
  const casal = recebidos.find((r) => r.acao === 'email' && r.para === 'marina@exemplo.com');
  assert.ok(casal.anexos[0].nome.endsWith('.pdf') && Buffer.from(casal.anexos[0].base64, 'base64').subarray(0, 5).toString() === '%PDF-');
  assert.ok(!/14\.20|R\$/.test(casal.html), 'valores só no PDF');
  const alerta = recebidos.find((r) => r.acao === 'email' && r.para === 'tayna@exemplo.com');
  assert.match(alerta.assunto, /Novo pedido/); assert.ok(alerta.html.includes('https://lotus.exemplo.com.br/pedidos?id='));
  ok('e-mail ao casal com o PDF (valores só no PDF) e alerta à Tayná com link do Lotus');

  await esperar(() => { try { return (JSON.parse(fs.readFileSync(path.join(dados, 'pedidos', `${p.j.id}.json`))).emails.alerta || {}).ok; } catch { return false; } });
  const lista = await pedir('GET', '/api/pedidos');
  const ped = lista.j.pedidos.find((x) => x.id === p.j.id);
  assert.ok(ped.emails.casal.ok && ped.total === 14202.5 && ped.data_ocupada === true && lista.j.novos === 1);
  ok('Lotus: pedido com orçamento R$ 14.202,50, e-mail enviado e aviso de data com contrato');

  const pdf = await pedir('GET', `/api/pedidos/pdf?id=${p.j.id}`);
  assert.strictEqual(pdf.tipo, 'application/pdf'); assert.strictEqual(pdf.b.subarray(0, 5).toString(), '%PDF-');
  ok('PDF do orçamento abre no Lotus');

  // datas ocupadas no site: só as datas, sem nomes; bloqueio pela Tayná com motivo
  let dt = await pedir('GET', '/api/publico/datas');
  assert.ok(dt.j.ocupadas.includes('2027-10-10'), 'casamento do contrato aparece como reservado');
  assert.ok(!/Ana|AS-0999|Bia/.test(JSON.stringify(dt.j)), 'site não recebe nomes nem números de contrato');
  const diaH2 = new Date(new Date(H2).getTime() - 3 * 3600e3).toISOString().slice(0, 10);
  assert.strictEqual((await pedir('POST', '/api/agenda/bloqueio', { data: diaH2 })).status, 400, 'bloquear pede motivo');
  assert.strictEqual((await pedir('POST', '/api/agenda/bloqueio', { data: diaH2, motivo: 'Viagem da Tayná' })).status, 200);
  dt = await pedir('GET', '/api/publico/datas'); assert.ok(dt.j.ocupadas.includes(diaH2), 'data bloqueada aparece como reservada');
  let hs = await pedir('GET', '/api/publico/horarios');
  assert.deepStrictEqual(hs.j.horarios.map((x) => x.inicio), [H1], 'dia bloqueado (ou de casamento) não oferece reunião');
  assert.strictEqual((await pedir('POST', '/api/agenda/bloqueio', { data: diaH2, bloquear: false, motivo: 'Viagem cancelada' })).status, 200);
  hs = await pedir('GET', '/api/publico/horarios'); assert.strictEqual(hs.j.horarios.length, 2, 'liberada, volta a ter horário');
  ok('site: datas reservadas sem nomes; Tayná bloqueia/libera data com motivo e o dia some dos horários de reunião');

  assert.strictEqual((await pedir('POST', '/api/publico/agenda', { id: p.j.id, token: 'x'.repeat(36), inicio: H1 })).status, 400);
  assert.strictEqual((await pedir('POST', '/api/publico/agenda', { id: p.j.id, token: p.j.token, inicio: '2026-11-20T10:00:00.000Z' })).status, 400);
  const ag = await pedir('POST', '/api/publico/agenda', { id: p.j.id, token: p.j.token, inicio: H1 });
  assert.strictEqual(ag.status, 200, JSON.stringify(ag.j));
  assert.strictEqual(ag.j.confirmada, true); assert.strictEqual(ag.j.meet, MEET);
  const evento = recebidos.find((r) => r.acao === 'agendar');
  assert.strictEqual(evento.inicio, H1); assert.strictEqual(evento.convidado, 'marina@exemplo.com'); assert.strictEqual(evento.meet, true);
  assert.match(evento.titulo, /Reunião de alinhamento inicial: Marina/);
  let depois = (await pedir('GET', '/api/pedidos')).j.pedidos.find((x) => x.id === p.j.id);
  assert.strictEqual(depois.agenda.estado, 'confirmada'); assert.strictEqual(depois.agenda.meet, MEET); assert.strictEqual(depois.estado, 'em_conversa');
  assert.strictEqual((await pedir('POST', '/api/publico/agenda', { id: p.j.id, token: p.j.token, inicio: H2 })).status, 400, 'não marca duas vezes');
  ok('horário livre: reunião marcada na hora na agenda Google, com Google Meet e convite ao casal');

  await esperar(() => recebidos.some((r) => r.acao === 'email' && /Reunião marcada/.test(r.assunto || '')));
  assert.ok(recebidos.find((r) => /Reunião marcada/.test(r.assunto || '')).html.includes(MEET));
  ok('Tayná recebe o aviso "Reunião marcada" com o link do Meet');

  // tela Agenda da equipe: casamento, reunião (sem repetir o evento do Google) e agenda Google
  const mesH1 = new Date(new Date(H1).getTime() - 3 * 3600e3).toISOString().slice(0, 7);
  const am = await pedir('GET', `/api/agenda?mes=${mesH1}`);
  assert.strictEqual(am.status, 200, JSON.stringify(am.j)); assert.ok(am.j.google.ok);
  const diaH1 = Object.entries(am.j.dias).find(([, x]) => x.reunioes.length);
  assert.ok(diaH1 && diaH1[1].reunioes[0].meet === MEET && diaH1[1].reunioes[0].nome === 'Marina e Rafael', JSON.stringify(diaH1));
  assert.deepStrictEqual(diaH1[1].google.map((g) => g.titulo), ['Dentista'], 'evento da reunião não aparece duas vezes');
  const out = (await pedir('GET', '/api/agenda?mes=2027-10')).j; assert.strictEqual(out.dias['2027-10-10'].casamentos[0].nomes, 'Ana e Bia');
  ok('Agenda da equipe: casamentos, reuniões com Meet e agenda Google no mesmo mês');

  // cancelar reunião: pede motivo e tira da agenda Google
  assert.strictEqual((await pedir('POST', '/api/pedidos/acao', { id: p.j.id, acao: 'cancelar_reuniao' })).status, 400, 'cancelar pede motivo');
  const canc = await pedir('POST', '/api/pedidos/acao', { id: p.j.id, acao: 'cancelar_reuniao', motivo: 'Casal pediu outro dia' });
  assert.strictEqual(canc.status, 200, JSON.stringify(canc.j));
  assert.strictEqual(recebidos.find((r) => r.acao === 'cancelar').evento, 'ev123');
  depois = (await pedir('GET', '/api/pedidos')).j.pedidos.find((x) => x.id === p.j.id);
  assert.strictEqual(depois.agenda.estado, 'cancelada');
  ok('Tayná cancela a reunião (com motivo): sai da agenda Google');

  // Google fora: o pedido fica aguardando e a Tayná marca depois; horário tomado: o casal escolhe outro
  const p2 = await pedir('POST', '/api/publico/orcamento', { ...FORM, email: 'p2@exemplo.com' });
  modoAgendar = 'falha';
  let a2 = await pedir('POST', '/api/publico/agenda', { id: p2.j.id, token: p2.j.token, inicio: H2 });
  assert.strictEqual(a2.status, 200); assert.strictEqual(a2.j.confirmada, false);
  let x2 = (await pedir('GET', '/api/pedidos')).j.pedidos.find((x) => x.id === p2.j.id);
  assert.strictEqual(x2.agenda.estado, 'aguardando'); assert.match(x2.agenda.erro_google, /indisponível/);
  await esperar(() => recebidos.some((r) => r.acao === 'email' && /Solicitação de agenda/.test(r.assunto || '')));
  modoAgendar = 'ok';
  assert.strictEqual((await pedir('POST', '/api/pedidos/acao', { id: p2.j.id, acao: 'confirmar' })).status, 200);
  x2 = (await pedir('GET', '/api/pedidos')).j.pedidos.find((x) => x.id === p2.j.id);
  assert.strictEqual(x2.agenda.estado, 'confirmada'); assert.strictEqual(x2.agenda.meet, MEET);
  const p3 = await pedir('POST', '/api/publico/orcamento', { ...FORM, email: 'p3@exemplo.com' });
  modoAgendar = 'ocupado';
  const a3 = await pedir('POST', '/api/publico/agenda', { id: p3.j.id, token: p3.j.token, inicio: H1, idioma: 'en' });
  assert.strictEqual(a3.status, 400); assert.match(a3.j.erro, /just taken|ocupado/);
  modoAgendar = 'ok';
  ok('Google fora do ar: pedido fica "aguardando" e a Tayná marca (com Meet); horário tomado: o casal escolhe outro');

  for (let i = 0; i < 5; i++) await pedir('POST', '/api/publico/orcamento', { ...FORM, email: `c${i}@exemplo.com` });
  const demais = await pedir('POST', '/api/publico/orcamento', { ...FORM, email: 'c9@exemplo.com' });
  assert.strictEqual(demais.status, 400); assert.match(demais.j.erro, /Muitos pedidos/);
  ok('limite de pedidos por endereço');

  console.log(`\n✓ pedidos do site: ${n} verificações passaram`);
}

principal().then(() => { app.kill(); google.close(); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(0); })
  .catch((e) => { console.error('✗', e.message); console.error(log.slice(-2000)); app.kill(); google.close(); process.exit(1); });
