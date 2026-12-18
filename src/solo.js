'use strict';
// Motor de la versión HTML (un dispositivo por estudiante, sin servidor).
// Las reglas económicas son las mismas que src/engine.js. Ingresos y sorteos salen de un generador determinista
// sembrado con el código del estudiante, de modo que el docente puede recalcular toda la contabilidad desde las decisiones.
const { normalizeConfig, amnestyInfo, defaultConfig } = require('./config');
const { mulBp } = require('./money');
const survey = require('./survey');

const TREATMENTS = ['T1', 'T2', 'T3', 'T4'];
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const MASK = [0x5a, 0x13, 0xc7, 0x88, 0x2e, 0x91, 0x4d, 0xb6, 0x70, 0xe3, 0x1f];
const bad = (m) => Object.assign(new Error(m), { status: 400, expose: true });

// ---------- configuración compacta ----------
function flagsFromCfg(c) {
  return (c.t4_version === 'bid' ? 1 : 0) | (c.likert_points === 6 ? 2 : 0) | (c.extra_questions ? 0 : 4) | (c.allow_skip_personal ? 0 : 8)
    | (c.t3_mode === 'excluir' ? 16 : 0) | (c.incentives === 'reales' ? 32 : 0);
}
function cfgFromFlags(f) {
  return normalizeConfig({ platform: 'html', t4_version: f & 1 ? 'bid' : 'manuscrito', likert_points: f & 2 ? 6 : 7, extra_questions: !(f & 4), allow_skip_personal: !(f & 8),
    t3_mode: f & 16 ? 'excluir' : 'individual', incentives: f & 32 ? 'reales' : 'simbolicos', auto_advance: false });
}

