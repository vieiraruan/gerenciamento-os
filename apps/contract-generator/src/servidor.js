#!/usr/bin/env node
'use strict';

/**
 * Aplicativo gráfico do gerador de contratos (roda localmente no navegador).
 *
 * Uso:
 *   node src/servidor.js [pasta-de-dados] [--porta 3210] [--sem-navegador]
 *
 * A pasta de dados guarda os .txt dos contratos, clientes/ e gerados/.
 * Padrão: variável CONTRATOS_DADOS ou ../../../contratos (ao lado do repositório).
 * O servidor só aceita conexões do próprio computador (127.0.0.1).
 */
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const { spawn } = require('child_process');
const { parseTxt, parseData } = require('./parser');
const { enriquecer } = require('./calculos');
const { montarContrato } = require('./contrato');
const { gerarContrato, criarPlanilhaDoContrato, contratoPdfAtual } = require('./index');

const { resolverPastas, prepararPastas, acharPastaCasal } = require('./pastas');
const { listarVertentes, montarChecklist, gravarChecklist, CONCLUIDO } = require('./checklist');
const { gravarChecklistEvento } = require('./roteiro');
const ev = require('./evento');
const planilhaCasal = require('./planilha');
const evPadrao = require('./eventoPadrao');
const fin = require('./financeiro');
const gestao = require('./gestao');
const acomp = require('./acompanhamento');
const avisos = require('./avisos');
const imagens = require('./imagens');
const idiomas = require('./idiomas');
const registro = require('./registro');
const agenda = require('./agenda');
const { AsyncLocalStorage } = require('async_hooks');

// Registro de alterações: cada pedido que grava algo anota aqui o que fez (e o motivo, quando exigido)
const CTX = new AsyncLocalStorage();
const anotar = (info) => { const c = CTX.getStore(); if (c) Object.assign(c, info); };
/** Corrigir ou apagar o que já existe pede um motivo (fica no registro e no histórico/planilha). */
const motivoObrigatorio = (texto) => { const m = registro.exigirMotivo(texto); anotar({ motivo: m }); return m; };
const { escreverFinanceiroXlsx } = require('./xlsxFinanceiro');
const { gerarRelatorioIR } = require('./relatorioIR');
const { criarAuth } = require('./auth');
const planilhaGoogle = require('./planilhaGoogle');
const pedidos = require('./pedidos');
const conv = require('./convidados');
const deg = require('./degustacoes');
const os = require('os');

const RAIZ = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opc = (n) => (args.indexOf(n) > -1 ? args[args.indexOf(n) + 1] : undefined);
const PORTA = Number(opc('--porta') || process.env.PORTA || 3210);
const COM_VALOR = ['--porta', '--saida'];
const dadosArg = args.find((a, i) => !a.startsWith('--') && !COM_VALOR.includes(args[i - 1]));
const PASTAS = prepararPastas(resolverPastas({ dados: dadosArg, saida: opc('--saida') }));
const DADOS = PASTAS.dados;
const DIR_CLIENTES = PASTAS.clientes;
const DIR_GERADOS = PASTAS.saida;
const ARQ_SEQ = PASTAS.sequencias;
const ARQ_EMPRESA = PASTAS.empresa;
const DIR_IMAGENS = imagens.pastaRaiz(PASTAS);

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
const lerJson = (arq, padrao) =>
  fs.existsSync(arq) ? JSON.parse(fs.readFileSync(arq, 'utf8').replace(/^﻿/, '')) : padrao;

/** Nome de arquivo seguro: só letras, números e hífen (impede ../ etc.). */
function nomeArquivo(texto) {
  const s = String(texto || '')
    .normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replace(/\.txt$/i, '')
    .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  if (!s) throw new Error('Nome de arquivo inválido.');
  return `${s}.txt`;
}

function dentroDe(base, alvo) {
  const r = path.relative(base, alvo);
  return r && !r.startsWith('..') && !path.isAbsolute(r);
}

/** Serializa campos no formato "chave: valor" do gerador. */
function paraTxt(campos, cabecalho) {
  const linhas = [`# ${cabecalho}`, `# Salvo pelo aplicativo em ${new Date().toLocaleString('pt-BR')}`, ''];
  for (const [k, v] of Object.entries(campos)) {
    const valor = String(v ?? '').replace(/\r?\n/g, ' ').trim();
    if (valor !== '') linhas.push(`${k}: ${valor}`);
  }
  return `${linhas.join('\n')}\n`;
}

const lerTxt = (arq) => parseTxt(fs.readFileSync(arq, 'utf8'));

/** Contrato pelo nome do arquivo (.txt em _DADOS DO SISTEMA). */
function contratoDe(nome) {
  const arquivo = nomeArquivo(nome);
  const arq = path.join(DADOS, arquivo);
  if (!fs.existsSync(arq)) throw new Error('Contrato não encontrado.');
  const campos = lerTxt(arq);
  const cadastro = (ref) => {
    const arqCli = ref && path.join(DIR_CLIENTES, nomeArquivo(ref));
    return arqCli && fs.existsSync(arqCli) ? lerTxt(arqCli) : {};
  };
  // cliente: contratante principal; cliente2: segundo contratante (contrato em nome dos dois)
  return { arquivo, campos, cliente: cadastro(campos.cliente), cliente2: cadastro(campos.cliente2) };
}

