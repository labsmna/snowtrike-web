// VERSIÓ 31 (InPost). Es veu amb debug:true a /shipping-quotes.
// Funció "botiga" de Snowtrike (Supabase Edge Function).
// Fa la feina que no es pot fer al navegador perquè necessita claus secretes:
//
//   POST /botiga/checkout          crea el pagament a Stripe d'una comanda i torna l'enllaç
//   POST /botiga/stripe-webhook    Stripe avisa que s'ha cobrat → comanda pagada + estoc
//   POST /botiga/labels            (admin) crea etiquetes a Sendcloud
//   GET  /botiga/label?n=FC-…      (admin) descarrega el PDF d'una etiqueta
//   GET  /botiga/sendcloud-methods (admin) serveis de transport de Sendcloud
//   GET  /botiga/push-key          clau pública dels avisos al mòbil
//   POST /botiga/push-subscribe    (admin) activa els avisos en un dispositiu (també push-unsubscribe, push-test)
//   POST /botiga/order-mail        (administrador) avisa el client per correu: comanda enviada o lliurada
//   POST /botiga/welcome           correu de benvinguda d'un compte nou (amb la sessió del client)
//   POST /botiga/cancel            cancel·la una comanda (client amb número + correu, o administrador) i reemborsa a Stripe
//   POST /botiga/packlink-prices   (administrador) preus de tots els transportistes per a un destí i un paquet
//   POST /botiga/shipping-quotes   preus reals de transportistes (Packlink) per a una cistella i una adreça
//   POST /botiga/notify            la botiga avisa d'una comanda sense targeta o d'un pressupost nou
//   POST /botiga/sendcloud-webhook Sendcloud avisa de canvis d'estat del paquet
//   GET  /botiga/status            què hi ha connectat (sense revelar cap clau)
//
// Secrets (Supabase > Edge Functions > Secrets):
//   STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
//   SENDCLOUD_PUBLIC_KEY, SENDCLOUD_SECRET_KEY
//   PACKLINK_API_KEY  (preus reals de transportistes; opcional)
//   SITE_URLS  adreces on viu la botiga, separades per comes (p. ex. https://snowtrike.es/,http://localhost:4200)
//   RESEND_API_KEY, EMAIL_FROM  (correus als clients; opcional)
// SUPABASE_URL i la clau de servei (SUPABASE_SECRET_KEYS o SUPABASE_SERVICE_ROLE_KEY) els posa Supabase sol.
//
// Important: aquesta funció s'ha de desplegar amb "Verify JWT" DESACTIVAT,
// perquè Stripe i Sendcloud no porten sessió de Supabase. Les rutes d'admin
// comproven elles mateixes que qui crida és administrador.

const env = (k) => (globalThis.Deno ? Deno.env.get(k) : globalThis.process?.env?.[k]) || '';
const SB_URL = () => env('SUPABASE_URL');
// Clau de servei: la nova (sb_secret_…, a SUPABASE_SECRET_KEYS) si n'hi ha; si no, l'antiga.
const SB_KEY = () => {
  try {
    const keys = JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}');
    const k = keys.default || Object.values(keys)[0];
    if (k) return k;
  } catch { /* no hi ha claus noves */ }
  return env('SUPABASE_SERVICE_ROLE_KEY');
};
// Les claus noves no són JWT: només van a "apikey". Les antigues també a Authorization.
const SB_AUTH = () => (SB_KEY().startsWith('sb_') ? {} : { Authorization: `Bearer ${SB_KEY()}` });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const fail = (message, status = 400) => json({ error: message }, status);

// ---------- Base de dades (amb la clau de servei: salta les regles RLS) ----------
async function db(path, { method = 'GET', body, prefer } = {}) {
  const res = await fetch(`${SB_URL()}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: SB_KEY(), ...SB_AUTH(), 'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(data?.message || `Base de dades ${res.status}`);
  return data;
}
const getOrder = async (number) => (await db(`orders?number=eq.${encodeURIComponent(number)}&select=*`))[0];
const getConfig = async () => (await db('store?key=eq.config&select=value'))[0]?.value || {};

// L'usuari que crida és administrador? (sessió de Supabase + taula admins)
async function requireAdmin(req) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
  if (!token) return false;
  const res = await fetch(`${SB_URL()}/auth/v1/user`, { headers: { apikey: SB_KEY(), Authorization: `Bearer ${token}` } });
  if (!res.ok) return false;
  const user = await res.json();
  const email = (user.email || '').toLowerCase();
  if (!email) return false;
  const rows = await db(`admins?select=email&email=ilike.${encodeURIComponent(email)}`);
  return rows.length > 0 ? email : false;
}

// ---------- Signatures (HMAC-SHA256) ----------
const enc = new TextEncoder();
async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
// Capçalera Stripe-Signature: "t=1700000000,v1=abc…". Tolerància de 5 minuts.
async function verifyStripe(raw, header, secret, now = Date.now()) {
  const parts = Object.fromEntries(header.split(',').map((kv) => kv.split('=')).map(([k, ...v]) => [k, v.join('=')]));
  const signatures = header.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  if (!parts.t || !signatures.length) return false;
  if (Math.abs(now / 1000 - Number(parts.t)) > 300) return false;
  const expected = await hmacHex(secret, `${parts.t}.${raw}`);
  return signatures.some((s) => sameText(s, expected));
}

// ---------- Stripe ----------
// Codifica un objecte com a formulari amb claus niades (format de l'API de Stripe).
function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') form(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}
async function stripe(path, params, idempotencyKey) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env('STRIPE_SECRET_KEY')}`, 'Content-Type': 'application/x-www-form-urlencoded',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: form(params),
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error?.message || 'Stripe no ha acceptat el pagament.'), { stripe: data.error });
  return data;
}
const cents = (eur) => Math.round(Number(eur) * 100);

function allowedReturn(url) {
  try {
    const u = new URL(url);
    // Es compara només l'origen (https://domini), tant si SITE_URLS porta camí (…/snowtrike-web/) com si no
    const allowed = env('SITE_URLS').split(',').map((s) => { try { return new URL(s.trim()).origin; } catch { return ''; } }).filter(Boolean);
    return allowed.includes(u.origin) || u.hostname === 'localhost' ? `${u.origin}${u.pathname}` : null;
  } catch { return null; }
}

async function checkout(req) {
  if (!env('STRIPE_SECRET_KEY')) return fail('Stripe encara no està connectat.', 503);
  const { number, returnTo } = await req.json().catch(() => ({}));
  const base = allowedReturn(returnTo || '');
  if (!base) return fail('Adreça de retorn no permesa. Afegeix-la a SITE_URLS.');
  const order = number && await getOrder(number);
  if (!order) return fail('Comanda no trobada.', 404);
  if (order.status !== 'nova') return fail('Aquesta comanda ja està pagada o tancada.');
  if (Date.now() - new Date(order.created_at).getTime() > 6 * 3600e3) return fail('La comanda ha caducat. Torna a fer-la.');

  // Cada línia amb el preu que ha calculat la base de dades; l'enviament com una línia més.
  const items = order.lines.map((l) => ({
    quantity: l.qty,
    price_data: { currency: 'eur', unit_amount: cents(l.unit), product_data: { name: `${l.name} ${l.variant || ''}`.trim() } },
  }));
  if (Number(order.shipping) > 0) {
    items.push({ quantity: 1, price_data: { currency: 'eur', unit_amount: cents(order.shipping), product_data: { name: order.delivery?.name || 'Enviament' } } });
  }
  const sum = items.reduce((s, i) => s + i.price_data.unit_amount * i.quantity, 0);
  if (sum !== cents(order.total)) return fail('L\'import de la comanda no quadra. Torna-la a fer.');

  const session = await stripe('checkout/sessions', {
    mode: 'payment',
    customer_email: order.customer?.email,
    client_reference_id: order.number,
    locale: 'auto',
    line_items: Object.fromEntries(items.map((it, i) => [i, it])),
    metadata: { order_number: order.number },
    payment_intent_data: { metadata: { order_number: order.number }, description: `Snowtrike ${order.number}` },
    // Pagament en 3 mesos sense interessos: Klarna (cal activar-lo al tauler de Stripe).
    ...(order.plan === '3m' ? { payment_method_types: ['klarna'] } : {}),
    success_url: `${base}comanda.html?n=${encodeURIComponent(order.number)}&pagat=1`,
    cancel_url: `${base}comanda.html?cancel=1`,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
  });
  await db(`orders?number=eq.${encodeURIComponent(order.number)}`, {
    method: 'PATCH', prefer: 'return=minimal',
    body: { payment: { provider: 'stripe', session: session.id, status: 'pendent' } },
  });
  return json({ url: session.url });
}

async function stripeWebhook(req) {
  const raw = await req.text();
  const ok = env('STRIPE_WEBHOOK_SECRET') && await verifyStripe(raw, req.headers.get('stripe-signature') || '', env('STRIPE_WEBHOOK_SECRET'));
  if (!ok) return fail('Signatura no vàlida.', 400);
  const event = JSON.parse(raw);
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const s = event.data.object;
    const number = s.metadata?.order_number || s.client_reference_id;
    if (number && s.payment_status === 'paid') {
      const order = await db('rpc/mark_order_paid', {
        method: 'POST',
        body: { p_number: number, p_payment: { provider: 'stripe', session: s.id, paymentIntent: s.payment_intent, amount: s.amount_total / 100 } },
      });
      // Avís al mòbil (només el primer cop, encara que Stripe repeteixi l'avís).
      await notifyOrder(number, 'paid').catch((e) => console.error('avís', e));
      await mailOrder(number, 'paid').catch((e) => console.error('correu', e));
      // Etiqueta automàtica, si està activada i la comanda no necessita revisió.
      const cfg = await getConfig();
      if (cfg.shipping?.autoLabel && hasSendcloud() && order?.delivery?.method !== 'pickup' && order?.delivery?.method !== 'carrier' && !order?.delivery?.oversize) {
        await labelOrder(order, cfg).catch(async (e) => {
          await db(`orders?number=eq.${encodeURIComponent(number)}`, { method: 'PATCH', prefer: 'return=minimal', body: { label_error: e.message } });
        });
      }
    }
  }
  return json({ received: true });
}

// ---------- Sendcloud ----------
const hasSendcloud = () => !!(env('SENDCLOUD_PUBLIC_KEY') && env('SENDCLOUD_SECRET_KEY'));
const sendcloudAuth = () => `Basic ${btoa(`${env('SENDCLOUD_PUBLIC_KEY')}:${env('SENDCLOUD_SECRET_KEY')}`)}`;
const ISO = { Espanya: 'ES', Portugal: 'PT', 'Itàlia': 'IT', 'França': 'FR', Alemanya: 'DE' };

