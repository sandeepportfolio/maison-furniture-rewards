// The opening: the tera (curtain) falls away, the names rise, the lotus opens behind them.
export function init(app) {
  const { gsap, reduced, root } = app;
  const one = (k) => document.querySelector(`[data-hero="${k}"]`);
  const names = Array.from(document.querySelectorAll('[data-hero="name"]'));
  const amp = one('amp'), blessing = one('blessing'), families = one('families'), meta = one('meta'), line0 = one('line'), cue = one('cue'), copy = one('copy');
  const opener = document.getElementById('opener');
  const pills = meta ? Array.from(meta.children) : [];
  const sticker = one('sticker');
  const soft = [blessing, families, line0, cue].filter(Boolean);

  if (!reduced && !app.bare) {           // (bare: the curtain is gone already and the visitor is reading this copy)
    gsap.set(names, { yPercent: 118 });
    gsap.set(amp, { autoAlpha: 0, scale: 0.2, rotate: -40, transformOrigin: '50% 60%' });
    gsap.set(soft, { autoAlpha: 0, y: 18 });
    gsap.set(pills, { autoAlpha: 0, scale: 0.6, y: 10 });
    if (sticker) gsap.set(sticker, { autoAlpha: 0, scale: 0, rotate: -120 });
  }

  const finish = () => { root.classList.add('opened'); if (opener) opener.remove(); app.emit('opened'); try { sessionStorage.setItem('st-opened', '1'); } catch (e) {} };
  const part = (k) => opener && opener.querySelector(`[data-opener="${k}"]`);

  app.on('open', ({ deep }) => {
    if (reduced || deep || !opener) {
      gsap.set([...names, amp, ...soft, ...pills, sticker].filter(Boolean), { clearProps: 'all' });
      if (opener) gsap.to(opener, { autoAlpha: 0, duration: reduced ? 0.01 : 0.6, ease: 'power2.out', onComplete: finish }); else finish();
      return;
    }
    const mark = part('mark'), muggu = part('muggu'), line = part('line'), flame = part('flame'), glow = part('glow'), letters = part('letters');
    const panelsL = ['c1', 'c2', 'c3'].map((c) => opener.querySelector(`.opener__panel--l.opener__panel--${c}`));
    const panelsR = ['c1', 'c2', 'c3'].map((c) => opener.querySelector(`.opener__panel--r.opener__panel--${c}`));

    // hold the film at its first frame until the silk starts to part
    app.started = false;
    opener.style.animation = 'none';
    const drawn = getComputedStyle(line).strokeDashoffset;
    line.style.animation = 'none';
    gsap.set(line, { strokeDashoffset: drawn });

    // line the opener's flame up with the flame in the lotus, pixel for pixel
    let dx = 0, dy = 0, fs = 1;
    const target = app.film && app.film.modules[0] && app.film.modules[0].flame;
    if (target && app.project) {
      const base = app.project(target.base), tip = app.project(target.tip);
      const r = mark.getBoundingClientRect();
      if (base && tip && base.visible) {
        dx = base.x - (r.left + r.width / 2);
        dy = base.y - (r.top + r.height / 2);
        fs = Math.max(0.35, Math.min(2.2, Math.abs(base.y - tip.y) / (r.height * 0.44 * 0.86)));
      }
    }

    // Two timelines that normally run as one. `intro` gathers the muggu into the flame; `rest` parts the panels on the
    // world and brings the copy in, 0.88 s after the intro began. If the GPU has not finished the first frames by then
    // (app.filmOn, event 'film-on'), the flame simply stays lit until it has: the panels never part on an empty stage.
    const PART = 0.88;
    const intro = gsap.timeline({ defaults: { ease: 'expo.out' } });
    const rest = gsap.timeline({ paused: true, defaults: { ease: 'expo.out' } });
    let due = false, parted = false, overdue = false;
    const partNow = () => {
      if (parted || !due || !(app.filmOn || overdue)) return;
      parted = true;
      rest.timeScale(intro.timeScale()).play();
      if (intro.isActive()) rest.time(Math.max(0, intro.time() - PART));   // on time: stay in step with the intro to the frame
    };
    app.on('film-on', partNow);
    intro.to(line, { strokeDashoffset: 0, duration: 0.26, ease: 'power2.out' }, 0)
      .to(letters, { autoAlpha: 0, y: 8, duration: 0.3, ease: 'power2.in' }, 0.08)
      .to(muggu, { scale: 0, rotate: 135, duration: 0.56, ease: 'expo.in', transformOrigin: '50% 50%' }, 0.16)
      .to(mark, { x: dx, y: dy, duration: 0.56, ease: 'power2.inOut' }, 0.16)
      .to(glow, { opacity: 1, duration: 0.4, ease: 'power2.out' }, 0.6)
      .fromTo(flame, { scale: 0 }, { scale: fs, duration: 0.45, ease: 'back.out(2.2)' }, 0.62)
      .call(() => { due = true; partNow(); gsap.delayedCall(10, () => { overdue = true; partNow(); }); }, null, PART);   // (never stuck behind the curtain)
    rest.call(() => { app.started = true; }, null, 0.02)
      .to(panelsL, { xPercent: -102, duration: 0.95, ease: 'expo.inOut', stagger: 0.08 }, 0)
      .to(panelsR, { xPercent: 102, duration: 0.95, ease: 'expo.inOut', stagger: 0.08 }, 0)
      .to([flame, glow], { opacity: 0, scale: 0.6, duration: 0.36, ease: 'power2.in' }, 0.1)
      .to(blessing, { autoAlpha: 1, y: 0, duration: 0.7 }, 0.34)
      .to(names, { yPercent: 0, duration: 0.95, stagger: 0.1, ease: 'expo.out' }, 0.38)
      .to(amp, { autoAlpha: 1, scale: 1, rotate: 0, duration: 0.7, ease: 'back.out(2.4)' }, 0.64)
      .to(families, { autoAlpha: 1, y: 0, duration: 0.6 }, 0.74)
      .to(pills, { autoAlpha: 1, scale: 1, y: 0, duration: 0.55, ease: 'back.out(2)', stagger: 0.07 }, 0.82)
      .call(finish, null, 1.1)
      .to(line0, { autoAlpha: 1, y: 0, duration: 0.7 }, 0.96)
      .to(sticker, { autoAlpha: 1, scale: 1, rotate: -10, duration: 0.85, ease: 'back.out(1.8)' }, 1.08)
      .to(cue, { autoAlpha: 1, y: 0, duration: 0.7 }, 1.17);

    // a tap, a key or a scroll skips ahead; return visits in the same session are brisk
    const pace = (v) => { intro.timeScale(v); rest.timeScale(v); };
    let seen = false;
    try { seen = sessionStorage.getItem('st-opened') === '1'; } catch (e) {}
    if (seen) pace(1.5);
    const hurry = () => pace(4);
    ['pointerdown', 'keydown', 'wheel', 'touchmove'].forEach((evt) => window.addEventListener(evt, hurry, { once: true, passive: true }));
  });

  if (reduced || !copy) return;
  // scroll: the copy lifts away while the camera pushes in on the island (js/world/world.js), then the place line arrives.
  // Every distance is a share of the pinned scroll, so no part of the hero is ever left without something on screen.
  const hero = document.getElementById('hero'), pin = hero && hero.querySelector('.hero__pin'), place = one('place');
  const range = () => Math.max(1, hero.offsetHeight - window.innerHeight);
  const at = (a, b) => ({ trigger: hero, start: () => `top+=${Math.round(range() * a)} top`, end: () => `+=${Math.round(range() * (b - a))}`, scrub: true, invalidateOnRefresh: true });
  gsap.to(copy, { yPercent: -16, autoAlpha: 0, ease: 'none', immediateRender: false, scrollTrigger: at(0, 0.36) });
  if (pin) gsap.fromTo(pin, { '--copy-scrim': 1 }, { '--copy-scrim': 0, ease: 'none', immediateRender: false, scrollTrigger: at(0.04, 0.4) });
  if (sticker) gsap.to(sticker, { yPercent: -60, opacity: 0, ease: 'none', immediateRender: false, scrollTrigger: at(0.1, 0.36) });
  gsap.to(cue, { opacity: 0, ease: 'none', immediateRender: false, scrollTrigger: at(0, 0.12) });
  if (place) {
    gsap.fromTo(place, { autoAlpha: 0, y: 34 }, { autoAlpha: 1, y: 0, ease: 'none', immediateRender: false, scrollTrigger: at(0.4, 0.58) });
    if (pin) gsap.fromTo(pin, { '--place-scrim': 0 }, { '--place-scrim': 1, ease: 'none', immediateRender: false, scrollTrigger: at(0.38, 0.58) });
  }
}
