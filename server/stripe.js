/* Snowtrike · pagaments amb Stripe Checkout (API REST, sense llibreries).
   Cal STRIPE_SECRET_KEY i STRIPE_WEBHOOK_SECRET al fitxer .env. Comenceu sempre amb claus de prova (sk_test_…).
   Si no hi ha clau, la botiga funciona igual però el pagament amb targeta queda pendent. */
const crypto = require('crypto');

const enabled = () => !!process.env.STRIPE_SECRET_KEY;

/* Codifica un objecte niat en el format de formulari que demana Stripe */
function form(obj, prefix = '', out = []) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v === undefined || v === null) continue;
    if (typeof v === 'object') form(v, key, out);
    else out.push(encodeURIComponent(key) + '=' + encodeURIComponent(v));
  }
  return out.join('&');
}

async function createCheckout({ order, items, baseUrl }) {
  const payable = items.filter((x) => x.unit);
  const body = {
    mode: 'payment',
    customer_email: order.email,
    client_reference_id: order.n,
    metadata: { order: order.n },
    payment_intent_data: { metadata: { order: order.n } },
    success_url: `${baseUrl}/comanda.html?ok=${encodeURIComponent(order.n)}&t=${order.token}`,
    cancel_url: `${baseUrl}/comanda.html?cancel=${encodeURIComponent(order.n)}`,
    line_items: Object.fromEntries(payable.map((x, i) => [i, {
      quantity: x.qty,
      price_data: { currency: 'eur', unit_amount: x.unit, product_data: { name: x.name + (x.variant ? ' · ' + x.variant : '') } },
    }])),
  };
  const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + process.env.STRIPE_SECRET_KEY, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error('Stripe: ' + (j.error && j.error.message || r.status));
  return j; // { id, url }
}

/* Verifica la signatura del webhook (capçalera Stripe-Signature) */
function verifyWebhook(raw, header, tolerance = 300) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !header) return null;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')).filter((p) => p.length === 2 && p[0] === 't'));
  const sigs = header.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > tolerance) return null;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  const ok = sigs.some((s) => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
  return ok ? JSON.parse(raw) : null;
}

module.exports = { enabled, createCheckout, verifyWebhook };
