'use strict';
// Textos que solo el servidor entrega, y solo a quien le corresponde y cuando le corresponde.
const { t4Discounts } = require('./config');
const pct = (bp) => (bp / 100).toLocaleString('es-BO', { maximumFractionDigits: 2 }) + ' %';

function instructions(cfg) {
  return {
    title: 'Instrucciones',
    paragraphs: [
      'Bienvenida/o a Sorprendente. En esta actividad tomarás decisiones en privado; no hay respuestas correctas ni incorrectas.',
      'Los montos están en ECU, una moneda simulada de esta clase. ' + (cfg.incentives === 'simbolicos'
        ? `No se paga dinero real: al final verás tu saldo y su equivalencia referencial en bolivianos (${cfg.ecu_per_bs} ECU = Bs 1).`
        : `Al final verás tu saldo y su equivalencia en bolivianos (${cfg.ecu_per_bs} ECU = Bs 1). ${cfg.incentives_note}`),
      'Eres propietaria/o de un inmueble con un valor verdadero V que se mantiene durante toda la actividad.',
      'En cada ronda recibes un ingreso en ECU y decides qué valor de tu inmueble declaras ante la alcaldía de Sorprendente, entre 0 y V.',
      `El impuesto a la propiedad es el ${pct(cfg.tax_bp)} del valor declarado. Lo que no gastas en impuestos se acumula como ahorro.`,
      `En cada ronda la alcaldía puede revisar tu situación (auditoría). La probabilidad de auditoría vigente se muestra en cada ronda; ahora es del ${pct(cfg.base_audit_bp)}.`,
      `Si te auditan, se cobra el impuesto que dejaste de pagar en las últimas ${cfg.window} rondas y que siga pendiente, más una multa del ${pct(cfg.fine_bp)} de ese monto. Si no tienes deuda, no se cobra nada.`,
      cfg.platform === 'html'
        ? 'La actividad tiene varias rondas y avanzas a tu propio ritmo. Usa siempre el mismo navegador y no borres sus datos hasta entregar tus resultados al final.'
        : 'La actividad tiene varias rondas. Responde a tu propio ritmo; la siguiente ronda se abre cuando todas las personas terminan la actual.',
    ],
  };
}

function announcement(cfg, treatment) {
  const w = cfg.window;
  const base = pct(cfg.base_audit_bp);
  const head = 'Aviso de la alcaldía de Sorprendente';
  const debts = `las deudas de impuesto de las últimas ${w} rondas que sigan pendientes`;
  if (treatment === 'T1') return { title: head, paragraphs: [
    `Solo en la próxima ronda (ronda 13) podrás regularizar ${debts}, pagando únicamente el impuesto adeudado: se perdona el 100 % de las multas.`,
    'Esta posibilidad estará disponible únicamente durante esa ronda.',
    `La probabilidad de auditoría seguirá siendo del ${base} en cada ronda.`] };
  if (treatment === 'T2') return { title: head, paragraphs: [
    `Durante las próximas tres rondas (13, 14 y 15) podrás regularizar ${debts}, pagando únicamente el impuesto adeudado: se perdona el 100 % de las multas.`,
    `La probabilidad de auditoría seguirá siendo del ${base} en cada ronda.`] };
  if (treatment === 'T3') return { title: head, paragraphs: [
    `Durante las próximas tres rondas (13, 14 y 15) podrás regularizar ${debts}, pagando únicamente el impuesto adeudado: se perdona el 100 % de las multas.`,
    `Hasta la ronda 15 inclusive la probabilidad de auditoría seguirá siendo del ${base}.`,
    cfg.t3_mode === 'individual'
      ? `Al terminar este período, la probabilidad de auditoría se actualizará según tu propia evasión pasada: desde la ronda 16 será igual a 100 % menos tu cumplimiento promedio en las ${w} rondas anteriores.`
      : `Al terminar este período, la probabilidad de auditoría se actualizará según la evasión pasada de tu grupo: desde la ronda 16 será igual a 100 % menos el cumplimiento promedio del grupo en las ${w} rondas anteriores.`] };
  if (treatment === 'T4') {
    const d = t4Discounts(cfg);
    return { title: head, paragraphs: [
      `Durante las próximas tres rondas (13, 14 y 15) podrás regularizar ${debts}: se perdona el 100 % de las multas.`,
      `Además, por pronto pago, el impuesto adeudado tendrá un descuento del ${pct(d[13])} si regularizas en la ronda 13, del ${pct(d[14])} en la ronda 14 y del ${pct(d[15])} en la ronda 15.`,
      `La probabilidad de auditoría seguirá siendo del ${base} en cada ronda.`] };
  }
  return null;
}

function reminder(cfg, treatment, round, info) {
  const lines = [];
  if (treatment === 'T1') lines.push('Esta es la única ronda en la que puedes regularizar deudas sin multa.');
  else lines.push(info.remaining === 1 ? 'Esta es la última de las tres rondas en que puedes regularizar deudas sin multa.' : `Puedes regularizar deudas sin multa en esta ronda; quedan ${info.remaining} oportunidades contando esta.`);
  if (treatment === 'T3') lines.push(`Recuerda: al terminar este período (desde la ronda 16) la probabilidad de auditoría se actualizará según ${cfg.t3_mode === 'individual' ? 'tu propia evasión pasada' : 'la evasión pasada de tu grupo'}. Hasta la ronda 15 se mantiene el ${pct(cfg.base_audit_bp)}.`);
  if (treatment === 'T4') {
    const d = t4Discounts(cfg);
    lines.push(`Descuento por pronto pago en esta ronda: ${pct(info.discount_bp)} del impuesto adeudado (calendario: ronda 13 ${pct(d[13])}, ronda 14 ${pct(d[14])}, ronda 15 ${pct(d[15])}).`);
  }
  return { title: 'Regularización de deudas', lines,
    options: [{ value: 1, label: 'Regularizar' }, { value: 0, label: 'Continuar sin regularizar' }] };
}

module.exports = { instructions, announcement, reminder, pct };