// ---------- códigos de estudiante ----------
function checksum(b) { let s = 0; for (let i = 0; i < 10; i++) s = (s + b[i] * (i + 1)) % 251; return s; }
function encodeCode({ flags, room, seat, t, p, V }) {
  const b = [1, flags, (room >>> 24) & 255, (room >>> 16) & 255, (room >>> 8) & 255, room & 255, seat, (TREATMENTS.indexOf(t) << 4) | p, V >> 8, V & 255];
  b.push(checksum(b));
  const m = b.map((x, i) => x ^ MASK[i]);
  let bits = ''; for (const x of m) bits += x.toString(2).padStart(8, '0'); bits += '00';
  let s = ''; for (let i = 0; i < bits.length; i += 5) s += B32[parseInt(bits.slice(i, i + 5), 2)];
  return s.match(/.{6}/g).join('-');
}
function decodeCode(str) {
  const clean = String(str || '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
  if (clean.length !== 18 || [...clean].some((ch) => !B32.includes(ch))) throw bad('El código debe tener 18 caracteres (por ejemplo ABC123-DEF456-GHJ789)');
  let bits = ''; for (const ch of clean) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const m = []; for (let i = 0; i < 11; i++) m.push(parseInt(bits.slice(i * 8, i * 8 + 8), 2));
  const b = m.map((x, i) => x ^ MASK[i]);
  if (b[0] !== 1 || checksum(b) !== b[10]) throw bad('Código no válido: revisa que esté bien escrito');
  const t = TREATMENTS[b[7] >> 4]; const p = b[7] & 15; const V = (b[8] << 8) | b[9];
  const cfg = cfgFromFlags(b[1]);
  const prop = cfg.properties[p];
  if (!t || !prop || V < prop.min || V > prop.max || b[6] < 1) throw bad('Código no válido');
  const room = ((b[2] << 24) | (b[3] << 16) | (b[4] << 8) | b[5]) >>> 0;
  return { code: clean.match(/.{6}/g).join('-'), flags: b[1], room, room_code: roomCode(room), seat: b[6], treatment: t, prop_index: p, property_type: prop.key, property_label: prop.label, value_v: V, cfg };
}
function roomCode(room) { let s = ''; let x = room >>> 0; for (let i = 0; i < 6; i++) { s = B32[x % 32] + s; x = Math.floor(x / 32); } return s; }

// ---------- azar determinista ----------
function h32(...xs) {
  let h = 0x811c9dc5;
  for (const x of xs) { h ^= x >>> 0; h = Math.imul(h, 0x01000193); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15; }
  return h >>> 0;
}
const unit = (...xs) => h32(...xs) / 4294967296;
// Sesión: sorteo equilibrado de modalidades e inmuebles para n puestos
function generateSession({ name, n, cfg: cfgIn, room }) {
  const cfg = normalizeConfig({ ...cfgIn, platform: 'html' });
  n = Number(n);
  if (!Number.isInteger(n) || n < 1 || n > 250) throw bad('El número de estudiantes debe estar entre 1 y 250');
  room = room >>> 0;
  const ts = cfg.t3_mode === 'excluir' ? ['T1', 'T2', 'T4'] : TREATMENTS;
  const k = ts.length; const q = Math.floor(n / k); const rem = n % k;
  const shuffle = (a, salt) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(unit(room, salt, i) * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const extra = shuffle([...ts], 7).slice(0, rem).sort();
  const sizes = Object.fromEntries(TREATMENTS.map((t) => [t, ts.includes(t) ? q + (extra.includes(t) ? 1 : 0) : 0]));
  const slots = []; for (const t of ts) for (let i = 0; i < sizes[t]; i++) slots.push(t);
  shuffle(slots, 11);
  const totalW = cfg.properties.reduce((s, p) => s + p.weight, 0);
  const seats = slots.map((t, i) => {
    const seat = i + 1; let x = unit(room, seat, 21) * totalW; let p = cfg.properties.length - 1;
    for (let j = 0; j < cfg.properties.length; j++) { if (x < cfg.properties[j].weight) { p = j; break; } x -= cfg.properties[j].weight; }
    const pr = cfg.properties[p]; const V = pr.min + Math.floor(unit(room, seat, 22) * (pr.max - pr.min + 1));
    return { seat, treatment: t, property_type: pr.key, property_label: pr.label, value_v: V, code: encodeCode({ flags: flagsFromCfg(cfg), room, seat, t, p, V }) };
  });
  return { app: 'sorprendente-html', v: 1, name: String(name || 'Sala').slice(0, 80), room, room_code: roomCode(room), cfg, created_at: new Date().toISOString(),
    assignment: { n, sizes, extra_to: extra, empty: TREATMENTS.filter((t) => sizes[t] === 0), excluded: cfg.t3_mode === 'excluir' ? ['T3'] : [] }, seats };
}

// ---------- simulación de un jugador ----------
const pend = (o) => o.principal_c - o.paid_amnesty_c - o.paid_audit_c - o.condoned_c;
function newState(cfg, P) { return { cfg, P, bal: cfg.initial_balance * 100, obs: [], movs: [], decs: [], next: 1 }; }
function eligible(S, r) { return S.obs.filter((o) => o.origin_round >= Math.max(1, r - S.cfg.window) && o.origin_round <= r - 1 && o.closed_round == null && pend(o) > 0); }
function auditProb(S, r) {
  const c = S.cfg;
  if (S.P.treatment === 'T3' && r >= c.t3_update_round) {
    const from = Math.max(1, r - c.window); const v = S.decs.filter((d) => d.status === 'decidida' && d.round >= from && d.round <= r - 1).map((d) => d.compliance / 100);
    if (!v.length) return { p: c.base_audit_bp / 10000, t3: { window: [from, r - 1], n_obs: 0, mean_compliance: null, p: c.base_audit_bp / 10000, fallback: true, rule: 'individual' } };
    const mean = v.reduce((a, b) => a + b, 0) / v.length; const p = Math.min(1, Math.max(0, 1 - mean));
    return { p, t3: { window: [from, r - 1], n_obs: v.length, mean_compliance: mean, p, fallback: false, rule: 'individual' } };
  }
  return { p: c.base_audit_bp / 10000, t3: null };
}
function prepare(S, r, hooks = {}) {
  const c = S.cfg; const P = S.P;
  const u = hooks.incomeU ? hooks.incomeU(r) : c.income.u_min + Math.floor(unit(P.room, P.seat, r, 1) * (c.income.u_max - c.income.u_min + 1));
  const income = Math.round(c.income.factor * 100) * P.value_v + u * 100;
  const am = amnestyInfo(c, P.treatment, r);
  const el = eligible(S, r); const total = el.reduce((s, o) => s + pend(o), 0);
  const ap = auditProb(S, r);
  return { r, income, start: S.bal, am, el, total, prob: ap.p, t3: ap.t3, needChoice: !!am && total > 0 };
}
function apply(S, prep, input, hooks = {}) {
  const c = S.cfg; const P = S.P; const r = prep.r;
  const declared = Number(input.d);
  if (input.d === null || input.d === '' || !Number.isInteger(declared) || declared < 0 || declared > P.value_v) throw bad(`El valor declarado debe ser un número entero entre 0 y ${P.value_v}`);
  let regularize = null;
  if (prep.needChoice) { if (input.o !== 0 && input.o !== 1) throw bad('Elige una de las dos opciones de regularización'); regularize = input.o; }
  const mv = (type, amount, cash, ob) => S.movs.push({ round: r, origin_round: ob ? ob.origin_round : null, obligation_ref: ob ? ob.origin_round : null, type, amount_c: amount, cash_effect_c: cash, created_at: input.t || null });
  let cash = prep.start + prep.income; mv('ingreso', prep.income, prep.income, null);
  const tax = mulBp(declared * 100, c.tax_bp); const correct = mulBp(P.value_v * 100, c.tax_bp); const omitted = correct - tax;
  cash -= tax; mv('impuesto_corriente', tax, -tax, null);
  let paid = 0; let condoned = 0; let forgiven = 0;
  const disc = prep.am ? prep.am.discount_bp : 0;
  if (regularize === 1) {
    for (const ob of prep.el) {
      const pe = pend(ob); const due = mulBp(pe, 10000 - disc); const pay = Math.min(cash, due);
      cash -= pay; paid += pay;
      if (pay === due) {
        const cond = pe - due; condoned += cond; const fineF = mulBp(pe, c.fine_bp); forgiven += fineF;
        ob.paid_amnesty_c += pay; ob.condoned_c += cond; ob.closed_round = r; ob.close_reason = 'amnistia';
        if (pay > 0) mv('amnistia_principal_pagado', pay, -pay, ob);
        if (cond > 0) mv('amnistia_principal_condonado', cond, 0, ob);
        mv('amnistia_multa_perdonada', fineF, 0, ob);
      } else if (pay > 0) {
        ob.paid_amnesty_c += pay; mv('amnistia_principal_pagado', pay, -pay, ob);
        const fineF = mulBp(pay, c.fine_bp); forgiven += fineF; mv('amnistia_multa_perdonada', fineF, 0, ob);
      }
    }
  }
  const u = hooks.auditU ? hooks.auditU(r) : unit(P.room, P.seat, r, 2);
  const audited = u < prep.prob ? 1 : 0;
  let aP = 0; let aF = 0; let aU = 0;
  if (audited) {
    for (const ob of eligible(S, r)) {
      const principal = pend(ob); const fine = mulBp(principal, c.fine_bp);
      const payP = Math.min(cash, principal); cash -= payP; const payF = Math.min(cash, fine); cash -= payF;
      aP += payP; aF += payF; aU += fine - payF;
      ob.paid_audit_c += payP; if (payP === principal) { ob.closed_round = r; ob.close_reason = 'auditoria'; }
      if (payP > 0) mv('auditoria_principal', payP, -payP, ob);
      if (payF > 0) mv('auditoria_multa', payF, -payF, ob);
      if (fine - payF > 0) mv('auditoria_multa_no_cobrada', fine - payF, 0, ob);
    }
  }
  if (omitted > 0) S.obs.push({ origin_round: r, principal_c: omitted, paid_amnesty_c: 0, paid_audit_c: 0, condoned_c: 0, closed_round: null, close_reason: null });
  const row = { round: r, status: 'decidida', income_gen_c: prep.income, income_c: prep.income, start_balance_c: prep.start, declared, current_tax_c: tax, correct_tax_c: correct, omitted_c: omitted,
    compliance: 100 * declared / P.value_v, amnesty_available: prep.am ? 1 : 0, amnesty_remaining: prep.am ? prep.am.remaining : null, discount_bp: prep.am ? disc : null,
    eligible_c: prep.total, regularize, arrears_paid_c: paid, condoned_c: condoned, fine_forgiven_c: forgiven, audit_prob: prep.prob, audit_u: u, audited,
    audit_principal_c: aP, audit_fine_c: aF, audit_fine_unpaid_c: aU, end_balance_c: cash, opened_at: null, decided_at: input.t || null, revealed_at: input.t || null, dismissed_at: input.t || null,
    absent_at: null, absent_by: null, t3_json: prep.t3 ? JSON.stringify(prep.t3) : null };
  S.decs.push(row); S.bal = cash; S.next = r + 1;
  return row;
}
// Recalcula todo a partir de las decisiones (inputs: [{r, d, o, t}] en orden desde la ronda 1)
function simulate(cfg, P, inputs, hooks) {
  const S = newState(cfg, P);
  for (const inp of inputs || []) {
    if (inp.r !== S.next || S.next > cfg.rounds) throw bad(`Secuencia de rondas no válida en la ronda ${inp.r}`);
    apply(S, prepare(S, S.next, hooks), inp, hooks);
  }
  return S;
}
function resultView(S, row) {
  const movs = S.movs.filter((m) => m.round === row.round && m.type.startsWith('auditoria'));
  const by = {};
  for (const m of movs) {
    const o = by[m.origin_round] ||= { origin_round: m.origin_round, principal_cobrado_c: 0, multa_c: 0, multa_no_cobrada_c: 0 };
    if (m.type === 'auditoria_principal') o.principal_cobrado_c += m.amount_c; if (m.type === 'auditoria_multa') o.multa_c += m.amount_c; if (m.type === 'auditoria_multa_no_cobrada') o.multa_no_cobrada_c += m.amount_c;
  }
  const detail = Object.values(by).map((o) => { const od = S.decs.find((d) => d.round === o.origin_round); const ob = S.obs.find((x) => x.origin_round === o.origin_round);
    return { ...o, impuesto_debido_c: od.correct_tax_c, pagado_en_origen_c: od.current_tax_c, saldo_pendiente_c: o.principal_cobrado_c + (ob ? pend(ob) : 0), total_cobrado_c: o.principal_cobrado_c + o.multa_c }; });
  return { ...row, audit_detail: detail };
}
function obligationsView(S, currentRound) {
  return S.obs.map((o) => ({ origin_round: o.origin_round, principal_c: o.principal_c, pagado_voluntario_c: o.paid_amnesty_c, cobrado_auditoria_c: o.paid_audit_c, descontado_c: o.condoned_c, pendiente_c: pend(o),
    estado: o.closed_round ? (o.close_reason === 'amnistia' ? `cerrada (pagada en ronda ${o.closed_round})` : `cerrada (cobrada en auditoría, ronda ${o.closed_round})`) : (o.origin_round < currentRound - S.cfg.window ? 'fuera de ventana' : 'pendiente') }));
}

// ---------- archivo de resultados del estudiante ----------
function encodeResults(obj) { const bytes = new TextEncoder().encode(JSON.stringify(obj)); let s = ''; for (const b of bytes) s += String.fromCharCode(b); return 'SORP1:' + btoa(s); }
function decodeResults(text) {
  const t = String(text || '').trim();
  let obj;
  if (t.startsWith('{')) obj = JSON.parse(t);
  else { const m = t.match(/SORP1:([A-Za-z0-9+/=\s]+)/); if (!m) throw bad('No se reconoce el formato de resultados'); const bin = atob(m[1].replace(/\s/g, '')); obj = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))); }
  if (!obj || obj.app !== 'sorprendente-html-resultados') throw bad('No es un archivo de resultados de Decisiones en Sorprendente');
  return obj;
}

