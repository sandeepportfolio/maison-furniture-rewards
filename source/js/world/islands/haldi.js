// ISLAND 2 — Haldi (Pasupu). A sunlit red-oxide courtyard. In the middle a wide brass urli where marigold heads float in a
// golden-angle spiral around a lamp: one great flower that grows ring by ring as the page scrolls, inside a white lotus muggu
// that opens petal by petal. Bride and groom sit cross-legged on low planks beside it while an aunt and an uncle lean in to
// dab turmeric paste on them; turmeric is pounded on the beat, a toranam gate with banana plants stands behind the family
// and the giant 13 wears a garland.
import * as tk from '../toolkit.js';
const { THREE, PAL, mat, metal, glowMat, lathe, Choreo, TAU, rng, clamp, lerp, mergeGeometries, easeOutBack } = tk;

const GOLDEN = Math.PI * (3 - Math.sqrt(5));     // the golden angle: every flower head turns this far from the one before
const RAD = Math.PI / 180;
const FLOOR = 0.6;                               // height of the courtyard floor
const UX = 0.5, UZ = 1.4;                        // where the urli stands (the centre of the muggu)
const BEAT = 1.15;                               // seconds per beat: the pestle, the family and the sway share it

const INK = {
  floor: '#ff6a45', kerb: '#fff3d6', base: '#c9302c',
  num: '#fff3d6', numSide: '#0a774b', step: '#fff3d6',
  brass: '#f4b63a', water: '#0c7f78',
  orange: '#ff8a1c', yellow: '#ffd23f', red: '#f1452e', kumkum: '#d1203f', white: '#fff6e6', paste: '#ffc21a',
  leafA: '#5fbf4a', leafB: '#93d450', stalk: '#bfdc6e', mango: '#1f8f4e', hand: '#e6d94a', bud: '#9c2350',
  wood: '#a9683c', seat: '#8a4f2c', stone: '#f1d9a6', coconut: '#9a5b2c',
};
// the great flower, from its heart (lit by the lamp) to its kumkum rim: the ring that opens with the scroll is a new band of colour
const BANDS = [[7, '#ffd84a'], [21, '#ffae1f'], [37, '#ff7a14'], [52, '#e8402a']];

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0), FWD = new THREE.Vector3(0, 0, 1), CAM = new THREE.Vector3(1, 1, 1).normalize();   // CAM: toward the isometric camera
const back = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : easeOutBack(t));
const ramp = (v, a, b) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const V2 = (pts) => pts.map(([x, y]) => new THREE.Vector2(x, y));

/* ------------------------------------------------------------------ geometry helpers */
/** Bake a transform into a geometry (turn about y, then tilt). Returns the geometry. */
function place(geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1) {
  _e.set(rx, ry, rz); _q.setFromEuler(_e); _p.set(x, y, z);
  if (Array.isArray(s)) _s.set(s[0], s[1], s[2]); else _s.setScalar(s);
  return geo.applyMatrix4(_m.compose(_p, _q, _s));
}
/** Merge painted parts [[geometry, colour], …] into one mesh (one draw call) using vertex colours. A part's own shading is kept. */
function fuse(parts, material) {
  const geos = parts.map(([geo, color]) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const c = new THREE.Color(color), n = g.attributes.position.count, old = g.attributes.color, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const k = old ? old.getX(i) : 1; arr[i * 3] = c.r * k; arr[i * 3 + 1] = c.g * k; arr[i * 3 + 2] = c.b * k; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    if (g.attributes.uv) g.deleteAttribute('uv');
    return g;
  });
  const m = new THREE.Mesh(mergeGeometries(geos, false), material);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
/** A slab with rounded corners (plan view), bevelled edges, sitting on y = 0. */
function slabGeo(w, d, h, r, bevel = 0.07) {
  const hw = w / 2 - bevel, hd = d / 2 - bevel, rr = Math.max(0.02, r - bevel);
  const s = new THREE.Shape();
  s.moveTo(-hw + rr, -hd); s.lineTo(hw - rr, -hd); s.absarc(hw - rr, -hd + rr, rr, -Math.PI / 2, 0, false);
  s.lineTo(hw, hd - rr); s.absarc(hw - rr, hd - rr, rr, 0, Math.PI / 2, false);
  s.lineTo(-hw + rr, hd); s.absarc(-hw + rr, hd - rr, rr, Math.PI / 2, Math.PI, false);
  s.lineTo(-hw, -hd + rr); s.absarc(-hw + rr, -hd + rr, rr, Math.PI, Math.PI * 1.5, false);
  const geo = new THREE.ExtrudeGeometry(s, { depth: h - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6 });
  geo.rotateX(-Math.PI / 2); geo.translate(0, bevel, 0);
  return geo;
}
/**
 * A marigold head, radius 1, sitting on y = 0: a dome of three scalloped tiers of petals (ten to a tier, each tier turned half
 * a petal from the one below). Vertex colours make the petal tips lighter than the folds between them. 180 triangles.
 */
function marigoldGeo() {
  const S = 20, pos = [], col = [], idx = [];
  // each ring: radius, height, how deep the folds between petals go, turn (in petals), tint on the tips, tint in the folds
  const RINGS = [[0.8, 0, 0, 0, 0.7, 0.7], [1, 0.2, 0.22, 0, 1.16, 0.88], [0.66, 0.31, 0, 0, 0.76, 0.76], [0.78, 0.48, 0.22, 0.5, 1.16, 0.9], [0.47, 0.67, 0.24, 0, 1.14, 0.94]];
  RINGS.forEach(([r, y, fold, turn, tip, deep]) => {
    for (let j = 0; j < S; j++) {
      const a = (j / S) * TAU, w = 0.5 + 0.5 * Math.cos((j / 2 - turn) * TAU), rr = r * (1 - fold * (1 - w)), k = lerp(deep, tip, w);
      pos.push(Math.cos(a) * rr, y - (fold ? 0.03 * w : 0), Math.sin(a) * rr); col.push(k, k, k);
    }
  });
  const top = (RINGS.length - 1) * S, apex = RINGS.length * S;
  pos.push(0, 0.75, 0); col.push(1, 1, 1);
  for (let k = 0; k < RINGS.length - 1; k++) for (let j = 0; j < S; j++) {
    const a = k * S + j, b = k * S + (j + 1) % S;
    idx.push(a, a + S, b, b, a + S, b + S);
  }
  for (let j = 0; j < S; j++) idx.push(top + j, apex, top + (j + 1) % S);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx); geo.computeVertexNormals();
  return geo;
}
/** A ruffled pom for garlands, radius 1, centred. */
function pomGeo() {
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const p = geo.attributes.position, col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = Math.sin(x * 7.1) * Math.sin(y * 6.3 + 1) * Math.sin(z * 8.2 + 2);
    p.setXYZ(i, x * (1 + n * 0.16), y * 0.86 * (1 + n * 0.16), z * (1 + n * 0.16));
    const k = 0.96 + n * 0.2; col[i * 3] = k; col[i * 3 + 1] = k; col[i * 3 + 2] = k;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}
