/* Snowtrike · servidor de la botiga: web estàtica + API (/api/...).
   Sense dependències: només Node.js 22 o superior.  Arrencar: node server.js */
const http = require('http');
const fs = require('fs');
const path = require('path');

/* Variables d'entorn des de .env (si existeix) */
const ENV_FILE = path.join(__dirname, '.env');
if (fs.existsSync(ENV_FILE)) {
  for (const line of fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}
process.removeAllListeners('warning'); // amaga l'avís "SQLite is experimental"
const { handle, HttpError } = require('./server/api');

const ROOT = __dirname;
const PORT = process.env.PORT || 4930;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.mp4': 'video/mp4', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};
/* Fitxers que mai s'han de servir */
const PRIVATE = /^\/(server|data|node_modules|tools|supabase)\/|^\/server\.js$|\/\./;
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
};

function readBody(req, limit = 100_000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Massa dades')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function api(req, res) {
  const send = (code, obj) => { res.writeHead(code, { ...SECURITY, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
  try {
    const raw = req.method === 'GET' ? '' : await readBody(req);
    const isWebhook = req.url.startsWith('/api/stripe/webhook');
    // Protecció CSRF: les peticions que canvien dades han de venir de la nostra web en JSON.
    if (req.method !== 'GET' && !isWebhook && raw && !(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'Format no vàlid');
    if (req.method !== 'GET' && !isWebhook && !raw && !(req.headers.authorization || '').startsWith('Bearer ')) throw new HttpError(415, 'Format no vàlid');
    let body = {};
    if (raw && !isWebhook) { try { body = JSON.parse(raw); } catch (e) { throw new HttpError(400, 'JSON no vàlid'); } }
    const secure = process.env.NODE_ENV === 'production';
    const proto = req.headers['x-forwarded-proto'] || (secure ? 'https' : 'http');
    const baseUrl = process.env.BASE_URL || `${proto}://${req.headers.host}`;
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    send(200, await handle(req, res, { body, raw, baseUrl, secure, ip }));
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    send(e.code || 500, { error: e instanceof HttpError ? e.message : 'Error del servidor' });
  }
}

function serveStatic(req, res) {
  let p;
  try { p = decodeURIComponent(req.url.split('?')[0]); } catch (e) { res.writeHead(400); return res.end(); }
  if (p === '/') p = '/index.html';
  const file = path.join(ROOT, path.normalize(p));
  const type = TYPES[path.extname(file).toLowerCase()];
  if (!file.startsWith(ROOT + path.sep) || PRIVATE.test(p.replace(/\\/g, '/')) || !type) { res.writeHead(404); return res.end('404'); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('404'); }
    const head = { ...SECURITY, 'Content-Type': type, 'Accept-Ranges': 'bytes' };
    const range = req.headers.range;
    if (range) {
      const [s, e] = range.replace('bytes=', '').split('-');
      const start = parseInt(s, 10) || 0, end = e ? Math.min(parseInt(e, 10), st.size - 1) : st.size - 1;
      res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...head, 'Content-Length': st.size });
    fs.createReadStream(file).pipe(res);
  });
}

http.createServer((req, res) => (req.url.startsWith('/api/') ? api(req, res) : serveStatic(req, res)))
  .listen(PORT, () => console.log(`Snowtrike → http://localhost:${PORT}`));
