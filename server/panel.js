/* Snowtrike · API del panell en MODE LOCAL (per provar en aquest ordinador).
   Parla el mateix idioma que js/admin-backend.js (localBackend) i llegeix les comandes
   de la base de dades SQLite de la botiga. En producció el panell va contra Supabase. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db } = require('./db');
const auth = require('./auth');

const DATA = path.join(__dirname, '..', 'data');
const CATALOG = path.join(DATA, 'catalog.json');
const PASS = path.join(DATA, 'panel.json');
const catalog = () => {
  if (!fs.existsSync(CATALOG)) require('../tools/snowtrike-dades.js');
  return JSON.parse(fs.readFileSync(CATALOG, 'utf8'));
};
const writeCatalog = (c) => { fs.writeFileSync(CATALOG + '.tmp', JSON.stringify(c, null, 2)); fs.renameSync(CATALOG + '.tmp', CATALOG); };

/* Contrasenya del panell local: ADMIN_PASSWORD al .env, o una de generada el primer cop. */
function stored() {
  if (process.env.ADMIN_PASSWORD) return auth.hashPassword(process.env.ADMIN_PASSWORD);
  try { return JSON.parse(fs.readFileSync(PASS, 'utf8')).hash; } catch (e) {}
  const pw = crypto.randomBytes(9).toString('base64url');
  const hash = auth.hashPassword(pw);
  fs.writeFileSync(PASS, JSON.stringify({ hash }));
  console.log(`\nContrasenya del panell (admin.html), es mostra un sol cop: ${pw}\n`);
  return hash;
}
const HASH = stored();
const sessions = new Map(); // testimoni -> caducitat

const TO_PANEL = { pending: 'nova', paid: 'pagada', shipped: 'enviada', delivered: 'lliurada', cancelled: 'cancel·lada' };
const FROM_PANEL = Object.fromEntries(Object.entries(TO_PANEL).map(([a, b]) => [b, a]));
function view(o) {
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(o.id);
  const contact = JSON.parse(o.contact), fact = JSON.parse(o.fact), env = JSON.parse(o.env);
  const to = env.same ? fact : env;
  const total = o.total_cents / 100;
  return {
    number: o.n, date: o.created_at.replace(' ', 'T') + 'Z', status: TO_PANEL[o.status] || 'nova',
    method: { 'Targeta': 'card', 'Transferència bancària': 'transfer', 'Bizum': 'bizum' }[o.metode] || o.metode,
    plan: items.some((x) => x.plan) ? '3m' : '',
    customer: { name: `${contact.nom} ${contact.cognoms}`, email: o.email, phone: contact.tel, nif: fact.nif, address: to.adreca, zip: to.cp, city: to.poblacio, country: to.pais },
    lines: items.map((x) => ({ id: x.sku, sku: x.sku, name: x.name, variant: x.variant, qty: x.qty, unit: (x.unit_cents || 0) / 100, total: ((x.unit_cents || 0) * x.qty) / 100 })),
    subtotal: total, shipping: 0, total, vat: Math.round((total - total / 1.21) * 100) / 100,
    delivery: { method: 'home', name: 'Enviament a confirmar', kg: 0 },
    payment: o.paid_at ? { paidAt: o.paid_at } : null,
  };
}
const all = () => db.prepare('SELECT * FROM orders ORDER BY id DESC').all().map(view);

/* Retorna undefined si la ruta no és del panell. */
async function panel(req, route, url, body, { markPaid, HttpError, ip }) {
  if (route === 'POST /api/login') {
    if (auth.tooManyTries('panel:' + ip)) throw new HttpError(429, 'Massa intents. Torna-ho a provar d\'aquí a uns minuts.');
    if (!auth.checkPassword(String(body.password || ''), HASH)) throw new HttpError(401, 'Contrasenya incorrecta.');
    const token = crypto.randomBytes(24).toString('base64url');
    sessions.set(token, Date.now() + 12 * 3600e3);
    return { token };
  }
  if (!url.pathname.startsWith('/api/admin/')) return undefined;
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  if (!(sessions.get(token) > Date.now())) throw new HttpError(401, 'La sessió ha caducat.');

  if (route === 'POST /api/admin/logout') { sessions.delete(token); return { ok: true }; }
  if (route === 'GET /api/admin/catalog') return catalog();
  if (route === 'PUT /api/admin/catalog') {
    if (!Array.isArray(body.products) || !body.config) throw new HttpError(400, 'Catàleg no vàlid');
    writeCatalog(body);
    return body;
  }
  if (route === 'GET /api/admin/orders') return all();
  if (route === 'GET /api/admin/quotes') return [];
  if (route === 'GET /api/admin/shipping/status') return { sendcloud: false };

  const setStatus = (number, status) => {
    const o = db.prepare('SELECT * FROM orders WHERE n = ?').get(String(number));
    const st = FROM_PANEL[status];
    if (!o || !st) throw new HttpError(400, 'Dades no vàlides');
    if (st === 'paid') markPaid(o.id);
    else db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(st, o.id);
  };
  const m = url.pathname.match(/^\/api\/admin\/orders\/([^/]+)$/);
  if (req.method === 'PATCH' && m && m[1] !== 'shipped') {
    setStatus(decodeURIComponent(m[1]), body.status);
    return view(db.prepare('SELECT * FROM orders WHERE n = ?').get(decodeURIComponent(m[1])));
  }
  if (route === 'POST /api/admin/orders/shipped') {
    (body.numbers || []).forEach((n) => setStatus(n, 'enviada'));
    return all();
  }
  throw new HttpError(501, 'Aquesta funció només està disponible amb Supabase.');
}

module.exports = { panel, catalog };
