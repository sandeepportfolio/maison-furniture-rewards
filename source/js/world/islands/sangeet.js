// ISLAND 1 — Sangeet: a lit dance floor under a mirror ball, a marquee "12" for a stage set,
// nadaswaram and dolu on the side, and a family that cannot stop dancing.
// Everything keeps one beat (BPS). Scroll (u) is the switch that turns the party on.
// The island plays its own assembly (see `seenAt`): it follows a page section, so it builds itself while that page lifts off it.
import * as tk from '../toolkit.js';
import { GLYPHS } from '../glyphs.js';
const { THREE, PAL, mat, glowMat, box, cyl, group, at, Choreo, TAU, rng, clamp, lerp, mergeGeometries, easeOutBack, easeOutCubic } = tk;

/* ------------------------------------------------------------------ layout (island-local units) */
const Y0 = 0.6;                                   // platform top
const FX = 0.3, FZ = 2.1, FR = 4.3;               // dance floor: centre and radius
const YF = Y0 + 0.24;                             // dance floor surface
const NX = 2.85, NZ = -5.55, NY = Y0 + 0.34;      // the "12" stands on a low stage along the back edge
const SX = 0.3, SW = 13.7;                        // the stage: centre and length
const BX = -3.37;                                 // the band's rug: in the clearing the camera sees between the mirror ball and the "1"
const SIZE = 6, DEPTH = 1.6, K = SIZE / 660;      // cap height, thickness, font-unit scale
const TIP_Y = 9.0, BALL_Y = 6.55, BALL_R = 1.0;   // the arc's tip, and the mirror ball hanging from it
const AX = -6.3, AZ = 3.0, AY = Y0 + 0.5;         // foot of the arc
const BPS = 1.75;                                 // beats per second
const DR = 2.85;                                  // radius of the ring of dancers
const TEAL = '#19c9b8', DEEP_TEAL = '#19a99b';

const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const frac = (v) => v - Math.floor(v);
const mod = (a, n) => ((a % n) + n) % n;
const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);

/* ------------------------------------------------------------------ framing
   On landscape screens the island sits in the right-hand part of the frame, between the copy and the page's stop rail.
   `aim` works out, for a screen size, how far to the island's right the camera should look (which slides the island toward the
   copy and clear of the rail) and, on screens squarer than about 3:2, how much smaller the island must be to fit between the two.
   The numbers mirror css/sections/events.css (the copy column) and css/sections/chrome.css (the rail). */
const HALF = 7.5 * Math.SQRT2;                    // half the platform's diagonal: how far its side corners sit from the picture's centre line
const FOCUS = { size: 27, minWidth: 24.5, offset: [0, 2.0, 0] };
const FIT = { w: 0, h: 0, k: 1, drift: 0 };
function aim(W, H) {
  if (!(W > 0 && H > 0) || (W === FIT.w && H === FIT.h)) return FIT;
  FIT.w = W; FIT.h = H;
  const as = W / H;
  const rail = W >= 768 && H >= 520 ? clamp(0.01 * W - 4, 6, 14) + clamp(0.024 * W + 9.6, 30, 44) : 0;
  const R = W - rail - (rail ? 38 : 20);          // the platform's right corner stays left of this
  let k = 1, s = 0, drift = 0;
  if (as < 0.85) {
    // portrait: the island fills the width; where there is a rail (tablets) it steps aside for it
    const ppu = W / FOCUS.minWidth, c = Math.min(W / 2, R - HALF * ppu);
    s = Math.min((W / 2 - c) / ppu, 1.2);
  } else {
    const copy = Math.min((as < 1.5 ? 0.385 : H <= 350 ? 0.49 : H <= 540 ? 0.45 : 0.4) * W, 640 + clamp(0.05 * W, 20, 80));
    const L = copy + 30;                          // …and its left corner stays right of this
    const ppu = H / (FOCUS.size * 1.03);          // pixels per world unit at the end of the hold, when the camera is closest
    const T = W * 0.725;                          // where the look-at point lands (data-subject="right")
    k = clamp((R - L) / (2 * HALF * ppu), 0.5, 1);
    const c = Math.min(T, R - HALF * k * ppu);    // the island's centre line: as designed, or as far right as the rail allows
    s = (T - c) / ppu;
    drift = clamp((c - HALF * k * ppu - L) / ppu, 0, 0.57);   // room left for a slow slide toward the copy
  }
  FIT.k = k; FIT.drift = drift;
  FOCUS.offset[0] = s / Math.SQRT2; FOCUS.offset[2] = -s / Math.SQRT2;
  return FIT;
}
if (typeof window !== 'undefined') aim(window.innerWidth, window.innerHeight);
const PAN = [0, 0, 0], NOFRAME = { width: 0, height: 0, aspect: 1.6, portrait: false, reduced: false };

/**
 * How much of the assembly has played (0..1) at journey coordinate d (stops from the camera).
 * The cream page above lifts off the canvas between d ≈ 0.064 and 0.12, where the section pins. Platform, floor, arc, numerals,
 * mirror ball and band build while the island is being uncovered (on phones it sits at the top of the screen, so it is uncovered
 * later); dancers, spotlights, family, lights and bunting burst in during the first few svh after the pin.
 */
const seenAt = (d, portrait) => { const d0 = portrait ? 0.09 : 0.068; return d < 0.12 ? 0.7 * clamp((d - d0) / (0.12 - d0)) : 0.7 + 0.3 * clamp((d - 0.12) / 0.055); };

/* ------------------------------------------------------------------ helpers */
let _vc = null, _vg = null;
const clay = () => _vc || (_vc = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }));   // one material for every baked prop
const lit = () => _vg || (_vg = new THREE.MeshBasicMaterial({ vertexColors: true }));                         // …and one for baked self-lit parts

