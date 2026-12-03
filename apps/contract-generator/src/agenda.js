/**
 * Agenda do Lotus: datas de casamento (dos contratos), datas bloqueadas pela Tayná e reuniões dos pedidos do site.
 *  - Público (site): só a lista de datas ocupadas, sem nomes.
 *  - Equipe: o mês com casamentos, reuniões, bloqueios e (se o script do Google estiver atualizado) a agenda Google.
 * Bloqueios ficam em _DADOS DO SISTEMA/agenda/bloqueios.json.
 */
const fs = require('fs');
const path = require('path');

/** Casamentos por dia antes de a data aparecer como reservada no site (LOTUS_CASAMENTOS_POR_DIA, padrão 1). */
const POR_DIA = Math.max(1, parseInt(process.env.LOTUS_CASAMENTOS_POR_DIA, 10) || 1);
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** "16/04/2027" → "2027-04-16" (ou '' se não for data). */
function isoDeBr(br) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(br || '').trim());
  if (!m) return '';
  const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? '' : iso;
}
/** Dia (AAAA-MM-DD) de um instante no horário de Recife. */
const diaRecife = (inst) => new Date(new Date(inst).getTime() - 3 * 3600e3).toISOString().slice(0, 10);
const hojeRecife = () => diaRecife(Date.now());

const arqBloqueios = (dados) => path.join(dados, 'agenda', 'bloqueios.json');
function bloqueios(dados) {
  try { const j = JSON.parse(fs.readFileSync(arqBloqueios(dados), 'utf8')); return Array.isArray(j.bloqueios) ? j.bloqueios : []; } catch { return []; }
}
/** Bloqueia (ou libera) uma data. Devolve { antes, depois } para o registro. */
function bloquear(dados, { data, bloquear: sim = true, motivo = '', por = '' }) {
  if (!ISO.test(String(data || ''))) throw new Error('Data inválida.');
  const lista = bloqueios(dados);
  const antes = lista.find((b) => b.data === data) || null;
  if (sim && antes) throw new Error('Esta data já está bloqueada.');
  if (!sim && !antes) throw new Error('Esta data não está bloqueada.');
  const nova = sim ? [...lista, { data, motivo: String(motivo).slice(0, 300), por, em: new Date().toISOString() }].sort((a, b) => a.data.localeCompare(b.data))
    : lista.filter((b) => b.data !== data);
  fs.mkdirSync(path.dirname(arqBloqueios(dados)), { recursive: true });
  const tmp = `${arqBloqueios(dados)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ bloqueios: nova }, null, 2));
  fs.renameSync(tmp, arqBloqueios(dados));
  return { antes, depois: sim ? nova.find((b) => b.data === data) : null };
}

/** Casamentos por dia a partir dos contratos ({ arquivo, campos }). */
function casamentosPorDia(contratos) {
  const dias = new Map();
  for (const c of contratos) {
    const iso = isoDeBr(c.campos && c.campos.evento_data);
    if (!iso) continue;
    const f = c.campos;
    if (!dias.has(iso)) dias.set(iso, []);
    dias.get(iso).push({ arquivo: c.arquivo, nomes: f.evento_nomes || c.arquivo, numero_os: f.numero_os || '',
      linha: /^CE-/i.test(f.numero_os || '') ? 'Cerimonial' : 'Assessoria', horario: f.evento_horario || '', local: f.evento_local || '' });
  }
  return dias;
}

/** Datas que o site mostra como reservadas (casamentos no limite do dia + bloqueios), de hoje até `meses` à frente. */
function datasOcupadas(dados, contratos, { meses = 36 } = {}) {
  const de = hojeRecife();
  const lim = new Date(`${de}T12:00:00Z`); lim.setUTCMonth(lim.getUTCMonth() + meses);
  const ate = lim.toISOString().slice(0, 10);
  const set = new Set();
  for (const [dia, lista] of casamentosPorDia(contratos)) if (dia >= de && dia <= ate && lista.length >= POR_DIA) set.add(dia);
  for (const b of bloqueios(dados)) if (b.data >= de && b.data <= ate) set.add(b.data);
  return { de, ate, ocupadas: [...set].sort() };
}
const ocupada = (dados, contratos, iso) => Boolean(iso) && datasOcupadas(dados, contratos).ocupadas.includes(iso);

/** Mês para a equipe: { mes, dias: { 'AAAA-MM-DD': { casamentos, reunioes, bloqueio, google } } }. */
function mes(dados, contratos, listaPedidos, mesIso, google = []) {
  if (!/^\d{4}-\d{2}$/.test(String(mesIso || ''))) throw new Error('Mês inválido (AAAA-MM).');
  const dias = {};
  const dia = (d) => (dias[d] = dias[d] || { casamentos: [], reunioes: [], bloqueio: null, google: [] });
  for (const [d, lista] of casamentosPorDia(contratos)) if (d.startsWith(mesIso)) dia(d).casamentos = lista;
  for (const b of bloqueios(dados)) if (b.data.startsWith(mesIso)) dia(b.data).bloqueio = b;
  for (const p of listaPedidos) {
    const a = p.agenda;
    if (!a || !a.inicio || ['recusada', 'cancelada'].includes(a.estado)) continue;
    const d = diaRecife(a.inicio);
    if (d.startsWith(mesIso)) dia(d).reunioes.push({ pedido: p.id, nome: p.nome, inicio: a.inicio, estado: a.estado, meet: a.meet || '', evento: a.evento || '' });
  }
  const semDominio = (id) => String(id || '').replace(/@google\.com$/, '');
  const ids = new Set(Object.values(dias).flatMap((x) => x.reunioes.map((r) => semDominio(r.evento))).filter(Boolean));
  for (const g of google || []) {
    if (!g || !g.inicio || (g.id && ids.has(semDominio(g.id)))) continue; // a reunião do Lotus já aparece como reunião
    const d = g.dia_todo ? String(g.inicio).slice(0, 10) : diaRecife(g.inicio);
    if (d.startsWith(mesIso)) dia(d).google.push({ titulo: g.titulo || '(sem título)', inicio: g.inicio, fim: g.fim, dia_todo: Boolean(g.dia_todo), meet: g.meet || '' });
  }
  for (const x of Object.values(dias)) { x.reunioes.sort((a, b) => a.inicio.localeCompare(b.inicio)); x.google.sort((a, b) => String(a.inicio).localeCompare(String(b.inicio))); }
  return { mes: mesIso, hoje: hojeRecife(), por_dia: POR_DIA, dias };
}

module.exports = { POR_DIA, isoDeBr, diaRecife, hojeRecife, bloqueios, bloquear, casamentosPorDia, datasOcupadas, ocupada, mes };
