'use strict';
// Pruebas del motor de la versión HTML (mismas cifras de caja que la versión con servidor).
const test = require('node:test');
const assert = require('node:assert/strict');
const solo = require('../src/solo');
const { analyzeData } = require('../src/stats');
const { buildExportData } = require('../src/export');
const { buildReport } = require('../src/report');

const cfg7 = (o = {}) => solo.cfgFromFlags(solo.flagsFromCfg({ likert_points: 7, extra_questions: true, allow_skip_personal: true, t4_version: 'manuscrito', ...o }));
const full = (P, n) => Array.from({ length: n }, (_, i) => ({ r: i + 1, d: P.value_v, o: null }));
const noAudit = { auditU: () => 0.999 };

test('códigos: ida y vuelta, detección de errores y sorteo equilibrado', () => {
  for (const n of [1, 3, 7, 30]) {
    const s = solo.generateSession({ name: 'x', n, cfg: { t4_version: 'bid', likert_points: 6 }, room: 123456789 + n });
    const sizes = Object.values(s.assignment.sizes); assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1);
    for (const seat of s.seats) {
      const d = solo.decodeCode(seat.code.toLowerCase().replace(/-/g, ' '));
      assert.equal(d.seat, seat.seat); assert.equal(d.treatment, seat.treatment); assert.equal(d.value_v, seat.value_v);
      assert.equal(d.cfg.t4_version, 'bid'); assert.equal(d.cfg.likert_points, 6); assert.equal(d.room, s.room);
    }
  }
  const s = solo.generateSession({ name: 'x', n: 9, cfg: { t3_mode: 'excluir' }, room: 42 });
  assert.equal(s.assignment.sizes.T3, 0); assert.ok(s.seats.every((x) => x.treatment !== 'T3'));
  const c = s.seats[0].code; const bad = (c[0] === 'A' ? 'B' : 'A') + c.slice(1);
  assert.throws(() => solo.decodeCode(bad), /no válido/);
});

test('V=400, declaración 300: 90 / 30 / 75 %; auditoría posterior cobra 60 y luego 0', () => {
  const P = { room: 1, seat: 1, treatment: 'T2', value_v: 400 };
  const S = solo.simulate(cfg7(), P, [{ r: 1, d: 300, o: null }, { r: 2, d: 400, o: null }, { r: 3, d: 400, o: null }], { auditU: (r) => (r >= 2 ? 0 : 0.999) });
  const [d1, d2, d3] = S.decs;
  assert.equal(d1.current_tax_c, 9000); assert.equal(d1.omitted_c, 3000); assert.equal(d1.compliance, 75);
  assert.equal(d2.audited, 1); assert.equal(d2.audit_principal_c + d2.audit_fine_c, 6000);
  assert.equal(d3.audited, 1); assert.equal(d3.audit_principal_c + d3.audit_fine_c, 0);
  assert.equal(d2.end_balance_c, d2.start_balance_c + d2.income_c - d2.current_tax_c - 6000);
});

function at13with750(t, cfg = cfg7()) {
  const P = { room: 5, seat: 2, treatment: t, value_v: 400 };
  const S = solo.simulate(cfg, P, full(P, 12), noAudit);
  S.obs.push({ origin_round: 8, principal_c: 75000, paid_amnesty_c: 0, paid_audit_c: 0, condoned_c: 0, closed_round: null, close_reason: null });
  return S;
}
test('750 de deuda elegible: 1500 auditoría, 750 T2, 600/675/750 T4; versión BID 712,50', () => {
  let S = at13with750('T1'); let row = solo.apply(S, solo.prepare(S, 13), { d: 400, o: 0 }, { auditU: () => 0 });
  assert.equal(row.audit_principal_c + row.audit_fine_c, 150000);
  S = at13with750('T2'); row = solo.apply(S, solo.prepare(S, 13), { d: 400, o: 1 }, noAudit); assert.equal(row.arrears_paid_c, 75000);
  const r14 = solo.apply(S, solo.prepare(S, 14), { d: 400, o: null }, { auditU: () => 0 }); assert.equal(r14.audit_principal_c + r14.audit_fine_c, 0);
  S = at13with750('T4'); row = solo.apply(S, solo.prepare(S, 13), { d: 400, o: 1 }, noAudit); assert.equal(row.arrears_paid_c, 60000); assert.equal(row.condoned_c, 15000);
  for (const [ver, exp] of [['manuscrito', 67500], ['bid', 71250]]) {
    S = at13with750('T4', cfg7({ t4_version: ver })); S.obs[S.obs.length - 1].origin_round = 9;
    solo.apply(S, solo.prepare(S, 13), { d: 400, o: 0 }, noAudit);
    assert.equal(solo.apply(S, solo.prepare(S, 14), { d: 400, o: 1 }, noAudit).arrears_paid_c, exp);
  }
  S = at13with750('T4'); S.obs[S.obs.length - 1].origin_round = 10;
  solo.apply(S, solo.prepare(S, 13), { d: 400, o: 0 }, noAudit); solo.apply(S, solo.prepare(S, 14), { d: 400, o: 0 }, noAudit);
  assert.equal(solo.apply(S, solo.prepare(S, 15), { d: 400, o: 1 }, noAudit).arrears_paid_c, 75000);
  S = at13with750('T1'); assert.throws(() => solo.apply(S, solo.prepare(S, 13), { d: 400 }, noAudit), /opciones/);
});

