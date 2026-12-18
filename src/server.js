'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const QRCode = require('qrcode');
const { openDb } = require('./db');
const { Engine, GameError, sha } = require('./engine');
const { defaultConfig, protocolCard, T4_VERSIONS } = require('./config');
const { analyze } = require('./stats');
const { buildReport, studentSummary } = require('./report');
const { buildExport } = require('./export');

const ROOT = path.join(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const PRIV = path.join(ROOT, 'private');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function createApp(opts = {}) {
  const db = openDb(opts.dbFile || path.join(process.env.DATA_DIR || path.join(ROOT, 'data'), 'sorprendente.sqlite'));
  const engine = new Engine(db, opts);
  const password = opts.teacherPassword || process.env.TEACHER_PASSWORD;
  if (!password) throw new Error('Defina TEACHER_PASSWORD');
  const baseUrl = opts.baseUrl || process.env.PUBLIC_URL || null;
  const attempts = new Map();

  const send = (res, status, body, type = 'application/json; charset=utf-8', extra = {}) => {
    const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'SAMEORIGIN', ...extra });
    res.end(data);
  };
  const readBody = (req) => new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 1e6) { reject(new GameError('Solicitud demasiado grande', 413)); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { if (!chunks.length) return resolve({}); try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new GameError('JSON no válido')); } });
    req.on('error', reject);
  });
  const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((x) => x[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
  const isTeacher = (req) => {
    const t = cookies(req).doc_sess; if (!t) return false;
    const row = db.prepare('SELECT * FROM teacher_sessions WHERE token_hash = ?').get(sha(t));
    return !!row && row.expires_at > new Date().toISOString();
  };
  const origin = (req) => baseUrl || `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers['x-forwarded-host'] || req.headers.host}`;
  const roomSummary = (r) => {
    const n = db.prepare('SELECT COUNT(*) n FROM participants WHERE room_id = ?').get(r.id).n;
    return { id: r.id, code: r.code, name: r.name, kind: r.kind, status: r.status, current_round: r.current_round, round_state: r.round_state, participants: n, created_at: r.created_at, results_published: !!r.results_published };
  };
  const roomDetail = (id, req) => {
    const r = engine.room(id);
    const now = Date.now();
    const ps = engine.participants(id).map((p) => {
      const d = r.current_round ? engine.decision(p.id, r.current_round) : null;
      return { pid: p.pid, seat: p.seat, bot: !!p.is_bot, treatment: p.treatment, property: p.property_label, value_v: p.value_v, connected: !!p.last_seen && now - Date.parse(p.last_seen) < 20000,
        excluded: !!p.excluded, round_status: d ? d.status : null, survey_done: !!p.survey_done_at, announcement_ack: !!p.announcement_ack_at };
    });
    const counts = { total: ps.length, connected: ps.filter((p) => p.connected).length, decided: ps.filter((p) => p.round_status === 'decidida').length, absent: ps.filter((p) => p.round_status === 'ausente').length,
      pending: ps.filter((p) => p.round_status === 'pendiente').length, waiting_for: ps.filter((p) => p.round_status === 'pendiente' && !p.excluded).length, survey_done: ps.filter((p) => p.survey_done).length };
    const link = `${origin(req)}/s/${r.code}`;
    return { ...roomSummary(r), config: r.config, config_locked_at: r.config_locked_at, assignment: r.assignment_json ? JSON.parse(r.assignment_json) : null, participants: ps, counts, link, protocol: protocolCard(r.config, r), total_rounds: r.config.rounds };
  };
  const roomIdsParam = (u) => (u.searchParams.get('rooms') || '').split(',').map(Number).filter((x) => x > 0);

  const toolbar = (id, q) => `<div class="noprint" style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap"><button onclick="print()">Imprimir / guardar PDF</button><a href="/api/t/export.zip?${q}">Descargar ZIP (CSV)</a></div>`;

  async function route(req, res, u) {
    const p = u.pathname; const m = req.method;
    // ---------- páginas ----------
    if (m === 'GET' && (p === '/' || p === '/index.html')) return file(res, path.join(PUB, 'index.html'));
    if (m === 'GET' && (p === '/estudiante' || /^\/s\/[A-Za-z0-9]{4,8}$/.test(p))) return file(res, path.join(PUB, 'estudiante.html'));
    if (m === 'GET' && p.startsWith('/static/')) { const f = path.join(PUB, path.normalize(p.slice(8)).replace(/^(\.\.[/\\])+/, '')); if (f.startsWith(PUB)) return file(res, f); }
    if (m === 'GET' && p === '/docente') return file(res, path.join(PUB, isTeacher(req) ? '../private/docente.html' : 'docente-login.html'));
    if (m === 'GET' && p.startsWith('/docente/static/')) { // recursos docentes solo con sesión (protegen la sorpresa)
      if (!isTeacher(req)) return send(res, 401, 'No autorizado', 'text/plain; charset=utf-8');
      const f = path.join(PRIV, path.normalize(p.slice(16)).replace(/^(\.\.[/\\])+/, '')); if (f.startsWith(PRIV)) return file(res, f);
    }
    if (m === 'GET' && p === '/healthz') return send(res, 200, { ok: true });

    // ---------- docente ----------
    if (m === 'POST' && p === '/api/teacher/login') {
      const ip = req.socket.remoteAddress; const a = attempts.get(ip) || { n: 0, t: Date.now() };
      if (Date.now() - a.t > 10 * 60000) { a.n = 0; a.t = Date.now(); }
      if (a.n >= 20) throw new GameError('Demasiados intentos; espere unos minutos', 429);
      const b = await readBody(req);
      const ok = typeof b.password === 'string' && b.password.length === password.length && crypto.timingSafeEqual(Buffer.from(b.password), Buffer.from(password));
      if (!ok) { a.n++; attempts.set(ip, a); throw new GameError('Contraseña incorrecta', 401); }
      const tok = crypto.randomBytes(32).toString('base64url');
      db.prepare('INSERT INTO teacher_sessions(token_hash, created_at, expires_at) VALUES (?,?,?)').run(sha(tok), new Date().toISOString(), new Date(Date.now() + 12 * 3600e3).toISOString());
      const secure = (req.headers['x-forwarded-proto'] === 'https' || (baseUrl || '').startsWith('https')) ? '; Secure' : '';
      return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': `doc_sess=${tok}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${secure}` });
    }
    if (m === 'POST' && p === '/api/teacher/logout') { const t = cookies(req).doc_sess; if (t) db.prepare('DELETE FROM teacher_sessions WHERE token_hash = ?').run(sha(t)); return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': 'doc_sess=; Path=/; Max-Age=0' }); }
    if (p.startsWith('/api/t/')) {
      if (!isTeacher(req)) throw new GameError('Acceso exclusivo del docente', 401);
      if (m !== 'GET' && req.headers['x-requested-with'] !== 'docente') throw new GameError('Solicitud no permitida', 403);
      const seg = p.split('/').slice(3); // ['rooms', id, action, ...]
      if (m === 'GET' && p === '/api/t/defaults') return send(res, 200, { config: defaultConfig(), t4_versions: T4_VERSIONS });
      if (m === 'GET' && p === '/api/t/rooms') return send(res, 200, db.prepare('SELECT * FROM rooms ORDER BY id DESC').all().map(roomSummary));
      if (m === 'POST' && p === '/api/t/rooms') { const b = await readBody(req); const r = engine.createRoom(b); return send(res, 200, roomDetail(r.id, req)); }
      if (m === 'GET' && p === '/api/t/report.html') { const ids = roomIdsParam(u); if (!ids.length) throw new GameError('Indique salas');
        const rooms = ids.map((i) => engine.room(i)); const st = analyze(db, ids);
        return send(res, 200, buildReport(st, rooms.map((r) => protocolCard(r.config, r)), { projection: u.searchParams.get('proyeccion') === '1', noProtocol: u.searchParams.get('proyeccion') === '1', toolbar: toolbar(null, `rooms=${ids.join(',')}`), title: ids.length > 1 ? 'Informe combinado' : `Informe de la sala ${rooms[0].code}` }), TYPES['.html']); }
      if (m === 'GET' && p === '/api/t/export.zip') { const ids = roomIdsParam(u); if (!ids.length) throw new GameError('Indique salas'); ids.forEach((i) => engine.room(i));
        const zip = Buffer.from(buildExport(db, engine, ids)); return send(res, 200, zip, 'application/zip', { 'Content-Disposition': `attachment; filename="sorprendente_${ids.join('-')}_${new Date().toISOString().slice(0, 10)}.zip"` }); }
      if (seg[0] === 'rooms' && seg[1]) {
        const id = Number(seg[1]); const act = seg[2];
        if (m === 'GET' && !act) return send(res, 200, roomDetail(id, req));
        if (m === 'GET' && act === 'qr.svg') { const d = roomDetail(id, req); return send(res, 200, await QRCode.toString(d.link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }), TYPES['.svg']); }
        if (m === 'GET' && act === 'protocol.json') return send(res, 200, JSON.stringify(roomDetail(id, req).protocol, null, 2), 'application/json; charset=utf-8', { 'Content-Disposition': 'attachment; filename="protocolo.json"' });
        if (m === 'GET' && act === 'stats') return send(res, 200, analyze(db, [id]));
        const b = m === 'POST' || m === 'PUT' ? await readBody(req) : {};
        if (m === 'PUT' && act === 'config') { engine.updateConfig(id, b.config); return send(res, 200, roomDetail(id, req)); }
        if (m === 'POST' && act === 'close-enrollment') { engine.closeEnrollment(id); return send(res, 200, roomDetail(id, req)); }
        if (m === 'POST' && act === 'start') { engine.start(id); return send(res, 200, roomDetail(id, req)); }
        if (m === 'POST' && act === 'advance') { engine.advance(id); return send(res, 200, roomDetail(id, req)); }
        if (m === 'POST' && act === 'finish') { engine.finish(id); return send(res, 200, roomDetail(id, req)); }
        if (m === 'POST' && act === 'publish') { engine.publish(id, !!b.published); return send(res, 200, roomDetail(id, req)); }
        if (m === 'POST' && act === 'bots') { engine.addBots(id, b.n); return send(res, 200, roomDetail(id, req)); }
        if (m === 'POST' && act === 'participants' && seg[3] && seg[4] === 'absent') { engine.markAbsent(id, seg[3]); return send(res, 200, roomDetail(id, req)); }
        if (m === 'POST' && act === 'participants' && seg[3] && seg[4] === 'exclude') { engine.setExcluded(id, seg[3], !!b.excluded); return send(res, 200, roomDetail(id, req)); }
      }
      throw new GameError('Ruta no encontrada', 404);
    }

    // ---------- estudiante ----------
    if (p.startsWith('/api/s/')) {
      if (m === 'POST' && p === '/api/s/join') { const b = await readBody(req); return send(res, 200, engine.join(b.code, b.seat)); }
      if (m === 'POST' && p === '/api/s/rejoin') { const b = await readBody(req); return send(res, 200, engine.rejoin(b.code, b.pid, b.recovery)); }
      const part = engine.auth(req.headers['x-participant-token']);
      if (m === 'GET' && p === '/api/s/state') return send(res, 200, engine.state(part));
      const b = m === 'POST' ? await readBody(req) : {};
      if (m === 'POST' && p === '/api/s/ack-instructions') { engine.ackInstructions(part); return send(res, 200, engine.state(part)); }
      if (m === 'POST' && p === '/api/s/ack-announcement') { engine.ackAnnouncement(part); return send(res, 200, engine.state(part)); }
      if (m === 'POST' && p === '/api/s/decide') { engine.decide(part, b); return send(res, 200, engine.state(part)); }
      if (m === 'POST' && p === '/api/s/reveal') { engine.reveal(part, b.round); return send(res, 200, engine.state(part)); }
      if (m === 'POST' && p === '/api/s/dismiss') { engine.dismiss(part, b.round); return send(res, 200, engine.state(part)); }
      if (m === 'POST' && p === '/api/s/survey') { engine.submitSurvey(part, b.answers); return send(res, 200, engine.state(part)); }
      if (m === 'GET' && p === '/api/s/results') {
        const r = engine.room(part.room_id); const cur = db.prepare('SELECT survey_done_at FROM participants WHERE id = ?').get(part.id);
        if (!r.results_published || !cur.survey_done_at) throw new GameError('Los resultados aún no están disponibles', 403);
        return send(res, 200, { html: studentSummary(analyze(db, [r.id])) });
      }
      throw new GameError('Ruta no encontrada', 404);
    }
    send(res, 404, 'No encontrado', 'text/plain; charset=utf-8');
  }

  function file(res, f) {
    fs.readFile(f, (err, data) => {
      if (err) return send(res, 404, 'No encontrado', 'text/plain; charset=utf-8');
      send(res, 200, data, TYPES[path.extname(f)] || 'application/octet-stream');
    });
  }

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    route(req, res, u).catch((e) => {
      const known = e instanceof GameError || e.expose;
      if (!known) console.error(e);
      if (!res.headersSent) send(res, known ? e.status || 400 : 500, { error: known ? e.message : 'Error interno' });
    });
  });
  return { server, db, engine };
}

if (require.main === module) {
  let pw = process.env.TEACHER_PASSWORD;
  if (!pw) { pw = crypto.randomBytes(6).toString('base64url'); console.log(`\n  TEACHER_PASSWORD no definida. Contraseña temporal del docente: ${pw}\n`); }
  const { server } = createApp({ teacherPassword: pw });
  const port = Number(process.env.PORT || 3000);
  server.listen(port, () => console.log(`Decisiones en Sorprendente escuchando en http://localhost:${port}  (docente: /docente, estudiantes: /estudiante)`));
}
module.exports = { createApp };