async function labelOrder(order, cfg) {
  if (order.label) return order.label;
  if (order.delivery?.method === 'pickup') throw new Error('Les recollides al taller no necessiten etiqueta.');
  if (order.delivery?.method === 'carrier') throw new Error('Aquesta comanda va amb el transportista que ha triat el client: crea l\'enviament a Packlink.');
  const methodId = order.delivery?.method === 'express' ? cfg.shipping?.sendcloud?.methodExpress : cfg.shipping?.sendcloud?.methodHome;
  if (!methodId) throw new Error('Falta triar el servei de Sendcloud a Configuració > Enviaments.');
  const c = order.customer;
  const res = await fetch('https://panel.sendcloud.sc/api/v2/parcels', {
    method: 'POST',
    headers: { Authorization: sendcloudAuth(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      parcel: {
        name: c.name, address: c.address, city: c.city, postal_code: c.zip, country: ISO[c.country] || 'ES',
        email: c.email, telephone: c.phone || undefined, order_number: order.number,
        weight: Math.max(0.1, Number(order.delivery?.kg) || 1).toFixed(3), request_label: true, shipment: { id: Number(methodId) },
        total_order_value: Number(order.total).toFixed(2), total_order_value_currency: 'EUR',
      },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.parcel) throw new Error(data.error?.message || 'Sendcloud no ha pogut crear l\'etiqueta.');
  const label = {
    provider: 'sendcloud', parcelId: data.parcel.id, tracking: data.parcel.tracking_number || '',
    trackingUrl: data.parcel.tracking_url || '', carrier: data.parcel.carrier?.code || '',
    pdf: data.parcel.label?.label_printer || data.parcel.label?.normal_printer?.[0] || '', createdAt: new Date().toISOString(),
  };
  await db(`orders?number=eq.${encodeURIComponent(order.number)}`, { method: 'PATCH', prefer: 'return=minimal', body: { label, label_error: null } });
  return label;
}

async function labels(req) {
  if (!await requireAdmin(req)) return fail('Cal ser administrador.', 401);
  if (!hasSendcloud()) return fail('Sendcloud encara no està connectat.', 503);
  const { numbers } = await req.json().catch(() => ({}));
  const cfg = await getConfig();
  const results = [];
  for (const number of (Array.isArray(numbers) ? numbers : []).slice(0, 100)) {
    try {
      const order = await getOrder(number);
      if (!order) throw new Error('No existeix.');
      if (order.status !== 'pagada') throw new Error('Encara no està pagada.');
      await labelOrder(order, cfg);
      results.push({ number, ok: true });
    } catch (e) { results.push({ number, ok: false, error: e.message }); }
  }
  return json({ results });
}

async function labelPdf(req, url) {
  if (!await requireAdmin(req)) return fail('Cal ser administrador.', 401);
  const order = await getOrder(url.searchParams.get('n') || '');
  if (!order?.label?.pdf) return fail('Aquesta comanda no té etiqueta de Sendcloud.', 404);
  // Les claus de Sendcloud només s'envien a Sendcloud.
  let host = '';
  try { const u = new URL(order.label.pdf); host = u.protocol === 'https:' ? u.hostname : ''; } catch { /* adreça dolenta */ }
  if (!/(^|\.)sendcloud\.(sc|com)$/.test(host)) return fail('L\'adreça de l\'etiqueta no és de Sendcloud.', 400);
  const pdf = await fetch(order.label.pdf, { headers: { Authorization: sendcloudAuth() } });
  if (!pdf.ok) return fail('No s\'ha pogut descarregar l\'etiqueta de Sendcloud.', 502);
  return new Response(await pdf.arrayBuffer(), { headers: { ...CORS, 'Content-Type': 'application/pdf' } });
}

// Serveis de transport del compte de Sendcloud, per triar-los al panell.
async function sendcloudMethods(req) {
  if (!await requireAdmin(req)) return fail('Cal ser administrador.', 401);
  if (!hasSendcloud()) return fail('Sendcloud encara no està connectat.', 503);
  const res = await fetch('https://panel.sendcloud.sc/api/v2/shipping_methods', { headers: { Authorization: sendcloudAuth() } });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) return fail('Sendcloud no accepta les claus: revisa SENDCLOUD_PUBLIC_KEY i SENDCLOUD_SECRET_KEY.', 502);
  if (!res.ok) return fail(data.error?.message || 'No s\'han pogut llegir els serveis de Sendcloud.', 502);
  const methods = (data.shipping_methods || []).map((m) => ({
    id: m.id, name: m.name, carrier: m.carrier, minKg: Number(m.min_weight), maxKg: Number(m.max_weight),
    spain: (m.countries || []).some((c) => c.iso_2 === 'ES'),
  }));
  return json({ methods });
}

async function sendcloudWebhook(req) {
  if (!hasSendcloud()) return fail('Sendcloud no està connectat.', 404);
  const raw = await req.text();
  const expected = await hmacHex(env('SENDCLOUD_SECRET_KEY'), raw);
  if (!sameText(req.headers.get('sendcloud-signature') || '', expected)) return fail('Signatura no vàlida.', 401);
  const evt = JSON.parse(raw || '{}');
  const parcel = evt.parcel;
  if (evt.action === 'parcel_status_changed' && parcel?.order_number) {
    const order = await getOrder(parcel.order_number);
    if (order) {
      const body = { carrier_status: parcel.status?.message || '' };
      // Estats de Sendcloud d'abans que el transportista tingui el paquet (etiqueta creada,
      // anunciat, cancel·lat…): només s'anota el text, la comanda no canvia.
      const BEFORE_PICKUP = [1, 13, 999, 1000, 1001, 1002, 1998, 1999, 2000, 2001];
      const id = Number(parcel.status?.id);
      if (id === 11) body.status = 'lliurada'; // 11 = entregat
      else if (order.status === 'pagada' && !BEFORE_PICKUP.includes(id)) body.status = 'enviada';
      await db(`orders?number=eq.${encodeURIComponent(order.number)}`, { method: 'PATCH', prefer: 'return=minimal', body });
      if (body.status === 'enviada') await mailOrder(order.number, 'shipped').catch((e) => console.error('correu', e));
      if (body.status === 'lliurada') await mailOrder(order.number, 'delivered').catch((e) => console.error('correu', e));
    }
  }
  return json({ ok: true });
}

// ---------- Avisos al mòbil (Web Push) ----------
// Les claus VAPID es creen soles el primer cop i es guarden a la taula app_keys
// (només hi té accés el servidor). Cada mòbil o ordinador on s'activen els avisos
// queda a push_subscriptions. El missatge va xifrat (RFC 8291) i signat (RFC 8292).
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => {
  const t = String(s).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(t + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0));
};
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

let vapidCache = null;
async function vapidKeys() {
  if (vapidCache) return vapidCache;
  let row = (await db('app_keys?name=eq.vapid&select=value'))[0];
  if (!row) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const value = { publicKey: b64u(await crypto.subtle.exportKey('raw', kp.publicKey)), privateJwk: await crypto.subtle.exportKey('jwk', kp.privateKey) };
    await db('app_keys?on_conflict=name', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal', body: { name: 'vapid', value } });
    row = (await db('app_keys?name=eq.vapid&select=value'))[0]; // si dues crides s'encreuen, guanya la primera
  }
  vapidCache = row.value;
  return vapidCache;
}

async function vapidAuth(endpoint, keys) {
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:marketingsnowtrike@gmail.com' })));
  const key = await crypto.subtle.importKey('jwk', keys.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${claims}`));
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${keys.publicKey}`;
}

async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

async function encryptPush(keys, text) {
  const uaPublic = unb64u(keys.p256dh);
  const authSecret = unb64u(keys.auth);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(enc.encode(text), new Uint8Array([2]))));
  const head = new Uint8Array(21);
  head.set(salt, 0);
  new DataView(head.buffer).setUint32(16, 4096);
  head[20] = asPublic.length;
  return concat(head, asPublic, body);
}

// Envia el missatge a tots els dispositius dels administradors.
async function notifyAdmins(message) {
  const subs = await db('push_subscriptions?select=endpoint,keys');
  if (!subs.length) return { sent: 0, devices: 0 };
  const keys = await vapidKeys();
  const text = JSON.stringify(message);
  let sent = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      const res = await fetch(s.endpoint, {
        method: 'POST',
        headers: {
          Authorization: await vapidAuth(s.endpoint, keys), 'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high',
        },
        body: await encryptPush(s.keys, text),
      });
      if (res.ok) sent++;
      else if (res.status === 404 || res.status === 410) { // el dispositiu ja no existeix
        await db(`push_subscriptions?endpoint=eq.${encodeURIComponent(s.endpoint)}`, { method: 'DELETE', prefer: 'return=minimal' });
      } else console.error('push', res.status, await res.text().catch(() => ''));
    } catch (e) { console.error('push', e); }
  }));
  return { sent, devices: subs.length };
}

const eurText = (n) => `${Number(n).toFixed(2).replace('.', ',')} €`;
const DELIVERY = { home: 'a domicili', express: 'express', pickup: 'recollida al taller', carrier: 'transportista triat pel client' };

// Avisa d'una comanda una sola vegada: marca notified_at i només envia si l'ha marcat ella.
async function notifyOrder(number, kind) {
  const claimed = await db(`orders?number=eq.${encodeURIComponent(number)}&notified_at=is.null`, {
    method: 'PATCH', prefer: 'return=representation', body: { notified_at: new Date().toISOString() },
  });
  const o = claimed?.[0];
  if (!o) return { sent: 0 };
  const items = (o.lines || []).reduce((n, l) => n + (Number(l.qty) || 0), 0);
  const parts = [o.number, eurText(o.total), o.customer?.name, `${items} ${items === 1 ? 'article' : 'articles'}`, DELIVERY[o.delivery?.method]].filter(Boolean);
  return notifyAdmins({
    title: kind === 'paid' ? 'Nova comanda pagada' : (o.method === 'transfer' ? 'Comanda nova per transferència' : 'Comanda nova, pendent de pagament'),
    body: kind === 'paid' ? parts.join(' · ') : `${parts.join(' · ')}. Pendent de rebre el pagament.`,
    url: `/admin.html#/comandes/${encodeURIComponent(o.number)}`, tag: o.number,
  });
}

// La botiga avisa quan entra una comanda sense targeta o un pressupost.
// Només val per a registres de fa menys de 15 minuts i un sol cop cadascun.
async function notifyNew(req) {
  const { order, quote } = await req.json().catch(() => ({}));
  const since = new Date(Date.now() - 15 * 60e3).toISOString();
  if (order) {
    const o = await getOrder(String(order));
    if (!o || o.status !== 'nova' || new Date(o.created_at).getTime() < Date.parse(since)) return json({ sent: 0 });
    if (o.method === 'card' && env('STRIPE_SECRET_KEY')) return json({ sent: 0 }); // ja avisarà Stripe quan es pagui
    return json(await notifyOrder(o.number, 'pending'));
  }
  if (quote) {
    const claimed = await db(`quotes?ref=eq.${encodeURIComponent(String(quote))}&notified_at=is.null&created_at=gte.${encodeURIComponent(since)}`, {
      method: 'PATCH', prefer: 'return=representation', body: { notified_at: new Date().toISOString() },
    });
    const q = claimed?.[0];
    if (!q) return json({ sent: 0 });
    return json(await notifyAdmins({
      title: 'Nova petició de pressupost',
      body: [q.name, q.service, q.qty && `${q.qty} u.`].filter(Boolean).join(' · '),
      url: '/admin.html#/pressupostos', tag: q.ref,
    }));
  }
  return fail('Falta la comanda o el pressupost.');
}

