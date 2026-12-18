// Prueba de la versión HTML abierta como archivo local en Chromium: docente genera códigos, dos estudiantes juegan 25 rondas
// en navegadores independientes, entregan resultados y el docente obtiene informe y ZIP.
// Uso: node html/build.js && node test/e2e-html.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = path.dirname(new URL(import.meta.url).pathname);
const file = 'file://' + path.join(here, '..', 'docs', 'index.html');
const shots = path.join(here, 'capturas-html'); fs.mkdirSync(shots, { recursive: true });
const assert = (c, m) => { if (!c) throw new Error('FALLÓ: ' + m); };
const browser = await chromium.launch();
const errors = [];
try {
  const tctx = await browser.newContext({ viewport: { width: 1200, height: 900 }, acceptDownloads: true });
  const T = await tctx.newPage(); T.on('pageerror', (e) => errors.push(e.message)); T.on('dialog', (d) => d.accept());
  await T.goto(file);
  assert(!/amnist|perdon|regulariz/i.test(await T.innerText('body')), 'portada sin pistas');
  await T.click('text=Docente'); await T.click('#nueva');
  await T.fill('#n_name', 'Clase HTML'); await T.fill('#n_n', '2'); await T.click('#f button[type=submit]');
  await T.waitForSelector('#codes', { state: 'attached' });
  await T.click('text=Lista de códigos'); await T.check('#showT');
  const seats = await T.$$eval('#codes tbody tr', (rs) => rs.map((r) => ({ code: r.querySelector('code').textContent, t: r.querySelectorAll('td')[2].textContent })));
  await T.screenshot({ path: path.join(shots, '01_docente.png'), fullPage: true });

  const results = [];
  for (const [i, s] of seats.entries()) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(file); await p.click('text=Estudiante'); await p.fill('#c', s.code.toLowerCase()); await p.click('#f button');
    let ann = null; let reloaded = false;
    for (let guard = 0; guard < 400; guard++) {
      const txt = await p.textContent('#app');
      const go = await p.$('#go'); const gt = go ? await go.textContent() : '';
      if (/Comenzar|Continuar|Fui auditado/.test(gt)) { await go.click(); continue; }
      if (/Entendido/.test(gt)) { ann = txt; if (i === 0) await p.screenshot({ path: path.join(shots, '03_aviso.png') }); await go.click(); continue; }
      if (await p.$('#dec')) {
        const round = Number(txt.match(/Ronda actual: (\d+)/)[1]); const v = Number(txt.match(/Valor verdadero \(V\)([\d.]+)/)[1].replace(/\./g, ''));
        if (round <= 12) assert(!/regulariz|perdon/i.test(txt), 'sin pistas antes del aviso');
        await p.fill('#dec', String(i === 0 ? Math.round(v / 2) : v)); await p.click('#calc');
        const opts = await p.$$('[data-opt]'); if (opts.length) await opts[0].click();
        if (round === 1 && i === 0) await p.screenshot({ path: path.join(shots, '02_decision.png'), fullPage: true });
        if (round === 7 && i === 0 && !reloaded) { reloaded = true; await p.reload(); continue; } // recarga a mitad: debe continuar
        await p.dblclick('#conf'); continue;
      }
      break;
    }
    assert(ann, 'vio el aviso');
    assert(/Solo en la próxima ronda/.test(ann) === (s.t === 'T1') && /descuento/.test(ann) === (s.t === 'T4') && /tu propia evasión/.test(ann) === (s.t === 'T3'), 'aviso de su modalidad');
    await p.waitForSelector('text=Cuestionario final');
    for (const q of await p.$$('.q')) {
      const radios = await q.$$('input[type=radio]'); if (radios.length) { await radios[0].check(); continue; }
      const om = await q.$('input[type=checkbox]'); if (om) { await om.check(); continue; }
      const n = await q.$('input[type=number]'); if (n) await n.fill(await n.getAttribute('min'));
    }
    await p.click('#send'); await p.waitForSelector('text=Entrega tus resultados');
    if (i === 0) await p.screenshot({ path: path.join(shots, '04_final.png'), fullPage: true });
    results.push(await p.inputValue('#rt'));
    if (i === 1) { const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#dl')]); results[1] = fs.readFileSync(await dl.path(), 'utf8'); }
    await ctx.close();
  }
  // Docente importa: uno pegado y otro como archivo
  await T.fill('#paste', results[0]); await T.click('#addp');
  const f = path.join(shots, 'resultado2.json'); fs.writeFileSync(f, results[1]); await T.setInputFiles('#files', f);
  await T.waitForFunction(() => /Resultados recibidos: 2/.test(document.body.textContent));
  const [rep] = await Promise.all([tctx.waitForEvent('page'), T.click('#rep')]);
  await rep.waitForLoadState(); assert(/Cumplimiento por ronda/.test(await rep.textContent('body')), 'informe');
  await rep.screenshot({ path: path.join(shots, '05_informe.png') });
  const [dz] = await Promise.all([T.waitForEvent('download'), T.click('#zip')]);
  const zip = fs.readFileSync(await dz.path()); assert(zip.includes(Buffer.from('participante_ronda.csv')) && zip.includes(Buffer.from('conciliacion.csv')), 'zip');
  assert(!errors.length, 'errores de JavaScript: ' + errors.join('; '));
  console.log('E2E HTML OK · modalidades:', seats.map((s) => s.t).join(', '), '· capturas en', shots);
} finally { await browser.close(); }
