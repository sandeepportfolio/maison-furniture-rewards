// #glance — The programme: three days in Vijayawada (docs/BRIEF.md §5, docs/CONTENT.md).
// The markup and stylesheet already show the finished page; this module only choreographs it.
//
//   head   one shot: the tag pops, the title's words rise through their lines, "never" is stamped on.
//   cards  Each row of cards begins as an isometric stack of slabs lying at the world's camera angle
//          (rotateX 54.7356deg, rotateZ 45deg). Scroll is the playhead of the FLIGHT only: the slabs lift off
//          the stack one by one, stand up and deal themselves out into the grid. The small details are never
//          tied to the scroll: as a slab comes upright a one-shot on the clock spins the date's reels, drops
//          the folded silks onto their pile, stitches the patches on, stamps the seal and slides the calendar buttons in,
//          and it always runs to the end. And the moment the scroll comes to rest, any row that has begun to
//          deal finishes dealing by itself, so a still page never shows a half-flown card.
//          Once a card has landed it stays (and its CSS idle loops begin: see .is-in in the stylesheet).
//   foot   one shot: the banner pops, then its label, its buttons and the three date tiles drop onto their steps.
//
//   file   "Download all seven events": one calendar file, built from the programme's own calendar links.
//
// Every hidden start state is set here with gsap.set(), never in CSS and never inside a scrubbed timeline,
// so nothing can be left invisible. Only transform and opacity are animated. With reduced motion nothing runs.
import { EASE } from './reveal.js';