async function pushKey() {
  return json({ key: (await vapidKeys()).publicKey });
}

async function pushSubscribe(req) {
  const email = await requireAdmin(req);
  if (!email) return fail('Cal ser administrador.', 401);
  const { subscription: s, device } = await req.json().catch(() => ({}));
  const ok = s && /^https:\/\//.test(s.endpoint || '') && s.keys?.p256dh && s.keys?.auth && s.endpoint.length < 1000;
  if (!ok) return fail('Dispositiu no vàlid.');
  await db('push_subscriptions?on_conflict=endpoint', {
    method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
    body: { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth }, email, device: String(device || '').slice(0, 120) },
  });
  return json({ ok: true });
}

async function pushUnsubscribe(req) {
  if (!await requireAdmin(req)) return fail('Cal ser administrador.', 401);
  const { endpoint } = await req.json().catch(() => ({}));
  if (endpoint) await db(`push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}`, { method: 'DELETE', prefer: 'return=minimal' });
  return json({ ok: true });
}

async function pushTest(req) {
  if (!await requireAdmin(req)) return fail('Cal ser administrador.', 401);
  const r = await notifyAdmins({ title: 'Avisos de Snowtrike activats', body: 'Així t\'arribarà cada comanda nova.', url: '/admin.html#/comandes', tag: 'prova' });
  if (!r.devices) return fail('No hi ha cap dispositiu amb els avisos activats.');
  return json(r);
}

async function pushReady() {
  try { await db('app_keys?select=name&limit=1'); return true; } catch { return false; }
}

// ---------- Transportistes amb preu real (Packlink PRO) ----------
// La botiga demana els preus aquí; es guarden a shipping_quotes (caduquen als 30 minuts)
// i place_order només accepta aquests preus: el navegador mai decideix quant paga.
const PACKLINK = 'https://api.packlink.com/v1';
const ORIGIN = { country: 'ES', zip: '08243' }; // Taller: Carrer Terrassa 5, Manresa
const round2 = (n) => Math.round(n * 100) / 100;

// Reparteix els articles en paquets: com a molt 30 kg i 100 cm d'alçada apilada per paquet
// (els límits habituals dels transportistes). Cada paquet és tan llarg i ample com l'article més gran.
// Així una cistella amb molts productes es calcula sola, sense haver-ho de preparar a mà.
const MAX_PKG_KG = 30; const MAX_PKG_H = 100; const MAX_PKGS = 8;
function packParcels(items, box) {
  const units = [];
  let kg = 0;
  for (const { data, qty } of items) {
    if (data.oversize) return null;
    const d = data.dims && data.dims.l > 0 && data.dims.w > 0 && data.dims.h > 0 ? data.dims : box;
    const w = Number(data.weight) || 1;
    kg += w * qty;
    for (let i = 0; i < qty; i++) units.push({ kg: w, l: Number(d.l), w: Number(d.w), h: Number(d.h) });
  }
  if (!units.length || units.length > 400) return null;
  units.sort((x, y) => y.kg - x.kg);
  const pkgs = [];
  for (const u of units) {
    const q = pkgs.find((x) => x.kg + u.kg <= MAX_PKG_KG && x.h + u.h <= MAX_PKG_H);
    if (q) { q.kg += u.kg; q.l = Math.max(q.l, u.l); q.w = Math.max(q.w, u.w); q.h += u.h; } else pkgs.push({ ...u });
  }
  if (pkgs.length > MAX_PKGS) return null;
  return {
    kg: Math.round(kg * 1000) / 1000,
    packages: pkgs.map((x) => ({ weight: Math.round(x.kg * 1000) / 1000, length: Math.ceil(x.l), width: Math.ceil(x.w), height: Math.ceil(x.h) })),
  };
}

// Zona de tarifes (mateixa lògica que place_order) i import de la comanda amb descomptes per volum.
function zoneOf(country, zip) {
  const z = String(zip || '').slice(0, 2);
  if (country === 'Espanya') return z === '07' ? 'balears' : ['35', '38', '51', '52'].includes(z) ? null : 'peninsula';
  if (country === 'Portugal') return 'portugal';
  if (['Itàlia', 'França', 'Alemanya'].includes(country)) return 'ue';
  return null;
}
function subtotalOf(items) {
  let sum = 0;
  for (const { data, qty } of items) {
    const off = Math.max(0, ...(data.tiers || []).filter((t) => Number(t.min) <= qty).map((t) => Number(t.off) || 0));
    sum += Math.round(Math.round(Number(data.price) * (1 - off) * 100) / 100 * qty * 100) / 100;
  }
  return Math.round(sum * 100) / 100;
}
const carrierKey = (n) => String(n || '').trim().toLowerCase();

// ---------- Recollida en punt o taquilla (InPost…) ----------
// Config: shipping.packlink.pickupEnabled (per defecte sí) i pickupCarriers (text separat per comes; per defecte «InPost»).
function pickupCfg(pk) {
  const list = String(pk?.pickupCarriers || 'InPost').split(',').map(carrierKey).filter(Boolean);
  return { enabled: pk?.pickupEnabled !== false, carriers: list.length ? list : ['inpost'] };
}
// Es mira el transportista i el nom del servei: Packlink ofereix InPost com a «Mondial Relay · InPost – Punto Pack | Locker».
const isPickupCarrier = (cfg, s) => { const n = carrierKey([s.carrier_name, s.name, s.service_name].filter(Boolean).join(' ')); return cfg.carriers.some((c) => n.includes(c)); };

// Packlink torna els punts amb noms de camp que poden variar: es llegeixen de manera tolerant.
function normPoint(p) {
  if (!p || typeof p !== 'object') return null;
  const pick = (...ks) => { for (const k of ks) { const v = p[k]; if (v != null && v !== '' && typeof v !== 'object') return String(v); } return ''; };
  const a = p.address && typeof p.address === 'object' ? p.address : null;
  const geo = p.location || p.geo || p.coordinates || {};
  const id = pick('id', 'code', 'point_id', 'pointId', 'location_id');
  if (!id) return null;
  const num = (v) => { const n = Number(v); return Number.isFinite(n) && n !== 0 ? n : null; };
  return {
    id: id.slice(0, 60),
    name: (pick('name', 'title', 'commerce_name', 'commerceName', 'point_name', 'company') || (a && (a.name || a.title)) || 'Punt de recollida').toString().slice(0, 100),
    address: (a ? String(a.street || a.address || a.line1 || '') : pick('address', 'street', 'address_line', 'addressLine')).slice(0, 140),
    zip: (pick('zip', 'postal_code', 'postalCode', 'zip_code') || (a && String(a.zip || a.postal_code || '')) || '').toString().slice(0, 12),
    city: (pick('city', 'town', 'locality') || (a && String(a.city || '')) || '').toString().slice(0, 80),
    lat: num(pick('lat', 'latitude') || geo.lat || geo.latitude), lng: num(pick('long', 'lng', 'longitude') || geo.lng || geo.long || geo.longitude),
  };
}

// Punts de recollida d'un preu guardat (només si és de tipus «pickup»). Es guarden 10 minuts a la memòria.
const pointsCache = new Map();
async function pickupPoints(req) {
  if (!env('PACKLINK_API_KEY')) return fail('Packlink no està configurat.', 503);
  const { quote, debug } = await req.json().catch(() => ({}));
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(quote || ''))) return fail('Preu no vàlid.');
  const q = (await db(`shipping_quotes?id=eq.${quote}&select=*`))[0];
  if (!q || !q.pickup || new Date(q.expires_at) < new Date()) return json({ points: [], reason: 'expired' });
  const iso = ISO[q.country]; if (!iso) return json({ points: [] });
  const key = `${q.service_id}|${iso}|${q.zip}`;
  const hit = pointsCache.get(key);
  if (hit && Date.now() - hit.at < 600e3 && !debug) return json({ points: hit.points });
  const res = await fetch(`${PACKLINK}/dropoffs/${encodeURIComponent(q.service_id)}/${iso}/${encodeURIComponent(q.zip)}`, { headers: { Authorization: env('PACKLINK_API_KEY'), Accept: 'application/json' } });
  if (!res.ok) { console.error('Packlink dropoffs', res.status); return json({ points: [], reason: 'unavailable' }); }
  const data = await res.json().catch(() => null);
  const raw = Array.isArray(data) ? data : (data && (data.points || data.locations || data.dropoffs || data.data)) || [];
  const points = (Array.isArray(raw) ? raw : []).map(normPoint).filter(Boolean).slice(0, 12);
  if (points.length) pointsCache.set(key, { at: Date.now(), points });
  return json({ points, ...(debug ? { debug: { count: Array.isArray(raw) ? raw.length : 0, sample: JSON.stringify(Array.isArray(raw) ? raw[0] : data).slice(0, 700) } } : {}) });
}

// El client tria el punt: es desa a la comanda (encara sense pagar) si el preu triat és de recollida en punt.
async function orderPoint(req) {
  const { number, email, point } = await req.json().catch(() => ({}));
  const order = number && await getOrder(String(number).trim().toUpperCase());
  if (!order || String(order.customer?.email || '').toLowerCase() !== String(email || '').trim().toLowerCase()) return fail('Comanda no trobada.', 404);
  if (order.status !== 'nova') return fail('Aquesta comanda ja no es pot canviar.', 409);
  const qid = order.delivery?.quoteId;
  const q = qid && (await db(`shipping_quotes?id=eq.${encodeURIComponent(qid)}&select=pickup`))[0];
  if (!q?.pickup) return fail('Aquesta comanda no és de recollida en punt.');
  const clean = (v, n) => String(v ?? '').replace(/[<>]/g, '').trim().slice(0, n);
  const pt = { id: clean(point?.id, 60), name: clean(point?.name, 100), address: clean(point?.address, 140), zip: clean(point?.zip, 12), city: clean(point?.city, 80) };
  if (!pt.id || !pt.name) return fail('Tria un punt de recollida.');
  await db(`orders?number=eq.${encodeURIComponent(order.number)}`, { method: 'PATCH', body: { delivery: { ...order.delivery, pickupPoint: pt } }, prefer: 'return=minimal' });
  return json({ ok: true });
}

function priceFor(total, p, vat) {
  let v = Number(total);
  if (p.addVat) v *= 1 + vat;
  v = v * (1 + (Number(p.marginPct) || 0) / 100) + (Number(p.marginFixed) || 0);
  return Math.ceil(v * 100 - 1e-9) / 100;
}

async function packlinkServices(packages, to) {
  const q = new URLSearchParams({ 'from[country]': ORIGIN.country, 'from[zip]': ORIGIN.zip, 'to[country]': to.country, 'to[zip]': to.zip });
  packages.forEach((pk, i) => {
    q.set(`packages[${i}][weight]`, String(Math.max(0.01, pk.weight)));
    q.set(`packages[${i}][length]`, String(pk.length));
    q.set(`packages[${i}][width]`, String(pk.width));
    q.set(`packages[${i}][height]`, String(pk.height));
  });
  const res = await fetch(`${PACKLINK}/services?${q}`, { headers: { Authorization: env('PACKLINK_API_KEY'), Accept: 'application/json' } });
  if (!res.ok) { console.error('Packlink', res.status); throw Object.assign(new Error(res.status === 401 || res.status === 403 ? 'Packlink no accepta la clau.' : 'Packlink no respon.'), { status: 502 }); }
  const data = await res.json().catch(() => []);
  return Array.isArray(data) ? data : [];
}

