// #travel — Getting there (docs/BRIEF.md §5).
//
// The markup and stylesheet already show the finished guide. This module only stages it:
//   · the heading's letters rise through their line masks and the river draws itself under "Krishna"
//   · the venue's ticket rises, its toy hall stacks up and the pin drops on it
//   · the two weather tiles pop and their numerals roll up like a departure board
//   · the toy map builds itself (slabs drop, the river runs in, tiers stack, piers rise, lights come on,
//     the train pulls in, the plane lands, pins drop), then the scroll carries a lamp-boat down the river
//   · an ink marquee of the three codes slides in and is pushed along by the scroll
//   · the three tickets are dealt in, their codes drop letter by letter, their toys pop
//   · the six places and the notes arrive in batches, stickers, chips and the little note toys popping after them
// Every hidden start state is set here with gsap.set(), never in CSS, so nothing can be left invisible
// if this module does not run. With reduced motion everything is simply visible and still.
// The ambient loops (CSS) rest block by block: each drawing only moves while it is on or near the screen.
import { splitLines } from './reveal.js';

export function init(app) {
  const root = document.getElementById('travel');
  if (!root) return;
  seam(root);
  if (app.reduced) return;
  const live = ambient(app, root);
  const touched = new Set();
  try {
    motion(app, root, touched, live);
  } catch (e) {
    console.error('[ui:travel] motion', e);
    app.gsap.killTweensOf(Array.from(touched));
    app.gsap.set(Array.from(touched), { clearProps: 'all' });
    live.wake(root);
  }
}

/** The page has round shoulders over the indigo page above. If that page ever rounds its own foot
    over this one, lie flat instead of drawing two curves. */
function seam(root) {
  const prev = root.previousElementSibling;
  if (!prev) return;
  const cs = getComputedStyle(prev);
  const rounded = parseFloat(cs.borderBottomLeftRadius) > 0 || parseFloat(cs.marginBottom) < 0;
  root.classList.toggle('travel--flat', rounded);
}

/** The ambient loops (river, wave, marquee, toys) each rest until their own block is on or near the screen AND has
    been revealed. The guide is several screens long, so the page never runs more than a handful of them at once;
    and a loop on a block that is still hidden could not be handed to the compositor, so it waits for the reveal.
    Returns { wake(el) }: call it when el (or the blocks inside it) starts to appear. */
const LIVE = '.tv-wave, .tv-temps, .tvm, .tv-band, .venue__toy, .way__toy, .place__stage, .tv-notes__toy, .note__toy';
function ambient(app, root) {
  // the smallest loops repaint a drawing on every frame: phones and slower machines go without them
  const q = app.quality;
  if (q && (q.tier === 0 || q.coarse)) root.classList.add('tv-lite');
  if (!('IntersectionObserver' in window)) return { wake() {} };
  const near = new WeakMap(), shown = new WeakSet();
  const sync = (el) => el.classList.toggle('tv-rest', !(near.get(el) && shown.has(el)));
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) { near.set(e.target, e.isIntersecting); sync(e.target); }
  }, { rootMargin: '12% 0px 12% 0px' });
  root.querySelectorAll(LIVE).forEach((el) => { el.classList.add('tv-rest'); io.observe(el); });
  return {
    wake(el) {
      if (!el) return;
      const list = Array.from(el.querySelectorAll(LIVE));
      if (el.matches(LIVE)) list.push(el);
      list.forEach((b) => { shown.add(b); sync(b); });
    },
  };
}