const ISO_PITCH = 54.7356;   // the world's camera: rotateX(54.7356deg) rotateZ(45deg)
const TAKE_OVER = 0.8;       // past this much of its flight a slab finishes on the clock, wherever the scroll stops
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function init(app) {
  const root = document.getElementById('glance');
  if (!root) return;
  calendarFile(root);
  if (app.reduced) return;   // everything is simply visible and still

  const { gsap, ScrollTrigger } = app;
  const one = (sel, el = root) => el.querySelector(sel);
  const all = (sel, el = root) => Array.from(el.querySelectorAll(sel));

  // ------------------------------------------------------------------ head
  const head = one('.glance__head');
  if (head) {
    const tag = one('.glance__tag', head), when = one('.glance__when', head), never = one('.glance__never', head);
    const words = all('.glance__w', head), says = all('.glance__say', head);
    gsap.set(tag, { scale: 0, rotation: -26 });
    gsap.set(when, { opacity: 0, x: -28 });
    gsap.set(words, { yPercent: 122, rotation: 6 });
    gsap.set(says, { opacity: 0, y: 24 });
    gsap.set(never, { scale: 0, rotation: -32 });
    const tl = gsap.timeline({
      paused: true,
      onComplete: () => gsap.set([tag, when, never, ...words, ...says], { clearProps: 'transform,opacity' }),
    });
    tl.to(tag, { scale: 1, rotation: 0, duration: 0.6, ease: 'back.out(2)' }, 0)
      .to(when, { opacity: 1, x: 0, duration: 0.7, ease: EASE }, 0.14)
      .to(words, { yPercent: 0, rotation: 0, duration: 0.9, ease: 'back.out(1.35)', stagger: 0.09 }, 0.08)
      .to(says, { opacity: 1, y: 0, duration: 0.8, ease: EASE, stagger: 0.16 }, 0.5)
      .to(never, { scale: 1, rotation: 0, duration: 0.55, ease: 'back.out(2.6)' }, 0.95);
    ScrollTrigger.create({ trigger: head, start: 'top 84%', once: true, onEnter: () => tl.play() });
  }

  // ------------------------------------------------------------------ the three cards
  const list = one('.glance__list');
  const items = list ? all('.gday', list).map((li, index) => {
    const num = one('.gday__num', li);
    return {
      li, index, done: false, queued: false, closing: false, tl: null, st: null, close: null,
      fly: one('.gday__fly', li), card: one('.gday__card', li),
      reels: (num && buildRoll(num)) || [],
      chips: all('.fabric', li), cals: all('.gday__cal', li), seal: one('.gday__seal', li), silks: all('.gday__silks i', li),
    };
  }).filter((it) => it.fly && it.card) : [];

  /** Rebuild a numeral as one window per digit, each digit on a reel of copies of itself.
   *  The reels spin once as the card lands, and the date reads correctly at every instant. */
  function buildRoll(num) {
    const text = (num.dataset.num || num.textContent || '').trim();
    if (!/^\d{2}$/.test(text)) return null;
    num.textContent = '';
    return text.split('').map((d, i) => {
      const col = document.createElement('span'); col.className = 'gnum__col';
      const reel = document.createElement('span'); reel.className = 'gnum__strip';
      const turns = 2 + i;                                  // the second reel spins one turn more
      for (let k = 0; k <= turns; k++) { const s = document.createElement('span'); s.textContent = d; reel.appendChild(s); }
      col.appendChild(reel); num.appendChild(col);
      return { reel, to: -100 * turns / (turns + 1) };
    });
  }

  const columns = () => Math.max(1, getComputedStyle(list).gridTemplateColumns.split(' ').filter(Boolean).length);

  /** Where a card's slab lies in the stack, and when its flight starts and ends (all in px). */
  function plan(it) {
    const cols = columns();
    const row = Math.floor(it.index / cols), j = it.index % cols;
    const peers = items.filter((o) => Math.floor(o.index / cols) === row);
    const rowTop = Math.min(...peers.map((o) => o.li.offsetTop));
    const rowBottom = Math.max(...peers.map((o) => o.li.offsetTop + o.li.offsetHeight));
    const rowLeft = Math.min(...peers.map((o) => o.li.offsetLeft));
    const rowRight = Math.max(...peers.map((o) => o.li.offsetLeft + o.li.offsetWidth));
    const w = it.li.offsetWidth, h = it.li.offsetHeight;
    const vh = window.innerHeight;
    const scale = cols >= 2 ? 0.46 : 0.5;
    const slabH = (w + h) * 0.7071 * scale * 0.5774;            // height of the lying slab on screen
    const step = clamp(slabH * 0.15, 16, 32);                   // each slab rests this much above the next
    const stackH = slabH + (peers.length - 1) * step;
    const stackX = peers.length > 1 ? (rowLeft + rowRight) / 2 : it.li.offsetLeft + w / 2;
    const stackY = rowTop + 6 + stackH - slabH / 2;             // centre of the bottom slab
    const listTop = list.getBoundingClientRect().top + window.scrollY;
    // The flight starts once the whole stack has come into view, the first card first. The last card has
    // landed no later than the moment the row's bottom edge comes into view, and never later than with the
    // row sitting comfortably below the nav.
    const first = Math.min(cols > 1 ? 0.76 : 0.74, Math.max(0.5, (vh - stackH - 28) / vh));   // (a very low screen cannot wait for the whole stack)
    const floor = cols >= 2 ? 0.2 : 0.4;
    const last = Math.min(first - 0.12, Math.max(floor, 1 - (rowBottom - rowTop + 48) / vh));
    const lag = Math.min(0.055, (first - last) * 0.22);
    const start = Math.round(listTop + rowTop - vh * (first - j * lag));
    const dist = Math.round(Math.max(140, vh * (first - last - (peers.length - 1) * lag)));
    return {
      x: stackX - (it.li.offsetLeft + w / 2),
      y: stackY - (peers.length - 1 - j) * step - (it.li.offsetTop + h / 2),
      scale, start, end: start + dist,
    };
  }

  /** The small details wait out of sight. Set once, on their own: never inside the scrubbed timeline. */
  function hideDetails(it) {
    gsap.set(it.chips, { scale: 0.6, opacity: 0 });
    gsap.set(it.silks, { y: -64, opacity: 0 });
    if (it.seal) gsap.set(it.seal, { scale: 0, rotation: -70 });
    gsap.set(it.cals, { y: 24, opacity: 0 });
  }

  /** Take a card off the scroll, leaving it exactly where it is. */
  function release(it) {
    const st = it.st;
    if (!st) return;
    it.st = null;
    const tween = st.getTween && st.getTween();
    if (tween) tween.kill();
    st.kill(false, true);   // no rewind, and the flight timeline survives
  }

  /** The card is home: drop every inline style and let its idle loops begin. */
  function land(it) {
    if (it.done) return;
    it.done = true;
    release(it);
    if (it.close) { it.close.kill(); it.close = null; }
    if (it.tl) it.tl.kill();
    gsap.set([it.fly, it.card, it.seal, ...it.cals, ...it.chips, ...it.silks].filter(Boolean), { clearProps: 'transform,opacity' });
    it.reels.forEach((r) => { gsap.set(r.reel, { yPercent: r.to, y: 0 }); r.reel.style.willChange = 'auto'; });
    it.li.classList.add('is-in');   // the cloth starts to catch the light
  }

  /** Ask for a card to be finished. Never done inside a ScrollTrigger callback (it would be torn down under
   *  ScrollTrigger's feet, and a refresh would write the stack position back): always on a later tick. */
  function queue(it, delay = 0) {
    if (it.done || it.queued) return;
    it.queued = true;
    gsap.delayedCall(0.01 + delay, () => finish(it));
  }

  /** Finish a card on the clock: what is left of its flight, then its details, always to the end. */
  function finish(it) {
    if (it.done || it.closing) return;
    it.closing = true;
    release(it);
    const box = it.li.getBoundingClientRect();
    if (box.bottom < 0 || box.top > window.innerHeight) { land(it); return; }   // nobody is watching: simply be there
    const left = 1 - it.tl.progress();
    const fly = 0.2 + left * 0.75;                 // seconds for the rest of the flight
    const at = Math.max(0, fly - 0.34);            // the details begin as the slab comes upright
    const tl = it.close = gsap.timeline({ onComplete: () => land(it) });
    tl.to(it.tl, { progress: 1, duration: fly, ease: 'sine.out' }, 0);
    it.reels.forEach((r, i) => tl.fromTo(r.reel, { yPercent: 0 }, { yPercent: r.to, duration: 0.72, ease: 'back.out(1.25)' }, at + i * 0.08));
    it.silks.forEach((s, i) => {
      tl.to(s, { opacity: 1, duration: 0.12, ease: 'none' }, at + 0.16 + i * 0.075)
        .to(s, { y: 0, duration: 0.5, ease: 'bounce.out' }, at + 0.16 + i * 0.075);
    });
    it.chips.forEach((c, i) => {
      tl.to(c, { opacity: 1, duration: 0.14, ease: 'none' }, at + 0.3 + i * 0.075)
        .to(c, { scale: 1, duration: 0.42, ease: 'back.out(1.4)' }, at + 0.3 + i * 0.075);
    });
    if (it.seal) tl.to(it.seal, { scale: 1, rotation: 0, duration: 0.55, ease: 'back.out(2)' }, at + 0.28);
    it.cals.forEach((c, i) => {
      tl.to(c, { opacity: 1, duration: 0.2, ease: 'none' }, at + 0.3 + i * 0.1)
        .to(c, { y: 0, duration: 0.45, ease: 'back.out(1.7)' }, at + 0.3 + i * 0.1);
    });
  }

  items.forEach((it) => {
    hideDetails(it);
    const p = () => plan(it);
    const check = (self) => { if (self.progress >= TAKE_OVER) queue(it); };
    const tl = it.tl = gsap.timeline({
      defaults: { duration: 1, ease: 'none' },
      scrollTrigger: {
        trigger: it.li, start: () => p().start, end: () => p().end,
        scrub: 0.55, invalidateOnRefresh: true,
        onUpdate: check, onRefresh: check, onLeave: check,
      },
    });
    it.st = tl.scrollTrigger;
    // the slab lifts off the stack, flies to its place and stands up
    tl.fromTo(it.fly, { x: () => p().x, rotationX: ISO_PITCH }, { x: 0, rotationX: 0, ease: 'power2.inOut' }, 0)
      .fromTo(it.fly, { y: () => p().y }, { y: 0, ease: 'power3.out' }, 0)
      .fromTo(it.fly, { scale: () => p().scale }, { scale: 1, ease: 'power2.inOut' }, 0)
      .fromTo(it.card, { rotation: 45 }, { rotation: 0, ease: 'back.out(1.2)' }, 0);
  });

  // The scroll has come to rest: a row that has begun to deal finishes dealing, one slab after the other.
  function rest() {
    if (items.every((it) => it.done)) { ScrollTrigger.removeEventListener('scrollEnd', rest); return; }
    const cols = columns();
    const rows = new Set();
    items.forEach((it) => { if (!it.done && (it.queued || (it.st && it.st.progress > 0.03))) rows.add(Math.floor(it.index / cols)); });
    if (!rows.size) return;
    let n = 0;
    items.forEach((it) => { if (!it.done && !it.queued && rows.has(Math.floor(it.index / cols))) queue(it, n++ * 0.12); });
  }
  if (items.length) {
    ScrollTrigger.addEventListener('scrollEnd', rest);
    gsap.delayedCall(1.4, rest);   // a page opened part-way down has no scroll to wait for
  }

  // ------------------------------------------------------------------ foot
  const foot = one('.glance__foot');
  const save = one('.gsave');
  let playFoot = () => {};
  if (foot && save) {
    const label = one('.gsave__label', save), btns = all('.gsave__btn', save);
    const lines = all('.gsave__line, .gsave__addr, .gsave__times', save), notes = all('.gsave__file, .gsave__note', save);
    const tiles = all('.gsave__tiles i', save);   // the three dates, an isometric staircase of tiles
    gsap.set(save, { y: 80, scale: 0.9, rotation: 3.5, opacity: 0 });
    gsap.set(label, { scale: 0, rotation: -20 });
    gsap.set([...lines, ...notes], { opacity: 0, y: 22 });
    gsap.set(btns, { scale: 0.4, opacity: 0 });
    gsap.set(tiles, { y: -90, opacity: 0 });
    const tl = gsap.timeline({
      paused: true,
      onComplete: () => { gsap.set([save, label, ...lines, ...notes, ...btns, ...tiles], { clearProps: 'transform,opacity' }); save.classList.add('is-in'); },
    });
    tl.to(save, { opacity: 1, duration: 0.3, ease: 'power1.out' }, 0)
      .to(save, { y: 0, scale: 1, rotation: 0, duration: 0.95, ease: 'back.out(1.5)' }, 0)
      .to(label, { scale: 1, rotation: 0, duration: 0.5, ease: 'back.out(2.2)' }, 0.3)
      .to(lines, { opacity: 1, y: 0, duration: 0.8, ease: EASE, stagger: 0.09 }, 0.36)
      .to(btns, { scale: 1, opacity: 1, duration: 0.6, ease: 'back.out(2)', stagger: 0.12 }, 0.55)
      .to(notes, { opacity: 1, y: 0, duration: 0.8, ease: EASE, stagger: 0.1 }, 0.8);
    // the tiles drop onto their steps from the bottom one up: 12, 13, 14
    tiles.forEach((t, i) => {
      tl.to(t, { opacity: 1, duration: 0.14, ease: 'none' }, 0.5 + i * 0.12)
        .to(t, { y: 0, duration: 0.62, ease: 'bounce.out' }, 0.5 + i * 0.12);
    });
    let played = false;
    playFoot = (now) => { if (!played) { played = true; tl.play(); } if (now) tl.progress(1); };
    ScrollTrigger.create({ trigger: foot, start: 'top 90%', once: true, onEnter: () => playFoot(false) });
  }

  // Keyboard: a link that takes focus before its card has landed brings the card in at once.
  root.addEventListener('focusin', (e) => {
    const t = e.target;
    if (!t || !t.closest) return;
    const li = t.closest('.gday');
    if (li) { const it = items.find((o) => o.li === li); if (it) land(it); }
    else if (foot && foot.contains(t)) playFoot(true);
  });
}

