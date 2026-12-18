'use strict';
// Exportación: ZIP con CSV UTF-8 (BOM, separador coma, punto decimal) + configuración + informe.
const { makeZip } = require('./zip');
const { analyze } = require('./stats');
const { buildReport } = require('./report');
const { protocolCard, phaseOf, PHASES } = require('./config');
const survey = require('./survey');

const cell = (v) => { if (v == null) return ''; const s = typeof v === 'number' ? (Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6)) : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (cols, rows) => '\ufeff' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n') + '\r\n';
const e = (c) => (c == null ? null : c / 100);

const DICT = [
  // participante_ronda.csv
  ['participante_ronda', 'sala', 'Código seudónimo de la sala'], ['participante_ronda', 'sala_tipo', 'clase / simulacion / prueba'],
  ['participante_ronda', 'participante', 'Identificador seudónimo aleatorio (sin credenciales)'], ['participante_ronda', 'puesto', 'Número de puesto físico (opcional)'],
  ['participante_ronda', 'modalidad', 'T1–T4'], ['participante_ronda', 'fase', '1–12, 13–15, 16–25'], ['participante_ronda', 'ronda', '1–25'],
  ['participante_ronda', 'estado', 'decidida / ausente (ronda sin respuesta: campos de decisión vacíos) / pendiente'],
  ['participante_ronda', 'inmueble', 'Tipo de inmueble asignado'], ['participante_ronda', 'valor_real', 'Valor verdadero V (ECU)'],
  ['participante_ronda', 'valor_declarado', 'Valor declarado (ECU)'], ['participante_ronda', 'ingreso', 'Ingreso acreditado en la ronda (ECU); vacío si ausente'],
  ['participante_ronda', 'saldo_inicial', 'Saldo al abrir la ronda (ECU)'], ['participante_ronda', 'impuesto_corriente', '0,30 × declarado (ECU)'],
  ['participante_ronda', 'impuesto_correcto', '0,30 × V (ECU)'], ['participante_ronda', 'impuesto_omitido', 'Correcto − corriente (ECU); crea una obligación con origen en esta ronda'],
  ['participante_ronda', 'cumplimiento', '100 × declarado / V'], ['participante_ronda', 'tipo_declaracion', 'completa / parcial / cero'],
  ['participante_ronda', 'amnistia_disponible', '1 si la modalidad ofrece regularización en esta ronda'], ['participante_ronda', 'oportunidades_restantes', 'Rondas de amnistía restantes contando esta'],
  ['participante_ronda', 'descuento_pct', 'Descuento sobre el principal elegible (T4)'], ['participante_ronda', 'deuda_elegible', 'Principal pendiente en la ventana max(1,r−5)…r−1 antes de decidir (ECU)'],
  ['participante_ronda', 'regularizo', '1 Regularizar / 0 Continuar sin regularizar / vacío si no había elección'],
  ['participante_ronda', 'atrasos_pagados_amnistia', 'Principal pagado por amnistía (ECU)'], ['participante_ronda', 'principal_condonado', 'Principal condonado por descuento (ECU, no es salida de dinero)'],
  ['participante_ronda', 'multa_perdonada', 'Multa nocional no aplicada por amnistía (ECU)'], ['participante_ronda', 'probabilidad_auditoria', 'Probabilidad usada en el sorteo (0–1)'],
  ['participante_ronda', 'auditado', '1 si salió sorteada la auditoría'], ['participante_ronda', 'principal_cobrado_auditoria', 'ECU'], ['participante_ronda', 'multa_cobrada', 'ECU efectivamente pagados'],
  ['participante_ronda', 'multa_no_cobrada', 'Multa no cubierta por falta de saldo (ECU)'], ['participante_ronda', 'saldo_final', 'saldo_inicial + ingreso − impuesto − atrasos − multas'],
  ['participante_ronda', 'deuda_pendiente_total', 'Principal pendiente acumulado al cierre de la ronda, dentro y fuera de ventana (ECU)'],
  ['participante_ronda', 'ausente_por', 'docente / automatico (no esperado)'],
  ['movimientos', 'tipo', 'ingreso, impuesto_corriente, amnistia_principal_pagado, amnistia_principal_condonado, amnistia_multa_perdonada, auditoria_principal, auditoria_multa, auditoria_multa_no_cobrada'],
  ['movimientos', 'ronda_cobro', 'Ronda en la que ocurre el movimiento'], ['movimientos', 'ronda_origen', 'Ronda de origen de la deuda'], ['movimientos', 'monto', 'ECU'], ['movimientos', 'efecto_saldo', 'Efecto sobre el saldo (ECU; 0 si no es flujo de dinero)'],
  ['movimientos', 'cuenta_recaudacion', '1 si integra la recaudación'],
  ['obligaciones', 'estado_final', 'cerrada_amnistia / cerrada_auditoria / fuera_de_ventana / pendiente'],
  ['encuesta_larga', 'codigo', 'Código del apéndice A (0 participante, 1 sala, 2–31) o E1–E3 (preguntas adicionales de esta clase)'],
  ['encuesta_larga', 'valor', 'Respuesta original codificada'], ['encuesta_larga', 'faltante', '1 si se omitió'], ['encuesta_larga', 'escala_puntos', 'Número de opciones de la escala'], ['encuesta_larga', 'direccion', 'Sentido de la escala'],
  ['rondas', 't3_*', 'Ventana, tamaño, media y probabilidad de la regla T3'],
  ['conciliacion', 'diferencia_saldo', 'Debe ser 0: saldo final − (inicial + ingresos − salidas)'],
];

