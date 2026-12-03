/* Snowtrike · client de l'API de la botiga (comptes, comandes, factures).
   Les dades es desen al servidor (server/), no al navegador. */
window.ACC = (function () {
  const { $, $$, esc, money } = window.ST;

  async function api(url, method = 'GET', body) {
    if (window.SHOP_API) return window.SHOP_API(url, method, body); // Supabase (js/shop-supabase.js)
    const r = await fetch(url, {
      method, credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const isJson = (r.headers.get('content-type') || '').includes('application/json');
    // Sense servidor (p. ex. GitHub Pages) la web es veu, però els comptes i les comandes no funcionen.
    if (!isJson) { const err = new Error('Aquesta és una versió de demostració: els comptes i les comandes només funcionen amb el servidor de la botiga.'); err.status = 503; throw err; }
    let j = {}; try { j = await r.json(); } catch (e) {}
    if (!r.ok) { const err = new Error(j.error || 'No s\'ha pogut connectar amb la botiga.'); err.status = r.status; throw err; }
    return j;
  }
  const me = async () => (await api('/api/me')).customer;

  /* Camps dels formularis (les etiquetes en català les tradueix i18n.js) */
  const S = {
    contact: [['nom', 'Nom', 'given-name'], ['cognoms', 'Cognoms', 'family-name'], ['email', 'Correu electrònic', 'email', 'email'], ['tel', 'Telèfon', 'tel', 'tel']],
    fact: [['empresa', 'Nom o raó social', 'organization'], ['nif', 'NIF / CIF', 'off'], ['adreca', 'Adreça', 'street-address', 'text', 1], ['cp', 'Codi postal', 'postal-code'], ['poblacio', 'Població', 'address-level2'], ['provincia', 'Província', 'address-level1'], ['pais', 'País', 'country-name']],
    env: [['nom', 'Nom de qui rep', 'name'], ['tel', 'Telèfon de contacte', 'tel', 'tel'], ['adreca', 'Adreça', 'street-address', 'text', 1], ['cp', 'Codi postal', 'postal-code'], ['poblacio', 'Població', 'address-level2'], ['provincia', 'Província', 'address-level1'], ['pais', 'País', 'country-name']],
  };
  const fields = (group, prefix, data = {}) => S[group].map(([k, label, ac, type = 'text', full]) => `
    <div class="field${full ? ' field--full' : ''}"><label for="${prefix}-${k}">${label}</label><input id="${prefix}-${k}" name="${prefix}-${k}" type="${type}" autocomplete="${ac}" required maxlength="${k === 'adreca' ? 200 : 120}" value="${esc(data[k] || '')}"></div>`).join('');
  const values = (form, group, prefix) => Object.fromEntries(S[group].map(([k]) => [k, (form.querySelector('#' + prefix + '-' + k) || {}).value?.trim() || '']));

  /* Validació: marca els camps buits o incorrectes */
  function check(form) {
    $$('.field, .check', form).forEach((f) => f.classList.remove('is-bad'));
    const bad = [...form.elements].filter((el) => el.willValidate && !el.disabled && !el.closest('[hidden]') && !el.checkValidity());
    bad.forEach((el) => el.closest('.field, .check')?.classList.add('is-bad'));
    if (bad.length) bad[0].focus();
    return !bad.length;
  }

  /* Imports en euros. Accepta línies de la cistella (price) o del servidor (unit_cents). Preus amb IVA inclòs. */
  const unitOf = (x) => (x.unit_cents != null ? x.unit_cents / 100 : x.price || null);
  function totals(items) {
    const priced = items.filter((x) => unitOf(x));
    const total = priced.reduce((n, x) => n + unitOf(x) * x.qty, 0);
    const plan = priced.filter((x) => x.plan).reduce((n, x) => n + unitOf(x) * x.qty, 0);
    const quota = Math.round(plan / 3 * 100) / 100;
    return { total, plan, quota, today: total - plan + quota, pending: priced.length < items.length, base: Math.round(total / 1.21 * 100) / 100 };
  }
  const STATUS = { pending: 'Pendent de pagament', paid: 'Pagada', shipped: 'Enviada', cancelled: 'Cancel·lada' };
  const fmtDate = (s) => new Date(String(s).replace(' ', 'T') + (String(s).includes('Z') ? '' : 'Z'))
    .toLocaleDateString({ ca: 'ca-ES', es: 'es-ES', en: 'en-GB', fr: 'fr-FR' }[(window.I18N && window.I18N.lang) || 'es']);

  /* La cistella (localStorage) convertida al format que espera el servidor */
  const cartItems = () => { try { return (JSON.parse(localStorage.getItem('snowtrike-cart')) || []).filter((x) => x.sku); } catch (e) { return []; } };
  const toServer = (items) => items.map((x) => ({ sku: x.sku, qty: x.qty, opts: x.opts || {}, plan: x.plan || '' }));

  return { api, me, fields, values, check, totals, unitOf, STATUS, fmtDate, cartItems, toServer, money, esc, $, $$ };
})();
