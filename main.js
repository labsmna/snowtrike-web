/* Snowtrike · portada */
{
  const { $, $$, reduce, reveal } = window.ST;

  /* Hero: carrusel amb barres de progrés */
  (function () {
    const slides = $$('.hero__slide'), pills = $$('.hero .pill'), bars = $$('.hero__progress i');
    const DUR = 6000; let i = 0, timer;
    document.documentElement.style.setProperty('--dur', DUR / 1000 + 's');
    function go(n) {
      i = (n + slides.length) % slides.length;
      slides.forEach((s, k) => s.classList.toggle('is-active', k === i));
      pills.forEach((p, k) => { p.classList.toggle('is-active', k === i); p.setAttribute('aria-selected', k === i); });
      bars.forEach((b, k) => { b.classList.remove('is-active'); b.classList.toggle('is-done', k < i); });
      void bars[i].offsetWidth; bars[i].classList.add('is-active');
      const d = +slides[i].dataset.dur || DUR; bars[i].style.setProperty('--dur', d / 1000 + 's');
      clearTimeout(timer); if (!reduce) timer = setTimeout(() => go(i + 1), d);
    }
    pills.forEach((p, k) => p.addEventListener('click', () => go(k)));
    go(0);
  })();

  /* Entrada */
  gsap.timeline({ delay: 0.1 })
    .from('.hero__title span', { yPercent: 60, opacity: 0, duration: 1.4, stagger: 0.12, ease: 'expo.out' })
    .from('.hero__sub, .hero .pill, .hero__progress', { opacity: 0, y: 14, duration: 1, stagger: 0.06, ease: 'power3.out' }, 0.5);

  /* Filtres de la línia de producte */
  $$('[data-filter]').forEach((b) => b.addEventListener('click', () => {
    $$('[data-filter]').forEach((x) => x.classList.toggle('is-active', x === b));
    const f = b.dataset.filter;
    $$('.card').forEach((c) => c.classList.toggle('is-out', f !== 'all' && c.dataset.cat !== f));
  }));

  reveal('.head, .card, .tile, .details figure, .duo__item, .help__item, .gallery figure, .specs__content > *, .band__content > *, .community__content > *');

  /* Paral·laxi */
  gsap.fromTo('.band__media', { yPercent: -6 }, { yPercent: 6, ease: 'none', scrollTrigger: { trigger: '.band', start: 'top bottom', end: 'bottom top', scrub: true } });
  gsap.fromTo('.specs__media img', { scale: 1.15 }, { scale: 1, ease: 'none', scrollTrigger: { trigger: '.specs', start: 'top bottom', end: 'bottom bottom', scrub: true } });
  gsap.fromTo('.community__media img', { scale: 1.12 }, { scale: 1, ease: 'none', scrollTrigger: { trigger: '.community', start: 'top bottom', end: 'bottom bottom', scrub: true } });
  gsap.fromTo('.hero__slides', { yPercent: 0 }, { yPercent: 18, ease: 'none', scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: true } });
}
