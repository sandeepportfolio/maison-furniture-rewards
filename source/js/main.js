// Boot. The film (the WebGL world) and the page are prepared side by side, and the curtain parts as soon as the first
// island can be drawn and the first view (the hero and the bar) is ready. The sections below the fold are initialised
// in idle time, or at once when the visitor heads for them.
// Everything here is progressive enhancement: the HTML and CSS already show the whole invitation.
import { gsap, ScrollTrigger, SplitText } from './lib/gsap.js';
import Lenis from './lib/lenis.js';
import { detectQuality, openContext } from './engine/quality.js';
import { createJourney } from './engine/journey.js';
import { clamp } from './lib/util.js';

const root = document.documentElement;
const params = new URLSearchParams(location.search);
if (window.__content?.edit) { params.set('reduce', '1'); params.set('skipintro', '1'); }   // the admin's preview frame (docs/ADMIN.md): still, and no opener
else if (location.hash === '#admin') { params.set('nowebgl', '1'); params.set('skipintro', '1'); }   // the admin opens over this page and shows it again in its preview: no second 3D world underneath
const quality = detectQuality(params);
const reduced = quality.reduced;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.now();
const mark = (name) => { try { performance.mark('st-' + name); } catch (e) {} };
const measure = (name, t0) => { try { performance.measure('st-' + name, { start: t0, end: now() }); } catch (e) {} };

const FALLBACK_GROUND = { hero: '#0a0720', sangeet: '#07061c', haldi: '#f7bd2a', wedding: '#1f0710', reception: '#0a1a24', finale: '#2a1b4a' };

// Every dynamic import is written out in full so that a bundler can follow it.
const LOAD = {
  film: () => import('./engine/film.js'),
  three: () => import('./lib/three.js'),
  reveal: () => import('./ui/reveal.js'),
  chapter: {
    hero: () => import('./chapters/hero.js'),
    sangeet: () => import('./chapters/sangeet.js'),
    haldi: () => import('./chapters/haldi.js'),
    wedding: () => import('./chapters/wedding.js'),
    reception: () => import('./chapters/reception.js'),
    finale: () => import('./chapters/finale.js'),
  },
  ui: {
    chrome: () => import('./ui/chrome.js'),
    hero: () => import('./ui/hero.js'),
    invitation: () => import('./ui/invitation.js'),
    events: () => import('./ui/events.js'),
    glance: () => import('./ui/glance.js'),
    travel: () => import('./ui/travel.js'),
    faq: () => import('./ui/faq.js'),
    finale: () => import('./ui/finale.js'),
  },
};
const FIRST_VIEW = ['chrome', 'hero'];                                             // needed before the curtain parts
const BELOW = ['invitation', 'events', 'glance', 'travel', 'faq', 'finale'];       // below the fold, in page order

// Events that happen once (or describe a lasting state). A listener that subscribes afterwards, such as a section
// initialised late, is still told, with the same payload.
const STICKY = new Set(['open', 'opened', 'film-on', 'built', 'nowebgl', 'chapter']);

