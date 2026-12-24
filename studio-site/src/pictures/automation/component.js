function makeAutomation(root) {
  // One clock. Every style below is a pure function of t (seconds since play began), so seek(t) is the same code.
  const all = (sel, el) => Array.prototype.slice.call((el || root).querySelectorAll(sel));
  const one = (sel, el) => (el || root).querySelector(sel);
  const pen = el => ({ el, o: null, t: null });                       // remembers what it last wrote, to skip repeats
  const op = (p, v) => { v = v < .004 ? 0 : v > .996 ? 1 : Math.round(v * 500) / 500; if (p.o !== v) { p.o = v; p.el.style.opacity = String(v); } };
  const tf = (p, v) => { if (p.t !== v) { p.t = v; p.el.style.transform = v; } };
  const n3 = x => (Math.round(x * 1000) / 1000).toString();
  const seg = (t, from, dur) => { const x = (t - from) / dur; return x < 0 ? 0 : x > 1 ? 1 : x; };
  const easeOut = x => 1 - Math.pow(1 - x, 4);
  const easeIn = x => x * x * x;
  const easeIO = x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  const hat = (x, rise) => x <= 0 || x >= 1 ? 0 : x < rise ? x / rise : (1 - x) / (1 - rise);
  const pop = x => 1 + 2.4 * Math.pow(x - 1, 3) + 1.4 * Math.pow(x - 1, 2);          // lands on 1 with a small overshoot

  const lanes = all('.au-lane').map(el => ({
    el, shown: -1,
    pic: one('.au-pic', el), txtIn: one('.au-in .au-txt', el), txtOut: one('.au-out .au-txt', el),
    slotIn: pen(one('.au-slot-in', el)), slotOut: pen(one('.au-slot-out', el)),
    inn: pen(one('.au-in', el)), out: pen(one('.au-out', el)),
    ico: pen(one('.au-ico', el)), dot: pen(one('.au-new', el)), ping: pen(one('.au-ping', el)), scan: pen(one('.au-scan', el)),
    w1: pen(one('.au-wire-in', el)), w2: pen(one('.au-wire-out', el)),
    c1: pen(one('.au-wire-in .au-comet', el)), c2: pen(one('.au-wire-out .au-comet', el)),
    node: pen(one('.au-node', el)), aura: pen(one('.au-aura', el)), flare: pen(one('.au-flare', el)), ring: pen(one('.au-ring', el)),
    tick: pen(one('.au-tick', el)), check: one('.au-tick path', el), dash: null, shine: pen(one('.au-shine', el)), lit: pen(one('.au-lit', el)),
  }));
  // The words stay in the markup: each lane's own content is one piece of work, and lanes take turns with the rest.
  const items = lanes.map(L => ({ pic: L.pic.innerHTML, a: L.txtIn.innerHTML, b: L.txtOut.innerHTML }));
  lanes.forEach((L, i) => { L.shown = i; });
  const orb = pen(one('.au-orb')), halo = pen(one('.au-halo')), spin = pen(one('.au-spin'));
  const beam = pen(one('.au-beam')), bloom = pen(one('.au-bloom')), run = pen(one('.au-run'));
  const num = pen(one('.au-cn'));
  let shownCount = null;

  const ARR = .45, SEND = 1.5, TICK = .86;      // a piece of work arrives, is handed over, and its tick lands
  const ORDER = [[0], [0], [0, 1], [0, 2, 1], [0, 2, 1, 3], [0, 2, 4, 1, 3], [0, 3, 1, 4, 2, 5], [0, 3, 6, 2, 5, 1, 4], [0, 3, 6, 1, 4, 7, 2, 5], [0, 4, 8, 3, 7, 2, 6, 1, 5]];
  let plan = null;
  function makePlan(n) {                        // everything that depends on how many lanes the box shows
    const order = ORDER[n], rank = [], off = [], lists = [];
    const bar = Math.min(10, 3.75 + .75 * n);   // one bar of the loop: every lane plays once, each on its own beat
    const stepIn = n > 7 ? .21 : n > 5 ? .26 : n > 3 ? .34 : .4;
    for (let k = 0; k < n; k++) { rank[order[k]] = k; off[k] = (k + (k % 2 ? .14 : 0)) * bar / n; }
    for (let i = 0; i < n; i++) { lists[i] = []; for (let j = i; j < items.length; j += n) lists[i].push(j); }
    return { n, rank, off, lists, bar, stepIn, loopAt: 1.15 + (n - 1) * stepIn + TICK + .34 + 1.1, base: 12 - n };
  }
  function measure() {
    let n = 0;
    for (let i = 0; i < lanes.length; i++) if (lanes[i].el.offsetParent !== null) n++;
    if (!n) n = plan ? plan.n : 4;              // not on screen right now: keep the last answer
    if (!plan || plan.n !== n) plan = makePlan(n);
  }

  function draw(t) {
    const p = plan, intro = easeOut(seg(t, 0, .7));
    let pulse = 0, count = p.base, fresh = 9;
    for (let i = 0; i < p.n; i++) {
      const L = lanes[i], k = p.rank[i];
      const first = .3 + .09 * i, hand = 1.15 + k * p.stepIn, again = p.loopAt + p.off[k];
      let turn, u, send, len;
      if (t < again) { turn = 0; u = t - first; send = hand - first; len = again - first; }
      else { turn = 1 + Math.floor((t - again) / p.bar); u = t - again - (turn - 1) * p.bar; send = SEND; len = p.bar; }

      const item = p.lists[i][turn % p.lists[i].length];
      if (L.shown !== item) { L.shown = item; L.pic.innerHTML = items[item].pic; L.txtIn.innerHTML = items[item].a; L.txtOut.innerHTML = items[item].b; }

      const firstTick = t - (hand + TICK), laterTick = t - (again + SEND + TICK);
      if (firstTick >= 0) { count++; fresh = Math.min(fresh, firstTick); }
      if (laterTick >= 0) { count += 1 + Math.floor(laterTick / p.bar); fresh = Math.min(fresh, laterTick % p.bar); }

      // the lane itself is drawn out of the core, once, as the scene opens
      const reach = easeOut(seg(t, .1 + .06 * Math.abs(i - (p.n - 1) / 2), .55)), open = seg(t, .3 + .04 * i, .4);
      tf(L.w1, 'scale(' + n3(reach) + ',1)'); tf(L.w2, 'scale(' + n3(reach) + ',1)');
      op(L.node, reach);

      const a = easeOut(seg(u, 0, ARR));                       // arriving, like a notification
      const c = easeIO(seg(u, len - .42, .34)), live = 1 - c;  // clearing the lane just before the next piece of work
      const h = easeIO(seg(u, send, .5));                      // handed over: the card dims
      const push = Math.sin(Math.PI * seg(u, send - .1, .44));
      op(L.inn, a * (1 - .4 * h) * live);
      tf(L.inn, 'translate3d(' + n3((a - 1) * 1.6 + push * .2) + 'em,0,0)');
      op(L.slotIn, open * Math.pow(1 - a * live, 2));
      const ic = seg(u, .06, .42);
      tf(L.ico, 'scale(' + n3(ic <= 0 ? .6 : .6 + .4 * pop(ic)) + ')');
      const nw = seg(u, .24, .3);
      op(L.dot, Math.min(1, nw * 3) * (1 - seg(u, send - .1, .22))); tf(L.dot, 'scale(' + n3(nw <= 0 ? .3 : pop(nw)) + ')');
      const pg = seg(u, .26, .9);
      op(L.ping, pg > 0 && pg < 1 ? .75 * (1 - pg) : 0); tf(L.ping, 'scale(' + n3(1 + .34 * easeOut(pg)) + ')');

      // one sweep of light, left to right: across the card, along the wire, through the core, and out
      const sc = seg(u, send - .18, .58);
      op(L.scan, Math.sin(Math.PI * sc)); tf(L.scan, 'translate3d(' + n3(-105 + 400 * easeIO(sc)) + '%,0,0)');
      const w1 = seg(u, send + .14, .3), w2 = seg(u, send + .42, .3);
      op(L.c1, hat(w1, .2)); tf(L.c1, 'translate3d(' + n3(-100 + 262 * easeIn(w1)) + '%,0,0)');
      op(L.c2, hat(w2, .2)); tf(L.c2, 'translate3d(' + n3(-100 + 262 * (1 - Math.pow(1 - w2, 2))) + '%,0,0)');
      const fl = seg(u, send + .32, .55), au = seg(u, send + .28, .95), rg = seg(u, send + .4, .75);
      op(L.flare, hat(fl, .22)); tf(L.flare, 'scale(' + n3(.5 + .7 * easeOut(fl)) + ')');
      op(L.aura, .9 * hat(au, .16)); tf(L.aura, 'scale(' + n3(.55 + .45 * easeOut(au)) + ')');
      op(L.ring, rg > 0 && rg < 1 ? .8 * (1 - rg) : 0); tf(L.ring, 'scale(' + n3(.7 + 1.1 * easeOut(rg)) + ')');
      pulse = Math.max(pulse, hat(seg(u, send + .32, .85), .15));

      const d = easeOut(seg(u, send + .56, .5));               // done: the result comes out of the light
      op(L.out, d * live);
      tf(L.out, 'translate3d(' + n3((d - 1) * 1.1 + c * .8) + 'em,0,0)');
      op(L.slotOut, open * Math.pow(1 - d * live, 2));
      const sh = seg(u, send + .62, .6);
      op(L.shine, Math.sin(Math.PI * sh)); tf(L.shine, 'translate3d(' + n3(-110 + 440 * easeOut(sh)) + '%,0,0)');
      const q = seg(u, send + .72, .38);
      op(L.tick, Math.min(1, q * 4)); tf(L.tick, 'scale(' + n3(q <= 0 ? .4 : pop(q)) + ')');
      const dash = n3(15 * (1 - easeOut(seg(u, send + TICK, .34))));
      if (L.dash !== dash) { L.dash = dash; L.check.style.strokeDashoffset = dash; }
      op(L.lit, hat(seg(u, send + .66, 1.4), .1));
    }

    // the core: it wakes up, turns slowly, and answers every piece of work with a pulse
    op(orb, .5 + .5 * intro); tf(orb, 'scale(' + n3((.88 + .12 * intro) * (1 + .05 * pulse)) + ')');
    op(halo, intro * (.62 + .1 * Math.sin(t * 1.25) + .28 * pulse));
    tf(spin, 'rotate(' + n3((t * 20) % 360) + 'deg)');
    op(beam, .3 + .7 * intro); tf(beam, 'scale(1,' + n3(.55 + .45 * intro) + ')');
    op(bloom, intro * (.5 + .07 * Math.sin(t * 1.25 + 1) + .3 * pulse));
    const r = (t % 4.2) / 4.2;
    op(run, intro * .7 * Math.sin(Math.PI * r)); tf(run, 'translate3d(0,' + n3(-100 + 517 * r) + '%,0)');

    if (shownCount !== count) { shownCount = count; num.el.textContent = String(count); }
    tf(num, 'scale(' + n3(1 + .3 * (1 - easeOut(Math.min(1, fresh / .45)))) + ')');
  }

  let raf = 0, t0 = 0, at = 0, watcher = null;
  const frame = now => { at = Math.max(0, (now - t0) / 1000); draw(at); raf = requestAnimationFrame(frame); };
  const halt = () => { if (raf) cancelAnimationFrame(raf); raf = 0; if (watcher) { watcher.disconnect(); watcher = null; } };
  return {
    reset() { halt(); at = 0; measure(); draw(0); },
    play() {
      if (raf) return;
      measure();
      t0 = performance.now() - at * 1000;
      if (typeof ResizeObserver === 'function') { watcher = new ResizeObserver(measure); watcher.observe(root); }
      raf = requestAnimationFrame(frame);
    },
    stop() { halt(); },
    seek(t) { halt(); at = Math.max(0, Number(t) || 0); measure(); draw(at); },
  };
}