// ---------- conjunto de datos para estadísticas e informe (misma forma que la base de datos del servidor) ----------
function buildDataset(session, resultsList) {
  const cfg = session.cfg; const roomId = 1; const nowIso = new Date().toISOString();
  const room = { id: roomId, code: session.room_code, name: session.name, kind: 'clase', status: 'finished', config: cfg, config_json: JSON.stringify(cfg), config_locked_at: session.created_at,
    assignment_json: JSON.stringify(session.assignment), current_round: cfg.rounds, round_state: 'closed', results_published: 0, created_at: session.created_at };
  const D = { rooms: [room], parts: [], decs: [], movs: [], obs: [], rounds: [], answers: [], evs: [], problems: [] };
  for (let r = 1; r <= cfg.rounds; r++) D.rounds.push({ room_id: roomId, round: r, opened_at: null, closed_at: null, base_audit_bp: cfg.base_audit_bp, t3_json: null });
  let pid = 0; let did = 0; let oid = 0; let mid = 0; let aid = 0; let eid = 0;
  const seen = new Set();
  const ev = (p, type, at, data) => { if (at) D.evs.push({ id: ++eid, room_id: roomId, participant_id: p, type, data: data ? JSON.stringify(data) : null, at }); };
  for (const res of resultsList) {
    let info;
    try { info = decodeCode(res.code); } catch (e) { D.problems.push(`Resultado con código no válido (${res.code}): ${e.message}`); continue; }
    if (info.room !== session.room) { D.problems.push(`El código ${info.code} pertenece a otra sala (${info.room_code})`); continue; }
    const seat = session.seats.find((s) => s.seat === info.seat);
    if (!seat || seat.code !== info.code) { D.problems.push(`El puesto ${info.seat} no coincide con esta sesión`); continue; }
    if (seen.has(info.seat)) { D.problems.push(`Resultados duplicados del puesto ${info.seat}: se usó el primero`); continue; }
    seen.add(info.seat);
    const P = { room: info.room, seat: info.seat, treatment: info.treatment, value_v: info.value_v };
    let S;
    try { S = simulate(cfg, P, res.inputs || []); } catch (e) { D.problems.push(`Puesto ${info.seat}: ${e.message}`); continue; }
    const id = ++pid;
    D.parts.push({ id, room_id: roomId, pid: 'P' + String(info.seat).padStart(3, '0'), seat: String(info.seat), is_bot: 0, treatment: info.treatment, property_type: info.property_type, property_label: info.property_label,
      value_v: info.value_v, joined_at: res.started_at || null, last_seen: null, excluded: 0, instructions_ack_at: res.instructions_ack_at || null, announcement_shown_at: res.announcement_shown_at || null,
      announcement_ack_at: res.announcement_ack_at || null, survey_done_at: res.survey ? res.survey.at : null });
    ev(id, 'inicio', res.started_at); ev(id, 'instrucciones', res.instructions_ack_at); ev(id, 'aviso_mostrado', res.announcement_shown_at, { round: cfg.announce_round }); ev(id, 'aviso_confirmado', res.announcement_ack_at);
    const obMap = new Map();
    for (const o of S.obs) { const oo = { id: ++oid, room_id: roomId, participant_id: id, ...o }; obMap.set(o.origin_round, oo); D.obs.push(oo); }
    for (const d of S.decs) { D.decs.push({ id: ++did, room_id: roomId, participant_id: id, ...d }); ev(id, 'decision', d.decided_at, { round: d.round }); }
    for (let r = S.next; r <= cfg.rounds; r++) D.decs.push({ id: ++did, room_id: roomId, participant_id: id, round: r, status: 'ausente', income_gen_c: 0, income_c: null, start_balance_c: S.bal, end_balance_c: S.bal,
      audit_prob: 0, amnesty_available: 0, opened_at: null, absent_at: nowIso, absent_by: 'sin resultados (no jugó la ronda)' });
    for (const m of S.movs) { const ob = m.origin_round != null ? obMap.get(m.origin_round) : null; D.movs.push({ id: ++mid, room_id: roomId, participant_id: id, round: m.round, origin_round: m.origin_round, obligation_id: ob ? ob.id : null, type: m.type, amount_c: m.amount_c, cash_effect_c: m.cash_effect_c, created_at: m.created_at }); }
    if (res.survey && res.survey.answers) {
      let rows = null;
      try { rows = survey.validateAnswers(cfg, res.survey.answers); } catch (e) { D.problems.push(`Puesto ${info.seat}: cuestionario no válido (${e.message})`); }
      if (rows) {
        const at = res.survey.at || nowIso; const push = (o) => D.answers.push({ id: ++aid, room_id: roomId, participant_id: id, survey_version: survey.SURVEY_VERSION, answered_at: at, other_text: null, scale_points: null, scale_direction: null, value_label: null, missing: 0, ...o });
        push({ code: '0', value: 'P' + String(info.seat).padStart(3, '0') + ` | puesto ${info.seat}`, value_label: 'identificador de participante (seudónimo | puesto)' });
        push({ code: '1', value: session.room_code, value_label: 'identificador de sala' });
        for (const a of rows) push({ code: a.code, value: a.value, value_label: a.value_label, missing: a.missing, other_text: a.other_text, scale_points: a.q.scale || null, scale_direction: a.q.direction || null });
        ev(id, 'cuestionario', at);
      }
    }
    ev(id, 'importado', nowIso);
  }
  return D;
}

module.exports = { TREATMENTS, encodeCode, decodeCode, roomCode, generateSession, flagsFromCfg, cfgFromFlags, newState, prepare, apply, simulate, eligible, resultView, obligationsView, encodeResults, decodeResults, buildDataset, unit, defaultConfig };
