'use strict';
// Pruebas de caja de la economía de cada ronda.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { Engine } = require('../src/engine');

function makeRng() {
  const q = [];
  return { q, int: (a) => a, unit: () => (q.length ? q.shift() : 0.999) };
}
// Sala con 4 personas (una por tratamiento). Devuelve utilidades.
function setup(cfg = {}) {
  const db = openDb(':memory:');
  const rng = makeRng();
  const eng = new Engine(db, { rng });
  const room = eng.createRoom({ name: 'caja', kind: 'prueba', config: cfg });
  const tokens = [];
  for (let i = 0; i < 4; i++) tokens.push(eng.join(room.code, String(i + 1)).token);
  eng.closeEnrollment(room.id);
  const ps = tokens.map((t) => eng.auth(t));
  const byT = Object.fromEntries(ps.map((p) => [p.treatment, p]));
  const setV = (p, v) => db.prepare('UPDATE participants SET value_v = ? WHERE id = ?').run(v, p.id);
  eng.start(room.id);
  ps.forEach((p) => eng.ackInstructions(p));
  return { db, eng, rng, room, ps, byT, setV };
}
// Juega la ronda actual: decisiones por tratamiento (por defecto declarar V completo).
function play(ctx, dec = {}) {
  const { eng, db, room } = ctx;
  const r = eng.room(room.id);
  for (const t of ['T1', 'T2', 'T3', 'T4']) {
    const p = db.prepare('SELECT * FROM participants WHERE id = ?').get(ctx.byT[t].id);
    if (r.current_round > 12 && !p.announcement_ack_at) { eng.state(p); eng.ackAnnouncement(p); }
    const d = dec[t] || {};
    if (d.audit) ctx.rng.q.push(0); // fuerza auditoría para esta persona
    eng.decide(p, { round: r.current_round, declared: d.declared ?? p.value_v, regularize: d.regularize ?? 0 });
    eng.reveal(p, r.current_round); eng.dismiss(p, r.current_round);
  }
  return r.current_round;
}
const row = (ctx, t, round) => ctx.db.prepare('SELECT * FROM decisions WHERE participant_id = ? AND round = ?').get(ctx.byT[t].id, round);

test('V=400, declaración 300: impuesto 90, omitido 30, cumplimiento 75 %, auditoría posterior cobra 60 y luego 0', () => {
  const ctx = setup();
  ctx.setV(ctx.byT.T2, 400);
  // ronda 1 ya abierta con V anterior en la fila: el ingreso no importa aquí
  play(ctx, { T2: { declared: 300 } });
  const d1 = row(ctx, 'T2', 1);
  assert.equal(d1.current_tax_c, 9000);
  assert.equal(d1.correct_tax_c, 12000);
  assert.equal(d1.omitted_c, 3000);
  assert.equal(d1.compliance, 75);
  play(ctx, { T2: { audit: true } });
  const d2 = row(ctx, 'T2', 2);
  assert.equal(d2.audited, 1);
  assert.equal(d2.audit_principal_c, 3000);
  assert.equal(d2.audit_fine_c, 3000);
  assert.equal(d2.end_balance_c, d2.start_balance_c + d2.income_c - d2.current_tax_c - 6000);
  play(ctx, { T2: { audit: true } });
  const d3 = row(ctx, 'T2', 3);
  assert.equal(d3.audited, 1);
  assert.equal(d3.audit_principal_c + d3.audit_fine_c, 0);
});

test('Deuda cero: auditoría cobra cero', () => {
  const ctx = setup();
  play(ctx, { T1: { audit: true } });
  const d = row(ctx, 'T1', 1);
  assert.equal(d.audited, 1); assert.equal(d.audit_principal_c + d.audit_fine_c, 0);
});

