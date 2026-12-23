// Site chrome: the floating bar, the island rail (progress) and the full-screen menu.
//   bar    cream pills flip to indigo when the ground beneath them is light (data-tone); the display pills take a
//          ground that is never the page's (data-deck); the date pill rolls its day
//   rail   a tiny map of the six islands; the river fills behind a lamp that follows the page
//   menu   a modal dialog: three colour panels wipe in, the slabs pop in on a stagger, each with its toy
import { clamp, lerp, smoothstep, smootherstep } from '../lib/util.js';

// Ground colours of the six stops as [top, bottom] (brief §1). Replaced by the live world's themes once it is running.
const GROUND = {
  hero: ['#20124f', '#7b35b9'], sangeet: ['#27105c', '#c0288a'], haldi: ['#ffd95e', '#ffa82b'],
  wedding: ['#9c0f2c', '#ff5a36'], reception: ['#0a3436', '#12948a'], finale: ['#0b082c', '#3d1e80'],
};
const LIGHT_THEMES = new Set(['haldi', 'paper']);
const DAY = { sangeet: 0, haldi: 1, wedding: 2, reception: 2 };   // place on the date pill's strip: 2 3 4 (the wedding and the reception share Sunday 14)

const lumCache = new Map();
/** Relative luminance (0 to 1) of a #rgb / #rrggbb colour. */
function lum(css) {
  if (lumCache.has(css)) return lumCache.get(css);
  let h = String(css || '').trim().replace('#', '');
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  let L = 0.05;
  if (/^[0-9a-f]{6}$/i.test(h)) {
    const ch = (i) => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    L = 0.2126 * ch(0) + 0.7152 * ch(2) + 0.0722 * ch(4);
  }
  lumCache.set(css, L);
  return L;
}
/** Which ground a display pill stands on: 'deep' (indigo, night), 'mid' (kumkum, magenta, teal) or 'light'. With hysteresis. */
function deckOf(L, was) {
  if (L > 0.36) return 'light';
  if (L < 0.045) return 'deep';
  if (L > 0.07 && L < 0.26) return 'mid';
  if (L <= 0.07) return was === 'light' ? 'mid' : was;
  return was === 'deep' ? 'mid' : was;
}

