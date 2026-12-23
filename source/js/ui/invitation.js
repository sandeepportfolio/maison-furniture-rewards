// #invitation — the cream page after the hero island (docs/BRIEF.md §5).
//
// 1. The countdown to the muhurtham (2:01 am IST in the night of Sunday 14 February 2027, which is
//    02:01 on the 15th by the calendar), with states for the hours of the wedding itself and after. Each digit sits in its own window and rolls when it changes.
// 2. The choreography: the heading pops, the invitation arrives word by word with the names landing
//    on their chips, the couple's two halves slide together as you scroll (scroll is the playhead
//    until they meet; then they stay joined, the ampersand springs in and the sticker is slapped on),
//    the marquee bands slide in and then drift with the scroll, the countdown tiles pop and their
//    digits roll up, and each little island pops up and bounces inside its own cell, then its date.
//
// The markup and stylesheet already show the finished page. Every hidden start state is set here
// with gsap.set(), never in CSS, so nothing can be left invisible if this module does not run.

export function init(app) {
  const root = document.getElementById('invitation');
  if (!root) return;
  const countdown = initCountdown(app, root);
  if (app.reduced) return; // everything is simply visible and still
  try {
    initMotion(app, root, countdown);
  } catch (e) {
    console.error('[ui:invitation] motion', e);
    app.gsap.set(root.querySelectorAll('[data-inv], [data-inv] *, .countdown *, .days *'), { clearProps: 'opacity,visibility,transform' });
  }
}

/* ------------------------------------------------------------------ countdown */

function initCountdown(app, root) {
  const el = root.querySelector('#countdown');
  if (!el) return null;
  const { gsap } = app;
  const moved = Date.parse(window.__content?.data?.settings?.countdown);   // admin override (docs/ADMIN.md)
  const target = Number.isFinite(moved) ? moved : Date.parse(el.dataset.target);
  const end = Number.isFinite(moved) ? moved + 2 * 86400000 : Date.parse(el.dataset.end);
  const label = el.querySelector('[data-countdown-label]');
  const grid = el.querySelector('[data-countdown-grid]');
  const note = el.querySelector('.countdown__note');
  const pad = (n) => String(n).padStart(2, '0');

  // digits roll only while the tiles are on screen and motion is welcome (and not while the tiles are arriving)
  const state = { el, running: false, quiet: false };
  let onScreen = false;
  const lively = () => onScreen && !state.quiet && !app.reduced && !app.paused && !document.hidden;
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((entries) => { onScreen = entries[entries.length - 1].isIntersecting; }).observe(el);
  }

  const digit = (ch) => { const d = document.createElement('span'); d.className = 'roll__d'; d.textContent = ch; return d; };

  /** Turn a <dd> into a row of one-digit windows. Returns set(string). */
  function roller(dd) {
    const sr = document.createElement('span');
    sr.className = 'sr-only';
    const view = document.createElement('span');
    view.className = 'roll';
    view.setAttribute('aria-hidden', 'true');
    dd.textContent = '';
    dd.append(sr, view);
    const cols = [];
    let shown = '';
    return (str) => {
      if (str === shown) return;
      const roll = shown !== '' && lively();
      shown = str;
      sr.textContent = str;
      dd.dataset.len = String(str.length);
      while (cols.length > str.length) cols.shift().remove();
      while (cols.length < str.length) {
        const c = document.createElement('span');
        c.className = 'roll__col';
        c.append(digit(''));
        view.prepend(c);
        cols.unshift(c);
      }
      cols.forEach((c, i) => {
        const cur = c.lastElementChild;
        const ch = str[i];
        if (cur.textContent === ch) return;
        if (!roll) {
          // swap the numeral in place; anything still rolling out is dropped
          Array.from(c.children).slice(0, -1).forEach((old) => { gsap.killTweensOf(old); old.remove(); });
          cur.textContent = ch;
          return;
        }
        const next = digit(ch);
        cur.classList.add('is-out');
        c.append(next);
        // old and new travel together, like one strip of numerals behind a window
        gsap.to(cur, { yPercent: -100, duration: 0.55, ease: 'back.out(1.7)', overwrite: true, onComplete: () => cur.remove() });
        gsap.fromTo(next, { yPercent: 100 }, { yPercent: 0, duration: 0.55, ease: 'back.out(1.7)', overwrite: true, clearProps: 'transform' });
      });
    };
  }

  const set = {};
  el.querySelectorAll('[data-unit]').forEach((dd) => { set[dd.dataset.unit] = roller(dd); });
  const put = (k, v) => { if (set[k]) set[k](v); };

  function tick() {
    const now = Date.now();
    const left = target - now;
    if (left > 0) {
      const s = Math.floor(left / 1000);
      put('days', String(Math.floor(s / 86400)));
      put('hours', pad(Math.floor((s % 86400) / 3600)));
      put('minutes', pad(Math.floor((s % 3600) / 60)));
      put('seconds', pad(s % 60));
      return true;
    }
    const after = now >= end;
    const message = now < target + 3 * 3600000 ? 'It is the muhurtham' : after ? 'Married on the night of 14 February 2027' : 'Just married';
    if (label) label.textContent = message;
    el.setAttribute('aria-label', message);   // the group no longer counts anything
    if (grid) grid.hidden = true;
    if (note) note.hidden = true;
    el.classList.add('is-done');
    el.classList.toggle('is-after', after);
    return false;
  }

  state.running = tick();
  if (state.running) {
    const id = setInterval(() => { if (!tick()) clearInterval(id); }, 250);
  }
  return state;
}