async function shippingQuotes(req) {
  if (!env('PACKLINK_API_KEY')) return fail('Packlink no està configurat.', 503);
  const { lines, country, zip, debug } = await req.json().catch(() => ({}));
  const iso = ISO[String(country)];
  const zipText = String(zip || '').trim();
  if (!iso || !/^[A-Za-z0-9 -]{3,10}$/.test(zipText)) return fail('Adreça no vàlida.');
  if (!Array.isArray(lines) || !lines.length || lines.length > 50) return fail('La cistella és buida.');
  const cfg = await getConfig();
  const pk = cfg.shipping?.packlink || {};
  if (!pk.enabled) return json({ options: [], reason: 'off' });
  let pickupError = ''; // diagnòstic: per què no s'han pogut desar les opcions de recollida
  let dbg = null; // diagnòstic: amb debug:true es veuen els noms i marques dels serveis que torna Packlink (sense preus)
  const disabled = new Set((Array.isArray(pk.disabled) ? pk.disabled : []).map(carrierKey));
  const pu = pickupCfg(pk);

  // Productes de la base de dades (mai els pesos ni els preus que enviï el navegador)
  const qty = new Map();
  for (const l of lines) qty.set(String(l.id), Math.min(99, Math.max(1, Math.floor(Number(l.qty)) || 1)));
  const ids = [...qty.keys()].map((id) => `"${id.replace(/"/g, '')}"`).join(',');
  const rows = await db(`products?id=in.(${encodeURIComponent(ids)})&status=eq.active&select=id,data`);
  const items = rows.map((r) => ({ data: r.data || {}, qty: qty.get(r.id) }));
  if (!items.length) return fail('La cistella és buida.');
  const box = { l: 30, w: 20, h: 15, ...(pk.box || {}) };
  const parcel = packParcels(items, box);
  if (!parcel) return json({ options: [], reason: 'oversize' }); // voluminós o més de 8 paquets: es pressuposta a mà

  // Enviament gratuït: la zona de destí té un import mínim (Configuració) i la comanda l'arriba.
  const zone = (cfg.shipping?.zones || []).find((z) => z.id === zoneOf(String(country), zipText));
  const freeFrom = Number(zone?.freeFrom) || 0;
  const subtotal = subtotalOf(items);
  const free = freeFrom > 0 && subtotal >= freeFrom;

  const kg = parcel.kg;
  const packages = parcel.packages;
  const now = Date.now();

  // Preus recents per a la mateixa destinació, paquet i condició de gratuïtat: no cal tornar a preguntar a Packlink.
  let saved = await db(`shipping_quotes?country=eq.${encodeURIComponent(String(country))}&zip=eq.${encodeURIComponent(zipText)}&kg=eq.${kg}&free_applied=eq.${free}&expires_at=gt.${encodeURIComponent(new Date(now + 10 * 60e3).toISOString())}&select=*&order=price.asc&limit=30`);
  saved = saved.filter((r) => JSON.stringify(r.packages) === JSON.stringify(packages) && !disabled.has(carrierKey(r.carrier)) && (pu.enabled || !r.pickup) && (!free || Number(r.free_from) === freeFrom));
  if (debug) saved = [];
  if (!saved.length) {
    const recent = await db(`shipping_quotes?created_at=gte.${encodeURIComponent(new Date(now - 60e3).toISOString())}&select=id&limit=300`);
    if (recent.length >= 300) return fail('Massa consultes seguides. Torna-ho a provar d\'aquí a un minut.', 429);
    const vat = Number(cfg.vat) || 0.21;
    const rawServices = await packlinkServices(packages, { country: iso, zip: zipText });
    if (debug) dbg = rawServices.map((s) => ({ carrier: s?.carrier_name || s?.name, name: s?.service_name || s?.name, parcelshop: s?.delivery_to_parcelshop === true, dropoff: s?.dropoff === true, priced: !!s?.price }));
    const all = rawServices
      .filter((s) => s && s.id != null && s.price && Number.isFinite(Number(s.price.total_price)) && !disabled.has(carrierKey(s.carrier_name || s.name)));
    const byPrice = (a, b) => Number(a.price.total_price) - Number(b.price.total_price);
    // Entrega a domicili (les 6 més barates) + recollida en punt o taquilla (només els transportistes triats, com a molt 2).
    const home = all.filter((s) => s.delivery_to_parcelshop !== true).sort(byPrice).slice(0, 6);
    const pickups = pu.enabled ? all.filter((s) => s.delivery_to_parcelshop === true && isPickupCarrier(pu, s)).sort(byPrice).slice(0, 2) : [];
    const services = [...home, ...pickups].sort(byPrice);
    if (!services.length) return json({ options: [], reason: 'none' });
    const expires = new Date(now + 30 * 60e3).toISOString();
    const priced = services.map((s) => ({ s, raw: Number(s.price.total_price), client: priceFor(s.price.total_price, pk, vat) }));
    // Amb enviament gratuït, la millor opció (la més barata) no costa res al client; les altres, només la diferència.
    const floor = free ? Math.min(...priced.map((x) => x.client)) : 0;
    const quoteRows = priced.map(({ s, raw, client }) => ({
      service_id: String(s.id), carrier: /inpost/i.test(`${s.name || ''} ${s.service_name || ''}`) ? 'InPost' : String(s.carrier_name || s.name || 'Transportista').slice(0, 60), name: String(s.name || s.service_name || '').slice(0, 80),
      price: Math.max(0, Math.round((client - floor) * 100) / 100), service_price: client, raw_price: raw, free_applied: free, free_from: free ? freeFrom : null,
      transit_hours: Number.parseInt(s.transit_hours, 10) || null,
      country: String(country), zip: zipText, kg, packages, expires_at: expires,
      pickup: s.delivery_to_parcelshop === true,
    }));
    try {
      saved = await db('shipping_quotes', { method: 'POST', prefer: 'return=representation', body: quoteRows });
    } catch (e) {
      // Si encara no s'ha executat 16-recollida-en-punt.sql, la columna «pickup» no existeix: es desen només els de domicili.
      console.error('shipping_quotes (sense columna pickup?)', e?.message);
      pickupError = String(e?.message || e).slice(0, 200);
      const homeRows = quoteRows.filter((r) => !r.pickup).map(({ pickup: _p, ...r }) => r);
      if (!homeRows.length) throw e;
      saved = await db('shipping_quotes', { method: 'POST', prefer: 'return=representation', body: homeRows });
    }
    // Neteja de preus antics (no cal esperar res)
    db(`shipping_quotes?expires_at=lt.${encodeURIComponent(new Date(now - 24 * 3600e3).toISOString())}`, { method: 'DELETE', prefer: 'return=minimal' }).catch(() => {});
  }
  saved.sort((a, b) => Number(a.price) - Number(b.price));
  return json({ options: saved.map((r) => ({ id: r.id, carrier: r.carrier, name: r.name, price: Number(r.price), hours: r.transit_hours, free: !!r.free_applied && Number(r.price) === 0, pickup: !!r.pickup })), freeFrom, subtotal, parcel: { kg, packages: packages.length }, ...(dbg ? { debug: dbg, version: 31, pickupError } : {}) });
}

// ---------- Màrqueting: contactes, audiències i campanyes ----------
// Només s'escriu a qui ha acceptat rebre correus (casella al pagament o subscripció confirmada) i tothom pot
// donar-se de baixa amb un clic. Taules: contacts i campaigns (supabase/17-marqueting.sql).
const EMAIL_RE = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,200}\.[^\s@<>"]{2,}$/;
const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(v || ''));
const lcEmail = (e) => String(e || '').trim().toLowerCase();
const cleanText = (v, n) => String(v ?? '').replace(/[<>]/g, '').trim().slice(0, n);

const MKT = {
  ca: { confirmSubject: 'Confirma la teva subscripció', confirmTitle: 'Confirma la subscripció', confirmIntro: 'Has demanat rebre novetats i ofertes. Confirma-ho amb un clic:', confirmBtn: 'Confirma la subscripció', confirmIgnore: 'Si no has estat tu, ignora aquest correu: no et subscriurem.', why: 'Reps aquest correu perquè vas acceptar rebre novetats i ofertes.', unsub: 'Dona\'m de baixa' },
  es: { confirmSubject: 'Confirma tu suscripción', confirmTitle: 'Confirma la suscripción', confirmIntro: 'Has pedido recibir novedades y ofertas. Confírmalo con un clic:', confirmBtn: 'Confirmar suscripción', confirmIgnore: 'Si no has sido tú, ignora este correo: no te suscribiremos.', why: 'Recibes este correo porque aceptaste recibir novedades y ofertas.', unsub: 'Darme de baja' },
  en: { confirmSubject: 'Confirm your subscription', confirmTitle: 'Confirm your subscription', confirmIntro: 'You asked to receive news and offers. Confirm with one click:', confirmBtn: 'Confirm subscription', confirmIgnore: 'If this was not you, ignore this email: you will not be subscribed.', why: 'You are receiving this email because you agreed to receive news and offers.', unsub: 'Unsubscribe' },
  fr: { confirmSubject: 'Confirmez votre inscription', confirmTitle: 'Confirmez l\'inscription', confirmIntro: 'Vous avez demandé à recevoir nos nouveautés et offres. Confirmez en un clic :', confirmBtn: 'Confirmer l\'inscription', confirmIgnore: 'Si ce n\'était pas vous, ignorez cet e-mail : vous ne serez pas inscrit.', why: 'Vous recevez cet e-mail car vous avez accepté de recevoir nos nouveautés et offres.', unsub: 'Se désinscrire' },
};
const mktLang = (l) => (MKT[l] ? l : 'ca');

// Crea o actualitza un contacte. consent=true només quan la persona ho ha acceptat de manera explícita.
async function upsertContact({ email, name, country, zip, lang, source, consent }) {
  const e = lcEmail(email);
  const existing = (await db(`contacts?email=eq.${encodeURIComponent(e)}&select=*&limit=1`))[0];
  const f = { name: cleanText(name, 100), country: cleanText(country, 40), zip: cleanText(zip, 12), lang: mktLang(lang) };
  const now = new Date().toISOString();
  if (!existing) {
    const rows = await db('contacts', { method: 'POST', prefer: 'return=representation', body: { email: e, ...f, consent: !!consent, consent_at: consent ? now : null, consent_source: cleanText(source, 20) } });
    return rows[0];
  }
  const patch = { updated_at: now, lang: f.lang };
  for (const k of ['name', 'country', 'zip']) if (f[k]) patch[k] = f[k];
  if (consent && (!existing.consent || existing.unsubscribed_at)) Object.assign(patch, { consent: true, consent_at: now, consent_source: cleanText(source, 20), unsubscribed_at: null });
  const rows = await db(`contacts?id=eq.${existing.id}`, { method: 'PATCH', prefer: 'return=representation', body: patch });
  return rows[0];
}

