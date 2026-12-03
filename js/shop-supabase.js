/* Snowtrike · la botiga contra Supabase.
   account.js demana coses com "/api/checkout"; aquí es tradueixen a Supabase (comptes, base de
   dades i funció "botiga"), perquè les pàgines siguin les mateixes que amb el servidor local.
   Només s'activa si js/config.js diu type: 'supabase'. */
(function () {
  const B = window.SNOWTRIKE_BACKEND || {};
  if (B.type !== 'supabase') return;
  const KEY = 'st.cust';
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } };
  const write = (v) => { try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY); } catch (e) {} };
  const fail = (msg, status = 400) => { throw Object.assign(new Error(msg), { status }); };

  async function call(path, { method = 'GET', body, token, prefer } = {}) {
    const res = await fetch(B.url + path, {
      method,
      headers: { apikey: B.key, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(prefer ? { Prefer: prefer } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null; try { data = text ? JSON.parse(text) : null; } catch (e) {}
    if (!res.ok) {
      const msg = String((data && (data.msg || data.error_description || data.message || data.error)) || '');
      if (/invalid login|invalid_grant/i.test(msg)) fail('Correu o contrasenya incorrectes.', 401);
      if (/already|registered/i.test(msg)) fail('Ja hi ha un compte amb aquest correu.', 409);
      fail(msg || 'No s\'ha pogut connectar amb la botiga.', res.status);
    }
    return data;
  }

  const keep = (d) => {
    const old = read() || {};
    write({ access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Date.now() + (d.expires_in || 3600) * 1000,
      id: (d.user && d.user.id) || old.id, email: (d.user && d.user.email) || old.email, name: (d.user && d.user.user_metadata && d.user.user_metadata.name) || old.name || '' });
  };
  async function session() {
    const s = read();
    if (!s) return null;
    if (Date.now() < s.expires_at - 60e3) return s;
    try { keep(await call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: s.refresh_token } })); return read(); } catch (e) { write(null); return null; }
  }
  const need = async () => (await session()) || fail('Cal iniciar sessió', 401);

  async function signUp(email, password, name) {
    if (String(password || '').length < 8) fail('La contrasenya ha de tenir almenys 8 caràcters');
    const d = await call('/auth/v1/signup', { method: 'POST', body: { email, password, data: { name } } });
    if (!d.access_token) fail('T\'hem enviat un correu per confirmar el compte. Obre\'l i després inicia sessió.', 202);
    keep(d);
    const s = read();
    fetch(B.url + '/functions/v1/botiga/welcome', { method: 'POST', keepalive: true, headers: { apikey: B.key, Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' }, body: JSON.stringify({ lang: window.I18N && window.I18N.lang }) }).catch(() => {});
  }
  // Dades desades del client: una sola adreça (supabase/12-comptes.sql)
  async function saveProfile(contact, fact, env) {
    const s = await need();
    const a = env && env.same === false ? env : fact || {};
    await call('/rest/v1/customers?on_conflict=user_id', {
      method: 'POST', token: s.access_token, prefer: 'resolution=merge-duplicates,return=minimal',
      body: { user_id: s.id, name: `${contact.nom} ${contact.cognoms}`.trim(), phone: contact.tel, nif: (fact && fact.nif) || '', address: a.adreca || '', zip: a.cp || '', city: a.poblacio || '', country: a.pais || 'Espanya' },
    });
  }
  async function me() {
    const s = await session();
    if (!s) return { customer: null };
    const [c] = (await call('/rest/v1/customers?select=*', { token: s.access_token })) || [];
    const [nom, ...rest] = String((c && c.name) || s.name || '').split(' ');
    const admin = await call('/rest/v1/rpc/is_admin', { method: 'POST', token: s.access_token, body: {} }).catch(() => false);
    return { customer: {
      nom: nom || '', cognoms: rest.join(' '), email: s.email, tel: (c && c.phone) || '', admin: !!admin,
      fact: c ? { empresa: c.name, nif: c.nif, adreca: c.address, cp: c.zip, poblacio: c.city, provincia: '', pais: c.country } : {},
      env: { same: true },
    } };
  }

  const STATUS = { nova: 'pending', pagada: 'paid', enviada: 'shipped', lliurada: 'shipped', 'cancel·lada': 'cancelled' };
  const METHOD = { card: 'Targeta', transfer: 'Transferència bancària', bizum: 'Bizum' };
  const cents = (n) => Math.round(Number(n || 0) * 100);
  // El país s'escriu a mà: es converteix al nom que fa servir el càlcul d'enviament.
  const COUNTRIES = [[/^(es|espa(ny|ñ)a|spain|espagne)?$/i, 'Espanya'], [/^(fran[cç](a|ia|e))$/i, 'França'], [/^portugal$/i, 'Portugal'], [/^(it[aà]l(ia|y)|italie)$/i, 'Itàlia'], [/^(alemanya|alemania|germany|allemagne)$/i, 'Alemanya']];
  const country = (v) => { const t = String(v || '').trim(); const hit = COUNTRIES.find(([re]) => re.test(t)); return hit ? hit[1] : t; };
  window.SHOP_COUNTRY = country;

  async function config() {
    const [[store], products] = await Promise.all([call('/rest/v1/store?select=value&key=eq.config'), call('/rest/v1/products?select=data&status=eq.active')]);
    return { stripe: true, shipping: store && store.value && store.value.shipping, products: products.map((r) => r.data) };
  }
  function view(o) {
    const c = o.customer || {};
    const [nom, ...rest] = String(c.name || '').split(' ');
    const fact = { empresa: c.name, nif: c.nif, adreca: c.address, cp: c.zip, poblacio: c.city, provincia: '', pais: c.country };
    return {
      n: o.number, token: o.invoice_token || '', date: o.created_at || o.invoiceDate, status: STATUS[o.status] || 'pending',
      metode: METHOD[o.method] || o.method || '', email: c.email, total_cents: cents(o.total), has_quote: false,
      contact: { nom, cognoms: rest.join(' '), email: c.email, tel: c.phone }, fact, env: { same: true },
      items: (o.lines || []).map((l) => ({ name: l.name, variant: l.variant, qty: l.qty, unit_cents: cents(l.unit), plan: o.plan === '3m' ? '3 mesos sense interessos' : '' })),
      shipping_cents: cents(o.shipping), pickup: !!(o.delivery && o.delivery.method === 'pickup'),
      invoice: o.invoice_number || o.invoice ? { number: o.invoice_number || o.invoice, issued_at: o.invoice_date || o.invoiceDate, base_cents: cents(o.total) - cents(o.vat), vat_cents: cents(o.vat), total_cents: cents(o.total) } : null,
    };
  }

  async function checkout(body) {
    let s = await session();
    if (!s && body.createAccount) { await signUp(body.contact.email, body.password, `${body.contact.nom} ${body.contact.cognoms}`); s = read(); }
    if (s) await saveProfile(body.contact, body.fact, body.env).catch(() => {});
    const to = body.env && body.env.same === false ? body.env : body.fact;
    const method = { 'Targeta': 'card', 'Transferència bancària': 'transfer', 'Bizum': 'bizum' }[body.metode] || 'card';
    const order = await call('/rest/v1/rpc/place_order', {
      method: 'POST', token: s && s.access_token,
      body: { payload: {
        method, shipping: body.delivery === 'pickup' ? 'pickup' : 'home', plan: method === 'card' && body.items.some((x) => x.plan) ? '3m' : '',
        customer: { name: `${body.contact.nom} ${body.contact.cognoms}`, email: body.contact.email, phone: body.contact.tel, nif: body.fact.nif, address: to.adreca, zip: to.cp, city: to.poblacio, country: country(to.pais), lang: (window.I18N && window.I18N.lang) || 'es' },
        lines: body.items.map((x) => ({ id: x.sku, qty: x.qty, options: x.opts || {} })),
      } },
    });
    let pay = null;
    if (method === 'card') {
      const res = await fetch(B.url + '/functions/v1/botiga/checkout', { method: 'POST', headers: { apikey: B.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ number: order.number, returnTo: new URL('./', location.href).href }) }).catch(() => null);
      const d = res ? await res.json().catch(() => ({})) : {};
      if (res && res.ok && d.url) pay = d.url;
      else if (res && res.status !== 404 && res.status !== 503) fail(d.error || 'No s\'ha pogut iniciar el pagament.');
    }
    if (!pay) fetch(B.url + '/functions/v1/botiga/notify', { method: 'POST', keepalive: true, headers: { apikey: B.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ order: order.number }) }).catch(() => {});
    return { n: order.number, token: order.invoice_token || '', pay };
  }

  window.SHOP_API = async function (url, method, body) {
    const u = new URL(url, 'http://x');
    switch (method + ' ' + u.pathname) {
      case 'POST /api/auth/register':
        await signUp(body.email, body.password, `${body.nom} ${body.cognoms}`);
        await saveProfile(body, {}, { same: true }).catch(() => {});
        return { ok: true };
      case 'POST /api/auth/login': keep(await call('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: body.email, password: body.password } })); return { ok: true };
      case 'POST /api/auth/logout': {
        const s = read();
        if (s) await call('/auth/v1/logout', { method: 'POST', token: s.access_token }).catch(() => {});
        write(null); return { ok: true };
      }
      case 'GET /api/me': return me();
      case 'PUT /api/me': await saveProfile(body.contact, body.fact, body.env); return { ok: true };
      case 'GET /api/orders': {
        const s = await need();
        return { orders: ((await call(`/rest/v1/orders?select=*&user_id=eq.${s.id}&order=created_at.desc`, { token: s.access_token })) || []).map(view) };
      }
      case 'GET /api/order': {
        const n = u.searchParams.get('n') || '', t = u.searchParams.get('t') || '', s = await session();
        if (s) {
          const [o] = (await call('/rest/v1/orders?select=*&number=eq.' + encodeURIComponent(n), { token: s.access_token })) || [];
          if (o) return { order: view(o) };
        }
        const inv = await call('/rest/v1/rpc/order_invoice', { method: 'POST', body: { p_number: n, p_token: t || null } });
        if (!inv || inv.pending) fail('No hem trobat aquesta comanda.', 404);
        return { order: view(inv) };
      }
      case 'GET /api/config': return config();
      case 'POST /api/checkout': return checkout(body);
    }
    return fail('No trobat', 404);
  };
})();
