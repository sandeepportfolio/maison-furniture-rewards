/* Hairline figure "belt" for Regent Studio, drawn on the @lucasmarkes/hairline kernel (MIT, Copyright (c) 2026 Lucas Marques). */
/**
 * Belt: a short conveyor runs on its own through a gate. Crates ride in from
 * the far end, each with a loose sheet lying askew on its lid; under the
 * gate's punch the sheet goes and the lid takes a punched dot. A hand on the
 * belt slows it, a spring on the rate, and brightens the crate nearest it; at
 * rest the gate is bright. The slider is the belt's speed, in units a second.
 *
 * The pattern: an ambient figure. Everything moves inside register(), sleeps
 * offscreen and stands still under reduced motion; the pick is made on a
 * fixed plane, and a crate that comes round again is moved to the back of the
 * paint order instead of being redrawn there.
 */
const {
  Cam, clamp, facing, fit, hull, open, poly, prism, proj, rad, ringAt, rings, rrect, run, seg, unproj,
  spring, stepS, reducedMotion, flatDot, mk, place, pointer, put, register, disposer, solid,
} = HL;

const L = 200, R = 4.5, BT = 2 * R, Y0 = -14, Y1 = 14, XA = R, XB = L - R, LF = XB - XA;
const CW = 19, CD = 17, CH = 13;
const XG = L / 2, SG = XG - XA, GH = 36, LT = 6, PW = 7, PY = 20.5, HB = 29;
const GAPS = [44, 36, 50, 40, 47], LOOP = GAPS.reduce((a, b) => a + b), HIDE = LOOP - LF;
const RAMP = 12, SLOW = 0.2, SEAM = 12, NS = 17, O0 = 157;
const TILT = [-22, 14, -9, 20, -16], OFF = [[2, -1.4], [-1.8, 1.6], [1.2, 2], [-2, -1.2], [1, -2]];

const mod = (a, m) => ((a % m) + m) % m;
const ease = (t) => t * t * (3 - 2 * t);
/** How much of a crate is there at s along the belt: it grows in over the first RAMP and shrinks away over the last. */
const presence = (s) => (s < 0 || s > LF ? 0 : ease(clamp(s / RAMP, 0, 1)) * ease(clamp((LF - s) / RAMP, 0, 1)));