/** Collapse a group of plain meshes into ONE mesh with per-vertex colour (one draw call instead of many). */
function bake(root, material = clay()) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), m = new THREE.Matrix4();
  const parts = [];
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh) return;
    const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    geo.applyMatrix4(m.multiplyMatrices(inv, o.matrixWorld));
    Object.keys(geo.attributes).forEach((k) => { if (k !== 'position' && k !== 'normal') geo.deleteAttribute(k); });
    const c = o.material.color, n = geo.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(geo);
  });
  const mesh = new THREE.Mesh(mergeGeometries(parts, false), material);
  mesh.castShadow = material === clay(); mesh.receiveShadow = material === clay();
  return mesh;
}
const part = (geo, color) => new THREE.Mesh(geo, typeof color === 'string' ? mat(color) : color);
const slab = (w, h, d, color) => part(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), color);                                   // a plain box on the floor (12 triangles)
const soft = (w, h, d, color, r) => part(new THREE.RoundedBoxGeometry(w, h, d, 2, r).translate(0, h / 2, 0), color);                  // a rounded box, half the weight of tk.box
/** A thick rounded-rectangle plate standing on its bottom edge, facing +z (speaker fronts). */
function plate(w, h, r, depth, color) {
  const s = new THREE.Shape(), x = w / 2;
  s.moveTo(-x + r, 0); s.lineTo(x - r, 0); s.quadraticCurveTo(x, 0, x, r); s.lineTo(x, h - r); s.quadraticCurveTo(x, h, x - r, h);
  s.lineTo(-x + r, h); s.quadraticCurveTo(-x, h, -x, h - r); s.lineTo(-x, r); s.quadraticCurveTo(-x, 0, -x + r, 0);
  return part(new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 5 }), color);
}
/** A bulb with a little modelling baked into its vertex colours, so that it still reads as a glass pearl when it is switched off. */
function pearl(r, ws = 10, hs = 6) {
  const geo = new THREE.SphereGeometry(r, ws, hs), p = geo.attributes.position, col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const k = lerp(0.74, 1, sstep(-0.5, 0.85, (-0.35 * p.getX(i) + 0.72 * p.getY(i) + 0.6 * p.getZ(i)) / r)); col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/**
 * A peg-doll figurine with the proportions of tk.person, but lighter (about a third of the triangles),
 * with little arms, and baked into a single mesh. Faces +z. `arms`: [[sideways, up, forward], [..]] for left and right.
 * `extra(g, h, bodyH)` may add an instrument before baking.
 */
function doll(o = {}) {
  const h = o.h ?? 1.7, female = (o.kind ?? 'woman') === 'woman';
  const s = h * 0.62, bh = h * 0.62;
  const body = o.body ?? PAL.pink, accent = o.accent ?? PAL.gold, skin = o.skin ?? PAL.skin;
  const g = new THREE.Group();
  const add = (geo, color, x = 0, y = 0, z = 0) => { const m = part(geo, color); m.position.set(x, y, z); g.add(m); return m; };
  const prof = female
    ? [[0, 0], [0.46 * s, 0], [0.44 * s, 0.06 * h], [0.24 * s, bh * 0.72], [0.2 * s, bh], [0, bh]]
    : [[0, 0], [0.3 * s, 0], [0.32 * s, 0.05 * h], [0.27 * s, bh * 0.8], [0.2 * s, bh], [0, bh]];
  add(new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), 14), body);
  add(new THREE.TorusGeometry((female ? 0.445 : 0.31) * s, 0.036 * h, 5, 14).rotateX(Math.PI / 2), accent, 0, 0.045 * h, 0);
  add(new THREE.TorusGeometry(0.235 * s, 0.032 * h, 5, 12).rotateX(Math.PI / 2), o.sash ?? accent, 0, bh * 0.74, 0).rotation.z = 0.5;
  add(new THREE.SphereGeometry(0.17 * h, 12, 8), skin, 0, bh + 0.13 * h, 0.02 * h);
  if (female) {
    add(new THREE.SphereGeometry(0.178 * h, 12, 8), PAL.hair, 0, bh + 0.15 * h, -0.035 * h).scale.set(1, 0.96, 0.96);
    add(new THREE.SphereGeometry(0.085 * h, 8, 6), PAL.hair, 0, bh + 0.2 * h, -0.17 * h);
    // flowers pinned over the bun: one solid rosette (a ring here would read as an eye on a faceless doll seen from behind)
    add(new THREE.SphereGeometry(0.08 * h, 8, 6).scale(1, 1, 0.62), o.flowers ?? PAL.marigold, 0, bh + 0.205 * h, -0.23 * h);
  } else {
    add(new THREE.SphereGeometry(0.176 * h, 12, 8), PAL.hair, 0, bh + 0.165 * h, -0.02 * h).scale.set(1, 0.82, 1);
  }
  if (o.arms) {
    const len = 0.3 * h, r = 0.05 * h;
    o.arms.forEach((d, i) => {
      const sd = i ? 1 : -1;
      const dir = new THREE.Vector3(sd * d[0], d[1], d[2]).normalize();
      const sh = new THREE.Vector3(sd * 0.125 * h, bh * 0.9, 0.01 * h);
      const arm = add(new THREE.CapsuleGeometry(r, len, 2, 7), o.sleeve ?? body);
      arm.position.copy(sh).addScaledVector(dir, len / 2); arm.quaternion.setFromUnitVectors(UP, dir);
      add(new THREE.SphereGeometry(r * 1.3, 7, 5), skin).position.copy(sh).addScaledVector(dir, len + r * 1.5);
    });
  }
  if (o.extra) o.extra(g, h, bh);
  const m = bake(g);
  m.userData.h = h;
  return m;
}

/** Where the marquee bulbs sit: evenly spaced along the outline of a glyph, pulled `inset` font units inside the face. */
function marqueePoints(c, inset, spacing) {
  const data = new THREE.SVGLoader().parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${GLYPHS[c].d}"/></svg>`);
  const out = [];
  data.paths.forEach((path) => THREE.SVGLoader.createShapes(path).forEach((shape) => {
    const P = shape.getSpacedPoints(420); P.pop();
    const n = P.length; let area = 0;
    for (let i = 0; i < n; i++) { const a = P[i], b = P[(i + 1) % n]; area += a.x * b.y - b.x * a.y; }
    const sgn = area > 0 ? 1 : -1, near2 = inset * inset * 0.86;
    const clear = (x, y, lim) => { for (let j = 0; j < n; j++) { const dx = P[j].x - x, dy = P[j].y - y; if (dx * dx + dy * dy < lim) return false; } return true; };
    const keep = [];
    for (let i = 0; i < n; i++) {
      const a = P[(i + n - 2) % n], b = P[(i + 2) % n];
      let tx = b.x - a.x, ty = b.y - a.y; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
      const x = P[i].x - ty * sgn * inset, y = P[i].y + tx * sgn * inset;
      if (clear(x, y, near2)) keep.push([x, y]);
    }
    const m = keep.length; if (m < 3) return;
    const seg = []; let total = 0;
    for (let i = 0; i < m; i++) { const a = keep[i], b = keep[(i + 1) % m]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]); seg.push(l); total += l; }
    const count = Math.max(3, Math.round(total / spacing));
    let i = 0, acc = 0;
    for (let j = 0; j < count; j++) {
      const target = (j / count) * total;
      while (i < m - 1 && acc + seg[i] < target) { acc += seg[i]; i++; }
      const a = keep[i], b = keep[(i + 1) % m], t = seg[i] > 0 ? (target - acc) / seg[i] : 0;
      const x = lerp(a[0], b[0], t), y = lerp(a[1], b[1], t);
      if (clear(x, y, near2 * 0.7)) out.push([x, y]);
    }
  }));
  return out;
}

/** The arc that carries the mirror ball: rises straight from its foot and levels out above the floor. */
const arcPoint = (t, v) => { const th = t * Math.PI / 2, c = 1 - Math.cos(th); return v.set(lerp(AX, FX, c), AY + (TIP_Y - AY) * Math.sin(th), lerp(AZ, FZ, c)); };

/** A speaker stack: dark cabinets with violet fronts in turmeric frames. Faces +z. Returns the popping holder, the thumping inner group and the two cones. */
function speaker() {
  const dark = '#2a1458';
  const shell = bake(group(
    box(1.5, 1.95, 1.2, dark, 0.16), at(box(1.2, 0.92, 1.0, dark, 0.14), 0, 1.95, 0),
    at(plate(1.44, 1.86, 0.26, 0.07, PAL.turmeric), 0, 0.045, 0.585), at(plate(1.18, 1.6, 0.16, 0.07, PAL.violet), 0, 0.175, 0.615),
    at(plate(1.14, 0.84, 0.22, 0.07, PAL.turmeric), 0, 1.99, 0.485), at(plate(0.9, 0.6, 0.13, 0.07, PAL.violet), 0, 2.11, 0.515),
  ));
  const cone = (R, ringColor, capColor) => bake(group(
    part(new THREE.TorusGeometry(R, R * 0.2, 8, 24), glowMat(ringColor, 1.25)),
    part(new THREE.CircleGeometry(R * 0.9, 24), glowMat('#1d0d42', 1)),
    at(part(new THREE.SphereGeometry(R * 0.42, 12, 8).scale(1, 1, 0.55), glowMat(capColor, 1.45)), 0, 0, 0.02),
  ), lit());
  const woofer = at(cone(0.46, PAL.pink, PAL.turmeric), 0, 0.975, 0.71);
  const tweeter = at(cone(0.225, '#3fe0cf', PAL.cream), 0, 2.41, 0.61);
  const inner = group(shell, woofer, tweeter);
  // ripples of sound: a ring spreads from each cone on its beat and fades
  const rings = [[PAL.pink, 0.975, 0.73], ['#3fe0cf', 2.41, 0.63]].map(([c, y, z]) => { const r = part(new THREE.TorusGeometry(0.5, 0.05, 6, 28), new THREE.MeshBasicMaterial({ color: new THREE.Color(c), transparent: true, opacity: 0, depthWrite: false })); r.position.set(0, y, z); r.visible = false; r.renderOrder = 5; return r; });
  return { holder: group(inner, rings), inner, woofer, tweeter, rings };
}

