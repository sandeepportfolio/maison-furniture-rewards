// The four event stops (#sangeet, #haldi, #wedding, #reception): the copy beside each island.
//
// Staged (the 3D world is there): every block of copy owns one paused timeline that pops its pieces in:
// the date sticker with a rolling numeral, the day tiles, the title letter by letter, the mood line, the
// tiles tipping up, the button. The frame loop plays it when the stop arrives and reverses it, faster,
// just before the camera leaves for the next island (world.js: it leaves at 86% of a stop and has settled
// by 12% of the next).
// The wedding has five blocks in one place (the intro and four ritual captions) switched by WEDDING_BEATS.
// The captions share one frame and one step chip that never leaves: its numeral rolls 1, 2, 3, 4, its bar
// is the scroll's own playhead and its tag flips, while the plaques pass each other like cards on a rail
// (the old one is gone before the new one shows). The pieces drift a few pixels against each other while
// a stop holds.
// Flow (no WebGL): the same timelines play once as each block scrolls into view; every caption keeps its
// own chip.
// Reduced motion: nothing moves; the wedding's blocks simply swap.
// The markup and css/sections/events.css already show everything; hidden start states live only in the
// timelines built here.
import { WEDDING_BEATS } from '../lib/beats.js';

// All three are scroll distances in viewport heights, so they mean the same thing whatever a stop's length:
const IN = 0.17;         // the copy arrives when its pin is this far from being fully in (sample.progress 0.08 between two stops)
const OUT = 0.2;         // ...and leaves this far before the pin lets go, a moment before the camera sets off
const LAST = 0.12;       // the wedding's last caption holds on a little longer
const BEATS = ['intro', 'jeelakarra', 'mangalya', 'talambralu', 'saptapadi'];
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

/** One face of a rolling strip. The figure is drawn by CSS from data-v, so it is never part of what a visitor selects or copies. */
const face = (v) => { const n = make('span'); n.dataset.v = v; return n; };

/** Turn a numeral into a short vertical strip that can roll up to its value (the real value stays readable). */
function prepRoll(el) {
  const to = parseInt(el.dataset.roll, 10);
  if (!Number.isFinite(to) || el.querySelector('.event__roll-strip')) return;
  const text = el.textContent.trim();
  const values = el.closest('.ritual') ? [to > 1 ? String(to - 1) : '\u00a0', text] : [to - 3, to - 2, to - 1].map(String).concat(text);
  const strip = make('span', 'event__roll-strip');
  strip.setAttribute('aria-hidden', 'true');
  values.forEach((v) => strip.appendChild(face(v)));
  el.textContent = '';
  el.append(make('span', 'sr-only', text), strip);
}

/**
 * Set a Latin word letter by letter so the letters can arrive one at a time. The word itself stays in one
 * piece for assistive technology and for copying. Never used on Telugu.
 */
function prepChars(el) {
  if (el.querySelector('.event__chars') || el.lang === 'te' || el.closest('[lang="te"]')) return;
  const text = el.textContent.trim();
  if (!text) return;
  const row = make('span', 'event__chars');
  row.setAttribute('aria-hidden', 'true');
  text.split(/\s+/).forEach((word, i) => {                    // whole words wrap ("Meet &" / "Greet"), letters never do
    if (i) row.append(' ');
    const w = make('span', 'event__w');
    for (const ch of word) w.appendChild(make('span', 'event__ch', ch));
    row.appendChild(w);
  });
  // the parts that data-short leaves out are marked; CSS drops them where the title has one tight line (phones)
  const short = (el.dataset.short || '').split(/\s+/).filter(Boolean), bare = (t) => t.replace(/,$/, '');
  const parts = Array.from(row.children);
  if (short.length && short.every((t) => parts.some((w) => bare(w.textContent) === t))) {
    parts.forEach((w) => {
      if (!short.includes(bare(w.textContent))) w.classList.add('is-extra');
      else if (w.textContent.endsWith(',')) w.lastChild.classList.add('is-extra');
    });
  }
  el.textContent = '';
  el.append(make('span', 'sr-only', text), row);
  const title = el.closest('.event__title');
  if (title) title.classList.add('is-split');
}