/* ------------------------------------------------------------------ motion */

function initMotion(app, root, countdown) {
  const { gsap, ScrollTrigger, SplitText } = app;
  const q = (k) => root.querySelector(`[data-inv="${k}"]`);
  const qa = (sel, el = root) => Array.from(el.querySelectorAll(sel));

  /** Drop every start state inside a block, so it shows as the stylesheet draws it. */
  const show = (el) => {
    const all = [el, ...qa('*', el)];
    gsap.killTweensOf(all);
    gsap.set(all, { clearProps: 'opacity,visibility,transform,transformOrigin' });
    all.forEach((n) => n.style.removeProperty('--mark'));
  };

  // A block plays once, the first time it comes into view from either direction, or at once if
  // something inside it takes keyboard focus.
  const blocks = [];
  function once(trigger, play, start = 'top 84%') {
    if (!trigger) return;
    let done = false;
    let st = null;
    const run = () => {
      if (done) return;
      done = true;
      if (st) st.kill();
      // a block that fails to play must never stay hidden: show it as the stylesheet draws it
      try { play(); } catch (e) { console.error('[ui:invitation] block', e); show(trigger); }
    };
    st = ScrollTrigger.create({ trigger, start, onEnter: run, onEnterBack: run });
    if (done) st.kill();
    blocks.push([trigger, run]);
  }
  root.addEventListener('focusin', (e) => {
    blocks.forEach(([el, run]) => { if (el.contains(e.target)) run(); });
  });

  /* ---- 1 · heading: the tag slaps on, the Telugu rises a whole line at a time ---- */
  const tag = q('tag'), te = q('te'), gloss = q('gloss');
  const teWords = te ? qa('span', te) : [];
  if (tag) gsap.set(tag, { scale: 0, rotation: -26 });
  gsap.set(te, { autoAlpha: 0 });
  if (gloss) gsap.set(gloss, { autoAlpha: 0, y: 22 });
  once(q('head'), () => {
    // group the words by the line they sit on: Telugu never moves in smaller pieces than a line
    const lines = [];
    teWords.forEach((w) => {
      const last = lines[lines.length - 1];
      if (last && Math.abs(last.top - w.offsetTop) < 4) last.els.push(w); else lines.push({ top: w.offsetTop, els: [w] });
    });
    const tl = gsap.timeline();
    if (tag) tl.to(tag, { scale: 1, rotation: -4, duration: 0.7, ease: 'back.out(2.6)', clearProps: 'transform' }, 0);
    tl.set(te, { autoAlpha: 1 }, 0.1);
    lines.forEach((line, i) => {
      tl.fromTo(line.els, { yPercent: 46, autoAlpha: 0 }, { yPercent: 0, autoAlpha: 1, duration: 0.85, ease: 'back.out(1.5)' }, 0.1 + i * 0.13);
    });
    tl.set(teWords, { clearProps: 'all' });
    if (gloss) tl.to(gloss, { autoAlpha: 1, y: 0, duration: 0.7, ease: 'back.out(1.6)', clearProps: 'transform' }, 0.55);
  }, 'top 80%');

  /* ---- 1 · the invitation: words in rhythm, the names land on their chips ---- */
  const kicker = q('kicker'), text = q('text'), more = q('more'), note = q('note');
  if (kicker) gsap.set(kicker, { autoAlpha: 0, y: 22 });
  if (text) gsap.set(text, { autoAlpha: 0 });
  once(q('say'), () => {
    const tl = gsap.timeline();
    if (kicker) tl.to(kicker, { autoAlpha: 1, y: 0, duration: 0.7, ease: 'back.out(1.8)', clearProps: 'transform' }, 0);
    if (!text) return;
    gsap.set(text, { autoAlpha: 1 });  // from here on the sentence can only be hidden word by word, by tweens that end visible
    const split = new SplitText(text, { type: 'words', aria: 'none', wordsClass: 'inv-word' });
    const chips = qa('.inv-chip', text);
    const units = split.words.filter((w) => !w.closest('.inv-chip')).concat(chips)
      .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING ? 1 : -1));
    const marks = qa('.inv-say__mark', text);
    gsap.set(marks, { '--mark': 0 });
    // the highlighter swipes under the date once its words have landed
    marks.forEach((m) => {
      let last = 0;
      units.forEach((u, i) => { if (m.contains(u)) last = i; });
      tl.to(m, { '--mark': 1, duration: 0.5, ease: 'power3.out' }, 0.12 + last * 0.042 + 0.3);
    });
    units.forEach((u, i) => {
      const at = 0.12 + i * 0.042;
      if (u.classList.contains('inv-chip')) tl.from(u, { scale: 0.5, rotation: i % 2 ? 12 : -12, autoAlpha: 0, duration: 0.7, ease: 'back.out(1.7)' }, at);
      else tl.from(u, { yPercent: 80, autoAlpha: 0, duration: 0.55, ease: 'back.out(1.9)' }, at);
    });
    tl.call(() => split.revert());
  }, 'top 80%');

  if (more) {
    gsap.set(more, { autoAlpha: 0, y: 24 });
    once(more, () => gsap.to(more, { autoAlpha: 1, y: 0, duration: 0.8, ease: 'back.out(1.6)', clearProps: 'transform' }), 'top 90%');
  }

  /* ---- 2 · the couple: two halves on rails. Scroll is the playhead until they meet; from then on they stay
     joined, and only then (in time, not scrubbed) the ampersand springs onto the seam and the sticker lands ---- */
  const couple = q('couple'), groom = q('groom'), bride = q('bride'), amp = q('amp');
  if (couple && groom && bride) {
    if (amp) gsap.set(amp, { scale: 0, rotation: -200 });
    if (note) gsap.set(note, { autoAlpha: 0, scale: 0.3, rotation: -26 });
    const slide = gsap.timeline({ paused: true, defaults: { ease: 'power2.out', duration: 1 } })
      .fromTo(groom, { xPercent: -40, rotation: -7 }, { xPercent: 0, rotation: 0 }, 0)
      .fromTo(bride, { xPercent: 40, rotation: 7 }, { xPercent: 0, rotation: 0 }, 0);
    let joined = false;
    let st = null;
    const land = () => {
      slide.kill();
      gsap.set([groom, bride], { clearProps: 'transform' });
      if (amp) gsap.to(amp, { scale: 1, rotation: 0, duration: 0.75, ease: 'back.out(2.6)', clearProps: 'transform' });
      if (note) gsap.to(note, { autoAlpha: 1, scale: 1, rotation: -4, duration: 0.9, ease: 'back.out(2.4)', delay: 0.22, clearProps: 'transform' });
    };
    const join = () => {
      if (joined) return;
      joined = true;
      if (st) st.kill();
      gsap.to(slide, { progress: 1, duration: 0.3 * (1 - slide.progress()) + 0.05, ease: 'power2.out', overwrite: true, onComplete: land });
    };
    const follow = (p) => {
      if (joined) return;
      if (p >= 0.999) join();
      else gsap.to(slide, { progress: p, duration: 0.5, ease: 'power3.out', overwrite: true });
    };
    st = ScrollTrigger.create({
      trigger: couple, start: 'top 98%', end: 'top 66%',
      onUpdate: (self) => follow(self.progress),
      onRefresh: (self) => follow(self.progress),
      onLeave: join,
    });
    if (joined) st.kill(); else follow(st.progress);
  }

  /* ---- 3 · marquee: the bands slide in from opposite sides, then drift with the scroll ---- */
  const marquee = q('marquee');
  const bands = qa('[data-inv="band"]'), rails = qa('[data-inv="rail"]');
  if (marquee && bands.length) {
    bands.forEach((b, i) => gsap.set(b, { xPercent: i % 2 ? -104 : 104 }));
    once(marquee, () => {
      gsap.to(bands, { xPercent: 0, duration: 1.15, ease: 'expo.out', stagger: 0.12 });
    }, 'top 92%');
    rails.forEach((rail, i) => {
      const far = () => -0.2 * window.innerWidth;
      gsap.fromTo(rail, { x: i % 2 ? far : 0 }, {
        x: i % 2 ? 0 : far, ease: 'none',
        scrollTrigger: { trigger: marquee, start: 'top bottom', end: 'bottom top', scrub: 0.6, invalidateOnRefresh: true },
      });
    });
  }

  /* ---- 4 · countdown: the tiles pop in a row and the digits roll up into their windows ---- */
  if (countdown) {
    const intro = qa('[data-inv="count-intro"] > *', countdown.el);
    const tiles = countdown.running ? qa('.countdown__tile', countdown.el) : [];
    const tilt = [-9, 6, -5, 9];
    gsap.set(intro, { autoAlpha: 0, y: 24 });
    gsap.set(tiles, { autoAlpha: 0, y: 70, scale: 0.55, rotation: (i) => tilt[i % 4] });
    once(countdown.el, () => {
      countdown.quiet = true; // numerals change in place until every digit has rolled up
      gsap.delayedCall(1.8, () => { countdown.quiet = false; });
      gsap.to(intro, { autoAlpha: 1, y: 0, duration: 0.8, ease: 'back.out(1.6)', stagger: 0.08, clearProps: 'transform' });
      gsap.to(tiles, { autoAlpha: 1, y: 0, scale: 1, rotation: 0, duration: 0.9, ease: 'back.out(2)', stagger: 0.09, delay: 0.1, clearProps: 'transform' });
      const digits = qa('.roll__col > .roll__d:last-child', countdown.el);
      gsap.from(digits, { yPercent: 115, duration: 0.8, ease: 'back.out(1.8)', stagger: 0.06, delay: 0.4, clearProps: 'transform' });
    }, 'top 82%');
  }

  /* ---- 5 · the three days: each island drops and bounces, then its date, then its name ---- */
  const dTitle = q('days-title'), dMeta = q('days-meta');
  if (dTitle) gsap.set(dTitle, { autoAlpha: 0, y: 30 });
  if (dMeta) gsap.set(dMeta, { autoAlpha: 0, y: 20 });
  once(q('days'), () => {
    gsap.to([dTitle, dMeta].filter(Boolean), { autoAlpha: 1, y: 0, duration: 0.8, ease: 'back.out(1.7)', stagger: 0.1, clearProps: 'transform' });
  });

  // Each island is its own trigger (on a phone the second row plays when it is reached, not while it is still
  // below the screen). Islands that arrive together follow one another by a beat. Every piece starts small and a
  // short way above its place and grows as it falls, so its top never rises past where it will rest: nothing
  // drops across the label, pill or heading above its own cell. The date waits for its slab's second bounce.
  let nextAt = 0;
  qa('.day', root).forEach((el) => {
    const drop = el.querySelector('.day__drop'), num = el.querySelector('.day__numwrap'), shadow = el.querySelector('.day__shadow');
    const sparks = qa('.day__spark', el), words = el.querySelector('.day__text');
    if (!drop || !num) return;
    gsap.set(drop, { autoAlpha: 0, y: () => -0.3 * el.offsetWidth, scale: 0.6, transformOrigin: '50% 56%' });
    gsap.set(num, { autoAlpha: 0, y: () => -0.12 * el.offsetWidth, scale: 0.5, transformOrigin: '50% 56%' });
    gsap.set([shadow, ...sparks], { autoAlpha: 0 });
    gsap.set(words, { autoAlpha: 0, y: 18 });
    once(el, () => {
      const now = gsap.ticker.time;
      const at = Math.max(now, nextAt);
      nextAt = at + 0.14;
      const tl = gsap.timeline({ delay: at - now });
      tl.to(drop, { autoAlpha: 1, duration: 0.16, ease: 'none' }, 0)
        .to(drop, { scale: 1, duration: 0.5, ease: 'back.out(2.4)' }, 0)
        .to(drop, { y: 0, duration: 0.85, ease: 'bounce.out', clearProps: 'transform,transformOrigin' }, 0)
        .to(shadow, { autoAlpha: 1, duration: 0.5, ease: 'power2.out', clearProps: 'opacity,visibility' }, 0.16)
        .to(num, { autoAlpha: 1, duration: 0.12, ease: 'none' }, 0.6)
        .to(num, { scale: 1, duration: 0.3, ease: 'power2.out' }, 0.6)
        .to(num, { y: 0, duration: 0.8, ease: 'bounce.out', clearProps: 'transform,transformOrigin' }, 0.6)
        .to(words, { autoAlpha: 1, y: 0, duration: 0.6, ease: 'back.out(1.9)', clearProps: 'transform' }, 0.5);
      if (sparks.length) tl.to(sparks, { autoAlpha: 1, duration: 0.4, stagger: 0.1, clearProps: 'opacity,visibility' }, 1.25);
    }, 'top 88%');
  });
}
