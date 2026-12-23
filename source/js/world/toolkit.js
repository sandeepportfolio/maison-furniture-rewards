// The isometric toy-box toolkit: soft "clay" primitives, 3D lettering, figurines, lamps, flowers,
// and the pop-in choreography that assembles every island like a motion-graphics piece.
// Everything is origin-at-the-bottom so objects sit on the floor at y = 0.
import * as THREE from '../lib/three.js';
import { RoundedBoxGeometry, mergeGeometries } from '../lib/three.js';
import { GLYPHS, GLYPH_META } from './glyphs.js';
import { rng, TAU, clamp, lerp } from '../lib/util.js';

/* ------------------------------------------------------------------ palette */
export const PAL = {
  indigo: '#1b1140', night: '#120a2e', violet: '#6c3bd6', grape: '#3a1c7a', lilac: '#b79cff',
  cream: '#fff6e6', paper: '#fdf3df', sand: '#f1d9a6', white: '#ffffff',
  pink: '#ff5fa2', rani: '#e0356a', blush: '#ffc2d4',
  coral: '#ff5a36', kumkum: '#d1203f', maroon: '#7a1230',
  marigold: '#ff9f1c', turmeric: '#ffc531', lemon: '#ffe27a',
  gold: '#f5c04e', brass: '#d99a2b',
  teal: '#12b5a6', peacock: '#0b7a86', deepTeal: '#0f3d3e', mint: '#8fe3cf',
  leaf: '#2fa866', banana: '#63c35f', moss: '#1f7a4a',
  sky: '#7cc4ff', river: '#2f8fe0', deepRiver: '#1c5fb8',
  wood: '#9a6238', bark: '#6b4226', stone: '#d9cdb8', skin: '#c98a5e', hair: '#1c1020',
};

/* ------------------------------------------------------------------ materials (cached: few materials = few shader programs) */
const mats = new Map();
/** Matte clay material. opts: { rough=0.72, metal=0, emissive, emissiveIntensity, flat } */
export function mat(color, opts = {}) {
  const key = `${color}|${opts.rough ?? 0.72}|${opts.metal ?? 0}|${opts.emissive ?? ''}|${opts.emissiveIntensity ?? 0}|${opts.flat ? 1 : 0}|${opts.side ?? 0}`;
  if (!mats.has(key)) {
    mats.set(key, new THREE.MeshStandardMaterial({
      color: new THREE.Color(color), roughness: opts.rough ?? 0.72, metalness: opts.metal ?? 0,
      emissive: new THREE.Color(opts.emissive ?? '#000000'), emissiveIntensity: opts.emissiveIntensity ?? (opts.emissive ? 1 : 0),
      flatShading: !!opts.flat, side: opts.side ?? THREE.FrontSide,
    }));
  }
  return mats.get(key);
}
/** Shiny metal (brass, gold). */
export const metal = (color = PAL.brass) => mat(color, { rough: 0.32, metal: 0.85 });
/** Self-lit colour that blooms (lamps, bulbs, flames). power > 1 glows. */
export function glowMat(color, power = 2.2) {
  const key = `glow|${color}|${power}`;
  if (!mats.has(key)) mats.set(key, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), toneMapped: true }));
  return mats.get(key);
}