/**
 * Letters set one by one lose the typeface's kerning (in Bricolage: "ee", "ed", "ec" and a few more). Measure
 * each pair in the live face and give it back as a margin in em, so the split title is the designed word
 * at every size. Reads first, writes after.
 */
function kernChars(words) {
  const jobs = [];
  words.flatMap((el) => Array.from(el.querySelectorAll('.event__w'))).forEach((w) => {
    const chars = Array.from(w.querySelectorAll('.event__ch'));
    if (chars.length < 2) return;
    const probe = (t) => { const p = make('span', '', t); p.style.cssText = 'position:absolute;left:0;top:0;white-space:pre;visibility:hidden;pointer-events:none'; w.appendChild(p); return p; };
    const solo = chars.map((c) => probe(c.textContent)), pair = chars.slice(1).map((c, i) => probe(chars[i].textContent + c.textContent));
    jobs.push({ w, chars, solo, pair });
  });
  jobs.forEach((j) => {
    const fs = parseFloat(getComputedStyle(j.w).fontSize) || 1;
    const one = j.solo.map((p) => p.getBoundingClientRect().width), two = j.pair.map((p) => p.getBoundingClientRect().width);
    j.kern = two.map((v, i) => (v - one[i] - one[i + 1]) / fs);
  });
  jobs.forEach((j) => {
    j.solo.concat(j.pair).forEach((p) => p.remove());
    j.kern.forEach((k, i) => { j.chars[i + 1].style.marginLeft = Math.abs(k) > 0.0008 ? `${k.toFixed(4)}em` : ''; });
  });
}

/**
 * A piece pops: it becomes visible almost at once and its transform lands with a springy overshoot.
 * `from.rotation` is relative to the piece's own resting tilt (stickers are tilted in CSS with `rotate`,
 * which GSAP folds into its transform the first time it reads the element). Values may be functions.
 */
function pop(gsap, tl, targets, from, to, at) {
  const list = (Array.isArray(targets) ? targets : [targets]).filter(Boolean);
  if (!list.length) return;
  const stagger = to.stagger || 0;
  const tilt = new Map(list.map((el) => [el, Number(gsap.getProperty(el, 'rotation')) || 0]));
  const spin = from.rotation || 0;
  const turn = typeof spin === 'function' ? spin : () => spin;
  tl.fromTo(list, { opacity: 0 }, { opacity: 1, duration: 0.16, ease: 'none', stagger }, at);
  tl.fromTo(list, { ...from, rotation: (i, el) => tilt.get(el) + turn(i, el) }, { x: 0, yPercent: 0, scale: 1, rotationX: 0, ease: 'back.out(1.7)', ...to, rotation: (i, el) => tilt.get(el) }, at);
}

