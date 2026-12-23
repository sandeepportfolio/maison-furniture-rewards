// #faq — "Before you ask" (docs/BRIEF.md §5).
//
// 1. The accordion. The nine <details> are native and, by their shared name, open one at a time. Here the
//    script keeps that rule itself so the tile that closes can fold away while the new one springs open:
//    the answer's height overshoots a little and settles, its text rises into place, and the page below
//    (the night island) is re-measured once everything has come to rest.
// 2. The arrival: the tag pops and its count rolls up, the heading lands word by word, the toy block drops
//    onto its little island, the note pops out of its corner, the tiles slide in on rails with their numbers.
// 3. The toy block hops and turns a quarter each time a question opens.
//
// Reduced motion: nothing moves; the tiles open and close at once.
// The markup and css/sections/faq.css already show the finished page. Hidden start states are set here
// with gsap.set(), never in CSS, so nothing can be left invisible if this module does not run.

export function init(app) {
  const root = document.getElementById('faq');
  if (!root) return;
  const toy = app.reduced ? null : initToy(app, root);
  initAccordion(app, root, () => { if (toy) toy.hop(); });
  if (app.reduced) return;
  try {
    initArrival(app, root, toy);
  } catch (e) {
    console.error('[ui:faq] arrival', e);
    app.gsap.set(root.querySelectorAll('.faq__tag, .faq__w, .faq__toy, .faq__hop, .faq__note, .faq__item, .qa__n'), { clearProps: 'opacity,visibility,transform' });
  }
}

/* ------------------------------------------------------------------ the accordion */

function initAccordion(app, root, onOpen) {
  const { gsap, ScrollTrigger, reduced } = app;
  const nav = document.getElementById('nav');
  const items = Array.from(root.querySelectorAll('details.qa'))
    .map((d) => ({ d, sum: d.querySelector('summary'), body: d.querySelector('.qa__a'), inner: d.querySelector('.qa__in'), open: d.open, tl: null }))
    .filter((it) => it.sum && it.body && it.inner);
  if (!items.length) return;
  // with the name attribute the browser would shut the other tile in the same instant, before it can fold
  items.forEach((it) => it.d.removeAttribute('name'));

  // the page has changed height: the journey (and every scroll trigger below) measures again, once, at rest
  let settling = null;
  const settle = () => {
    if (settling) settling.kill();
    settling = gsap.delayedCall(0.06, () => {
      settling = null;
      if (items.some((it) => it.tl)) return;
      if (app.journey) app.journey.measure();
      ScrollTrigger.refresh(true);
    });
  };
  const rest = (it) => {
    it.tl = null;
    gsap.set(it.body, { clearProps: 'height,overflow' });
    gsap.set(it.inner, { clearProps: 'transform,opacity' });
    settle();
  };
  const stop = (it) => { if (it.tl) { it.tl.kill(); it.tl = null; } };

  function openItem(it) {
    it.open = true;
    stop(it);
    const from = it.d.open ? it.body.getBoundingClientRect().height : 0;   // caught while folding: carry on from there
    it.d.classList.remove('is-closing', 'is-shut');
    it.d.open = true;
    if (reduced) { rest(it); return; }
    gsap.set(it.body, { height: 'auto', overflow: 'hidden' });
    const to = it.body.getBoundingClientRect().height;
    it.tl = gsap.timeline({ onComplete: () => rest(it) })
      .fromTo(it.body, { height: from }, { height: to, duration: 0.62, ease: 'back.out(1.6)' }, 0);
    if (from > 1) it.tl.to(it.inner, { y: 0, opacity: 1, duration: 0.4, ease: 'back.out(1.8)' }, 0);
    else it.tl.fromTo(it.inner, { y: 28, opacity: 0 }, { y: 0, opacity: 1, duration: 0.52, ease: 'back.out(1.8)' }, 0.07);
  }

  function closeItem(it) {
    it.open = false;
    stop(it);
    if (!it.d.open) return;
    if (reduced) { it.d.open = false; rest(it); return; }
    it.d.classList.add('is-closing');                    // the cross turns back to a plus at once
    const from = it.body.getBoundingClientRect().height;
    gsap.set(it.body, { overflow: 'hidden' });
    // a small breath in, then shut. The tile keeps its colour and its words until the fold is really under way
    // (about two thirds through, where the height starts to drop), so it is never a tall blank card.
    it.tl = gsap.timeline({ onComplete: () => { it.d.open = false; it.d.classList.remove('is-closing', 'is-shut'); rest(it); } })
      .fromTo(it.body, { height: from }, { height: 0, duration: 0.44, ease: 'back.in(1.25)' }, 0)
      .to(it.inner, { y: -12, opacity: 0, duration: 0.16, ease: 'power2.in' }, 0.24)
      .call(() => it.d.classList.add('is-shut'), null, 0.3);
  }

  items.forEach((it) => {
    it.sum.addEventListener('click', (e) => {
      e.preventDefault();
      if (it.open) { closeItem(it); return; }
      // a tile above that folds away pulls this one up, perhaps under the bar: follow it there
      let lift = 0;
      items.forEach((o) => {
        if (o === it || !o.open) return;
        if (o.d.compareDocumentPosition(it.d) & Node.DOCUMENT_POSITION_FOLLOWING) lift += o.body.getBoundingClientRect().height;
        closeItem(o);
      });
      const top = it.sum.getBoundingClientRect().top - lift;
      const bar = (nav ? nav.offsetHeight : 68) + 12;
      openItem(it);
      if (top < bar) app.scrollTo(Math.max(0, window.scrollY + top - bar - 8), { duration: 0.7 });
      onOpen(it);
    });
    // opened or closed by the browser itself (find in page, for one): keep the rule and the measurements
    it.d.addEventListener('toggle', () => {
      if (it.tl || it.d.open === it.open) return;
      it.open = it.d.open;
      if (it.open) items.forEach((o) => { if (o !== it && o.open) closeItem(o); });
      settle();
    });
  });
}

