'use strict';
// Informe legible (HTML imprimible). Se usa también como vista de resultados del panel y de proyección.
const { complianceChart, revenueChart, CHART_CSS, esc, num } = require('./charts');
const { TLABEL } = require('./stats');
const { fmt } = require('./money');
const survey = require('./survey');

const ecu = (c) => (c == null ? '—' : fmt(Math.round(c)));
const pctv = (x, d = 1) => (x == null ? '—' : num(x, d) + ' %');
const pp = (x) => (x == null ? '—' : (x > 0 ? '+' : x < 0 ? '−' : '') + num(Math.abs(x), 1) + ' p.p.');
const table = (head, rows, cls = '') => `<div class="tw"><table class="${cls}"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

const CSS = `
body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;margin:0;color:#191919;background:#fff;line-height:1.45}
.rep{max-width:1000px;margin:0 auto;padding:24px}
h1{font-size:26px;margin:.2em 0} h2{font-size:20px;margin:1.6em 0 .4em;border-bottom:1px solid #ddd;padding-bottom:4px} h3{font-size:16px;margin:1.2em 0 .3em}
.meta{display:flex;flex-wrap:wrap;gap:10px;margin:12px 0}.meta div{background:#f5f5f2;border-radius:8px;padding:8px 12px}.meta b{display:block;font-size:22px}
.tw{overflow-x:auto} table{border-collapse:collapse;font-size:13.5px;margin:.4em 0 1em;min-width:50%} th,td{border-bottom:1px solid #e3e3e3;padding:5px 8px;text-align:right;vertical-align:top} th{background:#f7f7f5;font-weight:600} td:first-child,th:first-child{text-align:left} td:nth-child(2){white-space:nowrap}
.note{background:#fff8e6;border-left:4px solid #f2a600;padding:8px 12px;margin:10px 0;font-size:14px} .muted{color:#666;font-size:13px}
.proj .rep{max-width:1400px} .proj body{font-size:20px} .proj table{font-size:18px} .proj h2{font-size:28px}
@media print{.noprint{display:none} h2{break-after:avoid} .chart{max-width:100%}}
@media (prefers-color-scheme: dark){body{background:#191919;color:#efefef} th{background:#262626} th,td{border-color:#333} .meta div{background:#262626} .note{background:#2b2615}}
${CHART_CSS}`;

function protocolSection(card) {
  return `<h2>Versión del protocolo</h2><p><b>${esc(card.aplicacion)}</b> · protocolo <code>${esc(card.protocolo)}</code></p>
  <p class="muted">${esc(card.fuente)}</p><div class="note">${esc(card.advertencia)}</div>
  <h3>Reglas reproducidas</h3>${table(['Elemento', 'Regla'], card.parametros_reproducidos.map(([a, b]) => [esc(a), `<span style="text-align:left;display:block">${esc(b)}</span>`]))}
  <h3>Decisiones de implementación y supuestos de aula</h3>${table(['Tema', 'Decisión'], card.decisiones_de_implementacion.map(([a, b]) => [esc(a), `<span style="text-align:left;display:block">${esc(b)}</span>`]))}`;
}

function buildReport(st, cards, opts = {}) {
  const T = ['T1', 'T2', 'T3', 'T4'];
  const m = st.meta;
  const title = opts.title || 'Informe de resultados';
  const s = [];
  s.push(`<h1>${esc(title)}</h1><p class="muted">Salas: ${st.rooms.map((r) => `${esc(r.code)} (${esc(r.name)}, ${esc(r.kind)})`).join(', ')} · generado ${esc(new Date(st.generated_at).toLocaleString('es-BO'))}</p>`);
  s.push(`<div class="meta"><div><b>${m.n_participants_observed}</b>personas con observaciones</div><div><b>${m.n_rooms}</b>sala(s)</div><div><b>${m.n_rounds_with_obs}</b>rondas con observaciones</div><div><b>${m.n_obs}</b>decisiones persona-ronda</div><div><b>${m.n_absent}</b>rondas ausentes</div>${T.map((t) => `<div><b>${m.sizes[t]}</b>${t}</div>`).join('')}</div>`);
  for (const w of st.warnings) s.push(`<div class="note">${esc(w)}</div>`);
  if (m.empty_groups && m.empty_groups.length) s.push(`<div class="note">Grupos vacíos: ${m.empty_groups.join(', ')}. Las comparaciones que los involucran no están disponibles.</div>`);
  s.push('<div class="note">Los cuatro grupos reciben alguna amnistía: las comparaciones con T2 estiman diferencias entre modalidades, no el efecto de tener o no amnistía. Con una sola clase, priorice la lectura descriptiva; las 25 decisiones de una persona no son 25 personas independientes.</div>');
  if (!st.by_round) return wrap(title, s.join(''), opts);

  s.push('<h2>1. Cumplimiento por ronda</h2><p class="muted">Cumplimiento individual = 100 × declarado / valor real. Los atrasos y las multas no cambian el cumplimiento de la declaración original.</p>');
  s.push(complianceChart(st));
  s.push('<details><summary>Tabla por ronda</summary>' + table(['Ronda', 'Modalidad', 'n', 'Media', 'Mediana', 'Completas', 'Parciales', 'Cero'],
    st.by_round.filter((r) => r.n > 0).map((r) => [r.round, r.treatment, r.n, pctv(r.mean), pctv(r.median), pctv(r.pct_full, 0), pctv(r.pct_partial, 0), pctv(r.pct_zero, 0)])) + '</details>');

  s.push('<h2>2. Cumplimiento por fase</h2><p class="muted">Se promedia primero por persona y luego por modalidad.</p>');
  s.push(table(['Modalidad', 'Fase', 'Tamaño del grupo', 'Personas observadas', 'Obs.', 'Media', 'Mediana', 'Decisiones disponibles'],
    st.by_phase.map((r) => [esc(TLABEL[r.treatment]), r.phase, r.group_size, r.n_persons, r.n_obs, pctv(r.mean_of_person_means), pctv(r.median_of_person_means), `<span style="text-align:left;display:block">${esc(r.available)}</span>`])));

  s.push('<h2>3. Comparación con T2 (diferencia de cambios)</h2><p class="muted">Para cada grupo: cambio del cumplimiento medio respecto a 1–12, menos el cambio de T2, en puntos porcentuales. Solo participantes observados antes y en la fase analizada. Ejemplo: T1 pasa de 70 % a 76 % y T2 de 72 % a 74 % → +4 p.p.</p>');
  s.push(table(['Modalidad', 'Fase', 'n', '1–12', 'Fase', 'Cambio', 'n T2', 'Cambio T2', 'Diferencia'],
    st.did.map((r) => [r.treatment, r.phase, r.n, pctv(r.pre), pctv(r.post), pp(r.change), r.ref_n, pp(r.ref_change), r.note ? esc(r.note) : `<b>${pp(r.diff_pp)}</b>`])));

  s.push('<h2>4. Uso de la amnistía</h2>');
  s.push(table(['Modalidad', 'Regularizaron', 'Asignados', 'Tasa (diseño)', 'Con deuda elegible alguna vez', 'Tasa entre elegibles'],
    st.amnesty.map((r) => [esc(TLABEL[r.treatment]), r.regularizers, r.assigned, r.rate_design_text || pctv(r.rate_design), r.eligible_once, r.rate_eligible_text || pctv(r.rate_eligible)])));
  s.push('<h3>Regularizaciones por ronda</h3>' + table(['Modalidad', 'Ronda', 'Decisiones', 'Con deuda elegible', 'Regularizaron', 'Monto pagado (ECU)', 'Principal condonado (ECU)', 'Multas perdonadas (ECU)'],
    st.amnesty_by_round.map((r) => [r.treatment, r.round, r.n_decisions, r.n_with_eligible, r.n_regularized, ecu(r.paid_c), ecu(r.condoned_principal_c), ecu(r.fines_forgiven_c)])));

  s.push('<h2>5. Recaudación</h2><p class="muted">Recaudación = impuesto corriente + atrasos por amnistía + atrasos por auditoría + multas cobradas (desde el libro de movimientos).</p>');
  s.push(revenueChart(st));
  s.push(table(['Modalidad', 'Fase', 'Impuesto corriente', 'Atrasos amnistía', 'Atrasos auditoría', 'Multas', 'Total', 'Por persona', 'Por persona-ronda', 'Principal condonado', 'Multas perdonadas'],
    st.revenue.map((r) => [r.treatment, r.phase, ecu(r.current_c), ecu(r.amnesty_c), ecu(r.audit_c), ecu(r.fines_c), `<b>${ecu(r.total_c)}</b>`, ecu(r.per_person_c), ecu(r.per_person_round_c), ecu(r.forgiven_principal_c), ecu(r.forgiven_fines_c)])));
  s.push('<p class="muted">Montos en ECU. Lo perdonado (principal condonado por descuento T4 y multas que no se aplicaron por amnistía) no es recaudación ni salida de dinero.</p>');

  s.push('<h2>6. Auditoría: probabilidad prevista y frecuencia efectiva</h2>');
  s.push(table(['Modalidad', 'Fase', 'Decisiones', 'Probabilidad prevista media', 'Auditorías', 'Frecuencia efectiva'],
    st.audit.map((r) => [r.treatment, r.phase, r.n, pctv(r.expected == null ? null : 100 * r.expected, 2), r.audits, pctv(r.effective == null ? null : 100 * r.effective, 2)])));
  if (st.t3_rounds.length) s.push('<h3>Registro de la regla T3</h3>' + table(['Sala', 'Ronda', 'Ventana', 'Observaciones', 'Personas', 'Cumplimiento medio', 'p usada', 'Respaldo 5 %'],
    st.t3_rounds.map((r) => [esc((st.rooms.find((x) => x.id === r.room_id) || {}).code), r.round, `${r.window[0]}–${r.window[1]}`, r.n_obs, r.n_persons, r.mean_compliance == null ? '—' : pctv(100 * r.mean_compliance, 2), pctv(100 * r.p, 2), r.fallback ? 'sí (sin datos válidos)' : 'no'])));

  s.push('<h2>7. Ahorro final</h2>');
  const bsRate = cards[0] ? cards[0].configuracion.ecu_per_bs : 120;
  s.push(table(['Modalidad', 'n', 'Media (ECU)', 'Mediana (ECU)', `Media (Bs ref., ${bsRate} ECU = Bs 1)`], st.final_savings.map((r) => [r.treatment, r.n, ecu(r.mean_c), ecu(r.median_c), r.mean_c == null ? '—' : num(r.mean_c / 100 / bsRate, 2)])));

  s.push(`<h2>8. Cumplimiento previo alto y bajo</h2><p class="muted">Promedio de cada jugador en 1–12; corte en la mediana de esos promedios en la muestra (${pctv(st.prior.median)}). Alto: ${st.prior.counts.alto} · Bajo: ${st.prior.counts.bajo} · Empates con la mediana (categoría separada): ${st.prior.counts.empate}. Los empates se conservan en todos los resultados generales.</p>`);
  s.push(table(['Modalidad', 'Categoría', 'n', '1–12', '13–15', '16–25'], st.prior.rows.filter((r) => r.n > 0).map((r) => [r.treatment, r.category, r.n, pctv(r.F1), pctv(r.F2), pctv(r.F3)])));

  s.push(`<h2>9. Cuestionario</h2><p class="muted">${st.survey.n_respondents} personas respondieron. Respuestas omitidas se registran como faltantes y no se cuentan.</p>`);
  const B = { 11: 'Auditoría futura en Sorprendente', 12: 'Nuevo perdón de multas', 13: 'Descubrir propiedad oculta (Bolivia)', 14: 'Sancionar evasión (Bolivia)' };
  s.push('<h3>Creencias (0–100 %)</h3>' + table(['Pregunta', ...T], ['11', '12', '13', '14'].map((c) => [`${c}. ${B[c]}`, ...T.map((t) => { const r = st.survey.beliefs.find((x) => x.code === c && x.treatment === t); return r.n ? `${pctv(r.mean, 0)} <span class="muted">(n=${r.n})</span>` : '—'; })])));
  if (st.survey.moral.length) {
    const pts = st.survey.moral[0].scale_points;
    s.push(`<h3>Moral tributaria (media, escala 1 = Totalmente de acuerdo … ${pts} = Totalmente en desacuerdo)</h3>` + table(['Ítem', ...T], Array.from({ length: 17 }, (_, i) => String(15 + i)).map((c) => [c, ...T.map((t) => { const r = st.survey.moral.find((x) => x.code === c && x.treatment === t); return r && r.n ? `${num(r.mean, 2)} <span class="muted">(${r.n})</span>` : '—'; })])));
  }
  const ex = st.survey.extra;
  if (ex.E1) {
    const q = survey.questions({ likert_points: 7, extra_questions: true, allow_skip_personal: true });
    const e1 = q.find((x) => x.code === 'E1'); const e2 = q.find((x) => x.code === 'E2');
    s.push('<h3>Preguntas adicionales de esta clase</h3><p class="muted">E1. ' + esc(e1.text) + '</p>' + table(['Opción', ...T], e1.options.map((o) => [esc(o.label), ...T.map((t) => ex.E1.find((x) => x.treatment === t).counts[o.value])])));
    s.push('<p class="muted">E2. ' + esc(e2.text) + '</p>' + table(['Opción', ...T, 'Cambio medio 16–25 vs 1–12 (todas las modalidades)'], e2.options.map((o, i) => [esc(o.label), ...T.map((t) => ex.E2.find((x) => x.treatment === t).counts[o.value]), ex.E2_change[i].n ? `${pp(ex.E2_change[i].mean_change)} (n=${ex.E2_change[i].n})` : '—'])));
    s.push('<p class="muted">Relación descriptiva entre E2 y el cambio posterior de cada jugador; no es un efecto causal.</p>');
    s.push('<p class="muted">E3. Creencia sobre cuántos de cada 10 declararon el valor completo en la ronda 16, frente a la proporción observada entre quienes respondieron esa ronda en su sala (percepción retrospectiva).</p>' + table(['Modalidad', 'n', 'Creencia media', 'Observado medio', 'Diferencia'], ex.E3.map((r) => [r.treatment, r.n, r.belief_mean == null ? '—' : pctv(100 * r.belief_mean, 0), r.observed_mean == null ? '—' : pctv(100 * r.observed_mean, 0), r.diff_mean == null ? '—' : pp(100 * r.diff_mean)])));
  }

  s.push('<h2>10. Inferencia de panel (opcional)</h2>');
  for (const [k, lab] of [['model5', 'Modelo A: modalidad × período 13–25'], ['model6', 'Modelo B: modalidad × fase (13–15 y 16–25)']]) {
    const mdl = st.panel[k];
    s.push(`<h3>${lab}</h3>`);
    if (!mdl.ok) { s.push(`<p>No estimable: ${esc(mdl.reason)}. Se conserva la tabla descriptiva.</p>`); continue; }
    s.push(`<p class="muted">${mdl.n_obs} observaciones, ${mdl.n_clusters} participantes (grupos).</p>` + table(['Coeficiente', 'Estimación (p.p.)', 'Error estándar', 'IC 95 %', 'p'], mdl.coefs.map((c) => [esc(c.name), num(c.b, 2), num(c.se, 2), `[${num(c.ci[0], 2)}; ${num(c.ci[1], 2)}]`, c.p == null ? '—' : num(c.p, 3)])));
  }
  s.push('<ul class="muted">' + st.panel.notes.map((n) => `<li>${esc(n)}</li>`).join('') + '</ul>');

  if (!opts.noProtocol) for (const c of cards) s.push(protocolSection(c));
  s.push('<h2>Qué se reprodujo y qué se supuso</h2><p>Se reprodujeron la estructura de rondas ocultas, el impuesto del 30 %, la auditoría base del 5 %, la multa del 100 %, el anuncio en la ronda 12 y las cuatro modalidades de amnistía (T1–T4), incluida la regla de auditoría variable de T3. Son supuestos de aula: la función de ingreso, la perturbación, la interpretación de las bandas como valor del inmueble, la convención de la ventana de deuda, la regularización de todo el principal elegible, el tratamiento de ausencias y, por defecto, los incentivos simbólicos. La aplicación se ejecuta con el tamaño de la clase (el estudio reunió a 338 participantes con pagos reales).</p>');
  return wrap(title, s.join(''), opts);
}

function wrap(title, body, opts) {
  return `<!DOCTYPE html><html lang="es" class="${opts.projection ? 'proj' : ''}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>${CSS}</style></head><body class="viz"><div class="rep">${opts.toolbar || ''}${body}</div></body></html>`;
}

// Resumen anónimo para estudiantes (solo tras el cuestionario y si el docente lo publica)
function studentSummary(st) {
  const s = [];
  s.push(`<p class="muted">${st.meta.n_participants_observed} personas · resultados agregados por modalidad, sin identificar a nadie.</p>`);
  s.push(`<p>En esta sala hubo cuatro modalidades de aviso (T1: regularización solo en la ronda 13; T2: rondas 13–15; T3: rondas 13–15 y luego auditoría según el cumplimiento del grupo; T4: rondas 13–15 con descuento por pronto pago).</p>`);
  s.push(complianceChart(st, { width: 760, height: 340 }));
  s.push(table(['Modalidad', 'Fase', 'Personas', 'Cumplimiento medio'], st.by_phase.map((r) => [r.treatment, r.phase, r.n_persons, pctv(r.mean_of_person_means)])));
  return `<style>${CHART_CSS} table{border-collapse:collapse;font-size:14px} td,th{padding:4px 8px;border-bottom:1px solid #ddd;text-align:right} td:first-child{text-align:left}.cap,.muted{font-size:13px;color:#666}</style><div class="viz">${s.join('')}</div>`;
}

module.exports = { buildReport, studentSummary, protocolSection };