/** The pop-in of an event's main block. Returns the paused timeline and everything it touches. */
function introTimeline(gsap, b, { dir, portrait, single }) {
  const el = b.el;
  const one = (s) => el.querySelector(s), all = (s) => Array.from(el.querySelectorAll(s));
  const sx = portrait ? 0 : -46 * dir;                      // landscape: pieces arrive from the copy's own side
  const date = one('.event__date'), strip = one('.event__date .event__roll-strip'), day = one('.event__day'), tiles = all('.event__tiles > i');
  const letters = all('.event__ch'), words = letters.length ? [] : all('.event__the, .event__word'), aka = one('.event__aka'), mood = one('.event__mood');
  const slots = all('.event__slot');                         // Saturday and Sunday: the day's running order
  const cards = single ? all('.event__cards') : all('.event__card'), dots = all('.event__dots > i'), cta = one('.event__cta');
  const tl = gsap.timeline({ paused: true });
  pop(gsap, tl, date, { scale: 0.3, rotation: -16 * dir, x: sx }, { duration: 0.55, ease: 'back.out(2)' }, 0);
  if (strip) tl.fromTo(strip, { yPercent: 0 }, { yPercent: -75, duration: 1.05, ease: 'back.out(1.25)' }, 0.08);
  pop(gsap, tl, day, { scale: 0.5, x: sx * 0.7 }, { duration: 0.5 }, 0.1);
  if (tiles.length) tl.fromTo(tiles, { scale: 0, yPercent: -140 }, { scale: 1, yPercent: 0, duration: 0.42, ease: 'back.out(3)', stagger: 0.07 }, 0.3);
  // the title, one letter at a time ("The" first on the wedding): each rises, untwists and lands with a bounce
  if (letters.length) {
    tl.fromTo(letters, { opacity: 0 }, { opacity: 1, duration: 0.12, ease: 'none', stagger: 0.035 }, 0.14);
    tl.fromTo(letters, { yPercent: 60, rotation: (i) => (i % 2 ? 8 : -8), scale: 0.78 }, { yPercent: 0, rotation: 0, scale: 1, duration: 0.62, ease: 'back.out(2.2)', stagger: 0.035 }, 0.14);
  }
  pop(gsap, tl, words, { yPercent: 52, scale: 0.62, rotation: 7 * dir }, { duration: 0.8, ease: 'back.out(2)', stagger: 0.1 }, 0.14);
  pop(gsap, tl, aka, { scale: 0, rotation: 34 }, { duration: 0.6, ease: 'back.out(2.4)' }, 0.56);
  pop(gsap, tl, mood, { yPercent: 55, x: sx * 0.5 }, { duration: 0.6, ease: 'back.out(1.4)' }, 0.4);
  pop(gsap, tl, cards, { rotationX: -82, yPercent: 26, transformOrigin: '50% 100%' }, { duration: 0.72, ease: 'back.out(1.6)', stagger: 0.11 }, 0.52);   // tiles tip up (perspective comes from the CSS)
  if (dots.length) tl.fromTo(dots, { scale: 0 }, { scale: 1, duration: 0.4, ease: 'back.out(3)', stagger: 0.055 }, 0.88);
  pop(gsap, tl, slots, { x: 26 * dir, scale: 0.94 }, { duration: 0.5, ease: 'back.out(1.6)', stagger: 0.09 }, 0.78);   // ...and the day's hours line up inside theirs
  pop(gsap, tl, cta, { scale: 0.5, rotation: -7 * dir }, { duration: 0.55, ease: 'back.out(2.2)' }, single ? 0.2 : 0.76);
  return { tl, targets: [date, strip, day, ...tiles, ...letters, ...words, aka, mood, ...all('.event__cards'), ...all('.event__card'), ...dots, ...slots, cta].filter(Boolean) };
}

/**
 * The pop-in of one ritual caption: the Telugu plaque (whole, never split), the name, the lines. They come
 * from below when the page is moving down and from above when it is moving up (`b.dy`, read again each
 * time the caption is shown afresh). Without the shared chip (flow mode) the caption's own chip and tag
 * lead the way.
 */
function ritualTimeline(gsap, b, { dir, portrait, shared }) {
  const one = (s) => b.el.querySelector(s);
  const sx = portrait ? 0 : -40 * dir;
  const dy = () => b.dy || 1;
  const step = one('.ritual__step'), strip = one('.ritual__step .event__roll-strip'), tag = one('.ritual__tag'), te = one('.ritual__te'), name = one('.ritual__name'), text = one('.ritual__text');
  const tl = gsap.timeline({ paused: true });
  let at = 0;
  if (!shared) {
    pop(gsap, tl, step, { scale: 0.4, x: sx }, { duration: 0.5, ease: 'back.out(2)' }, 0);
    if (strip) tl.fromTo(strip, { yPercent: 0 }, { yPercent: -50, duration: 0.7, ease: 'back.out(1.6)' }, 0.12);
    pop(gsap, tl, tag, { scale: 0.7, x: -22 }, { duration: 0.45 }, 0.12);
    at = 0.14;
  }
  pop(gsap, tl, te, { scale: 0.5, rotation: () => -9 * dy(), yPercent: () => 46 * dy() }, { duration: 0.75, ease: 'back.out(2)' }, at);
  pop(gsap, tl, name, { yPercent: () => 85 * dy(), x: sx * 0.4 }, { duration: 0.55, ease: 'back.out(1.5)' }, at + 0.18);
  pop(gsap, tl, text, { yPercent: () => 30 * dy() }, { duration: 0.6, ease: 'power3.out' }, at + 0.3);
  return { tl, targets: (shared ? [te, name, text] : [step, strip, tag, te, name, text]).filter(Boolean) };
}

