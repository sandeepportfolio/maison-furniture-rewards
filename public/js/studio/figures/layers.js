/* Hairline figure "layers" for Regent Studio, drawn on the @lucasmarkes/hairline kernel (MIT, Copyright (c) 2026 Lucas Marques). */
/**
 * Layers: a website and its admin portal as two rounded plates in an exploded
 * stack. The lower plate is the portal: a sidebar and three setting rows, each
 * at its own height with a toggle on it. The upper plate, lifted and set back
 * along y, is the live site in a browser frame: a wide photo banner, a price
 * list and an hours strip, one block per row, in the same order. The pointer
 * picks a row by its rest top; the row presses and flips its toggle, two
 * guides rise from it, and its block on the site lifts and takes the bright
 * stroke: the change going live, staggered out from the choice. At rest the
 * banner holds the bright. The slider is the gap between the plates.
 */
const {
  Cam, extremes, facing, fit, lerp, poly, prism, proj, ringAt, rings, rrect, seg, unproj,
  spring, stepS, tdone, tset, tval, tween, disposer, flatDot, mk, place, pointer, put, register, solid,
} = HL;

const W = 66, D = 84, R = 7, TK = 4.5, OY = 52, HI = 50;
const RY = [12, 58], SLOT = [13, 27], STEP = 45, PRESS = 3.6, LIFT = 24;
// one setting per x band, the same band on both plates: the row's rest height and toggle,
// the block's y span and height, and where the two guides rise between them
const SET = [
  { name: "photos", x: [14, 27], h: 6, on: 1, y: [6, 78], bh: 7, ly: [32, 54] },
  { name: "prices", x: [32, 45], h: 4.6, on: 0, y: [6, 50], bh: 7, ly: [32, 46] },
  { name: "hours", x: [50, 61], h: 7.2, on: 1, y: [30, 78], bh: 6, ly: [34, 54] },
];

