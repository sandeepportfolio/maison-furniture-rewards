/* ── The bar, the dock and the line of progress ───────────────────────────────────────────────────────────
 * The line under the bar is the mark seen edge-on, drawn as far as the visitor has come. And the button is
 * always in reach: the dock on a phone, and on a wide screen either the one in the scene or the pill in the bar. */
try {
  const bar = $('#bar'), dock = $('#dock'), book = $('#bookMain'), fill = $('#wayFill');
  const stops = $$('.rail a'), rail = $('#rail');
  const order = ['top', 'websites', 'apps', 'automation', 'included', 'pricing', 'work', 'faq', 'contact'];
  const places = order.map(id => document.getElementById(id));

  let marks = [], bottom = 1;
  function layout() {
    const y = page.scrollPos?.() ?? scrollY;
    // in the film nothing scrolls: the places of its scenes, and of what follows them, come from the film's own count
    marks = order.map((id, i) => page.placeY?.(id) ?? (places[i].getBoundingClientRect().top + y));
    bottom = page.scrollMax?.() ?? Math.max(1, root.scrollHeight - innerHeight);
    marks.push(Math.max(marks[marks.length - 1] + 1, Math.min(bottom, marks[marks.length - 1] + innerHeight * .5)));
    if (wide.matches) root.style.setProperty('--book-w', book.offsetWidth + 'px');
  }
  page.layout = () => { layout(); wake(); };

  let seen = {};
  watchers.push(() => {
    const y = page.scrollPos?.() ?? scrollY, eye = y + innerHeight * .4;
    let part = 0;
    while (part < order.length - 1 && eye >= marks[part + 1]) part++;
    const way = y >= bottom - 1 ? 1 : clamp((part + span(eye, marks[part], marks[part + 1])) / order.length);
    if (Math.abs((seen.way ?? -1) - way) > .0005) { seen.way = way; fill.style.setProperty('--way', way.toFixed(4)); }
    if (seen.part !== part) {
      seen.part = part; page.chapter = order[part];
      for (const link of stops) { if (link.hash === '#' + order[part]) link.setAttribute('aria-current', 'true'); else link.removeAttribute('aria-current'); }
      page.menu?.setCurrent(order[part]);
      rail?.classList.toggle('away', part > 6);          // the rail is for the film's scenes; past them it steps aside
    }
  });

  /* the button in the bar steps back while a scene's own button is in view */
  const inView = new Set();
  let typing = false, keyboard = false;
  page.book = () => {
    const hero = inView.has('bookHero') && page.heroShown;
    book.classList.toggle('quiet', wide.matches && (hero || inView.has('bookDemo')));
    dock.classList.toggle('away', !wide.matches && (inView.has('bookDemo') || typing || keyboard));
  };
  if ('IntersectionObserver' in window) {
    // A button that has slid under the bar is not in view, so the bar's own height is taken off the top.
    const watch = new IntersectionObserver(entries => {
      for (const entry of entries) { if (entry.isIntersecting) inView.add(entry.target.id); else inView.delete(entry.target.id); }
      page.book();
      root.classList.remove('first');
    }, { threshold: .98, rootMargin: `-${bar.offsetHeight}px 0px -${wide.matches ? 0 : dock.offsetHeight}px 0px` });      // the dock leaves only when the page's own button is wholly in view
    for (const id of ['bookHero', 'bookDemo']) { const el = document.getElementById(id); if (el) watch.observe(el); }
  } else root.classList.remove('first');
  const form = $('#leadForm');
  form?.addEventListener('focusin', event => { typing = event.target.matches('input:not([type=checkbox]):not([type=radio]),textarea'); page.book(); });
  form?.addEventListener('focusout', () => { typing = false; page.book(); });
  window.visualViewport?.addEventListener('resize', () => { keyboard = innerHeight - visualViewport.height > 120; page.book(); });
  listen(wide, () => { page.book(); page.layout(); });

  layout();
  if ('ResizeObserver' in window) new ResizeObserver(() => page.layout()).observe(document.body);
  addEventListener('load', () => page.layout());
  addEventListener('pageshow', () => { $('#curtain')?.classList.remove('on'); page.layout(); });
  page.book();
} catch (error) {
  root.classList.remove('first');
  console.error('Regent Studio bar:', error);
}
