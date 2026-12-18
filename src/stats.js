'use strict';
// Estadísticas para el docente. Toda cifra se calcula a partir de los registros reales de la base de datos.
const { twoWayFE } = require('./panel');
const { PHASES, phaseOf } = require('./config');

const TS = ['T1', 'T2', 'T3', 'T4'];
const TLABEL = { T1: 'T1 Amnistía única', T2: 'T2 Amnistía extendida (referencia)', T3: 'T3 Extendida + auditoría variable', T4: 'T4 Extendida + descuento' };
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const inPhase = (r, ph) => r >= PHASES[ph].from && r <= PHASES[ph].to;
const amnestyRoundsText = (cfg, t, ph) => {
  const rs = (cfg.amnesty_rounds[t] || []).filter((r) => inPhase(r, ph));
  const parts = ['Declarar 0–V'];
  if (rs.length) parts.push(`regularizar en ${rs.join(', ')}`);
  if (t === 'T4' && rs.length) parts.push('con descuento');
  if (t === 'T3' && ph === 'F3') parts.push('auditoría variable');
  return parts.join('; ');
};

function load(db, roomIds) {
  const ph = roomIds.map(() => '?').join(',');
  const rooms = db.prepare(`SELECT * FROM rooms WHERE id IN (${ph})`).all(...roomIds).map((r) => ({ ...r, config: JSON.parse(r.config_json) }));
  const parts = db.prepare(`SELECT * FROM participants WHERE room_id IN (${ph}) AND treatment IS NOT NULL ORDER BY id`).all(...roomIds);
  const decs = db.prepare(`SELECT * FROM decisions WHERE room_id IN (${ph}) ORDER BY participant_id, round`).all(...roomIds);
  const movs = db.prepare(`SELECT * FROM movements WHERE room_id IN (${ph}) ORDER BY id`).all(...roomIds);
  const obs = db.prepare(`SELECT * FROM obligations WHERE room_id IN (${ph}) ORDER BY participant_id, origin_round`).all(...roomIds);
  const rounds = db.prepare(`SELECT * FROM rounds WHERE room_id IN (${ph}) ORDER BY room_id, round`).all(...roomIds);
  const answers = db.prepare(`SELECT * FROM survey_answers WHERE room_id IN (${ph}) ORDER BY participant_id, id`).all(...roomIds);
  return { rooms, parts, decs, movs, obs, rounds, answers };
}

function analyze(db, roomIds) { return analyzeData(load(db, roomIds)); }

