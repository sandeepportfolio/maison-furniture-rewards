function makeApps(root) {
  // An app builds itself in a phone. One clock: draw(t) sets every style from the time alone (seconds since play
  // began), so seek(t) is the same code and the same time always gives the same picture. Only transform, opacity
  // and stroke-dashoffset move; the three counters change their text.
  const one = (sel, el) => (el || root).querySelector(sel);
  const all = (sel, el) => Array.prototype.slice.call((el || root).querySelectorAll(sel));
  const pen = el => ({ el, o: null, t: null });                       // remembers what it last wrote, to skip repeats
  const op = (p, v) => { v = v < .004 ? 0 : v > .996 ? 1 : Math.round(v * 500) / 500; if (p.o !== v) { p.o = v; p.el.style.opacity = String(v); } };
  const tf = (p, v) => { if (p.t !== v) { p.t = v; p.el.style.transform = v; } };
  const n3 = x => (Math.round(x * 1000) / 1000).toString();
  const seg = (t, from, dur) => { const x = (t - from) / dur; return x < 0 ? 0 : x > 1 ? 1 : x; };
  const easeOut = x => 1 - Math.pow(1 - x, 4);
  const easeIn = x => x * x * x;
  const easeIO = x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  const hat = (x, rise) => x <= 0 || x >= 1 ? 0 : x < rise ? x / rise : (1 - x) / (1 - rise);
  const pop = x => 1 + 2.4 * Math.pow(x - 1, 3) + 1.4 * Math.pow(x - 1, 2);                 // lands on 1 with a small overshoot
  const U = k => 'calc(var(--apx-u)*' + n3(k) + ')';

  const phone = pen(one('.apx-phone')), glow = pen(one('.apx-glow')), ok = pen(one('.apx-ok')), shim = pen(one('.apx-shim'));
  const mods = ['.apx-head', '.apx-stats', '.apx-chart', '.apx-next'].map(sel => {
    const el = one(sel);
    return { real: pen(one('.apx-real', el)), skel: pen(one('.apx-skel', el)), flash: pen(one('.apx-flash', el)), streak: pen(one('.apx-streak', el)) };
  });
  const tabs = pen(one('.apx-tabs')), live = pen(one('.apx-live')), liveRing = pen(one('.apx-live-ring'));
  const nums = all('.apx-v').map((el, i) => ({ el, to: [12, 4280, 7][i], money: i === 1, shown: null }));
  const wipe = pen(one('.apx-wipe')), wipeIn = pen(one('.apx-wipe-in')), tip = pen(one('.apx-tip')), dot = pen(one('.apx-dot')), halo = pen(one('.apx-halo'));
  const rows = all('.apx-row').map(el => ({ row: pen(el), tick: pen(one('.apx-tick', el)), check: one('.apx-tick path', el), dash: null }));
  const toast = pen(one('.apx-toast'));
  const slots = all('.apx-slot').map(el => ({ el, side: 1, chip: pen(one('.apx-chip', el)), wire: pen(one('.apx-wire', el)), port: pen(one('.apx-port', el)), ring: pen(one('.apx-ring', el)) }));

  // the chart's line, the same curve the stylesheet draws: heights in hundredths of the plot, left to right
  const Y = [80, 66, 72, 49, 56, 29, 14];
  const yAt = p => {
    const s = Math.min(5.9999, p * 6), i = Math.floor(s), f = s - i, a = Y[Math.max(0, i - 1)], b = Y[i], c = Y[i + 1], d = Y[Math.min(6, i + 2)];
    return .5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f * f + (3 * (b - c) + d - a) * f * f * f);
  };
  const money = n => { const s = String(n); return '$' + (s.length > 3 ? s.slice(0, -3) + ',' + s.slice(-3) : s); };

  const DOCK = [.95, 1.55, 2.15, 2.75];       // the moment each chip plugs into the phone, and its module lights up
  const FLY = .44, BACK = .46, TAU = Math.PI * 2;
  let shownChips = 4, liveAt = 3.3, loopAt = 4.2, toastAt = 4.6;
  function measure() {                        // a small box shows fewer chips: the ending follows the last one it shows
    let n = 0;
    for (let i = 0; i < slots.length; i++) {
      if (slots[i].el.offsetParent !== null) n++;
      slots[i].side = parseFloat(getComputedStyle(slots[i].el).getPropertyValue('--apx-s')) < 0 ? -1 : 1;   // which side of the phone it is on
    }
    if (!n) n = shownChips;                   // not on screen right now: keep the last answer
    shownChips = n;
    liveAt = n > 3 ? 3.3 : DOCK[n - 1] + 1.2;
    loopAt = liveAt + .9; toastAt = liveAt + 1.3;
  }

  function light(M, at, t) {                  // a module stops being grey bars and becomes the real thing
    const e = easeOut(seg(t, at, .5)), f = seg(t, at, 1);
    op(M.skel, 1 - seg(t, at, .24));
    op(M.real, e); tf(M.real, 'translate3d(0,' + n3((1 - e) * 7) + '%,0)');
    op(M.flash, .9 * hat(f, .14)); tf(M.streak, 'translate3d(' + n3(-110 + 340 * easeOut(f)) + '%,0,0)');
  }

  function draw(t) {
    const loop = t > loopAt ? t - loopAt : 0, calm = seg(loop, 0, 1.5);
    // the phone wakes up, takes a small knock from each chip, then floats
    const wake = easeOut(seg(t, 0, .75));
    let knock = 0, pulse = 0;
    for (let i = 0; i < shownChips; i++) {
      const k = hat(seg(t, DOCK[i] - .03, .42), .16);
      knock += k * slots[i].side;
      pulse = Math.max(pulse, k);
    }
    const bob = Math.sin(loop * TAU / 6.4) * calm, sway = Math.sin(loop * TAU / 9.6 + 1) * calm;
    op(phone, .42 + .58 * wake);
    tf(phone, 'translate3d(' + U(knock * .7) + ',' + U((1 - wake) * 6 - bob * .9) + ',0) rotateY(' + n3(-7 - (1 - wake) * 9 + sway * .7) + 'deg) rotateX(' + n3(3 + (1 - wake) * 5 + bob * .35) + 'deg) scale(' + n3(.93 + .07 * wake) + ')');
    const lit = seg(t, liveAt, 1.3);
    op(glow, .2 + .5 * wake + .1 * pulse + .12 * hat(lit, .2) + .1 * easeOut(seg(t, liveAt, .8)) + .06 * Math.sin(loop * TAU / 7) * calm);
    tf(glow, 'scale(' + n3(.86 + .14 * wake + .03 * pulse) + ')');
    op(ok, .8 * hat(lit, .18));
    const sh = (t % 1.5) / 1.5;                                  // a slow sheen while there are still grey bars
    op(shim, wake * (1 - seg(t, DOCK[2] + .2, .5))); tf(shim, 'translate3d(' + n3(-110 + 260 * sh) + '%,0,0)');

    // the modules, in the order their chips arrive; the header comes on with the screen
    light(mods[0], .42, t);
    light(mods[1], DOCK[0], t);
    light(mods[2], DOCK[1], t);
    light(mods[3], DOCK[2], t);
    op(tabs, .3 + .7 * easeOut(seg(t, .5, .6)));

    // the numbers count up
    const c = easeOut(seg(t, DOCK[0] + .06, .9));
    for (let i = 0; i < nums.length; i++) {
      const N = nums[i], v = Math.round(N.to * c), s = N.money ? money(v) : String(v);
      if (N.shown !== s) { N.shown = s; N.el.textContent = s; }
    }

    // the line draws itself, a bright point at its head; afterwards the point breathes
    const d = easeIO(seg(t, DOCK[1] + .1, 1)), endT = DOCK[1] + 1.1;
    tf(wipe, 'translate3d(' + n3((d - 1) * 100) + '%,0,0)'); tf(wipeIn, 'translate3d(' + n3((1 - d) * 100) + '%,0,0)');
    tf(tip, 'translate3d(' + n3((d - 1) * 100) + '%,' + n3(yAt(d) - Y[6]) + '%,0)');
    op(tip, seg(t, DOCK[1] + .1, .14));
    tf(dot, 'scale(' + n3(.8 + .2 * seg(t, endT - .1, .1) + .5 * hat(seg(t, endT - .05, .5), .25)) + ')');
    const breath = .5 - .5 * Math.cos(loop * TAU / 3.2);
    op(halo, (.25 + .35 * seg(t, endT - .1, .4)) * (1 - .45 * breath * calm)); tf(halo, 'scale(' + n3(.7 + .3 * seg(t, endT - .1, .4) + .32 * breath * calm) + ')');

    // the list comes in row by row; the last chip puts a tick on each
    for (let j = 0; j < rows.length; j++) {
      const R = rows[j], e = easeOut(seg(t, DOCK[2] + .08 + j * .13, .42)), q = seg(t, DOCK[3] + .1 + j * .17, .4);
      op(R.row, e); tf(R.row, 'translate3d(' + n3((e - 1) * 7) + '%,0,0)');
      op(R.tick, Math.min(1, q * 4)); tf(R.tick, 'scale(' + n3(q <= 0 ? .4 : pop(q)) + ')');
      const dash = n3(15 * (1 - easeOut(seg(t, DOCK[3] + .2 + j * .17, .36))));
      if (R.dash !== dash) { R.dash = dash; R.check.style.strokeDashoffset = dash; }
    }

    // the chips: each flies in from its side, plugs into the phone, and pulls back leaving a tether
    for (let i = 0; i < slots.length; i++) {
      const S = slots[i], at = DOCK[i], a = seg(t, at - FLY, FLY), e = easeOut(a), b = easeIO(seg(t, at + .05, BACK));
      const drift = Math.sin(loop * TAU / 5.2 + i * 1.9) * calm * .07;
      op(S.chip, Math.min(1, a * 2.6));
      tf(S.chip, 'translate3d(calc(var(--apx-s)*(var(--apx-gap)*' + n3(e * (1 - b)) + ' - var(--apx-fly)*' + n3(1 - e) + ')),' + n3((1 - e) * 1.3 + drift) + 'em,0) rotate(calc(var(--apx-s)*' + n3((e - 1) * 9) + 'deg)) scale(' + n3(.84 + .16 * e) + ')');
      op(S.wire, a >= 1 ? 1 : 0); tf(S.wire, 'scale(' + n3(b) + ',1)');
      const g = seg(t, at - .04, .3), r = seg(t, at, .7);
      op(S.port, Math.min(1, g * 3)); tf(S.port, 'scale(' + n3(g <= 0 ? .3 : pop(g)) + ')');
      op(S.ring, r > 0 && r < 1 ? .85 * (1 - r) : 0); tf(S.ring, 'scale(' + n3(1 + 1.3 * easeOut(r)) + ')');
    }

    // it is live
    const l = seg(t, liveAt, .5), lr = seg(t, liveAt + .12, .9);
    op(live, Math.min(1, l * 3)); tf(live, 'scale(' + n3(l <= 0 ? .5 : pop(l)) + ')');
    op(liveRing, lr > 0 && lr < 1 ? .8 * (1 - lr) : 0); tf(liveRing, 'scale(' + n3(1 + .3 * easeOut(lr)) + ',' + n3(1 + .8 * easeOut(lr)) + ')');

    // now and then a payment comes in: the notification drops from the top of the screen and goes back
    const k = t >= toastAt ? (t - toastAt) % 6 : -1, tin = k < 0 ? 0 : easeOut(seg(k, 0, .55)), tout = k < 0 ? 0 : easeIn(seg(k, 2.9, .42));
    op(toast, tin * (1 - tout)); tf(toast, 'translate3d(0,' + n3(-150 * (1 - tin) - 150 * tout) + '%,0)');
  }

  let raf = 0, t0 = 0, at = 0, seenW = -1, seenH = -1;
  const sized = () => { const w = root.clientWidth, h = root.clientHeight; if (w !== seenW || h !== seenH) { seenW = w; seenH = h; measure(); } };
  const frame = now => { at = Math.max(0, (now - t0) / 1000); sized(); draw(at); raf = requestAnimationFrame(frame); };
  const halt = () => { if (raf) cancelAnimationFrame(raf); raf = 0; };
  return {
    reset() { halt(); at = 0; seenW = -1; sized(); draw(0); },
    play() { if (raf) return; sized(); t0 = performance.now() - at * 1000; raf = requestAnimationFrame(frame); },
    stop() { halt(); },
    seek(t) { halt(); at = Math.max(0, Number(t) || 0); seenW = -1; sized(); draw(at); },
  };
}