function listarTxt(dir) {
  return fs.readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.txt') && !f.startsWith('_'))
    .map((f) => ({ arquivo: f, campos: lerTxt(path.join(dir, f)), mtime: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
}

function abrirNoSistema(alvo) {
  const cmd = process.platform === 'win32' ? 'explorer' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  spawn(cmd, [alvo], { detached: true, stdio: 'ignore' }).unref();
}

// ---------------------------------------------------------------------------
// Regras (prévia sem reservar número)
// ---------------------------------------------------------------------------
function previa(campos, cliente, cliente2) {
  const catalogo = lerJson(path.join(RAIZ, 'templates', 'servicos.json'), {});
  const empresa = lerJson(ARQ_EMPRESA, {});
  const doCliente = {};
  for (const [k, v] of Object.entries(cliente || {})) doCliente[`contratante_${k === 'cpf_cnpj' ? 'cpf' : k}`] = v;
  for (const [k, v] of Object.entries(cliente2 || {})) doCliente[`contratante2_${k === 'cpf_cnpj' ? 'cpf' : k}`] = v;
  const brutos = { ...doCliente, ...campos };
  const c = montarContrato(brutos, catalogo);
  const d = enriquecer({ ...brutos, ...c }, empresa);
  const seq = lerJson(ARQ_SEQ, { AS: 0, CE: 0 });
  return {
    linha: c.linha,
    linha_nome: c.linha_nome,
    proximo_numero: campos.numero_os || `${c.linha}-${String(Number(seq[c.linha] || 0) + 1).padStart(4, '0')}`,
    numero_reservado: Boolean(campos.numero_os),
    servicos: c.servicos_descricao,
    preco_tabela: c.preco_tabela_fmt,
    valor_total: d.valor_total_fmt,
    valor_extenso: d.valor_total_extenso,
    desconto: c.desconto_fmt,
    entrada: `${d.entrada_fmt} (${c.entrada_percentual_fmt.split(' ')[0]})`,
    saldo: d.saldo_fmt,
    vencimento: c.tem_vencimento ? c.vencimento_saldo : `${Number(campos.prazo_quitacao_dias || 15)} dias antes do evento`,
    parcelas: (d.parcelas || []).map((p) => `${p.numero}ª: ${p.valor_fmt} em ${p.vencimento}`),
    equipe: `${c.equipe_fmt} profissionais`,
    convidados: `até ${c.convidados_fmt.split(' ')[0]}`,
    cortejo: `${c.padrinhos_fmt.split(' ')[0]} padrinhos · ${c.madrinhas_fmt.split(' ')[0]} madrinhas · ${c.criancas_fmt.split(' ')[0]} crianças`,
    duracao: c.tem_duracao ? `${c.evento_duracao_fmt.replace(/ \(.*?\)/, '')}${c.evento_termino ? ` (até ${c.evento_termino})` : ''}` : 'a definir',
    termino: c.evento_termino || '',
    alerta_horas: c.alerta_horas,
    horarios: c.tem_horario
      ? [c.secao_supervisao && `Supervisão chega às ${c.supervisao_chegada}`,
        c.secao_cerimonial && `Cerimonial das ${c.cerimonial_inicio} às ${c.cerimonial_fim}`].filter(Boolean)
      : [],
    quando: c.evento_quando,
  };
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
function responder(res, status, corpo, tipo = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': tipo, 'Cache-Control': 'no-store' });
  res.end(tipo.startsWith('application/json') ? JSON.stringify(corpo) : corpo);
}

function lerBinario(req, limite = 40 * 1024 * 1024) {
  return new Promise((ok, erro) => {
    const partes = []; let total = 0;
    req.on('data', (c) => { total += c.length; if (total > limite) { erro(new Error('Arquivo muito grande (máx. 40 MB).')); req.destroy(); } else partes.push(c); });
    req.on('end', () => ok(Buffer.concat(partes)));
    req.on('error', erro);
  });
}

function lerCorpo(req) {
  return new Promise((ok, erro) => {
    let s = '';
    req.on('data', (c) => {
      s += c;
      if (s.length > 1e6) erro(new Error('Requisição muito grande.'));
    });
    req.on('end', () => {
      try { ok(s ? JSON.parse(s) : {}); } catch (e) { erro(e); }
    });
  });
}

/**
 * Operações do financeiro que podem levar um arquivo (contrato assinado ou comprovante):
 *   op=item (novo fornecedor do casal + contrato), op=editar, op=pagamento (+ comprovante), op=remover-pagamento,
 *   op=contrato (anexar/substituir o contrato), op=remover (tirar a linha).
 */
async function enviarFinanceiro(q, arquivoEnviado, usuario = null) {
  const { arquivo, campos } = contratoDe(q.get('arquivo'));
  const dados = JSON.parse(q.get('dados') || '{}');
  const { pasta } = acharPastaCasal(DIR_GERADOS, campos.numero_os, campos.evento_nomes);
  const f = fin.carregar(DADOS, arquivo) || fin.novoFinanceiro();
  const op = q.get('op');
  let resposta = {};
  const quem = usuario ? (usuario.papel === 'casal' ? 'casal' : usuario.nome || usuario.email) : '';
  const nomeItem = (id) => ((f.itens || []).find((i) => i.id === id) || {}).nome || 'fornecedor';
  const fotoItem = (id) => { const i = (f.itens || []).find((x) => x.id === id); return i ? JSON.parse(JSON.stringify({ nome: i.nome, descricao: i.descricao, valor_contratado: i.valor_contratado, entrada: i.entrada, parcelas: i.parcelas, pix: i.pix })) : null; };
  const fotoPag = (id, pid) => { const i = (f.itens || []).find((x) => x.id === id); const p = i && (i.pagamentos || []).find((x) => x.id === pid); return p ? { fornecedor: i.nome, tipo: p.tipo, numero: p.numero, valor: p.valor, data: p.data, forma: p.forma, obs: p.obs || '', enviado_pelo_casal: Boolean(p.lancado_por) } : null; };
  const { motivo: _m, ...dadosSemMotivo } = dados;
  anotar({ acao: `financeiro:${op}`, casal: `${campos.numero_os || ''} · ${campos.evento_nomes || ''}`, dados: dadosSemMotivo });
  let motivo = '';
  if (['editar', 'editar-pagamento', 'remover-pagamento', 'remover'].includes(op)
    || (op === 'contrato' && (f.itens.find((i) => i.id === dados.id) || {}).contrato)) motivo = motivoObrigatorio(dados.motivo);
  const comMotivo = (txt) => `${txt}${motivo ? ` Motivo: ${motivo}` : ''}${quem && !/casal/.test(txt) ? ` (${quem})` : ''}`;
  if (op === 'item') {
    // cadastro geral do fornecedor (fica salvo para outros casais)
    let cad = null;
    if (dados.fornecedor && dados.fornecedor.nome) cad = fin.salvarFornecedor(DADOS, dados.fornecedor);
    const item = fin.adicionarItem(f, pasta, {
      ...dados.item, fornecedor_id: cad ? cad.id : dados.item?.fornecedor_id, nome: dados.item?.nome || cad?.nome,
      pix: dados.item?.pix || (cad ? fin.textoPagamento(cad.pagamento) : ''),
    }, arquivoEnviado);
    resposta = { item_id: item.id, pasta: item.pasta };
    anotar({ resumo: `Fornecedor cadastrado: ${item.nome}`, depois: fotoItem(item.id) });
  } else if (op === 'editar') {
    const antes = fotoItem(dados.id);
    fin.atualizarItem(f, dados.id, dados);
    const depois = fotoItem(dados.id);
    const item = f.itens.find((i) => i.id === dados.id);
    item.historico.push(comMotivo(`${fin.dataBr(new Date().toISOString().slice(0, 10))} - Dados do fornecedor alterados.`));
    anotar({ resumo: `Fornecedor alterado: ${item.nome}`, antes, depois });
  } else if (op === 'contrato') {
    const item = f.itens.find((i) => i.id === dados.id);
    if (!item || !arquivoEnviado) throw new Error('Escolha o arquivo do contrato.');
    const tinha = item.contrato;
    item.contrato = fin.gravarArquivo(pasta, item, `CONTRATO ASSINADO - ${item.nome}`, arquivoEnviado.nome, arquivoEnviado.conteudo, f);
    item.historico.push(comMotivo(`${fin.dataBr(new Date().toISOString().slice(0, 10))} - Contrato assinado ${tinha ? 'substituído' : 'salvo'} na pasta do fornecedor.`));
    anotar({ resumo: `Contrato ${tinha ? 'substituído' : 'anexado'}: ${item.nome}`, antes: tinha ? { contrato: tinha } : undefined, depois: { contrato: item.contrato } });
  } else if (op === 'pagamento') {
    const r = fin.registrarPagamento(f, pasta, dados.id, dados, arquivoEnviado);
    resposta = { comprovante: r.pagamento.comprovante };
    anotar({ resumo: `Pagamento lançado: ${fin.moeda(r.pagamento.valor)} para ${r.item.nome}${dados.lancado_por ? ' (enviado pelo casal)' : ''}`, depois: fotoPag(r.item.id, r.pagamento.id) });
  } else if (op === 'recebimento') {
    // recebimento da Tayná (contrato de assessoria/cerimonial): cria a linha da Tayná no financeiro se faltar
    const item = gestao.garantirItemTayna(f, pasta, campos);
    const r = fin.registrarPagamento(f, pasta, item.id, { ...dados, sem_comprovante: !arquivoEnviado }, arquivoEnviado);
    resposta = { item_id: item.id, comprovante: r.pagamento.comprovante };
    anotar({ resumo: `Recebimento lançado: ${fin.moeda(r.pagamento.valor)} (assessoria)`, depois: fotoPag(item.id, r.pagamento.id) });
  } else if (op === 'editar-pagamento') {
    const antes = fotoPag(dados.id, dados.pagamento_id);
    const r = fin.editarPagamento(f, pasta, dados.id, dados.pagamento_id, dados, arquivoEnviado, usuario && usuario.email, motivo);
    resposta = { item_id: r.item.id, comprovante: r.pagamento.comprovante };
    anotar({ resumo: `Pagamento corrigido: ${r.item.nome}${antes && antes.enviado_pelo_casal ? ' (enviado pelo casal)' : ''}`, antes, depois: fotoPag(r.item.id, r.pagamento.id) });
  } else if (op === 'remover-pagamento') {
    const antes = fotoPag(dados.id, dados.pagamento_id);
    fin.removerPagamento(f, dados.id, dados.pagamento_id, motivo);
    anotar({ resumo: `Pagamento removido: ${nomeItem(dados.id)}${antes ? ` · ${fin.moeda(antes.valor)}` : ''}`, antes });
  } else if (op === 'remover') {
    const item = f.itens.find((i) => i.id === dados.id);
    if (!item) throw new Error('Fornecedor não encontrado.');
    const hoje = fin.dataBr(new Date().toISOString().slice(0, 10));
    anotar({ resumo: `Fornecedor retirado: ${item.nome}${dados.apagar_arquivos ? ' (pasta apagada do Drive)' : ''}`, antes: fotoItem(item.id) });
    if (dados.apagar_arquivos) {
      // apaga a pasta do fornecedor no Drive (vai para a lixeira do Google Drive)
      const alvo = pastaDoFornecedor(pasta, item);
      if (alvo) {
        const n = listarArquivos(alvo).length;
        fs.rmSync(alvo, { recursive: true, force: true });
        item.historico.push(comMotivo(`${hoje} - Fornecedor retirado; pasta "${item.pasta}" apagada do Drive (${n} arquivo(s)).`));
        resposta = { apagados: n, pasta: item.pasta };
      }
      item.pasta = null; item.contrato = null;
      (item.pagamentos || []).forEach((p) => { p.comprovante = null; });
    } else {
      item.historico.push(comMotivo(`${hoje} - Fornecedor retirado do financeiro (pasta e arquivos mantidos no Drive).`));
    }
    fin.atualizarItem(f, dados.id, { removido: true });
  } else {
    throw new Error('Operação desconhecida.');
  }
  // planilha do Google: enviada na hora pela conexão direta (reserva: gatilho de 10 min do Apps Script);
  // planilha .xlsx na pasta: o sistema escreve já
  const temGoogle = fs.existsSync(path.join(DADOS, 'planilhas', `${String(campos.numero_os || '').trim()}.json`));
  fin.salvar(DADOS, arquivo, f, temGoogle ? campos.numero_os : undefined);
  if (temGoogle) await enviarPlanilhaGoogle(arquivo, f, campos.numero_os);
  else escreverPlanilhaXlsx(arquivo, f, pasta);
  limparCacheFin();
  return { ok: true, ...resposta, ...fin.resumo(f), planilha_google_escrita: f.planilha_google_escrita || null };
}

/** Envia o financeiro do casal para a planilha do Google agora e guarda o resultado (aparece na tela). */
async function enviarPlanilhaGoogle(arquivo, f, numero) {
  const r = await planilhaGoogle.enviarFinanceiro(DADOS, numero);
  f.planilha_google_escrita = r;
  fin.salvar(DADOS, arquivo, f); // sem número: não gera de novo o arquivo do gatilho
  return r;
}

/**
 * Financeiro do casal como está agora. Enquanto nada foi lançado no sistema para o casal, acompanha a planilha
 * (reimporta a aba FINANCEIRO quando a cópia do Google ou o .xlsx é mais novo que a última importação).
 */
function financeiroAtual(arquivo, campos, local = null) {
  const { pasta, existe } = local || acharPastaCasal(DIR_GERADOS, campos.numero_os, campos.evento_nomes);
  let dados = fin.carregar(DADOS, arquivo);
  let importado = null;
  const soImportado = (d) => d && d.importado_de && d.itens.every((i) => i.importado && !i.removido
    && (i.pagamentos || []).every((p) => p.importado) && !i.contrato && !i.atualizado_em);
  if (dados && !soImportado(dados)) return { dados, importado };
  const pl0 = existe ? ev.localizarPlanilha(pasta) : {};
  const bruto = planilhaCasal.linhasFinanceiro(DADOS, arquivo, pl0.arquivo, campos.numero_os);
  if (bruto && (!dados || Number(bruto.quando) > Number(dados.importado_de.quando || 0))) {
    const novo = fin.importarLinhas(bruto.linhas, existe ? pasta : null);
    if (novo.itens.length || !dados) {
      if (dados && dados.vencimentos) novo.vencimentos = dados.vencimentos; // vencimentos cadastrados no sistema continuam
      dados = fin.aplicarVencimentos(novo);
      dados.importado_de = { ...bruto.fonte, quando: bruto.quando, em: new Date().toISOString() };
      // só importado: a planilha continua igual, nada a escrever de volta no Google ainda
      fin.salvar(DADOS, arquivo, dados);
      importado = dados.itens.length;
    }
  }
  return { dados, importado };
}

/**
 * Pasta do fornecedor dentro da pasta do casal (nunca a do casal nem a da própria Tayná, que guarda contrato e OS).
 * null quando não há pasta ou ela não pode ser apagada.
 */
function pastaDoFornecedor(pastaCasal, item) {
  if (!item || !item.pasta || !pastaCasal || gestao.ehTayna(item)) return null;
  const alvo = path.resolve(pastaCasal, item.pasta);
  if (!dentroDe(path.resolve(pastaCasal), alvo) || path.dirname(alvo) !== path.resolve(pastaCasal)) return null;
  if (!fs.existsSync(alvo) || !fs.statSync(alvo).isDirectory()) return null;
  return alvo;
}
function listarArquivos(dir, base = dir) {
  const r = [];
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) r.push(...listarArquivos(p, base));
    else r.push(path.relative(base, p));
  }
  return r;
}

/**
 * Casal com PLANILHA DE ASSESSORIA .xlsx na pasta (sem planilha do Google): escreve a aba FINANCEIRO do arquivo
 * com o que está no sistema e guarda a situação (quando, ou o erro) para mostrar na tela.
 */
function escreverPlanilhaXlsx(arquivo, f, pasta) {
  const pl = ev.localizarPlanilha(pasta);
  if (!pl.arquivo || pl.gsheet) return null;
  try {
    const r = escreverFinanceiroXlsx(pl.arquivo, fin.linhasParaGoogle(f));
    f.planilha_escrita = { em: new Date().toISOString(), arquivo: path.basename(pl.arquivo), linhas: r.linhas };
  } catch (e) {
    const ocupado = /EBUSY|EPERM|EACCES/.test(e.code || e.message);
    f.planilha_escrita = { em: new Date().toISOString(), arquivo: path.basename(pl.arquivo),
      erro: ocupado ? 'a planilha está aberta no Excel (feche e lance de novo para atualizar)' : e.message };
  }
  fin.salvar(DADOS, arquivo, f);
  return f.planilha_escrita;
}

/**
 * Contratos com número + financeiro atual de cada um (para a gestão). Guarda por 1 minuto o financeiro de cada
 * casal (procurar a planilha na pasta do Drive é lento); qualquer lançamento ou importação limpa a memória.
 */
const CACHE_FIN = new Map();
const limparCacheFin = () => CACHE_FIN.clear();
function contratosComFinanceiro() {
  const contratos = listarTxt(DADOS).filter((c) => c.campos.numero_os);
  const carregarFin = (arquivo) => {
    const guardado = CACHE_FIN.get(arquivo);
    if (guardado && Date.now() - guardado.t < 60e3) return guardado.dados;
    const c = contratos.find((x) => x.arquivo === arquivo);
    let dados;
    try { dados = c ? financeiroAtual(arquivo, c.campos).dados : fin.carregar(DADOS, arquivo); } catch { dados = fin.carregar(DADOS, arquivo); }
    CACHE_FIN.set(arquivo, { dados, t: Date.now() });
    return dados;
  };
  return { contratos, carregarFin };
}

// ---- Pedidos do site ----
const URL_LOTUS = (process.env.LOTUS_URL || `http://localhost:${process.env.PORTA || 3210}`).replace(/\/$/, '');
const empresa = () => { try { return JSON.parse(fs.readFileSync(ARQ_EMPRESA, 'utf8')); } catch { return {}; } };
const emailAlertas = () => process.env.LOTUS_ALERTAS || empresa().email || '';

// limite de pedidos por endereço (formulário público)
const LIMITES = new Map();
function limitar(req, tipo, maximo, janelaMs = 3600e3) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const k = `${tipo}:${ip}`;
  const agora = Date.now();
  const lista = (LIMITES.get(k) || []).filter((t) => agora - t < janelaMs);
  if (lista.length >= maximo) throw new Error('Muitos pedidos em pouco tempo. Tente de novo mais tarde ou chame a Tayná no WhatsApp.');
  lista.push(agora); LIMITES.set(k, lista);
  if (LIMITES.size > 5000) LIMITES.clear();
  return ip;
}

let CACHE_HORARIOS = { t: 0, horarios: [] };
// eventos da agenda Google da Tayná por mês (tela Agenda da equipe), 5 minutos
const CACHE_GOOGLE = new Map();
async function eventosGoogle(mesIso) {
  const c = CACHE_GOOGLE.get(mesIso);
  if (c && Date.now() - c.t < 300e3) return c.r;
  const [a, m] = mesIso.split('-').map(Number);
  const de = new Date(Date.UTC(a, m - 1, 1, 3)).toISOString(); const ate = new Date(Date.UTC(a, m, 1, 3)).toISOString();
  let r;
  try { r = await planilhaGoogle.chamar(DADOS, 'eventos', { de, ate }, { tempo: 20000 }); } catch (e) { r = { erro: e.message }; }
  if (r.erro === 'ação desconhecida') r = { erro: 'atualize o script do Google para ver a agenda aqui' };
  CACHE_GOOGLE.set(mesIso, { t: r.ok ? Date.now() : Date.now() - 240e3, r });
  return r;
}
async function horariosLivres(forcar = false) {
  if (!forcar && Date.now() - CACHE_HORARIOS.t < 180e3) return CACHE_HORARIOS.horarios;
  const r = await planilhaGoogle.chamar(DADOS, 'horarios', { dias: 10, minutos: 30 }, { tempo: 20000 });
  const horarios = r.ok ? (r.horarios || []).map((inicio) => ({ inicio, rotulo: pedidos.rotuloHorario(inicio) })) : [];  // rótulo em pt; o site pede ?idioma
  CACHE_HORARIOS = { t: r.ok ? Date.now() : 0, horarios };
  // dia de casamento (ou data bloqueada) não tem reunião
  const ocupadas = new Set(agenda.datasOcupadas(DADOS, listarTxt(DADOS)).ocupadas);
  return horarios.filter((h) => !ocupadas.has(agenda.diaRecife(h.inicio)));
}

/** Aviso no celular da Tayná (notificação e/ou WhatsApp): só o primeiro nome, a data, o serviço e o link. */
const TITULO_REUNIAO = 'Reunião de alinhamento inicial';
const MINUTOS_REUNIAO = 30;
function descricaoReuniao(p) {
  return [`${TITULO_REUNIAO} — pedido do site (${p.orcamento && p.orcamento.servico ? p.orcamento.servico.nome : 'serviço a definir'}).`,
    `WhatsApp: ${pedidos.formatarTelefone(p.whatsapp) || 'não informado'}`, p.data ? `Casamento: ${pedidos.dataBr(p.data)}${p.cidade ? `, ${p.cidade}` : ''}` : '',
    p.idioma && p.idioma !== 'pt' ? `Idioma do casal: ${idiomas.NOMES[p.idioma] || p.idioma}` : '',
    `Lotus: ${URL_LOTUS}/pedidos?id=${p.id}`].filter(Boolean).join('\n');
}
/** Cria a reunião na agenda Google da Tayná (com Google Meet, se o script já tiver o serviço) e convida o casal. */
async function marcarReuniao(p) {
  const r = await planilhaGoogle.chamar(DADOS, 'agendar', { inicio: p.agenda.inicio, minutos: MINUTOS_REUNIAO, meet: true,
    titulo: `${TITULO_REUNIAO}: ${p.nome} (Tayná Alves Assessoria)`, descricao: descricaoReuniao(p), convidado: p.email });
  return r;
}

async function avisarTayna(p, tipo) {
  const primeiro = String(p.nome || '').trim().split(/\s+/)[0] || 'Um casal';
  const marcada = p.agenda && p.agenda.estado === 'confirmada';
  const msg = tipo === 'agenda'
    ? (marcada ? { titulo: 'Reunião marcada pelo site', texto: `${primeiro}: reunião de alinhamento inicial em ${pedidos.rotuloHorario(p.agenda.inicio)}${p.agenda.meet ? ' (Google Meet)' : ''}. Já está na sua agenda.` }
      : { titulo: 'Pedido de conversa pelo site', texto: `${primeiro} pediu conversa em ${pedidos.rotuloHorario(p.agenda && p.agenda.inicio)}. Confirme no Lotus.` })
    : { titulo: 'Novo pedido de orçamento', texto: [primeiro, p.data ? `casamento em ${pedidos.dataBr(p.data)}` : 'data a definir', p.cidade || '',
      p.orcamento && p.orcamento.servico ? p.orcamento.servico.nome : 'serviço a definir'].filter(Boolean).join(' · ') };
  const r = await avisos.enviar(DADOS, { ...msg, link: `${URL_LOTUS}/pedidos?id=${p.id}` });
  const atual = pedidos.carregar(DADOS, p.id);
  if (atual) { atual.avisos = { ...(atual.avisos || {}), [tipo]: r }; pedidos.salvar(DADOS, atual); }
  return r;
}

/** Depois de salvo o pedido: PDF + e-mail para o casal e alerta para a Tayná (resultado fica no pedido). */
async function processarPedido(id, { alerta = true } = {}) {
  const p = pedidos.carregar(DADOS, id);
  if (!p) return;
  try {
    const pdf = await pedidos.gerarPdf(p, empresa());
    const e = pedidos.emailCasal(p);
    p.emails.casal = await planilhaGoogle.chamar(DADOS, 'email', { ...e, responder_para: empresa().email || '',
      anexos: [{ nome: `Orçamento prévio - ${p.nome}.pdf`, tipo: 'application/pdf', base64: pdf.toString('base64') }] });
  } catch (err) { p.emails.casal = { erro: err.message, em: new Date().toISOString() }; }
  if (alerta && emailAlertas()) {
    const a = pedidos.emailAlerta(p, 'novo', URL_LOTUS);
    p.emails.alerta = await planilhaGoogle.chamar(DADOS, 'email', { ...a, para: emailAlertas(), nome_remetente: 'Lotus' });
  }
  pedidos.salvar(DADOS, { ...pedidos.carregar(DADOS, id), emails: p.emails });
  if (alerta) await avisarTayna(p, 'novo').catch(() => {});
}

function resumoPedido(p, datasContratadas) {
  const dataBr = pedidos.dataBr(p.data);
  return {
    id: p.id, estado: p.estado, criado_em: p.criado_em, nome: p.nome, email: p.email, whatsapp: pedidos.formatarTelefone(p.whatsapp), data: p.data, data_br: dataBr,
    cidade: p.cidade, convidados: p.convidados, fora: p.fora, mensagem: p.mensagem,
    servico: p.orcamento.servico ? p.orcamento.servico.nome : 'Ainda não sei', total: p.orcamento.total || null, itens: p.orcamento.itens || [],
    agenda: p.agenda ? { ...p.agenda, rotulo: pedidos.rotuloHorario(p.agenda.inicio) } : null,
    emails: p.emails, historico: p.historico, avisos: p.avisos || null,
    data_ocupada: Boolean(dataBr && datasContratadas.has(dataBr)),
    whatsapp_link: pedidos.linkWhatsCasal(p),
  };
}

const vertenteDe = (evento, campos) => (evento && evento.vertente) || (/^s/i.test(campos.destination || '') ? 'destination' : 'padrao');

/** Commit com que este servidor foi iniciado (o atalho compara com o do disco e reinicia se mudou). */
function versaoNoDisco() {
  try {
    const git = path.resolve(__dirname, '..', '..', '..', '.git');
    const head = fs.readFileSync(path.join(git, 'HEAD'), 'utf8').trim();
    if (!head.startsWith('ref:')) return head.slice(0, 40);
    const ref = head.slice(4).trim();
    try { return fs.readFileSync(path.join(git, ref), 'utf8').trim().slice(0, 40); } catch { /* ref empacotada */ }
    const linha = fs.readFileSync(path.join(git, 'packed-refs'), 'utf8').split('\n').find((l) => l.endsWith(` ${ref}`));
    return linha ? linha.slice(0, 40) : '';
  } catch { return String(process.env.LOTUS_VERSAO || '').slice(0, 40); } // servidor: imagem sem .git, versão vem do build
}
const VERSAO = versaoNoDisco();

// Login (Lotus online): desligado no computador; LOTUS_LOGIN=1 no servidor
/** Casal do contrato para o acesso com e-mail e senha (e-mail do cliente no contrato; 1º acesso com o CPF/CNPJ). */
/** Pessoas que entram na área do casal: o contratante e, se houver, o segundo contratante (cada um com o próprio e-mail e CPF). */
function pessoasDoCasal(arquivo) {
  const { campos, cliente, cliente2 } = contratoDe(arquivo);
  const pessoas = [{ cpf: cliente.cpf_cnpj || cliente.cpf || campos.cpf_cnpj || '', email: cliente.email || campos.email || '' }];
  if (cliente2.nome || cliente2.email) pessoas.push({ cpf: cliente2.cpf_cnpj || cliente2.cpf || '', email: cliente2.email || '' });
  return { campos, pessoas };
}
const mesmoEmail = (a, b) => Boolean(a) && String(a).trim().toLowerCase() === String(b || '').trim().toLowerCase();
function dadosAcessoCasal(arquivo, email) {
  try {
    const { campos, pessoas } = pessoasDoCasal(arquivo);
    const p = pessoas.find((x) => mesmoEmail(x.email, email)) || pessoas[0];
    return { arquivo: nomeArquivo(arquivo), nome: campos.evento_nomes || '', cpf: p.cpf, email: p.email };
  } catch { return null; }
}
function casalPorEmail(email) {
  const alvo = String(email || '').trim().toLowerCase();
  if (!alvo) return null;
  const hoje = Date.now();
  const achados = listarTxt(DADOS).filter((c) => c.campos.numero_os).map((c) => dadosAcessoCasal(c.arquivo, alvo))
    .filter((d) => d && String(d.email).trim().toLowerCase() === alvo)
    .map((d) => { let quando = 0; try { quando = parseData(contratoDe(d.arquivo).campos.evento_data).getTime(); } catch { /* sem data */ } return { ...d, quando }; });
  // mais de um contrato com o mesmo e-mail: o próximo casamento (senão o mais recente)
  achados.sort((a, b) => ((a.quando >= hoje) === (b.quando >= hoje) ? (a.quando >= hoje ? a.quando - b.quando : b.quando - a.quando) : (a.quando >= hoje ? -1 : 1)));
  return achados[0] || null;
}
const AUTH = criarAuth({ arquivoUsuarios: path.join(DADOS, 'usuarios.json'), casalPorEmail, casalPorArquivo: dadosAcessoCasal,
  // link de acesso por e-mail (casais sem Google/Microsoft): sai pelo e-mail da empresa, pelo script do Google
  enviarEmail: (d) => planilhaGoogle.chamar(DADOS, 'email', { ...d, nome_remetente: 'Tayná Alves Assessoria' }) });

// ---------------------------------------------------------------------------
// Cronograma (marcar tarefa) e área do casal
// ---------------------------------------------------------------------------
const STATUS_TAREFA = ['', 'EM ANDAMENTO', 'EM COTAÇÃO', 'FINALIZADO', 'NÃO SE APLICA', 'NÃO DESEJO'];

/** Marca uma tarefa (situação e/ou observação); a última edição vence a da planilha do casal. */
function marcarTarefa(pedidoArquivo, corpo, usuario) {
  const { arquivo, campos, cliente } = contratoDe(pedidoArquivo);
  if (!/^AS-/i.test(campos.numero_os || '')) throw new Error('O cronograma é só para casais de assessoria (AS).');
  const chaveT = String(corpo.chave || '').slice(0, 300);
  if (!chaveT) throw new Error('Tarefa inválida.');
  const evento = ev.carregarEvento(DADOS, arquivo, campos, cliente);
  const tarefas = { ...(evento.tarefas || {}) };
  const antes = tarefas[chaveT] || { status: corpo.status_atual || '', obs: '', fornecedor: corpo.fornecedor || '' };
  const novo = { ...antes, editado_em: new Date().toISOString() };
  if (typeof corpo.status === 'string') novo.status = corpo.status;
  if (typeof corpo.obs === 'string') novo.obs = corpo.obs.slice(0, 500);
  // quem mexeu por último: o casal (área do casal) ou a equipe
  if (usuario && usuario.papel === 'casal') novo.editado_por = 'casal'; else delete novo.editado_por;
  const feito = CONCLUIDO.has(novo.status);
  novo.concluida_em = feito ? (antes.concluida_em || new Date().toISOString()) : '';
  tarefas[chaveT] = novo;
  anotar({ acao: 'cronograma:tarefa', casal: `${campos.numero_os || ''} · ${campos.evento_nomes || ''}`,
    resumo: `Atividade: ${chaveT.slice(0, 80)}${novo.status !== antes.status ? ` → ${novo.status || 'A FAZER'}` : ' (observação)'}`,
    antes: { status: antes.status || '', obs: antes.obs || '' }, depois: { status: novo.status || '', obs: novo.obs || '' } });
  ev.salvarEvento(DADOS, arquivo, { ...evento, tarefas });
  const salvo = ev.carregarEvento(DADOS, arquivo, campos, cliente);
  return montarChecklist(campos, vertenteDe(salvo, campos), undefined, salvo);
}

/** Tarefa própria (criar, editar ou apagar). O casal só mexe nas que ele criou; a equipe, em todas as criadas no Lotus.
 *  As do modelo não se apagam: viram "Não se aplica". Apagar pede motivo (vai para o registro). */
function tarefaPropria(pedidoArquivo, corpo, usuario) {
  const { arquivo, campos, cliente } = contratoDe(pedidoArquivo);
  if (!/^AS-/i.test(campos.numero_os || '')) throw new Error('O cronograma é só para casais de assessoria (AS).');
  const lang = idiomas.valido(corpo.idioma) || 'pt';
  const evento = ev.carregarEvento(DADOS, arquivo, campos, cliente);
  const extras = [...(evento.tarefas_extras || [])];
  const tarefas = { ...(evento.tarefas || {}) };
  const doCasal = Boolean(usuario && usuario.papel === 'casal');
  const texto = String(corpo.texto || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const meses = Math.max(1, Math.min(12, parseInt(corpo.meses, 10) || 1));
  const casal = `${campos.numero_os || ''} · ${campos.evento_nomes || ''}`;
  const agora = new Date().toISOString();
  const op = corpo.op || 'criar';
  if (op === 'criar') {
    if (!texto) throw new Error(idiomas.t(lang, 'tarefa.texto'));
    if (extras.length >= 300) throw new Error(idiomas.t(lang, 'tarefa.limite'));
    const id = crypto.randomBytes(6).toString('hex');
    extras.push({ id, texto, meses, criada_por: doCasal ? 'casal' : 'equipe', criada_em: agora, email: (usuario && usuario.email) || '' });
    const st = STATUS_TAREFA.includes(corpo.status) ? corpo.status : '';
    const obs = String(corpo.obs || '').slice(0, 500);
    if (st || obs) tarefas[`ex ${id}`] = { status: st, obs, editado_em: agora, ...(doCasal ? { editado_por: 'casal' } : {}), concluida_em: CONCLUIDO.has(st) ? agora : '' };
    anotar({ acao: 'cronograma:nova-tarefa', casal, resumo: `Nova tarefa${doCasal ? ' do casal' : ''}: ${texto} (${meses} ${meses === 1 ? 'mês' : 'meses'} antes)`, depois: { texto, meses, status: st } });
  } else {
    const x = extras.find((e) => e.id === String(corpo.id || ''));
    if (!x) throw new Error(idiomas.t(lang, 'tarefa.nao_achada'));
    if (doCasal && x.criada_por !== 'casal') throw new Error(idiomas.t(lang, 'tarefa.so_suas'));
    if (op === 'editar') {
      if (!texto) throw new Error(idiomas.t(lang, 'tarefa.texto'));
      const antes = { texto: x.texto, meses: x.meses };
      Object.assign(x, { texto, meses, editada_em: agora });
      anotar({ acao: 'cronograma:editar-tarefa', casal, resumo: `Tarefa alterada: ${antes.texto}${antes.texto !== texto ? ` → ${texto}` : ''}`, antes, depois: { texto, meses } });
    } else if (op === 'apagar') {
      const motivo = motivoObrigatorio(corpo.motivo);
      extras.splice(extras.indexOf(x), 1);
      const st = tarefas[`ex ${x.id}`]; delete tarefas[`ex ${x.id}`];
      anotar({ acao: 'cronograma:apagar-tarefa', casal, resumo: `Tarefa apagada: ${x.texto}. Motivo: ${motivo}`, antes: { texto: x.texto, meses: x.meses, status: (st && st.status) || '' } });
    } else throw new Error('Operação inválida.');
  }
  ev.salvarEvento(DADOS, arquivo, { ...evento, tarefas_extras: extras, tarefas });
}

// ---------------------------------------------------------------------------
// Documentos do contrato do casal (painel Casais › Contrato, só admin): os arquivos da pasta
// "001. Tayná Alves Assessoria" (e contratos soltos na pasta do casal), baixados sempre em PDF.
// ---------------------------------------------------------------------------
const EXT_DOC = /\.(pdf|docx?|odt|rtf)$/i;
function pastasDoContrato(pedidoArquivo) {
  const { arquivo, campos } = contratoDe(pedidoArquivo);
  const { pasta, existe } = acharPastaCasal(DIR_GERADOS, campos.numero_os, campos.evento_nomes);
  if (!existe) return { arquivo, campos, pasta, lugares: [] };
  const lugares = fs.readdirSync(pasta, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^0*01\b|^001[\s.\-]/.test(d.name)).map((d) => path.join(pasta, d.name));
  return { arquivo, campos, pasta, lugares: [...lugares, pasta] };
}
function documentosDoCasal(pedidoArquivo) {
  const { campos, pasta, lugares } = pastasDoContrato(pedidoArquivo);
  const docs = [];
  for (const dir of lugares) {
    const naRaiz = dir === pasta;
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!d.isFile() || !EXT_DOC.test(d.name) || d.name.startsWith('~$') || d.name.startsWith('.')) continue;
      // na raiz da pasta do casal, só o que parece contrato com a assessoria (lá ficam também planilhas e afins)
      if (naRaiz && !/^(CT|OS)-|contrat/i.test(d.name)) continue;
      const st = fs.statSync(path.join(dir, d.name));
      const n = d.name.toUpperCase();
      const tipo = /^OS-|ORDEM[-_ ]SERVI/.test(n) ? 'Ordem de serviço' : /^CT-|CONTRAT/.test(n) ? 'Contrato' : /RECIBO/.test(n) ? 'Recibo' : /COMPROVANTE/.test(n) ? 'Comprovante' : 'Documento';
      docs.push({ nome: d.name, caminho: path.relative(pasta, path.join(dir, d.name)), tipo, assinado: /ASSINAD/.test(n),
        pdf: /\.pdf$/i.test(d.name), tamanho: st.size, data: st.mtime.toISOString() });
    }
  }
  const peso = (x) => (x.tipo === 'Contrato' ? 0 : x.tipo === 'Ordem de serviço' ? 2 : 3) - (x.assinado ? 1 : 0);
  docs.sort((a, b) => peso(a) - peso(b) || b.data.localeCompare(a.data));
  // contrato em Word com o PDF de mesmo nome ao lado: mostra só o PDF
  const pdfs = new Set(docs.filter((x) => x.pdf).map((x) => x.caminho.replace(/\.pdf$/i, '').toLowerCase()));
  return { numero_os: campos.numero_os || '', pasta_existe: lugares.length > 0, pasta: path.basename(pasta),
    documentos: docs.filter((x) => x.pdf || !pdfs.has(x.caminho.replace(EXT_DOC, '').toLowerCase())).slice(0, 40) };
}
/** Conteúdo em PDF de um documento da pasta do contrato (Word é convertido; cache por data do arquivo). */
function pdfDoDocumento(pedidoArquivo, caminho) {
  const { pasta, lugares } = pastasDoContrato(pedidoArquivo);
  const alvo = path.resolve(pasta, String(caminho || ''));
  if (!lugares.length || !lugares.some((l) => path.dirname(alvo) === path.resolve(l)) || !EXT_DOC.test(alvo) || !fs.existsSync(alvo)) {
    throw new Error('Documento não encontrado na pasta do casal.');
  }
  const nome = path.basename(alvo).replace(EXT_DOC, '.pdf');
  if (/\.pdf$/i.test(alvo)) return { nome, conteudo: fs.readFileSync(alvo) };
  const st = fs.statSync(alvo);
  const cache = path.join(require('os').tmpdir(), 'lotus-pdf-contratos');
  const chave = crypto.createHash('sha1').update(`${alvo}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 20);
  const pronto = path.join(cache, `${chave}.pdf`);
  if (!fs.existsSync(pronto)) {
    const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lotus-conv-'));
    try {
      const copia = path.join(tmp, `${chave}${path.extname(alvo).toLowerCase()}`);
      fs.copyFileSync(alvo, copia);
      const pdf = copia.replace(/\.[^.]+$/, '.pdf');
      for (const bin of ['soffice', ...(process.platform === 'win32' ? ['C:\\Program Files\\LibreOffice\\program\\soffice.exe'] : [])]) {
        try { require('child_process').execFileSync(bin, ['--headless', '--convert-to', 'pdf', '--outdir', tmp, copia], { stdio: 'ignore', timeout: 120000 }); } catch { /* tenta o próximo */ }
        if (fs.existsSync(pdf)) break;
      }
      if (!fs.existsSync(pdf)) throw new Error('Não consegui converter este documento para PDF.');
      fs.mkdirSync(cache, { recursive: true });
      fs.copyFileSync(pdf, pronto);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  return { nome, conteudo: fs.readFileSync(pronto) };
}
const disposicao = (nome) => `attachment; filename="${nome.normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '')}"; filename*=UTF-8''${encodeURIComponent(nome)}`;

// ---------------------------------------------------------------------------
// Dados do casal (painel Casais, só admin): nomes, data, horário, local, convidados e contratante.
// Grava no contrato (.txt) e no cadastro do cliente; o documento assinado não muda.
// ---------------------------------------------------------------------------
const CAMPOS_CASAL = {
  contrato: { evento_nomes: 'Nomes', evento_data: 'Data do casamento', evento_periodo: 'Período previsto', evento_horario: 'Horário', evento_local: 'Local', convidados: 'Convidados' },
  cliente: { nome: 'Contratante', cpf_cnpj: 'CPF/CNPJ', email: 'E-mail', telefone: 'Telefone' },
};
function dadosDoCasal(pedidoArquivo) {
  const { arquivo, campos, cliente, cliente2 } = contratoDe(pedidoArquivo);
  const pega = (fonte, chaves) => Object.fromEntries(Object.keys(chaves).map((k) => [k, String(fonte[k] ?? '')]));
  const cli = pega(cliente, CAMPOS_CASAL.cliente);
  if (!cli.cpf_cnpj && cliente.cpf) cli.cpf_cnpj = String(cliente.cpf);
  const cli2 = pega(cliente2, CAMPOS_CASAL.cliente);
  if (!cli2.cpf_cnpj && cliente2.cpf) cli2.cpf_cnpj = String(cliente2.cpf);
  const acessos = AUTH.ativo ? AUTH.usuarios.listar().filter((u) => u.papel === 'casal' && u.casal === arquivo).map((u) => u.email) : [];
  return { arquivo, numero_os: campos.numero_os || '', contrato: pega(campos, CAMPOS_CASAL.contrato), cliente: cli, cliente2: cli2, tem_cadastro: Boolean(campos.cliente), tem_cliente2: Boolean(campos.cliente2), acessos };
}
function salvarDadosCasal(pedidoArquivo, corpo) {
  const { arquivo, campos, cliente, cliente2 } = contratoDe(pedidoArquivo);
  const limpa = (v, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const novoC = {}; const novoCli = {};
  for (const k of Object.keys(CAMPOS_CASAL.contrato)) if (corpo.contrato && k in corpo.contrato) novoC[k] = limpa(corpo.contrato[k], k === 'evento_local' ? 300 : 200);
  for (const k of Object.keys(CAMPOS_CASAL.cliente)) if (corpo.cliente && k in corpo.cliente) novoCli[k] = limpa(corpo.cliente[k]);
  if (/^\d{4}-\d{2}-\d{2}$/.test(novoC.evento_data || '')) novoC.evento_data = novoC.evento_data.split('-').reverse().join('/');
  if (novoC.evento_data) novoC.evento_periodo = '';
  // só valida (e grava) o que mudou: valor antigo em outro formato continua como estava
  const cliAtual0 = { ...cliente, cpf_cnpj: cliente.cpf_cnpj || cliente.cpf || '' };
  for (const k of Object.keys(novoC)) if (String(campos[k] ?? '') === novoC[k]) delete novoC[k];
  for (const k of Object.keys(novoCli)) if (String(cliAtual0[k] ?? '') === novoCli[k]) delete novoCli[k];
  // validação
  if ('evento_nomes' in novoC && !novoC.evento_nomes) throw new Error('Informe os nomes do casal.');
  if (novoC.evento_data) {
    let d; try { d = parseData(novoC.evento_data); } catch { d = null; }
    if (!d || Number.isNaN(d.getTime()) || d.getFullYear() < 2000 || d.getFullYear() > 2100) throw new Error('Data do casamento inválida (use DD/MM/AAAA).');
  }
  if (novoC.evento_horario && !/^\d{1,2}(:|h)\d{2}$|^\d{1,2}h$/i.test(novoC.evento_horario)) throw new Error('Horário inválido (ex.: 16:30).');
  if (novoC.convidados && !/^\d{1,5}$/.test(novoC.convidados)) throw new Error('Convidados: só o número.');
  if (novoCli.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(novoCli.email)) throw new Error('E-mail inválido.');
  if (novoCli.email) novoCli.email = novoCli.email.toLowerCase();
  if (novoCli.cpf_cnpj && ![11, 14].includes(novoCli.cpf_cnpj.replace(/\D/g, '').length)) throw new Error('CPF/CNPJ inválido (11 ou 14 números).');
  // segundo contratante (contrato em nome dos dois): mesmas regras; para incluir, nome e CPF
  const novoCli2 = {};
  for (const k of Object.keys(CAMPOS_CASAL.cliente)) if (corpo.cliente2 && k in corpo.cliente2) novoCli2[k] = limpa(corpo.cliente2[k]);
  const cli2Atual = { ...cliente2, cpf_cnpj: cliente2.cpf_cnpj || cliente2.cpf || '' };
  for (const k of Object.keys(novoCli2)) if (String(cli2Atual[k] ?? '') === novoCli2[k]) delete novoCli2[k];
  if (Object.keys(novoCli2).length) {
    const final2 = { ...cli2Atual, ...novoCli2 };
    if (!final2.nome || !final2.cpf_cnpj) throw new Error('Para incluir o segundo contratante, informe nome e CPF.');
    if (novoCli2.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(novoCli2.email)) throw new Error('E-mail do segundo contratante inválido.');
    if (novoCli2.email) novoCli2.email = novoCli2.email.toLowerCase();
    if (novoCli2.cpf_cnpj && ![11, 14].includes(novoCli2.cpf_cnpj.replace(/\D/g, '').length)) throw new Error('CPF/CNPJ do segundo contratante inválido (11 ou 14 números).');
  }
  // o que mudou
  const antes = {}; const depois = {}; const rotulos = [];
  const cliAtual = { ...cliente, cpf_cnpj: cliente.cpf_cnpj || cliente.cpf || '' };
  for (const [k, v] of Object.entries(novoC)) if (String(campos[k] ?? '') !== v) { antes[k] = campos[k] || ''; depois[k] = v; rotulos.push(CAMPOS_CASAL.contrato[k]); }
  for (const [k, v] of Object.entries(novoCli)) if (String(cliAtual[k] ?? '') !== v) { antes[`cliente.${k}`] = cliAtual[k] || ''; depois[`cliente.${k}`] = v; rotulos.push(CAMPOS_CASAL.cliente[k]); }
  for (const [k, v] of Object.entries(novoCli2)) { antes[`cliente2.${k}`] = cli2Atual[k] || ''; depois[`cliente2.${k}`] = v; rotulos.push(`${CAMPOS_CASAL.cliente[k]} (2º contratante)`); }
  if (!rotulos.length) throw new Error('Nada foi alterado.');
  const motivo = motivoObrigatorio(corpo.motivo);
  const avisos = [];
  // cadastro do cliente (cria se o contrato não tiver)
  const mudouCli = Object.keys(depois).some((k) => k.startsWith('cliente.'));
  let campoCliente = campos.cliente;
  if (mudouCli) {
    if (!campoCliente) {
      const base = nomeArquivo(novoCli.nome || cliente.nome || campos.evento_nomes || arquivo).replace(/\.txt$/, '');
      let nomeCli = `${base}.txt`;
      for (let i = 2; fs.existsSync(path.join(DIR_CLIENTES, nomeCli)); i += 1) nomeCli = `${base}-${i}.txt`;
      campoCliente = nomeCli.replace(/\.txt$/, '');
    }
    const arqCli = path.join(DIR_CLIENTES, nomeArquivo(campoCliente));
    const atual = fs.existsSync(arqCli) ? lerTxt(arqCli) : {};
    const outros = listarTxt(DADOS).filter((c) => c.arquivo !== arquivo && c.campos.cliente && nomeArquivo(c.campos.cliente) === nomeArquivo(campoCliente));
    if (outros.length) avisos.push(`O cadastro de ${atual.nome || 'contratante'} também é usado em ${outros.map((c) => c.campos.evento_nomes || c.arquivo).join(', ')} — a mudança vale lá também.`);
    const gravar = { ...atual, ...novoCli };
    if (gravar.cpf_cnpj) delete gravar.cpf;
    fs.mkdirSync(DIR_CLIENTES, { recursive: true });
    fs.writeFileSync(arqCli, paraTxt(gravar, `Cliente: ${gravar.nome || ''}`));
  }
  // cadastro do segundo contratante (cria se ainda não houver)
  let campoCliente2 = campos.cliente2;
  if (Object.keys(novoCli2).length) {
    if (!campoCliente2) {
      const base = nomeArquivo(novoCli2.nome || 'segundo-contratante').replace(/\.txt$/, '');
      let nomeCli = `${base}.txt`;
      for (let i = 2; fs.existsSync(path.join(DIR_CLIENTES, nomeCli)); i += 1) nomeCli = `${base}-${i}.txt`;
      campoCliente2 = nomeCli.replace(/\.txt$/, '');
    }
    const arqCli2 = path.join(DIR_CLIENTES, nomeArquivo(campoCliente2));
    const gravar2 = { ...(fs.existsSync(arqCli2) ? lerTxt(arqCli2) : {}), ...novoCli2 };
    if (gravar2.cpf_cnpj) delete gravar2.cpf;
    fs.mkdirSync(DIR_CLIENTES, { recursive: true });
    fs.writeFileSync(arqCli2, paraTxt(gravar2, `Cliente: ${gravar2.nome || ''}`));
    if (!campos.cliente2) avisos.push('Segundo contratante incluído. Para sair no contrato, gere o contrato de novo em Contratos (o número continua o mesmo).');
  }
  // contrato
  const novoContrato = { ...campos, ...novoC, ...(campoCliente ? { cliente: campoCliente } : {}), ...(campoCliente2 ? { cliente2: campoCliente2 } : {}) };
  if (novoContrato.evento_data) delete novoContrato.evento_periodo;
  fs.writeFileSync(path.join(DADOS, arquivo), paraTxt(novoContrato, `Contrato: ${novoContrato.evento_nomes}`));
  // roteiro/checklist do dia: acompanha o contrato onde ainda estava igual ao que veio dele
  try {
    const evento = ev.carregarEvento(DADOS, arquivo, campos, cliente);
    if (evento.atualizado_em) {
      const velho = ev.novoEvento(campos, cliente); const novo = ev.novoEvento(novoContrato, { ...cliente, ...novoCli });
      let mexeu = false;
      for (const k of ['hora_cerimonia', 'local_cerimonia', 'local_recepcao', 'convidados']) {
        if ((evento.info || {})[k] === velho.info[k] && velho.info[k] !== novo.info[k]) { evento.info[k] = novo.info[k]; mexeu = true; }
      }
      for (const p of ['noiva', 'noivo']) {
        const e = (evento.casal || {})[p] || {}; const a = velho.casal[p]; const b = novo.casal[p];
        for (const k of ['nome', 'telefone', 'email']) if (e[k] === a[k] && a[k] !== b[k]) { e[k] = b[k]; mexeu = true; }
      }
      if (mexeu) ev.salvarEvento(DADOS, arquivo, evento);
    }
  } catch (e) { avisos.push(`Roteiro do dia não atualizado: ${e.message}`); }
  if (depois['cliente.email'] !== undefined && AUTH.ativo) {
    const acessos = AUTH.usuarios.listar().filter((u) => u.papel === 'casal' && u.casal === arquivo && u.email !== depois['cliente.email']);
    if (acessos.length) avisos.push(`O casal já entrou antes com ${acessos.map((u) => u.email).join(', ')} — esse acesso continua valendo. Para tirar, use Usuários.`);
  }
  anotar({ acao: 'casal:dados', casal: `${novoContrato.numero_os || ''} · ${novoContrato.evento_nomes || ''}`, resumo: `Dados do casal alterados (${rotulos.join(', ')}). Motivo: ${motivo}`, antes, depois });
  return { avisos, alterados: rotulos };
}

/** Casal do acesso: o casal só vê o próprio evento; admin/equipe escolhem pelo endereço (prévia). */
// ---------------------------------------------------------------------------
// Lista de convidados (área do casal › Convidados)
// ---------------------------------------------------------------------------
const dataDoEvento = (campos) => { try { return campos.evento_data ? parseData(campos.evento_data) : null; } catch { return null; } };
const ehCasal = (u) => Boolean(u && u.papel === 'casal');

function convidadosDoCasal(arquivo, campos, equipe = true) {
  const { convidados: lista, atualizado_em } = conv.carregar(DADOS, arquivo);
  const pz = conv.prazo(dataDoEvento(campos));
  return {
    lista: conv.ordenar(lista), resumo: conv.resumo(lista, campos.convidados), lados: conv.ladosDoCasal(campos.evento_nomes),
    prazo: pz, pode_editar: equipe || pz.aberta, limite: conv.LIMITE, atualizado_em, opcoes: conv.OPCOES,
  };
}

const resumoConvidado = (c) => (c ? { nome: c.nome, confirmacao: c.confirmacao, lado: c.lado, grupo: c.grupo, categoria: c.categoria, mesa: c.mesa || '' } : undefined);

/** Incluir, editar, confirmar, apagar (com motivo) ou colar da planilha. O casal só mexe até o fim da antevéspera. */
function operarConvidados(pedidoArquivo, corpo, usuario) {
  const { arquivo, campos } = contratoDe(pedidoArquivo);
  const lang = idiomas.valido(corpo.idioma) || 'pt';
  const doCasal = ehCasal(usuario);
  if (doCasal && !conv.prazo(dataDoEvento(campos)).aberta) throw new Error(idiomas.t(lang, 'conv.fechada'));
  const lista = conv.carregar(DADOS, arquivo).convidados.map((c) => ({ ...c }));
  const casal = `${campos.numero_os || ''} · ${campos.evento_nomes || ''}`;
  const agora = new Date().toISOString();
  const marca = doCasal ? { editado_por: 'casal' } : { editado_por: 'equipe' };
  const achar = (id) => { const x = lista.find((c) => c.id === String(id || '')); if (!x) throw new Error(idiomas.t(lang, 'conv.nao_achado')); return x; };
  const op = corpo.op || 'salvar';
  let resultado = {};
  if (op === 'salvar') {
    const dados = corpo.convidado || {};
    if (!String(dados.nome || '').trim()) throw new Error(idiomas.t(lang, 'conv.nome'));
    if (dados.id) {
      const x = achar(dados.id); const antes = resumoConvidado(x);
      Object.assign(x, conv.normalizar(dados, x), { atualizado_em: agora, ...marca });
      anotar({ acao: 'convidados:editar', casal, resumo: `Convidado alterado: ${x.nome}`, antes, depois: resumoConvidado(x), dados: { op } });
    } else {
      if (lista.length >= conv.LIMITE) throw new Error(idiomas.t(lang, 'conv.limite'));
      const c = { id: conv.novoId(), ...conv.normalizar(dados), criado_por: doCasal ? 'casal' : 'equipe', criado_em: agora };
      lista.push(c);
      anotar({ acao: 'convidados:incluir', casal, resumo: `Convidado incluído: ${c.nome}`, depois: resumoConvidado(c), dados: { op } });
    }
  } else if (op === 'confirmacao') {
    const x = achar(corpo.id); const antes = resumoConvidado(x);
    Object.assign(x, conv.normalizar({ confirmacao: corpo.confirmacao }, x), { atualizado_em: agora, ...marca });
    anotar({ acao: 'convidados:confirmacao', casal, resumo: `Confirmação de ${x.nome}: ${conv.ROTULO.confirmacao[x.confirmacao]}`, antes, depois: resumoConvidado(x), dados: { op } });
  } else if (op === 'apagar') {
    const x = achar(corpo.id);
    const motivo = motivoObrigatorio(corpo.motivo);
    lista.splice(lista.indexOf(x), 1);
    anotar({ acao: 'convidados:apagar', casal, resumo: `Convidado retirado da lista: ${x.nome}. Motivo: ${motivo}`, antes: resumoConvidado(x), dados: { op } });
  } else if (op === 'importar') {
    let lidos;
    try { lidos = conv.lerColado(corpo.texto, conv.ladosDoCasal(campos.evento_nomes)).convidados; } catch { throw new Error(idiomas.t(lang, 'conv.sem_nome')); }
    if (!lidos.length) throw new Error(idiomas.t(lang, 'conv.nada'));
    if (lista.length + lidos.length > conv.LIMITE * 2) throw new Error(idiomas.t(lang, 'conv.limite'));
    try { resultado = conv.juntar(lista, lidos, doCasal ? 'casal' : 'equipe'); } catch { throw new Error(idiomas.t(lang, 'conv.limite')); }
    anotar({ acao: 'convidados:importar', casal, resumo: `Convidados colados da planilha: ${resultado.incluidos} novos, ${resultado.atualizados} atualizados`, dados: { op, linhas: lidos.length } });
  } else throw new Error('Operação inválida.');
  conv.gravar(DADOS, arquivo, lista);
  return resultado;
}

// ---------------------------------------------------------------------------
// Degustações de buffet (/degustacoes): a equipe cria e fecha; o casal e a equipe avaliam ao mesmo tempo
// ---------------------------------------------------------------------------
/** Degustação pelo id. O casal só acha as do próprio evento. */
function degustacaoDe(id, u, idioma) {
  const d = deg.carregar(DADOS, id);
  if (!d || (ehCasal(u) && d.arquivo !== nomeArquivo(casalDe(u)))) throw new Error(idiomas.t(idioma, 'deg.nao_achada'));
  return d;
}
function casalDaDegustacao(d) {
  try { const { campos } = contratoDe(d.arquivo); return { nomes: campos.evento_nomes || '', numero: campos.numero_os || '', evento_data: campos.evento_data || '' }; } catch { return { nomes: '', numero: '', evento_data: '' }; }
}
function verDegustacao(d, u) {
  const c = casalDaDegustacao(d); const equipe = !ehCasal(u);
  return {
    id: d.id, rev: d.rev, ...c, buffet: d.buffet, data: d.data, valor_pessoa: d.valor_pessoa || null, inclui: d.inclui || '', situacao: d.situacao, pessoas: d.pessoas.map((p) => ({ ...p, avaliou: deg.pessoaAvaliou(d, p.id) })),
    ...deg.resultado(d), equipe, pode_apagar: !u || u.papel === 'admin', pode_editar: d.situacao === 'aberta',
    relatorio: equipe ? d.relatorio : null, ...(equipe ? { arquivo: d.arquivo, texto: deg.paraTexto(d.categorias) } : {}),
  };
}
const resumoDegustacao = (d) => { const { total, avaliados, escolhidos } = deg.resultado(d); return { id: d.id, ...casalDaDegustacao(d), buffet: d.buffet, data: d.data, situacao: d.situacao, total, avaliados, escolhidos }; };
const casalTxt = (d) => { const c = casalDaDegustacao(d); return `${c.numero} · ${c.nomes}`; };

/** Notas, escolhas, ajustes e pessoas: casal e equipe, enquanto a degustação está aberta. */
function avaliarDegustacao(corpo, u) {
  const lang = idiomas.valido(corpo.idioma) || 'pt';
  const d = degustacaoDe(corpo.id, u, lang);
  if (d.situacao !== 'aberta') throw new Error(idiomas.t(lang, 'deg.fechada'));
  const casal = casalTxt(d); let extra = {};
  switch (corpo.op) {
    // notas e textos mudam a cada toque: ficam no arquivo da degustação, não no registro de alterações
    case 'nota': deg.avaliar(d, corpo.prato, corpo.pessoa, { n: corpo.n, obs: corpo.obs }); anotar({ sem_registro: true }); break;
    case 'ajuste': deg.ajustar(d, corpo.prato, corpo.texto); anotar({ sem_registro: true }); break;
    case 'escolha': {
      const p = deg.escolher(d, corpo.prato, corpo.valor);
      anotar({ acao: 'degustacao:escolha', casal, resumo: `Degustação ${d.buffet}: ${p.nome} ${({ sim: 'escolhido', nao: 'recusado' })[corpo.valor] || 'sem escolha'}`, dados: { id: d.id } }); break;
    }
    case 'pessoa': {
      const p = deg.salvarPessoa(d, { id: corpo.id_pessoa, nome: corpo.nome }); extra = { pessoa: p.id };
      anotar({ acao: 'degustacao:pessoa', casal, resumo: `Degustação ${d.buffet}: avaliador ${corpo.id_pessoa ? 'renomeado para' : ''} ${p.nome}`.replace(/ +/g, ' '), dados: { id: d.id } }); break;
    }
    case 'tirar_pessoa': {
      if (deg.pessoaAvaliou(d, corpo.pessoa)) { if (ehCasal(u)) throw new Error(idiomas.t(lang, 'deg.tem_notas')); motivoObrigatorio(corpo.motivo); }
      const p = deg.tirarPessoa(d, corpo.pessoa);
      anotar({ acao: 'degustacao:pessoa', casal, resumo: `Degustação ${d.buffet}: avaliador retirado: ${p.nome}`, dados: { id: d.id } }); break;
    }
    case 'tirar_foto': delete d.fotos[deg.acharPrato(d, corpo.prato).prato.id]; anotar({ acao: 'degustacao:foto', casal, resumo: `Degustação ${d.buffet}: foto retirada`, dados: { id: d.id } }); break;
    default: throw new Error('Operação inválida.');
  }
  deg.gravar(DADOS, d);
  return { ...verDegustacao(d, u), ...extra };
}

/** Criar, corrigir dados e cardápio, finalizar/reabrir, relatório na pasta do casal e apagar (só admin): só a equipe. */
async function gerirDegustacao(corpo, u) {
  if (corpo.op === 'criar') {
    const { arquivo, campos } = contratoDe(corpo.arquivo);
    const d = deg.criar({ arquivo, buffet: corpo.buffet, data: corpo.data, valor_pessoa: corpo.valor_pessoa, inclui: corpo.inclui, texto: corpo.texto, nomes: conv.ladosDoCasal(campos.evento_nomes), autor: u?.email || 'computador' });
    if (corpo.guardar) deg.guardarCardapio(DADOS, d.buffet, d.categorias);
    deg.gravar(DADOS, d);
    anotar({ acao: 'degustacao:criar', casal: casalTxt(d), resumo: `Degustação criada: ${d.buffet}`, dados: { id: d.id } });
    return verDegustacao(d, u);
  }
  const d = degustacaoDe(corpo.id, u, 'pt'); const casal = casalTxt(d);
  if (corpo.op === 'editar') {
    if (d.situacao !== 'aberta') throw new Error('A degustação está finalizada. Reabra para mudar.');
    const base = deg.dadosBasicos(corpo);
    const { saem, aplicar } = deg.trocarCardapio(d, deg.lerCardapio(corpo.texto));
    if (saem.length && !corpo.motivo) return { confirmar: saem.map((p) => p.nome) };
    if (saem.length) motivoObrigatorio(corpo.motivo);
    aplicar(); Object.assign(d, base);
    if (corpo.guardar) deg.guardarCardapio(DADOS, d.buffet, d.categorias);
    anotar({ acao: 'degustacao:editar', casal, resumo: `Degustação ${d.buffet}: dados e cardápio alterados${saem.length ? `; saíram: ${saem.map((p) => p.nome).join(', ')}` : ''}`, dados: { id: d.id } });
  } else if (corpo.op === 'finalizar' || corpo.op === 'reabrir') {
    d.situacao = corpo.op === 'finalizar' ? 'finalizada' : 'aberta';
    anotar({ acao: `degustacao:${corpo.op}`, casal, resumo: `Degustação ${d.buffet} ${corpo.op === 'finalizar' ? 'finalizada' : 'reaberta'}`, dados: { id: d.id } });
  } else if (corpo.op === 'relatorio') {
    const { nomes, numero } = casalDaDegustacao(d);
    const buf = await deg.gerarPdf(DADOS, d, { nomes, numero });
    const { pasta } = acharPastaCasal(DIR_GERADOS, numero, nomes);
    fs.mkdirSync(pasta, { recursive: true });
    // o mesmo nome: gerar de novo troca o relatório (o Drive guarda as versões); se estiver aberto no Windows, sai com a hora
    let nome = nomeRelatorioDeg(d);
    try { fs.writeFileSync(path.join(pasta, nome), buf); } catch { nome = nome.replace(/\.pdf$/, `${carimboArquivo()}.pdf`); fs.writeFileSync(path.join(pasta, nome), buf); }
    const atual = deg.carregar(DADOS, d.id) || d; // alguém pode ter dado nota enquanto o PDF era montado
    atual.relatorio = { em: new Date().toISOString(), nome, pasta: path.basename(pasta) };
    anotar({ acao: 'degustacao:relatorio', casal, resumo: `Relatório da degustação salvo na pasta do casal: ${nome}`, dados: { id: d.id } });
    return verDegustacao(deg.gravar(DADOS, atual), u);
  } else if (corpo.op === 'apagar') {
    if (u && u.papel !== 'admin') throw new Error('Só o admin apaga uma degustação.');
    const motivo = motivoObrigatorio(corpo.motivo);
    deg.apagar(DADOS, d);
    anotar({ acao: 'degustacao:apagar', casal, resumo: `Degustação apagada: ${d.buffet}. Motivo: ${motivo}`, dados: { id: d.id } });
    return { ok: true };
  } else throw new Error('Operação inválida.');
  return verDegustacao(deg.gravar(DADOS, d), u);
}
const nomeRelatorioDeg = (d) => `Relatório da degustação - ${d.buffet} - ${casalDaDegustacao(d).nomes || 'casal'}.pdf`.replace(/[\\/:*?"<>|]/g, ' ').replace(/ +/g, ' ');

const listaParaChecklist = (arquivo, campos) => ({ lista: conv.carregar(DADOS, arquivo).convidados, lados: conv.ladosDoCasal(campos.evento_nomes), limite: campos.convidados });

// ---------------------------------------------------------------------------
// Geração automática: checklist do evento 7 dias antes e lista final de convidados na véspera
// ---------------------------------------------------------------------------
// Estado em _DADOS DO SISTEMA/automaticos/estado.json (por contrato + data do evento): cada etapa roda uma vez só,
// mesmo com o Lotus aberto em mais de um lugar (servidor e PCs), e roda de novo se a data do evento mudar.
const ARQ_AUTOMATICOS = () => path.join(DADOS, 'automaticos', 'estado.json');
const DIAS_CHECKLIST = 7;
const carimboArquivo = () => { const d = new Date(); const p = (x) => String(x).padStart(2, '0'); return ` (${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(d.getHours())}h${p(d.getMinutes())})`; };

function gerarAutomatico(arquivoTxt, etapa) {
  const { arquivo, campos, cliente } = contratoDe(arquivoTxt);
  const { pasta } = acharPastaCasal(DIR_GERADOS, campos.numero_os, campos.evento_nomes);
  const evento = ev.carregarEvento(DADOS, arquivo, campos, cliente);
  const vertente = evento.vertente || (/^s/i.test(campos.destination || '') ? 'destination' : 'padrao');
  const lista = listaParaChecklist(arquivo, campos);
  const arquivos = [];
  const ck = gravarChecklistEvento(campos, { ...evento, vertente }, pasta, { novaVersao: true, destination: vertente === 'destination', convidados: lista, forcar: true });
  arquivos.push(...(ck.arquivos || []));
  if (lista.lista.length) {
    const nomes = String(campos.evento_nomes || 'casal').replace(/[\\/:*?"<>|]/g, '').trim();
    const sufixo = etapa === 'vespera' ? ' (final)' : ' (7 dias antes)';
    let alvo = path.join(pasta, `LISTA DE CONVIDADOS - ${nomes}${sufixo}.xlsx`);
    if (fs.existsSync(alvo)) alvo = path.join(pasta, `LISTA DE CONVIDADOS - ${nomes}${sufixo}${carimboArquivo()}.xlsx`);
    fs.mkdirSync(pasta, { recursive: true });
    fs.writeFileSync(alvo, planilhaConvidados(arquivo, campos, etapa === 'vespera' ? 'LISTA FINAL DE CONVIDADOS' : 'LISTA DE CONVIDADOS'));
    arquivos.push(alvo);
  }
  return { arquivo, campos, pasta, arquivos, pendencias: ck.pendencias || [], convidados: conv.resumo(lista.lista, campos.convidados) };
}

async function avisarAutomatico(r, etapa) {
  const nomes = r.campos.evento_nomes || r.arquivo;
  const quando = etapa === 'vespera' ? 'amanhã' : `em ${DIAS_CHECKLIST} dias`;
  const c = r.convidados;
  const linhas = [
    `${nomes} (${r.campos.numero_os || ''}) — casamento ${quando}, ${r.campos.evento_data}.`,
    etapa === 'vespera' ? 'Lista final de convidados e nova versão do checklist do evento gerados na pasta do casal.' : 'Checklist do evento gerado na pasta do casal.',
    c.total ? `Convidados: ${c.convidados} na lista, ${c.confirmados} confirmados, ${c.aguardando} sem resposta.` : 'O casal ainda não preencheu a lista de convidados.',
    r.pendencias.length ? `Falta preencher no checklist (${r.pendencias.length}): ${r.pendencias.slice(0, 6).join('; ')}${r.pendencias.length > 6 ? '…' : ''}` : 'Checklist sem pendências.',
  ];
  const link = `${URL_LOTUS}/checklist?contrato=${encodeURIComponent(r.arquivo)}`;
  const titulo = etapa === 'vespera' ? `Véspera: ${nomes}` : `Checklist gerado: ${nomes}`;
  const res = { aviso: await avisos.enviar(DADOS, { titulo, texto: linhas.join('\n'), link }).catch((e) => ({ erro: e.message })) };
  if (emailAlertas()) {
    const anexos = r.arquivos.filter((a) => /\.(docx|xlsx)$/i.test(a) && fs.statSync(a).size < 4e6).map((a) => ({
      nome: path.basename(a), base64: fs.readFileSync(a).toString('base64'),
      tipo: /xlsx$/i.test(a) ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }));
    const esc = (t) => String(t).replace(/[&<>]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[x]));
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#2b2220">${linhas.map((l) => `<p>${esc(l)}</p>`).join('')}<p><a href="${link}">Abrir no Lotus</a></p></div>`;
    res.email = await planilhaGoogle.chamar(DADOS, 'email', { assunto: titulo, html, texto: `${linhas.join('\n')}\n${link}`, para: emailAlertas(), nome_remetente: 'Lotus', anexos })
      .catch((e) => ({ erro: e.message }));
  }
  return res;
}

