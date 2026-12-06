/* Snowtrike · peces comunes a totes les pàgines: barra amb menú de botiga, cistella, peu, scroll suau. */
// Enllaç de "contrasenya oblidada" del panell que arriba a una pàgina pública: porta'l al panell.
if (/(^#|&)type=recovery(&|$)/.test(location.hash)) location.replace('admin.html' + location.hash);
window.ST = (function () {
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => [...c.querySelectorAll(s)];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const WA = '34654118402';
  const page = document.body.dataset.page || 'home';
  const tr = (s) => (window.I18N ? window.I18N.t(s) : s);
  const LOC = { ca: 'ca-ES', es: 'es-ES', en: 'en-GB', fr: 'fr-FR' };
  const money = (n) => new Intl.NumberFormat(LOC[(window.I18N && window.I18N.lang) || 'es'], { style: 'currency', currency: 'EUR', useGrouping: 'always', minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }).format(n);
  const prices = () => $$('[data-price]').forEach((el) => { el.textContent = money(+el.dataset.price); });
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* ---------- Banderes dels idiomes ---------- */
  let flagN = 0;
  const FLAG = {
    ca: () => '<rect width="27" height="18" fill="#fcdd09"/>' + [2, 6, 10, 14].map((y) => '<rect y="' + y + '" width="27" height="2" fill="#da121a"/>').join(''),
    es: () => '<rect width="27" height="18" fill="#c60b1e"/><rect y="4.5" width="27" height="9" fill="#ffc400"/>',
    fr: () => '<rect width="27" height="18" fill="#fff"/><rect width="9" height="18" fill="#002395"/><rect x="18" width="9" height="18" fill="#ed2939"/>',
    en: () => { const id = 'uk' + (++flagN); return '<clipPath id="' + id + '"><path d="M13.5 9h13.5v9zv9H0zH0V0zV0h13.5z"/></clipPath><rect width="27" height="18" fill="#012169"/><path d="M0 0l27 18M27 0L0 18" stroke="#fff" stroke-width="3.6"/><path d="M0 0l27 18M27 0L0 18" stroke="#c8102e" stroke-width="2.4" clip-path="url(#' + id + ')"/><path d="M13.5 0v18M0 9h27" stroke="#fff" stroke-width="6"/><path d="M13.5 0v18M0 9h27" stroke="#c8102e" stroke-width="3.6"/>'; },
  };
  const flag = (l) => '<svg class="flag" viewBox="0 0 27 18" preserveAspectRatio="none" aria-hidden="true">' + FLAG[l]() + '</svg>';

  /* ---------- Barra superior i menú ---------- */
  const shopCats = [
    { id: 'trikes', name: 'Snowtrikes', img: 'media/shop-bike.jpg', subs: ['Snowtrike', 'Personalitzada'] },
    { id: 'recanvis', name: 'Recanvis', img: 'media/part-fork.jpg', subs: ['Esquís', 'Suspensió', 'Cockpit'] },
    { id: 'lifestyle', name: 'Lifestyle', img: 'media/riders.jpg', subs: ['Dessuadores', 'Samarretes', 'Gorros i gorres', 'Adhesius'] },
    { id: 'experiencies', name: 'Experiències', img: 'media/model-ride.jpg', subs: ['Jornada de prova', 'Sortida amb riders', 'Targeta regal'] },
  ];
  const header = `
  <div class="topbar"><p><span class="topbar__long">Temporada 2026/27 · Paga en 3 mesos sense interessos · </span><a href="botiga.html#experiencies">Reserva una jornada de prova</a></p></div>
  <header class="nav" id="nav">
    <div class="nav__left">
      <button class="nav__burger" id="burger" aria-label="Obre el menú" aria-expanded="false"><i></i><i></i></button>
      <a href="index.html" class="nav__logo" aria-label="Snowtrike, inici">Snowtrike</a>
    </div>
    <nav class="nav__links" aria-label="Principal">
      <a href="index.html#models">La Snowtrike</a>
      <button class="nav__shop" id="shopBtn" aria-expanded="false" aria-controls="mega">Botiga <span aria-hidden="true">+</span></button>
      <a href="index.html#prova">Prova</a>
      <a href="historia.html" class="${page === 'story' ? 'is-current' : ''}">Història</a>
      <a href="b2b.html" class="${page === 'b2b' ? 'is-current' : ''}">B2B</a>
      <a href="b2b.html#contacte">Contacte</a>
    </nav>
    <div class="nav__right">
      <div class="langsel" id="langsel">
        <button class="langsel__btn" id="langBtn" aria-haspopup="true" aria-expanded="false" aria-label="Idioma"><span class="langsel__flag" id="langFlag"></span><span id="langCur">CA</span><svg viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.4"/></svg></button>
        <div class="langsel__menu" id="langMenu" hidden>
          <button data-lang="ca" aria-pressed="false">${flag('ca')}Català</button><button data-lang="es" aria-pressed="false">${flag('es')}Español</button><button data-lang="en" aria-pressed="false">${flag('en')}English</button><button data-lang="fr" aria-pressed="false">${flag('fr')}Français</button>
        </div>
      </div>
      <a class="nav__acc" href="compte.html" aria-label="El meu compte"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="7" r="3.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3.5 17.5c.8-3.4 3.4-5 6.5-5s5.7 1.6 6.5 5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg></a>
      <button class="nav__cart" id="cartOpen" aria-label="Obre la cistella"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 6.5h13l-1 10h-11z M7 6.5V5a3 3 0 0 1 6 0v1.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg><span class="nav__cart-t">Cistella</span><span class="cart-count" id="cartCount">0</span></button>
    </div>
    <div class="mega" id="mega" hidden>
      <div class="mega__grid">
        ${shopCats.map((c) => `
        <div class="mega__col">
          <a class="mega__tile" href="botiga.html#${c.id}"><img src="${c.img}" alt="" loading="lazy"><span>${c.name}</span></a>
          <ul>${c.subs.map((s) => `<li><a href="botiga.html#${c.id}">${s}</a></li>`).join('')}</ul>
        </div>`).join('')}
        <div class="mega__col mega__col--side">
          <p class="eyebrow">Per a professionals</p>
          <a class="mega__big" href="b2b.html#lloguer">Lloguer de Snowtrikes per a estacions</a>
          <a class="link" href="b2b.html">Àrea B2B</a>
        </div>
      </div>
    </div>
  </header>
  <div class="drawer" id="drawer" hidden>
    <nav>
      <a href="index.html#models">La Snowtrike</a>
      ${shopCats.map((c) => `<a href="botiga.html#${c.id}">${c.name}</a>`).join('')}
      <a href="index.html#prova">Prova</a>
      <a href="historia.html">Història</a>
      <a href="b2b.html">B2B</a>
      <a href="b2b.html#contacte">Contacte</a>
      <a href="compte.html">El meu compte</a>
    </nav>
    <div class="lang lang--drawer" role="group" aria-label="Idioma"><button data-lang="ca" aria-pressed="false">${flag('ca')}CA</button><button data-lang="es" aria-pressed="false">${flag('es')}ES</button><button data-lang="en" aria-pressed="false">${flag('en')}EN</button><button data-lang="fr" aria-pressed="false">${flag('fr')}FR</button></div>
  </div>
  <aside class="cart" id="cart" aria-hidden="true" aria-label="Cistella">
    <div class="cart__veil" data-close></div>
    <div class="cart__panel">
      <header class="cart__head"><h2>Cistella</h2><button class="cart__x" data-close aria-label="Tanca la cistella">Tanca</button></header>
      <ul class="cart__list" id="cartList"></ul>
      <p class="cart__empty">Encara no hi has afegit res.</p>
      <footer class="cart__foot">
        <p class="cart__total" id="cartTotal" hidden></p>
        <p class="cart__note">Pots pagar d'una vegada o en 3 mesos sense interessos.</p>
        <a class="pill pill--block" id="cartSend" href="comanda.html">Finalitza la comanda</a>
      </footer>
    </div>
  </aside>
  <div class="toast" id="toast" role="status" aria-live="polite"></div>`;

  const footer = `
  <footer class="foot">
    <div class="foot__cols">
      <div class="foot__brand">
        <p class="foot__logo">Snowtrike</p>
        <p>La Snowtrike de descens per a la neu.<br>Winter riders since 2010.</p>
        <p class="foot__tag" translate="no"><a href="https://www.instagram.com/explore/tags/theridersneverstop/" target="_blank" rel="noopener">#theridersneverstop</a></p>
      </div>
      <div><h3>Botiga</h3><ul>${shopCats.map((c) => `<li><a href="botiga.html#${c.id}">${c.name}</a></li>`).join('')}</ul></div>
      <div><h3>Snowtrike</h3><ul><li><a href="index.html#models">La Snowtrike</a></li><li><a href="historia.html">Història</a></li><li><a href="index.html#feta">Fitxa tècnica</a></li><li><a href="index.html#spots">Spots</a></li><li><a href="index.html#galeria">Galeria</a></li></ul></div>
      <div><h3>Professionals</h3><ul><li><a href="b2b.html">Àrea B2B</a></li><li><a href="b2b.html#lloguer">Lloguer a estacions</a></li><li><a href="b2b.html#perfils">Botigues i distribuïdors</a></li></ul></div>
      <div><h3>Contacte</h3><ul><li><a href="https://wa.me/${WA}" target="_blank" rel="noopener">WhatsApp</a></li><li><a href="https://www.instagram.com/snowtrike/" target="_blank" rel="noopener">Instagram</a></li><li><a href="b2b.html#contacte">Formulari</a></li><li><a href="seguiment.html">Segueix la comanda</a></li></ul></div>
    </div>
    <p class="foot__word" aria-hidden="true">Snowtrike</p>
    <div class="foot__row">
      <p>Sant Salvador de Guardiola, Barcelona · Winter riders since 2010 · <span translate="no">#theridersneverstop</span></p>
      <p>© ${new Date().getFullYear()} Snowtrike SL. <span>Tots els drets reservats.</span></p>
      <p class="foot__legal"><a href="legal.html#avis-legal">Avís legal</a> · <a href="legal.html#privacitat">Privacitat</a> · <a href="legal.html#cookies">Cookies</a> · <a href="legal.html#condicions">Condicions de venda</a></p>
    </div>
  </footer>`;

  document.body.insertAdjacentHTML('afterbegin', header);
  document.body.insertAdjacentHTML('beforeend', footer);

  /* ---------- Scroll suau ---------- */
  gsap.registerPlugin(ScrollTrigger);
  let lenis = null;
  if (!reduce && window.Lenis) {
    lenis = new Lenis({ duration: 1.15, easing: (t) => 1 - Math.pow(1 - t, 4) });
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add((t) => lenis.raf(t * 1000));
    gsap.ticker.lagSmoothing(0);
  }
  function goTo(t) { lenis ? lenis.scrollTo(t, { duration: 1.5, offset: -90 }) : t.scrollIntoView({ behavior: 'smooth' }); }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]'); if (!a) return;
    const url = new URL(a.href, location.href);
    if (url.pathname === location.pathname && url.hash) {
      const t = document.getElementById(url.hash.slice(1));
      closeMenus();
      if (t && !t.matches('[data-tab-anchor]')) { e.preventDefault(); goTo(t); history.replaceState(null, '', url.hash); }
    }
  });

  /* ---------- Barra: fons en baixar, s'amaga baixant ---------- */
  const nav = $('#nav'); let last = 0;
  /* A les pàgines amb barra d'apartats (botiga) el menú no s'amaga: la barra queda enganxada just a sota. */
  const keepNav = !!document.querySelector('.tabs');
  const setNavH = () => document.documentElement.style.setProperty('--nav-h', nav.offsetHeight + 'px');
  setNavH(); addEventListener('resize', setNavH);
  const onScroll = (y) => {
    document.body.classList.toggle('is-scrolled', y > 40);
    if (!nav.classList.contains('is-open') && !keepNav) nav.classList.toggle('is-hidden', y > last && y > 400);
    last = y;
  };
  if (lenis) lenis.on('scroll', ({ scroll }) => onScroll(scroll)); else addEventListener('scroll', () => onScroll(scrollY));

  /* ---------- Menú de botiga ---------- */
  const mega = $('#mega'), shopBtn = $('#shopBtn'), burger = $('#burger'), drawer = $('#drawer');
  let megaT;
  function openMega(on) {
    clearTimeout(megaT);
    mega.hidden = false;
    requestAnimationFrame(() => { nav.classList.toggle('is-open', on); });
    shopBtn.setAttribute('aria-expanded', on);
    if (!on) megaT = setTimeout(() => { if (!nav.classList.contains('is-open')) mega.hidden = true; }, 400);
  }
  function closeMenus() { openMega(false); openDrawer(false); }
  shopBtn.addEventListener('click', () => openMega(!nav.classList.contains('is-open')));
  if (matchMedia('(hover: hover)').matches) {
    shopBtn.addEventListener('mouseenter', () => openMega(true));
    nav.addEventListener('mouseleave', () => openMega(false));
  }
  function openDrawer(on) {
    drawer.hidden = !on; document.body.classList.toggle('drawer-open', on);
    burger.setAttribute('aria-expanded', on);
    if (lenis) on ? lenis.stop() : lenis.start();
  }
  burger.addEventListener('click', () => openDrawer(drawer.hidden));
  $$('a', drawer).forEach((a) => a.addEventListener('click', () => openDrawer(false)));

  /* ---------- Selector d'idioma ---------- */
  const langBtn = $('#langBtn'), langMenu = $('#langMenu'), langCur = $('#langCur');
  const openLang = (on) => { langMenu.hidden = !on; langBtn.setAttribute('aria-expanded', on); };
  const langFlag = $('#langFlag');
  const showLang = (l) => { l = l || 'es'; langCur.textContent = l.toUpperCase(); langFlag.innerHTML = flag(l); };
  langBtn.addEventListener('click', (e) => { e.stopPropagation(); openLang(langMenu.hidden); });
  langMenu.addEventListener('click', (e) => { if (e.target.closest('[data-lang]')) openLang(false); });
  document.addEventListener('click', (e) => { if (!e.target.closest('#langsel')) openLang(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') openLang(false); });
  document.addEventListener('langchange', (e) => showLang(e.detail));
  showLang(window.I18N && window.I18N.lang);

  /* ---------- Vídeos de fons ----------
     Només a pantalles grans i sense "reduir moviment"; al mòbil es queda la foto (poster).
     Es carreguen quan entren a la pantalla i es pausen quan en surten. */
  const vids = $$('video[data-bg]');
  const conn = navigator.connection || {};
  if (vids.length && !reduce && !conn.saveData && matchMedia('(min-width: 861px)').matches) {
    const io = new IntersectionObserver((es) => es.forEach(({ target: v, isIntersecting: on }) => {
      if (on) { if (!v.src) v.src = v.dataset.src; v.play().catch(() => {}); } else v.pause();
    }), { rootMargin: '200px 0px' });
    vids.forEach((v) => io.observe(v));
  }

  /* ---------- Cistella ---------- */
  const KEY = 'snowtrike-cart';
  let cart = [];
  try { cart = (JSON.parse(localStorage.getItem(KEY)) || []).filter((x) => x.sku); } catch (e) { cart = []; }
  const cartEl = $('#cart'), list = $('#cartList'), count = $('#cartCount'), send = $('#cartSend'), toast = $('#toast');
  let toastT;
  function say(msg) { toast.textContent = msg; toast.classList.add('is-on'); clearTimeout(toastT); toastT = setTimeout(() => toast.classList.remove('is-on'), 2200); }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(cart)); } catch (e) {} render(); }
  function add(item, qty = 1) {
    const id = item.name + '|' + (item.variant || '') + '|' + (item.plan || '');
    const found = cart.find((x) => x.id === id);
    if (found) found.qty += qty; else cart.push({ id, ...item, qty });
    save();
    say(item.name + ' afegit a la cistella');
    count.animate([{ transform: 'scale(1.5)' }, { transform: 'scale(1)' }], { duration: 400, easing: 'ease-out' });
  }
  function render() {
    count.textContent = cart.reduce((n, x) => n + x.qty, 0);
    list.innerHTML = cart.map((x, k) => `
      <li class="cart__item">
        <div class="cart__thumb">${x.img ? `<img src="${esc(x.img)}" alt="">` : ''}</div>
        <div><h3>${esc(x.name)}</h3><p>${x.variant ? `<span>${esc(x.variant)}</span> · ` : ''}${x.price ? `<span>${money(x.price * x.qty)}</span>` : '<span>Preu a consultar</span>'}</p>${x.plan ? `<p class="cart__plan"><span>${esc(x.plan)}</span> · <span>${money(Math.round(x.price * x.qty / 3 * 100) / 100)}</span><span>/mes</span></p>` : ''}</div>
        <div class="qty"><button type="button" data-k="${k}" data-d="-1" aria-label="Menys">–</button><output>${x.qty}</output><button type="button" data-k="${k}" data-d="1" aria-label="Més">+</button></div>
      </li>`).join('');
    const priced = cart.filter((x) => x.price), total = priced.reduce((n, x) => n + x.price * x.qty, 0);
    const tot = $('#cartTotal'); tot.hidden = !priced.length;
    tot.innerHTML = `<span>Total</span><strong>${money(total)}</strong>` + (priced.length < cart.length ? '<small>+ productes amb preu a consultar</small>' : '');
    send.setAttribute('aria-disabled', cart.length ? 'false' : 'true');
  }
  list.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k]'); if (!b) return;
    const it = cart[+b.dataset.k]; it.qty += +b.dataset.d;
    if (it.qty < 1) cart.splice(+b.dataset.k, 1);
    save();
  });
  function openCart(on) {
    cartEl.classList.toggle('is-open', on);
    cartEl.setAttribute('aria-hidden', !on);
    if (lenis) on ? lenis.stop() : lenis.start();
  }
  $('#cartOpen').addEventListener('click', () => { closeMenus(); openCart(true); });
  $$('[data-close]', cartEl).forEach((b) => b.addEventListener('click', () => openCart(false)));
  addEventListener('keydown', (e) => { if (e.key === 'Escape') { openCart(false); closeMenus(); } });
  render();
  document.addEventListener('langchange', () => { render(); prices(); });
  prices();

  /* ---------- Aparicions genèriques ---------- */
  function reveal(sel) {
    $$(sel).forEach((el) => gsap.from(el, { opacity: 0, y: 40, duration: 1.2, ease: 'power3.out', scrollTrigger: { trigger: el, start: 'top 92%' } }));
  }
  gsap.from('.nav > *:not(.mega)', { opacity: 0, y: -10, duration: 1, stagger: 0.06, ease: 'power3.out', delay: 0.3 });

  return { $, $$, reduce, lenis, add, openCart, say, reveal, goTo, WA, esc, money };
})();
