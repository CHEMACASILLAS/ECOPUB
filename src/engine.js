'use strict';
// Motor del juego: el servidor es la única fuente de verdad. Cada operación corre en una transacción.
const crypto = require('node:crypto');
const { normalizeConfig, amnestyInfo } = require('./config');
const { mulBp } = require('./money');
const texts = require('./texts');
const survey = require('./survey');

const TREATMENTS = ['T1', 'T2', 'T3', 'T4'];
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const nowIso = () => new Date().toISOString();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

class GameError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

const defaultRng = {
  int: (a, b) => crypto.randomInt(a, b + 1),
  unit: () => crypto.randomInt(0, 2 ** 48 - 1) / 2 ** 48,
};

class Engine {
  constructor(db, opts = {}) { this.db = db; this.rng = opts.rng || defaultRng; }

  // ---------- utilidades ----------
  code(n) { let s = ''; for (let i = 0; i < n; i++) s += ALPHA[crypto.randomInt(0, ALPHA.length)]; return s; }
  room(id) { const r = this.db.prepare('SELECT * FROM rooms WHERE id = ?').get(id); if (!r) throw new GameError('Sala no encontrada', 404); r.config = JSON.parse(r.config_json); return r; }
  roomByCode(code) { const r = this.db.prepare('SELECT * FROM rooms WHERE code = ?').get(String(code || '').trim().toUpperCase()); if (!r) throw new GameError('No existe una sala con ese código', 404); r.config = JSON.parse(r.config_json); return r; }
  event(roomId, pid, type, data) { this.db.prepare('INSERT INTO events(room_id, participant_id, type, data, at) VALUES (?,?,?,?,?)').run(roomId, pid, type, data ? JSON.stringify(data) : null, nowIso()); }
  shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = this.rng.int(0, i); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  participants(roomId) { return this.db.prepare('SELECT * FROM participants WHERE room_id = ? ORDER BY id').all(roomId); }
  decision(pid, round) { return this.db.prepare('SELECT * FROM decisions WHERE participant_id = ? AND round = ?').get(pid, round); }
  mov(p, round, type, amount, cash, ob) {
    this.db.prepare('INSERT INTO movements(room_id, participant_id, round, origin_round, obligation_id, type, amount_c, cash_effect_c, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(p.room_id, p.id, round, ob ? ob.origin_round : null, ob ? ob.id : null, type, amount, cash, nowIso());
  }
  pending(ob) { return ob.principal_c - ob.paid_amnesty_c - ob.paid_audit_c - ob.condoned_c; }
  eligible(p, round, window) {
    const from = Math.max(1, round - window);
    return this.db.prepare('SELECT * FROM obligations WHERE participant_id = ? AND origin_round BETWEEN ? AND ? AND closed_round IS NULL ORDER BY origin_round')
      .all(p.id, from, round - 1).filter((o) => this.pending(o) > 0);
  }

  // ---------- salas ----------
  createRoom({ name, kind, config }) {
    if (!['clase', 'simulacion', 'prueba'].includes(kind)) throw new GameError('Tipo de sala no válido');
    const cfg = normalizeConfig(config || {});
    return this.db.tx(() => {
      let code; do { code = this.code(6); } while (this.db.prepare('SELECT 1 FROM rooms WHERE code = ?').get(code));
      const info = this.db.prepare('INSERT INTO rooms(code, name, kind, status, config_json, created_at) VALUES (?,?,?,?,?,?)')
        .run(code, String(name || 'Sala').slice(0, 80), kind, 'lobby', JSON.stringify(cfg), nowIso());
      this.event(Number(info.lastInsertRowid), null, 'sala_creada', { kind });
      return this.room(Number(info.lastInsertRowid));
    });
  }
  updateConfig(roomId, config) {
    return this.db.tx(() => {
      const r = this.room(roomId);
      if (r.status !== 'lobby' || r.config_locked_at) throw new GameError('La configuración está bloqueada');
      const cfg = normalizeConfig(config);
      this.db.prepare('UPDATE rooms SET config_json = ? WHERE id = ?').run(JSON.stringify(cfg), roomId);
      return cfg;
    });
  }

  join(code, seat, isBot = false) {
    return this.db.tx(() => {
      const r = this.roomByCode(code);
      if (r.status !== 'lobby') throw new GameError('La inscripción de esta sala está cerrada. Si ya estabas inscrito/a, usa «Recuperar conexión».', 409);
      if (isBot && r.kind === 'clase') throw new GameError('Los participantes simulados solo se permiten en salas de simulación o prueba');
      let pid; do { pid = 'P-' + this.code(4); } while (this.db.prepare('SELECT 1 FROM participants WHERE room_id = ? AND pid = ?').get(r.id, pid));
      const token = crypto.randomBytes(24).toString('base64url');
      const recovery = this.code(4) + '-' + this.code(4);
      const info = this.db.prepare('INSERT INTO participants(room_id, pid, token_hash, recovery_hash, seat, is_bot, joined_at, last_seen) VALUES (?,?,?,?,?,?,?,?)')
        .run(r.id, pid, sha(token), sha(recovery), seat ? String(seat).slice(0, 12) : null, isBot ? 1 : 0, nowIso(), nowIso());
      this.event(r.id, Number(info.lastInsertRowid), 'inscripcion', null);
      return { token, pid, recovery, room_code: r.code };
    });
  }
  rejoin(code, pid, recovery) {
    return this.db.tx(() => {
      const r = this.roomByCode(code);
      const p = this.db.prepare('SELECT * FROM participants WHERE room_id = ? AND pid = ?').get(r.id, String(pid || '').trim().toUpperCase());
      if (!p || p.recovery_hash !== sha(String(recovery || '').trim().toUpperCase())) throw new GameError('Datos de recuperación incorrectos', 401);
      const token = crypto.randomBytes(24).toString('base64url');
      this.db.prepare('UPDATE participants SET token_hash = ?, excluded = 0, last_seen = ? WHERE id = ?').run(sha(token), nowIso(), p.id);
      this.event(r.id, p.id, 'reconexion', null);
      return { token, pid: p.pid, room_code: r.code };
    });
  }
  auth(token) {
    if (!token) throw new GameError('Sin sesión de estudiante', 401);
    const p = this.db.prepare('SELECT * FROM participants WHERE token_hash = ?').get(sha(token));
    if (!p) throw new GameError('Sesión no válida o reemplazada por otra reconexión', 401);
    this.db.prepare('UPDATE participants SET last_seen = ? WHERE id = ?').run(nowIso(), p.id);
    return p;
  }

  closeEnrollment(roomId) {
    return this.db.tx(() => {
      const r = this.room(roomId);
      if (r.status !== 'lobby') throw new GameError('La inscripción ya está cerrada');
      const ps = this.participants(roomId);
      if (ps.length === 0) throw new GameError('No hay participantes inscritos');
      const n = ps.length; const q = Math.floor(n / 4); const rem = n % 4;
      const extra = this.shuffle([...TREATMENTS]).slice(0, rem).sort();
      const sizes = Object.fromEntries(TREATMENTS.map((t) => [t, q + (extra.includes(t) ? 1 : 0)]));
      const slots = []; for (const t of TREATMENTS) for (let i = 0; i < sizes[t]; i++) slots.push(t);
      const order = this.shuffle(ps.map((p) => p.id));
      const cfg = r.config; const totalW = cfg.properties.reduce((s, p) => s + p.weight, 0);
      order.forEach((id, i) => {
        let x = this.rng.unit() * totalW; let prop = cfg.properties[cfg.properties.length - 1];
        for (const pr of cfg.properties) { if (x < pr.weight) { prop = pr; break; } x -= pr.weight; }
        const v = this.rng.int(prop.min, prop.max);
        this.db.prepare('UPDATE participants SET treatment = ?, property_type = ?, property_label = ?, value_v = ? WHERE id = ?').run(slots[i], prop.key, prop.label, v, id);
      });
      const empty = TREATMENTS.filter((t) => sizes[t] === 0);
      const assignment = { n, sizes, extra_to: extra, empty, at: nowIso() };
      this.db.prepare("UPDATE rooms SET status = 'assigned', config_locked_at = ?, assignment_json = ? WHERE id = ?").run(nowIso(), JSON.stringify(assignment), roomId);
      this.event(roomId, null, 'inscripcion_cerrada', assignment);
      return assignment;
    });
  }

  start(roomId) {
    this.db.tx(() => {
      const r = this.room(roomId);
      if (r.status !== 'assigned') throw new GameError('Primero cierre la inscripción');
      this.db.prepare("UPDATE rooms SET status = 'playing', started_at = ? WHERE id = ?").run(nowIso(), roomId);
      this.openRound(this.room(roomId), 1);
    });
    this.runBots(roomId);
  }

  t3Probability(roomId, round, cfg) {
    const from = Math.max(1, round - cfg.window); const to = round - 1;
    const rows = this.db.prepare(`SELECT d.compliance, d.participant_id FROM decisions d JOIN participants p ON p.id = d.participant_id
      WHERE d.room_id = ? AND p.treatment = 'T3' AND d.status = 'decidida' AND d.round BETWEEN ? AND ?`).all(roomId, from, to);
    const nPersons = new Set(rows.map((x) => x.participant_id)).size;
    if (rows.length === 0) return { window: [from, to], n_obs: 0, n_persons: 0, mean_compliance: null, p: cfg.base_audit_bp / 10000, fallback: true };
    const mean = rows.reduce((s, x) => s + x.compliance / 100, 0) / rows.length;
    const p = Math.min(1, Math.max(0, 1 - mean));
    return { window: [from, to], n_obs: rows.length, n_persons: nPersons, mean_compliance: mean, p, fallback: false };
  }

  openRound(r, round) {
    const cfg = r.config;
    let t3 = null;
    if (round >= cfg.t3_update_round) t3 = this.t3Probability(r.id, round, cfg);
    this.db.prepare('INSERT INTO rounds(room_id, round, opened_at, base_audit_bp, t3_json) VALUES (?,?,?,?,?)').run(r.id, round, nowIso(), cfg.base_audit_bp, t3 ? JSON.stringify(t3) : null);
    if (t3) this.event(r.id, null, 't3_probabilidad', { round, ...t3 });
    const factorC = Math.round(cfg.income.factor * 100);
    for (const p of this.participants(r.id)) {
      const last = this.db.prepare("SELECT end_balance_c FROM decisions WHERE participant_id = ? AND status != 'pendiente' ORDER BY round DESC LIMIT 1").get(p.id);
      const start = last ? last.end_balance_c : cfg.initial_balance * 100;
      const u = this.rng.int(cfg.income.u_min, cfg.income.u_max);
      const income = factorC * p.value_v + u * 100;
      const am = amnestyInfo(cfg, p.treatment, round);
      const prob = (p.treatment === 'T3' && t3) ? t3.p : cfg.base_audit_bp / 10000;
      this.db.prepare(`INSERT INTO decisions(room_id, participant_id, round, status, income_gen_c, start_balance_c, amnesty_available, amnesty_remaining, discount_bp, audit_prob, opened_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(r.id, p.id, round, 'pendiente', income, start, am ? 1 : 0, am ? am.remaining : null, am ? am.discount_bp : null, prob, nowIso());
    }
    this.db.prepare("UPDATE rooms SET current_round = ?, round_state = 'open' WHERE id = ?").run(round, r.id);
  }

  // Cierra la ronda si todas las personas activas resolvieron. force: el docente avanza.
  maybeClose(roomId, force = false) {
    const r = this.room(roomId);
    if (r.status !== 'playing') return;
    const round = r.current_round;
    if (r.round_state === 'open') {
      const waiting = this.db.prepare("SELECT COUNT(*) n FROM decisions d JOIN participants p ON p.id = d.participant_id WHERE d.room_id = ? AND d.round = ? AND d.status = 'pendiente' AND p.excluded = 0").get(roomId, round).n;
      if (waiting > 0 && !force) return;
      const pend = this.db.prepare("SELECT d.*, p.excluded FROM decisions d JOIN participants p ON p.id = d.participant_id WHERE d.room_id = ? AND d.round = ? AND d.status = 'pendiente'").all(roomId, round);
      for (const d of pend) this.markAbsentRow(d, d.excluded ? 'automatico (no esperado)' : 'docente');
      this.db.prepare("UPDATE rounds SET closed_at = ? WHERE room_id = ? AND round = ?").run(nowIso(), roomId, round);
      this.db.prepare("UPDATE rooms SET round_state = 'closed' WHERE id = ?").run(roomId);
      this.event(roomId, null, 'ronda_cerrada', { round });
      if (!r.config.auto_advance && !force) return;
    }
    if (round >= r.config.rounds) {
      this.db.prepare("UPDATE rooms SET status = 'survey' WHERE id = ?").run(roomId);
      this.event(roomId, null, 'juego_terminado', null);
    } else this.openRound(this.room(roomId), round + 1);
  }
  markAbsentRow(d, by) {
    this.db.prepare("UPDATE decisions SET status = 'ausente', end_balance_c = start_balance_c, absent_at = ?, absent_by = ? WHERE id = ? AND status = 'pendiente'").run(nowIso(), by, d.id);
    this.event(d.room_id, d.participant_id, 'ausente', { round: d.round, by });
  }

  markAbsent(roomId, pid) {
    this.db.tx(() => {
      const r = this.room(roomId);
      if (r.status !== 'playing' || r.round_state !== 'open') throw new GameError('No hay una ronda abierta');
      const p = this.db.prepare('SELECT * FROM participants WHERE room_id = ? AND pid = ?').get(roomId, pid);
      if (!p) throw new GameError('Participante no encontrado', 404);
      const d = this.decision(p.id, r.current_round);
      if (!d || d.status !== 'pendiente') throw new GameError('Esa persona ya resolvió esta ronda');
      this.markAbsentRow(d, 'docente');
      this.maybeClose(roomId);
    });
    this.runBots(roomId);
  }
  setExcluded(roomId, pid, excluded) {
    this.db.tx(() => {
      const p = this.db.prepare('SELECT * FROM participants WHERE room_id = ? AND pid = ?').get(roomId, pid);
      if (!p) throw new GameError('Participante no encontrado', 404);
      this.db.prepare('UPDATE participants SET excluded = ? WHERE id = ?').run(excluded ? 1 : 0, p.id);
      this.event(roomId, p.id, excluded ? 'no_esperar' : 'esperar', null);
      if (excluded) this.maybeClose(roomId);
    });
    this.runBots(roomId);
  }
  advance(roomId) {
    this.db.tx(() => {
      const r = this.room(roomId);
      if (r.status !== 'playing') throw new GameError('La partida no está en curso');
      this.maybeClose(roomId, true);
    });
    this.runBots(roomId);
  }
  finish(roomId) {
    return this.db.tx(() => {
      const r = this.room(roomId);
      if (r.status !== 'survey') throw new GameError('Solo se puede cerrar una sala en fase de cuestionario');
      this.db.prepare("UPDATE rooms SET status = 'finished', finished_at = ? WHERE id = ?").run(nowIso(), roomId);
      this.event(roomId, null, 'sala_cerrada', null);
    });
  }
  publish(roomId, flag) {
    const r = this.room(roomId);
    if (!['survey', 'finished'].includes(r.status)) throw new GameError('Los resultados se abren cuando termina el juego');
    this.db.prepare('UPDATE rooms SET results_published = ? WHERE id = ?').run(flag ? 1 : 0, roomId);
  }

  // ---------- decisiones del estudiante ----------
  ackInstructions(p) { this.db.prepare('UPDATE participants SET instructions_ack_at = COALESCE(instructions_ack_at, ?) WHERE id = ?').run(nowIso(), p.id); }
  ackAnnouncement(p) {
    const cur = this.db.prepare('SELECT * FROM participants WHERE id = ?').get(p.id);
    if (!cur.announcement_shown_at) throw new GameError('No hay aviso pendiente');
    if (!cur.announcement_ack_at) { this.db.prepare('UPDATE participants SET announcement_ack_at = ? WHERE id = ?').run(nowIso(), p.id); this.event(p.room_id, p.id, 'aviso_confirmado', null); }
  }

  decide(p0, body) {
    const res = this.db.tx(() => {
      const p = this.db.prepare('SELECT * FROM participants WHERE id = ?').get(p0.id);
      const r = this.room(p.room_id); const cfg = r.config;
      if (r.status !== 'playing') throw new GameError('No hay una ronda abierta', 409);
      const round = Number(body.round);
      const d = this.decision(p.id, round);
      if (!d) throw new GameError('Ronda no disponible', 409);
      if (d.status === 'decidida') return { ok: true, already: true, round };
      if (d.status === 'ausente') throw new GameError('Esta ronda quedó registrada como ausente', 409);
      if (round !== r.current_round || r.round_state !== 'open') throw new GameError('La ronda ya está cerrada', 409);
      if (!p.instructions_ack_at) throw new GameError('Primero lee las instrucciones', 409);
      if (round > cfg.announce_round && !p.announcement_ack_at) throw new GameError('Primero lee el aviso', 409);
      const declared = Number(body.declared);
      if (body.declared === null || body.declared === '' || !Number.isInteger(declared) || declared < 0 || declared > p.value_v) throw new GameError(`El valor declarado debe ser un número entero entre 0 y ${p.value_v}`);
      const elig = this.eligible(p, round, cfg.window);
      const eligibleTotal = elig.reduce((s, o) => s + this.pending(o), 0);
      const amnestyActive = !!d.amnesty_available && eligibleTotal > 0;
      let regularize = null;
      if (body.option !== undefined && body.regularize === undefined) body = { ...body, regularize: body.option };
      if (amnestyActive) {
        if (body.regularize !== 0 && body.regularize !== 1) throw new GameError('Elige «Regularizar» o «Continuar sin regularizar»');
        regularize = body.regularize;
      }
      let cash = d.start_balance_c + d.income_gen_c;
      this.mov(p, round, 'ingreso', d.income_gen_c, d.income_gen_c, null);
      const tax = mulBp(declared * 100, cfg.tax_bp);
      const correct = mulBp(p.value_v * 100, cfg.tax_bp);
      const omitted = correct - tax;
      cash -= tax; if (cash < 0) throw new GameError('Saldo insuficiente para el impuesto corriente', 500);
      this.mov(p, round, 'impuesto_corriente', tax, -tax, null);
      let paid = 0; let condoned = 0; let forgiven = 0;
      if (regularize === 1) {
        for (const ob of elig) {
          const pend = this.pending(ob);
          const due = mulBp(pend, 10000 - (d.discount_bp || 0));
          const pay = Math.min(cash, due);
          cash -= pay; paid += pay;
          if (pay === due) {
            const cond = pend - due; condoned += cond;
            const fineF = mulBp(pend, cfg.fine_bp); forgiven += fineF;
            this.db.prepare("UPDATE obligations SET paid_amnesty_c = paid_amnesty_c + ?, condoned_c = condoned_c + ?, closed_round = ?, close_reason = 'amnistia' WHERE id = ?").run(pay, cond, round, ob.id);
            if (pay > 0) this.mov(p, round, 'amnistia_principal_pagado', pay, -pay, ob);
            if (cond > 0) this.mov(p, round, 'amnistia_principal_condonado', cond, 0, ob);
            this.mov(p, round, 'amnistia_multa_perdonada', fineF, 0, ob);
          } else if (pay > 0) {
            this.db.prepare('UPDATE obligations SET paid_amnesty_c = paid_amnesty_c + ? WHERE id = ?').run(pay, ob.id);
            this.mov(p, round, 'amnistia_principal_pagado', pay, -pay, ob);
            const fineF = mulBp(pay, cfg.fine_bp); forgiven += fineF; this.mov(p, round, 'amnistia_multa_perdonada', fineF, 0, ob);
          }
        }
      }
      const u = this.rng.unit();
      const audited = u < d.audit_prob ? 1 : 0;
      let aP = 0; let aF = 0; let aU = 0;
      if (audited) {
        for (const ob0 of this.eligible(p, round, cfg.window)) {
          const principal = this.pending(ob0);
          const fine = mulBp(principal, cfg.fine_bp);
          const payP = Math.min(cash, principal); cash -= payP;
          const payF = Math.min(cash, fine); cash -= payF;
          aP += payP; aF += payF; aU += fine - payF;
          const closes = payP === principal;
          this.db.prepare(`UPDATE obligations SET paid_audit_c = paid_audit_c + ?${closes ? ", closed_round = ?, close_reason = 'auditoria'" : ''} WHERE id = ?`).run(...(closes ? [payP, round, ob0.id] : [payP, ob0.id]));
          if (payP > 0) this.mov(p, round, 'auditoria_principal', payP, -payP, ob0);
          if (payF > 0) this.mov(p, round, 'auditoria_multa', payF, -payF, ob0);
          if (fine - payF > 0) this.mov(p, round, 'auditoria_multa_no_cobrada', fine - payF, 0, ob0);
        }
      }
      if (omitted > 0) this.db.prepare('INSERT INTO obligations(room_id, participant_id, origin_round, principal_c) VALUES (?,?,?,?)').run(p.room_id, p.id, round, omitted);
      this.db.prepare(`UPDATE decisions SET status = 'decidida', income_c = ?, declared = ?, current_tax_c = ?, correct_tax_c = ?, omitted_c = ?, compliance = ?,
        eligible_c = ?, regularize = ?, arrears_paid_c = ?, condoned_c = ?, fine_forgiven_c = ?, audit_u = ?, audited = ?, audit_principal_c = ?, audit_fine_c = ?, audit_fine_unpaid_c = ?,
        end_balance_c = ?, decided_at = ? WHERE id = ? AND status = 'pendiente'`)
        .run(d.income_gen_c, declared, tax, correct, omitted, 100 * declared / p.value_v, eligibleTotal, regularize, paid, condoned, forgiven, u, audited, aP, aF, aU, cash, nowIso(), d.id);
      this.event(p.room_id, p.id, 'decision', { round });
      this.maybeClose(p.room_id);
      return { ok: true, round };
    });
    this.runBots(p0.room_id);
    return res;
  }

  reveal(p, round) {
    const d = this.decision(p.id, Number(round));
    if (!d || d.status !== 'decidida') throw new GameError('No hay decisión confirmada en esa ronda', 409);
    if (!d.revealed_at) this.db.prepare('UPDATE decisions SET revealed_at = ? WHERE id = ? AND revealed_at IS NULL').run(nowIso(), d.id);
    return this.resultView(p, this.decision(p.id, Number(round)));
  }
  dismiss(p, round) {
    const d = this.decision(p.id, Number(round));
    if (!d || !d.revealed_at) throw new GameError('Primero revisa si fuiste auditado/a', 409);
    if (!d.dismissed_at) this.db.prepare('UPDATE decisions SET dismissed_at = ? WHERE id = ?').run(nowIso(), d.id);
  }

  resultView(p, d) {
    const movs = this.db.prepare("SELECT * FROM movements WHERE participant_id = ? AND round = ? ORDER BY id").all(p.id, d.round);
    const byOrigin = {};
    for (const m of movs) {
      if (!m.type.startsWith('auditoria')) continue;
      const o = byOrigin[m.origin_round] ||= { origin_round: m.origin_round, principal_cobrado_c: 0, multa_c: 0, multa_no_cobrada_c: 0 };
      if (m.type === 'auditoria_principal') o.principal_cobrado_c += m.amount_c;
      if (m.type === 'auditoria_multa') o.multa_c += m.amount_c;
      if (m.type === 'auditoria_multa_no_cobrada') o.multa_no_cobrada_c += m.amount_c;
    }
    const detail = Object.values(byOrigin).map((o) => {
      const ob = this.db.prepare('SELECT * FROM obligations WHERE participant_id = ? AND origin_round = ?').get(p.id, o.origin_round);
      const od = this.decision(p.id, o.origin_round);
      return { ...o, impuesto_debido_c: od.correct_tax_c, pagado_en_origen_c: od.current_tax_c, saldo_pendiente_c: o.principal_cobrado_c + (ob ? this.pending(ob) : 0), total_cobrado_c: o.principal_cobrado_c + o.multa_c };
    });
    return { round: d.round, declared: d.declared, value_v: p.value_v, income_c: d.income_c, start_balance_c: d.start_balance_c, current_tax_c: d.current_tax_c,
      arrears_paid_c: d.arrears_paid_c, discounted_c: d.condoned_c, audited: !!d.audited, audit_prob: d.audit_prob,
      audit_principal_c: d.audit_principal_c, audit_fine_c: d.audit_fine_c, audit_fine_unpaid_c: d.audit_fine_unpaid_c, audit_detail: detail, end_balance_c: d.end_balance_c,
      discounted_text: d.condoned_c ? `Por el descuento de pronto pago se condonaron ${(d.condoned_c / 100).toLocaleString('es-BO', { minimumFractionDigits: 2 })} ECU de tu deuda (no es un pago).` : null };
  }

  history(p, currentRound) {
    const ds = this.db.prepare("SELECT * FROM decisions WHERE participant_id = ? AND status != 'pendiente' AND (status = 'ausente' OR dismissed_at IS NOT NULL OR revealed_at IS NOT NULL) ORDER BY round").all(p.id);
    const r = this.room(p.room_id); const w = r.config.window;
    const obs = this.db.prepare('SELECT * FROM obligations WHERE participant_id = ? ORDER BY origin_round').all(p.id).map((o) => {
      const pend = this.pending(o);
      let estado = o.closed_round ? (o.close_reason === 'amnistia' ? `cerrada (pagada en ronda ${o.closed_round})` : `cerrada (cobrada en auditoría, ronda ${o.closed_round})`)
        : (o.origin_round < currentRound - w ? 'fuera de ventana' : 'pendiente');
      return { origin_round: o.origin_round, principal_c: o.principal_c, pagado_voluntario_c: o.paid_amnesty_c, cobrado_auditoria_c: o.paid_audit_c, descontado_c: o.condoned_c, pendiente_c: pend, estado };
    });
    const movs = this.db.prepare('SELECT round, origin_round, type, amount_c, cash_effect_c FROM movements WHERE participant_id = ? ORDER BY id').all(p.id)
      .filter((m) => ds.some((d) => d.round === m.round && d.status === 'decidida' && d.revealed_at));
    return {
      rounds: ds.map((d) => d.status === 'ausente' ? { round: d.round, status: 'ausente', end_balance_c: d.end_balance_c }
        : { round: d.round, status: 'decidida', declared: d.declared, income_c: d.income_c, current_tax_c: d.current_tax_c, arrears_paid_c: d.arrears_paid_c,
          audited: d.revealed_at ? !!d.audited : null, audit_total_c: d.revealed_at ? d.audit_principal_c + d.audit_fine_c : null, end_balance_c: d.revealed_at ? d.end_balance_c : null }),
      obligations: obs, movements: movs,
    };
  }

  // Estado privado: solo lo que corresponde a esta persona en este momento.
  state(p0) {
    const p = this.db.prepare('SELECT * FROM participants WHERE id = ?').get(p0.id);
    const r = this.room(p.room_id); const cfg = r.config;
    const base = { pid: p.pid, room_code: r.code, seat: p.seat, ecu_simulados: cfg.incentives === 'simbolicos' };
    if (r.status === 'lobby' || r.status === 'assigned') return { ...base, screen: 'lobby' };
    const prop = { type: p.property_label, value_v: p.value_v };
    // 1) resultados pendientes de revisar
    const unrevealed = this.db.prepare("SELECT * FROM decisions WHERE participant_id = ? AND status = 'decidida' AND dismissed_at IS NULL ORDER BY round LIMIT 1").get(p.id);
    if (unrevealed) {
      if (!unrevealed.revealed_at) return { ...base, screen: 'reveal', round: unrevealed.round, property: prop };
      return { ...base, screen: 'result', round: unrevealed.round, property: prop, result: this.resultView(p, unrevealed) };
    }
    if (r.status === 'playing') {
      if (!p.instructions_ack_at) return { ...base, screen: 'instructions', property: prop, instructions: texts.instructions(cfg) };
      const ann = texts.announcement(cfg, p.treatment);
      const d12 = this.decision(p.id, cfg.announce_round);
      const pastAnnounce = r.current_round > cfg.announce_round || (d12 && d12.status !== 'pendiente');
      if (ann && pastAnnounce && !p.announcement_ack_at) {
        if (!p.announcement_shown_at) { this.db.prepare('UPDATE participants SET announcement_shown_at = ? WHERE id = ?').run(nowIso(), p.id); this.event(r.id, p.id, 'aviso_mostrado', { round: cfg.announce_round, current_round: r.current_round }); }
        return { ...base, screen: 'announcement', announcement: ann };
      }
      const d = this.decision(p.id, r.current_round);
      if (d && d.status === 'pendiente' && r.round_state === 'open') {
        const elig = this.eligible(p, d.round, cfg.window);
        const total = elig.reduce((s, o) => s + this.pending(o), 0);
        let amnesty = null;
        if (d.amnesty_available) {
          const info = { remaining: d.amnesty_remaining, discount_bp: d.discount_bp || 0 };
          amnesty = { ...texts.reminder(cfg, p.treatment, d.round, info), eligible_total_c: total, discount_bp: info.discount_bp,
            to_pay_c: elig.reduce((s, o) => s + mulBp(this.pending(o), 10000 - info.discount_bp), 0),
            detail: elig.map((o) => ({ origin_round: o.origin_round, pendiente_c: this.pending(o), a_pagar_c: mulBp(this.pending(o), 10000 - info.discount_bp) })),
            requires_choice: total > 0, to_pay_label: 'Total a pagar si regularizas:', no_debt_text: 'No tienes deudas pendientes que se puedan regularizar en esta ronda.' };
        }
        return { ...base, screen: 'decide', round: d.round, property: prop, income_c: d.income_gen_c, start_balance_c: d.start_balance_c,
          tax_bp: cfg.tax_bp, audit_prob: d.audit_prob, amnesty, history: this.history(p, d.round) };
      }
      if (d && d.status === 'ausente') return { ...base, screen: 'absent', round: d.round, property: prop, history: this.history(p, r.current_round) };
      return { ...base, screen: 'waiting', round: r.current_round, property: prop, history: this.history(p, r.current_round) };
    }
    // fin del juego
    const last = this.db.prepare("SELECT end_balance_c FROM decisions WHERE participant_id = ? AND status != 'pendiente' ORDER BY round DESC LIMIT 1").get(p.id);
    const final = last ? last.end_balance_c : cfg.initial_balance * 100;
    const fin = { final_balance_c: final, bs: final / 100 / cfg.ecu_per_bs, ecu_per_bs: cfg.ecu_per_bs, symbolic: cfg.incentives === 'simbolicos' };
    if (r.status === 'survey' && !p.survey_done_at) return { ...base, screen: 'survey', final: fin, survey: { version: survey.SURVEY_VERSION, blocks: survey.BLOCKS, questions: survey.questions(cfg) } };
    return { ...base, screen: 'done', final: fin, survey_done: !!p.survey_done_at, results_published: !!r.results_published && !!p.survey_done_at };
  }

  submitSurvey(p0, answers) {
    return this.db.tx(() => {
      const p = this.db.prepare('SELECT * FROM participants WHERE id = ?').get(p0.id);
      const r = this.room(p.room_id);
      if (p.survey_done_at) return { ok: true, already: true };
      if (r.status !== 'survey') throw new GameError('El cuestionario no está disponible', 409);
      const rows = survey.validateAnswers(r.config, answers);
      const at = nowIso();
      const ins = this.db.prepare('INSERT INTO survey_answers(room_id, participant_id, code, value, value_label, missing, other_text, scale_points, scale_direction, survey_version, answered_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
      ins.run(r.id, p.id, '0', p.pid + (p.seat ? ` | puesto ${p.seat}` : ''), 'identificador de participante (seudónimo | puesto)', 0, null, null, null, survey.SURVEY_VERSION, at);
      ins.run(r.id, p.id, '1', r.code, 'identificador de sala', 0, null, null, null, survey.SURVEY_VERSION, at);
      for (const a of rows) ins.run(r.id, p.id, a.code, a.value, a.value_label, a.missing, a.other_text, a.q.scale || null, a.q.direction || null, survey.SURVEY_VERSION, at);
      this.db.prepare('UPDATE participants SET survey_done_at = ? WHERE id = ?').run(at, p.id);
      this.event(r.id, p.id, 'cuestionario', null);
      return { ok: true };
    });
  }

  // ---------- participantes simulados (solo salas de simulación/prueba) ----------
  addBots(roomId, n) {
    const r = this.room(roomId);
    if (r.kind === 'clase') throw new GameError('Las simulaciones se ejecutan en salas aparte (tipo simulación o prueba)');
    n = Math.max(1, Math.min(200, Number(n) || 0));
    for (let i = 0; i < n; i++) this.join(r.code, null, true);
    return n;
  }
  runBots(roomId) {
    if (this._inBots) return;
    this._inBots = true;
    try { this._runBots(roomId); } finally { this._inBots = false; }
  }
  _runBots(roomId) {
    for (let guard = 0; guard < 10000; guard++) {
      const r = this.room(roomId);
      if (r.kind === 'clase') return;
      if (r.status === 'playing' && r.round_state === 'open') {
        const bot = this.db.prepare("SELECT p.* FROM decisions d JOIN participants p ON p.id = d.participant_id WHERE d.room_id = ? AND d.round = ? AND d.status = 'pendiente' AND p.is_bot = 1 LIMIT 1").get(roomId, r.current_round);
        if (!bot) return;
        this.botDecide(bot, r);
        continue;
      }
      if (r.status === 'survey') {
        const bot = this.db.prepare('SELECT * FROM participants WHERE room_id = ? AND is_bot = 1 AND survey_done_at IS NULL LIMIT 1').get(roomId);
        if (!bot) return;
        this.submitSurvey(bot, this.botAnswers(r.config)); continue;
      }
      return;
    }
  }
  botDecide(bot, r) {
    const cfg = r.config;
    this.ackInstructions(bot);
    if (r.current_round > cfg.announce_round && texts.announcement(cfg, bot.treatment) && !bot.announcement_ack_at) {
      this.db.prepare('UPDATE participants SET announcement_shown_at = COALESCE(announcement_shown_at, ?), announcement_ack_at = ? WHERE id = ?').run(nowIso(), nowIso(), bot.id);
    }
    const x = this.rng.unit();
    const frac = x < 0.3 ? 1 : x < 0.4 ? 0 : this.rng.unit();
    const declared = Math.round(bot.value_v * frac);
    const d = this.decision(bot.id, r.current_round);
    const regularize = d.amnesty_available ? (this.rng.unit() < 0.6 ? 1 : 0) : null;
    this.decide(bot, { round: r.current_round, declared, regularize: this.eligible(bot, r.current_round, cfg.window).length ? regularize : null });
    const done = this.decision(bot.id, r.current_round);
    if (done && done.status === 'decidida') this.db.prepare('UPDATE decisions SET revealed_at = ?, dismissed_at = ? WHERE id = ?').run(nowIso(), nowIso(), done.id);
  }
  botAnswers(cfg) {
    const a = {};
    for (const q of survey.questions(cfg)) {
      if (q.optional && this.rng.unit() < 0.2) continue;
      if (q.type === 'choice') a[q.code] = q.options[this.rng.int(0, q.options.length - 1)].value;
      else if (q.type === 'text') a[q.code] = 'Estudiante';
      else a[q.code] = this.rng.int(q.min, q.max);
      if (q.other && a[q.code] === q.other) a[q.code + '_otro'] = 'Simulado';
    }
    return a;
  }
}

module.exports = { Engine, GameError, TREATMENTS, sha };