let AUTOMATICOS_RODANDO = false;
async function rodarAutomaticos(hoje = new Date()) {
  if (AUTOMATICOS_RODANDO) return [];
  AUTOMATICOS_RODANDO = true;
  const feitos = [];
  try {
    const h0 = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
    for (const c of listarTxt(DADOS).filter((x) => x.campos.numero_os && x.campos.evento_data)) {
      const data = dataDoEvento(c.campos); if (!data) continue;
      const dias = Math.round((data - h0) / 864e5);
      if (dias < 0 || dias > DIAS_CHECKLIST) continue;
      // até a véspera: checklist da semana; na véspera (ou no dia, se o Lotus não abriu antes): lista final + checklist atualizado
      const etapa = dias <= 1 ? 'vespera' : 'semana';
      {
        // relê o estado a cada passo: outro Lotus aberto (servidor ou outro PC) pode ter feito antes
        const estado = lerJson(ARQ_AUTOMATICOS(), {});
        const chave = `${c.arquivo}|${c.campos.evento_data}`;
        const e = estado[chave] || {};
        if (e[etapa]) continue;
        e[etapa] = { em: new Date().toISOString(), por: os.hostname(), andamento: true };
        estado[chave] = e;
        fs.mkdirSync(path.dirname(ARQ_AUTOMATICOS()), { recursive: true });
        fs.writeFileSync(ARQ_AUTOMATICOS(), JSON.stringify(estado, null, 2));
        let r;
        try {
          r = gerarAutomatico(c.arquivo, etapa);
          const av = await avisarAutomatico(r, etapa);
          e[etapa] = { em: new Date().toISOString(), por: os.hostname(), arquivos: r.arquivos.map((a) => path.basename(a)), pendencias: r.pendencias.length, avisos: av };
          registro.registrar(DADOS, { quem: 'Lotus (automático)', papel: 'sistema', acao: `automatico:${etapa}`, casal: `${c.campos.numero_os} · ${c.campos.evento_nomes || ''}`,
            resumo: `${etapa === 'vespera' ? 'Véspera: lista final de convidados e checklist' : 'Checklist do evento (7 dias antes)'} gerado: ${r.arquivos.map((a) => path.basename(a)).join(', ')}` });
          feitos.push({ arquivo: c.arquivo, etapa, arquivos: r.arquivos.map((a) => path.basename(a)), pendencias: r.pendencias.length });
        } catch (err) {
          e[etapa] = { em: new Date().toISOString(), por: os.hostname(), erro: err.message };
          feitos.push({ arquivo: c.arquivo, etapa, erro: err.message });
        }
        const atual = lerJson(ARQ_AUTOMATICOS(), {});
        atual[chave] = { ...(atual[chave] || {}), [etapa]: e[etapa] };
        fs.writeFileSync(ARQ_AUTOMATICOS(), JSON.stringify(atual, null, 2));
      }
    }
  } finally { AUTOMATICOS_RODANDO = false; }
  return feitos;
}