export function init(app) {
  const { gsap, ScrollTrigger, reduced, root } = app;
  const nav = document.getElementById('nav');
  if (!nav) return;
  const menu = document.getElementById('menu');
  const toggle = document.getElementById('menu-toggle');
  const rail = document.getElementById('rail');
  const strip = nav.querySelector('[data-roll]');
  const chips = Array.from(nav.querySelectorAll('[data-chip]'));
  const stopEls = rail ? Array.from(rail.querySelectorAll('[data-stop]')) : [];
  const fills = rail ? Array.from(rail.querySelectorAll('.rail__seg b')) : [];
  const lamp = rail && rail.querySelector('.rail__lamp');
  const links = menu ? Array.from(menu.querySelectorAll('.menu__link')) : [];
  const sections = Array.from(document.querySelectorAll('main > [data-theme]'));
  // the rail's three forms (css/sections/chrome.css carries the same queries)
  const trayMq = window.matchMedia('(min-width: 1100px) and (min-height: 520px)');
  const stripMq = window.matchMedia('(min-width: 768px) and (max-width: 1099.98px) and (min-height: 520px)');
  let railForm = 'map';   // 'map': a display in the bar · 'strip': six links in the bar · 'tray': six links in the right gutter
  const calm = () => reduced || app.paused;   // no choreography: things simply appear

  // the colour that stands for each section (the date pill's dot wears it)
  const colours = {};
  links.forEach((a) => { colours[a.hash.slice(1)] = a.parentElement.style.getPropertyValue('--c').trim(); });
  stopEls.forEach((a) => { colours[a.dataset.stop] = a.parentElement.style.getPropertyValue('--c').trim(); });

  // ---------------------------------------------------------------- arrive with the page
  gsap.set(nav, { autoAlpha: 0 });
  const parts = rail ? [...chips, rail] : chips;
  const live = () => { gsap.set(parts, { clearProps: 'transform,opacity,visibility' }); gsap.set(stopEls, { clearProps: 'transform' }); nav.classList.add('is-live'); };
  let arrived = false;
  // never leave the visitor without a bar: if the page has not opened by itself, show it anyway
  setTimeout(() => { if (!arrived) { arrived = true; gsap.set(nav, { autoAlpha: 1 }); live(); } }, 12000);
  app.on('open', ({ deep }) => {
    if (arrived) return;
    arrived = true;
    if (reduced) { gsap.set(nav, { autoAlpha: 1 }); live(); return; }
    const tl = gsap.timeline({ delay: deep ? 0.1 : 2.6, onComplete: live });
    tl.set(nav, { autoAlpha: 1 }, 0)
      .fromTo(chips, { y: -84, rotate: (i) => [-9, 5, 9][i % 3], autoAlpha: 0 }, { y: 0, rotate: 0, autoAlpha: 1, duration: 0.9, ease: 'back.out(1.7)', stagger: 0.1 }, 0);
    if (!rail) return;
    if (trayMq.matches) {
      tl.fromTo(rail, { x: 96, autoAlpha: 0 }, { x: 0, autoAlpha: 1, duration: 0.9, ease: 'back.out(1.4)' }, 0.3)
        .fromTo(stopEls, { scale: 0 }, { scale: 1, duration: 0.5, ease: 'back.out(3)', stagger: 0.06 }, 0.62);
    } else {
      tl.fromTo(rail, { y: -84, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.9, ease: 'back.out(1.7)' }, 0.15);
    }
  });

  // ---------------------------------------------------------------- what is beneath us
  let zones = [], knots = [], pts = [], vh = window.innerHeight, vw = window.innerWidth;
  let lums = Object.keys(GROUND).map((id) => GROUND[id].map(lum));
  let liveThemes = false, backdrop = null;
  const lin = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;   // a THREE.Color in the linear working space
  // The running world knows its ground better than any table: its backdrop's uniforms hold the two colours that are
  // on screen right now, whatever the camera is doing between islands.
  function readWorld() {
    if (!app.film || (liveThemes && backdrop)) return;
    try {
      const inst = app.film.stage.current;
      const isl = inst && inst.world && inst.world.islands;
      if (!liveThemes && isl && isl.length === lums.length) {
        const next = isl.map((x) => [lum(x.theme.top), lum(x.theme.bottom)]);
        if (next.every((p) => p.every(Number.isFinite))) { lums = next; liveThemes = true; }
      }
      if (!backdrop && inst && inst.scene) {
        const found = inst.scene.children.find((o) => { const u = o.userData && o.userData.u; return u && u.uTop && u.uBottom && u.uTop.value && u.uTop.value.isColor && u.uBottom.value.isColor; });
        if (found) backdrop = found.userData.u;
      }
    } catch (e) { /* keep the table */ }
  }

  function measure() {
    vh = window.innerHeight; vw = window.innerWidth;
    const y0 = window.scrollY;
    zones = sections.map((el) => {
      const r = el.getBoundingClientRect();
      const light = LIGHT_THEMES.has(el.dataset.theme), world = !!el.dataset.chapter, g = GROUND[el.dataset.chapter];
      // flat: the ground of a page, or of a world section that is painted in css because there is no film
      return { id: el.id, top: r.top + y0, bottom: r.bottom + y0, light, world, flat: light ? 0.8 : world && g ? lum(g[0]) : 0.03 };
    });
    readWorld();
    if (toggle) nav.style.setProperty('--menu-w', `${toggle.offsetWidth}px`);   // the tray's label docks beside the Menu pill
    if (!rail) return;
    // the lamp sits on an island when that island's section is centred on screen
    const max = Math.max(1, document.documentElement.scrollHeight - vh);
    knots = stopEls.map((a, i) => {
      const z = zones.find((q) => q.id === a.dataset.stop);
      return z ? (z.top + z.bottom) / 2 - vh / 2 : (max * i) / Math.max(1, stopEls.length - 1);
    });
    for (let i = 1; i < knots.length; i++) knots[i] = Math.max(knots[i], knots[i - 1] + 1);
    // draw the river between the islands, wherever the stylesheet has put them
    pts = stopEls.map((a) => { const li = a.parentElement; return [li.offsetLeft + li.offsetWidth / 2, li.offsetTop + li.offsetHeight / 2]; });
    fills.forEach((b, i) => {
      const p = pts[i], q = pts[i + 1];
      if (!p || !q) return;
      const s = b.parentElement.style;
      s.left = `${p[0]}px`; s.top = `${p[1]}px`; s.width = `${Math.hypot(q[0] - p[0], q[1] - p[1]).toFixed(2)}px`;
      s.transform = `rotate(${Math.atan2(q[1] - p[1], q[0] - p[0]).toFixed(4)}rad)`;
    });
    railAt = -1;
  }

  /** Luminance of the canvas at a point of the viewport (nx, ny in 0..1). */
  const LEAVE = 0.86, ARRIVE = 0.12;   // only for the fallback: when the camera leaves one island and has settled on the next
  function worldLum(s, nx, ny) {
    const n = lums.length, si = clamp(s.index | 0, 0, n - 1), su = s.progress;
    const aspect = vw / Math.max(1, vh);
    const g = smoothstep(-0.75, 0.85, (0.5 - ny) * 0.9 - (nx - 0.5) * aspect * 0.28);   // the backdrop's diagonal wash: 1 = its top colour
    let L;
    if (backdrop) L = lerp(lin(backdrop.uBottom.value), lin(backdrop.uTop.value), g);
    else {
      let i = si, travel = 0;
      if (!reduced) {
        if (su > LEAVE && si < n - 1) travel = smootherstep(0, 1, (su - LEAVE) / (1 - LEAVE + ARRIVE));
        else if (su < ARRIVE && si > 0) { i = si - 1; travel = smootherstep(0, 1, (su + 1 - LEAVE) / (1 - LEAVE + ARRIVE)); }
      }
      const j = Math.min(n - 1, i + 1);
      L = lerp(lerp(lums[i][1], lums[i][0], g), lerp(lums[j][1], lums[j][0], g), travel);
    }
    if (s.veil > 0.002) {   // the veil floods the frame with the neighbouring page's colour (or, with reduced motion, the next stop's)
      const ground = s.veilDir === 1 ? s.groundBefore : s.groundAfter;
      const Lv = ground ? lum(ground) : reduced ? lums[s.veilDir === 1 ? si : Math.min(n - 1, si + 1)][0] : -1;
      if (Lv >= 0) {
        const r = Math.hypot((nx - 0.5) * aspect, ny - 0.5) / Math.max(1, aspect * 0.62);
        let d = clamp(r * 0.62 + 0.19);
        if (s.veilDir === 1) d = 1 - d;
        L = lerp(L, Lv, smoothstep(0, 1, s.veil * 2.35 - 1.35 * d));
      }
    }
    return L;
  }
  function groundLum(s, y, nx, ny) {
    const at = y + ny * vh;
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if (at >= z.top && at < z.bottom) return z.world && app.film ? worldLum(s, nx, ny) : z.flat;
    }
    return 0.03;
  }

  // ---------------------------------------------------------------- per frame: tone, where we are, the rail
  let tone = nav.dataset.tone || 'dark', deck = nav.dataset.deck || 'deep', railDeck = (rail && rail.dataset.deck) || 'deep';
  let hereId = null, railAt = -1;
  const fillAt = fills.map(() => -1);

  function setHere(id) {
    stopEls.forEach((a) => { if (a.dataset.stop === id) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
    links.forEach((a) => { if (id && a.hash === `#${id}`) a.setAttribute('aria-current', 'location'); else a.removeAttribute('aria-current'); });
    if (strip) strip.style.transform = `translateY(${(-100 / strip.children.length) * (DAY[id] ?? 2)}%)`;
    if (colours[id]) nav.style.setProperty('--here', colours[id]);
  }
  function drawRail(t) {
    for (let i = 0; i < fills.length; i++) {
      const f = clamp(t - i);
      if (f !== fillAt[i]) { fillAt[i] = f; fills[i].style.transform = `scaleX(${f.toFixed(4)})`; }
    }
    if (!lamp || pts.length < 2) return;
    const i = Math.min(pts.length - 2, Math.floor(t)), f = t - i;
    lamp.style.transform = `translate3d(${lerp(pts[i][0], pts[i + 1][0], f).toFixed(2)}px, ${lerp(pts[i][1], pts[i + 1][1], f).toFixed(2)}px, 0)`;
  }

  let looks = 0;
  app.on('frame', (s) => {
    const y = window.scrollY;
    if (!backdrop && app.film && looks < 400 && looks++ % 20 === 0) readWorld();   // the world may arrive a little after we do
    // tone of the pressable pills: indigo on light grounds, cream on dark ones (with a little hysteresis)
    const L = groundLum(s, y, 0.5, 34 / Math.max(1, vh));
    const t = L > 0.36 ? 'light' : L < 0.26 ? 'dark' : tone;
    if (t !== tone) { tone = t; nav.dataset.tone = t; }
    // ground of the display pills: the bar's from the same reading, the tray's from where it stands (right edge, mid height)
    const d = deckOf(L, deck);
    if (d !== deck) { deck = d; nav.dataset.deck = d; }
    if (rail) {
      const rd = railForm === 'tray' ? deckOf(groundLum(s, y, 0.985, 0.5), railDeck) : d;
      if (rd !== railDeck) { railDeck = rd; rail.dataset.deck = rd; }
    }
    // which section is at the middle of the screen
    const mid = y + vh * 0.5;
    let id = '';
    for (let i = 0; i < zones.length; i++) { if (mid >= zones[i].top && mid < zones[i].bottom) { id = zones[i].id; break; } }
    if (id !== hereId) { hereId = id; setHere(id); }
    // the lamp's place on the river
    if (knots.length > 1) {
      let rt = knots.length - 1;
      if (y <= knots[0]) rt = 0;
      else for (let i = 0; i < knots.length - 1; i++) { if (y < knots[i + 1]) { rt = i + (y - knots[i]) / (knots[i + 1] - knots[i]); break; } }
      if (Math.abs(rt - railAt) > 0.0015) { railAt = rt; drawRail(rt); }
    }
  });

  // the rail is six links where there is room for six targets, and a display (hidden from assistive tech) otherwise
  function railMode() {
    if (!rail) return;
    railForm = trayMq.matches ? 'tray' : stripMq.matches ? 'strip' : 'map';
    const linked = railForm !== 'map';
    if (linked) rail.removeAttribute('aria-hidden'); else rail.setAttribute('aria-hidden', 'true');
    stopEls.forEach((a) => { if (linked) a.removeAttribute('tabindex'); else a.tabIndex = -1; });
  }
  railMode();
  measure();
  let raf = 0;
  const remeasure = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { measure(); if (menuOpen) fitTicker(); }); };
  ScrollTrigger.addEventListener('refresh', measure);
  window.addEventListener('resize', remeasure);
  [trayMq, stripMq].forEach((mq) => { if (mq.addEventListener) mq.addEventListener('change', () => { railMode(); remeasure(); }); });
  const page = document.querySelector('main');
  if (window.ResizeObserver && page) new ResizeObserver(remeasure).observe(page);   // an opened question moves everything below it
  app.on('built', readWorld);

  // ---------------------------------------------------------------- the menu
  let menuOpen = false;
  let fitTicker = () => {};
  if (!menu || !toggle) return;
  const wipes = Array.from(menu.querySelectorAll('.menu__wipe i'));
  const scroller = menu.querySelector('.menu__scroll');
  const mbar = menu.querySelector('.menu__bar');
  const mchips = Array.from(menu.querySelectorAll('[data-menu="chip"]'));
  const items = Array.from(menu.querySelectorAll('.menu__list > li'));
  const nums = Array.from(menu.querySelectorAll('.menu__num'));
  const pops = Array.from(menu.querySelectorAll('.menu__pop'));       // the date numerals
  const layers = Array.from(menu.querySelectorAll('.menu__layer'));   // the tiles of the little stacks
  const foot = menu.querySelector('.menu__foot');
  const ticker = menu.querySelector('[data-ticker]');
  const closer = document.getElementById('menu-close');
  const pause = menu.querySelector('.menu__pause');
  const moving = [...wipes, ...mchips, ...items, ...nums, ...pops, ...layers, foot, pause].filter(Boolean);
  const CLEAN = 'transform,opacity,visibility';   // never 'all': the slabs carry their colours as inline custom properties
  let tl = null, held = [];

  // a modal dialog once scripting runs (without it the same markup is a plain block of links at the top of the page)
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-modal', 'true');
  menu.setAttribute('aria-labelledby', 'menu-title');

  // the tape at the foot: enough copies of the line to run for ever
  fitTicker = () => {
    if (!ticker || reduced) return;
    ticker.classList.add('is-run');
    const first = ticker.firstElementChild;
    const w = first.offsetWidth, room = ticker.parentElement.offsetWidth;
    if (!w || !room) return;
    const half = Math.ceil(room / w) + 1;
    while (ticker.children.length < half * 2) { const c = first.cloneNode(true); c.setAttribute('aria-hidden', 'true'); ticker.appendChild(c); }
    while (ticker.children.length > half * 2) ticker.lastElementChild.remove();
    ticker.style.setProperty('--dur', `${Math.max(12, Math.round((half * w) / 44))}s`);
  };

  // everything outside the dialog is inert while it is open
  const lock = (on) => {
    if (on) { held = Array.from(document.body.children).filter((el) => el !== menu && el.tagName !== 'SCRIPT' && !el.inert); held.forEach((el) => { el.inert = true; }); }
    else { held.forEach((el) => { el.inert = false; }); held = []; }
  };
  // app.menuCovered is true while the menu hides the whole page (event 'menu'): nothing beneath it needs drawing then
  const covered = (on) => { if (app.menuCovered === on) return; app.menuCovered = on; app.emit('menu', { open: menuOpen, covered: on }); };
  app.menuCovered = false;
  const focusables = () => Array.from(menu.querySelectorAll('a[href], button')).filter((el) => !el.hidden && el.offsetParent !== null);
  // hover and press belong to the stylesheet; it takes over once the choreography has let go of the transforms
  const settle = () => { gsap.set([...mchips, ...nums, ...pops, ...layers], { clearProps: 'transform,opacity' }); mbar.classList.add('is-live'); menu.classList.add('is-live'); };

  function setOpen(next) {
    if (next === menuOpen) return;
    menuOpen = next;
    toggle.setAttribute('aria-expanded', String(next));
    // where the page's scrollbar takes room, keep that room while the page is locked, so nothing shifts sideways
    if (next) root.style.setProperty('--sbw', `${Math.max(0, window.innerWidth - root.clientWidth)}px`);
    root.classList.toggle('menu-open', next);
    if (tl) { tl.kill(); tl = null; }
    const still = calm();
    if (next) {
      const fresh = !menu.classList.contains('is-open');
      menu.classList.add('is-open');
      lock(true);
      if (app.lenis) app.lenis.stop();
      if (scroller) scroller.scrollTop = 0;
      fitTicker();
      if (still) {
        gsap.set(moving, { clearProps: CLEAN });
        mbar.classList.add('is-live'); menu.classList.add('is-live');
        covered(true);
      } else {
        mbar.classList.remove('is-live'); menu.classList.remove('is-live');
        if (fresh) gsap.set(wipes, { yPercent: -100 });
        tl = gsap.timeline({ onComplete: settle })
          .call(covered, [true], 0.95)
          .to(wipes, { yPercent: 0, duration: 0.72, ease: 'power4.out', stagger: 0.085 }, 0)
          .fromTo(mchips, { scale: 0.4, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.55, ease: 'back.out(2.2)', stagger: 0.07 }, 0.26)
          .fromTo(items, { opacity: 0 }, { opacity: 1, duration: 0.12, ease: 'none', stagger: 0.05 }, 0.3)   // opacity, not visibility: focus moves in at once
          .fromTo(items, { y: 56, scale: 0.6, rotate: (i) => (i % 2 ? 5 : -5) }, { y: 0, scale: 1, rotate: 0, duration: 0.66, ease: 'back.out(1.8)', stagger: 0.05 }, 0.3)
          .fromTo(nums, { scale: 0, rotate: -160 }, { scale: 1, rotate: 0, duration: 0.6, ease: 'back.out(3)', stagger: 0.05 }, 0.5);
        // the toys: a numeral jumps up from under its slab, a stack drops together tile by tile
        items.forEach((li, i) => {
          const at = 0.52 + i * 0.05;
          const pop = li.querySelector('.menu__pop');
          if (pop) tl.fromTo(pop, { yPercent: 125, rotate: 16 }, { yPercent: 0, rotate: 0, duration: 0.75, ease: 'back.out(1.9)' }, at);
          const stack = li.querySelectorAll('.menu__layer');
          if (stack.length) {
            tl.fromTo(stack, { opacity: 0 }, { opacity: 1, duration: 0.1, ease: 'none', stagger: 0.08 }, at)
              .fromTo(stack, { y: (j, el) => -1.25 * el.offsetWidth }, { y: 0, duration: 0.55, ease: 'bounce.out', stagger: 0.08 }, at);
          }
        });
        if (foot) tl.fromTo(foot, { yPercent: 100, opacity: 1 }, { yPercent: 0, duration: 0.55, ease: 'back.out(1.2)' }, 0.5);
        if (pause && !pause.hidden) tl.fromTo(pause, { scale: 0, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.5, ease: 'back.out(2.4)', clearProps: 'transform' }, 0.86);
      }
      const first = links[0] || closer;
      if (first) first.focus({ preventScroll: true });
    } else {
      covered(false);
      lock(false);
      if (app.lenis) app.lenis.start();
      toggle.focus({ preventScroll: true });
      const done = () => { menu.classList.remove('is-open'); gsap.set(moving, { clearProps: CLEAN }); };
      if (still) done();
      else {
        mbar.classList.remove('is-live'); menu.classList.remove('is-live');
        tl = gsap.timeline({ onComplete: done })
          .to([...items, ...mchips, foot].filter(Boolean), { opacity: 0, scale: (i, el) => (el === foot ? 1 : 0.9), duration: 0.18, ease: 'power2.in', stagger: { amount: 0.08, from: 'end' } }, 0)
          .to(wipes.slice().reverse(), { yPercent: 100, duration: 0.5, ease: 'power3.in', stagger: 0.07 }, 0.04);
      }
    }
  }

  toggle.addEventListener('click', () => setOpen(!menuOpen));
  if (closer) closer.addEventListener('click', () => setOpen(false));
  // the little map in the bar is too small to aim at: a tap anywhere on it opens the menu
  if (rail) rail.addEventListener('click', (e) => { if (railForm !== 'map') return; e.preventDefault(); setOpen(true); });
  document.addEventListener('keydown', (e) => {
    if (!menuOpen) return;
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); return; }
    if (e.key !== 'Tab') return;
    const f = focusables();
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1], at = document.activeElement;
    if (!menu.contains(at)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && at === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  });
  app.on('navigate', () => setOpen(false));

  // "Pause motion": a real toggle button. Not offered when the visitor already prefers reduced motion.
  if (pause) {
    if (reduced) pause.hidden = true;
    else {
      const sync = () => pause.setAttribute('aria-pressed', String(!!app.paused));
      pause.addEventListener('click', () => app.setPaused(!app.paused));
      app.on('paused', sync);
      sync();
    }
  }
}
