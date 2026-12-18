'use strict';
// Interfaz de la versión HTML (archivo único). Usa los mismos módulos de reglas, estadísticas e informe que el servidor.
(function () {
  const solo = require('./solo'); const texts = require('./texts'); const survey = require('./survey');
  const { analyzeData } = require('./stats'); const { buildReport, studentSummary } = require('./report'); const { buildExportData } = require('./export');
  const { protocolCard, T4_VERSIONS } = require('./config'); const { mulBp } = require('./money');
  const app = document.getElementById('app'); const who = document.getElementById('who');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ecu = (c) => (c == null ? '—' : (c / 100).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ECU');
  const pct = (p) => (p * 100).toLocaleString('es-BO', { maximumFractionDigits: 1 }) + '\u00a0%';
  const now = () => new Date().toISOString();
  const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => localStorage.setItem(k, JSON.stringify(v)), del: (k) => localStorage.removeItem(k) };
  const download = (name, data, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); };
  const baseLink = () => (location.protocol.startsWith('http') ? location.origin + location.pathname : null);

  // ================= ESTUDIANTE =================
  const SKEY = (code) => 'sorp_html_est_' + code;
  let cur = null; // { info, st }
  function loadStudent(code) { const info = solo.decodeCode(code); const st = LS.get(SKEY(info.code), null) || { code: info.code, started_at: now(), inputs: [], revealed: 0, dismissed: 0 }; LS.set(SKEY(info.code), st); LS.set('sorp_html_actual', info.code); cur = { info, st }; }
  const save = () => LS.set(SKEY(cur.info.code), cur.st);
  const player = () => ({ room: cur.info.room, seat: cur.info.seat, treatment: cur.info.treatment, value_v: cur.info.value_v });

  function studentEntry(prefill, msg) {
    who.hidden = true;
    const last = LS.get('sorp_html_actual', null);
    app.innerHTML = `<div class="card"><h2>Entrar con tu código</h2><p class="muted">Tu docente te entregó un código personal. Escríbelo tal como aparece.</p>
      <form id="f"><label for="c">Código</label><input id="c" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABC123-DEF456-GHJ789" value="${esc(prefill || '')}">
      <p class="error" id="e" role="alert">${esc(msg || '')}</p><button type="submit">Entrar</button></form></div>
      ${last && !prefill ? `<div class="card"><p>Tienes una actividad guardada en este dispositivo.</p><button class="sec" id="cont">Continuar donde quedé</button></div>` : ''}
      <p class="muted center"><a href="#">Volver</a></p>`;
    document.getElementById('f').onsubmit = (e) => { e.preventDefault(); try { loadStudent(document.getElementById('c').value); location.hash = '#juego'; render(); } catch (er) { document.getElementById('e').textContent = er.message; } };
    const c = document.getElementById('cont'); if (c) c.onclick = () => { loadStudent(last); location.hash = '#juego'; render(); };
  }

  const propCard = (extra = '') => `<div class="card"><h2>Tus datos</h2><dl class="kv"><dt>Inmueble</dt><dd>${esc(cur.info.property_label)}</dd><dt>Valor verdadero (V)</dt><dd>${cur.info.value_v.toLocaleString('es-BO')} ECU</dd>${extra}</dl></div>`;
  function historyBlock(S) {
    const done = S.decs.filter((d) => d.round <= cur.st.dismissed);
    if (!done.length) return '';
    const rows = done.map((r) => `<tr><td>${r.round}</td><td>${r.declared.toLocaleString('es-BO')}</td><td>${ecu(r.income_c)}</td><td>${ecu(r.current_tax_c)}</td><td>${r.arrears_paid_c ? ecu(r.arrears_paid_c) : '—'}</td><td>${r.audited ? 'Sí · ' + ecu(r.audit_principal_c + r.audit_fine_c) : 'No'}</td><td>${ecu(r.end_balance_c)}</td></tr>`).join('');
    const obs = solo.obligationsView(S, S.next).filter((o) => o.origin_round <= cur.st.dismissed);
    const ot = obs.length ? `<h3>Mis deudas por ronda de origen</h3><div class="tw"><table class="t"><thead><tr><th>Origen</th><th>Principal</th><th>Pagado voluntariamente</th><th>Cobrado en auditoría</th><th>Descontado</th><th>Pendiente</th><th>Estado</th></tr></thead><tbody>${obs.map((o) => `<tr><td>${o.origin_round}</td><td>${ecu(o.principal_c)}</td><td>${ecu(o.pagado_voluntario_c)}</td><td>${ecu(o.cobrado_auditoria_c)}</td><td>${ecu(o.descontado_c)}</td><td>${ecu(o.pendiente_c)}</td><td>${esc(o.estado)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No tienes deudas registradas.</p>';
    return `<details class="card"><summary>Mi historial privado</summary><div class="tw"><table class="t"><thead><tr><th>Ronda</th><th>Declarado</th><th>Ingreso</th><th>Impuesto</th><th>Atrasos</th><th>Auditoría</th><th>Saldo final</th></tr></thead><tbody>${rows}</tbody></table></div>${ot}</details>`;
  }

  function render() {
    if (!cur) { const c = LS.get('sorp_html_actual', null); if (!c) return studentEntry(); try { loadStudent(c); } catch { return studentEntry(); } }
    const { info, st } = cur; const cfg = info.cfg;
    who.hidden = false; who.textContent = 'Puesto ' + info.seat;
    const S = solo.simulate(cfg, player(), st.inputs);
    const last = st.inputs.length;
    window.scrollTo(0, 0);
    if (!st.instructions_ack_at) {
      const ins = texts.instructions(cfg);
      app.innerHTML = `<div class="card"><h2>${esc(ins.title)}</h2>${ins.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('')}</div>${propCard()}<p class="chip">Puesto ${info.seat}</p><button id="go" style="width:100%">Comenzar</button>`;
      document.getElementById('go').onclick = () => { st.instructions_ack_at = now(); save(); render(); };
      return;
    }
    if (last > st.revealed) {
      app.innerHTML = `<p class="chip">Ronda actual: ${last}</p><div class="card center"><h2>Tu pago quedó registrado</h2><p>La decisión de esta ronda ya no se puede modificar.</p><button id="go">¿Fui auditado?</button></div>`;
      document.getElementById('go').onclick = () => { st.revealed = last; save(); render(); };
      return;
    }
    if (last > st.dismissed) return showResult(S, S.decs[last - 1]);
    const ann = texts.announcement(cfg, info.treatment);
    if (ann && S.next > cfg.announce_round && !st.announcement_ack_at) {
      if (!st.announcement_shown_at) { st.announcement_shown_at = now(); save(); }
      app.innerHTML = `<div class="card"><h2>${esc(ann.title)}</h2>${ann.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('')}</div><button id="go" style="width:100%">Entendido</button>`;
      document.getElementById('go').onclick = () => { st.announcement_ack_at = now(); save(); render(); };
      return;
    }
    if (S.next <= cfg.rounds) return decide(S);
    if (!st.survey) return renderSurvey(S);
    return finish(S);
  }

  function decide(S) {
    const cfg = cur.info.cfg; const r = S.next; const prep = solo.prepare(S, r);
    let opt = null;
    let amHtml = '';
    if (prep.am) {
      const rem = texts.reminder(cfg, cur.info.treatment, r, { remaining: prep.am.remaining, discount_bp: prep.am.discount_bp });
      const toPay = prep.el.reduce((s, o) => s + mulBp(o.principal_c - o.paid_amnesty_c - o.paid_audit_c - o.condoned_c, 10000 - prep.am.discount_bp), 0);
      prep.toPay = toPay; prep.rem = rem;
      amHtml = `<div class="card"><h2>${esc(rem.title)}</h2>${rem.lines.map((l) => `<p>${esc(l)}</p>`).join('')}
        ${prep.needChoice ? `<div class="tw"><table class="t"><thead><tr><th>Ronda de origen</th><th>Pendiente</th><th>A pagar</th></tr></thead><tbody>${prep.el.map((o) => { const pe = o.principal_c - o.paid_amnesty_c - o.paid_audit_c - o.condoned_c; return `<tr><td>${o.origin_round}</td><td>${ecu(pe)}</td><td>${ecu(mulBp(pe, 10000 - prep.am.discount_bp))}</td></tr>`; }).join('')}</tbody></table></div>
          <p>Total a pagar si regularizas: <b>${ecu(toPay)}</b>${toPay < prep.total ? ` <span class="muted">(deuda ${ecu(prep.total)})</span>` : ''}</p>
          <div class="choice">${rem.options.map((o) => `<button type="button" data-opt="${o.value}" aria-pressed="false">${esc(o.label)}</button>`).join('')}</div>`
        : '<p class="muted">No tienes deudas pendientes que se puedan regularizar en esta ronda.</p>'}</div>`;
    }
    app.innerHTML = `<p class="chip">Ronda actual: ${r}</p>
      ${propCard(`<dt>Ingreso de esta ronda</dt><dd>${ecu(prep.income)}</dd><dt>Saldo previo</dt><dd>${ecu(prep.start)}</dd><dt>Impuesto</dt><dd>${(cfg.tax_bp / 100).toLocaleString('es-BO')}\u00a0% del valor declarado</dd><dt>Probabilidad de auditoría vigente</dt><dd>${pct(prep.prob)}</dd>`)}
      <form class="card" id="fd" novalidate><h2><label for="dec" style="margin:0">¿Qué valor de tu inmueble declaras en esta ronda?</label></h2>
        <input id="dec" type="number" inputmode="numeric" min="0" max="${cur.info.value_v}" step="1" placeholder="Entre 0 y ${cur.info.value_v}" autocomplete="off">
        <p class="hint">Puedes declarar cualquier número entero entre 0 y ${cur.info.value_v.toLocaleString('es-BO')} ECU.</p>
        <button type="button" id="calc" class="sec">Calcular impuesto</button><p class="error" id="err" role="alert"></p></form>
      ${amHtml}<div id="review"></div>${historyBlock(S)}`;
    let reviewed = false;
    const review = () => {
      const err = document.getElementById('err'); err.textContent = '';
      const v = document.getElementById('dec').value.trim(); const n = Number(v);
      if (v === '' || !Number.isInteger(n) || n < 0 || n > cur.info.value_v) { err.textContent = `Escribe un número entero entre 0 y ${cur.info.value_v}.`; return; }
      reviewed = true;
      const tax = mulBp(n * 100, cfg.tax_bp); const arrears = prep.needChoice && opt === 1 ? prep.toPay : 0;
      document.getElementById('review').innerHTML = `<div class="card"><h2>Revisa antes de confirmar</h2><dl class="kv"><dt>Valor declarado</dt><dd>${n.toLocaleString('es-BO')} ECU</dd><dt>Pago ordinario: impuesto de esta ronda</dt><dd>${ecu(tax)}</dd>
        ${prep.needChoice ? `<dt>${esc(prep.rem.title)}</dt><dd>${opt == null ? '<span class="error">elige una opción</span>' : opt === 1 ? ecu(arrears) + ' (operación separada)' : esc(prep.rem.options[1].label)}</dd>` : ''}
        <dt>Saldo después de estos pagos</dt><dd>${ecu(prep.start + prep.income - tax - arrears)}</dd></dl><p class="muted">Al confirmar, la decisión es definitiva. Después podrás ver si fuiste auditado/a.</p>
        <button id="conf" style="width:100%" ${prep.needChoice && opt == null ? 'disabled' : ''}>Confirmar pago</button><p class="error" id="err2"></p></div>`;
      document.getElementById('conf').onclick = (e) => {
        e.currentTarget.disabled = true;
        if (cur.st.inputs.length !== r - 1) return render(); // doble toque o pestaña duplicada
        const inp = { r, d: n, o: prep.needChoice ? opt : null, t: now() };
        try { solo.simulate(cfg, player(), [...cur.st.inputs, inp]); } catch (er) { document.getElementById('err2').textContent = er.message; e.currentTarget.disabled = false; return; }
        cur.st.inputs.push(inp); save(); render();
      };
      document.getElementById('conf').scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    document.getElementById('dec').oninput = () => { reviewed = false; document.getElementById('review').innerHTML = ''; };
    app.querySelectorAll('[data-opt]').forEach((b) => (b.onclick = () => { opt = Number(b.dataset.opt); app.querySelectorAll('[data-opt]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); if (reviewed) review(); }));
    document.getElementById('calc').onclick = review;
  }

  function showResult(S, row) {
    const r = solo.resultView(S, row);
    const det = r.audited ? (r.audit_detail.length ? `<div class="tw"><table class="t"><thead><tr><th>Ronda de origen</th><th>Impuesto debido</th><th>Pagado</th><th>Saldo pendiente</th><th>Multa</th><th>Total cobrado</th></tr></thead><tbody>${r.audit_detail.map((d) => `<tr><td>${d.origin_round}</td><td>${ecu(d.impuesto_debido_c)}</td><td>${ecu(d.pagado_en_origen_c)}</td><td>${ecu(d.saldo_pendiente_c)}</td><td>${ecu(d.multa_c)}</td><td>${ecu(d.total_cobrado_c)}</td></tr>`).join('')}</tbody></table></div>${r.audit_fine_unpaid_c ? `<p class="notice">Multa no cubierta por falta de saldo: ${ecu(r.audit_fine_unpaid_c)}</p>` : ''}` : '<p>No tenías deudas pendientes en las rondas revisadas: el cobro es 0 ECU.</p>') : '';
    app.innerHTML = `<p class="chip">Ronda actual: ${r.round}</p><div class="card"><h2>${r.audited ? 'Sí, fuiste auditado/a en esta ronda' : 'No fuiste auditado/a en esta ronda'}</h2>${det}</div>
      <div class="card"><h2>Resumen de la ronda</h2><dl class="kv"><dt>Saldo inicial</dt><dd>${ecu(r.start_balance_c)}</dd><dt>+ Ingreso</dt><dd>${ecu(r.income_c)}</dd><dt>− Impuesto corriente (declaraste ${r.declared.toLocaleString('es-BO')})</dt><dd>${ecu(r.current_tax_c)}</dd>
      ${r.arrears_paid_c ? `<dt>− Pago de deudas anteriores</dt><dd>${ecu(r.arrears_paid_c)}</dd>` : ''}${r.audited ? `<dt>− Cobro de auditoría (principal)</dt><dd>${ecu(r.audit_principal_c)}</dd><dt>− Multa pagada</dt><dd>${ecu(r.audit_fine_c)}</dd>` : ''}
      <dt><b>Saldo final</b></dt><dd>${ecu(r.end_balance_c)}</dd></dl>${r.condoned_c ? `<p class="muted">Por el descuento de pronto pago se condonaron ${ecu(r.condoned_c)} de tu deuda (no es un pago).</p>` : ''}</div>
      <button id="go" style="width:100%">Continuar</button>`;
    document.getElementById('go').onclick = () => { cur.st.dismissed = r.round; save(); render(); };
  }

  function renderSurvey(S) {
    const cfg = cur.info.cfg; const qs = survey.questions(cfg); const draft = cur.st.draft || {};
    let html = `<div class="card"><h2>Cuestionario final</h2><p>Tus respuestas son privadas y se analizan sin tu nombre. ${cfg.allow_skip_personal ? 'Puedes omitir las preguntas personales.' : ''}</p></div>`; let lb = null;
    for (const q of qs) {
      if (q.block !== lb) { if (lb) html += '</div>'; html += `<div class="card"><h2>${esc(survey.BLOCKS[q.block])}</h2>`; lb = q.block; }
      const name = 'q' + q.code; const val = draft[q.code]; let input;
      if (q.type === 'choice') input = `<div class="opts">${q.options.map((o) => `<label><input type="radio" name="${name}" value="${esc(o.value)}" ${val === o.value ? 'checked' : ''}> ${esc(o.label)}</label>`).join('')}${q.optional ? `<label><input type="radio" name="${name}" value="__omit__" ${val === '__omit__' ? 'checked' : ''}> <span class="muted">Prefiero no responder</span></label>` : ''}</div>${q.other ? `<input type="text" name="${name}_otro" placeholder="Especifica" value="${esc(draft[q.code + '_otro'] || '')}">` : ''}`;
      else input = `<input type="${q.type === 'text' ? 'text' : 'number'}" name="${name}" ${q.type === 'text' ? 'maxlength="120"' : `min="${q.min}" max="${q.max}" step="1" inputmode="numeric"`} value="${esc(val && val !== '__omit__' ? val : '')}" placeholder="${q.type === 'pct' ? '0 a 100 %' : q.type === 'int' ? q.min + ' a ' + q.max : ''}">${q.optional ? `<label class="muted" style="font-weight:400"><input type="checkbox" name="${name}_omit" ${val === '__omit__' ? 'checked' : ''}> Prefiero no responder</label>` : ''}`;
      html += `<div class="q"><p>${esc(q.code)}. ${esc(q.text)}</p>${input}</div>`;
    }
    app.innerHTML = html + '</div><p class="error" id="serr" role="alert"></p><button id="send" style="width:100%">Enviar cuestionario</button>';
    const collect = () => { const a = {}; for (const q of qs) { const name = 'q' + q.code;
      if (q.type === 'choice') { const c = app.querySelector(`input[name="${name}"]:checked`); if (c) a[q.code] = c.value; const o = app.querySelector(`input[name="${name}_otro"]`); if (o && o.value) a[q.code + '_otro'] = o.value; }
      else { const om = app.querySelector(`input[name="${name}_omit"]`); const el = app.querySelector(`input[name="${name}"]`); if (om && om.checked) a[q.code] = '__omit__'; else if (el.value !== '') a[q.code] = q.type === 'text' ? el.value : Number(el.value); } } return a; };
    app.oninput = app.onchange = () => { cur.st.draft = collect(); save(); };
    document.getElementById('send').onclick = () => {
      const a = collect(); const err = document.getElementById('serr');
      const missing = qs.filter((q) => a[q.code] == null || a[q.code] === '').map((q) => q.code);
      if (missing.length) { err.textContent = 'Falta responder: ' + missing.join(', '); return; }
      try { survey.validateAnswers(cfg, a); } catch (e) { err.textContent = e.message; return; }
      cur.st.survey = { answers: a, at: now() }; delete cur.st.draft; app.oninput = app.onchange = null; save(); render();
    };
  }

  function resultsPayload() {
    const st = cur.st;
    return { app: 'sorprendente-html-resultados', v: 1, code: st.code, seat: cur.info.seat, started_at: st.started_at, instructions_ack_at: st.instructions_ack_at || null,
      announcement_shown_at: st.announcement_shown_at || null, announcement_ack_at: st.announcement_ack_at || null, inputs: st.inputs, survey: st.survey || null, delivered_at: now() };
  }
  function finish(S) {
    const cfg = cur.info.cfg; const fin = S.bal; const bs = fin / 100 / cfg.ecu_per_bs;
    const text = solo.encodeResults(resultsPayload());
    app.innerHTML = `<div class="card center"><h2>¡Gracias por participar!</h2><p>Tu saldo final</p><p class="big">${ecu(fin)}</p>
      <p>Equivalencia ${cfg.incentives === 'simbolicos' ? 'referencial' : ''}: <b>Bs ${bs.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b> <span class="muted">(${cfg.ecu_per_bs} ECU = Bs 1)</span></p>
      ${cfg.incentives === 'simbolicos' ? '<p class="muted">Los ECU fueron simulados: no se paga dinero real.</p>' : ''}</div>
      <div class="card"><h2>Entrega tus resultados a tu docente</h2><p>Usa una de estas opciones (como indique tu docente):</p>
        <div class="row">${navigator.share ? '<button id="share">Compartir (WhatsApp, correo…)</button>' : ''}<button class="sec" id="dl">Descargar archivo</button><button class="sec" id="cp">Copiar código de resultados</button></div>
        <p class="ok" id="okmsg" role="status"></p>
        <details><summary>Ver el código de resultados</summary><textarea id="rt" rows="5" readonly style="font-family:monospace;font-size:12px">${esc(text)}</textarea></details>
        <p class="muted">Tus resultados quedan guardados en este dispositivo; no borres los datos del navegador hasta que tu docente los reciba.</p></div>`;
    const ok = (m) => { document.getElementById('okmsg').textContent = m; };
    const fname = `sorprendente_${cur.info.room_code}_puesto${cur.info.seat}.json`;
    document.getElementById('dl').onclick = () => { download(fname, JSON.stringify(resultsPayload()), 'application/json'); ok('Archivo descargado: ' + fname); };
    document.getElementById('cp').onclick = async () => { try { await navigator.clipboard.writeText(text); ok('Código copiado. Pégalo en el mensaje para tu docente.'); } catch { document.querySelector('details').open = true; document.getElementById('rt').select(); ok('Selecciona y copia el código del recuadro.'); } };
    const sh = document.getElementById('share');
    if (sh) sh.onclick = async () => { try { await navigator.share({ title: `Resultados · puesto ${cur.info.seat}`, text }); ok('Compartido.'); } catch { /* cancelado */ } };
  }

  // ================= DOCENTE =================
  const TKEY = 'sorp_html_sesiones';
  const sessions = () => LS.get(TKEY, []);
  const saveSessions = (a) => LS.set(TKEY, a);
  const getSession = (room) => sessions().find((s) => s.room === room);
  const putSession = (s) => { const a = sessions().filter((x) => x.room !== s.room); a.unshift(s); saveSessions(a); };

  function teacherHome() {
    who.hidden = false; who.textContent = 'Docente';
    const list = sessions();
    app.innerHTML = `<div class="card"><h2>Sesiones de este navegador</h2>${list.length ? `<ul class="plain">${list.map((s) => `<li><a href="#docente/${s.room}"><b>${esc(s.name)}</b></a> <span class="muted">· sala ${esc(s.room_code)} · ${s.seats.length} códigos · ${(s.results || []).length} resultados · ${new Date(s.created_at).toLocaleDateString('es-BO')}</span></li>`).join('')}</ul>` : '<p class="muted">Aún no hay sesiones.</p>'}
      <div class="row"><button id="nueva">Nueva sesión</button><label class="btn sec" style="margin:0">Importar respaldo<input type="file" id="imp" accept=".json,application/json" hidden></label></div>
      <p class="muted">Las sesiones se guardan solo en este navegador. Descargue un respaldo de cada sesión.</p></div><p class="muted center"><a href="#">Volver</a></p>`;
    document.getElementById('nueva').onclick = newSession;
    document.getElementById('imp').onchange = async (e) => { try { const s = JSON.parse(await e.target.files[0].text()); if (s.app !== 'sorprendente-html' || !s.seats) throw new Error('No es un respaldo de sesión'); putSession(s); teacherHome(); } catch (er) { alert(er.message); } };
  }
  function newSession() {
    app.innerHTML = `<form class="card" id="f"><h2>Nueva sesión</h2>
      <label for="n_name">Nombre</label><input type="text" id="n_name" required maxlength="80" placeholder="Ej.: Economía Pública · Paralelo A">
      <label for="n_n">Número de estudiantes (un código por estudiante)</label><input type="number" id="n_n" min="1" max="250" value="30" required>
      <fieldset><legend>Modalidad T4</legend>${Object.entries(T4_VERSIONS).map(([k, v], i) => `<label class="lbl-inline"><input type="radio" name="t4" value="${k}" ${i === 0 ? 'checked' : ''}> ${esc(v.label)}</label>`).join('')}</fieldset>
      <fieldset><legend>Modalidad T3 (auditoría variable)</legend>
        <label class="lbl-inline"><input type="radio" name="t3" value="individual" checked> Incluir con aproximación individual (p = 100 % − cumplimiento propio de las 5 rondas anteriores)</label>
        <label class="lbl-inline"><input type="radio" name="t3" value="excluir"> Excluir T3 (sortear solo T1, T2 y T4)</label>
        <p class="muted">Sin servidor no se puede conocer la evasión del grupo; la regla del estudio usa la del grupo. La versión con servidor la reproduce exactamente.</p></fieldset>
      <fieldset><legend>Cuestionario</legend><label class="lbl-inline"><input type="radio" name="lik" value="7" checked> Escala de 7 puntos (por defecto)</label><label class="lbl-inline"><input type="radio" name="lik" value="6"> Formato de 6 opciones del apéndice A</label>
        <label class="lbl-inline"><input type="checkbox" id="c_extra" checked> Preguntas adicionales de esta clase (E1–E3)</label><label class="lbl-inline"><input type="checkbox" id="c_skip" checked> Permitir omitir preguntas personales</label></fieldset>
      <fieldset><legend>Incentivos</legend><label class="lbl-inline"><input type="radio" name="inc" value="simbolicos" checked> Simbólicos (ECU simulados)</label><label class="lbl-inline"><input type="radio" name="inc" value="reales"> Reales</label></fieldset>
      <p class="muted">Se usa el perfil de aula (bandas de la tabla 1 como valor del inmueble, I = 4·V + U, U ∈ [−40, 40], saldo inicial 0). Para otra calibración use la versión con servidor.</p>
      <p class="error" id="e"></p><button type="submit">Crear y generar códigos</button></form>`;
    document.getElementById('f').onsubmit = (ev) => {
      ev.preventDefault();
      try {
        const v = (n) => document.querySelector(`input[name=${n}]:checked`).value;
        const cfg = { t4_version: v('t4'), t3_mode: v('t3'), likert_points: Number(v('lik')), extra_questions: document.getElementById('c_extra').checked, allow_skip_personal: document.getElementById('c_skip').checked, incentives: v('inc') };
        const room = crypto.getRandomValues(new Uint32Array(1))[0];
        const s = solo.generateSession({ name: document.getElementById('n_name').value, n: Number(document.getElementById('n_n').value), cfg, room });
        s.results = []; putSession(s); location.hash = '#docente/' + room;
      } catch (er) { document.getElementById('e').textContent = er.message; }
    };
  }
  function teacherSession(room) {
    const s = getSession(room); if (!s) { location.hash = '#docente'; return; }
    who.hidden = false; who.textContent = 'Docente';
    s.results = s.results || [];
    const D = solo.buildDataset(s, s.results);
    const bySeat = new Map(D.parts.map((p) => [Number(p.seat), p]));
    const progress = (seat) => { const p = bySeat.get(seat); if (!p) return '<span class="muted">sin entregar</span>'; const n = D.decs.filter((d) => d.participant_id === p.id && d.status === 'decidida').length; return n === s.cfg.rounds ? (p.survey_done_at ? '<span class="ok">completo</span>' : 'rondas completas, sin cuestionario') : `parcial (${n} rondas)`; };
    const link = baseLink();
    const a = s.assignment;
    app.innerHTML = `<div class="card"><h2>${esc(s.name)}</h2><p>Sala <b>${esc(s.room_code)}</b> · ${s.seats.length} códigos · creada ${new Date(s.created_at).toLocaleString('es-BO')}</p>
        <p>Asignación: ${Object.entries(a.sizes).map(([t, n]) => `<b>${t}</b> ${n}`).join(' · ')} <span class="muted">(excedente sorteado a: ${a.extra_to.join(', ') || 'ninguno'})</span></p>
        ${a.empty.length ? `<p class="notice">Grupos vacíos: ${a.empty.join(', ')}${a.excluded.length ? ' (T3 excluida por elección)' : ''}. Las comparaciones que los involucran no estarán disponibles.</p>` : ''}
        <div class="row"><button id="print">Imprimir códigos para recortar</button><button class="sec" id="bk">Descargar respaldo de la sesión</button><button class="sec" id="del">Borrar sesión</button></div></div>
      <div class="card"><h2>1. Repartir los códigos</h2><p>Entregue un código a cada estudiante. ${link ? `Pueden abrir <b>${esc(link)}</b>, tocar «Estudiante» y escribir su código, o usar su enlace personal.` : 'Cada estudiante abre este mismo archivo HTML en Chrome, toca «Estudiante» y escribe su código.'} Cada quien juega a su ritmo; nadie ve el código de otra persona.</p>
        <details><summary>Lista de códigos</summary><label class="lbl-inline"><input type="checkbox" id="showT"> Mostrar modalidades (no proyectar)</label><div class="tw"><table class="t" id="codes"><thead><tr><th>Puesto</th><th>Código</th><th class="tcol" hidden>Modalidad</th><th>Estado</th></tr></thead><tbody>${s.seats.map((x) => `<tr><td>${x.seat}</td><td><code>${esc(x.code)}</code>${link ? ` <button class="small sec" data-copy="${esc(link + '#c=' + x.code)}">Copiar enlace</button>` : ''}</td><td class="tcol" hidden>${x.treatment}</td><td>${progress(x.seat)}</td></tr>`).join('')}</tbody></table></div></details></div>
      <div class="card"><h2>2. Recibir resultados</h2><p>Al terminar, cada estudiante le envía un archivo <code>.json</code> o un código de texto que empieza con <code>SORP1:</code>.</p>
        <label class="btn sec" style="margin:0">Elegir archivos de resultados<input type="file" id="files" multiple accept=".json,application/json,text/plain" hidden></label>
        <label for="paste">O pegue aquí uno o varios códigos de resultados</label><textarea id="paste" rows="4" placeholder="SORP1:..."></textarea><button id="addp">Agregar resultados pegados</button>
        <p id="imsg" role="status"></p>${D.problems.length ? `<div class="notice">${D.problems.map(esc).join('<br>')}</div>` : ''}
        <p>Resultados recibidos: <b>${D.parts.length}</b> de ${s.seats.length}.</p></div>
      <div class="card"><h2>3. Resultados y exportación</h2><div class="row"><button class="sec" id="rep">Ver informe</button><button class="sec" id="proj">Proyectar resultados</button><button class="sec" id="zip">Descargar ZIP (CSV)</button><button class="sec" id="prot">Ficha del protocolo (JSON)</button></div>
        <p class="muted">Proyecte los resultados después del cuestionario. Todas las cifras salen de las decisiones recibidas y se recalculan aquí.</p></div>
      <details class="card"><summary>Versión del protocolo</summary>${protocolHtml(protocolCard(s.cfg, D.rooms[0]))}</details>
      <p class="muted center"><a href="#docente">Volver a las sesiones</a></p>`;
    document.getElementById('showT').onchange = (e) => document.querySelectorAll('.tcol').forEach((x) => (x.hidden = !e.target.checked));
    app.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Copiado'; } catch { prompt('Copie el enlace:', b.dataset.copy); } }));
    document.getElementById('print').onclick = () => printSlips(s);
    document.getElementById('bk').onclick = () => download(`sesion_${s.room_code}.json`, JSON.stringify(s, null, 1), 'application/json');
    document.getElementById('del').onclick = () => { if (confirm('¿Borrar esta sesión de este navegador? Descargue antes un respaldo.')) { saveSessions(sessions().filter((x) => x.room !== s.room)); location.hash = '#docente'; } };
    const addResults = (texts) => {
      let ok = 0; const errs = [];
      for (const t of texts) {
        const chunks = t.trim().startsWith('{') ? [t] : (t.match(/SORP1:[A-Za-z0-9+/=]+/g) || []);
        if (!chunks.length && t.trim()) errs.push('Texto sin resultados reconocibles');
        for (const c of chunks) { try { const r = solo.decodeResults(c); const info = solo.decodeCode(r.code); if (info.room !== s.room) throw new Error(`código de otra sala (${info.room_code})`);
          s.results = s.results.filter((x) => { try { return solo.decodeCode(x.code).seat !== info.seat; } catch { return true; } }); s.results.push(r); ok++; } catch (e) { errs.push(e.message); } }
      }
      putSession(s); teacherSession(room);
      document.getElementById('imsg').innerHTML = `${ok ? `<span class="ok">${ok} resultado(s) agregado(s).</span> ` : ''}${errs.length ? `<span class="error">${errs.map(esc).join('; ')}</span>` : ''}`;
    };
    document.getElementById('files').onchange = async (e) => addResults(await Promise.all([...e.target.files].map((f) => f.text())));
    document.getElementById('addp').onclick = () => addResults([document.getElementById('paste').value]);
    const openHtml = (html) => { const w = window.open(URL.createObjectURL(new Blob([html], { type: 'text/html' })), '_blank'); if (!w) alert('Permita las ventanas emergentes para ver el informe.'); };
    const report = (projection) => { const D2 = solo.buildDataset(s, s.results); if (!D2.parts.length) return alert('Aún no hay resultados.'); const st = analyzeData(D2);
      return buildReport(st, [protocolCard(s.cfg, D2.rooms[0])], { projection, noProtocol: projection, title: `Informe · ${s.name}`, toolbar: '<div class="noprint" style="margin-bottom:12px"><button onclick="print()">Imprimir / guardar PDF</button></div>' }); };
    document.getElementById('rep').onclick = () => { const h = report(false); if (h) openHtml(h); };
    document.getElementById('proj').onclick = () => { const h = report(true); if (h) openHtml(h); };
    document.getElementById('zip').onclick = () => { const D2 = solo.buildDataset(s, s.results); if (!D2.parts.length) return alert('Aún no hay resultados.'); download(`sorprendente_${s.room_code}_${new Date().toISOString().slice(0, 10)}.zip`, buildExportData(D2), 'application/zip'); };
    document.getElementById('prot').onclick = () => download('protocolo.json', JSON.stringify(protocolCard(s.cfg, D.rooms[0]), null, 2), 'application/json');
  }
  function protocolHtml(p) {
    const tb = (rows) => `<div class="tw"><table class="t"><tbody>${rows.map(([a, b]) => `<tr><td style="width:28%"><b>${esc(a)}</b></td><td style="text-align:left">${esc(b)}</td></tr>`).join('')}</tbody></table></div>`;
    return `<p><b>${esc(p.aplicacion)}</b> · <code>${esc(p.protocolo)}</code></p><p class="muted">${esc(p.fuente)}</p><p class="notice">${esc(p.advertencia)}</p><h3>Reglas reproducidas</h3>${tb(p.parametros_reproducidos)}<h3>Decisiones de implementación</h3>${tb(p.decisiones_de_implementacion)}`;
  }
  function printSlips(s) {
    const link = baseLink();
    const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Códigos · ${esc(s.name)}</title><style>body{font-family:system-ui,sans-serif;margin:12px}.g{display:grid;grid-template-columns:repeat(2,1fr);gap:0}.s{border:1px dashed #999;padding:14px;break-inside:avoid}.c{font-family:monospace;font-size:22px;font-weight:700;letter-spacing:.05em;margin:6px 0}.m{color:#555;font-size:13px}@media print{button{display:none}}</style></head><body><button onclick="print()">Imprimir</button><div class="g">${s.seats.map((x) => `<div class="s"><b>Decisiones en Sorprendente</b> · Puesto ${x.seat}<div class="c">${esc(x.code)}</div><div class="m">${link ? `Abre ${esc(link)} → «Estudiante» → escribe este código.` : 'Abre el archivo de la actividad en Chrome → «Estudiante» → escribe este código.'} Es personal: no lo compartas.</div></div>`).join('')}</div></body></html>`;
    const w = window.open(URL.createObjectURL(new Blob([html], { type: 'text/html' })), '_blank'); if (!w) alert('Permita las ventanas emergentes para imprimir.');
  }

  // ================= ENRUTAMIENTO =================
  function route() {
    const h = location.hash;
    if (h.startsWith('#c=')) { const code = decodeURIComponent(h.slice(3)); history.replaceState(null, '', location.pathname + location.search + '#estudiante'); cur = null; return studentEntry(code); }
    if (h === '#estudiante') { cur = null; return studentEntry(); }
    if (h === '#juego') return render();
    if (h === '#docente') return teacherHome();
    if (h.startsWith('#docente/')) return teacherSession(Number(h.split('/')[1]));
    who.hidden = true;
    app.innerHTML = `<section class="hero"><h1>Decisiones en Sorprendente</h1><p class="muted">Actividad de toma de decisiones para clase.</p><div class="row"><a class="btn" href="#estudiante">Estudiante</a><a class="btn sec" href="#docente">Docente</a></div></section>`;
  }
  window.addEventListener('hashchange', route);
  route();
})();