/* ------------------------------------------------------------------ primitives */
// Curved surfaces use fewer segments on phones. The world sets this once, before any island is built.
let DETAIL = 1;
export function setDetail(d) { DETAIL = d; }
const seg = (n, min = 6) => Math.max(min, Math.round(n * DETAIL));
const geos = new Map();
const cached = (key, make) => { if (!geos.has(key)) geos.set(key, make()); return geos.get(key); };
function mesh(geometry, material, shadow = true) {
  const m = new THREE.Mesh(geometry, typeof material === 'string' ? mat(material) : material);
  m.castShadow = shadow; m.receiveShadow = shadow;
  return m;
}
/** Rounded box sitting on the floor. r = corner radius (clay look). */
export function box(w, h, d, color, r = 0.1) {
  const rr = Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001);
  const g = cached(`box|${w}|${h}|${d}|${rr}|${DETAIL}`, () => new RoundedBoxGeometry(w, h, d, DETAIL < 0.8 ? 2 : 3, Math.max(0.001, rr)).translate(0, h / 2, 0));
  return mesh(g, color);
}
/** Cylinder / cone frustum sitting on the floor. */
export function cyl(rTop, rBottom, h, color, segs = 28) {
  const n = seg(segs, 8);
  const g = cached(`cyl|${rTop}|${rBottom}|${h}|${n}`, () => new THREE.CylinderGeometry(rTop, rBottom, h, n).translate(0, h / 2, 0));
  return mesh(g, color);
}
export const cone = (r, h, color, segs = 28) => cyl(0.0001, r, h, color, segs);
/** Sphere centred on its own centre (lift it yourself). */
export function ball(r, color, segs = 20) {
  const n = seg(segs, 8);
  const g = cached(`ball|${r}|${n}`, () => new THREE.SphereGeometry(r, n, Math.max(6, Math.round(n * 0.7))));
  return mesh(g, color);
}
/** Capsule standing on the floor. */
export function capsule(r, h, color) {
  const g = cached(`cap|${r}|${h}|${DETAIL}`, () => new THREE.CapsuleGeometry(r, Math.max(0.001, h - 2 * r), seg(6, 3), seg(18, 8)).translate(0, h / 2, 0));
  return mesh(g, color);
}
/** Ring lying flat (R = ring radius, r = tube radius). */
export function torus(R, r, color, segs = 40) {
  const n = seg(segs, 12);
  const g = cached(`tor|${R}|${r}|${n}`, () => new THREE.TorusGeometry(R, r, seg(10, 5), n).rotateX(Math.PI / 2));
  return mesh(g, color);
}
/** Lathe-turned profile: pts = [[radius, y], ...] from bottom to top. */
export function lathe(pts, color, segs = 28) { return mesh(latheGeo(pts, segs), color); }
function latheGeo(pts, segs) {
  const g = new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), seg(segs, 10));
  g.computeVertexNormals();
  return g;
}
/** Flat disc on the floor (rugs, pads, pools). */
export function disc(r, color, y = 0.01, segs = 40) {
  const n = seg(segs, 12);
  const g = cached(`disc|${r}|${n}`, () => new THREE.CircleGeometry(r, n).rotateX(-Math.PI / 2));
  const m = mesh(g, color); m.position.y = y; m.castShadow = false;
  return m;
}
/** Group helper. */
export function group(...children) { const g = new THREE.Group(); children.flat().forEach((c) => c && g.add(c)); return g; }
/** Position / rotate / scale in one call; returns the object. */
export function at(obj, x = 0, y = 0, z = 0, ry = 0, s = 1) {
  obj.position.set(x, y, z); obj.rotation.y = ry;
  if (Array.isArray(s)) obj.scale.set(s[0], s[1], s[2]); else obj.scale.setScalar(s);
  return obj;
}

/* ------------------------------------------------------------------ 3D lettering (digits, S, &, T in the page's display face) */
const glyphGeo = new Map();
const glyphOutline = new Map();
const OUTLINE_CMD = /([MLHVQZ])([^MLHVQZ]*)/g, OUTLINE_NUM = /-?\d*\.?\d+/g;
/**
 * Outline of one glyph as THREE.Shapes (holes resolved), parsed once per character.
 * The outlines only use absolute M L H V Q Z, so they are read straight into a ShapePath: the same curves and the same
 * toShapes() that SVGLoader ends in, without building and walking an SVG document for every glyph.
 */
function glyphShapes(ch) {
  let hit = glyphOutline.get(ch);
  if (hit !== undefined) return hit;
  const g = GLYPHS[ch];
  hit = null;
  if (g) {
    const sp = new THREE.ShapePath();
    let x = 0, y = 0, x0 = 0, y0 = 0;
    OUTLINE_CMD.lastIndex = 0;
    for (let m; (m = OUTLINE_CMD.exec(g.d));) {
      const c = m[1], n = (m[2].match(OUTLINE_NUM) || []).map(Number);
      if (c === 'M') for (let j = 0; j < n.length; j += 2) { x = n[j]; y = n[j + 1]; if (j === 0) { sp.moveTo(x, y); x0 = x; y0 = y; } else sp.lineTo(x, y); }
      else if (c === 'L') for (let j = 0; j < n.length; j += 2) { x = n[j]; y = n[j + 1]; sp.lineTo(x, y); }
      else if (c === 'H') for (let j = 0; j < n.length; j++) { x = n[j]; sp.lineTo(x, y); }
      else if (c === 'V') for (let j = 0; j < n.length; j++) { y = n[j]; sp.lineTo(x, y); }
      else if (c === 'Q') for (let j = 0; j < n.length; j += 4) { x = n[j + 2]; y = n[j + 3]; sp.quadraticCurveTo(n[j], n[j + 1], x, y); }
      else if (sp.currentPath) { sp.currentPath.autoClose = true; if (sp.currentPath.curves.length > 0) { x = x0; y = y0; sp.currentPath.currentPoint.set(x, y); } }
    }
    hit = { shapes: sp.toShapes(), adv: g.adv };
  }
  glyphOutline.set(ch, hit);
  return hit;
}
/**
 * Chunky extruded text standing upright on the floor, facing +z, centred on x.
 * text3d('14', { size: 5, depth: 1.4, color: PAL.cream, side: PAL.pink })  — `size` is the cap height in world units.
 * Returns a Group with one child per character (so characters can pop in one by one): group.userData.chars.
 */
