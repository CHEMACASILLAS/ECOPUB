'use strict';
// Precisión monetaria fija: todos los montos se guardan en centésimas de ECU (enteros).
// Tasas en puntos básicos (10000 = 100 %). Redondeo explícito: mitad hacia arriba a la centésima.

function mulBp(cents, bp) {
  // cents * bp / 10000 redondeado a la centésima (mitad hacia arriba, montos no negativos)
  if (cents < 0) throw new Error('monto negativo');
  return Math.floor((cents * bp + 5000) / 10000);
}
function ecuToCents(ecu) { return Math.round(ecu * 100); }
function fmt(cents) {
  const neg = cents < 0; const a = Math.abs(cents);
  const ent = Math.floor(a / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const dec = String(a % 100).padStart(2, '0');
  return (neg ? '−' : '') + ent + ',' + dec;
}
function c2n(cents) { return cents == null ? null : cents / 100; }
module.exports = { mulBp, ecuToCents, fmt, c2n };
