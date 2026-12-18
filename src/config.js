'use strict';
const bad = (m) => Object.assign(new Error(m), { status: 400, expose: true });
// Perfil de aula, validación de la configuración y ficha «Versión del protocolo».

const APP_VERSION = '1.0.0';
const PROTOCOL_ID = 'canavire-eguino-heller-roman-2021-09-29/aula-1.0';

const T4_VERSIONS = {
  manuscrito: { label: 'Manuscrito 29-09-2021, sección 5 (20 % / 10 % / 0 %)', discounts_bp: { 13: 2000, 14: 1000, 15: 0 } },
  bid: { label: 'Material BID, anuncio A2.7 (20 % / 5 % / 0 %)', discounts_bp: { 13: 2000, 14: 500, 15: 0 } },
};

function defaultConfig() {
  return {
    profile: 'aula',
    platform: 'servidor',       // 'servidor' (multijugador sincronizado) | 'html' (un archivo, cada dispositivo por separado)
    t3_mode: 'grupo',           // 'grupo' (regla del estudio) | 'individual' (aproximación HTML) | 'excluir'
    protocol_id: PROTOCOL_ID,
    app_version: APP_VERSION,
    rounds: 25,
    announce_round: 12,
    t3_update_round: 16,
    tax_bp: 3000,          // 30 % sobre el valor declarado
    base_audit_bp: 500,    // 5 % por ronda, sorteo individual
    fine_bp: 10000,        // multa del 100 % del principal omitido
    window: 5,             // ventana de deuda: max(1, r−5) … r−1
    amnesty_rounds: { T1: [13], T2: [13, 14, 15], T3: [13, 14, 15], T4: [13, 14, 15] },
    t4_version: 'manuscrito',
    properties: [
      { key: 'terreno', label: 'Terreno', min: 240, max: 320, weight: 1 },
      { key: 'departamento', label: 'Departamento', min: 321, max: 400, weight: 1 },
      { key: 'casa', label: 'Casa', min: 401, max: 480, weight: 1 },
    ],
    income: { factor: 4, u_min: -40, u_max: 40 },
    initial_balance: 0,
    ecu_per_bs: 120,
    calibration_source: 'aula', // 'aula' | 'docente'
    calibration_note: '',
    likert_points: 7,           // 7 (sección 5, por defecto) | 6 (apéndice A impreso)
    extra_questions: true,
    allow_skip_personal: true,
    auto_advance: true,
    incentives: 'simbolicos',   // 'simbolicos' | 'reales'
    incentives_note: 'ECU simulados; equivalencia en bolivianos solo referencial.',
  };
}

function t4Discounts(cfg) { return T4_VERSIONS[cfg.t4_version].discounts_bp; }

function isInt(x) { return Number.isInteger(x); }