// Lleva la sala a la ronda 13 con 750 ECU de deuda elegible para cada tratamiento.
function to13with750(cfg) {
  const ctx = setup(cfg);
  while (ctx.eng.room(ctx.room.id).current_round < 13) play(ctx);
  for (const t of ['T1', 'T2', 'T3', 'T4']) ctx.db.prepare('INSERT INTO obligations(room_id, participant_id, origin_round, principal_c) VALUES (?,?,?,?)').run(ctx.room.id, ctx.byT[t].id, 0 + 8, 75000);
  // 8 está dentro de la ventana 8–12 de la ronda 13 (ya había declaraciones completas: no había obligación en 8)
  return ctx;
}

test('750 de deuda elegible: auditoría cobra 1500; T2 regulariza 750; T4 paga 600 en 13', () => {
  const ctx = to13with750();
  play(ctx, { T1: { audit: true, regularize: 0 }, T2: { regularize: 1 }, T3: { regularize: 0 }, T4: { regularize: 1 } });
  const t1 = row(ctx, 'T1', 13);
  assert.equal(t1.audit_principal_c + t1.audit_fine_c, 150000);
  assert.equal(row(ctx, 'T2', 13).arrears_paid_c, 75000);
  const t4 = row(ctx, 'T4', 13);
  assert.equal(t4.arrears_paid_c, 60000); assert.equal(t4.condoned_c, 15000);
  // Tras el pago o la condonación, otra auditoría de las mismas obligaciones arroja cero
  play(ctx, { T1: { audit: true }, T2: { audit: true }, T4: { audit: true } });
  for (const t of ['T1', 'T2', 'T4']) { const d = row(ctx, t, 14); assert.equal(d.audited, 1); assert.equal(d.audit_principal_c + d.audit_fine_c, 0, t); }
  // Saldo final = inicial + ingreso − impuesto − atrasos − multas (la condonación no es salida)
  assert.equal(t4.end_balance_c, t4.start_balance_c + t4.income_c - t4.current_tax_c - 60000);
});

test('T4 (manuscrito): 675 en ronda 14 y 750 en ronda 15; versión BID: 712,50 en 14', () => {
  for (const [ver, r14] of [['manuscrito', 67500], ['bid', 71250]]) {
    const ctx = to13with750({ t4_version: ver });
    play(ctx, { T4: { regularize: 0 } });
    // en la ronda 14 la ventana es 9–13: mover la deuda a la ronda 9
    ctx.db.prepare('UPDATE obligations SET origin_round = 9 WHERE participant_id = ? AND origin_round = 8').run(ctx.byT.T4.id);
    play(ctx, { T4: { regularize: 1 } });
    assert.equal(row(ctx, 'T4', 14).arrears_paid_c, r14, ver);
  }
  const ctx = to13with750();
  play(ctx, { T4: { regularize: 0 } });
  ctx.db.prepare('UPDATE obligations SET origin_round = 10 WHERE participant_id = ? AND origin_round = 8').run(ctx.byT.T4.id);
  play(ctx, { T4: { regularize: 0 } });
  play(ctx, { T4: { regularize: 1 } });
  assert.equal(row(ctx, 'T4', 15).arrears_paid_c, 75000);
  assert.equal(row(ctx, 'T4', 15).condoned_c, 0);
});

test('T1 solo ofrece amnistía en 13; regularizar exige elección explícita', () => {
  const ctx = to13with750();
  const p = ctx.db.prepare('SELECT * FROM participants WHERE id = ?').get(ctx.byT.T1.id);
  ctx.eng.state(p); ctx.eng.ackAnnouncement(p);
  assert.throws(() => ctx.eng.decide(p, { round: 13, declared: p.value_v }), /Regularizar/);
  play(ctx, { T1: { regularize: 0 } });
  assert.equal(row(ctx, 'T1', 14).amnesty_available, 0);
  assert.equal(row(ctx, 'T2', 14).amnesty_available, 1);
  assert.equal(row(ctx, 'T2', 16) , undefined);
});

