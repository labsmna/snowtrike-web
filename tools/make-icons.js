// Genera les icones PNG de l'app de la botiga i del panell (Android, iPhone),
// sense dependències: node tools/make-icons.js
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const OUT = path.join(__dirname, '..', 'marca');
const BG = [0x00, 0x00, 0x00];
const FG = [0xd4, 0xf2, 0x1c]; // groc llima de Snowtrike

// Símbol en coordenades 0–64: una S feta de blocs (el mateix que marca/favicon.svg).
const SHAPES = [
  [[14, 10], [50, 10], [50, 19], [14, 19]],
  [[14, 19], [23, 19], [23, 28], [14, 28]],
  [[14, 28], [50, 28], [50, 37], [14, 37]],
  [[41, 37], [50, 37], [50, 46], [41, 46]],
  [[14, 46], [50, 46], [50, 55], [14, 55]],
];

function inside(x, y, poly) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]; const [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

// scale: mida del símbol respecte de la icona (les maskable necessiten marge).
function render(size, { scale = 0.78, radius = 0, bgc = BG, fgc = FG } = {}) {
  const px = Buffer.alloc(size * size * 4);
  const SS = 4; // supermostreig per suavitzar vores
  const box = size * scale;
  const off = (size - box) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let fg = 0; let bg = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const fx = x + (sx + 0.5) / SS; const fy = y + (sy + 0.5) / SS;
          // cantonades arrodonides (només icones no maskable)
          if (radius) {
            const cx = Math.min(Math.max(fx, radius), size - radius); const cy = Math.min(Math.max(fy, radius), size - radius);
            if ((fx - cx) ** 2 + (fy - cy) ** 2 > radius ** 2) continue;
          }
          bg++;
          const ux = ((fx - off) / box) * 64; const uy = ((fy - off) / box) * 64;
          if (SHAPES.some((s) => inside(ux, uy, s))) fg++;
        }
      }
      const n = SS * SS; const i = (y * size + x) * 4;
      const a = bg / n; const f = bg ? fg / bg : 0;
      for (let c = 0; c < 3; c++) px[i + c] = Math.round(bgc[c] * (1 - f) + fgc[c] * f);
      px[i + 3] = Math.round(a * 255);
    }
  }
  return png(size, size, px);
}

function png(w, h, rgba) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const files = {
  'icon-192.png': render(192, { radius: 42 }),
  'icon-512.png': render(512, { radius: 112 }),
  'icon-maskable-512.png': render(512, { scale: 0.56 }), // zona segura del 80%
  'apple-touch-icon.png': render(180, { scale: 0.7 }), // l'iPhone ja arrodoneix
  // App del panell: colors invertits, per distingir-la de la botiga a la pantalla d'inici.
  'admin-192.png': render(192, { radius: 42, bgc: FG, fgc: BG }),
  'admin-512.png': render(512, { radius: 112, bgc: FG, fgc: BG }),
  'admin-maskable-512.png': render(512, { scale: 0.56, bgc: FG, fgc: BG }),
  'admin-apple-touch-icon.png': render(180, { scale: 0.7, bgc: FG, fgc: BG }),
};
for (const [name, buf] of Object.entries(files)) {
  fs.writeFileSync(path.join(OUT, name), buf);
  console.log(`marca/${name}  ${buf.length} bytes`);
}
