'use strict';
// Genera docs/index.html: la versión HTML de un solo archivo (sin servidor) a partir de src/ y html/app.js.
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const MODS = ['money', 'config', 'texts', 'survey', 'panel', 'stats', 'charts', 'report', 'zip', 'export', 'solo'];
let bundle = 'var __m = {}, __c = {};\nfunction require(n) { n = n.replace(/^\\.\\//, "").replace(/\\.js$/, ""); if (__c[n]) return __c[n].exports; if (!__m[n]) throw new Error("módulo " + n); var module = { exports: {} }; __c[n] = module; __m[n](module, module.exports, require); return module.exports; }\n';
for (const m of MODS) bundle += `__m[${JSON.stringify(m)}] = function (module, exports, require) {\n${fs.readFileSync(path.join(ROOT, 'src', m + '.js'), 'utf8')}\n};\n`;
bundle += fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8') + `
fieldset{border:1px solid var(--line);border-radius:10px;margin:10px 0;padding:8px 12px} legend{font-weight:600;padding:0 6px}
.lbl-inline{display:flex;gap:8px;align-items:center;font-weight:400;margin:6px 0} .lbl-inline input{width:auto}
ul.plain{padding-left:18px} ul.plain li{margin:6px 0} textarea{font:inherit}`;
const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Decisiones en Sorprendente</title>
<meta name="description" content="Actividad de toma de decisiones para clase.">
<meta property="og:title" content="Decisiones en Sorprendente">
<meta property="og:description" content="Actividad de toma de decisiones para clase.">
<meta name="robots" content="noindex">
<style>${css}</style>
</head>
<body>
<header class="top"><h1><a href="#" style="color:inherit;text-decoration:none">Decisiones en Sorprendente</a></h1><span id="who" class="chip" hidden></span></header>
<main id="app" aria-live="polite"></main>
<noscript><p style="padding:16px">Active JavaScript para usar esta actividad.</p></noscript>
<script>
${bundle.replace(/<\/script/gi, '<\\/script')}
</script>
</body>
</html>
`;
fs.mkdirSync(path.join(ROOT, 'docs'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'docs', 'index.html'), html);
console.log('docs/index.html generado (' + Math.round(html.length / 1024) + ' KB)');