/** The sagging line both strings hang from: a dark wire from a to b. `point(t, v)` gives a place along it. */
function wire(a, b, sag) {
  const point = (t, v) => { v.lerpVectors(a, b, t); v.y -= Math.sin(Math.PI * t) * sag; return v; };
  const pts = []; for (let i = 0; i <= 14; i++) pts.push(point(i / 14, new THREE.Vector3()));
  const mesh = part(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 28, 0.03, 5, false), mat(PAL.indigo));
  mesh.frustumCulled = false;
  return { mesh, point };
}

/** String lights: fat bulbs hanging from a wire. Returns a group; userData.twinkle(time, power). */
function festoon(a, b, n, sag, colors) {
  const w = wire(a, b, sag);
  const im = new THREE.InstancedMesh(new THREE.SphereGeometry(0.15, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }), n);
  const m4 = new THREE.Matrix4(), v = new THREE.Vector3(), c = new THREE.Color(), cs = colors.map((x) => new THREE.Color(x));
  for (let i = 0; i < n; i++) { w.point((i + 0.5) / n, v); m4.makeTranslation(v.x, v.y - 0.14, v.z); im.setMatrixAt(i, m4); }
  im.frustumCulled = false;
  const g = group(w.mesh, im);
  g.userData.twinkle = (time, power) => {
    for (let i = 0; i < n; i++) im.setColorAt(i, c.copy(cs[i % cs.length]).multiplyScalar(power * (0.75 + 0.25 * Math.sin(time * 3 + i * 1.7))));
    im.instanceColor.needsUpdate = true;
  };
  g.userData.twinkle(0, 1);
  return g;
}

/** A string of pennants on a wire from a to b. Returns a group; userData.flutter(time). */
function bunting(a, b, n, sag, colors) {
  const w = wire(a, b, sag);
  const shape = new THREE.Shape(); shape.moveTo(-0.34, 0); shape.lineTo(0.34, 0); shape.lineTo(0, -0.8); shape.closePath();
  const im = new THREE.InstancedMesh(new THREE.ShapeGeometry(shape), mat('#ffffff', { side: THREE.DoubleSide, rough: 0.8 }), n);
  const yaw = Math.atan2(-(b.z - a.z), b.x - a.x);
  const pts = [], cs = colors.map((c) => new THREE.Color(c));
  for (let i = 0; i < n; i++) { pts.push(w.point((i + 0.5) / n, new THREE.Vector3())); im.setColorAt(i, cs[i % cs.length]); }
  const e = new THREE.Euler(0, 0, 0, 'YXZ'), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), m4 = new THREE.Matrix4();
  const g = group(w.mesh, im);
  g.userData.flutter = (time) => {
    for (let i = 0; i < n; i++) { e.set(Math.sin(time * 2.2 + i * 0.9) * 0.3, yaw, 0); q.setFromEuler(e); m4.compose(pts[i], q, one); im.setMatrixAt(i, m4); }
    im.instanceMatrix.needsUpdate = true;
  };
  g.userData.flutter(0);
  im.instanceColor.needsUpdate = true; im.castShadow = true; im.frustumCulled = false;
  return g;
}