const app = {
  gsap, ScrollTrigger, SplitText, quality, reduced, root, params,
  lenis: null, film: null, journey: null,
  bare: false,                         // the visitor has been reading the plain page: no opener, and nothing in view is hidden again
  time: 0, started: false, paused: false, filmOn: false,
  listeners: {}, sticky: {},
  on(evt, fn) {
    (this.listeners[evt] ||= []).push(fn);
    if (evt in this.sticky) Promise.resolve().then(() => { try { fn(this.sticky[evt]); } catch (e) { console.error(e); } });
    return this;
  },
  emit(evt, data) {
    if (STICKY.has(evt)) this.sticky[evt] = data;
    const list = this.listeners[evt];
    if (!list) return;
    for (let i = 0, n = list.length; i < n; i++) { try { list[i](data); } catch (e) { console.error(e); } }
  },
  /** Scroll to a y position or element. Smooth unless the visitor prefers reduced motion. */
  scrollTo(target, opts = {}) {
    const immediate = reduced || opts.immediate;
    if (this.lenis) this.lenis.scrollTo(target, { immediate, force: true, duration: opts.duration ?? 1.7, easing: (t) => 1 - Math.pow(1 - t, 4), offset: opts.offset ?? 0 });
    else {
      const y = typeof target === 'number' ? target : target.getBoundingClientRect().top + window.scrollY + (opts.offset ?? 0);
      window.scrollTo({ top: y, behavior: 'auto' });
    }
  },
  /** Where an in-page anchor should land (chapters land a little way into their pinned scene). */
  anchorY(el) {
    if (!el) return 0;
    if (el.id === 'top') return 0;
    if (el.dataset.chapter && this.journey) {
      const c = this.journey.chapters.find((ch) => ch.el === el);
      if (c) return Math.round(c.start + Math.min((c.end - c.start) * 0.16, window.innerHeight * 0.5));
    }
    return Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY));
  },
};
/** Pause / resume all ambient motion (the "Pause motion" control). Emits 'paused'. */
app.setPaused = (v) => { app.paused = !!v; root.classList.toggle('motion-paused', app.paused); app.emit('paused', app.paused); };
window.__site = app;
/** Project a world-space point of the active chapter to CSS pixels: app.project([x,y,z]) → {x, y, visible} */
app.project = (p) => {
  if (!app.film) return null;
  const cam = app.film.stage.camera;
  cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
  const v = { x: p[0], y: p[1], z: p[2] };
  const e = cam.matrixWorldInverse.elements, q = cam.projectionMatrix.elements;
  const vx = e[0] * v.x + e[4] * v.y + e[8] * v.z + e[12], vy = e[1] * v.x + e[5] * v.y + e[9] * v.z + e[13], vz = e[2] * v.x + e[6] * v.y + e[10] * v.z + e[14];
  const cx = q[0] * vx + q[4] * vy + q[8] * vz + q[12], cy = q[1] * vx + q[5] * vy + q[9] * vz + q[13], cw = q[3] * vx + q[7] * vy + q[11] * vz + q[15];
  const s = app.film.stage.size;
  return { x: (cx / cw * 0.5 + 0.5) * s.w, y: (1 - (cy / cw * 0.5 + 0.5)) * s.h, visible: cw > 0 };
};

async function loadChapters(ids) {
  const THREE = await LOAD.three();
  return Promise.all(ids.map(async (id) => {
    try { return (await LOAD.chapter[id]()).default; }
    catch (e) {
      console.error(`[chapter:${id}] failed to load`, e);
      return { id, veil: ['#fff1d6', '#2a0a16'], create() { const scene = new THREE.Scene(); scene.background = new THREE.Color(FALLBACK_GROUND[id] || '#0a0720'); return { scene, update() {}, dispose() {} }; } };
    }
  }));
}

// ---------- every download starts now, side by side ----------
mark('boot');
const canvas = document.getElementById('film');
const chapterEls = Array.from(document.querySelectorAll('[data-chapter]'));
// Opening the context first tells us whether there will be a film at all, and the browser brings up its GPU side
// while the 3D code is still on its way.
const wantFilm = !!(canvas && !params.has('nowebgl') && openContext(canvas));
const quiet = (p) => { p.catch(() => {}); return p; };
const filmCode = wantFilm ? quiet(Promise.all([LOAD.film(), loadChapters(chapterEls.map((el) => el.dataset.chapter))])) : null;
const arrived = {};                    // name → module once it is here (null if it could not be loaded)
let onArrival = () => {};
const fetched = (name, load) => load().then((m) => m, (e) => { console.error(`[ui:${name}]`, e); return null; }).then((m) => { arrived[name] = m; onArrival(name); return m; });
const uiCode = {};
[...FIRST_VIEW, ...BELOW].forEach((name) => { uiCode[name] = fetched(name, LOAD.ui[name]); });
fetched('reveal', LOAD.reveal);
// the three families the hero is set in; nothing ever waits long for them (see FONT_CAP)
const heroFonts = document.fonts && document.fonts.load ? Promise.all([
  document.fonts.load("800 1em 'Bricolage Grotesque'"), document.fonts.load('600 1em Figtree'),
  document.fonts.load("600 1em 'Anek Telugu'", 'శ్రీ'),
]).catch(() => {}) : Promise.resolve();
const FONT_CAP = 1500;                 // ms after the page began to load
// The muggu has been drawing since the first paint, so it only needs a short minimum on screen, counted from the
// moment the page started loading (never added on top of the loading time).
const MINIMUM_AT = params.has('skipintro') ? 0 : 1100;
// How long the curtain waits for the 3D code, from the start of the page load. If it is not here by then the page opens on
// the painted ground instead. This has to come before the stylesheet's own failsafe (10 s, css/sections/hero.css), which
// would otherwise uncover a hero whose copy is still waiting to rise.
const FILM_CAP = params.has('skipintro') ? 30000 : Math.max(9000, performance.now() + 3500);
/** The curtain is gone already: a needed script came in after the failsafe, or its failure dropped the curtain (src/index.html). */
const curtainGone = () => {
  const el = document.getElementById('opener');
  if (!el || root.classList.contains('opened')) return true;
  const cs = getComputedStyle(el);
  return cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 1;
};
const SETTLE = 850;                    // ms after 'opened' before idle work resumes (js/ui/hero.js: the copy is still landing)

