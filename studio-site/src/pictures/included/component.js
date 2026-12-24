function makeIncluded(root) {
  // The stack builds itself from the floor up. Each slab drops in from above and settles, and its name and tick
  // arrive as it lands; then the white tile settles on top and its light comes on; then a pulse of light climbs
  // the stack. After that, calm: every few seconds a soft pulse rises again and the tile floats by a hair.
  // One clock: draw(t) sets every style from the time alone, so seek(t) is the same code. Only transform and
  // opacity move, and every size stays in the stylesheet's own units, so nothing here has to be measured.
  const all = (sel, el) => Array.prototype.slice.call((el || root).querySelectorAll(sel));
  const one = (sel, el) => (el || root).querySelector(sel);
  const pen = el => ({ el, o: null, t: null });                       // remembers what it last wrote, to skip repeats
  const op = (p, v) => { v = v < .004 ? 0 : v > .996 ? 1 : Math.round(v * 500) / 500; if (p.o !== v) { p.o = v; p.el.style.opacity = String(v); } };
  const tf = (p, v) => { if (p.t !== v) { p.t = v; p.el.style.transform = v; } };
  const n3 = x => (Math.round(x * 1000) / 1000).toString();
  const seg = (t, from, dur) => { const x = (t - from) / dur; return x < 0 ? 0 : x > 1 ? 1 : x; };
  const out = x => 1 - Math.pow(1 - x, 4);                            // eased out, no bounce
  const soft = x => 1 - Math.pow(1 - x, 2);
  const swell = x => x <= 0 || x >= 1 ? 0 : Math.pow(Math.sin(Math.PI * x), 2);
  const pop = x => 1 + 2.4 * Math.pow(x - 1, 3) + 1.4 * Math.pow(x - 1, 2);   // lands on 1 with a small overshoot

  const slabs = all('.inc-slab').map(el => ({ body: pen(el), shade: pen(one('.inc-shade', el)), lit: pen(one('.inc-lit', el)), aura: pen(one('.inc-aura', el)) }));
  const rows = all('.inc-label').map(el => ({ text: pen(one('.inc-text', el)), wire: pen(one('.inc-wire', el)), mark: pen(one('.inc-mark', el)) }));
  const tile = pen(one('.inc-tile')), halo = pen(one('.inc-halo')), floor = pen(one('.inc-floor')), ping = pen(one('.inc-ping'));
  const pens = [tile, halo, floor, ping].concat(slabs.reduce((list, s) => list.concat(s.body, s.shade, s.lit, s.aura), []), rows.reduce((list, r) => list.concat(r.text, r.wire, r.mark), []));

  const FIRST = .12, APART = .18, FALL = .62;      // the first slab, the time between slabs, how long one takes to settle
  const HIGH = 1.6, HIGH_TILE = .8;                // how far above its place a slab starts, and the tile, in steps of the stack
  const TILE = FIRST + 5 * APART + .14;            // the white tile follows the last slab
  const WAVE = TILE + FALL + .32;                  // then the first pulse of light starts at the bottom
  const EVERY = 4.4, CLIMB = .12, WIDE = .8;       // one pulse every so often, a level at a time, each glow this long
  const TOP = 5.3;                                 // where the tile sits on the pulse's way up, in levels
  // a slab's place: level k of the stack (it need not be a whole number), along the slab's own axis
  const place = k => 'rotateX(58deg) rotateZ(-36deg) translateZ(calc(var(--inc-g)*' + n3(k) + '))';
  const shows = (t, a) => soft(seg(t, a + .06, FALL * .45));      // a falling slab is seen once it is nearly down, so it never shows outside the box
  const starts = k => (k < 5 ? FIRST + k * APART : TILE);
  const pulse = (t, k) => {                        // how brightly level k glows at time t: the first pulse is the bright one
    if (t < WAVE) return 0;
    const u = (t - WAVE) % EVERY;
    return (t - WAVE < EVERY ? 1 : .72) * swell((u - k * CLIMB) / WIDE);
  };

  function draw(t) {
    for (let k = 0; k < 5; k++) {
      const S = slabs[k], a = starts(k), fall = out(seg(t, a, FALL));
      tf(S.body, place(k + (1 - fall) * HIGH));
      op(S.body, shows(t, a));
      op(S.shade, Math.pow(seg(t, starts(k + 1) + FALL * .12, FALL * .7), 2));     // the layer above lands: its shadow gathers
      const glow = pulse(t, k), glint = .42 * swell(seg(t, a + FALL * .3, .78));   // a slab glints once as it settles
      op(S.lit, Math.max(glint, .64 * glow));
      op(S.aura, glow);
    }
    // the white tile settles on top, its light comes on, and from then on it floats by a hair
    const land = TILE + FALL, sway = .034 * Math.sin((t - land) * 2 * Math.PI / 5.6) * seg(t, land, 1.4);
    tf(tile, place(5 + (1 - out(seg(t, TILE, FALL))) * HIGH_TILE + (t > land ? sway : 0)));
    op(tile, shows(t, TILE));
    op(halo, out(seg(t, land - .2, .8)) * (.72 + .28 * pulse(t, TOP)));
    op(floor, .62 * (.3 + .7 * soft(seg(t, FIRST + .1, .7))));                       // the light on the floor comes up to its resting strength
    // each name arrives as its slab lands: the hairline draws out from the corner, the words follow, the tick lands last
    for (let k = 0; k < 6; k++) {
      const R = rows[k], b = starts(k) + FALL * .46;
      const line = seg(t, b - .04, .36), words = seg(t, b + .06, .44), mark = seg(t, b + .22, .4);
      op(R.wire, soft(seg(t, b - .04, .16))); tf(R.wire, 'scale(' + n3(out(line)) + ',1)');
      op(R.text, soft(words)); tf(R.text, 'translate3d(' + n3((out(words) - 1) * .7) + 'em,0,0)');
      op(R.mark, Math.min(1, mark * 4)); tf(R.mark, 'scale(' + n3(mark <= 0 ? .4 : .4 + .6 * pop(mark)) + ')');
    }
    // live: when a pulse reaches the top, a ring leaves the green dot and is gone
    const ring = t < WAVE ? 0 : seg((t - WAVE) % EVERY, TOP * CLIMB + .3, 1.2);
    op(ping, ring > 0 && ring < 1 ? .7 * (1 - ring) : 0);
    tf(ping, 'scale(' + n3(.3 + .7 * soft(ring)) + ')');
  }

  let raf = 0, t0 = 0, at = 0;
  const frame = now => { at = Math.max(0, (now - t0) / 1000); draw(at); raf = requestAnimationFrame(frame); };
  const halt = () => { if (raf) cancelAnimationFrame(raf); raf = 0; };
  const calm = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const settle = () => { pens.forEach(p => { p.el.style.transform = ''; p.el.style.opacity = ''; p.t = p.o = null; }); };   // the resting picture: hand every style back to the stylesheet

  return {
    reset() { halt(); at = 0; if (calm()) { settle(); return; } draw(0); },
    play() { if (raf) return; if (calm()) { settle(); return; } t0 = performance.now() - at * 1000; raf = requestAnimationFrame(frame); },
    stop() { halt(); },
    seek(t) { halt(); at = Math.max(0, Number(t) || 0); draw(at); },
  };
}
