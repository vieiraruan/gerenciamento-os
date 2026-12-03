/* Site Tayná Alves Assessoria: menu no celular e pedido de orçamento ligado ao Lotus (/api/publico/*). */
(() => {
  const $ = (s) => document.querySelector(s);
  const WHATS = 'https://wa.me/5581996760320';
  const I = window.SITE_I18N || { idioma: 'pt', t: (k) => k };
  const t = I.t; const LANG = I.idioma;

  // Black Friday: o tema sai sozinho depois da data em data-bf-ate
  const fimBf = Date.parse(document.body.dataset.bfAte || '');
  if (fimBf && Date.now() > fimBf) document.body.classList.remove('bf');

  // ---- menu (celular/tablet) ----
  const botao = $('.menu-btn'); const menu = $('#menu');
  const fechar = () => { menu.classList.remove('aberto'); botao.setAttribute('aria-expanded', 'false'); botao.setAttribute('aria-label', t('menu.abrir')); };
  botao.addEventListener('click', () => {
    const abrir = !menu.classList.contains('aberto');
    menu.classList.toggle('aberto', abrir);
    botao.setAttribute('aria-expanded', String(abrir)); botao.setAttribute('aria-label', abrir ? t('menu.fechar') : t('menu.abrir'));
  });
  menu.addEventListener('click', (e) => { if (e.target.closest('a')) fechar(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });

  // ---- chamadas ao Lotus ----
  async function api(caminho, corpo) {
    const op = corpo ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) } : {};
    let r;
    try { r = await fetch(caminho, op); } catch { throw new Error(t('f.e_rede')); }
    let j = {}; try { j = await r.json(); } catch { /* resposta vazia */ }
    if (!r.ok || j.erro) throw new Error(j.erro || t('f.e_envio'));
    return j;
  }

  // ---- serviços (lista do Lotus; se falhar, fica a lista fixa) ----
  const SERVICOS_PADRAO = [
    ['so_vou_pra_casar', 'Só Vou Pra Casar'], ['essencial', 'O Essencial'], ['dia_d', 'Dia D Completo'], ['empurraozinho', 'O Empurrãozinho'],
    ['necessario', 'O Necessário'], ['nao_sei', { pt: 'Ainda não sei', en: "I don't know yet", es: 'Todavía no lo sé', fr: 'Je ne sais pas encore', de: 'Weiß ich noch nicht' }[LANG] || 'Ainda não sei'],
  ];
  const sel = $('#servico');
  function preencherServicos(lista) {
    sel.innerHTML = '';
    for (const [id, nome] of lista) { const o = document.createElement('option'); o.value = id; o.textContent = nome; sel.appendChild(o); }
    sel.value = lista.some(([id]) => id === 'essencial') ? 'essencial' : lista[0][0];
  }
  preencherServicos(SERVICOS_PADRAO);
  api(`/api/publico/servicos?idioma=${LANG}`).then((j) => { if (j.servicos && j.servicos.length) preencherServicos(j.servicos.map((s) => [s.id, s.nome])); }).catch(() => {});

  // ---- calendário de datas (o Lotus diz só quais datas estão reservadas, sem nomes) ----
  const LOCAL = { pt: 'pt-BR', en: 'en-GB', es: 'es-ES', fr: 'fr-FR', de: 'de-DE' }[LANG] || 'pt-BR';
  const SEG_PRIMEIRO = ['es', 'fr', 'de'].includes(LANG); // semana começa na segunda na Europa
  const campoData = document.querySelector('#formOrc [name="data"]');
  const calEl = $('#calendario'); const btnCal = $('#btnCal'); const calStatus = $('#calStatus');
  const pad = (n) => String(n).padStart(2, '0');
  const isoDe = (a, m, d) => `${a}-${pad(m + 1)}-${pad(d)}`;
  const hoje = (() => { const d = new Date(Date.now() - 3 * 3600e3); return d.toISOString().slice(0, 10); })(); // Recife
  let OCUP = null; let carregandoDatas = null;
  let vista = (() => { const [a, m] = hoje.split('-').map(Number); return { a, m: m - 1 }; })();
  function carregarDatas() {
    if (OCUP) return Promise.resolve(OCUP);
    if (!carregandoDatas) carregandoDatas = api('/api/publico/datas').then((j) => { OCUP = new Set(j.ocupadas || []); return OCUP; }).catch(() => { carregandoDatas = null; return null; });
    return carregandoDatas;
  }
  const dataOcupada = (v) => Boolean(v && OCUP && OCUP.has(v));
  function mostrarStatus() {
    const v = campoData.value;
    if (!v) { calStatus.hidden = true; return; }
    if (!OCUP) { carregarDatas().then((o) => { if (o) mostrarStatus(); }); return; }
    const [txt, cls] = v < hoje ? [t('cal.passada'), 'ruim'] : OCUP.has(v) ? [t('cal.ocupada_txt'), 'ruim'] : [t('cal.livre_txt'), 'bom'];
    calStatus.textContent = txt; calStatus.className = `cal-status ${cls}`; calStatus.hidden = false;
    campoData.setAttribute('aria-invalid', cls === 'ruim' ? 'true' : 'false');
    if (cls === 'ruim' && v >= hoje && calEl.hidden) abrirCal(true);
  }
  function desenharCal() {
    const { a, m } = vista;
    const primeiro = new Date(Date.UTC(a, m, 1)); const dias = new Date(Date.UTC(a, m + 1, 0)).getUTCDate();
    const desloc = (primeiro.getUTCDay() - (SEG_PRIMEIRO ? 1 : 0) + 7) % 7;
    const fmtMes = new Intl.DateTimeFormat(LOCAL, { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const fmtSem = new Intl.DateTimeFormat(LOCAL, { weekday: 'narrow', timeZone: 'UTC' });
    const fmtLongo = new Intl.DateTimeFormat(LOCAL, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const semanas = []; for (let i = 0; i < 7; i++) semanas.push(fmtSem.format(new Date(Date.UTC(2024, 0, (SEG_PRIMEIRO ? 1 : 7) + i))));
    const mesAtual = hoje.slice(0, 7) === isoDe(a, m, 1).slice(0, 7);
    let h = `<div class="cal-topo"><button type="button" class="cal-nav" data-cal="-1" aria-label="${t('cal.ant')}" ${mesAtual ? 'disabled' : ''}>‹</button>
      <p class="cal-mes" aria-live="polite">${((x) => x.charAt(0).toUpperCase() + x.slice(1))(fmtMes.format(primeiro))}</p><button type="button" class="cal-nav" data-cal="1" aria-label="${t('cal.prox')}">›</button></div>
      <div class="cal-grade" role="presentation">${semanas.map((x) => `<span class="cal-sem" aria-hidden="true">${x}</span>`).join('')}`;
    for (let i = 0; i < desloc; i++) h += '<span></span>';
    for (let d = 1; d <= dias; d++) {
      const iso = isoDe(a, m, d); const passada = iso < hoje; const oc = !passada && dataOcupada(iso);
      const rot = `${fmtLongo.format(new Date(`${iso}T12:00:00Z`))}${oc ? ` · ${t('cal.reservada')}` : passada ? '' : ` · ${t('cal.livre')}`}`;
      h += `<button type="button" class="cal-dia${oc ? ' ocupada' : ''}${iso === hoje ? ' hoje' : ''}" data-dia="${iso}" aria-label="${rot}" ${passada || oc ? 'disabled' : ''} aria-pressed="${campoData.value === iso}">${d}</button>`;
    }
    h += `</div><p class="cal-legenda"><span><i class="l-livre"></i>${t('cal.livre')}</span><span><i class="l-ocup"></i>${t('cal.reservada')}</span></p>`;
    calEl.innerHTML = h;
  }
  function abrirCal(sim) {
    calEl.hidden = !sim; btnCal.setAttribute('aria-expanded', String(sim));
    btnCal.querySelector('span').textContent = sim ? t('cal.fechar') : t('cal.ver');
    if (sim) {
      if (campoData.value && campoData.value >= hoje) { const [a, m] = campoData.value.split('-').map(Number); vista = { a, m: m - 1 }; }
      desenharCal(); carregarDatas().then(() => { if (!calEl.hidden) desenharCal(); });
    }
  }
  btnCal.addEventListener('click', () => abrirCal(calEl.hidden));
  calEl.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-cal]');
    if (nav) { vista.m += Number(nav.dataset.cal); if (vista.m < 0) { vista.m = 11; vista.a--; } if (vista.m > 11) { vista.m = 0; vista.a++; } desenharCal(); return; }
    const dia = e.target.closest('[data-dia]');
    if (dia && !dia.disabled) { campoData.value = dia.dataset.dia; desenharCal(); mostrarStatus(); calEl.querySelector(`[data-dia="${dia.dataset.dia}"]`).focus(); }
  });
  campoData.min = hoje;
  campoData.addEventListener('change', mostrarStatus);
  campoData.addEventListener('focus', () => carregarDatas(), { once: true });

  // ---- 1. pedido de orçamento ----
  const form = $('#formOrc'); const erroOrc = $('#erroOrc'); const btnEnviar = $('#btnEnviar');
  let pedido = null; let escolhido = null;
  const mostrarErro = (el, msg) => { el.textContent = msg; el.hidden = !msg; };

  function validar() {
    const f = form.elements; let primeiro = null;
    const marca = (campo, ok) => { campo.setAttribute('aria-invalid', ok ? 'false' : 'true'); if (!ok && !primeiro) primeiro = campo; };
    marca(f.nome, f.nome.value.trim().length >= 3);
    const dig = f.whatsapp.value.replace(/\D/g, '');
    marca(f.whatsapp, dig.length === 0 || dig.length >= 8);
    marca(f.email, /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.value.trim()));
    if (primeiro) { primeiro.focus(); return t('f.e_campos'); }
    if (dataOcupada(f.data.value)) { f.data.focus(); abrirCal(true); return t('f.e_data'); }
    if (!f.consentimento.checked) { f.consentimento.focus(); return t('f.e_lgpd'); }
    return '';
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = validar(); mostrarErro(erroOrc, msg); if (msg) return;
    const f = form.elements;
    const dados = {
      nome: f.nome.value.trim(), whatsapp: f.whatsapp.value.trim(), email: f.email.value.trim(), data: f.data.value,
      convidados: f.convidados.value, cidade: f.cidade.value.trim(), servico: f.servico.value, fora: f.fora.checked,
      mensagem: f.mensagem.value.trim(), consentimento: f.consentimento.checked, site: f.site.value, idioma: LANG,
    };
    btnEnviar.disabled = true; btnEnviar.textContent = t('f.enviando');
    try {
      pedido = await api('/api/publico/orcamento', dados);
      $('#servicoNome').textContent = pedido.servico || sel.options[sel.selectedIndex].text;
      $('#msgRecebido').textContent = t('f.recebido_n', { nome: dados.nome });
      const w = pedido.whatsapp || WHATS; $('#linkWhats').href = w; $('#linkWhats2').href = w;
      form.hidden = true; $('#etapaEnviado').hidden = false;
      $('#painel').scrollIntoView({ behavior: 'smooth', block: 'start' });
      carregarHorarios();
    } catch (err) { mostrarErro(erroOrc, err.message); }
    finally { btnEnviar.disabled = false; btnEnviar.textContent = t('f.enviar'); }
  });

  // ---- 2. horário para conversar com a Tayná ----
  const caixaHorarios = $('#horarios'); const btnAgendar = $('#btnAgendar'); const erroAgenda = $('#erroAgenda');
  async function carregarHorarios() {
    caixaHorarios.innerHTML = `<p class="pequeno">${t('f.carregando')}</p>`; btnAgendar.hidden = true; escolhido = null;
    let lista = [];
    try { lista = (await api(`/api/publico/horarios?idioma=${LANG}`)).horarios || []; } catch { /* sem agenda: só WhatsApp */ }
    caixaHorarios.innerHTML = '';
    if (!lista.length) {
      caixaHorarios.innerHTML = `<p class="pequeno">${t('f.sem_horarios')}</p>`;
      return;
    }
    lista.slice(0, 12).forEach((h, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', i === 0 ? 'true' : 'false');
      b.textContent = h.rotulo; b.dataset.inicio = h.inicio;
      b.addEventListener('click', () => {
        caixaHorarios.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', 'false'));
        b.setAttribute('aria-checked', 'true'); escolhido = h;
      });
      caixaHorarios.appendChild(b);
    });
    escolhido = lista[0]; btnAgendar.hidden = false;
  }
  btnAgendar.addEventListener('click', async () => {
    if (!pedido || !escolhido) return;
    mostrarErro(erroAgenda, ''); btnAgendar.disabled = true; btnAgendar.textContent = t('f.enviando');
    try {
      const r = await api('/api/publico/agenda', { id: pedido.id, token: pedido.token, inicio: escolhido.inicio, idioma: LANG });
      const quando = r.rotulo || escolhido.rotulo;
      if (r.confirmada) {
        $('#agTit').textContent = t('f.mt_tit');
        $('#agTxt').innerHTML = t('f.mt_txt', { quando: quando.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])) });
        if (r.meet && /^https:\/\/meet\.google\.com\//.test(r.meet)) { const a = $('#linkMeet'); a.href = r.meet; $('#linkMeetTxt').textContent = t('f.mt_link'); a.hidden = false; }
      } else {
        $('#agTit').textContent = t('f.ag_tit');
        $('#agTxt').innerHTML = t('f.ag_txt'); $('#horarioEscolhido').textContent = quando;
      }
      $('#etapaEnviado').hidden = true; $('#etapaAgendado').hidden = false;
      $('#painel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      mostrarErro(erroAgenda, err.message);
      carregarHorarios();
    } finally { btnAgendar.disabled = false; btnAgendar.textContent = t('f.solicitar'); }
  });

  // ---- 3. recomeçar ----
  $('#btnRecomecar').addEventListener('click', () => {
    form.reset(); sel.value = 'essencial'; pedido = null; calStatus.hidden = true; abrirCal(false); $('#linkMeet').hidden = true;
    $('#etapaAgendado').hidden = true; $('#etapaEnviado').hidden = true; form.hidden = false;
    form.elements.nome.focus();
  });
})();