async function boot() {
  root.classList.toggle('reduced', reduced);
  if (!wantFilm) root.classList.add('no-webgl');
  root.classList.add('anim');
  gsap.config({ nullTargetWarn: false });
  ScrollTrigger.config({ ignoreMobileResize: true });

  // 'boot' → 'opening' (the opener plays) → 'open' (the page is the visitor's)
  let phase = 'boot';
  let openAt = Infinity;
  const deepEl = location.hash.length > 1 ? document.getElementById(location.hash.slice(1)) : null;
  const hashEl = deepEl && deepEl.id !== 'top' ? deepEl : null;
  const jumpParam = params.get('y');
  const bare = app.bare = curtainGone();
  const deep = !!hashEl || !!jumpParam || params.has('skipintro') || bare;
  // From here on this script opens the page in good time by itself: the stylesheet's failsafe only has to cover for it
  // failing altogether, and must not go off while the first island is being built.
  if (!bare) document.getElementById('opener').style.animationDelay = `${Math.round(FILM_CAP + 8000)}ms`;

  // ---------- smooth scroll ----------
  if (!reduced && Lenis && !params.has('nolenis')) {
    app.lenis = new Lenis({ lerp: 0.11, smoothWheel: true, wheelMultiplier: 0.95, syncTouch: false });
    app.lenis.on('scroll', ScrollTrigger.update);
  }
  gsap.ticker.lagSmoothing(0);

  // ---------- journey ----------
  const journey = createJourney({ chapters: chapterEls.map((el) => ({ id: el.dataset.chapter, el })) });
  app.journey = journey;
  ScrollTrigger.addEventListener('refresh', () => journey.measure());

  let lastW = 0, lastH = 0;
  function applySubject(immediate) {
    if (!app.film) return;
    if (app.film.modules.every((m) => m.continuous)) return;   // the continuous world places its own subject
    const el = chapterEls[app.film.activeIndex ?? 0] || chapterEls[0];
    const portrait = lastW / lastH < 0.85;
    const x = portrait ? 0 : ({ left: -0.4, center: 0, right: 0.4 })[el.dataset.subject || 'center'] ?? 0;
    const y = portrait ? ({ top: 0.3, center: 0, bottom: -0.34 })[el.dataset.subjectMobile || 'center'] ?? 0 : -0.04;
    app.film.setSubject(x, y, immediate);
  }
  let needsStill = true; // reduced-motion: draw only when something changed
  let behind = true;     // ...and the same behind the closed curtain (see the frame loop)
  function resize(force) {
    const w = window.innerWidth;
    const h = (canvas && canvas.clientHeight) || window.innerHeight;
    if (!force && quality.coarse && w === lastW && Math.abs(h - lastH) < 170) return; // mobile URL bar
    lastW = w; lastH = h;
    if (app.film) app.film.resize(w, h);
    journey.measure();
    applySubject(true);
    behind = true;
  }
  resize(true);
  let resizeTimer = 0;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => resize(false), 120); });
  window.addEventListener('orientationchange', () => setTimeout(() => resize(true), 250));

  // pointer parallax (fine pointers only; touch devices get a slow automatic sway instead)
  if (!quality.coarse && !reduced) {
    window.addEventListener('pointermove', (e) => {
      if (!app.film) return;
      app.film.stage.pointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
      app.film.stage.pointer.ty = -((e.clientY / window.innerHeight) * 2 - 1);
    }, { passive: true });
  }

  // a tap or click on the world (not on a link or a control) pops petals out of the floor there
  window.addEventListener('pointerdown', (e) => {
    if (!app.film || reduced || !app.started) return;
    if (e.target.closest && e.target.closest('a, button, summary, input, [role="dialog"], .editorial, nav, header, footer')) return;
    const inst = app.film.stage.current;
    if (!inst || !inst.world || !inst.world.tap) return;
    const r = canvas.getBoundingClientRect();
    inst.world.tap(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
  }, { passive: true });

  // ---------- the film: fetched, built and compiled while the page gets ready below ----------
  let filmLive = false;                // its shaders are compiled: frames can be drawn without stalling
  let firstFrame;                      // the first frames have been handed to the GPU...
  const firstFramePromise = new Promise((r) => { firstFrame = () => { if (!firstFrame.done) { firstFrame.done = true; mark('first-frame'); r(); } }; });
  let gpuDone;                         // ...and the GPU has finished them
  const gpuDonePromise = new Promise((r) => { gpuDone = () => { if (!gpuDone.done) { gpuDone.done = true; mark('gpu'); r(); showFilm(); } }; });
  // The canvas is revealed (under the still closed curtain) only once its first frames are really there. While it is
  // invisible the page never has to wait for the GPU; a visible canvas with unfinished frames holds every paint back.
  // Event 'film-on', app.filmOn: the opener waits for it before it parts the panels.
  function showFilm() {
    if (app.filmOn || phase === 'boot' || !gpuDone.done) return;
    app.filmOn = true;
    root.classList.add('film-on');
    app.emit('film-on');
  }
  function dropFilm() {
    app.film = null;
    firstFrame();
    gpuDone();
    if (root.classList.contains('no-webgl')) return;
    root.classList.add('no-webgl');
    app.emit('nowebgl');
    ScrollTrigger.refresh();
  }
  let gaveUp = false;                  // the 3D code did not arrive in time: the painted ground stays
  function giveUp() {
    if (app.film || gaveUp || !wantFilm) return;
    gaveUp = true;
    mark('film-late');
    dropFilm();
    try { canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(); } catch (err) { /* nothing to free */ }
  }
  let filmSince = 0;
  // How long to wait for the GPU's word before showing the canvas regardless: three times what this device needed to
  // build and compile the film, within 1 to 8 s. (Showing it too early costs a stall, as it always did, nothing else.)
  const gpuPatience = () => clamp(3 * (now() - filmSince), 1000, 8000);
  const filmBuilt = !wantFilm ? Promise.resolve(dropFilm()) : filmCode.then(([{ createFilm }, modules]) => {
    if (gaveUp) return;
    mark('modules');
    filmSince = now();
    const film = createFilm({ canvas, quality, modules });
    mark('film');
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); dropFilm(); });
    film.activeIndex = journey.sample().index;
    app.film = film;
    resize(true);
    const compiled = film.prepare(film.activeIndex);   // builds the first island now; resolves when its shaders are ready
    mark('world');
    compiled.then(() => { if (app.film === film) { mark('programs'); filmLive = true; } });
  }).catch((e) => {
    console.error('[film] unavailable, using the painted fallback', e);
    dropFilm();
    try { canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(); } catch (err) { /* nothing to free */ }
  });

  // ---------- the frame loop ----------
  let activeId = null;
  let framesDrawn = 0;
  let lastY = -1;
  app.on('redraw', () => { needsStill = true; behind = true; });
  window.addEventListener('resize', () => { needsStill = true; });

  gsap.ticker.add((t, deltaMs) => {
    if (app.lenis) app.lenis.raf(t * 1000);
    if (document.hidden) return;
    lazy.tick();
    const dt = Math.min(0.05, deltaMs / 1000);
    const y = window.scrollY;
    const sample = journey.sample(y);
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    app.progress = clamp(y / max);
    app.emit('frame', sample);

    if (sample.id !== activeId) {
      activeId = sample.id;
      root.dataset.chapter = activeId;
      if (app.film) { app.film.activeIndex = sample.index; applySubject(framesDrawn < 2); }
      app.emit('chapter', sample);
      needsStill = true; behind = true;
    }
    if (y !== lastY) { lastY = y; behind = true; }
    if (!app.film || !filmLive) return;
    if (sample.covered && framesDrawn > 2) return; // an editorial page hides the whole canvas

    if (reduced) {
      // no camera travel, no ambient motion: one composed still per chapter, plus the colour veil
      if (!needsStill && sample.veil === app._lastVeil) return;
      needsStill = false; app._lastVeil = sample.veil;
      app.film.render({ ...sample, progress: 0.4, hold: 0.36, units: 0 }, 9, 1 / 60, 16, 0);
      if (!firstFrame.done && !framesDrawn++) { firstFrame(); app.film.stage.drawn(gpuPatience()).then(gpuDone); }
      return;
    }
    // The film is held at its first frame while the curtain is closed (before 'open', and until the opener lets it run).
    // Nothing of it can be seen then, so after the two frames that put the first island on the GPU it is not drawn again
    // until something changes, and the opener has the main thread to itself.
    if (!app.started && framesDrawn >= 2 && !behind) return;
    behind = false;
    if (app.started && !app.paused) app.time += dt;
    const vel = app.lenis ? app.lenis.velocity / Math.max(1, window.innerHeight) * 60 : 0;
    app.film.render(sample, app.time, app.paused ? 0.0001 : dt, deltaMs, vel);
    // two frames put the whole first island on the GPU (phones refresh the shadow map on the second)
    if (++framesDrawn === 2) { firstFrame(); app.film.stage.drawn(gpuPatience()).then(gpuDone); }
  });

  // ---------- the page ----------
  const initSection = (name, m) => {
    if (!m || !m.init) return;
    // A link to a section (#faq) makes the browser scroll there by itself, at a moment of its own choosing. Sections are
    // always initialised with the page at the top, as on every other visit; the jump to the link follows below.
    if (phase === 'boot' && hashEl && window.scrollY) window.scrollTo(0, 0);
    const t0 = now();
    try { const r = m.init(app); if (r && r.catch) r.catch((e) => console.error(`[ui:${name}]`, e)); }
    catch (e) { console.error(`[ui:${name}]`, e); }
    measure('init-' + name, t0);
  };

  // A full ScrollTrigger refresh visits the top of the page and comes back, which can cut a touch fling short and
  // costs a long task: it waits for a quiet moment (not during the opener, not while the page is being scrolled).
  let refreshWanted = false, refreshTimer = 0, lastScrollAt = -1e9, touching = false;
  const afterRefresh = [];
  function refreshWhenQuiet(then) {
    if (then) afterRefresh.push(then);
    refreshWanted = true;
    clearTimeout(refreshTimer);
    const busy = phase === 'opening' || touching || now() - lastScrollAt < 200 || (app.lenis && app.lenis.isScrolling);
    if (busy) { refreshTimer = setTimeout(refreshWhenQuiet, 220); return; }
    refreshWanted = false;
    const t0 = now();
    ScrollTrigger.refresh();
    journey.measure();
    measure('refresh', t0);
    afterRefresh.splice(0).forEach((fn) => fn());
  }
  window.addEventListener('touchstart', () => { touching = true; }, { passive: true });
  ['touchend', 'touchcancel'].forEach((evt) => window.addEventListener(evt, (e) => { touching = e.touches && e.touches.length > 0; }, { passive: true }));

  // The sections below the fold. Each one sets its own hidden start states when it is initialised, so that has to happen
  // before the visitor can see it: in idle slices (one module per slice) while the page is otherwise waiting, at a brisk
  // pace as soon as the page is scrolled, and all at once for anything that jumps (a link, the keyboard, a deep link).
  const lazy = (() => {
    const tasks = [...BELOW.map((name) => ({ name, run: (m) => initSection(name, m) })), { name: 'reveal', run: (m) => { if (m && m.initReveals) m.initReveals(app); } }];
    let next = 0, finished = false, wanted = false, brisk = false, urgent = false;
    let idleId = 0, timerId = 0;
    let settle; const settled = new Promise((r) => { settle = r; });
    const hasIdle = !!window.requestIdleCallback;
    function one() {                     // false: the next module has not arrived yet
      const t = tasks[next];
      if (!(t.name in arrived)) return false;
      next++;
      try { t.run(arrived[t.name]); } catch (e) { console.error(`[ui:${t.name}]`, e); }
      if (next === tasks.length) {
        finished = true;
        mark('sections');
        journey.measure();
        refreshWhenQuiet(settle);
      }
      return true;
    }
    // While the curtain is closed a slice may only use time in which the page is waiting anyway: for the 3D code to
    // arrive and the GPU to compile it, or for the opener's minimum. Once the film is ready to draw its first two
    // frames nothing gets in their way.
    const waiting = () => (firstFrame.done ? now() < MINIMUM_AT - 140 : !filmLive || framesDrawn >= 2);
    // ...and during the opener only if it is itself standing still, waiting for the GPU with its flame lit
    const held = () => !app.filmOn && now() > openAt + 950;
    let resumed = false, sliceAt = 0;    // resumed: 'opened' has passed and the hero has settled
    const allowed = () => brisk || resumed || (phase === 'boot' ? waiting() : phase === 'opening' && held());
    function slice() {
      idleId = timerId = 0;
      if (finished || !wanted) return;
      if (!allowed()) { if (phase !== 'open') schedule(); return; }   // (after 'opened': start() carries on)
      sliceAt = now();
      if (one()) schedule();                                         // (else the module's arrival does)
    }
    function schedule() {
      if (finished || !wanted || idleId || timerId) return;
      if (brisk || !hasIdle) timerId = setTimeout(slice, brisk ? 0 : 60);
      else idleId = window.requestIdleCallback(slice, { timeout: 160 });
    }
    /** Initialise everything that is left, now (a module still on its way is initialised the moment it arrives). */
    function all() {
      wanted = urgent = true;
      while (!finished && one());
      return settled;
    }
    onArrival = () => { if (urgent) all(); else schedule(); };
    return {
      settled, all,
      get finished() { return finished; },
      /** Start, or carry on, in idle slices. */
      start() { wanted = true; resumed = phase === 'open'; sliceAt = now(); schedule(); },
      /** Called every frame: on a device too busy drawing to ever be idle, the slices are taken anyway, a few a second. */
      tick() {
        if (finished || !wanted || !resumed || now() - sliceAt < 250) return;
        if (idleId) { window.cancelIdleCallback(idleId); idleId = 0; }
        if (timerId) { clearTimeout(timerId); timerId = 0; }
        slice();
      },
      /** The visitor is on the move: one module per task, back to back, the next one right now. */
      hurry() {
        if (finished) return;
        wanted = true;
        if (brisk) return schedule();
        brisk = true;
        if (idleId) { window.cancelIdleCallback(idleId); idleId = 0; }
        if (timerId) { clearTimeout(timerId); timerId = 0; }
        one();
        schedule();
      },
    };
  })();

  // the first view
  // content overlay (docs/ADMIN.md): published edits are in place before any section reads or splits its text
  if (window.__content) { await Promise.race([window.__content.ready, wait(1200)]); window.__content.sealed = true; }
  const readingAt = bare ? window.scrollY : 0;
  for (const name of FIRST_VIEW) initSection(name, await uiCode[name]);
  mark('hero');
  if (readingAt > 0) {                 // someone is reading further down: prepare with the page at the top, as always, and put it back
    window.scrollTo(0, 0);
    lazy.all();
    window.scrollTo(0, readingAt);
  } else if (deep || reduced) lazy.all(); // deep links and still pages are prepared in full before the curtain moves
  else lazy.start();

  // scrolling starts the sections off; anything that can jump finishes them first
  const JUMP_KEYS = new Set(['Tab', ' ', 'Spacebar', 'PageDown', 'PageUp', 'End', 'Home', 'ArrowDown', 'ArrowUp']);
  ['wheel', 'touchmove'].forEach((evt) => window.addEventListener(evt, () => { lastScrollAt = now(); lazy.hurry(); }, { passive: true }));
  window.addEventListener('scroll', () => { lastScrollAt = now(); if (lazy.finished) return; if (window.scrollY > window.innerHeight) lazy.all(); else lazy.hurry(); }, { passive: true });
  window.addEventListener('keydown', (e) => { if (!lazy.finished && JUMP_KEYS.has(e.key)) lazy.all(); }, true);

  // in-page anchors
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href^="#"]');
    if (!a) return;
    const id = a.getAttribute('href').slice(1);
    const el = id ? document.getElementById(id) : null;
    if (!el) return;
    e.preventDefault();
    lazy.all();
    app.emit('navigate', el);
    app.scrollTo(app.anchorY(el));
    if (el.id !== 'top') { try { history.replaceState(null, '', '#' + id); } catch (err) {} }
    const focusable = el.querySelector('h1, h2, [tabindex]') || el;
    if (focusable && !focusable.hasAttribute('tabindex')) focusable.setAttribute('tabindex', '-1');
    setTimeout(() => focusable && focusable.focus({ preventScroll: true }), reduced ? 0 : 900);
  });

  // The hero is set in three families. They are nearly always here long before the film is; if one is slow, the curtain
  // does not wait for it beyond FONT_CAP, and the page is measured again when it lands.
  await Promise.race([heroFonts, wait(Math.max(0, FONT_CAP - now()))]);
  if (document.fonts && document.fonts.status !== 'loaded' && document.fonts.addEventListener) {
    document.fonts.addEventListener('loadingdone', () => refreshWhenQuiet(), { once: true });
  }
  if ((deep || reduced) && !bare) await lazy.settled;
  // the film (not its shaders: the curtain's own wait below covers those), or the painted ground if it takes too long
  const inTime = Promise.race([filmBuilt, wait(Math.max(0, FILM_CAP - now())).then(giveUp)]);
  if (!bare) await inTime;             // (a page that is being read already does not wait: the world appears in it when it is ready)

  ScrollTrigger.refresh();
  journey.measure();

  // deep link: land on the section before the curtain drops
  if (hashEl && !readingAt) {
    const land = () => { const y = Math.min(app.anchorY(hashEl), document.documentElement.scrollHeight - window.innerHeight); if (Math.abs(window.scrollY - y) > 1) app.scrollTo(y, { immediate: true }); };
    land();
    // The browser may still nudge the page while the sections above settle (its scroll anchoring): stay on the heading
    // until the page has been open for a moment, or until the visitor moves.
    let until = Infinity;
    const stay = () => { if (now() < until) land(); else leave(); };
    const leave = () => { gsap.ticker.remove(stay); MOVES.forEach((evt) => window.removeEventListener(evt, leave, true)); };
    const MOVES = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    MOVES.forEach((evt) => window.addEventListener(evt, leave, { capture: true, passive: true }));
    gsap.ticker.add(stay);
    app.on('navigate', leave).on('opened', () => { until = now() + 1500; });
  }
  if (jumpParam) app.scrollTo(Number(jumpParam), { immediate: true });

  // ---------- open ----------
  // If the film has not drawn in good time, stop waiting for the GPU's word and draw: the first frame then takes as
  // long as the compiler needs, as it always did. If even that does not come, the page opens without it.
  const overdue = wait(Math.max(1500, 7000 - now())).then(() => { if (app.film && !filmLive) { mark('programs-overdue'); filmLive = true; } return wait(1500); });
  if (!bare) await Promise.race([firstFramePromise, overdue]);
  // The opener has 0.9 s of its own before it needs the picture, so it starts as soon as the frames are submitted.
  // Without an opener (deep links, reduced motion) the page waits for the finished picture instead.
  if ((deep || reduced) && !bare && firstFrame.done) await gpuDonePromise;
  await wait(Math.max(0, MINIMUM_AT - now()));
  phase = 'opening';
  openAt = now();
  app.started = true;
  if (params.has('t')) app.time = Number(params.get('t')) || 0;
  if (!app.film && !bare) gpuDone();   // (bare: the film may still be on its way)
  showFilm();
  mark('open');
  app.on('opened', () => {
    mark('opened');
    phase = 'open';
    // whatever is left of the sections starts once the hero's own copy has finished arriving (its last tween ends
    // 0.83 s from here); a scroll or a jump does not wait for that
    setTimeout(() => lazy.start(), SETTLE);
    if (refreshWanted) refreshWhenQuiet();
  });
  app.emit('open', { deep: deep || curtainGone() });   // (never bring a curtain back that the visitor has seen go)
  // the rest of the world is built once the opening has played, in idle time, so it never stutters the first seconds
  if (wantFilm && !gaveUp) {
    const later = () => filmBuilt.then(() => setTimeout(() => app.film && app.film.prebuild(() => app.emit('built')), 1200));
    if (params.has('skipintro')) later(); else app.on('opened', later);
  }

  // test hooks (ready: the opening has played, every section is initialised and measured, the film is on screen)
  app.jump = (yy) => { lazy.all(); app.scrollTo(yy, { immediate: true }); ScrollTrigger.update(); };
  const ready = (ms) => setTimeout(() => Promise.all([lazy.settled, firstFrame.done ? gpuDonePromise : null]).then(() => { window.__ready = true; }), ms);
  if (params.has('skipintro')) ready(300); else app.on('opened', () => ready(1600));
}

boot().catch((e) => {
  console.error(e);
  // never leave the visitor behind the curtain
  root.classList.remove('anim');
  root.classList.add('opened', 'no-webgl', 'film-on');
  window.__ready = true;
  window.__error = String(e);
});
