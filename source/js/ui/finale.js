// #finale — the night island, its two beats of copy, the closing actions and the footer's motion switch
// (docs/BRIEF.md §5).
//
// Staged (the 3D world is there): two beats share the top of the frame and the scroll is their playhead.
//   star   (hold about 0.05 → 0.45)  the Telugu plaque with its pair of sparkles, the romanised name, one line
//   until  (hold about 0.55 → 1)     "Until February", the names, the date and place, the buttons
// Each beat is one paused timeline of springy pops. Every frame the scroll says how far through its
// timeline a beat should be, and the playhead follows at no more than a natural speed: scrolled slowly,
// the pieces assemble under the finger; flicked, they still pop in rhythm instead of jumping. The beat
// that leaves goes first and faster, so the two never sit on top of each other.
// When the footer arrives at the very end the pin is pushed up; the copy slides down inside it by the
// same amount, so it stays where it was above the island.
// The frame handler reads nothing from the document: the scroll position comes with the frame's sample
// (sample.units) and the journey's own cached measurements, and it does no work at all while another
// stop of the world is on screen.
// Flow (no WebGL): the same timelines play once as each beat scrolls into view.
// Reduced motion: nothing here runs; css/sections/finale.css lays both beats out in normal flow.
// The markup and the stylesheet already show everything; hidden start states live only in the timelines.

const BEATS = {
  star: { in: [-0.07, 0.09], out: [0.41, 0.5] },      // in "hold" units; a little before 0 the pin is still landing
  until: { in: [0.52, 0.68], out: null },
};
const RATE_IN = 1.15;    // the fastest a beat may assemble, relative to its natural speed
const RATE_OUT = 2.6;    // ...and clear the stage
const MESSAGE = 'Srinivas and Thapaswini are getting married on Sunday, 14 February 2027, at Samrajya Resorts, Nunna, Vijayawada. Here is the invitation:';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ramp = (v, a, b) => clamp((v - a) / (b - a));
const lerp = (a, b, t) => a + (b - a) * t;

export function init(app) {
  const root = document.getElementById('finale');
  initActions(root);
  initMotionSwitch(app);
  if (!root || app.reduced) return;
  try {
    initBeats(app, root);
  } catch (e) {
    console.error('[ui:finale] beats', e);
    root.classList.remove('is-staged');
    app.gsap.set(root.querySelectorAll('.finale__stage, .finale__stage *, .finale__scrim'), { clearProps: 'opacity,visibility,transform' });
  }
}

/* ------------------------------------------------------------------ the two beats */

/**
 * A piece pops: it becomes visible almost at once and its transform lands with a springy overshoot.
 * `from.rotation` is relative to the piece's own resting tilt.
 */
function pop(gsap, tl, targets, from, to, at) {
  const list = (Array.isArray(targets) ? targets : [targets]).filter(Boolean);
  if (!list.length) return;
  const stagger = to.stagger || 0;
  const tilt = new Map(list.map((el) => [el, Number(gsap.getProperty(el, 'rotation')) || 0]));
  const spin = from.rotation || 0;
  tl.fromTo(list, { opacity: 0 }, { opacity: 1, duration: 0.16, ease: 'none', stagger }, at);
  tl.fromTo(list, { ...from, rotation: (i, el) => tilt.get(el) + spin }, { x: 0, yPercent: 0, scale: 1, ease: 'back.out(1.7)', ...to, rotation: (i, el) => tilt.get(el) }, at);
}

/** Turn the date's numeral into a short strip that rolls up to its value (the real value stays readable). */
function prepRoll(el) {
  const to = parseInt(el.dataset.roll, 10);
  if (!Number.isFinite(to) || el.querySelector('.finale__roll-strip')) return;
  const text = el.textContent.trim();
  const strip = document.createElement('span');
  strip.className = 'finale__roll-strip';
  strip.setAttribute('aria-hidden', 'true');
  [to - 3, to - 2, to - 1].map(String).concat(text).forEach((v) => { const s = document.createElement('span'); s.textContent = v; strip.appendChild(s); });
  const sr = document.createElement('span');
  sr.className = 'sr-only';
  sr.textContent = text;
  el.textContent = '';
  el.append(sr, strip);
}