export default {
  id: 'sangeet',
  theme: { top: '#27105c', bottom: '#c0288a', glow: '#ff5fa2', ground: '#b955e0', shadow: '#1a063c', gridAlpha: 0.08, sunPower: 1.9, hemiPower: 0.7 },
  focus: FOCUS,   // `aim` keeps offset[0] and offset[2] in step with the screen (the world reads this array every frame)
  overlay: { petals: 0.2, dust: 0, colors: ['#ff5fa2', '#ffc531', '#7ee8d6'], light: 1.2 },
  // a slow push while the island holds. It starts from nothing at the pin (hold 0.14), so the camera never jumps there.
  // Wide screens slide toward the copy (away from the rail) as far as there is room; otherwise the island only drifts toward the viewer.
  pan(h, f) {
    const hh = clamp((h - 0.14) / 0.86);
    if (f && f.aspect < 0.85) { PAN[0] = hh * 0.5; PAN[2] = hh * 0.5; return PAN; }
    const fit = f ? aim(f.width, f.height) : FIT, side = fit.drift / Math.SQRT2, toward = lerp(0.4, 0.1, fit.drift / 0.57);
    PAN[0] = hh * (toward + side); PAN[2] = hh * (toward - side);
    return PAN;
  },

  build(ctx) {
    const q = ctx.quality;
    const g = new THREE.Group(); const ch = new Choreo();
    const m4 = new THREE.Matrix4(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), q1 = new THREE.Quaternion(), s1 = new THREE.Vector3(), c1 = new THREE.Color(), c2 = new THREE.Color();
    const R = rng(1202);

    // ASSEMBLY TIMELINE (0 → 1, played by update() from `seenAt`): platform · stage · dance floor ring by ring · the arc draws
    // itself · speakers and cushions · the numerals drop · the mirror ball is lowered · footlights · the band · poles ‖ the pin ‖
    // dancers one by one · spotlights · family · string lights and bunting as the last flourish.
    g.add(ch.pop(tk.platform({ w: 15, d: 15, h: Y0, top: '#3a1c7a', side: PAL.pink, r: 0.5 }), 0, { dur: 0.2 }));

    /* ---------------- the stage and the date: "12" as a marquee sign ---------------- */
    const stage = at(bake(group(box(SW, 0.17, 3.7, PAL.rani, 0.08), at(box(SW - 0.5, 0.17, 3.2, PAL.violet, 0.08), 0, 0.17, 0), at(slab(2.7, 0.07, 2.2, DEEP_TEAL), BX - SX, 0.34, 0.05), at(slab(2.3, 0.09, 1.8, PAL.cream), BX - SX, 0.34, 0.05), at(slab(2.0, 0.11, 1.5, DEEP_TEAL), BX - SX, 0.34, 0.05))), SX, Y0, NZ);
    g.add(ch.slide(stage, 0.05, { from: [0, 0, -5], dur: 0.18 }));

    const num = at(tk.text3d('12', { size: SIZE, depth: DEPTH, color: PAL.cream, side: PAL.pink }), NX, NY, NZ);
    const digits = num.userData.chars;
    ch.stagger(digits, 0.4, 0.07, 'drop', { from: 8 / K, dur: 0.22 });   // (the digits live in font units: 8 world units up)
    g.add(num);
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true });
    const bulbGeo = pearl(0.125 / K);
    const marquee = []; let bulbTotal = 0;
    const shown = (window.__content?.label('12', true) ?? '12').replace(/ /g, '');   // admin override (docs/ADMIN.md): the bulbs trace the numeral that is shown
    [...shown].forEach((c, ci) => {
      const pts = marqueePoints(c, 0.31 / K, 0.66 / K);
      const im = new THREE.InstancedMesh(bulbGeo, bulbMat, pts.length);
      pts.forEach(([x, y], i) => { m4.makeTranslation(x - GLYPHS[c].adv / 2, y, DEPTH / K / 2 + 0.03 / K); im.setMatrixAt(i, m4); });
      im.frustumCulled = false;
      digits[ci].add(im);
      marquee.push({ im, n: pts.length, off: bulbTotal }); bulbTotal += pts.length;
    });
    digits[0].add(at(part(new THREE.SphereGeometry(0.17 / K, 10, 8), mat(PAL.turmeric)), (shown[0] === '1' ? 143 : GLYPHS[shown[0]].adv / 2) - GLYPHS[shown[0]].adv / 2, 660 + 0.1 / K, 0));   // the finial the bunting is tied to
    // switched off, a bulb is a pearl of warm glass on the cream face; switched on, it glows amber and blooms
    const BULB_OFF = new THREE.Color('#e6d6c2').multiplyScalar(0.8), BULB_ON = new THREE.Color('#ffd27a');
    // footlights along the lip of the stage
    const NFOOT = 12, foot = new THREE.InstancedMesh(pearl(0.11), bulbMat, NFOOT);
    for (let i = 0; i < NFOOT; i++) { m4.makeTranslation((i / (NFOOT - 1) - 0.5) * (SW - 1.1), 0, 0); foot.setMatrixAt(i, m4); }
    foot.frustumCulled = false; g.add(ch.pop(at(foot, SX, Y0 + 0.19, NZ + 1.72), 0.58, { dur: 0.14 }));
    // light spilling onto the platform: pink around the dance floor, warm in front of the stage (two additive washes)
    const spill = (fn, color) => {
      const geo = new THREE.PlaneGeometry(14.3, 14.3, 20, 20).rotateX(-Math.PI / 2), pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) { const k = fn(pos.getX(i), pos.getZ(i)); col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k; }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const m = part(geo, new THREE.MeshBasicMaterial({ color: new THREE.Color(color), vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.position.y = Y0 + 0.012; m.renderOrder = 1; m.visible = false; g.add(m); return m;
    };
    const floorSpill = spill((x, z) => Math.exp(-Math.max(0, Math.hypot(x - FX, z - FZ) - FR) * 0.75), '#ff3f9e');
    const stageSpill = spill((x, z) => (z < NZ + 1.7 ? 0 : Math.exp(-(z - NZ - 1.7) * 0.8) * sstep(NX - 5.6, NX - 2.6, x) * (1 - sstep(NX + 3.2, NX + 5.2, x))), '#ffb054');

    /* ---------------- the dance floor: three rings of lit tiles around a medallion ---------------- */
    const floor = at(new THREE.Group(), FX, Y0, FZ);
    g.add(floor);
    const floorBase = bake(group(
      cyl(FR + 0.34, FR + 0.4, 0.14, PAL.rani, 56),
      at(part(new THREE.TorusGeometry(FR + 0.2, 0.11, 8, 56).rotateX(Math.PI / 2), mat(PAL.turmeric)), 0, 0.15, 0),
      cyl(FR + 0.08, FR + 0.08, 0.24, '#2b1263', 56),
    ));
    floor.add(ch.pop(floorBase, 0.1, { dur: 0.18 }));
    const tileMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const TILE_ON = [PAL.pink, PAL.turmeric, TEAL, PAL.cream].map((c) => new THREE.Color(c));
    const TILE_OFF = [new THREE.Color('#472791'), new THREE.Color('#55329f')], TILE_GLOW = new THREE.Color('#8a5cf0');
    const tiles = [[1.12, 2.06, 8], [2.18, 3.12, 12], [3.24, 4.2, 16]].map(([r0, r1, n], j) => {
      const gap = 0.12 / ((r0 + r1) / 2);
      const im = new THREE.InstancedMesh(new THREE.RingGeometry(r0, r1, 6, 1, gap / 2, TAU / n - gap).rotateX(-Math.PI / 2), tileMat, n);
      for (let i = 0; i < n; i++) { m4.makeRotationY((i / n) * TAU + j * 0.26); im.setMatrixAt(i, m4); im.setColorAt(i, TILE_OFF[i % 2]); }
      im.position.y = 0.252; im.frustumCulled = false;
      floor.add(ch.pop(im, 0.18 + j * 0.04, { dur: 0.16 }));
      return { im, n };
    });
    const hubMat = new THREE.MeshBasicMaterial({ color: TILE_OFF[1].clone() }), starMat = new THREE.MeshBasicMaterial({ color: TILE_OFF[0].clone() });
    const hubStar = new THREE.Shape();
    for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU, r = i % 2 ? 0.42 : 0.84; if (i) hubStar.lineTo(Math.cos(a) * r, Math.sin(a) * r); else hubStar.moveTo(r, 0); }
    hubStar.closePath();
    const star = at(part(new THREE.ShapeGeometry(hubStar).rotateX(-Math.PI / 2), starMat), 0, 0.256, 0);
    const hub = group(at(part(new THREE.CircleGeometry(1.0, 32).rotateX(-Math.PI / 2), hubMat), 0, 0.252, 0), star);
    floor.add(ch.spin(hub, 0.15, { dur: 0.18 }));
    // the tiles are self-lit, so a transparent catcher lays the dancers' real shadows over them
    const catcher = at(part(new THREE.CircleGeometry(FR + 0.06, 48).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ color: new THREE.Color('#1a063c'), opacity: 0.58 })), 0, 0.262, 0);
    catcher.receiveShadow = true; catcher.renderOrder = 1; floor.add(catcher);

    /* ---------------- the arc and the mirror ball ---------------- */
    const ARC_SEG = 44, ARC_RAD = 10;
    const arcPts = []; for (let i = 0; i <= 26; i++) arcPts.push(arcPoint(i / 26, new THREE.Vector3()));
    const arcGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arcPts), ARC_SEG, 0.17, ARC_RAD, false);
    const arc = part(arcGeo, mat(PAL.turmeric)); arc.castShadow = true; arc.receiveShadow = true; arc.frustumCulled = false; g.add(arc);
    const arcFoot = at(bake(group(box(1.7, 0.5, 1.7, PAL.rani, 0.2), at(cyl(0.3, 0.36, 0.34, PAL.cream, 20), 0, 0.5, 0))), AX, Y0, AZ);
    g.add(ch.pop(arcFoot, 0.2, { dur: 0.16 }));
    const tipCap = at(part(new THREE.SphereGeometry(0.24, 14, 10), mat(PAL.cream)), FX, TIP_Y, FZ); g.add(tipCap);
    const cable = at(part(new THREE.CylinderGeometry(0.04, 0.04, 1, 8).translate(0, -0.5, 0), mat(PAL.cream)), FX, TIP_Y, FZ); g.add(cable);

    const ballG = at(new THREE.Group(), FX, BALL_Y, FZ); g.add(ballG);
    const ballGeo = new THREE.SphereGeometry(BALL_R, 16, 10).toNonIndexed();
    {
      const n = ballGeo.attributes.position.count, col = new Float32Array(n * 3), tints = ['#f3efff', '#d9d2ff', '#ffffff', '#ffd3e6', '#c8fff6', '#fff0b8'];
      let shade = 1; const cc = new THREE.Color();
      for (let i = 0; i < n; i++) {
        if (i % 6 === 0) { cc.set(tints[Math.floor(R() * tints.length)]); shade = 0.5 + R() * 0.5; }
        col[i * 3] = cc.r * shade; col[i * 3 + 1] = cc.g * shade; col[i * 3 + 2] = cc.b * shade;
      }
      ballGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    const mirror = part(ballGeo, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.22, metalness: 0.35, emissive: new THREE.Color('#6a4fd6'), emissiveIntensity: 0.35 }));
    mirror.castShadow = true; ballG.add(mirror);
    ballG.add(at(part(new THREE.CylinderGeometry(0.16, 0.2, 0.2, 12), mat(PAL.cream)), 0, BALL_R, 0));
    // glints: little four-point stars that flash as the facets turn through the light
    const NG = 12, glintStar = new THREE.Shape();
    for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU, r = i % 2 ? 0.07 : 0.34; if (i) glintStar.lineTo(Math.cos(a) * r, Math.sin(a) * r); else glintStar.moveTo(r, 0); }
    glintStar.closePath();
    const glints = new THREE.InstancedMesh(new THREE.ShapeGeometry(glintStar), glowMat('#ffffff', 2.4), NG);
    glints.frustumCulled = false; ballG.add(glints);
    const glintN = []; for (let i = 0; i < NG; i++) { const y = 0.85 - (i / (NG - 1)) * 1.1, r = Math.sqrt(1 - y * y), a = i * 2.39996; glintN.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r)); }
    const billboard = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(1, 1, 1), new THREE.Vector3(), UP));
    const HALFV = [new THREE.Vector3(0.08, 0.83, 0.55), new THREE.Vector3(0.82, 0.3, 0.49).normalize(), new THREE.Vector3(0.25, 0.25, 0.94).normalize()];

    // the light the ball throws: rings of soft dots that sweep the floor and the platform, as a real mirror ball lays them down.
    // Five rows, each evenly spaced, neighbouring rows turning opposite ways. They stay off the stage.
    const fleckRow = [];
    [[2.15, 10], [3.65, 14], [5.3, 18], [6.6, 22], [7.9, 26]].forEach(([r, n], j) => {
      const m = Math.round(n * (q.tier >= 2 ? 1 : 0.8));
      for (let i = 0; i < m; i++) fleckRow.push([r, (i / m) * TAU + j * 0.9, j % 2 ? -0.8 : 1, 1 + r * 0.055, j]);
    });
    const NF = fleckRow.length;
    const fleckMat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const fleckGeo = new THREE.CircleGeometry(0.2, 10).rotateX(-Math.PI / 2).scale(1.5, 1, 1);   // stretched along the radius, bright in the middle and fading to its rim
    { const p = fleckGeo.attributes.position, col = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { const k = i === 0 ? 1 : 0.16; col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k; } fleckGeo.setAttribute('color', new THREE.BufferAttribute(col, 3)); }
    const flecks = new THREE.InstancedMesh(fleckGeo, fleckMat, NF);
    flecks.frustumCulled = false; flecks.renderOrder = 3; flecks.visible = false; g.add(flecks);
    const fleckTint = ['#fff6e6', '#ffd6ea', '#d8ccff', '#bff7ee'];
    for (let i = 0; i < NF; i++) flecks.setColorAt(i, c1.set(fleckTint[(i + fleckRow[i][4]) % fleckTint.length]).multiplyScalar(0.62));
    flecks.instanceColor.needsUpdate = true;

    // sparkles: the same four-point star, popping on and off around the numeral and above the floor
    const SPARK = [[NX - 3.1, NY + 6.2, NZ + 1.0, 0.9], [NX + 3.4, NY + 5.6, NZ + 1.0, 1.1], [NX + 0.2, NY + 3.3, NZ + 1.05, 0.7], [NX + 3.9, NY + 1.3, NZ + 1.05, 0.8], [NX - 2.3, NY + 1.0, NZ + 1.05, 0.7],
      [FX - 1.9, BALL_Y + 1.2, FZ + 0.3, 0.8], [FX + 2.6, 4.3, FZ - 2.2, 0.7], [FX - 3.2, 3.4, FZ - 2.8, 0.6]];
    const sparks = new THREE.InstancedMesh(glints.geometry, glowMat('#fff1c9', 2.2), SPARK.length); sparks.frustumCulled = false; g.add(sparks);
    const roll = new THREE.Quaternion(), VIEW = new THREE.Vector3(1, 1, 1).normalize();

    /* ---------------- spotlights on the arc ---------------- */
    // A beam is only a hint of haze under its can, gone by the height of the dancers' heads; the pool on the floor is the statement.
    const beamGeo = new THREE.CylinderGeometry(0.06, 0.62, 1, 24, 4, true).translate(0, -0.5, 0);
    { const p = beamGeo.attributes.position, col = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { const k = Math.pow(clamp(1 + p.getY(i)), 2); col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k; } beamGeo.setAttribute('color', new THREE.BufferAttribute(col, 3)); }
    // (the floor is self-lit and bright, so a pool is a soft disc of pale light laid over the tiles rather than more added light)
    const poolGeo = new THREE.RingGeometry(0.001, 1, 28, 3).rotateX(-Math.PI / 2);
    { const p = poolGeo.attributes.position, col = new Float32Array(p.count * 4); for (let i = 0; i < p.count; i++) { col[i * 4] = col[i * 4 + 1] = col[i * 4 + 2] = 1; col[i * 4 + 3] = 1 - sstep(0.4, 1, Math.hypot(p.getX(i), p.getZ(i))); } poolGeo.setAttribute('color', new THREE.BufferAttribute(col, 4)); }
    const canShell = () => bake(group(at(cyl(0.2, 0.27, 0.5, '#2a1458', 14), 0, -0.5, 0), at(cyl(0.07, 0.07, 0.3, PAL.cream, 8), 0, -0.02, 0)));
    // each can keeps to its own third of the inner floor (left, back, right as the camera sees them), so no two beams cross
    const cans = [[0.42, PAL.pink, '#ff3f95', '#ffb3d9', 2.36], [0.58, '#ffe2a8', '#ffd08a', '#ffe3a1', 3.75], [0.74, '#7fe9ff', '#55d8ff', '#b5f0ff', 5.2]].map(([t, lens, beamColor, poolColor, aim0], k) => {
      const pos = arcPoint(t, new THREE.Vector3()); pos.y -= 0.3;
      const obj = group(canShell(), at(part(new THREE.CircleGeometry(0.22, 16).rotateX(Math.PI / 2), glowMat(lens, 2.2)), 0, -0.505, 0));
      const holder = group(obj); holder.position.copy(pos); g.add(ch.pop(holder, 0.74 + k * 0.03, { dur: 0.12 }));
      const fx = (geo, color, blending, order) => { const m = part(geo, new THREE.MeshBasicMaterial({ color, vertexColors: true, transparent: true, opacity: 0, blending, depthWrite: false })); m.renderOrder = order; m.frustumCulled = false; m.visible = false; g.add(m); return m; };
      const beam = fx(beamGeo, new THREE.Color(beamColor), THREE.AdditiveBlending, 4); beam.position.copy(pos);
      const pool = fx(poolGeo, new THREE.Color(poolColor).multiplyScalar(1.2), THREE.NormalBlending, 2);
      return { pos, obj, beam, pool, k, aim0 };
    });

    /* ---------------- speakers ---------------- */
    const speakers = [[-6.25, 5.3, Math.PI / 2 - 0.35], [6.45, 0.3, -0.3]].map(([x, z, ry], i) => { const sp = speaker(); g.add(ch.pop(at(sp.holder, x, Y0, z, ry), 0.3 + i * 0.04, { dur: 0.18 })); return sp; });

    /* ---------------- the band: nadaswaram and dolu ---------------- */
    const piper = doll({ kind: 'man', body: PAL.cream, accent: PAL.turmeric, sash: PAL.rani, h: 1.75, arms: [[0.35, -0.45, 0.82], [0.35, -0.45, 0.82]], extra(gg, h, bh) {
      const dir = new THREE.Vector3(0, -0.52, 0.85).normalize(), mouth = new THREE.Vector3(0, bh + 0.11 * h, 0.15 * h);
      const horn = part(new THREE.CylinderGeometry(0.045, 0.09, 1.0, 10).translate(0, -0.5, 0), mat(PAL.bark)); horn.position.copy(mouth); horn.quaternion.setFromUnitVectors(DOWN, dir); gg.add(horn);
      const bell = part(new THREE.CylinderGeometry(0.09, 0.27, 0.26, 14).translate(0, -1.12, 0), mat(PAL.gold)); bell.position.copy(mouth); bell.quaternion.copy(horn.quaternion); gg.add(bell);
    } });
    const drummer = doll({ kind: 'man', body: PAL.cream, accent: PAL.turmeric, sash: DEEP_TEAL, h: 1.7, arms: [[0.95, -0.25, 0.4], [0.95, -0.25, 0.4]], extra(gg, h, bh) {
      const y = bh * 0.52, z = 0.33 * h;
      const barrel = part(new THREE.LatheGeometry([[0, -0.5], [0.27, -0.5], [0.36, -0.22], [0.39, 0], [0.36, 0.22], [0.27, 0.5], [0, 0.5]].map(([x, yy]) => new THREE.Vector2(x, yy)), 16).rotateZ(Math.PI / 2), mat(PAL.rani)); barrel.position.set(0, y, z); gg.add(barrel);
      [-1, 1].forEach((sd) => { const skin = part(new THREE.CylinderGeometry(0.29, 0.29, 0.06, 16).rotateZ(Math.PI / 2), mat(PAL.cream)); skin.position.set(sd * 0.5, y, z); gg.add(skin); const hoop = part(new THREE.TorusGeometry(0.29, 0.045, 6, 16).rotateY(Math.PI / 2), mat(PAL.gold)); hoop.position.set(sd * 0.48, y, z); gg.add(hoop); });
    } });
    const band = [[piper, BX - 0.76, NZ + 0.1, 0.5], [drummer, BX + 0.76, NZ + 0.2, 0.15]].map(([m, x, z, ry], i) => { g.add(ch.drop(at(group(m), x, NY + 0.11, z, ry), 0.6 + i * 0.04, { from: 3, dur: 0.18 })); return m; });
    // notes drifting up from the band, into the clear air between the pole and the "1"
    const noteGeo = mergeGeometries([new THREE.SphereGeometry(0.13, 10, 8).scale(1.15, 0.8, 0.8).rotateZ(0.4), new THREE.BoxGeometry(0.055, 0.46, 0.055).translate(0.12, 0.25, 0), new THREE.BoxGeometry(0.22, 0.1, 0.055).translate(0.21, 0.44, 0).rotateZ(-0.12)]);
    const NN = 4, notes = new THREE.InstancedMesh(noteGeo, glowMat(PAL.cream, 1.25), NN); notes.frustumCulled = false; g.add(notes);

    /* ---------------- dancers: a ring that circles, hops and twists on the beat ---------------- */
    const cast = [
      ['woman', PAL.rani, PAL.turmeric, [[0.55, 0.85, 0.1], [0.55, 0.85, 0.1]]], ['man', '#12b5a6', PAL.cream, [[0.9, 0.45, 0.2], [0.35, 0.95, 0.1]]],
      ['woman', PAL.turmeric, PAL.rani, [[0.3, 0.95, 0.15], [0.95, 0.3, 0.2]]], ['man', PAL.lilac, PAL.turmeric, [[0.55, 0.85, 0.1], [0.55, 0.85, 0.1]]],
      ['woman', PAL.pink, PAL.cream, [[0.95, 0.35, 0.2], [0.3, 0.95, 0.1]]], ['man', PAL.cream, PAL.rani, [[0.5, 0.88, 0.1], [0.5, 0.88, 0.1]]],
      ['woman', TEAL, PAL.turmeric, [[0.4, 0.92, 0.1], [0.92, 0.4, 0.2]]], ['man', PAL.turmeric, '#12b5a6', [[0.6, 0.8, 0.1], [0.6, 0.8, 0.1]]],
    ];
    const dancers = cast.map(([kind, body, accent, arms], i) => {
      const mesh = doll({ kind, body, accent, arms, h: kind === 'woman' ? 1.9 : 2.04 });
      const holder = at(group(mesh), FX, 0, FZ);   // scaled about the middle of the floor: they burst outward as they drop in
      g.add(ch.drop(holder, 0.7 + i * 0.025, { from: 3.5, dur: 0.12 }));
      return { mesh, base: (i / cast.length) * TAU };
    });

    /* ---------------- poles, string lights and bunting along the back-left edge ---------------- */
    // The far pole stands on the island's top corner: from the camera that is the one clear gap between the arc's tip and the band.
    const PL = new THREE.Vector3(-6.95, Y0 + 5.0, 6.95), PK = new THREE.Vector3(-7.05, Y0 + 5.6, -6.85);
    [PL, PK].forEach((p, i) => g.add(ch.rise(at(bake(group(cyl(0.08, 0.1, p.y - Y0, PAL.cream, 10), at(part(new THREE.SphereGeometry(0.17, 10, 8), mat(PAL.turmeric)), 0, p.y - Y0, 0), cyl(0.22, 0.26, 0.18, PAL.rani, 12))), p.x, Y0, p.z), 0.66 + i * 0.03, { dur: 0.14 })));
    // (both are built around their own midpoint so that they pop in place rather than from the island centre)
    const strung = (make, a, b) => { const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5); const o = make(a.clone().sub(mid), b.clone().sub(mid)); o.position.copy(mid); return o; };
    const lights = strung((a, b) => festoon(a, b, 20, 0.7, ['#ffd27a', '#ff8fb8', '#7ee8d6']), PL, PK);
    g.add(ch.pop(lights, 0.84, { dur: 0.12 }));
    const flags = strung((a, b) => bunting(a, b, 8, 0.75, [PAL.turmeric, PAL.cream, TEAL, PAL.pink]), PK, new THREE.Vector3(NX - 2.52, NY + SIZE + 0.2, NZ));
    g.add(ch.pop(flags, 0.88, { dur: 0.12 }));

    /* ---------------- cushions and the family watching ---------------- */
    const cushion = (c, x, z, ry, s = 1) => at(soft(0.95 * s, 0.3, 0.95 * s, c, 0.14), x, 0, z, ry);
    const bolster = (c, x, z, ry) => { const b = part(new THREE.CapsuleGeometry(0.24, 0.8, 4, 12).rotateZ(Math.PI / 2), mat(c)); return at(b, x, 0.24, z, ry); };
    const seatsA = at(bake(group(cushion(PAL.pink, 0, 0, 0.2), cushion(PAL.turmeric, 1.15, 0.25, -0.15, 0.9), at(cushion(TEAL, 0, 0, 0.6, 0.72), 0.05, 0.3, 0.02, 0.6), bolster(PAL.cream, -1.2, -0.1, 1.2))), -4.3, Y0, 6.35);
    const seatsB = at(bake(group(cushion(PAL.turmeric, 0, 0, -0.3), cushion(TEAL, 0.2, 1.15, 0.2, 0.9), bolster(PAL.pink, -0.1, -1.15, 0.3))), 6.3, Y0, 5.0);
    g.add(ch.pop(seatsA, 0.36, { dur: 0.14 }), ch.pop(seatsB, 0.39, { dur: 0.14 }));
    // Nobody stands with a square back to the camera: an aunt watches from across the floor, under the arc, so we see her face-on;
    // an uncle claps along in profile for the little girl, who dances facing us.
    const clap = [[0.5, 0.2, 0.85], [0.5, 0.2, 0.85]], cheer = [[0.6, 0.8, 0.15], [0.6, 0.8, 0.15]];
    const family = [
      ['woman', PAL.blush, PAL.rani, 1.55, -5.9, Y0, 0.2, 1.3, clap],
      ['man', PAL.rani, PAL.cream, 1.6, 6.4, Y0, 3.05, -0.5, clap],
      ['woman', PAL.pink, PAL.turmeric, 1.05, 4.75, Y0, 6.35, 0.3, cheer],
    ].map(([kind, body, accent, h, x, y, z, ry, arms], i) => { const mesh = doll({ kind, body, accent, h, arms }); g.add(ch.pop(at(group(mesh), x, y, z, ry), 0.82 + i * 0.03, { dur: 0.12 })); return mesh; });

    /* ---------------- confetti: only for the finale, in two colours so that it never reads as the mirror ball's light ---------------- */
    const confetti = at(tk.shower({ count: q.count(80, 30), size: [9.5, 6, 9.5], colors: [PAL.pink, PAL.turmeric], shape: 'square', scale: 0.9, seed: 12 }), FX, YF, FZ);
    confetti.visible = false; g.add(confetti);

    let lastSeen = -1;
    return {
      group: g, choreo: null,   // the world's own assembly clock runs before this island can be seen; update() plays the choreography instead
      update({ u, d, time, frame }) {
        const fr = frame || NOFRAME;
        const fit = aim(fr.width, fr.height);
        if (g.scale.x !== fit.k) g.scale.setScalar(fit.k);
        // reduced motion: no assembly, the island is simply there once the camera has set off toward it
        const seen = fr.reduced ? (d > -0.14 ? 1 : 0) : seenAt(d, fr.portrait);
        ch.play(seen);

        const beat = time * BPS, bp = frac(beat), kick = Math.exp(-5 * bp);
        // SCROLL BEATS. The section pins at u = 0.2 and the assembly finishes at u ≈ 0.29, so the stage waits until then.
        // Beat 1, the switch-on (u 0.30 → 0.58): string lights → floor → marquee → dancers → mirror ball → spotlights. Beat 2, the finale (u 0.72 → 0.90).
        const floorOn = clamp((u - 0.3) / 0.15), bulbsOn = clamp((u - 0.34) / 0.17);
        const party = sstep(0.32, 0.58, u), sparkle = sstep(0.38, 0.54, u), spots = sstep(0.42, 0.58, u), finale = sstep(0.72, 0.9, u);

        // ---- assembly extras: the arc draws itself, then lowers the ball on its cable
        if (seen !== lastSeen) {
          lastSeen = seen;
          const at1 = clamp((seen - 0.24) / 0.16);
          arcGeo.setDrawRange(0, Math.round(easeOutCubic(at1) * ARC_SEG) * ARC_RAD * 6);
          tipCap.scale.setScalar(at1 >= 1 ? 1 : 0.0001);
        }
        const bt = clamp((seen - 0.48) / 0.14);
        const by = lerp(TIP_Y - BALL_R - 0.25, BALL_Y, easeOutBack(bt, 1.3)) + Math.sin(time * 1.1) * 0.04;
        ballG.position.y = by; ballG.scale.setScalar(bt <= 0 ? 0.0001 : Math.min(1, bt * 5));
        cable.scale.set(bt <= 0 ? 0.0001 : 1, Math.max(0.001, TIP_Y - by - BALL_R), bt <= 0 ? 0.0001 : 1);

        // ---- mirror ball
        const spin = time * 0.32;
        mirror.rotation.y = spin;
        for (let i = 0; i < NG; i++) {
          v1.copy(glintN[i]).applyAxisAngle(UP, spin);
          const f = Math.max(v1.dot(HALFV[0]), v1.dot(HALFV[1]), v1.dot(HALFV[2]), 0);
          const k = Math.pow(f, 14) * (0.35 + 0.65 * sparkle);
          s1.setScalar(k < 0.02 ? 0.0001 : k * 1.15); v1.multiplyScalar(BALL_R + 0.06);
          m4.compose(v1, billboard, s1); glints.setMatrixAt(i, m4);
        }
        glints.instanceMatrix.needsUpdate = true;
        flecks.visible = sparkle > 0.01;
        if (flecks.visible) {
          fleckMat.opacity = sparkle * (0.72 + 0.28 * kick);
          for (let i = 0; i < NF; i++) {
            const fk = fleckRow[i], ang = fk[1] + spin * fk[2], x = FX + Math.cos(ang) * fk[0], z = FZ + Math.sin(ang) * fk[0];
            // a dot shrinks away as it reaches the edge of the platform or the lip of the stage; each row swells in turn on the beat
            const edge = clamp((7.2 - Math.max(Math.abs(x), Math.abs(z))) / 0.45) * clamp((z - NZ - 1.95) / 0.45);
            const k = edge * fk[3] * (0.86 + 0.14 * Math.exp(-4 * frac(beat - fk[4] * 0.2)));
            v1.set(x, (fk[0] < FR ? YF : Y0) + 0.035, z); q1.setFromAxisAngle(UP, -ang); s1.setScalar(k < 0.02 ? 0.0001 : k);
            m4.compose(v1, q1, s1); flecks.setMatrixAt(i, m4);
          }
          flecks.instanceMatrix.needsUpdate = true;
        }
        for (let i = 0; i < SPARK.length; i++) {
          const sp = SPARK[i], ph = frac(beat * 0.5 + i * 0.37), k = Math.pow(Math.sin(Math.PI * Math.min(1, ph * 1.6)), 2) * sparkle * sp[3];
          v1.set(sp[0], sp[1], sp[2]); q1.copy(billboard).premultiply(roll.setFromAxisAngle(VIEW, ph * 1.2 + i)); s1.setScalar(k < 0.02 ? 0.0001 : k * 1.5);
          m4.compose(v1, q1, s1); sparks.setMatrixAt(i, m4);
        }
        sparks.instanceMatrix.needsUpdate = true;

        // ---- the floor lights up in a spiral, then chases
        const step = Math.floor(beat * (finale > 0.5 ? 2 : 1));
        for (let j = 0; j < tiles.length; j++) {
          const t = tiles[j], wave = Math.exp(-4 * frac(beat - j * 0.17));
          for (let i = 0; i < t.n; i++) {
            const order = ((j + i / t.n) / 3) * 0.82;
            const on = sstep(order, order + 0.18, floorOn);
            const off = TILE_OFF[(i + j) % 2];
            // inner ring: pink and turmeric take turns · middle ring: a calm lilac glow under the dancers with teal runners · outer ring: a four-colour chase
            if (j === 0) { const k = mod(i + step, 2); c2.copy(k ? TILE_ON[1] : TILE_ON[0]).multiplyScalar(k ? 0.95 + 0.5 * wave : 0.8 + 0.3 * wave); }
            else if (j === 1) { if (mod(i - step, 3) === 0) c2.copy(TILE_ON[2]).multiplyScalar(0.9 + 0.5 * wave); else c2.copy(TILE_GLOW).multiplyScalar(0.8 + 0.45 * wave); }
            else { const k = mod(i + step, 8); if (k % 2) c2.copy(off).multiplyScalar(1.15); else c2.copy(TILE_ON[k >> 1]).multiplyScalar(k === 6 ? 0.8 + 0.25 * wave : 0.85 + 0.5 * wave); }
            t.im.setColorAt(i, c1.copy(off).lerp(c2, on));
          }
          t.im.instanceColor.needsUpdate = true;
        }
        // the medallion keeps its colours on the kick (it never blooms to white): the star beats in size instead
        const hubOn = sstep(0, 0.12, floorOn);
        hubMat.color.copy(TILE_OFF[1]).lerp(c2.copy(TILE_ON[1]).multiplyScalar(1 + 0.15 * kick), hubOn);
        starMat.color.copy(TILE_OFF[0]).lerp(TILE_ON[0], hubOn);
        star.rotation.y = time * 0.25; star.scale.setScalar(1 + 0.12 * kick * hubOn);

        // ---- marquee bulbs: switch on along the outline, then chase
        const chase = Math.floor(beat * 2);
        for (let j = 0; j < marquee.length; j++) {
          const mq = marquee[j];
          for (let i = 0; i < mq.n; i++) {
            const on = clamp(bulbsOn * (bulbTotal + 8) - (mq.off + i));
            const hot = mod(i + chase, 3) === 0 ? 1 : 0;
            const power = lerp(1.15, 2.5, hot) + finale * kick * 0.8;
            mq.im.setColorAt(i, c1.copy(BULB_OFF).lerp(c2.copy(BULB_ON).multiplyScalar(power), on));
          }
          mq.im.instanceColor.needsUpdate = true;
        }
        for (let i = 0; i < NFOOT; i++) { const on = clamp(bulbsOn * (NFOOT + 3) - i); foot.setColorAt(i, c1.copy(BULB_OFF).lerp(c2.copy(BULB_ON).multiplyScalar(1.5 + 0.9 * Math.exp(-4 * frac(beat - i * 0.5))), on)); }
        foot.instanceColor.needsUpdate = true;
        floorSpill.visible = floorOn > 0.01; floorSpill.material.opacity = sstep(0.3, 1, floorOn) * (0.3 + 0.16 * kick);
        stageSpill.visible = bulbsOn > 0.01; stageSpill.material.opacity = bulbsOn * (0.3 + 0.08 * kick);

        // ---- the numerals feel the bass (only once they have landed)
        if (seen >= 1) for (let i = 0; i < digits.length; i++) { const th = Math.exp(-5 * frac(beat + i * 0.5)) * (0.022 * party + 0.045 * finale); digits[i].scale.set(1 - th * 0.4, 1 + th, 1 - th * 0.4); }

        // ---- spotlights swing up from rest and sweep the inner floor
        for (let i = 0; i < cans.length; i++) {
          const c = cans[i], sw = beat * 0.32 + c.k * 2.1;
          const ta = c.aim0 + Math.sin(sw * 1.7) * 0.45, tr = 1.5 + Math.sin(sw * 1.13 + c.k) * 0.25;
          v2.set(FX + Math.cos(ta) * tr, YF, FZ + Math.sin(ta) * tr).sub(c.pos).normalize().lerp(DOWN, 1 - spots).normalize();
          c.obj.quaternion.setFromUnitVectors(DOWN, v2);
          const len = (c.pos.y - YF - 0.03) / -v2.y;
          c.beam.visible = c.pool.visible = spots > 0.01;
          c.beam.quaternion.copy(c.obj.quaternion); c.beam.scale.set(1, len, 1); c.beam.material.opacity = spots * (0.09 + 0.03 * kick);
          c.pool.position.copy(c.pos).addScaledVector(v2, len); c.pool.scale.setScalar(1.0); c.pool.material.opacity = spots * (0.46 + 0.08 * kick);
        }

        // ---- speakers thump
        const thump = kick * (0.25 + 0.75 * party);
        for (let i = 0; i < speakers.length; i++) {
          const sp = speakers[i];
          sp.inner.scale.set(1 - thump * 0.03, 1 + thump * 0.06, 1 - thump * 0.03);
          sp.woofer.scale.setScalar(1 + thump * 0.22); sp.tweeter.scale.setScalar(1 + Math.exp(-5 * frac(beat * 2 + i * 0.5)) * 0.2 * party);
          for (let k = 0; k < 2; k++) { const r = sp.rings[k], ph = frac(beat + k * 0.5), e = 1 - (1 - ph) * (1 - ph); r.visible = party > 0.02; r.scale.setScalar((k ? 0.5 : 0.94) * (1 + e * 1.5)); r.material.opacity = party * (1 - ph) * (1 - ph) * 0.9; }
        }

        // ---- dancers: from a sway to a full hop
        const orbit = time * 0.2;
        for (let i = 0; i < dancers.length; i++) {
          const dn = dancers[i], ang = dn.base + orbit, b = beat + (i % 2) * 0.5 * (1 - finale), p = frac(b), rad = DR * (1 - 0.13 * finale * Math.exp(-3 * bp));
          const air = Math.sin(Math.PI * p), sw = Math.sin(Math.PI * b);
          const twist = Math.sign(sw) * (1 - Math.pow(1 - Math.abs(sw), 3));
          const st = 1 + (air - 0.55) * 0.13 * party;
          dn.mesh.position.set(Math.cos(ang) * rad, YF + 0.015 + Math.pow(air, 0.8) * (lerp(0.03, 0.52, party) + 0.16 * finale), Math.sin(ang) * rad);
          dn.mesh.rotation.set(0, -ang + twist * lerp(0.12, 0.85, party), sw * lerp(0.05, 0.13, party));
          dn.mesh.scale.set(1 / Math.sqrt(st), st, 1 / Math.sqrt(st));
        }

        // ---- the band and the family keep time
        const sway = Math.sin(Math.PI * beat) * lerp(0.03, 0.09, party);
        band[0].rotation.set(Math.sin(Math.PI * beat * 0.5) * 0.1 * (0.3 + 0.7 * party), 0, sway);
        band[1].rotation.z = -sway; band[1].position.y = kick * 0.1 * party;
        for (let i = 0; i < family.length; i++) family[i].rotation.z = Math.sin(Math.PI * beat + i * 1.3) * 0.07;
        family[1].position.y = kick * 0.07 * party;                                    // the uncle bounces on his heels
        family[2].position.y = Math.abs(Math.sin(Math.PI * beat)) * lerp(0.08, 0.34, party);   // the little one never stops jumping
        for (let i = 0; i < NN; i++) {
          const ph = frac(beat / 4 + i / NN), k = party * Math.min(1, ph * 6) * Math.min(1, (1 - ph) * 4);
          v1.set(BX - 0.35 + ph * 0.9 + Math.sin(ph * 5 + i * 2) * 0.22, NY + 2.25 + ph * 2.4, NZ + 0.3 + Math.cos(ph * 4 + i) * 0.2);
          q1.setFromAxisAngle(UP, 0.5 + Math.sin(ph * 6 + i) * 0.5); s1.setScalar(k < 0.02 ? 0.0001 : k * 1.2);
          m4.compose(v1, q1, s1); notes.setMatrixAt(i, m4);
        }
        notes.instanceMatrix.needsUpdate = true;

        // ---- lights and flags
        lights.userData.twinkle(time, lerp(0.9, 2.5, sstep(0.26, 0.32, u)));   // the string lights come on first: the cue for everything else
        flags.userData.flutter(time);
        confetti.visible = finale > 0.01;
        if (confetti.visible) confetti.userData.update(time, finale, 0.9);
      },
    };
  },
};
