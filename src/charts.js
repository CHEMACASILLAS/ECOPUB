'use strict';
// Gráficos SVG generados en el servidor a partir de las estadísticas (los mismos para panel, proyección e informe).
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (x, d = 1) => (x == null || Number.isNaN(x) ? '—' : x.toLocaleString('es-BO', { minimumFractionDigits: d, maximumFractionDigits: d }));
// Paleta categórica validada (ranuras 1–4 para T1–T4; 5–8 para componentes de recaudación)
const TCOLOR = { T1: 'var(--s1)', T2: 'var(--s2)', T3: 'var(--s3)', T4: 'var(--s4)' };
const MARK = {
  T1: (x, y) => `<circle cx="${x}" cy="${y}" r="4.5"/>`,
  T2: (x, y) => `<rect x="${x - 4}" y="${y - 4}" width="8" height="8" rx="1"/>`,
  T3: (x, y) => `<path d="M${x} ${y - 5}L${x + 5} ${y + 4}L${x - 5} ${y + 4}Z"/>`,
  T4: (x, y) => `<path d="M${x} ${y - 5.5}L${x + 5.5} ${y}L${x} ${y + 5.5}L${x - 5.5} ${y}Z"/>`,
};

function complianceChart(stats, opts = {}) {
  const W = opts.width || 860; const H = opts.height || 380; const m = { l: 52, r: 150, t: 34, b: 44 };
  const R = 25; const x = (r) => m.l + (r - 1) * (W - m.l - m.r) / (R - 1); const y = (v) => m.t + (100 - v) * (H - m.t - m.b) / 100;
  const parts = [];
  parts.push(`<rect x="${x(12.5)}" y="${m.t}" width="${x(15.5) - x(12.5)}" height="${H - m.t - m.b}" fill="var(--band)"/>`);
  for (const v of [0, 25, 50, 75, 100]) parts.push(`<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end" class="ax">${v}</text>`);
  for (let r = 1; r <= R; r++) if (r === 1 || r % 3 === 0 || r === 25 || r === 13 || r === 16) parts.push(`<text x="${x(r)}" y="${H - m.b + 18}" text-anchor="middle" class="ax">${r}</text>`);
  parts.push(`<line x1="${x(12)}" x2="${x(12)}" y1="${m.t - 4}" y2="${H - m.b}" stroke="var(--ink2)" stroke-dasharray="4 3"/><text x="${x(12) - 4}" y="${m.t - 10}" text-anchor="end" class="ann">Anuncio (12)</text>`);
  parts.push(`<text x="${(x(12.5) + x(15.5)) / 2}" y="${m.t - 10}" text-anchor="middle" class="ann">13–15</text>`);
  parts.push(`<line x1="${x(16)}" x2="${x(16)}" y1="${m.t - 4}" y2="${H - m.b}" stroke="var(--ink2)" stroke-dasharray="1 3"/><text x="${x(16) + 4}" y="${m.t - 10}" class="ann">Período posterior (16)</text>`);
  parts.push(`<text x="${m.l}" y="${H - 6}" class="ax">Ronda</text><text x="12" y="${m.t + (H - m.t - m.b) / 2}" class="ax" transform="rotate(-90 12 ${m.t + (H - m.t - m.b) / 2})" text-anchor="middle">Cumplimiento medio (%)</text>`);
  const ends = [];
  for (const t of ['T1', 'T2', 'T3', 'T4']) {
    const pts = stats.by_round.filter((d) => d.treatment === t && d.mean != null);
    if (!pts.length) continue;
    // Línea discontinua donde falta una ronda
    let path = ''; let prev = null;
    for (const p of pts) { path += (prev && p.round === prev + 1 ? 'L' : 'M') + x(p.round).toFixed(1) + ' ' + y(p.mean).toFixed(1); prev = p.round; }
    parts.push(`<path d="${path}" fill="none" stroke="${TCOLOR[t]}" stroke-width="2"/>`);
    parts.push(`<g fill="${TCOLOR[t]}" stroke="var(--surface)" stroke-width="1.5">` + pts.map((p) => `<g class="pt">${MARK[t](x(p.round), y(p.mean))}<circle cx="${x(p.round)}" cy="${y(p.mean)}" r="10" fill="transparent" stroke="none"/><title>${t} · ronda ${p.round}: media ${num(p.mean)} % · mediana ${num(p.median)} % · completas ${num(p.pct_full, 0)} % · parciales ${num(p.pct_partial, 0)} % · cero ${num(p.pct_zero, 0)} % (n = ${p.n})</title></g>`).join('') + '</g>');
    const last = pts[pts.length - 1]; ends.push({ t, y: y(last.mean), x: x(last.round) });
  }
  // T1: marca la única ronda de amnistía
  const t1 = stats.by_round.find((d) => d.treatment === 'T1' && d.round === 13 && d.mean != null);
  if (t1) parts.push(`<circle cx="${x(13)}" cy="${y(t1.mean)}" r="9" fill="none" stroke="${TCOLOR.T1}" stroke-width="1.5"/>`);
  ends.sort((a, b) => a.y - b.y); for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 16) ends[i].y = ends[i - 1].y + 16;
  for (const e of ends) parts.push(`<g fill="${TCOLOR[e.t]}" stroke="var(--surface)">${MARK[e.t](e.x + 16, e.y)}</g><text x="${e.x + 26}" y="${e.y + 4}" class="lbl">${e.t}</text>`);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Cumplimiento medio por ronda y modalidad">${parts.join('')}</svg>
  <p class="cap">Franja: ventana común de amnistía 13–15. T1 solo ofrece amnistía en la ronda 13 (círculo). Pase el cursor sobre los puntos para ver media, mediana y tipo de declaración.</p>`;
}

const COMP = [['current_c', 'Impuesto corriente', 'var(--s5)'], ['amnesty_c', 'Atrasos por amnistía', 'var(--s6)'], ['audit_c', 'Atrasos por auditoría', 'var(--s7)'], ['fines_c', 'Multas cobradas', 'var(--s8)']];
function revenueChart(stats, opts = {}) {
  const rows = stats.revenue.filter((r) => r.phase_key !== 'F23');
  const W = opts.width || 860; const H = opts.height || 340; const m = { l: 60, r: 20, t: 40, b: 56 };
  const val = (r, k) => (r.person_rounds ? r[k] / r.person_rounds / 100 : 0);
  const max = Math.max(1, ...rows.map((r) => COMP.reduce((s, [k]) => s + val(r, k), 0)));
  const nice = Math.pow(10, Math.floor(Math.log10(max))); const top = Math.ceil(max / nice) * nice;
  const y = (v) => m.t + (top - v) * (H - m.t - m.b) / top;
  const phases = ['1–12', '13–15', '16–25']; const gw = (W - m.l - m.r) / phases.length; const bw = Math.min(34, gw / 6);
  const parts = [];
  for (let i = 0; i <= 4; i++) { const v = top * i / 4; parts.push(`<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end" class="ax">${num(v, 0)}</text>`); }
  phases.forEach((ph, gi) => {
    parts.push(`<text x="${m.l + gw * gi + gw / 2}" y="${H - 14}" text-anchor="middle" class="ax">Rondas ${ph}</text>`);
    ['T1', 'T2', 'T3', 'T4'].forEach((t, ti) => {
      const r = rows.find((z) => z.treatment === t && z.phase === ph); if (!r) return;
      const bx = m.l + gw * gi + gw / 2 - 2 * (bw + 6) + ti * (bw + 6) + 3; let acc = 0;
      COMP.forEach(([k, label, color]) => {
        const v = val(r, k); if (v <= 0) return;
        const y0 = y(acc); const y1 = y(acc + v); acc += v;
        parts.push(`<rect x="${bx}" y="${y1}" width="${bw}" height="${Math.max(0, y0 - y1 - 2)}" fill="${color}"><title>${t} · ${ph} · ${label}: ${num(v, 2)} ECU por persona-ronda</title></rect>`);
      });
      parts.push(`<text x="${bx + bw / 2}" y="${H - m.b + 14}" text-anchor="middle" class="ax">${t}</text>`);
    });
  });
  const legend = COMP.map(([, label, color], i) => `<rect x="${m.l + i * 190}" y="10" width="12" height="12" rx="2" fill="${color}"/><text x="${m.l + i * 190 + 18}" y="20" class="ax">${label}</text>`).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Recaudación por modalidad y fase">${legend}${parts.join('')}</svg>
  <p class="cap">ECU recaudados por persona y por ronda observada (las fases tienen distinta duración). El monto perdonado se informa aparte en la tabla.</p>`;
}

const CHART_CSS = `
.viz{--surface:#fff;--ink:#191919;--ink2:#666;--grid:#e6e6e6;--band:#f2f0ea;--s1:#257de0;--s2:#f47230;--s3:#00b894;--s4:#f2a600;--s5:#ee7fac;--s6:#008a17;--s7:#6a4ce2;--s8:#ec4647}
@media (prefers-color-scheme: dark){.viz{--surface:#191919;--ink:#efefef;--ink2:#9c9c9c;--grid:#333;--band:#262420;--s1:#338ced;--s2:#e76624;--s3:#00a888;--s4:#d28e05;--s5:#e24d8b;--s6:#0aac23;--s7:#9887ef;--s8:#eb6263}}
.chart{width:100%;height:auto;max-width:900px;background:var(--surface)}
.chart .ax{font-size:12px;fill:var(--ink2)} .chart .ann{font-size:11.5px;fill:var(--ink2)} .chart .lbl{font-size:13px;fill:var(--ink);font-weight:600}
.chart .pt:hover circle,.chart .pt:hover rect,.chart .pt:hover path{stroke:var(--ink)}
.cap{font-size:13px;color:var(--ink2);margin:.2em 0 1em}`;

module.exports = { complianceChart, revenueChart, CHART_CSS, esc, num };