// Públic. Casella del pagament (consentiment directe, però només si hi ha una comanda recent amb aquest correu)
// o subscripció del peu de la web (doble confirmació per correu).
async function subscribe(req) {
  const b = await req.json().catch(() => ({}));
  const email = lcEmail(b.email);
  if (!EMAIL_RE.test(email) || email.length > 254) return fail('Correu no vàlid.');
  const lang = mktLang(b.lang);
  let direct = false;
  if (b.source === 'checkout') {
    const esc = email.replace(/([\\%_])/g, '\\$1');
    const since = new Date(Date.now() - 2 * 3600e3).toISOString();
    const recent = await db(`orders?customer->>email=ilike.${encodeURIComponent(esc)}&created_at=gte.${encodeURIComponent(since)}&select=number&limit=1`);
    direct = recent.length > 0;
  }
  const c = await upsertContact({ email, name: b.name, country: b.country, zip: b.zip, lang, source: direct ? 'checkout' : 'newsletter', consent: direct });
  if (direct || (c.consent && !c.unsubscribed_at)) return json({ ok: true });
  if (c.confirm_sent_at && Date.now() - Date.parse(c.confirm_sent_at) < 10 * 60e3) return json({ ok: true }); // ja se n'ha enviat un fa poc
  if (!env('RESEND_API_KEY')) return fail('Els correus encara no estan configurats.', 503);
  await db(`contacts?id=eq.${c.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { confirm_sent_at: new Date().toISOString() } });
  const M = MKT[lang];
  const link = `${SITE_BASE()}/subscripcio.html?confirma=${c.token}`;
  const inner = `<h1 style="font-size:22px;margin:0 0 12px">${mailEsc(M.confirmTitle)}</h1><p style="margin:0 0 6px">${mailEsc(M.confirmIntro)}</p>${mailBtn(link, M.confirmBtn)}<p style="margin:18px 0 0;font-size:13px;color:#6e6e73">${mailEsc(M.confirmIgnore)}</p>`;
  await sendMail({ to: email, subject: M.confirmSubject, html: mailLayout(M.confirmTitle, inner, MAIL[lang]) });
  return json({ ok: true });
}

// Públic. Confirma la subscripció des de l'enllaç del correu.
async function confirmContact(req) {
  const { token } = await req.json().catch(() => ({}));
  if (!isUuid(token)) return fail('Enllaç no vàlid.');
  const c = (await db(`contacts?token=eq.${token}&select=*&limit=1`))[0];
  if (!c) return fail('Enllaç no vàlid.', 404);
  if (!c.consent || c.unsubscribed_at) await db(`contacts?id=eq.${c.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { consent: true, consent_at: new Date().toISOString(), consent_source: c.consent_source || 'newsletter', unsubscribed_at: null } });
  return json({ ok: true });
}