function mount({ stage, svg, read }, value) {
  const bag = disposer();

  // Fitted to the widest gap with the banner lifted: the most extreme pose.
  const C = Cam(45, 0.5, 2.0);
  const box = (dy, z) => [[0, dy, z], [W, dy, z], [0, D + dy, z], [W, D + dy, z]];
  const crown = HI + TK + SET[0].bh + LIFT;
  fit(C, [...box(0, -TK), ...box(-OY, HI + TK), [14, 6 - OY, crown], [27, 6 - OY, crown]], 200, 156);
  const P = proj(C), front = facing(C);
  const gap = spring(value);
  const g = mk("g", {}, svg);

  // The portal, back to front: plate, sidebar, then the rows by ascending x.
  const [ar, ai] = rings(0, 0, W, D, R, 1.6);
  put(solid(g), prism(P, front, ar, ai, -TK, 0));
  mk("path", { d: poly(ringAt(P, rrect(8, 64, 60, 78, 3, 4), 0)), class: "nf lo" }, g);
  const rows = SET.map((s) => {
    const [ring, inner] = rings(s.x[0], RY[0], s.x[1], RY[1], 3, 1);
    const xm = (s.x[0] + s.x[1]) / 2, slot = rrect(xm - 3.5, SLOT[0], xm + 3.5, SLOT[1], 3.5, 4);
    const el = solid(g), line = mk("path", { class: "nf lo" }, g), track = mk("path", { class: "nf lo" }, g);
    const knob = flatDot(g, C, 2.5, "dot m");
    return { ...s, ring, inner, xm, slot, el, line, track, knob, z: tween(s.h), k: tween(s.on), drawn: "" };
  });

  // Guides along the explode, behind the site plate: from the portal's side corners, and from the chosen row.
  const guides = mk("path", { class: "nf dash" }, g), link = mk("path", { class: "nf dash" }, g);
  const ends = extremes(P, ar).slice(0, 2);

  // The site: a browser plate with its bar, then the blocks by ascending x, each over a dashed footprint.
  const [sr, si] = rings(0, -OY, W, D - OY, R, 1.6);
  const site = solid(g), bar = mk("path", { class: "nf lo" }, g);
  const lights = []; // no browser dots: the plate is a site, not a drawn window
  const blocks = SET.map((s, i) => {
    const [ring, inner] = rings(s.x[0], s.y[0] - OY, s.x[1], s.y[1] - OY, 3, 1);
    const foot = mk("path", { class: "nf dash" }, g), el = solid(g), marks = mk("path", { class: "nf lo" }, g);
    const dots = i === 2 ? [0, 1, 2, 3, 4, 5, 6].map(() => flatDot(g, C, 1, "dot off")) : [];
    return { ...s, ring, inner, foot, el, marks, dots, z: tween(0), drawn: NaN };
  });
  blocks[0].el.sil.classList.add("hi");

  function drawRow(r, now) {
    const h = tval(r.z, now), k = tval(r.k, now), key = h + "," + k;
    if (key !== r.drawn) {
      r.drawn = key;
      put(r.el, prism(P, front, r.ring, r.inner, 0, h));
      r.line.setAttribute("d", seg(P(r.xm, 36, h), P(r.xm, 54, h)));
      r.track.setAttribute("d", poly(ringAt(P, r.slot, h)));
      place(r.knob, P(r.xm, lerp(SLOT[1] - 3.5, SLOT[0] + 3.5, k), h));
    }
    return !tdone(r.z, now) || !tdone(r.k, now);
  }

  function drawSite(gv) {
    const top = gv + TK;
    guides.setAttribute("d", ends.map((q) => seg(P(q.u, q.v, 0), P(q.u, q.v - OY, gv))).join(""));
    put(site, prism(P, front, sr, si, gv, top));
    bar.setAttribute("d", seg(P(9, 1.6 - OY, top), P(9, D - 1.6 - OY, top)) + poly(ringAt(P, rrect(2.4, 10 - OY, 6.2, 56 - OY, 1.9, 4), top)));
    lights.forEach((el, j) => place(el, P(4.2, D - OY - 6 - j * 4, top)));
  }

  function drawBlock(b, gv, now, moved) {
    const lift = tval(b.z, now);
    if (moved || lift !== b.drawn) {
      b.drawn = lift;
      const z0 = gv + TK + lift, z1 = z0 + b.bh;
      b.foot.setAttribute("d", poly(ringAt(P, b.ring, gv + TK)));
      put(b.el, prism(P, front, b.ring, b.inner, z0, z1));
      if (b.name === "prices") b.marks.setAttribute("d", [[35, 40], [38.5, 30], [42, 36]].map(([x, y1]) => seg(P(x, 11 - OY, z1), P(x, y1 - OY, z1))).join(""));
      b.dots.forEach((el, j) => place(el, P(55.5, 37 + j * 6 - OY, z1)));
    }
    return !tdone(b.z, now);
  }

  let gDrawn = NaN, act = -1;
  const B = register(stage, (dt, now) => {
    let m = stepS(gap, dt);
    const gv = gap.x, moved = gv !== gDrawn;
    if (moved) { gDrawn = gv; drawSite(gv); }
    rows.forEach((r) => { if (drawRow(r, now)) m = true; });
    blocks.forEach((b) => { if (drawBlock(b, gv, now, moved)) m = true; });
    const r = rows[act];
    link.setAttribute("d", r ? r.ly.map((y) => seg(P(r.xm, y, tval(r.z, now)), P(r.xm, y - OY, gv))).join("") : "");
    return m;
  });
  bag.add(B.unregister);

  /** The row under a screen point, by rest pose: unproj onto each row's own rest top, nearest middle wins; -1 off the rows. */
  function hit([sx, sy]) {
    let best = -1, bd = Infinity;
    rows.forEach((r, i) => {
      const [x, y] = unproj(C, sx, sy, r.h);
      const dx = Math.abs(x - r.xm), half = (r.x[1] - r.x[0]) / 2 + 3;
      if (dx < half && y > RY[0] - 5 && y < RY[1] + 5 && dx < bd) { bd = dx; best = i; }
    });
    return best;
  }

  /** Chooses row a (-1 is rest): it presses and flips, its block lifts and takes the bright; staggered out from the choice. */
  function choose(a) {
    if (a === act) return;
    const now = performance.now(), from = a >= 0 ? a : act;
    act = a;
    rows.forEach((r, i) => {
      const d = Math.abs(i - from) * STEP, mine = i === a;
      tset(r.z, mine ? r.h - PRESS : r.h, now, d);
      tset(r.k, mine ? 1 - r.on : r.on, now, d);
      tset(blocks[i].z, mine ? LIFT : 0, now, d + 2 * STEP);
      blocks[i].el.sil.classList.toggle("hi", i === (a < 0 ? 0 : a));
    });
    read.textContent = a < 0 ? "rest" : SET[a].name;
    B.wake();
  }

  bag.add(pointer(stage, { move: (p) => choose(hit(p)), leave: () => choose(-1) }));
  bag.add(() => svg.replaceChildren());

  return {
    set: (v) => { gap.t = v; B.wake(); },
    destroy: bag.dispose,
  };
}

hairline({
  name: "layers",
  means: "Change a setting in your admin portal, and the matching part of your live website updates.",
  rules: [1, 4, 6, 8],
  range: [24, 36, 50],
  tour: [[212, 232], [174, 232], [137, 222], null],
  mount,
});