/** Planilha .xlsx da lista (download e pasta do casal). */
function planilhaConvidados(arquivo, campos, titulo) {
  const lista = conv.carregar(DADOS, arquivo).convidados;
  return conv.planilha(lista, { nomes: campos.evento_nomes || '', data: campos.evento_data || '', lados: conv.ladosDoCasal(campos.evento_nomes), titulo, limite: campos.convidados });
}

function casalDe(usuario, arquivoPedido) {
  const arq = usuario && usuario.papel === 'casal' ? usuario.casal : arquivoPedido;
  if (!arq) throw new Error('Nenhum casal ligado a este acesso.');
  return arq;
}

/** Tudo o que o casal vê na área do casal: preparativos (editáveis) e fornecedores/pagamentos (só leitura). */
function meuEvento(pedidoArquivo, { carregarFin = null, admin = false, idioma = 'pt', equipe = true } = {}) {
  const lang = idiomas.valido(idioma) || 'pt';
  const tr = (txt) => idiomas.tarefa(txt, lang);
  const { arquivo, campos, cliente, cliente2 } = contratoDe(pedidoArquivo);
  const evento = ev.carregarEvento(DADOS, arquivo, campos, cliente);
  const vertente = evento.vertente || (/^s/i.test(campos.destination || '') ? 'destination' : 'padrao');
  const ck = /^AS/i.test(campos.numero_os || '') ? montarChecklist(campos, vertente, undefined, evento) : null;
  const f = carregarFin ? carregarFin(arquivo) : fin.carregar(DADOS, arquivo);
  // no painel da Tayná a assessoria aparece à parte (recebimento); o casal vê a linha dela com os fornecedores
  const r = f ? fin.resumo(admin ? { ...f, itens: (f.itens || []).filter((i) => !gestao.ehTayna(i)) } : f) : null;
  const rotuloEtapa = (m) => (m === 1 ? '1 MÊS ANTES' : `${m} MESES ANTES`);
  const tarefa = (i, sec) => ({ chave: i.chave, texto: tr(i.texto), concluida: i.concluida, status: i.status || '', obs: i.obs || '',
    atrasada: Boolean(i.atrasada), fornecedor: i.fornecedor || '', pelo_casal: i.editado_por === 'casal',
    propria: Boolean(i.propria), id: i.id || '', criada_por: i.criada_por || '',
    etapa: sec ? sec.rotulo : rotuloEtapa(Number(i.mes_base) || 1), etapa_meses: sec ? sec.meses : Number(i.mes_base) || 1, prazo: sec ? sec.fim || '' : '' });
  const cadastros = new Map(fin.listarFornecedores(DADOS).map((c) => [c.id, c]));
  const recebimento = admin ? gestao.recebimentoCasal(arquivo, campos, f) : null;
  const dataEvento = fin.dataDe(campos.evento_data) || '';
  const saida = {
    arquivo,
    evento: ck ? ck.evento : { numero_os: campos.numero_os || '', nomes: campos.evento_nomes || '', data: campos.evento_data || '', periodo: campos.evento_periodo || '', horario: campos.evento_horario || '', local: campos.evento_local || '' },
    status_tarefa: STATUS_TAREFA,
    cronograma: ck ? {
      ritmo: ck.ritmo,
      secoes: ck.secoes.map((sec) => ({ rotulo: sec.rotulo, meses: sec.meses, inicio: sec.inicio, fim: sec.fim, situacao: sec.situacao, itens: sec.itens.map((i) => tarefa(i, sec)) })),
      concluidas: ck.concluidas.map((i) => ({ ...tarefa(i), concluida_em: i.concluida_em || '' })),
    } : null,
    burndown: ck ? acomp.burndown(ck, evento) : null,
    alertas: acomp.alertas({ ck, resumoFin: r, recebimento, dataEvento, traduzir: tr }),
    idioma: lang,
    fornecedores: r ? r.itens.map((i) => {
      const cad = (i.fornecedor_id && cadastros.get(i.fornecedor_id)) || {};
      const c = i.calc;
      return {
        id: i.id, nome: i.nome, descricao: i.descricao || '', servico: cad.servico || '',
        contato: { responsavel: cad.responsavel || '', telefone: cad.telefone || '', email: cad.email || '', instagram: cad.instagram || '' },
        pagar_com: i.pix || fin.textoPagamento(cad.pagamento || {}),
        contratado: c.contratado, pago: c.pago, saldo: c.saldo, status: c.status,
        entrada: { prevista: c.entrada_prevista, paga: c.entrada_paga, vencimento: i.entrada?.data || '' },
        parcelas: { total: c.parcelas_total, pagas: c.parcelas_pagas, valor: c.valor_parcela },
        vencimentos: c.vencimentos, proxima: c.proxima || null, atrasadas: c.atrasadas.length,
        pagamentos: (i.pagamentos || []).map((p) => ({ data: p.data, valor: p.valor, tipo: p.tipo, numero: p.numero || null, forma: p.forma || '',
          comprovante: Boolean(p.comprovante), pelo_casal: Boolean(p.lancado_por) }))
          .sort((a, b) => String(b.data).localeCompare(String(a.data))),
      };
    }) : [],
    totais: r ? r.totais : null,
    proximos: r ? r.proximos.slice(0, 6) : [],
    atrasados: r ? r.atrasados : [],
    convidados: convidadosDoCasal(arquivo, campos, equipe),
    degustacoes: deg.listar(DADOS, arquivo).map((d) => ({ id: d.id, buffet: d.buffet, data: d.data, situacao: d.situacao, ...deg.comparativo(d) })),
  };
  if (admin) {
    const cat = pedidos.catalogo();
    const servicos = String(campos.servicos || '').split(/[,;]/).map((x) => x.trim()).filter(Boolean)
      .map((id) => (cat.find((c) => c.id === id) || {}).nome || id);
    saida.contrato = {
      numero_os: campos.numero_os || '', linha: /^CE/i.test(campos.numero_os || '') ? 'Cerimonial' : 'Assessoria',
      cliente: cliente.nome || campos.contratante_nome || '', email: cliente.email || campos.email || '',
      telefone: cliente.telefone || cliente.whatsapp || campos.telefone || '', cidade: cliente.cidade || '',
      servicos, local: campos.evento_local || '', convidados: campos.convidados || (evento.info && evento.info.convidados) || '',
      assinatura: campos.data_assinatura || '', valor_total: fin.valorDe(campos.valor_total) || null,
      destination: /^s/i.test(campos.destination || ''), vertente,
      acesso_casal: Boolean((cliente.email || campos.email) && String(cliente.cpf_cnpj || campos.cpf_cnpj || '').replace(/\D/g, '').length >= 11),
      cliente2: cliente2.nome || '', email2: cliente2.email || '', telefone2: cliente2.telefone || '',
      acesso_casal2: Boolean(cliente2.email && String(cliente2.cpf_cnpj || cliente2.cpf || '').replace(/\D/g, '').length >= 11),
    };
    saida.recebimento = recebimento ? { total: recebimento.total, recebido: recebimento.recebido, a_receber: recebimento.a_receber,
      percentual: recebimento.percentual ?? null, status: recebimento.status, proxima: recebimento.proxima || null, etapas: recebimento.etapas || [] } : null;
  }
  return saida;
}

