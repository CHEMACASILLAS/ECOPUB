'use strict';
// Regresión de panel con efectos fijos de persona y ronda y errores agrupados por participante (CR1).

function lgamma(x) {
  const g = 7; const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
  x -= 1; let a = c[0]; const t = x + g + 0.5;
  for (let i = 1; i < g + 2; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}
function betacf(a, b, x) {
  const MAXIT = 300; const EPS = 3e-14; const FPMIN = 1e-300;
  let qab = a + b; let qap = a + 1; let qam = a - 1; let c = 1; let d = 1 - qab * x / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN; d = 1 / d; let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d;
    const del = d * c; h *= del; if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}
function ibeta(x, a, b) {
  if (x <= 0) return 0; if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
}
function tcdf(t, df) { const x = df / (df + t * t); const p = 0.5 * ibeta(x, df / 2, 0.5); return t > 0 ? 1 - p : p; }
function tquant(p, df) { let lo = -1e3; let hi = 1e3; for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (tcdf(m, df) < p) lo = m; else hi = m; } return (lo + hi) / 2; }

function invert(A) {
  const n = A.length; const M = A.map((r, i) => [...r, ...A.map((_, j) => (i === j ? 1 : 0))]);
  const scale = Math.max(...A.map((r, i) => Math.abs(r[i])), 1e-300);
  for (let c = 0; c < n; c++) {
    let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-9 * scale) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    const v = M[c][c]; for (let j = 0; j < 2 * n; j++) M[c][j] /= v;
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c]; if (f) for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[c][j]; }
  }
  return M.map((r) => r.slice(n));
}

// rows: [{i, t, y, x: [..]}]; names: nombres de regresores
function twoWayFE(rows, names) {
  const K = names.length; const N = rows.length;
  const persons = [...new Set(rows.map((r) => r.i))]; const G = persons.length;
  if (N === 0) return { ok: false, reason: 'Sin observaciones' };
  if (G < 2) return { ok: false, reason: 'Se necesitan al menos dos participantes para agrupar errores' };
  const cols = [rows.map((r) => r.y), ...names.map((_, k) => rows.map((r) => r.x[k]))];
  const idxI = rows.map((r) => r.i); const idxT = rows.map((r) => r.t);
  for (const v of cols) {
    for (let it = 0; it < 5000; it++) {
      let maxd = 0;
      for (const idx of [idxI, idxT]) {
        const s = new Map(); const c = new Map();
        idx.forEach((g, n) => { s.set(g, (s.get(g) || 0) + v[n]); c.set(g, (c.get(g) || 0) + 1); });
        idx.forEach((g, n) => { const m = s.get(g) / c.get(g); v[n] -= m; maxd = Math.max(maxd, Math.abs(m)); });
      }
      if (maxd < 1e-11) break;
    }
  }
  const y = cols[0]; const X = cols.slice(1);
  const XtX = names.map((_, a) => names.map((__, b) => X[a].reduce((s, v, n) => s + v * X[b][n], 0)));
  const Xty = names.map((_, a) => X[a].reduce((s, v, n) => s + v * y[n], 0));
  const inv = invert(XtX);
  if (!inv) return { ok: false, reason: 'Matriz singular: algún contraste no está identificado (p. ej., grupo de referencia T2 o un tratamiento vacío, o sin variación en la fase)' };
  const beta = inv.map((r) => r.reduce((s, v, j) => s + v * Xty[j], 0));
  const u = y.map((v, n) => v - names.reduce((s, _, k) => s + beta[k] * X[k][n], 0));
  const meat = names.map(() => names.map(() => 0));
  const sc = new Map();
  rows.forEach((r, n) => { const a = sc.get(r.i) || new Array(K).fill(0); for (let k = 0; k < K; k++) a[k] += X[k][n] * u[n]; sc.set(r.i, a); });
  for (const a of sc.values()) for (let p = 0; p < K; p++) for (let q = 0; q < K; q++) meat[p][q] += a[p] * a[q];
  const c = (G / (G - 1)) * ((N - 1) / Math.max(1, N - K));
  const V = names.map(() => names.map(() => 0)); // V = c · inv · meat · inv
  for (let a = 0; a < K; a++) for (let b = 0; b < K; b++) { let s = 0; for (let p = 0; p < K; p++) for (let q = 0; q < K; q++) s += inv[a][p] * meat[p][q] * inv[q][b]; V[a][b] = c * s; }
  const df = G - 1; const tq = tquant(0.975, df);
  const coefs = names.map((nm, k) => {
    const se = Math.sqrt(Math.max(0, V[k][k])); const t = se > 0 ? beta[k] / se : null;
    return { name: nm, b: beta[k], se, t, p: t == null ? null : 2 * (1 - tcdf(Math.abs(t), df)), ci: [beta[k] - tq * se, beta[k] + tq * se] };
  });
  return { ok: true, n_obs: N, n_clusters: G, df, coefs };
}

module.exports = { twoWayFE, tcdf, tquant };