export function text3d(str, opts = {}) {
  str = window.__content?.label(str, true) ?? str;   // admin override (docs/ADMIN.md); same number of glyphs
  const size = opts.size ?? 4, depth = opts.depth ?? size * 0.28;
  const k = size / GLYPH_META.capHeight;
  const face = typeof opts.color === 'object' ? opts.color : mat(opts.color ?? PAL.cream, { rough: 0.6 });
  const side = opts.side ? (typeof opts.side === 'object' ? opts.side : mat(opts.side, { rough: 0.6 })) : face;
  const g = new THREE.Group();
  const chars = [];
  let x = 0;
  const tracking = (opts.tracking ?? -0.02) * GLYPH_META.unitsPerEm;
  for (const ch of str) {
    if (ch === ' ') { x += 260; continue; }
    const key = `${ch}|${depth / k}`;
    if (!glyphGeo.has(key)) {
      const gs = glyphShapes(ch);
      if (!gs) continue;
      const bevel = Math.min(18, (depth / k) * 0.12);
      const geo = new THREE.ExtrudeGeometry(gs.shapes, { depth: depth / k - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 10 });
      geo.translate(0, 0, bevel);
      geo.computeBoundingBox();
      glyphGeo.set(key, { geo, adv: gs.adv });
    }
    const { geo, adv } = glyphGeo.get(key);
    const m = new THREE.Mesh(geo, [face, side]);
    m.castShadow = true; m.receiveShadow = true;
    const holder = new THREE.Group();     // holder so pops can scale each character about its own base centre
    m.position.set(-adv / 2, 0, -(depth / k) / 2);
    holder.add(m);
    holder.position.x = x + adv / 2;
    g.add(holder);
    chars.push(holder);
    x += adv + tracking;
  }
  const width = x - tracking;
  chars.forEach((c) => { c.position.x -= width / 2; });
  const scaled = new THREE.Group();
  g.scale.setScalar(k);
  scaled.add(g);
  scaled.userData.chars = chars;
  scaled.userData.width = width * k;
  return scaled;
}

/**
 * Flat lettering painted on the floor (capitals, digits, &). Lies in the XZ plane at y≈0, reading along +x with the tops of the
 * letters toward -z. Rotate the returned group about Y to aim it. One child per character: group.userData.chars.
 * textFlat('FRI 12', { size: 3, color: PAL.cream, opacity: 0.2 })
 */
const flatGeo = new Map();
export function textFlat(str, opts = {}) {
  str = window.__content?.label(str) ?? str;   // admin override (docs/ADMIN.md)
  const size = opts.size ?? 3;
  const k = size / GLYPH_META.capHeight;
  const material = new THREE.MeshBasicMaterial({ color: new THREE.Color(opts.color ?? PAL.cream), transparent: true, opacity: opts.opacity ?? 0.2, depthWrite: false, side: THREE.DoubleSide });
  const g = new THREE.Group();
  const chars = [];
  let x = 0;
  for (const ch of str) {
    if (ch === ' ') { x += 300; continue; }
    if (!flatGeo.has(ch)) {
      const gs = glyphShapes(ch);
      if (!gs) continue;
      const geo = new THREE.ShapeGeometry(gs.shapes, 8);
      geo.rotateX(-Math.PI / 2);                       // font y-up → lying on the floor, tops toward -z
      geo.translate(-gs.adv / 2, 0, GLYPH_META.capHeight / 2);
      flatGeo.set(ch, { geo, adv: gs.adv });
    }
    const { geo, adv } = flatGeo.get(ch);
    const m = new THREE.Mesh(geo, material);
    m.position.x = x + adv / 2;
    m.renderOrder = -6;
    g.add(m); chars.push(m);
    x += adv - 12;
  }
  const width = x;
  chars.forEach((c) => { c.position.x -= width / 2; c.userData.x = c.position.x * k; });
  const scaled = new THREE.Group();
  g.scale.setScalar(k);
  scaled.add(g);
  scaled.userData.chars = chars; scaled.userData.width = width * k; scaled.userData.material = material;
  return scaled;
}

