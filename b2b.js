/* Snowtrike · B2B i contacte: els formularis preparen el missatge i l'obren a WhatsApp perquè l'usuari el revisi i l'enviï. */
{
  const { $, $$, reveal, WA, goTo } = window.ST;
  const tr = (s) => (window.I18N ? window.I18N.t(s) : s);

  function wire(form, msgEl, title) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const bad = [...form.elements].filter((el) => el.willValidate && !el.checkValidity());
      $$('.field', form).forEach((f) => f.classList.remove('is-bad'));
      bad.forEach((el) => el.closest('.field, .check')?.classList.add('is-bad'));
      if (bad.length) { msgEl.textContent = tr('Revisa els camps marcats.'); bad[0].focus(); return; }
      const lines = [...form.elements]
        .filter((el) => el.name && el.type !== 'checkbox' && el.value.trim())
        .map((el) => `${tr(el.name)}: ${el.tagName === 'SELECT' ? tr(el.value) : el.value.trim()}`);
      const text = `${tr(title)}\n\n${lines.join('\n')}`;
      window.open(`https://wa.me/${WA}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
      msgEl.textContent = tr('S\'ha obert WhatsApp amb el missatge preparat.');
    });
  }
  wire($('#b2bForm'), $('#b2bMsg'), 'Sol·licitud B2B · Snowtrike');
  wire($('#contactForm'), $('#contactMsg'), 'Contacte · Snowtrike');

  /* Calculadora de lloguer per a estacions */
  const money = window.ST.money;
  const ids = ['cBikes', 'cPrice', 'cSess', 'cDays', 'cOcc'];
  function calc() {
    const v = Object.fromEntries(ids.map((id) => [id, +$('#' + id).value]));
    ids.forEach((id) => { const u = $('#' + id).dataset.unit; $('#' + id + 'Out').textContent = u === '€' ? money(v[id]) : v[id] + (u ? ' ' + u : ''); });
    $('#cTotal').textContent = money(Math.round(v.cBikes * v.cPrice * v.cSess * v.cDays * v.cOcc / 100));
    return v;
  }
  ids.forEach((id) => $('#' + id).addEventListener('input', calc));
  document.addEventListener('langchange', calc);
  calc();
  $('#cGo').addEventListener('click', () => {
    const v = calc();
    $('#f-type').selectedIndex = 1; // Estació d'esquí
    const msg = $('#f-msg');
    if (!msg.value.trim()) msg.value = `${tr('Ens interessa el lloguer de Snowtrikes per a la nostra estació.')} ${v.cBikes} ${tr('Snowtrikes')}, ${v.cDays} ${tr('dies de temporada')}.`;
  });

  gsap.from('.phero__content > *', { opacity: 0, y: 24, duration: 1.2, stagger: 0.08, ease: 'expo.out', delay: 0.1 });
  reveal('.head, .profile, .rmodel, .rent__inc, .calc, .steps__content > *, .steps__list li, .form, .help__item');
  gsap.fromTo('.steps__media img', { scale: 1.12 }, { scale: 1, ease: 'none', scrollTrigger: { trigger: '.steps', start: 'top bottom', end: 'bottom bottom', scrub: true } });
  if (location.hash) { const t = document.getElementById(location.hash.slice(1)); if (t) setTimeout(() => goTo(t), 400); }
}