// Públic. Baixa amb un clic (enllaç del correu, pàgina de la web o botó «donar-se de baixa» del client de correu).
async function unsubscribeContact(req, url) {
  let token = url.searchParams.get('t');
  if (!token) token = (await req.json().catch(() => ({}))).token;
  if (!isUuid(token)) return fail('Enllaç no vàlid.');
  const c = (await db(`contacts?token=eq.${token}&select=id&limit=1`))[0];
  if (c) await db(`contacts?id=eq.${c.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { consent: false, unsubscribed_at: new Date().toISOString() } });
  return json({ ok: true });
}

// Dades per calcular audiències: contactes + què ha comprat cada correu (comandes cobrades).
async function loadAudienceData() {
  const contacts = await db('contacts?select=*&order=created_at.desc&limit=5000');
  const orders = await db('orders?status=in.(pagada,enviada,lliurada)&select=customer,lines,created_at&order=created_at.desc&limit=5000');
  const prods = await db('products?select=id,data');
  const cat = new Map(prods.map((p) => [p.id, p.data?.category]));
  const stats = new Map();
  for (const o of orders) {
    const e = lcEmail(o.customer?.email); if (!e) continue;
    const s = stats.get(e) || { orders: 0, last: 0, products: new Set(), cats: new Set(), country: '', zip: '' };
    s.orders += 1;
    const t = Date.parse(o.created_at) || 0;
    if (t >= s.last) { s.last = t; s.country = o.customer?.country || s.country; s.zip = String(o.customer?.zip || s.zip); }
    for (const l of o.lines || []) { s.products.add(l.id); const c = cat.get(l.id); if (c) s.cats.add(c); }
    stats.set(e, s);
  }
  return { contacts, stats };
}

function cleanFilters(f) {
  const arr = (v, n = 40) => (Array.isArray(v) ? v.map((x) => cleanText(x, n)).filter(Boolean).slice(0, 100) : []);
  const num = (v) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, 3650) : 0; };
  return {
    country: arr(f?.country), zipPrefixes: arr(f?.zipPrefixes, 8), language: arr(f?.language, 4), products: arr(f?.products, 80), categories: arr(f?.categories, 60),
    purchase: ['bought', 'never'].includes(f?.purchase) ? f.purchase : '', minOrders: num(f?.minOrders), lastOrderWithinDays: num(f?.lastOrderWithinDays), noOrderForDays: num(f?.noOrderForDays),
  };
}

function filterContacts(list, stats, f) {
  const now = Date.now();
  return list.filter((c) => {
    const st = stats.get(lcEmail(c.email)) || { orders: 0, last: 0, products: new Set(), cats: new Set(), country: '', zip: '' };
    const country = c.country || st.country; const zip = String(c.zip || st.zip || '');
    if (f.country.length && !f.country.includes(country)) return false;
    if (f.zipPrefixes.length && !f.zipPrefixes.some((p) => zip.startsWith(p))) return false;
    if (f.language.length && !f.language.includes(c.lang)) return false;
    if (f.purchase === 'bought' && st.orders < 1) return false;
    if (f.purchase === 'never' && st.orders > 0) return false;
    if (f.minOrders && st.orders < f.minOrders) return false;
    if (f.products.length && !f.products.some((id) => st.products.has(id))) return false;
    if (f.categories.length && !f.categories.some((id) => st.cats.has(id))) return false;
    if (f.lastOrderWithinDays && !(st.last && now - st.last < f.lastOrderWithinDays * 864e5)) return false;
    if (f.noOrderForDays && st.last && now - st.last < f.noOrderForDays * 864e5) return false; // els que mai han comprat també hi entren
    return true;
  });
}

async function mktAudience(req) {
  if (!await requireAdmin(req)) return fail('Cal ser administrador.', 401);
  const { filters } = await req.json().catch(() => ({}));
  const { contacts, stats } = await loadAudienceData();
  const eligible = contacts.filter((c) => c.consent && !c.unsubscribed_at);
  const list = filterContacts(eligible, stats, cleanFilters(filters));
  return json({
    subscribed: eligible.length, unsubscribed: contacts.filter((c) => c.unsubscribed_at).length, pending: contacts.filter((c) => !c.consent && !c.unsubscribed_at).length,
    count: list.length, sample: list.slice(0, 8).map((c) => ({ name: c.name, email: c.email, country: c.country, zip: c.zip })),
  });
}

function campaignMail(camp, c, cfg) {
  const lang = mktLang(c.lang); const M = MKT[lang];
  const first = String(c.name || '').trim().split(/\s+/)[0] || '';
  const paras = String(camp.body).replace(/\{nom\}/gi, first).split(/\n{2,}/).filter((p) => p.trim())
    .map((p) => `<p style="margin:0 0 12px">${mailEsc(p.trim()).replace(/\n/g, '<br>')}</p>`).join('');
  const co = cfg?.company || {};
  const unsub = `${SITE_BASE()}/subscripcio.html?baixa=${c.token}`;
  const inner = `<h1 style="font-size:22px;margin:0 0 14px">${mailEsc(camp.subject)}</h1>${paras}${camp.ctaLabel && camp.ctaUrl ? mailBtn(camp.ctaUrl, camp.ctaLabel) : ''}`;
  const footer = `<tr><td style="padding:18px 32px 26px;border-top:1px solid #e5e5ea;font-size:12.5px;color:#6e6e73;line-height:1.5">${mailEsc(M.why)}<br>${mailEsc(co.name || 'Snowtrike')}${co.address ? ` · ${mailEsc(co.address)}` : ''}<br><a href="${mailEsc(unsub)}" style="color:#6e6e73">${mailEsc(M.unsub)}</a></td></tr>`;
  const html = mailLayout(camp.subject, inner, { contact: '', sign: '' })
    .replace(/<tr><td style="padding:18px 32px 26px;border-top:1px solid #e5e5ea[^>]*>[\s\S]*?<\/td><\/tr>/, () => footer);
  return {
    from: env('EMAIL_FROM') || 'Snowtrike <comandes@snowtrike.es>', to: [c.email], reply_to: co.email || 'marketingsnowtrike@gmail.com',
    subject: camp.subject, html, text: htmlToText(html),
    headers: { 'List-Unsubscribe': `<${SB_URL()}/functions/v1/botiga/unsubscribe?t=${c.token}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
}

async function resendBatch(items) {
  const res = await fetch('https://api.resend.com/emails/batch', {
    method: 'POST', headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' }, body: JSON.stringify(items),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
}

// Admin. Envia una prova (a un sol correu) o la campanya a tota l'audiència triada.
async function mktSend(req) {
  const admin = await requireAdmin(req);
  if (!admin) return fail('Cal ser administrador.', 401);
  if (!env('RESEND_API_KEY')) return fail('Falta RESEND_API_KEY: els correus no estan configurats.', 503);
  const b = await req.json().catch(() => ({}));
  const camp = { subject: cleanText(b.subject, 150), body: String(b.body || '').replace(/[<>]/g, '').slice(0, 8000), ctaLabel: cleanText(b.ctaLabel, 60), ctaUrl: String(b.ctaUrl || '').trim().slice(0, 500) };
  if (!camp.subject || !camp.body.trim()) return fail('Cal un assumpte i un text.');
  if (camp.ctaUrl && !/^https:\/\/[^\s]+$/.test(camp.ctaUrl)) return fail('L\'enllaç del botó ha de començar per https://');
  const cfg = await getConfig();
  const filters = cleanFilters(b.filters);
  if (b.test) {
    const to = lcEmail(b.test);
    if (!EMAIL_RE.test(to)) return fail('Correu de prova no vàlid.');
    await resendBatch([campaignMail({ ...camp, subject: `[Prova] ${camp.subject}` }, { email: to, name: 'Prova', lang: mktLang(b.lang), token: '00000000-0000-0000-0000-000000000000' }, cfg)]);
    await db('campaigns', { method: 'POST', prefer: 'return=minimal', body: { subject: camp.subject, body: camp.body, cta_label: camp.ctaLabel, cta_url: camp.ctaUrl, filters, kind: 'test', recipients: 1, sent: 1, created_by: admin } });
    return json({ ok: true, test: true });
  }
  const { contacts, stats } = await loadAudienceData();
  const list = filterContacts(contacts.filter((c) => c.consent && !c.unsubscribed_at), stats, filters);
  if (!list.length) return fail('No hi ha cap contacte amb aquests filtres.');
  if (list.length > 1000) return fail('Massa contactes per a una sola campanya (màxim 1.000). Afina els filtres.');
  const rec = (await db('campaigns', { method: 'POST', prefer: 'return=representation', body: { subject: camp.subject, body: camp.body, cta_label: camp.ctaLabel, cta_url: camp.ctaUrl, filters, kind: 'campaign', recipients: list.length, created_by: admin } }))[0];
  let sent = 0; let failed = 0; let lastError = '';
  for (let i = 0; i < list.length; i += 50) {
    const chunk = list.slice(i, i + 50);
    try { await resendBatch(chunk.map((c) => campaignMail(camp, c, cfg))); sent += chunk.length; }
    catch (e) { failed += chunk.length; lastError = String(e?.message || e).slice(0, 300); console.error('campanya', lastError); }
    if (i + 50 < list.length) await new Promise((r) => setTimeout(r, 700)); // Resend: màxim 2 peticions per segon
  }
  await db(`campaigns?id=eq.${rec.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { sent, failed, error: lastError || null } });
  return json({ ok: true, recipients: list.length, sent, failed, error: lastError || undefined });
}

async function mktCampaigns(req) {
  if (!await requireAdmin(req)) return fail('Cal ser administrador.', 401);
  return json({ campaigns: await db('campaigns?select=id,subject,kind,recipients,sent,failed,error,created_at&order=created_at.desc&limit=20') });
}

async function mktContacts(req) {
  if (!await requireAdmin(req)) return fail('Cal ser administrador.', 401);
  return json({ contacts: await db('contacts?select=email,name,country,zip,lang,consent,consent_at,consent_source,unsubscribed_at,created_at&order=created_at.desc&limit=5000') });
}

// Admin. Afegeix contactes que ja han donat el consentiment (p. ex. clients que t'ho han demanat a la botiga o per correu).
async function mktAdd(req) {
  const admin = await requireAdmin(req);
  if (!admin) return fail('Cal ser administrador.', 401);
  const { contacts, consent } = await req.json().catch(() => ({}));
  if (consent !== true) return fail('Cal confirmar que aquestes persones t\'han donat permís per escriure\'ls.');
  if (!Array.isArray(contacts) || !contacts.length || contacts.length > 500) return fail('Afegeix entre 1 i 500 contactes.');
  let added = 0; let skipped = 0;
  for (const c of contacts) {
    const email = lcEmail(c?.email);
    if (!EMAIL_RE.test(email)) { skipped++; continue; }
    await upsertContact({ email, name: c.name, country: c.country, zip: c.zip, lang: c.lang, source: 'admin', consent: true });
    added++;
  }
  return json({ ok: true, added, skipped });
}

// ---------- Cancel·lacions ----------
// El client (número + correu) o l'administrador (sessió) cancel·len una comanda que encara no ha sortit.
// Si ja estava cobrada amb targeta, es reemborsa tot l'import a Stripe abans de cancel·lar.
async function cancelOrder(req) {
  const { number, email } = await req.json().catch(() => ({}));
  const order = number && await getOrder(String(number).trim().toUpperCase());
  const admin = !email && await requireAdmin(req);
  if (!order) return fail('Comanda no trobada.', 404);
  if (!admin && String(order.customer?.email || '').toLowerCase() !== String(email || '').trim().toLowerCase()) return fail('Comanda no trobada.', 404);
  if (order.status === 'cancel·lada') return json({ ok: true, already: true });
  if (!['nova', 'pagada'].includes(order.status)) return fail('Aquesta comanda ja ha sortit i no es pot cancel·lar. Escriu-nos a marketingsnowtrike@gmail.com.', 409);
  if (!admin && order.status === 'pagada') {
    const cfg = await getConfig();
    const hours = Number(cfg.cancel?.hours) || 24;
    const paidAt = Date.parse(order.payment?.paidAt || order.created_at);
    if (order.label || order.shipped_at) return fail('La comanda ja s\'està preparant per enviar. Escriu-nos a marketingsnowtrike@gmail.com.', 409);
    if (Date.now() > paidAt + hours * 3600e3) return fail(`El termini per cancel·lar (${hours} h) ja ha passat. Escriu-nos a marketingsnowtrike@gmail.com.`, 409);
  }

  let refund = { amount: 0, manual: false };
  if (order.status === 'pagada') {
    const pi = order.payment?.paymentIntent;
    if (order.method === 'card' && pi) {
      if (!env('STRIPE_SECRET_KEY')) return fail('Stripe no està connectat.', 503);
      try {
        const r = await stripe('refunds', { payment_intent: pi, reason: 'requested_by_customer', metadata: { order_number: order.number } }, `cancel-${order.number}`);
        refund = { amount: Number(r.amount) / 100, id: r.id, at: new Date().toISOString() };
      } catch (e) {
        console.error('refund', e);
        if (e.stripe?.code !== 'charge_already_refunded') return fail('No s\'ha pogut fer el reemborsament a Stripe, així que la comanda no s\'ha cancel·lat. Escriu-nos a marketingsnowtrike@gmail.com. (' + e.message + ')', 502);
        refund = { amount: Number(order.total), already: true };
      }
    } else {
      refund = { amount: 0, manual: true }; // transferència o cobrament manual: el venedor retorna els diners
    }
  } else if (order.payment?.session && env('STRIPE_SECRET_KEY')) {
    // Pendent de pagament: tanca la pàgina de pagament perquè no es pugui pagar després
    await stripe(`checkout/sessions/${encodeURIComponent(order.payment.session)}/expire`, {}).catch(() => {});
  }
  await db('rpc/cancel_order', { method: 'POST', body: { p_number: order.number, p_by: admin ? 'venedor' : 'client', p_refund: refund } });
  await mailOrder(order.number, 'cancelled', { refund }).catch((e) => console.error('correu', e));
  if (!admin) {
    await notifyAdmins({
      title: 'Comanda cancel·lada pel client',
      body: [order.number, eurText(order.total), order.customer?.name, refund.manual ? 'Cal tornar els diners a mà' : refund.amount ? `Reemborsats ${eurText(refund.amount)}` : ''].filter(Boolean).join(' · '),
      url: `/admin.html#/comandes/${encodeURIComponent(order.number)}`, tag: `${order.number}-cancel`,
    }).catch((e) => console.error('avís', e));
  }
  return json({ ok: true, refunded: refund.amount, manual: refund.manual });
}

// Tots els transportistes i preus que ofereix Packlink ara mateix (només per a l'administrador).
async function packlinkPrices(req) {
  if (!await requireAdmin(req)) return fail('Cal ser administrador.', 401);
  if (!env('PACKLINK_API_KEY')) return fail('Packlink no està configurat.', 503);
  const b = await req.json().catch(() => ({}));
  const iso = ISO[String(b.country || 'Espanya')];
  const zip = String(b.zip || '').trim();
  if (!iso || !/^[A-Za-z0-9 -]{3,10}$/.test(zip)) return fail('Adreça no vàlida.');
  const cfg = await getConfig();
  const pk = cfg.shipping?.packlink || {};
  const box = { l: 30, w: 20, h: 15, ...(pk.box || {}) };
  const lim = (v, d, max) => Math.min(max, Math.max(0.1, Number(v) || d));
  const parcel = { kg: lim(b.kg, 5, 70), length: Math.ceil(lim(b.l, box.l, 300)), width: Math.ceil(lim(b.w, box.w, 300)), height: Math.ceil(lim(b.h, box.h, 300)) };
  const disabled = new Set((Array.isArray(pk.disabled) ? pk.disabled : []).map(carrierKey));
  const vat = Number(cfg.vat) || 0.21;
  const list = (await packlinkServices([{ weight: parcel.kg, length: parcel.length, width: parcel.width, height: parcel.height }], { country: iso, zip })).filter((s) => s && s.price);
  return json({
    parcel, margin: { pct: Number(pk.marginPct) || 0, fixed: Number(pk.marginFixed) || 0, addVat: !!pk.addVat },
    services: list.map((s) => ({
      carrier: String(s.carrier_name || s.name || ''), name: String(s.name || s.service_name || ''), category: String(s.category || ''),
      base: Number(s.price.base_price) || null, tax: Number(s.price.tax_price) || 0, total: Number(s.price.total_price),
      client: priceFor(s.price.total_price, pk, vat), hours: Number.parseInt(s.transit_hours, 10) || null, time: String(s.transit_time || ''),
      parcelshop: s.delivery_to_parcelshop === true, dropoff: s.dropoff === true, enabled: !disabled.has(carrierKey(s.carrier_name || s.name)),
    })).filter((s) => Number.isFinite(s.total)).sort((a, c) => a.total - c.total),
  });
}

// ---------- Correus als clients (Resend) ----------
// Secrets: RESEND_API_KEY (obligatori per enviar), EMAIL_FROM (p. ex. "Snowtrike <comandes@snowtrike.es>").
// Cada correu d'una comanda s'envia una sola vegada (orders.email_log guarda quan).
const SITE_BASE = () => (env('SITE_URLS').split(',').map((s) => s.trim().replace(/\/$/, '')).find((u) => u.startsWith('https://')) || 'https://snowtrike.es/');
const mailEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const MAIL = {
  ca: {
    hi: 'Hola, {name}', order: 'Comanda', total: 'Total', shipping: 'Enviament', free: 'Gratuït', address: 'Adreça d\'enviament', pickupAt: 'Punt de recollida', track: 'Segueix la comanda', invoice: 'Descarrega la factura', credit: 'Factura rectificativa', contact: 'Si tens qualsevol dubte, respon aquest correu o truca\'ns al +34 654 11 84 02.', sign: 'Snowtrike · Sant Salvador de Guardiola',
    paid: { subject: 'Hem rebut la teva comanda {number}', title: 'Gràcies per la teva compra', intro: 'Hem rebut el pagament de {total} i ja preparem la comanda.', cancel: 'Si te n\'penedeixes, pots cancel·lar-la fins al {date} mentre no hagi sortit del taller; et retornem tot l\'import.' },
    shipped: { subject: 'La teva comanda {number} ha sortit', title: 'La teva comanda ja està en camí', intro: 'Hem entregat el paquet al transportista.', carrier: 'Transportista', tracking: 'Número de seguiment', link: 'Segueix el paquet' },
    delivered: { subject: 'La teva comanda {number} s\'ha lliurat', title: 'Comanda lliurada', intro: 'El transportista ha marcat la comanda com a lliurada. Esperem que tot estigui bé; si hi ha qualsevol problema, escriu-nos.' },
    cancelled: { subject: 'Comanda {number} cancel·lada', title: 'Hem cancel·lat la teva comanda', intro: 'La comanda s\'ha cancel·lat.', refunded: 'T\'hem retornat {amount} a la targeta. El banc pot trigar entre 5 i 10 dies laborables a mostrar-ho.', manual: 'Et retornarem l\'import manualment; t\'escriurem per acordar-ho.' },
    welcome: { subject: 'Et donem la benvinguda a Snowtrike', title: 'Compte creat', intro: 'Ja tens compte a Snowtrike. Hi pots guardar les teves dades d\'enviament i veure les teves comandes; així la propera compra serà molt més ràpida.', cta: 'Obre el meu compte' },
  },
  es: {
    hi: 'Hola, {name}', order: 'Pedido', total: 'Total', shipping: 'Envío', free: 'Gratis', address: 'Dirección de envío', pickupAt: 'Punto de recogida', track: 'Seguir el pedido', invoice: 'Descargar la factura', credit: 'Factura rectificativa', contact: 'Si tienes cualquier duda, responde a este correo o llámanos al +34 654 11 84 02.', sign: 'Snowtrike · Sant Salvador de Guardiola',
    paid: { subject: 'Hemos recibido tu pedido {number}', title: 'Gracias por tu compra', intro: 'Hemos recibido el pago de {total} y ya preparamos el pedido.', cancel: 'Si cambias de opinión, puedes cancelarlo hasta el {date} mientras no haya salido del taller; te devolvemos todo el importe.' },
    shipped: { subject: 'Tu pedido {number} ha salido', title: 'Tu pedido ya está en camino', intro: 'Hemos entregado el paquete al transportista.', carrier: 'Transportista', tracking: 'Número de seguimiento', link: 'Seguir el paquete' },
    delivered: { subject: 'Tu pedido {number} se ha entregado', title: 'Pedido entregado', intro: 'El transportista ha marcado el pedido como entregado. Esperamos que todo esté bien; si hay cualquier problema, escríbenos.' },
    cancelled: { subject: 'Pedido {number} cancelado', title: 'Hemos cancelado tu pedido', intro: 'El pedido se ha cancelado.', refunded: 'Te hemos devuelto {amount} a la tarjeta. El banco puede tardar entre 5 y 10 días laborables en mostrarlo.', manual: 'Te devolveremos el importe manualmente; te escribiremos para acordarlo.' },
    welcome: { subject: 'Te damos la bienvenida a Snowtrike', title: 'Cuenta creada', intro: 'Ya tienes cuenta en Snowtrike. Puedes guardar tus datos de envío y ver tus pedidos; así la próxima compra será mucho más rápida.', cta: 'Abrir mi cuenta' },
  },
  en: {
    hi: 'Hello, {name}', order: 'Order', total: 'Total', shipping: 'Shipping', free: 'Free', address: 'Shipping address', pickupAt: 'Pick-up point', track: 'Track your order', invoice: 'Download your invoice', credit: 'Credit note', contact: 'If you have any questions, just reply to this email or call us on +34 654 11 84 02.', sign: 'Snowtrike · Sant Salvador de Guardiola, Spain',
    paid: { subject: 'We have received your order {number}', title: 'Thank you for your order', intro: 'We have received your payment of {total} and we are preparing your order.', cancel: 'If you change your mind, you can cancel it until {date} as long as it hasn\'t left our workshop; we refund the full amount.' },
    shipped: { subject: 'Your order {number} has shipped', title: 'Your order is on its way', intro: 'We have handed the parcel to the carrier.', carrier: 'Carrier', tracking: 'Tracking number', link: 'Track the parcel' },
    delivered: { subject: 'Your order {number} has been delivered', title: 'Order delivered', intro: 'The carrier has marked your order as delivered. We hope everything is fine; if there is any problem, please write to us.' },
    cancelled: { subject: 'Order {number} cancelled', title: 'We have cancelled your order', intro: 'The order has been cancelled.', refunded: 'We have refunded {amount} to your card. Your bank may take 5 to 10 working days to show it.', manual: 'We will refund the amount manually; we will write to you to arrange it.' },
    welcome: { subject: 'Welcome to Snowtrike', title: 'Account created', intro: 'You now have a Snowtrike account. You can save your shipping details and see your orders, so your next purchase is much quicker.', cta: 'Open my account' },
  },
  fr: {
    hi: 'Bonjour {name}', order: 'Commande', total: 'Total', shipping: 'Livraison', free: 'Gratuite', address: 'Adresse de livraison', pickupAt: 'Point relais', track: 'Suivre la commande', invoice: 'Télécharger la facture', credit: 'Facture d\'avoir', contact: 'Pour toute question, répondez à cet e-mail ou appelez-nous au +34 654 11 84 02.', sign: 'Snowtrike · Sant Salvador de Guardiola, Espagne',
    paid: { subject: 'Nous avons reçu votre commande {number}', title: 'Merci pour votre achat', intro: 'Nous avons reçu votre paiement de {total} et nous préparons votre commande.', cancel: 'Si vous changez d\'avis, vous pouvez l\'annuler jusqu\'au {date} tant qu\'elle n\'a pas quitté l\'atelier ; nous vous remboursons l\'intégralité du montant.' },
    shipped: { subject: 'Votre commande {number} est partie', title: 'Votre commande est en route', intro: 'Nous avons remis le colis au transporteur.', carrier: 'Transporteur', tracking: 'Numéro de suivi', link: 'Suivre le colis' },
    delivered: { subject: 'Votre commande {number} a été livrée', title: 'Commande livrée', intro: 'Le transporteur a indiqué que votre commande a été livrée. Nous espérons que tout va bien ; en cas de problème, écrivez-nous.' },
    cancelled: { subject: 'Commande {number} annulée', title: 'Nous avons annulé votre commande', intro: 'La commande a été annulée.', refunded: 'Nous vous avons remboursé {amount} sur votre carte. Votre banque peut mettre 5 à 10 jours ouvrés à l\'afficher.', manual: 'Nous vous rembourserons le montant manuellement ; nous vous écrirons pour l\'organiser.' },
    welcome: { subject: 'Bienvenue chez Snowtrike', title: 'Compte créé', intro: 'Vous avez maintenant un compte Snowtrike. Vous pouvez enregistrer vos informations de livraison et consulter vos commandes : votre prochain achat sera bien plus rapide.', cta: 'Ouvrir mon compte' },
  },
};
const fillMail = (s, v = {}) => String(s).replace(/\{(\w+)\}/g, (_, k) => (k in v ? v[k] : `{${k}}`));
const mailLang = (l) => (MAIL[l] ? l : 'ca');

function mailLayout(title, inner, M) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${mailEsc(title)}</title></head>
<body style="margin:0;background:#f5f5f7;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#1d1d1f">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:14px">
<tr><td style="padding:28px 32px 8px;font-weight:700;letter-spacing:.08em;font-size:15px">SNOWTRIKE</td></tr>
<tr><td style="padding:8px 32px 28px;font-size:15px;line-height:1.55">${inner}</td></tr>
<tr><td style="padding:18px 32px 26px;border-top:1px solid #e5e5ea;font-size:12.5px;color:#6e6e73;line-height:1.5">${mailEsc(M.contact)}<br>${mailEsc(M.sign)}</td></tr>
</table></td></tr></table></body></html>`;
}
const mailBtn = (href, label) => `<p style="margin:22px 0 0"><a href="${mailEsc(href)}" style="background:#1d1d1f;color:#ffffff;padding:12px 22px;border-radius:99px;text-decoration:none;display:inline-block;font-weight:600">${mailEsc(label)}</a></p>`;
const htmlToText = (h) => h.replace(/<(br|\/p|\/tr|\/h1|\/h2)\s*\/?>/gi, '\n').replace(/<a [^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/gi, '$2 ($1)').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/\n{3,}/g, '\n\n').trim();

async function sendMail({ to, subject, html }) {
  if (!env('RESEND_API_KEY')) throw new Error('Falta RESEND_API_KEY.');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env('EMAIL_FROM') || 'Snowtrike <comandes@snowtrike.es>', to: [to], reply_to: 'marketingsnowtrike@gmail.com', subject, html, text: htmlToText(html) }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
}

function orderTable(o, M) {
  const rows = (o.lines || []).map((l) => `<tr><td style="padding:6px 0">${mailEsc(l.name)}${l.variant ? ` <span style="color:#6e6e73">${mailEsc(l.variant)}</span>` : ''} × ${Number(l.qty)}</td><td align="right" style="padding:6px 0">${eurText(l.total)}</td></tr>`).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0;font-size:14.5px;border-top:1px solid #e5e5ea;border-bottom:1px solid #e5e5ea">${rows}
<tr><td style="padding:6px 0;color:#6e6e73">${mailEsc(M.shipping)}${o.delivery?.name ? ` · ${mailEsc(o.delivery.name)}` : ''}</td><td align="right" style="padding:6px 0">${Number(o.shipping) > 0 ? eurText(o.shipping) : mailEsc(M.free)}</td></tr>
<tr><td style="padding:8px 0;font-weight:700">${mailEsc(M.total)}</td><td align="right" style="padding:8px 0;font-weight:700">${eurText(o.total)}</td></tr></table>`;
}