/** Set a sentence word by word (Latin text only): the words can then arrive in rhythm. The sentence stays readable as one. */
function prepWords(el) {
  if (!el || el.querySelector('.finale__say-w')) return;
  const text = el.textContent.trim().replace(/\s+/g, ' ');
  const sr = document.createElement('span');
  sr.className = 'sr-only';
  sr.textContent = text;
  const view = document.createElement('span');
  view.setAttribute('aria-hidden', 'true');
  text.split(' ').forEach((w, i) => {
    if (i) view.appendChild(document.createTextNode(' '));
    const s = document.createElement('span');
    s.className = 'finale__say-w';
    s.textContent = w;
    view.appendChild(s);
  });
  el.textContent = '';
  el.append(sr, view);
}

function starTimeline(gsap, el) {
  const one = (s) => el.querySelector(s), all = (s) => Array.from(el.querySelectorAll(s));
  const tl = gsap.timeline({ paused: true });
  pop(gsap, tl, one('.finale__te'), { scale: 0.5, rotation: -9, yPercent: 34 }, { duration: 0.75, ease: 'back.out(2)' }, 0);
  const pair = all('.finale__pair > i');
  if (pair.length) tl.fromTo(pair, { scale: 0, rotation: -140 }, { scale: 1, rotation: 0, duration: 0.55, ease: 'back.out(3)', stagger: 0.1 }, 0.32);
  pop(gsap, tl, one('.finale__roman'), { yPercent: 70, scale: 0.8 }, { duration: 0.55, ease: 'back.out(1.6)' }, 0.24);
  const words = all('.finale__say-w');
  if (words.length) {
    tl.fromTo(words, { opacity: 0 }, { opacity: 1, duration: 0.14, ease: 'none', stagger: 0.032 }, 0.44);
    tl.fromTo(words, { yPercent: 85 }, { yPercent: 0, duration: 0.46, ease: 'back.out(1.8)', stagger: 0.032 }, 0.44);
  } else pop(gsap, tl, one('.finale__say'), { yPercent: 40 }, { duration: 0.6 }, 0.44);
  return tl;
}

function untilTimeline(gsap, el, slide) {
  const one = (s) => el.querySelector(s), all = (s) => Array.from(el.querySelectorAll(s));
  const tl = gsap.timeline({ paused: true });
  const words = all('.finale__word'), names = all('.finale__name');
  // each word grows from the edge it shares with the other (transform-origin in the stylesheet), so the
  // space between them is the same at every point of the scroll
  pop(gsap, tl, words[0], { yPercent: 52, scale: 0.62, rotation: -7 }, { duration: 0.8, ease: 'back.out(2)' }, 0);
  pop(gsap, tl, words.slice(1), { yPercent: 52, scale: 0.62, rotation: 7 }, { duration: 0.8, ease: 'back.out(2)', stagger: 0.1 }, 0.1);
  pop(gsap, tl, one('.finale__line'), { yPercent: 70 }, { duration: 0.5, ease: 'back.out(1.6)' }, 0.3);
  // the two names close in on the ampersand: a short way on phones, where a longer slide would start off screen
  pop(gsap, tl, names[0], { x: -slide, yPercent: 40 }, { duration: 0.6, ease: 'back.out(1.6)' }, 0.38);
  pop(gsap, tl, names[1], { x: slide, yPercent: 40 }, { duration: 0.6, ease: 'back.out(1.6)' }, 0.38);
  pop(gsap, tl, one('.finale__amp'), { scale: 0, rotation: -200 }, { duration: 0.7, ease: 'back.out(2.4)' }, 0.48);
  pop(gsap, tl, one('.finale__pill--date'), { scale: 0.3, rotation: -16 }, { duration: 0.55, ease: 'back.out(2)' }, 0.56);
  const strip = one('.finale__roll-strip');
  if (strip) tl.fromTo(strip, { yPercent: 0 }, { yPercent: -75, duration: 0.95, ease: 'back.out(1.3)' }, 0.62);
  pop(gsap, tl, one('.finale__pill--place'), { scale: 0.5, x: 22 }, { duration: 0.5 }, 0.64);
  pop(gsap, tl, all('.finale__act').filter((a) => !a.hidden), { scale: 0.5, yPercent: 60 }, { duration: 0.55, ease: 'back.out(2.2)', stagger: 0.08 }, 0.72);
  return tl;
}

