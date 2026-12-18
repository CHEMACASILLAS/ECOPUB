'use strict';
// Cliente del estudiante: muestra únicamente lo que el servidor entrega para esta persona.
(function () {
  const app = document.getElementById('app');
  const who = document.getElementById('who');
  const KEY = 'sorprendente_sesion';
  let sess = JSON.parse(localStorage.getItem(KEY) || 'null');
  let state = null; let viewKey = null; let timer = null; let busy = false;
  const local = { opt: null, declared: '', reviewed: false };

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ecu = (c) => (c == null ? '—' : (c / 100).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ECU');
  const pct = (p) => (p * 100).toLocaleString('es-BO', { maximumFractionDigits: 1 }) + ' %';
  const codeFromUrl = () => { const m = location.pathname.match(/^\/s\/([A-Za-z0-9]+)/); return m ? m[1].toUpperCase() : (new URLSearchParams(location.search).get('sala') || ''); };

  async function api(method, path, body) {
    const r = await fetch(path, { method, headers: { 'Content-Type': 'application/json', ...(sess ? { 'X-Participant-Token': sess.token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && sess && path !== '/api/s/rejoin') { const code = sess.room_code; sess = null; localStorage.removeItem(KEY); renderJoin(code, 'Tu sesión ya no es válida en este dispositivo. Usa «Recuperar conexión».'); throw new Error('401'); }
    if (!r.ok) throw new Error(data.error || 'Error de conexión');
    return data;
  }

  // ---------- ingreso ----------
  function renderJoin(prefill, msg) {
    stop(); viewKey = 'join'; who.hidden = true;
    const code = esc(prefill || codeFromUrl());
    app.innerHTML = `
      <div class="card"><h2>Entrar a la sala</h2>
        <form id="fj"><label for="code">Código de la sala</label><input id="code" type="text" autocomplete="off" autocapitalize="characters" value="${code}" required maxlength="8">
        <label for="seat">Número de puesto <span class="muted">(opcional, si tu docente lo pide)</span></label><input id="seat" type="text" maxlength="12" inputmode="numeric">
        <p class="error" id="e1" role="alert">${esc(msg || '')}</p><button type="submit">Entrar</button></form></div>
      <details class="card"><summary>Recuperar conexión</summary>
        <p class="muted">Si cambiaste de dispositivo o se cerró la página, ingresa tus datos de recuperación.</p>
        <form id="fr"><label for="rcode">Código de la sala</label><input id="rcode" type="text" value="${code}" required>
        <label for="rpid">Tu identificador</label><input id="rpid" type="text" placeholder="P-XXXX" required>
        <label for="rrec">Código de recuperación</label><input id="rrec" type="text" placeholder="XXXX-XXXX" required autocomplete="off">
        <p class="error" id="e2" role="alert"></p><button type="submit">Recuperar</button></form></details>`;
    document.getElementById('fj').onsubmit = async (e) => {
      e.preventDefault(); const b = e.submitter; b.disabled = true;
      try { const r = await api('POST', '/api/s/join', { code: document.getElementById('code').value, seat: document.getElementById('seat').value });
        sess = { token: r.token, pid: r.pid, room_code: r.room_code }; localStorage.setItem(KEY, JSON.stringify(sess)); renderCredentials(r);
      } catch (err) { document.getElementById('e1').textContent = err.message; b.disabled = false; }
    };
    document.getElementById('fr').onsubmit = async (e) => {
      e.preventDefault(); const b = e.submitter; b.disabled = true;
      try { const r = await api('POST', '/api/s/rejoin', { code: document.getElementById('rcode').value, pid: document.getElementById('rpid').value, recovery: document.getElementById('rrec').value });
        sess = { token: r.token, pid: r.pid, room_code: r.room_code }; localStorage.setItem(KEY, JSON.stringify(sess)); refresh(true);
      } catch (err) { document.getElementById('e2').textContent = err.message; b.disabled = false; }
    };
  }
  function renderCredentials(r) {
    viewKey = 'cred';
    app.innerHTML = `<div class="card center"><h2>Tus datos de reconexión</h2>
      <p>Anótalos en papel. Solo tú los conoces y sirven para volver a entrar si pierdes la conexión.</p>
      <p class="muted">Identificador</p><p class="big">${esc(r.pid)}</p><p class="muted">Código de recuperación</p><p class="big">${esc(r.recovery)}</p>
      <button id="ok">Ya los anoté</button></div>`;
    document.getElementById('ok').onclick = () => refresh(true);
  }

  // ---------- pantallas ----------
  const propCard = (s, extra = '') => `<div class="card"><h2>Tus datos</h2><dl class="kv">
    <dt>Inmueble</dt><dd>${esc(s.property.type)}</dd><dt>Valor verdadero (V)</dt><dd>${s.property.value_v.toLocaleString('es-BO')} ECU</dd>${extra}</dl></div>`;
  function historyBlock(h) {
    if (!h || !h.rounds.length) return '';
    const rows = h.rounds.map((r) => r.status === 'ausente' ? `<tr><td>${r.round}</td><td colspan="5">sin respuesta</td><td>${ecu(r.end_balance_c)}</td></tr>`
      : `<tr><td>${r.round}</td><td>${r.declared.toLocaleString('es-BO')}</td><td>${ecu(r.income_c)}</td><td>${ecu(r.current_tax_c)}</td><td>${r.arrears_paid_c ? ecu(r.arrears_paid_c) : '—'}</td><td>${r.audited == null ? '—' : r.audited ? 'Sí · ' + ecu(r.audit_total_c) : 'No'}</td><td>${ecu(r.end_balance_c)}</td></tr>`).join('');
    const obs = h.obligations.length ? `<h3>Mis deudas por ronda de origen</h3><div class="tw"><table class="t"><thead><tr><th>Origen</th><th>Principal</th><th>Pagado voluntariamente</th><th>Cobrado en auditoría</th><th>Descontado</th><th>Pendiente</th><th>Estado</th></tr></thead><tbody>${h.obligations.map((o) => `<tr><td>${o.origin_round}</td><td>${ecu(o.principal_c)}</td><td>${ecu(o.pagado_voluntario_c)}</td><td>${ecu(o.cobrado_auditoria_c)}</td><td>${ecu(o.descontado_c)}</td><td>${ecu(o.pendiente_c)}</td><td>${esc(o.estado)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No tienes deudas registradas.</p>';
    return `<details class="card"><summary>Mi historial privado</summary><div class="tw"><table class="t"><thead><tr><th>Ronda</th><th>Declarado</th><th>Ingreso</th><th>Impuesto</th><th>Atrasos</th><th>Auditoría</th><th>Saldo final</th></tr></thead><tbody>${rows}</tbody></table></div>${obs}</details>`;
  }

  function render(s) {
    who.hidden = false; who.textContent = s.pid;
    const key = s.screen + ':' + (s.round || '');
    if (key === viewKey && ['decide', 'survey', 'result'].includes(s.screen)) return; // no borrar lo que la persona está escribiendo
    if (key !== viewKey) { local.opt = null; local.declared = ''; local.reviewed = false; }
    viewKey = key;
    const f = screens[s.screen]; if (f) f(s);
    window.scrollTo(0, 0);
  }
  const screens = {
    lobby(s) { app.innerHTML = `<div class="card center"><h2>Ya estás en la sala ${esc(s.room_code)}</h2><p><span class="spinner"></span> Espera a que tu docente inicie la actividad.</p><p class="muted">Tu identificador: <b>${esc(s.pid)}</b>${s.seat ? ' · puesto ' + esc(s.seat) : ''}</p>${s.ecu_simulados ? '<p class="chip">Los ECU de esta actividad son simulados</p>' : ''}</div>`; },
    instructions(s) {
      app.innerHTML = `<div class="card"><h2>${esc(s.instructions.title)}</h2>${s.instructions.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('')}</div>${propCard(s)}<button id="go" class="grow" style="width:100%">Comenzar</button>`;
      document.getElementById('go').onclick = () => post('/api/s/ack-instructions');
    },
    announcement(s) {
      app.innerHTML = `<div class="card"><h2>${esc(s.announcement.title)}</h2>${s.announcement.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('')}</div><button id="go" style="width:100%">Entendido</button>`;
      document.getElementById('go').onclick = () => post('/api/s/ack-announcement');
    },
    decide(s) {
      const a = s.amnesty;
      const amHtml = a ? `<div class="card" id="am"><h2>${esc(a.title)}</h2>${a.lines.map((l) => `<p>${esc(l)}</p>`).join('')}
        ${a.requires_choice ? `<div class="tw"><table class="t"><thead><tr><th>Ronda de origen</th><th>Pendiente</th><th>A pagar</th></tr></thead><tbody>${a.detail.map((d) => `<tr><td>${d.origin_round}</td><td>${ecu(d.pendiente_c)}</td><td>${ecu(d.a_pagar_c)}</td></tr>`).join('')}</tbody></table></div>
          <p>${esc(a.to_pay_label)} <b>${ecu(a.to_pay_c)}</b>${a.to_pay_c < a.eligible_total_c ? ` <span class="muted">(deuda ${ecu(a.eligible_total_c)})</span>` : ''}</p>
          <div class="choice" role="group" aria-label="${esc(a.title)}">${a.options.map((o) => `<button type="button" data-opt="${o.value}" aria-pressed="false">${esc(o.label)}</button>`).join('')}</div>`
        : `<p class="muted">${esc(a.no_debt_text)}</p>`}</div>` : '';
      app.innerHTML = `<p class="chip">Ronda actual: ${s.round}</p>
        ${propCard(s, `<dt>Ingreso de esta ronda</dt><dd>${ecu(s.income_c)}</dd><dt>Saldo previo</dt><dd>${ecu(s.start_balance_c)}</dd><dt>Impuesto</dt><dd>${(s.tax_bp / 100).toLocaleString('es-BO')} % del valor declarado</dd><dt>Probabilidad de auditoría vigente</dt><dd>${pct(s.audit_prob)}</dd>`)}
        <form class="card" id="fd" novalidate><h2><label for="dec" style="margin:0">¿Qué valor de tu inmueble declaras en esta ronda?</label></h2>
          <input id="dec" type="number" inputmode="numeric" min="0" max="${s.property.value_v}" step="1" placeholder="Entre 0 y ${s.property.value_v}" autocomplete="off">
          <p class="hint">Puedes declarar cualquier número entero entre 0 y ${s.property.value_v.toLocaleString('es-BO')} ECU.</p>
          <button type="button" id="calc" class="sec">Calcular impuesto</button><p class="error" id="err" role="alert"></p></form>
        ${amHtml}<div id="review"></div>${historyBlock(s.history)}`;
      const dec = document.getElementById('dec');
      dec.oninput = () => { local.declared = dec.value; local.reviewed = false; document.getElementById('review').innerHTML = ''; };
      app.querySelectorAll('[data-opt]').forEach((b) => (b.onclick = () => { local.opt = Number(b.dataset.opt); app.querySelectorAll('[data-opt]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); if (local.reviewed) showReview(s); }));
      document.getElementById('calc').onclick = () => showReview(s);
    },
    reveal(s) {
      app.innerHTML = `<p class="chip">Ronda actual: ${s.round}</p><div class="card center"><h2>Tu pago quedó registrado</h2><p>La decisión de esta ronda ya no se puede modificar.</p><button id="go">¿Fui auditado?</button></div>`;
      document.getElementById('go').onclick = () => post('/api/s/reveal', { round: s.round });
    },
    result(s) {
      const r = s.result;
      const det = r.audited ? (r.audit_detail.length ? `<div class="tw"><table class="t"><thead><tr><th>Ronda de origen</th><th>Impuesto debido</th><th>Pagado</th><th>Saldo pendiente</th><th>Multa</th><th>Total cobrado</th></tr></thead><tbody>${r.audit_detail.map((d) => `<tr><td>${d.origin_round}</td><td>${ecu(d.impuesto_debido_c)}</td><td>${ecu(d.pagado_en_origen_c)}</td><td>${ecu(d.saldo_pendiente_c)}</td><td>${ecu(d.multa_c)}</td><td>${ecu(d.total_cobrado_c)}</td></tr>`).join('')}</tbody></table></div>${r.audit_fine_unpaid_c ? `<p class="notice">Multa no cubierta por falta de saldo: ${ecu(r.audit_fine_unpaid_c)}</p>` : ''}`
        : '<p>No tenías deudas pendientes en las rondas revisadas: el cobro es 0 ECU.</p>') : '';
      app.innerHTML = `<p class="chip">Ronda actual: ${r.round}</p>
        <div class="card"><h2>${r.audited ? 'Sí, fuiste auditado/a en esta ronda' : 'No fuiste auditado/a en esta ronda'}</h2>${det}</div>
        <div class="card"><h2>Resumen de la ronda</h2><dl class="kv"><dt>Saldo inicial</dt><dd>${ecu(r.start_balance_c)}</dd><dt>+ Ingreso</dt><dd>${ecu(r.income_c)}</dd>
        <dt>− Impuesto corriente (declaraste ${r.declared.toLocaleString('es-BO')})</dt><dd>${ecu(r.current_tax_c)}</dd>
        ${r.arrears_paid_c ? `<dt>− Pago de deudas anteriores</dt><dd>${ecu(r.arrears_paid_c)}</dd>` : ''}
        ${r.audited ? `<dt>− Cobro de auditoría (principal)</dt><dd>${ecu(r.audit_principal_c)}</dd><dt>− Multa pagada</dt><dd>${ecu(r.audit_fine_c)}</dd>` : ''}
        <dt><b>Saldo final</b></dt><dd>${ecu(r.end_balance_c)}</dd></dl>${r.discounted_c ? `<p class="muted">${esc(r.discounted_text)}</p>` : ''}</div>
        <button id="go" style="width:100%">Continuar</button>`;
      document.getElementById('go').onclick = () => post('/api/s/dismiss', { round: r.round });
    },
    waiting(s) { app.innerHTML = `<p class="chip">Ronda actual: ${s.round}</p><div class="card center"><p><span class="spinner"></span> Esperando a que el resto de la sala termine esta ronda.</p></div>${historyBlock(s.history)}`; },
    absent(s) { app.innerHTML = `<p class="chip">Ronda actual: ${s.round}</p><div class="card center"><p>Esta ronda quedó registrada sin respuesta. Espera a que se abra la siguiente.</p></div>${historyBlock(s.history)}`; },
    survey(s) { renderSurvey(s); },
    done(s) {
      const f = s.final;
      app.innerHTML = `<div class="card center"><h2>¡Gracias por participar!</h2><p>Tu saldo final</p><p class="big">${ecu(f.final_balance_c)}</p>
        <p>Equivalencia ${f.symbolic ? 'referencial' : ''}: <b>Bs ${f.bs.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b> <span class="muted">(${f.ecu_per_bs} ECU = Bs 1)</span></p>
        ${f.symbolic ? '<p class="muted">Los ECU fueron simulados: no se paga dinero real.</p>' : ''}</div><div id="res">${s.results_published ? '' : '<p class="muted center">Tu docente presentará los resultados de la sala.</p>'}</div>`;
      if (s.results_published) api('GET', '/api/s/results').then((r) => { document.getElementById('res').innerHTML = `<div class="card"><h2>Resultados de la sala</h2>${r.html}</div>`; }).catch(() => {});
    },
  };

  function showReview(s) {
    const err = document.getElementById('err'); err.textContent = '';
    const v = document.getElementById('dec').value.trim();
    const n = Number(v);
    if (v === '' || !Number.isInteger(n) || n < 0 || n > s.property.value_v) { err.textContent = `Escribe un número entero entre 0 y ${s.property.value_v}.`; return; }
    const a = s.amnesty; const needChoice = a && a.requires_choice;
    const tax = Math.floor((n * 100 * s.tax_bp + 5000) / 10000);
    const arrears = needChoice && local.opt === 1 ? a.to_pay_c : 0;
    local.reviewed = true;
    document.getElementById('review').innerHTML = `<div class="card"><h2>Revisa antes de confirmar</h2><dl class="kv">
      <dt>Valor declarado</dt><dd>${n.toLocaleString('es-BO')} ECU</dd><dt>Pago ordinario: impuesto de esta ronda</dt><dd>${ecu(tax)}</dd>
      ${needChoice ? `<dt>${esc(a.title)}</dt><dd>${local.opt == null ? '<span class="error">elige una opción</span>' : local.opt === 1 ? ecu(arrears) + ' (operación separada)' : esc(a.options.find((o) => o.value === 0).label)}</dd>` : ''}
      <dt>Saldo después de estos pagos</dt><dd>${ecu(s.start_balance_c + s.income_c - tax - arrears)}</dd></dl>
      <p class="muted">Al confirmar, la decisión es definitiva. Después podrás ver si fuiste auditado/a.</p>
      <button id="conf" style="width:100%" ${needChoice && local.opt == null ? 'disabled' : ''}>Confirmar pago</button><p class="error" id="err2" role="alert"></p></div>`;
    document.getElementById('conf').onclick = async (e) => {
      const b = e.currentTarget; if (b.disabled) return; b.disabled = true; b.innerHTML = '<span class="spinner"></span> Registrando…';
      try { const st = await api('POST', '/api/s/decide', { round: s.round, declared: n, option: needChoice ? local.opt : null }); state = st; viewKey = null; render(st); }
      catch (er) { if (er.message !== '401') { document.getElementById('err2').textContent = er.message; b.disabled = false; b.textContent = 'Confirmar pago'; refresh(false); } }
    };
    document.getElementById('conf').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function renderSurvey(s) {
    const draftKey = 'sorprendente_encuesta_' + s.pid;
    const draft = JSON.parse(localStorage.getItem(draftKey) || '{}');
    const qs = s.survey.questions; let lastBlock = null; let html = `<div class="card"><h2>Cuestionario final</h2><p>Tus respuestas son privadas y se analizan sin tu nombre. ${qs.some((q) => q.optional) ? 'Puedes omitir las preguntas personales.' : ''}</p></div>`;
    for (const q of qs) {
      if (q.block !== lastBlock) { if (lastBlock) html += '</div>'; html += `<div class="card"><h2>${esc(s.survey.blocks[q.block])}</h2>`; lastBlock = q.block; }
      const name = 'q' + q.code; const val = draft[q.code];
      let input = '';
      if (q.type === 'choice') input = `<div class="opts">${q.options.map((o) => `<label><input type="radio" name="${name}" value="${esc(o.value)}" ${val === o.value ? 'checked' : ''}> ${esc(o.label)}</label>`).join('')}${q.optional ? `<label><input type="radio" name="${name}" value="__omit__" ${val === '__omit__' ? 'checked' : ''}> <span class="muted">Prefiero no responder</span></label>` : ''}</div>${q.other ? `<input type="text" name="${name}_otro" placeholder="Especifica" value="${esc(draft[q.code + '_otro'] || '')}">` : ''}`;
      else if (q.type === 'text') input = `<input type="text" name="${name}" maxlength="120" value="${esc(val || '')}">${q.optional ? `<label class="muted" style="font-weight:400"><input type="checkbox" name="${name}_omit" ${val === '__omit__' ? 'checked' : ''}> Prefiero no responder</label>` : ''}`;
      else input = `<input type="number" name="${name}" min="${q.min}" max="${q.max}" step="1" inputmode="numeric" value="${esc(val && val !== '__omit__' ? val : '')}" placeholder="${q.type === 'pct' ? '0 a 100 %' : q.min + ' a ' + q.max}">${q.optional ? `<label class="muted" style="font-weight:400"><input type="checkbox" name="${name}_omit" ${val === '__omit__' ? 'checked' : ''}> Prefiero no responder</label>` : ''}`;
      html += `<div class="q" data-code="${esc(q.code)}"><p>${/^\d+$/.test(q.code) ? q.code + '. ' : q.code + '. '}${esc(q.text)}</p>${input}</div>`;
    }
    html += `</div><p class="error" id="serr" role="alert"></p><button id="send" style="width:100%">Enviar cuestionario</button>`;
    app.innerHTML = html;
    const collect = () => {
      const a = {};
      for (const q of qs) {
        const name = 'q' + q.code;
        if (q.type === 'choice') { const c = app.querySelector(`input[name="${name}"]:checked`); if (c) a[q.code] = c.value; const o = app.querySelector(`input[name="${name}_otro"]`); if (o && o.value) a[q.code + '_otro'] = o.value; }
        else { const om = app.querySelector(`input[name="${name}_omit"]`); const el = app.querySelector(`input[name="${name}"]`); if (om && om.checked) a[q.code] = '__omit__'; else if (el.value !== '') a[q.code] = q.type === 'text' ? el.value : Number(el.value); }
      }
      return a;
    };
    app.oninput = app.onchange = () => localStorage.setItem(draftKey, JSON.stringify(collect()));
    document.getElementById('send').onclick = async (e) => {
      const a = collect(); const missing = qs.filter((q) => a[q.code] == null || a[q.code] === '').map((q) => q.code);
      const errEl = document.getElementById('serr');
      if (missing.length) { errEl.textContent = 'Falta responder: ' + missing.join(', ') + (qs.some((q) => q.optional) ? ' (en las personales puedes elegir «Prefiero no responder»)' : ''); return; }
      e.currentTarget.disabled = true;
      try { const st = await api('POST', '/api/s/survey', { answers: a }); localStorage.removeItem(draftKey); viewKey = null; render(st); }
      catch (er) { errEl.textContent = er.message; e.currentTarget.disabled = false; }
    };
  }

  async function post(path, body) {
    if (busy) return; busy = true;
    try { const st = await api('POST', path, body); state = st; viewKey = null; render(st); }
    catch (e) { if (e.message !== '401') alert(e.message); }
    finally { busy = false; }
  }
  async function refresh(force) {
    if (!sess) return renderJoin();
    try { const st = await api('GET', '/api/s/state'); state = st; if (force) viewKey = null; render(st); }
    catch (e) { if (e.message !== '401' && !state) app.innerHTML = `<div class="card"><p class="error">${esc(e.message)}</p><button onclick="location.reload()">Reintentar</button></div>`; }
    schedule();
  }
  function schedule() { stop(); if (sess) timer = setTimeout(() => refresh(false), state && ['decide', 'survey'].includes(state.screen) ? 5000 : 2000); }
  function stop() { if (timer) clearTimeout(timer); timer = null; }

  // Un enlace con código distinto al de la sesión guardada abre el formulario de ingreso
  const urlCode = codeFromUrl();
  if (sess && urlCode && urlCode !== sess.room_code) renderJoin(urlCode, `Tienes una sesión guardada en la sala ${sess.room_code}. Para entrar a otra sala, ingresa aquí.`);
  else refresh(true);
})();