// Enllaç secret a la factura (o a la rectificativa) d'una comanda.
const invoiceUrl = (o, credit = false) => `${SITE_BASE()}/factura.html?n=${encodeURIComponent(o.number)}&k=${encodeURIComponent(o.invoice_token)}${credit ? '&tipus=r' : ''}`;

function buildOrderMail(kind, o, extra, cfg) {
  const lang = mailLang(o.customer?.lang);
  const M = MAIL[lang]; const K = M[kind];
  const vars = { number: o.number, name: (o.customer?.name || '').split(' ')[0] || '', total: eurText(o.total) };
  const trackUrl = `${SITE_BASE()}/seguiment.html?n=${encodeURIComponent(o.number)}`;
  let inner = `<h1 style="font-size:22px;margin:0 0 12px">${mailEsc(K.title)}</h1><p style="margin:0 0 6px">${mailEsc(fillMail(M.hi, vars))}.</p><p style="margin:0 0 6px">${mailEsc(fillMail(K.intro, vars))}</p>`;
  if (kind === 'paid') {
    const hours = Number(cfg.cancel?.hours) || 24;
    const until = new Date(Date.parse(o.payment?.paidAt || o.created_at) + hours * 3600e3);
    const date = until.toLocaleString({ ca: 'ca-ES', es: 'es-ES', en: 'en-GB', fr: 'fr-FR' }[lang], { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });
    const c = o.customer || {};
    inner += `<p style="margin:14px 0 0;font-weight:600">${mailEsc(M.order)} ${mailEsc(o.number)}</p>${orderTable(o, M)}`
      + (o.delivery?.pickupPoint
        ? `<p style="margin:0 0 6px;font-size:14px"><b>${mailEsc(M.pickupAt)}</b><br>${mailEsc(o.delivery.pickupPoint.name)}<br>${mailEsc(o.delivery.pickupPoint.address)}<br>${mailEsc(o.delivery.pickupPoint.zip)} ${mailEsc(o.delivery.pickupPoint.city)}</p>`
        : `<p style="margin:0 0 6px;font-size:14px"><b>${mailEsc(M.address)}</b><br>${mailEsc(c.name)}<br>${mailEsc(c.address)}<br>${mailEsc(c.zip)} ${mailEsc(c.city)}<br>${mailEsc(c.country)}</p>`)
      + `<p style="margin:14px 0 0;font-size:14px;color:#6e6e73">${mailEsc(fillMail(K.cancel, { date }))}</p>${mailBtn(trackUrl, M.track)}`
      + (o.invoice_number && o.invoice_token ? `<p style="margin:12px 0 0;font-size:14px"><a href="${mailEsc(invoiceUrl(o))}" style="color:#1d1d1f">${mailEsc(M.invoice)} (${mailEsc(o.invoice_number)})</a></p>` : '');
  } else if (kind === 'shipped') {
    const carrier = o.label?.carrier && o.label.provider !== 'prova' ? o.label.carrier : o.delivery?.carrier || '';
    const tracking = o.label?.provider === 'prova' ? '' : o.label?.tracking || '';
    const link = /^https:\/\//.test(o.label?.trackingUrl || '') ? o.label.trackingUrl : trackUrl;
    inner += `<p style="margin:14px 0 0;font-weight:600">${mailEsc(M.order)} ${mailEsc(o.number)}</p>`
      + (carrier || tracking ? `<p style="margin:6px 0 0;font-size:14.5px">${carrier ? `${mailEsc(K.carrier)}: <b>${mailEsc(carrier)}</b><br>` : ''}${tracking ? `${mailEsc(K.tracking)}: <b>${mailEsc(tracking)}</b>` : ''}</p>` : '')
      + mailBtn(link, K.link);
  } else if (kind === 'delivered') {
    inner += `<p style="margin:14px 0 0;font-weight:600">${mailEsc(M.order)} ${mailEsc(o.number)}</p>`;
  } else if (kind === 'cancelled') {
    const r = extra.refund || o.refund || {};
    inner += `<p style="margin:14px 0 0;font-weight:600">${mailEsc(M.order)} ${mailEsc(o.number)}</p>`
      + (Number(r.amount) > 0 ? `<p style="margin:6px 0 0">${mailEsc(fillMail(K.refunded, { amount: eurText(r.amount) }))}</p>` : r.manual ? `<p style="margin:6px 0 0">${mailEsc(K.manual)}</p>` : '')
      + (o.credit_number && o.invoice_token ? `<p style="margin:12px 0 0;font-size:14px"><a href="${mailEsc(invoiceUrl(o, true))}" style="color:#1d1d1f">${mailEsc(M.credit)} (${mailEsc(o.credit_number)})</a></p>` : '');
  }
  return { subject: fillMail(K.subject, vars), html: mailLayout(K.title, inner, M) };
}