/* ------------------------------------------------------------------ figurines (Kondapalli-style peg dolls) */
/**
 * A little wooden figure, about `h` units tall.
 * opts: { kind: 'bride' | 'groom' | 'woman' | 'man', body: colour, accent: colour, skin, h = 1.6 }
 * Returns a Group; group.userData.head / .body let you animate a nod or a sway.
 */
export function person(opts = {}) {
  const h = opts.h ?? 1.6;
  const kind = opts.kind ?? 'woman';
  const female = kind === 'bride' || kind === 'woman';
  const body = opts.body ?? (kind === 'bride' ? PAL.kumkum : kind === 'groom' ? PAL.cream : female ? PAL.pink : PAL.teal);
  const accent = opts.accent ?? PAL.gold;
  const skin = opts.skin ?? PAL.skin;
  const g = new THREE.Group();
  const bodyH = h * 0.62;
  const b = female
    ? lathe([[0.0, 0], [0.46 * h * 0.62, 0], [0.44 * h * 0.62, 0.06 * h], [0.24 * h * 0.62, bodyH * 0.72], [0.2 * h * 0.62, bodyH], [0, bodyH]], mat(body))
    : lathe([[0.0, 0], [0.3 * h * 0.62, 0], [0.32 * h * 0.62, 0.05 * h], [0.27 * h * 0.62, bodyH * 0.8], [0.2 * h * 0.62, bodyH], [0, bodyH]], mat(body));
  g.add(b);
  // a band of zari at the hem, and a sash / pallu stripe
  const hem = torus((female ? 0.445 : 0.31) * h * 0.62, 0.035 * h, metal(accent)); hem.position.y = 0.045 * h; g.add(hem);
  const sash = torus(0.235 * h * 0.62, 0.03 * h, mat(accent, { rough: 0.5 })); sash.position.y = bodyH * 0.74; sash.rotation.z = 0.5; g.add(sash);
  const head = ball(0.17 * h, mat(skin)); head.position.y = bodyH + 0.13 * h; g.add(head);
  if (female) {
    const hair = ball(0.178 * h, mat(PAL.hair)); hair.position.set(0, bodyH + 0.15 * h, -0.035 * h); hair.scale.set(1, 0.96, 0.96); g.add(hair);
    const bun = ball(0.085 * h, mat(PAL.hair)); bun.position.set(0, bodyH + 0.2 * h, -0.17 * h); g.add(bun);
    const flowers = torus(0.07 * h, 0.028 * h, mat(kind === 'bride' ? PAL.white : PAL.marigold)); flowers.position.set(0, bodyH + 0.2 * h, -0.19 * h); flowers.rotation.x = Math.PI / 2; g.add(flowers);
    head.position.z = 0.02 * h;
  } else {
    const hair = ball(0.176 * h, mat(PAL.hair)); hair.position.set(0, bodyH + 0.165 * h, -0.02 * h); hair.scale.set(1, 0.82, 1); g.add(hair);
    head.position.z = 0.02 * h;
  }
  if (kind === 'bride' || kind === 'groom') {
    // wedding garland
    const gar = torus(0.215 * h * 0.62 + 0.06 * h, 0.05 * h, mat(kind === 'bride' ? PAL.marigold : PAL.white)); gar.position.y = bodyH * 0.9; gar.rotation.x = 0.35; g.add(gar);
  }
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  g.userData.head = head; g.userData.body = b; g.userData.h = h;
  return g;
}

