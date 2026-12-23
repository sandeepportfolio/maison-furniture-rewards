// ISLAND 4 — Reception: an evening party on peacock teal. A blossom arch over a little stage, a velvet sofa
// for the newlyweds, a queue of guests with ribboned gifts, a photographer, sweets, and a ring of lights.
// The island arrives at dusk. The pinned scroll is the playhead: the lights come on in a chase around the island and
// warm the whole floor, the flash pops, and the queue shuffles forward twice: one guest steps up for a photograph,
// the one before goes for sweets, and a new guest drops onto the end of the carpet.
import * as tk from '../toolkit.js';
import { RoundedBoxGeometry } from '../../lib/three.js';
import { GLYPHS } from '../glyphs.js';
const { THREE, PAL, mat, cyl, lathe, group, at, Choreo, TAU, rng, clamp, lerp, mergeGeometries, easeOutBack, easeOutCubic, easeOutBounce } = tk;

/* ------------------------------------------------------------------ layout (island-local units) */
const Y0 = 0.6;                                   // platform top
const SX = 0.4, SZ = 0.15, YS = Y0 + 0.54;        // stage centre and stage surface
const RA = 3.35, LEG = 1.6, AZ = -1.35;           // blossom arch: radius, straight leg, z on the stage (stage-local)
const NX = -2.6, NZ = -6.4, NY = Y0 + 1.0;        // the "14" stands on a plinth along the back edge
const SIZE = 5.6, DEPTH = 1.5;                    // cap height and thickness of the numeral
const QZ = 4.35;                                  // the queue stands on a carpet in front of the stage
const CAM = [0.6, Y0, 5.7];                       // the tripod
const EDGE = 7.12;                                // light on the floor stops where the rim of the platform starts to round over

const K = {
  floor: '#fff6e6', tile: '#d9f1e8', ivory: '#fffaf0', blush: '#ffc2d4', rose: '#ffe1e9', champ: '#ffe2a8', pink: '#ff5fa2', rani: '#e0356a',
  wine: '#8c1c3f', night: '#2a2f7a', teal: '#10969a', deep: '#0a6672', sea: '#19b0a6', gold: '#f5c04e', leaf: '#2fa866', moss: '#1f7a4a', ink: '#1b1140',
};

const smooth = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
const frac = (v) => v - Math.floor(v);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const mixAngle = (a, b, t) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return a + d * t; };

/* ------------------------------------------------------------------ framing
   The look-at point. Phones keep the island centred above the copy. On wide screens the copy takes the right-hand side,
   so the island slides toward the middle of the space that is left. The world reads this array every frame. */
const AIM = [0.3, 2.4, -0.3];
function aim(aspect) {
  const k = aspect < 0.85 ? 0 : 1.1 - 0.1 * clamp((1.6 - aspect) / 0.27) + 0.6 * clamp((aspect - 1.6) / 0.18);
  AIM[0] = 0.3 - k; AIM[2] = -0.3 + k;
}
if (typeof window !== 'undefined' && window.innerHeight > 0) aim(window.innerWidth / window.innerHeight);

/* ------------------------------------------------------------------ helpers */
let _clay = null, _brass = null;
const clay = () => _clay || (_clay = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 }));                    // every fused matte prop
const brass = () => _brass || (_brass = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.8 })); // every fused gold prop

/** Collapse a group of plain meshes into ONE mesh with per-vertex colour: one draw call instead of many. */
function fuse(root, material = clay()) {
  root.updateMatrixWorld(true);
  const parts = [];
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh) return;
    const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    geo.applyMatrix4(o.matrixWorld);
    Object.keys(geo.attributes).forEach((k) => { if (k !== 'position' && k !== 'normal') geo.deleteAttribute(k); });
    const c = (Array.isArray(o.material) ? o.material[0] : o.material).color, n = geo.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(geo);
  });
  const mesh = new THREE.Mesh(mergeGeometries(parts, false), material);
  mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}
const part = (geo, color) => new THREE.Mesh(geo, mat(color));
/** A light rounded box sitting on the floor (fewer triangles than tk.box, for small props). */
const rbox = (w, h, d, color, r = 0.08, seg = 1) => part(new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001)).translate(0, h / 2, 0), color);
const orb = (r, color, ws = 14, hs = 10) => part(new THREE.SphereGeometry(r, ws, hs), color);
const hoop = (Rr, r, color, seg = 16, rad = 6) => part(new THREE.TorusGeometry(Rr, r, rad, seg).rotateX(Math.PI / 2), color);
/** A straight rod from a to b. */
function rod(a, b, rad, color, seg = 8) {
  const d = new THREE.Vector3().subVectors(b, a), len = d.length();
  const m = part(new THREE.CylinderGeometry(rad, rad, len, seg), color);
  m.position.copy(a).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(UP, d.normalize());
  return m;
}

/** A figurine with the proportions of tk.person and a quarter of its triangles, fused into one mesh. Faces +z. kind: woman | man | bride | groom. `extra`: meshes fused in (something held). */
function figure({ kind = 'woman', body, accent = K.gold, h = 1.6, flower = K.ivory, extra = [] } = {}) {
  const f = kind === 'woman' || kind === 'bride', s = h * 0.62, bh = h * 0.62, p = [];
  const wed = kind === 'bride' || kind === 'groom';
  body = body ?? (kind === 'bride' ? PAL.kumkum : kind === 'groom' ? PAL.cream : K.wine);
  p.push(lathe(f ? [[0, 0], [0.46 * s, 0], [0.44 * s, 0.06 * h], [0.24 * s, bh * 0.72], [0.2 * s, bh], [0, bh]]
    : [[0, 0], [0.3 * s, 0], [0.32 * s, 0.05 * h], [0.27 * s, bh * 0.8], [0.2 * s, bh], [0, bh]], body, wed ? 20 : 14));
  p.push(at(hoop((f ? 0.445 : 0.31) * s, 0.036 * h, accent, wed ? 20 : 14, 5), 0, 0.045 * h, 0));
  const sash = at(hoop(0.235 * s, 0.032 * h, accent, 12, 5), 0, bh * 0.74, 0); sash.rotation.z = 0.5; p.push(sash);
  const ws = wed ? 16 : 12, hs = wed ? 11 : 8;
  p.push(at(orb(0.17 * h, PAL.skin, ws, hs), 0, bh + 0.13 * h, 0.02 * h));
  if (f) {
    const hair = at(orb(0.178 * h, PAL.hair, ws, hs), 0, bh + 0.15 * h, -0.035 * h); hair.scale.set(1, 0.96, 0.96); p.push(hair);
    p.push(at(orb(0.085 * h, PAL.hair, 8, 5), 0, bh + 0.2 * h, -0.17 * h));
    const fl = at(hoop(0.07 * h, 0.03 * h, kind === 'bride' ? PAL.white : flower, 8, 4), 0, bh + 0.2 * h, -0.19 * h); fl.rotation.x = Math.PI / 2; p.push(fl);
  } else {
    const hair = at(orb(0.176 * h, PAL.hair, ws, hs), 0, bh + 0.165 * h, -0.02 * h); hair.scale.set(1, 0.82, 1); p.push(hair);
  }
  if (wed) { const gar = at(hoop(0.215 * s + 0.06 * h, 0.05 * h, kind === 'bride' ? PAL.marigold : PAL.white, 18, 6), 0, bh * 0.9, 0); gar.rotation.x = 0.35; p.push(gar); }
  extra.forEach((e) => p.push(e));
  return fuse(group(p));
}

/** A flat cut-out letter of the display face (cheap: for small signs). Stands upright facing +z, origin at the baseline centre. */
function letter(ch, size, color) {
  const data = new THREE.SVGLoader().parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${GLYPHS[ch].d}"/></svg>`), shapes = [];
  data.paths.forEach((path) => shapes.push(...path.toShapes()));
  const k = size / 660;
  return part(new THREE.ExtrudeGeometry(shapes, { depth: 60, bevelEnabled: false, curveSegments: 5 }).translate(-GLYPHS[ch].adv / 2, 0, 0).scale(k, k, k), color);
}

/** A small smooth ball for buds, bulbs and sweets: 80 triangles, or 32 when `lean`. */
function pearl(r = 1, lean = false) {
  const geo = lean ? new THREE.OctahedronGeometry(r, 1) : new THREE.IcosahedronGeometry(r, 1), p = geo.attributes.position, n = geo.attributes.normal, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).normalize(); n.setXYZ(i, v.x, v.y, v.z); }
  return geo;
}

