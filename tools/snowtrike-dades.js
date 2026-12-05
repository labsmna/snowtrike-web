// Dades inicials de la botiga de Snowtrike (mateix format que Fundicat).
// Genera:  supabase/02-dades.sql  (per a un projecte de Supabase NOU)
//          data/catalog.json      (per provar en local amb node server.js)
// Executa: node tools/snowtrike-dades.js
// Un cop la botiga està en marxa, els productes i la configuració es canvien des del panell.
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

// Preus provisionals: els ha de confirmar Snowtrike (es poden canviar al panell).
const config = {
  currency: 'EUR', vat: 0.21,
  company: { name: 'Snowtrike SL', nif: '', address: 'Sant Salvador de Guardiola (Barcelona)', registry: '', email: 'marketingsnowtrike@gmail.com', phone: '+34 654 11 84 02' },
  bank: { holder: 'Snowtrike SL', iban: '' },
  cancel: { hours: 24 },
  payments: { plan3: true },
  shipping: {
    autoLabel: false, prepDays: 7,
    pickup: { enabled: true, address: 'Santpedor (Barcelona)' },
    sendcloud: { methodHome: '', methodExpress: '' },
    packlink: { enabled: false },
    // Una Snowtrike pesa uns 17 kg: preu propi per zona, sigui quin sigui el pes.
    flat: { standard: true, express: false, maxKg: 200 },
    zones: [
      { id: 'peninsula', name: 'Península', enabled: true, rates: [6.95, 8.95, 12.95, 19.95, 29.95], freeFrom: 0, express: 0, flatStd: 49, flatExp: 0 },
      { id: 'balears', name: 'Balears', enabled: true, rates: [9.95, 12.95, 17.95, 24.95, 34.95], freeFrom: 0, express: 0, flatStd: 89, flatExp: 0 },
      { id: 'portugal', name: 'Portugal', enabled: true, rates: [9.95, 12.95, 17.95, 24.95, 34.95], freeFrom: 0, express: 0, flatStd: 79, flatExp: 0 },
      { id: 'ue', name: 'França, Itàlia i Alemanya', enabled: true, rates: [12.95, 16.95, 22.95, 29.95, 39.95], freeFrom: 0, express: 0, flatStd: 99, flatExp: 0 },
    ],
  },
  countries: ['Espanya', 'França', 'Portugal', 'Itàlia', 'Alemanya'],
};

const categories = [
  { id: 'trikes', name: 'Snowtrikes', blurb: 'La Snowtrike de sèrie i la personalitzada.', image: 'media/shop-bike.jpg' },
  { id: 'recanvis', name: 'Recanvis', blurb: 'Esquís, suspensió i cockpit originals.', image: 'media/part-fork.jpg' },
  { id: 'lifestyle', name: 'Lifestyle', blurb: 'La roba i els complements de la casa.', image: 'media/riders.jpg' },
  { id: 'experiencies', name: 'Experiències', blurb: 'Jornades de prova i sortides amb l\'equip.', image: 'media/model-ride.jpg' },
];

