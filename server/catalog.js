/* Snowtrike · catàleg oficial del servidor.
   Els preus de la web (shop.js) són només per mostrar: a l'hora de pagar, el servidor recalcula
   cada línia amb aquests preus. Imports en cèntims. price: null = "preu a consultar". */
const SIZES = ['S', 'M', 'L', 'XL'];
const FRAMES = ['Groc llima', 'Negre mat', 'Blanc', 'Taronja', 'Vermell', 'Verd bosc'];
const SKIS = ['Negre', 'Blanc', 'Groc llima'];
const GRIPS = ['Negre', 'Groc llima', 'Blanc'];

const PRODUCTS = {
  'snowtrike': { name: 'Snowtrike', price: 370000, plan: true },
  'snowtrike-custom': { name: 'Snowtrike personalitzada', price: 399000, textExtra: 6000, plan: true, custom: true },
  'skis-joc': { name: 'Joc de 3 esquís', price: null },
  'ski': { name: 'Esquí de recanvi', price: null },
  'forquilla': { name: 'Forquilla Marzocchi Dirt Jumper', price: null },
  'cockpit': { name: 'Cockpit FSA + Pirate', price: null },
  'dessuadora': { name: 'Dessuadora Winter Riders', price: null, sizes: SIZES },
  'samarreta': { name: 'Samarreta Snowtrike', price: null, sizes: SIZES },
  'gorro': { name: 'Gorro Snowtrike', price: null },
  'gorra': { name: 'Gorra Snowtrike', price: null },
  'adhesius': { name: 'Pack d\'adhesius', price: null },
  'jornada-prova': { name: 'Jornada de prova', price: null },
  'sortida-riders': { name: 'Sortida amb riders', price: null },
  'targeta-regal': { name: 'Targeta regal', price: null },
};
const PLAN = '3 mesos sense interessos';

/* Converteix una línia de la cistella en una línia de comanda amb el preu oficial.
   Llença un error si el producte o les opcions no són vàlids. */
/* El preu bo és el del catàleg que s'edita al panell (data/catalog.json). */
function live(sku) {
  const base = PRODUCTS[sku];
  if (!base) return null;
  const p = require('./panel').catalog().products.find((x) => x.id === sku);
  if (!p || p.status !== 'active') return null;
  return { ...base, name: p.name, price: p.quote ? null : Math.round(p.price * 100), textExtra: p.options ? Math.round(p.options.textExtra * 100) : base.textExtra };
}

function priceLine(line) {
  const p = live(line.sku);
  if (!p) throw new Error('Producte desconegut');
  const qty = Math.trunc(Number(line.qty));
  if (!(qty >= 1 && qty <= 20)) throw new Error('Quantitat no vàlida');
  const o = line.opts || {};
  let unit = p.price, variant = '', options = {};
  if (p.custom) {
    if (!FRAMES.includes(o.frame) || !SKIS.includes(o.skis) || !GRIPS.includes(o.grips)) throw new Error('Configuració no vàlida');
    const text = String(o.text || '').toUpperCase().replace(/[^A-Z0-9ÀÈÉÍÏÒÓÚÜÇÑ .#-]/g, '').trim().slice(0, 12);
    options = { frame: o.frame, skis: o.skis, grips: o.grips, text };
    variant = ['Quadre ' + o.frame.toLowerCase(), 'Esquís ' + o.skis.toLowerCase(), 'Punys ' + o.grips.toLowerCase()].concat(text ? ['«' + text + '»'] : []).join(' · ');
    if (text) unit += p.textExtra;
  } else if (p.sizes) {
    if (!p.sizes.includes(o.size)) throw new Error('Talla no vàlida');
    options = { size: o.size }; variant = 'Talla ' + o.size;
  } else if (line.sku === 'snowtrike') {
    variant = 'Groc llima';
  }
  const plan = p.plan && line.plan === PLAN ? PLAN : '';
  return { sku: line.sku, name: p.name, variant, options, qty, unit, plan };
}

module.exports = { PRODUCTS, PLAN, priceLine };