// Fusiona y valida. Lanza Error con mensaje en español si algo no es válido.
function normalizeConfig(input) {
  const d = defaultConfig();
  const c = Object.assign({}, d);
  const src = input || {};
  const allowed = ['t4_version', 'properties', 'income', 'initial_balance', 'calibration_source',
    'calibration_note', 'likert_points', 'extra_questions', 'allow_skip_personal', 'auto_advance',
    'incentives', 'incentives_note', 'ecu_per_bs', 'platform', 't3_mode'];
  for (const k of allowed) if (src[k] !== undefined) c[k] = src[k];
  // Parámetros del protocolo: no editables
  if (!['servidor', 'html'].includes(c.platform)) throw bad('Plataforma no válida');
  if (!['grupo', 'individual', 'excluir'].includes(c.t3_mode)) throw bad('Modo T3 no válido');
  if (c.platform === 'servidor') c.t3_mode = 'grupo';
  if (c.platform === 'html' && c.t3_mode === 'grupo') c.t3_mode = 'individual';
  if (!T4_VERSIONS[c.t4_version]) throw bad('Versión de descuentos T4 no válida');
  if (![6, 7].includes(Number(c.likert_points))) throw bad('La escala debe tener 6 o 7 puntos');
  c.likert_points = Number(c.likert_points);
  c.extra_questions = !!c.extra_questions; c.allow_skip_personal = !!c.allow_skip_personal; c.auto_advance = !!c.auto_advance;
  if (!['simbolicos', 'reales'].includes(c.incentives)) throw bad('Tipo de incentivo no válido');
  if (!['aula', 'docente'].includes(c.calibration_source)) throw bad('Fuente de calibración no válida');
  c.calibration_note = String(c.calibration_note || '').slice(0, 2000);
  c.incentives_note = String(c.incentives_note || '').slice(0, 1000);
  c.ecu_per_bs = Number(c.ecu_per_bs);
  if (!(c.ecu_per_bs > 0)) throw bad('La equivalencia ECU por boliviano debe ser positiva');
  c.initial_balance = Number(c.initial_balance);
  if (!isInt(c.initial_balance) || c.initial_balance < 0) throw bad('El saldo inicial debe ser un entero ≥ 0');
  const inc = c.income = { factor: Number(c.income.factor), u_min: Number(c.income.u_min), u_max: Number(c.income.u_max) };
  if (!(inc.factor > 0) || Math.round(inc.factor * 100) !== inc.factor * 100) throw bad('El factor de ingreso debe ser positivo (máx. 2 decimales)');
  if (!isInt(inc.u_min) || !isInt(inc.u_max) || inc.u_min > inc.u_max) throw bad('La perturbación U debe tener límites enteros con mínimo ≤ máximo');
  if (!Array.isArray(c.properties) || c.properties.length < 1 || c.properties.length > 6) throw bad('Debe haber entre 1 y 6 tipos de inmueble');
  c.properties = c.properties.map((p) => ({ key: String(p.key || '').slice(0, 30), label: String(p.label || '').slice(0, 40), min: Number(p.min), max: Number(p.max), weight: Number(p.weight ?? 1) }));
  for (const p of c.properties) {
    if (!p.key || !p.label) throw bad('Cada inmueble necesita clave y nombre');
    if (!isInt(p.min) || !isInt(p.max) || p.min < 1 || p.max < p.min) throw bad(`Banda no válida para ${p.label}`);
    if (!(p.weight > 0)) throw bad(`Peso no válido para ${p.label}`);
  }
  // El ingreso mínimo posible debe cubrir el impuesto corriente máximo posible (el pago ordinario siempre es pagable).
  const vmin = Math.min(...c.properties.map((p) => p.min));
  const vmax = Math.max(...c.properties.map((p) => p.max));
  const minIncome = inc.factor * vmin + inc.u_min;
  if (minIncome <= 0) throw bad('Con esta calibración el ingreso podría ser cero o negativo');
  if (minIncome < 0.3 * vmax) throw bad('El ingreso mínimo posible no cubre el impuesto máximo de una ronda; aumente el factor');
  // Los ingresos deben depender positivamente de V (factor > 0 ya lo garantiza).
  const def = defaultConfig();
  for (const k of ['profile', 'protocol_id', 'app_version', 'rounds', 'announce_round', 't3_update_round', 'tax_bp', 'base_audit_bp', 'fine_bp', 'window', 'amnesty_rounds']) c[k] = def[k];
  const changed = JSON.stringify(c.properties) !== JSON.stringify(def.properties) || JSON.stringify(c.income) !== JSON.stringify(def.income) || c.initial_balance !== def.initial_balance;
  if (changed && c.calibration_source === 'aula') c.calibration_source = 'docente';
  if (c.calibration_source === 'docente' && !c.calibration_note.trim()) throw bad('Documente la fuente de la calibración propia en la nota de calibración');
  return c;
}

function amnestyInfo(cfg, treatment, round) {
  const rounds = cfg.amnesty_rounds[treatment] || [];
  if (!rounds.includes(round)) return null;
  const remaining = rounds.filter((r) => r >= round).length;
  const discount_bp = treatment === 'T4' ? (t4Discounts(cfg)[round] || 0) : 0;
  return { remaining, discount_bp, rounds };
}

function phaseOf(round) { return round <= 12 ? 'F1' : round <= 15 ? 'F2' : 'F3'; }
const PHASES = { F1: { label: '1–12', from: 1, to: 12 }, F2: { label: '13–15', from: 13, to: 15 }, F3: { label: '16–25', from: 16, to: 25 }, F23: { label: '13–25', from: 13, to: 25 } };