/* ------------------------------------------------------------------ lamps and light */
/** Brass lamp (deepam) with a glowing flame. The flame mesh is group.userData.flame (scale it to flicker; never to zero). */
export function lamp(s = 1) {
  const g = new THREE.Group();
  // every lamp shares one turned base (the profile never changes; `s` only scales the group)
  const base = cached(`lampbase|${DETAIL}`, () => latheGeo([[0, 0], [0.22, 0], [0.24, 0.04], [0.1, 0.1], [0.08, 0.22], [0.3, 0.32], [0.34, 0.4], [0.3, 0.42], [0.0, 0.36]], 28));
  g.add(mesh(base, metal(PAL.brass)));
  const flame = new THREE.Mesh(cached('flame', () => {
    const geo = new THREE.SphereGeometry(0.11, 14, 12); geo.scale(1, 1.9, 1);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) { const y = p.getY(i); if (y > 0) { const k = 1 - (y / 0.21) * 0.75; p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); } }
    geo.translate(0, 0.19, 0); return geo;
  }), glowMat('#ffb347', 3.2));
  flame.position.y = 0.4;
  g.add(flame);
  const core = new THREE.Mesh(cached('flamecore', () => new THREE.SphereGeometry(0.05, 10, 8).scale(1, 1.6, 1).translate(0, 0.12, 0)), glowMat('#fff3c4', 4));
  core.position.y = 0.4; g.add(core);
  g.scale.setScalar(s);
  g.traverse((o) => { if (o.isMesh && o !== flame && o !== core) { o.castShadow = true; } });
  g.userData.flame = flame;
  return g;
}
/** A tall standing lamp (deepa stambham): stem + bowl + flame. h = height. */
export function lampPost(h = 2.4) {
  const g = new THREE.Group();
  g.add(cyl(0.3, 0.38, 0.14, metal(PAL.brass)));
  const stem = cyl(0.06, 0.09, h - 0.5, metal(PAL.brass)); stem.position.y = 0.12; g.add(stem);
  const l = lamp(1); l.position.y = h - 0.42; g.add(l);
  g.userData.flame = l.userData.flame;
  return g;
}
/** A glowing bulb for string lights and stage lights. */
export function bulb(r = 0.1, color = '#ffd27a', power = 2.6) {
  const m = new THREE.Mesh(cached(`bulb|${r}`, () => new THREE.SphereGeometry(r, 12, 10)), glowMat(color, power));
  return m;
}

/* ------------------------------------------------------------------ flowers, garlands, greenery */
/** A puffy marigold head. */
export function marigold(r = 0.2, color = PAL.marigold) {
  const g = cached(`mg|${r}`, () => {
    const geo = new THREE.IcosahedronGeometry(r, 2);
    const p = geo.attributes.position; const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const n = Math.sin(v.x * 34 / (r * 5)) * Math.sin(v.y * 31 / (r * 5)) * Math.sin(v.z * 37 / (r * 5));
      v.multiplyScalar(1 + n * 0.1); p.setXYZ(i, v.x, v.y * 0.82, v.z);
    }
    geo.computeVertexNormals(); return geo;
  });
  return mesh(g, mat(color, { rough: 0.85 }));
}
/**
 * A hanging garland of beads / flowers from a to b (THREE.Vector3). One InstancedMesh.
 * opts: { sag = 0.8, n = 22, r = 0.13, colors = [marigold, turmeric], every = 0 (every k-th bead takes colors[2] if given) }
 * userData.sway(time, amount) rocks it gently.
 */