// Envia el correu d'una comanda (una sola vegada per tipus). No falla mai: si el correu no es pot enviar, la comanda continua igual.
async function mailOrder(number, kind, extra = {}) {
  if (!env('RESEND_API_KEY')) return { sent: 0, reason: 'RESEND_API_KEY no configurada' };
  const o = await getOrder(number);
  if (!o || !o.customer?.email) return { sent: 0, reason: 'comanda no trobada' };
  const log = o.email_log || {};
  if (log[kind]) return { sent: 0, reason: 'ja enviat' };
  const claimed = await db(`orders?number=eq.${encodeURIComponent(number)}&${encodeURIComponent(`email_log->>${kind}`)}=is.null`, {
    method: 'PATCH', prefer: 'return=representation', body: { email_log: { ...log, [kind]: new Date().toISOString() } },
  });
  if (!claimed?.length) return { sent: 0, reason: 'ja enviat' };
  try {
    const m = buildOrderMail(kind, claimed[0], extra, await getConfig());
    await sendMail({ to: o.customer.email, ...m });
    return { sent: 1 };
  } catch (e) {
    console.error('correu', kind, number, e.message);
    await db(`orders?number=eq.${encodeURIComponent(number)}`, { method: 'PATCH', prefer: 'return=minimal', body: { email_log: log } }).catch(() => {});
    return { sent: 0, reason: e.message };
  }
}

// L'administrador avisa el client que la comanda ha sortit o s'ha lliurat.
async function orderMail(req) {
  if (!await requireAdmin(req)) return fail('Cal ser administrador.', 401);
  const { number, kind } = await req.json().catch(() => ({}));
  if (!['shipped', 'delivered'].includes(kind)) return fail('Tipus de correu no vàlid.');
  const o = number && await getOrder(String(number));
  if (!o) return fail('Comanda no trobada.', 404);
  if (kind === 'shipped' && !['enviada', 'lliurada'].includes(o.status)) return fail('La comanda encara no està enviada.');
  if (kind === 'delivered' && o.status !== 'lliurada') return fail('La comanda encara no està lliurada.');
  return json(await mailOrder(o.number, kind));
}

// Correu de benvinguda: el crida la botiga amb la sessió del client acabat de crear (una sola vegada).
async function welcomeMail(req) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
  if (!token || !env('RESEND_API_KEY')) return json({ sent: 0 });
  const res = await fetch(`${SB_URL()}/auth/v1/user`, { headers: { apikey: SB_KEY(), Authorization: `Bearer ${token}` } });
  if (!res.ok) return fail('Sessió no vàlida.', 401);
  const u = await res.json();
  const { lang } = await req.json().catch(() => ({}));
  if (!u?.email || u.app_metadata?.welcomed || Date.now() - Date.parse(u.created_at) > 3600e3) return json({ sent: 0 });
  const M = MAIL[mailLang(lang)]; const K = M.welcome;
  const name = String(u.user_metadata?.name || '').split(' ')[0];
  const inner = `<h1 style="font-size:22px;margin:0 0 12px">${mailEsc(K.title)}</h1>${name ? `<p style="margin:0 0 6px">${mailEsc(fillMail(M.hi, { name }))}.</p>` : ''}<p style="margin:0 0 6px">${mailEsc(K.intro)}</p>${mailBtn(`${SITE_BASE()}/compte.html`, K.cta)}`;
  try {
    await sendMail({ to: u.email, subject: K.subject, html: mailLayout(K.title, inner, M) });
  } catch (e) { console.error('benvinguda', e.message); return json({ sent: 0 }); }
  await fetch(`${SB_URL()}/auth/v1/admin/users/${u.id}`, {
    method: 'PUT', headers: { apikey: SB_KEY(), ...SB_AUTH(), 'Content-Type': 'application/json' }, body: JSON.stringify({ app_metadata: { ...(u.app_metadata || {}), welcomed: true } }),
  }).catch(() => {});
  return json({ sent: 1 });
}

// ---------- Traducció automàtica del catàleg (DeepL) ----------
// Secret DEEPL_API_KEY. Les claus del pla gratuït acaben en ":fx" i van a un altre servidor.
const TX_TARGETS = { ca: 'CA', es: 'ES', en: 'EN-GB', fr: 'FR' };
async function translateTexts(req) {
  if (!await requireAdmin(req)) return fail('Cal ser administrador.', 401);
  const key = env('DEEPL_API_KEY');
  if (!key) return fail('La traducció automàtica encara no està configurada (falta DEEPL_API_KEY).', 503);
  const { texts } = await req.json().catch(() => ({}));
  if (!Array.isArray(texts) || !texts.length || texts.length > 50 || texts.some((x) => typeof x !== 'string' || !x) || texts.join('').length > 20000) return fail('Textos no vàlids.');
  const host = key.endsWith(':fx') ? 'api-free.deepl.com' : 'api.deepl.com';
  const out = {};
  await Promise.all(Object.entries(TX_TARGETS).map(async ([lang, target]) => {
    const res = await fetch(`https://${host}/v2/translate`, {
      method: 'POST',
      headers: { Authorization: `DeepL-Auth-Key ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: texts, target_lang: target }),
    });
    if (!res.ok) throw new Error(res.status === 456 ? "S'ha gastat el límit mensual de DeepL." : `DeepL ha respost ${res.status}.`);
    const data = await res.json();
    // Si el text ja és en aquest idioma, es deixa tal com l'ha escrit.
    out[lang] = data.translations.map((r, i) => (String(r.detected_source_language).toLowerCase() === lang ? texts[i] : r.text));
  }));
  return json(out);
}

// ---------- Rutes ----------
export async function handle(req) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const url = new URL(req.url);
  const route = url.pathname.replace(/^.*\/botiga/, '') || '/';
  try {
    if (req.method === 'GET' && route === '/geo') return json({ country: (req.headers.get('cf-ipcountry') || '').toUpperCase().slice(0, 2), region: (req.headers.get('cf-region-code') || '').toUpperCase().slice(0, 6), ...(url.searchParams.has('debug') ? { headers: [...req.headers.keys()].filter((k) => /^(cf-|x-)/.test(k)) } : {}) });
    if (req.method === 'GET' && route === '/status') return json({ stripe: !!env('STRIPE_SECRET_KEY'), sendcloud: hasSendcloud(), push: await pushReady(), packlink: !!env('PACKLINK_API_KEY'), email: !!env('RESEND_API_KEY') });
    if (req.method === 'POST' && route === '/shipping-quotes') return await shippingQuotes(req);
    if (req.method === 'POST' && route === '/pickup-points') return await pickupPoints(req);
    if (req.method === 'POST' && route === '/order-point') return await orderPoint(req);
    if (req.method === 'POST' && route === '/subscribe') return await subscribe(req);
    if (req.method === 'POST' && route === '/confirm') return await confirmContact(req);
    if (req.method === 'POST' && route === '/unsubscribe') return await unsubscribeContact(req, url);
    if (req.method === 'POST' && route === '/mkt-audience') return await mktAudience(req);
    if (req.method === 'POST' && route === '/mkt-send') return await mktSend(req);
    if (req.method === 'POST' && route === '/mkt-add') return await mktAdd(req);
    if (req.method === 'GET' && route === '/mkt-campaigns') return await mktCampaigns(req);
    if (req.method === 'GET' && route === '/mkt-contacts') return await mktContacts(req);
    if (req.method === 'GET' && route === '/push-key') return await pushKey();
    if (req.method === 'POST' && route === '/push-subscribe') return await pushSubscribe(req);
    if (req.method === 'POST' && route === '/push-unsubscribe') return await pushUnsubscribe(req);
    if (req.method === 'POST' && route === '/push-test') return await pushTest(req);
    if (req.method === 'POST' && route === '/notify') return await notifyNew(req);
    if (req.method === 'POST' && route === '/checkout') return await checkout(req);
    if (req.method === 'POST' && route === '/cancel') return await cancelOrder(req);
    if (req.method === 'POST' && route === '/translate') return await translateTexts(req);
    if (req.method === 'POST' && route === '/order-mail') return await orderMail(req);
    if (req.method === 'POST' && route === '/welcome') return await welcomeMail(req);
    if (req.method === 'POST' && route === '/packlink-prices') return await packlinkPrices(req);
    if (req.method === 'POST' && route === '/stripe-webhook') return await stripeWebhook(req);
    if (req.method === 'POST' && route === '/labels') return await labels(req);
    if (req.method === 'GET' && route === '/label') return await labelPdf(req, url);
    if (req.method === 'GET' && route === '/sendcloud-methods') return await sendcloudMethods(req);
    if (req.method === 'POST' && route === '/sendcloud-webhook') return await sendcloudWebhook(req);
    return fail('Ruta desconeguda.', 404);
  } catch (e) {
    console.error(e);
    return fail(e.message || 'Error intern.', e.status || 500);
  }
}
export const _test = { verifyStripe, hmacHex, form, encryptPush, vapidAuth, b64u, unb64u, packParcels, priceFor, zoneOf, subtotalOf, buildOrderMail };

if (globalThis.Deno?.serve) Deno.serve(handle);