test('T3: con cumplimiento previo de 80 % la probabilidad en 16 es 20 %; ventana 11–15', () => {
  const ctx = setup();
  const t3 = ctx.byT.T3;
  ctx.setV(t3, 400);
  while (ctx.eng.room(ctx.room.id).current_round < 16) {
    const r = ctx.eng.room(ctx.room.id).current_round;
    play(ctx, { T3: { declared: r >= 11 ? 320 : 0, regularize: r >= 13 && r <= 15 ? 0 : null } });
  }
  const d = row(ctx, 'T3', 16);
  assert.ok(Math.abs(d.audit_prob - 0.2) < 1e-12, String(d.audit_prob));
  const t3json = JSON.parse(ctx.db.prepare('SELECT t3_json FROM rounds WHERE room_id = ? AND round = 16').get(ctx.room.id).t3_json);
  assert.deepEqual(t3json.window, [11, 15]); assert.equal(t3json.n_obs, 5); assert.equal(t3json.fallback, false);
  assert.equal(row(ctx, 'T2', 16).audit_prob, 0.05);
  assert.equal(row(ctx, 'T3', 15).audit_prob, 0.05);
});

test('T3 sin datos válidos en la ventana usa 5 % de respaldo y lo registra', () => {
  const ctx = setup();
  while (ctx.eng.room(ctx.room.id).current_round < 11) play(ctx);
  // T3 ausente de 11 a 15
  while (ctx.eng.room(ctx.room.id).current_round < 16) {
    const r = ctx.eng.room(ctx.room.id);
    ctx.eng.markAbsent(ctx.room.id, ctx.byT.T3.pid);
    for (const t of ['T1', 'T2', 'T4']) {
      const p = ctx.db.prepare('SELECT * FROM participants WHERE id = ?').get(ctx.byT[t].id);
      if (r.current_round > 12 && !p.announcement_ack_at) { ctx.eng.state(p); ctx.eng.ackAnnouncement(p); }
      ctx.eng.decide(p, { round: r.current_round, declared: p.value_v });
      ctx.eng.reveal(p, r.current_round); ctx.eng.dismiss(p, r.current_round);
    }
  }
  const t3json = JSON.parse(ctx.db.prepare('SELECT t3_json FROM rounds WHERE room_id = ? AND round = 16').get(ctx.room.id).t3_json);
  assert.equal(t3json.fallback, true); assert.equal(t3json.p, 0.05);
  assert.equal(row(ctx, 'T3', 13).status, 'ausente');
  assert.equal(row(ctx, 'T3', 13).declared, null);
});

test('Doble envío no duplica pago ni sorteo', () => {
  const ctx = setup();
  const p = ctx.byT.T1;
  ctx.rng.q.push(0.5);
  const a = ctx.eng.decide(p, { round: 1, declared: 100 });
  const b = ctx.eng.decide(p, { round: 1, declared: 50 });
  assert.equal(a.ok, true); assert.equal(b.already, true);
  assert.equal(row(ctx, 'T1', 1).declared, 100);
  const n = ctx.db.prepare("SELECT COUNT(*) n FROM movements WHERE participant_id = ? AND type = 'impuesto_corriente'").get(p.id).n;
  assert.equal(n, 1);
});

test('Asignación equilibrada: diferencia máxima de una persona y aviso de grupos vacíos', () => {
  for (const n of [1, 2, 3, 5, 7, 10, 13]) {
    const db = openDb(':memory:'); const eng = new Engine(db);
    const room = eng.createRoom({ name: 'x', kind: 'prueba' });
    for (let i = 0; i < n; i++) eng.join(room.code);
    const a = eng.closeEnrollment(room.id);
    const s = Object.values(a.sizes);
    assert.equal(s.reduce((x, y) => x + y, 0), n);
    assert.ok(Math.max(...s) - Math.min(...s) <= 1);
    assert.equal(a.empty.length, Math.max(0, 4 - n));
    const ps = eng.participants(room.id);
    for (const p of ps) { assert.ok(p.value_v >= 240 && p.value_v <= 480); }
  }
});