// Ficha «Versión del protocolo»
function protocolCard(cfg, room) {
  const t4 = T4_VERSIONS[cfg.t4_version];
  const pct = (bp) => (bp / 100).toLocaleString('es-BO') + ' %';
  const html = cfg.platform === 'html';
  const card = {
    titulo: 'Versión del protocolo',
    aplicacion: `Decisiones en Sorprendente v${cfg.app_version}`,
    protocolo: cfg.protocol_id,
    sala: room ? { codigo: room.code, nombre: room.name, tipo: room.kind, configuracion_bloqueada: room.config_locked_at || null } : null,
    fuente: 'Canavire-Bacarreza, G., Eguino, H., Heller, L. y Román, S. «When do tax amnesties work?». Manuscrito del 29 de septiembre de 2021: sección 5, figura 3 y apéndices A, B y D. Material del BID (anuncio A2.7) para la variante de descuento T4.',
    advertencia: 'Esta calibración y las ganancias resultantes son de aula: no son las del estudio. Nunca se precargan resultados estadísticos del estudio; todas las cifras provienen de las decisiones registradas en esta aplicación.',
    parametros_reproducidos: [
      ['Rondas', `${cfg.rounds} (ocultas para el estudiante: solo se muestra «Ronda actual»)`],
      ['Impuesto', `${pct(cfg.tax_bp)} del valor declarado; impuesto correcto = ${pct(cfg.tax_bp)} × V`],
      ['Auditoría base', `${pct(cfg.base_audit_bp)} por ronda, sorteo individual independiente`],
      ['Multa', `${pct(cfg.fine_bp)} del principal omitido pendiente cobrado en la auditoría; sin intereses`],
      ['Anuncio', `Ronda ${cfg.announce_round}, mostrado después de que la decisión ${cfg.announce_round} sea irrevocable y antes de la decisión ${cfg.announce_round + 1}`],
      ['T1', 'Amnistía única: solo ronda 13, 100 % de multas perdonadas; auditoría 5 % toda la partida'],
      ['T2', 'Amnistía extendida (referencia): rondas 13, 14 y 15; solo se perdona la multa; auditoría 5 %'],
      ['T3', `Como T2; desde la ronda ${cfg.t3_update_round} p = 1 − media del cumplimiento (0–1) de T3 de la misma sala en las cinco rondas cerradas anteriores; hasta 15 inclusive 5 %`],
      ['T4', `Como T2 más descuento del principal elegible: ${t4.label}`],
      ['Población del estudio', '338 participantes con pagos reales (120 ECU = Bs 1)'],
    ],
    decisiones_de_implementacion: [
      ['Ingresos e inmuebles', `La tabla 1 da bandas en ECU (terreno 240–320, departamento 321–400, casa 401–480); su encabezado habla de ingreso y el párrafo adyacente de valores del inmueble. El PDF no especifica f(V) ni la perturbación. Perfil de aula: las bandas se interpretan como valor del inmueble V (entero uniforme dentro de la banda), tipos equiprobables, ingreso I = ${cfg.income.factor} × V + U con U entero uniforme en [${cfg.income.u_min}, ${cfg.income.u_max}] ECU, saldo inicial ${cfg.initial_balance} ECU. Son elecciones de aula.`],
      ['Calibración vigente', cfg.calibration_source === 'aula' ? 'Perfil de aula sin cambios.' : `Calibración documentada por el docente: ${cfg.calibration_note}`],
      ['Bandas usadas', cfg.properties.map((p) => `${p.label} ${p.min}–${p.max} (peso ${p.weight})`).join('; ')],
      ['Ventana de deuda', `La ecuación de atrasos mira las cinco rondas anteriores y las instrucciones dicen «últimas cinco». Convención: en la ronda r se usa max(1, r−5) … r−1 para amnistía y auditoría. La omisión de la ronda corriente entra en la ventana siguiente. Las deudas más antiguas quedan en el historial con estado «fuera de ventana».`],
      ['Orden de operaciones', '1) declaración y «Calcular impuesto»; 2) si hay amnistía y deuda elegible, «Regularizar» o «Continuar sin regularizar»; 3) «Confirmar pago» (irrevocable, ambas operaciones se registran por separado); 4) sorteo de auditoría ya realizado en el servidor y revelado con «¿Fui auditado?». La regularización se decide antes de conocer la auditoría.'],
      ['Regularización', 'El perfil de aula regulariza de una vez todo el principal elegible (no hay pagos parciales voluntarios).'],
      ['Precisión monetaria', 'Montos en centésimas de ECU (enteros); redondeo explícito mitad hacia arriba a la centésima.'],
      ['Fondos insuficientes', 'Si lo cobrado supera el ingreso de la ronda se usa el ahorro acumulado; el saldo nunca es negativo: si aun así no alcanza, se cobra principal y luego multa hasta agotar el saldo; el principal no cubierto sigue pendiente y la multa no cobrada se registra como tal.'],
      ['T3 agregación', 'Media aritmética no ponderada de las observaciones válidas (persona-ronda decididas) en la ventana. Si no hay datos válidos se registra el caso y se usa el 5 % de respaldo; las ausencias nunca se convierten en evasión. Hay dependencia entre jugadores de T3 de la misma sala.'],
      ['T4 descuento', `Versión elegida: ${t4.label}. El manuscrito (sección 5) usa 10 % en la ronda 14; el anuncio A2.7 del BID muestra 5 %.`],
      ['Ausencias', 'Una ronda sin respuesta se registra como «ausente»: no se fabrica decisión, no se acredita ingreso, no se crea deuda ni se sortea auditoría; el saldo se mantiene.'],
      ['Población e incentivos', `Se ejecuta con el tamaño de la clase. Incentivos: ${cfg.incentives === 'simbolicos' ? 'simbólicos' : 'reales'}. ${cfg.incentives_note}`],
      ['Cuestionario', `Escala de moral tributaria de ${cfg.likert_points} puntos (1 = Totalmente de acuerdo … ${cfg.likert_points} = Totalmente en desacuerdo). ${cfg.likert_points === 7 ? 'Sección 5; rótulos intermedios = traducción de aula.' : 'Formato de seis opciones del apéndice A impreso.'} Preguntas adicionales de esta clase: ${cfg.extra_questions ? 'activadas (E1–E3)' : 'desactivadas'}.`],
      ['Asignación', 'Al cerrar la inscripción el servidor sortea T1–T4 dentro de la sala con tamaños iguales o diferencia máxima de una persona; se sortea qué grupos reciben el excedente.'],
    ],
    configuracion: cfg,
  };
  if (html) {
    card.aplicacion += ' (versión HTML de un solo archivo)';
    card.parametros_reproducidos = card.parametros_reproducidos.map(([a, b]) => a === 'T3'
      ? ['T3', cfg.t3_mode === 'excluir' ? 'Excluida en esta sesión: la versión HTML no puede calcular la evasión del grupo en tiempo real.'
        : `DESVÍO DEL ESTUDIO: como T2; desde la ronda ${cfg.t3_update_round} p = 1 − media del cumplimiento PROPIO (0–1) del participante en las cinco rondas anteriores (no la del grupo, que la versión HTML no puede conocer). Hasta 15 inclusive 5 %. El aviso lo dice así.`]
      : [a, b]);
    card.decisiones_de_implementacion.unshift(['Plataforma HTML', 'Archivo único que corre en el navegador de cada estudiante, sin servidor. Cada persona juega a su propio ritmo (no se espera al resto entre rondas); el docente genera un código por estudiante con la modalidad y el inmueble sorteados, y luego importa los resultados. Ingresos y sorteos de auditoría salen de un generador pseudoaleatorio determinista sembrado con el código, por lo que el docente recalcula y verifica toda la contabilidad a partir de las decisiones. Los textos del aviso están dentro del archivo: una persona que inspeccione el código fuente podría leerlos. Una ronda no jugada (resultados incompletos) se registra como «ausente».']);
  }
  return card;
}

module.exports = { defaultConfig, normalizeConfig, amnestyInfo, t4Discounts, T4_VERSIONS, phaseOf, PHASES, protocolCard, APP_VERSION, PROTOCOL_ID };