/** O casal envia um pagamento com comprovante. Depois de enviado, só a Tayná pode corrigir ou retirar. */
async function pagamentoDoCasal(usuario, q, comprovante) {
  const arquivo = casalDe(usuario, q.get('arquivo'));
  const d = JSON.parse(q.get('dados') || '{}');
  if (!comprovante || !comprovante.conteudo || !comprovante.conteudo.length) throw new Error('Anexe o comprovante do pagamento.');
  const { arquivo: arq } = contratoDe(arquivo);
  const f = fin.carregar(DADOS, arq);
  const item = f && f.itens.find((i) => i.id === d.id && !i.removido);
  if (!item) throw new Error('Fornecedor não encontrado.');
  const limpo = { id: item.id, tipo: ['entrada', 'parcela', 'avulso'].includes(d.tipo) ? d.tipo : 'parcela', valor: d.valor, data: d.data,
    forma: String(d.forma || '').slice(0, 40), obs: String(d.obs || '').slice(0, 300), lancado_por: (usuario && usuario.email) || 'casal' };
  await enviarFinanceiro(new URLSearchParams({ arquivo: arq, op: 'pagamento', dados: JSON.stringify(limpo) }), comprovante);
  return meuEvento(arq, { idioma: q.get('idioma') });
}


const rotas = {
  // ---- Site: pedido de orçamento (público, sem login) ----
  'GET /api/publico/servicos': (q) => ({ servicos: pedidos.servicosDoSite(q.get('idioma') || 'pt') }),
  'GET /api/publico/horarios': async (q) => {
    const l = idiomas.valido(q.get('idioma')) || 'pt';
    return { horarios: (await horariosLivres()).map((h) => ({ ...h, rotulo: pedidos.rotuloHorario(h.inicio, l) })), whatsapp: pedidos.linkWhatsTayna({ nome: 'um casal', data: '' }) };
  },
  'POST /api/publico/orcamento': (q, corpo, usuario, req) => {
    if (corpo.site) return { ok: true, id: '00000000-000000', token: '' }; // robô (campo escondido preenchido): não grava
    const ip = limitar(req, 'orcamento', 6);
    const p = pedidos.criar(DADOS, corpo, { ip, navegador: req.headers['user-agent'] });
    processarPedido(p.id).catch(() => {});
    return { ok: true, ...pedidos.publico(p), whatsapp: pedidos.linkWhatsTayna(p) };
  },
  'POST /api/publico/agenda': async (q, corpo, usuario, req) => {
    limitar(req, 'agenda', 20);
    const p = pedidos.carregar(DADOS, String(corpo.id || ''));
    const ok = p && typeof corpo.token === 'string' && corpo.token.length === p.token.length
      && require('crypto').timingSafeEqual(Buffer.from(corpo.token), Buffer.from(p.token));
    if (!ok) throw new Error(idiomas.t(corpo.idioma, 'site.nao_encontrado'));
    const livres = await horariosLivres(true);
    if (!livres.some((h) => h.inicio === corpo.inicio)) throw new Error(idiomas.t(p.idioma, 'site.ocupado'));
    if (p.agenda && p.agenda.estado === 'confirmada') throw new Error(idiomas.t(p.idioma, 'site.ja_marcada'));
    const agora = new Date().toISOString();
    p.agenda = { inicio: corpo.inicio, pedido_em: agora, estado: 'aguardando' };
    // tendo vaga, já marca: evento na agenda Google da Tayná, sala do Meet e convite para o casal
    let r = {};
    try { r = await marcarReuniao(p); } catch (e) { r = { erro: e.message }; }
    if (r.ok) {
      p.agenda = { ...p.agenda, estado: 'confirmada', confirmada_em: agora, automatica: true, evento: r.evento || '', meet: r.meet || '' };
      if (p.estado === 'novo') p.estado = 'em_conversa';
      p.historico.push(`${agora} - Reunião marcada pelo casal em ${pedidos.rotuloHorario(corpo.inicio)}: evento na agenda Google${r.meet ? ' com Google Meet' : ''}; convite enviado para ${p.email}.`);
      CACHE_HORARIOS.t = 0;
    } else if (/compromisso/.test(r.erro || '')) {
      CACHE_HORARIOS.t = 0;
      throw new Error(idiomas.t(p.idioma, 'site.ocupado'));
    } else {
      p.agenda.erro_google = r.pendente ? 'Google não configurado' : (r.erro || '');
      p.historico.push(`${agora} - Casal pediu conversa em ${pedidos.rotuloHorario(corpo.inicio)} (não marcou sozinho: ${p.agenda.erro_google || 'sem resposta do Google'}; confirmar no Lotus).`);
    }
    pedidos.salvar(DADOS, p);
    avisarTayna(p, 'agenda').catch(() => {});
    if (emailAlertas()) {
      const a = pedidos.emailAlerta(p, 'agenda', URL_LOTUS);
      planilhaGoogle.chamar(DADOS, 'email', { ...a, para: emailAlertas(), nome_remetente: 'Lotus' })
        .then((r) => { const atual = pedidos.carregar(DADOS, p.id); atual.emails.agenda = r; pedidos.salvar(DADOS, atual); }).catch(() => {});
    }
    return { ok: true, rotulo: pedidos.rotuloHorario(corpo.inicio, p.idioma), confirmada: p.agenda.estado === 'confirmada', meet: p.agenda.meet || '' };
  },

  // ---- Agenda: datas ocupadas (site, sem nomes) e mês da equipe ----
  'GET /api/publico/datas': (q, c, u, req) => {
    limitar(req, 'datas', 120);
    return agenda.datasOcupadas(DADOS, listarTxt(DADOS));
  },
  'GET /api/agenda': async (q) => {
    const mesIso = q.get('mes') || agenda.hojeRecife().slice(0, 7);
    const google = await eventosGoogle(mesIso);
    return { ...agenda.mes(DADOS, listarTxt(DADOS), pedidos.listar(DADOS), mesIso, google.eventos || []),
      google: { ok: Boolean(google.ok), erro: google.erro || '', pendente: Boolean(google.pendente) } };
  },
  'POST /api/agenda/bloqueio': (q, corpo, u) => {
    const sim = corpo.bloquear !== false;
    const motivo = motivoObrigatorio(corpo.motivo);
    const r = agenda.bloquear(DADOS, { data: corpo.data, bloquear: sim, motivo, por: (u && u.email) || '' });
    CACHE_HORARIOS.t = 0; CACHE_GOOGLE.clear();
    anotar({ acao: sim ? 'agenda:bloquear' : 'agenda:liberar', resumo: `Agenda: data ${pedidos.dataBr(corpo.data)} ${sim ? 'bloqueada' : 'liberada'}. Motivo: ${motivo}`, antes: r.antes, depois: r.depois });
    return { ok: true };
  },

  // ---- Imagens compartilhadas (equipe e admin) ----
  'GET /api/imagens': (q, c, u) => ({ ...imagens.listar(DIR_IMAGENS, q.get('pasta') || ''), nome_raiz: imagens.NOME_PASTA,
    pode_apagar: !u || u.papel === 'admin' }),
  'POST /api/imagens/pasta': (q, corpo) => { const r = imagens.criarPasta(DIR_IMAGENS, corpo.pasta || '', corpo.nome); anotar({ resumo: `Imagens: pasta criada "${r.caminho}"` }); return r; },
  'POST /api/imagens/excluir': (q, corpo) => {
    motivoObrigatorio(corpo.motivo);
    const r = imagens.excluir(DIR_IMAGENS, corpo.caminho);
    anotar({ resumo: `Imagens: ${r.pasta ? 'pasta' : 'arquivo'} apagado "${r.apagado}" (lixeira do Drive)` });
    return r;
  },

  // ---- Registro de alterações (admin) ----
  'GET /api/registro': (q) => registro.listar(DADOS, { mes: q.get('mes'), busca: q.get('busca') || '', limite: 2000 }),

  // ---- Avisos no celular da Tayná (pedidos do site) ----
  'GET /api/avisos': () => avisos.publico(avisos.configuracao(DADOS)),
  'POST /api/avisos': (q, corpo) => avisos.salvar(DADOS, corpo || {}),
  'POST /api/avisos/teste': async () => {
    const c = avisos.publico(avisos.configuracao(DADOS));
    if (!c.notificacao.ativo && !c.whatsapp.ativo) throw new Error('Ative a notificação ou o WhatsApp primeiro.');
    const r = await avisos.enviar(DADOS, { titulo: 'Teste do Lotus', texto: 'Os avisos de novos pedidos do site vão chegar assim.', link: `${URL_LOTUS}/pedidos` });
    return r;
  },

  // ---- Pedidos do site (Tayná) ----
  'GET /api/pedidos': () => {
    const datas = new Set(listarTxt(DADOS).map((c) => String(c.campos.evento_data || '').trim()).filter(Boolean));
    const lista = pedidos.listar(DADOS).map((p) => resumoPedido(p, datas));
    return { pedidos: lista, novos: lista.filter((p) => p.estado === 'novo').length,
      agendas: lista.filter((p) => p.agenda && p.agenda.estado === 'aguardando').length, google: Boolean(planilhaGoogle.configuracao(DADOS)) };
  },
  'POST /api/pedidos/acao': async (q, corpo) => {
    const p = pedidos.carregar(DADOS, String(corpo.id || ''));
    if (!p) throw new Error('Pedido não encontrado.');
    const agora = new Date().toISOString();
    if (corpo.acao === 'estado') {
      if (!pedidos.ESTADOS.includes(corpo.estado)) throw new Error('Situação inválida.');
      p.estado = corpo.estado;
      p.historico.push(`${agora} - Situação: ${corpo.estado}.`);
    } else if (corpo.acao === 'confirmar') {
      if (!p.agenda) throw new Error('O casal ainda não pediu horário.');
      if (p.agenda.estado === 'confirmada') throw new Error('Esta reunião já está marcada.');
      const r = await marcarReuniao(p);
      if (r.pendente) throw new Error('A conexão com o Google não está configurada neste computador.');
      if (r.erro) throw new Error(`Não consegui marcar na agenda: ${r.erro}`);
      p.agenda = { ...p.agenda, estado: 'confirmada', confirmada_em: agora, evento: r.evento || '', meet: r.meet || '' };
      delete p.agenda.erro_google;
      if (p.estado === 'novo') p.estado = 'em_conversa';
      p.historico.push(`${agora} - Reunião confirmada no Google Agenda${r.meet ? ' com Google Meet' : ''}; convite enviado para ${p.email}.`);
      CACHE_HORARIOS.t = 0;
    } else if (corpo.acao === 'cancelar_reuniao') {
      if (!p.agenda || p.agenda.estado !== 'confirmada') throw new Error('Não há reunião marcada.');
      const motivo = motivoObrigatorio(corpo.motivo);
      if (p.agenda.evento) {
        const r = await planilhaGoogle.chamar(DADOS, 'cancelar', { evento: p.agenda.evento });
        if (r.erro && !/não encontrad/i.test(r.erro)) throw new Error(`Não consegui tirar da agenda Google: ${r.erro}`);
        if (r.pendente) throw new Error('A conexão com o Google não está configurada neste computador.');
      }
      p.agenda = { ...p.agenda, estado: 'cancelada', cancelada_em: agora, motivo_cancelamento: motivo };
      p.historico.push(`${agora} - Reunião cancelada (tirada da agenda Google; o casal recebe o aviso do Google). Motivo: ${motivo}`);
      anotar({ resumo: `Pedido do site: reunião de ${p.nome} cancelada. Motivo: ${motivo}` });
      CACHE_HORARIOS.t = 0;
    } else if (corpo.acao === 'recusar_horario') {
      if (!p.agenda) throw new Error('Não há horário pedido.');
      p.agenda = { ...p.agenda, estado: 'recusada' };
      p.historico.push(`${agora} - Horário recusado (combinar outro pelo WhatsApp).`);
    } else if (corpo.acao === 'reenviar') {
      pedidos.salvar(DADOS, p);
      await processarPedido(p.id, { alerta: false });
      const atual = pedidos.carregar(DADOS, p.id);
      if (atual.emails.casal && atual.emails.casal.erro) throw new Error(`E-mail não enviado: ${atual.emails.casal.erro}`);
      if (atual.emails.casal && atual.emails.casal.pendente) throw new Error('A conexão com o Google não está configurada neste computador.');
      atual.historico.push(`${new Date().toISOString()} - Orçamento prévio reenviado para ${atual.email}.`);
      pedidos.salvar(DADOS, atual);
      return { ok: true };
    } else {
      throw new Error('Ação desconhecida.');
    }
    pedidos.salvar(DADOS, p);
    return { ok: true };
  },

  // ---- Financeiro (fornecedores do casal, pagamentos e comprovantes) ----
  'GET /api/financeiro': (q) => {
    const { arquivo, campos } = contratoDe(q.get('arquivo'));
    const { pasta, existe } = acharPastaCasal(DIR_GERADOS, campos.numero_os, campos.evento_nomes);
    const { dados, importado } = financeiroAtual(arquivo, campos, { pasta, existe });
    CACHE_FIN.set(arquivo, { dados, t: Date.now() });
    return {
      ...fin.resumo(dados), importado, sem_dados: !dados, importado_de: dados?.importado_de || null,
      planilha_google: Boolean(ev.localizarPlanilha(pasta).gsheet) || fs.existsSync(path.join(DADOS, 'planilhas', `${String(campos.numero_os || '').trim()}.json`)),
      pasta, pasta_existe: existe,
      fornecedores: fin.listarFornecedores(DADOS), formas: fin.FORMAS, casal: campos.evento_nomes, numero_os: campos.numero_os,
      data_evento: campos.evento_data || '', valor_assessoria: campos.valor_total || '',
      planilha_escrita: dados?.planilha_escrita || null,
      planilha_google_escrita: dados?.planilha_google_escrita || null,
      google_direto: Boolean(planilhaGoogle.configuracao(DADOS)),
      planilha_xlsx: (() => { const pl = existe ? ev.localizarPlanilha(pasta) : {}; return pl.arquivo && !pl.gsheet ? path.basename(pl.arquivo) : null; })(),
    };
  },

  // ---- Gestão: recebimentos da Tayná, pagamentos de todos os casais, painel ----
  'GET /api/gestao/recebimentos': () => { const { contratos, carregarFin } = contratosComFinanceiro(); return gestao.recebimentos(contratos, carregarFin); },
  'GET /api/gestao/pagamentos': (q) => {
    const { contratos, carregarFin } = contratosComFinanceiro();
    return gestao.pagamentos(contratos, carregarFin, undefined, { dias: Number(q.get('dias')) || 30 });
  },
  // ---- Casais: lista com o essencial e painel de cada casal ----
  'GET /api/casais': () => {
    const { contratos, carregarFin } = contratosComFinanceiro();
    const hoje = new Date().toISOString().slice(0, 10);
    const lista = contratos.map(({ arquivo, campos }) => {
      try {
        const p = meuEvento(arquivo, { carregarFin, admin: true });
        const dataIso = fin.dataDe(campos.evento_data) || '';
        const b = p.burndown;
        return {
          arquivo, numero_os: p.contrato.numero_os, linha: p.contrato.linha, nomes: p.evento.nomes || campos.evento_nomes || arquivo,
          data: dataIso, periodo: campos.evento_periodo || '', local: p.contrato.local, servicos: p.contrato.servicos,
          dias: dataIso ? Math.round((new Date(`${dataIso}T12:00`) - new Date(`${hoje}T12:00`)) / 864e5) : null,
          realizado: Boolean(dataIso && dataIso < hoje),
          atividades: p.cronograma ? { concluidas: p.cronograma.ritmo.concluidas, total: p.cronograma.ritmo.total, percentual: p.cronograma.ritmo.percentual,
            situacao: p.cronograma.ritmo.situacao, atrasadas: p.cronograma.ritmo.atrasadas } : null,
          fornecedores: p.totais ? { quantidade: p.totais.fornecedores, contratado: p.totais.contratado, pago: p.totais.pago, saldo: p.totais.saldo, percentual: p.totais.percentual } : null,
          assessoria: p.recebimento ? { total: p.recebimento.total, recebido: p.recebimento.recebido, status: p.recebimento.status, percentual: p.recebimento.percentual } : null,
          alertas: { criticos: p.alertas.filter((a) => a.nivel === 'critico').length, avisos: p.alertas.filter((a) => a.nivel === 'aviso').length,
            principal: (p.alertas.find((a) => a.nivel !== 'info') || {}).titulo || '' },
          acesso_casal: p.contrato.acesso_casal,
          tendencia: b ? b.diferenca : null,
        };
      } catch (e) { return { arquivo, nomes: campos.evento_nomes || arquivo, numero_os: campos.numero_os || '', erro: e.message }; }
    });
    return { hoje, casais: lista.sort((a, b) => (a.data || '9').localeCompare(b.data || '9')) };
  },
  'GET /api/casais/dados': (q) => dadosDoCasal(q.get('arquivo')),
  'GET /api/casais/documentos': (q) => documentosDoCasal(q.get('arquivo')),
  'POST /api/casais/dados': (q, corpo) => {
    const r = salvarDadosCasal(corpo.arquivo, corpo);
    const { carregarFin } = contratosComFinanceiro();
    return { ...r, painel: meuEvento(corpo.arquivo, { carregarFin, admin: true }) };
  },
  'GET /api/casais/painel': (q) => {
    const { carregarFin } = contratosComFinanceiro();
    return meuEvento(q.get('arquivo'), { carregarFin, admin: true });
  },
  'GET /api/gestao/painel': () => {
    const { contratos, carregarFin } = contratosComFinanceiro();
    const cronograma = (arquivo, campos) => {
      const evento = ev.carregarEvento(DADOS, arquivo, campos, {});
      return montarChecklist(campos, evento.vertente || (/^s/i.test(campos.destination || '') ? 'destination' : 'padrao'), undefined, evento).ritmo;
    };
    const painel = gestao.painel(contratos, carregarFin, cronograma);
    // a página de gestão usa uma chamada só (recebimentos e pagamentos já calculados no painel)
    return { ...painel, recebimentos: gestao.recebimentos(contratos, carregarFin), pagamentos: gestao.pagamentos(contratos, carregarFin) };
  },

  // o que existe na pasta do fornecedor (para confirmar antes de apagar)
  'GET /api/financeiro/pasta-fornecedor': (q) => {
    const { arquivo, campos } = contratoDe(q.get('arquivo'));
    const { pasta } = acharPastaCasal(DIR_GERADOS, campos.numero_os, campos.evento_nomes);
    const f = fin.carregar(DADOS, arquivo);
    const item = f && f.itens.find((i) => i.id === q.get('id'));
    if (!item) throw new Error('Fornecedor não encontrado.');
    const alvo = pastaDoFornecedor(pasta, item);
    return {
      pasta: item.pasta || null, pode_apagar: Boolean(alvo), tayna: gestao.ehTayna(item),
      arquivos: alvo ? listarArquivos(alvo) : [],
    };
  },

  // escreve agora a aba FINANCEIRO da planilha .xlsx do casal com o que está no sistema
  'POST /api/financeiro/escrever-planilha': async (q, corpo) => {
    const { arquivo, campos } = contratoDe(corpo.arquivo);
    const { pasta } = acharPastaCasal(DIR_GERADOS, campos.numero_os, campos.evento_nomes);
    const f = fin.carregar(DADOS, arquivo);
    if (!f) throw new Error('Este casal ainda não tem financeiro.');
    if (fs.existsSync(path.join(DADOS, 'planilhas', `${String(campos.numero_os || '').trim()}.json`))) {
      fin.salvar(DADOS, arquivo, f, campos.numero_os); // gera de novo o pacote (o gatilho de 10 min também reescreve)
      const g = await enviarPlanilhaGoogle(arquivo, f, campos.numero_os);
      limparCacheFin();
      if (g.erro) throw new Error(`Não consegui atualizar a planilha do Google: ${g.erro}`);
      return { ok: true, google: true, ...g };
    }
    const r = escreverPlanilhaXlsx(arquivo, f, pasta);
    if (!r) throw new Error('Não há planilha .xlsx na pasta do casal.');
    if (r.erro) throw new Error(`Não consegui atualizar ${r.arquivo}: ${r.erro}`);
    limparCacheFin();
    return { ok: true, ...r };
  },

  // vencimentos do saldo de cada fornecedor (não muda a planilha nem tira o casal do acompanhamento dela)
  'POST /api/financeiro/vencimentos': (q, corpo) => {
    const { arquivo } = contratoDe(corpo.arquivo);
    const f = fin.carregar(DADOS, arquivo);
    if (!f) throw new Error('Este casal ainda não tem financeiro.');
    motivoObrigatorio(corpo.motivo);
    const antes = JSON.parse(JSON.stringify(f.vencimentos || {}));
    fin.definirVencimentos(f, corpo.itens || []);
    anotar({ resumo: 'Vencimentos do saldo alterados', casal: arquivo, antes, depois: f.vencimentos || {} });
    fin.salvar(DADOS, arquivo, f);
    limparCacheFin();
    return { ok: true, ...fin.resumo(f) };
  },

  // relatório de receitas da Tayná no ano (Imposto de Renda / contador): Excel + PDF em CONTRATOS/RELATÓRIOS
  'POST /api/gestao/relatorio-ir': (q, corpo) => {
    const ano = Number(corpo.ano) || new Date().getFullYear();
    if (ano < 2000 || ano > 2100) throw new Error('Ano inválido.');
    const { contratos, carregarFin } = contratosComFinanceiro();
    const clienteDe = (campos) => {
      const arq = campos.cliente && path.join(DIR_CLIENTES, nomeArquivo(campos.cliente));
      return arq && fs.existsSync(arq) ? lerTxt(arq) : null;
    };
    return gerarRelatorioIR({ contratos, carregarFin, clienteDe, empresa: lerJson(ARQ_EMPRESA, {}), ano, pasta: path.join(DIR_GERADOS, 'RELATÓRIOS') });
  },

  // quem está usando (tela inicial mostra o nome, o botão Sair e só os aplicativos do perfil)
  'GET /api/eu': (q, corpo, u) => ({ login: AUTH.ativo, email: u?.email || '', nome: u?.nome || '', papel: u?.papel || 'admin', casal: u?.casal || '', foto: u?.foto || '' }),

  // portal do casal: o próprio evento, cronograma e fornecedores (só leitura). Admin pode ver qualquer um (?arquivo=)
  'GET /api/meu-evento': (q, corpo, u) => meuEvento(casalDe(u, q.get('arquivo')), { idioma: q.get('idioma'), equipe: !ehCasal(u) }),
  // lista de convidados: o casal monta (até a antevéspera); a equipe mexe sempre
  'POST /api/meu-evento/convidados': (q, corpo, u) => {
    const arquivo = casalDe(u, corpo.arquivo);
    const r = operarConvidados(arquivo, corpo, u);
    return { ...meuEvento(arquivo, { idioma: corpo.idioma || q.get('idioma'), equipe: !ehCasal(u) }), importacao: r };
  },
  // degustações de buffet
  'GET /api/degustacoes': (q, corpo, u) => ({ itens: deg.listar(DADOS, ehCasal(u) ? nomeArquivo(casalDe(u)) : null).map(resumoDegustacao), equipe: !ehCasal(u) }),
  'GET /api/degustacoes/ver': (q, corpo, u) => {
    const d = degustacaoDe(q.get('id'), u, q.get('idioma'));
    return q.get('rev') && Number(q.get('rev')) === d.rev ? { igual: true } : verDegustacao(d, u);
  },
  'GET /api/degustacoes/cardapios': () => ({ cardapios: deg.cardapios(DADOS) }),
  'POST /api/degustacoes/avaliar': (q, corpo, u) => avaliarDegustacao(corpo, u),
  'POST /api/degustacoes': (q, corpo, u) => gerirDegustacao(corpo, u),
  // geração automática do checklist (7 dias antes) e da lista final (véspera): roda sozinha de hora em hora; admin pode forçar
  'POST /api/automaticos/rodar': async (q, corpo) => {
    const hoje = process.env.LOTUS_TESTE === '1' && corpo.hoje ? parseData(corpo.hoje) : new Date();
    return { feitos: await rodarAutomaticos(hoje) };
  },
  // o casal marca as atividades dos preparativos (situação e observação)
  'POST /api/meu-evento/tarefa': (q, corpo, u) => {
    const arquivo = casalDe(u, corpo.arquivo);
    if (corpo.status !== undefined && !STATUS_TAREFA.includes(corpo.status)) throw new Error('Situação inválida.');
    marcarTarefa(arquivo, { chave: corpo.chave, status: corpo.status, obs: corpo.obs, status_atual: corpo.status_atual }, u);
    return meuEvento(arquivo, { idioma: corpo.idioma || q.get('idioma'), equipe: !ehCasal(u) });
  },

  // tarefas próprias: o casal cria as suas (e edita/apaga só as dele); a equipe, todas as criadas no Lotus
  'POST /api/meu-evento/tarefa-propria': (q, corpo, u) => {
    const arquivo = casalDe(u, corpo.arquivo);
    if (corpo.status !== undefined && !STATUS_TAREFA.includes(corpo.status)) throw new Error('Situação inválida.');
    tarefaPropria(arquivo, corpo, u);
    return meuEvento(arquivo, { idioma: corpo.idioma || q.get('idioma'), equipe: !ehCasal(u) });
  },

  // usuários do Lotus online (só admin)
  'GET /api/usuarios': () => ({
    login: AUTH.ativo,
    usuarios: AUTH.usuarios.listar().map((u) => ({ ...u, tem_senha: Boolean(AUTH.senhaCasal) && u.papel === 'casal' && AUTH.senhas.tem(u.email) })),
    casais: listarTxt(DADOS).filter((c) => c.campos.numero_os).map((c) => ({ arquivo: c.arquivo, numero_os: c.campos.numero_os, casal: c.campos.evento_nomes || c.arquivo })),
  }),
  'POST /api/usuarios': (q, corpo, u) => {
    const existente = AUTH.usuarios.listar().find((x) => x.email === String(corpo.email || '').trim().toLowerCase());
    if (['remover', 'zerar-senha'].includes(corpo.acao) || (!corpo.acao && existente)) motivoObrigatorio(corpo.motivo);
    anotar({ acao: `usuarios:${corpo.acao || (existente ? 'alterar' : 'incluir')}`, antes: existente || undefined,
      resumo: corpo.acao === 'remover' ? `Usuário removido: ${corpo.email}` : corpo.acao === 'zerar-senha' ? `Senha do casal zerada: ${corpo.email}`
        : corpo.acao === 'encerrar' ? `Sessões encerradas: ${corpo.email}` : `${existente ? 'Usuário alterado' : 'Usuário incluído'}: ${corpo.email} (${corpo.papel || ''})` });
    if (corpo.acao === 'remover') {
      if (corpo.email && u && corpo.email.toLowerCase() === u.email) throw new Error('Você não pode remover o próprio acesso.');
      AUTH.usuarios.remover(corpo.email);
    } else if (corpo.acao === 'encerrar') AUTH.usuarios.encerrarSessoes(corpo.email);
    else if (corpo.acao === 'zerar-senha') { AUTH.senhas.zerar(corpo.email); try { AUTH.usuarios.encerrarSessoes(corpo.email); } catch { /* sem sessão */ } }
    else {
      if (u && !u.local && corpo.email && corpo.email.toLowerCase() === u.email && corpo.papel !== 'admin') throw new Error('Você não pode tirar o próprio perfil de admin.');
      AUTH.usuarios.salvar(corpo, u?.email);
    }
    return { ok: true, usuarios: AUTH.usuarios.listar().map((u) => ({ ...u, tem_senha: Boolean(AUTH.senhaCasal) && u.papel === 'casal' && AUTH.senhas.tem(u.email) })) };
  },

  'GET /api/fornecedores': () => fin.listarFornecedores(DADOS),
  'POST /api/fornecedores': (q, corpo) => {
    const f = corpo.fornecedor || {};
    const antes = f.id ? fin.obterFornecedor(DADOS, f.id) : null;
    if (antes) motivoObrigatorio(corpo.motivo);
    const r = fin.salvarFornecedor(DADOS, f);
    anotar({ resumo: `${antes ? 'Cadastro de fornecedor alterado' : 'Fornecedor cadastrado'}: ${r.nome}`, antes: antes || undefined, depois: r });
    return r;
  },

  // reimporta da planilha (descarta o que foi lançado no sistema para este casal — só com confirmação)
  'POST /api/financeiro/importar': (q, corpo) => {
    const { arquivo, campos } = contratoDe(corpo.arquivo);
    const { pasta, existe } = acharPastaCasal(DIR_GERADOS, campos.numero_os, campos.evento_nomes);
    const atual = fin.carregar(DADOS, arquivo);
    const temLancamentos = atual && atual.itens.some((i) => !i.importado || (i.pagamentos || []).some((p) => !p.importado));
    anotar({ resumo: temLancamentos ? 'Financeiro substituído pelo da planilha' : 'Financeiro importado da planilha', casal: arquivo });
    if (temLancamentos && corpo.substituir) motivoObrigatorio(corpo.motivo);
    if (temLancamentos && !corpo.substituir) {
      throw new Error('Já há lançamentos feitos no sistema para este casal. Confirme para substituir pelo que está na planilha.');
    }
    const pl = ev.localizarPlanilha(pasta);
    const bruto = corpo.texto
      ? { linhas: planilhaCasal.linhasDeTextoColado(corpo.texto), fonte: { tipo: 'colado', titulo: 'aba FINANCEIRO colada' }, quando: Date.now() }
      : planilhaCasal.linhasFinanceiro(DADOS, arquivo, pl.arquivo, campos.numero_os);
    if (!bruto) throw new Error('Ainda não há cópia da aba FINANCEIRO deste casal: use "Colar da planilha" (ou instale a cópia diária do Google).');
    const dados = fin.importarLinhas(bruto.linhas, existe ? pasta : null);
    if (atual && atual.vencimentos) { dados.vencimentos = atual.vencimentos; fin.aplicarVencimentos(dados); }
    if (!dados.itens.length) throw new Error('Não encontrei fornecedores no que foi colado. Copie a aba FINANCEIRO a partir da linha do cabeçalho (Fornecedor) até o TOTAL.');
    dados.importado_de = { ...bruto.fonte, quando: bruto.quando, em: new Date().toISOString() };
    fin.salvar(DADOS, arquivo, dados);
    limparCacheFin();
    return { ok: true, itens: dados.itens.length };
  },

  // cópia diária das planilhas do Google (Apps Script) — integracoes/google-apps-script/INSTALAR.md
  'GET /api/sincronizacao': () => planilhaCasal.situacaoSincronizacao(DADOS),

  // cria a planilha de assessoria (.xlsx) de um contrato já gerado, se ainda não existir
  'POST /api/planilha/criar': async (q, corpo) => {
    const { arquivo } = contratoDe(corpo.arquivo);
    const r = await criarPlanilhaDoContrato(path.join(DADOS, arquivo), { saida: DIR_GERADOS, clientes: DIR_CLIENTES, empresa: ARQ_EMPRESA });
    return { criada: r.criada, arquivo: r.arquivo, pasta: r.pastaCasal };
  },

  'GET /api/config': () => ({
    modo: PASTAS.modo,
    pasta: DIR_GERADOS,
    dados: DADOS,
    servicos: Object.fromEntries(
      Object.entries(lerJson(path.join(RAIZ, 'templates', 'servicos.json'), {})).filter(([k]) => !k.startsWith('_')),
    ),
    sequencias: lerJson(ARQ_SEQ, { AS: 0, CE: 0 }),
    empresa: lerJson(ARQ_EMPRESA, {}).razao_social || '(dados da empresa não encontrados)',
  }),

  'GET /api/clientes': () =>
    listarTxt(DIR_CLIENTES).map(({ arquivo, campos }) => ({
      arquivo, nome: campos.nome || arquivo, cpf: campos.cpf_cnpj || campos.cpf || '',
    })),

  'GET /api/cliente': (q) => {
    const arq = path.join(DIR_CLIENTES, nomeArquivo(q.get('arquivo')));
    if (!fs.existsSync(arq)) throw new Error('Cliente não encontrado.');
    return lerTxt(arq);
  },

  'GET /api/contratos': (q, corpo, u) =>
    listarTxt(DADOS).map(({ arquivo, campos }) => ({
      arquivo,
      numero_os: campos.numero_os || '',
      evento_nomes: campos.evento_nomes || '',
      evento_data: campos.evento_data || campos.evento_periodo || '',
      servicos: campos.servicos || '',
      status: campos.status || '',
      situacao_financeira: campos.situacao_financeira || '',
      valor_total: campos.valor_total || '',
      destination: campos.destination || '',
      evento_horario: campos.evento_horario || '',
      evento_local: campos.evento_local || '',
    })),

  'GET /api/contrato': (q) => {
    const arq = path.join(DADOS, nomeArquivo(q.get('arquivo')));
    if (!fs.existsSync(arq)) throw new Error('Contrato não encontrado.');
    const campos = lerTxt(arq);
    const ler = (ref) => {
      const arqCli = ref && path.join(DIR_CLIENTES, nomeArquivo(ref));
      return arqCli && fs.existsSync(arqCli) ? { dados: lerTxt(arqCli), arquivo: path.basename(arqCli) } : { dados: {}, arquivo: '' };
    };
    const c1 = ler(campos.cliente); const c2 = ler(campos.cliente2);
    return { campos, cliente: c1.dados, cliente_arquivo: c1.arquivo, cliente2: c2.dados, cliente2_arquivo: c2.arquivo };
  },

  'POST /api/previa': (q, corpo) => previa(corpo.contrato || {}, corpo.cliente || {}, corpo.cliente2 || null),

  'POST /api/gerar': async (q, corpo) => {
    const cli = corpo.cliente || {};
    const cli2 = corpo.cliente2 && Object.values(corpo.cliente2).some((v) => String(v || '').trim()) ? corpo.cliente2 : null;
    const con = { ...(corpo.contrato || {}) };
    if (!cli.nome) throw new Error('Informe o nome do contratante.');
    if (!cli.cpf_cnpj) throw new Error('Informe o CPF do contratante.');
    if (cli2 && !cli2.nome) throw new Error('Informe o nome do segundo contratante (ou desmarque "Contrato em nome dos dois").');
    if (cli2 && !cli2.cpf_cnpj) throw new Error('Informe o CPF do segundo contratante.');
    if (cli2 && String(cli2.cpf_cnpj).replace(/\D/g, '') === String(cli.cpf_cnpj).replace(/\D/g, '')) throw new Error('Os dois contratantes estão com o mesmo CPF.');
    if (!con.evento_nomes) throw new Error('Informe os nomes do casal / evento.');

    // valida antes de gravar qualquer coisa
    previa(con, cli, cli2);

    /** Grava o cadastro do cliente: o escolhido na lista, ou um novo (reaproveita o arquivo só se for a mesma pessoa, mesmo CPF). */
    const gravarCadastro = (dados, escolhido) => {
      let arq;
      if (escolhido) arq = nomeArquivo(escolhido);
      else {
        const base = nomeArquivo(dados.nome).replace(/\.txt$/, '');
        const cpf = String(dados.cpf_cnpj || '').replace(/\D/g, '');
        arq = `${base}.txt`;
        for (let i = 2; fs.existsSync(path.join(DIR_CLIENTES, arq)); i += 1) {
          const existente = String(lerTxt(path.join(DIR_CLIENTES, arq)).cpf_cnpj || '').replace(/\D/g, '');
          if (cpf && existente === cpf) break;
          arq = `${base}-${i}.txt`;
        }
      }
      fs.writeFileSync(path.join(DIR_CLIENTES, arq), paraTxt(dados, `Cliente: ${dados.nome}`));
      return arq;
    };
    const arqCliente = gravarCadastro(cli, corpo.cliente_arquivo);
    con.cliente = arqCliente.replace(/\.txt$/, '');
    let arqCliente2 = '';
    if (cli2) {
      arqCliente2 = gravarCadastro(cli2, corpo.cliente2_arquivo && nomeArquivo(corpo.cliente2_arquivo) !== arqCliente ? corpo.cliente2_arquivo : '');
      con.cliente2 = arqCliente2.replace(/\.txt$/, '');
    } else delete con.cliente2;

    let arqContrato;
    if (corpo.contrato_arquivo) {
      // editando um contrato existente: mantém o arquivo e o número já reservado
      arqContrato = nomeArquivo(corpo.contrato_arquivo);
      const atual = path.join(DADOS, arqContrato);
      if (!con.numero_os && fs.existsSync(atual)) con.numero_os = lerTxt(atual).numero_os || '';
    } else {
      // contrato novo: nunca sobrescreve outro com o mesmo nome
      const base = nomeArquivo(con.evento_nomes).replace(/\.txt$/, '');
      arqContrato = `${base}.txt`;
      for (let i = 2; fs.existsSync(path.join(DADOS, arqContrato)); i += 1) arqContrato = `${base}-${i}.txt`;
    }
    const caminho = path.join(DADOS, arqContrato);
    fs.writeFileSync(caminho, paraTxt(con, `Contrato: ${con.evento_nomes}`));

    const r = await gerarContrato(caminho, {
      saida: DIR_GERADOS, clientes: DIR_CLIENTES, sequencias: ARQ_SEQ, empresa: ARQ_EMPRESA,
      pdf: corpo.pdf !== false,
    });
    return {
      numero: r.numero,
      pasta: r.pastaCasal,
      arquivos: r.arquivos.map((a) => path.relative(r.pastaCasal, a)),
      planilha_mantida: !r.planilha.criada,
      contrato_arquivo: arqContrato,
      cliente_arquivo: arqCliente,
      cliente2_arquivo: arqCliente2,
    };
  },

  // ---- Cronograma de tarefas até o casamento (só casais de assessoria, AS) ----
  'GET /api/cronograma': () => {
    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    const casais = listarTxt(DADOS).filter((c) => /^AS-/i.test(c.campos.numero_os || '')).map((c) => {
      try {
        const evento = ev.carregarEvento(DADOS, c.arquivo, c.campos, {});
        const ck = montarChecklist(c.campos, vertenteDe(evento, c.campos), undefined, evento);
        const atual = ck.secoes.find((s) => s.situacao === 'atual') || ck.secoes.find((s) => s.situacao === 'vencida') || ck.secoes[0] || null;
        let dias = null;
        try { if (c.campos.evento_data) dias = Math.round((parseData(c.campos.evento_data) - hoje) / 864e5); } catch { dias = null; }
        return {
          arquivo: c.arquivo, numero_os: c.campos.numero_os, nomes: ck.evento.nomes, data: ck.evento.data, dias, local: ck.evento.local,
          vertente: ck.vertente, ritmo: ck.ritmo, meses_restantes: ck.meses_restantes,
          agora: atual ? { rotulo: atual.rotulo, inicio: atual.inicio, fim: atual.fim, situacao: atual.situacao,
            itens: atual.itens.map((i) => ({ texto: i.texto, status: i.status, atrasada: Boolean(i.atrasada) })) } : null,
        };
      } catch (e) { return { arquivo: c.arquivo, numero_os: c.campos.numero_os, nomes: c.campos.evento_nomes || c.arquivo, erro: e.message }; }
    });
    return { casais, hoje: hoje.toISOString() };
  },
  'GET /api/cronograma/casal': (q) => {
    const { arquivo, campos, cliente } = contratoDe(q.get('arquivo'));
    if (!/^AS-/i.test(campos.numero_os || '')) throw new Error('O cronograma é só para casais de assessoria (AS).');
    const evento = ev.carregarEvento(DADOS, arquivo, campos, cliente);
    const ck = montarChecklist(campos, q.get('vertente') || vertenteDe(evento, campos), undefined, evento);
    const destino = acharPastaCasal(DIR_GERADOS, campos.numero_os, campos.evento_nomes);
    return { ...ck, arquivo, pasta: destino.pasta, pasta_existe: destino.existe };
  },
  // marca uma tarefa (situação e/ou observação); a última edição vence a da planilha do casal
  'POST /api/cronograma/tarefa': (q, corpo, u) => marcarTarefa(corpo.arquivo, corpo, u),

  // ---- Gerador de Checklist ----
  'GET /api/checklist/vertentes': () => listarVertentes(),

  'GET /api/checklist/previa': (q) => {
    const { arquivo, campos, cliente } = contratoDe(q.get('arquivo'));
    const evento = ev.carregarEvento(DADOS, arquivo, campos, cliente);
    const ck = montarChecklist(campos, q.get('vertente') || evento.vertente || 'destination', undefined, evento);
    const destino = acharPastaCasal(DIR_GERADOS, campos.numero_os, campos.evento_nomes);
    return { ...ck, destination_contrato: /^s/i.test(campos.destination || ''), pasta: destino.pasta, pasta_existe: destino.existe };
  },

  // ---- Dados do dia do evento (fornecedores, telefones, chegadas, atividades) ----
  'GET /api/evento': (q) => {
    const { arquivo, campos, cliente } = contratoDe(q.get('arquivo'));
    let evento = ev.carregarEvento(DADOS, arquivo, campos, cliente);
    const { pasta } = acharPastaCasal(DIR_GERADOS, campos.numero_os, campos.evento_nomes);
    const pl = ev.localizarPlanilha(pasta);
    // planilha nova ou atualizada desde a última vez: pré-preenche (só o que está vazio) e salva
    const dados = planilhaCasal.fonteDoCasal(DADOS, arquivo, pl.arquivo, campos.numero_os);
    let aplicada = null;
    if (dados && planilhaCasal.assinatura(dados) !== (evento.planilha || {}).assinatura) {
      const junto = ev.aplicarPlanilha(evento, dados);
      aplicada = { novos: junto.novos, atualizados: junto.atualizados };
      delete junto.novos; delete junto.atualizados;
      evento = ev.salvarEvento(DADOS, arquivo, junto);
    }
    return {
      evento, pendencias: ev.pendencias(evento), planilha: { ...pl, sincronizada: dados ? { titulo: dados.fonte?.titulo, url: dados.fonte?.url, tipo: dados.fonte?.tipo, lido_em: dados.lido_em } : null },
      aplicada, categorias: ev.CATEGORIAS, dias: ev.DIAS, campos: ev.CAMPOS, servicos: evPadrao.linhasServicos(evento),
    };
  },

  'POST /api/evento': (q, corpo) => {
    const { arquivo } = contratoDe(corpo.arquivo);
    const salvo = ev.salvarEvento(DADOS, arquivo, corpo.evento || {});
    return { evento: salvo, pendencias: ev.pendencias(salvo), servicos: evPadrao.linhasServicos(salvo) };
  },

  'POST /api/evento/importar': (q, corpo) => {
    const { arquivo, campos, cliente } = contratoDe(corpo.arquivo);
    const { pasta } = acharPastaCasal(DIR_GERADOS, campos.numero_os, campos.evento_nomes);
    const pl = ev.localizarPlanilha(pasta);
    const atual = ev.carregarEvento(DADOS, arquivo, campos, cliente);
    let junto;
    if (corpo.texto) {
      // colado do Google Planilhas
      const lista = ev.lerTextoColado(corpo.texto);
      if (!lista.length) throw new Error('Não reconheci fornecedores no texto colado. Copie as colunas Fornecedor e Descrição da aba FINANCEIRO.');
      junto = ev.importarFornecedores(atual, lista, 'Google Planilhas (colado)');
    } else {
      const dados = planilhaCasal.fonteDoCasal(DADOS, arquivo, pl.arquivo, campos.numero_os);
      if (!dados) {
        throw new Error(pl.gsheet
          ? 'A planilha deste casal está no Google Planilhas e ainda não foi sincronizada. Use "Colar do Google Planilhas": copie a aba FINANCEIRO e cole aqui.'
          : 'Não encontrei a planilha de assessoria na pasta do casal. Cadastre os fornecedores aqui ou cole do Google Planilhas.');
      }
      junto = ev.aplicarPlanilha(atual, dados);
    }
    const { novos, atualizados } = junto;
    delete junto.novos; delete junto.atualizados;
    const salvo = ev.salvarEvento(DADOS, arquivo, junto);
    const dadosPl = planilhaCasal.fonteDoCasal(DADOS, arquivo, pl.arquivo, campos.numero_os);
    const sincronizada = dadosPl ? { titulo: dadosPl.fonte?.titulo, url: dadosPl.fonte?.url, tipo: dadosPl.fonte?.tipo, lido_em: dadosPl.lido_em } : null;
    return { evento: salvo, novos, atualizados, planilha: { ...pl, sincronizada }, pendencias: ev.pendencias(salvo) };
  },

  // tipo: 'evento' (checklist do evento .docx + painel do dia .html) ou 'cronograma' (tarefas, .xlsx)
  'POST /api/checklist/gerar': (q, corpo) => {
    const { arquivo, campos, cliente } = contratoDe(corpo.arquivo);
    const { pasta } = acharPastaCasal(DIR_GERADOS, campos.numero_os, campos.evento_nomes);
    const evento = ev.carregarEvento(DADOS, arquivo, campos, cliente);
    const vertente = corpo.vertente || evento.vertente || 'destination';
    const opc = { novaVersao: Boolean(corpo.novaVersao), destination: vertente === 'destination' };
    const r = corpo.tipo === 'cronograma'
      ? gravarChecklist(montarChecklist(campos, vertente, undefined, evento), pasta, opc)
      : gravarChecklistEvento(campos, { ...evento, vertente }, pasta, { ...opc, convidados: listaParaChecklist(arquivo, campos) });
    return { ...r, pasta };
  },

  // Encerra o aplicativo (ele roda em segundo plano, sem janela)
  'POST /api/encerrar': () => {
    console.log('Encerrado pelo botão "Encerrar".');
    setTimeout(() => process.exit(0), 300);
    return { ok: true };
  },

  'POST /api/abrir': (q, corpo) => {
    const alvo = path.resolve(String(corpo.caminho || ''));
    const permitido = [DADOS, DIR_GERADOS].some((b) => alvo === b || dentroDe(b, alvo));
    if (!permitido || !fs.existsSync(alvo)) {
      throw new Error('Caminho fora da pasta de contratos.');
    }
    abrirNoSistema(alvo);
    return { ok: true };
  },
};