test('T3 (aproximación individual): 80 % propio en 11–15 → 20 % en la ronda 16', () => {
  const P = { room: 9, seat: 3, treatment: 'T3', value_v: 400 };
  const inputs = Array.from({ length: 15 }, (_, i) => ({ r: i + 1, d: i + 1 >= 11 ? 320 : 400, o: i + 1 >= 13 ? 0 : null }));
  const S = solo.simulate(cfg7(), P, inputs, noAudit);
  const prep = solo.prepare(S, 16); assert.ok(Math.abs(prep.prob - 0.2) < 1e-12); assert.deepEqual(prep.t3.window, [11, 15]);
  assert.equal(S.decs[14].audit_prob, 0.05);
});

test('sesión completa: importación, estadísticas, informe, ZIP y conciliación', () => {
  const s = solo.generateSession({ name: 'Prueba', n: 12, cfg: {}, room: 777 });
  const results = s.seats.slice(0, 11).map((seat, k) => {
    const info = solo.decodeCode(seat.code); const S = solo.newState(info.cfg, { room: info.room, seat: info.seat, treatment: info.treatment, value_v: info.value_v });
    const inputs = []; const last = k === 10 ? 9 : 25; // una persona no terminó
    for (let r = 1; r <= last; r++) { const prep = solo.prepare(S, r); const inp = { r, d: Math.floor(info.value_v * ((k % 5) / 4)), o: prep.needChoice ? k % 2 : null, t: new Date().toISOString() }; solo.apply(S, prep, inp); inputs.push(inp); }
    const answers = {}; for (const q of require('../src/survey').questions(info.cfg)) answers[q.code] = q.type === 'choice' ? q.options[0].value : q.type === 'text' ? 'x' : q.min;
    return { app: 'sorprendente-html-resultados', code: seat.code, inputs, survey: last === 25 ? { answers, at: new Date().toISOString() } : null };
  });
  const roundTrip = results.map((r) => solo.decodeResults(solo.encodeResults(r)));
  const D = solo.buildDataset(s, [...roundTrip, roundTrip[0]]);
  assert.equal(D.parts.length, 11); assert.equal(D.problems.length, 1);
  assert.equal(D.decs.filter((d) => d.status === 'ausente').length, 16);
  const st = analyzeData(D); assert.equal(st.meta.n_participants, 11);
  assert.match(buildReport(st, [require('../src/config').protocolCard(s.cfg, D.rooms[0])]), /DESVÍO DEL ESTUDIO/);
  const zip = buildExportData(D); assert.ok(zip.length > 1000);
  const buf = Buffer.from(zip); const files = {}; let i = 0;
  while (buf.readUInt32LE(i) === 0x04034b50) { const size = buf.readUInt32LE(i + 18); const nl = buf.readUInt16LE(i + 26); files[buf.slice(i + 30, i + 30 + nl).toString()] = buf.slice(i + 30 + nl, i + 30 + nl + size).toString().replace(/^\ufeff/, ''); i += 30 + nl + size; }
  const [h, ...rows] = files['conciliacion.csv'].trim().split('\r\n').map((l) => l.split(','));
  assert.equal(rows.length, 11);
  for (const r of rows) { assert.equal(Number(r[h.indexOf('diferencia_saldo')]), 0); assert.equal(Number(r[h.indexOf('diferencia_recaudacion')]), 0); }
  const pr = files['participante_ronda.csv'].trim().split('\r\n'); assert.equal(pr.length - 1, 11 * 25);
  assert.ok(pr.some((l) => l.includes(',ausente,')));
});