/** The pop-in of the wedding's shared step chip and its tag. */
function chipTimeline(gsap, c, { dir, portrait }) {
  const sx = portrait ? 0 : -40 * dir;
  const tl = gsap.timeline({ paused: true });
  pop(gsap, tl, c.step, { scale: 0.4, x: sx }, { duration: 0.5, ease: 'back.out(2)' }, 0);
  pop(gsap, tl, c.tags, { scale: 0.7, x: -22 }, { duration: 0.45 }, 0.12);
  return { tl, targets: [c.step, c.tags] };
}

/**
 * One chip row for all four captions: "n of 4" with a numeral that rolls, a four-part bar and the tag.
 * It is a picture of what each caption's own row already says, so it is hidden from assistive technology.
 */
function buildChip(gsap, stop) {
  const box = stop.el.querySelector('.rituals');
  const items = stop.blocks.filter((b) => b.kind === 'ritual');
  if (!box || !items.length) return null;
  const n = items.length;
  const el = make('p', 'ritual__meta rituals__meta');
  el.setAttribute('aria-hidden', 'true');
  const step = make('span', 'ritual__step nums'), count = make('span'), roll = make('b', 'event__roll'), strip = make('span', 'event__roll-strip'), bar = make('i', 'ritual__bar');
  ['\u00a0'].concat(items.map((b, i) => String(i + 1))).forEach((v) => strip.appendChild(face(v)));
  roll.appendChild(strip);
  count.append(roll, ` of ${n}`);
  const fills = items.map(() => { const seg = make('i'), fill = make('b'); seg.appendChild(fill); bar.appendChild(seg); return fill; });
  step.append(count, bar);
  const tags = make('span', 'rituals__tags');
  const tagEls = items.map((b) => { const src = b.el.querySelector('.ritual__tag'); const t = make('span', 'ritual__tag', src ? src.textContent : ''); tags.appendChild(t); return t; });
  el.append(step, tags);
  box.prepend(el);
  box.classList.add('has-chip');
  gsap.set(fills, { xPercent: -104 });
  gsap.set(tagEls, { opacity: 0 });
  return {
    kind: 'chip', el, box, step, strip, tags, tagEls, n, segs: fills.map((f) => f.parentNode),
    fill: fills.map((f) => gsap.quickSetter(f, 'xPercent')), level: fills.map(() => 0),
    slot: (k) => (-100 * k) / (n + 1),                      // the strip's offset that shows numeral k (0: blank)
    at: 0, on: false, tl: null, targets: [], wait: null,
  };
}

/** Which of the wedding's five blocks owns hold h (0..1 across the pinned scene). */
function keyForHold(h) {
  for (let i = 0; i < BEATS.length - 1; i++) {
    if (h < (WEDDING_BEATS[BEATS[i]][1] + WEDDING_BEATS[BEATS[i + 1]][0]) / 2) return i;
  }
  return BEATS.length - 1;
}

/** Did this focus come from the keyboard? (Older engines: assume so.) */
function byKeyboard(el) {
  try { return el.matches(':focus-visible'); } catch (e) { return true; }
}

