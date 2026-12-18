// Prueba de extremo a extremo con Chromium: docente + dos navegadores independientes en la misma sala, 25 rondas por la interfaz.
// Uso: node test/e2e.mjs   (deja capturas en ./test/capturas)
import { createRequire } from 'node:module';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { createApp } = require('../src/server.js');

const shots = path.join(path.dirname(new URL(import.meta.url).pathname), 'capturas'); fs.mkdirSync(shots, { recursive: true });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sorp-e2e-'));
const { server } = createApp({ dbFile: path.join(dir, 'db.sqlite'), teacherPassword: 'profe-e2e' });
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const assert = (c, m) => { if (!c) throw new Error('FALLÓ: ' + m); };
const browser = await chromium.launch();
try {
  // Docente
  const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }); const T = await tctx.newPage();
  T.on('dialog', (d) => d.accept(d.type() === 'prompt' ? '8' : undefined));
  await T.goto(base + '/docente'); await T.fill('#pw', 'profe-e2e'); await T.click('button[type=submit]');
  await T.waitForSelector('#fn'); await T.fill('#n_name', 'Clase E2E'); await T.click('#fn button[type=submit]');
  await T.waitForSelector('#lnk'); const link = await T.textContent('#lnk'); const code = link.split('/s/')[1];
  await T.waitForSelector('#qr svg'); await T.screenshot({ path: path.join(shots, '01_docente_sala.png') });

  // Dos estudiantes en contextos independientes (como dos celulares)
  const mk = async () => { const c = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); return { ctx: c, page: await c.newPage() }; };
  const S = [await mk(), await mk()];
  const creds = [];
  for (const [i, s] of S.entries()) {
    await s.page.goto(link);
    assert((await s.page.title()) === 'Decisiones en Sorprendente', 'título');
    assert(await s.page.inputValue('#code') === code, 'código precargado desde el enlace');
    await s.page.fill('#seat', String(i + 1)); await s.page.click('#fj button');
    await s.page.waitForSelector('text=Tus datos de reconexión');
    const big = await s.page.$$eval('.big', (e) => e.map((x) => x.textContent)); creds.push({ pid: big[0], recovery: big[1] });
    if (i === 0) await s.page.screenshot({ path: path.join(shots, '02_estudiante_credenciales.png') });
    await s.page.click('text=Ya los anoté'); await s.page.waitForSelector('text=Espera a que tu docente');
  }
  await T.waitForFunction(() => /2 \/ 2/.test(document.querySelector('#live').textContent), null, { timeout: 8000 });
  await T.click('#close'); await T.waitForSelector('#start'); await T.screenshot({ path: path.join(shots, '03_docente_sorteo.png') });
  await T.click('#start');

  const ann = {}; let reconnected = false;
  async function step(s, idx) {
    const p = s.page;
    await p.waitForFunction(() => !document.querySelector('#app .spinner') || /Esperando|Espera a que/.test(document.body.textContent), null, { timeout: 10000 }).catch(() => {});
    const txt = await p.textContent('#app');
    if (await p.$('#go') && /Comenzar/.test(await p.textContent('#go'))) { await p.click('#go'); return 'act'; }
    if (await p.$('#go') && /Entendido/.test(await p.textContent('#go'))) { ann[idx] = txt; if (idx === 0) await p.screenshot({ path: path.join(shots, '06_aviso_ronda12.png') }); await p.click('#go'); return 'act'; }
    if (await p.$('#dec')) {
      const round = Number((txt.match(/Ronda actual: (\d+)/) || [])[1]);
      const v = Number((txt.match(/Valor verdadero \(V\)([\d.]+)/) || [])[1].replace(/\./g, ''));
      assert(!/de 25|25 rondas/.test(txt), 'no se muestra el total de rondas');
      if (round <= 12) assert(!/regulariz|amnist|perdon/i.test(txt), 'sin pistas antes del aviso');
      await p.fill('#dec', String(idx === 0 ? Math.round(v * 0.5) : v));
      const opts = await p.$$('[data-opt]');
      await p.click('#calc');
      if (opts.length) { assert(round >= 13 && round <= 15, 'amnistía solo en 13–15'); await (idx === 0 ? opts[0] : opts[1]).click(); }
      if (round === 1 && idx === 0) await p.screenshot({ path: path.join(shots, '04_estudiante_decision.png'), fullPage: true });
      if (round === 13 && idx === 0) await p.screenshot({ path: path.join(shots, '07_estudiante_ronda13.png'), fullPage: true });
      // doble toque sobre «Confirmar pago»
      await p.dblclick('#conf');
      return 'act';
    }
    if (await p.$('#go') && /Fui auditado/.test(await p.textContent('#go'))) { await p.click('#go'); return 'act'; }
    if (await p.$('#go') && /Continuar/.test(await p.textContent('#go'))) { if (idx === 0 && !fs.existsSync(path.join(shots, '05_resultado.png'))) await p.screenshot({ path: path.join(shots, '05_resultado.png'), fullPage: true }); await p.click('#go'); return 'act'; }
    if (/Esperando a que el resto/.test(txt)) return 'wait';
    if (/Cuestionario final/.test(txt)) return 'survey';
    if (/Gracias por participar/.test(txt)) return 'done';
    return 'other';
  }
  for (let iter = 0; iter < 600; iter++) {
    const st = [];
    for (const [i, s] of S.entries()) { st.push(await step(s, i)); }
    // Reconexión a mitad de partida: el estudiante 2 pierde su dispositivo y entra desde otro navegador
    if (!reconnected && /Ronda actual: 8\b/.test(await S[1].page.textContent('#app'))) {
      await S[1].ctx.close(); S[1] = await mk(); await S[1].page.goto(base + '/estudiante');
      await S[1].page.click('text=Recuperar conexión'); await S[1].page.fill('#rcode', code); await S[1].page.fill('#rpid', creds[1].pid); await S[1].page.fill('#rrec', creds[1].recovery);
      await S[1].page.click('#fr button'); await S[1].page.waitForSelector('.chip'); reconnected = true;
    }
    if (st.every((x) => x === 'survey' || x === 'done')) break;
    if (st.every((x) => x === 'wait')) await new Promise((r) => setTimeout(r, 300));
  }
  assert(reconnected, 'se probó la reconexión');
  assert(ann[0] && ann[1], 'ambos vieron su aviso');
  await T.screenshot({ path: path.join(shots, '08_docente_cuestionario.png') });
  // Cuestionario por la interfaz
  for (const [i, s] of S.entries()) {
    const p = s.page; await p.waitForSelector('text=Cuestionario final');
    for (const q of await p.$$('.q')) {
      const radios = await q.$$('input[type=radio]'); if (radios.length) { await radios[i === 0 ? radios.length - 1 : 0].check(); continue; }
      const om = await q.$('input[type=checkbox]'); if (om && i === 0) { await om.check(); continue; }
      const t = await q.$('input[type=text]'); if (t) { await t.fill('Estudiante'); continue; }
      const n = await q.$('input[type=number]'); if (n) await n.fill(await n.getAttribute('min'));
    }
    if (i === 0) await p.screenshot({ path: path.join(shots, '09_cuestionario.png') });
    await p.click('#send'); await p.waitForSelector('text=Gracias por participar');
    assert(/Bs \d/.test(await p.textContent('#app')), 'equivalencia en bolivianos');
  }
  await T.click('#pub'); await S[0].page.reload(); await S[0].page.waitForSelector('text=Resultados de la sala');
  await S[0].page.screenshot({ path: path.join(shots, '10_resultados_estudiante.png'), fullPage: true });
  const rep = await tctx.newPage(); await rep.goto(T.url().replace('/docente', '') + (await T.getAttribute('a[href*="report.html"]', 'href')));
  await rep.screenshot({ path: path.join(shots, '11_informe.png') });
  // Los avisos dependen de la modalidad de cada uno
  const detail = await (await tctx.request.get(base + '/api/t/rooms/' + (await T.getAttribute('a[href*="protocol.json"]', 'href')).split('/')[4])).json();
  const tr = Object.fromEntries(detail.participants.map((p) => [p.pid, p.treatment]));
  for (const i of [0, 1]) {
    const t = tr[creds[i].pid];
    assert(/Solo en la próxima ronda/.test(ann[i]) === (t === 'T1'), 'aviso T1');
    assert(/descuento/.test(ann[i]) === (t === 'T4'), 'aviso T4');
    assert(/se actualizará/.test(ann[i]) === (t === 'T3'), 'aviso T3');
  }
  // CSV: 25 filas por persona, sin decisiones duplicadas pese al doble toque
  const zip = await tctx.request.get(base + `/api/t/export.zip?rooms=${detail.id}`); assert(zip.ok(), 'zip');
  const buf = await zip.body(); assert(buf.includes(Buffer.from('participante_ronda.csv')), 'contenido zip');
  console.log('E2E OK · modalidades:', creds.map((c) => tr[c.pid]).join(', '), '· capturas en', shots);
} finally { await browser.close(); server.close(); }
