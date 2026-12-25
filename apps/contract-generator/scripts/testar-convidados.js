#!/usr/bin/env node
/**
 * Lista de convidados (área do casal › Convidados) e geração automática do checklist 7 dias antes / lista final na véspera.
 *   node scripts/testar-convidados.js
 * Dados fictícios.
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lotus-convidados-'));
const dados = path.join(tmp, 'dados'); const saida = path.join(tmp, 'saida');
fs.mkdirSync(path.join(dados, 'clientes'), { recursive: true });
fs.writeFileSync(path.join(dados, 'empresa.json'), JSON.stringify({ razao_social: 'Tayná Alves Assessoria e Produção LTDA', cnpj: '00.000.000/0001-00',
  endereco: 'Rua X, 1, Recife - PE', representante: 'Tayná Alves', representante_nacionalidade: 'brasileira', representante_cargo: 'sócia', representante_estado_civil: 'casada', representante_cpf: '000.000.000-00', cidade: 'Recife', uf: 'PE', foro: 'Comarca do Recife', telefone: '(81) 90000-0000' }));
fs.writeFileSync(path.join(dados, 'sequencias.json'), JSON.stringify({ AS: 10, CE: 0 }));
fs.writeFileSync(path.join(dados, 'usuarios.json'), JSON.stringify({ usuarios: [] }));

const SEGREDO = 'y'.repeat(40); const PORTA = 3394; const URL_LOTUS = `http://localhost:${PORTA}`;
const env = { ...process.env, LOTUS_LOGIN: '1', LOTUS_SENHA_CASAL: '1', LOTUS_URL: URL_LOTUS, GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's',
  LOTUS_SESSAO_SEGREDO: SEGREDO, LOTUS_ADMINS: 'tayna@exemplo.com', CONTRATOS_DADOS: dados, CONTRATOS_SAIDA: saida,
  SEM_ATUALIZAR: '1', PORTA: String(PORTA), HOST: '127.0.0.1', LOTUS_TESTE: '1', LOTUS_AUTOMATICOS: '0', LOTUS_ALERTAS: '' };
const ADMIN = `lotus_sessao=${encodeURIComponent(assinar(SEGREDO, { email: 'tayna@exemplo.com', nome: 'T', foto: '', v: 1, exp: Math.floor(Date.now() / 1000) + 600 }))}`;

function pedir(metodo, caminho, { cookie, corpo, form, binario } = {}) {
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
    r.on('error', rej); r.end(envio);
  });
}
const loc = (r) => decodeURIComponent(r.h.location || '');
const ck = (r) => (r.h['set-cookie'] || []).map((c) => c.split(';')[0]).filter((c) => !/=$/.test(c)).join('; ');
const arquivos = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(path.join(d, e.name)) : [path.join(d, e.name)])) : []);
const dataBr = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
const emDias = (n2) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n2); return d; };
const xlsxTexto = (buf) => { const z = new PizZip(buf); return (z.file('xl/sharedStrings.xml') ? z.file('xl/sharedStrings.xml').asText() : '') + z.file('xl/worksheets/sheet1.xml').asText(); };

const CLI = { nome: 'Rui Exemplo', cpf_cnpj: '529.982.247-25', telefone: '(81) 99999-0001', email: 'rui@exemplo.com', endereco: 'Rua A, 1, Recife - PE' };
const CLI2 = { nome: 'Lia Exemplo', cpf_cnpj: '111.444.777-35', telefone: '(81) 99999-0002', email: 'lia@exemplo.com', endereco: 'Rua B, 2, Recife - PE' };
const DATA_A = emDias(60); const DATA_B = emDias(1);
const CONTRATO = { evento_tipo: 'casamento', evento_nomes: 'Rui e Tom', evento_data: dataBr(DATA_A), evento_horario: '16:00', evento_local: 'Espaço Exemplo',
  destination: 'nao', convidados: '3', qtd_equipe: '3', valor_total: '10300', servicos: 'so_vou_pra_casar' };

(async () => {
  const app = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'servidor.js'), '--sem-navegador'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; app.stdout.on('data', (d) => { log += d; }); app.stderr.on('data', (d) => { log += d; });
  try {
    for (let i = 0; i < 60; i++) { try { await pedir('GET', '/saude'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    let r = await pedir('POST', '/api/gerar', { cookie: ADMIN, corpo: { cliente: CLI, contrato: CONTRATO, pdf: false } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.j));
    const arqA = r.j.contrato_arquivo;
    r = await pedir('POST', '/api/gerar', { cookie: ADMIN, corpo: { cliente: CLI2, contrato: { ...CONTRATO, evento_nomes: 'Lia e Bia', evento_data: dataBr(DATA_B) }, pdf: false } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.j));
    const arqB = r.j.contrato_arquivo;

    // casal entra (1º acesso com o CPF)
    const entrar = async (email, cpf) => {
      let x = await pedir('POST', '/auth/senha', { form: { email, senha: cpf } });
      x = await pedir('POST', '/auth/nova-senha', { cookie: ck(x), form: { senha: 'casamento-2028', confirmar: 'casamento-2028' } });
      assert.strictEqual(loc(x), '/meu-evento'); return ck(x);
    };
    const CASAL = await entrar('rui@exemplo.com', '52998224725');
    let me = (await pedir('GET', '/api/meu-evento', { cookie: CASAL })).j;
    assert.deepStrictEqual(me.convidados.lados, ['Rui', 'Tom']); assert.strictEqual(me.convidados.resumo.total, 0);
    assert.strictEqual(me.convidados.pode_editar, true); assert.strictEqual(me.convidados.prazo.aberta, true);
    assert.strictEqual(me.convidados.resumo.limite_contrato, 3);

    // 1) incluir, editar, confirmar
    const conv = (corpo, cookie = CASAL) => pedir('POST', '/api/meu-evento/convidados', { cookie, corpo: { idioma: 'pt', ...corpo } });
    r = await conv({ op: 'salvar', convidado: { nome: '  Ana   Convidada ', lado: '1', grupo: 'familia', categoria: 'adulto', padrinho: true, mesa: '4', observacao: 'vegetariana' } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.j));
    let ana = r.j.convidados.lista[0];
    assert.strictEqual(ana.nome, 'Ana Convidada'); assert.strictEqual(ana.confirmacao, 'aguardando'); assert.strictEqual(ana.padrinho, true); assert.strictEqual(ana.criado_por, 'casal');
    assert.strictEqual((await conv({ op: 'salvar', convidado: { nome: '  ' } })).status, 400, 'nome obrigatório');
    assert.strictEqual((await conv({ op: 'salvar', convidado: { nome: 'X', lado: 'invalido', confirmacao: 'talvez' } })).j.convidados.lista.find((c) => c.nome === 'X').lado, '', 'opção inválida vira vazio');
    r = await conv({ op: 'confirmacao', id: ana.id, confirmacao: 'sim' });
    assert.strictEqual(r.j.convidados.resumo.confirmados, 1);
    r = await conv({ op: 'salvar', convidado: { ...ana, mesa: '7', confirmacao: 'sim' } });
    assert.strictEqual(r.j.convidados.lista.find((c) => c.id === ana.id).mesa, '7');
    assert.strictEqual(r.j.convidados.lista.length, 2, 'editar não duplica');
    ok('casal inclui, edita e confirma convidados; nome obrigatório e opções validadas');

    // 2) colar da planilha (mesmas colunas da planilha de assessoria)
    const colado = 'Quantidade\tNome\tGênero\tCategoria\tGrupo\tLista\tConfirmado?\tPadrinhos?\tNumeração Pé\tMora fora?\tconvite\tEssencial?\n'
      + '1\tAna Convidada\tFeminino\tAdulto\tFamília\tNoiva\tTRUE\tTRUE\t36\tFALSE\t1\tTRUE\n'
      + '2\tBeto Convidado\tMasculino\tCriança\tAmigos\tNoivo\tFALSE\tFALSE\tFALSE\tTRUE\tdigital\tFALSE\n'
      + '3\tCaio Convidado\tMasculino\tAdulto\tTrabalho\tTom\tTRUE\tFALSE\t42\tFALSE\t1\tFALSE\n'
      + '4\t\t\t\t\t\tFALSE\tFALSE\tFALSE\tFALSE\tFALSE\tFALSE\n';
    r = await conv({ op: 'importar', texto: colado });
    assert.strictEqual(r.status, 200, JSON.stringify(r.j));
    assert.deepStrictEqual(r.j.importacao, { incluidos: 2, atualizados: 1 });
    const L = r.j.convidados.lista; const por = (nm) => L.find((c) => c.nome === nm);
    assert.strictEqual(por('Ana Convidada').numeracao_pe, '36'); assert.strictEqual(por('Ana Convidada').mesa, '7', 'o que não veio na planilha fica');
    assert.strictEqual(por('Beto Convidado').categoria, 'crianca'); assert.strictEqual(por('Beto Convidado').lado, '2'); assert.strictEqual(por('Beto Convidado').convite, 'digital');
    assert.strictEqual(por('Beto Convidado').mora_fora, true); assert.strictEqual(por('Caio Convidado').lado, '2', 'lado pelo nome do noivo');
    assert.strictEqual(por('Caio Convidado').confirmacao, 'sim');
    assert.strictEqual((await conv({ op: 'importar', texto: 'Coluna\tOutra\nx\ty' })).status, 400, 'sem coluna Nome');
    const rs = r.j.convidados.resumo;
    assert.strictEqual(rs.convidados, 4); assert.strictEqual(rs.acima_do_contrato, 1, 'contrato prevê 3');
    ok('colar da planilha: reconhece as colunas da planilha de assessoria, atualiza quem já estava e inclui os novos');

    // 3) planilha para baixar e apagar com motivo
    r = await pedir('GET', '/api/meu-evento/convidados.xlsx', { cookie: CASAL, binario: true });
    assert.strictEqual(r.status, 200); assert.match(r.h['content-type'], /spreadsheetml/);
    let tx = xlsxTexto(r.buf); assert.match(tx, /Ana Convidada/); assert.match(tx, /Caio Convidado/); assert.match(tx, /LISTA DE CONVIDADOS/);
    const x = por('X');
    assert.strictEqual((await conv({ op: 'apagar', id: x.id })).status, 400, 'apagar pede motivo');
    r = await conv({ op: 'apagar', id: x.id, motivo: 'cadastro de teste' });
    assert.strictEqual(r.j.convidados.lista.length, 3);
    const reg = fs.readdirSync(path.join(dados, 'registro')).map((f) => fs.readFileSync(path.join(dados, 'registro', f), 'utf8')).join('');
    assert.match(reg, /Convidado incluído: Ana Convidada/); assert.match(reg, /Convidados colados da planilha: 2 novos, 1 atualizados/);
    assert.match(reg, /Convidado retirado da lista: X\. Motivo: cadastro de teste/);
    assert.ok(!reg.includes('Beto Convidado\tMasculino'), 'texto colado não vai para o registro');
    // o outro casal não vê nem mexe
    const CASAL_B = await entrar('lia@exemplo.com', '11144477735');
    assert.strictEqual((await pedir('GET', '/api/meu-evento', { cookie: CASAL_B })).j.convidados.resumo.total, 0);
    assert.strictEqual((await conv({ op: 'apagar', id: ana.id, motivo: 'tentativa indevida', arquivo: arqA }, CASAL_B)).status, 400);
    ok('planilha .xlsx para baixar; tirar da lista pede motivo; tudo no registro; um casal não vê a lista do outro');

    // 4) véspera: a lista fecha para o casal; a equipe continua mexendo
    r = await conv({ op: 'salvar', convidado: { nome: 'Atrasado' } }, CASAL_B);
    assert.strictEqual(r.status, 400); assert.match(r.j.erro, /fechou/);
    me = (await pedir('GET', '/api/meu-evento', { cookie: CASAL_B })).j;
    assert.strictEqual(me.convidados.pode_editar, false); assert.strictEqual(me.convidados.prazo.aberta, false);
    r = await conv({ op: 'salvar', convidado: { nome: 'Incluído pela Tayná' }, arquivo: arqB }, ADMIN);
    assert.strictEqual(r.status, 200, JSON.stringify(r.j)); assert.strictEqual(r.j.convidados.lista[0].criado_por, 'equipe');
    r = await conv({ op: 'salvar', convidado: { nome: 'Atrasado' } }, CASAL_B.replace(/./, '')); // sessão inválida
    assert.notStrictEqual(r.status, 200);
    ok('na véspera a lista fecha para o casal (mensagem no idioma); a equipe ainda inclui');

    // 5) automático: 7 dias antes gera o checklist (com convidados) e a lista; não repete
    const hojeA7 = dataBr(new Date(DATA_A.getFullYear(), DATA_A.getMonth(), DATA_A.getDate() - 7));
    r = await pedir('POST', '/api/automaticos/rodar', { cookie: ADMIN, corpo: { hoje: hojeA7 } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.j));
    const fA = r.j.feitos.filter((f) => f.arquivo === arqA);
    assert.strictEqual(fA.length, 1, JSON.stringify(r.j)); assert.strictEqual(fA[0].etapa, 'semana'); assert.ok(!fA[0].erro, fA[0].erro);
    assert.ok(fA[0].pendencias > 0, 'gera mesmo com pendências (vão no aviso)');
    assert.ok(!r.j.feitos.some((f) => f.arquivo === arqB), 'casamento B já passou nessa data');
    let fs1 = arquivos(saida);
    const painel = fs1.find((f) => /PAINEL DO EVENTO - Rui e Tom\.html$/.test(f));
    const docx = fs1.find((f) => /CHECKLIST DO EVENTO - Rui e Tom\.docx$/.test(f));
    const lista7 = fs1.find((f) => /LISTA DE CONVIDADOS - Rui e Tom \(7 dias antes\)\.xlsx$/.test(f));
    assert.ok(painel && docx && lista7, fs1.map((f) => path.basename(f)).join('\n'));
    const html = fs.readFileSync(painel, 'utf8');
    assert.match(html, /data-s="conv">Convidados/); assert.match(html, /Caio Convidado/); assert.match(html, /Mesa 7/);
    assert.match(html, /3 na lista \(2 confirmados, 1 sem resposta\)/);
    const estado = JSON.parse(fs.readFileSync(path.join(dados, 'automaticos', 'estado.json'), 'utf8'));
    assert.ok(estado[`${arqA}|${CONTRATO.evento_data}`].semana.arquivos.length >= 3);
    r = await pedir('POST', '/api/automaticos/rodar', { cookie: ADMIN, corpo: { hoje: hojeA7 } });
    assert.deepStrictEqual(r.j.feitos, [], 'não repete');
    ok('7 dias antes: checklist do evento + painel do dia com a aba Convidados + lista na pasta do casal; roda uma vez só');

    // 6) véspera: lista final e checklist atualizado (nova versão, sem apagar o anterior)
    const hojeA1 = dataBr(new Date(DATA_A.getFullYear(), DATA_A.getMonth(), DATA_A.getDate() - 1));
    r = await pedir('POST', '/api/automaticos/rodar', { cookie: ADMIN, corpo: { hoje: hojeA1 } });
    const fV = r.j.feitos.find((f) => f.arquivo === arqA);
    assert.strictEqual(fV.etapa, 'vespera'); assert.ok(!fV.erro, fV.erro);
    fs1 = arquivos(saida);
    const final = fs1.find((f) => /LISTA DE CONVIDADOS - Rui e Tom \(final\)\.xlsx$/.test(f));
    assert.ok(final); tx = xlsxTexto(fs.readFileSync(final)); assert.match(tx, /LISTA FINAL DE CONVIDADOS/);
    assert.ok(fs1.filter((f) => /CHECKLIST DO EVENTO - Rui e Tom.*\.docx$/.test(f)).length === 2, 'checklist anterior continua');
    assert.ok(fs.existsSync(lista7), 'lista dos 7 dias continua');
    const reg2 = fs.readdirSync(path.join(dados, 'registro')).map((f) => fs.readFileSync(path.join(dados, 'registro', f), 'utf8')).join('');
    assert.match(reg2, /Checklist do evento \(7 dias antes\) gerado/); assert.match(reg2, /Véspera: lista final de convidados e checklist gerado/);
    // só admin dispara à mão
    assert.strictEqual((await pedir('POST', '/api/automaticos/rodar', { cookie: CASAL, corpo: {} })).status, 403);
    ok('véspera: lista final + nova versão do checklist (anteriores ficam); registro; só admin dispara à mão');

    console.log(`\n✓ convidados e checklist automático: ${n} verificações passaram`);
  } catch (e) {
    console.error(`✗ falhou: ${e.stack || e.message}\n--- log ---\n${log.slice(-2000)}`);
    process.exitCode = 1;
  } finally {
    app.kill(); fs.rmSync(tmp, { recursive: true, force: true });
  }
})();