export function init(app) {
  const { gsap, ScrollTrigger, reduced, root } = app;
  const els = Array.from(document.querySelectorAll('.event'));
  if (!els.length) return;

  const mqPortrait = window.matchMedia('(max-aspect-ratio: 85/100)');
  // the same query as the "one tight tile" block in events.css: there the two facts are one piece
  const mqSingle = window.matchMedia('(max-aspect-ratio: 85/100) and (max-width: 599px), (min-aspect-ratio: 85/100) and (max-width: 1199px), (min-aspect-ratio: 85/100) and (max-width: 1339px) and (max-height: 760px), (min-aspect-ratio: 85/100) and (max-height: 640px)');
  let staged = !root.classList.contains('no-webgl');

  // ---------- describe every stop ----------
  const stops = els.map((el) => {
    const dir = el.dataset.subject === 'left' ? -1 : 1;      // +1: copy on the left, island on the right
    const blocks = [];
    const copy = el.querySelector('.event__copy');
    if (copy) blocks.push({ el: copy, kind: 'intro', on: false, shown: false, tl: null, targets: [], wait: null, exit: null, dy: 1 });
    el.querySelectorAll('.ritual').forEach((li) => blocks.push({ el: li, kind: 'ritual', beat: li.dataset.beat, on: false, shown: false, tl: null, targets: [], wait: null, exit: null, dy: 1 }));
    return { el, id: el.dataset.chapter, dir, blocks, key: null, wedding: blocks.length > 1, chip: null };
  });

  // ---------- reduced motion: everything is simply there; only the wedding has to swap its five blocks ----------
  if (reduced) {
    const tight = Array.from(document.querySelectorAll('.event .event__word[data-short]'));   // (set in parts only so phones can use its short form)
    tight.forEach(prepChars);
    kernChars(tight);
    const wedding = stops.find((s) => s.wedding);
    if (!wedding || !staged) return;
    wedding.el.classList.add('is-staged', 'is-on');
    let shown = -1;
    const swap = (key) => {
      if (key === shown) return;
      shown = key;
      wedding.blocks.forEach((b, i) => { b.el.classList.toggle('is-live', i === key); gsap.set(b.el, { opacity: i === key ? 1 : 0 }); });
    };
    swap(0);
    const order = stops.map((s) => s.id);
    app.on('frame', (s) => {                                  // the film is held still, the page still scrolls
      if (!staged) return;
      if (s.id === wedding.id) swap(keyForHold(s.hold));
      else if (order.includes(s.id)) swap(order.indexOf(s.id) < order.indexOf(wedding.id) ? 0 : BEATS.length - 1);
    });
    // keyboard: the calendar and map links live in the intro; focusing one while a caption is showing brings the intro back
    wedding.el.querySelectorAll('.event__copy a').forEach((link) => link.addEventListener('focus', () => {
      if (!staged || shown === 0 || !byKeyboard(link)) return;
      swap(0);
      app.scrollTo(app.anchorY(wedding.el));
    }));
    app.on('nowebgl', () => {
      staged = false;
      wedding.el.classList.remove('is-staged', 'is-on');
      wedding.blocks.forEach((b) => { b.el.classList.remove('is-live'); gsap.set(b.el, { clearProps: 'opacity' }); });
    });
    return;
  }

  // ---------- prepare the markup, then the timelines ----------
  document.querySelectorAll('.event .event__roll').forEach(prepRoll);
  const words = Array.from(document.querySelectorAll('.event .event__the, .event .event__word'));
  words.forEach(prepChars);
  kernChars(words);
  // if the display face is still on its way, the pairs were measured in the fallback: measure again when it lands
  if (document.fonts && document.fonts.status !== 'loaded' && document.fonts.ready) document.fonts.ready.then(() => kernChars(words));
  if (staged) stops.forEach((stop) => { if (stop.wedding) stop.chip = buildChip(gsap, stop); });

  const every = (fn) => stops.forEach((stop) => { stop.blocks.forEach((b) => fn(stop, b)); if (stop.chip) fn(stop, stop.chip); });
  const build = (stop, b) => {
    const opts = { dir: stop.dir, portrait: mqPortrait.matches, single: mqSingle.matches, shared: !!stop.chip };
    const made = b.kind === 'intro' ? introTimeline(gsap, b, opts) : b.kind === 'chip' ? chipTimeline(gsap, b, opts) : ritualTimeline(gsap, b, opts);
    b.tl = made.tl; b.targets = made.targets;
  };
  const unbuild = (b) => {
    if (b.wait) { b.wait.kill(); b.wait = null; }
    if (b.tl) { b.tl.progress(1).kill(); b.tl = null; }
    gsap.set(b.targets, { clearProps: 'transform,opacity' });
    // GSAP parks the CSS `rotate` / `translate` / `scale` of what it animates: hand them back for the next build
    b.targets.forEach((t) => ['rotate', 'translate', 'scale'].forEach((p) => t.style.removeProperty(p)));
  };
  every(build);

  // ---------- on and off ----------
  /** A caption that was sliding out has gone: rewind it and hand its frame back. */
  const endExit = (b) => {
    if (!b.exit) return;
    b.exit.kill(); b.exit = null;
    b.tl.pause(0);
    gsap.set(b.el, { clearProps: 'transform,opacity' });
  };
  /** Bring a block on. `fresh`: a caption taking over from another one starts from the top, from the side it is travelling from. */
  const show = (b, delay = 0, fresh = false) => {
    b.on = true; b.shown = true;
    b.el.classList.add('is-live');
    if (b.wait) b.wait.kill();
    const go = () => {
      b.wait = null;
      endExit(b);
      b.tl.timeScale(1);
      if (b.kind === 'ritual' && (fresh || b.tl.progress() === 0)) b.tl.invalidate().restart(); else b.tl.play();
    };
    if (delay) b.wait = gsap.delayedCall(delay, go); else go();
  };
  /** Take a block off the way it came, faster. */
  const hide = (b) => {
    b.on = false;
    b.el.classList.remove('is-live');
    if (b.wait) { b.wait.kill(); b.wait = null; }
    if (!b.exit) b.tl.timeScale(2.4).reverse();
  };
  /** A caption makes way for the next one: it slides off whole, ahead of the page (up when scrolling down), and is gone in a fifth of a second. */
  const leave = (b, dy) => {
    b.on = false;
    b.el.classList.remove('is-live');
    if (b.wait) { b.wait.kill(); b.wait = null; }
    if (b.exit) return;
    if (b.tl.progress() === 0) return;
    b.tl.pause();
    b.exit = gsap.to(b.el, { y: -34 * dy, opacity: 0, duration: 0.2, ease: 'power2.in', onComplete: () => endExit(b) });
  };

  // ---------- the shared chip ----------
  const tagTo = (c, k, delay) => c.tagEls.forEach((t, i) => {
    if (i === k - 1) gsap.fromTo(t, { opacity: 0, scale: 0.6, x: -12 }, { opacity: 1, scale: 1, x: 0, duration: 0.45, ease: 'back.out(2.2)', delay, overwrite: true });
    else gsap.to(t, { opacity: 0, scale: 0.7, duration: 0.14, ease: 'power2.in', overwrite: true });
  });
  /** Put the chip's numeral and tag where caption k needs them, at once. */
  const chipSnap = (c) => {
    gsap.killTweensOf([c.strip, ...c.tagEls]);
    gsap.set(c.strip, { yPercent: c.slot(c.at) });
    gsap.set(c.tagEls, { opacity: (i) => (i === c.at - 1 ? 1 : 0), scale: 1, x: 0 });
  };
  /** k = 0: no caption is on stage, the chip leaves. k = 1..n: it shows that caption, arriving first if it has to. */
  function chipTo(c, k, delay = 0) {
    const pending = !!c.wait;
    c.at = k;
    c.segs.forEach((seg, i) => seg.classList.toggle('is-now', i === k - 1));
    if (c.wait) { c.wait.kill(); c.wait = null; }
    if (!k) { c.on = false; c.tl.timeScale(2.4).reverse(); return; }
    if (c.on && !pending) {                                   // caption to caption: it stays, the numeral rolls and the tag flips
      gsap.to(c.strip, { yPercent: c.slot(k), duration: 0.6, ease: 'back.out(1.8)', overwrite: true });
      tagTo(c, k, 0.16);
      return;
    }
    c.on = true;
    const go = () => {
      c.wait = null;
      chipSnap(c);
      c.tl.timeScale(1).play();
      gsap.fromTo(c.strip, { yPercent: c.slot(k - 1) }, { yPercent: c.slot(k), duration: 0.7, ease: 'back.out(1.6)', delay: 0.12 });
    };
    if (delay) c.wait = gsap.delayedCall(delay, go); else go();
  }
  /** The bar is the scroll's playhead: finished captions are full, the current one fills from a fifth, the rest wait. Eased a little so jumps read as motion. */
  function scrub(stop, s) {
    const c = stop.chip;
    const cur = stop.key ? stop.key - 1 : -1;
    for (let i = 0; i < c.n; i++) {
      let to = 0;
      if (i < cur) to = 1;
      else if (i === cur) { const [a, z] = WEDDING_BEATS[BEATS[i + 1]]; to = 0.2 + 0.8 * clamp((s.hold - a) / (z - a)); }
      let v = c.level[i];
      if (v === to) continue;
      v += (to - v) * 0.2;
      if (Math.abs(to - v) < 0.004) v = to;
      c.level[i] = v;
      c.fill[i](-104 * (1 - v));                             // (a hair past empty: no sliver at the rounded end)
    }
  }

  // ---------- small parallax ----------
  const setter = (el, prop) => (el ? gsap.quickSetter(el, prop, 'px') : null);
  const dpr = Math.min(3, Math.max(1, Math.round(window.devicePixelRatio || 1)));
  const snap = (v) => Math.round(v * dpr) / dpr;             // whole device pixels keep the type crisp
  every((stop, b) => {
    const one = (q) => b.el.querySelector(q);
    if (b.kind === 'intro') {
      b.drift = [[setter(one('.event__meta'), 'y'), 16], [setter(one('.event__title'), 'y'), 11], [setter(one('.event__mood'), 'y'), 6], [setter(one('.event__cards'), 'y'), 2]].filter((d) => d[0]);
      b.slide = setter(one('.event__title'), 'x');
    } else if (b.kind === 'ritual') {
      b.drift = [[setter(one('.ritual__names'), 'y'), 5]].filter((d) => d[0]);
      b.slide = setter(one('.ritual__names'), 'x');
    } else {
      b.drift = [];                                           // the chip row is the fixed point the captions move against
      b.slide = null;
    }
  });
  function drift(stop, s, vh) {
    const b = stop.blocks[stop.key];
    const amp = mqPortrait.matches ? 0.35 : clamp(vh / 900, 0.4, 1);   // short screens have tighter gaps: less travel
    let k;
    if (b.kind === 'intro') k = stop.wedding ? clamp(s.hold / WEDDING_BEATS.intro[1]) * 2 - 1 : s.hold * 2 - 1;
    else {
      const [a, z] = WEDDING_BEATS[b.beat];
      k = clamp((s.hold - a) / (z - a)) * 2 - 1;
    }
    b.drift.forEach(([set, f]) => set(snap(-k * f * amp)));
    if (b.slide) b.slide(snap(k * 8 * amp * stop.dir));
  }
  const settle = (b) => { b.drift.forEach(([set]) => set(0)); if (b.slide) b.slide(0); };

  // ---------- flow mode (no WebGL): reveal each block once as it scrolls into view ----------
  const toFlow = () => {
    stops.forEach((stop) => {
      stop.el.classList.remove('is-staged', 'is-on');
      stop.key = null;
      const c = stop.chip;
      if (c) {                                                // every caption gets its own chip back
        gsap.killTweensOf([c.strip, ...c.tagEls]);
        unbuild(c);
        c.el.remove();
        c.box.classList.remove('has-chip');
        stop.chip = null;
      }
      stop.blocks.forEach((b) => {
        b.el.classList.remove('is-live');
        if (b.wait) { b.wait.kill(); b.wait = null; }
        endExit(b);
        b.on = false; b.shown = false;
        settle(b);
        if (c && b.kind === 'ritual') { unbuild(b); build(stop, b); }
        b.tl.pause(0);
        ScrollTrigger.create({ trigger: b.el, start: 'top 80%', once: true, onEnter: () => { b.shown = true; b.tl.timeScale(1).play(); } });
      });
    });
  };

  // ---------- staged mode: the frame loop decides which block is on ----------
  const chapters = (app.journey && app.journey.chapters) || [];
  stops.forEach((stop) => { stop.ch = chapters.find((c) => c.id === stop.id) || null; });
  function keyFor(stop, s, y, vh) {
    if (s.id !== stop.id) return null;
    const c = stop.ch;
    if (c) {
      if (y < c.start - IN * vh) return null;                             // its pin is still sliding in
      if (y > c.end - (stop.wedding ? LAST : OUT) * vh) return null;      // ...or about to let go
    } else if (s.progress < 0.08 || s.progress > 0.85) return null;
    return stop.wedding ? keyForHold(s.hold) : 0;
  }
  function switchTo(stop, key, down) {
    const prev = stop.key;
    stop.key = key;
    const a = prev != null ? stop.blocks[prev] : null, b = key != null ? stop.blocks[key] : null;
    const swap = !!(a && b && a.kind === 'ritual' && b.kind === 'ritual');   // caption to caption
    const dy = a && b ? (key > prev ? 1 : -1) : (down ? 1 : -1);             // +1: the page is moving down
    if (a) { if (swap) leave(a, dy); else hide(a); }
    if (b) { b.dy = dy; show(b, swap ? 0.24 : a ? 0.2 : 0, swap); }
    if (stop.chip) chipTo(stop.chip, b && b.kind === 'ritual' ? key : 0, a ? 0.2 : 0);
    stop.el.classList.toggle('is-on', key != null);
  }

  if (staged) stops.forEach((stop) => stop.el.classList.add('is-staged')); else toFlow();

  let lastY = window.scrollY;
  app.on('frame', (s) => {
    if (!staged) return;
    const y = window.scrollY, vh = window.innerHeight;       // main.js has just read these: no extra layout
    const down = y >= lastY;
    lastY = y;
    for (const stop of stops) {
      const key = keyFor(stop, s, y, vh);
      if (key !== stop.key) switchTo(stop, key, down);
      if (stop.key != null) drift(stop, s, vh);
      if (stop.chip) scrub(stop, s);
    }
  });

  // the world can go away mid-visit (context lost): fall back to the painted panels
  app.on('nowebgl', () => { if (staged) { staged = false; toFlow(); } });

  // entry directions and the one-tile layout depend on the screen's shape: rebuild when it changes
  const rebuild = () => {
    stops.forEach((stop) => stop.el.classList.remove('is-on'));      // idle loops off while GSAP re-reads resting poses
    every((stop, b) => {
      endExit(b);
      unbuild(b);
      build(stop, b);
      b.tl.progress(staged ? (b.on ? 1 : 0) : (b.shown ? 1 : 0));
      if (b.kind === 'chip') chipSnap(b);
    });
    stops.forEach((stop) => stop.el.classList.toggle('is-on', staged && stop.key != null));
  };
  [mqPortrait, mqSingle].forEach((mq) => mq.addEventListener && mq.addEventListener('change', rebuild));

  // keyboard: a calendar or map link that is focused while its stop is off stage brings the stop on
  stops.forEach((stop) => {
    stop.el.querySelectorAll('.event__copy a').forEach((link) => link.addEventListener('focus', () => {
      if (!staged || stop.blocks[0].on || !byKeyboard(link)) return;
      app.scrollTo(app.anchorY(stop.el));
    }));
  });
}