/** A leaf-shaped lens in the XY plane: base at the origin, tip at +y. */
function lensGeo(len, wid) {
  const s = new THREE.Shape(), w = wid * 0.67;
  s.moveTo(0, 0); s.bezierCurveTo(w, len * 0.22, w * 0.9, len * 0.7, 0, len); s.bezierCurveTo(-w * 0.9, len * 0.7, -w, len * 0.22, 0, 0);
  return new THREE.ShapeGeometry(s, 5);
}
/** The outline of a lotus petal lying on the floor: base at the origin, tip at +x, length 1. */
function petalOutlineGeo() {
  const s = new THREE.Shape();
  s.moveTo(0, 0); s.bezierCurveTo(0.16, 0.46, 0.68, 0.4, 1, 0); s.bezierCurveTo(0.68, -0.4, 0.16, -0.46, 0, 0);
  const h = new THREE.Path();
  h.moveTo(0.21, 0); h.bezierCurveTo(0.3, 0.26, 0.62, 0.23, 0.8, 0); h.bezierCurveTo(0.62, -0.23, 0.3, -0.26, 0.21, 0);
  s.holes.push(h);
  return new THREE.ShapeGeometry(s, 8).rotateX(-Math.PI / 2);
}
/** A soft round glow that fades to nothing at its edge (vertex alpha), radius 1, in the XY plane. */
function haloGeo() {
  const geo = new THREE.CircleGeometry(1, 28), n = geo.attributes.position.count, col = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { col[i * 4] = 1; col[i * 4 + 1] = 1; col[i * 4 + 2] = 1; col[i * 4 + 3] = i === 0 ? 1 : 0; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
  return geo;
}
/** A banana leaf: a broad paddle that rises at `lift` and bends over by `droop` (radians). Root at the origin, reaching along +z. */
function leafGeo(len, wid, lift, droop) {
  const SEG = 7, geo = new THREE.PlaneGeometry(1, 1, 2, SEG), p = geo.attributes.position;
  const cz = [0], cy = [0];
  for (let i = 1; i <= SEG; i++) { const ang = lift - droop * ((i - 0.5) / SEG); cz.push(cz[i - 1] + Math.cos(ang) * len / SEG); cy.push(cy[i - 1] + Math.sin(ang) * len / SEG); }
  for (let i = 0; i < p.count; i++) {
    const side = p.getX(i) * 2, v = p.getY(i) + 0.5, k = Math.round(v * SEG);
    const w = wid * 0.5 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.06 + v * 0.94)), 0.55);
    p.setXYZ(i, side * w, cy[k] + Math.abs(side) * w * 0.38, cz[k]);
  }
  geo.computeVertexNormals();
  return geo;
}
/**
 * A banana plant as one mesh: stalk, one young upright leaf and an arching leaf toward each compass bearing in `bearings`
 * (degrees; 0 = +z, 90 = +x; or [degrees, length]), and optionally a hand of bananas with its bud hanging toward `bunch` (degrees).
 */
function bananaPlant(h, seed, bearings, bunch, material) {
  const r = rng(seed), parts = [], stalkH = h * 0.56;
  parts.push([place(new THREE.CylinderGeometry(0.15, 0.27, stalkH, 10, 1), 0, stalkH / 2, 0), INK.stalk]);
  parts.push([place(leafGeo(h * 0.56, h * 0.2, 1.42, 0.5), 0, stalkH - 0.08, 0, 0, 0.9, 0), INK.leafB]);
  bearings.forEach((b, i) => {
    const deg = Array.isArray(b) ? b[0] : b, big = (0.86 + r() * 0.26) * (Array.isArray(b) ? b[1] : 1);
    const geo = leafGeo(h * 0.6 * big, h * 0.24 * big, 0.9 + r() * 0.4, 1.45 + r() * 0.5);
    parts.push([place(geo, 0, stalkH - 0.08, 0, 0, deg * RAD, 0), i % 2 ? INK.leafB : INK.leafA]);
  });
  if (bunch !== null && bunch !== undefined) {
    const dx = Math.sin(bunch * RAD) * 0.44, dz = Math.cos(bunch * RAD) * 0.44;
    for (let j = 0; j < 3; j++) parts.push([place(new THREE.IcosahedronGeometry(0.31 - j * 0.05, 1), dx, stalkH - 0.5 - j * 0.3, dz, 0, 0, 0, [1, 0.64, 1]), INK.hand]);
    parts.push([place(new THREE.ConeGeometry(0.14, 0.4, 8), dx, stalkH - 1.5, dz, Math.PI, 0, 0), INK.bud]);
  }
  return fuse(parts, material);
}
/**
 * A brass lamp whose flame wears a soft glow: a floating diya (h = 0) or a tall deepa stambham.
 * userData: flame, core (they flicker), halo (the glow), tip (height of the flame's heart).
 */
function deepam(h, brass, glow) {
  const g = new THREE.Group();
  const top = Math.max(0, h - 0.5);
  const pts = h > 0
    ? [[0, 0], [0.46, 0], [0.5, 0.08], [0.24, 0.2], [0.1, 0.36], [0.1, top - 0.52], [0.2, top - 0.44], [0.1, top - 0.36], [0.1, top - 0.14], [0.36, top + 0.04], [0.46, top + 0.2], [0.4, top + 0.24], [0, top + 0.14]]
    : [[0, 0], [0.22, 0], [0.4, 0.13], [0.46, 0.24], [0.4, 0.27], [0, 0.17]];
  g.add(lathe(pts, brass, 20));
  const fg = new THREE.LatheGeometry(V2([[0, 0], [0.09, 0.05], [0.125, 0.16], [0.09, 0.3], [0.035, 0.42], [0, 0.48]]), 12);
  const flame = new THREE.Mesh(fg, glowMat('#ffb347', 3.2)); flame.position.y = top + 0.2;
  const core = new THREE.Mesh(fg, glowMat('#fff3c4', 4)); core.position.y = top + 0.23; core.scale.setScalar(0.5);
  const halo = new THREE.Mesh(haloGeo(), glow); halo.name = 'halo';
  halo.position.set(0, top + 0.42, 0); halo.quaternion.setFromUnitVectors(FWD, CAM);
  g.add(flame, core, halo);
  g.userData.flame = flame; g.userData.core = core; g.userData.halo = halo; g.userData.tip = top + 0.42;
  return g;
}
/**
 * A seated peg doll (cross-legged, hands on the knees), about 1.55 tall, facing +z, in the same family as tk.person.
 * Everything painted is one mesh; the zari hem is brass.
 */
