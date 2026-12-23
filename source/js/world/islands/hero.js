// ISLAND 0 — Vijayawada on the Krishna.
// Indrakeeladri with its many-coloured gopuram, a ghat stepping down to the river, a lotus pond holding the one flame,
// the couple on a painted dais, and the Prakasam Barrage with its long row of gates just downstream.
// The flame arrives first; the island then builds itself around it in about 3.2 s: its assembly is the site's opening animation.
import * as tk from '../toolkit.js';
const { THREE, mat, Choreo, TAU, clamp, lerp, mergeGeometries, easeOutBack, easeOutCubic, easeOutBounce } = tk;

/* ------------------------------------------------------------------ palette: a candy stack on cream, three greens, one pink flower */
const C = {
  cream: '#fff6e6', sand: '#f6deb0', plinth: '#ff5fa2',
  hill: ['#2a9d63', '#3db877', '#66d594'],
  tiers: ['#ff5a36', '#ff9f1c', '#ffc531', '#12b5a6', '#3f9bf0', '#ff5fa2'],
  coral: '#ff5a36', turmeric: '#ffc531', marigold: '#ff9f1c', pink: '#ff5fa2', rani: '#e0356a', maroon: '#6a1030',
  teal: '#12b5a6', water: '#56d6e8', ripple: '#dcfbf7', pad: '#2fa866', grape: '#3a1c7a', lilac: '#c7b2ff',
  amber: '#ffb648', bulb: '#ffd27a', brass: '#ffc94d', gate: '#1fcfc4', pier: '#fff1dc',
};

/* ------------------------------------------------------------------ small helpers */
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
const seg = (a, t0, dur) => clamp((a - t0) / dur);
const smooth = (t) => t * t * (3 - 2 * t);
const tiny = (v) => Math.max(0.0001, v);
const shade = (hex, k) => `#${new THREE.Color(hex).multiplyScalar(k).getHexString()}`;
const tint = (hex, k) => `#${new THREE.Color(hex).lerp(new THREE.Color('#fff6e6'), k).getHexString()}`;

let CLAY = null, GLOW = null;
/** One matte material that reads colour from the vertices, so a whole assembly is a single draw call. */
const clay = () => CLAY || (CLAY = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.74, metalness: 0 }));
/** Self-lit material for instanced bulbs and windows; brightness comes from the instance colour. */
const glow = () => GLOW || (GLOW = new THREE.MeshBasicMaterial({ color: 0xffffff }));
/** Bright toy gold (the kit's metal goes dark without strong reflections). */
const gold = () => mat('#ffc94d', { rough: 0.3, metal: 0.45, emissive: '#b86a08', emissiveIntensity: 0.3 });

/** Bake one flat colour into a copy of a geometry (turned by ry, then moved to x, y, z) so it can be fused with others. */
function paint(geo, color, x = 0, y = 0, z = 0, ry = 0) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (ry) g.rotateY(ry);
  if (x || y || z) g.translate(x, y, z);
  const n = g.attributes.position.count, arr = new Float32Array(n * 3);
  _c.set(color);
  for (let i = 0; i < n; i++) { arr[i * 3] = _c.r; arr[i * 3 + 1] = _c.g; arr[i * 3 + 2] = _c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}
/** Fuse painted geometries into one mesh. */
function fuse(parts, material) {
  const m = new THREE.Mesh(mergeGeometries(parts, false), material || clay());
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
const place = (o, x = 0, y = 0, z = 0, ry = 0) => { o.position.set(x, y, z); o.rotation.y = ry; return o; };

// geometry makers: everything sits on y = 0
const gBox = (w, h, d, r = 0.06, s = 2) => new THREE.RoundedBoxGeometry(w, h, d, s, Math.max(0.001, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001))).translate(0, h / 2, 0);
const gBlock = (w, h, d) => new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0);
const gCyl = (rt, rb, h, s = 20) => new THREE.CylinderGeometry(rt, rb, h, s).translate(0, h / 2, 0);
const gBall = (r, s = 12) => new THREE.SphereGeometry(r, s, Math.max(6, Math.round(s * 0.7)));
const gLathe = (pts, s = 28) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), s);