/** A puffy blossom: a lumpy little sphere with smooth normals (80 triangles). */
function puffGeo() {
  const geo = new THREE.IcosahedronGeometry(1, 1), p = geo.attributes.position, n = geo.attributes.normal, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize(); n.setXYZ(i, v.x, v.y, v.z);
    const k = 1 + 0.13 * Math.sin(v.x * 7.1) * Math.sin(v.y * 6.3 + 1) * Math.sin(v.z * 7.7 + 2);
    p.setXYZ(i, v.x * k, v.y * k * 0.86, v.z * k);
  }
  return geo;
}

/** An open flower with five rounded petals, facing +z: a shallow lobed dome (150 triangles). */
function petalGeo() {
  const SEG = 30, pos = [0, 0, 0.2], idx = [];
  const lobe = (th) => 0.5 + 0.5 * Math.pow(Math.abs(Math.cos(2.5 * th)), 0.55);
  [[0.4, 0.3], [0.78, 0.25], [1, 0]].forEach(([rho, z]) => {
    for (let i = 0; i < SEG; i++) {
      const th = (i / SEG) * TAU, l = lobe(th), r = rho * lerp(0.78, l, Math.pow(rho, 1.4));
      pos.push(Math.sin(th) * r, Math.cos(th) * r, z + (rho > 0.5 && rho < 0.9 ? (l - 0.5) * 0.16 : 0));
    }
  });
  for (let i = 0; i < SEG; i++) {
    const j = (i + 1) % SEG;
    idx.push(0, 1 + j, 1 + i);
    for (let k = 0; k < 2; k++) { const a = 1 + k * SEG + i, b = 1 + k * SEG + j, c = a + SEG, d = b + SEG; idx.push(a, b, c, b, d, c); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
  return geo;
}

/** A potted plant with arching leaves, fused. */
function plant(h, pot, leaf, n, seed) {
  const r = rng(seed), p = [cyl(0.34, 0.25, 0.5, pot, 14), at(cyl(0.38, 0.38, 0.09, pot, 14), 0, 0.45, 0)];
  for (let i = 0; i <= n; i++) {
    const top = i === n, ang = (i / n) * TAU + r() * 0.5, tilt = top ? 0.05 : 0.42 + r() * 0.28, len = h * (top ? 1 : 0.72 + r() * 0.2);
    const l = orb(1, i % 2 ? leaf : '#4fbf6b', 7, 5);
    l.position.set(Math.sin(ang) * Math.sin(tilt) * len * 0.5, 0.5 + Math.cos(tilt) * len * 0.5, Math.cos(ang) * Math.sin(tilt) * len * 0.5);
    l.rotation.order = 'YXZ'; l.rotation.set(tilt, ang, 0); l.scale.set(0.2 + h * 0.03, len * 0.5, 0.07);
    p.push(l);
  }
  return fuse(group(p));
}

/** A round banquet table: a cloth to the floor, a runner, a little lamp (the shade glows) and two pouffes. Returns [fused props, shade]. */
function roundTable(lampMat, pouffes) {
  const p = [
    lathe([[0, 0], [1.2, 0], [1.22, 0.05], [1.08, 0.55], [1.04, 0.95], [0.98, 1.0], [0, 1.0]], K.ivory, 26),
    at(cyl(0.68, 0.68, 0.04, K.blush, 24), 0, 1.0, 0),
    at(cyl(0.2, 0.25, 0.09, K.gold, 14), 0, 1.04, 0), at(cyl(0.055, 0.055, 0.4, K.gold, 8), 0, 1.12, 0),
  ];
  for (let i = 0; i < 3; i++) { const a = i * TAU / 3 + 0.4; p.push(at(cyl(0.17, 0.17, 0.035, K.gold, 12), Math.cos(a) * 0.72, 1.0, Math.sin(a) * 0.72), at(orb(0.085, i === 1 ? K.blush : PAL.marigold, 8, 6), Math.cos(a) * 0.72, 1.1, Math.sin(a) * 0.72)); }
  pouffes.forEach(([a, c, d = 1.85]) => p.push(at(cyl(0.4, 0.44, 0.4, c, 16), Math.cos(a) * d, 0, Math.sin(a) * d), at(cyl(0.36, 0.4, 0.12, K.champ, 16), Math.cos(a) * d, 0.4, Math.sin(a) * d)));
  const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.36, 0.4, 18).translate(0, 0.2, 0), lampMat); shade.position.y = 1.48;
  return [fuse(group(p)), shade];
}

