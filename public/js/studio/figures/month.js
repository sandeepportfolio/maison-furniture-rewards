/* Hairline figure "month" for Regent Studio, drawn on the @lucasmarkes/hairline kernel (MIT, Copyright (c) 2026 Lucas Marques). */
/**
 * Month: a desk calendar, thirty day tiles in six columns and five rows on a
 * rounded plate, with a binding rail and its wire loops along the far edge.
 * At rest the tiles climb day by day to day 30, the launch, which stands
 * tallest and carries the bright stroke; the demo days, 7, 14, 21 and 28,
 * carry a dot on their lids. The pointer is tested against the tiles' rest
 * poses: the tile under it rises on its spring, its neighbours rise less with
 * distance, and the month's climb settles lower so the answer reads. The
 * slider is the lift, in world units.
 *
 * Days run as on a real calendar seen by its reader: day 1 at the binding's
 * right end, each week a row nearer the reader, day 30 at the near left corner.
 */
const {
  Cam, clamp, facing, fit, hull, open, proj, prism, rings, rrect, unproj, spring, stepS,
  flatDot, mk, place, pointer, put, register, disposer, solid,
} = HL;

const NX = 6, NY = 5, CELL = 20, FOOT = 16, PB = 5, M = 7, EX = NX * CELL, EY = NY * CELL;
const RY = -14, RW = 2.6, RH = 4.6, LR = 5.8, Y0 = RY - 9, LMAX = 36, R = 2.4 * CELL, SINK = 0.4, LAUNCH = 26;

/** The share of the lift at u radii from the pointer: 1 → .31 at 42% → .09 at the edge and beyond. */
const falloff = (u) =>
  u <= 0 ? 1 : u <= 0.417 ? 1 - (u / 0.417) * 0.6875 : u <= 1 ? 0.3125 - ((u - 0.417) / 0.583) * 0.2185 : 0.094;

/** Day d's rest height: a gentle climb from day 1 to day 29, then the launch a clear step above it. */
const rise = (d) => (d === 30 ? LAUNCH : 1.2 + 10.8 * ((d - 1) / 28) ** 1.4);

/** Whether the screen point p lies inside the convex polygon pg. */
function inside(pg, p) {
  let pos = 0, neg = 0;
  pg.forEach((a, k) => {
    const b = pg[(k + 1) % pg.length], c = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    if (c > 0) pos++; else if (c < 0) neg++;
  });
  return !(pos && neg);
}

