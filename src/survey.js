'use strict';
const bad = (m) => Object.assign(new Error(m), { status: 400, expose: true });
// Cuestionario posterior: códigos del apéndice A; traducción al español de aula.
const SURVEY_VERSION = 'apendiceA-es-aula-1.0';

const LIKERT7 = ['Totalmente de acuerdo', 'Bastante de acuerdo', 'Algo de acuerdo', 'Neutral (ni de acuerdo ni en desacuerdo)', 'Algo en desacuerdo', 'Bastante en desacuerdo', 'Totalmente en desacuerdo'];
const LIKERT6 = ['Totalmente de acuerdo', 'Bastante de acuerdo', 'De acuerdo', 'Neutral', 'En desacuerdo', 'Totalmente en desacuerdo'];
const opts = (labels) => labels.map((l, i) => ({ value: String(i + 1), label: l }));
const yesno = opts(['Sí', 'No']).map((o, i) => ({ value: i === 0 ? '1' : '0', label: o.label }));

const CONTEXT = [
  { code: '2', block: 'contexto', type: 'int', min: 15, max: 99, text: 'Edad (años)' },
  { code: '3', block: 'contexto', type: 'choice', text: 'Género', options: [{ value: '1', label: 'Hombre' }, { value: '2', label: 'Mujer' }] },
  { code: '4', block: 'contexto', type: 'choice', text: 'Estado civil', options: opts(['Soltero/a', 'Casado/a', 'Unión libre', 'Separado/a', 'Divorciado/a', 'Viudo/a']) },
  { code: '5', block: 'contexto', type: 'int', min: 0, max: 20, text: 'Número de hijos' },
  { code: '6', block: 'contexto', type: 'choice', text: '¿Trabaja actualmente?', options: yesno },
  { code: '7', block: 'contexto', type: 'text', text: 'Profesión u ocupación' },
  { code: '8', block: 'contexto', type: 'choice', text: 'Tramo de ingreso mensual (Bs)', options: opts(['Menos de 2500', '2500–5000', '5001–7500', '7501–10000', '10001–12500', 'Más de 12500']) },
  { code: '9', block: 'contexto', type: 'choice', text: '¿Tiene un inmueble registrado a su nombre?', options: yesno },
  { code: '10', block: 'contexto', type: 'choice', text: '¿Ha pagado impuestos sobre inmuebles o vehículos?', options: yesno },
];
const BELIEFS = [
  ['11', 'Si el juego continuara, ¿qué probabilidad habría de que la alcaldía de Sorprendente audite futuros pagos?'],
  ['12', '¿Qué probabilidad habría de que esa alcaldía vuelva a perdonar multas por pagos atrasados?'],
  ['13', 'En Bolivia, ¿qué probabilidad hay de que se descubra a una persona que ocultó una propiedad ilegal?'],
  ['14', 'En Bolivia, ¿qué probabilidad hay de que se sancione a una persona que evadió el impuesto a la propiedad?'],
].map(([code, text]) => ({ code, block: 'creencias', type: 'pct', min: 0, max: 100, text }));
const MORAL_TEXTS = [
  'Si pudiera, evadiría el pago de impuestos.',
  'A los gobiernos municipales de Bolivia les importa poco lo que piensa la gente.',
  'Me cuesta culpar a quienes evaden impuestos.',
  'A quienes evaden impuestos se les debería aplicar todo el rigor de la ley.',
  'En Bolivia los impuestos son tan altos que para muchas personas evadirlos es una necesidad económica.',
  'Confío en el sistema legal boliviano.',
  'Confío en los gobiernos municipales de Bolivia.',
  'Una multa alta disuadiría a las personas de evadir impuestos.',
  'Si alguien duda del valor de su inmueble, debería abstenerse de presentar la declaración.',
  'Tras un incumplimiento, quienes evadieron deberían auditarse con mayor detalle.',
  'Pagaría menos impuestos si no hubiera sanción.',
  'Los municipios bolivianos malgastan su dinero.',
  'Si todo el mundo evade, difícilmente se me puede culpar por hacer lo mismo.',
  'El sistema tributario beneficia únicamente a las personas ricas.',
  'Es incorrecto dejar sin actualizar el valor de un inmueble para pagar menos impuestos.',
  'Pago impuestos voluntariamente, sin que la autoridad me obligue.',
  'En Bolivia el impuesto municipal a la propiedad es demasiado alto.',
];
const EXTRA = [
  { code: 'E1', block: 'adicional', type: 'choice', other: '6', text: 'Al conocer el anuncio de la ronda 12, ¿qué pesó más en tu siguiente decisión sobre cuánto declarar?',
    options: opts(['Riesgo de auditoría', 'Dinero disponible', 'Posibilidad de regularizar deudas', 'Sentido de responsabilidad', 'Mi decisión ya estaba tomada', 'Otro (especificar)', 'No lo recuerdo']) },
  { code: 'E2', block: 'adicional', type: 'choice', scale: 7, direction: '1=Muy injusto…7=Muy justo', text: 'Cuando se anunció la amnistía, ¿qué tan justo te pareció el trato a quienes ya habían declarado el valor completo?',
    options: opts(['Muy injusto', 'Bastante injusto', 'Algo injusto', 'Ni justo ni injusto', 'Algo justo', 'Bastante justo', 'Muy justo']) },
  { code: 'E3', block: 'adicional', type: 'int', min: 0, max: 10, text: 'De cada 10 participantes de tu sala, ¿cuántos crees que declararon el valor completo de su inmueble en la ronda 16?' },
];