export function garland(a, b, opts = {}) {
  const n = opts.n ?? 22, r = opts.r ?? 0.13, sag = opts.sag ?? 0.8;
  const colors = (opts.colors ?? [PAL.marigold, PAL.turmeric]).map((c) => new THREE.Color(c));
  const geo = cached(`gar|${r}`, () => new THREE.IcosahedronGeometry(r, 1));
  const im = new THREE.InstancedMesh(geo, mat('#ffffff', { rough: 0.85 }), n);
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const p = new THREE.Vector3().lerpVectors(a, b, t); p.y -= Math.sin(Math.PI * t) * sag;
    pts.push(p);
  }
  const m4 = new THREE.Matrix4();
  const write = (time = 0, amt = 0) => {
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0.5 : i / (n - 1);
      const sw = Math.sin(time * 1.6 + i * 0.35) * amt * Math.sin(Math.PI * t);
      m4.makeTranslation(pts[i].x + sw * 0.5, pts[i].y + Math.abs(sw) * 0.1, pts[i].z + sw);
      im.setMatrixAt(i, m4);
    }
    im.instanceMatrix.needsUpdate = true;
  };
  write();
  for (let i = 0; i < n; i++) im.setColorAt(i, opts.every && colors[2] && i % opts.every === 0 ? colors[2] : colors[i % Math.min(2, colors.length)]);
  im.instanceColor.needsUpdate = true;
  im.castShadow = true; im.receiveShadow = false; im.frustumCulled = false;
  im.userData.sway = write;
  return im;
}
/** A row of glowing bulbs on a sagging wire from a to b (string lights). userData.twinkle(time). */
export function stringLights(a, b, opts = {}) {
  const n = opts.n ?? 12, sag = opts.sag ?? 0.5;
  const colors = (opts.colors ?? ['#ffd27a', '#ff8fb8', '#7ee8d6']).map((c) => new THREE.Color(c));
  const geo = cached('slight', () => new THREE.SphereGeometry(0.085, 10, 8));
  const im = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff }), n);
  const m4 = new THREE.Matrix4(); const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const p = new THREE.Vector3().lerpVectors(a, b, t); p.y -= Math.sin(Math.PI * t) * sag;
    m4.makeTranslation(p.x, p.y, p.z); im.setMatrixAt(i, m4);
  }
  im.userData.twinkle = (time, power = 2.4) => {
    for (let i = 0; i < n; i++) { const k = power * (0.75 + 0.25 * Math.sin(time * 3 + i * 1.7)); im.setColorAt(i, c.copy(colors[i % colors.length]).multiplyScalar(k)); }
    im.instanceColor.needsUpdate = true;
  };
  im.userData.twinkle(0);
  im.frustumCulled = false;
  return im;
}
/** Banana plant: a stout stalk with arching leaves. */
export function bananaTree(h = 3) {
  const g = new THREE.Group();
  g.add(cyl(0.13, 0.2, h * 0.62, mat('#8bbf4a')));
  const leafGeo = cached('bleaf', () => {
    const geo = new THREE.PlaneGeometry(0.62, 1.9, 2, 8);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) + 0.95, x = p.getX(i);
      const w = Math.sin(Math.min(1, y / 1.9) * Math.PI) * 0.9 + 0.12;
      p.setXYZ(i, x * w, y, -Math.pow(y / 1.9, 2) * 0.95 + Math.abs(x) * 0.25);
    }
    geo.computeVertexNormals(); return geo;
  });
  const leafMat = mat(PAL.banana, { side: THREE.DoubleSide, rough: 0.8 });
  for (let i = 0; i < 6; i++) {
    const l = new THREE.Mesh(leafGeo, leafMat); l.castShadow = true; l.receiveShadow = true;
    l.position.y = h * 0.58; l.rotation.set(0.5 + (i % 2) * 0.25, (i / 6) * TAU + 0.3, 0); l.scale.setScalar(h / 3 * (0.85 + (i % 3) * 0.12));
    g.add(l);
  }
  return g;
}
/** A round clipped bush / tree top on a trunk. */
export function tree(h = 2.2, color = PAL.leaf) {
  const g = new THREE.Group();
  g.add(cyl(0.09, 0.13, h * 0.5, mat(PAL.bark)));
  const top = ball(h * 0.34, mat(color, { rough: 0.9 }), 16); top.position.y = h * 0.68; top.scale.y = 1.08; g.add(top);
  const top2 = ball(h * 0.22, mat(color, { rough: 0.9 }), 14); top2.position.set(h * 0.18, h * 0.86, h * 0.06); g.add(top2);
  return g;
}
/** A coconut palm. */
export function palm(h = 3.6) {
  const g = new THREE.Group();
  const trunk = cyl(0.09, 0.15, h, mat(PAL.bark)); trunk.rotation.z = 0.06; g.add(trunk);
  const frondGeo = cached('frond', () => {
    const geo = new THREE.PlaneGeometry(0.42, 1.7, 1, 6);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) { const y = p.getY(i) + 0.85; p.setXYZ(i, p.getX(i) * (1 - y / 1.9), y, -Math.pow(y / 1.7, 2) * 0.9); }
    geo.computeVertexNormals(); return geo;
  });
  const fm = mat(PAL.moss, { side: THREE.DoubleSide });
  for (let i = 0; i < 8; i++) {
    const f = new THREE.Mesh(frondGeo, fm); f.castShadow = true;
    f.position.set(-0.2, h, 0); f.rotation.set(0.95, (i / 8) * TAU, 0);
    g.add(f);
  }
  return g;
}
/** Mango-leaf toranam: a string of leaves hanging between two points. */
export function toranam(a, b, n = 12) {
  const leafGeo = cached('mleaf', () => { const geo = new THREE.ConeGeometry(0.1, 0.42, 4); geo.scale(1, 1, 0.25); geo.rotateX(Math.PI); geo.translate(0, -0.21, 0); return geo; });
  const im = new THREE.InstancedMesh(leafGeo, mat(PAL.moss), n);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const p = new THREE.Vector3().lerpVectors(a, b, t); p.y -= Math.sin(Math.PI * t) * 0.12;
    m4.makeRotationY(Math.atan2(b.x - a.x, b.z - a.z) + Math.PI / 2); m4.setPosition(p); im.setMatrixAt(i, m4);
  }
  im.castShadow = true; im.frustumCulled = false;
  return im;
}

