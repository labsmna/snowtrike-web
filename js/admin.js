// Panell d'administració. Treballa sobre una còpia del catàleg (draft): els
// canvis s'acumulen entre pantalles i es desen tots alhora, com a Shopify.
// Comandes i pressupostos es desen a l'instant (no formen part del catàleg).
(function () {
  const app = document.getElementById('app');
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const eur = (n) => new Intl.NumberFormat('ca-ES', { style: 'currency', currency: 'EUR' }).format(n || 0);
  const fmtDate = (iso) => new Date(iso).toLocaleString('ca-ES', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const uid = (p) => `${p}-${Math.random().toString(36).slice(2, 10)}`;
  const LANGS = [['es', 'Castellà'], ['en', 'Anglès'], ['fr', 'Francès']];
  const P_LANGS = [['ca', 'Català'], ...LANGS]; // productes: també el català pot ser una traducció
  const ARTS = [['trike', 'Snowtrike'], ['hoodie', 'Dessuadora'], ['tee', 'Samarreta'], ['beanie', 'Gorro'], ['cap', 'Gorra'], ['stickers', 'Adhesius'], ['gift', 'Targeta regal']];
  const ORDER_STATUS = { nova: ['Pendent de pagament', 'badge-warn'], pagada: ['Pagada', 'badge-ok'], enviada: ['Enviada', 'badge-ok'], lliurada: ['Lliurada', ''], 'cancel·lada': ['Cancel·lada', 'badge-bad'] };
  const QUOTE_STATUS = { nou: ['Nou', 'badge-info'], respost: ['Respost', 'badge-warn'], acceptat: ['Acceptat', 'badge-ok'], descartat: ['Descartat', 'badge-bad'] };

  const store = {
    get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch { /* mode privat */ } },
  };

  const BE = window.AdminBackend; // capa de dades: Supabase o servidor local (js/admin-backend.js)
  let saved = null; // últim catàleg desat
  let draft = null; // còpia de treball
  let dirty = false;
  let orders = [];
  let quotes = [];
  const ui = { productFilter: 'all', productQuery: '', productCat: '', productSort: 'pos', selected: new Set(), orderFilter: 'preparar', orderQuery: '', clientQuery: '', period: 30, tab: {}, sec: {} };

  // Qualsevol error de sessió caducada torna a la pantalla d'accés.
  function handle(err) {
    if (err?.auth) { logout(true); return; }
    toast(err.message, true);
  }
  const upload = (file) => BE.upload(file);

  let toastTimer;
  function toast(msg, bad = false) {
    const el = $('.toast');
    el.textContent = msg; el.hidden = false; el.classList.toggle('is-bad', bad);
    clearTimeout(toastTimer); toastTimer = setTimeout(() => (el.hidden = true), 3200);
  }

  // ---------- App al mòbil ----------
  const isApp = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let installPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); installPrompt = e;
    $('#install-btn')?.removeAttribute('hidden');
    const bar = $('#installbar'); if (bar && !installDismissed()) { bar.hidden = false; $('[data-install="go"]', bar)?.removeAttribute('hidden'); }
  });
  window.addEventListener('appinstalled', () => { installPrompt = null; $('#installbar')?.setAttribute('hidden', ''); });
  // Avís a dalt del panell: "Instal·la'l al mòbil". Es pot tancar i no torna a sortir en aquest dispositiu.
  const installDismissed = () => { try { return localStorage.getItem('st-admin-install') === 'no'; } catch { return false; } };
  const isTouch = () => matchMedia('(pointer: coarse)').matches;
  function installBar() {
    if (isApp() || installDismissed()) return '<div class="installbar" id="installbar" hidden></div>';
    const show = installPrompt || isIOS() || isTouch();
    return `<div class="installbar" id="installbar" ${show ? '' : 'hidden'}>
      <span class="installbar__icon">${LOGO}</span>
      <span class="installbar__txt"><b>Tingues el panell al mòbil</b><small>Com una app: s'obre d'un toc i et pot avisar de les comandes noves.</small></span>
      <button class="btn btn-lime" type="button" data-install="go" ${installPrompt ? '' : 'hidden'}>Instal·la</button>
      <button class="btn btn-ghost" type="button" data-install="how" ${installPrompt ? 'hidden' : ''}>Com fer-ho</button>
      <button class="installbar__x" type="button" data-install="close" aria-label="Tanca l'avís">×</button>
      <p class="installbar__how" hidden>${isIOS()
        ? 'Obre aquesta pàgina amb <b>Safari</b>, toca <b>Compartir</b> (el quadrat amb la fletxa cap amunt) i després <b>Afegeix a la pantalla d’inici</b>.'
        : 'Al menú <b>⋮</b> de Chrome, toca <b>Instal·la l’aplicació</b> o <b>Afegeix a la pantalla d’inici</b>.'}</p>
    </div>`;
  }
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-install]'); if (!b) return;
    const bar = $('#installbar');
    if (b.dataset.install === 'close') { try { localStorage.setItem('st-admin-install', 'no'); } catch {} bar.hidden = true; return; }
    if (b.dataset.install === 'how') { const how = $('.installbar__how', bar); how.hidden = !how.hidden; return; }
    if (b.dataset.install === 'go' && installPrompt) {
      installPrompt.prompt();
      const r = await installPrompt.userChoice.catch(() => null);
      installPrompt = null;
      if (r?.outcome === 'accepted') bar.hidden = true;
      else { b.hidden = true; $('[data-install="how"]', bar).hidden = false; }
    }
  });
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    // En tocar un avís amb el panell ja obert: ves a la comanda i refresca.
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type !== 'obre') return;
      const u = new URL(e.data.url, location.href);
      if (u.hash) location.hash = u.hash;
      refreshLive(true);
    });
  }

  // ---------- Comandes al moment ----------
  // Cada minut (i en tornar a obrir l'app) es tornen a llegir comandes i
  // pressupostos. El catàleg no es toca, per no perdre canvis sense desar.
  let refreshing = false;
  async function refreshLive(force = false) {
    if (!draft || refreshing || !BE.loadLive) return;
    if (!force && document.visibilityState !== 'visible') return;
    refreshing = true;
    try {
      const before = new Set(orders.map((o) => `${o.number}:${o.status}`));
      const live = await BE.loadLive();
      const changed = live.orders.length !== orders.length || live.quotes.length !== quotes.length
        || live.orders.some((o) => !before.has(`${o.number}:${o.status}`))
        || live.quotes.some((q) => quotes.find((x) => x.ref === q.ref)?.status !== q.status);
      const fresh = live.orders.filter((o) => o.status === 'pagada' && !orders.some((x) => x.number === o.number && x.status === 'pagada'));
      orders = live.orders; quotes = live.quotes;
      if (!changed) return;
      const r = route();
      const editing = document.activeElement?.matches?.('input, textarea, select') && $('#main')?.contains(document.activeElement);
      if (['inici', 'comandes', 'seguiment', 'pressupostos', 'clients', 'informes'].includes(r.section) && !editing) render();
      else paintCounts();
      if (fresh.length) toast(fresh.length === 1 ? `Nova comanda pagada: ${fresh[0].number}` : `${fresh.length} comandes pagades noves`);
    } catch (err) {
      if (err?.auth) handle(err);
    } finally { refreshing = false; }
  }
  setInterval(refreshLive, 60_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshLive(); });

  // ---------- Accés ----------
  const LOGO = '<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="14" fill="#000"/><path fill="#d4f21c" d="M14 10h36v9H23v9h27v27H14v-9h27v-9H14z"/></svg>';

  function showLogin(message = '') {
    app.innerHTML = `
      <div class="login">
        <form id="login" novalidate>
          <div class="brand">${LOGO} SNOWTRIKE</div>
          <div><h1>Administració</h1><p class="muted">Entra per gestionar la botiga.</p></div>
          ${BE.needsEmail ? '<label class="field"><span>Correu</span><input type="email" name="email" autocomplete="username" value="marketingsnowtrike@gmail.com" required></label>' : ''}
          <label class="field"><span>Contrasenya</span><input type="password" name="password" autocomplete="current-password" required autofocus></label>
          ${BE.needsEmail ? `<label class="remember"><input type="checkbox" name="remember" ${isApp() ? 'checked' : ''}> Recorda'm en aquest dispositiu</label>` : ''}
          <p class="error" ${message ? '' : 'hidden'}>${esc(message)}</p>
          <button class="btn" type="submit" style="min-height:40px">Entra</button>
          ${BE.canRecover ? '<button type="button" class="link-btn small" id="forgot">He oblidat la contrasenya</button>' : ''}
          <a href="/" class="small">← Torna a la botiga</a>
        </form>
      </div>`;
    $('#forgot')?.addEventListener('click', () => showForgot($('#login').email?.value.trim()));
    $('#login').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('button', e.target); btn.disabled = true;
      try {
        await BE.login({ email: e.target.email?.value.trim(), password: e.target.password.value, remember: !!e.target.remember?.checked });
        await boot();
      } catch (err) {
        btn.disabled = false;
        const p = $('.error'); p.textContent = err.message; p.hidden = false;
      }
    });
  }

  // Demana el correu per recuperar la contrasenya.
  function showForgot(email = '') {
    app.innerHTML = `
      <div class="login">
        <form id="forgot-form" novalidate>
          <div class="brand">${LOGO} SNOWTRIKE</div>
          <div><h1>Contrasenya oblidada</h1><p class="muted">T'enviarem un correu amb un enllaç per posar-ne una de nova.</p></div>
          <label class="field"><span>Correu</span><input type="email" name="email" autocomplete="username" value="${esc(email || 'marketingsnowtrike@gmail.com')}" required></label>
          <p class="error" hidden></p>
          <p class="ok-msg" hidden></p>
          <button class="btn" type="submit" style="min-height:40px">Envia'm l'enllaç</button>
          <button type="button" class="link-btn small" id="back-login">← Torna a l'entrada</button>
        </form>
      </div>`;
    $('#back-login').addEventListener('click', () => showLogin());
    $('#forgot-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target, btn = $('button[type=submit]', f), err = $('.error', f), ok = $('.ok-msg', f);
      err.hidden = true; ok.hidden = true;
      if (!f.email.checkValidity()) { err.textContent = 'Escriu un correu vàlid.'; err.hidden = false; return; }
      btn.disabled = true;
      try {
        await BE.recover(f.email.value.trim());
        ok.innerHTML = `Fet. Si <b>${esc(f.email.value.trim())}</b> té accés al panell, en uns minuts hi rebràs un correu. Obre l'enllaç des d'aquest mateix dispositiu. Mira també el correu brossa.`;
        ok.hidden = false;
      } catch (x) { err.textContent = x.message; err.hidden = false; }
      btn.disabled = false;
    });
  }

  // L'enllaç del correu torna aquí amb el testimoni a l'adreça: demana la contrasenya nova.
  function showNewPassword(tokens) {
    app.innerHTML = `
      <div class="login">
        <form id="newpw" novalidate>
          <div class="brand">${LOGO} SNOWTRIKE</div>
          <div><h1>Contrasenya nova</h1><p class="muted">Tria la contrasenya amb què entraràs al panell.</p></div>
          <label class="field"><span>Contrasenya nova</span><input type="password" name="next" autocomplete="new-password" minlength="10" required autofocus><small>Mínim 10 caràcters.</small></label>
          <label class="field"><span>Repeteix-la</span><input type="password" name="repeat" autocomplete="new-password" minlength="10" required></label>
          <label class="remember"><input type="checkbox" name="remember" checked> Recorda'm en aquest dispositiu</label>
          <p class="error" hidden></p>
          <button class="btn" type="submit" style="min-height:40px">Desa i entra</button>
        </form>
      </div>`;
    $('#newpw').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target, btn = $('button[type=submit]', f), err = $('.error', f);
      const fail = (m) => { err.textContent = m; err.hidden = false; };
      err.hidden = true;
      if (f.next.value.length < 10) return fail('Ha de tenir com a mínim 10 caràcters.');
      if (f.next.value !== f.repeat.value) return fail('Les dues contrasenyes no coincideixen.');
      btn.disabled = true;
      try {
        localStorage.setItem('st.remember', f.remember.checked ? '1' : '');
        if (!f.remember.checked) localStorage.removeItem('st.remember');
      } catch { /* mode privat */ }
      try {
        await BE.setNewPassword(tokens, f.next.value);
        location.hash = '#/inici';
        toast('Contrasenya nova desada.');
        await boot();
      } catch (x) { btn.disabled = false; fail(x.message); }
    });
  }

  function logout(expired = false) {
    BE.logout();
    dirty = false;
    showLogin(expired ? 'La sessió ha caducat. Torna a entrar.' : '');
  }

  async function boot() {
    try {
      const { catalog, orders: ord, quotes: quo } = await BE.loadAll();
      saved = catalog; draft = clone(catalog); orders = ord; quotes = quo; dirty = false;
      if (!location.hash) location.hash = '#/inici';
      render();
    } catch (err) {
      showLogin(err.auth ? 'La sessió ha caducat. Torna a entrar.' : err.message);
    }
  }

  // ---------- Desar ----------
  function markDirty() {
    if (dirty) return;
    dirty = true;
    paintSavebar();
  }
  function paintSavebar() {
    const el = $('#savebar');
    if (!el) return;
    el.hidden = !dirty;
  }
  async function save() {
    const btn = $('#save'); btn.disabled = true; btn.textContent = 'Desant…';
    try {
      saved = await BE.saveCatalog(draft, saved);
      draft = clone(saved); dirty = false;
      toast(BE.txError ? `Canvis desats, però sense traduir: ${BE.txError}` : 'Canvis desats. Ja són visibles a la botiga.');
      render();
    } catch (err) {
      handle(err);
    } finally {
      btn.disabled = false; btn.textContent = 'Desa';
    }
  }
  function discard() {
    draft = clone(saved); dirty = false;
    const r = route();
    if (r.id && !findItem(r)) location.hash = `#/${r.section}`;
    render();
  }
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- Estructura ----------
  const ICONS = {
    inici: '<path d="M3 10.5L12 3l9 7.5V21h-6v-6H9v6H3z"/>',
    comandes: '<path d="M4 4h16v16H4zM4 9h16M9 9v11"/>',
    seguiment: '<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7zM7 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM17 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z"/>',
    pressupostos: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5"/>',
    marqueting: '<path d="M3 6h18v12H3zM3 7l9 6 9-6"/>',
    productes: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9"/>',
    anuncis: '<path d="M4 10v4h3l6 4V6L7 10zM16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/>',
    portada: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 15l5-5 4 4 3-3 6 6"/><circle cx="15.5" cy="8.5" r="1.5"/>',
    clients: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c.6-3.6 3-5.5 6-5.5s5.4 1.9 6 5.5M16 5a3.5 3.5 0 0 1 0 6.5M18 15c1.7.8 2.7 2.5 3 5"/>',
    informes: '<path d="M4 20V4M4 20h16M8 16v-5M12 16V7M16 16v-8"/>',
    configuracio: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  };
  const icon = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${ICONS[k]}</svg>`;

  function route() {
    const [section = 'inici', id] = location.hash.replace(/^#\/?/, '').split('/');
    return { section, id };
  }
  function findItem(r) {
    if (r.section === 'productes') return draft.products.find((p) => p.id === r.id);
    if (r.section === 'anuncis') return draft.announcements.find((a) => a.id === r.id);
    return null;
  }

  // Al menú: comandes pagades per preparar i pressupostos per respondre.
  const counts = () => ({ newOrders: orders.filter((o) => o.status === 'pagada').length, newQuotes: quotes.filter((q) => q.status === 'nou').length });
  function paintCounts() {
    const c = counts();
    [['comandes', c.newOrders], ['pressupostos', c.newQuotes]].forEach(([k, n]) => {
      const a = $(`.side a[href="#/${k}"]`);
      if (!a) return;
      $('.count', a)?.remove();
      if (n) a.insertAdjacentHTML('beforeend', `<span class="count">${n}</span>`);
    });
  }

  // Dies d'entrega per defecte perquè els camps de Configuració surtin plens.
  function fillShipDefaults() {
    draft.config.company = { name: "Snowtrike SL", nif: "", address: "", registry: "", email: "marketingsnowtrike@gmail.com", phone: "+34 654 11 84 02", ...(draft.config.company || {}) };
    const s = draft.config.shipping || (draft.config.shipping = {});
    draft.config.cancel = { hours: 24, ...(draft.config.cancel || {}) };
    s.packlink = { enabled: false, marginPct: 0, marginFixed: 0, addVat: false, pickupEnabled: true, pickupCarriers: 'InPost', ...(s.packlink || {}) };
    s.packlink.box = { l: 30, w: 20, h: 15, ...(s.packlink.box || {}) };
    if (!Array.isArray(s.packlink.disabled)) s.packlink.disabled = [];
    s.flat = { standard: false, express: false, maxKg: 30, ...(s.flat || {}) };
    (s.zones || []).forEach((z) => { if (z.flatStd == null) z.flatStd = 0; if (z.flatExp == null) z.flatExp = 0; });
    const SH = window.SnowtrikeShipping;
    if (s.prepDays == null || s.prepDays === '') s.prepDays = SH.DEFAULT_PREP;
    (s.zones || []).forEach((z) => {
      if (!Array.isArray(z.days) || z.days.length !== 2) z.days = (SH.DEFAULT_DAYS[z.id] || [2, 5]).slice();
    });
  }

  function render() {
    if (!draft) return;
    const r = route();
    if (r.section === 'configuracio') fillShipDefaults();
    if (r.section === 'configuracio' && r.id) ui.sec.cfg = r.id; // #/configuracio/compte obre directament la pestanya
    const { newOrders, newQuotes } = counts();
    const nav = (key, label, count) => `<a href="#/${key}" class="${r.section === key ? 'is-on' : ''}">${icon(key)}${label}${count ? `<span class="count">${count}</span>` : ''}</a>`;
    app.innerHTML = `
      <div class="savebar" id="savebar" ${dirty ? '' : 'hidden'}>
        <strong>Canvis sense desar</strong>
        <button class="btn btn-ghost" id="discard">Descarta</button>
        <button class="btn btn-save" id="save">Desa</button>
      </div>
      <header class="top">
        <button class="menu-toggle" aria-label="Menú" aria-expanded="false">☰</button>
        <span class="brand">${LOGO} SNOWTRIKE <small>Administració</small></span>
        <span class="spacer"></span>
        <a href="/" target="_blank" rel="noopener">Veure la botiga ↗</a>
        <a href="#/configuracio/compte" class="top-pw">Contrasenya</a>
        <button id="logout">Surt</button>
      </header>
      ${installBar()}
      <div class="shell">
        <nav class="side" aria-label="Administració">
          ${nav('inici', 'Inici')}
          <p class="side-group">Vendes</p>
          ${nav('comandes', 'Comandes', newOrders)}
          ${nav('seguiment', 'Enviaments')}
          ${nav('pressupostos', 'Pressupostos', newQuotes)}
          ${nav('clients', 'Clients')}
          ${nav('marqueting', 'Màrqueting')}
          ${nav('informes', 'Informes')}
          <p class="side-group">Botiga</p>
          ${nav('productes', 'Productes')}
          ${nav('portada', 'Portada')}
          ${nav('anuncis', 'Anuncis')}
          <hr>
          ${nav('configuracio', 'Configuració')}
          <a href="#/configuracio/compte" class="side-sub">Canvia la contrasenya</a>
        </nav>
        <main class="main" id="main">${(VIEWS[r.section] || VIEWS.inici)(r.id)}</main>
      </div>`;
    $('#save').addEventListener('click', save);
    $('#discard').addEventListener('click', discard);
    $('#logout').addEventListener('click', () => {
      if (dirty && !confirm('Tens canvis sense desar. Vols sortir igualment?')) return;
      logout();
    });
    const side = $('.side');
    $('.menu-toggle').addEventListener('click', (e) => {
      const open = !side.classList.contains('is-open');
      side.classList.toggle('is-open', open); e.currentTarget.setAttribute('aria-expanded', String(open));
    });
    (BINDS[r.section] || (() => {}))(r.id);
  }
  window.addEventListener('hashchange', () => { if (draft) { render(); window.scrollTo(0, 0); } });

  // ---------- Utilitats de formulari ----------
  function getPath(obj, path) { return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj); }
  function setPath(obj, path, value) {
    const keys = path.split('.');
    let o = obj;
    keys.slice(0, -1).forEach((k) => { if (o[k] == null || typeof o[k] !== 'object') o[k] = {}; o = o[k]; });
    o[keys[keys.length - 1]] = value;
  }
  const toParas = (v) => v.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
  const fromParas = (a) => (Array.isArray(a) ? a.join('\n\n') : '');

  // Enllaça els camps [data-f] d'un contenidor a un objecte del draft.
  function bindFields(root, target, onChange) {
    $$('[data-f]', root).forEach((el) => {
      const path = el.dataset.f;
      const type = el.dataset.type;
      const cur = getPath(target, path);
      if (el.type === 'checkbox') el.checked = !!cur;
      else if (type === 'paras') el.value = fromParas(cur);
      else if (type === 'percent') el.value = cur != null ? Math.round(cur * 1000) / 10 : '';
      else if (type === 'list') el.value = Array.isArray(cur) ? cur.join(', ') : '';
      else el.value = cur ?? '';
      el.addEventListener(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', () => {
        let v = el.type === 'checkbox' ? el.checked : el.value;
        if (type === 'number') v = v === '' ? 0 : +v;
        if (type === 'percent') v = (+v || 0) / 100;
        if (type === 'paras') v = toParas(v);
        if (type === 'list') v = v.split(',').map((x) => x.trim()).filter(Boolean);
        setPath(target, path, v);
        markDirty();
        onChange?.(path, v);
      });
    });
  }

  function bindTabs(root) {
    $$('[data-tabs]', root).forEach((tabs) => {
      const key = tabs.dataset.tabs;
      const show = (lang) => {
        ui.tab[key] = lang;
        $$('button', tabs).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.lang === lang)));
        $$(`[data-panel="${key}"]`, root).forEach((p) => { p.hidden = p.dataset.lang !== lang; });
      };
      $$('button', tabs).forEach((b) => b.addEventListener('click', () => show(b.dataset.lang)));
      show(ui.tab[key] || 'es');
    });
  }

  // Pestanyes d'apartat: amaguen els blocs [data-sec] que no toquen (els camps
  // continuen al document, així no es perd cap canvi en passar d'una a l'altra).
  const secTabs = (key, tabs) => {
    const cur = tabs.some(([k]) => k === ui.sec[key]) ? ui.sec[key] : tabs[0][0];
    return `<div class="sec-tabs" role="tablist" data-sec-tabs="${key}">${tabs.map(([k, label]) => `<button type="button" role="tab" data-sec-tab="${k}" aria-selected="${k === cur}">${label}</button>`).join('')}</div>`;
  };
  function bindSecTabs(root) {
    $$('[data-sec-tabs]', root).forEach((bar) => {
      const key = bar.dataset.secTabs;
      const show = (k) => {
        ui.sec[key] = k;
        $$('[data-sec-tab]', bar).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.secTab === k)));
        $$(`[data-sec^="${key}:"]`, root).forEach((el) => { el.hidden = !el.dataset.sec.split(' ').includes(`${key}:${k}`); });
      };
      $$('[data-sec-tab]', bar).forEach((b) => b.addEventListener('click', () => { show(b.dataset.secTab); window.scrollTo(0, 0); }));
      show($('[aria-selected="true"]', bar).dataset.secTab);
    });
  }

  function bindDrop(drop, onFiles) {
    const input = $('input[type=file]', drop);
    drop.addEventListener('click', (e) => { if (e.target !== input) input.click(); });
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    input.addEventListener('change', () => { onFiles([...input.files]); input.value = ''; });
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('is-over'); onFiles([...e.dataTransfer.files]); });
  }

  const thumb = (p) => (p.images?.[0] ? `<img class="pthumb" src="${esc(p.images[0])}" alt="">` : `<span class="pthumb">${esc(p.name.slice(0, 2).toUpperCase())}</span>`);
  const statusBadge = (p) => (p.status === 'active' ? '<span class="badge badge-ok">Actiu</span>' : '<span class="badge">Esborrany</span>');
  const categoryName = (id) => draft.categories.find((c) => c.id === id)?.name || id;

  // ---------- Vistes ----------
  const VIEWS = {};
  const BINDS = {};

  // ---------- Xifres de vendes (només comandes cobrades) ----------
  const SOLD = ['pagada', 'enviada', 'lliurada'];
  const PERIODS = [[7, '7 dies'], [30, '30 dies'], [90, '90 dies'], [365, '12 mesos']];
  const sum = (list, f) => list.reduce((s, x) => s + (Number(f(x)) || 0), 0);
  const units = (list) => sum(list, (o) => sum(o.lines || [], (l) => l.qty));
  const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d; };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const soldBetween = (from, to) => orders.filter((o) => SOLD.includes(o.status) && new Date(o.date) >= from && new Date(o.date) < to);
  // Període actual (inclou avui) i l'anterior de la mateixa durada, per comparar.
  function periodData(days) {
    const end = addDays(dayStart(Date.now()), 1);
    const from = addDays(end, -days);
    return { from, end, now: soldBetween(from, end), before: soldBetween(addDays(from, -days), from) };
  }
  function soldByProduct(list) {
    const by = new Map();
    list.forEach((o) => (o.lines || []).forEach((l) => {
      const key = l.id || `${l.name} ${l.variant || ''}`;
      const r = by.get(key) || { id: l.id, name: l.name, variant: l.variant || '', qty: 0, total: 0, orders: new Set() };
      r.qty += Number(l.qty) || 0; r.total += Number(l.total) || 0; r.orders.add(o.number);
      by.set(key, r);
    }));
    return [...by.values()].sort((a, b) => b.total - a.total);
  }
  const sold30 = () => new Map(soldByProduct(periodData(30).now).map((r) => [r.id, r.qty]));

  const periodPicker = () => `<div class="seg" role="group" aria-label="Període">${PERIODS.map(([d, l]) => `<button type="button" data-period="${d}" class="${ui.period === d ? 'is-on' : ''}" aria-pressed="${ui.period === d}">${l}</button>`).join('')}</div>`;
  const bindPeriod = () => $$('[data-period]').forEach((b) => b.addEventListener('click', () => { ui.period = +b.dataset.period; render(); }));

  function delta(now, before) {
    if (!before) return '<small>sense dades per comparar</small>';
    const pct = Math.round(((now - before) / before) * 100);
    return `<small><em class="${pct > 0 ? 'up' : pct < 0 ? 'down' : ''}">${pct > 0 ? '▲' : pct < 0 ? '▼' : '='} ${Math.abs(pct)}%</em> respecte l'anterior</small>`;
  }

  // Barres de vendes: per dia, per setmana (90 dies) o per mes (12 mesos).
  function salesBuckets(p) {
    const out = [];
    const short = (d) => `${d.getDate()}/${d.getMonth() + 1}`;
    if (ui.period === 365) {
      const first = new Date(p.end.getFullYear(), p.end.getMonth() - 11, 1);
      for (let i = 0; i < 12; i++) {
        const a = new Date(first.getFullYear(), first.getMonth() + i, 1);
        const label = a.toLocaleDateString('ca-ES', { month: 'short' });
        out.push({ a, b: new Date(a.getFullYear(), a.getMonth() + 1, 1), label, title: a.toLocaleDateString('ca-ES', { month: 'long', year: 'numeric' }) });
      }
    } else {
      const step = ui.period === 90 ? 7 : 1;
      for (let a = p.from; a < p.end; a = addDays(a, step)) {
        const b = addDays(a, step) < p.end ? addDays(a, step) : p.end;
        out.push({ a, b, label: short(a), title: step === 1 ? short(a) : `${short(a)} – ${short(addDays(b, -1))}` });
      }
    }
    return out.map((x) => { const l = soldBetween(x.a, x.b); return { ...x, total: sum(l, (o) => o.total), n: l.length }; });
  }
  function niceMax(v) {
    if (v <= 0) return 100;
    const base = 10 ** Math.floor(Math.log10(v));
    return [1, 2, 4, 5, 10].map((k) => k * base).find((k) => k >= v);
  }
  function salesChart(p) {
    const data = salesBuckets(p);
    const max = niceMax(Math.max(...data.map((d) => d.total)));
    const every = Math.max(1, Math.ceil(data.length / (window.innerWidth < 600 ? 4 : 7)));
    const axis = (v) => `${new Intl.NumberFormat('ca-ES', { maximumFractionDigits: 0 }).format(v)} €`;
    return `
      <div class="chart">
        <div class="chart-y"><span>${axis(max)}</span><span>${axis(max / 2)}</span><span>0 €</span></div>
        <div class="chart-plot">
          <div class="bars">${data.map((d) => `<button type="button" class="bar" data-tip="${esc(`${d.title}|${eur(d.total)}|${d.n} ${d.n === 1 ? 'comanda' : 'comandes'}`)}" aria-label="${esc(`${d.title}: ${eur(d.total)}, ${d.n} comandes`)}"><i style="height:${d.total ? Math.max(1.5, (d.total / max) * 100) : 0}%"></i></button>`).join('')}</div>
          <div class="chart-x">${data.map((d, i) => `<span>${(data.length - 1 - i) % every === 0 ? esc(d.label) : ''}</span>`).join('')}</div>
          <div class="tip" hidden></div>
        </div>
      </div>
      <details class="chart-table"><summary>Veure les xifres en taula</summary>
        <table class="list"><thead><tr><th>Període</th><th class="num">Comandes</th><th class="num">Vendes</th></tr></thead>
        <tbody>${data.filter((d) => d.n).map((d) => `<tr><td>${esc(d.title)}</td><td class="num">${d.n}</td><td class="num">${eur(d.total)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Sense vendes en aquest període.</td></tr>'}</tbody></table>
      </details>`;
  }
  function bindChart() {
    const plot = $('.chart-plot');
    if (!plot) return;
    const tip = $('.tip', plot);
    const show = (b) => {
      const [title, total, n] = b.dataset.tip.split('|');
      tip.innerHTML = `<span>${esc(title)}</span><b>${esc(total)}</b><span>${esc(n)}</span>`;
      tip.hidden = false;
      const x = b.offsetLeft + b.offsetWidth / 2;
      tip.style.left = `${Math.min(plot.clientWidth - tip.offsetWidth, Math.max(0, x - tip.offsetWidth / 2))}px`;
    };
    $$('.bar', plot).forEach((b) => ['pointerenter', 'focus', 'click'].forEach((e) => b.addEventListener(e, () => show(b))));
    plot.addEventListener('pointerleave', () => { tip.hidden = true; });
  }
  const meters = (rows, value, format) => {
    const max = Math.max(1, ...rows.map(value));
    return `<div class="meters">${rows.map((r) => `<div><span class="m-label">${r.label}</span><b>${format(r)}</b><span class="m-track"><i style="width:${(value(r) / max) * 100}%"></i></span></div>`).join('')}</div>`;
  };

  VIEWS.inici = () => {
    const p = periodData(ui.period);
    const total = sum(p.now, (o) => o.total);
    const totalBefore = sum(p.before, (o) => o.total);
    const avg = p.now.length ? total / p.now.length : 0;
    const avgBefore = p.before.length ? totalBefore / p.before.length : 0;
    const active = draft.products.filter((x) => x.status === 'active');
    const out = active.filter((x) => x.stock <= 0);
    const low = active.filter((x) => x.stock > 0 && x.stock < 10);
    const count = (s) => orders.filter((o) => o.status === s).length;
    const stages = [['nova', 'Pendents de pagament', count('nova')], ['preparar', 'Per preparar', toPrepare().length], ['recollir', 'Per recollir al taller', toCollect().length], ['enviada', 'Enviades', count('enviada')], ['lliurada', 'Lliurades', count('lliurada')]];
    const todo = [
      [toPrepare().length, 'comandes per preparar', 'data-go-orders="preparar"', 'warn'],
      [quotes.filter((q) => q.status === 'nou').length, 'pressupostos per respondre', 'data-go="#/pressupostos"', 'warn'],
      [out.length, 'productes sense estoc', 'data-go-products="out"', 'bad'],
      [low.length, 'productes amb estoc baix', 'data-go-products="low"', 'warn'],
      [active.filter((x) => !shipReady(x)).length, 'productes sense pes o mides', 'data-go-products="ship"', ''],
      [active.filter((x) => !(x.images || []).length).length, 'productes sense foto', 'data-go-products="photo"', ''],
    ].filter(([n]) => n);
    const top = soldByProduct(p.now).slice(0, 5).map((r) => ({ ...r, label: `${esc(r.name)} <span class="muted">${esc(r.variant)}</span>` }));
    return `
      <div class="page page-wide">
        <div class="page-head"><h1>Inici</h1>${periodPicker()}</div>
        <div class="pipeline">${stages.map(([k, l, n]) => `<button type="button" data-go-orders="${k}" class="${n && (k === 'preparar' || k === 'recollir') ? 'is-hot' : ''}"><b>${n}</b><span>${l}</span></button>`).join('')}</div>
        <div class="kpis">
          <div class="kpi"><span>Vendes</span><b>${eur(total)}</b>${delta(total, totalBefore)}</div>
          <div class="kpi"><span>Comandes cobrades</span><b>${p.now.length}</b>${delta(p.now.length, p.before.length)}</div>
          <div class="kpi"><span>Unitats venudes</span><b>${units(p.now)}</b>${delta(units(p.now), units(p.before))}</div>
          <div class="kpi"><span>Comanda mitjana</span><b>${eur(avg)}</b>${delta(avg, avgBefore)}</div>
        </div>
        <div class="grid-2">
          <div class="col">
            <section class="card"><div class="card-head"><h2>Vendes</h2><a href="#/informes">Veure els informes</a></div>${salesChart(p)}</section>
            <section class="card card-flush">
              <div class="toolbar"><h2 style="flex:1">Últimes comandes</h2><a href="#/comandes">Veure-les totes</a></div>
              ${orders.length ? ordersTable(orders.slice(0, 6), false) : '<div class="empty">Encara no hi ha comandes.</div>'}
            </section>
          </div>
          <div class="col">
            <section class="card">
              <h2>Per fer</h2>
              ${todo.length ? `<div class="todo">${todo.map(([n, l, attr, tone]) => `<button type="button" ${attr}><b class="${tone}">${n}</b><span>${l}</span><i aria-hidden="true">›</i></button>`).join('')}</div>` : '<p class="muted">Tot al dia.</p>'}
            </section>
            <section class="card">
              <h2>Més venuts</h2>
              ${top.length ? meters(top, (r) => r.total, (r) => `${eur(r.total)} <span class="muted small">· ${r.qty} u.</span>`) : '<p class="muted">Sense vendes en aquest període.</p>'}
            </section>
            <section class="card">
              <h2>Accions ràpides</h2>
              <a class="btn btn-ghost" href="#/productes/nou">Afegeix un producte</a>
              <a class="btn btn-ghost" href="#/anuncis/nou">Crea un anunci</a>
              <a class="btn btn-ghost" href="#/marqueting">Envia un correu als clients</a>
            </section>
          </div>
        </div>
      </div>`;
  };

  // ----- Clients (es calculen a partir de les comandes cobrades) -----
  function customers() {
    const by = new Map();
    orders.filter((o) => SOLD.includes(o.status)).forEach((o) => {
      const c = o.customer || {};
      const key = String(c.email || c.name || '').toLowerCase();
      const r = by.get(key) || { email: c.email || '', name: c.name, phone: c.phone || '', city: c.city || '', country: c.country || '', n: 0, total: 0, last: o.date };
      r.n += 1; r.total += o.total || 0;
      if (o.date > r.last) r.last = o.date;
      by.set(key, r);
    });
    return [...by.values()].sort((a, b) => b.total - a.total);
  }
  VIEWS.clients = () => {
    const all = customers();
    const q = ui.clientQuery.toLowerCase();
    const list = all.filter((c) => !q || `${c.name} ${c.email} ${c.city} ${c.phone}`.toLowerCase().includes(q));
    const repeat = all.filter((c) => c.n > 1).length;
    return `
      <div class="page page-wide">
        <div class="page-head"><h1>Clients</h1>${all.length ? '<button type="button" class="btn btn-ghost" id="clients-csv">Descarrega (Excel)</button>' : ''}</div>
        <div class="kpis">
          <div class="kpi"><span>Clients</span><b>${all.length}</b><small>amb alguna compra cobrada</small></div>
          <div class="kpi"><span>Repeteixen</span><b>${repeat}</b><small>${all.length ? Math.round((repeat / all.length) * 100) : 0}% del total</small></div>
          <div class="kpi"><span>Despesa mitjana</span><b>${eur(all.length ? sum(all, (c) => c.total) / all.length : 0)}</b><small>per client</small></div>
          <div class="kpi"><span>Millor client</span><b>${eur(all[0]?.total)}</b><small>${esc(all[0]?.name || '—')}</small></div>
        </div>
        <div class="card card-flush">
          <div class="toolbar"><input type="search" id="cq" placeholder="Cerca per nom, correu, població o telèfon" value="${esc(ui.clientQuery)}"></div>
          ${list.length ? `<table class="list"><thead><tr><th>Client</th><th class="hide-sm">Població</th><th class="num">Comandes</th><th class="num">Total comprat</th><th class="hide-sm">Última compra</th></tr></thead>
          <tbody>${list.map((c) => `<tr data-client="${esc(c.email || c.name)}" tabindex="0" title="Veure les seves comandes"><td><b>${esc(c.name)}</b><br><span class="muted small">${esc(c.email)}</span></td><td class="hide-sm muted">${esc(c.city)}</td><td class="num">${c.n}</td><td class="num">${eur(c.total)}</td><td class="hide-sm muted">${fmtDate(c.last)}</td></tr>`).join('')}</tbody></table>`
          : `<div class="empty">${all.length ? 'Cap client coincideix amb la cerca.' : 'Encara no hi ha cap compra cobrada.'}</div>`}
        </div>
      </div>`;
  };
  // Escriure en un cercador repinta la pantalla sense perdre el cursor.
  function bindSearch(sel, key) {
    const q = $(sel);
    q?.addEventListener('input', () => { ui[key] = q.value; const pos = q.value.length; render(); const n = $(sel); n.focus(); n.setSelectionRange(pos, pos); });
  }
  BINDS.clients = () => {
    bindSearch('#cq', 'clientQuery');
    $$('[data-client]').forEach((tr) => {
      const open = () => { ui.orderQuery = tr.dataset.client; location.hash = '#/comandes'; };
      tr.addEventListener('click', open);
      tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
    });
    $('#clients-csv')?.addEventListener('click', () => downloadCsv('clients', ['Nom', 'Correu', 'Telèfon', 'Població', 'País', 'Comandes', 'Total comprat', 'Última compra'],
      customers().map((c) => [c.name, c.email, c.phone, c.city, c.country, c.n, csvNum(c.total), new Date(c.last).toLocaleDateString('ca-ES')])));
  };

  // ----- Informes -----
  const PROVINCES = ('Àlaba,Albacete,Alacant,Almeria,Àvila,Badajoz,Illes Balears,Barcelona,Burgos,Càceres,Cadis,Castelló,Ciudad Real,Còrdova,La Corunya,Conca,Girona,Granada,Guadalajara,Guipúscoa,Huelva,Osca,Jaén,Lleó,Lleida,La Rioja,Lugo,Madrid,Màlaga,Múrcia,Navarra,Ourense,Astúries,Palència,Las Palmas,Pontevedra,Salamanca,Santa Cruz de Tenerife,Cantàbria,Segòvia,Sevilla,Sòria,Tarragona,Terol,Toledo,València,Valladolid,Biscaia,Zamora,Saragossa,Ceuta,Melilla').split(',');
  const placeOf = (c = {}) => {
    const spain = !c.country || /^(es|espa)/i.test(c.country);
    return spain ? PROVINCES[Number(String(c.zip || '').slice(0, 2)) - 1] || 'Sense província' : c.country;
  };
  function groupSales(list, keyOf) {
    const by = {};
    list.forEach((o) => { const k = keyOf(o); const r = by[k] || (by[k] = { label: esc(k), n: 0, total: 0 }); r.n += 1; r.total += o.total || 0; });
    return Object.values(by).sort((a, b) => b.total - a.total);
  }
  const money = (r) => `${eur(r.total)} <span class="muted small">· ${r.n} com.</span>`;
  VIEWS.informes = () => {
    const p = periodData(ui.period);
    const prods = soldByProduct(p.now);
    const places = groupSales(p.now, (o) => placeOf(o.customer)).slice(0, 8);
    const pays = groupSales(p.now, (o) => ({ card: 'Targeta', transfer: 'Transferència', bizum: 'Bizum' }[o.method] || o.method || 'Altres'));
    const ships = groupSales(p.now, (o) => (o.delivery?.method ? shipOf(o) : 'Altres'));
    const none = '<p class="muted">Sense vendes en aquest període.</p>';
    return `
      <div class="page page-wide">
        <div class="page-head"><h1>Informes</h1>${periodPicker()}<button type="button" class="btn btn-ghost" id="report-csv" ${prods.length ? '' : 'disabled'}>Descarrega (Excel)</button></div>
        <div class="kpis">
          <div class="kpi"><span>Vendes (IVA inclòs)</span><b>${eur(sum(p.now, (o) => o.total))}</b><small>${p.now.length} comandes</small></div>
          <div class="kpi"><span>IVA</span><b>${eur(sum(p.now, (o) => o.vat))}</b><small>inclòs a les vendes</small></div>
          <div class="kpi"><span>Enviament cobrat</span><b>${eur(sum(p.now, (o) => o.shipping))}</b><small>pagat pels clients</small></div>
          <div class="kpi"><span>Cancel·lades</span><b>${orders.filter((o) => o.status === 'cancel·lada' && new Date(o.date) >= p.from).length}</b><small>en el període</small></div>
        </div>
        <section class="card card-flush">
          <div class="toolbar"><h2>Vendes per producte</h2></div>
          ${prods.length ? `<table class="list"><thead><tr><th>Producte</th><th class="num">Unitats</th><th class="num hide-xs">Comandes</th><th class="num">Vendes</th></tr></thead>
          <tbody>${prods.map((r) => `<tr ${draft.products.some((x) => x.id === r.id) ? `data-href="#/productes/${esc(r.id)}"` : ''}><td>${esc(r.name)} <span class="muted">${esc(r.variant)}</span></td><td class="num">${r.qty}</td><td class="num hide-xs">${r.orders.size}</td><td class="num">${eur(r.total)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Sense vendes en aquest període.</div>'}
        </section>
        <div class="grid-3">
          <section class="card"><h2>On compren</h2>${places.length ? meters(places, (r) => r.total, money) : none}</section>
          <section class="card"><h2>Com s'envia</h2>${ships.length ? meters(ships, (r) => r.total, money) : none}</section>
          <section class="card"><h2>Com paguen</h2>${pays.length ? meters(pays, (r) => r.total, money) : none}</section>
        </div>
        ${shippingCosts()}
      </div>`;
  };
  BINDS.informes = () => {
    bindPeriod();
    bindRows();
    $('#report-csv')?.addEventListener('click', () => downloadCsv(`vendes-${ui.period}-dies`, ['Producte', 'Variant', 'Unitats', 'Comandes', 'Vendes'],
      soldByProduct(periodData(ui.period).now).map((r) => [r.name, r.variant, r.qty, r.orders.size, csvNum(r.total)])));
  };

  // ----- Productes -----
  const PRODUCT_FILTERS = [
    ['all', 'Tots', () => true], ['active', 'Actius', (p) => p.status === 'active'], ['draft', 'Esborranys', (p) => p.status !== 'active'],
    ['out', 'Sense estoc', (p) => p.status === 'active' && p.stock <= 0], ['low', 'Estoc baix', (p) => p.status === 'active' && p.stock > 0 && p.stock < 10],
    ['ship', 'Sense pes o mides', (p) => p.status === 'active' && !shipReady(p)], ['photo', 'Sense foto', (p) => p.status === 'active' && !(p.images || []).length],
  ];
  function productList() {
    const q = ui.productQuery.toLowerCase();
    const test = (PRODUCT_FILTERS.find(([k]) => k === ui.productFilter) || PRODUCT_FILTERS[0])[2];
    const sold = sold30();
    const list = draft.products.filter((p) => test(p) && (!ui.productCat || p.category === ui.productCat) && (!q || `${p.name} ${p.variant} ${p.sku}`.toLowerCase().includes(q)));
    const by = { name: (a, b) => a.name.localeCompare(b.name, 'ca'), stock: (a, b) => a.stock - b.stock, price: (a, b) => b.price - a.price, sold: (a, b) => (sold.get(b.id) || 0) - (sold.get(a.id) || 0) }[ui.productSort];
    return { list: by ? [...list].sort(by) : list, sold };
  }
  VIEWS.productes = (id) => {
    if (id) return productEditor(id);
    const { list, sold } = productList();
    const active = draft.products.filter((p) => p.status === 'active');
    const picked = list.filter((p) => ui.selected.has(p.id)).length;
    const opt = (v, l, cur) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`;
    return `
      <div class="page page-wide">
        <div class="page-head"><h1>Productes</h1><button type="button" class="btn btn-ghost" id="products-csv">Descarrega (Excel)</button><a class="btn" href="#/productes/nou">Afegeix un producte</a></div>
        <div class="kpis">
          <div class="kpi"><span>Actius</span><b>${active.length}</b><small>${draft.products.length - active.length} esborranys</small></div>
          <div class="kpi"><span>Sense estoc</span><b class="${active.some((p) => p.stock <= 0) ? 'low' : ''}">${active.filter((p) => p.stock <= 0).length}</b><small>${active.filter((p) => p.stock > 0 && p.stock < 10).length} amb estoc baix</small></div>
          <div class="kpi"><span>Valor de l'estoc</span><b>${eur(sum(active, (p) => p.price * p.stock))}</b><small>a preu de venda</small></div>
          <div class="kpi"><span>Venuts (30 dies)</span><b>${units(periodData(30).now)}</b><small>unitats</small></div>
        </div>
        <div class="card card-flush">
          <div class="toolbar"><div class="filters">${PRODUCT_FILTERS.map(([k, l, f]) => { const n = draft.products.filter(f).length; return n || k === 'all' || k === ui.productFilter ? `<button data-filter="${k}" class="${ui.productFilter === k ? 'is-on' : ''}">${l} (${n})</button>` : ''; }).join('')}</div></div>
          <div class="toolbar">
            <input type="search" id="pq" placeholder="Cerca per nom, variant o referència" value="${esc(ui.productQuery)}">
            <select id="pcat" class="tool-select" aria-label="Categoria">${opt('', 'Totes les categories', ui.productCat)}${draft.categories.map((c) => opt(c.id, c.name, ui.productCat)).join('')}</select>
            <select id="psort" class="tool-select" aria-label="Ordena">${[['pos', 'Ordre de la botiga'], ['sold', 'Més venuts'], ['stock', 'Menys estoc'], ['price', 'Més cars'], ['name', 'Nom']].map(([v, l]) => opt(v, l, ui.productSort)).join('')}</select>
          </div>
          ${picked ? `<div class="bulkbar"><b>${picked} ${picked === 1 ? 'seleccionat' : 'seleccionats'}</b>
            <button type="button" class="btn btn-ghost" data-do="active">Activa</button>
            <button type="button" class="btn btn-ghost" data-do="draft">Amaga</button>
            <span class="bulk-group"><input type="number" step="0.5" id="bulk-pct" class="inline-input" placeholder="+5 o -10" aria-label="Percentatge de canvi de preu"><button type="button" class="btn btn-ghost" data-do="price">Canvia el preu %</button></span>
            <span class="bulk-group"><input type="number" step="1" min="0" id="bulk-stock" class="inline-input" placeholder="Unitats" aria-label="Estoc"><button type="button" class="btn btn-ghost" data-do="stock">Posa estoc</button></span>
          </div>` : ''}
          ${list.length ? `
          <table class="list">
            <thead><tr><th class="check"><input type="checkbox" id="pick-all" aria-label="Selecciona'ls tots" ${picked === list.length ? 'checked' : ''}></th><th>Producte</th><th class="hide-sm">Estat</th><th class="num">Estoc</th><th class="num">Preu</th><th class="num hide-sm">Venuts 30 d</th><th class="hide-sm"></th></tr></thead>
            <tbody>${list.map((p) => `
              <tr data-href="#/productes/${esc(p.id)}">
                <td class="check"><input type="checkbox" data-pick="${esc(p.id)}" aria-label="Selecciona ${esc(p.name)}" ${ui.selected.has(p.id) ? 'checked' : ''}></td>
                <td><a class="pname" href="#/productes/${esc(p.id)}" style="color:inherit;text-decoration:none">${thumb(p)}<span>${esc(p.name)}<small>${esc(p.variant)} · ${esc(categoryName(p.category))}</small></span></a></td>
                <td class="hide-sm">${statusBadge(p)}${p.status === 'active' && !shipReady(p) ? ' <span class="badge badge-warn">Sense pes o mides</span>' : ''}</td>
                <td class="num"><input class="cell ${p.stock < 10 ? 'is-low' : ''}" type="number" min="0" step="1" value="${p.stock}" data-cell="stock" data-id="${esc(p.id)}" aria-label="Estoc de ${esc(p.name)}"></td>
                <td class="num"><input class="cell" type="number" min="0" step="0.01" value="${p.price}" data-cell="price" data-id="${esc(p.id)}" aria-label="Preu de ${esc(p.name)}"></td>
                <td class="num hide-sm">${sold.get(p.id) || 0}</td>
                <td class="hide-sm num"><button type="button" class="btn btn-plain" data-dup="${esc(p.id)}">Duplica</button></td>
              </tr>`).join('')}
            </tbody>
          </table>` : '<div class="empty">Cap producte coincideix amb la cerca.</div>'}
        </div>
        <p class="muted small">Pots canviar l'estoc i el preu directament a la taula. Després prem «Desa» a dalt.</p>
      </div>`;
  };
  function bindProductList() {
    bindSearch('#pq', 'productQuery');
    $$('[data-filter]').forEach((b) => b.addEventListener('click', () => { ui.productFilter = b.dataset.filter; ui.selected.clear(); render(); }));
    $('#pcat').addEventListener('change', (e) => { ui.productCat = e.target.value; ui.selected.clear(); render(); });
    $('#psort').addEventListener('change', (e) => { ui.productSort = e.target.value; render(); });
    $$('tr[data-href]').forEach((tr) => tr.addEventListener('click', (e) => { if (!e.target.closest('a, input, button, .check')) location.hash = tr.dataset.href; }));
    $$('[data-cell]').forEach((el) => el.addEventListener('input', () => {
      const p = draft.products.find((x) => x.id === el.dataset.id);
      if (el.value === '') return;
      const v = Math.max(0, Number(el.value) || 0);
      p[el.dataset.cell] = el.dataset.cell === 'stock' ? Math.floor(v) : Math.round(v * 100) / 100;
      markDirty();
    }));
    $$('[data-pick]').forEach((el) => el.addEventListener('change', () => { ui.selected[el.checked ? 'add' : 'delete'](el.dataset.pick); render(); }));
    $('#pick-all')?.addEventListener('change', (e) => { ui.selected.clear(); if (e.target.checked) productList().list.forEach((p) => ui.selected.add(p.id)); render(); });
    $$('[data-do]').forEach((b) => b.addEventListener('click', () => {
      const chosen = productList().list.filter((p) => ui.selected.has(p.id));
      const what = b.dataset.do;
      if (what === 'price') {
        const pct = Number($('#bulk-pct').value);
        if (!pct || pct <= -90 || pct > 300) return toast('Escriu un percentatge, per exemple 5 o -10.', true);
        if (!confirm(`${pct > 0 ? 'Apujar' : 'Abaixar'} un ${Math.abs(pct)}% el preu de ${chosen.length} productes?`)) return;
        chosen.forEach((p) => { p.price = Math.round(p.price * (1 + pct / 100) * 100) / 100; });
      } else if (what === 'stock') {
        const raw = $('#bulk-stock').value;
        if (raw === '' || Number(raw) < 0) return toast('Escriu quantes unitats.', true);
        chosen.forEach((p) => { p.stock = Math.floor(Number(raw)); });
      } else chosen.forEach((p) => { p.status = what; });
      markDirty();
      render();
      toast('Fet. Prem «Desa» perquè es vegi a la botiga.');
    }));
    $$('[data-dup]').forEach((b) => b.addEventListener('click', () => {
      const i = draft.products.findIndex((x) => x.id === b.dataset.dup);
      const copy = clone(draft.products[i]);
      Object.assign(copy, { id: uid('p'), slug: '', sku: '', name: `${copy.name} (còpia)`, status: 'draft' });
      draft.products.splice(i + 1, 0, copy);
      markDirty();
      location.hash = `#/productes/${copy.id}`;
    }));
    $('#products-csv').addEventListener('click', () => {
      const sold = sold30();
      downloadCsv('productes', ['Referència', 'Producte', 'Variant', 'Categoria', 'Estat', 'Estoc', 'Preu', 'Venuts 30 dies'],
        productList().list.map((p) => [p.sku, p.name, p.variant, categoryName(p.category), p.status === 'active' ? 'Actiu' : 'Esborrany', p.stock, csvNum(p.price), sold.get(p.id) || 0]));
    });
  }

  // Té el necessari per calcular l'enviament sol: pes, i mides si no és voluminós.
  const shipReady = (p) => Number(p.weight) > 0 && (p.oversize || (Number(p.dims?.l) > 0 && Number(p.dims?.w) > 0 && Number(p.dims?.h) > 0));

  function productEditor(id) {
    const p = draft.products.find((x) => x.id === id);
    if (!p) return '<div class="page"><div class="empty">Aquest producte no existeix. <a href="#/productes">Torna als productes</a></div></div>';
    const others = draft.products.filter((x) => x.id !== p.id);
    const tr = (lang, f) => esc(getPath(p, `i18n.${lang}.${f}`) || '');
    return `
      <div class="page">
        <div class="page-head">
          <h1><a class="back" href="#/productes" aria-label="Torna als productes">←</a>${esc(p.name || 'Producte nou')} ${statusBadge(p)}</h1>
          ${p.status === 'active' && saved.products.some((x) => x.id === p.id) ? `<a class="btn btn-ghost" href="/#/producte/${esc(p.slug)}" target="_blank" rel="noopener">Veure a la botiga ↗</a>` : ''}
        </div>
        ${secTabs("prod", [["general", "General"], ["preu", "Preu i estoc"], ["enviament", "Enviament"], ["detalls", "Més detalls"], ["traduccions", "Traduccions"]])}
        <div class="grid-2">
          <div class="col">
            <section class="card" data-sec="prod:general">
              <label class="field"><span>Títol</span><input data-f="name" maxlength="200" required></label>
              <label class="field"><span>Variant</span><input data-f="variant" placeholder="5 kg, Acer · 40 cm…" maxlength="200"></label>
              <label class="field"><span>Resum</span><input data-f="short" maxlength="500"><small>Una frase. Surt sota el títol i a les cerques.</small></label>
              <label class="field"><span>Descripció</span><textarea data-f="description" data-type="paras" rows="6"></textarea><small>Separa els paràgrafs amb una línia en blanc.</small></label>
            </section>

            <section class="card" data-sec="prod:general">
              <div class="card-head"><h2>Multimèdia</h2><span class="muted small">La primera imatge és la principal</span></div>
              <div class="media-grid" id="media">
                ${(p.images || []).map((src, i) => `
                  <div class="media-item">
                    <img src="${esc(src)}" alt="Imatge ${i + 1}">
                    ${i === 0 ? '<span class="main-tag">Principal</span>' : ''}
                    <div class="tools">
                      ${i ? `<button type="button" data-main="${i}">Principal</button>` : ''}
                      <button type="button" data-del-img="${i}">Elimina</button>
                    </div>
                  </div>`).join('')}
                <div class="drop ${(p.images || []).length ? '' : 'wide'}" tabindex="0" role="button" aria-label="Afegeix imatges">
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple>
                  <span><b>Afegeix imatges</b><br>o arrossega-les aquí</span>
                  <span class="small">JPG, PNG o WebP · màx. 8 MB</span>
                </div>
              </div>
              ${(p.images || []).length ? '' : `<label class="field"><span>Il·lustració provisional</span><select data-f="art">${ARTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select><small>Es mostra mentre no hi hagi cap foto.</small></label>`}
            </section>

            <section class="card" data-sec="prod:preu">
              <h2>Preu</h2>
              <div class="row">
                <label class="field"><span>Preu (IVA inclòs)</span><div class="prefix" data-suffix="€"><input data-f="price" data-type="number" type="number" min="0" step="0.01"></div></label>
                <div class="field"><span>Sense IVA</span><input class="inline-input" id="net" disabled></div>
              </div>
              <div class="card-head"><h3>Descomptes per volum</h3><button type="button" class="btn btn-plain" id="add-tier">+ Afegeix un tram</button></div>
              <div class="kv" id="tiers">
                ${(p.tiers || []).map((t) => tierRow(t)).join('') || '<p class="muted small" data-empty>Sense descomptes per volum.</p>'}
              </div>
            </section>

            <section class="card" data-sec="prod:preu">
              <h2>Inventari</h2>
              <div class="row">
                <label class="field"><span>Referència (SKU)</span><input data-f="sku" maxlength="80"></label>
                <label class="field"><span>Unitats en estoc</span><input data-f="stock" data-type="number" type="number" min="0" step="1"></label>
              </div>
            </section>

            <section class="card" data-sec="prod:preu">
              <h2>Venda</h2>
              <label style="display:flex;gap:8px;align-items:center;min-height:34px"><input type="checkbox" data-f="quote"> Preu a consultar (no es pot comprar: el client demana pressupost)</label>
              <label style="display:flex;gap:8px;align-items:center;min-height:34px"><input type="checkbox" data-f="plan3"> Es pot pagar en 3 mesos sense interessos (Klarna)</label>
              <label class="field"><span>Talles</span><input data-f="sizes" data-type="list" placeholder="S, M, L, XL"><small>Separades per comes. Si ho deixes buit, el producte no té talles.</small></label>
            </section>
            ${p.options ? `
            <section class="card" data-sec="prod:preu">
              <h2>Personalització</h2>
              <p class="muted small">Opcions que tria el client al configurador. Separa-les per comes; han de coincidir amb els colors de la web.</p>
              <label class="field"><span>Colors del quadre</span><input data-f="options.choices.frame" data-type="list"></label>
              <label class="field"><span>Colors dels esquís</span><input data-f="options.choices.skis" data-type="list"></label>
              <label class="field"><span>Colors dels punys</span><input data-f="options.choices.grips" data-type="list"></label>
              <div class="row">
                <label class="field"><span>Suplement per posar text</span><div class="prefix" data-suffix="€"><input data-f="options.textExtra" data-type="number" type="number" min="0" step="1"></div></label>
                <label class="field"><span>Màxim de lletres del text</span><input data-f="options.textMax" data-type="number" type="number" min="1" max="30" step="1"></label>
              </div>
            </section>` : ''}

            <section class="card" data-sec="prod:enviament">
              <h2>Enviament</h2>
              <div class="row">
                <label class="field"><span>Pes amb embalatge</span><div class="prefix" data-suffix="kg"><input data-f="weight" data-type="number" type="number" min="0.05" step="0.05"></div><small>Amb el pes es calcula el preu d'enviament.</small></label>
                <div class="field"><span>&nbsp;</span><label style="display:flex;gap:8px;align-items:center;min-height:34px"><input type="checkbox" data-f="oversize"> Voluminós (va per agència)</label></div>
              </div>
              ${p.oversize ? '' : `<div class="row" style="grid-template-columns:repeat(3,1fr)">
                <label class="field"><span>Llarg</span><div class="prefix" data-suffix="cm"><input data-f="dims.l" data-type="number" type="number" min="0" step="0.5"></div></label>
                <label class="field"><span>Ample</span><div class="prefix" data-suffix="cm"><input data-f="dims.w" data-type="number" type="number" min="0" step="0.5"></div></label>
                <label class="field"><span>Alt</span><div class="prefix" data-suffix="cm"><input data-f="dims.h" data-type="number" type="number" min="0" step="0.5"></div></label>
              </div>
              <p class="muted small">Mides de la caixa amb què s'envia, per demanar preus als transportistes (Packlink). Si les deixes buides, es fa servir la caixa estàndard de Configuració.</p>`}
              ${p.oversize ? '<label class="field" style="max-width:240px"><span>Preu d\'enviament fix</span><div class="prefix" data-suffix="€"><input data-f="shipFixed" data-type="number" type="number" min="0" step="0.05"></div><small>No es crea etiqueta automàtica: la prepares tu.</small></label>' : ''}
            </section>

            <section class="card" data-sec="prod:detalls">
              <div class="card-head"><h2>Especificacions</h2><button type="button" class="btn btn-plain" id="add-spec">+ Afegeix</button></div>
              <div class="kv" id="specs">${Object.entries(p.specs || {}).map(([k, v]) => specRow(k, v)).join('') || '<p class="muted small" data-empty>Sense especificacions.</p>'}</div>
            </section>

            <section class="card" data-sec="prod:detalls">
              <h2>Es compren junts</h2>
              <p class="muted small">Fins a 6 productes. Surten a "Es compren junts sovint" i a les recomanacions.</p>
              <div class="checks" id="related">${others.map((o) => `<label><input type="checkbox" value="${esc(o.id)}" ${(p.related || []).includes(o.id) ? 'checked' : ''}> ${esc(o.name)} <span class="muted">${esc(o.variant)}</span></label>`).join('')}</div>
            </section>
            <section class="card" data-sec="prod:traduccions">
              <h2>Traduccions</h2>
              <p class="muted small">S'omplen soles quan deses un producte nou o en canvies els textos. Pots escriure en castellà o en català. Si en corregeixes alguna a mà, es respecta fins que tornis a canviar aquell text.</p>
              ${BE.translateProduct ? '<p><button type="button" class="btn btn-ghost" id="translate">Tradueix ara</button></p>' : ''}
              <div class="tabs" data-tabs="p-tr" role="tablist">${P_LANGS.map(([l, n]) => `<button type="button" role="tab" data-lang="${l}">${n}</button>`).join('')}</div>
              ${P_LANGS.map(([l]) => `
                <div data-panel="p-tr" data-lang="${l}" class="col">
                  <label class="field"><span>Títol</span><input data-f="i18n.${l}.name" placeholder="${tr(l, 'name')}"></label>
                  <label class="field"><span>Variant</span><input data-f="i18n.${l}.variant"></label>
                  <label class="field"><span>Resum</span><input data-f="i18n.${l}.short"></label>
                  <label class="field"><span>Descripció</span><textarea data-f="i18n.${l}.description" data-type="paras" rows="4"></textarea></label>
                </div>`).join('')}
            </section>
          </div>

          <div class="col">
            <section class="card">
              <h2>Estat</h2>
              <select class="inline-input" data-f="status"><option value="active">Actiu (visible a la botiga)</option><option value="draft">Esborrany (ocult)</option></select>
            </section>
            <section class="card">
              <h2>Organització</h2>
              <label class="field"><span>Categoria</span><select data-f="category">${draft.categories.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></label>
              <label class="field"><span>Etiqueta</span><input data-f="badge" placeholder="Més venut, Nou…" maxlength="40"></label>
              <label class="field" style="display:flex;align-items:center;gap:8px"><input type="checkbox" data-f="exemple" style="width:auto;min-height:0"> <span>Marcar com a producte d'exemple</span></label>
            </section>
            <button type="button" class="btn btn-danger" id="delete">Elimina el producte</button>
          </div>
        </div>
      </div>`;
  }
  const specRow = (k = '', v = '') => `<div class="kv-row"><input class="inline-input" data-spec-k value="${esc(k)}" placeholder="Nom (p. ex. Pes)"><input class="inline-input" data-spec-v value="${esc(v)}" placeholder="Valor (p. ex. 5 kg)"><button type="button" class="icon-x" data-del-row aria-label="Elimina">✕</button></div>`;
  const tierRow = (t = { min: 5, off: 0.05 }) => `<div class="tier-row"><label class="field"><span class="small">A partir de (unitats)</span><input class="inline-input" type="number" min="2" step="1" data-tier-min value="${t.min}"></label><label class="field"><span class="small">Descompte</span><div class="prefix" data-suffix="%"><input class="inline-input" type="number" min="1" max="90" step="0.5" data-tier-off value="${Math.round(t.off * 1000) / 10}"></div></label><button type="button" class="icon-x" data-del-row aria-label="Elimina" style="align-self:end">✕</button></div>`;

  BINDS.productes = (id) => {
    if (!id) { bindProductList(); return; }
    if (id === 'nou') {
      const p = { id: uid('p'), name: 'Producte nou', variant: '', status: 'draft', price: 0, stock: 0, sku: '', category: draft.categories[0].id, art: 'bag', images: [], short: '', description: [], specs: {}, tiers: [], related: [], i18n: {} };
      draft.products.unshift(p);
      ui.sec.prod = "general";
      markDirty();
      location.replace(`#/productes/${p.id}`);
      return;
    }
    const p = draft.products.find((x) => x.id === id);
    if (!p) return;
    const main = $('#main');
    const net = () => { $('#net').value = eur(p.price / (1 + draft.config.vat)); };
    bindFields(main, p, (path) => {
      if (path === 'price') net();
      if (path === 'name') $('.page-head h1').childNodes[1].textContent = `${p.name || 'Producte nou'} `;
      if (path === 'status' || path === 'oversize') render();
    });
    net();
    bindTabs(main);
    bindSecTabs(main);
    $('#translate', main)?.addEventListener('click', async (e) => {
      const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Traduint…';
      try {
        await BE.translateProduct(p);
        markDirty(); render();
        toast('Traduccions fetes. Prem Desa per publicar-les.');
      } catch (err) {
        btn.disabled = false; btn.textContent = 'Tradueix ara';
        handle(err);
      }
    });

    // Imatges
    bindDrop($('.drop', main), async (files) => {
      for (const file of files) {
        try { p.images = [...(p.images || []), await upload(file)]; markDirty(); } catch (err) { handle(err); }
      }
      render();
    });
    $$('[data-main]', main).forEach((b) => b.addEventListener('click', () => {
      const i = +b.dataset.main; const [img] = p.images.splice(i, 1); p.images.unshift(img); markDirty(); render();
    }));
    $$('[data-del-img]', main).forEach((b) => b.addEventListener('click', () => {
      p.images.splice(+b.dataset.delImg, 1); markDirty(); render();
    }));

    // Especificacions i trams: es reconstrueixen a partir de les files.
    const readSpecs = () => {
      p.specs = Object.fromEntries($$('#specs .kv-row').map((r) => [$('[data-spec-k]', r).value.trim(), $('[data-spec-v]', r).value.trim()]).filter(([k]) => k));
      markDirty();
    };
    const readTiers = () => {
      p.tiers = $$('#tiers .tier-row').map((r) => ({ min: Math.max(2, +$('[data-tier-min]', r).value || 2), off: Math.min(0.9, (+$('[data-tier-off]', r).value || 0) / 100) })).filter((t) => t.off > 0).sort((a, b) => a.min - b.min);
      markDirty();
    };
    const wireRows = (box, read) => {
      box.addEventListener('input', read);
      box.addEventListener('click', (e) => { const x = e.target.closest('[data-del-row]'); if (x) { x.parentElement.remove(); read(); } });
    };
    wireRows($('#specs'), readSpecs);
    wireRows($('#tiers'), readTiers);
    $('#add-spec').addEventListener('click', () => { $('#specs [data-empty]')?.remove(); $('#specs').insertAdjacentHTML('beforeend', specRow()); $('#specs .kv-row:last-child input').focus(); });
    $('#add-tier').addEventListener('click', () => {
      $('#tiers [data-empty]')?.remove();
      const last = p.tiers?.[p.tiers.length - 1];
      $('#tiers').insertAdjacentHTML('beforeend', tierRow(last ? { min: last.min * 2, off: Math.min(0.9, last.off + 0.05) } : undefined));
      readTiers();
    });

    $('#related').addEventListener('change', (e) => {
      const ids = $$('#related input:checked').map((x) => x.value);
      if (ids.length > 6) { e.target.checked = false; toast('Màxim 6 productes.', true); return; }
      p.related = ids; markDirty();
    });

    $('#delete').addEventListener('click', () => {
      if (!confirm(`Vols eliminar "${p.name}"? Quan desis, desapareixerà de la botiga.`)) return;
      draft.products = draft.products.filter((x) => x.id !== p.id);
      draft.products.forEach((x) => { x.related = (x.related || []).filter((r) => r !== p.id); });
      markDirty();
      location.hash = '#/productes';
    });
  };

  // ----- Anuncis -----
  VIEWS.anuncis = (id) => {
    if (id) return announcementEditor(id);
    const list = draft.announcements;
    return `
      <div class="page page-narrow">
        <div class="page-head"><h1>Anuncis</h1><a class="btn" href="#/anuncis/nou">Crea un anunci</a></div>
        <p class="muted">La <b>barra superior</b> mostra un missatge curt a totes les pàgines (només el primer actiu). Els <b>bàners</b> surten a la portada, sota el producte destacat.</p>
        <div class="card card-flush">
          ${list.length ? `
          <table class="list">
            <thead><tr><th>Anunci</th><th>On surt</th><th class="num">Actiu</th></tr></thead>
            <tbody>${list.map((a) => `
              <tr data-href="#/anuncis/${esc(a.id)}">
                <td><a href="#/anuncis/${esc(a.id)}" style="color:inherit;font-weight:550">${esc(a.placement === 'bar' ? a.text : a.title) || '(sense text)'}</a>${a.placement === 'home' && a.subtitle ? `<br><span class="muted small">${esc(a.subtitle)}</span>` : ''}</td>
                <td><span class="badge ${a.placement === 'bar' ? 'badge-info' : 'badge-warn'}">${a.placement === 'bar' ? 'Barra superior' : 'Bàner de portada'}</span></td>
                <td class="num"><label class="switch" title="Actiu"><input type="checkbox" data-toggle="${esc(a.id)}" ${a.active ? 'checked' : ''} aria-label="Actiu"><span></span></label></td>
              </tr>`).join('')}
            </tbody>
          </table>` : '<div class="empty">No hi ha cap anunci. <a class="btn" href="#/anuncis/nou">Crea el primer</a></div>'}
        </div>
      </div>`;
  };

  function announcementEditor(id) {
    const a = draft.announcements.find((x) => x.id === id);
    if (!a) return '<div class="page"><div class="empty">Aquest anunci no existeix. <a href="#/anuncis">Torna als anuncis</a></div></div>';
    const isBar = a.placement === 'bar';
    const links = [['#/botiga', 'Botiga'], ['#/contacte', 'Contacte'], ...draft.services.map((sv) => [`#/servei/${sv.slug}`, `Servei: ${sv.name}`]), ...draft.products.filter((p) => p.status === 'active').map((p) => [`#/producte/${p.slug}`, `Producte: ${p.name} ${p.variant}`])];
    const fields = isBar ? [['text', 'Text']] : [['title', 'Títol'], ['subtitle', 'Subtítol'], ['cta', 'Text de l\'enllaç']];
    return `
      <div class="page page-narrow">
        <div class="page-head"><h1><a class="back" href="#/anuncis" aria-label="Torna als anuncis">←</a>${isBar ? 'Barra superior' : 'Bàner de portada'}</h1></div>
        <section class="card">
          <div class="status-row"><div><h2>Actiu</h2><p class="muted small">Quan desis, es mostrarà a la botiga.</p></div><label class="switch"><input type="checkbox" data-f="active" aria-label="Actiu"><span></span></label></div>
          <label class="field"><span>On surt</span><select data-f="placement"><option value="bar">Barra superior (totes les pàgines)</option><option value="home">Bàner de portada</option></select></label>
        </section>
        <section class="card">
          <h2>Contingut</h2>
          ${isBar
            ? '<label class="field"><span>Text</span><input data-f="text" maxlength="200" placeholder="Enviament gratuït a partir de 60 €"><small>Curt: una línia.</small></label>'
            : `<label class="field"><span>Títol</span><input data-f="title" maxlength="120"></label>
               <label class="field"><span>Subtítol</span><input data-f="subtitle" maxlength="240"></label>
               <label class="field"><span>Text de l'enllaç</span><input data-f="cta" maxlength="40" placeholder="Compra ara"></label>`}
          <label class="field"><span>Enllaç</span>
            <input data-f="link" list="links" placeholder="#/botiga o https://…">
            <datalist id="links">${links.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</datalist>
            <small>Tria una pàgina de la llista o enganxa una adreça.</small>
          </label>
        </section>
        ${isBar ? '' : `
        <section class="card">
          <h2>Imatge</h2>
          ${a.image ? `<div class="media-grid"><div class="media-item"><img src="${esc(a.image)}" alt="Imatge de l'anunci"><div class="tools"><button type="button" id="del-ann-img">Elimina</button></div></div></div>` : ''}
          <div class="drop wide" tabindex="0" role="button" aria-label="${a.image ? 'Canvia la imatge' : 'Afegeix una imatge'}">
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif">
            <span><b>${a.image ? 'Canvia la imatge' : 'Afegeix una imatge'}</b> (opcional)</span>
          </div>
        </section>`}
        <section class="card">
          <h2>Traduccions</h2>
          <div class="tabs" data-tabs="a-tr" role="tablist">${LANGS.map(([l, n]) => `<button type="button" role="tab" data-lang="${l}">${n}</button>`).join('')}</div>
          ${LANGS.map(([l]) => `<div data-panel="a-tr" data-lang="${l}" class="col">${fields.map(([f, label]) => `<label class="field"><span>${label}</span><input data-f="i18n.${l}.${f}"></label>`).join('')}</div>`).join('')}
        </section>
        <button type="button" class="btn btn-danger" id="delete" style="justify-self:start">Elimina l'anunci</button>
      </div>`;
  }

  BINDS.anuncis = (id) => {
    if (!id) {
      $$('[data-toggle]').forEach((t) => {
        t.addEventListener('click', (e) => e.stopPropagation());
        t.addEventListener('change', () => { draft.announcements.find((a) => a.id === t.dataset.toggle).active = t.checked; markDirty(); });
      });
      $$('tr[data-href]').forEach((tr) => tr.addEventListener('click', (e) => { if (!e.target.closest('a, label')) location.hash = tr.dataset.href; }));
      return;
    }
    if (id === 'nou') {
      const a = { id: uid('a'), placement: 'home', active: false, link: '#/botiga', image: '', text: '', title: 'Anunci nou', subtitle: '', cta: 'Més informació', i18n: {} };
      draft.announcements.push(a);
      markDirty();
      location.replace(`#/anuncis/${a.id}`);
      return;
    }
    const a = draft.announcements.find((x) => x.id === id);
    if (!a) return;
    const main = $('#main');
    bindFields(main, a, (path) => { if (path === 'placement') render(); });
    bindTabs(main);
    const drop = $('.drop', main);
    if (drop) {
      bindDrop(drop, async (files) => {
        if (!files[0]) return;
        try { a.image = await upload(files[0]); markDirty(); render(); } catch (err) { handle(err); }
      });
    }
    $('#del-ann-img')?.addEventListener('click', () => { a.image = ''; markDirty(); render(); });
    $('#delete').addEventListener('click', () => {
      if (!confirm('Vols eliminar aquest anunci?')) return;
      draft.announcements = draft.announcements.filter((x) => x.id !== a.id);
      markDirty();
      location.hash = '#/anuncis';
    });
  };

  // ----- Portada -----
  const DEFAULT_HERO = { heroTitle: 'La neu, en Snowtrike.', heroLead: 'Una Snowtrike per a cada línia, a cada estació.' };

  VIEWS.portada = () => {
    const h = draft.home || {};
    const catThumb = (c) => {
      const p = draft.products.find((x) => x.category === c.id && x.status === 'active');
      if (c.image) return `<img class="pthumb" src="${esc(c.image)}" alt="">`;
      if (p?.images?.[0]) return `<img class="pthumb" src="${esc(p.images[0])}" alt="">`;
      return `<span class="pthumb">${esc(c.name.slice(0, 2).toUpperCase())}</span>`;
    };
    return `
      <div class="page page-narrow">
        <div class="page-head"><h1>Portada</h1><a class="btn btn-ghost" href="/" target="_blank" rel="noopener">Veure la portada ↗</a></div>

        <section class="card">
          <div class="card-head"><h2>Imatge principal</h2>${h.heroImage ? '<button type="button" class="btn btn-plain" id="hero-remove">Treu la foto</button>' : ''}</div>
          ${h.heroImage
            ? `<div class="hero-preview"><img src="${esc(h.heroImage)}" alt="Imatge principal"><div><b>${esc(h.heroTitle || DEFAULT_HERO.heroTitle)}</b><span>${esc(h.heroLead || DEFAULT_HERO.heroLead)}</span></div></div>`
            : '<p class="note">Ara es mostra la il·lustració de la colada. Si puges una foto, ocuparà tota la capçalera i el títol hi anirà a sobre.</p>'}
          <div class="drop wide" tabindex="0" role="button" aria-label="${h.heroImage ? 'Canvia la foto' : 'Puja una foto'}">
            <input type="file" accept="image/png,image/jpeg,image/webp" data-hero>
            <span><b>${h.heroImage ? 'Canvia la foto' : 'Puja una foto'}</b> o arrossega-la aquí</span>
            <span class="small">Foto horitzontal, d'almenys 2.000 px d'ample. Deixa espai a la part de dalt per al text.</span>
          </div>
        </section>

        <section class="card">
          <h2>Textos</h2>
          <label class="field"><span>Títol</span><input data-f="heroTitle" maxlength="120" placeholder="${esc(DEFAULT_HERO.heroTitle)}"><small>Buit = el títol per defecte.</small></label>
          <label class="field"><span>Subtítol</span><input data-f="heroLead" maxlength="300" placeholder="${esc(DEFAULT_HERO.heroLead)}"></label>
          <div class="tabs" data-tabs="h-tr" role="tablist">${LANGS.map(([l, n]) => `<button type="button" role="tab" data-lang="${l}">${n}</button>`).join('')}</div>
          ${LANGS.map(([l]) => `<div data-panel="h-tr" data-lang="${l}" class="col">
            <label class="field"><span>Títol</span><input data-f="i18n.${l}.heroTitle" maxlength="120"></label>
            <label class="field"><span>Subtítol</span><input data-f="i18n.${l}.heroLead" maxlength="300"></label>
          </div>`).join('')}
          <p class="muted small">Si no hi poses traducció, en aquell idioma es mostra el text per defecte.</p>
        </section>

        <section class="card card-flush">
          <div class="toolbar"><h2 style="flex:1">Imatges de categories</h2><span class="muted small">Si no n'hi ha, es fa servir la del primer producte</span></div>
          <table class="list">
            <tbody>${draft.categories.map((c) => `
              <tr style="cursor:default">
                <td><span class="pname">${catThumb(c)}<span>${esc(c.name)}${c.image ? '' : '<small>Imatge automàtica</small>'}</span></span></td>
                <td class="num">
                  <label class="btn btn-ghost">${c.image ? 'Canvia' : 'Puja una imatge'}<input type="file" accept="image/png,image/jpeg,image/webp" data-cat="${esc(c.id)}" hidden></label>
                  ${c.image ? `<button type="button" class="btn btn-plain" data-cat-remove="${esc(c.id)}">Treu</button>` : ''}
                </td>
              </tr>`).join('')}
            </tbody>
          </table>
        </section>
        <p class="muted small">El bloc "Kit d'iniciació" de la portada només surt si hi ha un producte amb la referència interna <b>kit-inici</b>; si no, s'hi mostra "Peces a mida".</p>
      </div>`;
  };

  BINDS.portada = () => {
    draft.home = draft.home || {};
    const main = $('#main');
    bindFields(main, draft.home);
    bindTabs(main);
    bindDrop($('.drop', main), async (files) => {
      if (!files[0]) return;
      try { draft.home.heroImage = await upload(files[0]); markDirty(); render(); } catch (err) { handle(err); }
    });
    $('#hero-remove')?.addEventListener('click', () => { draft.home.heroImage = ''; markDirty(); render(); });
    $$('[data-cat]', main).forEach((input) => input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      try {
        draft.categories.find((c) => c.id === input.dataset.cat).image = await upload(file);
        markDirty(); render();
      } catch (err) { handle(err); }
    }));
    $$('[data-cat-remove]', main).forEach((b) => b.addEventListener('click', () => {
      draft.categories.find((c) => c.id === b.dataset.catRemove).image = '';
      markDirty(); render();
    }));
  };

  // ----- Comandes -----
  const PAID_HELP = {
    transfer: 'Quan rebis la transferència, marca-la com a pagada: es descomptarà l\'estoc i passarà a "Per preparar".',
    card: 'El client encara no ha completat el pagament amb targeta.',
  };
  const SHIP_NAMES = { home: 'Domicili', express: 'Express 24 h', pickup: 'Recollida al taller' };
  const isOpen = (o) => o.status === 'pagada'; // només es prepara el que està pagat
  const isPickup = (o) => o.delivery?.method === 'pickup';
  const isCarrier = (o) => o.delivery?.method === 'carrier'; // transportista triat pel client (Packlink)
  const isFlat = (o) => !!o.delivery?.flat; // estàndard o ràpid amb preu propi
  const shipOf = (o) => (isCarrier(o) ? (o.delivery.name || 'Transportista')
    : isFlat(o) ? (o.delivery.method === 'express' ? 'Ràpid' : 'Estàndard') : SHIP_NAMES[o.delivery?.method] || 'Domicili');
  const needsReview = (o) => !!o.delivery?.oversize;
  const toPrepare = () => orders.filter((o) => isOpen(o) && !isPickup(o));
  const toCollect = () => orders.filter((o) => isOpen(o) && isPickup(o));

  function shipCell(o) {
    if (isPickup(o)) return '<span class="badge badge-info">Recollida al taller</span>';
    const name = esc(shipOf(o));
    if (o.label) return `${name}<br><span class="small muted">${o.label.provider === 'prova' ? 'Etiqueta de prova' : esc(o.label.carrier)} · ${esc(o.label.tracking)}</span>`;
    if (needsReview(o)) return `${name}<br><span class="badge badge-warn">Revisar: voluminós</span>`;
    return `${name}<br><span class="badge">Sense etiqueta</span>`;
  }

  // Obre l'etiqueta (PDF o pàgina d'impressió) en una pestanya nova.
  async function printLabels(numbers) {
    const win = window.open('', '_blank'); // s'obre ara per evitar el bloquejador de finestres
    try {
      const url = URL.createObjectURL(await BE.labelsDocument(numbers, draft.config.shipping?.pickup?.address || 'Manresa'));
      if (win) win.location = url; else location.href = url;
    } catch (err) { win?.close(); handle(err); }
  }
  async function createLabels(numbers) {
    try {
      const { results, orders: fresh } = await BE.createLabels(numbers);
      orders = fresh;
      const bad = results.filter((r) => !r.ok);
      toast(bad.length ? `${results.length - bad.length} etiquetes creades. ${bad.length} amb error: ${bad[0].error}` : `${results.length} etiquetes creades.`, !!bad.length);
      render();
    } catch (err) { handle(err); }
  }
  // Avisa el client per correu (només el primer cop de cada tipus). Si el correu no està connectat, no fa res.
  async function tellCustomer(numbers, kind) {
    if (!BE.email) return 0;
    let sent = 0;
    for (const n of numbers) { try { const r = await BE.notifyCustomer(n, kind); sent += r?.sent || 0; } catch (e) { if (e.auth) throw e; } }
    if (sent) {
      toast(`${sent === 1 ? 'Client avisat' : `${sent} clients avisats`} per correu.`);
      BE.loadLive().then((r) => { orders = r.orders; if (location.hash.startsWith('#/comandes/')) render(); }).catch(() => {});
    }
    return sent;
  }

  async function markShipped(numbers) {
    try {
      orders = await BE.markShipped(numbers);
      toast(`${numbers.length} comandes marcades com a enviades.`);
      render();
      tellCustomer(numbers, 'shipped');
    } catch (err) { handle(err); }
  }

  function ordersTable(list, withSelect = true) {
    return `
      <table class="list">
        <thead><tr><th>Comanda</th><th class="hide-sm">Data</th><th class="hide-xs">Client</th><th class="hide-sm">Enviament</th><th>Estat</th><th class="num">Total</th></tr></thead>
        <tbody>${list.map((o) => `
          <tr data-href="#/comandes/${esc(o.number)}">
            <td class="nowrap"><a href="#/comandes/${esc(o.number)}" style="font-weight:550">${esc(o.number)}</a><small class="show-xs muted">${esc(o.customer.name)}</small></td>
            <td class="hide-sm muted">${fmtDate(o.date)}</td>
            <td class="hide-xs">${esc(o.customer.name)}</td>
            <td class="hide-sm">${shipCell(o)}</td>
            <td>${withSelect ? statusSelect(o) : `<span class="badge ${ORDER_STATUS[o.status]?.[1] || ''}">${ORDER_STATUS[o.status]?.[0] || esc(o.status)}</span>`}</td>
            <td class="num">${eur(o.total)}</td>
          </tr>`).join('')}
        </tbody>
      </table>`;
  }
  const statusSelect = (o) => `<select data-order-status="${esc(o.number)}" aria-label="Estat de ${esc(o.number)}">${Object.entries(ORDER_STATUS).map(([k, [l]]) => `<option value="${k}" ${o.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`;

  // Seguiment posat a mà: per quan l'envies amb un altre transportista (Correos, GLS, SEUR…).
  const trackingForm = (o) => {
    const l = o.label?.provider === 'manual' ? o.label : {};
    return `
      <form class="track-admin" data-track="${esc(o.number)}" autocomplete="off">
        <h3>Has enviat el paquet pel teu compte?</h3>
        <p class="muted small">Posa el transportista i el número de seguiment: el client el veurà a la pàgina «Segueix la teva comanda».</p>
        <div class="row">
          <label class="field"><span>Transportista</span><input name="carrier" maxlength="40" placeholder="Correos, GLS, SEUR…" value="${esc(l.carrier || '')}"></label>
          <label class="field"><span>Número de seguiment</span><input name="tracking" maxlength="60" required value="${esc(l.tracking || '')}"></label>
        </div>
        <label class="field"><span>Enllaç de seguiment (opcional)</span><input name="url" type="url" placeholder="https://…" value="${esc(l.trackingUrl || '')}"><small>Si el transportista et dona un enllaç directe, enganxa'l aquí perquè el client el pugui obrir.</small></label>
        <div class="row" style="gap:8px;justify-content:flex-start">
          <button type="submit" class="btn btn-ghost" data-ship="0">Desa el seguiment</button>
          ${o.status === 'pagada' || o.status === 'nova' ? '<button type="submit" class="btn" data-ship="1">Desa i marca com a enviada</button>' : ''}
        </div>
      </form>`;
  };

  VIEWS.comandes = (id) => {
    if (id) {
      const o = orders.find((x) => x.number === id);
      if (!o) return '<div class="page"><div class="empty">No s\'ha trobat la comanda. <a href="#/comandes">Torna a les comandes</a></div></div>';
      const c = o.customer;
      return `
        <div class="page">
          <div class="page-head"><h1><a class="back" href="#/comandes" aria-label="Torna a les comandes">←</a>${esc(o.number)} <span class="badge ${ORDER_STATUS[o.status]?.[1] || ''}">${ORDER_STATUS[o.status]?.[0] || ''}</span></h1><span class="muted">${fmtDate(o.date)}</span><button type="button" class="btn btn-ghost" data-slip="${esc(o.number)}">Imprimeix l'albarà</button></div>
          <div class="grid-2">
            <div class="col">
              <section class="card">
                <h2>Productes</h2>
                <div class="lines">${o.lines.map((l) => `<div><span>${esc(l.name)} <span class="muted">${esc(l.variant)}</span><br><span class="muted small">${esc(l.sku)}</span></span><span class="muted">${l.qty} × ${eur(l.unit)}</span><b>${eur(l.total)}</b></div>`).join('')}</div>
                <div class="totals">
                  <div><span>Subtotal</span><span>${eur(o.subtotal)}</span></div>
                  <div><span>Enviament</span><span>${o.shipping ? eur(o.shipping) : 'Gratuït'}</span></div>
                  <div class="total"><span>Total</span><span>${eur(o.total)}</span></div>
                  <div class="muted small"><span>IVA inclòs</span><span>${eur(o.vat)}</span></div>
                </div>
              </section>
            </div>
            <div class="col">
              <section class="card">
                <h2>Estat</h2>
                ${statusSelect(o).replace('<select', '<select class="inline-input"')}
                <p class="muted small">Pagament: ${esc({ card: 'Targeta (Stripe)', bizum: 'Bizum', transfer: 'Transferència' }[o.method] || o.method)}${o.payment?.paidAt ? ` · cobrat el ${fmtDate(o.payment.paidAt)}` : ''}${o.payment?.paymentIntent ? ` · <a href="https://dashboard.stripe.com/payments/${esc(o.payment.paymentIntent)}" target="_blank" rel="noopener">veure a Stripe</a>` : ''}</p>
                ${o.status === 'nova' ? `<p class="muted small">${o.method === 'transfer' ? PAID_HELP.transfer : PAID_HELP.card}</p><button type="button" class="btn" data-paid="${esc(o.number)}">Marca com a pagada</button>` : ''}
                ${o.invoiceNumber ? `<p class="muted small">Factura <b>${esc(o.invoiceNumber)}</b> · <a href="/#/factura?n=${encodeURIComponent(o.number)}&k=${encodeURIComponent(o.invoiceToken || '')}" target="_blank" rel="noopener">Veure-la o descarregar-la</a>${o.creditNumber ? ` · Rectificativa <b>${esc(o.creditNumber)}</b> · <a href="/#/factura?n=${encodeURIComponent(o.number)}&k=${encodeURIComponent(o.invoiceToken || '')}&tipus=r" target="_blank" rel="noopener">Veure-la</a>` : ''}</p>` : ''}
                ${o.emailLog && Object.keys(o.emailLog).length ? `<p class="muted small">Correus enviats al client: ${Object.entries(o.emailLog).map(([k, v]) => `${({ paid: 'confirmació', shipped: 'enviament', delivered: 'lliurament', cancelled: 'cancel·lació' }[k] || esc(k))} (${fmtDate(v)})`).join(', ')}.</p>` : ''}
                ${o.status === 'cancel·lada' ? `<p class="muted small">Cancel·lada${o.cancelledAt ? ` el ${fmtDate(o.cancelledAt)}` : ''}${o.cancelBy ? ` pel ${esc(o.cancelBy)}` : ''}.${o.refund?.amount ? ` Reemborsats ${eur(o.refund.amount)} al client.` : ''}${o.refund?.manual ? ' <b>Cal tornar els diners al client a mà</b> (no es va pagar amb targeta).' : ''}</p>` : ''}
                ${['nova', 'pagada'].includes(o.status) ? `<hr style="border:0;border-top:1px solid var(--line);margin:12px 0"><p class="muted small">${o.status === 'nova' ? 'Encara no està pagada: es cancel·la sense cap cost.' : o.method === 'card' && o.payment?.paymentIntent ? 'Reemborsa tot l\'import al client a Stripe i torna l\'estoc.' : 'No es va cobrar amb targeta: hauràs de tornar els diners a mà. L\'estoc es retorna.'}${o.label ? ' <b>Ja té etiqueta: avisa el transportista si ja l\'havies creat.</b>' : ''}</p><button type="button" class="btn btn-ghost" data-cancel-order="${esc(o.number)}">Cancel·la la comanda</button>` : ''}
              </section>
              <section class="card">
                <h2>Enviament</h2>
                <dl class="meta">
                  <div><dt>Opció</dt><dd>${esc(shipOf(o))}${o.delivery?.kg ? ` · ${o.delivery.kg} kg` : ''}</dd></div>
                  ${o.label ? `<div><dt>Seguiment</dt><dd>${/^https:\/\//.test(o.label.trackingUrl || '') ? `<a href="${esc(o.label.trackingUrl)}" target="_blank" rel="noopener">${esc(o.label.tracking)}</a>` : esc(o.label.tracking)}${o.label.provider === 'prova' ? ' <span class="badge">Prova</span>' : ''}</dd></div>` : ''}
                  ${o.carrierStatus ? `<div><dt>Transportista</dt><dd>${esc(o.carrierStatus)}</dd></div>` : ''}
                </dl>
                ${o.delivery?.carrierCost != null ? `<dl class="meta"><div><dt>Ha pagat el client</dt><dd>${o.shipping ? eur(o.shipping) : 'Res'}${o.delivery.free ? ' <span class="badge badge-ok">Enviament gratuït</span>' : ''}</dd></div><div><dt>Et cobra el transportista</dt><dd>${eur(o.delivery.carrierCost)} <span class="muted small">amb IVA</span></dd></div><div><dt>Diferència</dt><dd class="${o.shipping - o.delivery.carrierCost < 0 ? 'low' : ''}">${eur(o.shipping - o.delivery.carrierCost)}</dd></div></dl>` : ''}
                ${o.labelError ? `<p class="small low">Error en crear l'etiqueta automàtica: ${esc(o.labelError)}</p>` : ''}
                ${o.delivery?.pickupPoint ? `<div class="notice"><p class="small"><b>Recollida en punt: el client ha triat aquest punt.</b></p><p class="small">${esc(o.delivery.pickupPoint.name)}<br>${esc(o.delivery.pickupPoint.address)}<br>${esc(o.delivery.pickupPoint.zip)} ${esc(o.delivery.pickupPoint.city)}<br><span class="muted">Codi del punt: ${esc(o.delivery.pickupPoint.id)}</span></p><p class="muted small">A Packlink PRO, crea l'enviament amb el mateix servei i tria aquest punt com a destinació.</p></div>` : ''}
                ${isCarrier(o) ? `<div class="notice"><p class="small"><b>El client ha triat ${esc(o.delivery.carrier || '')}${o.delivery.service ? ` · ${esc(o.delivery.service)}` : ''}</b> i ha pagat ${eur(o.shipping)} d'enviament.</p>
                  <p class="muted small">Crea l'enviament a Packlink PRO amb aquest transportista${o.delivery.packages?.[0] ? ` (${o.delivery.packages.length > 1 ? `${o.delivery.packages.length} paquets: ` : 'paquet de '}${o.delivery.packages.map((p) => `${esc(p.length)} × ${esc(p.width)} × ${esc(p.height)} cm, ${esc(p.weight)} kg`).join(' + ')})` : ''} i després desa aquí el número de seguiment.</p>${/inpost/i.test(`${o.delivery.carrier || ''} ${o.delivery.service || o.delivery.name || o.delivery.label || ''}`) ? '<p class="muted small"><b>InPost:</b> el paquet el deixes tu en una taquilla o punt InPost (a Packlink PRO tries quin i, a la taquilla, escanejes el codi de l\'etiqueta).</p>' : ''}</div>` : ''}
                ${isFlat(o) ? `<div class="notice"><p class="small"><b>El client ha triat ${o.delivery.method === 'express' ? 'enviament ràpid' : 'enviament estàndard'}</b> i ha pagat ${eur(o.shipping)} d'enviament.</p><p class="muted small">${o.delivery.method === 'express' ? 'Envia-la avui mateix amb un servei de 24 h.' : 'Envia-la amb el servei que prefereixis.'} Crea l'enviament a Packlink PRO i després desa aquí el número de seguiment.</p></div>` : ''}
                ${isPickup(o)
                  ? '<p class="muted small">El client la recull al taller: no cal etiqueta. Avisa\'l quan estigui a punt i marca-la com a lliurada.</p>'
                  : isCarrier(o) || (isFlat(o) && !BE.sendcloud) ? ''
                  : o.label
                    ? `<button type="button" class="btn btn-ghost" data-print="${esc(o.number)}">Imprimeix l'etiqueta</button>`
                    : `${needsReview(o) ? '<p class="muted small">Producte voluminós: comprova la caixa abans de crear l\'etiqueta.</p>' : ''}<button type="button" class="btn" data-label="${esc(o.number)}">Crea l'etiqueta</button>`}
                ${!isPickup(o) && o.status !== 'cancel·lada' && (!o.label || o.label.provider !== 'sendcloud') ? trackingForm(o) : ''}
              </section>
              <section class="card">
                <h2>Client</h2>
                <dl class="meta">
                  <div><dt>Nom</dt><dd>${esc(c.name)}</dd></div>
                  <div><dt>Correu</dt><dd><a href="mailto:${esc(c.email)}">${esc(c.email)}</a></dd></div>
                  ${c.phone ? `<div><dt>Telèfon</dt><dd>${esc(c.phone)}</dd></div>` : ''}
                  ${c.nif ? `<div><dt>NIF</dt><dd>${esc(c.nif)}</dd></div>` : ''}
                  <div><dt>Adreça d'enviament</dt><dd>${esc(c.address)}<br>${esc(c.zip)} ${esc(c.city)}<br>${esc(c.country)}</dd></div>
                </dl>
              </section>
            </div>
          </div>
        </div>`;
    }
    const prep = toPrepare();
    const oq = ui.orderQuery.trim().toLowerCase();
    const found = (o) => `${o.number} ${o.customer?.name} ${o.customer?.email} ${o.customer?.phone} ${o.customer?.city} ${o.label?.tracking || ''} ${(o.lines || []).map((l) => l.name).join(' ')}`.toLowerCase().includes(oq);
    const list = oq ? orders.filter(found) : ui.orderFilter === 'preparar' ? prep
      : ui.orderFilter === 'recollir' ? toCollect()
        : orders.filter((o) => ui.orderFilter === 'all' || o.status === ui.orderFilter);
    const missing = prep.filter((o) => !o.label && !needsReview(o) && !isCarrier(o));
    const labelled = prep.filter((o) => o.label);
    return `
      <div class="page">
        <div class="page-head"><h1>Comandes</h1>${orders.length ? '<button type="button" class="btn btn-ghost" id="orders-csv">Descarrega-les (Excel)</button>' : ''}</div>
        ${!oq && ui.orderFilter === 'preparar' && prep.length ? `
        <div class="card prep-bar">
          <div><h2>Per preparar avui: ${prep.length}</h2><p class="muted small">1. Crea les etiquetes · 2. Imprimeix-les i enganxa-les · 3. Quan surtin del taller, marca-les com a enviades.</p></div>
          <div class="prep-actions">
            <button class="btn btn-ghost" data-bulk="label" ${missing.length ? '' : 'disabled'}>Crea les etiquetes (${missing.length})</button>
            <button class="btn btn-ghost" data-bulk="print" ${labelled.length ? '' : 'disabled'}>Imprimeix-les totes (${labelled.length})</button>
            <button class="btn" data-bulk="shipped" ${labelled.length ? '' : 'disabled'}>Marca-les com a enviades</button>
          </div>
        </div>` : ''}
        <div class="card card-flush">
          <div class="toolbar"><input type="search" id="oq" placeholder="Cerca per número, client, correu, producte o seguiment" value="${esc(ui.orderQuery)}"></div>
          <div class="toolbar" ${oq ? 'hidden' : ''}><div class="filters">
            <button data-ofilter="preparar" class="${ui.orderFilter === 'preparar' ? 'is-on' : ''}">Per preparar${prep.length ? ` (${prep.length})` : ''}</button>
            <button data-ofilter="nova" class="${ui.orderFilter === 'nova' ? 'is-on' : ''}">Pendents de pagament${orders.filter((o) => o.status === 'nova').length ? ` (${orders.filter((o) => o.status === 'nova').length})` : ''}</button>
            <button data-ofilter="recollir" class="${ui.orderFilter === 'recollir' ? 'is-on' : ''}">Recollida al taller${toCollect().length ? ` (${toCollect().length})` : ''}</button>
            <button data-ofilter="all" class="${ui.orderFilter === 'all' ? 'is-on' : ''}">Totes</button>
            ${Object.entries(ORDER_STATUS).map(([k, [l]]) => `<button data-ofilter="${k}" class="${ui.orderFilter === k ? 'is-on' : ''}">${l}</button>`).join('')}
          </div></div>
          ${list.length ? ordersTable(list) : `<div class="empty">${oq ? 'Cap comanda coincideix amb la cerca.' : ui.orderFilter === 'preparar' ? 'No hi ha res per preparar.' : 'No hi ha comandes amb aquest estat.'}</div>`}
        </div>
      </div>`;
  };

  // Resum dels enviaments amb transportista dels últims 30 dies: què han pagat els clients i què cobra el transportista.
  function shippingCosts() {
    const since = Date.now() - 30 * DAY_MS;
    const list = orders.filter((o) => o.delivery?.carrierCost != null && !['nova', 'cancel·lada'].includes(o.status) && new Date(o.date).getTime() >= since);
    if (!list.length) return '';
    const by = {};
    list.forEach((o) => { const k = o.delivery.carrier || 'Altres'; const r = by[k] || (by[k] = { n: 0, paid: 0, cost: 0, free: 0 }); r.n += 1; r.paid += o.shipping || 0; r.cost += Number(o.delivery.carrierCost) || 0; if (o.delivery.free) r.free += 1; });
    const sum = (f) => Object.values(by).reduce((s, r) => s + r[f], 0);
    const diff = sum('paid') - sum('cost');
    return `<div class="card card-flush">
      <div class="toolbar"><h2 style="flex:1">Costos d'enviament (30 dies)</h2><span class="muted small">Només les comandes amb transportista triat pel client</span></div>
      <div class="kpis" style="padding:12px 16px">
        <div class="kpi"><span>Enviaments</span><b>${list.length}</b></div>
        <div class="kpi"><span>Han pagat els clients</span><b>${eur(sum('paid'))}</b></div>
        <div class="kpi"><span>Cobren els transportistes</span><b>${eur(sum('cost'))}</b></div>
        <div class="kpi"><span>Diferència</span><b class="${diff < 0 ? 'low' : ''}">${eur(diff)}</b></div>
      </div>
      <table class="list"><thead><tr><th>Transportista</th><th class="num">Enviaments</th><th class="num">Gratuïts</th><th class="num">Clients</th><th class="num">Transportista</th></tr></thead>
      <tbody>${Object.entries(by).sort((a, b) => b[1].n - a[1].n).map(([k, r]) => `<tr style="cursor:default"><td>${esc(k)}</td><td class="num">${r.n}</td><td class="num">${r.free}</td><td class="num">${eur(r.paid)}</td><td class="num">${eur(r.cost)}</td></tr>`).join('')}</tbody></table>
    </div>`;
  }

  async function updateOrderStatus(number, status) {
    try {
      const o = await BE.setOrderStatus(number, status);
      orders = orders.map((x) => (x.number === number ? o : x));
      toast(`${number}: ${ORDER_STATUS[status][0].toLowerCase()}.`);
      render();
      if (status === 'enviada' || status === 'lliurada') tellCustomer([number], status === 'enviada' ? 'shipped' : 'delivered');
    } catch (err) { handle(err); render(); }
  }
  const bindRows = () => $$('tr[data-href]').forEach((tr) => tr.addEventListener('click', (e) => { if (!e.target.closest('a, select, label')) location.hash = tr.dataset.href; }));
  // Còpia en un fitxer que s'obre amb Excel (separat per punts i coma).
  const csvNum = (n) => (Number(n) || 0).toFixed(2).replace('.', ',');
  function downloadCsv(name, head, rows) {
    const cell = (v) => {
      let s = String(v ?? '');
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // que Excel no ho llegeixi com a fórmula
      return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = `\ufeff${[head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')}`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `${name}-snowtrike-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  // Albarà per posar dins la caixa (sense preus).
  function printSlip(o) {
    const win = window.open('', '_blank');
    if (!win) return toast('El navegador ha bloquejat la finestra. Permet les finestres emergents.', true);
    const c = o.customer;
    const co = draft.config.company || {};
    win.document.write(`<!doctype html><meta charset="utf-8"><title>Albarà ${esc(o.number)}</title>
      <style>body{font:14px/1.45 Arial,sans-serif;margin:18mm;color:#000}h1{font-size:20px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:8mm}th,td{text-align:left;padding:8px 4px;border-bottom:1px solid #ccc}.r{text-align:right}.two{display:flex;justify-content:space-between;gap:10mm;margin-top:8mm}</style>
      <h1>Albarà · ${esc(o.number)}</h1><div>${fmtDate(o.date)}</div>
      <div class="two"><div><b>Remitent</b><br>${esc(co.name || 'Snowtrike')}<br>${esc(co.address || '')}<br>${esc(co.phone || '')}</div>
      <div><b>Destinatari</b><br>${esc(c.name)}<br>${esc(c.address)}<br>${esc(c.zip)} ${esc(c.city)}<br>${esc(c.country)}${c.phone ? `<br>${esc(c.phone)}` : ''}</div></div>
      <table><tr><th>Referència</th><th>Producte</th><th class="r">Unitats</th></tr>${(o.lines || []).map((l) => `<tr><td>${esc(l.sku || '')}</td><td>${esc(l.name)} ${esc(l.variant || '')}</td><td class="r">${l.qty}</td></tr>`).join('')}</table>`);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 250);
  }
  function downloadOrdersCsv() {
    downloadCsv('comandes', ['Comanda', 'Data', 'Estat', 'Pagament', 'Client', 'Correu', 'Telèfon', 'NIF', 'Adreça', 'CP', 'Població', 'País', 'Enviament', 'Productes', 'Subtotal', 'Enviament €', 'Total', 'IVA inclòs', 'Seguiment'], orders.map((o) => [
      o.number, new Date(o.date).toLocaleString('ca-ES'), ORDER_STATUS[o.status]?.[0] || o.status, { card: 'Targeta', transfer: 'Transferència' }[o.method] || o.method,
      o.customer?.name, o.customer?.email, o.customer?.phone, o.customer?.nif, o.customer?.address, o.customer?.zip, o.customer?.city, o.customer?.country,
      (o.delivery?.method ? shipOf(o) : ''), (o.lines || []).map((l) => `${l.qty} × ${l.name} ${l.variant || ''}`.trim()).join(' | '),
      csvNum(o.subtotal), csvNum(o.shipping), csvNum(o.total), csvNum(o.vat), o.label?.tracking || '',
    ]));
  }

  BINDS.comandes = () => {
    $('#orders-csv')?.addEventListener('click', downloadOrdersCsv);
    bindSearch('#oq', 'orderQuery');
    $$('[data-slip]').forEach((b) => b.addEventListener('click', () => printSlip(orders.find((o) => o.number === b.dataset.slip))));
    $$('form[data-track]').forEach((f) => f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const ship = e.submitter?.dataset.ship === '1';
      const buttons = $$('button', f); buttons.forEach((b) => { b.disabled = true; });
      try {
        const o = await BE.setTracking(f.dataset.track, { carrier: f.carrier.value, tracking: f.tracking.value, trackingUrl: f.url.value, ship });
        orders = orders.map((x) => (x.number === o.number ? o : x));
        toast(ship ? `${o.number}: seguiment desat i comanda enviada.` : `${o.number}: seguiment desat.`);
        render();
        if (ship) tellCustomer([o.number], 'shipped');
      } catch (err) { handle(err); buttons.forEach((b) => { b.disabled = false; }); }
    }));
    $$('[data-paid]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm(`Confirmes que has rebut el pagament de ${b.dataset.paid}?`)) return;
      b.disabled = true;
      try {
        const o = await BE.markPaid(b.dataset.paid);
        orders = orders.map((x) => (x.number === o.number ? o : x));
        toast(`${o.number}: pagada. Ja és a "Per preparar".`);
        render();
      } catch (err) { handle(err); b.disabled = false; }
    }));
    $$('[data-cancel-order]').forEach((b) => b.addEventListener('click', async () => {
      const n = b.dataset.cancelOrder;
      if (!confirm(`Cancel·lar la comanda ${n}? Si ja estava cobrada amb targeta, es reemborsarà tot l'import al client. No es pot desfer.`)) return;
      b.disabled = true; b.textContent = 'Cancel·lant…';
      try {
        const r = await BE.cancelOrder(n);
        orders = r.orders;
        toast(r.manual ? `${n}: cancel·lada. Recorda tornar els diners al client.` : r.refunded ? `${n}: cancel·lada i reemborsats ${eur(r.refunded)}.` : `${n}: cancel·lada.`);
        render();
      } catch (err) { handle(err); b.disabled = false; b.textContent = 'Cancel·la la comanda'; }
    }));
    $$('[data-ofilter]').forEach((b) => b.addEventListener('click', () => { ui.orderFilter = b.dataset.ofilter; render(); }));
    $$('[data-label]').forEach((b) => b.addEventListener('click', () => { b.disabled = true; createLabels([b.dataset.label]); }));
    $$('[data-print]').forEach((b) => b.addEventListener('click', () => printLabels([b.dataset.print])));
    $$('[data-bulk]').forEach((b) => b.addEventListener('click', () => {
      const prep = toPrepare();
      if (b.dataset.bulk === 'label') { b.disabled = true; createLabels(prep.filter((o) => !o.label && !needsReview(o) && !isCarrier(o)).map((o) => o.number)); }
      if (b.dataset.bulk === 'print') printLabels(prep.filter((o) => o.label).map((o) => o.number));
      if (b.dataset.bulk === 'shipped') {
        const ready = prep.filter((o) => o.label).map((o) => o.number);
        if (confirm(`Marcar ${ready.length} comandes com a enviades?`)) markShipped(ready);
      }
    }));
    $$('[data-order-status]').forEach((s) => s.addEventListener('change', () => updateOrderStatus(s.dataset.orderStatus, s.value)));
    bindRows();
  };
  BINDS.inici = () => {
    bindRows();
    bindPeriod();
    bindChart();
    $$('[data-go]').forEach((b) => b.addEventListener('click', () => { location.hash = b.dataset.go; }));
    $$('[data-go-orders]').forEach((b) => b.addEventListener('click', () => { ui.orderFilter = b.dataset.goOrders; ui.orderQuery = ''; location.hash = '#/comandes'; }));
    $$('[data-go-products]').forEach((b) => b.addEventListener('click', () => { ui.productFilter = b.dataset.goProducts; ui.productQuery = ''; ui.productCat = ''; location.hash = '#/productes'; }));
  };

  // ----- Seguiment dels paquets -----
  // Dates previstes amb els dies d'entrega de Configuració (dies laborables, sense festius).
  const DAY_MS = 86400000;
  const dayLabel = (d) => d.toLocaleDateString('ca-ES', { weekday: 'short', day: 'numeric', month: 'short' });
  const daysAgo = (iso) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / DAY_MS));
  const agoText = (n) => (n === 0 ? 'avui' : n === 1 ? 'ahir' : `fa ${n} dies`);
  function trackInfo(o) {
    const zone = o.delivery?.zone || 'peninsula';
    const since = o.shippedAt || o.date;
    const e = window.SnowtrikeShipping.eta(draft.config.shipping, zone, o.delivery?.method || 'home', null, new Date(since));
    const end = new Date(e.to); end.setHours(23, 59, 59, 999);
    return { since, from: e.from, to: e.to, late: Date.now() > end.getTime() };
  }
  const trackCell = (o) => {
    const l = o.label;
    if (!l || !l.tracking) return '<span class="muted small">Sense número</span>';
    const link = /^https:\/\//.test(l.trackingUrl || '') ? `<a href="${esc(l.trackingUrl)}" target="_blank" rel="noopener">${esc(l.tracking)}</a>` : esc(l.tracking);
    return `${l.provider === 'prova' ? '<span class="badge">Prova</span> ' : ''}${l.carrier && l.provider !== 'prova' ? `${esc(l.carrier)}<br>` : ''}<span class="small">${link}</span>`;
  };

  VIEWS.seguiment = () => {
    const sent = orders.filter((o) => o.status === 'enviada').map((o) => ({ o, i: trackInfo(o) })).sort((a, b) => new Date(a.i.since) - new Date(b.i.since));
    const late = sent.filter((x) => x.i.late);
    const waiting = orders.filter((o) => o.status === 'pagada' && !isPickup(o));
    const done = orders.filter((o) => o.status === 'lliurada' && Date.now() - new Date(o.deliveredAt || o.date).getTime() < 30 * DAY_MS)
      .sort((a, b) => new Date(b.deliveredAt || b.date) - new Date(a.deliveredAt || a.date));
    const head = '<tr><th>Comanda</th><th class="hide-sm">Transportista i seguiment</th><th>Sortida</th><th>Previst</th><th></th></tr>';
    return `
      <div class="page">
        <div class="page-head"><h1>Enviaments</h1></div>
        <div class="kpis">
          <div class="kpi"><span>En camí</span><b>${sent.length}</b></div>
          <div class="kpi"><span>Amb retard</span><b class="${late.length ? 'low' : ''}">${late.length}</b></div>
          <div class="kpi"><span>Pendents de sortir</span><b>${waiting.length}</b></div>
          <div class="kpi"><span>Lliurats (30 dies)</span><b>${done.length}</b></div>
        </div>
        ${shippingCosts()}
        <div class="card card-flush">
          <div class="toolbar"><h2 style="flex:1">En camí</h2><span class="muted small">Previsió amb els dies d'entrega de Configuració</span></div>
          ${sent.length ? `
          <table class="list">
            <thead>${head}</thead>
            <tbody>${sent.map(({ o, i }) => `
              <tr data-href="#/comandes/${esc(o.number)}">
                <td class="nowrap"><a href="#/comandes/${esc(o.number)}" style="font-weight:550">${esc(o.number)}</a><small class="muted" style="display:block">${esc(o.customer.name)}${o.customer.city ? ` · ${esc(o.customer.city)}` : ''}</small></td>
                <td class="hide-sm">${trackCell(o)}${o.carrierStatus ? `<br><span class="muted small">${esc(o.carrierStatus)}</span>` : ''}</td>
                <td class="nowrap">${dayLabel(new Date(i.since))}<small class="muted" style="display:block">${agoText(daysAgo(i.since))}</small></td>
                <td class="nowrap">${i.from.toDateString() === i.to.toDateString() ? dayLabel(i.to) : `${dayLabel(i.from)} – ${dayLabel(i.to)}`}${i.late ? '<br><span class="badge badge-bad">Amb retard</span>' : ''}</td>
                <td class="num"><button type="button" class="btn btn-ghost" data-deliver="${esc(o.number)}">Lliurada</button></td>
              </tr>`).join('')}
            </tbody>
          </table>` : '<div class="empty">Ara mateix no hi ha cap paquet en camí.</div>'}
        </div>
        ${waiting.length ? `
        <div class="card card-flush">
          <div class="toolbar"><h2 style="flex:1">Pagades, pendents de sortir</h2></div>
          <table class="list">
            <thead><tr><th>Comanda</th><th>Client</th><th>Pagada</th></tr></thead>
            <tbody>${waiting.map((o) => `
              <tr data-href="#/comandes/${esc(o.number)}">
                <td><a href="#/comandes/${esc(o.number)}" style="font-weight:550">${esc(o.number)}</a></td>
                <td>${esc(o.customer.name)}</td>
                <td class="nowrap">${agoText(daysAgo(o.payment?.paidAt || o.date))}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>` : ''}
        ${done.length ? `
        <div class="card card-flush">
          <div class="toolbar"><h2 style="flex:1">Lliurades els últims 30 dies</h2></div>
          <table class="list">
            <thead><tr><th>Comanda</th><th>Client</th><th>Lliurada</th></tr></thead>
            <tbody>${done.map((o) => `
              <tr data-href="#/comandes/${esc(o.number)}">
                <td><a href="#/comandes/${esc(o.number)}" style="font-weight:550">${esc(o.number)}</a></td>
                <td>${esc(o.customer.name)}</td>
                <td class="nowrap">${dayLabel(new Date(o.deliveredAt || o.date))}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>` : ''}
      </div>`;
  };
  BINDS.seguiment = () => {
    $$('[data-deliver]').forEach((b) => b.addEventListener('click', () => { b.disabled = true; updateOrderStatus(b.dataset.deliver, 'lliurada'); }));
    bindRows();
  };

  // ----- Pressupostos -----
  VIEWS.pressupostos = () => {
    const svc = (id) => draft.services.find((s) => s.id === id)?.name || id || '—';
    return `
      <div class="page">
        <div class="page-head"><h1>Pressupostos</h1></div>
        <div class="card card-flush">
          ${quotes.length ? `
          <table class="list">
            <thead><tr><th>Ref.</th><th>Client</th><th>Petició</th><th class="hide-sm">Servei</th><th>Estat</th></tr></thead>
            <tbody>${quotes.map((q) => `
              <tr style="cursor:default">
                <td><b>${esc(q.ref)}</b><br><span class="muted small">${fmtDate(q.date)}</span></td>
                <td>${esc(q.name)}<br><a href="mailto:${esc(q.email)}?subject=${encodeURIComponent(`Pressupost ${q.ref} · Snowtrike`)}" class="small">${esc(q.email)}</a></td>
                <td>${esc(q.part)}${q.qty ? ` <span class="muted">· ${esc(q.qty)} u.</span>` : ''}${q.notes ? `<br><span class="muted small">${esc(q.notes)}</span>` : ''}</td>
                <td class="hide-sm">${esc(svc(q.service))}</td>
                <td><select data-quote-status="${esc(q.ref)}" aria-label="Estat de ${esc(q.ref)}">${Object.entries(QUOTE_STATUS).map(([k, [l]]) => `<option value="${k}" ${q.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
              </tr>`).join('')}
            </tbody>
          </table>` : '<div class="empty">Encara no hi ha sol·licituds de pressupost.</div>'}
        </div>
        <p class="muted small">Els plànols adjunts encara no es guarden: quan hi hagi correu configurat, arribaran per correu amb la sol·licitud.</p>
      </div>`;
  };
  BINDS.pressupostos = () => {
    $$('[data-quote-status]').forEach((s) => s.addEventListener('change', async () => {
      try {
        const q = await BE.setQuoteStatus(s.dataset.quoteStatus, s.value);
        quotes = quotes.map((x) => (x.ref === q.ref ? q : x));
        toast(`${q.ref}: ${QUOTE_STATUS[q.status][0].toLowerCase()}.`);
        render();
      } catch (err) { handle(err); }
    }));
  };

  // ----- Màrqueting: correus a qui ha acceptat rebre novetats i ofertes -----
  const MKT_COUNTRIES = ['Espanya', 'Portugal', 'Itàlia', 'França', 'Alemanya'];
  const MKT_ZONES = [['Catalunya', '08,17,25,43'], ['Barcelona', '08'], ['Girona', '17'], ['Lleida', '25'], ['Tarragona', '43'], ['Balears', '07'], ['Madrid', '28'], ['País Valencià', '03,12,46'], ['Andalusia', '04,11,14,18,21,23,29,41']];
  const mktState = { count: null, timer: 0 };

  VIEWS.marqueting = () => {
    if (BE.mode !== 'supabase') return '<div class="page"><div class="page-head"><h1>Màrqueting</h1></div><div class="empty">Els correus només funcionen amb la botiga connectada a Supabase.</div></div>';
    const cats = draft.categories || [];
    const prods = draft.products || [];
    return `
      <div class="page">
        <div class="page-head"><h1>Màrqueting</h1></div>
        <div class="note">Només escrius a qui ha <b>acceptat rebre novetats i ofertes</b> (casella al pagament o subscripció confirmada al peu de la web) o als contactes que afegeixes tu amb el seu permís. Cada correu porta el nom i l'adreça de l'empresa i un enllaç per donar-se de baixa. El pla gratuït de Resend deixa enviar uns 100 correus al dia (3.000 al mes).</div>

        <section class="card">
          <h2>Contactes</h2>
          <div id="mkt-stats" class="muted">Carregant…</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
            <button type="button" class="btn btn-ghost btn-sm" id="mkt-csv">Descarrega els contactes (CSV)</button>
          </div>
          <details style="margin-top:12px"><summary>Afegeix contactes que t'han donat permís</summary>
            <div style="margin-top:10px">
              <label class="field"><span>Un contacte per línia: correu, nom</span><textarea id="mkt-add-list" rows="4" placeholder="anna@exemple.com, Anna Puig"></textarea></label>
              <label style="display:flex;gap:8px;align-items:flex-start;margin:8px 0"><input type="checkbox" id="mkt-add-ok" style="margin-top:3px"> Confirmo que aquestes persones m'han donat permís per escriure'ls amb novetats i ofertes.</label>
              <button type="button" class="btn btn-ghost btn-sm" id="mkt-add">Afegeix-los</button>
            </div>
          </details>
        </section>

        <section class="card">
          <h2>A qui</h2>
          <form id="mkt-filters" class="col" novalidate>
            <div><span class="muted small">País</span><div class="checks">${MKT_COUNTRIES.map((c) => `<label><input type="checkbox" name="country" value="${esc(c)}"> ${esc(c)}</label>`).join('')}</div></div>
            <label class="field"><span>Zona (inici del codi postal, separats per comes)</span><input name="zipPrefixes" placeholder="08, 17, 25, 43"><small>Per exemple, 08 = Barcelona. Tria una zona ràpida:</small></label>
            <div style="display:flex;gap:6px;flex-wrap:wrap">${MKT_ZONES.map(([n, v]) => `<button type="button" class="btn btn-ghost btn-sm" data-zone="${esc(v)}">${esc(n)}</button>`).join('')}<button type="button" class="btn btn-ghost btn-sm" data-zone="">Totes</button></div>
            <div><span class="muted small">Idioma</span><div class="checks">${[['ca', 'Català'], ['es', 'Castellà'], ['en', 'Anglès'], ['fr', 'Francès']].map(([v, n]) => `<label><input type="checkbox" name="language" value="${v}"> ${n}</label>`).join('')}</div></div>
            <div class="row">
              <label class="field"><span>Compres</span><select name="purchase"><option value="">Tots els contactes</option><option value="bought">Els que ja han comprat</option><option value="never">Els que mai han comprat</option></select></label>
              <label class="field"><span>Han comprat almenys</span><div class="prefix" data-suffix="comandes"><input name="minOrders" type="number" min="0" step="1" placeholder="0"></div></label>
            </div>
            <div class="row">
              <label class="field"><span>Última compra fa menys de</span><div class="prefix" data-suffix="dies"><input name="lastOrderWithinDays" type="number" min="0" step="1" placeholder="—"></div></label>
              <label class="field"><span>No compren des de fa més de</span><div class="prefix" data-suffix="dies"><input name="noOrderForDays" type="number" min="0" step="1" placeholder="—"></div><small>Hi entren també els que mai han comprat.</small></label>
            </div>
            <label class="field"><span>Han comprat algun d'aquests productes (Ctrl o ⌘ per triar-ne més d'un)</span><select name="products" multiple size="6">${prods.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}${p.variant ? ` · ${esc(p.variant)}` : ''}</option>`).join('')}</select></label>
            <div><span class="muted small">Han comprat de la categoria</span><div class="checks">${cats.map((c) => `<label><input type="checkbox" name="categories" value="${esc(c.id)}"> ${esc(c.name)}</label>`).join('')}</div></div>
          </form>
          <div id="mkt-count" class="notice" style="margin-top:12px">Calculant…</div>
        </section>

        <section class="card">
          <h2>Què envies</h2>
          <form id="mkt-compose" class="col" novalidate>
            <label class="field"><span>Assumpte</span><input name="subject" maxlength="150" placeholder="Novetats d'aquest mes"></label>
            <label class="field"><span>Text</span><textarea name="body" rows="9" placeholder="Hola {nom},&#10;&#10;Aquest mes hem afegit…&#10;&#10;Una abraçada."></textarea><small>Deixa una línia en blanc entre paràgrafs. <code>{nom}</code> es canvia pel nom de cada persona. El text s'envia igual a tothom, així que tria un sol idioma (pots filtrar per idioma a dalt).</small></label>
            <div class="row">
              <label class="field"><span>Text del botó (opcional)</span><input name="ctaLabel" maxlength="60" placeholder="Veure la botiga"></label>
              <label class="field"><span>Enllaç del botó</span><input name="ctaUrl" type="url" placeholder="https://snowtrike.store/"></label>
            </div>
            <label class="field"><span>Correu per a la prova</span><input name="test" type="email" placeholder="el-teu-correu@exemple.com"></label>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" class="btn btn-ghost" id="mkt-test">Envia'm una prova</button>
              <button type="button" class="btn" id="mkt-send">Envia a tots els contactes triats</button>
            </div>
          </form>
        </section>

        <section class="card card-flush">
          <div class="card-head" style="padding:16px 20px 0"><h2>Enviaments anteriors</h2></div>
          <div id="mkt-history" class="muted" style="padding:0 20px 16px">Carregant…</div>
        </section>
      </div>`;
  };

  BINDS.marqueting = () => {
    if (BE.mode !== 'supabase') return;
    const ff = $('#mkt-filters'); const cf = $('#mkt-compose');
    const readFilters = () => {
      const v = (n) => $$(`[name="${n}"]:checked`, ff).map((x) => x.value);
      const num = (n) => Number(ff.elements[n].value) || 0;
      return {
        country: v('country'), language: v('language'), categories: v('categories'),
        zipPrefixes: ff.elements.zipPrefixes.value.split(/[,;\s]+/).filter(Boolean),
        purchase: ff.elements.purchase.value, minOrders: num('minOrders'), lastOrderWithinDays: num('lastOrderWithinDays'), noOrderForDays: num('noOrderForDays'),
        products: [...ff.elements.products.selectedOptions].map((o) => o.value),
      };
    };
    const paintStats = (a) => {
      $('#mkt-stats').innerHTML = `<b>${a.subscribed}</b> han acceptat rebre correus · ${a.pending} pendents de confirmar · ${a.unsubscribed} donats de baixa`;
    };
    const refreshCount = async () => {
      const box = $('#mkt-count'); if (!box) return;
      box.textContent = 'Calculant…';
      try {
        const a = await BE.mkt('mkt-audience', { filters: readFilters() });
        if (!$('#mkt-count')) return;
        mktState.count = a.count; paintStats(a);
        box.innerHTML = a.count
          ? `<b>${a.count}</b> ${a.count === 1 ? 'contacte rebrà' : 'contactes rebran'} aquest correu.<br><span class="muted small">${a.sample.map((c) => esc(c.name || c.email)).join(', ')}${a.count > a.sample.length ? '…' : ''}</span>`
          : (a.subscribed ? 'Cap contacte amb aquests filtres.' : 'Encara no hi ha cap contacte que hagi acceptat rebre correus. Al pagament hi ha una casella opcional i al peu de la botiga un formulari de subscripció.');
      } catch (err) { box.textContent = ''; handle(err); }
    };
    const later = () => { clearTimeout(mktState.timer); mktState.timer = setTimeout(refreshCount, 450); };
    ff.addEventListener('input', later); ff.addEventListener('change', later);
    $$('[data-zone]', ff).forEach((b) => b.addEventListener('click', () => { ff.elements.zipPrefixes.value = b.dataset.zone.split(',').join(', '); later(); }));
    refreshCount();

    const paintHistory = async () => {
      try {
        const { campaigns } = await BE.mkt('mkt-campaigns');
        $('#mkt-history').innerHTML = campaigns.length
          ? `<table class="list"><thead><tr><th>Data</th><th>Assumpte</th><th class="num">Contactes</th><th class="num">Enviats</th><th class="num">Errors</th></tr></thead><tbody>${campaigns.map((c) => `<tr style="cursor:default"><td>${fmtDate(c.created_at)}</td><td>${esc(c.subject)}${c.kind === 'test' ? ' <span class="badge">Prova</span>' : ''}${c.error ? `<br><span class="muted small low">${esc(c.error)}</span>` : ''}</td><td class="num">${c.recipients}</td><td class="num">${c.sent}</td><td class="num ${c.failed ? 'low' : ''}">${c.failed}</td></tr>`).join('')}</tbody></table>`
          : 'Encara no has enviat cap correu.';
      } catch (err) { $('#mkt-history').textContent = ''; handle(err); }
    };
    paintHistory();

    const payload = () => ({ subject: cf.elements.subject.value, body: cf.elements.body.value, ctaLabel: cf.elements.ctaLabel.value, ctaUrl: cf.elements.ctaUrl.value, filters: readFilters(), lang: readFilters().language[0] || 'ca' });
    $('#mkt-test').addEventListener('click', async (e) => {
      const to = cf.elements.test.value.trim();
      if (!to) { cf.elements.test.focus(); toast('Escriu el correu on vols rebre la prova.', true); return; }
      const btn = e.currentTarget; btn.disabled = true;
      try { await BE.mkt('mkt-send', { ...payload(), test: to }); toast(`Prova enviada a ${to}.`); paintHistory(); } catch (err) { handle(err); }
      btn.disabled = false;
    });
    $('#mkt-send').addEventListener('click', async (e) => {
      const n = mktState.count || 0;
      if (!n) { toast('No hi ha cap contacte amb aquests filtres.', true); return; }
      if (!cf.elements.subject.value.trim() || !cf.elements.body.value.trim()) { toast('Escriu l\'assumpte i el text.', true); return; }
      if (!confirm(`Enviaràs aquest correu a ${n} ${n === 1 ? 'contacte' : 'contactes'}. No es pot desfer. Vols continuar?`)) return;
      const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Enviant…';
      try {
        const r = await BE.mkt('mkt-send', payload());
        toast(r.failed ? `Enviats ${r.sent} de ${r.recipients}. Alguns han fallat: mira l'historial.` : `Enviat a ${r.sent} contactes.`, !!r.failed);
        paintHistory();
      } catch (err) { handle(err); }
      btn.disabled = false; btn.textContent = 'Envia a tots els contactes triats';
    });

    $('#mkt-csv').addEventListener('click', async () => {
      try {
        const { contacts } = await BE.mkt('mkt-contacts');
        const cols = ['email', 'name', 'country', 'zip', 'lang', 'consent', 'consent_at', 'consent_source', 'unsubscribed_at', 'created_at'];
        const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const csv = '﻿' + [cols.join(','), ...contacts.map((c) => cols.map((k) => q(c[k])).join(','))].join('\r\n');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = 'contactes.csv';
        document.body.appendChild(a); a.click(); a.remove();
      } catch (err) { handle(err); }
    });
    $('#mkt-add').addEventListener('click', async (e) => {
      const list = $('#mkt-add-list').value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
        const parts = l.split(/[,;\t]/).map((x) => x.trim()); const email = parts.find((x) => x.includes('@')) || '';
        return { email, name: parts.filter((x) => x && x !== email).join(' ') };
      });
      if (!list.length) { toast('Escriu algun correu.', true); return; }
      if (!$('#mkt-add-ok').checked) { toast('Cal confirmar que tenen el seu permís.', true); return; }
      const btn = e.currentTarget; btn.disabled = true;
      try {
        const r = await BE.mkt('mkt-add', { contacts: list, consent: true });
        toast(`${r.added} contactes afegits${r.skipped ? ` (${r.skipped} correus no vàlids)` : ''}.`);
        $('#mkt-add-list').value = ''; $('#mkt-add-ok').checked = false; refreshCount();
      } catch (err) { handle(err); }
      btn.disabled = false;
    });
  };

  // ----- Configuració -----
  VIEWS.configuracio = () => `
    <div class="page page-narrow">
      <div class="page-head"><h1>Configuració</h1></div>
      ${secTabs("cfg", [["enviaments", "Enviaments"], ["pagaments", "Pagaments i impostos"], ["empresa", "Empresa"], ["connexions", "Connexions i avisos"], ["compte", "Compte"]])}
      <section class="card" id="mobil" data-sec="cfg:connexions">
        <h2>Avisos i app al mòbil</h2>
        <p class="muted small">Rep un avís en aquest dispositiu cada vegada que entri una comanda pagada, una comanda per transferència o una petició de pressupost. Activa'ls a cada mòbil o ordinador on els vulguis rebre.</p>
        <div id="push-box"><p class="muted small">Comprovant…</p></div>
        <div class="install-box">
          <strong>Panell a la pantalla d'inici</strong>
          ${isApp() ? '<p class="small"><span class="badge badge-ok">Instal·lat</span> Ja l\'estàs fent servir com a app.</p>' : `
          <p class="muted small">${isIOS()
            ? 'A l\'iPhone: obre aquesta pàgina amb <b>Safari</b>, toca <b>Compartir</b> (el quadrat amb la fletxa) i després <b>Afegeix a la pantalla d\'inici</b>. A l\'iPhone, els avisos només funcionen des de l\'app instal·lada.'
            : 'A l\'Android: menú <b>⋮</b> de Chrome → <b>Instal·la l\'aplicació</b> o <b>Afegeix a la pantalla d\'inici</b>. A l\'ordinador: la icona d\'instal·lar de la barra d\'adreces.'}</p>
          <button class="btn btn-ghost" id="install-btn" type="button" ${installPrompt ? '' : 'hidden'}>Instal·la el panell</button>`}
        </div>
      </section>
      <section class="card" data-sec="cfg:connexions">
        <h2>Connexions</h2>
        <dl class="meta">
          <div><dt>Pagaments amb targeta (Stripe)</dt><dd>${BE.stripe ? '<span class="badge badge-ok">Connectat</span>' : '<span class="badge">No connectat</span> <span class="muted small">Les comandes amb targeta queden pendents de pagament.</span>'}</dd></div>
          <div><dt>Correus als clients (Resend)</dt><dd>${BE.email ? '<span class="badge badge-ok">Connectat</span>' : '<span class="badge">No connectat</span> <span class="muted small">Falta la clau <code>RESEND_API_KEY</code> a Supabase → Edge Functions → Secrets. Mentrestant no s\'envia cap correu.</span>'}</dd></div>
          <div><dt>Etiquetes d'enviament (Sendcloud)</dt><dd>${!BE.sendcloud ? '<span class="badge">No connectat</span> <span class="muted small">Les etiquetes són de prova.</span>'
            : BE.sendcloudError ? `<span class="badge badge-bad">Error</span> <span class="small">${esc(BE.sendcloudError)}</span>`
            : '<span class="badge badge-ok">Connectat</span>'}</dd></div>
        </dl>
        ${BE.sendcloud ? (() => {
          const list = (BE.sendcloudMethods || []).filter((m) => m.spain && m.id !== 8);
          const pick = (f) => (list.length
            ? `<select data-f="${f}"><option value="">Tria un servei…</option>${list.map((m) => `<option value="${m.id}">${esc(m.name)} (${m.minKg}–${m.maxKg} kg)</option>`).join('')}</select>`
            : `<input data-f="${f}" inputmode="numeric" placeholder="Número del servei">`);
          return `<div class="row">
          <label class="field"><span>Servei de Sendcloud: domicili</span>${pick('config.shipping.sendcloud.methodHome')}<small>El transportista que farà servir cada etiqueta normal.</small></label>
          <label class="field"><span>Servei de Sendcloud: express</span>${pick('config.shipping.sendcloud.methodExpress')}<small>Per a les comandes amb enviament express.</small></label>
        </div>`;
        })() : ''}
      </section>
      <section class="card card-flush" data-sec="cfg:enviaments">
        <div class="toolbar"><h2 style="flex:1">Enviament estàndard i ràpid</h2><span class="muted small">El teu preu · IVA inclòs</span></div>
        <div style="padding:12px 16px;display:grid;gap:12px">
          <p class="muted small">El client tria entre dues opcions amb el preu que tu posis, com a Amazon. Tu decideixes després amb quin transportista ho envies.</p>
          <div class="carrier-list">
            <div class="carrier-row"><label class="switch"><input type="checkbox" data-f="config.shipping.flat.standard" aria-label="Oferir enviament estàndard"><i></i></label><span>Oferir <b>enviament estàndard</b></span></div>
            <div class="carrier-row"><label class="switch"><input type="checkbox" data-f="config.shipping.flat.express" aria-label="Oferir enviament ràpid"><i></i></label><span>Oferir <b>enviament ràpid</b> (24 h)</span></div>
          </div>
          <div id="flat-status" class="note" aria-live="polite"></div>
          <div style="overflow-x:auto">
            <table class="list ship-table flat-table">
              <thead><tr><th>Zona</th><th>Estàndard (€)</th><th>Ràpid (€)</th></tr></thead>
              <tbody>${(draft.config.shipping.zones || []).map((z, i) => `
                <tr style="cursor:default">
                  <td style="font-weight:550;white-space:nowrap">${esc(z.name)}</td>
                  <td><input class="inline-input" data-f="config.shipping.zones.${i}.flatStd" data-type="number" type="number" min="0" step="0.05" aria-label="${esc(z.name)}, preu estàndard"></td>
                  <td><input class="inline-input" data-f="config.shipping.zones.${i}.flatExp" data-type="number" type="number" min="0" step="0.05" aria-label="${esc(z.name)}, preu ràpid"></td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
          <label class="field" style="max-width:340px"><span>Aquests preus valen fins a</span><div class="prefix" data-suffix="kg"><input data-f="config.shipping.flat.maxKg" data-type="number" type="number" min="1" max="200" step="1"></div><small>Les comandes que pesin més (o amb productes voluminosos) paguen el preu normal, perquè no hi perdis diners.</small></label>
          <p class="muted small">Un preu a 0 vol dir que aquella opció no s'ofereix a la zona. L'enviament estàndard és gratuït a partir de l'import que hi hagi a «Gratuït des de» (taula de tarifes); el ràpid es paga sempre. La recollida al taller i en taquilla es mantenen si les tens activades.</p>
        </div>
      </section>
      <section class="card" data-sec="cfg:enviaments">
        <h2>Transportistes que veuen els clients</h2>
        <p class="muted small">Apaga els que no vulguis oferir. S'aplica a la llista de transportistes amb preu real i a la recollida en taquilla. Els canvis s'apliquen en prémer «Desa».</p>
        <div id="carrier-box" aria-live="polite"></div>
      </section>
      <section class="card card-flush" data-sec="cfg:enviaments">
        <div class="toolbar"><h2 style="flex:1">Tarifes d'enviament</h2><span class="muted small">IVA inclòs · per pes total de la comanda</span></div>
        <div style="overflow-x:auto">
          <table class="list ship-table">
            <thead><tr><th>Zona</th><th>Fins a 2 kg</th><th>5 kg</th><th>10 kg</th><th>20 kg</th><th>30 kg</th><th>Gratuït des de</th><th>Express +</th></tr></thead>
            <tbody>${(draft.config.shipping.zones || []).map((z, i) => `
              <tr style="cursor:default">
                <td><label style="display:flex;gap:8px;align-items:center;font-weight:550;white-space:nowrap"><input type="checkbox" data-f="config.shipping.zones.${i}.enabled"> ${esc(z.name)}</label></td>
                ${[0, 1, 2, 3, 4].map((j) => `<td><input class="inline-input" data-f="config.shipping.zones.${i}.rates.${j}" data-type="number" type="number" min="0" step="0.05" aria-label="${esc(z.name)}, tram ${j + 1}"></td>`).join('')}
                <td><input class="inline-input" data-f="config.shipping.zones.${i}.freeFrom" data-type="number" type="number" min="0" step="1" aria-label="${esc(z.name)}, gratuït a partir de"></td>
                <td><input class="inline-input" data-f="config.shipping.zones.${i}.express" data-type="number" type="number" min="0" step="0.5" aria-label="${esc(z.name)}, suplement express"></td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div style="padding:12px 16px;display:grid;gap:10px">
          <p class="muted small">"Gratuït des de" a 0 vol dir que mai és gratuït. "Express +" a 0 vol dir que no s'ofereix. Els forns i equips voluminosos tenen un preu fix a la seva fitxa.</p>
          <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-f="config.shipping.pickup.enabled"> Oferir recollida gratuïta al taller</label>
          ${BE.sendcloud ? '<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-f="config.shipping.autoLabel"> Crear les etiquetes automàticament quan entra una comanda</label>' : '<p class="muted small">Les etiquetes automàtiques i reals s\'activaran quan connectem Sendcloud. Mentrestant, les etiquetes són de prova.</p>'}
        </div>
      </section>
      <section class="card" data-sec="cfg:enviaments">
        <h2>Transportistes amb preu real (Packlink)</h2>
        <p class="muted small">Quan s'activa, el client veu al pagament els transportistes disponibles per a la seva adreça, amb el preu real de cadascun, i tria el que vol. Si Packlink no respon, la botiga fa servir les tarifes fixes de més amunt.</p>
        <dl class="meta"><div><dt>Connexió amb Packlink</dt><dd>${BE.packlink ? '<span class="badge badge-ok">Clau configurada</span>' : '<span class="badge">No connectat</span> <span class="muted small">Falta la clau <code>PACKLINK_API_KEY</code> a Supabase → Edge Functions → Secrets.</span>'}</dd></div></dl>
        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-f="config.shipping.packlink.enabled"> Mostrar al client els transportistes i els seus preus</label>
        <div class="row">
          <label class="field"><span>Marge sobre el preu del transportista</span><div class="prefix" data-suffix="%"><input data-f="config.shipping.packlink.marginPct" data-type="number" type="number" min="0" max="100" step="1"></div></label>
          <label class="field"><span>Més un import fix</span><div class="prefix" data-suffix="€"><input data-f="config.shipping.packlink.marginFixed" data-type="number" type="number" min="0" max="50" step="0.05"></div><small>Per cobrir embalatge i gestió. Tot a 0 = el client paga exactament el que cobra Packlink.</small></label>
        </div>
        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-f="config.shipping.packlink.addVat"> Els preus de Packlink no porten IVA: afegir-hi el 21%</label>
        <h3 style="margin-top:18px">Recollida en punt o taquilla</h3>
        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-f="config.shipping.packlink.pickupEnabled"> Oferir també la recollida en un punt o taquilla (el client tria el més proper)</label>
        <label class="field" style="max-width:420px"><span>Transportistes amb recollida en punt</span><input data-f="config.shipping.packlink.pickupCarriers" maxlength="120" placeholder="InPost"><small>Noms separats per comes (p. ex. <code>InPost</code>). Només surten els que Packlink ofereix per a l'adreça del client. InPost surt a Packlink com a <code>Mondial Relay</code>: si l'apagues a «Transportistes que veuen els clients», tampoc surt.</small></label>
        <label class="field" style="max-width:340px"><span>Enviament gratuït a partir de</span><div class="prefix" data-suffix="€"><input id="free-from" type="number" min="0" step="1" value="${Number(draft.config.shipping.zones?.[0]?.freeFrom) || 0}"></div><small>Quan la comanda arriba a aquest import, el transportista més barat és gratuït per al client (les opcions més ràpides només paguen la diferència; el cost el pagues tu). 0 = no n'hi ha. S'aplica a totes les zones; per posar un import diferent a cada zona, canvia'l a la taula de tarifes.</small></label>
        <p class="muted small">Caixa estàndard, per als productes que no tenen mides pròpies. Si la cistella té molts productes, es reparteixen sols en diversos paquets (com a molt 30 kg i 100 cm d'alt cadascun):</p>
        <div class="row" style="grid-template-columns:repeat(3,1fr)">
          <label class="field"><span>Llarg</span><div class="prefix" data-suffix="cm"><input data-f="config.shipping.packlink.box.l" data-type="number" type="number" min="1" max="300" step="0.5"></div></label>
          <label class="field"><span>Ample</span><div class="prefix" data-suffix="cm"><input data-f="config.shipping.packlink.box.w" data-type="number" type="number" min="1" max="300" step="0.5"></div></label>
          <label class="field"><span>Alt</span><div class="prefix" data-suffix="cm"><input data-f="config.shipping.packlink.box.h" data-type="number" type="number" min="1" max="300" step="0.5"></div></label>
        </div>
      </section>
      <section class="card" data-sec="cfg:enviaments">
        <h2>Preus dels transportistes</h2>
        <p class="muted small">Consulta ara mateix què cobra cada transportista per portar un paquet a un destí. Serveix per comprovar els marges, veure si el preu porta IVA i saber quin és el més barat o el més ràpid.</p>
        ${BE.packlink ? `<form id="pl-form" class="row" style="grid-template-columns:repeat(auto-fit,minmax(110px,1fr));align-items:end" novalidate>
          <label class="field"><span>País</span><select name="country" class="inline-input">${['Espanya', 'Portugal', 'Itàlia', 'França', 'Alemanya'].map((c) => `<option>${c}</option>`).join('')}</select></label>
          <label class="field"><span>Codi postal</span><input name="zip" class="inline-input" value="08001" maxlength="10"></label>
          <label class="field"><span>Pes (kg)</span><input name="kg" class="inline-input" type="number" min="0.1" max="70" step="0.1" value="5.2"></label>
          <label class="field"><span>Mides (cm)</span><input name="dims" class="inline-input" value="${esc(`${draft.config.shipping.packlink.box.l}x${draft.config.shipping.packlink.box.w}x${draft.config.shipping.packlink.box.h}`)}" placeholder="26x17x12"></label>
          <button class="btn" type="submit">Consulta els preus</button>
        </form><div id="pl-result" aria-live="polite" style="margin-top:12px"></div>` : '<p class="muted small">Cal connectar Packlink abans (clau <code>PACKLINK_API_KEY</code> a Supabase).</p>'}
      </section>
      <section class="card card-flush" data-sec="cfg:enviaments">
        <div class="toolbar"><h2 style="flex:1">Dies d'entrega</h2><span class="muted small">Dies laborables (dilluns a divendres)</span></div>
        <div style="padding:12px 16px;display:grid;gap:12px">
          <p class="muted small">Es fan servir per dir al client la data estimada d'entrega a la fitxa del producte, al pagament i a la pàgina de seguiment. Són una estimació, no una garantia: ajusta-les a com triguen els teus enviaments de debò.</p>
          <label class="field" style="max-width:320px"><span>Dies per preparar la comanda al taller</span><input class="inline-input" type="number" min="0" max="10" step="1" data-f="config.shipping.prepDays" data-type="number"><small>0 si surt el mateix dia.</small></label>
          <div style="overflow-x:auto">
            <table class="list ship-table">
              <thead><tr><th>Zona</th><th>Trànsit: mínim</th><th>màxim</th></tr></thead>
              <tbody>${(draft.config.shipping.zones || []).map((z, i) => `
                <tr style="cursor:default">
                  <td style="font-weight:550;white-space:nowrap">${esc(z.name)}</td>
                  <td><input class="inline-input" data-f="config.shipping.zones.${i}.days.0" data-type="number" type="number" min="1" max="30" step="1" aria-label="${esc(z.name)}, dies mínims"></td>
                  <td><input class="inline-input" data-f="config.shipping.zones.${i}.days.1" data-type="number" type="number" min="1" max="30" step="1" aria-label="${esc(z.name)}, dies màxims"></td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
          <p class="muted small">L'enviament express sempre es calcula a 1 dia de trànsit.</p>
        </div>
      </section>
      <section class="card" data-sec="cfg:empresa">
        <h2>Dades de l'empresa</h2>
        <p class="muted small">Surten a l'Avís legal, la Política de privadesa i les Condicions de venda de la botiga. La llei obliga a mostrar el NIF i el domicili.</p>
        ${draft.config.company?.nif && draft.config.company?.address ? '' : '<div class="note">Falten el NIF o el domicili: ara a les pàgines legals hi surt «(pendent)».</div>'}
        <div class="row">
          <label class="field"><span>Nom i cognoms (o raó social)</span><input data-f="config.company.name" maxlength="120"></label>
          <label class="field"><span>NIF</span><input data-f="config.company.nif" maxlength="20" placeholder="B00000000"></label>
        </div>
        <label class="field"><span>Domicili fiscal</span><input data-f="config.company.address" maxlength="200" placeholder="Carrer, número, codi postal i població"></label>
        <label class="field"><span>Dades del Registre Mercantil</span><input data-f="config.company.registry" maxlength="200" placeholder="Inscrita al Registre Mercantil de Barcelona, tom …, foli …, full …"><small>Només per a societats. Si ets autònom, deixa-ho en blanc.</small></label>
        <div class="row">
          <label class="field"><span>Correu de contacte</span><input data-f="config.company.email" type="email" maxlength="120"></label>
          <label class="field"><span>Telèfon</span><input data-f="config.company.phone" maxlength="30"></label>
        </div>
      </section>
      <section class="card" data-sec="cfg:compte">
        <h2>Contrasenya del panell</h2>
        <form id="pw-form" class="col" autocomplete="off">
          <label class="field"><span>Contrasenya actual</span><input type="password" name="current" autocomplete="current-password" required></label>
          <div class="row">
            <label class="field"><span>Contrasenya nova</span><input type="password" name="next" autocomplete="new-password" minlength="10" required><small>Mínim 10 caràcters.</small></label>
            <label class="field"><span>Repeteix-la</span><input type="password" name="repeat" autocomplete="new-password" minlength="10" required></label>
          </div>
          <button class="btn" type="submit" style="justify-self:start">Canvia la contrasenya</button>
        </form>
      </section>
      <section class="card" data-sec="cfg:pagaments">
        <h2>Transferències</h2>
        <p class="muted small">Es mostren al client quan tria pagar per transferència.</p>
        <div class="row">
          <label class="field"><span>IBAN</span><input data-f="config.bank.iban" placeholder="ES00 0000 0000 0000 0000 0000" maxlength="40"></label>
          <label class="field"><span>Titular</span><input data-f="config.bank.holder" placeholder="Nom del titular del compte" maxlength="80"></label>
        </div>
      </section>
      <section class="card" data-sec="cfg:pagaments">
        <h2>Cancel·lacions</h2>
        <p class="muted small">El client pot cancel·lar ell mateix des de la pàgina de Seguiment, amb un botó, mentre la comanda no tingui etiqueta ni hagi sortit, i dins d'aquest termini després de pagar. Si ho fa, es reemborsa tot l'import a la targeta i et surt un avís al mòbil. Tu pots cancel·lar qualsevol comanda no enviada des de la fitxa de la comanda.</p>
        <label class="field" style="max-width:260px"><span>Termini per cancel·lar després de pagar</span><div class="prefix" data-suffix="hores"><input data-f="config.cancel.hours" data-type="number" type="number" min="1" max="720" step="1"></div><small>24 = un dia. Les comandes sense pagar sempre es poden cancel·lar.</small></label>
      </section>
      <section class="card" data-sec="cfg:pagaments">
        <h2>Impostos</h2>
        <label class="field" style="max-width:220px"><span>IVA</span><div class="prefix" data-suffix="%"><input data-f="config.vat" data-type="percent" type="number" min="0" max="50" step="0.5"></div><small>Els preus del catàleg ja l'inclouen.</small></label>
      </section>
      <div class="note" data-sec="cfg:connexions">Pendent de connectar: correus automàtics als clients i facturació (Verifactu).</div>
    </div>`;
  // Transportistes amb què treballes (Configuració > Enviaments). Els desactivats no surten mai al client.
  const carrierOn = (name) => !(draft.config.shipping.packlink.disabled || []).some((n) => n.toLowerCase() === String(name).toLowerCase());
  const carrierSwitch = (name) => `<label class="switch" title="${carrierOn(name) ? 'Hi treballes' : 'Desactivat'}"><input type="checkbox" data-carrier="${esc(name)}" ${carrierOn(name) ? 'checked' : ''} aria-label="Treballar amb ${esc(name)}"><i></i></label>`;
  function setCarrier(name, on) {
    const list = (draft.config.shipping.packlink.disabled || []).filter((n) => n.toLowerCase() !== String(name).toLowerCase());
    if (!on) list.push(String(name));
    draft.config.shipping.packlink.disabled = list;
    markDirty(); paintDisabled();
  }
  // Llista de transportistes amb un interruptor cadascun: els habituals de Packlink, més els que s'hagin
  // vist en consultar preus. En obrir la pàgina es consulta Packlink una vegada per completar-la.
  const KNOWN_CARRIERS = ['Correos', 'Correos Express', 'CTT Express', 'Dhl Parcel ES', 'KEAVO', 'Mondial Relay', 'SEUR', 'TNT', 'UPS', 'Zeleris'];
  const carrierLabel = (n) => (String(n).toLowerCase() === 'mondial relay' ? 'InPost (Mondial Relay)' : n);
  const carrierInfo = new Map(); // nom en minúscules -> { name, price, point } de l'última consulta
  let carrierAsked = false;
  function rememberCarriers(services) {
    const found = new Map();
    services.forEach((s) => {
      if (!s.carrier) return;
      const k = s.carrier.toLowerCase(); const old = found.get(k);
      found.set(k, { name: s.carrier, price: Math.min(old?.price ?? Infinity, s.client), point: !!(old?.point || s.parcelshop) });
    });
    found.forEach((v, k) => carrierInfo.set(k, v));
  }
  async function loadCarrierList() {
    if (carrierAsked || !BE.packlink) return;
    carrierAsked = true;
    try {
      const b = draft.config.shipping.packlink.box;
      const r = await BE.packlinkPrices({ country: 'Espanya', zip: '08001', kg: 5, l: b.l, w: b.w, h: b.h });
      rememberCarriers(r.services);
      paintDisabled();
    } catch { carrierAsked = false; /* la llista habitual continua disponible */ }
  }
  function paintDisabled() {
    // Els interruptors de la taula de preus segueixen aquesta llista.
    $$('#pl-result [data-carrier]').forEach((c) => { c.checked = carrierOn(c.dataset.carrier); });
    const box = $('#carrier-box'); if (!box) return;
    const pk = draft.config.shipping.packlink;
    const all = new Map();
    [...KNOWN_CARRIERS, ...(pk.seen || []), ...(pk.disabled || []), ...[...carrierInfo.values()].map((v) => v.name)]
      .forEach((n) => { if (!all.has(n.toLowerCase())) all.set(n.toLowerCase(), n); });
    const names = [...all.values()].sort((a, b) => carrierLabel(a).localeCompare(carrierLabel(b)));
    const detail = (n) => {
      const i = carrierInfo.get(n.toLowerCase());
      return i ? `<small class="muted"> · des de ${eur(i.price)}${i.point ? ' · amb recollida en punt' : ''}</small>` : '';
    };
    const off = names.filter((n) => !carrierOn(n)).length;
    box.innerHTML = `${pk.enabled ? '' : '<div class="note">La llista amb preu real està apagada (més avall, a «Transportistes amb preu real»): ara el client no veu cap transportista.</div>'}
      <p class="small"><b>${names.length - off}</b> activats · ${off} apagats</p>
      <div class="carrier-list">${names.map((n) => `<div class="carrier-row">${carrierSwitch(n)}<span>${esc(carrierLabel(n))}${detail(n)}</span><button type="button" class="link-btn" data-only="${esc(n)}">Només aquest</button></div>`).join('')}</div>
      <p style="margin:10px 0 0"><button type="button" class="btn btn-ghost btn-sm" data-all-on>Activa'ls tots</button></p>
      ${carrierInfo.size ? '<p class="muted small">Els preus que es veuen són d\'exemple (5 kg a Barcelona).</p>' : ''}`;
    $$('[data-carrier]', box).forEach((c) => c.addEventListener('change', () => setCarrier(c.dataset.carrier, c.checked)));
    $$('[data-only]', box).forEach((b) => b.addEventListener('click', () => {
      pk.disabled = names.filter((n) => n.toLowerCase() !== b.dataset.only.toLowerCase());
      markDirty(); paintDisabled();
    }));
    $('[data-all-on]', box).addEventListener('click', () => { pk.disabled = []; markDirty(); paintDisabled(); });
  }
  // Diu en una frase què veurà el client amb els interruptors i preus d'ara.
  function paintFlatStatus() {
    const box = $('#flat-status'); if (!box) return;
    const s = draft.config.shipping; const f = s.flat;
    const live = s.zones.filter((z) => z.enabled);
    const missing = live.filter((z) => !((f.standard && Number(z.flatStd) > 0) || (f.express && Number(z.flatExp) > 0)));
    const names = [f.standard && 'estàndard', f.express && 'ràpid'].filter(Boolean);
    const normal = s.packlink.enabled ? 'la llista de transportistes amb preu real' : 'les tarifes per pes';
    box.innerHTML = !names.length ? `<b>Apagat.</b> El client veu ${normal}.`
      : missing.length === live.length ? `<b>Falten els preus.</b> Escriu-los a la taula; mentrestant el client veu ${normal}.`
      : `<b>Activat:</b> el client veu l'enviament ${names.join(' i ')} amb el teu preu.${missing.length ? ` Sense preu a ${missing.map((z) => esc(z.name)).join(', ')}: allà veu ${normal}.` : ''}`;
    // Si l'estàndard i el ràpid surten amb la mateixa data, el ràpid no té sentit per al client.
    const same = f.standard && f.express && live.filter((z) => Number(z.flatStd) > 0 && Number(z.flatExp) > 0 && Number(z.days?.[1]) <= 1);
    if (same && same.length) box.innerHTML += `<br><b>Atenció:</b> a ${same.map((z) => esc(z.name)).join(', ')} l'estàndard i el ràpid mostren la mateixa data d'entrega. A «Dies d'entrega» (més avall) posa més dies a l'estàndard, per exemple de 2 a 3.`;
  }
  BINDS.configuracio = () => {
    bindFields($('#main'), draft);
    paintFlatStatus();
    $$('[data-f^="config.shipping."]').forEach((el) => {
      el.addEventListener('input', paintFlatStatus);
      el.addEventListener('change', () => { paintFlatStatus(); paintDisabled(); });
    });
    loadCarrierList();
    bindSecTabs($('#main'));
    paintPush();
    $('#free-from')?.addEventListener('input', (e) => {
      const v = Math.max(0, Number(e.target.value) || 0);
      (draft.config.shipping.zones || []).forEach((z) => { z.freeFrom = v; });
      markDirty();
    });
    paintDisabled();
    $('#pl-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target; const out = $('#pl-result'); const btn = $('button', f);
      const [l, w, h] = f.dims.value.split(/[x×*; ]+/).map(Number);
      btn.disabled = true; out.innerHTML = '<p class="muted">Consultant Packlink…</p>';
      try {
        const r = await BE.packlinkPrices({ country: f.country.value, zip: f.zip.value, kg: Number(f.kg.value), l, w, h });
        const m = r.margin;
        {
          // Recorda els transportistes que han sortit perquè quedin a la llista fixa.
          const pk = draft.config.shipping.packlink;
          const before = (pk.seen || []).length;
          pk.seen = [...new Set([...(pk.seen || []), ...r.services.map((s) => s.carrier).filter(Boolean)])];
          if (pk.seen.length !== before) markDirty();
        }
        rememberCarriers(r.services);
        paintDisabled();
        const rows = r.services.map((s, i) => `<tr style="cursor:default"><td>${carrierSwitch(s.carrier)}</td><td>${esc(s.carrier)}${i === 0 ? ' <span class="badge badge-ok">Més barat</span>' : ''}</td><td>${esc(s.name)}</td><td>${s.hours ? (s.hours < 48 ? `${s.hours} h` : `${Math.round(s.hours / 24)} dies`) : esc(s.time) || '—'}</td><td>${eur(s.total)}${s.base ? `<br><span class="muted small">${eur(s.base)} + IVA ${eur(s.tax)}</span>` : ''}</td><td><b>${eur(s.client)}</b></td></tr>`).join('');
        out.onchange = (ev) => { const c = ev.target.closest('[data-carrier]'); if (c) setCarrier(c.dataset.carrier, c.checked); };
        out.innerHTML = r.services.length ? `<div style="overflow-x:auto"><table class="list"><thead><tr><th>Hi treballo</th><th>Transportista</th><th>Servei</th><th>Trànsit</th><th>Cobra Packlink</th><th>Pagaria el client</th></tr></thead><tbody>${rows}</tbody></table></div>
          <p class="muted small">Paquet de ${r.parcel.kg} kg i ${r.parcel.length}×${r.parcel.width}×${r.parcel.height} cm. Marge actual: ${m.pct}% + ${eur(m.fixed)}${m.addVat ? ' i IVA afegit' : ''}. «Pagaria el client» és el que veuria al pagament. La botiga només ensenya els 6 més barats dels que tinguis activats. Els canvis dels interruptors s'apliquen en prémer «Desa» a la barra de sota.</p>` : '<p class="muted">Cap transportista disponible per a aquest destí i paquet.</p>';
      } catch (err) { out.innerHTML = ''; handle(err); }
      btn.disabled = false;
    });
    $('#install-btn')?.addEventListener('click', async () => {
      if (!installPrompt) return;
      installPrompt.prompt();
      await installPrompt.userChoice.catch(() => null);
      installPrompt = null;
      $('#install-btn')?.setAttribute('hidden', '');
    });
    $('#pw-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      if (f.next.value !== f.repeat.value) { toast('Les dues contrasenyes noves no coincideixen.', true); return; }
      try {
        await BE.changePassword(f.current.value, f.next.value);
        f.reset();
        toast('Contrasenya canviada.');
      } catch (err) { handle(err); }
    });
  };

  // ----- Avisos al mòbil (Web Push) -----
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const keyBytes = (b64) => {
    const t = b64.replace(/-/g, '+').replace(/_/g, '/');
    return Uint8Array.from(atob(t + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0));
  };
  function deviceName() {
    const ua = navigator.userAgent;
    const os = isIOS() ? 'iPhone' : /android/i.test(ua) ? 'Android' : /windows/i.test(ua) ? 'Windows' : /mac/i.test(ua) ? 'Mac' : 'Ordinador';
    const br = /edg\//i.test(ua) ? 'Edge' : /firefox/i.test(ua) ? 'Firefox' : /chrome|crios/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : '';
    return `${os}${br ? ` · ${br}` : ''}${isApp() ? ' (app)' : ''}`;
  }
  async function currentSub() {
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 4000))]);
    return reg ? reg.pushManager.getSubscription() : null;
  }

  async function paintPush() {
    const box = $('#push-box');
    if (!box) return;
    const say = (html) => { box.innerHTML = html; };
    if (!BE.push) return say('<p class="muted small">Els avisos funcionen amb la botiga a Supabase.</p>');
    if (!BE.pushReady) return say('<div class="note">Per activar-los cal executar <b>supabase/04-avisos.sql</b> i tornar a pujar la funció <b>botiga</b> (vegeu LLANCAMENT.md).</div>');
    if (!pushSupported()) {
      return say(isIOS() && !isApp()
        ? '<p class="small">Primer instal·la el panell a la pantalla d\'inici (a sota) i obre\'l des d\'allà. Després torna aquí per activar els avisos.</p>'
        : '<p class="muted small">Aquest navegador no permet avisos. Prova amb Chrome, Edge o Safari actualitzats.</p>');
    }
    if (Notification.permission === 'denied') {
      return say('<p class="small"><span class="badge badge-bad">Bloquejats</span> Has bloquejat els avisos per a aquesta web. Torna\'ls a permetre a la configuració del navegador (o de l\'app) i recarrega.</p>');
    }
    const sub = await currentSub().catch(() => null);
    if (sub) {
      say(`<p class="small"><span class="badge badge-ok">Activats en aquest dispositiu</span></p>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="push-test" type="button">Envia un avís de prova</button><button class="btn btn-ghost" id="push-off" type="button">Desactiva'ls aquí</button></div>`);
      $('#push-test').addEventListener('click', async (e) => {
        e.target.disabled = true;
        try {
          await BE.push.save(sub.toJSON(), deviceName()); // per si el servidor l'havia oblidat
          const r = await BE.push.test();
          toast(`Avís enviat a ${r.sent} de ${r.devices} dispositius.`);
        } catch (err) { handle(err); } finally { e.target.disabled = false; }
      });
      $('#push-off').addEventListener('click', async () => {
        await BE.push.remove(sub.endpoint);
        await sub.unsubscribe().catch(() => {});
        toast('Avisos desactivats en aquest dispositiu.');
        paintPush();
      });
      return;
    }
    say('<button class="btn" id="push-on" type="button">Activa els avisos en aquest dispositiu</button>');
    $('#push-on').addEventListener('click', async (e) => {
      e.target.disabled = true; e.target.textContent = 'Activant…';
      try {
        if (await Notification.requestPermission() !== 'granted') throw new Error('Cal permetre els avisos quan el navegador ho pregunta.');
        const key = await BE.push.key();
        const reg = await navigator.serviceWorker.ready;
        const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
        await BE.push.save(s.toJSON(), deviceName());
        toast('Avisos activats. Prova d\'enviar-ne un.');
      } catch (err) { handle(err); }
      paintPush();
    });
  }

  // ---------- Inici ----------
  const authHash = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (authHash.get('type') === 'recovery' && authHash.get('access_token')) {
    const tokens = { access_token: authHash.get('access_token'), refresh_token: authHash.get('refresh_token'), expires_in: authHash.get('expires_in') };
    history.replaceState(null, '', location.pathname); // treu el testimoni de l'adreça
    showNewPassword(tokens);
  } else if (authHash.get('error_description')) {
    history.replaceState(null, '', location.pathname);
    showLogin(/expired|invalid/i.test(authHash.get('error_code') + authHash.get('error_description')) ? 'L\'enllaç del correu ha caducat o ja s\'ha fet servir. Demana\'n un de nou.' : authHash.get('error_description'));
  } else if (BE.hasSession()) boot(); else showLogin();
})();
