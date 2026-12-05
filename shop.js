/* Snowtrike · botiga */
{
  const { $, $$, add, openCart, reveal, goTo, esc, money } = window.ST;

  /* Il·lustracions de la roba (mentre no hi hagi fotos de producte) */
  const L = '#d4f21c';
  const logo = (x, y, r, c = L) => `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${c}" stroke-width="${r / 5}"/>`;
  const word = (x, y, s, c = L, txt = 'SNOWTRIKE') => `<text x="${x}" y="${y}" fill="${c}" font-family="Michroma, sans-serif" font-size="${s}" text-anchor="middle" letter-spacing="${s * 0.12}">${txt}</text>`;
  const art = {
    hoodie: `<path d="M118 128 Q200 92 282 128 L334 166 L362 300 L322 312 L300 222 L302 342 L98 342 L100 222 L78 312 L38 300 L66 166 Z" fill="#141414" stroke="#2a2a2a" stroke-width="2"/>
      <path d="M156 126 Q200 64 244 126 Q200 150 156 126Z" fill="#0c0c0c" stroke="#2a2a2a" stroke-width="2"/>
      <path d="M186 140 L184 196 M214 140 L216 196" stroke="#3a3a3a" stroke-width="2"/>
      <rect x="140" y="268" width="120" height="48" rx="10" fill="none" stroke="#2a2a2a" stroke-width="2"/>
      ${logo(200, 214, 13)}${word(200, 250, 9, '#e9e9e6', 'WINTER RIDERS')}`,
    tee: `<path d="M126 108 L170 92 Q200 116 230 92 L274 108 L338 150 L312 204 L280 188 L280 338 L120 338 L120 188 L88 204 L62 150 Z" fill="#e9e9e6" stroke="#cfcfca" stroke-width="2"/>
      <path d="M170 92 Q200 124 230 92" fill="none" stroke="#bdbdb7" stroke-width="3"/>
      ${logo(200, 186, 18, '#111')}${word(200, 230, 11, '#111')}`,
    beanie: `<path d="M118 258 Q116 128 200 120 Q284 128 282 258Z" fill="${L}"/>
      ${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<path d="M${142 + i * 17} 252 Q${146 + i * 15} 170 200 124" stroke="#b9d40f" stroke-width="2" fill="none"/>`).join('')}
      <rect x="108" y="238" width="184" height="66" rx="12" fill="#c4e10f"/>
      ${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => `<path d="M${124 + i * 15.5} 246 V296" stroke="#b0ca0c" stroke-width="2"/>`).join('')}
      <rect x="168" y="258" width="64" height="26" rx="3" fill="#111"/>${word(200, 275, 6.5, L)}
      <circle cx="200" cy="106" r="22" fill="#c4e10f"/>`,
    cap: `<path d="M108 240 Q112 140 200 134 Q288 140 292 240Z" fill="#141414" stroke="#2a2a2a" stroke-width="2"/>
      <path d="M200 134 V240 M150 146 Q160 200 156 240 M250 146 Q240 200 244 240" stroke="#262626" stroke-width="2" fill="none"/>
      <circle cx="200" cy="136" r="6" fill="#262626"/>
      <path d="M100 240 Q200 226 330 246 Q344 272 300 272 Q200 256 102 264Z" fill="#0d0d0d" stroke="#2a2a2a" stroke-width="2"/>
      ${logo(200, 190, 15)}`,
    stickers: `<g transform="rotate(-8 200 200)"><rect x="70" y="120" width="200" height="64" rx="32" fill="#111" stroke="#2a2a2a" stroke-width="2"/>${word(170, 158, 13)}</g>
      <g transform="rotate(10 260 250)"><circle cx="270" cy="250" r="58" fill="${L}"/>${logo(270, 250, 30, '#111')}</g>
      <g transform="rotate(-4 150 270)"><rect x="80" y="236" width="140" height="70" rx="10" fill="#e9e9e6"/>${word(150, 268, 9, '#111', 'WINTER RIDERS')}${word(150, 288, 7, '#111', 'SINCE 2010')}</g>`,
    gift: `<rect x="60" y="116" width="280" height="172" rx="14" fill="#0d0d0d" stroke="#2c2c2c" stroke-width="2"/>
      <circle cx="300" cy="150" r="90" fill="${L}" opacity=".08"/>${logo(104, 158, 16)}
      ${word(200, 222, 15, '#e9e9e6', 'TARGETA REGAL')}${word(200, 250, 8, '#8a8a8a', 'SNOWTRIKE · WINTER RIDERS')}`,
  };
  const svg = (k, bg = '#101010') => `<svg viewBox="0 0 400 400" role="img" aria-hidden="true"><rect width="400" height="400" fill="${bg}"/>${art[k]}</svg>`;

  /* Catàleg (preus pendents de la marca) */
  const SIZES = ['S', 'M', 'L', 'XL'];
  const P = [
    { id: 'snowtrike', cat: 'trikes', sub: 'Snowtrike', name: 'Snowtrike', price: 3199, plan3: true, img: 'media/shop-bike.jpg', imgs: ['media/shop-bike.jpg', 'media/model-main.jpg', 'media/studio.jpg'], desc: 'Groc llima. Quadre d\'alumini fet a Catalunya i forquilla Marzocchi Dirt Jumper.', buy: 'std' },
    { id: 'snowtrike-custom', cat: 'trikes', sub: 'Personalitzada', name: 'Snowtrike personalitzada', price: 3647, plan3: true, img: 'media/model-special.jpg', imgs: ['media/model-special.jpg'], tag: 'A mida', desc: 'Tria els colors del quadre, dels esquís i dels punys, i posa-hi el teu nom o número.', buy: 'custom' },
    { id: 'skis-joc', cat: 'recanvis', sub: 'Esquís', name: 'Joc de 3 esquís', img: 'media/part-skis.jpg', desc: 'El joc complet d\'esquís originals: dos de darrere i un de davant.' },
    { id: 'ski', cat: 'recanvis', sub: 'Esquís', name: 'Esquí de recanvi', img: 'media/part-ski.jpg', desc: 'Un esquí original per substituir el que s\'hagi fet malbé.' },
    { id: 'forquilla', cat: 'recanvis', sub: 'Suspensió', name: 'Forquilla Marzocchi Dirt Jumper', img: 'media/part-fork.jpg', desc: 'La mateixa forquilla que porta la Snowtrike de sèrie.' },
    { id: 'cockpit', cat: 'recanvis', sub: 'Cockpit', name: 'Cockpit FSA + Pirate', img: 'media/part-cockpit.jpg', desc: 'Manillar i potència del muntatge original.' },
    { id: 'dessuadora', cat: 'lifestyle', sub: 'Dessuadores', name: 'Dessuadora Winter Riders', art: 'hoodie', tag: 'Nou', sizes: SIZES, desc: 'Dessuadora negra amb caputxa, logotip en groc llima a l\'esquena i al pit.' },
    { id: 'samarreta', cat: 'lifestyle', sub: 'Samarretes', name: 'Samarreta Snowtrike', art: 'tee', bg: '#1a1a1a', sizes: SIZES, desc: 'Samarreta blanca de cotó amb el logotip al pit.' },
    { id: 'gorro', cat: 'lifestyle', sub: 'Gorros i gorres', name: 'Gorro Snowtrike', art: 'beanie', tag: 'Nou', desc: 'Gorro de punt groc llima amb etiqueta teixida. Talla única.' },
    { id: 'gorra', cat: 'lifestyle', sub: 'Gorros i gorres', name: 'Gorra Snowtrike', art: 'cap', desc: 'Gorra negra de sis panells amb el cercle de la marca. Talla ajustable.' },
    { id: 'adhesius', cat: 'lifestyle', sub: 'Adhesius', name: 'Pack d\'adhesius', art: 'stickers', desc: 'Adhesius per al casc, la furgo i la taula.' },
    { id: 'jornada-prova', cat: 'experiencies', sub: 'Jornada de prova', name: 'Jornada de prova', img: 'media/model-ride.jpg', desc: 'Prova la Snowtrike a pista amb un rider de l\'equip. Et diem estacions i dates disponibles.' },
    { id: 'sortida-riders', cat: 'experiencies', sub: 'Sortida amb riders', name: 'Sortida amb riders', img: 'media/gallery-1.jpg', desc: 'Un dia de neu amb l\'equip Snowtrike: pista, snowpark i trucs.' },
    { id: 'targeta-regal', cat: 'experiencies', sub: 'Targeta regal', name: 'Targeta regal', art: 'gift', desc: 'Regala una jornada de prova o una peça de la botiga.' },
  ];
  const CATS = { tot: 'Tot', trikes: 'Snowtrikes', recanvis: 'Recanvis', lifestyle: 'Lifestyle', experiencies: 'Experiències' };
  /* Preu: primer els 3 terminis al 0% (si el producte ho permet al panell), després el total */
  const third = (n) => Math.round(n / 3 * 100) / 100;
  const priceHTML = (p) => !p.price || p.quote ? 'Preu a consultar'
    : p.plan3 ? `<span class="p-total" data-price="${p.price}">${money(p.price)}</span> <span class="p-month"><span>o</span> <span data-price="${third(p.price)}">${money(third(p.price))}</span><span>/mes en 3 mesos</span></span>`
    : `<span data-price="${p.price}">${money(p.price)}</span>`;
  /* Textos del panell: el català, o la traducció que s'hi hagi escrit */
  const tr = (p, f) => { const l = window.I18N && window.I18N.lang; return (l && l !== 'ca' && p.i18n && p.i18n[l] && p.i18n[l][f]) || p[f]; };
  const media = (p) => p.img ? `<img src="${p.img}" alt="${esc(p.name)}" loading="lazy">` : p.art === 'custom' ? window.trikeSVG({ frame: '#ff6a13', skis: '#f2f2ee', grips: '#141414' }) : svg(p.art, p.bg);

  const grid = $('#grid');
  const renderGrid = () => { grid.innerHTML = P.map((p, i) => `
    <article class="product" data-cat="${p.cat}" data-sub="${esc(p.sub)}">
      <button class="product__open" data-i="${i}" aria-label="Veure ${esc(p.name)}">
        <figure class="product__media">${media(p)}${p.tag ? `<span class="badge">${p.tag}</span>` : ''}</figure>
        <span class="product__body"><span class="part__cat">${CATS[p.cat]} · ${esc(p.sub)}</span><span class="product__name">${esc(tr(p, 'name'))}</span><span class="part__price">${priceHTML(p)}</span></span>
      </button>
      <button class="part__add" data-add="${i}" aria-label="Afegeix ${esc(p.name)} a la cistella">+</button>
    </article>`).join(''); };
  renderGrid();

  /* Pestanyes i subcategories */
  const subs = $('#subs');
  let current = 'tot', sub = null;
  function apply() {
    $$('[data-tab]').forEach((a) => a.classList.toggle('is-active', a.dataset.tab === current));
    $$('[data-group="trikes"]').forEach((s) => (s.hidden = !(current === 'tot' || current === 'trikes')));
    const list = [...new Set(P.filter((p) => current === 'tot' || p.cat === current).map((p) => p.sub))];
    subs.innerHTML = current === 'tot' ? '' : ['Tots', ...list].map((s) => `<button class="filter ${((sub || 'Tots') === s) ? 'is-active' : ''}" data-sub="${esc(s)}">${esc(s)}</button>`).join('');
    let n = 0;
    $$('.product').forEach((el) => {
      const ok = (current === 'tot' || el.dataset.cat === current) && (!sub || el.dataset.sub === sub);
      el.hidden = !ok; if (ok) n++;
    });
    $('#catTitle').textContent = current === 'tot' ? 'Tot el catàleg' : CATS[current];
    $('#catCount').textContent = n + (n === 1 ? ' producte' : ' productes');
    $('#crumb').textContent = current === 'tot' ? 'Botiga' : 'Botiga / ' + CATS[current];
    gsap.fromTo('.product:not([hidden])', { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.7, stagger: 0.04, ease: 'power3.out' });
    ScrollTrigger.refresh();
  }
  subs.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sub]'); if (!b) return;
    sub = b.dataset.sub === 'Tots' ? null : b.dataset.sub; apply();
  });
  function fromHash(scroll) {
    const h = location.hash.slice(1);
    current = CATS[h] ? h : 'tot'; sub = null; apply();
    if (scroll && CATS[h]) goTo($('#tabs'));
  }
  addEventListener('hashchange', () => fromHash(true));
  fromHash(false);
  if (CATS[location.hash.slice(1)] && location.hash !== '#tot') setTimeout(() => goTo($('#tabs')), 500);

  /* Fitxa de la Snowtrike */
  const buyImg = $('#buyImg'), qtyOut = $('#buyQty'), thumbBox = $('.buy__thumbs');
  let preview = false; // personalitzada: vista orientativa amb els colors triats
  const thumbs = () => $$('.buy__thumbs button');
  function show(src) {
    preview = src === 'preview';
    $('#buyCustom').hidden = !preview; $('#buyNote').hidden = !preview; buyImg.hidden = preview;
    thumbs().forEach((t) => t.classList.toggle('is-active', t.dataset.src === src));
    if (preview || buyImg.getAttribute('src') === src) return;
    buyImg.classList.add('is-fading');
    setTimeout(() => { buyImg.src = src; buyImg.onload = () => buyImg.classList.remove('is-fading'); }, 250);
  }
  let shownModel = null;
  function gallery(model) {
    if (shownModel === model) return; shownModel = model;
    const p = P.find((x) => x.buy === model), imgs = (p && p.imgs && p.imgs.length ? p.imgs : [p && p.img]).filter(Boolean);
    thumbBox.innerHTML = imgs.map((src) => `<button data-src="${esc(src)}" aria-label="${esc(tr(p, 'name'))}"><img src="${esc(src)}" alt="" loading="lazy"></button>`).join('')
      + (model === 'custom' ? '<button data-src="preview" class="buy__thumb-preview"><span>Els teus colors</span></button>' : '');
    thumbBox.hidden = thumbBox.children.length < 2;
    show(imgs[0] || 'preview');
  }
  /* Model: estàndard o personalitzat (preus provisionals) */
  let BASE = 3199, CUSTOM = 3647, TEXT = 0; // per defecte; manen els del panell
  const val = (n) => $(`input[name="${n}"]:checked`);
  const cfg = () => ({ frame: val('frame').dataset.c, skis: val('skis').dataset.c, grips: val('grips').dataset.c, text: $('#cText').value.trim().toUpperCase() });
  const isCustom = () => val('model').value === 'custom';
  const unitPrice = () => (isCustom() ? CUSTOM + ($('#cText').value.trim() ? TEXT : 0) : BASE);
  function setPrice(el, n) { el.dataset.price = n; el.textContent = money(n); }
  function update() {
    const custom = isCustom(), p = unitPrice(), third = Math.round(p / 3 * 100) / 100;
    $('#custom').hidden = !custom;
    gallery(custom ? 'custom' : 'std');
    if (custom) $('#buyCustom').innerHTML = window.trikeSVG(cfg());
    const bp = P.find((x) => x.buy === (custom ? 'custom' : 'std'));
    $('.buy__name').textContent = tr(bp, 'name');
    const d = tr(bp, 'long') || tr(P[0], 'long'); if (d) $('.buy__desc').textContent = d;
    setPrice($('[data-unit]'), p); setPrice($('[data-third]'), third);
    setPrice($('input[name="plan"][value="Pagament únic"]').closest('.plan').querySelector('.plan__p'), p);
    setPrice($('input[name="plan"][value="3 mesos sense interessos"]').closest('.plan').querySelector('[data-price]'), third);
  }
  function pick(model) { const r = $(`input[name="model"][value="${model}"]`); if (r) { r.checked = true; update(); } }
  thumbBox.addEventListener('click', (e) => { const t = e.target.closest('[data-src]'); if (t) show(t.dataset.src); });
  $('.buy__info').addEventListener('change', (e) => {
    if (['frame', 'skis', 'grips'].includes(e.target.name)) { update(); show('preview'); }
    else if (e.target.name === 'model') update();
  });
  $('#cText').addEventListener('input', () => { update(); show('preview'); });
  $$('.buy .qty button').forEach((b) => b.addEventListener('click', () => { qtyOut.textContent = Math.max(1, +qtyOut.textContent + +b.dataset.q); }));
  $('#buyAdd').addEventListener('click', () => {
    const plan = val('plan').value, c = cfg();
    const item = isCustom()
      ? { sku: 'snowtrike-custom', opts: { frame: val('frame').value, skis: val('skis').value, grips: val('grips').value, text: c.text }, name: 'Snowtrike personalitzada', variant: ['Quadre ' + val('frame').value.toLowerCase(), 'Esquís ' + val('skis').value.toLowerCase(), 'Punys ' + val('grips').value.toLowerCase()].concat(c.text ? ['«' + c.text + '»'] : []).join(' · '),
          img: 'data:image/svg+xml,' + encodeURIComponent(window.trikeSVG(c)), custom: c }
      : { sku: 'snowtrike', name: 'Snowtrike', variant: 'Groc llima', img: 'media/shop-bike.jpg' };
    add({ ...item, price: unitPrice(), plan: plan === 'Pagament únic' ? '' : plan }, +qtyOut.textContent);
    openCart(true);
  });
  document.addEventListener('langchange', () => { renderGrid(); apply(); update(); });
  if (new URLSearchParams(location.search).get('model') === 'custom') { pick('custom'); setTimeout(() => goTo($('.buy')), 500); }
  update();

  /* Preus del catàleg que s'edita al panell. Sense servidor (demo), es queden els de la pàgina. */
  (async () => {
    const B = window.SNOWTRIKE_BACKEND || { type: 'local' };
    try {
      const list = B.type === 'supabase'
        ? (await (await fetch(B.url + '/rest/v1/products?select=data&status=eq.active', { headers: { apikey: B.key } })).json()).map((r) => r.data)
        : (await (await fetch('/api/catalog')).json()).products;
      const get = (id) => list.find((p) => p.id === id);
      const std = get('snowtrike'), custom = get('snowtrike-custom');
      if (std) BASE = std.price;
      if (custom) { CUSTOM = custom.price; if (custom.options) TEXT = custom.options.textExtra || 0; }
      P.forEach((p) => {
        const live = get(p.id);
        if (!live) return;
        p.name = live.name || p.name;
        p.desc = live.short || p.desc;
        p.long = (live.description || []).join('\n\n') || p.long;
        if (live.images && live.images.length) { p.img = live.images[0]; p.imgs = live.images; }
        p.price = live.quote ? 0 : live.price; p.quote = !!live.quote; p.plan3 = !!live.plan3;
        if (live.badge !== undefined) p.tag = live.badge;
        p.i18n = live.i18n || {};
      });
      renderGrid(); apply(); shownModel = null;
      setPrice($('input[name="model"][value="std"]').closest('.plan').querySelector('[data-price]'), BASE);
      setPrice($('input[name="model"][value="custom"]').closest('.plan').querySelector('[data-price]'), CUSTOM);
      update();
    } catch (e) { /* demo sense servidor */ }
  })();

  /* Vista ràpida */
  const qv = $('#qv'); let qi = 0, size = null;
  function openQV(i) {
    const p = P[i]; qi = i; size = null;
    if (p.buy) { pick(p.buy); if (current !== 'tot' && current !== 'trikes') location.hash = 'trikes'; goTo($('.buy')); return; }
    $('#qvMedia').innerHTML = media(p);
    $('#qvCat').textContent = CATS[p.cat] + ' · ' + p.sub;
    $('#qvName').textContent = tr(p, 'name');
    $('#qvDesc').textContent = tr(p, 'desc');
    $('#qvSizes').hidden = !p.sizes;
    $('#qvSizeList').innerHTML = (p.sizes || []).map((s) => `<button type="button" class="size" data-size="${s}">${s}</button>`).join('');
    $('#qvAdd').textContent = p.sizes ? 'Tria una talla' : 'Afegeix a la cistella';
    $('#qvAdd').disabled = !!p.sizes;
    qv.hidden = false; requestAnimationFrame(() => qv.classList.add('is-open'));
    if (window.ST.lenis) window.ST.lenis.stop();
    $('.qv__x').focus();
  }
  function closeQV() { qv.classList.remove('is-open'); setTimeout(() => (qv.hidden = true), 350); if (window.ST.lenis) window.ST.lenis.start(); }
  $('#qvSizeList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-size]'); if (!b) return;
    size = b.dataset.size;
    $$('.size').forEach((x) => x.classList.toggle('is-active', x === b));
    $('#qvAdd').disabled = false; $('#qvAdd').textContent = 'Afegeix a la cistella';
  });
  $('#qvAdd').addEventListener('click', () => {
    const p = P[qi];
    add({ sku: p.id, opts: size ? { size } : {}, name: p.name, variant: size ? 'Talla ' + size : '', img: p.img || '' });
    closeQV();
  });
  $$('[data-qv-close]').forEach((b) => b.addEventListener('click', closeQV));
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !qv.hidden) closeQV(); });

  grid.addEventListener('click', (e) => {
    const o = e.target.closest('[data-i]'); if (o) return openQV(+o.dataset.i);
    const a = e.target.closest('[data-add]'); if (!a) return;
    const p = P[+a.dataset.add];
    if (p.sizes || p.buy) return openQV(+a.dataset.add);
    add({ sku: p.id, name: p.name, img: p.img || '' });
  });

  gsap.from('.phero__content > *', { opacity: 0, y: 24, duration: 1.2, stagger: 0.08, ease: 'expo.out', delay: 0.1 });
  reveal('.buy__gallery, .buy__info, .b2bband > *');
}