/* ------------------------------------------------------------------ platforms */
/**
 * An island base: a rounded slab with a coloured top and a darker plinth beneath.
 * opts: { w, d, h = 0.5, top, side, r = 0.5 }.  Top surface ends at y = h.
 */
export function platform(opts = {}) {
  const { w = 14, d = 14, h = 0.5 } = opts;
  const g = new THREE.Group();
  const plinth = box(w, h * 0.55, d, opts.side ?? PAL.indigo, opts.r ?? 0.3); g.add(plinth);
  const top = box(w - 0.3, h * 0.5, d - 0.3, opts.top ?? PAL.cream, opts.r ?? 0.3); top.position.y = h * 0.5; g.add(top);
  top.castShadow = false;
  return g;
}
/** Steps (a ghat) going down along -z from y=h to the floor. */
export function steps(w, n, h, depth, color) {
  const g = new THREE.Group();
  for (let i = 0; i < n; i++) { const s = box(w, (h / n) * (n - i), depth, color, 0.04); s.position.z = i * depth; g.add(s); }
  return g;
}

/* ------------------------------------------------------------------ confetti / petals shower (instanced, deterministic) */
/**
 * A soft shower inside a box volume: petals, rice, confetti. One InstancedMesh.
 * opts: { count, size:[x,y,z] volume, colors:[...], scale = 0.1, shape: 'petal' | 'grain' | 'square', seed }
 * call userData.update(time, amount 0..1, fallSpeed = 1) every frame.
 */
export function shower(opts = {}) {
  const count = opts.count ?? 200; const vol = opts.size ?? [8, 6, 8];
  const r = rng(opts.seed ?? 5);
  const geo = opts.shape === 'grain' ? cached('grain', () => new THREE.CapsuleGeometry(0.035, 0.09, 2, 6))
    : opts.shape === 'square' ? cached('sq', () => new THREE.BoxGeometry(0.16, 0.16, 0.02))
      : cached('petal', () => new THREE.SphereGeometry(0.1, 6, 5).scale(1, 0.18, 0.7));
  const im = new THREE.InstancedMesh(geo, mat('#ffffff', { rough: 0.8, side: THREE.DoubleSide }), count);
  const seeds = []; const colors = (opts.colors ?? [PAL.marigold, PAL.turmeric, PAL.pink]).map((c) => new THREE.Color(c));
  for (let i = 0; i < count; i++) { seeds.push([r(), r(), r(), r(), r()]); im.setColorAt(i, colors[Math.floor(r() * colors.length)]); }
  im.instanceColor.needsUpdate = true;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
  const base = opts.scale ?? 1;
  im.userData.update = (time, amount = 1, speed = 1) => {
    for (let i = 0; i < count; i++) {
      const sd = seeds[i];
      const on = sd[4] < amount ? 1 : 0;
      const fall = (sd[1] + time * speed * (0.12 + sd[3] * 0.1)) % 1;
      p.set((sd[0] - 0.5) * vol[0] + Math.sin(time * 1.3 + sd[3] * 20) * 0.25, (1 - fall) * vol[1], (sd[2] - 0.5) * vol[2] + Math.cos(time * 1.1 + sd[0] * 20) * 0.25);
      e.set(time * (1 + sd[3] * 2) + sd[0] * 6, time * (0.7 + sd[2]) + sd[1] * 6, sd[2] * 6);
      q.setFromEuler(e);
      const k = on * base * Math.min(1, fall * 8) * Math.min(1, (1 - fall) * 8);
      s.set(k, k, k);
      m4.compose(p, q, s); im.setMatrixAt(i, m4);
    }
    im.instanceMatrix.needsUpdate = true;
  };
  im.userData.update(0, 0);
  im.castShadow = false; im.frustumCulled = false;
  return im;
}

