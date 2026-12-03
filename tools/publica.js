// Prepara la carpeta dist/ amb només el que s'ha de publicar (per a Cloudflare Pages).
// Executa: node tools/publica.js
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'dist');
const files = fs.readdirSync(ROOT).filter((f) => /\.(html|css|js|webmanifest)$/.test(f) && f !== 'server.js');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT);
for (const f of [...files, 'js', 'css', 'marca', 'media']) {
  fs.cpSync(path.join(ROOT, f), path.join(OUT, f), { recursive: true, filter: (src) => !/media[\\/](raw|video[\\/]b2b\.mp4)/.test(src) });
}
// Mentre no hi hagi domini definitiu, que Google no indexi la web de proves.
fs.writeFileSync(path.join(OUT, '_headers'), '/*\n  X-Robots-Tag: noindex\n  X-Content-Type-Options: nosniff\n/sw.js\n  Cache-Control: no-cache\n');
console.log('Carpeta dist/ preparada.');