function buildExport(db, engine, roomIds) {
  const ph = roomIds.map(() => '?').join(',');
  const rooms = db.prepare(`SELECT * FROM rooms WHERE id IN (${ph})`).all(...roomIds).map((r) => ({ ...r, config: JSON.parse(r.config_json) }));
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const parts = db.prepare(`SELECT * FROM participants WHERE room_id IN (${ph}) ORDER BY room_id, id`).all(...roomIds);
  const pById = new Map(parts.map((p) => [p.id, p]));
  const decs = db.prepare(`SELECT * FROM decisions WHERE room_id IN (${ph}) ORDER BY room_id, participant_id, round`).all(...roomIds);
  const movs = db.prepare(`SELECT * FROM movements WHERE room_id IN (${ph}) ORDER BY id`).all(...roomIds);
  const obs = db.prepare(`SELECT * FROM obligations WHERE room_id IN (${ph}) ORDER BY participant_id, origin_round`).all(...roomIds);
  const rnds = db.prepare(`SELECT * FROM rounds WHERE room_id IN (${ph}) ORDER BY room_id, round`).all(...roomIds);
  const ans = db.prepare(`SELECT * FROM survey_answers WHERE room_id IN (${ph}) ORDER BY participant_id, id`).all(...roomIds);
  const evs = db.prepare(`SELECT * FROM events WHERE room_id IN (${ph}) ORDER BY id`).all(...roomIds);

  // Deuda pendiente total al cierre de cada ronda, desde los movimientos
  const pendingAfter = (pid, round) => {
    const created = obs.filter((o) => o.participant_id === pid && o.origin_round <= round).reduce((s, o) => s + o.principal_c, 0);
    const reduced = movs.filter((m) => m.participant_id === pid && m.round <= round && ['amnistia_principal_pagado', 'amnistia_principal_condonado', 'auditoria_principal'].includes(m.type)).reduce((s, m) => s + m.amount_c, 0);
    return created - reduced;
  };
  const prRows = decs.map((d) => {
    const p = pById.get(d.participant_id); const r = roomById.get(d.room_id); const dec = d.status === 'decidida';
    return { sala: r.code, sala_tipo: r.kind, participante: p.pid, puesto: p.seat, simulado: p.is_bot, modalidad: p.treatment, fase: PHASES[phaseOf(d.round)].label, ronda: d.round, estado: d.status,
      inmueble: p.property_type, valor_real: p.value_v, valor_declarado: dec ? d.declared : null, ingreso: dec ? e(d.income_c) : null, saldo_inicial: e(d.start_balance_c),
      impuesto_corriente: dec ? e(d.current_tax_c) : null, impuesto_correcto: dec ? e(d.correct_tax_c) : null, impuesto_omitido: dec ? e(d.omitted_c) : null,
      cumplimiento: dec ? d.compliance : null, tipo_declaracion: dec ? (d.declared === p.value_v ? 'completa' : d.declared === 0 ? 'cero' : 'parcial') : null,
      amnistia_disponible: d.amnesty_available, oportunidades_restantes: d.amnesty_remaining, descuento_pct: d.discount_bp == null ? null : d.discount_bp / 100,
      deuda_elegible: dec ? e(d.eligible_c) : null, regularizo: dec ? d.regularize : null, atrasos_pagados_amnistia: dec ? e(d.arrears_paid_c) : null, principal_condonado: dec ? e(d.condoned_c) : null,
      multa_perdonada: dec ? e(d.fine_forgiven_c) : null, probabilidad_auditoria: dec ? d.audit_prob : null, auditado: dec ? d.audited : null,
      principal_cobrado_auditoria: dec ? e(d.audit_principal_c) : null, multa_cobrada: dec ? e(d.audit_fine_c) : null, multa_no_cobrada: dec ? e(d.audit_fine_unpaid_c) : null,
      saldo_final: d.status === 'pendiente' ? null : e(d.end_balance_c), deuda_pendiente_total: d.status === 'pendiente' ? null : e(pendingAfter(p.id, d.round)),
      decidido_en: d.decided_at, ausente_por: d.absent_by };
  });
  const REV = new Set(['impuesto_corriente', 'amnistia_principal_pagado', 'auditoria_principal', 'auditoria_multa']);
  const movRows = movs.map((m) => { const p = pById.get(m.participant_id); return { id: m.id, sala: roomById.get(m.room_id).code, participante: p.pid, modalidad: p.treatment, ronda_cobro: m.round, fase: PHASES[phaseOf(m.round)].label, ronda_origen: m.origin_round, obligacion_id: m.obligation_id, tipo: m.type, monto: e(m.amount_c), efecto_saldo: e(m.cash_effect_c), cuenta_recaudacion: REV.has(m.type) ? 1 : 0 }; });
  const obRows = obs.map((o) => {
    const p = pById.get(o.participant_id); const r = roomById.get(o.room_id); const pend = o.principal_c - o.paid_amnesty_c - o.paid_audit_c - o.condoned_c;
    const after = r.config.rounds + 1;
    return { sala: r.code, participante: p.pid, modalidad: p.treatment, obligacion_id: o.id, ronda_origen: o.origin_round, principal: e(o.principal_c), pagado_amnistia: e(o.paid_amnesty_c), cobrado_auditoria: e(o.paid_audit_c), condonado: e(o.condoned_c), pendiente: e(pend),
      estado_final: o.closed_round ? 'cerrada_' + o.close_reason : (o.origin_round < Math.min(after, r.current_round + 1) - r.config.window ? 'fuera_de_ventana' : 'pendiente'), ronda_cierre: o.closed_round };
  });
  const qAll = new Map(); for (const r of rooms) for (const q of survey.questions(r.config)) qAll.set(r.id + ':' + q.code, q);
  const ansRows = ans.map((a) => { const p = pById.get(a.participant_id); const q = qAll.get(a.room_id + ':' + a.code);
    return { sala: roomById.get(a.room_id).code, participante: p.pid, modalidad: p.treatment, codigo: a.code, bloque: q ? q.block : 'identificacion', texto: q ? q.text : a.value_label, valor: a.value, etiqueta: q ? a.value_label : null, faltante: a.missing, otro_texto: a.other_text, escala_puntos: a.scale_points, direccion: a.scale_direction, version: a.survey_version, respondido_en: a.answered_at }; });
  const codes = ['0', '1', ...Array.from({ length: 30 }, (_, i) => String(i + 2)), 'E1', 'E1_otro', 'E2', 'E3'];
  const wide = [...new Set(ans.map((a) => a.participant_id))].map((pid) => { const p = pById.get(pid); const row = { sala: roomById.get(p.room_id).code, participante: p.pid, modalidad: p.treatment, escala_moral_puntos: roomById.get(p.room_id).config.likert_points };
    for (const a of ans.filter((x) => x.participant_id === pid)) { row['q' + a.code] = a.missing ? null : a.value; if (a.other_text) row.qE1_otro = a.other_text; }
    return row; });
  const roundRows = rnds.map((r) => { const t = r.t3_json ? JSON.parse(r.t3_json) : null; return { sala: roomById.get(r.room_id).code, ronda: r.round, abierta: r.opened_at, cerrada: r.closed_at, prob_base: r.base_audit_bp / 10000,
    t3_ventana: t ? `${t.window[0]}-${t.window[1]}` : null, t3_observaciones: t ? t.n_obs : null, t3_personas: t ? t.n_persons : null, t3_cumplimiento_medio: t ? t.mean_compliance : null, t3_probabilidad: t ? t.p : null, t3_respaldo: t ? (t.fallback ? 1 : 0) : null }; });
  const partRows = parts.map((p) => ({ sala: roomById.get(p.room_id).code, participante: p.pid, puesto: p.seat, simulado: p.is_bot, modalidad: p.treatment, inmueble: p.property_type, valor_real: p.value_v, inscrito_en: p.joined_at,
    instrucciones_leidas: p.instructions_ack_at, aviso_mostrado: p.announcement_shown_at, aviso_confirmado: p.announcement_ack_at, cuestionario_completo: p.survey_done_at, no_esperar: p.excluded }));
  // Conciliación
  const conc = parts.filter((p) => p.treatment).map((p) => {
    const r = roomById.get(p.room_id); const ds = decs.filter((d) => d.participant_id === p.id && d.status !== 'pendiente');
    const ms = movs.filter((m) => m.participant_id === p.id);
    const inflow = ms.filter((m) => m.cash_effect_c > 0).reduce((s, m) => s + m.cash_effect_c, 0); const outflow = -ms.filter((m) => m.cash_effect_c < 0).reduce((s, m) => s + m.cash_effect_c, 0);
    const fin = ds.length ? ds[ds.length - 1].end_balance_c : r.config.initial_balance * 100;
    const rev = ms.filter((m) => REV.has(m.type)).reduce((s, m) => s + m.amount_c, 0);
    const revDec = ds.reduce((s, d) => s + (d.current_tax_c || 0) + (d.arrears_paid_c || 0) + (d.audit_principal_c || 0) + (d.audit_fine_c || 0), 0);
    return { sala: r.code, participante: p.pid, modalidad: p.treatment, saldo_inicial: r.config.initial_balance, ingresos: e(inflow), salidas: e(outflow), saldo_final: e(fin), diferencia_saldo: e(fin - (r.config.initial_balance * 100 + inflow - outflow)),
      recaudacion_movimientos: e(rev), recaudacion_decisiones: e(revDec), diferencia_recaudacion: e(rev - revDec) };
  });
  const st = analyze(db, roomIds);
  const sumRows = (arr, conv) => arr.map(conv);
  const cards = rooms.map((r) => ({ ...protocolCard(r.config, r), asignacion: r.assignment_json ? JSON.parse(r.assignment_json) : null }));
  const files = [
    { name: 'participante_ronda.csv', data: csv(Object.keys(prRows[0] || { sala: 0 }), prRows) },
    { name: 'movimientos.csv', data: csv(['id', 'sala', 'participante', 'modalidad', 'ronda_cobro', 'fase', 'ronda_origen', 'obligacion_id', 'tipo', 'monto', 'efecto_saldo', 'cuenta_recaudacion'], movRows) },
    { name: 'obligaciones.csv', data: csv(['sala', 'participante', 'modalidad', 'obligacion_id', 'ronda_origen', 'principal', 'pagado_amnistia', 'cobrado_auditoria', 'condonado', 'pendiente', 'estado_final', 'ronda_cierre'], obRows) },
    { name: 'participantes.csv', data: csv(Object.keys(partRows[0] || { sala: 0 }), partRows) },
    { name: 'encuesta_larga.csv', data: csv(['sala', 'participante', 'modalidad', 'codigo', 'bloque', 'texto', 'valor', 'etiqueta', 'faltante', 'otro_texto', 'escala_puntos', 'direccion', 'version', 'respondido_en'], ansRows) },
    { name: 'encuesta_ancha.csv', data: csv(['sala', 'participante', 'modalidad', 'escala_moral_puntos', ...codes.map((c) => 'q' + c)], wide) },
    { name: 'etiquetas_encuesta.csv', data: csv(['code', 'bloque', 'texto', 'tipo', 'opciones', 'escala_puntos', 'direccion'], rooms.length ? survey.labelsTable(rooms[0].config) : []) },
    { name: 'rondas.csv', data: csv(Object.keys(roundRows[0] || { sala: 0 }), roundRows) },
    { name: 'resumen_por_ronda.csv', data: csv(['round', 'treatment', 'n', 'mean', 'median', 'pct_full', 'pct_partial', 'pct_zero'], st.by_round || []) },
    { name: 'resumen_fases.csv', data: csv(['treatment', 'phase', 'group_size', 'n_persons', 'n_obs', 'mean_of_person_means', 'median_of_person_means', 'available'], st.by_phase || []) },
    { name: 'resumen_comparacion_T2.csv', data: csv(['treatment', 'phase', 'n', 'pre', 'post', 'change', 'ref_n', 'ref_pre', 'ref_post', 'ref_change', 'diff_pp', 'note'], st.did || []) },
    { name: 'resumen_amnistia.csv', data: csv(['treatment', 'assigned', 'regularizers', 'rate_design', 'eligible_once', 'rate_eligible', 'rate_design_text', 'rate_eligible_text'], st.amnesty || []) },
    { name: 'resumen_amnistia_por_ronda.csv', data: csv(['treatment', 'round', 'n_decisions', 'n_with_eligible', 'n_regularized', 'paid', 'condoned_principal', 'fines_forgiven'], sumRows(st.amnesty_by_round || [], (r) => ({ ...r, paid: e(r.paid_c), condoned_principal: e(r.condoned_principal_c), fines_forgiven: e(r.fines_forgiven_c) }))) },
    { name: 'resumen_recaudacion.csv', data: csv(['treatment', 'phase', 'current', 'amnesty', 'audit', 'fines', 'total', 'per_person', 'person_rounds', 'per_person_round', 'forgiven_principal', 'forgiven_fines'], sumRows(st.revenue || [], (r) => ({ treatment: r.treatment, phase: r.phase, current: e(r.current_c), amnesty: e(r.amnesty_c), audit: e(r.audit_c), fines: e(r.fines_c), total: e(r.total_c), per_person: e(r.per_person_c), person_rounds: r.person_rounds, per_person_round: e(r.per_person_round_c), forgiven_principal: e(r.forgiven_principal_c), forgiven_fines: e(r.forgiven_fines_c) }))) },
    { name: 'resumen_auditoria.csv', data: csv(['treatment', 'phase', 'n', 'expected', 'audits', 'effective'], st.audit || []) },
    { name: 'resumen_ahorro_final.csv', data: csv(['treatment', 'n', 'mean', 'median'], sumRows(st.final_savings || [], (r) => ({ treatment: r.treatment, n: r.n, mean: e(r.mean_c), median: e(r.median_c) }))) },
    { name: 'conciliacion.csv', data: csv(Object.keys(conc[0] || { sala: 0 }), conc) },
    { name: 'eventos.csv', data: csv(['id', 'sala', 'participante', 'tipo', 'datos', 'momento'], evs.map((v) => ({ id: v.id, sala: roomById.get(v.room_id) ? roomById.get(v.room_id).code : null, participante: v.participant_id ? (pById.get(v.participant_id) || {}).pid : null, tipo: v.type, datos: v.data, momento: v.at }))) },
    { name: 'diccionario_variables.csv', data: csv(['archivo', 'variable', 'descripcion'], DICT.map(([a, b, c]) => ({ archivo: a, variable: b, descripcion: c }))) },
    { name: 'configuracion.json', data: JSON.stringify({ exportado: new Date().toISOString(), salas: cards }, null, 2) },
    { name: 'protocolo.csv', data: csv(['sala', 'seccion', 'elemento', 'detalle'], cards.flatMap((c) => [...c.parametros_reproducidos.map(([a, b]) => ({ sala: c.sala.codigo, seccion: 'regla reproducida', elemento: a, detalle: b })), ...c.decisiones_de_implementacion.map(([a, b]) => ({ sala: c.sala.codigo, seccion: 'decision de implementacion', elemento: a, detalle: b }))])) },
    { name: 'informe.html', data: buildReport(st, cards) },
    { name: 'LEEME.txt', data: 'Exportación de «Decisiones en Sorprendente».\r\nCSV en UTF-8 con BOM, separador coma y punto decimal. En Excel: Datos > Obtener datos > Desde texto/CSV (origen 65001 UTF-8, delimitador coma). En R: read.csv("archivo.csv", fileEncoding = "UTF-8-BOM").\r\nMontos en ECU con dos decimales. Las rondas sin respuesta figuran con estado «ausente» y campos de decisión vacíos.\r\nNo contiene credenciales de reconexión.\r\nRecaudación = suma de movimientos con cuenta_recaudacion = 1; conciliacion.csv verifica saldos y recaudación.\r\n' },
  ];
  return makeZip(files);
}
module.exports = { buildExport, csv };