/* ------------------------------------------------------------------ pop-in choreography */
const easeOutBack = (t, k = 1.9) => 1 + (k + 1) * Math.pow(t - 1, 3) + k * Math.pow(t - 1, 2);
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeOutBounce = (t) => { const n = 7.5625, d = 2.75; if (t < 1 / d) return n * t * t; if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75; if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375; return n * (t -= 2.625 / d) * t + 0.984375; };

/**
 * A Choreo records how each object makes its entrance, then plays them all from one number `a` (0..1).
 *   const ch = new Choreo();
 *   ch.pop(obj, 0.2)                     scale up from nothing with a little overshoot
 *   ch.drop(obj, 0.3, { from: 4 })       fall from above and settle with a bounce
 *   ch.rise(obj, 0.1)                    grow upward from the floor (pillars, walls)
 *   ch.spin(obj, 0.4)                    pop while turning into place
 *   ch.slide(obj, 0.2, { from: [x,y,z] })  glide in from an offset
 * `at` is when the entrance starts (0..1 of the island's assembly), opts.dur how long it lasts (default 0.22).
 * ch.stagger(objects, at, step, 'pop' | 'drop' | 'rise' | 'spin')
 * ch.play(a) applies everything; call it whenever `a` changes.
 */
export class Choreo {
  constructor() { this.items = []; this.last = -1; }
  _add(obj, at, kind, opts = {}) {
    this.items.push({ obj, at, dur: opts.dur ?? 0.22, kind, from: opts.from, pos: obj.position.clone(), scale: obj.scale.clone(), rotY: obj.rotation.y });
    return obj;
  }
  pop(obj, at, opts) { return this._add(obj, at, 'pop', opts); }
  drop(obj, at, opts) { return this._add(obj, at, 'drop', opts); }
  rise(obj, at, opts) { return this._add(obj, at, 'rise', opts); }
  spin(obj, at, opts) { return this._add(obj, at, 'spin', opts); }
  slide(obj, at, opts) { return this._add(obj, at, 'slide', opts); }
  stagger(objs, at, step = 0.02, kind = 'pop', opts) { objs.forEach((o, i) => this._add(o, at + i * step, kind, opts)); return objs; }
  play(a) {
    if (a === this.last) return;
    this.last = a;
    for (const it of this.items) {
      const t = clamp((a - it.at) / it.dur);
      const o = it.obj;
      if (t <= 0) { o.scale.setScalar(0.0001); continue; }
      if (it.kind === 'pop') { const k = easeOutBack(t); o.scale.copy(it.scale).multiplyScalar(k); o.position.copy(it.pos); }
      else if (it.kind === 'drop') { const k = easeOutBounce(t); o.scale.copy(it.scale).multiplyScalar(Math.min(1, t * 6)); o.position.copy(it.pos); o.position.y += (1 - k) * (it.from ?? 4); }
      else if (it.kind === 'rise') { const k = easeOutBack(t, 1.2); o.scale.set(it.scale.x * Math.min(1, t * 5), it.scale.y * k, it.scale.z * Math.min(1, t * 5)); o.position.copy(it.pos); }
      else if (it.kind === 'spin') { const k = easeOutBack(t); o.scale.copy(it.scale).multiplyScalar(k); o.rotation.y = it.rotY + (1 - easeOutCubic(t)) * Math.PI * 1.5; o.position.copy(it.pos); }
      else if (it.kind === 'slide') { const k = easeOutCubic(t); const f = it.from ?? [0, 0, 4]; o.scale.copy(it.scale).multiplyScalar(Math.min(1, t * 6)); o.position.set(it.pos.x + f[0] * (1 - k), it.pos.y + f[1] * (1 - k), it.pos.z + f[2] * (1 - k)); }
    }
  }
}

export { THREE, mergeGeometries, rng, TAU, clamp, lerp, easeOutBack, easeOutCubic, easeOutBounce, glyphShapes };