/* ------------------------------------------------------------------ the toy block */

function initToy(app, root) {
  const { gsap } = app;
  const el = root.querySelector('.faq__hop');
  if (!el) return null;
  let turns = 0, jump = null;
  return {
    el,
    /** One hop and a quarter turn: a new pair of painted sides comes round. */
    hop() {
      turns += 1;
      gsap.to(el, { rotationZ: -90 * turns, duration: 0.85, ease: 'back.out(1.6)', overwrite: 'auto' });
      if (jump) jump.kill();
      jump = gsap.timeline()
        .to(el, { z: el.offsetWidth * 0.75, duration: 0.24, ease: 'power2.out' })
        .to(el, { z: 0, duration: 0.6, ease: 'bounce.out' });
    },
  };
}

/* ------------------------------------------------------------------ the arrival */

function initArrival(app, root, toy) {
  const { gsap, ScrollTrigger } = app;
  const one = (sel) => root.querySelector(sel);
  const all = (sel) => Array.from(root.querySelectorAll(sel));

  // ---------- the head ----------
  const head = one('.faq__head');
  const tag = one('.faq__tag'), count = one('.faq__count'), words = all('.faq__w'), toyBox = one('.faq__toy'), note = one('.faq__note');
  let strip = null;
  if (count) {
    // the count becomes a short strip that rolls up to its value (the real value stays readable)
    const to = parseInt(count.dataset.roll, 10);
    const text = count.textContent.trim();
    if (Number.isFinite(to)) {
      strip = document.createElement('span');
      strip.className = 'faq__roll';
      strip.setAttribute('aria-hidden', 'true');
      [to - 3, to - 2, to - 1].map(String).concat(text).forEach((v) => { const s = document.createElement('span'); s.textContent = v; strip.appendChild(s); });
      const sr = document.createElement('span');
      sr.className = 'sr-only';
      sr.textContent = text;
      count.textContent = '';
      count.append(sr, strip);
    }
  }
  if (tag) gsap.set(tag, { opacity: 0, scale: 0.3, rotation: -22, x: -24 });
  gsap.set(words, { opacity: 0, yPercent: 55, scale: 0.6, rotation: 8 });
  if (toyBox) gsap.set(toyBox, { opacity: 0, scale: 0, transformOrigin: '50% 60%' });
  if (toy) gsap.set(toy.el, { z: toy.el.offsetWidth * 3.2 });
  if (note) gsap.set(note, { opacity: 0, scale: 0, rotation: -14 });

  let headIn = false;
  const playHead = () => {
    if (headIn) return;
    headIn = true;
    const tl = gsap.timeline({ onComplete: () => root.classList.add('is-live') });
    if (tag) {
      tl.to(tag, { opacity: 1, duration: 0.16, ease: 'none' }, 0)
        .to(tag, { scale: 1, rotation: -4, x: 0, duration: 0.6, ease: 'back.out(2)', clearProps: 'transform' }, 0);
    }
    if (strip) tl.fromTo(strip, { yPercent: 0 }, { yPercent: -75, duration: 1.05, ease: 'back.out(1.3)' }, 0.1);
    tl.to(words, { opacity: 1, duration: 0.16, ease: 'none', stagger: 0.11 }, 0.08)
      .to(words, { yPercent: 0, scale: 1, rotation: 0, duration: 0.8, ease: 'back.out(2)', stagger: 0.11, clearProps: 'transform' }, 0.08);
    if (toyBox) {
      tl.to(toyBox, { opacity: 1, duration: 0.14, ease: 'none' }, 0.34)
        .to(toyBox, { scale: 1, duration: 0.6, ease: 'back.out(1.8)', clearProps: 'transform' }, 0.34);
    }
    if (toy) tl.to(toy.el, { z: 0, duration: 0.85, ease: 'bounce.out' }, 0.5);
    if (note) {
      tl.to(note, { opacity: 1, duration: 0.14, ease: 'none' }, 0.6)
        .to(note, { scale: 1, rotation: 1.6, duration: 0.62, ease: 'back.out(2.2)', clearProps: 'transform' }, 0.6);
    }
  };
  if (head) ScrollTrigger.create({ trigger: head, start: 'top 82%', once: true, onEnter: playHead });

  // ---------- the tiles ----------
  const rows = all('.faq__item').map((el) => ({ el, badge: el.querySelector('.qa__n'), played: false }));
  rows.forEach((r) => {
    gsap.set(r.el, { opacity: 0, x: 72, rotation: 2.2 });
    if (r.badge) gsap.set(r.badge, { scale: 0 });
  });
  const playRow = (r, delay = 0) => {
    if (r.played) return;
    r.played = true;
    gsap.to(r.el, { opacity: 1, duration: 0.2, ease: 'none', delay });
    gsap.to(r.el, { x: 0, rotation: 0, duration: 0.78, ease: 'back.out(1.35)', delay, clearProps: 'transform' });
    if (r.badge) gsap.to(r.badge, { scale: 1, duration: 0.5, ease: 'back.out(3)', delay: delay + 0.26, clearProps: 'transform' });
  };
  ScrollTrigger.batch(rows.map((r) => r.el), {
    start: 'top 90%', once: true,
    onEnter: (batch) => batch.forEach((el, i) => playRow(rows.find((r) => r.el === el), i * 0.075)),
  });

  // Keyboard: a tile that takes focus before it has arrived comes in at once.
  root.addEventListener('focusin', (e) => {
    const li = e.target.closest && e.target.closest('.faq__item');
    const r = li && rows.find((x) => x.el === li);
    if (r) playRow(r);
  });
}