const SIZES = ['S', 'M', 'L', 'XL'];
const P = (o) => ({ stock: 0, status: 'active', images: [], description: [], specs: {}, tiers: [], related: [], i18n: { es: {}, en: {}, fr: {} }, art: 'trike', ...o });
const products = [
  P({ id: 'snowtrike', slug: 'snowtrike', sku: 'ST-STD', name: 'Snowtrike', variant: 'Groc llima', category: 'trikes', price: 3199, stock: 20, weight: 17, plan3: true,
    images: ['media/shop-bike.jpg', 'media/model-main.jpg', 'media/studio.jpg'],
    short: "Groc llima. Quadre d'alumini fet a Catalunya i forquilla Marzocchi Dirt Jumper.",
    description: ['Quadre d\'alumini fet a Catalunya, forquilla Marzocchi Dirt Jumper, cockpit FSA + Pirate i tres esquís dissenyats per a ella.'],
    specs: { Quadre: 'Alumini', Forquilla: 'Marzocchi Dirt Jumper', Cockpit: 'FSA + Pirate', Esquís: '3' } }),
  P({ id: 'snowtrike-custom', slug: 'snowtrike-personalitzada', sku: 'ST-CUSTOM', name: 'Snowtrike personalitzada', variant: '', category: 'trikes', price: 3647, stock: 50, weight: 17, plan3: true, badge: 'A mida', images: ['media/model-special.jpg'],
    short: 'Tria els colors del quadre, dels esquís i dels punys, i posa-hi el teu nom o número.',
    options: {
      choices: { frame: ['Groc llima', 'Negre mat', 'Blanc', 'Taronja', 'Vermell', 'Verd bosc'], skis: ['Negre', 'Blanc', 'Groc llima'], grips: ['Negre', 'Groc llima', 'Blanc'] },
      textExtra: 0, textMax: 12,
    } }),
  P({ id: 'skis-joc', slug: 'joc-de-3-esquis', sku: 'ST-SKI3', name: 'Joc de 3 esquís', category: 'recanvis', quote: true, weight: 6, images: ['media/part-skis.jpg'], short: 'El joc complet d\'esquís originals: dos de darrere i un de davant.' }),
  P({ id: 'ski', slug: 'esqui-de-recanvi', sku: 'ST-SKI1', name: 'Esquí de recanvi', category: 'recanvis', quote: true, weight: 2, images: ['media/part-ski.jpg'], short: 'Un esquí original per substituir el que s\'hagi fet malbé.' }),
  P({ id: 'forquilla', slug: 'forquilla-marzocchi-dirt-jumper', sku: 'ST-FORK', name: 'Forquilla Marzocchi Dirt Jumper', category: 'recanvis', quote: true, weight: 2.5, images: ['media/part-fork.jpg'], short: 'La mateixa forquilla que porta la Snowtrike de sèrie.' }),
  P({ id: 'cockpit', slug: 'cockpit-fsa-pirate', sku: 'ST-COCK', name: 'Cockpit FSA + Pirate', category: 'recanvis', quote: true, weight: 1, images: ['media/part-cockpit.jpg'], short: 'Manillar i potència del muntatge original.' }),
  P({ id: 'dessuadora', slug: 'dessuadora-winter-riders', sku: 'ST-HOOD', name: 'Dessuadora Winter Riders', category: 'lifestyle', quote: true, weight: 0.6, sizes: SIZES, art: 'hoodie', short: 'Dessuadora negra amb caputxa, logotip en groc llima a l\'esquena i al pit.' }),
  P({ id: 'samarreta', slug: 'samarreta-snowtrike', sku: 'ST-TEE', name: 'Samarreta Snowtrike', category: 'lifestyle', quote: true, weight: 0.25, sizes: SIZES, art: 'tee', short: 'Samarreta blanca de cotó amb el logotip al pit.' }),
  P({ id: 'gorro', slug: 'gorro-snowtrike', sku: 'ST-BEAN', name: 'Gorro Snowtrike', category: 'lifestyle', quote: true, weight: 0.15, art: 'beanie', short: 'Gorro de punt groc llima amb etiqueta teixida. Talla única.' }),
  P({ id: 'gorra', slug: 'gorra-snowtrike', sku: 'ST-CAP', name: 'Gorra Snowtrike', category: 'lifestyle', quote: true, weight: 0.15, art: 'cap', short: 'Gorra negra de sis panells. Talla ajustable.' }),
  P({ id: 'adhesius', slug: 'pack-adhesius', sku: 'ST-STK', name: 'Pack d\'adhesius', category: 'lifestyle', quote: true, weight: 0.05, art: 'stickers', short: 'Adhesius per al casc, la furgo i la taula.' }),
  P({ id: 'jornada-prova', slug: 'jornada-de-prova', sku: 'ST-TEST', name: 'Jornada de prova', category: 'experiencies', quote: true, weight: 0, images: ['media/model-ride.jpg'], short: 'Prova la Snowtrike a pista amb un rider de l\'equip.' }),
  P({ id: 'sortida-riders', slug: 'sortida-amb-riders', sku: 'ST-RIDE', name: 'Sortida amb riders', category: 'experiencies', quote: true, weight: 0, images: ['media/gallery-1.jpg'], short: 'Un dia de neu amb l\'equip Snowtrike: pista, snowpark i trucs.' }),
  P({ id: 'targeta-regal', slug: 'targeta-regal', sku: 'ST-GIFT', name: 'Targeta regal', category: 'experiencies', quote: true, weight: 0, art: 'gift', short: 'Regala una jornada de prova o una peça de la botiga.' }),
];

const announcements = [
  { id: 'a-3mesos', placement: 'bar', active: true, link: 'botiga.html#trikes', image: '', text: 'Paga la teva Snowtrike en 3 mesos sense interessos', title: '', subtitle: '', cta: '',
    i18n: { es: { text: 'Paga tu Snowtrike en 3 meses sin intereses' }, en: { text: 'Pay for your Snowtrike over 3 months, interest-free' }, fr: { text: 'Payez votre Snowtrike en 3 fois sans frais' } } },
];
const home = { heroImage: '', heroTitle: '', heroLead: '', i18n: { es: {}, en: {}, fr: {} } };

// ---------- SQL ----------
const q = (v) => `$st$${typeof v === 'string' ? v : JSON.stringify(v)}$st$`;
const sql = [
  '-- =====================================================================',
  '-- Snowtrike · base de dades a Supabase (2: dades inicials del catàleg)',
  '-- Generat per tools/snowtrike-dades.js. Executa primer 01-esquema.sql.',
  '-- NOMÉS per a un projecte de Supabase nou: en un projecte en marxa',
  '-- sobreescriuria la configuració i els productes canviats des del panell.',
  '-- =====================================================================',
  '',
  '-- Administradors del panell: canvia aquest correu pel vostre (i afegiu-ne més).',
  `insert into public.admins (email) values (${q('marketingsnowtrike@gmail.com')}) on conflict do nothing;`,
  '',
  ...[['config', config], ['categories', categories], ['services', []], ['customParts', []], ['home', home]].map(([k, v]) =>
    `insert into public.store (key, value) values (${q(k)}, ${q(v)}::jsonb)\n  on conflict (key) do update set value = excluded.value, updated_at = now();`),
  '',
  ...products.map((p, i) => `insert into public.products (id, position, status, data) values (${q(p.id)}, ${i}, ${q(p.status)}, ${q(p)}::jsonb)\n  on conflict (id) do update set position = excluded.position, status = excluded.status, data = excluded.data, updated_at = now();`),
  '',
  ...announcements.map((a, i) => `insert into public.announcements (id, position, active, data) values (${q(a.id)}, ${i}, ${a.active}, ${q(a)}::jsonb)\n  on conflict (id) do update set position = excluded.position, active = excluded.active, data = excluded.data, updated_at = now();`),
  '',
].join('\n');
fs.writeFileSync(path.join(ROOT, 'supabase', '02-dades.sql'), sql);

fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'data', 'catalog.json'), JSON.stringify({ config, categories, services: [], customParts: [], home, products, announcements }, null, 2));
console.log(`02-dades.sql i data/catalog.json: ${products.length} productes, ${categories.length} categories`);
