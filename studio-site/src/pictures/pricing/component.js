function makeBill(root) {
  // The bill prints itself. The glass bar fills with light; the paper feeds up out of it one line at a time and
  // each line is ticked; the discount comes out slowly, then the price, then the confession; the paper stands up
  // and a stamp finishes the sentence. One clock drives it all: draw(t) sets every style from the time alone,
  // so seek(t) is the same code and the same time always gives the same picture. Only transform and opacity move.
  const one = sel => root.querySelector(sel);
  const all = sel => Array.from(root.querySelectorAll(sel));
  const sheet = one('.bl-sheet'), tilt = one('.bl-tilt'), curl = one('.bl-curl'), halo = one('.bl-halo');
  const wash = one('.bl-wash'), beam = one('.bl-beam'), under = one('.bl-under'), lamp = one('.bl-lamp'), lampOk = one('.bl-lamp-ok');
  const stamp = one('.bl-stamp-in'), ring = one('.bl-stamp-ring'), warm = one('.bl-pct-b');
  const lines = all('.bl-line');
  const KINDS = ['head', 'item', 'cut', 'pay', 'foot'];
  const SPAN = { head: 0.36, item: 0.2, cut: 0.8, pay: 0.34, foot: 0.4 };     // seconds each kind of line takes
  const MOVE = { head: 0.32, item: 0.17, cut: 0.74, pay: 0.3, foot: 0.36 };   // of which the paper is moving
  const START = 0.3;                    // the bar lights up first, then the paper starts
  const LEAN_FROM = 26, LEAN_TO = 15;   // degrees the paper leans back: more at first, less as it grows
  let raf = 0, last = 0, time = 0, plan = null, seenW = -1, seenH = -1;

  const clamp = x => (x < 0 ? 0 : x > 1 ? 1 : x);
  const part = (t, a, b) => clamp((t - a) / (b - a));
  const out = x => 1 - Math.pow(1 - clamp(x), 5);                        // the page's ease: cubic-bezier(.23,1,.32,1)
  const soft = x => 1 - Math.pow(1 - clamp(x), 3);
  const inOut = x => { x = clamp(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
  const kindOf = el => KINDS.find(k => el.classList.contains('bl-' + k)) || 'item';

  // Where the paper has to stop after each line, as a share of its own height, so it holds at any size.
  // Lines the box has no room for are not there, and are skipped.
  function build() {
    const height = sheet.offsetHeight || 1;
    const shown = lines.filter(el => el.offsetHeight > 0);
    const peek = shown.length ? Math.min(shown[0].offsetTop * 0.62, height * 0.06) / height : 0;   // a torn edge waits in the mouth
    const steps = [];
    let t = START, hidden = 1 - peek;
    shown.forEach((el, i) => {
      const next = shown[i + 1], kind = kindOf(el);
      const edge = next ? (el.offsetTop + el.offsetHeight + next.offsetTop) / 2 : height;   // the line is out once this is at the mouth
      const step = { kind, a: t, b: t + MOVE[kind], end: t + SPAN[kind], from: hidden, to: 1 - edge / height, inc: el.querySelector('.bl-inc'), tick: el.querySelector('.bl-tick') };
      steps.push(step);
      t += SPAN[kind]; hidden = step.to;
    });
    return { steps, peek, fed: t, hit: t + 0.5, loop: t + 1.5 };
  }

  function draw(t) {
    const p = plan, steps = p.steps;
    // the bar fills with light, left to right
    const on = out(part(t, 0, START + 0.06));
    wash.style.transform = 'scaleX(' + on.toFixed(4) + ')';
    under.style.opacity = on.toFixed(3);
    lamp.style.opacity = (0.22 + 0.78 * on).toFixed(3);
    // the paper, and the bright part of the light: it crosses once for each line, three times for the big one
    let hidden = 1 - p.peek, sweep = -1;
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      if (t < s.a) break;
      hidden = s.from + (s.to - s.from) * (s.kind === 'cut' ? inOut : out)((t - s.a) / (s.b - s.a));   // the big line comes out slowly
      const passes = s.kind === 'cut' ? 3 : 1, k = part(t, s.a, s.end) * passes;
      const n = Math.min(passes - 1, Math.floor(k)), dir = (i + n) % 2 ? -1 : 1;
      sweep = dir * (inOut(k - n) * 2 - 1);
    }
    // it leans back while it feeds, stands up when it is done, and takes the knock when the stamp lands
    const since = t - (p.hit + 0.14);
    const knock = since > 0 ? Math.exp(-since * 9) * Math.cos(since * 30) : 0;
    const lean = (LEAN_TO + (LEAN_FROM - LEAN_TO) * hidden) * (1 - soft(part(t, p.fed - 0.1, p.fed + 0.52))) + knock * 1.3;
    const pc = hidden * 100;
    sheet.style.transform = 'translate3d(0,' + pc.toFixed(3) + '%,0)';
    curl.style.transform = 'translate3d(0,' + (-pc).toFixed(3) + '%,0)';   // the bend stays at the mouth
    tilt.style.transform = 'rotateX(' + lean.toFixed(3) + 'deg)';
    halo.style.transform = 'scaleY(' + (1 - hidden).toFixed(4) + ')';     // its shadow grows with it
    // each line is ticked just after it is out
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      if (!s.inc) continue;
      const k = part(t, s.b - 0.03, s.b + 0.2), e = out(k);
      s.inc.style.opacity = e.toFixed(3);
      s.inc.style.transform = 'translate3d(' + ((e - 1) * 8).toFixed(2) + '%,0,0)';
      const pop = k <= 0 ? 0 : 1 + 0.28 * Math.sin(Math.PI * clamp(k * 1.4)) * (1 - k) - Math.pow(1 - clamp(k * 1.8), 3);
      s.tick.style.transform = 'scale(' + pop.toFixed(3) + ')';
    }
    // the stamp comes down fast
    const h = part(t, p.hit, p.hit + 0.14);
    stamp.style.opacity = clamp(h * 2.4).toFixed(3);
    stamp.style.transform = 'scale(' + (1 + Math.pow(1 - h, 2) * 0.55).toFixed(3) + ')';
    const r = part(t, p.hit + 0.12, p.hit + 0.5);                       // and a ring of ink jumps out and is gone
    ring.style.opacity = (r > 0 && r < 1 ? 0.5 * (1 - soft(r)) : 0).toFixed(3);
    ring.style.transform = 'scale(' + (1 + 0.16 * soft(r)).toFixed(3) + ',' + (1 + 0.5 * soft(r)).toFixed(3) + ')';
    // the bright part of the light: at the left end until the paper starts, sweeping as it prints, then resting
    // in the middle and drifting slowly from side to side for as long as the scene is on
    const rest = inOut(part(t, p.fed, p.fed + 0.8));
    const drift = t > p.loop ? Math.sin((t - p.loop) * 2 * Math.PI / 10) * 0.6 : 0;
    beam.style.transform = 'translate3d(' + ((sweep * (1 - rest) + drift) * 128).toFixed(2) + '%,0,0)';
    beam.style.opacity = (0.78 * on).toFixed(3);
    lampOk.style.opacity = out(part(t, p.hit + 0.1, p.hit + 0.5)).toFixed(3);   // green: done
    // afterwards the number's colours breathe, a little warmer and back
    warm.style.opacity = t > p.loop ? (0.3 - 0.3 * Math.cos((t - p.loop) * 2 * Math.PI / 12)).toFixed(3) : '0';
  }

  function frame(now) {
    if (!last) last = now;
    time += Math.min((now - last) / 1000, 0.1);       // a hidden tab does not make it skip ahead
    last = now;
    const w = root.clientWidth, h = root.clientHeight;
    if (w !== seenW || h !== seenH) { seenW = w; seenH = h; plan = build(); }   // the box changed: measure again
    draw(time);
    raf = requestAnimationFrame(frame);
  }
  const halt = () => { if (raf) cancelAnimationFrame(raf); raf = 0; last = 0; };
  const ready = () => { plan = build(); seenW = root.clientWidth; seenH = root.clientHeight; };
  const calm = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const settle = () => {                // the resting picture: hand every style back to the stylesheet
    [sheet, tilt, curl, halo, wash, beam, under, lamp, lampOk, stamp, ring, warm].concat(all('.bl-inc'), all('.bl-tick')).forEach(el => { el.style.transform = ''; el.style.opacity = ''; });
  };

  return {
    reset() { halt(); time = 0; if (calm()) { settle(); return; } ready(); draw(0); },
    play() { halt(); if (calm()) { settle(); return; } if (!plan) ready(); raf = requestAnimationFrame(frame); },
    stop() { halt(); },
    seek(t) { halt(); time = Math.max(0, Number(t) || 0); ready(); draw(time); },
  };
}