function questions(cfg) {
  const lik = cfg.likert_points === 6 ? LIKERT6 : LIKERT7;
  const moral = MORAL_TEXTS.map((text, i) => ({ code: String(15 + i), block: 'moral', type: 'choice', scale: cfg.likert_points,
    direction: `1=Totalmente de acuerdo…${cfg.likert_points}=Totalmente en desacuerdo`, text, options: opts(lik) }));
  const qs = [...CONTEXT.map((q) => ({ ...q, optional: !!cfg.allow_skip_personal })), ...BELIEFS, ...moral];
  if (cfg.extra_questions) qs.push(...EXTRA);
  return qs;
}

const BLOCKS = { contexto: 'Bloque de contexto', creencias: 'Bloque de creencias (0 a 100 %)', moral: 'Bloque de moral tributaria', adicional: 'Preguntas adicionales de esta clase' };

// Valida y normaliza. Devuelve filas a insertar.
function validateAnswers(cfg, answers) {
  const qs = questions(cfg);
  const out = [];
  for (const q of qs) {
    const raw = answers ? answers[q.code] : undefined;
    const skipped = raw == null || raw === '' || raw === '__omit__';
    if (skipped) {
      if (!q.optional) throw bad(`Falta responder la pregunta ${q.code}`);
      out.push({ code: q.code, value: null, value_label: null, missing: 1, other_text: null, q });
      continue;
    }
    let value; let label = null; let other = null;
    if (q.type === 'int' || q.type === 'pct') {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < q.min || n > q.max) throw bad(`Respuesta fuera de rango en la pregunta ${q.code}`);
      value = String(n);
    } else if (q.type === 'choice') {
      const o = q.options.find((x) => x.value === String(raw));
      if (!o) throw bad(`Opción no válida en la pregunta ${q.code}`);
      value = o.value; label = o.label;
      if (q.other && value === q.other) other = String(answers[q.code + '_otro'] || '').slice(0, 300) || null;
    } else { value = String(raw).slice(0, 120); }
    out.push({ code: q.code, value, value_label: label, missing: 0, other_text: other, q });
  }
  return out;
}

function labelsTable(cfg) {
  return questions(cfg).map((q) => ({ code: q.code, bloque: q.block, texto: q.text, tipo: q.type,
    opciones: q.options ? q.options.map((o) => `${o.value}=${o.label}`).join(' | ') : (q.min != null ? `${q.min}–${q.max}` : 'texto libre'),
    escala_puntos: q.scale || '', direccion: q.direction || '' }));
}

module.exports = { SURVEY_VERSION, questions, validateAnswers, labelsTable, BLOCKS };
