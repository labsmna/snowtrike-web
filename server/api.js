/* Snowtrike · API de la botiga (/api/...) */
const crypto = require('crypto');
const { db, tx } = require('./db');
const auth = require('./auth');
const stripe = require('./stripe');
const { priceLine } = require('./catalog');
const { panel } = require('./panel');

const VAT = 0.21; // preus amb IVA inclòs
const STATUSES = ['pending', 'paid', 'shipped', 'cancelled'];

/* ---------- Utilitats ---------- */
class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const str = (v, max = 120) => String(v == null ? '' : v).trim().slice(0, max);
const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const FIELDS = {
  contact: ['nom', 'cognoms', 'email', 'tel'],
  fact: ['empresa', 'nif', 'adreca', 'cp', 'poblacio', 'provincia', 'pais'],
  env: ['nom', 'tel', 'adreca', 'cp', 'poblacio', 'provincia', 'pais'],
};
function clean(group, obj, required = true) {
  const out = {};
  for (const k of FIELDS[group]) {
    out[k] = str(obj && obj[k], k === 'adreca' ? 200 : 120);
    if (required && !out[k]) throw new HttpError(400, 'Falta el camp ' + group + '.' + k);
  }
  if (group === 'contact' && !emailOk(out.email)) throw new HttpError(400, 'Correu no vàlid');
  return out;
}
const cleanEnv = (env) => (!env || env.same !== false ? { same: true } : { same: false, ...clean('env', env) });
const publicCustomer = (c) => c && ({ nom: c.nom, cognoms: c.cognoms, email: c.email, tel: c.tel, fact: JSON.parse(c.fact), env: JSON.parse(c.env), admin: !!c.is_admin });

function orderView(o, withItems = true) {
  const items = withItems ? db.prepare('SELECT sku, name, variant, options, qty, unit_cents, plan FROM order_items WHERE order_id = ? ORDER BY id').all(o.id)
    .map((x) => ({ ...x, options: JSON.parse(x.options) })) : undefined;
  const inv = db.prepare('SELECT number, issued_at, base_cents, vat_cents, total_cents FROM invoices WHERE order_id = ?').get(o.id) || null;
  return { n: o.n, token: o.token, date: o.created_at, status: o.status, metode: o.metode, email: o.email, total_cents: o.total_cents,
    has_quote: !!o.has_quote, contact: JSON.parse(o.contact), fact: JSON.parse(o.fact), env: JSON.parse(o.env), paid_at: o.paid_at, items, invoice: inv };
}

/* Emet la factura quan la comanda queda pagada (numeració correlativa F<any>-0001) */
function issueInvoice(orderId) {
  return tx(() => {
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!o || db.prepare('SELECT 1 FROM invoices WHERE order_id = ?').get(orderId)) return;
    const year = new Date().getFullYear();
    const seq = (db.prepare('SELECT MAX(seq) m FROM invoices WHERE year = ?').get(year).m || 0) + 1;
    const total = o.total_cents, base = Math.round(total / (1 + VAT));
    db.prepare('INSERT INTO invoices (order_id, number, year, seq, base_cents, vat_cents, total_cents) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(orderId, `F${year}-${String(seq).padStart(4, '0')}`, year, seq, base, total - base, total);
  });
}
function markPaid(orderId) {
  db.prepare("UPDATE orders SET status = 'paid', paid_at = datetime('now') WHERE id = ? AND status = 'pending'").run(orderId);
  issueInvoice(orderId);
}