function initBeats(app, root) {
  const { gsap, ScrollTrigger } = app;
  const stage = root.querySelector('.finale__stage');
  const scrim = root.querySelector('.finale__scrim');
  if (!stage) return;

  root.querySelectorAll('.finale__roll').forEach(prepRoll);
  prepWords(root.querySelector('.finale__say'));

  const beats = Object.keys(BEATS).map((name) => {
    const el = root.querySelector(`[data-beat="${name}"]`);
    if (!el) return null;
    const tl = name === 'star' ? starTimeline(gsap, el) : untilTimeline(gsap, el, window.innerWidth < 600 ? 14 : 46);
    return { name, el, tl, win: BEATS[name], dur: tl.duration(), cur: 0, live: false, setY: gsap.quickSetter(el, 'y', 'px'), y: 0 };
  }).filter(Boolean);
  if (!beats.length) return;

  const setStage = gsap.quickSetter(stage, 'y', 'px');
  const setScrim = scrim ? gsap.quickSetter(scrim, 'opacity') : null;
  let staged = false, over = 0, veil = -1;

  const toStaged = () => {
    staged = true;
    root.classList.add('is-staged');
    beats.forEach((b) => { b.tl.pause(0); b.cur = 0; b.live = false; b.el.classList.remove('is-live'); });
    if (setScrim) { setScrim(0); veil = 0; }
  };
  // no 3D world: the page is in normal flow, and each beat pops in once as it scrolls into view
  const toFlow = () => {
    staged = false;
    root.classList.remove('is-staged');
    setStage(0); over = 0;
    if (scrim) gsap.set(scrim, { clearProps: 'opacity' });
    beats.forEach((b) => {
      b.setY(0); b.y = 0; b.cur = 0; b.live = false;
      b.el.classList.remove('is-live');
      b.tl.pause(0);
      ScrollTrigger.create({ trigger: b.el, start: 'top 80%', once: true, onEnter: () => b.tl.timeScale(1).play() });
    });
  };
  if (app.root.classList.contains('no-webgl')) toFlow(); else toStaged();
  app.on('nowebgl', () => { if (staged) toFlow(); });

  // ---------- the scroll is the playhead ----------
  // The journey keeps each chapter's measurements up to date (c.top, c.height, c.start, c.end); its own
  // viewport height is c.top + c.height - c.end, and sample.units counts the scroll in those. Together they
  // give the position without touching the document, including the stretch before the pin has landed
  // (hold < 0) and the footer's push at the very end (hold > 1), where sample.hold itself stays clamped.
  const chapter = app.journey ? app.journey.chapters.find((c) => c.id === 'finale') : null;
  let last = gsap.ticker.time;
  app.on('frame', (sample) => {
    const now = gsap.ticker.time;
    const dt = clamp(now - last, 0, 0.2);
    last = now;
    if (!staged || !chapter || !sample) return;
    const idle = over === 0 && beats.every((b) => b.cur === 0);
    if (sample.id !== 'finale' && idle) return;              // another stop is on screen and nothing of ours is showing
    const c = chapter;
    const span = c.end - c.start;
    if (!(span > 0)) return;
    const y = sample.units * (c.top + c.height - c.end);
    const h = sample.id === 'finale' ? (y - c.start) / span : -9;   // the journey's "hold", not clamped
    if (h < -1 && idle) return;

    let shown = 0;
    beats.forEach((b, i) => {
      let p = ramp(h, b.win.in[0], b.win.in[1]);
      if (b.win.out) p = Math.min(p, 1 - ramp(h, b.win.out[0], b.win.out[1]));
      const target = p * b.dur;
      if (target > b.cur) {
        const other = beats[1 - i];
        if (!other || other.cur < other.dur * 0.3) b.cur = Math.min(target, b.cur + RATE_IN * dt);   // wait for the other beat to clear
      } else if (target < b.cur) b.cur = Math.max(target, b.cur - RATE_OUT * dt);
      if (b.tl.time() !== b.cur) b.tl.time(b.cur);
      const live = b.cur > b.dur * 0.55;
      if (live !== b.live) { b.live = live; b.el.classList.toggle('is-live', live); }
      shown = Math.max(shown, b.cur / b.dur);
      // a slow drift against the scroll while the beat holds
      const range = b.win.out ? [b.win.in[0], b.win.out[1]] : [b.win.in[0], 1];
      const dy = Math.round(lerp(9, -9, ramp(h, range[0], range[1])) * 10) / 10;
      if (dy !== b.y) { b.y = dy; b.setY(dy); }
    });
    if (setScrim) { const v = Math.round(clamp(shown * 1.6) * 100) / 100; if (v !== veil) { veil = v; setScrim(v); } }

    // the footer pushes the pin up at the very end: the copy stays put above the island
    const o = sample.id === 'finale' ? Math.max(0, Math.round(y - c.end)) : 0;
    if (o !== over) { over = o; setStage(o); }
  });

  // Keyboard: a button that takes focus before its beat has arrived brings the scroll to it.
  const until = beats.find((b) => b.name === 'until');
  if (until) {
    until.el.addEventListener('focusin', () => {
      if (!staged || !app.journey || until.cur >= until.dur * 0.9) return;
      app.scrollTo(app.journey.scrollFor('finale', 0.94));
    });
  }
}