function sitter(kind, body, accent, material) {
  const bride = kind === 'bride', parts = [];
  const ballGeo = (r, w = 12, h = 9) => new THREE.SphereGeometry(r, w, h);
  // the lap: a wide cushion of cloth with a knee out to each side and one foot peeping from under it
  parts.push([place(new THREE.LatheGeometry(V2([[0, 0], [0.5, 0], [0.6, 0.09], [0.58, 0.22], [0.4, 0.34], [0, 0.38]]), 20), 0, 0, 0.04, 0, 0, 0, [1.12, 1, 0.95]), body]);
  [-1, 1].forEach((s) => parts.push([place(ballGeo(0.25), s * 0.42, 0.2, 0.3, 0, 0, 0, [1.05, 0.8, 1.15]), body]));
  parts.push([place(ballGeo(0.11, 8, 6), 0.08, 0.11, 0.6, 0, 0, 0, [1.3, 0.7, 1]), PAL.skin]);
  // torso, then an arm down to each knee
  parts.push([new THREE.LatheGeometry(V2([[0.4, 0.2], [0.4, 0.42], [0.31, 0.86], [0.25, 0.99], [0, 1.02]]), 20), body]);
  [-1, 1].forEach((s) => {
    parts.push([place(new THREE.CapsuleGeometry(0.085, 0.44, 3, 8), s * 0.37, 0.66, 0.21, -0.6, 0, s * 0.2), PAL.skin]);
    parts.push([place(ballGeo(0.105, 8, 6), s * 0.43, 0.43, 0.38), PAL.skin]);
    parts.push([place(ballGeo(0.13, 8, 6), s * 0.3, 0.88, 0.05), bride ? accent : body]);            // a short sleeve
  });
  parts.push([place(new THREE.TorusGeometry(0.31, 0.05, 6, 20).rotateX(Math.PI / 2), 0, 0.72, 0, 0, 0, 0.5), accent]);   // sash / pallu
  parts.push([place(new THREE.TorusGeometry(0.3, 0.075, 6, 18).rotateX(Math.PI / 2), 0, 0.9, 0.03, 0.35, 0, 0), bride ? PAL.marigold : INK.white]);   // garland
  parts.push([place(ballGeo(0.3, 16, 12), 0, 1.25, 0.03), PAL.skin]);
  if (bride) {
    parts.push([place(ballGeo(0.314, 16, 12), 0, 1.285, -0.05, 0, 0, 0, [1, 0.96, 0.96]), PAL.hair]);
    parts.push([place(ballGeo(0.15, 10, 8), 0, 1.37, -0.3), PAL.hair]);
    parts.push([place(new THREE.TorusGeometry(0.125, 0.05, 6, 12), 0, 1.37, -0.335), INK.white]);
  } else {
    parts.push([place(ballGeo(0.31, 16, 12), 0, 1.335, -0.035, 0, 0, 0, [1, 0.82, 1]), PAL.hair]);
  }
  const g = new THREE.Group();
  g.add(fuse(parts, material));
  const hem = tk.torus(0.6, 0.05, metal(accent)); hem.position.set(0, 0.07, 0.04); hem.scale.set(1.12, 1, 0.95); g.add(hem);
  return g;
}