function mount({ stage, svg, read }, value) {
  const bag = disposer();
  let base = value, o = O0, over = null, pick, count = 0;
  const C = Cam(45, 0.5, 1.75);
  fit(C, [[0, Y0, 0], [L, Y1, 0], [0, Y1, 0], [L, Y0, 0], [0, Y0, BT], [XG, -PY - 5, GH + LT], [XG, PY + 5, GH + LT]], 200, 166);
  const P = proj(C), front = facing(C), rate = spring(base);
  const box = (el, x0, y0, x1, y1, r, b, z0, z1) => {
    const [ring, inner] = rings(x0, y0, x1, y1, r, b);
    put(el, prism(P, front, ring, inner, z0, z1));
    return ring;
  };

  // Back to front: the far post, the belt and its seams, the crates, then the punch, the near post and the lintel.
  const g = mk("g", {}, svg);
  box(solid(g), XG - PW / 2, -PY - PW / 2, XG + PW / 2, -PY + PW / 2, 2.4, 1, 0, GH);
  // The belt wraps a roller at each end: its side is a stadium, swept across its width. The crease runs
  // along the near edge wherever the surface behind it faces the camera (the third number of each sample).
  const arc = (xc, a0) => Array.from({ length: 9 }, (_, k) => {
    const a = rad(a0 + 22.5 * k);
    return [xc + R * Math.cos(a), R + R * Math.sin(a), 0.61 * Math.cos(a) + 0.5 * Math.sin(a)];
  });
  const side = arc(XB, -90).concat(arc(XA, 90));
  put(solid(g), {
    sil: poly(hull(side.flatMap(([x, z]) => [P(x, Y0, z), P(x, Y1, z)]))),
    crease: open(side.filter((q) => q[2] > 0.05).map(([x, z]) => P(x, Y1 - 1.4, z))),
  });
  const seams = mk("path", { class: "nf lo" }, g);

  let acc = 0;
  const crates = GAPS.map((gap, k) => {
    const grp = mk("g", {}, g), el = solid(grp);
    const cr = {
      k, c: acc, grp, el, cyc: 0, handled: false, n: 0, s: 0, u: 0, p: 0, dotOn: true, blank: false,
      slat: mk("path", { class: "nf lo" }, grp), sheet: mk("path", {}, grp), lines: mk("path", { class: "nf lo" }, grp),
      dot: flatDot(grp, C, 1.6, "dot m"),
    };
    acc += gap;
    return cr;
  });

  const head = solid(g), post = solid(g), lintel = solid(g);
  box(head, XG - 4.5, -5, XG + 4.5, 5, 2, 0.9, HB, GH);
  box(post, XG - PW / 2, PY - PW / 2, XG + PW / 2, PY + PW / 2, 2.4, 1, 0, GH);
  box(lintel, XG - 5.5, -PY - PW / 2 - 1.5, XG + 5.5, PY + PW / 2 + 1.5, 2.6, 1.1, GH, GH + LT);

  // Where each crate starts; those already past the gate are numbered from the one that passed first.
  // Taken nearest first and each put first after the seams, the farthest crate ends up painted first.
  for (const cr of crates) { cr.u = mod(cr.c + o, LOOP); cr.s = cr.u - HIDE; }
  crates.slice().sort((a, b) => b.s - a.s).forEach((cr) => {
    if (cr.s >= SG) { cr.handled = true; cr.n = ++count; }
    seams.after(cr.grp);
  });

  function drawCrate(cr) {
    const p = (cr.p = presence(cr.s)), dotOn = cr.handled && p > 0.5;
    if (dotOn !== cr.dotOn) { cr.dotOn = dotOn; if (dotOn) cr.grp.append(cr.dot); else cr.dot.remove(); }
    if (p < 0.04) {
      if (!cr.blank) for (const el of [cr.el.sil, cr.el.cr, cr.slat, cr.sheet, cr.lines]) el.setAttribute("d", "");
      cr.blank = true;
      return;
    }
    cr.blank = false;
    const x = XA + cr.s, top = BT + CH * p;
    const ring = box(cr.el, x - (CW / 2) * p, -(CD / 2) * p, x + (CW / 2) * p, (CD / 2) * p, 2.8 * p, 1.1 * p, BT, top);
    cr.slat.setAttribute("d", open(ringAt(P, run(ring, front), BT + CH * p * 0.42)));
    if (dotOn) place(cr.dot, P(x, 0, top));
    if (cr.handled) return;
    // the loose sheet: askew on the lid, a different way each time round
    const t = rad(TILT[(cr.k + cr.cyc) % 5]), [ox, oy] = OFF[(cr.k + 2 * cr.cyc) % 5], cs = Math.cos(t), sn = Math.sin(t);
    const at = (u, v) => P(x + (ox + u * cs - v * sn) * p, (oy + u * sn + v * cs) * p, top + 0.3);
    cr.sheet.setAttribute("d", poly(rrect(-7.6, -5.8, 7.6, 5.8, 0.8, 2).map((q) => at(q.u, q.v))));
    cr.lines.setAttribute("d", seg(at(-5.4, -2.4), at(5, -2.4)) + seg(at(-5.4, 0.8), at(2.2, 0.8)));
  }

  function drawSeams() {
    let d = "";
    for (let j = 0; j < NS; j++) {
      const x = XA + mod(j * SEAM + o, NS * SEAM);
      if (x > XA + 2 && x < XB - 2) d += seg(P(x, Y0 + 1.4, BT), P(x, Y1 - 1.4, BT));
    }
    seams.setAttribute("d", d);
  }

  /** The one bright place: the crate the hand is nearest, or the gate's lintel and punch when there is none. */
  function light(cr) {
    if (cr === pick) return;
    pick = cr;
    for (const c of crates) {
      const on = c === cr;
      c.el.sil.classList.toggle("hi", on); c.sheet.classList.toggle("hi", on); c.dot.classList.toggle("m", !on);
    }
    for (const el of [lintel.sil, head.sil]) el.classList.toggle("hi", !cr);
  }

  function choose() {
    let best = null;
    if (over) for (const c of crates) {
      if (c.p > 0.5 && (!best || Math.abs(XA + c.s - over[0]) < Math.abs(XA + best.s - over[0]))) best = c;
    }
    light(best);
    const text = !best ? "rest" : best.handled ? "handled " + String(best.n % 100).padStart(2, "0") : "waiting";
    if (read.textContent !== text) read.textContent = text;
  }

  const B = register(stage, (dt) => {
    const still = reducedMotion(), step = Math.min(dt, 0.1);
    if (!still) { stepS(rate, step); o += rate.x * step; }
    for (const cr of crates) {
      const u = mod(cr.c + o, LOOP);
      // round again: back to the far end, unhandled, and first in the paint order
      if (u < cr.u) { cr.cyc++; cr.handled = false; seams.after(cr.grp); }
      cr.u = u; cr.s = u - HIDE;
      if (!cr.handled && cr.s >= SG) {
        cr.handled = true; cr.n = ++count;
        cr.sheet.setAttribute("d", ""); cr.lines.setAttribute("d", "");
      }
      drawCrate(cr);
    }
    drawSeams();
    choose();
    return !still;
  });
  bag.add(B.unregister);

  // The hand is on the belt when its point on a fixed plane, halfway up the crates, falls over the belt.
  bag.add(pointer(stage, {
    move: (pt) => {
      const w = unproj(C, pt[0], pt[1], BT + CH / 2);
      over = w[0] > -6 && w[0] < L + 12 && w[1] > -22 && w[1] < 30 ? w : null;
      rate.t = over ? base * SLOW : base;
      B.wake();
    },
    leave: () => { over = null; rate.t = base; B.wake(); },
  }));
  bag.add(() => svg.replaceChildren());
  B.wake();

  return {
    set: (v) => { base = v; rate.t = over ? v * SLOW : v; B.wake(); },
    destroy: bag.dispose,
  };
}

hairline({
  name: "belt",
  means: "Busywork rides in on the belt and comes out handled, without anyone stopping to do it.",
  rules: [1, 6, 7, 8],
  range: [6, 11, 18],
  tour: [[138, 117], [200, 151], [262, 179], null],
  mount,
});
