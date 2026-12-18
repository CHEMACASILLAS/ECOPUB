'use strict';
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let rooms = []; let cur = null; let timer = null; let defaults = null; const checked = new Set();
  const KIND = { clase: 'Clase', simulacion: 'Simulación', prueba: 'Prueba' };
  const STATUS = { lobby: 'Inscripción abierta', assigned: 'Inscripción cerrada (sorteada)', playing: 'En juego', survey: 'Cuestionario', finished: 'Cerrada' };

  async function api(method, path, body) {
    const r = await fetch(path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'docente' }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401) { location.reload(); throw new Error('401'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Error');
    return d;
  }
  const act = async (fn, confirmMsg) => { if (confirmMsg && !confirm(confirmMsg)) return; try { await fn(); } catch (e) { if (e.message !== '401') alert(e.message); } };

  async function loadRooms() {
    rooms = await api('GET', '/api/t/rooms');
    $('#rooms').innerHTML = `<ul>${rooms.map((r) => `<li data-id="${r.id}" class="${cur && cur.id === r.id ? 'sel' : ''}"><input type="checkbox" data-chk="${r.id}" ${checked.has(r.id) ? 'checked' : ''} aria-label="Marcar ${esc(r.code)}"><span class="grow"><b>${esc(r.code)}</b> · ${esc(r.name)}<br><span class="muted">${KIND[r.kind]} · ${STATUS[r.status]} · ${r.participants} pers.</span></span></li>`).join('')}</ul>`;
    $('#rooms').querySelectorAll('li').forEach((li) => (li.onclick = (e) => { if (e.target.dataset.chk) return; openRoom(Number(li.dataset.id)); }));
    $('#rooms').querySelectorAll('[data-chk]').forEach((c) => (c.onchange = () => { const id = Number(c.dataset.chk); c.checked ? checked.add(id) : checked.delete(id); }));
  }

  // ---------- formulario de configuración ----------
  function configForm(cfg, locked) {
    const d = locked ? 'disabled' : '';
    return `<fieldset><legend>Modalidad T4 (descuento por pronto pago)</legend>${Object.entries(defaults.t4_versions).map(([k, v]) => `<label class="lbl-inline"><input type="radio" name="t4" value="${k}" ${cfg.t4_version === k ? 'checked' : ''} ${d}> ${esc(v.label)}</label>`).join('')}</fieldset>
    <fieldset><legend>Cuestionario</legend>
      <label class="lbl-inline"><input type="radio" name="lik" value="7" ${cfg.likert_points === 7 ? 'checked' : ''} ${d}> Escala de 7 puntos (sección 5, por defecto; 4 = neutral)</label>
      <label class="lbl-inline"><input type="radio" name="lik" value="6" ${cfg.likert_points === 6 ? 'checked' : ''} ${d}> Formato de 6 opciones del apéndice A impreso</label>
      <label class="lbl-inline"><input type="checkbox" id="c_extra" ${cfg.extra_questions ? 'checked' : ''} ${d}> Incluir «Preguntas adicionales de esta clase» (E1–E3)</label>
      <label class="lbl-inline"><input type="checkbox" id="c_skip" ${cfg.allow_skip_personal ? 'checked' : ''} ${d}> Permitir omitir preguntas personales</label></fieldset>
    <fieldset><legend>Desarrollo</legend><label class="lbl-inline"><input type="checkbox" id="c_auto" ${cfg.auto_advance ? 'checked' : ''} ${d}> Abrir la siguiente ronda automáticamente cuando todas las personas activas decidan</label>
      <label for="c_inc">Incentivos</label><select id="c_inc" ${d}><option value="simbolicos" ${cfg.incentives === 'simbolicos' ? 'selected' : ''}>Simbólicos (ECU simulados)</option><option value="reales" ${cfg.incentives === 'reales' ? 'selected' : ''}>Reales (documentar)</option></select>
      <label for="c_incn">Nota sobre incentivos</label><input type="text" id="c_incn" value="${esc(cfg.incentives_note)}" ${d}>
      <label for="c_bs">ECU por boliviano</label><input type="number" id="c_bs" value="${cfg.ecu_per_bs}" ${d}></fieldset>
    <details><summary>Calibración de ingresos e inmuebles (supuestos de aula)</summary>
      <p class="muted">Perfil de aula: bandas de la tabla 1 como valor del inmueble, I = 4 × V + U con U entero uniforme en [−40, 40], saldo inicial 0, tipos equiprobables. Si la reemplaza, documente la fuente.</p>
      <div class="cols"><div><label>Factor de ingreso</label><input type="number" step="0.01" id="c_f" value="${cfg.income.factor}" ${d}></div><div><label>U mínimo</label><input type="number" id="c_umin" value="${cfg.income.u_min}" ${d}></div><div><label>U máximo</label><input type="number" id="c_umax" value="${cfg.income.u_max}" ${d}></div><div><label>Saldo inicial</label><input type="number" id="c_ib" value="${cfg.initial_balance}" ${d}></div></div>
      <table class="t"><thead><tr><th>Inmueble</th><th>Mín.</th><th>Máx.</th><th>Peso</th></tr></thead><tbody>${cfg.properties.map((p, i) => `<tr><td><input type="text" data-p="${i}" data-k="label" value="${esc(p.label)}" ${d}></td><td><input type="number" data-p="${i}" data-k="min" value="${p.min}" ${d}></td><td><input type="number" data-p="${i}" data-k="max" value="${p.max}" ${d}></td><td><input type="number" step="0.1" data-p="${i}" data-k="weight" value="${p.weight}" ${d}></td></tr>`).join('')}</tbody></table>
      <label for="c_note">Nota de calibración (fuente documentada)</label><textarea id="c_note" rows="2" ${d}>${esc(cfg.calibration_note)}</textarea></details>`;
  }
  function readConfig(base) {
    const c = JSON.parse(JSON.stringify(base));
    c.t4_version = document.querySelector('input[name=t4]:checked').value;
    c.likert_points = Number(document.querySelector('input[name=lik]:checked').value);
    c.extra_questions = $('#c_extra').checked; c.allow_skip_personal = $('#c_skip').checked; c.auto_advance = $('#c_auto').checked;
    c.incentives = $('#c_inc').value; c.incentives_note = $('#c_incn').value; c.ecu_per_bs = Number($('#c_bs').value);
    c.income = { factor: Number($('#c_f').value), u_min: Number($('#c_umin').value), u_max: Number($('#c_umax').value) }; c.initial_balance = Number($('#c_ib').value);
    document.querySelectorAll('[data-p]').forEach((el) => { const p = c.properties[Number(el.dataset.p)]; p[el.dataset.k] = el.dataset.k === 'label' ? el.value : Number(el.value); });
    c.calibration_note = $('#c_note').value;
    const def = defaults.config;
    const same = JSON.stringify(c.income) === JSON.stringify(def.income) && c.initial_balance === def.initial_balance && JSON.stringify(c.properties.map((p) => [p.min, p.max, p.weight])) === JSON.stringify(def.properties.map((p) => [p.min, p.max, p.weight]));
    c.calibration_source = same ? 'aula' : 'docente';
    return c;
  }

  function newRoom() {
    stopPoll(); cur = null;
    $('#main').innerHTML = `<form class="card" id="fn"><h2>Nueva sala</h2>
      <label for="n_name">Nombre</label><input type="text" id="n_name" required maxlength="80" placeholder="Ej.: Economía Pública · Paralelo A">
      <label for="n_kind">Tipo</label><select id="n_kind"><option value="clase">Clase (datos reales del aula)</option><option value="simulacion">Simulación (permite participantes simulados)</option><option value="prueba">Prueba</option></select>
      <p class="muted">Configuración de aula lista para usar. Puede ajustarla mientras la inscripción esté abierta; se bloquea al cerrar la inscripción.</p>
      ${configForm(defaults.config, false)}<p class="error" id="nerr"></p><div class="row"><button type="submit">Crear sala</button><button type="button" class="sec" id="reset">Restablecer perfil de aula</button></div></form>`;
    $('#reset').onclick = newRoom;
    $('#fn').onsubmit = (e) => { e.preventDefault(); act(async () => {
      try { const r = await api('POST', '/api/t/rooms', { name: $('#n_name').value, kind: $('#n_kind').value, config: readConfig(defaults.config) }); await loadRooms(); openRoom(r.id); }
      catch (er) { $('#nerr').textContent = er.message; } }); };
  }

  async function openRoom(id) { stopPoll(); cur = await api('GET', '/api/t/rooms/' + id); loadRooms(); renderRoom(true); poll(); }
  function poll() { stopPoll(); timer = setTimeout(async () => { if (!cur) return; try { const n = await api('GET', '/api/t/rooms/' + cur.id); const k = (x) => [x.status, x.round_state, x.current_round, x.results_published, !!x.assignment].join('|'); const big = k(n) !== k(cur); cur = n; if (big) { renderRoom(true); loadRooms(); } else renderLive(); } catch (e) { /* reintento */ } poll(); }, 3000); }
  function stopPoll() { if (timer) clearTimeout(timer); timer = null; }

  function renderRoom(full) {
    const r = cur; const c = r.counts;
    if (!full) { renderLive(); return; }
    const isSim = r.kind !== 'clase';
    let actions = '';
    if (r.status === 'lobby') actions = `<button id="close">Cerrar inscripción y sortear modalidades</button>${isSim ? '<button class="sec" id="bots">Añadir participantes simulados</button>' : ''}`;
    if (r.status === 'assigned') actions = '<button id="start">Iniciar ronda 1</button>';
    if (r.status === 'playing') actions = `${r.round_state === 'closed' ? '<button id="adv">Abrir siguiente ronda</button>' : `<button id="adv" class="danger">Marcar sin respuesta a quienes faltan y avanzar</button>`}`;
    if (r.status === 'survey') actions = '<button id="finish">Cerrar la sala</button>';
    if (['survey', 'finished'].includes(r.status)) actions += `<button class="sec" id="pub">${r.results_published ? 'Ocultar resultados a estudiantes' : 'Abrir resultados a estudiantes'}</button>`;
    const asg = r.assignment ? `<p>Asignación: ${Object.entries(r.assignment.sizes).map(([t, n]) => `<b>${t}</b> ${n}`).join(' · ')} <span class="muted">(excedente sorteado a: ${r.assignment.extra_to.join(', ') || 'ninguno'})</span></p>${r.assignment.empty.length ? `<p class="notice">Atención: ${r.assignment.empty.length === 1 ? 'el grupo' : 'los grupos'} ${r.assignment.empty.join(', ')} ${r.assignment.empty.length === 1 ? 'quedó vacío' : 'quedaron vacíos'}. Las comparaciones que los involucran no estarán disponibles.</p>` : ''}` : '';
    $('#main').innerHTML = `
      <div class="card"><div class="row"><div class="grow"><h2>${esc(r.name)} <span class="chip">${KIND[r.kind]}</span></h2>
        <p>Código: <span class="big">${esc(r.code)}</span></p><p>Enlace para estudiantes: <a href="${esc(r.link)}" target="_blank" id="lnk">${esc(r.link)}</a> <button class="sec small" id="copy">Copiar</button> <button class="sec small" id="projbtn">Proyectar código y QR</button></p>
        <p class="muted">El enlace y su vista previa solo dicen «Decisiones en Sorprendente».</p></div><div class="qr" id="qr"></div></div></div>
      <div class="card" id="live"></div>
      <div class="card"><h2>Acciones</h2>${asg}<div class="row">${actions}</div></div>
      <div class="card"><h2>Resultados y exportación</h2><div class="row">
        <a class="btn sec" target="_blank" href="/api/t/report.html?rooms=${r.id}">Ver informe</a>
        <a class="btn sec" target="_blank" href="/api/t/report.html?rooms=${r.id}&proyeccion=1">Proyectar resultados</a>
        <a class="btn sec" href="/api/t/export.zip?rooms=${r.id}">Descargar ZIP (CSV)</a>
        <a class="btn sec" href="/api/t/rooms/${r.id}/protocol.json">Ficha del protocolo (JSON)</a></div>
        <p class="muted">Proyecte los resultados colectivos solo después del cuestionario, para no influir en las respuestas.</p></div>
      <details class="card" id="cfgbox"><summary>Configuración ${r.config_locked_at ? '(bloqueada y guardada con los resultados)' : '(editable hasta cerrar la inscripción)'}</summary>${configForm(r.config, !!r.config_locked_at)}${r.config_locked_at ? '' : '<p class="error" id="cerr"></p><button id="savecfg">Guardar configuración</button>'}</details>
      <details class="card"><summary>Versión del protocolo</summary>${protocolHtml(r.protocol)}</details>`;
    fetch(`/api/t/rooms/${r.id}/qr.svg`).then((x) => x.text()).then((svg) => { $('#qr').innerHTML = svg; });
    $('#copy').onclick = () => navigator.clipboard && navigator.clipboard.writeText(r.link);
    $('#projbtn').onclick = () => { $('#projqr').innerHTML = $('#qr').innerHTML; $('#projcode').textContent = r.code; $('#projlink').textContent = r.link; $('#proj').style.display = 'flex'; };
    const b = (id, fn, msg) => { const el = document.getElementById(id); if (el) el.onclick = () => act(fn, msg); };
    b('close', async () => { cur = await api('POST', `/api/t/rooms/${r.id}/close-enrollment`); renderRoom(true); loadRooms(); }, `¿Cerrar la inscripción con ${c.total} personas? Después nadie más podrá entrar y la configuración quedará bloqueada.`);
    b('bots', async () => { const n = prompt('¿Cuántos participantes simulados?', '8'); if (n) { cur = await api('POST', `/api/t/rooms/${r.id}/bots`, { n: Number(n) }); renderRoom(true); } });
    b('start', async () => { cur = await api('POST', `/api/t/rooms/${r.id}/start`); renderRoom(true); loadRooms(); });
    b('adv', async () => { cur = await api('POST', `/api/t/rooms/${r.id}/advance`); renderRoom(true); }, r.round_state === 'closed' ? null : `Hay ${c.pending} persona(s) sin responder la ronda ${r.current_round}. Se registrarán como «sin respuesta» (no se inventa ninguna decisión) y la ronda se cerrará sin poder reabrirse. ¿Continuar?`);
    b('finish', async () => { cur = await api('POST', `/api/t/rooms/${r.id}/finish`); renderRoom(true); loadRooms(); }, `¿Cerrar la sala? ${c.total - c.survey_done} persona(s) aún no terminaron el cuestionario.`);
    b('pub', async () => { cur = await api('POST', `/api/t/rooms/${r.id}/publish`, { published: !r.results_published }); renderRoom(true); });
    b('savecfg', async () => { try { cur = await api('PUT', `/api/t/rooms/${r.id}/config`, { config: readConfig(r.config) }); renderRoom(true); } catch (e) { $('#cerr').textContent = e.message; } });
    renderLive();
  }
  function renderLive() {
    const r = cur; const c = r.counts;
    const roundInfo = r.status === 'playing' ? `<div class="stat"><b>${r.current_round} / ${r.total_rounds}</b>ronda (${r.round_state === 'open' ? 'abierta' : 'cerrada'})</div><div class="stat"><b>${c.decided}</b>decidieron</div><div class="stat"><b>${c.waiting_for}</b>faltan</div><div class="stat"><b>${c.absent}</b>sin respuesta</div>` : '';
    const surv = ['survey', 'finished'].includes(r.status) ? `<div class="stat"><b>${c.survey_done} / ${c.total}</b>cuestionarios</div>` : '';
    const rows = r.participants.map((p) => `<tr><td><span class="dot ${p.connected ? 'on' : ''}" title="${p.connected ? 'conectado' : 'desconectado'}"></span> ${esc(p.pid)}${p.bot ? ' <span class="muted">(sim.)</span>' : ''}</td><td>${esc(p.seat || '')}</td><td>${esc(p.treatment || '—')}</td><td>${esc(p.property || '')} ${p.value_v || ''}</td>
      <td>${p.round_status ? { pendiente: 'pendiente', decidida: 'decidió', ausente: 'sin respuesta' }[p.round_status] : '—'}${p.excluded ? ' · <span class="muted">no se espera</span>' : ''}</td><td>${p.survey_done ? '✓' : ''}</td>
      <td>${r.status === 'playing' && p.round_status === 'pendiente' ? `<button class="small sec" data-abs="${esc(p.pid)}">Sin respuesta</button>` : ''} ${r.status === 'playing' ? `<button class="small sec" data-exc="${esc(p.pid)}" data-v="${p.excluded ? 0 : 1}">${p.excluded ? 'Volver a esperar' : 'No esperar'}</button>` : ''}</td></tr>`).join('');
    $('#live').innerHTML = `<h2>Estado: ${STATUS[r.status]}</h2><div><div class="stat"><b>${c.connected} / ${c.total}</b>conectados</div>${roundInfo}${surv}</div>
      <details ${r.participants.length <= 40 ? 'open' : ''}><summary>Participantes (${c.total})</summary><div class="tw"><table class="t"><thead><tr><th>Identificador</th><th>Puesto</th><th>Modalidad</th><th>Inmueble</th><th>Ronda actual</th><th>Cuest.</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="muted">«Sin respuesta» registra la ronda actual como ausente sin fabricar una decisión. «No esperar» deja de esperar a esa persona en las rondas siguientes hasta que vuelva a conectarse con sus datos de recuperación.</p></details>`;
    $('#live').querySelectorAll('[data-abs]').forEach((x) => (x.onclick = () => act(async () => { cur = await api('POST', `/api/t/rooms/${r.id}/participants/${x.dataset.abs}/absent`); renderRoom(false); }, `¿Registrar la ronda ${r.current_round} de ${x.dataset.abs} como sin respuesta?`)));
    $('#live').querySelectorAll('[data-exc]').forEach((x) => (x.onclick = () => act(async () => { cur = await api('POST', `/api/t/rooms/${r.id}/participants/${x.dataset.exc}/exclude`, { excluded: x.dataset.v === '1' }); renderRoom(false); })));
  }
  function protocolHtml(p) {
    const tb = (rows) => `<div class="tw"><table class="t"><tbody>${rows.map(([a, b]) => `<tr><td style="width:28%"><b>${esc(a)}</b></td><td style="text-align:left">${esc(b)}</td></tr>`).join('')}</tbody></table></div>`;
    return `<p><b>${esc(p.aplicacion)}</b> · <code>${esc(p.protocolo)}</code></p><p class="muted">${esc(p.fuente)}</p><p class="notice">${esc(p.advertencia)}</p><h3>Reglas reproducidas</h3>${tb(p.parametros_reproducidos)}<h3>Decisiones de implementación</h3>${tb(p.decisiones_de_implementacion)}`;
  }

  $('#new').onclick = newRoom;
  $('#projclose').onclick = () => { $('#proj').style.display = 'none'; };
  $('#logout').onclick = async () => { await fetch('/api/teacher/logout', { method: 'POST' }); location.href = '/'; };
  $('#combo').onclick = () => { if (!checked.size) return alert('Marque una o más salas'); window.open('/api/t/report.html?rooms=' + [...checked].join(','), '_blank'); };
  (async () => { defaults = await api('GET', '/api/t/defaults'); await loadRooms(); if (rooms.length) openRoom(rooms[0].id); else newRoom(); })();
})();