/** A slab with round plan corners (w × d, height h). */
function gSlab(w, d, h, r = 0.6, bevel = 0.07) {
  const W = w - bevel * 2, D = d - bevel * 2, R = Math.max(0.02, r - bevel), x = -W / 2, y = -D / 2;
  const s = new THREE.Shape();
  s.moveTo(x + R, y); s.lineTo(x + W - R, y); s.absarc(x + W - R, y + R, R, -Math.PI / 2, 0, false);
  s.lineTo(x + W, y + D - R); s.absarc(x + W - R, y + D - R, R, 0, Math.PI / 2, false);
  s.lineTo(x + R, y + D); s.absarc(x + R, y + D - R, R, Math.PI / 2, Math.PI, false);
  s.lineTo(x, y + R); s.absarc(x + R, y + R, R, Math.PI, Math.PI * 1.5, false);
  const geo = new THREE.ExtrudeGeometry(s, { depth: h - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6 });
  return geo.rotateX(-Math.PI / 2).translate(0, bevel, 0);
}
/** A round-topped niche / doorway, w × h, standing on y = 0 and facing +z (t thick). */
function gArch(w, h, t = 0.07) {
  const r = w / 2, s = new THREE.Shape();
  s.moveTo(-r, 0); s.lineTo(r, 0); s.lineTo(r, h - r); s.absarc(0, h - r, r, 0, Math.PI, false); s.lineTo(-r, 0);
  return new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: 5 });
}
/** A pointed barrel vault (the gopuram's sala roof): long axis on x, gables facing ±x, sitting on y = 0. */
function gVault(len, w, h, bevel = 0.04) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0); s.quadraticCurveTo(-w * 0.64, h * 0.66, 0, h); s.quadraticCurveTo(w * 0.64, h * 0.66, w / 2, 0); s.lineTo(-w / 2, 0);
  const geo = new THREE.ExtrudeGeometry(s, { depth: len - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 10 });
  return geo.translate(0, 0, -(len - bevel * 2) / 2).rotateY(Math.PI / 2);
}
/** A low round hill layer with a soft shoulder. */
function gMound(R, h, s = 0.3) {
  const pts = [[R, 0]];
  for (let i = 0; i <= 6; i++) { const a = (i / 6) * Math.PI / 2; pts.push([R - s + Math.cos(a) * s, h - s + Math.sin(a) * s]); }
  pts.push([0, h]);
  return gLathe(pts, 48);
}
/** A chunky leaf blade growing along +z: arches up (lift), then droops, folded along its rib. */
function gBlade(len, width, droop, fold, lift) {
  const geo = new THREE.BoxGeometry(width, 0.06, len, 2, 1, 7).translate(0, 0, len / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i), t = clamp(z / len);
    const wide = t < 0.4 ? 0.4 + 0.6 * Math.sin((t / 0.4) * Math.PI / 2) : 0.14 + 0.86 * Math.cos(((t - 0.4) / 0.6) * Math.PI / 2);
    const x = p.getX(i) * wide;
    p.setXYZ(i, x, p.getY(i) + (lift * t - droop * t * t) * len + Math.abs(x) * fold, z * (1 - 0.1 * t * droop));
  }
  geo.computeVertexNormals();
  return geo;
}
/** A bent, banded palm trunk (already painted). */
function gTrunk(h, lean) {
  const geo = new THREE.CylinderGeometry(0.11, 0.21, h, 10, 9).translate(0, h / 2, 0).toNonIndexed();
  const p = geo.attributes.position, n = p.count, col = new Float32Array(n * 3);
  const c1 = new THREE.Color('#c07d43'), c2 = new THREE.Color('#9c5f30');
  for (let i = 0; i < n; i += 3) {
    const yc = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
    const band = Math.floor((yc / h) * 9 - 0.001) % 2 ? c1 : c2;
    for (let k = 0; k < 3; k++) {
      const j = i + k, y = p.getY(j) / h;
      col[j * 3] = band.r; col[j * 3 + 1] = band.g; col[j * 3 + 2] = band.b;
      p.setX(j, p.getX(j) + lean * y * y);
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}
/** A whole coconut palm as one geometry: trunk, eight arching fronds, a tuft, three coconuts. */
function palmGeo(h, lean, spin = 0) {
  const parts = [gTrunk(h, lean)];
  for (let i = 0; i < 8; i++) {
    const long = i % 2 === 0;
    parts.push(paint(gBlade(long ? 2.15 : 1.75, 0.62, long ? 0.62 : 0.82, 0.28, long ? 0.42 : 0.3), long ? '#2fa866' : '#4cc474', lean, h - 0.06, 0, spin + (i / 8) * TAU));
  }
  for (let i = 0; i < 3; i++) parts.push(paint(gBlade(1.15, 0.44, 0.25, 0.3, 1.0), '#6fdc98', lean, h - 0.06, 0, spin + 0.5 + (i / 3) * TAU));
  for (let i = 0; i < 3; i++) { const an = spin + (i / 3) * TAU + 0.4; parts.push(paint(gBall(0.18, 10), '#a5622f', lean + Math.cos(an) * 0.2, h - 0.22, Math.sin(an) * 0.2)); }
  return mergeGeometries(parts, false);
}
/** A banana plant as one geometry: broad leaves, and a hand of bananas with its maroon bud hanging on the +x side. */
function bananaGeo(h) {
  const parts = [paint(gCyl(0.13, 0.22, h * 0.6, 12), '#a4d967')];
  for (let i = 0; i < 6; i++) {
    parts.push(paint(gBlade(h * (0.6 + (i % 3) * 0.07), h * 0.32, 0.5 + (i % 2) * 0.28, 0.22, 0.95 - (i % 2) * 0.28), i % 2 ? '#49b95e' : '#6fd177', 0, h * 0.56, 0, (i / 6) * TAU + 0.9));
  }
  parts.push(paint(gCyl(0.035, 0.035, 0.5, 6).rotateZ(-1.9), '#7fbf4d', 0.08, h * 0.56, 0));
  for (let i = 0; i < 6; i++) parts.push(paint(gBall(0.105, 8).scale(1, 1.35, 1), i % 2 ? '#ffd84d' : C.turmeric, 0.34 + (i % 2) * 0.13, h * 0.5 - Math.floor(i / 2) * 0.15, (i % 3 - 1) * 0.1));
  parts.push(paint(gBall(0.1, 8).scale(1, 1.5, 1), C.maroon, 0.42, h * 0.5 - 0.5, 0));
  return mergeGeometries(parts, false);
}

/** A flat decal lying on the floor, from a plan shape (shape y = −z). */
const gDecal = (shape, segs = 8) => new THREE.ShapeGeometry(shape, segs).rotateX(-Math.PI / 2);
/** A rounded rectangle on the floor, w along x and d along z. */
function gPad(w, d, r) {
  const x = -w / 2, y = -d / 2, s = new THREE.Shape();
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x + w, y + d - r); s.absarc(x + w - r, y + d - r, r, 0, Math.PI / 2, false);
  s.lineTo(x + r, y + d); s.absarc(x + r, y + d - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x, y + r); s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
  return gDecal(s, 5);
}
const gDot = (r, s = 12) => new THREE.CircleGeometry(r, s).rotateX(-Math.PI / 2);
const gRing = (r0, r1, s = 40) => new THREE.RingGeometry(r0, r1, s).rotateX(-Math.PI / 2);
/** The outline of an ellipse on the floor (a loop of a muggu), long axis on x. */
function gLoop(rx, rz, t, segs = 9) {
  const s = new THREE.Shape(); s.absellipse(0, 0, rx, rz, 0, TAU, false, 0);
  const hole = new THREE.Path(); hole.absellipse(0, 0, rx - t, rz - t, 0, TAU, true, 0);
  s.holes.push(hole);
  return gDecal(s, segs);
}

/** A Kondapalli-toy bullock cart, facing +x: { cart, wheels, heads } (wheels turn about the axle, heads nod at the neck). */
function bullockCart() {
  const WOOD = '#b06f3c', HIDE = '#fff6e6', AX = -0.15, AY = 0.42;
  const body = [
    paint(gBox(1.25, 0.1, 0.72, 0.04, 1), C.turmeric, AX, 0.42, 0),
    ...[-0.36, 0.36].map((z) => paint(gBox(1.25, 0.17, 0.07, 0.03, 1), C.coral, AX, 0.48, z)),
    paint(new THREE.CylinderGeometry(0.4, 0.4, 0.98, 14, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).scale(1, 1.15, 0.86), C.pink, AX - 0.02, 0.6, 0),
    ...[-0.34, 0, 0.34].map((x) => paint(new THREE.CylinderGeometry(0.415, 0.415, 0.1, 14, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).scale(1, 1.15, 0.86), C.cream, AX - 0.02 + x, 0.6, 0)),
    paint(gBox(1.15, 0.07, 0.08, 0.03, 1), WOOD, 1.0, 0.46, 0),
    paint(gBox(0.09, 0.08, 0.92, 0.03, 1), WOOD, 1.58, 0.84, 0),
    // the driver
    paint(gCyl(0.05, 0.17, 0.34, 10), C.teal, 0.42, 0.5, 0), paint(gBall(0.11, 8), '#c98a5e', 0.42, 0.93, 0), paint(gBall(0.1, 8).scale(1, 0.7, 1), C.cream, 0.42, 1.01, 0),
  ];
  const heads = [];
  [-0.3, 0.3].forEach((z) => {
    // a stocky white bullock under a broad coral blanket with a turmeric trim, on four stout legs
    body.push(paint(gBall(1, 10).scale(0.5, 0.27, 0.21), HIDE, 1.2, 0.6, z), paint(gBall(0.13, 8), HIDE, 1.47, 0.86, z));
    body.push(paint(gBall(1, 10).scale(0.3, 0.285, 0.225), C.coral, 1.14, 0.61, z), paint(gBall(1, 8).scale(0.07, 0.29, 0.23), C.turmeric, 1.14, 0.61, z));
    [[0.9, -0.1], [0.9, 0.1], [1.5, -0.1], [1.5, 0.1]].forEach(([x, dz]) => body.push(paint(gCyl(0.06, 0.07, 0.44, 6), '#f3d2a4', x, 0, z + dz)));
    heads.push(paint(gBall(1, 8).scale(0.18, 0.16, 0.14), HIDE, 0.2, -0.08, z), paint(gBall(0.065, 6), '#3a1c30', 0.36, -0.13, z));
    [-1, 1].forEach((sg) => heads.push(paint(gCyl(0.02, 0.055, 0.2, 6).rotateX(sg * 0.6), C.turmeric, 0.14, 0.04, z + sg * 0.07)));
  });
  const wheels = [];
  [-0.45, 0.45].forEach((z) => {
    wheels.push(paint(new THREE.CylinderGeometry(0.42, 0.42, 0.09, 20).rotateX(Math.PI / 2), C.rani, 0, 0, z), paint(gBall(0.11, 8), C.turmeric, 0, 0, z + Math.sign(z) * 0.03));
    for (let k = 0; k < 4; k++) wheels.push(paint(new THREE.CylinderGeometry(0.065, 0.065, 0.1, 8).rotateX(Math.PI / 2), C.turmeric, Math.cos(k * Math.PI / 2 + 0.6) * 0.27, Math.sin(k * Math.PI / 2 + 0.6) * 0.27, z));
  });
  const bodyM = fuse(body), wheelsM = fuse(wheels), headsM = fuse(heads);
  wheelsM.position.set(AX, AY, 0); headsM.position.set(1.68, 0.78, 0);
  const cart = new THREE.Group();
  cart.add(bodyM, wheelsM, headsM);
  return { cart, wheels: wheelsM, heads: headsM };
}

/**
 * Many copies of one shape with staged entrances, in one draw call.
 * items: { p: [x, y, z], s: number | [sx, sy, sz], ry, kind: 'pop' | 'rise' | 'drop', at, dur, from, color }
 * userData.play(a) poses them; item.dy (extra lift) may be driven later and applied with play(a, true).
 */
function crowd(geo, material, items, shadow = true) {
  const im = new THREE.InstancedMesh(geo, material, items.length);
  im.castShadow = shadow; im.receiveShadow = shadow; im.frustumCulled = false;
  items.forEach((it, i) => {
    it.s = Array.isArray(it.s) ? it.s : [it.s ?? 1, it.s ?? 1, it.s ?? 1];
    it.q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, it.ry ?? 0, 0));
    it.dy = 0;
    if (it.color) im.setColorAt(i, _c.set(it.color));
  });
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  let last = -1;
  im.userData.items = items;
  im.userData.play = (a, force) => {
    if (a === last && !force) return;
    last = a;
    for (let i = 0; i < items.length; i++) {
      const it = items[i], t = clamp((a - it.at) / (it.dur ?? 0.08));
      let sx = it.s[0], sy = it.s[1], sz = it.s[2], y = it.p[1] + it.dy;
      if (t <= 0) { sx = sy = sz = 0.0001; }
      else if (t < 1) {
        if (it.kind === 'rise') { const w = Math.min(1, t * 4); sx *= w; sz *= w; sy *= easeOutBack(t, 1.5); }
        else if (it.kind === 'drop') { const w = Math.min(1, t * 5); sx *= w; sy *= w; sz *= w; y += (1 - easeOutBounce(t)) * (it.from ?? 3); }
        else { const k = easeOutBack(t, 2.2); sx *= k; sy *= k; sz *= k; }
      }
      _m.compose(_p.set(it.p[0], y, it.p[2]), it.q, _s.set(sx, sy, sz));
      im.setMatrixAt(i, _m);
    }
    im.instanceMatrix.needsUpdate = true;
  };
  im.userData.play(0);
  return im;
}

/**
 * A set of self-lit shapes (bulbs, window panes) in one draw call. pts: { x, y, z, ry, sx, sy, at, key }
 * Unlit they are dim amber glass with a slow pulse of light climbing through them; onOf(pt) (0..1) switches each one on,
 * and punchOf(pt) is the extra scale of the moment it snaps on.
 */