/* ---------- Rutes ---------- */
async function handle(req, res, { body, raw, baseUrl, secure, ip }) {
  const url = new URL(req.url, 'http://x');
  const route = req.method + ' ' + url.pathname;
  const me = auth.currentCustomer(req);
  const needMe = () => { if (!me) throw new HttpError(401, 'Cal iniciar sessió'); return me; };
  const needAdmin = () => { if (!me || !me.is_admin) throw new HttpError(403, 'Només per a administració'); return me; };
  const login = (id) => res.setHeader('Set-Cookie', auth.cookieFor(auth.createSession(id), secure));

  const fromPanel = await panel(req, route, url, body, { markPaid, HttpError, ip });
  if (fromPanel !== undefined) return fromPanel;

  switch (route) {
    /* Compte */
    case 'POST /api/auth/register': {
      const c = clean('contact', body);
      const pw = String(body.password || '');
      if (pw.length < 8) throw new HttpError(400, 'La contrasenya ha de tenir almenys 8 caràcters');
      if (db.prepare('SELECT 1 FROM customers WHERE email = ?').get(c.email)) throw new HttpError(409, 'Ja hi ha un compte amb aquest correu.');
      const admin = (process.env.ADMIN_EMAILS || '').toLowerCase().split(',').map((s) => s.trim()).includes(c.email.toLowerCase()) ? 1 : 0;
      const r = db.prepare('INSERT INTO customers (email, pass, nom, cognoms, tel, is_admin) VALUES (?, ?, ?, ?, ?, ?)')
        .run(c.email, auth.hashPassword(pw), c.nom, c.cognoms, c.tel, admin);
      login(r.lastInsertRowid);
      return { ok: true };
    }
    case 'POST /api/auth/login': {
      if (auth.tooManyTries(ip)) throw new HttpError(429, 'Massa intents. Torna-ho a provar d\'aquí a uns minuts.');
      const c = db.prepare('SELECT * FROM customers WHERE email = ?').get(str(body.email));
      if (!c || !auth.checkPassword(String(body.password || ''), c.pass)) throw new HttpError(401, 'Correu o contrasenya incorrectes.');
      login(c.id);
      return { ok: true };
    }
    case 'POST /api/auth/logout':
      auth.destroySession(req); res.setHeader('Set-Cookie', auth.cookieFor('', secure));
      return { ok: true };
    case 'GET /api/me':
      return { customer: publicCustomer(me) };
    case 'PUT /api/me': {
      const c = needMe();
      const contact = clean('contact', { ...body.contact, email: c.email });
      db.prepare('UPDATE customers SET nom = ?, cognoms = ?, tel = ?, fact = ?, env = ? WHERE id = ?')
        .run(contact.nom, contact.cognoms, contact.tel, JSON.stringify(clean('fact', body.fact)), JSON.stringify(cleanEnv(body.env)), c.id);
      return { ok: true };
    }
    case 'GET /api/orders': {
      const c = needMe();
      return { orders: db.prepare('SELECT * FROM orders WHERE customer_id = ? ORDER BY id DESC').all(c.id).map((o) => orderView(o)) };
    }
    case 'GET /api/order': {
      const o = db.prepare('SELECT * FROM orders WHERE n = ?').get(str(url.searchParams.get('n')));
      const t = url.searchParams.get('t') || '';
      const allowed = o && ((me && (me.is_admin || me.id === o.customer_id)) || (t && t.length === o.token.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(o.token))));
      if (!allowed) throw new HttpError(404, 'No hem trobat aquesta comanda.');
      return { order: orderView(o) };
    }

    /* Comanda */
    case 'POST /api/checkout': {
      const lines = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
      if (!lines.length) throw new HttpError(400, 'La cistella és buida.');
      let items;
      try { items = lines.map(priceLine); } catch (e) { throw new HttpError(400, e.message); }
      const contact = clean('contact', body.contact), fact = clean('fact', body.fact), env = cleanEnv(body.env);
      const metode = ['Targeta', 'Transferència bancària', 'Bizum'].includes(body.metode) ? body.metode : 'Targeta';
      let customer = me;
      if (!customer && body.createAccount) {
        const pw = String(body.password || '');
        if (pw.length < 8) throw new HttpError(400, 'La contrasenya ha de tenir almenys 8 caràcters');
        if (db.prepare('SELECT 1 FROM customers WHERE email = ?').get(contact.email)) throw new HttpError(409, 'Ja hi ha un compte amb aquest correu. Inicia sessió per continuar.');
        const r = db.prepare('INSERT INTO customers (email, pass, nom, cognoms, tel, fact, env) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(contact.email, auth.hashPassword(pw), contact.nom, contact.cognoms, contact.tel, JSON.stringify(fact), JSON.stringify(env));
        customer = { id: r.lastInsertRowid }; login(customer.id);
      } else if (customer) {
        db.prepare('UPDATE customers SET nom = ?, cognoms = ?, tel = ?, fact = ?, env = ? WHERE id = ?')
          .run(contact.nom, contact.cognoms, contact.tel, JSON.stringify(fact), JSON.stringify(env), customer.id);
      }
      const total = items.reduce((n, x) => n + (x.unit || 0) * x.qty, 0);
      const order = tx(() => {
        const year = new Date().getFullYear();
        const last = db.prepare("SELECT n FROM orders WHERE n LIKE ? ORDER BY id DESC LIMIT 1").get(`ST-${year}-%`);
        const n = `ST-${year}-${String((last ? +last.n.split('-')[2] : 0) + 1).padStart(4, '0')}`;
        const token = crypto.randomBytes(18).toString('base64url');
        const r = db.prepare(`INSERT INTO orders (n, token, customer_id, email, contact, fact, env, metode, total_cents, has_quote)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(n, token, customer ? customer.id : null, customer && me ? me.email : contact.email,
          JSON.stringify(contact), JSON.stringify(fact), JSON.stringify(env), metode, total, items.some((x) => x.unit == null) ? 1 : 0);
        const ins = db.prepare('INSERT INTO order_items (order_id, sku, name, variant, options, qty, unit_cents, plan) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
        items.forEach((x) => ins.run(r.lastInsertRowid, x.sku, x.name, x.variant, JSON.stringify(x.options), x.qty, x.unit, x.plan));
        return { id: r.lastInsertRowid, n, token, email: contact.email };
      });
      let pay = null;
      if (metode === 'Targeta' && stripe.enabled() && total > 0) {
        const s = await stripe.createCheckout({ order, items, baseUrl });
        db.prepare('UPDATE orders SET stripe_session = ? WHERE id = ?').run(s.id, order.id);
        pay = s.url;
      }
      return { n: order.n, token: order.token, pay };
    }

    /* Webhook de Stripe: marca la comanda com a pagada i emet la factura */
    case 'POST /api/stripe/webhook': {
      const ev = stripe.verifyWebhook(raw, req.headers['stripe-signature']);
      if (!ev) throw new HttpError(400, 'Signatura no vàlida');
      if (ev.type === 'checkout.session.completed' && ev.data.object.payment_status === 'paid') {
        const o = db.prepare('SELECT id FROM orders WHERE stripe_session = ?').get(ev.data.object.id);
        if (o) markPaid(o.id);
      }
      return { received: true };
    }

    /* Administració */
    case 'GET /api/admin/orders': {
      needAdmin();
      const st = url.searchParams.get('status');
      const rows = STATUSES.includes(st) ? db.prepare('SELECT * FROM orders WHERE status = ? ORDER BY id DESC').all(st) : db.prepare('SELECT * FROM orders ORDER BY id DESC').all();
      return { orders: rows.map((o) => orderView(o)) };
    }
    case 'POST /api/admin/status': {
      needAdmin();
      const o = db.prepare('SELECT * FROM orders WHERE n = ?').get(str(body.n));
      if (!o || !STATUSES.includes(body.status)) throw new HttpError(400, 'Dades no vàlides');
      if (body.status === 'paid') markPaid(o.id);
      else db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(body.status, o.id);
      return { order: orderView(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)) };
    }
    case 'GET /api/catalog': {
      const c = require('./panel').catalog();
      return { products: c.products.filter((p) => p.status === 'active') };
    }
    case 'GET /api/config':
      return { stripe: stripe.enabled() };
  }
  throw new HttpError(404, 'No trobat');
}

module.exports = { handle, HttpError };