export default {
  id: 'haldi',
  theme: { top: '#ffd95e', bottom: '#ffa82b', glow: '#fff4c4', grid: '#b3340b', gridAlpha: 0.07, ground: '#ffe9a8', shadow: '#b5560a', sun: '#fff8e8', sunPower: 2.2, hemiPower: 0.8, bloom: 0.12 },
  focus: { size: 27.5, minWidth: 23.4, offset: [0, 1.95, 0] },
  overlay: { petals: 0.35, dust: 0, colors: ['#ff8a1c', '#ffd23f', '#ff5a36'], light: 1.0 },
  // a very slow rise while the island holds (it must stay near zero on arrival: the world applies it at once)
  pan: (h) => [h * 0.22, 0, h * 0.22],

  build({ quality }) {
    const g = new THREE.Group(); const ch = new Choreo();
    const BRASS = mat(INK.brass, { rough: 0.36, metal: 0.45 });
    const clay = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0, side: THREE.DoubleSide });   // painted, fused props
    const bloomMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 });                    // instanced flowers
    const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffc46b'), vertexColors: true, transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending });
    const chalk = mat(INK.white, { rough: 0.9 });
    const solid = (geo, material, cast = true) => { const m = new THREE.Mesh(geo, typeof material === 'string' ? mat(material) : material); m.castShadow = cast; m.receiveShadow = true; return m; };
    const put = (obj, x, y, z, ry = 0) => { obj.position.set(x, y, z); obj.rotation.y = ry; return obj; };
    const named = (obj, name) => { obj.name = name; return obj; };

    /* ---------------------------------------------------------------- the courtyard: three stacked slabs */
    g.add(ch.pop(named(solid(slabGeo(15, 15, 0.3, 1.1), INK.base), 'slab'), 0, { dur: 0.2 }));
    g.add(ch.pop(put(solid(slabGeo(14.6, 14.6, 0.16, 0.95, 0.05), INK.kerb), 0, 0.27, 0), 0.03, { dur: 0.2 }));
    g.add(ch.pop(put(solid(slabGeo(14.0, 14.0, 0.2, 0.7, 0.05), INK.floor), 0, 0.4, 0), 0.06, { dur: 0.2 }));

    /* ---------------------------------------------------------------- the giant 13 on its step, wearing a garland */
    const NX = -0.4, NZ = -5.85, STEP = 0.4;
    const num = tk.text3d('13', { size: 5.6, depth: 1.35, color: mat(INK.num, { rough: 0.62 }), side: mat(INK.numSide, { rough: 0.62 }), tracking: 0.05 });
    num.position.set(NX, FLOOR + STEP, NZ); num.name = 'numeral';
    g.add(ch.pop(put(named(solid(slabGeo(num.userData.width + 1.0, 2.0, STEP, 0.5), INK.step), 'step'), NX, FLOOR, NZ), 0.12, { dur: 0.16 }));
    num.updateMatrixWorld(true);
    const b1 = new THREE.Box3().setFromObject(num.userData.chars[0]), b3 = new THREE.Box3().setFromObject(num.userData.chars[1]);
    // the digits live inside text3d's scaled group, so the height they fall from is given in its (font) units
    ch.stagger(num.userData.chars, 0.16, 0.08, 'drop', { from: 8 / num.children[0].scale.x, dur: 0.2 });
    g.add(num);

    /* ---------------------------------------------------------------- garlands: every bead on the island is one instanced mesh */
    const beadList = [];
    const swag = (ax, ay, az, bx, by, bz, n, sag, t0, t1, swx, swz, colors, r = 0.17) => {
      for (let i = 0; i < n; i++) {
        const k = n === 1 ? 0.5 : i / (n - 1), hang = Math.sin(Math.PI * k);
        beadList.push({ x: lerp(ax, bx, k), y: lerp(ay, by, k) - hang * sag, z: lerp(az, bz, k), sx: swx, sz: swz, w: hang, ph: k * 2.4 + ax, r, t: lerp(t0, t1, k), col: colors[i % colors.length] });
      }
    };
    const tassel = (x, y, z, n, gap, t0, swx, swz, colors, r = 0.15) => {
      for (let i = 0; i < n; i++) {
        const last = i === n - 1;
        beadList.push({ x, y: y - (i + 0.6) * gap - (last ? 0.05 : 0), z, sx: swx, sz: swz, w: 0.3 + (i + 1) / n, ph: x * 0.7 + z * 0.9, r: last ? r * 1.45 : r, t: t0 + i * 0.012, col: last ? INK.white : colors[i % colors.length] });
      }
    };
    // the numeral's garland hangs on the 1 alone: swung across both digits it covered the top of the 3, and "13" read as "15"
    const gy = b1.max.y - 0.02, gz = b1.max.z + 0.2, gax = b1.min.x + 0.5, gbx = b1.max.x - 0.3;
    swag(gax, gy, gz, gbx, gy, gz, 11, 0.9, 0.84, 0.95, 1, 0.25, [INK.orange, INK.yellow, INK.orange, INK.white]);
    tassel(gax, gy, gz, 3, 0.36, 0.83, 1, 0.25, [INK.yellow, INK.orange]);
    tassel(gbx, gy, gz, 3, 0.36, 0.95, 1, 0.25, [INK.yellow, INK.orange]);

    /* ---------------------------------------------------------------- the toranam gate along the back-left edge, a banana plant tied to each post */
    const GX = -6.45, GZ0 = -3.4, GZ1 = 5.6, GH = 4.9, GY = 4.5;
    const gateParts = [];
    [GZ0, GZ1].forEach((z) => {
      gateParts.push([place(new THREE.LatheGeometry(V2([[0, 0], [0.34, 0], [0.34, 0.26], [0.19, 0.36], [0.16, GH - 0.2], [0.26, GH - 0.1], [0.26, GH], [0, GH]]), 12), GX, 0, z), INK.wood]);
      gateParts.push([place(new THREE.CylinderGeometry(0.36, 0.36, 0.2, 12), GX, 0.12, z), INK.red]);
      gateParts.push([place(new THREE.CylinderGeometry(0.2, 0.2, 0.22, 12), GX, 1.5, z), INK.white]);
      gateParts.push([place(new THREE.IcosahedronGeometry(0.27, 1), GX, GH + 0.2, z), INK.yellow]);
    });
    gateParts.push([place(new THREE.CylinderGeometry(0.12, 0.12, GZ1 - GZ0 + 0.9, 8), GX, GY + 0.06, (GZ0 + GZ1) / 2, Math.PI / 2, 0, 0), INK.wood]);
    const gate = named(put(fuse(gateParts, clay), 0, FLOOR, 0), 'gate');
    g.add(ch.rise(gate, 0.34, { dur: 0.18 }));
    const GM = (GZ0 + GZ1) / 2, gcols = [INK.orange, INK.red, INK.orange, INK.white];
    swag(GX, FLOOR + GY - 0.2, GZ0 + 0.2, GX, FLOOR + GY - 0.2, GM, 15, 1.2, 0.6, 0.67, 1, 0.2, gcols);
    swag(GX, FLOOR + GY - 0.2, GM, GX, FLOOR + GY - 0.2, GZ1 - 0.2, 15, 1.2, 0.67, 0.74, 1, 0.2, gcols);
    [GZ0 + 0.2, GM, GZ1 - 0.2].forEach((z, i) => tassel(GX, FLOOR + GY - 0.25, z, 4, 0.36, 0.62 + i * 0.05, 1, 0.3, [INK.yellow, INK.orange]));

    const beads = new THREE.InstancedMesh(pomGeo(), bloomMat, beadList.length);
    beadList.forEach((b, i) => beads.setColorAt(i, _c.set(b.col)));
    beads.instanceColor.needsUpdate = true; beads.castShadow = true; beads.receiveShadow = true; beads.frustumCulled = false; beads.name = 'beads';
    g.add(beads);

    // mango leaves hanging from the crossbar
    const NL = 23;
    const mango = new THREE.InstancedMesh(lensGeo(1.12, 0.5).rotateZ(Math.PI).rotateY(Math.PI / 2), mat('#ffffff', { rough: 0.8, side: THREE.DoubleSide }), NL);
    for (let i = 0; i < NL; i++) mango.setColorAt(i, _c.set(i % 2 ? INK.mango : INK.leafA));
    mango.instanceColor.needsUpdate = true; mango.castShadow = true; mango.frustumCulled = false; mango.name = 'mango';
    g.add(mango);

    // a parrot on the crossbar, looking down at the urli
    const parrot = fuse([
      [place(new THREE.SphereGeometry(0.2, 10, 8), 0, 0.3, 0, 0.45, 0, 0, [0.9, 1.3, 0.9]), '#35b862'],
      [place(new THREE.SphereGeometry(0.15, 10, 8), 0, 0.6, 0.1), '#4fcf73'],
      [place(new THREE.ConeGeometry(0.07, 0.17, 8), 0, 0.57, 0.26, 2.0, 0, 0), INK.red],
      [place(new THREE.ConeGeometry(0.09, 0.62, 8), 0, 0.02, -0.26, 2.55, 0, 0), INK.mango],
      [place(new THREE.SphereGeometry(0.13, 8, 6), 0, 0.3, -0.06, 0.45, 0, 0, [1.15, 1.25, 0.8]), INK.mango],
    ], clay);
    parrot.scale.setScalar(1.35);
    const perch = new THREE.Group(); perch.add(parrot);
    g.add(ch.drop(put(perch, GX, FLOOR + GY + 0.17, 3.3, Math.PI / 2 - 0.5), 0.76, { from: 3, dur: 0.14 }));

    // Leaves are aimed by hand: none toward the numeral (green on green), none over the family's heads, and none past the
    // platform's left corner, so the corners stay the widest points of the island.
    const plants = [
      named(put(bananaPlant(4.0, 11, [8, 52, 196, 240, 286, 330], null, clay), GX + 0.05, FLOOR, GZ0 - 0.62), 'plantBack'),
      named(put(bananaPlant(3.6, 23, [0, 45, [92, 0.8], 225, 270, [318, 0.78]], 62, clay), -5.8, FLOOR, GZ1 + 0.6), 'plantFront'),
    ];
    ch.stagger(plants, 0.4, 0.04, 'rise', { dur: 0.2 }); plants.forEach((p) => g.add(p));

    /* ---------------------------------------------------------------- the urli: brass bowl, water, a lamp at the heart, the spiral of marigolds */
    const urli = new THREE.Group(); urli.name = 'urli';
    urli.add(lathe([[0, 0], [1.72, 0], [1.8, 0.1], [1.72, 0.22], [2.05, 0.36], [2.76, 0.74], [3.02, 1.04], [3.1, 1.17], [3.0, 1.25], [2.86, 1.15], [2.74, 0.98], [0, 0.94]], BRASS, 48));
    urli.add(put(solid(new THREE.CircleGeometry(2.78, 40).rotateX(-Math.PI / 2), mat(INK.water, { rough: 0.3 }), false), 0, 1.04, 0));
    [1, -1].forEach((s) => {    // ring handles on the two sides that face the viewer's left and right
      const hd = solid(new THREE.TorusGeometry(0.4, 0.095, 8, 18), BRASS);
      hd.position.set(s * 2.2, 0.78, -s * 2.2); hd.rotation.y = Math.PI * 0.75;
      urli.add(hd);
    });
    urli.position.set(UX, FLOOR, UZ);
    g.add(ch.drop(urli, 0.26, { from: 6, dur: 0.2 }));

    const diya = put(deepam(0, BRASS, glow), 0, 1.04, 0); diya.scale.setScalar(1.25);
    const diyaHold = new THREE.Group(); diyaHold.add(diya); urli.add(ch.pop(diyaHold, 0.9, { dur: 0.1 }));
    const diyaLight = new THREE.PointLight('#ffb054', 0, 4.6, 2); diyaLight.position.set(UX, FLOOR + 1.04 + 0.85, UZ); g.add(diyaLight);

    // N0 heads are there on arrival, held close like a flower not yet open; with the scroll the flower spreads from the heart
    // outward and the kumkum rim opens one head at a time
    const N = BANDS[BANDS.length - 1][0], N0 = BANDS[2][0], R0 = 0.28 * 3, HEADS = [];
    const heads = new THREE.InstancedMesh(marigoldGeo(), bloomMat, N);
    for (let i = 0; i < N; i++) {
      const r = 0.28 * Math.sqrt(i + 9), ang = i * GOLDEN, band = BANDS.findIndex((b) => i < b[0]);
      // t: when it opens (scroll, rim only), w: when the swell reaches it, s: full size (they touch their neighbours)
      HEADS.push({ cx: Math.cos(ang), cz: Math.sin(ang), r, ang, t: 0.3 + ((i - N0) / (N - N0)) * 0.3, w: 0.08 + ((r - R0) / 1.4) * 0.42, s: lerp(0.295, 0.325, i / N) });
      heads.setColorAt(i, _c.set(BANDS[band][1]));
    }
    heads.instanceColor.needsUpdate = true; heads.castShadow = true; heads.receiveShadow = true; heads.frustumCulled = false; heads.name = 'heads';
    const spiral = new THREE.Group(); spiral.add(heads); spiral.position.set(UX, FLOOR + 1.04, UZ);
    g.add(spiral);

    /* ---------------------------------------------------------------- the muggu: a white lotus drawn on the floor around the urli */
    // A complete figure with nothing standing on it: a ring, sixteen petals that open in pairs from where the couple sit,
    // a dot between every two petals and, last, two small dots beside each. The couple's planks flank the petal at 168.75 degrees.
    const MY = FLOOR + 0.012, NP = 16, PETAL_R = 3.66, PETAL_L = 0.9, HOME = 168.75 * RAD;
    const ring0 = put(solid(new THREE.RingGeometry(3.38, 3.52, 64).rotateX(-Math.PI / 2), chalk, false), UX, MY, UZ);
    g.add(ch.pop(ring0, 0.3, { dur: 0.14 }));
    const lotus = new THREE.InstancedMesh(petalOutlineGeo(), chalk, NP);
    lotus.receiveShadow = true; lotus.frustumCulled = false; lotus.name = 'lotus'; g.add(lotus);
    const away = (th) => Math.abs(Math.atan2(Math.sin(th - HOME), Math.cos(th - HOME))) / Math.PI;      // 0 beside the couple … 1 across the urli
    const PETALS = [], DOTS = [];
    for (let i = 0; i < NP; i++) {
      const th = ((i + 0.5) / NP) * TAU, tb = (i / NP) * TAU;
      PETALS.push({ th, t: 0.05 + away(th) * 0.32 });
      DOTS.push({ x: UX + Math.cos(tb) * 4.2, z: UZ + Math.sin(tb) * 4.2, r: 0.15, t: 0.84 + away(tb) * 0.09, d: 0.05, onA: true });
      [-0.078, 0.078].forEach((o) => DOTS.push({ x: UX + Math.cos(tb + o) * 4.46, z: UZ + Math.sin(tb + o) * 4.46, r: 0.085, t: 0.5 + away(tb) * 0.24, d: 0.06, onA: false }));
    }
    const dots = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2), chalk, DOTS.length);
    dots.receiveShadow = true; dots.frustumCulled = false; dots.name = 'dots'; g.add(dots);
    const drawMuggu = (bloom, a) => {
      for (let i = 0; i < NP; i++) {
        const p = PETALS[i], k = back(clamp((bloom - p.t) / 0.08));
        _e.set(0, -p.th, 0); _q.setFromEuler(_e);
        _p.set(UX + Math.cos(p.th) * PETAL_R, MY, UZ + Math.sin(p.th) * PETAL_R); _s.set(Math.max(0.0001, PETAL_L * k), 1, Math.max(0.0001, PETAL_L * 1.3 * k));
        lotus.setMatrixAt(i, _m.compose(_p, _q, _s));
      }
      lotus.instanceMatrix.needsUpdate = true;
      _q.identity();
      for (let i = 0; i < DOTS.length; i++) {
        const d = DOTS[i], k = Math.max(0.0001, d.r * back(clamp(((d.onA ? a : bloom) - d.t) / d.d)));
        _p.set(d.x, MY, d.z); _s.set(k, 1, k); dots.setMatrixAt(i, _m.compose(_p, _q, _s));
      }
      dots.instanceMatrix.needsUpdate = true;
    };
    drawMuggu(0, 0);

    /* ---------------------------------------------------------------- props, all standing clear of the muggu */
    // The world's boat sails along the right edge (local x about 6.5) while the island assembles, so the tall props keep
    // inside x = 5.5 and each one pops in just after the boat has passed it.
    // the tall lamp in the right corner
    const stambham = named(put(deepam(2.7, BRASS, glow), 5.4, FLOOR, -6.0), 'stambham');
    g.add(ch.pop(stambham, 0.64, { dur: 0.14 }));
    const lampLight = new THREE.PointLight('#ffb054', 0, 5.5, 2); lampLight.position.set(5.4, FLOOR + 3.0, -6.0); g.add(lampLight);

    // the kalasham on a bed of turmeric rice, between the lamp and the mortar: nothing tall stands in front of the muggu
    const kal = new THREE.Group(); kal.name = 'kalasham';
    kal.add(lathe([[0, 0.12], [0.3, 0.12], [0.36, 0.18], [0.66, 0.44], [0.72, 0.68], [0.58, 0.94], [0.36, 1.06], [0.35, 1.12], [0.5, 1.2], [0.44, 1.24], [0, 1.22]], BRASS, 24));
    const kalParts = [[new THREE.LatheGeometry(V2([[0, 0], [0.84, 0], [0.9, 0.07], [0.66, 0.15], [0, 0.17]]), 20), INK.yellow]];
    for (let i = 0; i < 6; i++) kalParts.push([place(lensGeo(0.8, 0.36), 0, 1.16, 0, 0.82, (i / 6) * TAU + 0.3, 0), i % 2 ? INK.mango : INK.leafA]);
    kalParts.push([place(new THREE.SphereGeometry(0.37, 12, 9), 0, 1.56, 0, 0, 0, 0, [1, 1.1, 1]), INK.coconut]);
    kalParts.push([place(new THREE.ConeGeometry(0.13, 0.3, 8), 0, 2.02, 0), INK.coconut]);
    kalParts.push([place(new THREE.TorusGeometry(0.43, 0.1, 6, 14), 0, 1.12, 0, Math.PI / 2, 0, 0), INK.kumkum]);
    kal.add(fuse(kalParts, clay));
    g.add(ch.pop(put(kal, 5.5, FLOOR, -3.9), 0.7, { dur: 0.12 }));

    // the tray of turmeric, kumkum and rice flour, and the little bowl of paste by the bride's knee
    const trayGeos = [new THREE.LatheGeometry(V2([[0, 0], [1.16, 0], [1.28, 0.1], [1.22, 0.14], [1.12, 0.07], [0, 0.07]]), 28)], heapParts = [];
    [[INK.yellow, 1.1], [INK.kumkum, 3.2], [INK.white, 5.3]].forEach(([c, a2]) => {
      const x = Math.cos(a2) * 0.6, z = Math.sin(a2) * 0.6;
      trayGeos.push(place(new THREE.LatheGeometry(V2([[0, 0.06], [0.26, 0.06], [0.5, 0.3], [0.52, 0.38], [0.46, 0.38], [0.42, 0.3], [0, 0.26]]), 16), x, 0, z));
      heapParts.push([place(new THREE.LatheGeometry(V2([[0.43, 0.3], [0.3, 0.5], [0.13, 0.7], [0.04, 0.76], [0, 0.76]]), 12), x, 0, z), c]);
    });
    const tray = new THREE.Group(); tray.name = 'tray';
    tray.add(solid(mergeGeometries(trayGeos, false), BRASS));
    const heaps = fuse(heapParts, clay); tray.add(ch.pop(heaps, 0.6, { dur: 0.1 }));
    put(tray, -3.0, FLOOR, 5.9); tray.scale.setScalar(0.75);
    g.add(ch.pop(tray, 0.56, { dur: 0.14 }));

    // turmeric is pounded in a stone mortar; the long pestle leans toward the woman who works it
    const MX = 5.25, MZ = -0.9, MS = 0.85, TILT = 0.24, PD = 1.12;
    const mortar = fuse([
      [new THREE.LatheGeometry(V2([[0, 0], [0.6, 0], [0.7, 0.1], [0.58, 0.46], [0.78, 0.88], [0.68, 0.94], [0.52, 0.72], [0, 0.64]]), 18), INK.stone],
      [place(new THREE.TorusGeometry(0.61, 0.07, 6, 18), 0, 0.42, 0, Math.PI / 2, 0, 0), INK.red],
      [place(new THREE.SphereGeometry(0.5, 12, 5, 0, TAU, 0, Math.PI / 2), 0, 0.66, 0, 0, 0, 0, [1, 0.5, 1]), INK.yellow],
    ], clay);
    mortar.scale.setScalar(MS);
    const mortarHold = new THREE.Group(); mortarHold.add(mortar); mortarHold.name = 'mortar';
    g.add(ch.pop(put(mortarHold, MX, FLOOR, MZ), 0.77, { dur: 0.1 }));
    const pestle = fuse([
      [place(new THREE.CylinderGeometry(0.12, 0.12, 2.1, 10), 0, 1.05, 0), INK.wood],
      [place(new THREE.CylinderGeometry(0.18, 0.16, 0.3, 10), 0, 0.15, 0), INK.yellow],
      [place(new THREE.CylinderGeometry(0.16, 0.18, 0.26, 10), 0, 2.0, 0), INK.yellow],
      [place(new THREE.CylinderGeometry(0.15, 0.15, 0.16, 10), 0, 1.22, 0), INK.white],
    ], clay);
    pestle.rotation.x = -TILT;
    const pestleHold = new THREE.Group(); pestleHold.add(pestle); pestleHold.name = 'pestle';
    g.add(ch.drop(put(pestleHold, MX, FLOOR + 0.66 * MS, MZ), 0.8, { from: 4, dur: 0.12 }));

    // a basket brimming with marigold heads, waiting by the front edge
    const basketParts = [[new THREE.LatheGeometry(V2([[0, 0], [0.56, 0], [0.84, 0.5], [0.9, 0.6], [0.8, 0.6], [0, 0.46]]), 14), INK.wood], [place(new THREE.TorusGeometry(0.72, 0.07, 6, 14), 0, 0.3, 0, Math.PI / 2, 0, 0), INK.seat]];
    [[0, 0.62, 0, 0.34], [0.42, 0.56, 0.12, 0.3], [-0.38, 0.56, 0.2, 0.3], [0.1, 0.56, -0.44, 0.3], [-0.12, 0.56, 0.5, 0.28], [0.36, 0.8, -0.14, 0.26], [-0.3, 0.82, -0.12, 0.27]].forEach(([x, y, z, r], i) => {
      basketParts.push([place(marigoldGeo(), x, y - r * 0.3, z, (i % 3 - 1) * 0.25, i * 1.3, (i % 2 - 0.5) * 0.3, r * 1.15), [INK.orange, INK.yellow, INK.orange, INK.red][i % 4]]);
    });
    const basket = named(put(fuse(basketParts, clay), 3.7, FLOOR, 6.0), 'basket'); basket.scale.setScalar(0.9);
    g.add(ch.pop(basket, 0.62, { dur: 0.12 }));

    /* ---------------------------------------------------------------- the couple on their planks, and the family who dab them with paste */
    const SIT_R = 5.75, SEAT = 0.2, BIG = 1.1;
    const sit = (kind, body, accent, deg, t) => {
      const cx = Math.cos(deg * RAD), cz = Math.sin(deg * RAD), ry = Math.atan2(-cx, -cz);
      const plankParts = [[place(slabGeo(1.5, 1.7, 0.13, 0.2, 0.04), 0, SEAT - 0.13, 0), INK.seat], [place(slabGeo(1.14, 1.32, 0.04, 0.14, 0.015), 0, SEAT - 0.012, 0), INK.yellow]];
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => plankParts.push([place(new THREE.CylinderGeometry(0.11, 0.09, 0.1, 8), sx * 0.54, 0.05, sz * 0.62), INK.wood]));
      g.add(ch.pop(put(named(fuse(plankParts, clay), 'plank'), UX + cx * (SIT_R + 0.06), FLOOR, UZ + cz * (SIT_R + 0.06), ry), t - 0.07, { dur: 0.1 }));
      const doll = sitter(kind, body, accent, clay), turn = new THREE.Group(); turn.name = kind;
      doll.scale.setScalar(BIG); turn.add(doll); put(turn, UX + cx * SIT_R, FLOOR + SEAT, UZ + cz * SIT_R, ry);
      g.add(ch.drop(turn, t, { from: 3.2, dur: 0.15 }));
      return { doll, x: turn.position.x, z: turn.position.z, ry };
    };
    const stand = (name, opts, x, z, to, t) => {
      const doll = tk.person(opts), turn = new THREE.Group(); turn.name = name;
      turn.add(doll); put(turn, x, FLOOR, z, Math.atan2(to.x - x, to.z - z));
      g.add(ch.drop(turn, t, { from: 3.2, dur: 0.15 }));
      return { doll, x, z, ry: turn.rotation.y, h: opts.h };
    };
    const bride = sit('bride', '#ffc928', PAL.kumkum, 157.5, 0.72), groom = sit('groom', '#fff6e6', INK.orange, 180, 0.75);
    const aunt = stand('aunt', { kind: 'woman', body: '#d8336d', accent: PAL.gold, h: 2.25 }, bride.x - 0.95, bride.z + 1.05, bride, 0.78);
    const uncle = stand('uncle', { kind: 'man', body: '#eda71a', accent: INK.white, h: 2.35 }, groom.x + 0.35, groom.z - 1.45, groom, 0.81);
    const pounder = stand('pounder', { kind: 'woman', body: '#ff9a1f', accent: INK.white, h: 2.15 }, MX + 0.1, MZ - PD, { x: MX, z: MZ }, 0.84);

    const paste = new THREE.Group(); paste.name = 'paste';
    paste.add(lathe([[0, 0], [0.22, 0], [0.42, 0.22], [0.44, 0.3], [0.39, 0.3], [0, 0.22]], BRASS, 16));
    paste.add(put(solid(new THREE.CircleGeometry(0.37, 14).rotateX(-Math.PI / 2), INK.paste, false), 0, 0.27, 0));
    g.add(ch.pop(put(paste, bride.x + 0.55, FLOOR, bride.z + 1.15), 0.7, { dur: 0.1 }));

    // Dabs of turmeric paste on the couple: they arrive one at a time with the scroll, where the family's fingers land.
    const dabGeo = new THREE.SphereGeometry(1, 10, 8).scale(1, 1, 0.42), pasteMat = mat(INK.paste, { rough: 0.5 });
    const DABS = [];
    const local = (who, v) => v.clone().applyAxisAngle(UP, -who.ry).normalize();           // an island direction, seen by a doll
    const toward = (who, other) => new THREE.Vector3(other.x - who.x, 0, other.z - who.z).normalize();
    const dab = (who, cx, cy, cz, reach, dir, size, at) => {
      const m = new THREE.Mesh(dabGeo, pasteMat); m.name = 'dab';
      m.position.set(cx + dir.x * reach, cy + dir.y * reach, cz + dir.z * reach); m.quaternion.setFromUnitVectors(FWD, dir);
      m.scale.setScalar(0.0001); who.doll.add(m);
      DABS.push({ m, size, at });
      return m;
    };
    const HEAD = [0, 1.25, 0.03], camB = local(bride, CAM), camG = local(groom, CAM);
    const cheekB = dab(bride, ...HEAD, 0.29, local(bride, toward(bride, aunt).multiplyScalar(1.1).add(CAM).setY(-0.05)), 0.15, 0.15);
    const cheekG = dab(groom, ...HEAD, 0.29, local(groom, toward(groom, uncle).multiplyScalar(1.1).add(CAM).setY(-0.05)), 0.15, 0.27);
    dab(bride, ...HEAD, 0.29, local(bride, CAM.clone().setY(0.12).addScaledVector(toward(bride, aunt), -0.55)), 0.14, 0.39);
    dab(groom, Math.sign(camG.x) * 0.3, 0.86, 0.05, 0.12, new THREE.Vector3(camG.x, 0.35, camG.z).normalize(), 0.15, 0.51);
    dab(bride, Math.sign(camB.x) * 0.37, 0.66, 0.21, 0.08, new THREE.Vector3(camB.x, 0.5, camB.z).normalize(), 0.11, 0.63);
    dab(groom, ...HEAD, 0.29, local(groom, CAM.clone().setY(0.12).addScaledVector(toward(groom, uncle), -0.55)), 0.14, 0.75);

    // one short arm each: turmeric on the fingers, reaching for the cheek on the beat
    const armParts = (len, sleeve, hand) => [
      [new THREE.CapsuleGeometry(0.085, len, 3, 8).rotateX(Math.PI / 2).translate(0, 0, len / 2), PAL.skin],
      [new THREE.SphereGeometry(0.135, 10, 8).translate(0, 0, len + 0.05), hand],
      [new THREE.SphereGeometry(0.15, 10, 8), sleeve],
    ];
    const shoulder = (who, side) => { const p = new THREE.Group(); p.rotation.order = 'YXZ'; p.position.set(side * 0.1 * who.h, 0.52 * who.h, 0.05 * who.h); who.doll.add(p); return p; };
    const reach = (who, sleeve, target, lean) => {
      const pivot = shoulder(who, Math.sign(local(who, CAM).x) || 1);
      who.doll.rotation.x = lean; g.updateMatrixWorld(true);
      const v = pivot.worldToLocal(target.getWorldPosition(new THREE.Vector3()));
      who.doll.rotation.x = 0;
      pivot.add(named(fuse(armParts(clamp(v.length() - 0.12, 0.4, 0.95), sleeve, INK.paste), clay), 'arm'));
      pivot.rotation.y = Math.atan2(v.x, v.z);
      return { pivot, peak: -Math.atan2(v.y, Math.hypot(v.x, v.z)) };
    };
    const LEAN = 0.19;
    g.updateMatrixWorld(true);
    const armA = reach(aunt, PAL.gold, cheekB, LEAN), armU = reach(uncle, INK.white, cheekG, LEAN);
    // the pounder's arm follows the pestle: shoulder and grip are worked out in her own forward/up plane every frame
    const armP = shoulder(pounder, Math.sign(local(pounder, CAM).x) || 1);
    const SH = [armP.position.y, armP.position.z], GRIP_U = 1.32, GRIP_F = PD - ((GRIP_U - 0.66 * MS) / Math.cos(TILT)) * Math.sin(TILT);
    const gripFrom = (lean, ride, dip) => {          // [forward, up] from her shoulder to where her hand meets the pestle
      const shF = SH[1] * Math.cos(lean) + SH[0] * Math.sin(lean), shU = SH[0] * Math.cos(lean) - SH[1] * Math.sin(lean) + dip;
      _p.set(0, GRIP_U + ride - shU, GRIP_F - ride * Math.tan(TILT) - shF);
      return _p;
    };
    const armLen = gripFrom(0.14, 0.1, 0).length() - 0.06;
    armP.add(named(fuse(armParts(armLen, INK.white, PAL.skin), clay), 'arm'));
    armP.rotation.y = Math.atan2(-armP.position.x, armLen);

    /* ---------------------------------------------------------------- the shower of marigold petals, gathered over the couple and the flower */
    const PN = quality.count(200, 80), TOP = 9.5;
    const fallGeo = lensGeo(0.42, 0.24).translate(0, -0.21, 0).rotateX(-Math.PI / 2);
    const fall = new THREE.InstancedMesh(fallGeo, mat('#ffffff', { rough: 0.8, side: THREE.DoubleSide }), PN);
    const pr = rng(77), SEEDS = [], pcols = [INK.orange, INK.yellow, '#ffb52e', INK.orange, INK.yellow, INK.red];
    for (let i = 0; i < PN; i++) {
      // From the camera a petal high above the right half of the courtyard would cross the face of the numeral, so each
      // petal starts no higher than the line of the numeral's foot (and the few that would start too low are drawn again).
      let x = 0, z = 0, top = TOP;
      for (let tries = 0; tries < 8; tries++) {
        const rad = 5.2 * Math.sqrt(pr()), th = pr() * TAU;
        x = UX - 0.6 + Math.cos(th) * rad; z = UZ + 0.2 + Math.sin(th) * rad;
        top = x - z < b1.min.x - b1.max.z - 0.7 ? TOP : Math.min(TOP, z - b1.max.z + b1.min.y - 0.45);
        if (top > 4.2) break;
      }
      const dU = Math.hypot(x - UX, z - UZ), inside = Math.abs(x) < 6.9 && Math.abs(z) < 6.9;
      SEEDS.push({ x, z, top, land: !inside ? 0.03 : dU < 3.0 ? FLOOR + 1.3 : FLOOR + 0.03, ph: pr(), sp: 0.075 + pr() * 0.05, a: pr() * TAU, b: pr() * TAU, s: 0.85 + pr() * 0.5 });
      fall.setColorAt(i, _c.set(pcols[Math.floor(pr() * pcols.length)]));
    }
    fall.instanceColor.needsUpdate = true; fall.frustumCulled = false; fall.castShadow = false; fall.count = 0; fall.name = 'petals';
    g.add(fall);

    const lamps = [diya, stambham], lights = [diyaLight, lampLight], lit = [0.9, 0.64], power = [3.4, 4.2];
    let lastBloom = -1, lastA = -1;
    return {
      group: g, choreo: ch,
      update({ a, d, time, frame }) {
        // The scroll beat. It starts where the assembly ends (a reaches 1 at d = 0.09) and spans the pinned copy, so nothing
        // jumps at the hand-off: the flower grows ring by ring, the lotus opens, paste lands on the couple, petals begin to fall.
        const bloom = frame && frame.reduced ? 1 : ramp(d, 0.1, 0.8);

        // Framing. On landscape the island sits left of the copy: it stands a little back from the river bend (toward -z,
        // which is up and to the right on screen) so that it is centred in the room between the left edge and the copy column,
        // and so the boat moors in front of the corner instead of under it. The offset depends only on the shape of the screen,
        // so nothing jumps. On portrait the island stays centred on its stop.
        g.position.z = !frame || frame.portrait ? 0 : -lerp(1.75, 0.4, clamp((frame.aspect - 1.85) / 0.3));
        const beat = time / BEAT, swing = Math.sin(beat * Math.PI);          // one sway every two beats

        // the great flower: heads pop in along the spiral during assembly, outer rings open with the scroll, and it turns
        spiral.rotation.y = -(time * 0.08 + bloom * 1.5);
        const spread = ramp(bloom, 0.06, 0.52);
        for (let i = 0; i < N; i++) {
          const h = HEADS[i];
          const born = i < N0 ? back(clamp((a - (0.42 + (i / N0) * 0.2)) / 0.07)) : back(clamp((bloom - h.t) / 0.07));
          const swell = ramp(bloom, h.w, h.w + 0.16), rr = R0 + (h.r - R0) * (0.88 + 0.12 * spread);
          const k = Math.max(0.0001, h.s * born * (0.93 + 0.09 * swell));
          _e.set(0, -h.ang, 0); _q.setFromEuler(_e);
          _p.set(h.cx * rr, Math.sin(time * 1.6 - h.r * 2.4) * 0.012 + swell * 0.03, h.cz * rr); _s.set(k, k * (1 + 0.12 * swell), k);
          heads.setMatrixAt(i, _m.compose(_p, _q, _s));
        }
        heads.instanceMatrix.needsUpdate = true;

        // the lotus muggu
        if (bloom !== lastBloom || a !== lastA) { drawMuggu(bloom, a); lastBloom = bloom; lastA = a; }

        // garlands unroll bead by bead, then sway (more as the celebration warms up)
        const sway = 0.06 + bloom * 0.18;
        _q.identity();
        for (let i = 0; i < beadList.length; i++) {
          const b = beadList[i], k = Math.max(0.0001, b.r * back(clamp((a - b.t) / 0.05)));
          const sw = Math.sin(beat * Math.PI + b.ph) * sway * b.w;
          _p.set(b.x + sw * b.sx, b.y + Math.abs(sw) * 0.12, b.z + sw * b.sz); _s.set(k, k, k);
          beads.setMatrixAt(i, _m.compose(_p, _q, _s));
        }
        beads.instanceMatrix.needsUpdate = true;
        for (let i = 0; i < NL; i++) {
          const k = Math.max(0.0001, back(clamp((a - (0.56 + (i / NL) * 0.1)) / 0.05)) * (i % 2 ? 1 : 0.86));
          _e.set(((i * 7) % 5 - 2) * 0.07, 0, Math.sin(beat * Math.PI + i * 0.6) * (0.08 + bloom * 0.22)); _q.setFromEuler(_e);
          _p.set(GX, FLOOR + GY - 0.02, lerp(GZ0 + 0.3, GZ1 - 0.3, i / (NL - 1))); _s.set(k, k, k);
          mango.setMatrixAt(i, _m.compose(_p, _q, _s));
        }
        mango.instanceMatrix.needsUpdate = true;
        for (let i = 0; i < plants.length; i++) { const p = plants[i]; p.rotation.z = Math.sin(time * 0.9 + i * 1.7) * (0.016 + bloom * 0.02); p.rotation.x = Math.cos(time * 0.7 + i) * 0.012; }

        // the parrot bobs on the beat and cocks its head now and then
        const pk = Math.pow(Math.max(0, Math.sin(beat * TAU)), 6);
        parrot.rotation.x = pk * 0.28; parrot.rotation.y = Math.sin(time * 0.6) * 0.5; parrot.position.y = pk * 0.03;

        // flames flicker upward only and never dim; the diya burns brighter as the lotus opens, and each lamp warms what is near it
        for (let i = 0; i < lamps.length; i++) {
          const u = lamps[i].userData, up = 0.5 * Math.max(0, Math.sin(time * 9 + i)) + 0.5 * Math.max(0, Math.sin(time * 13.7 + i * 2)), grow = i === 0 ? bloom * 0.3 : 0;
          u.flame.scale.set(1 + grow + up * 0.1, 1 + grow + up * 0.2, 1 + grow + up * 0.1);
          u.core.scale.setScalar(0.5 + grow * 0.4 + up * 0.06);
          u.halo.scale.setScalar((i === 0 ? 0.42 : 0.7) * (1 + grow + up * 0.12));
          lights[i].intensity = power[i] * clamp((a - lit[i]) / 0.1) * (1 + grow * 1.6 + up * 0.25);
        }

        // the pestle pounds turmeric on the beat; the mortar squashes, the pounder dips with it and her hand rides the pestle
        const ph = beat % 1, hit = Math.max(0, 1 - ph * 6), lift = 4 * ph * (1 - ph) * 0.75;
        pestle.position.set(0, lift * Math.cos(TILT), -lift * Math.sin(TILT));
        mortar.scale.set(MS * (1 + hit * 0.05), MS * (1 - hit * 0.08), MS * (1 + hit * 0.05));
        const pl = 0.1 + hit * 0.1, pd = pounder.doll;
        pd.rotation.x = pl; pd.position.y = -hit * 0.04;
        const grip = gripFrom(pl, lift * 0.3, pd.position.y);
        armP.rotation.x = -Math.atan2(grip.y, grip.z) - pl;

        // family lean in, turn by turn, to dab the couple; the one being dabbed tips away a little, both rock gently
        const half = (beat / 2) % 1, keen = 0.62 + 0.38 * ramp(bloom, 0.04, 0.3);
        const dabA = Math.pow(Math.max(0, Math.sin(half * TAU)), 2) * keen, dabB = Math.pow(Math.max(0, Math.sin(half * TAU + Math.PI)), 2) * keen;
        aunt.doll.rotation.x = 0.06 + dabA * (LEAN - 0.06); aunt.doll.position.y = dabA * 0.04; armA.pivot.rotation.x = lerp(0.95, armA.peak, dabA);
        uncle.doll.rotation.x = 0.06 + dabB * (LEAN - 0.06); uncle.doll.position.y = dabB * 0.04; armU.pivot.rotation.x = lerp(0.95, armU.peak, dabB);
        bride.doll.rotation.z = swing * 0.035 - dabA * 0.05; groom.doll.rotation.z = Math.sin(beat * Math.PI + 0.8) * 0.035 + dabB * 0.05;
        for (let i = 0; i < DABS.length; i++) { const p = DABS[i]; p.m.scale.setScalar(Math.max(0.0001, p.size * back(clamp((bloom - p.at) / 0.05)))); }

        // petals: none on arrival, a proper shower by the end; each one rocks down and settles before it goes
        const amount = ramp(bloom, 0.1, 0.95);
        const live = Math.min(PN, Math.ceil(amount * PN));
        fall.count = live;
        for (let i = 0; i < live; i++) {
          const sd = SEEDS[i], f = (sd.ph + time * sd.sp) % 1, air = Math.min(1, f / 0.84), loose = Math.sqrt(1 - air);
          _p.set(sd.x + Math.sin(time * 1.5 + sd.a) * 0.42 * loose, lerp(sd.top, sd.land, air), sd.z + Math.cos(time * 1.2 + sd.b) * 0.42 * loose);
          _e.set(Math.sin(time * 2.3 + sd.a) * 1.25 * loose, sd.b + air * 5, Math.cos(time * 1.9 + sd.b) * 1.25 * loose); _q.setFromEuler(_e);
          const k = Math.max(0.0001, sd.s * clamp((amount * PN - i) / 6) * Math.min(1, f * 20) * clamp((1 - f) / 0.04));
          _s.set(k, k, k);
          fall.setMatrixAt(i, _m.compose(_p, _q, _s));
        }
        fall.instanceMatrix.needsUpdate = true;
      },
    };
  },
};