// o que não entra no registro: site público (os pedidos já ficam guardados), ações do computador e prévias
const NAO_REGISTRAR = /^\/api\/(publico\/|abrir$|encerrar$|previa$|avisos\/teste$)/;
const ROTULOS = {
  '/api/gerar': 'Contrato gerado', '/api/planilha/criar': 'Planilha do casal criada', '/api/evento': 'Dados do evento (checklist) salvos',
  '/api/evento/importar': 'Dados do evento importados da planilha', '/api/checklist/gerar': 'Checklist do dia gerado',
  '/api/pedidos/acao': 'Pedido do site atualizado', '/api/avisos': 'Avisos no celular configurados', '/api/gestao/relatorio-ir': 'Relatório do IR gerado',
  '/api/financeiro/escrever-planilha': 'Planilha do casal reescrita com o financeiro do Lotus', '/api/meu-evento/tarefa': 'Atividade atualizada pelo casal', '/api/meu-evento/tarefa-propria': 'Tarefa própria (criada no Lotus)', '/api/casais/dados': 'Dados do casal', '/api/agenda/bloqueio': 'Agenda',
  '/api/meu-evento/pagamento': 'Pagamento enviado pelo casal', '/api/meu-evento/convidados': 'Lista de convidados',
  '/api/automaticos/rodar': 'Geração automática (checklist e lista de convidados)',
};
function registrarAlteracao(req, res, url, ctx) {
  if (ctx.sem_registro || req.method !== 'POST' || res.statusCode >= 400 || !url.pathname.startsWith('/api/') || NAO_REGISTRAR.test(url.pathname)) return;
  const u = req.usuario;
  const corpo = ctx.corpo || {};
  registro.registrar(DADOS, {
    quem: u ? u.email || u.nome : (AUTH.ativo ? '' : 'computador'), papel: u ? u.papel : 'admin',
    acao: ctx.acao || url.pathname.replace(/^\/api\//, ''),
    resumo: ctx.resumo || ROTULOS[url.pathname] || url.pathname,
    casal: ctx.casal || corpo.arquivo || url.searchParams.get('arquivo') || '',
    motivo: ctx.motivo || '', antes: ctx.antes, depois: ctx.depois, dados: ctx.dados || (Object.keys(corpo).length ? corpo : undefined),
  });
}
const servidor = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const ctx = {};
  res.on('finish', () => { try { registrarAlteracao(req, res, url, ctx); } catch (e) { console.error('Registro de alterações:', e.message); } });
  CTX.run(ctx, () => atender(req, res, url));
});
async function atender(req, res, url) {
  try {
    if (req.method === 'GET' && url.pathname === '/saude') return responder(res, 200, { ok: true, versao: VERSAO });
    // login (no computador, sem LOTUS_LOGIN, todo mundo é admin e nada muda)
    const acesso = await AUTH.tratar(req, res, url);
    if (acesso.fim) return;
    req.usuario = acesso.usuario;
    if (req.usuario && req.usuario.papel === 'casal' && req.method === 'GET' && (url.pathname === '/' || url.pathname === '/inicio')) {
      res.writeHead(302, { Location: '/meu-evento' }); return res.end();
    }
    // o Financeiro dos casais agora é uma aba do Painel de gestão (links antigos continuam funcionando)
    if (req.method === 'GET' && url.pathname === '/financeiro' && !url.searchParams.get('embutido')) {
      const casal = url.searchParams.get('casal') || url.searchParams.get('arquivo');
      res.writeHead(302, { Location: `/gestao${casal ? `?casal=${encodeURIComponent(casal)}` : ''}#financeiro` }); return res.end();
    }
    // Tela inicial (painel de aplicativos) e aplicativos
    const paginas = { '/': 'inicio.html', '/inicio': 'inicio.html', '/contratos': 'index.html', '/index.html': 'index.html', '/checklist': 'checklist.html', '/financeiro': 'financeiro.html', '/gestao': 'gestao.html', '/usuarios': 'usuarios.html', '/meu-evento': 'meu-evento.html', '/degustacoes': 'degustacoes.html', '/casais': 'casais.html', '/imagens': 'imagens.html', '/agenda': 'agenda.html', '/pedidos': 'pedidos.html', '/cronograma': 'cronograma.html', '/privacidade': 'privacidade.html' };
    if (req.method === 'GET' && paginas[url.pathname]) {
      // versão no endereço da logo/ícone: quando a marca muda, o navegador busca a nova
      const versao = (n) => Math.round(fs.statSync(path.join(RAIZ, 'templates', 'marca', `${n}.png`)).mtimeMs);
      const versaoMovel = (ext) => Math.round(fs.statSync(path.join(RAIZ, 'app', `movel.${ext}`)).mtimeMs);
      const versaoCampos = Math.round(fs.statSync(path.join(RAIZ, 'app', 'campos.js')).mtimeMs);
      const html = fs.readFileSync(path.join(RAIZ, 'app', paginas[url.pathname]), 'utf8')
        .replace(/\/marca\/(logo|icone)\.png/g, (m, n) => `${m}?v=${versao(n)}`)
        .replace(/\/movel\.(css|js)/g, (m, ext) => `${m}?v=${versaoMovel(ext)}`)
        .replace(/\/campos\.js/g, (m) => `${m}?v=${versaoCampos}`)
        .replace(/\/acompanhamento\.js/g, (m) => `${m}?v=${Math.round(fs.statSync(path.join(RAIZ, 'app', 'acompanhamento.js')).mtimeMs)}`)
        .replace(/\/motivo\.js/g, (m) => `${m}?v=${Math.round(fs.statSync(path.join(RAIZ, 'app', 'motivo.js')).mtimeMs)}`)
        .replace(/\/idioma\.js/g, (m) => `${m}?v=${Math.round(fs.statSync(path.join(RAIZ, 'app', 'idioma.js')).mtimeMs)}`)
        .replace(/\/local\.js/g, (m) => `${m}?v=${Math.round(fs.statSync(path.join(RAIZ, 'app', 'local.js')).mtimeMs)}`);
      return responder(res, 200, html, 'text/html; charset=utf-8');
    }
    // ajustes de celular comuns a todas as telas
    const comum = /^\/(movel\.css|movel\.js|campos\.js|acompanhamento\.js|motivo\.js|idioma\.js|local\.js)$/.exec(url.pathname);
    if (req.method === 'GET' && comum) {
      res.writeHead(200, { 'Content-Type': comum[1].endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=31536000' });
      return res.end(fs.readFileSync(path.join(RAIZ, 'app', comum[1])));
    }
    const marca = /^\/marca\/(logo|icone)\.png$/.exec(url.pathname);
    if (req.method === 'GET' && marca) {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' });
      return res.end(fs.readFileSync(path.join(RAIZ, 'templates', 'marca', `${marca[1]}.png`)));
    }
    // imagens compartilhadas: arquivo/miniatura e envio (direto para a pasta, sem passar tudo pela memória)
    if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/imagens/arquivo') {
      if (!imagens.disponivel(DIR_IMAGENS)) return responder(res, 404, { erro: 'Pasta de imagens indisponível.' });
      let alvo;
      try { alvo = imagens.resolver(DIR_IMAGENS, url.searchParams.get('caminho')); } catch (e) { return responder(res, 400, { erro: e.message }); }
      if (!fs.existsSync(alvo.abs) || !fs.statSync(alvo.abs).isFile()) return responder(res, 404, { erro: 'Arquivo não encontrado.' });
      const larg = { mini: 480, grande: 1600 }[url.searchParams.get('tam')];
      if (larg) {
        const m = await imagens.miniatura(DIR_IMAGENS, alvo.rel, larg);
        if (m) return imagens.servir(req, res, m, { nome: `${path.parse(alvo.abs).name}.webp`, tipo: 'image/webp', cache: 'private, max-age=86400' });
      }
      return imagens.servir(req, res, alvo.abs, { baixar: url.searchParams.get('baixar') === '1' });
    }
    if (req.method === 'POST' && url.pathname === '/api/imagens/enviar') {
      if (!imagens.disponivel(DIR_IMAGENS)) return responder(res, 404, { erro: 'Pasta de imagens indisponível.' });
      const nomeArq = decodeURIComponent(String(req.headers['x-nome-arquivo'] || ''));
      const r = await imagens.receber(DIR_IMAGENS, url.searchParams.get('pasta') || '', nomeArq, req);
      anotar({ acao: 'imagens:enviar', resumo: `Imagens: arquivo enviado "${r.caminho}"` });
      return responder(res, 200, r);
    }
    // envio de arquivo (contrato assinado / comprovante): corpo = bytes do arquivo; dados no endereço
    if (req.method === 'POST' && url.pathname === '/api/financeiro/enviar') {
      const conteudo = await lerBinario(req);
      const nomeArq = decodeURIComponent(String(req.headers['x-nome-arquivo'] || ''));
      return responder(res, 200, await enviarFinanceiro(url.searchParams, conteudo.length ? { nome: nomeArq, conteudo } : null, req.usuario));
    }
    if (req.method === 'POST' && url.pathname === '/api/meu-evento/pagamento') {
      const conteudo = await lerBinario(req, 15 * 1024 * 1024);
      const nomeArq = decodeURIComponent(String(req.headers['x-nome-arquivo'] || ''));
      return responder(res, 200, await pagamentoDoCasal(req.usuario, url.searchParams, { nome: nomeArq, conteudo }));
    }
    // contrato do casal em PDF: um documento da pasta (Word convertido) ou, sem documento, gerado com os dados atuais
    if (req.method === 'GET' && (url.pathname === '/api/casais/documento' || url.pathname === '/api/casais/contrato-pdf')) {
      const arq = url.searchParams.get('arquivo');
      let r;
      try {
        if (url.pathname === '/api/casais/documento') r = pdfDoDocumento(arq, url.searchParams.get('caminho'));
        else { const { arquivo } = contratoDe(arq); r = await contratoPdfAtual(path.join(DADOS, arquivo), { clientes: DIR_CLIENTES, empresa: ARQ_EMPRESA }); }
      } catch (e) { return responder(res, 400, { erro: e.message }); }
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': r.conteudo.length, 'Content-Disposition': disposicao(r.nome), 'Cache-Control': 'private, no-store' });
      return res.end(r.conteudo);
    }
    // degustações: foto de cada prato e relatório em PDF
    if (url.pathname === '/api/degustacoes/foto' && ['GET', 'POST'].includes(req.method)) {
      const q = url.searchParams; const lang = q.get('idioma');
      if (req.method === 'GET') {
        let arq;
        try { arq = deg.arqFoto(DADOS, degustacaoDe(q.get('id'), req.usuario, lang), q.get('prato')); } catch (e) { return responder(res, 404, { erro: e.message }); }
        if (!fs.existsSync(arq)) return responder(res, 404, { erro: 'Foto não encontrada.' });
        return imagens.servir(req, res, arq, { cache: 'private, max-age=31536000' });
      }
      const conteudo = await lerBinario(req, deg.LIMITE_FOTO);
      const d = degustacaoDe(q.get('id'), req.usuario, lang); // lida depois do envio, para não perder notas dadas nesse meio-tempo
      if (d.situacao !== 'aberta') throw new Error(idiomas.t(lang, 'deg.fechada'));
      deg.salvarFoto(DADOS, d, q.get('prato'), conteudo);
      deg.gravar(DADOS, d);
      anotar({ acao: 'degustacao:foto', casal: casalTxt(d), resumo: `Degustação ${d.buffet}: foto de ${deg.acharPrato(d, q.get('prato')).prato.nome}` });
      return responder(res, 200, verDegustacao(d, req.usuario));
    }
    if (req.method === 'GET' && url.pathname === '/api/degustacoes/relatorio.pdf') {
      const d = degustacaoDe(url.searchParams.get('id'), req.usuario, url.searchParams.get('idioma'));
      const { nomes, numero } = casalDaDegustacao(d);
      const buf = await deg.gerarPdf(DADOS, d, { nomes, numero });
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': buf.length, 'Content-Disposition': disposicao(nomeRelatorioDeg(d)), 'Cache-Control': 'private, no-store' });
      return res.end(buf);
    }
    if (req.method === 'GET' && url.pathname === '/api/meu-evento/convidados.xlsx') {
      let c;
      try { c = contratoDe(casalDe(req.usuario, url.searchParams.get('arquivo'))); } catch (e) { return responder(res, 400, { erro: e.message }); }
      const buf = planilhaConvidados(c.arquivo, c.campos);
      const nome = `Lista de convidados - ${String(c.campos.evento_nomes || 'casal').replace(/[\\/:*?"<>|]/g, '')}.xlsx`;
      res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Length': buf.length, 'Content-Disposition': disposicao(nome), 'Cache-Control': 'private, no-store' });
      return res.end(buf);
    }
    if (req.method === 'GET' && url.pathname === '/api/pedidos/pdf') {
      const p = pedidos.carregar(DADOS, url.searchParams.get('id'));
      if (!p) return responder(res, 404, { erro: 'Pedido não encontrado.' });
      const pdf = await pedidos.gerarPdf(p, empresa());
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="orcamento-previo-${p.id}.pdf"` });
      return res.end(pdf);
    }
    const rota = rotas[`${req.method} ${url.pathname}`];
    if (!rota) return responder(res, 404, { erro: 'Não encontrado' });
    const corpo = req.method === 'POST' ? await lerCorpo(req) : {};
    if (req.method === 'POST') anotar({ corpo });
    let resposta = await rota(url.searchParams, corpo, req.usuario, req);
    // equipe não vê valores dos contratos
    if (req.usuario && req.usuario.papel !== 'admin' && url.pathname === '/api/contratos' && Array.isArray(resposta)) {
      resposta = resposta.map(({ valor_total, situacao_financeira, ...resto }) => resto);
    }
    return responder(res, 200, resposta);
  } catch (e) {
    const detalhes = e.properties?.errors?.map((x) => x.properties.explanation).join(' · ');
    return responder(res, 400, { erro: detalhes ? `${e.message}: ${detalhes}` : e.message });
  }
}

/** Instalações antigas: o atalho "Tayna Alves Assessoria" da Área de Trabalho passa a se chamar "Lotus". */
function renomearAtalho() {
  if (process.platform !== 'win32') return;
  const candidatas = [path.join(require('os').homedir(), 'Desktop'), path.join(require('os').homedir(), 'OneDrive', 'Desktop'),
    path.join(require('os').homedir(), 'OneDrive', 'Área de Trabalho')];
  for (const desk of candidatas) {
    try {
      const velho = path.join(desk, 'Tayna Alves Assessoria.lnk');
      const novo = path.join(desk, 'Lotus.lnk');
      if (fs.existsSync(velho) && !fs.existsSync(novo)) fs.renameSync(velho, novo);
    } catch { /* sem permissão: fica com o nome antigo */ }
  }
}

// no computador: só 127.0.0.1; no servidor (contêiner): HOST=0.0.0.0, e aí o login é obrigatório
const HOST = process.env.HOST || '127.0.0.1';
if (!['127.0.0.1', 'localhost', '::1'].includes(HOST) && !AUTH.ativo) {
  console.error('Recusado: para atender fora deste computador (HOST=' + HOST + ') ligue o login (LOTUS_LOGIN=1).');
  process.exit(1);
}
servidor.listen(PORTA, HOST, () => {
  const endereco = `http://localhost:${PORTA}`;
  // checklist 7 dias antes e lista final na véspera: 1 minuto depois de abrir e depois de hora em hora
  if (process.env.LOTUS_AUTOMATICOS !== '0') {
    const rodar = () => rodarAutomaticos().then((f) => { if (f.length) console.log(`Automático: ${f.map((x) => `${x.etapa} ${x.arquivo}${x.erro ? ` (erro: ${x.erro})` : ''}`).join('; ')}`); })
      .catch((e) => console.log(`Automático: ${e.message}`));
    setTimeout(rodar, 60e3).unref();
    setInterval(rodar, 3600e3).unref();
  }
  console.log('Lotus — sistema de gestão da Tayná Alves Assessoria');
  renomearAtalho();
  console.log(`  Aplicativo: ${endereco}`);
  console.log(PASTAS.modo === 'drive'
    ? `  Google Drive: ${DIR_GERADOS}`
    : `  ATENÇÃO: Google Drive não encontrado — salvando em ${DIR_GERADOS}`);
  console.log(`  Dados do sistema: ${DADOS}`);
  console.log('  Para encerrar: botão "Encerrar" na tela inicial (ou feche esta janela, se estiver visível).');
  if (!args.includes('--sem-navegador')) {
    const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const a = process.platform === 'win32' ? ['/c', 'start', '', endereco] : [endereco];
    spawn(cmd, a, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
});

servidor.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log(`O aplicativo já está aberto em http://localhost:${PORTA}`);
    if (!args.includes('--sem-navegador') && process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', `http://localhost:${PORTA}`], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    }
    process.exit(0);
  }
  throw e;
});