function glowSet(geo, pts, off, on, power) {
  const im = new THREE.InstancedMesh(geo, glow(), pts.length);
  im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false;
  const cOff = new THREE.Color(off), cOn = new THREE.Color(on).multiplyScalar(power);
  pts.forEach((pt, i) => { pt.q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, pt.ry ?? 0, 0)); im.setColorAt(i, cOff); });
  im.userData.update = (a, time, onOf, punchOf) => {
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i], lit = onOf(pt);
      const wave = Math.pow(Math.max(0, Math.sin(time * 1.7 - pt.key * 0.75)), 8) * (1 - lit);
      const k = tiny(easeOutBack(seg(a, pt.at, 0.05), 2.6)) * (1 + wave * 0.4) * punchOf(pt);
      _m.compose(_p.set(pt.x, pt.y, pt.z), pt.q, _s.set(k * (pt.sx ?? 1), k * (pt.sy ?? 1), k));
      im.setMatrixAt(i, _m);
      _c.copy(cOff).multiplyScalar(1 + wave * 0.42).lerp(cOn, lit);
      if (lit > 0) _c.multiplyScalar(1 + lit * 0.09 * Math.sin(time * 5 + i * 2.1));
      im.setColorAt(i, _c);
    }
    im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true;
  };
  return im;
}

/* ------------------------------------------------------------------ framing
   The diorama is tall (a 12-unit tower at the back, the barrage off the front corner) and the page's copy shares the frame with it.
   While the copy is up, the island takes the room the copy leaves: beside it on wide screens, below it on phones. Once the copy has
   lifted away (hold 0.3 → 0.6) the island glides to the middle of the frame, above the place line the page brings in there. All of it is worked out from
   the size of the frame on every call, so it follows a resize or a rotation. */
const SQ2 = Math.SQRT2, SQ6 = Math.sqrt(6);
const BOX = { l: -9.3, r: 11.1, t: 13.05, b: -9.85 };          // the diorama on screen (x right, y up), in world units from the island centre
const BW = BOX.r - BOX.l, BH = BOX.t - BOX.b, BCX = (BOX.l + BOX.r) / 2, BCY = (BOX.t + BOX.b) / 2;
// the empty top-left corner of that box (above the palm, left of the tower) where copy may tuck in, and the barrage's bank-side end (with the
// camera's slow swing at its widest), both measured from the box's top-left corner; and how far along the box its river-side end stands
const NOTCH = [7.0, 5.6], NEAR = [18.1, 19.4], FAR = 10.5;
const OFFSET = [1.82, 3.0, -0.02];
const SUN = [14 / 26, 11 / 26], SHADE = [3.2, -0.6];           // slope of the world's sun, and where on the ground its shadow frustum should stay centred
const VIEW = { size: 27, minWidth: 46 };
/** A number the world reads afresh every frame (the camera's zoom follows the frame and the scroll). */
const live = (k) => ({ [Symbol.toPrimitive]: () => VIEW[k] });

/** Where the hero copy sits (css/sections/hero.css): a column on the left whose right edge is x, or (top) stacked above with its bottom edge at y. */
function copyZone(w, h) {
  const gutter = clamp(0.05 * w, 20, 80);
  if (h <= 520 && w > h) return { top: false, short: true, rail: 12, x: gutter + 4.61 * Math.min(0.074 * w, 0.17 * h), y: 0 };
  if (w < 900) {
    const fs = Math.min(0.162 * w, 105.6, 0.125 * h);
    return { top: true, short: false, rail: 10, x: gutter + Math.max(4.61 * fs, Math.min(w - 2 * gutter, 400)), y: 226 + 0.085 * h + 0.02 * (w - 390) + 1.8 * fs };
  }
  return { top: false, short: false, rail: Math.max(54, 0.042 * w), x: gutter + 4.61 * Math.min(clamp(0.086 * w, 54.4, 152), 0.19 * h), y: 0 };
}
/** The "Follow the river" line that arrives along the bottom once the copy has gone (same stylesheet, .hero__place):
    its top edge, the top of its big title, and the half-width of the Telugu tag that sits above the title. */
function placeZone(w, h) {
  const short = h <= 520 && w > h;
  const tag = short ? 19.2 : clamp(0.034 * w, 24, 38.4), title = short ? 30.4 : clamp(0.064 * w, 36.8, 72);
  const gap = short ? 4.8 : clamp(0.012 * h, 6.4, 12), foot = short ? 14.4 : clamp(0.065 * h, 25.6, 72);
  const text = short ? 0 : 2.7 * Math.min(24, 15.6 + 0.0065 * w) + gap;
  const top = h - foot - text - 0.95 * title - gap - 1.87 * tag;
  return { top, title: top + 1.87 * tag + gap, tag: 2.97 * tag };
}
/** The round "save the date" sticker in the bottom right corner (same stylesheet): [centre x, centre y, radius], or null where it is hidden. */
function stickerZone(w, h) {
  if (h <= 520 && w > h) return null;
  if (w < 900) { const d = clamp(0.22 * w, 80, 104); return [w - 16 - d / 2, h - 72 - d / 2, d / 2]; }
  const d = clamp(0.105 * w, 104, 152);
  return [w - clamp(0.045 * w, 20, 72) - d / 2, h - clamp(0.06 * h, 24, 64) - d / 2, d / 2];
}
const _pan = [0, 0, 0];
function pan(h, f) {
  if (!f || !f.width || !f.height) { _pan[0] = _pan[1] = _pan[2] = 0; return _pan; }
  const w = f.width, ht = f.height, z = copyZone(w, ht);
  const x0 = 8, x1 = w - z.rail, yNav = 76, y1 = ht - (z.top ? Math.max(48, 0.07 * ht) : 18);

  // --- at rest: p = pixels per world unit, (left, top) = the corner of the diorama's box, (lmin, tmin) = how far it may still slide up and left
  let p0, left, top, lmin, tmin;
  const beside = Math.min((x1 - z.x - 34) / BW, (y1 - yNav) / BH, ht / (z.top ? 26 : 29.4));                                             // right of the copy
  const below = z.top ? Math.min((x1 - x0) / BW, (y1 - z.y - 20) / BH) : -1;                                                            // under the copy
  const st = stickerZone(w, ht);
  const tucked = z.top ? Math.min((x1 - z.x - 22) / (BW - NOTCH[0]), (y1 - z.y - 14) / (BH - NOTCH[1]), (x1 - x0) / BW, (y1 - yNav) / BH,
    st ? (st[1] - st[2] - 18 - z.y - 14) / (NEAR[1] - NOTCH[1]) : 99) : -1;                                                               // the copy's corner in the box's empty corner, the barrage above the sticker
  if (beside >= below && beside >= tucked) {
    p0 = Math.max(4, beside); lmin = z.x + 28; tmin = 72;
    left = lerp(z.x + 34, x1 - BW * p0, z.short ? 0.45 : z.top ? 0.5 : 0.3); top = lerp(yNav, y1 - BH * p0, z.top ? 0.55 : 0.32);
  } else if (tucked > below) {
    p0 = tucked; lmin = Math.max(x0, z.x + 22 - NOTCH[0] * p0); tmin = Math.max(yNav, z.y + 14 - NOTCH[1] * p0);
    left = lerp(lmin, x1 - BW * p0, 0.5); top = lerp(tmin, y1 - BH * p0, 0.5);
  } else {
    p0 = Math.max(below, w / 38);                              // never a miniature: on a very squat screen the barrage runs off the bottom instead
    lmin = 12; left = lerp(x0, x1 - BW * p0, 0.2); top = tmin = z.y + 20 + Math.max(0, y1 - z.y - 20 - BH * p0) * 0.45;
  }
  // keep the barrage's bank-side end (the corner of the diorama nearest the sticker) clear of the sticker
  if (st) {
    const gap = () => Math.hypot(left + NEAR[0] * p0 - st[0], top + NEAR[1] * p0 - st[1]) - st[2] - 12;
    const need = -gap();
    if (need > 0) { left -= Math.min(need * 0.8, Math.max(0, left - lmin)); top -= Math.min(need * 0.8, Math.max(0, top - tmin)); }   // slide up and left as far as the copy allows…
    for (let i = 0; i < 12 && gap() < 0; i++) p0 *= 0.98;                                                                           // …then give up a little size
  }

  // --- on stage, once the copy has lifted away: the island takes the middle of the frame, above the place line that arrives
  // along the bottom. On phones that is a push-in to the full width. On wide screens the line is tall, so the island stands a
  // little smaller with its tower just under the nav, its base level with the Telugu tag and the barrage to the right of it.
  const pl = placeZone(w, ht);
  const yt = z.top ? 84 : 74, yb = z.top ? pl.top - 10 : pl.title - 6;
  const room = Math.max(4, Math.min((x1 - x0 - 4) / BW, (yb - yt) / BH));
  const p1 = Math.min(z.top ? Math.max(p0 * 1.3, room * 0.7) : p0 * 1.14, room);
  const cx0 = left + BW * p0 / 2, cy0 = top + BH * p0 / 2;
  const cx1 = z.top ? w / 2 : Math.min(cx0, Math.max(cx0 - w / 6, w / 2 + pl.tag + 52 + (BW / 2 - FAR) * p1));
  const cy1 = lerp(yt + BH * p1 / 2, yb - BH * p1 / 2, z.top ? 0.45 : 0.2);
  const e = f.reduced ? 0 : smooth(clamp((h - 0.3) / 0.3)) * 0.94 + 0.06 * h;
  const p = p0 * Math.pow(p1 / p0, e), cx = lerp(cx0, cx1, e), cy = lerp(cy0, cy1, e);

  // --- the camera target that puts the box there. The world shows the target at this stop's subject point (data-subject="right",
  // data-subject-mobile="bottom": NDC 0.45 / −0.04 on landscape, 0 / −0.34 on portrait); in screen space (right = (1,0,−1)/√2,
  // up = (−1,2,−1)/√6) it is free to slide along the view axis, which is used to keep the sun's shadows on the island.
  const tx = f.portrait ? 0 : 0.45, ty = f.portrait ? -0.34 : -0.04;
  const ux = BCX + (w / 2 * (1 + tx) - cx) / p, uy = BCY - (ht / 2 * (1 - ty) - cy) / p;
  const X = ux / SQ2 - uy / SQ6, Y = 2 * uy / SQ6, Z = -ux / SQ2 - uy / SQ6;
  const vx = 1 + SUN[0], vz = 1 - SUN[1];
  const lam = ((SHADE[0] - X - SUN[0] * Y) * vx + (SHADE[1] - Z + SUN[1] * Y) * vz) / (vx * vx + vz * vz);
  _pan[0] = X + lam - OFFSET[0]; _pan[1] = Y + lam - OFFSET[1]; _pan[2] = Z + lam - OFFSET[2];
  VIEW.minWidth = w / p;                                       // the width rule sets the zoom exactly…
  VIEW.size = Math.min(27, 0.97 * (ht / p) / 1.09);            // …and the height rule stays just inside it
  return _pan;
}

