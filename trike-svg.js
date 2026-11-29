/* Snowtrike · dibuix lateral orientatiu per al configurador de la trike personalitzada.
   No és el plànol real de la trike: serveix per veure la combinació de colors. */
(function (root) {
  const light = (hex) => { const n = parseInt(hex.slice(1), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 150; };
  const clean = (s) => String(s || '').replace(/[<>&"]/g, '').slice(0, 12);
  const T = [["M156 140 L266 150",13],["M158 156 L232 236",15],["M232 236 L272 140",12],["M270 150 L304 282",9],["M232 236 L304 282",10],["M150 128 L160 162",16]];
  const group = (c, extra) => `<g stroke="${c}" stroke-linecap="round" stroke-linejoin="round" fill="none">${T.map(([d, w]) => `<path d="${d}" stroke-width="${w + extra}"/>`).join("")}</g>`;
  const tubes = (c, outline) => (outline ? group(outline, 4) : "") + group(c, 0);
  function trikeSVG(o = {}) {
    const frame = o.frame || '#d4f21c', skis = o.skis || '#111111', grips = o.grips || '#111111', bg = o.bg || '#101010';
    const text = clean(o.text), fs = Math.min(13, Math.floor(96 / Math.max(1, text.length) / 0.95)), ink = light(frame) ? '#111' : '#f2f2ee';
    const edge = (c) => (light(bg) === light(c) ? (light(c) ? '#bdbdb7' : '#3a3a3a') : 'none');
    return `<svg viewBox="0 0 400 400" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true">
  <rect width="400" height="400" fill="${bg}"/>
  <ellipse cx="200" cy="318" rx="170" ry="10" fill="#000" opacity=".35"/>
  <!-- esquís -->
  <path d="M30 296 Q34 280 52 284 L176 300 Q184 304 176 308 L44 308 Q30 308 30 296Z" fill="${skis}" stroke="${edge(skis)}" stroke-width="2"/>
  <path d="M214 300 Q220 286 238 290 L372 304 Q380 308 372 312 L228 312 Q214 312 214 300Z" fill="${skis}" stroke="${edge(skis)}" stroke-width="2"/>
  <!-- suports dels esquís -->
  <path d="M112 292 l-8 -16 h22 z M300 298 l-8 -16 h22 z" fill="#2a2a2a"/>
  <!-- forquilla -->
  <path d="M152 148 L116 280" stroke="#2b2b2b" stroke-width="12" stroke-linecap="round"/>
  <path d="M150 150 L131 220" stroke="#9a9a9a" stroke-width="5" stroke-linecap="round"/>
  <!-- quadre -->
  ${tubes(frame, light(frame) === light(bg) ? (light(frame) ? "#9a9a94" : "#5a5a5a") : null)}
  ${text ? `<text x="0" y="0" transform="translate(196 196) rotate(47)" text-anchor="middle" dominant-baseline="middle" font-family="Michroma, Arial, sans-serif" font-size="${fs}" letter-spacing="1" fill="${ink}">${text}</text>` : ''}
  <!-- seient -->
  <path d="M248 132 Q272 120 300 128 Q298 138 272 138 Q256 140 248 132Z" fill="#161616"/>
  <!-- cockpit -->
  <path d="M152 128 L144 98" stroke="#2b2b2b" stroke-width="8" stroke-linecap="round"/>
  <path d="M112 96 L176 100" stroke="#2b2b2b" stroke-width="7" stroke-linecap="round"/>
  <path d="M110 96 L128 97 M160 99 L178 100" stroke="${grips}" stroke-width="11" stroke-linecap="round"/>
  <!-- pedals -->
  <circle cx="232" cy="236" r="12" fill="#2b2b2b"/><path d="M232 236 L218 262" stroke="#2b2b2b" stroke-width="6" stroke-linecap="round"/>
  <path d="M208 264 h20" stroke="#2b2b2b" stroke-width="6" stroke-linecap="round"/>
</svg>`;
  }
  root.trikeSVG = trikeSVG;
  if (typeof module !== 'undefined') module.exports = trikeSVG;
})(typeof window !== 'undefined' ? window : globalThis);
