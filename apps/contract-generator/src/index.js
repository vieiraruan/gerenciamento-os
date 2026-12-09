#!/usr/bin/env node
'use strict';

/**
 * Gerador de contratos e ordens de serviço.
 *
 * Uso:
 *   node src/index.js <dados.txt> [--saida pasta] [--clientes pasta] [--sem-pdf] [--sem-os]
 *
 * Gera, numa pasta "<numero_os> - <nomes>":
 *   CT-AS-0043-271020261844MARIA-JOAO_CONTRATO-TAYNA-ALVES-ASSESSORIA.docx/.pdf      contrato modular
 *   OS-AS-0043-271020261844MARIA-JOAO_ORDEM-SERVICO-TAYNA-ALVES-ASSESSORIA.docx/.pdf ordem de serviço
 *   (número do contrato + data/hora da geração ddmmaaaahhmm + noiva-noivo)
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const PizZip = require('pizzip');
const Docxtemplater = require('docxtemplater');
const { parseTxt } = require('./parser');
const { enriquecer } = require('./calculos');
const { aplicarCliente } = require('./cadastros');
const { montarContrato } = require('./contrato');
const { obterNumero } = require('./numeracao');

const { resolverPastas, prepararPastas } = require('./pastas');
const { criarPlanilha } = require('./planilhaAssessoria');

const RAIZ = path.resolve(__dirname, '..');
const DIR_TEMPLATES = path.join(RAIZ, 'templates');

// Campos opcionais: se ficarem vazios no documento, não aparecem como "NÃO INFORMADO".
const OPCIONAIS = new Set(['observacoes', 'desconto_fmt', 'alerta_horas']);

function carregarJson(arquivo, padrao) {
  if (!fs.existsSync(arquivo)) return padrao;
  // remove BOM (o Bloco de Notas do Windows pode salvar com ele)
  return JSON.parse(fs.readFileSync(arquivo, 'utf8').replace(/^\uFEFF/, ''));
}

function slug(texto) {
  return String(texto || '')
    .normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-zA-Z0-9&]+/g, ' ').replace(/\s*&\s*/g, ' & ').trim().toUpperCase();
}

/** "Maria Eduarda & Roberto" → "MARIA_EDUARDA-ROBERTO" (noiva-noivo, sem acentos). */
function nomesArquivo(nomes) {
  return String(nomes || '')
    .normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .split(/\s*(?:&|\+|,|\s+e\s+)\s*/i)
    .map((n) => n.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase())
    .filter(Boolean)
    .join('-') || 'SEM-NOME';
}