/* ------------------------------------------------------------------ timing */
const DELAY = 0.62, BUILD = 3.2;                               // the opener's colour panels need about 0.6 s to clear the island: only then does it start to build
// the one flame: it is there from the very first frame, high over the place where the lotus will open, so the opener's flame can hand over
// to it; it comes down riding the slab, and settles into the flower once that has opened
const PX = 4.5, PZ = 0.2, LAMP_S = 1.6, LAMP_Y = 0.94, HOVER = 0.22, FLAME0 = 0.8, FALL = 9;

export default {
  id: 'hero',
  theme: { top: '#20124f', bottom: '#7b35b9', glow: '#ff7aa8', ground: '#9a66e8', shadow: '#150838', gridAlpha: 0.07, bloom: 0.2 },
  focus: { size: live('size'), minWidth: live('minWidth'), offset: OFFSET },
  overlay: { petals: 0.22, dust: 0, colors: ['#ff9f1c', '#ff5fa2', '#fff6e6'], light: 1.2 },
  pan,
  /** World-space base and tip of the lamp flame at the first frame (for the opener's flame-to-lotus match cut). */
  flame: { base: [PX, FALL + LAMP_Y + HOVER + 0.4 * LAMP_S, PZ], tip: [PX, FALL + LAMP_Y + HOVER + (0.4 + 0.4 * FLAME0) * LAMP_S, PZ] },

  build({ quality } = {}) {
    const g = new THREE.Group();
    const ch = new Choreo();
    const crowds = [];
    const addCrowd = (parent, c) => { crowds.push(c); parent.add(c); return c; };

    const HX = -3.0, HZ = -3.95;                       // the hill
    const TX = HX - 0.3, TZ = HZ - 0.4;                // the gopuram, and the line of the steps and the path below it
    const DX = 0.75, DZ = 2.3;                         // the dais
    const MX = 6.35, MZ = 3.25;                          // the muggu in the front corner
    const CARTX = 4.81, CARTZ = -5.61, CART_S = 1.35, CART_RY = -Math.PI * 0.75;

    /* ---------------------------------------------------------------- the ground: a slab that slaps down with its design painted on, and a ghat stepping into the Krishna */
    const SZ = -1.8, FY = 0.6;                         // the slab's centre line and the height of the plaza floor
    const floor = [];
    const lay = (geo, color, x, z, ry = 0, lift = 0.006) => floor.push(paint(geo, color, x, FY + lift, z - SZ, ry));
    // a lilac path from the ghat, through the garland gate, to the steps; a spur to the dais; a painted threshold where they meet
    lay(gPad(1.5, 3.7, 0.3), C.lilac, TX, 2.3);
    lay(gPad(1.9, 0.9, 0.3), C.lilac, -1.75, DZ);
    lay(gDot(1.12, 32), C.lilac, TX, DZ);
    lay(gRing(0.74, 0.84, 32), C.cream, TX, DZ, 0, 0.012);
    for (let k = 0; k < 8; k++) lay(gDot(0.075, 8), C.turmeric, TX + Math.cos((k + 0.5) / 8 * TAU) * 0.98, DZ + Math.sin((k + 0.5) / 8 * TAU) * 0.98, 0, 0.012);
    lay(gDot(0.2, 12), C.pink, TX, DZ, 0, 0.012);
    [0.82, 3.78].forEach((zz) => lay(gDot(0.1, 8), C.cream, TX, zz, 0, 0.012));
    // a muggu in the front corner: a ring, eight loops, dots between
    lay(gRing(0.78, 0.88, 36), C.marigold, MX, MZ);
    for (let k = 0; k < 8; k++) {
      const an = (k / 8) * TAU;
      lay(gLoop(0.27, 0.15, 0.062), k % 2 ? C.coral : C.rani, MX + Math.cos(an) * 0.46, MZ - Math.sin(an) * 0.46, an);
      lay(gDot(0.05, 8), C.turmeric, MX + Math.cos(an + TAU / 16) * 0.66, MZ - Math.sin(an + TAU / 16) * 0.66);
    }
    // a mat for the bullock cart to draw up on
    lay(gPad(4.4, 2.2, 0.55), C.turmeric, CARTX - 0.61, CARTZ + 0.61, CART_RY);
    lay(gPad(4.18, 1.98, 0.45), C.teal, CARTX - 0.61, CARTZ + 0.61, CART_RY, 0.012);
    const base = fuse([paint(gSlab(15, 12.4, 0.36, 0.7), C.plinth), paint(gSlab(14.7, 12.1, 0.3, 0.6), C.cream, 0, 0.3, 0), ...floor]);
    base.position.set(0, 0, SZ);
    g.add(base);
    const ghat = fuse([paint(gBox(13.4, 0.42, 0.9, 0.08), '#ffdcae', 0, 0, 4.55), paint(gBox(13.4, 0.22, 0.8, 0.08), '#f6c088', 0, 0, 5.2)]);
    g.add(ch.slide(ghat, 0.075, { from: [0, 0, -1.7], dur: 0.1 }));

    /* ---------------------------------------------------------------- Indrakeeladri: three soft terraces that swell one on another */
    let hy = FY;
    [[4.3, 0.62, 0, 0], [3.5, 0.6, -0.15, -0.2], [2.75, 0.56, -0.3, -0.4]].forEach(([R, h, dx, dz], i) => {
      const m = new THREE.Mesh(gMound(R, h), mat(C.hill[i], { rough: 0.9 }));
      m.castShadow = true; m.receiveShadow = true;
      m.position.set(HX + dx, hy, HZ + dz); m.scale.set(1, 1, 0.9);
      g.add(ch.pop(m, 0.09 + i * 0.035, { dur: 0.13 }));
      hy += h;
    });
    const TY = hy;                                     // the gopuram stands on the top terrace

    // steps climbing the hill to the door: three short flights, one per terrace
    const flights = [[2.15, 1.82, 0.373], [2.53, 1.82, 0.187], [3.02, 1.22, 0.4], [3.4, 1.22, 0.2], [3.94, 0.6, 0.413], [4.32, 0.6, 0.207]];   // [z from the hill centre, base y, height]
    addCrowd(g, crowd(gBox(1.3, 1, 0.38, 0.05, 1), mat(C.cream), flights.map(([z, y, h], k) => ({ p: [TX, y, HZ + z], s: [1, h, 1], kind: 'rise', at: 0.2 + (5 - k) * 0.016, dur: 0.08 }))));

    /* ---------------------------------------------------------------- the gopuram: a stone storey, six candy tiers, a barrel-vault crown, gold kalasams */
    const temple = new THREE.Group();
    temple.position.set(TX, TY, TZ);
    temple.scale.setScalar(1.2);
    g.add(temple);
    const W0 = 3.1, D0 = 2.2, H0 = 1.3, T0 = 0.2;
    const bulbPts = [], panePts = [];
    const ledge = (w, d, top, level) => {            // lamp-bulbs along the two edges the camera sees
      const nf = Math.round(w / 0.55) + 1, ns = Math.round(d / 0.55);
      for (let k = 0; k < nf; k++) bulbPts.push({ x: lerp(-w / 2 + 0.08, w / 2 - 0.08, k / (nf - 1)), y: top + 0.06, z: d / 2 - 0.07, key: level, at: 0.84 + level * 0.014 + k * 0.003 });
      for (let k = 0; k < ns; k++) bulbPts.push({ x: w / 2 - 0.07, y: top + 0.06, z: lerp(d / 2 - 0.08, -d / 2 + 0.08, (k + 1) / ns), key: level, at: 0.84 + level * 0.014 + (nf + k) * 0.003 });
    };
    const storey = fuse([
      paint(gBox(W0 + 0.26, 0.26, D0 + 0.26, 0.08), C.coral),
      paint(gBox(W0, H0, D0, 0.1), C.cream),
      paint(gBox(W0 + 0.22, 0.16, D0 + 0.22, 0.07), C.turmeric, 0, H0 - 0.16, 0),
      paint(gArch(1.0, 1.1, 0.1), C.turmeric, 0, 0, D0 / 2 - 0.02),
      paint(gArch(0.74, 0.96, 0.13), C.maroon, 0, 0, D0 / 2 - 0.02),
      ...[-1.08, 1.08].map((x) => paint(gArch(0.42, 0.72, 0.07), C.sand, x, 0.3, D0 / 2 - 0.02)),
      ...[-0.5, 0.5].map((z) => paint(gArch(0.48, 0.72, 0.07).rotateY(Math.PI / 2), C.sand, W0 / 2 - 0.02, 0.3, z)),
    ]);
    temple.add(ch.drop(storey, T0, { from: 5, dur: 0.13 }));
    panePts.push({ x: 0, y: 0.02, z: D0 / 2 + 0.115, sx: 0.58, sy: 0.84, key: 0, at: 0.84 });
    ledge(W0 + 0.22, D0 + 0.22, H0, 0);

    const tw = [2.84, 2.56, 2.28, 2.02, 1.78, 1.56], td = [1.98, 1.78, 1.58, 1.4, 1.24, 1.1], th = [0.8, 0.76, 0.72, 0.68, 0.64, 0.6];
    const odd = (v) => 2 * Math.round((v - 1) / 2) + 1;
    let y = H0;
    tw.forEach((w, i) => {
      const d = td[i], h = th[i], col = C.tiers[i], deep = shade(col, 0.55), nh = h - 0.34;
      const parts = [paint(gBox(w, h, d, 0.09), col), paint(gBox(w + 0.2, 0.13, d + 0.2, 0.06, 1), tint(col, 0.5), 0, h - 0.13, 0)];
      const nf = odd((w - 0.3) / 0.42), pf = (w - 0.3) / nf;
      for (let k = 0; k < nf; k++) {
        const x = (k - (nf - 1) / 2) * pf, mid = k === (nf - 1) / 2;
        parts.push(paint(gArch(mid ? pf * 0.74 : pf * 0.56, mid ? nh + 0.07 : nh, 0.06), mid ? C.maroon : deep, x, 0.1, d / 2 - 0.02));
      }
      const ns = odd((d - 0.3) / 0.42), ps = Math.min(0.5, (d - 0.3) / ns);
      for (let k = 0; k < ns; k++) {
        const z = (k - (ns - 1) / 2) * ps, mid = k === (ns - 1) / 2;
        parts.push(paint(gArch(mid ? ps * 0.74 : ps * 0.56, mid ? nh + 0.07 : nh, 0.06).rotateY(Math.PI / 2), mid ? C.maroon : deep, w / 2 - 0.02, 0.1, z));
      }
      const tier = fuse(parts);
      tier.position.y = y;
      temple.add(ch.drop(tier, T0 + 0.05 + i * 0.042, { from: 4, dur: 0.13 }));
      // a warm pane in the middle window of both faces, lit on the scroll beat
      panePts.push({ x: 0, y: y + 0.13, z: d / 2 + 0.045, sx: pf * 0.5, sy: nh, key: i + 1, at: 0.85 + i * 0.014 });
      panePts.push({ x: w / 2 + 0.045, y: y + 0.13, z: 0, ry: Math.PI / 2, sx: ps * 0.5, sy: nh, key: i + 1, at: 0.855 + i * 0.014 });
      y += h;
      ledge(w + 0.2, d + 0.2, y, i + 1);
    });

    // the crown: a barrel vault with horseshoe gables, a row of kalasams along the ridge, a saffron pennant
    const crown = new THREE.Group();
    crown.position.y = y;
    const VL = 1.56, VW = 0.98, VH = 0.84, VY = 0.2;
    crown.add(fuse([
      paint(gBox(1.66, 0.2, 1.12, 0.06), C.cream),
      paint(gVault(VL, VW, VH), C.rani, 0, VY, 0),
      ...[-1, 1].map((sg) => paint(gVault(0.1, VW * 1.1, VH * 1.07, 0), C.cream, sg * (VL / 2 - 0.03), VY, 0)),
      ...[-1, 1].map((sg) => paint(gVault(0.05, VW * 0.66, VH * 0.66, 0), C.turmeric, sg * (VL / 2 + 0.012), VY + 0.06, 0)),
      ...[-1, 1].map((sg) => paint(gVault(0.05, VW * 0.34, VH * 0.4, 0), C.maroon, sg * (VL / 2 + 0.024), VY + 0.06, 0)),
      paint(gBox(VL + 0.06, 0.09, 0.2, 0.04), C.cream, 0, VY + VH - 0.07, 0),
    ]));
    const kal = gLathe([[0.1, 0], [0.16, 0.07], [0.13, 0.16], [0.06, 0.21], [0.09, 0.26], [0.035, 0.38], [0, 0.46]], 12);
    addCrowd(crown, crowd(kal, gold(), [-0.62, -0.31, 0, 0.31, 0.62].map((x, k) => ({ p: [x, VY + VH, 0], s: x === 0 ? 1.25 : 1, at: T0 + 0.39 + Math.abs(k - 2) * 0.016, dur: 0.06 }))));
    temple.add(ch.drop(crown, T0 + 0.05 + 6 * 0.042, { from: 4, dur: 0.14 }));
    const flag = new THREE.Group();
    const mast = new THREE.Mesh(gCyl(0.03, 0.03, 0.95, 8), gold());
    const pennantShape = new THREE.Shape(); pennantShape.moveTo(0, 0); pennantShape.lineTo(0.8, -0.2); pennantShape.lineTo(0, -0.42); pennantShape.lineTo(0, 0);
    const pennant = new THREE.Mesh(new THREE.ExtrudeGeometry(pennantShape, { depth: 0.035, bevelEnabled: false }).translate(0.02, 0.95, -0.017), mat(C.marigold, { rough: 0.6 }));
    pennant.castShadow = true;
    flag.add(mast, pennant);
    flag.position.set(0, y + VY + VH + 0.5, 0);
    temple.add(ch.pop(flag, T0 + 0.46, { dur: 0.08 }));

    // unlit, the bulbs are amber glass beads and the windows dark; the scroll beat switches them on storey by storey
    const bulbs = glowSet(new THREE.SphereGeometry(0.075, 6, 4), bulbPts, '#c4852a', C.bulb, 1.42);
    const panes = glowSet(gArch(1, 1, 0.02), panePts, '#b4621f', C.amber, 1.5);
    temple.add(bulbs, panes);
    const doorLight = new THREE.PointLight('#ff9a3c', 0, 4, 1.6);
    doorLight.position.set(0, 0.8, D0 / 2 + 0.9);
    temple.add(doorLight);

    /* ---------------------------------------------------------------- the lotus pond, and the one flame */
    const pond = new THREE.Group();
    const rim = new THREE.Mesh(gLathe([[2.6, 0], [2.6, 0.16], [2.54, 0.25], [2.42, 0.29], [2.3, 0.25], [2.24, 0.16], [2.24, 0.05]], 56), mat(C.teal, { rough: 0.7 }));
    rim.castShadow = true; rim.receiveShadow = true;
    const water = new THREE.Mesh(new THREE.CircleGeometry(2.26, 56).rotateX(-Math.PI / 2), mat(C.water, { rough: 0.4 }));
    water.position.y = 0.13; water.receiveShadow = true;
    const ripples = [0, 1].map(() => { const r = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 48).rotateX(-Math.PI / 2), mat(C.ripple, { rough: 0.5 })); r.receiveShadow = true; return r; });
    // a ring of light that runs out across the water when the flame settles into the lotus
    const ping = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48).rotateX(-Math.PI / 2), tk.glowMat('#ffd98a', 1.25));
    ping.position.y = 0.16;
    pond.add(rim, water, ...ripples, ping);
    place(pond, PX, FY, PZ);
    g.add(ch.pop(pond, 0.44, { dur: 0.14 }));
    const padGeo = new THREE.CircleGeometry(1, 18, 0.35, TAU - 0.7).rotateX(-Math.PI / 2);
    addCrowd(g, crowd(padGeo, mat(C.pad, { rough: 0.8 }), [[1.78, 0.3, 0.42, 0.5], [1.3, 1.45, 0.3, 2.0], [-1.72, 0.7, 0.4, 4.0], [-1.2, -1.5, 0.3, 1.1], [0.55, -1.86, 0.34, 3.0], [-0.5, 1.85, 0.3, 5.2]].map(([x, z, s, ry], k) => ({ p: [PX + x, 0.745, PZ + z], s, ry, at: 0.52 + k * 0.02, dur: 0.07 })), false));

    const lotus = new THREE.Group();
    place(lotus, PX, 0.74, PZ);
    g.add(lotus);
    const petalGeo = new THREE.SphereGeometry(0.5, 10, 5).scale(0.56, 0.16, 1).translate(0, 0, 0.5);
    { const p = petalGeo.attributes.position;
      for (let i = 0; i < p.count; i++) { const t = clamp(p.getZ(i)), x = p.getX(i) * (1 - 0.62 * smooth(clamp((t - 0.5) / 0.5))); p.setXYZ(i, x, p.getY(i) + x * x * 1.1 + t * t * 0.2, p.getZ(i)); }
      petalGeo.computeVertexNormals(); }
    const ringsDef = [{ n: 9, s: 1.34, tilt: 0.16, col: '#ff5fa2', r0: 0.3 }, { n: 8, s: 1.08, tilt: 0.6, col: '#ff8fbd', r0: 0.24 }, { n: 6, s: 0.82, tilt: 1.02, col: '#ffcadb', r0: 0.16 }];
    const petalList = [];
    ringsDef.forEach((r, ri) => { for (let i = 0; i < r.n; i++) petalList.push({ ang: (i / r.n) * TAU + ri * 0.35, ri, r }); });
    const petals = new THREE.InstancedMesh(petalGeo, mat('#ffffff', { rough: 0.62 }), petalList.length);
    petals.castShadow = true; petals.receiveShadow = true; petals.frustumCulled = false;
    petalList.forEach((pt, i) => petals.setColorAt(i, _c.set(pt.r.col)));
    petals.instanceColor.needsUpdate = true;
    const leaf = new THREE.Mesh(new THREE.CircleGeometry(0.95, 24).rotateX(-Math.PI / 2), mat('#27995c', { rough: 0.8 }));
    leaf.position.y = 0.012; leaf.receiveShadow = true;
    const pod = new THREE.Mesh(gCyl(0.3, 0.36, 0.2, 18), mat(C.turmeric, { rough: 0.6 }));
    pod.castShadow = true;
    lotus.add(leaf, petals, pod);
    // the lamp is not part of anything's entrance: it is simply there, burning, before the ground arrives (see FALL)
    const lampRig = new THREE.Group();
    const lamp = tk.lamp(LAMP_S);
    lampRig.add(lamp);
    place(lampRig, PX, FALL + LAMP_Y + HOVER, PZ);
    g.add(lampRig);
    const flame = lamp.userData.flame;
    const lampLight = new THREE.PointLight('#ffb347', 0, 10, 1.7);
    lampLight.position.set(PX, 2.6, PZ);
    g.add(lampLight);

    /* ---------------------------------------------------------------- the couple on a painted dais */
    const dais = fuse([
      paint(gCyl(1.66, 1.72, 0.14, 44), C.grape),
      paint(new THREE.RingGeometry(1.24, 1.34, 44).rotateX(-Math.PI / 2), C.cream, 0, 0.146, 0),
      ...Array.from({ length: 12 }, (_, k) => paint(gCyl(0.075, 0.075, 0.03, 10), C.turmeric, Math.cos((k / 12) * TAU) * 1.5, 0.125, Math.sin((k / 12) * TAU) * 1.5)),
    ]);
    g.add(ch.pop(place(dais, DX, FY, DZ), 0.54, { dur: 0.12 }));
    const groom = place(tk.person({ kind: 'groom', h: 2.3 }), DX - 0.45, 0.74, DZ + 0.45, Math.PI / 4 + 0.28);
    const bride = place(tk.person({ kind: 'bride', h: 2.2 }), DX + 0.45, 0.74, DZ - 0.45, Math.PI / 4 - 0.28);
    g.add(ch.drop(groom, 0.62, { from: 3.2, dur: 0.14 }), ch.drop(bride, 0.665, { from: 3.2, dur: 0.14 }));
    const rain = tk.shower({ count: quality ? quality.count(40, 24) : 36, size: [2.4, 3, 2.4], colors: [C.marigold, C.turmeric, C.pink], shape: 'petal', scale: 1.8, seed: 21 });
    rain.position.set(DX, 0.8, DZ);
    g.add(rain);

    /* ---------------------------------------------------------------- bushes and boulders (instanced blobs), each flowering bush with its blossom a beat behind it */
    const G1 = '#2a9d63', G2 = '#3db877', G3 = '#66d594';
    const blobs = [
      // on the hill terraces
      [0.35, 1.2, -2.15, 0.5, G3], [-0.2, 1.2, -1.3, 0.34, G2], [-6.5, 1.2, -2.05, 0.46, G3], [-0.1, 1.8, -4.05, 0.42, G1], [-5.9, 1.8, -2.45, 0.38, G1], [-1.05, 1.8, -2.05, 0.3, G3],
      [0.85, 1.2, -4.15, 0.28, C.sand], [-5.3, 1.2, -1.05, 0.26, C.sand],
      // on the plaza
      [7.0, FY, -3.75, 0.46, G2], [6.2, FY, -3.1, 0.3, G3], [2.2, FY, -2.4, 0.4, G2], [-4.4, FY, 3.85, 0.32, G2], [6.95, FY, -1.3, 0.38, G3], [-6.95, FY, 0.9, 0.42, G2], [-6.6, FY, 1.65, 0.28, G3],
      [1.75, FY, -2.75, 0.24, C.sand], [-7.0, FY, 2.4, 0.24, C.sand], [6.75, FY, -0.55, 0.22, C.sand],
    ].map(([x, yy, z, s, color], k) => ({ p: [x, yy, z], s: [s, s * 0.82, s], color, at: 0.3 + (k % 9) * 0.03, dur: 0.08 }));
    // blossom on a few of the bushes, on the side the camera sees
    [0, 2, 8, 11, 13, 10, 12].forEach((bi, n) => {
      const b = blobs[bi], bs = b.s[0];
      [[0.5, 0.7, 0.5], [0.86, 0.45, 0.2], [0.15, 0.5, 0.85]].forEach(([dx, dy, dz], k) => blobs.push({ p: [b.p[0] + dx * bs, b.p[1] + (0.451 + dy * 0.82) * bs - 0.04, b.p[2] + dz * bs], s: 0.085, color: (n + k) % 2 ? C.turmeric : C.pink, at: b.at + 0.03 + k * 0.012, dur: 0.07 }));
    });
    addCrowd(g, crowd(gBall(1, 9).translate(0, 0.55, 0), mat('#ffffff', { rough: 0.9 }), blobs));

    /* ---------------------------------------------------------------- palms spring up; a banana plant stands at the foot of the left palm, its fruit toward the camera */
    const plants = [
      [palmGeo(5.2, 0.7, 0.2), 6.6, -5.3, 0.4, 0.4], [palmGeo(4.0, -0.5, 1.1), 3.0, -7.0, 2.2, 0.44], [palmGeo(4.4, 0.55, 0.7), -6.6, 3.4, 2.6, 0.48], [bananaGeo(2.3), -5.35, 3.4, -Math.PI / 4, 0.5],
    ].map(([geo, x, z, ry, t]) => { const m = new THREE.Mesh(geo, clay()); m.castShadow = true; m.receiveShadow = true; g.add(ch.rise(place(m, x, FY, z, ry), t, { dur: 0.15 })); return m; });

    // a kalasham on the muggu: a brass pot, mango leaves, a coconut, a ring of marigold
    const kalash = fuse([
      paint(gLathe([[0, 0], [0.2, 0], [0.34, 0.14], [0.36, 0.3], [0.26, 0.46], [0.17, 0.52], [0.22, 0.6], [0, 0.6]], 16), C.brass),
      paint(new THREE.TorusGeometry(0.2, 0.055, 6, 14).rotateX(Math.PI / 2), C.marigold, 0, 0.53, 0),
      ...Array.from({ length: 5 }, (_, k) => paint(gBlade(0.52, 0.2, 0.5, 0.2, 0.95), k % 2 ? '#2fa866' : '#4cc474', 0, 0.58, 0, (k / 5) * TAU + 0.3)),
      paint(gBall(0.19, 10).scale(1, 1.15, 1), '#a5622f', 0, 0.78, 0),
    ]);
    g.add(ch.pop(place(kalash, MX, FY, MZ), 0.6, { dur: 0.1 }));

    /* ---------------------------------------------------------------- a marigold toranam unrolls between two tall posts, an arch over the path to the steps */
    const GZ = 1.6, GA = [TX - 1.5, FY + 3.42, GZ], GB = [TX + 1.5, FY + 3.42, GZ], SAG = 0.55;
    const postGeo = mergeGeometries([paint(gCyl(0.08, 0.1, 3.4, 10), C.turmeric), paint(gCyl(0.22, 0.26, 0.14, 14), C.rani), paint(gCyl(0.12, 0.12, 0.08, 10), C.rani, 0, 1.7, 0), paint(gBall(0.17, 10), C.rani, 0, 3.5, 0)], false);
    addCrowd(g, crowd(postGeo, clay(), [GA, GB].map(([x, , z], k) => ({ p: [x, FY, z], kind: 'rise', at: 0.7 + k * 0.025, dur: 0.09 }))));
    const beads = [];
    for (let i = 0; i < 15; i++) { const t = i / 14, w = Math.sin(Math.PI * t); beads.push({ x: lerp(GA[0], GB[0], t), y: GA[1] - w * SAG, z: GA[2], w, s: 1, order: i, c: i % 4 === 2 ? C.pink : i % 2 ? C.turmeric : C.marigold }); }
    for (let k = 0; k < 3; k++) [GA, GB].forEach(([x, yy, z]) => beads.push({ x, y: yy - 0.27 * (k + 1), z: z + 0.02, w: 0.12 * (k + 1), s: k === 2 ? 1.25 : 0.9, order: 15 + k, c: k === 2 ? C.pink : k % 2 ? C.marigold : C.turmeric }));
    for (let k = 0; k < 2; k++) beads.push({ x: TX, y: GA[1] - SAG - 0.27 * (k + 1), z: GA[2], w: 1 + 0.2 * (k + 1), s: k === 1 ? 1.45 : 0.9, order: 16 + k, c: k === 1 ? C.marigold : C.cream });
    const garland = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.15, 1), mat('#ffffff', { rough: 0.85 }), beads.length);
    garland.castShadow = true; garland.frustumCulled = false;
    beads.forEach((b, i) => garland.setColorAt(i, _c.set(b.c)));
    garland.instanceColor.needsUpdate = true;
    g.add(garland);

    /* ---------------------------------------------------------------- the Prakasam Barrage: nine identical gates between pale piers, a hoist over each, a road along the top, built bank to bank */
    const NBAY = 9, PITCH = 0.6, PIER = 0.18, SPANZ = NBAY * PITCH, ABUT = 1.35, BLEN = SPANZ + PIER + ABUT * 2;
    const barrage = new THREE.Group();
    barrage.position.set(12.8, 0, 6.3);
    g.add(barrage);
    const B0 = 0.64, BSPAN = 0.16, bo = (z) => (z + BLEN / 2) / BLEN;      // build order: 0 at the island bank → 1 at the far bank
    const piersZ = Array.from({ length: NBAY + 1 }, (_, k) => -SPANZ / 2 + k * PITCH), gatesZ = Array.from({ length: NBAY }, (_, k) => -SPANZ / 2 + (k + 0.5) * PITCH);
    const endsZ = [-(SPANZ + PIER + ABUT) / 2, (SPANZ + PIER + ABUT) / 2];
    // a pier with its cutwater band, and the slim tower the gate climbs
    const pierGeo = mergeGeometries([paint(gBox(1.2, 1.2, PIER, 0.05, 1), C.pier), paint(gBlock(1.26, 0.2, PIER + 0.05), '#f0cf9f'), paint(gBlock(0.17, 0.92, PIER), C.pier, 0.515, 1.19, 0)], false);
    addCrowd(barrage, crowd(pierGeo, clay(), piersZ.map((z) => ({ p: [0, 0, z], kind: 'rise', at: B0 + bo(z) * BSPAN, dur: 0.07 }))));
    // the two bridge-heads: a block with an arched niche, a parapet and a pair of lamp standards
    const abutGeo = mergeGeometries([
      paint(gBox(1.2, 1.2, ABUT, 0.07, 1), C.pier), paint(gBlock(1.27, 0.22, ABUT + 0.06), C.coral),
      paint(gArch(0.56, 0.74, 0.06).rotateY(Math.PI / 2), C.sand, 0.6 - 0.025, 0.3, 0),
      paint(gBlock(0.2, 0.3, ABUT), C.pier, 0.5, 1.34, 0),
      ...[-0.42, 0.42].map((z) => paint(gCyl(0.045, 0.055, 0.72, 8), C.brass, 0.5, 1.62, z)),
    ], false);
    addCrowd(barrage, crowd(abutGeo, clay(), endsZ.map((z) => ({ p: [0, 0, z], kind: 'rise', at: B0 + bo(z) * BSPAN - 0.01, dur: 0.08 }))));
    // the gates
    const gateGeo = mergeGeometries([paint(gBlock(0.1, 0.86, PITCH - PIER + 0.03), C.gate), paint(gBlock(0.13, 0.1, PITCH - PIER + 0.03), '#c9fff4', 0, 0.74, 0)], false);
    const gateItems = gatesZ.map((z) => ({ p: [0.47, 0.05, z], kind: 'drop', from: 2.2, at: B0 + 0.06 + bo(z) * BSPAN, dur: 0.09 }));
    const gates = addCrowd(barrage, crowd(gateGeo, clay(), gateItems));
    // the hoist over every gate: a lintel from tower to tower and the winch on it
    const hoistGeo = mergeGeometries([paint(gBlock(0.25, 0.14, PITCH - PIER + 0.04), C.coral), paint(gBlock(0.21, 0.17, 0.24), C.turmeric, 0, 0.13, 0)], false);
    addCrowd(barrage, crowd(hoistGeo, clay(), gatesZ.map((z) => ({ p: [0.515, 1.97, z], kind: 'drop', from: 1.4, at: B0 + 0.1 + bo(z) * BSPAN, dur: 0.08 }))));
    // the road: runs out from the island bank behind the rising piers
    const deckParts = [paint(gBox(0.94, 0.16, BLEN, 0.05, 1), C.grape, -0.13, 1.2, BLEN / 2), paint(gBox(0.12, 0.24, BLEN, 0.04, 1), C.coral, -0.54, 1.33, BLEN / 2)];
    for (let k = 0; k < 13; k++) deckParts.push(paint(gBlock(0.08, 0.02, 0.3), C.cream, -0.1, 1.352, (k + 0.5) * (BLEN / 13)));
    const deck = fuse(deckParts);
    deck.position.z = -BLEN / 2;
    barrage.add(deck);
    // lamps: one on every winch and on each standard, lit one after another on the scroll beat
    const lampPts = [
      ...gatesZ.map((z) => ({ x: 0.515, y: 2.36, z })),
      ...endsZ.flatMap((z) => [-0.42, 0.42].map((dz) => ({ x: 0.5, y: 2.42, z: z + dz }))),
    ].sort((p, q) => p.z - q.z).map((pt, k) => ({ ...pt, key: k, at: 0.9 + k * 0.007 }));
    const lamps = glowSet(new THREE.SphereGeometry(0.105, 8, 6), lampPts, '#c4852a', C.bulb, 2.0);
    barrage.add(lamps);
    // white water under the gates once they lift: a sill of foam at each gate and three streaks running off downstream
    const NSTREAK = 3, NFOAM = NBAY * (1 + NSTREAK);
    const foam = new THREE.InstancedMesh(gBlock(1, 0.05, 1), mat('#f4fdff', { rough: 0.5 }), NFOAM);
    foam.castShadow = false; foam.receiveShadow = false; foam.frustumCulled = false;
    barrage.add(foam);
    const lifts = new Float32Array(NBAY);

    /* ---------------------------------------------------------------- white birds wheeling in the open sky to the right of the tower (two wings each) */
    const NB = 4, BIRD = [3.25, 9.0, -6.25];
    const wingGeo = new THREE.BoxGeometry(0.84, 0.05, 0.38, 3, 1, 1).translate(0.42, 0, 0);
    { const p = wingGeo.attributes.position; for (let i = 0; i < p.count; i++) { const t = p.getX(i) / 0.84; p.setZ(i, p.getZ(i) * (1 - 0.78 * t) - 0.1 * t); } wingGeo.computeVertexNormals(); }
    const birdGeo = mergeGeometries([
      paint(new THREE.SphereGeometry(0.13, 8, 6).scale(0.9, 0.8, 2.3), '#ffffff'),
      paint(new THREE.ConeGeometry(0.06, 0.2, 6).rotateX(Math.PI / 2), C.coral, 0, 0, 0.36),
      paint(new THREE.BoxGeometry(0.2, 0.04, 0.24).translate(0, 0.02, -0.36), '#ffffff'),
    ], false);
    const wings = new THREE.InstancedMesh(wingGeo, mat('#ffffff', { rough: 0.6 }), NB * 2);
    const bodies = new THREE.InstancedMesh(birdGeo, clay(), NB);
    wings.frustumCulled = false; bodies.frustumCulled = false;
    g.add(wings, bodies);

    /* ---------------------------------------------------------------- a Kondapalli bullock cart rolls in between the palms and draws up on its mat */
    const { cart, wheels, heads } = bullockCart();
    cart.scale.setScalar(CART_S);
    g.add(ch.slide(place(cart, CARTX, FY, CARTZ, CART_RY), 0.54, { from: [2.2, 0, -2.2], dur: 0.2 }));

    /* ---------------------------------------------------------------- motion */
    let H = 0, lastA = -1, lastH = -1;
    // scroll beats, all pure functions of the pinned playhead H: the temple lights storey by storey (0.30 → 0.55),
    // the barrage lamp by lamp (0.55 → 0.72), then the gates lift in a ripple from bank to bank (0.72 → 0.92)
    const snap = (x) => (x <= 0 || x >= 1 ? 1 : 1 + 0.6 * (1 - x) * Math.min(1, x * 5));
    const templeOn = (pt) => smooth(clamp((H - 0.3 - pt.key * 0.032) / 0.04));
    const templeSnap = (pt) => snap((H - 0.3 - pt.key * 0.032) / 0.055);
    const barrageOn = (pt) => smooth(clamp((H - 0.55 - pt.key * 0.011) / 0.03));
    const barrageSnap = (pt) => snap((H - 0.55 - pt.key * 0.011) / 0.045);

    return {
      group: g,
      update({ d, time, frame }) {
        const still = !!(frame && frame.reduced);
        // the island keeps its own clock: it starts once the opener has cleared (the world's `a` starts too soon for that)
        const a = still ? 1 : clamp((time - DELAY) / BUILD);
        // reduced motion gets one composed still: everything lit, the gates down
        H = still ? 0.715 : clamp(d / 0.88);
        ch.play(a);

        // --- the slab slaps down: a fast fall, one heavy squash, no bounce
        const tb = seg(a, 0, 0.085);
        let drop = FALL;
        if (tb <= 0) base.scale.setScalar(0.0001);
        else {
          const fall = Math.min(1, tb / 0.5), land = clamp((tb - 0.5) / 0.5), sq = Math.sin(land * Math.PI) * (1 - land) * 1.6, grow = Math.min(1, tb * 8);
          drop = (1 - fall * fall) * FALL;
          base.position.y = drop;
          base.scale.set(grow * (1 + sq * 0.035), grow * (1 - sq * 0.45), grow * (1 + sq * 0.035));
        }

        // --- everything instanced makes its staged entrance
        for (let i = 0; i < crowds.length; i++) if (crowds[i] !== gates) crowds[i].userData.play(a);

        // --- the barrage's road runs out across the river behind the rising piers
        const dk = seg(a, B0 + 0.02, BSPAN + 0.02), dw = tiny(Math.min(1, dk * 10));
        deck.scale.set(dw, dw, tiny(dk));

        // --- scroll beats
        bulbs.userData.update(a, time, templeOn, templeSnap);
        panes.userData.update(a, time, templeOn, templeSnap);
        lamps.userData.update(a, time, barrageOn, barrageSnap);
        doorLight.intensity = seg(a, 0.84, 0.1) * (0.5 + 1.7 * smooth(clamp((H - 0.3) / 0.06)));
        if (H !== lastH || a !== lastA) {
          lastH = H; lastA = a;
          for (let k = 0; k < NBAY; k++) { const x = clamp((H - 0.72 - k * 0.017) / 0.065); lifts[k] = x <= 0 ? 0 : x >= 1 ? 1 : easeOutBack(x, 1.5); gateItems[k].dy = lifts[k] * 0.92; }
          gates.userData.play(a, true);
        }
        for (let k = 0; k < NBAY; k++) {
          const open = clamp(lifts[k]), zz = gatesZ[k];
          _m.makeScale(tiny(0.16 * open), tiny(open), tiny((PITCH - PIER) * open)).setPosition(0.56, 0.05, zz);
          foam.setMatrixAt(k * (1 + NSTREAK), _m);
          for (let j = 0; j < NSTREAK; j++) {
            const ph = (time * 0.8 + j / NSTREAK + k * 0.37) % 1, sw = open * Math.sin(ph * Math.PI);
            _m.makeScale(tiny(sw * (0.3 + 0.55 * ph)), tiny(sw), tiny(sw * 0.17)).setPosition(0.78 + ph * 2.3, 0.05, zz + (j - 1) * 0.12);
            foam.setMatrixAt(k * (1 + NSTREAK) + 1 + j, _m);
          }
        }
        foam.instanceMatrix.needsUpdate = true;

        // --- the lotus spins open, petal ring by petal ring, then breathes
        const bloom = seg(a, 0.5, 0.2), born = easeOutBack(seg(a, 0.5, 0.06), 1.6), breath = Math.sin(time * 1.3);
        for (let i = 0; i < petalList.length; i++) {
          const pt = petalList[i], open = easeOutBack(clamp((bloom - pt.ri * 0.18) / 0.64), 1.3);
          const tilt = lerp(1.5, pt.r.tilt, open) + Math.sin(time * 1.3 + pt.ri * 0.9) * 0.085;
          const k = tiny(born * pt.r.s * (1 + breath * 0.03));
          _q.setFromEuler(_e.set(-tilt, pt.ang, 0, 'YXZ'));
          _m.compose(_p.set(Math.sin(pt.ang) * pt.r.r0, 0.1, Math.cos(pt.ang) * pt.r.r0), _q, _s.set(k, k, k));
          petals.setMatrixAt(i, _m);
        }
        petals.instanceMatrix.needsUpdate = true;
        lotus.rotation.y = (1 - easeOutCubic(bloom)) * -2.6 + time * 0.1;
        leaf.scale.setScalar(tiny(born)); pod.scale.setScalar(tiny(born));

        // --- the flame was here first. It rides the slab down, hovers until the lotus has opened under it, settles into the flower and grows; it never shrinks.
        const settle = easeOutBounce(seg(a, 0.62, 0.1)), grown = FLAME0 + (1 - FLAME0) * easeOutCubic(seg(a, 0.68, 0.12));
        lampRig.position.y = LAMP_Y + drop + (1 - settle) * (HOVER + Math.sin(time * 2.1) * 0.05);
        flame.scale.set(grown * (1 + Math.sin(time * 9) * 0.07), grown * (1 + Math.sin(time * 12 + 1) * 0.12), grown);
        lampLight.intensity = 4.5 + 7 * easeOutCubic(seg(a, 0.68, 0.12)) + Math.sin(time * 9) * 0.7;
        const pg = seg(a, 0.7, 0.16), pr = lerp(0.6, 2.5, easeOutCubic(pg));
        ping.scale.set(pg > 0 ? pr : 0.0001, 1, pg > 0 ? pr : 0.0001);

        // --- petals rain on the couple as they land, then thin out (a few keep falling for good)
        rain.userData.update(time, seg(a, 0.67, 0.14) * (1 - 0.8 * smooth(clamp((time - DELAY - 4.2) / 2.5))), 1.5);

        // --- ripples leave the lotus and sink at the rim
        for (let i = 0; i < 2; i++) {
          const ph = (time * 0.22 + i * 0.5) % 1, r = lerp(1.45, 2.2, ph);
          ripples[i].scale.set(r, 1, r);
          ripples[i].position.y = 0.118 + Math.sin(ph * Math.PI) * 0.03;
        }

        // --- the toranam unrolls bead by bead, then sways
        for (let i = 0; i < beads.length; i++) {
          const b = beads[i], k = tiny(easeOutBack(seg(a, 0.76 + b.order * 0.0085, 0.05), 2.4) * b.s);
          const sw = Math.sin(time * 1.6 + b.x * 1.4) * 0.11 * b.w;
          _m.makeScale(k, k, k).setPosition(b.x + sw * 0.3, b.y + Math.abs(sw) * 0.12, b.z + sw);
          garland.setMatrixAt(i, _m);
        }
        garland.instanceMatrix.needsUpdate = true;

        // --- living things, on one slow beat: a gust through the fronds, the couple, the pennant, the bullocks, the birds
        if (a >= 1) {
          const gust = 0.55 + 0.45 * Math.sin(time * 0.37);
          for (let i = 0; i < plants.length; i++) { plants[i].rotation.z = Math.sin(time * 1.05 + i * 0.8) * 0.075 * gust; plants[i].rotation.x = Math.cos(time * 0.8 + i * 0.6) * 0.045 * gust; }
          const beat = time * 1.7;
          groom.rotation.y = Math.PI / 4 + 0.28 + Math.sin(beat * 0.5) * 0.1; bride.rotation.y = Math.PI / 4 - 0.28 + Math.sin(beat * 0.5 + 0.9) * 0.13;
          groom.position.y = 0.74 + Math.pow(Math.abs(Math.sin(beat)), 1.5) * 0.085; bride.position.y = 0.74 + Math.pow(Math.abs(Math.sin(beat - 0.5)), 1.5) * 0.1;
        }
        pennant.rotation.y = -0.5 + Math.sin(time * 4.2) * 0.22 + Math.sin(time * 1.3) * 0.25;
        heads.rotation.z = Math.sin(time * 1.5) * 0.2 - 0.06;
        wheels.rotation.z = Math.hypot(cart.position.x - CARTX, cart.position.z - CARTZ) / (0.42 * CART_S);
        const fly = tiny(easeOutCubic(seg(a, 0.88, 0.12)));
        for (let i = 0; i < NB; i++) {
          const an = time * 0.34 + i * (TAU / NB) + Math.sin(i * 2.3) * 0.5, R = (2.3 + (i % 2) * 0.8) * (0.35 + 0.65 * fly);
          const bx = BIRD[0] + Math.cos(an) * R, by = BIRD[1] + (i - 1.5) * 0.45 + Math.sin(time * 0.8 + i * 2) * 0.35, bz = BIRD[2] + Math.sin(an) * R;
          const flap = 0.28 + Math.sin(time * 7 + i * 1.7) * 0.55;
          _m.compose(_p.set(bx, by, bz), _q.setFromEuler(_e.set(0, -an, 0, 'YXZ')), _s.set(fly, fly, fly));
          bodies.setMatrixAt(i, _m);
          for (let w = 0; w < 2; w++) {
            _q.setFromEuler(_e.set(0, -an + w * Math.PI, flap, 'YXZ'));
            _m.compose(_p.set(bx, by + 0.03, bz), _q, _s.set(fly, fly, fly));
            wings.setMatrixAt(i * 2 + w, _m);
          }
        }
        wings.instanceMatrix.needsUpdate = true; bodies.instanceMatrix.needsUpdate = true;
      },
    };
  },
};