/** Light without a lamp: an additive material. Its fragments stop at the rim of a rectangle `box` = [cx, cz, halfX, halfZ] (island-local), so light never hangs in the air past an edge. `body` sets k from vP (the vertex position). */
function lightMat(body, box, origin) {
  return new THREE.ShaderMaterial({
    uniforms: { uPower: { value: 0 }, uR: { value: 1 }, uColor: { value: new THREE.Color('#ffe2b0') }, uBox: { value: new THREE.Vector4(box[0], box[1], box[2], box[3]) }, uOrigin: origin },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform vec2 uOrigin;
      varying vec3 vP; varying vec2 vL; varying vec3 vC;
      void main() {
        vP = position; vC = vec3(1.0);
        vec4 p = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          p = instanceMatrix * p;
        #endif
        #ifdef USE_INSTANCING_COLOR
          vC = instanceColor;
        #endif
        vec4 w = modelMatrix * p;
        vL = w.xz - uOrigin;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uPower, uR; uniform vec3 uColor; uniform vec4 uBox;
      varying vec3 vP; varying vec2 vL; varying vec3 vC;
      void main() {
        vec2 e = abs(vL - uBox.xy) - uBox.zw;
        if (max(e.x, e.y) > 0.0) discard;
        float k = 0.0;
        ${body}
        gl_FragColor = vec4(uColor * vC * k * uPower, 1.0);
      }`,
  });
}

/* ------------------------------------------------------------------ the queue: where guests stand, and how they hop from one place to the next */
const H = Math.PI / 2;
const SLOT = [                                    // [x, y, z, facing]
  [-6.75, Y0, QZ, H],                             // 0  not arrived yet: the next guest drops onto slot 1 from above
  [-6.75, Y0, QZ, H], [-5.5, Y0, QZ, H], [-4.25, Y0, QZ, H], [-3.0, Y0, QZ, H], [-1.75, Y0, QZ, H],   // 1..5  the queue, head at 5
  [-2.25, YS, 0.95, 0.55],                        // 6  on the stage beside the sofa, on the pale oval, facing the camera
  [5.9, Y0, -4.7, Math.PI], [4.6, Y0, -4.7, Math.PI], [3.3, Y0, -4.7, Math.PI],                     // 7..9  along the sweets table
];
const VIA = {
  5: [[-1.75, Y0 + 0.27, 3.0], [-1.95, YS, 2.0]],
  6: [[-1.4, YS, 1.8], [0.6, YS, 1.95], [2.8, YS, 1.7], [4.97, Y0 + 0.27, 0.6], [6.1, Y0, -1.7]],
};
const LEGS = SLOT.slice(0, -1).map((s, i) => [s, ...(VIA[i] || []), SLOT[i + 1]]);
/** Pose at slot coordinate s (integers are resting places). Writes o.x, o.y, o.z, o.ry, o.air. */
function poseAt(s, o) {
  s = clamp(s, 0, SLOT.length - 1);
  const i = Math.min(SLOT.length - 2, Math.floor(s)), f = s - i;
  const pts = LEGS[i], n = pts.length - 1, seg = Math.min(n - 1, Math.floor(f * n)), l = f * n - seg;
  const A = pts[seg], B = pts[seg + 1], e = l * l * (3 - 2 * l), dist = Math.hypot(B[0] - A[0], B[2] - A[2]);
  o.air = Math.sin(Math.PI * l);
  o.x = lerp(A[0], B[0], e); o.z = lerp(A[2], B[2], e); o.y = lerp(A[1], B[1], e) + o.air * (0.26 + dist * 0.09);
  if (f <= 0) { o.ry = SLOT[i][3]; return o; }
  let ry = Math.atan2(B[0] - A[0], B[2] - A[2]);
  if (seg === 0) ry = mixAngle(SLOT[i][3], ry, smooth(l / 0.3));
  if (seg === n - 1) ry = mixAngle(ry, SLOT[i + 1][3], smooth((l - 0.5) / 0.5));
  o.ry = ry;
  return o;
}

/* ------------------------------------------------------------------ the score. h = 0..1 is the playhead across the part of the scroll where the page is pinned on this island. */
const pinned = (d) => clamp((d - 0.11) / 0.72);
const CHASE = [0.03, 0.19];                       // the lights come on
const FLASH = [0.27, 0.32, 0.6, 0.65, 0.94];      // the camera fires
const SHUFFLE = [0.36, 0.7], SPAN = 0.18;         // the queue moves up one place, twice
/** How far a guest who stood at `slot` has moved during shuffle k (0..1): the stage empties first, then the queue ripples forward, then a new guest lands. */
function shuffled(h, k, slot) {
  const t = (h - SHUFFLE[k]) / SPAN;
  if (slot >= 7) return clamp(t / 0.4);
  if (slot === 6) return clamp(t);
  if (slot === 5) return clamp((t - 0.125) / 0.675);
  if (slot >= 1) return clamp((t - 0.275 - (4 - slot) * 0.085) / 0.325);
  if (slot === 0) return clamp((t - 0.67) / 0.33);
  return clamp((t - 0.6) / 0.1);
}
const pop = (t) => (t < 0 ? 0 : Math.exp(-t * 9) * Math.min(1, t * 45));   // one flash, t in seconds

export default {
  id: 'reception',
  theme: { top: '#0a3436', bottom: '#12948a', glow: '#2ed3bf', ground: '#2aa79a', shadow: '#041f21', gridAlpha: 0.07, sky: '#bfe8e4', sun: '#9fd8d2', sunPower: 1.32, hemiPower: 0.46, bloom: 0.42 },
  focus: { size: 27, minWidth: 24.5, offset: AIM },
  overlay: { petals: 0.25, dust: 0, colors: ['#ffc2d4', '#fff6e6', '#ffe2a8'], light: 1.2 },
  // a slow upward push on phones while the island holds (it starts from nothing at the moment the camera arrives, so there is no step). Wide screens keep still: the world's own slow zoom is enough there.
  pan: (h, f) => { const k = f && f.portrait ? Math.max(0, h - 0.14) * 0.45 : 0; return [k, 0, k]; },

  build({ quality }) {
    const g = new THREE.Group(), ch = new Choreo(), R = rng(21);
    const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), E = new THREE.Euler(), COL = new THREE.Color();
    // when each part makes its entrance (0..1 of the approach; the island slides into frame during the last third, so the best is kept for then)
    const T = { tiles: 0.05, plinth: 0.1, digits: 0.2, stage: 0.26, carpet: 0.38, backdrop: 0.4, arch: 0.46, sofa: 0.54, poles: 0.56, tables: 0.6, buffet: 0.64, plants: 0.66, board: 0.7, couple: 0.72, camera: 0.76, friends: 0.78, guests: 0.8, bulbs: 0.8, gifts: 0.9 };
    const asm = [];                               // assembly of instanced things: fn(a)
    const put = (im, i, x, y, z, sx, sy = sx, sz = sx, ry = 0) => { E.set(0, ry, 0); Q.setFromEuler(E); M4.compose(P.set(x, y, z), Q, S.set(sx, sy, sz)); im.setMatrixAt(i, M4); };
    const inst = (geo, material, n, shadow = true) => { const im = new THREE.InstancedMesh(geo, material, n); im.castShadow = shadow; im.receiveShadow = shadow; im.frustumCulled = false; return im; };
    const origin = { value: new THREE.Vector2() };   // where the island stands in the world (for light that must stop at the rim)

    /* ---------------------------------------------------------------- ground: a cream ballroom floor with a mint checker */
    g.add(ch.pop(tk.platform({ w: 15, d: 15, h: Y0, top: K.floor, side: K.deep }), 0, { dur: 0.25 }));
    const tileAt = [];
    for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) if ((i + j) % 2) tileAt.push([(i - 3) * 2.03, (j - 3) * 2.03, (i + j) / 12]);
    const tiles = inst(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), mat(K.tile, { rough: 0.8 }), tileAt.length); tiles.castShadow = false; g.add(tiles);
    asm.push((a) => { tileAt.forEach(([x, z, o], i) => { const k = Math.max(0.0001, easeOutBack(clamp((a - T.tiles - o * 0.18) / 0.09))); put(tiles, i, x, Y0 - 0.02, z, 1.99 * k, 0.05, 1.99 * k); }); tiles.instanceMatrix.needsUpdate = true; });

    // the carpet the queue stands on: it unrolls from the stage steps to the edge of the island
    const carpet = group(at(fuse(group(rbox(6.6, 0.07, 1.34, K.rani, 0.03), at(rbox(6.6, 0.085, 0.1, K.gold, 0.03), 0, 0, 0.5), at(rbox(6.6, 0.085, 0.1, K.gold, 0.03), 0, 0, -0.5))), -3.3, 0, 0));
    at(carpet, -0.75, Y0, QZ); g.add(carpet);
    asm.push((a) => { carpet.scale.set(Math.max(0.0001, easeOutCubic(clamp((a - T.carpet) / 0.16))), a > T.carpet ? 1 : 0.0001, a > T.carpet ? 1 : 0.0001); });

    /* ---------------------------------------------------------------- the "14" on its plinth */
    g.add(ch.rise(at(fuse(group(rbox(8.6, 0.86, 1.9, K.deep, 0.16, 2), at(rbox(8.3, 0.16, 1.66, K.champ, 0.06, 2), 0, 0.85, 0))), NX, Y0, NZ + 0.05), T.plinth, { dur: 0.2 }));
    const num = at(tk.text3d('14', { size: SIZE, depth: DEPTH, color: K.blush, side: K.rani }), NX, NY, NZ);
    ch.stagger(num.userData.chars, T.digits, 0.07, 'drop', { from: 7, dur: 0.2 }); g.add(num);
    const NL = NX - num.userData.width / 2, NR = NX + num.userData.width / 2, NTOP = NY + SIZE, NFACE = NZ + DEPTH / 2;

    /* ---------------------------------------------------------------- the stage */
    const stage = at(new THREE.Group(), SX, Y0, SZ); g.add(stage);
    stage.add(ch.pop(rbox(8.8, 0.28, 4.9, K.ivory, 0.12, 2), T.stage, { dur: 0.16 }), ch.pop(at(fuse(group(rbox(8.3, 0.26, 4.4, K.rose, 0.1, 2), at(rbox(8.42, 0.07, 4.52, K.gold, 0.03), 0, -0.02, 0))), 0, 0.28, 0), T.stage + 0.04, { dur: 0.16 }));
    stage.add(ch.pop(at(rbox(1.7, 0.27, 0.8, K.ivory, 0.08, 2), -2.15, 0, 2.8), T.stage + 0.08, { dur: 0.14 }), ch.pop(at(rbox(0.8, 0.27, 1.7, K.ivory, 0.08, 2), 4.55, 0, 0.45), T.stage + 0.1, { dur: 0.14 }));
    stage.add(ch.pop(at(fuse(group(cyl(2.9, 2.9, 0.05, K.champ, 40), at(cyl(2.55, 2.55, 0.06, K.ivory, 40), 0, 0, 0))), 0, 0.54, 0.25, 0, [1, 1, 0.6]), T.stage + 0.12, { dur: 0.14 }));

    // the backdrop inside the arch: three nested arches, gold to champagne to ivory
    const archShape = (r) => { const s = new THREE.Shape(); s.moveTo(-r, 0); s.lineTo(-r, LEG); s.absarc(0, LEG, r, Math.PI, 0, true); s.lineTo(r, 0); s.lineTo(-r, 0); return s; };
    const ex = (r, depth) => new THREE.ExtrudeGeometry(archShape(r), { depth, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 2, curveSegments: 22 });
    const backdrop = fuse(group(part(ex(RA - 0.2, 0.16), '#eec26c'), at(part(ex(RA - 0.95, 0.1), '#ffe2a8'), 0, 0, 0.14), at(part(ex(RA - 1.7, 0.1), '#fff3d6'), 0, 0, 0.22)));
    stage.add(ch.rise(at(backdrop, 0, 0.54, AZ - 0.46), T.backdrop, { dur: 0.2 }));
    // light on the backdrop: it warms when the lamps are lit and blooms behind the couple when the flash fires. Everything in front of it stays crisp.
    const archGlowMat = lightMat('float d = length((vP.xy - vec2(0.0, 1.85)) / vec2(3.1, 3.3)); k = pow(max(0.0, 1.0 - d), 1.4);', [0, 0, 99, 99], origin);
    archGlowMat.uniforms.uColor.value.set('#ffe7bd');
    const archGlow = new THREE.Mesh(new THREE.ShapeGeometry(archShape(RA - 0.34), 14), archGlowMat); archGlow.renderOrder = 6;
    stage.add(at(archGlow, 0, 0.56, AZ - 0.06));

    /* ---------------------------------------------------------------- blossoms: the arch (deep pinks at its feet, ivory at the crown) and a drift by the "14". One instanced mesh. */
    const flowers = [];                           // { x, y, z, s, sz, t (wave), at (assembly start), c }
    const opens = [];                             // the open five-petalled blooms: { x, y, z, s, t, at, c }
    const leavesAt = [];                          // { x, y, z, q, s, at }
    const centresAt = [];                         // buds, and the golden hearts of the open blooms
    const pick = () => { const v = R(); return v < 0.33 ? K.ivory : v < 0.62 ? K.blush : v < 0.82 ? K.champ : v < 0.94 ? K.pink : K.rani; };
    const OMBRE = [K.rani, K.pink, K.pink, K.blush, K.blush, K.rose, K.ivory, K.champ, K.ivory, K.ivory];   // from the feet of the arch to its crown
    const ombre = (o) => OMBRE[Math.max(0, Math.min(OMBRE.length - 1, Math.floor(o * OMBRE.length + (R() - 0.5) * 3.2)))];
    const archLen = 2 * LEG + Math.PI * RA;
    const arcPoint = (t, o) => {                  // centreline of the arch in stage space, with its outward normal
      const d = t * archLen;
      if (d < LEG) { o.x = -RA; o.y = d; o.nx = -1; o.ny = 0; } else if (d < LEG + Math.PI * RA) { const an = Math.PI - (d - LEG) / RA; o.x = Math.cos(an) * RA; o.y = LEG + Math.sin(an) * RA; o.nx = Math.cos(an); o.ny = Math.sin(an); } else { o.x = RA; o.y = LEG - (d - LEG - Math.PI * RA); o.nx = 1; o.ny = 0; }
      return o;
    };
    const ap = {};
    const order = (t) => 1 - Math.abs(2 * t - 1);                 // 0 at the feet of the arch, 1 at the crown: it grows from both feet
    const fat = (t) => 1 + 0.75 * Math.pow(Math.max(0, 1 - Math.min(t, 1 - t) / 0.13), 1.5) + 0.2 * Math.max(0, 1 - Math.abs(t - 0.5) / 0.12);   // lush at the feet and the crown
    const onArch = (t, rho, an, s, zBias) => { arcPoint(t, ap); const k = fat(t); return [SX + ap.x + ap.nx * Math.cos(an) * rho * k, Math.max(YS + s * 0.6, YS + ap.y + ap.ny * Math.cos(an) * rho * k), SZ + AZ + Math.sin(an) * rho * k * 0.8 + zBias + (k - 1) * 0.3]; };
    // big blooms down the spine, medium ones packed around them, then buds in the gaps
    const NBIG = quality.count(30, 22), NMID = quality.count(80, 52), NBUD = quality.count(26, 16);
    for (let i = 0; i < NBIG; i++) { const t = (i + 0.2 + R() * 0.6) / NBIG, s = 0.44 + R() * 0.14, p = onArch(t, R() * 0.16, R() * TAU, s, 0.12); flowers.push({ x: p[0], y: p[1], z: p[2], s, sz: 1, t, at: T.arch + order(t) * 0.24, c: ombre(order(t)) }); }
    for (let i = 0; i < NMID; i++) { const t = (i + R()) / NMID, s = 0.26 + R() * 0.12, p = onArch(t, 0.3 + R() * 0.24, R() * TAU, s, 0.14); flowers.push({ x: p[0], y: p[1], z: p[2], s, sz: 1, t, at: T.arch + 0.02 + order(t) * 0.24, c: ombre(order(t)) }); }
    for (let i = 0; i < NBUD; i++) { const t = (i + R()) / NBUD, s = 0.11 + R() * 0.07, p = onArch(t, 0.5 + R() * 0.14, (R() - 0.5) * 2.6 + (i % 2 ? 0.3 : Math.PI - 0.3), s, 0.22); centresAt.push({ x: p[0], y: p[1], z: p[2], s, sz: 1, at: T.arch + 0.05 + order(t) * 0.24, c: i % 4 === 0 ? K.rani : i % 4 === 2 ? K.ivory : '#ffd27a' }); }
    // open blooms with golden hearts, turned toward the room and a little toward the viewer
    const FACE = new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), V(0.62, 0.42, 1).normalize()), FN = V(0, 0, 1).applyQuaternion(FACE);
    [0.07, 0.19, 0.3, 0.41, 0.53, 0.64, 0.76, 0.87, 0.95].forEach((t, i) => {
      const s = 0.5 + (i % 3) * 0.055, p = onArch(t, 0.1, 0, s, 0.42), q = FACE.clone().multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), i * 1.3));
      opens.push({ x: p[0], y: p[1], z: p[2], s, t, q, at: T.arch + 0.04 + order(t) * 0.24, c: [K.rani, K.pink, K.pink, K.blush, K.ivory, K.blush, K.pink, K.pink, K.rani][i] });
      centresAt.push({ x: p[0] + FN.x * s * 0.27, y: p[1] + FN.y * s * 0.27, z: p[2] + FN.z * s * 0.27, s: s * 0.3, sz: 0.42, q: FACE, at: T.arch + 0.06 + order(t) * 0.24, c: '#ffc54d' });
    });
    const leafOut = (x, y, z, dx, dy, dz, s, when) => { const q = new THREE.Quaternion().setFromUnitVectors(UP, V(dx, dy, dz).normalize()); leavesAt.push({ x, y, z, q, s, at: when }); };
    const NLF = quality.count(28, 18);
    for (let i = 0; i < NLF; i++) {
      const t = (i + 0.2 + R() * 0.6) / NLF; arcPoint(t, ap);
      const side = i % 4 === 3 ? -1 : 1, k = fat(t), rr = 0.42 * k, zo = 0.1 + R() * 0.7;
      leafOut(SX + ap.x + ap.nx * side * rr, Math.max(YS + 0.25, YS + ap.y + ap.ny * side * rr), SZ + AZ + 0.1 + zo * 0.35, ap.nx * side + (R() - 0.5) * 0.9, ap.ny * side + 0.2 + (R() - 0.5) * 0.5, zo, 0.85 + R() * 0.35, T.arch + 0.03 + order(t) * 0.24);
    }
    // a drift of blossoms at the foot of the "5"
    const cascade = (n, fn, when) => { for (let i = 0; i < n; i++) { const t = (i + R() * 0.8) / n, p = fn(t), s = 0.26 + R() * 0.2 * p[3]; flowers.push({ x: p[0] + (R() - 0.5) * 0.34, y: p[1] + (R() - 0.5) * 0.3, z: p[2] + R() * 0.24, s, sz: 1, t: t * 0.5, at: when + t * 0.1, c: pick() }); if (i % 3 === 0) leafOut(p[0] + (R() - 0.5) * 0.5, p[1] + 0.1, p[2] + 0.2, R() - 0.5, 0.6, 0.6, 1.0, when + t * 0.1 + 0.03); } };
    cascade(quality.count(9, 7), (t) => [lerp(NR - 1.7, NR + 0.55, t), NY + 0.2 + Math.sin(t * Math.PI) * 0.45, NFACE + 0.14 + Math.sin(t * Math.PI) * 0.12, 1], T.arch + 0.14);

    const blooms = inst(puffGeo(), mat('#ffffff', { rough: 0.9 }), flowers.length);
    flowers.forEach((f, i) => { f.q = new THREE.Quaternion().setFromEuler(E.set(R() * TAU, R() * TAU, R() * TAU)); blooms.setColorAt(i, COL.set(f.c)); });
    blooms.instanceColor.needsUpdate = true; g.add(blooms);
    const petals = inst(petalGeo(), mat('#ffffff', { rough: 0.85, side: THREE.DoubleSide }), opens.length);
    opens.forEach((f, i) => petals.setColorAt(i, COL.set(f.c))); petals.instanceColor.needsUpdate = true; g.add(petals);
    const leaves = inst(new THREE.OctahedronGeometry(1, 0).scale(0.34, 1, 0.1).translate(0, 0.8, 0), mat('#ffffff', { rough: 0.8 }), leavesAt.length);
    leavesAt.forEach((l, i) => leaves.setColorAt(i, COL.set(i % 3 ? K.leaf : K.moss))); leaves.instanceColor.needsUpdate = true; g.add(leaves);
    const centres = inst(pearl(1), mat('#ffffff', { rough: 0.6 }), centresAt.length);
    centresAt.forEach((c, i) => centres.setColorAt(i, COL.set(c.c))); centres.instanceColor.needsUpdate = true; g.add(centres);
    let bloomA = 0;
    const drawBlooms = (time) => {
      for (let i = 0; i < flowers.length; i++) { const f = flowers[i]; const k = Math.max(0.0001, easeOutBack(clamp((bloomA - f.at) / 0.07))) * f.s * (1 + 0.05 * Math.sin(time * 1.5 - f.t * 10)); M4.compose(P.set(f.x, f.y, f.z), f.q, S.set(k, k, k * f.sz)); blooms.setMatrixAt(i, M4); }
      blooms.instanceMatrix.needsUpdate = true;
      for (let i = 0; i < opens.length; i++) { const f = opens[i]; const k = Math.max(0.0001, easeOutBack(clamp((bloomA - f.at) / 0.07))) * f.s * (1 + 0.05 * Math.sin(time * 1.5 - f.t * 10)); M4.compose(P.set(f.x, f.y, f.z), f.q, S.set(k, k, k)); petals.setMatrixAt(i, M4); }
      petals.instanceMatrix.needsUpdate = true;
    };
    asm.push((a) => {
      bloomA = a;
      leavesAt.forEach((l, i) => { const k = Math.max(0.0001, easeOutBack(clamp((a - l.at) / 0.07))) * 0.5 * l.s; M4.compose(P.set(l.x, l.y, l.z), l.q, S.set(k, k, k)); leaves.setMatrixAt(i, M4); }); leaves.instanceMatrix.needsUpdate = true;
      centresAt.forEach((c, i) => { const k = Math.max(0.0001, easeOutBack(clamp((a - c.at) / 0.07))) * c.s; M4.compose(P.set(c.x, c.y, c.z), c.q || Q.identity(), S.set(k, k, k * c.sz)); centres.setMatrixAt(i, M4); }); centres.instanceMatrix.needsUpdate = true;
    });

    /* ---------------------------------------------------------------- the sofa and the newlyweds */
    const sofa = new THREE.Group();
    const roll = (x) => { const m = cyl(0.38, 0.38, 1.55, K.deep, 18); m.rotation.x = H; m.position.set(x, 0.86, -0.86); return m; };
    const crest = orb(1, K.teal, 18, 10); crest.scale.set(1.3, 0.46, 0.25); crest.position.set(0, 1.62, -0.6);
    sofa.add(fuse(group(
      at(rbox(3.7, 0.56, 1.45, K.teal, 0.2, 2), 0, 0.14, 0), at(rbox(3.7, 1.5, 0.5, K.teal, 0.24, 3), 0, 0.14, -0.6), crest, roll(-1.9), roll(1.9),
      at(rbox(1.52, 0.22, 1.12, K.sea, 0.1, 2), -0.78, 0.68, 0.12), at(rbox(1.52, 0.22, 1.12, K.sea, 0.1, 2), 0.78, 0.68, 0.12),
    )));
    const trim = [];
    [[-1.55, 0.5], [1.55, 0.5], [-1.55, -0.62], [1.55, -0.62]].forEach(([x, z]) => trim.push(at(cyl(0.12, 0.07, 0.16, K.gold, 10), x, 0, z)));
    [-1.9, 1.9].forEach((x) => trim.push(at(orb(0.13, K.gold, 10, 8), x, 0.86, 0.7)));
    [-1.35, -0.45, 0.45, 1.35].forEach((x) => trim.push(at(orb(0.07, K.gold, 8, 6), x, 1.32, -0.34)));
    sofa.add(fuse(group(trim), brass()));
    stage.add(ch.drop(at(sofa, 0, 0.54, -0.3), T.sofa, { from: 4, dur: 0.2 }));
    // the bride holds her bouquet (it is part of her, so it leans when she leans)
    const bouquet = [[-0.1, 0.78, K.ivory, 0.17], [0.12, 0.8, K.pink, 0.15], [0.02, 0.93, K.blush, 0.14]].map(([x, y, c, s]) => at(part(puffGeo(), c), x, y, 0.47, 0, s));
    const groom = figure({ kind: 'groom', h: 2.15 }), bride = figure({ kind: 'bride', h: 2.05, extra: bouquet });
    stage.add(ch.drop(at(group(groom), -0.78, 1.08, -0.05), T.couple, { from: 3, dur: 0.18 }), ch.drop(at(group(bride), 0.78, 1.08, -0.05), T.couple + 0.04, { from: 3, dur: 0.18 }));

    /* ---------------------------------------------------------------- gifts: boxes with ribbons, instanced. A pile on the stage; the rest arrive with the queue. */
    const PILE = [SX + 2.95, YS, SZ - 0.45];
    const gifts = [                               // resting place on the pile (pile-local), size, box colour, ribbon colour
      { p: [-0.1, 0, -0.12], s: [0.88, 0.6, 0.88], c: K.rani, r: K.gold, ry: 0.2 },
      { p: [0.6, 0, 0.3], s: [0.58, 0.46, 0.58], c: K.sea, r: K.gold, ry: -0.3 },
      { p: [-0.14, 0.6, -0.14], s: [0.6, 0.44, 0.6], c: K.champ, r: K.rani, ry: -0.25 },
      { p: [-0.15, 1.04, -0.15], s: [0.36, 0.32, 0.36], c: K.blush, r: K.rani, ry: 0.5 },
      { p: [-0.05, 0, 0.72], s: [0.46, 0.4, 0.46], c: K.ivory, r: K.rani, ry: 0.4 },
    ];
    const giftBox = inst(new RoundedBoxGeometry(1, 1, 1, 1, 0.07).translate(0, 0.5, 0), mat('#ffffff'), gifts.length + 7);
    const giftBow = inst(mergeGeometries([
      new THREE.BoxGeometry(1.05, 1.03, 0.22).translate(0, 0.515, 0), new THREE.BoxGeometry(0.22, 1.03, 1.05).translate(0, 0.515, 0),
      new THREE.SphereGeometry(0.2, 6, 4).scale(1, 0.7, 0.7).translate(-0.17, 1.12, 0), new THREE.SphereGeometry(0.2, 6, 4).scale(1, 0.7, 0.7).translate(0.17, 1.12, 0),
    ]), mat('#ffffff', { rough: 0.5 }), gifts.length + 7);
    g.add(giftBox, giftBow);
    const putGift = (i, x, y, z, s, k, ry) => { put(giftBox, i, x, y, z, s[0] * k, s[1] * k, s[2] * k, ry); giftBow.setMatrixAt(i, M4); };

    /* ---------------------------------------------------------------- guests, in the colours the invitation asks for. Whoever poses beside the sofa wears a deep colour, so they read against the pale stage. */
    const guests = [                              // b = the slot each guest stands on when the island arrives
      { b: 7, kind: 'man', body: '#0e7f8a' },
      { b: 6, kind: 'woman', body: K.night, flower: K.blush },
      { b: 5, kind: 'man', body: K.wine, gift: { s: [0.44, 0.4, 0.44], c: K.sea, r: K.gold, to: [0.62, 0.46, 0.3], ry: 0.3 } },
      { b: 4, kind: 'woman', body: K.night, accent: K.champ, gift: { s: [0.46, 0.36, 0.46], c: K.rani, r: K.gold, to: [0.72, 0, -0.42], ry: -0.4 } },
      { b: 3, kind: 'man', body: K.champ, accent: K.rani, gift: { s: [0.4, 0.44, 0.4], c: K.sea, r: K.gold } },
      { b: 2, kind: 'woman', body: K.blush, accent: K.rani, gift: { s: [0.48, 0.36, 0.48], c: K.ivory, r: K.rani } },
      { b: 1, kind: 'woman', body: K.champ, accent: K.rani, gift: { s: [0.4, 0.4, 0.4], c: K.sea, r: K.gold } },
      { b: 0, kind: 'man', body: K.night, accent: K.champ, gift: { s: [0.46, 0.38, 0.46], c: K.rani, r: K.gold } },
      { b: -1, kind: 'woman', body: K.wine, gift: { s: [0.42, 0.42, 0.42], c: K.ivory, r: K.rani } },
    ];
    guests.forEach((q, i) => { q.mesh = figure({ kind: q.kind, body: q.body, accent: q.accent, flower: q.flower, h: q.kind === 'man' ? 1.68 : 1.58 }); q.mesh.scale.setScalar(0.0001); g.add(q.mesh); q.when = T.guests + i * 0.014; });
    let gi = 0;
    gifts.forEach((f) => { f.i = gi++; giftBox.setColorAt(f.i, COL.set(f.c)); giftBow.setColorAt(f.i, COL.set(f.r)); f.when = T.gifts + f.i * 0.012; });
    guests.forEach((q) => { if (!q.gift) return; q.gift.i = gi++; giftBox.setColorAt(q.gift.i, COL.set(q.gift.c)); giftBow.setColorAt(q.gift.i, COL.set(q.gift.r)); });
    giftBox.instanceColor.needsUpdate = true; giftBow.instanceColor.needsUpdate = true;
    // friends at the tables (each stands in its own holder, so it drops in where it stands)
    const friends = [
      [-5.65, -1.45, 0.0, 'woman', '#0e7f8a', K.gold], [-7.0, -1.8, 0.56, 'man', K.wine, K.gold],
      [3.7, 3.5, 1.35, 'woman', K.night, K.gold], [5.95, 2.15, -0.35, 'man', K.champ, K.rani],
    ].map(([x, z, ry, kind, body, accent], i) => { const m = figure({ kind, body, accent, h: kind === 'man' ? 1.68 : 1.58 }); g.add(ch.drop(at(group(m), x, Y0, z, ry), T.friends + i * 0.015, { from: 3, dur: 0.13 })); return m; });

    /* ---------------------------------------------------------------- photographer, tripod and flash */
    const cam = new THREE.Group();
    [0, 1, 2].forEach((i) => { const an = i * TAU / 3 + Math.PI / 2; cam.add(rod(V(Math.cos(an) * 0.6, 0, Math.sin(an) * 0.6), V(0, 1.42, 0), 0.055, K.gold)); });
    const lens = cyl(0.25, 0.2, 0.36, K.night, 14); lens.rotation.x = -H; lens.position.set(0, 1.72, -0.2);
    const glass = cyl(0.16, 0.16, 0.05, '#7ee8d6', 12); glass.rotation.x = -H; glass.position.set(0, 1.72, -0.54);
    cam.add(at(rbox(0.8, 0.56, 0.5, K.ink, 0.1, 2), 0, 1.44, 0), lens, glass, at(rbox(0.36, 0.22, 0.24, K.ivory, 0.05), 0, 2.0, -0.04), at(cyl(0.08, 0.08, 0.07, K.rani, 8), 0.26, 2.0, 0.08));
    g.add(ch.pop(at(fuse(cam), CAM[0], CAM[1], CAM[2]), T.camera, { dur: 0.14 }));
    const snapper = figure({ kind: 'man', body: K.night, accent: K.champ, h: 1.72 });
    g.add(ch.drop(at(group(snapper), CAM[0], CAM[1], CAM[2] + 1.0, Math.PI), T.camera + 0.03, { from: 3, dur: 0.15 }));
    // the flash: a four-point star at the camera, a soft band of light that sweeps out across the ballroom floor and over the stage, the backdrop blooming behind the couple, and one light
    const starShape = new THREE.Shape();
    for (let i = 0; i < 8; i++) { const rr = i % 2 ? 0.17 : 1, an = (i / 8) * TAU; if (i) starShape.lineTo(Math.cos(an) * rr, Math.sin(an) * rr); else starShape.moveTo(rr, 0); }
    const star = new THREE.Mesh(new THREE.ShapeGeometry(starShape), new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff4dc').multiplyScalar(2.6), transparent: true, depthTest: false, depthWrite: false }));
    star.renderOrder = 21; star.position.set(CAM[0], CAM[1] + 2.12, CAM[2] - 0.12); star.quaternion.setFromUnitVectors(V(0, 0, 1), V(1, 1, 1).normalize()); g.add(star);
    const RING = [CAM[0], 3.9];                   // the sweep starts between the tripod and the stage
    const ringGeo = new THREE.CircleGeometry(1, 64).rotateX(-H);
    const ringBody = 'float r = clamp((length(vP.xz) * uR - (uR - 1.15)) / 1.15, 0.0, 1.0); k = pow(r, 2.0) * (1.0 - smoothstep(0.8, 1.0, r));';   // a band 1.15 units wide, brightest toward its leading edge
    const sweeps = [[Y0 + 0.1, [0, 0, EDGE, EDGE]], [YS + 0.08, [SX, SZ, 4.07, 2.12]]].map(([y, box]) => {
      const m = new THREE.Mesh(ringGeo, lightMat(ringBody, box, origin)); m.material.uniforms.uColor.value.set('#ffe9c4');
      m.position.set(RING[0], y, RING[1]); m.renderOrder = 7; m.visible = false; g.add(m); return m;
    });
    const flashLight = new THREE.PointLight('#fff1d8', 0, 13, 1.6); flashLight.position.set(SX, YS + 2.6, SZ + 2.9); g.add(flashLight);
    // the warmth of the lamps: it is what turns dusk into a party
    const glow = new THREE.PointLight('#ffbf73', 0.3, 17, 1.35); glow.position.set(SX - 0.7, YS + 4.4, SZ + 2.5); g.add(glow);

    /* ---------------------------------------------------------------- tables, sweets, plants, a welcome board */
    const lampMat = new THREE.MeshBasicMaterial({ color: '#ffc76a' }), lampBase = new THREE.Color('#ffc76a');
    const TABLES = [[-5.6, 0.5, 1, [[2.5, K.rani], [1.2, K.sea]]], [5.25, 3.65, 0.88, [[2.3, K.rani]]]];   // the front corner of the island is left clear for the boat
    TABLES.forEach(([x, z, k, pf], i) => {
      const [props, shade] = roundTable(lampMat, pf);
      g.add(ch.pop(at(group(props, shade), x, Y0, z, 0, k), T.tables + i * 0.05, { dur: 0.16 }));
    });
    // the sweets table along the back edge: a turning stand of laddus, a pyramid of pink and white sweets, jalebi
    const buffet = at(new THREE.Group(), 4.6, Y0, -6.3);
    const jalebi = [[-0.2, 0.1], [0.2, 0.05], [0, -0.22]].map(([x, z]) => at(part(new THREE.TorusGeometry(0.15, 0.05, 5, 10).rotateX(H), PAL.marigold), 1.15 + x, 1.1, z));
    const pyramid = [];
    [[3, 0], [2, 0.21], [1, 0.42]].forEach(([n, y]) => { for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) pyramid.push(at(part(new THREE.BoxGeometry(0.25, 0.2, 0.25).translate(0, 0.1, 0), (i + j + n) % 2 ? K.pink : K.ivory), -1.15 + (i - (n - 1) / 2) * 0.27, 1.07 + y, (j - (n - 1) / 2) * 0.27)); });
    buffet.add(ch.drop(fuse(group(
      rbox(3.6, 0.98, 1.3, K.champ, 0.1, 2), at(rbox(1.3, 1.0, 1.34, K.rani, 0.1, 2), 0, 0, 0), at(rbox(3.7, 0.06, 1.4, K.ivory, 0.03), 0, 0.97, 0),
      at(cyl(0.44, 0.44, 0.05, K.gold, 16), -1.15, 1.03, 0), at(cyl(0.42, 0.42, 0.05, K.gold, 16), 1.15, 1.03, 0), ...pyramid, ...jalebi,
    )), T.buffet, { from: 4, dur: 0.2 }));
    const stand = new THREE.Group();
    stand.add(fuse(group(cyl(0.3, 0.36, 0.08, K.gold, 16), at(cyl(0.05, 0.05, 1.25, K.gold, 8), 0, 0, 0), at(cyl(0.62, 0.62, 0.05, K.gold, 20), 0, 0.2, 0), at(cyl(0.45, 0.45, 0.05, K.gold, 18), 0, 0.62, 0), at(cyl(0.28, 0.28, 0.05, K.gold, 14), 0, 1.02, 0), at(orb(0.09, K.gold, 8, 6), 0, 1.3, 0)), brass()));
    const laddus = inst(pearl(0.13, true), mat(PAL.marigold, { rough: 0.85 }), 17);
    let li = 0;
    [[8, 0.46, 0.37], [6, 0.31, 0.79], [3, 0.15, 1.19]].forEach(([n, rr, y]) => { for (let i = 0; i < n; i++) put(laddus, li++, Math.cos(i / n * TAU) * rr, y, Math.sin(i / n * TAU) * rr, 1); });
    stand.add(laddus);
    buffet.add(ch.spin(at(group(stand), 0, 1.02, 0), T.buffet + 0.08, { dur: 0.18 })); g.add(buffet);

    [[-5.5, -3.6, 1.9, K.gold, 6], [4.95, -3.0, 1.45, K.gold, 6], [6.75, 0.0, 1.1, K.rani, 5]]
      .forEach(([x, z, h, pot, n], i) => g.add(ch.pop(at(plant(h, pot, K.leaf, n, 31 + i * 7), x, Y0, z), T.plants + i * 0.02, { dur: 0.14 })));

    // "S & T" on a little easel where the queue begins
    const board = new THREE.Group();
    board.add(fuse(group(at(rbox(2.3, 1.5, 0.12, K.gold, 0.1, 2), 0, 0.72, -0.05), at(rbox(2.06, 1.26, 0.12, K.ivory, 0.07, 2), 0, 0.84, 0.02), rod(V(-0.8, 0, 0.3), V(-0.6, 1.3, -0.12), 0.055, K.gold), rod(V(0.8, 0, 0.3), V(0.6, 1.3, -0.12), 0.055, K.gold), rod(V(0, 0, -0.75), V(0, 1.5, -0.12), 0.055, K.gold))));
    const sign = (c) => window.__content?.label(c, true) ?? c;   // admin override (docs/ADMIN.md): the couple's initials
    board.add(fuse(group(at(letter(sign('S'), 0.66, K.ink), -0.6, 1.14, 0.14), at(letter(sign('&'), 0.66, K.rani), 0.02, 1.14, 0.14), at(letter(sign('T'), 0.66, K.ink), 0.6, 1.14, 0.14))));
    board.rotation.x = -0.1;
    g.add(ch.drop(at(group(board), -5.9, Y0, 6.6, 0.15), T.board, { from: 3, dur: 0.2 }));

    /* ---------------------------------------------------------------- lights: strings on poles, across the top of the "14", and paper lanterns on the floor */
    const chain = [];                             // every bulb in the order the chase lights it: { im, i, c, x, y, z, s }
    const POLES = [[-7.05, 6.95, 4.6], [-7.05, 0.5, 5.6], [-7.05, -5.9, 6.6], [5.7, -7.12, 4.7]];
    POLES.forEach(([x, z, h], i) => g.add(ch.rise(at(fuse(group(cyl(0.2, 0.26, 0.14, K.gold, 12), cyl(0.07, 0.09, h, K.gold, 8), at(orb(0.15, K.gold, 10, 8), 0, h + 0.08, 0)), brass()), x, Y0, z), T.poles + i * 0.03, { dur: 0.16 })));
    const tip = (i) => V(POLES[i][0], Y0 + POLES[i][2], POLES[i][1]);
    const runs = [                                // from, to, bulbs, sag, light on the floor beneath
      [tip(0), tip(1), 9, 0.95, 1], [tip(1), tip(2), 9, 0.95, 1], [tip(2), V(NL + 1.2, NTOP + 0.1, NFACE - 0.5), 3, 0.3, 0],
      [V(NL + 1.55, NTOP + 0.14, NFACE - 0.3), V(NL + 2.15, NTOP + 0.14, NFACE - 0.3), 2, 0, 0],
      [V(lerp(NL + 3.25, NR - 0.62, 0.42), NTOP + 0.14, NFACE - 0.3), V(NR - 0.62, NTOP + 0.14, NFACE - 0.3), 4, 0, 0],   // along the short flat top of the 4
      [V(NR - 0.3, NTOP + 0.1, NFACE - 0.5), tip(3), 7, 0.8, 1],
    ];
    const BULB = ['#fff0c4', '#ffd27a', '#ffb7cf'];
    const pools = [];                             // light on the floor: { x, y, z, r, c, p (power), src (a bulb of the chain) | lamp }
    const wires = [];
    let nStr = 0; runs.forEach((r) => { nStr += r[2]; });
    const strings = inst(pearl(), new THREE.MeshBasicMaterial({ color: 0xffffff }), nStr, false);
    runs.forEach(([a, b, n, sag, onFloor], ri) => {
      const pts = [];
      for (let i = 0; i <= 14; i++) { const t = i / 14; pts.push(V(lerp(0, b.x - a.x, t), lerp(0, b.y - a.y, t) - Math.sin(Math.PI * t) * sag, lerp(0, b.z - a.z, t))); }
      if (sag > 0) { const w = at(part(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, 0.032, 5), '#0a4f55'), a.x, a.y, a.z); w.castShadow = false; g.add(w); wires.push([w, T.poles + 0.1 + ri * 0.03]); }
      for (let i = 0; i < n; i++) {
        const t = sag > 0 ? (i + 0.75) / (n + 0.5) : n === 1 ? 0.5 : i / (n - 1);
        const bulb = { im: strings, i: chain.length, c: new THREE.Color(BULB[chain.length % 3]), x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) - Math.sin(Math.PI * t) * sag - (sag > 0 ? 0.13 : 0), z: lerp(a.z, b.z, t), s: 0.14, lit: 0 };
        chain.push(bulb);
        if (onFloor) pools.push({ x: bulb.x, y: Y0 + 0.095, z: bulb.z, r: 1.3, c: bulb.c, p: 0.22, src: bulb });
      }
    });
    g.add(strings);
    asm.push((a) => { wires.forEach(([w, when]) => w.scale.setScalar(Math.max(0.0001, easeOutCubic(clamp((a - when) / 0.1))))); });
    // paper lanterns on the floor: down the right-hand and front edges of the island, then up both sides of the carpet to the stage
    const GLOBES = [[7.0, -3.7], [7.0, -1.6], [7.0, 1.25], [2.5, 7.0], [-1.3, 7.0], [-3.1, 7.0], [-6.6, QZ + 0.95], [-6.6, QZ - 0.95], [-4.9, QZ + 0.95], [-4.9, QZ - 0.95], [-3.2, QZ + 0.95], [-3.2, QZ - 0.95]];
    const globes = inst(new THREE.CylinderGeometry(0.62, 0.74, 1.15, 12, 1, true).translate(0, 0.76, 0), new THREE.MeshBasicMaterial({ color: 0xffffff }), GLOBES.length, false);
    // each lantern wears a brass foot and cap (same instance matrix, so a lantern pops in as one object)
    const globeCaps = inst(mergeGeometries([new THREE.CylinderGeometry(0.76, 0.84, 0.2, 10).translate(0, 0.1, 0), new THREE.CylinderGeometry(0.42, 0.7, 0.24, 10).translate(0, 1.45, 0)]), mat(K.gold, { rough: 0.34, metal: 0.8 }), GLOBES.length, false);
    GLOBES.forEach(([x, z], i) => {
      const lantern = { im: globes, i, c: new THREE.Color(i % 3 === 1 ? '#ffa9c4' : '#ffd488'), x, y: Y0 + 0.01, z, s: 0.3, globe: true, lit: 0 };
      chain.push(lantern);
      pools.push({ x, y: Y0 + 0.095, z, r: 1.6, c: lantern.c, p: 0.6, src: lantern });
    });
    g.add(globes, globeCaps);
    TABLES.forEach(([x, z, k]) => pools.push({ x, y: Y0 + 1.05 * k, z, r: 0.95 * k, c: lampBase, p: 0.5, lamp: true }));
    const N = chain.length;
    asm.push((a) => {
      chain.forEach((b, n) => { const k = Math.max(0.0001, easeOutBack(clamp((a - T.bulbs - (n / N) * 0.14) / 0.05))) * b.s; put(b.im, b.i, b.x, b.y, b.z, k); if (b.globe) globeCaps.setMatrixAt(b.i, M4); });
      strings.instanceMatrix.needsUpdate = true; globes.instanceMatrix.needsUpdate = true; globeCaps.instanceMatrix.needsUpdate = true;
    });
    // pools of light on the floor under the lanterns and the swags, and on the two tablecloths: one instanced mesh, lit bulb by bulb
    const poolMesh = inst(new THREE.PlaneGeometry(2, 2).rotateX(-H), lightMat('k = pow(max(0.0, 1.0 - length(vP.xz)), 1.8);', [0, 0, EDGE, EDGE], origin), pools.length, false);
    poolMesh.material.uniforms.uColor.value.set('#ffffff'); poolMesh.material.uniforms.uPower.value = 1; poolMesh.renderOrder = 5;
    pools.forEach((p, i) => { put(poolMesh, i, p.x, p.y, p.z, p.r); poolMesh.setColorAt(i, COL.setScalar(0)); });
    poolMesh.instanceMatrix.needsUpdate = true; g.add(poolMesh);

    /* ---------------------------------------------------------------- motion */
    const pose = { x: 0, y: 0, z: 0, ry: 0, air: 0 };
    const OFF = new THREE.Color('#52706c');       // a bulb that is not lit yet
    let lastA = -1, prevH = null, firedAt = -100, lampsLit = 0, lastAspect = 0, placed = false;

    return {
      group: g, choreo: ch,
      update({ a, d, time, frame }) {
        const still = !!(frame && frame.reduced);
        const t = still ? 0 : time;
        const h = pinned(d);
        if (frame && frame.aspect !== lastAspect) { lastAspect = frame.aspect; aim(frame.aspect); }
        if (!placed) { placed = true; g.updateWorldMatrix(true, false); origin.value.set(g.matrixWorld.elements[12], g.matrixWorld.elements[14]); }
        if (a !== lastA) { for (let i = 0; i < asm.length; i++) asm[i](a); lastA = a; }
        drawBlooms(t);

        // ---- beat one: the lights come on in a chase, left to right around the island, and the dusk turns warm
        const c = still ? 1 : clamp((h - CHASE[0]) / (CHASE[1] - CHASE[0])), head = c * (N + 3);
        let strung = 0, flames = 0;
        for (let n = 0; n < N; n++) {
          const b = chain[n], tw = Math.sin(t * 3.1 + n * 1.9);
          let lit = smooth(head - n);
          if (b.globe) {                          // lanterns are little flames: once lit they stay lit, even when the page scrolls back. No flare as the chase passes, so the level never drops after lighting; only a small flicker.
            lit = b.lit = Math.max(b.lit, lit); flames += lit;
            COL.copy(b.c).multiplyScalar(lerp(0.3, 1.5 + 0.1 * tw, lit));
          } else {
            b.lit = lit; strung += lit;
            const flare = c > 0 && c < 1 ? Math.max(0, 1 - Math.abs(head - n - 0.5) / 1.7) : 0, k = lit * 2.3 * (0.84 + 0.16 * tw) + flare * 1.6;
            COL.setRGB(b.c.r * k + OFF.r * (1 - lit), b.c.g * k + OFF.g * (1 - lit), b.c.b * k + OFF.b * (1 - lit));
          }
          b.im.setColorAt(b.i, COL);
        }
        strings.instanceColor.needsUpdate = true; globes.instanceColor.needsUpdate = true;
        strung /= nStr; flames /= GLOBES.length;
        lampsLit = Math.max(lampsLit, smooth((c - 0.45) / 0.5));              // the table lamps only ever brighten
        const warm = 0.42 * strung + 0.4 * flames + 0.18 * lampsLit;         // 0 at dusk, 1 with everything lit
        lampMat.color.copy(lampBase).multiplyScalar(0.3 + lampsLit * (1.35 + Math.sin(t * 2.2) * 0.04));
        for (let i = 0; i < pools.length; i++) { const p = pools[i], k = p.lamp ? lampsLit : p.src.lit; poolMesh.setColorAt(i, COL.copy(p.c).multiplyScalar(k * p.p * (1 + 0.05 * Math.sin(t * 2.6 + i * 1.7)))); }
        poolMesh.instanceColor.needsUpdate = true; poolMesh.visible = warm > 0.002;

        // ---- beat two: the flash. Scrolling past a mark fires it (in either direction); now and then the photographer takes one unprompted.
        let age = 10, power = 0;
        if (!still && a >= 1) {
          if (prevH !== null && Math.abs(h - prevH) < 0.2) for (let i = 0; i < FLASH.length; i++) if ((prevH < FLASH[i]) !== (h < FLASH[i])) firedAt = time;
          age = time - firedAt; power = 1;
          const idle = frac((time + 1.5) / 6) * 6;
          if (0.5 * pop(idle) > pop(age)) { age = idle; power = 0.5; }
        }
        prevH = h;
        const fl = power * pop(age), sweep = clamp(age / 0.8), fade = age < 0.8 ? power * Math.pow(1 - sweep, 1.5) : 0;
        flashLight.intensity = fl * 13;
        glow.intensity = 0.3 + warm * 11;
        archGlowMat.uniforms.uPower.value = warm * 0.2 + fl * 0.34; archGlow.visible = archGlowMat.uniforms.uPower.value > 0.002;
        star.scale.setScalar(fl > 0.002 ? 0.25 + fl * 1.75 : 0.0001); star.rotation.z = 0.4 + age * 1.6;
        for (let i = 0; i < sweeps.length; i++) { const m = sweeps[i], r = 0.9 + easeOutCubic(sweep) * 8.2; m.visible = fade > 0.002; m.scale.setScalar(r); m.material.uniforms.uR.value = r; m.material.uniforms.uPower.value = fade * 2.4; }
        const idleT = frac((t + 1.5) / 6) * 6, ready = idleT > 5.2 ? smooth((idleT - 5.2) / 0.7) : 1 - smooth(idleT / 0.7);
        snapper.rotation.x = ready * 0.16; snapper.position.y = Math.abs(Math.sin(t * 1.4)) * 0.02;
        groom.rotation.z = -0.03 - ready * 0.07 + Math.sin(t * 0.9) * 0.02; bride.rotation.z = 0.03 + ready * 0.07 + Math.sin(t * 0.9 + 1) * 0.02;
        groom.position.y = fl * 0.07; bride.position.y = fl * 0.07;

        // ---- beat three: the queue shuffles forward, twice
        const hq = still ? 0 : h;
        for (let j = 0; j < guests.length; j++) {
          const q = guests[j];
          const m1 = shuffled(hq, 0, q.b), s = q.b + m1 + shuffled(hq, 1, q.b + 1);
          const ta = clamp((a - q.when) / 0.06);
          let here = Math.min(1, ta * 4), fall = (1 - easeOutBounce(ta)) * 3;
          if (s < 1) {                            // the next guest in line pops onto the end of the carpet once it is free, with a little drop and a bounce
            const k = clamp(s);
            pose.x = SLOT[1][0]; pose.y = SLOT[1][1]; pose.z = SLOT[1][2]; pose.ry = SLOT[1][3]; pose.air = 0;
            here *= easeOutBack(clamp(k / 0.4)); fall += (1 - easeOutBounce(k)) * 1.5;
          } else poseAt(s, pose);
          const rest = 1 - pose.air, queued = s >= 1 && s <= 5 ? rest : 0, posing = Math.abs(s - 6) < 0.01 ? 1 : 0;
          const peek = Math.pow(Math.max(0, Math.sin(t * 0.9 - s * 0.85)), 8) * 0.2 * queued;
          const y = pose.y + fall + rest * Math.abs(Math.sin(t * 1.7 + j * 0.9)) * 0.035 + posing * fl * 0.07;
          q.mesh.position.set(pose.x, y, pose.z); q.mesh.rotation.set(0, pose.ry, Math.sin(t * 1.7 + j * 0.9) * 0.035 * rest + peek);
          q.mesh.scale.set(Math.max(0.0001, here) * (1 - pose.air * 0.05), Math.max(0.0001, here) * (1 + pose.air * 0.08), Math.max(0.0001, here) * (1 - pose.air * 0.05));
          if (!q.gift) continue;
          const f = q.gift; let gx = pose.x + Math.sin(pose.ry) * 0.5, gy = y + 0.34, gz = pose.z + Math.cos(pose.ry) * 0.5, gr = pose.ry, gk = Math.max(0.0001, here);
          if (s > 5 && f.to) {                    // handed over: the gift flies in an arc to the pile
            const fly = clamp((s - 5.18) / 0.62), e = fly * fly * (3 - 2 * fly);
            gx = lerp(gx, PILE[0] + f.to[0], e); gy = lerp(gy, PILE[1] + f.to[1], e) + Math.sin(Math.PI * fly) * 2.7; gz = lerp(gz, PILE[2] + f.to[2], e); gr = lerp(gr, f.ry + TAU, e);
            gk *= 1 + Math.sin(Math.PI * fly) * 0.25;
          }
          putGift(f.i, gx, gy, gz, f.s, gk, gr);
        }
        for (let i = 0; i < gifts.length; i++) { const f = gifts[i]; putGift(f.i, PILE[0] + f.p[0], PILE[1] + f.p[1], PILE[2] + f.p[2], f.s, Math.max(0.0001, easeOutBack(clamp((a - f.when) / 0.05))), f.ry); }
        giftBox.instanceMatrix.needsUpdate = true; giftBow.instanceMatrix.needsUpdate = true;

        // ---- life
        for (let i = 0; i < friends.length; i++) { const m = friends[i]; m.rotation.z = Math.sin(t * 1.3 + i * 2.1) * 0.05; m.position.y = Math.abs(Math.sin(t * 1.3 + i * 2.1)) * 0.03; }
        stand.rotation.y = t * 0.35;
      },
    };
  },
};