// -------------------------------------------------------------------- the calendar file
/** Show the download button. The file is read off the programme's own "Add" links when it is asked for, so the
 *  times are written in one place only, and an event changed or hidden in the admin is changed or left out here. */
function calendarFile(root) {
  const btn = root.querySelector('.gsave__file');
  if (!btn) return;
  btn.hidden = false;
  btn.addEventListener('click', () => {
    const links = Array.from(root.querySelectorAll('.gev__cal')).filter((a) => !a.closest('[hidden]'));
    const url = URL.createObjectURL(new Blob([buildIcs(links.map((a) => a.href))], { type: 'text/calendar;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'srinivas-weds-thapaswini.ics';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });
}

/** One iCalendar file from Google Calendar template links. Times are India time in the links and UTC in the file. */
export function buildIcs(hrefs) {
  const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
  const utc = (t) => {   // 20270215T020100 in India is 20270214T203100Z
    const [, y, m, d, hh, mm, ss] = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)$/.exec(t).map(Number);
    return new Date(Date.UTC(y, m - 1, d, hh, mm, ss) - 330 * 60000).toISOString().replace(/[-:]|\.\d+/g, '');
  };
  const bytes = new TextEncoder();
  const fold = (line) => {   // no line longer than 75 bytes, never cut inside a character
    let out = '', n = 0;
    for (const ch of line) { const b = bytes.encode(ch).length; if (n + b > 74) { out += '\r\n '; n = 1; } out += ch; n += b; }
    return out;
  };
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Srinivas and Thapaswini//Wedding programme//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  hrefs.forEach((href) => {
    const q = new URL(href).searchParams;
    const [from, to] = (q.get('dates') || '').split('/');
    if (!from || !to) return;
    const timed = from.includes('T');
    const at = (name, t) => (timed ? `${name}:${utc(t)}` : `${name};VALUE=DATE:${t}`);
    const title = q.get('text') || '';
    const uid = title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    lines.push('BEGIN:VEVENT', `UID:${uid}@srinivas-weds-thapaswini`, `DTSTAMP:${stamp}`, at('DTSTART', from), at('DTEND', to),
      `SUMMARY:${esc(title)}`, `DESCRIPTION:${esc(q.get('details') || '')}`, `LOCATION:${esc(q.get('location') || '')}`, 'END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