/** Data e hora da geração no formato ddmmaaaahhmm. */
function carimbo(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}${p(d.getMonth() + 1)}${d.getFullYear()}${p(d.getHours())}${p(d.getMinutes())}`;
}

/** Nome-base dos documentos: CT-AS-0043-271020261844MARIA-JOAO_CONTRATO-TAYNA-ALVES-ASSESSORIA */
function nomeDocumento(tipo, numero, nomes, quando) {
  const sufixo = tipo === 'OS' ? 'ORDEM-SERVICO' : 'CONTRATO';
  return `${tipo}-${numero}-${carimbo(quando)}${nomesArquivo(nomes)}_${sufixo}-TAYNA-ALVES-ASSESSORIA`;
}

function renderizar(modelo, dados, destino) {
  const zip = new PizZip(fs.readFileSync(path.join(DIR_TEMPLATES, modelo)));
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: (parte) => {
      if (parte.module) return '';
      return OPCIONAIS.has(parte.value) ? '' : `[[${parte.value} NÃO INFORMADO]]`;
    },
  });
  doc.render(dados);
  fs.writeFileSync(destino, doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' }));
  return destino;
}

async function gerarContrato(arquivoTxt, opcoes = {}) {
  // Pastas padrão: Google Drive (CONTRATOS GERADOS) quando disponível; ver src/pastas.js
  const p = resolverPastas();
  const {
    saida = p.saida, pdf = true, os: comOs = true,
    clientes = process.env.CONTRATOS_CLIENTES || p.clientes,
    sequencias = p.sequencias, empresa: arqEmpresa = p.empresa,
  } = Object.fromEntries(Object.entries(opcoes).filter(([, v]) => v !== undefined));
  const modelos = carregarJson(path.join(DIR_TEMPLATES, 'modelos.json'), {});
  const catalogo = carregarJson(path.join(DIR_TEMPLATES, 'servicos.json'), {});
  const empresa = carregarJson(arqEmpresa, {});
  if (!empresa.razao_social) throw new Error(`Dados da empresa não encontrados (${arqEmpresa}).`);
  fs.mkdirSync(path.dirname(sequencias), { recursive: true });

  const brutos = aplicarCliente(parseTxt(fs.readFileSync(arquivoTxt, 'utf8')), clientes);
  const nomeModelo = brutos.modelo || 'casamento';
  const modelo = modelos[nomeModelo];
  if (!modelo) {
    throw new Error(`modelo "${nomeModelo}" não encontrado. Disponíveis: ${Object.keys(modelos).join(', ')}`);
  }

  const faltando = (modelo.obrigatorios || []).filter((c) => !brutos[c]);
  if (faltando.length) {
    throw new Error(`Campos obrigatórios ausentes no .txt: ${faltando.join(', ')}`);
  }

  // Valida tudo antes de reservar número, para não "queimar" numeração com erro.
  const contrato = montarContrato(brutos, catalogo);
  enriquecer({ ...brutos, ...contrato }, empresa);

  const numero = obterNumero({
    informado: brutos.numero_os,
    linha: contrato.linha,
    arquivoSequencias: sequencias,
    arquivoTxt,
  });
  const dados = enriquecer({ ...brutos, ...contrato, numero_os: numero }, empresa);

  // Pasta do casal no padrão do Drive, dentro de CONTRATOS/ASSESSORIA ou CONTRATOS/CERIMONIAL:
  //   ASSESSORIA/(AS-0043) ASSESSORIA NOIVA E NOIVO/
  //   ├── 001. Tayná Alves Assessoria/   contrato + ordem de serviço
  //   └── PLANILHA DE ASSESSORIA Noiva & Noivo.xlsx
  const linhaNome = contrato.linha === 'AS' ? 'ASSESSORIA' : 'CERIMONIAL';
  const pastaCasal = path.join(saida, linhaNome, `(${numero}) ${linhaNome} ${slug(brutos.evento_nomes)}`);
  const nomeEmpresa = String(empresa.nome_fantasia || empresa.razao_social).replace(/[\\/:*?"<>|]/g, '');
  const pasta = path.join(pastaCasal, `001. ${nomeEmpresa}`);
  fs.mkdirSync(pasta, { recursive: true });

  const agora = new Date();
  const nomeCt = nomeDocumento('CT', numero, brutos.evento_nomes, agora);
  const nomeOs = nomeDocumento('OS', numero, brutos.evento_nomes, agora);
  const arquivos = [renderizar(modelo.arquivo, dados, path.join(pasta, `${nomeCt}.docx`))];
  if (comOs) arquivos.push(renderizar('ordem_servico.docx', dados, path.join(pasta, `${nomeOs}.docx`)));
  const pdfs = pdf ? arquivos.map((a) => converterPdf(a, pasta)).filter(Boolean) : [];

  const planilha = await criarPlanilha(pastaCasal, { brutos, dados, empresa });

  return {
    numero, pasta, pastaCasal, planilha,
    arquivos: [...arquivos, ...pdfs, ...(planilha.criada ? [planilha.arquivo] : [])],
    dados,
  };
}

/**
 * Converte para PDF tentando, nesta ordem:
 *   1. LibreOffice (soffice) no PATH ou na pasta padrão do Windows
 *   2. Microsoft Word (somente Windows, via automação COM)
 */
function converterPdf(docx, saida) {
  const pdf = path.join(saida, path.basename(docx).replace(/\.docx$/, '.pdf'));

  const soffices = ['soffice'];
  if (process.platform === 'win32') {
    soffices.push(
      'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
      'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
    );
  }
  for (const bin of soffices) {
    try {
      execFileSync(bin, ['--headless', '--convert-to', 'pdf', '--outdir', saida, docx], {
        stdio: 'ignore',
      });
      if (fs.existsSync(pdf)) return pdf;
    } catch {
      /* tenta o próximo */
    }
  }

  if (process.platform === 'win32') {
    const script = [
      '$ErrorActionPreference = "Stop"',
      '$w = New-Object -ComObject Word.Application',
      '$w.Visible = $false',
      'try {',
      '  $d = $w.Documents.Open($env:DOCX_ORIGEM, $false, $true)',
      '  $d.ExportAsFixedFormat($env:PDF_DESTINO, 17)',
      '  $d.Close($false)',
      '} finally { $w.Quit() }',
    ].join('; ');
    try {
      execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
        { stdio: 'ignore', env: { ...process.env, DOCX_ORIGEM: path.resolve(docx), PDF_DESTINO: path.resolve(pdf) } },
      );
      if (fs.existsSync(pdf)) return pdf;
    } catch {
      /* Word não disponível */
    }
  }

  console.warn('Aviso: nem LibreOffice nem Microsoft Word encontrados, PDF não gerado.');
  return undefined;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const comValor = ['--saida', '--clientes'];
  const arquivo = args.filter((a, i) => !a.startsWith('--') && !comValor.includes(args[i - 1]))[0];
  if (!arquivo) {
    console.error('Uso: node src/index.js <dados.txt> [--saida pasta] [--clientes pasta] [--sem-pdf] [--sem-os]');
    process.exit(1);
  }
  const valor = (op) => (args.indexOf(op) > -1 ? args[args.indexOf(op) + 1] : undefined);
  (async () => {
    const r = await gerarContrato(arquivo, {
      saida: valor('--saida'),
      clientes: valor('--clientes'),
      pdf: !args.includes('--sem-pdf'),
      os: !args.includes('--sem-os'),
    });
    console.log(`✔ Contrato ${r.numero}  →  ${r.pastaCasal}`);
    r.arquivos.forEach((a) => console.log(`  ${path.relative(r.pastaCasal, a)}`));
    if (!r.planilha.criada) console.log(`  (planilha financeira já existia — mantida: ${path.basename(r.planilha.arquivo)})`);
  })().catch((e) => {
    const detalhes = e.properties?.errors?.map((x) => x.properties.explanation).join('\n  ');
    console.error(`✖ ${e.message}${detalhes ? `\n  ${detalhes}` : ''}`);
    process.exit(1);
  });
}

/**
 * Cria só a "PLANILHA DE ASSESSORIA <casal>.xlsx" de um contrato já gerado (com número), sem refazer o
 * contrato nem a ordem de serviço. Não sobrescreve uma planilha existente.
 */
async function criarPlanilhaDoContrato(arquivoTxt, opcoes = {}) {
  const p = resolverPastas();
  const saida = opcoes.saida || p.saida;
  const clientes = opcoes.clientes || process.env.CONTRATOS_CLIENTES || p.clientes;
  const catalogo = carregarJson(path.join(DIR_TEMPLATES, 'servicos.json'), {});
  const empresa = carregarJson(opcoes.empresa || p.empresa, {});
  const brutos = aplicarCliente(parseTxt(fs.readFileSync(arquivoTxt, 'utf8')), clientes);
  if (!brutos.numero_os) throw new Error('Este contrato ainda não tem número: gere o contrato primeiro.');
  const contrato = montarContrato(brutos, catalogo);
  const dados = enriquecer({ ...brutos, ...contrato }, empresa);
  const linhaNome = /^CE/i.test(brutos.numero_os) ? 'CERIMONIAL' : 'ASSESSORIA';
  const padrao = path.join(saida, linhaNome, `(${brutos.numero_os}) ${linhaNome} ${slug(brutos.evento_nomes)}`);
  // pasta do casal que já existe (o nome pode ter sido ajustado à mão no Drive)
  let pastaCasal = padrao;
  const dirLinha = path.join(saida, linhaNome);
  if (fs.existsSync(dirLinha)) {
    const achada = fs.readdirSync(dirLinha).find((n) => n.toUpperCase().startsWith(`(${brutos.numero_os.toUpperCase()})`));
    if (achada) pastaCasal = path.join(dirLinha, achada);
  }
  fs.mkdirSync(pastaCasal, { recursive: true });
  return { pastaCasal, ...(await criarPlanilha(pastaCasal, { brutos, dados, empresa })) };
}

/**
 * PDF do contrato com os dados atuais do .txt (já numerado), numa pasta temporária: não reserva número,
 * não cria pasta no Drive nem mexe na planilha. Serve para baixar uma cópia quando a pasta do casal não tem o contrato.
 */
async function contratoPdfAtual(arquivoTxt, opcoes = {}) {
  const p = resolverPastas();
  const clientes = opcoes.clientes || process.env.CONTRATOS_CLIENTES || p.clientes;
  const modelos = carregarJson(path.join(DIR_TEMPLATES, 'modelos.json'), {});
  const catalogo = carregarJson(path.join(DIR_TEMPLATES, 'servicos.json'), {});
  const empresa = carregarJson(opcoes.empresa || p.empresa, {});
  if (!empresa.razao_social) throw new Error('Dados da empresa não encontrados.');
  const brutos = aplicarCliente(parseTxt(fs.readFileSync(arquivoTxt, 'utf8')), clientes);
  if (!brutos.numero_os) throw new Error('Este contrato ainda não tem número: gere o contrato primeiro em Contratos.');
  const modelo = modelos[brutos.modelo || 'casamento'];
  if (!modelo) throw new Error(`Modelo "${brutos.modelo}" não encontrado.`);
  const faltando = (modelo.obrigatorios || []).filter((c) => !brutos[c]);
  if (faltando.length) throw new Error(`Faltam dados no contrato para gerar o PDF: ${faltando.join(', ')}. Complete em Contratos.`);
  const contrato = montarContrato(brutos, catalogo);
  const dados = enriquecer({ ...brutos, ...contrato }, empresa);
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lotus-ct-'));
  const nome = nomeDocumento('CT', brutos.numero_os, brutos.evento_nomes, new Date());
  const docx = renderizar(modelo.arquivo, dados, path.join(tmp, `${nome}.docx`));
  const pdf = converterPdf(docx, tmp);
  if (!pdf) { fs.rmSync(tmp, { recursive: true, force: true }); throw new Error('Não consegui converter para PDF (LibreOffice ausente).'); }
  const conteudo = fs.readFileSync(pdf);
  fs.rmSync(tmp, { recursive: true, force: true });
  return { nome: `${nome}.pdf`, conteudo };
}

module.exports = { gerarContrato, prepararPastas, criarPlanilhaDoContrato, contratoPdfAtual, converterPdf };