function motion(app, root, touched, live) {
  const { gsap, ScrollTrigger, SplitText } = app;
  const all = (sel, el = root) => Array.from(el.querySelectorAll(sel));
  const one = (sel, el = root) => el.querySelector(sel);
  /** gsap.set that remembers what it touched, so a failure can put everything back. */
  const hide = (targets, vars) => {
    const list = (Array.isArray(targets) ? targets : [targets]).filter(Boolean);
    list.forEach((t) => touched.add(t));
    if (list.length) gsap.set(list, vars);
    return list;
  };
  /** A callback that can never leave its targets hidden: if it throws, they are put back as the stylesheet has them. */
  const safe = (targets, fn) => (...args) => {
    try { return fn(...args); } catch (e) {
      console.error('[ui:travel]', e);
      const list = targets.filter(Boolean);
      gsap.killTweensOf(list);
      gsap.set(list, { clearProps: 'all' });
    }
  };
  const once = (trigger, start, fn) => ScrollTrigger.create({ trigger, start, once: true, onEnter: fn });
  const chars = (el) => new SplitText(el, { type: 'chars', aria: 'none' });

  // GSAP writes translate / rotate / scale: none on whatever it transforms, which would cancel the tilts the
  // stylesheet gives its stickers and tiles. So: read every tilt once, animate to it, then hand the element back.
  const tilts = new Map();
  all('.tv-head__tag, .tv-chip, .tv-temp, .tvm__note, .tv-band, .way, .place__no, .tv-notes__toy, .note__label, .note__flag').forEach((el) => tilts.set(el, parseFloat(getComputedStyle(el).rotate) || 0));
  const tilt = (el) => tilts.get(el) || 0;
  const tiltEnd = (i, el) => tilt(el);
  // Handing back happens with the element's own transitions switched off for that instant: otherwise a sticker
  // whose stylesheet eases "rotate" would swing from upright to its tilt a second time.
  const settle = (els) => {
    const list = gsap.utils.toArray(els);
    list.forEach((el) => { el.style.transition = 'none'; });
    gsap.set(list, { clearProps: 'transform,translate,rotate,scale' });
    list.forEach((el) => { void getComputedStyle(el).rotate; el.style.transition = ''; });
  };

  /* ------------------------------------------------------------------ 1 · heading */
  const head = one('.tv-head');
  if (head) {
    const tag = one('.tv-head__tag', head);
    const lines = all('.tv-title__l', head);
    const wave = one('.tv-wave', head);
    hide(tag, { scale: 0, rotation: tilt(tag) - 22 });
    hide(lines, { autoAlpha: 0 });
    hide(wave, { scaleX: 0 });
    once(head, 'top 84%', safe([tag, wave, ...lines], () => {
      live.wake(head);
      gsap.set(lines, { autoAlpha: 1 });           // visible first: whatever the split does, the heading is on the page
      const words = all('.tv-w', head).map((w) => one('.tv-w__t', w) || w);
      const splits = words.map(chars);
      const letters = splits.flatMap((s) => s.chars);
      gsap.set(letters, { yPercent: 122, rotation: 10, transformOrigin: '0% 100%' });
      const tl = gsap.timeline({ onComplete: () => splits.forEach((s) => s.revert()) });
      tl.to(tag, { scale: 1, rotation: tiltEnd, duration: 0.6, ease: 'back.out(2.4)', onComplete: () => settle(tag) }, 0)
        .to(letters, { yPercent: 0, rotation: 0, duration: 0.85, ease: 'back.out(1.5)', stagger: 0.03 }, 0.08)
        .to(wave, { scaleX: 1, duration: 0.8, ease: 'power3.out' }, 0.75);
    }));
    // scroll is the playhead: the two giant lines glide in from opposite sides and meet on the margin
    if (lines.length === 2) {
      const glide = () => ({ trigger: head, start: 'top bottom', end: 'top 32%', scrub: 0.6 });
      gsap.fromTo(lines[0], { xPercent: -9 }, { xPercent: 0, ease: 'none', scrollTrigger: glide() });
      gsap.fromTo(lines[1], { xPercent: 2.4 }, { xPercent: 0, ease: 'none', scrollTrigger: glide() });
      lines.forEach((l) => touched.add(l));
    }
  }

  /* ------------------------------------------------------------------ the venue's ticket */
  const venue = one('.venue');
  if (venue) {
    const tiers = all('[data-m="tier"]', venue), pin = one('.toy__pin', venue), toy = one('.venue__toy', venue);
    const words = all('.venue__tags, .venue__name, .venue__addr, .venue__addr-te, .venue__more > *', venue);
    hide(venue, { autoAlpha: 0 });
    hide(toy, { scale: 0.4, transformOrigin: '50% 85%' });
    hide(tiers, { y: -46, opacity: 0 });
    hide(pin, { y: -60, opacity: 0 });
    hide(words, { y: 18, autoAlpha: 0 });
    once(venue, 'top 88%', safe([venue, toy, pin, ...tiers, ...words], () => {
      live.wake(venue);
      gsap.timeline()
        .fromTo(venue, { y: 90, rotation: -2.5, scale: 0.94 }, { y: 0, rotation: 0, scale: 1, autoAlpha: 1, duration: 0.85, ease: 'back.out(1.4)', onComplete: () => settle(venue) }, 0)
        .to(toy, { scale: 1, duration: 0.6, ease: 'back.out(1.9)', onComplete: () => settle(toy) }, 0.2)
        .to(words, { y: 0, autoAlpha: 1, duration: 0.5, ease: 'power3.out', stagger: 0.06 }, 0.25)
        .to(tiers, { y: 0, opacity: 1, duration: 0.42, ease: 'back.out(2)', stagger: 0.09 }, 0.45)
        .to(pin, { y: 0, opacity: 1, duration: 0.7, ease: 'bounce.out' }, 1);
    }));
  }

  /* ------------------------------------------------------------------ 2 · opening lines and weather */
  const lead = one('.tv-lead');
  if (lead) {
    hide(lead, { autoAlpha: 0 });
    once(lead, 'top 88%', safe([lead], () => {
      gsap.set(lead, { autoAlpha: 1 });
      const split = splitLines(lead);
      gsap.from(split.lines, { yPercent: 108, duration: 1, ease: 'expo.out', stagger: 0.08, onComplete: () => split.revert() });
    }));
  }

  const weather = one('.tv-weather');
  if (weather) {
    const say = one('.tv-weather__say', weather);
    const chip = one('.tv-chip', say);
    const tiles = all('.tv-temp', weather);
    const rollers = tiles.map((tile) => roller(one('[data-roll]', tile)));
    rollers.forEach((r) => r && r.forEach((c) => hide(c.strip, { yPercent: c.from })));   // every window starts on 0
    hide(say, { y: 18, autoAlpha: 0 });
    hide(chip, { scale: 0, rotation: tilt(chip) });
    tiles.forEach((tile, i) => {
      hide(tile, { y: 70, scale: 0.72, rotation: tilt(tile) + (i ? 9 : -9), autoAlpha: 0 });
      hide(one('.tv-temp__art', tile), { scale: 0, rotation: -90, transformOrigin: '50% 50%' });
    });
    once(weather, 'top 86%', () => {
      live.wake(weather);
      const tl = gsap.timeline();
      tl.to(say, { y: 0, autoAlpha: 1, duration: 0.6, ease: 'power3.out' }, 0)
        .to(chip, { scale: 1, duration: 0.5, ease: 'back.out(2.6)', onComplete: () => settle(chip) }, 0.1);
      tiles.forEach((tile, i) => {
        const at = 0.18 + i * 0.14;
        tl.to(tile, { y: 0, scale: 1, rotation: tiltEnd, autoAlpha: 1, duration: 0.8, ease: 'back.out(1.7)', onComplete: () => settle(tile) }, at)
          .to(one('.tv-temp__art', tile), { scale: 1, rotation: 0, duration: 0.7, ease: 'back.out(2)' }, at + 0.3);
        if (rollers[i]) rollers[i].forEach((r, k) => tl.to(r.strip, { yPercent: 0, duration: 1.5 + k * 0.3, ease: 'back.out(1.15)' }, at + 0.25));
      });
    });
  }

  /** Turn "33" into two windows of stacked digits that roll to it. At rest (no transform) each window shows its
      true digit, so the tile can never be left on a wrong number. Returns [{ strip, from }] (from = start yPercent). */
  function roller(el) {
    if (!el) return null;
    const text = el.textContent.trim();
    if (!/^\d+$/.test(text)) return null;
    const sr = document.createElement('span');
    sr.className = 'sr-only';
    sr.textContent = text;
    const view = document.createElement('span');
    view.className = 'tv-roll';
    view.setAttribute('aria-hidden', 'true');
    const digit = (n, cls) => { const d = document.createElement('span'); d.textContent = String(((n % 10) + 10) % 10); if (cls) d.className = cls; return d; };
    const out = Array.from(text).map((ch, i) => {
      const col = document.createElement('span');
      col.className = 'tv-roll__col';
      const strip = document.createElement('span');
      strip.className = 'tv-roll__strip';
      const target = Number(ch);
      const count = (i + 1) * 10 + target + 1;           // each window turns a full round more than the one before
      strip.append(digit(target + 1, 'tv-roll__spare')); // sits above the window, glimpsed in the overshoot
      for (let k = 0; k < count; k++) strip.append(digit(target - k));
      col.append(strip);
      view.append(col);
      return { strip, from: -100 * (count - 1) / count };
    });
    el.textContent = '';
    el.append(sr, view);
    return out;
  }

  /* ------------------------------------------------------------------ the toy map */
  const map = one('.tvm');
  if (map) {
    const q = (sel) => all(sel, map);
    const vec = (name) => (map.dataset[name] || '0,0').split(',').map(Number);
    const [bx, by] = vec('boat'), [rx, ry] = vec('river'), [tx, ty] = vec('train'), [px, py] = vec('plane');
    const figure = map.closest('.tv-map') || map;
    const cap = one('.tv-map__cap', figure);
    const P = {
      grid: q('.tvm__grid'), shade: q('[data-m="shade"]'), slabs: q('[data-m="slab"]'), river: q('[data-m="river"]'),
      tiles: q('[data-m="tile"]'), rise: q('[data-m="rise"]'), tiers: q('[data-m="tier"]'), piers: q('[data-m="pier"]'),
      deck: q('[data-m="deck"]'), lamps: q('[data-m="lamp"]'), pops: q('[data-m="pop"]'), fades: q('[data-m="fade"]'),
      dots: q('[data-m="dot"]'), train: q('[data-m="train"]'), plane: q('[data-m="plane"]'), boat: q('[data-m="boat"]'),
      pins: q('[data-tv-pin]').sort((a, b) => a.textContent.localeCompare(b.textContent)), tags: q('[data-tv-tag]'), note: q('[data-tv-note]'),
    };
    hide(map, { y: 80, scale: 0.9, rotation: 3, autoAlpha: 0 });
    hide(cap, { y: 14, autoAlpha: 0 });
    hide(P.grid, { opacity: 0 });
    hide(P.shade, { opacity: 0 });
    hide(P.slabs, { y: -110, opacity: 0 });
    hide(P.river, { x: rx, y: ry, opacity: 0 });
    hide(P.tiles, { scale: 0, transformOrigin: '50% 72%' });
    hide(P.rise, { scale: 0, transformOrigin: '50% 100%' });
    hide(P.tiers, { y: -54, opacity: 0 });
    hide(P.piers, { scaleY: 0, transformOrigin: '50% 100%' });
    hide(P.deck, { y: -40, opacity: 0 });
    hide(P.lamps, { scale: 0, transformOrigin: '50% 100%' });
    hide(P.pops, { scale: 0, transformOrigin: '50% 100%' });
    hide(P.fades, { opacity: 0 });
    hide(P.dots, { opacity: 0 });
    hide(P.train, { x: tx, y: ty, opacity: 0 });
    hide(P.plane, { x: px, y: py, opacity: 0 });
    hide(P.boat, { opacity: 0 });
    hide(P.pins.concat(P.tags), { y: -34, autoAlpha: 0 });
    hide(P.note, { scale: 0, rotation: (i, el) => tilt(el) - 12 });

    const tl = gsap.timeline({ paused: true });
    tl.to(map, { y: 0, scale: 1, rotation: 0, autoAlpha: 1, duration: 0.8, ease: 'back.out(1.5)' }, 0)
      .to(P.grid, { opacity: 1, duration: 0.5, ease: 'power1.out' }, 0.25)
      .to(P.slabs, { opacity: 1, duration: 0.18, stagger: 0.16 }, 0.4)
      .to(P.slabs, { y: 0, duration: 0.8, ease: 'bounce.out', stagger: 0.16 }, 0.4)
      .to(P.shade, { opacity: 1, duration: 0.5, stagger: 0.1 }, 0.75)
      .to(P.river, { opacity: 1, duration: 0.15 }, 0.9)
      .to(P.river, { x: 0, y: 0, duration: 1.05, ease: 'power3.out' }, 0.9)
      .to(P.tiles, { scale: 1, duration: 0.6, ease: 'back.out(1.9)', stagger: 0.12 }, 1.05)
      .to(P.rise, { scale: 1, duration: 0.55, ease: 'back.out(1.9)', stagger: 0.07 }, 1.3)
      .to(P.fades, { opacity: 1, duration: 0.4 }, 1.4)
      .to(P.tiers, { y: 0, opacity: 1, duration: 0.42, ease: 'back.out(2.2)', stagger: 0.075 }, 1.5)
      .to(P.piers, { scaleY: 1, duration: 0.35, ease: 'back.out(2)', stagger: 0.05 }, 1.55)
      .to(P.pops, { scale: 1, duration: 0.45, ease: 'back.out(2.4)', stagger: 0.05 }, 1.65)
      .to(P.deck, { y: 0, opacity: 1, duration: 0.5, ease: 'bounce.out' }, 1.85)
      .to(P.train, { x: 0, y: 0, opacity: 1, duration: 0.95, ease: 'power3.out' }, 1.8)
      .to(P.dots, { opacity: 1, duration: 0.2, stagger: 0.04 }, 1.95)
      .to(P.boat, { opacity: 1, duration: 0.4 }, 2.0)
      .to(P.plane, { opacity: 1, duration: 0.25 }, 2.05)
      .to(P.plane, { x: 0, y: 0, duration: 1.2, ease: 'power2.out' }, 2.05)
      .to(P.lamps, { scale: 1, duration: 0.3, ease: 'back.out(3)', stagger: 0.07 }, 2.2)   // the barrage lights come on
      .to(P.pins, { y: 0, autoAlpha: 1, duration: 0.5, ease: 'back.out(2.6)', stagger: 0.08 }, 2.4)
      .to(P.tags, { y: 0, autoAlpha: 1, duration: 0.5, ease: 'back.out(2.6)', stagger: 0.1 }, 2.8)
      .to(P.note, { scale: 1, rotation: tiltEnd, duration: 0.45, ease: 'back.out(2.2)', onComplete: () => settle(P.note) }, 3.0)
      .to(cap, { y: 0, autoAlpha: 1, duration: 0.6, ease: 'power3.out' }, 3.0);
    tl.timeScale(1.12);
    once(figure, 'top 80%', () => { live.wake(map); tl.play(); });

    // scroll is the playhead: the lamp-boat drifts down the Krishna while the map crosses the screen
    gsap.to(P.boat, { x: bx, y: by, ease: 'none', scrollTrigger: { trigger: figure, start: 'top 62%', end: 'bottom 12%', scrub: 0.8 } });
  }

  /* ------------------------------------------------------------------ the marquee band */
  const band = one('.tv-band');
  if (band) {
    const rail = one('.tv-band__rail', band);
    hide(band, { autoAlpha: 0 });
    once(band, 'top 96%', () => { live.wake(band); gsap.fromTo(band, { xPercent: 60, rotation: tilt(band) + 5 }, { xPercent: 0, rotation: tiltEnd, autoAlpha: 1, duration: 1.1, ease: 'expo.out', onComplete: () => settle(band) }); });
    // on top of its own drift, the scroll pushes the band along
    touched.add(rail);
    gsap.fromTo(rail, { xPercent: 0 }, { xPercent: -7, ease: 'none', scrollTrigger: { trigger: band, start: 'top bottom', end: 'bottom top', scrub: 0.6 } });
  }

  /* ------------------------------------------------------------------ sub-headings */
  // Anything that is its own scroll trigger hides with opacity only: a start transform would move the
  // trigger line. The slide, tilt and squash are applied the moment it plays (fromTo).
  all('[data-tv="h"]').forEach((h) => {
    const chip = one('.tv-chip', h);
    hide(h, { autoAlpha: 0 });
    hide(chip, { scale: 0, rotation: tilt(chip) - 14 });
    once(h, 'top 88%', () => {
      gsap.fromTo(h, { y: 44 }, { y: 0, autoAlpha: 1, duration: 0.8, ease: 'expo.out' });
      gsap.to(chip, { scale: 1, rotation: tiltEnd, duration: 0.6, ease: 'back.out(2.4)', delay: 0.18, onComplete: () => settle(chip) });
    });
  });
  const hint = one('.tv-see__hint');
  if (hint) {
    hide(hint, { autoAlpha: 0 });
    once(hint, 'top 90%', () => gsap.fromTo(hint, { y: 16 }, { y: 0, autoAlpha: 1, duration: 0.7, ease: 'power3.out', delay: 0.25 }));
  }

  /* ------------------------------------------------------------------ 3 · three tickets */
  const ways = all('.way');
  const wayParts = new Map();
  ways.forEach((card, i) => {
    const parts = {
      i,
      kind: one('.way__kind', card), code: one('.way__code', card), toy: one('.way__toy', card),
      more: all('.way__more > *', card), bits: all('.way__chips li, .way__lines li, .way__legs li', card),
      plane: all('.toy__plane', card), train: one('.toy__train', card), pin: one('.toy__pin', card),
    };
    wayParts.set(card, parts);
    hide(card, { autoAlpha: 0 });
    hide(parts.kind, { scale: 0, transformOrigin: '0% 50%' });
    hide(parts.code, { autoAlpha: 0 });
    hide(parts.toy, { scale: 0, rotation: -20, transformOrigin: '50% 85%' });
    hide(parts.more, { y: 20, autoAlpha: 0 });
    hide(parts.bits, { scale: 0.4, autoAlpha: 0 });
    hide(parts.plane, { x: -70, y: -64, opacity: 0 });
    hide(parts.train, { x: 86, y: 50, opacity: 0 });
    hide(parts.pin, { y: -46, opacity: 0 });
  });
  const playWay = (card, delay) => {
    const p = wayParts.get(card);
    live.wake(card);
    gsap.set(p.code, { autoAlpha: 1 });
    let split = { chars: [], revert() {} };
    try { split = chars(p.code); gsap.set(split.chars, { yPercent: -140, autoAlpha: 0 }); } catch (e) { console.error('[ui:travel]', e); }
    const tl = gsap.timeline({ delay });
    tl.fromTo(card, { y: 120, rotation: tilt(card) + [-8, 5, 9][p.i % 3], scale: 0.9, transformOrigin: '50% 100%' },
      { y: 0, rotation: tiltEnd, scale: 1, autoAlpha: 1, duration: 0.9, ease: 'back.out(1.4)', onComplete: () => settle(card) }, 0)
      .to(p.kind, { scale: 1, duration: 0.45, ease: 'back.out(2.4)' }, 0.3)
      .to(split.chars, { autoAlpha: 1, duration: 0.12, stagger: 0.09 }, 0.35)
      .to(split.chars, { yPercent: 0, duration: 0.7, ease: 'bounce.out', stagger: 0.09, onComplete: () => split.revert() }, 0.35)   // the letters drop and bounce
      .to(p.toy, { scale: 1, rotation: 0, duration: 0.75, ease: 'back.out(2)' }, 0.45)
      .to(p.more, { y: 0, autoAlpha: 1, duration: 0.55, ease: 'power3.out', stagger: 0.07 }, 0.6)
      .to(p.bits, { scale: 1, autoAlpha: 1, duration: 0.42, ease: 'back.out(2.6)', stagger: 0.055 }, 0.8);
    if (p.plane.length) tl.to(p.plane, { x: 0, y: 0, opacity: 1, duration: 1, ease: 'power2.out' }, 0.8);       // the plane comes in to land
    if (p.train) tl.to(p.train, { x: 0, y: 0, opacity: 1, duration: 0.95, ease: 'power3.out' }, 0.8);    // the train pulls in
    if (p.pin) tl.to(p.pin, { y: 0, opacity: 1, duration: 0.7, ease: 'bounce.out' }, 0.9);               // the pin drops on the globe
  };
  if (ways.length) ScrollTrigger.batch(ways, { start: 'top 90%', once: true, onEnter: (els) => els.forEach((el, k) => playWay(el, k * 0.14)) });

  /* ------------------------------------------------------------------ 4 · six places */
  const places = all('.place');
  places.forEach((card) => {
    hide(card, { autoAlpha: 0 });
    hide(one('.place__no', card), { scale: 0, rotation: (k, el) => tilt(el) - 160 });
    hide(one('.place__stage .toy', card), { y: 30, scale: 0.5, autoAlpha: 0, transformOrigin: '50% 80%' });
    hide(all('.place__name, .place__body', card), { y: 14, autoAlpha: 0 });
  });
  const playPlace = (card, delay) => {
    live.wake(card);
    const tl = gsap.timeline({ delay });
    const toy = one('.place__stage .toy', card), no = one('.place__no', card);
    tl.fromTo(card, { y: 80, scale: 0.92, rotation: places.indexOf(card) % 2 ? 3 : -3 }, { y: 0, scale: 1, rotation: 0, autoAlpha: 1, duration: 0.8, ease: 'back.out(1.5)', onComplete: () => settle(card) }, 0)
      .to(toy, { y: 0, scale: 1, autoAlpha: 1, duration: 0.7, ease: 'back.out(2.2)', onComplete: () => settle(toy) }, 0.25)
      .to(no, { scale: 1, rotation: tiltEnd, duration: 0.65, ease: 'back.out(2)', onComplete: () => settle(no) }, 0.32)
      .to(all('.place__name, .place__body', card), { y: 0, autoAlpha: 1, duration: 0.55, ease: 'power3.out', stagger: 0.07 }, 0.35);
  };
  if (places.length) ScrollTrigger.batch(places, { start: 'top 92%', once: true, onEnter: (els) => els.forEach((el, k) => playPlace(el, k * 0.1)) });

  /* ------------------------------------------------------------------ 5 · practical notes */
  const panel = one('.tv-notes');
  if (panel) {
    const pack = one('.tv-notes__toy', panel);
    hide(panel, { autoAlpha: 0 });
    hide(pack, { scale: 0, rotation: tilt(pack) - 30, transformOrigin: '50% 90%' });
    once(panel, 'top 92%', () => {
      live.wake(pack);
      gsap.fromTo(panel, { y: 90, scale: 0.95, transformOrigin: '50% 0%' }, { y: 0, scale: 1, autoAlpha: 1, duration: 0.9, ease: 'back.out(1.3)', clearProps: 'transform' });
      gsap.to(pack, { scale: 1, rotation: tiltEnd, duration: 0.8, ease: 'back.out(2.2)', delay: 0.45, onComplete: () => settle(pack) });   // the suitcase lands on the corner
    });
    const notes = all('.note', panel);
    notes.forEach((note) => {
      hide(note, { autoAlpha: 0 });
      hide(one('.note__label', note), { scale: 0, rotation: (k, el) => tilt(el) - 18 });
      hide(all('.chips li, .facts li', note), { scale: 0.4, autoAlpha: 0 });
      hide(all('.note__flag', note), { scale: 0.4, autoAlpha: 0, rotation: tiltEnd });
      hide(all('.note__text', note), { y: 12, autoAlpha: 0 });
      hide(one('.note__toy', note), { scale: 0, rotation: -26, transformOrigin: '50% 88%' });
    });
    ScrollTrigger.batch(notes, {
      start: 'top 94%', once: true,
      onEnter: (els) => els.forEach((note, k) => {
        const label = one('.note__label', note), toy = one('.note__toy', note), flag = all('.note__flag', note);
        live.wake(note);
        const tl = gsap.timeline({ delay: 0.1 + k * 0.1 });
        tl.fromTo(note, { y: 46 }, { y: 0, autoAlpha: 1, duration: 0.7, ease: 'back.out(1.5)', onComplete: () => settle(note) }, 0)
          .to(label, { scale: 1, rotation: tiltEnd, duration: 0.5, ease: 'back.out(2.6)', onComplete: () => settle(label) }, 0.2)
          .to(all('.note__text', note), { y: 0, autoAlpha: 1, duration: 0.5, ease: 'power3.out' }, 0.3)
          .to(all('.chips li, .facts li', note), { scale: 1, autoAlpha: 1, duration: 0.42, ease: 'back.out(2.6)', stagger: 0.055 }, 0.32)
          .to(flag, { scale: 1, autoAlpha: 1, duration: 0.5, ease: 'back.out(2.4)', onComplete: () => settle(flag) }, 0.45);
        if (toy) tl.to(toy, { scale: 1, rotation: 0, duration: 0.7, ease: 'back.out(2.3)', onComplete: () => settle(toy) }, 0.4);   // the toy hops onto its card
      }),
    });
  }
}