/* ------------------------------------------------------------------ the closing actions */

function legacyCopy(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return !!ok;
  } catch (e) { return false; }
}

function initActions(root) {
  const copy = document.getElementById('share-link');
  const wa = document.getElementById('share-whatsapp');
  const actions = root ? root.querySelector('.finale__actions') : null;
  const status = root ? root.querySelector('.finale__status') : null;
  const pageUrl = () => location.href.split('#')[0];

  // Inside a frame the address belongs to the frame: it is not a link anyone could open, so nothing is shared from there.
  let framed = false;
  try { framed = window.self !== window.top; } catch (e) { framed = true; }
  if (framed) {
    [copy, wa].forEach((el) => { if (el) (el.closest('.finale__act') || el).hidden = true; });
    if (actions) actions.classList.add('is-solo');
    // "Back to the top" is then the only action: it stays in the frame on every screen (on phones it is otherwise in the footer)
    if (root) root.classList.add('is-framed');
    const foot = document.querySelector('.foot');
    if (foot) foot.classList.add('is-framed');
    return;
  }

  if (copy) {
    const label = copy.querySelector('[data-label]');
    if (label && label.children.length === 1) {
      const done = document.createElement('span');
      done.textContent = 'Link copied';
      done.setAttribute('aria-hidden', 'true');
      label.appendChild(done);
    }
    let timer = 0;
    copy.addEventListener('click', async () => {
      const url = pageUrl();
      let ok = false;
      try { await navigator.clipboard.writeText(url); ok = true; } catch (e) { ok = legacyCopy(url); if (ok) copy.focus({ preventScroll: true }); }
      clearTimeout(timer);
      copy.classList.toggle('is-done', ok);
      if (status) {
        status.classList.toggle('sr-only', ok);            // the button itself says "Link copied"; a hint appears only if copying failed
        status.textContent = ok ? 'Link copied' : 'Copy from the address bar';
      }
      timer = setTimeout(() => { copy.classList.remove('is-done'); if (status) status.textContent = ''; }, 2600);
    });
  }

  if (wa) {
    // the link is built when it is about to be used, from the address without its hash
    const build = () => { wa.href = 'https://wa.me/?text=' + encodeURIComponent(MESSAGE + ' ' + pageUrl()); };
    ['click', 'auxclick', 'contextmenu', 'focus', 'pointerenter', 'touchstart'].forEach((type) => wa.addEventListener(type, build, { passive: true }));
  }
}

/* ------------------------------------------------------------------ the footer's "Pause motion" switch */

function initMotionSwitch(app) {
  const btn = document.querySelector('.foot .foot__motion');
  if (!btn) return;
  if (app.reduced) { btn.hidden = true; return; }      // nothing is moving
  let changed = -1;
  const sync = (paused) => { changed = performance.now(); btn.setAttribute('aria-pressed', String(!!paused)); };
  btn.setAttribute('aria-pressed', String(!!app.paused));
  app.on('paused', sync);
  btn.addEventListener('click', () => {
    if (performance.now() - changed < 40) return;       // someone else has just handled this very click
    app.setPaused(!app.paused);
  });
}