function mount({ stage, svg, read }, value) {
  const bag = disposer();
  // fitted to the plate and to the far corner's tile at the highest lift, so nothing leaves the frame
  const C = Cam(45, 0.5, 1.62);
  fit(C, [[-M, Y0, 0], [EX + M, Y0, -PB], [-M, EY + M, -PB], [EX + M, EY + M, -PB], [2, 2, SINK * rise(6) + LMAX]], 200, 166);
  const P = proj(C), front = facing(C);
  let L = value, pick = null, over = null;

  const g = mk("g", {}, svg);
  // the plate: a large round, so its two rings take more steps than rings() gives
  const pr = rrect(-M, Y0, EX + M, EY + M, 10, 14), pi = rrect(2.2 - M, Y0 + 2.2, EX + M - 2.2, EY + M - 2.2, 7.8, 14);
  put(solid(g), prism(P, front, pr, pi, -PB, 0));

  // The binding: wire loops round a rail along the far edge. Each loop's far half
  // is painted before the rail, which covers it, and its near half after.
  const lo = -Math.asin(RH / 2 / LR), mid = Math.atan2(0.5, Math.sqrt(0.75) * Math.SQRT1_2) + Math.PI / 2;
  const arc = (x, t0, t1) => open(Array.from({ length: 13 }, (_, k) => {
    const t = t0 + ((t1 - t0) * k) / 12;
    return P(x, RY + LR * Math.cos(t), RH / 2 + LR * Math.sin(t));
  }));
  const xs = Array.from({ length: 9 }, (_, k) => 6 + k * 13.5);
  mk("path", { d: xs.map((x) => arc(x, mid, Math.PI - lo)).join(""), class: "nf sil" }, g);
  put(solid(g), prism(P, front, ...rings(0, RY - RW, EX, RY + RW, RW, 1), 0, RH));
  mk("path", { d: xs.map((x) => arc(x, lo, mid)).join(""), class: "nf sil" }, g);

  // Diagonal by diagonal from the far corner, so appending is painting back to front.
  const tiles = [];
  for (let s = 0; s <= NX + NY - 2; s++) for (let i = 0; i < NX; i++) {
    const j = s - i;
    if (j < 0 || j >= NY) continue;
    const d = j * NX + NX - i, h0 = rise(d), x0 = i * CELL, y0 = j * CELL, e = (CELL - FOOT) / 2;
    const [ring, inner] = rings(x0 + e, y0 + e, x0 + e + FOOT, y0 + e + FOOT, 3.4, 1.1);
    // the hit area: the whole cell standing at its rest height, which never moves (rule 01)
    const foot = [[x0, y0], [x0 + CELL, y0], [x0 + CELL, y0 + CELL], [x0, y0 + CELL]];
    const area = hull(foot.map(([x, y]) => P(x, y, 0)).concat(foot.map(([x, y]) => P(x, y, h0))));
    const el = solid(g), dot = d % 7 ? null : flatDot(el.g, C, 2, "dot m");
    tiles.push({ i, j, d, h0, ring, inner, el, area, dot, sp: spring(h0, { eps: 0.04 }), drawn: NaN });
  }
  const launch = tiles.find((t) => t.d === 30);

  // A tile whose spring hasn't moved keeps its paths.
  function drawTile(t) {
    const h = Math.max(0.8, t.sp.x);
    if (h === t.drawn) return;
    t.drawn = h;
    put(t.el, prism(P, front, t.ring, t.inner, 0, h));
    if (t.dot) place(t.dot, P((t.i + 0.5) * CELL, (t.j + 0.5) * CELL, h));
  }

  const B = register(stage, (dt) => {
    let m = false;
    for (const t of tiles) { if (stepS(t.sp, dt)) m = true; drawTile(t); }
    return m;
  });
  bag.add(B.unregister);

  /** One bright place: the tile under the pointer, or the launch at rest; a demo day's dot goes bright with its tile. */
  function show() {
    for (const t of tiles) {
      t.el.sil.classList.toggle("hi", t === (pick || launch));
      if (t.dot) t.dot.classList.toggle("m", t !== pick);
    }
    read.textContent = !pick ? "rest" : pick.d === 30 ? "launch" : pick.d % 7 ? `day ${pick.d}` : `demo ${pick.d / 7}`;
  }

  function retarget() {
    for (const t of tiles) {
      if (!over) { t.sp.t = t.h0; continue; }
      const u = Math.hypot((t.i + 0.5) * CELL - over[0], (t.j + 0.5) * CELL - over[1]) / R;
      t.sp.t = clamp(SINK * t.h0 + L * falloff(u), 1, SINK * LAUNCH + LMAX);
    }
    show();
    B.wake();
  }

  /** The nearest tile, in paint order, whose rest pose holds p; then where on its lid p falls, kept inside its cell. */
  function aim(p) {
    pick = null; over = null;
    for (let k = tiles.length - 1; k >= 0 && !pick; k--) if (inside(tiles[k].area, p)) pick = tiles[k];
    if (pick) {
      const [x, y] = unproj(C, p[0], p[1], pick.h0);
      over = [clamp(x, pick.i * CELL, (pick.i + 1) * CELL), clamp(y, pick.j * CELL, (pick.j + 1) * CELL)];
    }
    retarget();
  }

  show();
  bag.add(pointer(stage, { move: aim, leave: () => { pick = null; over = null; retarget(); } }));
  bag.add(() => svg.replaceChildren());

  return {
    set: (v) => { L = v; if (over) retarget(); },
    destroy: bag.dispose,
  };
}

hairline({
  name: "month",
  means: "Thirty days from your first conversation to launch, with a demo every week along the way.",
  rules: [1, 3, 4, 5],
  range: [14, 24, 36],
  tour: [[248, 164], [225, 194], [88, 141], null],
  mount,
});