// D = { rooms, parts, decs, movs, obs, rounds, answers } con la forma de las filas de la base de datos
function analyzeData(D) {
  const cfg = D.rooms[0] ? D.rooms[0].config : null;
  const pById = new Map(D.parts.map((p) => [p.id, p]));
  const decided = D.decs.filter((d) => d.status === 'decidida' && pById.has(d.participant_id));
  const out = { generated_at: new Date().toISOString(), rooms: D.rooms.map((r) => ({ id: r.id, code: r.code, name: r.name, kind: r.kind, status: r.status, likert_points: r.config.likert_points, t4_version: r.config.t4_version })), warnings: [] };
  const scales = new Set(D.rooms.map((r) => r.config.likert_points));
  if (scales.size > 1) out.warnings.push('Las salas seleccionadas usan escalas de moral tributaria distintas: esas respuestas no se combinan en este análisis.');
  if (new Set(D.rooms.map((r) => r.config.t4_version)).size > 1) out.warnings.push('Las salas seleccionadas usan versiones distintas del descuento T4.');
  const roundsWithObs = new Set(decided.map((d) => d.round));
  out.meta = { n_rooms: D.rooms.length, n_participants: D.parts.length, n_participants_observed: new Set(decided.map((d) => d.participant_id)).size,
    n_rounds_with_obs: roundsWithObs.size, n_obs: decided.length, n_absent: D.decs.filter((d) => d.status === 'ausente').length,
    sizes: Object.fromEntries(TS.map((t) => [t, D.parts.filter((p) => p.treatment === t).length])) };
  out.meta.empty_groups = TS.filter((t) => out.meta.sizes[t] === 0);
  if (!cfg) return out;

  // persona -> ronda -> cumplimiento
  const comp = new Map();
  for (const d of decided) { if (!comp.has(d.participant_id)) comp.set(d.participant_id, new Map()); comp.get(d.participant_id).set(d.round, d.compliance); }
  const personPhaseMean = (pid, phKey) => { const m = comp.get(pid); if (!m) return null; const v = [...m].filter(([r]) => inPhase(r, phKey)).map(([, c]) => c); return v.length ? mean(v) : null; };

  // 1. Cumplimiento por ronda y tratamiento
  out.by_round = [];
  for (let r = 1; r <= cfg.rounds; r++) for (const t of TS) {
    const v = decided.filter((d) => d.round === r && pById.get(d.participant_id).treatment === t);
    const p = pById; const full = v.filter((d) => d.declared === p.get(d.participant_id).value_v).length; const zero = v.filter((d) => d.declared === 0).length;
    out.by_round.push({ round: r, treatment: t, n: v.length, mean: mean(v.map((d) => d.compliance)), median: median(v.map((d) => d.compliance)),
      pct_full: v.length ? 100 * full / v.length : null, pct_partial: v.length ? 100 * (v.length - full - zero) / v.length : null, pct_zero: v.length ? 100 * zero / v.length : null });
  }
  // 2. Tabla por fases (promedio primero por persona y luego por tratamiento)
  out.by_phase = [];
  for (const t of TS) for (const ph of ['F1', 'F2', 'F3']) {
    const ids = D.parts.filter((p) => p.treatment === t).map((p) => p.id);
    const pm = ids.map((id) => personPhaseMean(id, ph)).filter((x) => x != null);
    const v = decided.filter((d) => pById.get(d.participant_id).treatment === t && inPhase(d.round, ph));
    out.by_phase.push({ treatment: t, phase: PHASES[ph].label, group_size: ids.length, n_persons: pm.length, n_obs: v.length, mean_of_person_means: mean(pm), median_of_person_means: median(pm), available: amnestyRoundsText(cfg, t, ph) });
  }
  // 3. Uso de amnistía
  out.amnesty = TS.map((t) => {
    const ids = new Set(D.parts.filter((p) => p.treatment === t).map((p) => p.id));
    const am = decided.filter((d) => ids.has(d.participant_id) && d.amnesty_available);
    const reg = new Set(am.filter((d) => d.regularize === 1).map((d) => d.participant_id));
    const elig = new Set(am.filter((d) => d.eligible_c > 0).map((d) => d.participant_id));
    return { treatment: t, assigned: ids.size, regularizers: reg.size, eligible_once: elig.size,
      rate_design: ids.size ? 100 * reg.size / ids.size : null, rate_design_text: ids.size ? null : 'Sin participantes',
      rate_eligible: elig.size ? 100 * reg.size / elig.size : null, rate_eligible_text: elig.size ? null : 'Sin casos elegibles' };
  });
  out.amnesty_by_round = [];
  for (const t of TS) for (const r of (cfg.amnesty_rounds[t] || [])) {
    const v = decided.filter((d) => d.round === r && pById.get(d.participant_id).treatment === t);
    out.amnesty_by_round.push({ treatment: t, round: r, n_decisions: v.length, n_with_eligible: v.filter((d) => d.eligible_c > 0).length, n_regularized: v.filter((d) => d.regularize === 1).length,
      paid_c: v.reduce((s, d) => s + (d.arrears_paid_c || 0), 0), condoned_principal_c: v.reduce((s, d) => s + (d.condoned_c || 0), 0), fines_forgiven_c: v.reduce((s, d) => s + (d.fine_forgiven_c || 0), 0) });
  }
  // 4. Recaudación por tratamiento y fase (desde el libro de movimientos)
  const revType = { impuesto_corriente: 'current', amnistia_principal_pagado: 'amnesty', auditoria_principal: 'audit', auditoria_multa: 'fines' };
  out.revenue = [];
  for (const t of TS) for (const ph of ['F1', 'F2', 'F3', 'F23']) {
    const ids = new Set(D.parts.filter((p) => p.treatment === t).map((p) => p.id));
    const m = D.movs.filter((x) => ids.has(x.participant_id) && inPhase(x.round, ph));
    const s = { current: 0, amnesty: 0, audit: 0, fines: 0 };
    for (const x of m) if (revType[x.type]) s[revType[x.type]] += x.amount_c;
    const forgivenP = m.filter((x) => x.type === 'amnistia_principal_condonado').reduce((a, x) => a + x.amount_c, 0);
    const forgivenF = m.filter((x) => x.type === 'amnistia_multa_perdonada').reduce((a, x) => a + x.amount_c, 0);
    const total = s.current + s.amnesty + s.audit + s.fines;
    const personRounds = decided.filter((d) => ids.has(d.participant_id) && inPhase(d.round, ph)).length;
    out.revenue.push({ treatment: t, phase: PHASES[ph].label, phase_key: ph, ...Object.fromEntries(Object.entries(s).map(([k, v]) => [k + '_c', v])), total_c: total,
      per_person_c: ids.size ? total / ids.size : null, person_rounds: personRounds, per_person_round_c: personRounds ? total / personRounds : null,
      forgiven_principal_c: forgivenP, forgiven_fines_c: forgivenF });
  }
  // 5. Auditoría prevista vs efectiva
  out.audit = [];
  for (const t of TS) for (const ph of ['F1', 'F2', 'F3']) {
    const v = decided.filter((d) => pById.get(d.participant_id).treatment === t && inPhase(d.round, ph));
    out.audit.push({ treatment: t, phase: PHASES[ph].label, n: v.length, expected: mean(v.map((d) => d.audit_prob)), audits: v.filter((d) => d.audited).length, effective: v.length ? v.filter((d) => d.audited).length / v.length : null });
  }
  out.t3_rounds = D.rounds.filter((r) => r.t3_json).map((r) => ({ room_id: r.room_id, round: r.round, ...JSON.parse(r.t3_json) }));
  // 6. Ahorro final
  const finalBal = new Map();
  for (const d of D.decs) if (d.status !== 'pendiente' && pById.has(d.participant_id)) finalBal.set(d.participant_id, d.end_balance_c);
  out.final_savings = TS.map((t) => { const v = D.parts.filter((p) => p.treatment === t && finalBal.has(p.id)).map((p) => finalBal.get(p.id)); return { treatment: t, n: v.length, mean_c: mean(v), median_c: median(v) }; });
  // 7. Diferencia de cambios respecto a T2
  const change = (t, ph) => {
    const ids = D.parts.filter((p) => p.treatment === t).map((p) => p.id);
    const both = ids.filter((id) => personPhaseMean(id, 'F1') != null && personPhaseMean(id, ph) != null);
    const pre = mean(both.map((id) => personPhaseMean(id, 'F1'))); const post = mean(both.map((id) => personPhaseMean(id, ph)));
    return { n: both.length, pre, post, change: both.length ? post - pre : null };
  };
  out.did = [];
  for (const ph of ['F2', 'F3', 'F23']) {
    const ref = change('T2', ph);
    for (const t of ['T1', 'T3', 'T4']) {
      const c = change(t, ph);
      out.did.push({ treatment: t, phase: PHASES[ph].label, n: c.n, pre: c.pre, post: c.post, change: c.change, ref_n: ref.n, ref_pre: ref.pre, ref_post: ref.post, ref_change: ref.change,
        diff_pp: c.change != null && ref.change != null ? c.change - ref.change : null, note: c.n === 0 ? 'Sin participantes observados antes y en la fase' : ref.n === 0 ? 'Sin participantes T2 observados' : null });
    }
  }
  // 8. Cumplimiento previo alto / bajo
  const base = D.parts.map((p) => ({ id: p.id, t: p.treatment, b: personPhaseMean(p.id, 'F1') })).filter((x) => x.b != null);
  const med = median(base.map((x) => x.b));
  const cat = (b) => (Math.abs(b - med) < 1e-9 ? 'empate' : b > med ? 'alto' : 'bajo');
  out.prior = { median: med, counts: { alto: 0, bajo: 0, empate: 0 }, rows: [] };
  for (const x of base) out.prior.counts[cat(x.b)]++;
  for (const t of TS) for (const c of ['alto', 'bajo', 'empate']) {
    const ids = base.filter((x) => x.t === t && cat(x.b) === c).map((x) => x.id);
    const r = { treatment: t, category: c, n: ids.length };
    for (const ph of ['F1', 'F2', 'F3']) r[ph] = mean(ids.map((id) => personPhaseMean(id, ph)).filter((v) => v != null));
    out.prior.rows.push(r);
  }
  // 9. Cuestionario
  const ans = new Map();
  for (const a of D.answers) { if (!ans.has(a.participant_id)) ans.set(a.participant_id, {}); ans.get(a.participant_id)[a.code] = a; }
  out.survey = { n_respondents: ans.size, beliefs: [], moral: [], extra: {} };
  for (const code of ['11', '12', '13', '14']) for (const t of TS) {
    const v = D.parts.filter((p) => p.treatment === t && ans.get(p.id) && ans.get(p.id)[code] && !ans.get(p.id)[code].missing).map((p) => Number(ans.get(p.id)[code].value));
    out.survey.beliefs.push({ code, treatment: t, n: v.length, mean: mean(v), median: median(v) });
  }
  if (scales.size === 1) {
    for (let c = 15; c <= 31; c++) for (const t of TS) {
      const v = D.parts.filter((p) => p.treatment === t && ans.get(p.id) && ans.get(p.id)[String(c)] && !ans.get(p.id)[String(c)].missing).map((p) => Number(ans.get(p.id)[String(c)].value));
      out.survey.moral.push({ code: String(c), treatment: t, n: v.length, mean: mean(v), scale_points: [...scales][0] });
    }
  }
  const dist = (code, values) => TS.map((t) => {
    const v = D.parts.filter((p) => p.treatment === t && ans.get(p.id) && ans.get(p.id)[code] && !ans.get(p.id)[code].missing).map((p) => ans.get(p.id)[code].value);
    return { treatment: t, n: v.length, counts: Object.fromEntries(values.map((x) => [x, v.filter((y) => y === x).length])) };
  });
  const hasExtra = D.answers.some((a) => a.code.startsWith('E'));
  if (hasExtra) {
    out.survey.extra.E1 = dist('E1', ['1', '2', '3', '4', '5', '6', '7']);
    out.survey.extra.E2 = dist('E2', ['1', '2', '3', '4', '5', '6', '7']);
    // E2 frente al cambio posterior (16–25 menos 1–12) de cada jugador: descriptivo
    out.survey.extra.E2_change = [];
    for (let v = 1; v <= 7; v++) {
      const ids = D.parts.filter((p) => ans.get(p.id) && ans.get(p.id).E2 && ans.get(p.id).E2.value === String(v));
      const ch = ids.map((p) => { const a = personPhaseMean(p.id, 'F1'); const b = personPhaseMean(p.id, 'F3'); return a != null && b != null ? b - a : null; }).filter((x) => x != null);
      out.survey.extra.E2_change.push({ e2: v, n: ch.length, mean_change: mean(ch) });
    }
    out.survey.extra.E2_points = D.parts.filter((p) => ans.get(p.id) && ans.get(p.id).E2 && !ans.get(p.id).E2.missing).map((p) => {
      const a = personPhaseMean(p.id, 'F1'); const b = personPhaseMean(p.id, 'F3');
      return a != null && b != null ? { treatment: p.treatment, e2: Number(ans.get(p.id).E2.value), change: b - a } : null; }).filter(Boolean);
    // E3: creencia frente a proporción observada de declaraciones completas en la ronda 16 (por sala, entre quienes respondieron)
    out.survey.extra.E3 = TS.map((t) => {
      const rows = D.parts.filter((p) => p.treatment === t && ans.get(p.id) && ans.get(p.id).E3 && !ans.get(p.id).E3.missing);
      const diffs = []; const beliefs = []; const obsv = [];
      for (const p of rows) {
        const r16 = decided.filter((d) => d.room_id === p.room_id && d.round === 16);
        if (!r16.length) continue;
        const prop = r16.filter((d) => d.declared === pById.get(d.participant_id).value_v).length / r16.length;
        const b = Number(ans.get(p.id).E3.value) / 10; beliefs.push(b); obsv.push(prop); diffs.push(b - prop);
      }
      return { treatment: t, n: beliefs.length, belief_mean: mean(beliefs), observed_mean: mean(obsv), diff_mean: mean(diffs) };
    });
  }
  // 10. Inferencia de panel (opcional, con advertencias)
  const prow = decided.map((d) => ({ i: d.participant_id, t: d.round, y: d.compliance, tr: pById.get(d.participant_id).treatment }));
  const m5names = ['T1×(13–25)', 'T3×(13–25)', 'T4×(13–25)'];
  const m6names = ['T1×(13–15)', 'T3×(13–15)', 'T4×(13–15)', 'T1×(16–25)', 'T3×(16–25)', 'T4×(16–25)'];
  const m5 = twoWayFE(prow.map((r) => ({ ...r, x: ['T1', 'T3', 'T4'].map((g) => (r.tr === g && r.t >= 13 ? 1 : 0)) })), m5names);
  const m6 = twoWayFE(prow.map((r) => ({ ...r, x: [...['T1', 'T3', 'T4'].map((g) => (r.tr === g && r.t >= 13 && r.t <= 15 ? 1 : 0)), ...['T1', 'T3', 'T4'].map((g) => (r.tr === g && r.t >= 16 ? 1 : 0))] })), m6names);
  if (out.meta.sizes.T2 === 0) { m5.ok = false; m5.reason = 'Grupo de referencia T2 vacío'; m6.ok = false; m6.reason = m5.reason; }
  out.panel = { model5: m5, model6: m6, notes: [
    'Variable dependiente: cumplimiento individual (0–100) por ronda. Efectos fijos de persona y de ronda; errores agrupados por participante (CR1, gl = participantes − 1). Coeficientes en puntos porcentuales relativos a T2.',
    'Especificación en el espíritu de las ecuaciones 5 y 6 del manuscrito (diferencias entre modalidades tras la introducción): verifique la correspondencia exacta con el texto antes de citarla.',
    'Una sola sesión: inferencia muy limitada. Los jugadores de T3 no son independientes entre sí, porque su probabilidad de auditoría depende del cumplimiento del grupo.',
    'Las 25 decisiones de una persona no son 25 personas independientes.'] };
  return out;
}

module.exports = { analyze, analyzeData, load, TS, TLABEL, mean, median };
