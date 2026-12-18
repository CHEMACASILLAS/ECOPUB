'use strict';
// Recorrido completo por HTTP: 25 rondas, dos salas aisladas, ausencias, doble envío, cuestionario y exportación.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../src/server');

function unzip(buf) { // lector mínimo para ZIP «store»
  const out = {}; let i = 0;
  while (buf.readUInt32LE(i) === 0x04034b50) {
    const size = buf.readUInt32LE(i + 18); const nl = buf.readUInt16LE(i + 26); const el = buf.readUInt16LE(i + 28);
    const name = buf.slice(i + 30, i + 30 + nl).toString('utf8'); out[name] = buf.slice(i + 30 + nl + el, i + 30 + nl + el + size).toString('utf8'); i += 30 + nl + el + size;
  }
  return out;
}
function parseCsv(text) {
  const rows = []; let row = []; let f = ''; let q = false; text = text.replace(/^\ufeff/, '');
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n') { row.push(f.replace(/\r$/, '')); rows.push(row); row = []; f = ''; } else f += c; }
  const [h, ...rest] = rows; return rest.filter((r) => r.length > 1).map((r) => Object.fromEntries(h.map((k, j) => [k, r[j]])));
}

test('recorrido de 25 rondas con dos salas', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sorp-'));
  const { server } = createApp({ dbFile: path.join(dir, 'db.sqlite'), teacherPassword: 'clave-docente' });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const T = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'docente', cookie }, body: body ? JSON.stringify(body) : undefined });
    const ct = r.headers.get('content-type') || ''; const data = ct.includes('json') ? await r.json() : ct.includes('zip') ? Buffer.from(await r.arrayBuffer()) : await r.text();
    if (!r.ok) throw Object.assign(new Error(data.error || r.status), { status: r.status }); return data;
  };
  const S = async (tok, method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { 'X-Participant-Token': tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json(); if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status }); return data;
  };
  try {
    // Portada y enlace sin pistas
    for (const p of ['/', '/estudiante', '/s/ABCDEF', '/static/student.js', '/docente']) {
      const html = await (await fetch(base + p)).text();
      assert.doesNotMatch(html, /amnist|perdon|condon|regulariz|tratamiento/i, p);
    }
    assert.equal((await fetch(base + '/docente/static/teacher.js')).status, 401);
    await assert.rejects(T('GET', '/api/t/rooms'), (e) => e.status === 401);
    const bad = await fetch(base + '/api/teacher/login', { method: 'POST', body: JSON.stringify({ password: 'x' }) }); assert.equal(bad.status, 401);
    const login = await fetch(base + '/api/teacher/login', { method: 'POST', body: JSON.stringify({ password: 'clave-docente' }) });
    cookie = login.headers.get('set-cookie').split(';')[0];

    const A = await T('POST', '/api/t/rooms', { name: 'Clase A', kind: 'clase', config: {} });
    const B = await T('POST', '/api/t/rooms', { name: 'Clase B', kind: 'clase', config: { t4_version: 'bid', likert_points: 6 } });
    await assert.rejects(T('POST', `/api/t/rooms/${A.id}/bots`, { n: 3 }), /simulaci/);
    const join = async (code, n) => { const out = []; for (let i = 0; i < n; i++) out.push(await S(null, 'POST', '/api/s/join', { code, seat: String(i + 1) })); return out; };
    const sa = await join(A.code, 9); const sb = await join(B.code, 4);
    // Un estudiante nunca obtiene permisos de docente
    const r401 = await fetch(base + '/api/t/rooms', { headers: { 'X-Participant-Token': sa[0].token } }); assert.equal(r401.status, 401);
    let dA = await T('POST', `/api/t/rooms/${A.id}/close-enrollment`);
    assert.deepEqual(Object.values(dA.assignment.sizes).sort(), [2, 2, 2, 3]);
    await assert.rejects(T('PUT', `/api/t/rooms/${A.id}/config`, { config: {} }), /bloqueada/);
    await assert.rejects(S(null, 'POST', '/api/s/join', { code: A.code }), (e) => e.status === 409);
    await T('POST', `/api/t/rooms/${B.id}/close-enrollment`); await T('POST', `/api/t/rooms/${B.id}/start`);
    dA = await T('POST', `/api/t/rooms/${A.id}/start`);
    const treat = Object.fromEntries(dA.participants.map((p) => [p.pid, p.treatment]));

    // Reconexión: el participante 0 recupera su sesión con un nuevo token
    const re = await S(null, 'POST', '/api/s/rejoin', { code: A.code, pid: sa[0].pid, recovery: sa[0].recovery });
    await assert.rejects(S(sa[0].token, 'GET', '/api/s/state'), (e) => e.status === 401);
    sa[0].token = re.token;
    await assert.rejects(S(null, 'POST', '/api/s/rejoin', { code: B.code, pid: sa[0].pid, recovery: sa[0].recovery }), (e) => e.status === 401);

    const absentPid = sa[8].pid; const seen = {};
    for (let round = 1; round <= 25; round++) {
      if (round === 5) await T('POST', `/api/t/rooms/${A.id}/participants/${absentPid}/absent`);
      for (const s of sa) {
        let st = await S(s.token, 'GET', '/api/s/state');
        for (let guard = 0; guard < 8; guard++) {
          const json = JSON.stringify(st);
          assert.doesNotMatch(json, /"treatment"|T[1-4]\b|"total_rounds"|de 25\b/, 'no se filtra modalidad ni total de rondas');
          if ((st.round ?? round) <= 12 && st.screen !== 'announcement') assert.doesNotMatch(json, /regulariz|perdon/i, `sin pistas antes del anuncio (ronda ${round})`);
          if (st.screen === 'instructions') st = await S(s.token, 'POST', '/api/s/ack-instructions');
          else if (st.screen === 'announcement') {
            assert.ok(round >= 12); seen[s.pid] = st.announcement.paragraphs.join(' ');
            st = await S(s.token, 'POST', '/api/s/ack-announcement');
          } else if (st.screen === 'decide') {
            if (st.round !== round) break;
            const declared = Math.floor(st.property.value_v * ((s.pid.charCodeAt(3) % 5) / 4));
            const option = st.amnesty && st.amnesty.requires_choice ? (round % 2) : null;
            if (round === 3 && s === sa[1]) { // dos peticiones simultáneas
              const [x, y] = await Promise.all([S(s.token, 'POST', '/api/s/decide', { round, declared, option }), S(s.token, 'POST', '/api/s/decide', { round, declared: 0, option })]);
              assert.ok(x && y);
            } else st = await S(s.token, 'POST', '/api/s/decide', { round, declared, option });
            st = await S(s.token, 'GET', '/api/s/state');
          } else if (st.screen === 'reveal') st = await S(s.token, 'POST', '/api/s/reveal', { round: st.round });
          else if (st.screen === 'result') st = await S(s.token, 'POST', '/api/s/dismiss', { round: st.result.round });
          else break;
        }
      }
      const cur = await T('GET', `/api/t/rooms/${A.id}`);
      if (round < 25) { assert.equal(cur.current_round, round + 1, 'la ronda avanzó al decidir todos'); }
      else assert.equal(cur.status, 'survey');
    }
    // Anuncios: cada persona vio exclusivamente el de su modalidad
    for (const s of sa) {
      const t = treat[s.pid]; const a = seen[s.pid]; assert.ok(a, 'vio el anuncio');
      assert.equal(/Solo en la próxima ronda/.test(a), t === 'T1', s.pid);
      assert.equal(/descuento/.test(a), t === 'T4');
      assert.equal(/se actualizará/.test(a), t === 'T3');
    }
    // Aislamiento: la sala B sigue en la ronda 1
    const dB = await T('GET', `/api/t/rooms/${B.id}`); assert.equal(dB.current_round, 1); assert.equal(dB.counts.decided, 0);
    const stB = await S(sb[0].token, 'GET', '/api/s/state'); assert.equal(stB.screen, 'instructions');
    // Cuestionario
    await assert.rejects(S(sa[0].token, 'GET', '/api/s/results'), (e) => e.status === 403);
    for (const s of sa) {
      const st = await S(s.token, 'GET', '/api/s/state'); assert.equal(st.screen, 'survey');
      assert.match(JSON.stringify(st.final), /bs/);
      const ans = {};
      for (const q of st.survey.questions) ans[q.code] = q.optional && q.code === '2' ? '__omit__' : q.type === 'choice' ? q.options[0].value : q.type === 'text' ? 'Estudiante' : q.min;
      await assert.rejects(S(s.token, 'POST', '/api/s/survey', { answers: { ...ans, 15: undefined } }), /15/);
      const done = await S(s.token, 'POST', '/api/s/survey', { answers: ans }); assert.equal(done.screen, 'done');
    }
    await T('POST', `/api/t/rooms/${A.id}/publish`, { published: true });
    const res = await S(sa[0].token, 'GET', '/api/s/results'); assert.match(res.html, /svg/);
    await T('POST', `/api/t/rooms/${A.id}/finish`);
    // Informe y exportación
    const rep = await T('GET', `/api/t/report.html?rooms=${A.id}`); assert.match(rep, /Cumplimiento por ronda/); assert.match(rep, /Versión del protocolo/);
    const zip = unzip(await T('GET', `/api/t/export.zip?rooms=${A.id}`));
    for (const f of ['participante_ronda.csv', 'movimientos.csv', 'encuesta_larga.csv', 'resumen_fases.csv', 'configuracion.json', 'diccionario_variables.csv', 'conciliacion.csv', 'informe.html']) assert.ok(zip[f], f);
    const all = Object.values(zip).join('\n');
    for (const s of [...sa, ...sb]) { assert.ok(!all.includes(s.token), 'sin tokens'); assert.ok(!all.includes(s.recovery), 'sin códigos de recuperación'); }
    assert.ok(!all.includes(sb[0].pid), 'sin datos de la sala B');
    const pr = parseCsv(zip['participante_ronda.csv']);
    assert.equal(pr.length, 9 * 25);
    const abs = pr.find((r) => r.participante === absentPid && r.ronda === '5');
    assert.equal(abs.estado, 'ausente'); assert.equal(abs.valor_declarado, ''); assert.equal(abs.ingreso, ''); assert.equal(abs.probabilidad_auditoria, '');
    // Doble envío: un solo impuesto corriente en la ronda 3
    const mv = parseCsv(zip['movimientos.csv']);
    assert.equal(mv.filter((m) => m.participante === sa[1].pid && m.ronda_cobro === '3' && m.tipo === 'impuesto_corriente').length, 1);
    // Conciliación: saldos y recaudación cuadran con los movimientos
    for (const c of parseCsv(zip['conciliacion.csv'])) { assert.equal(Number(c.diferencia_saldo), 0); assert.equal(Number(c.diferencia_recaudacion), 0); }
    const revMov = mv.filter((m) => m.cuenta_recaudacion === '1').reduce((s, m) => s + Number(m.monto), 0);
    const revSum = parseCsv(zip['resumen_recaudacion.csv']).filter((r) => r.phase === '13–25' || r.phase === '1–12').reduce((s, r) => s + Number(r.total), 0);
    assert.ok(Math.abs(revMov - revSum) < 1e-6, `${revMov} vs ${revSum}`);
    // Cumplimiento del CSV = 100 × declarado / V
    for (const r of pr.filter((x) => x.estado === 'decidida')) assert.ok(Math.abs(Number(r.cumplimiento) - 100 * Number(r.valor_declarado) / Number(r.valor_real)) < 1e-6);
    // T3: probabilidad usada en 16 = 1 − media del cumplimiento de T3 en 11–15 de la sala
    const t3 = pr.filter((r) => r.modalidad === 'T3');
    const w = t3.filter((r) => Number(r.ronda) >= 11 && Number(r.ronda) <= 15 && r.estado === 'decidida').map((r) => Number(r.cumplimiento) / 100);
    const p16 = t3.find((r) => r.ronda === '16' && r.estado === 'decidida');
    assert.ok(Math.abs(Number(p16.probabilidad_auditoria) - Math.max(0, 1 - w.reduce((a, b) => a + b, 0) / w.length)) < 1e-6);
    const enc = parseCsv(zip['encuesta_larga.csv']);
    assert.ok(enc.some((r) => r.codigo === '2' && r.faltante === '1' && r.valor === ''));
    assert.ok(enc.some((r) => r.codigo === '0') && enc.some((r) => r.codigo === '1' && r.valor === A.code));
    assert.ok(enc.some((r) => r.codigo === '15' && r.escala_puntos === '7'));
    const cfgj = JSON.parse(zip['configuracion.json']); assert.equal(cfgj.salas[0].configuracion.t4_version, 'manuscrito'); assert.ok(cfgj.salas[0].sala.configuracion_bloqueada);
  } finally { server.close(); }
});
