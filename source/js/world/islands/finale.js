// ISLAND 5 — Arundhati: the quiet, luminous ending. Night on the Krishna, the monogram as tall as a house,
// the couple before it (he points, she looks up), and at the front TWO lamps burning side by side (the film began with one).
//
// The page copy is centred over this stop, so the picture is composed like a poster: the island stands low in the
// frame with the lamps just above the bottom edge, the sky fills the rest, and the twin star hangs in a pocket of sky
// that the copy never uses (the right flank on landscape screens, up and to the right of the monogram on portrait ones).
// The front corner is a small dock: the boat that carried the one flame ties up there while the island builds.
//
// Motion, in three layers:
//   assembly  — plays from the bottom up as the section slides over the page before it: the dock, one lamp, then the
//               second, a muggu that draws itself, the couple, the plinth, S / & / T dropping one by one, the masts and
//               their strings unrolling, and last the sky filling with stars from the horizon upward
//   the show  — tied to the pinned scroll: two sparks leave the two flames and climb in a double helix to the twin
//               star (Vasishtha and Arundhati), the pair flares, and the light comes back down: the mast lantern,
//               the strings of bulbs, the footlights, the muggu, sky lanterns, lamps on the river, confetti
//   life      — flames flicker, stars twinkle and glint, bulbs shimmer, the ampersand floats, lanterns bob, the couple sway
// Nothing here ever dims or goes out: the show only moves forward (scrolling back leaves every light burning), it
// carries on by itself once the page rests here, and it starts again only after the island has been out of sight.
import * as tk from '../toolkit.js';
import { SVGLoader } from '../../lib/three.js';
import { GLYPHS } from '../glyphs.js';
const { THREE, PAL, mat, metal, glowMat, box, cyl, ball, capsule, torus, disc, group, at, Choreo, TAU, rng, clamp, lerp, easeOutBack, easeOutCubic, mergeGeometries } = tk;

const FLOOR = 0.6;                          // top of the platform
const SIZE = 28, MINW = 27;                 // camera framing (see `focus`): a little wider on landscape, so the mast's lantern clears the copy above it
const BASE_Y = 6.7;                         // look-at height on a landscape screen
const S2 = Math.SQRT2, S6 = Math.sqrt(6), KY = 2 / S6, KXZ = 1 / S6;
const NX = 4.2, NZ = 5.5;                   // the dock: a notch cut out of the front corner (x > NX, z > NZ), where the boat ties up
const TIP = -(7.5 + NZ) * KXZ;              // picture height of the island's lowest point, at the ground
const NIGHT = { a: '#1a1f7a', b: '#3340c4', foam: '#9fb0ff', foamMix: 0.25, kerb: '#8f86d8' };   // the Krishna after dark

const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const pop = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : easeOutBack(t));
/** A point of the isometric picture → island space. sx = right and sy = up on screen (world units), c = x + z = how near the viewer. */
const iso = (v, sx, sy, c) => v.set((c + S2 * sx) / 2, (S6 * sy + c) / 2, (c - S2 * sx) / 2);

/** Where the frame sits: half its height in world units, and where the island's front corner lands (share of the height from the top). */
const halfHeight = (h, f) => Math.max((SIZE * lerp(1.09, 1.03, h)) / 2, MINW / Math.max(0.2, f.aspect || 1) / 2);
// (short phones stand the island a little lower, so the monogram keeps clear of the last button of the copy)
const footOf = (f) => ((f.aspect || 1) < 0.85 ? ((f.width || 390) < 600 ? lerp(0.848, 0.895, clamp(((f.aspect || 0.46) - 0.49) / 0.07)) : 0.93) : 0.965);
const PAN = [0, 0, 0];

/** Flat four-point sparkle facing the isometric camera (radius 1). `inner` = waist, `wide` = length of the side arms. */
function sparkleGeometry(inner = 0.24, wide = 0.72) {
  const pos = [0, 0, 0], idx = [];
  for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU, r = i % 2 ? inner : (i % 4 === 0 ? 1 : wide); pos.push(Math.sin(a) * r, Math.cos(a) * r, 0); idx.push(0, 1 + i, 1 + ((i + 1) % 8)); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx);
  const R = new THREE.Vector3(1, 0, -1).normalize(), U = new THREE.Vector3(-1, 2, -1).normalize(), F = new THREE.Vector3(1, 1, 1).normalize();
  geo.applyMatrix4(new THREE.Matrix4().makeBasis(R, U, F));
  return geo;
}
/** A soft radial glow: rings of vertex colour falling to black, for additive blending. Lies flat (y up) unless `facing`. */
function glowGeometry(color, facing = false, seg = 36) {
  const stops = [[0, 1], [0.16, 0.74], [0.34, 0.42], [0.55, 0.19], [0.78, 0.06], [1, 0]];
  const c = new THREE.Color(color), pos = [], col = [], idx = [];
  stops.forEach(([r, k]) => { for (let i = 0; i < seg; i++) { const a = (i / seg) * TAU; pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); col.push(c.r * k, c.g * k, c.b * k); } });
  for (let s = 0; s < stops.length - 1; s++) for (let i = 0; i < seg; i++) { const a = s * seg + i, b = s * seg + ((i + 1) % seg), a2 = a + seg, b2 = b + seg; idx.push(a, a2, b, b, a2, b2); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); geo.setIndex(idx);
  if (facing) { const R = new THREE.Vector3(1, 0, -1).normalize(), U = new THREE.Vector3(-1, 2, -1).normalize(), F = new THREE.Vector3(1, 1, 1).normalize(); geo.applyMatrix4(new THREE.Matrix4().makeBasis(R, F, U)); }
  return geo;
}
const glowMaterial = (opts = {}) => new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, ...opts });
/** An instanced mesh whose every instance has its own colour (bulbs, stars, dots). Starts with everything hidden. */
function instanced(geo, material, n, tinted = true) {
  const im = new THREE.InstancedMesh(geo, material, n);
  const m4 = new THREE.Matrix4().makeScale(0.0001, 0.0001, 0.0001), c = new THREE.Color(0, 0, 0);
  for (let i = 0; i < n; i++) { im.setMatrixAt(i, m4); if (tinted) im.setColorAt(i, c); }
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; im.castShadow = false; im.receiveShadow = false;
  return im;
}

/** One letter of the monogram in the page's display face: a single clean extrusion, cream face and coloured sides. `size` = cap height. */
function letter(ch, size, depth, faceColor, sideColor, curveSegments = 6) {
  const k = size / 660, depthU = depth / k, bevel = 18;
  let shapes;
  if (ch === 'T') {                           // drawn as one outline, so the bar and the stem share a face without a seam
    const s = new THREE.Shape();
    [[177, 0], [339, 0], [339, 522], [502, 522], [502, 660], [14, 660], [14, 522], [177, 522]].forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
    s.closePath(); shapes = [s];
  } else {
    shapes = [];
    new SVGLoader().parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${GLYPHS[ch].d}"/></svg>`).paths.forEach((p) => shapes.push(...SVGLoader.createShapes(p)));
  }
  const geo = new THREE.ExtrudeGeometry(shapes, { depth: depthU - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments });
  geo.translate(-GLYPHS[ch].adv / 2, 0, bevel - depthU / 2); geo.computeBoundingBox();
  const m = new THREE.Mesh(geo, [mat(faceColor, { rough: 0.6 }), mat(sideColor, { rough: 0.6 })]);
  m.castShadow = true; m.receiveShadow = true;
  const holder = group(m); holder.scale.setScalar(k);
  holder.userData.ink = [geo.boundingBox.min.x * k, geo.boundingBox.max.x * k];      // where the letter really starts and ends
  return holder;
}

/** Lines that draw themselves and later turn to gold light: `aLen` = 0..1 along the stroke, `aRad` = 0..1 the order in which gold reaches it. */
function lineMaterial(chalk, gold) {
  return new THREE.ShaderMaterial({
    uniforms: { uDraw: { value: 0 }, uGold: { value: 0 }, uTime: { value: 0 }, uChalk: { value: chalk }, uGoldC: { value: gold } },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `attribute float aLen; attribute float aRad; varying float vLen; varying float vRad;
      void main() { vLen = aLen; vRad = aRad; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `precision highp float;
      uniform float uDraw, uGold, uTime; uniform vec3 uChalk, uGoldC; varying float vLen; varying float vRad;
      void main() {
        if (vLen > uDraw) discard;
        float g = smoothstep(0.0, 0.2, uGold * 1.2 - vRad);
        vec3 col = mix(uChalk, uGoldC * (0.9 + 0.16 * sin(uTime * 2.2 - vRad * 6.0)), g);
        col += vec3(1.0, 0.84, 0.6) * smoothstep(0.06, 0.0, uDraw - vLen) * step(uDraw, 0.9999);      // the bright tip while the line is being drawn
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
/** Flat ribbons along closed curves on the floor (each curve = [[x, z], …]), merged into one geometry. */
function ribbonGeometry(curves, width, rMax) {
  const pos = [], len = [], rad = [], idx = [];
  curves.forEach((pts, c) => {
    const n = pts.length, base = pos.length / 3;
    for (let i = 0; i <= n; i++) {
      const a = pts[(i - 1 + n) % n], b = pts[i % n], d = pts[(i + 1) % n];
      let tx = d[0] - a[0], tz = d[1] - a[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      pos.push(b[0] - tz * width / 2, c * 0.004, b[1] + tx * width / 2, b[0] + tz * width / 2, c * 0.004, b[1] - tx * width / 2);
      const q = Math.hypot(b[0], b[1]) / rMax; len.push(i / n, i / n); rad.push(q, q);
      if (i < n) { const k = base + i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('aLen', new THREE.Float32BufferAttribute(len, 1)); geo.setAttribute('aRad', new THREE.Float32BufferAttribute(rad, 1)); geo.setIndex(idx);
  return geo;
}
/** A low jasmine bush: a mound of leaves speckled with cream blossoms. */
function jasmine(s, r) {
  const lobes = [[0, 0.4, 0, 0.6], [0.44, 0.32, 0.14, 0.44], [-0.38, 0.3, 0.24, 0.42]];
  const mound = new THREE.Mesh(mergeGeometries(lobes.map(([x, y, z, q]) => new THREE.IcosahedronGeometry(q, 2).scale(1, 0.84, 1).translate(x, y, z))), mat('#1f9366', { rough: 0.9 }));
  mound.castShadow = true; mound.receiveShadow = true;
  const n = 15, flowers = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.085, 0), mat(PAL.cream, { rough: 0.8, emissive: '#ffe9c2', emissiveIntensity: 0.45 }), n);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const L = lobes[i % 3], th = r() * TAU, ph = 0.2 + r() * 1.1, k = 0.8 + r() * 0.55;
    m4.makeScale(k, k * 0.7, k).setPosition(L[0] + Math.sin(ph) * Math.cos(th) * L[3], L[1] + Math.cos(ph) * L[3] * 0.84, L[2] + Math.sin(ph) * Math.sin(th) * L[3]);
    flowers.setMatrixAt(i, m4);
  }
  flowers.castShadow = false;
  const b = group(mound, flowers); b.scale.setScalar(s);
  return b;
}

export default {
  id: 'finale',
  theme: { top: '#0b082c', bottom: '#3d1e80', glow: '#6a35d8', ground: '#5a44c8', sky: '#c4ccff', shadow: '#050316', gridAlpha: 0.05, sun: '#c9d4ff', sunPower: 1.5, hemiPower: 0.62, bloom: 0.55, river: NIGHT },
  focus: { size: SIZE, minWidth: MINW, offset: [0, BASE_Y, 0] },
  overlay: { petals: 0, dust: 0, colors: ['#fff6e6', '#ffc2d4', '#b79cff'], light: 1.5 },      // no drifting petals at night: the confetti has that part
  // keeps the island's front corner (and the two lamps) just above the bottom of the frame at every screen shape, while the camera pushes in
  pan(h, f) {
    const hh = halfHeight(h, f || {});
    const shift = f && f.stage && f.stage.shift ? f.stage.shift.y : 0;
    const cy = TIP + hh * (2 * footOf(f || {}) - 1);
    PAN[1] = (cy + shift * hh) / KY - BASE_Y;
    // wide and short screens set the words on the left and the buttons on the right: the island stands a touch right of centre, in the gap between them
    const side = f && (f.aspect || 1) >= 1.6 && (f.height || 900) <= 719 ? 1.8 / S2 : 0;
    PAN[0] = -side; PAN[2] = side;
    return PAN;
  },

  build({ quality }) {
    const g = new THREE.Group(); const ch = new Choreo(); const r = rng(77);
    const v = new THREE.Vector3(), s3 = new THREE.Vector3(), m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), col = new THREE.Color();
    const FWD = new THREE.Vector3(1, 1, 1).normalize(), UP = new THREE.Vector3(0, 1, 0), ZERO = new THREE.Vector3();
    const put = (im, i, k) => { m4.makeScale(k, k, k); m4.setPosition(v); im.setMatrixAt(i, m4); };
    /** The direction (in island space, upright in the picture) that points along (ax, ay) on screen: where an arm or a telescope aims. */
    const aim = (ax, ay) => { const al = Math.hypot(ax, ay) || 1; return iso(v, ax / al, ay / al, 0).normalize(); };

    /* ---------------------------------------------------------------- the ground */
    // the platform is an L: its front corner is a little dock with two steps down to the Krishna
    const slab = (w, d, x, z) => { const top = at(box(w - 0.3, FLOOR * 0.5, d - 0.3, '#241367', 0.3), x, FLOOR * 0.5, z); top.castShadow = false; return [at(box(w, FLOOR * 0.55, d, PAL.rani, 0.3), x, 0, z), top]; };
    g.add(ch.pop(group(slab(15, NZ + 7.5, 0, (NZ - 7.5) / 2), slab(NX + 7.5, 8.1 - NZ, (NX - 7.5) / 2, (NZ + 6.9) / 2)), 0, { dur: 0.1 }));
    const step = (h, x) => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.36, h, 1.8).translate(0, h / 2, 0), mat('#8f6cf0')); m.castShadow = true; m.receiveShadow = true; return at(m, x, 0, 6.5); };
    g.add(ch.pop(group(step(0.4, NX + 0.16), step(0.2, NX + 0.5)), 0.03, { dur: 0.08 }));

    /* ---------------------------------------------------------------- the two lamps, side by side at the front corner by the river */
    // (the pair stands across the island's diagonal, so on screen the two are level; the corner itself is left to the boat, which docks there as the island builds)
    const LX = 5.72, LZ = 3.85, LD = 0.7, LY = FLOOR + 0.46;
    g.add(ch.pop(at(group(box(3.2, 0.2, 1.4, '#6d48e6', 0.09), at(box(3.02, 0.07, 1.22, metal(PAL.gold), 0.03), 0, 0.2, 0), at(box(2.8, 0.2, 1.05, '#ffe3bd', 0.08), 0, 0.26, 0)), LX, FLOOR, LZ, Math.PI / 4), 0.04, { dur: 0.09 }));
    const lampAt = [[LX - LD, LZ + LD], [LX + LD, LZ - LD]];
    const lamps = lampAt.map(([x, z], i) => { const l = tk.lamp(2.0); g.add(ch.pop(at(group(l), x, LY, z), 0.08 + i * 0.07, { dur: 0.1 })); return l; });
    const warm = new THREE.PointLight('#ffac4a', 0, 12, 1.5); warm.position.set(LX - 0.7, 2.7, LZ - 0.5); g.add(warm);
    const pool = new THREE.Mesh(glowGeometry('#ff9a3a'), glowMaterial()); pool.renderOrder = 1;
    { // the pool of light is trimmed to the floor: it stops at the platform's edges and at the dock
      const p = pool.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) { let x = Math.min(7.3, LX + p.getX(i) * 4.4), z = Math.min(7.3, LZ + p.getZ(i) * 4.4); if (x > NX - 0.2 && z > NZ - 0.2) { if (x - NX < z - NZ) x = NX - 0.2; else z = NZ - 0.2; } p.setX(i, x - LX); p.setZ(i, z - LZ); }
    }
    pool.position.set(LX, FLOOR + 0.02, LZ); g.add(pool);

    /* ---------------------------------------------------------------- a chukkala muggu on the floor: a grid of dots, and two ribbons that loop round them */
    const MX = 2.7, MZ2 = 0.5, MS = 0.7;                                        // centre and the spacing of the dots
    g.add(ch.pop(at(disc(MS * 3.9, '#301c88', 0), MX, FLOOR + 0.012, MZ2), 0.18, { dur: 0.1 }));
    const petals = (a, off) => { const pts = []; for (let i = 0; i < 168; i++) { const th = (i / 168) * TAU, q = a * (0.2 + 0.8 * Math.pow(Math.cos(2 * (th - off)), 4)); pts.push([Math.cos(th) * q, Math.sin(th) * q]); } return pts; };
    const CHALK = new THREE.Color('#d6ccff').multiplyScalar(0.8), GOLDL = new THREE.Color('#ffc163').multiplyScalar(1.25);
    const mugguMat = lineMaterial(CHALK, GOLDL);
    const muggu = new THREE.Mesh(ribbonGeometry([petals(3.25 * MS, Math.PI / 4), petals(2.45 * MS, 0)], 0.115, 3.25 * MS), mugguMat);
    muggu.position.set(MX, FLOOR + 0.03, MZ2); muggu.frustumCulled = false; g.add(muggu);
    const dots = [];
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) dots.push([i * MS, j * MS, Math.hypot(i, j) / 2.83]);
    const dotMesh = instanced(new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff }), dots.length);
    g.add(dotMesh);

    /* ---------------------------------------------------------------- the couple on a small dais: he points at the twin star, she looks up along his arm */
    const CX = -0.9, CZ = 3.4;
    g.add(ch.pop(at(group(cyl(1.5, 1.6, 0.14, '#5330c2', 40), at(torus(1.36, 0.06, metal(PAL.gold)), 0, 0.15, 0)), CX, FLOOR, CZ), 0.22, { dur: 0.1 }));
    const groom = tk.person({ kind: 'groom', h: 2.05 }), bride = tk.person({ kind: 'bride', h: 1.92 });
    const arm = group(capsule(0.09, 0.9, PAL.cream), at(ball(0.105, PAL.skin, 12), 0, 0.93, 0)); arm.position.set(0.21, 1.08, 0);
    const groomRig = group(groom, arm), brideRig = group(bride);
    groomRig.rotation.order = 'YXZ'; brideRig.rotation.order = 'YXZ';
    g.add(ch.drop(at(group(brideRig), CX - 0.56, FLOOR + 0.14, CZ + 0.56), 0.28, { from: 3.5, dur: 0.14 }));
    g.add(ch.drop(at(group(groomRig), CX + 0.56, FLOOR + 0.14, CZ - 0.56), 0.33, { from: 3.5, dur: 0.14 }));
    // a telescope beside them, trained on the same pair of stars
    const tube = group(at(cyl(0.24, 0.17, 1.6, metal(PAL.brass), 16), 0, -0.6, 0), at(cyl(0.28, 0.28, 0.2, mat(PAL.rani), 16), 0, 0.86, 0), at(cyl(0.11, 0.11, 0.26, mat(PAL.cream), 12), 0, -0.82, 0));
    tube.position.y = 1.3;
    const scope = group(...[0, 1, 2].map((i) => { const leg = cyl(0.05, 0.06, 1.25, metal(PAL.gold), 8); leg.rotation.set(-0.3 * Math.cos((i / 3) * TAU), 0, -0.3 * Math.sin((i / 3) * TAU)); leg.position.set(-0.36 * Math.sin((i / 3) * TAU), 0, 0.36 * Math.cos((i / 3) * TAU)); return leg; }), tube);
    const SX = -4.6, SZ = 4.2;
    g.add(ch.pop(at(scope, SX, FLOOR, SZ, 0, 1.1), 0.38, { dur: 0.1 }));

    /* ---------------------------------------------------------------- greenery: palms in the left corner, jasmine along the edges */
    const green = [at(tk.palm(4.0), -6.1, FLOOR, 5.5, 0.4), at(jasmine(1.25, r), -6.3, FLOOR, 0.5, 0.3), at(jasmine(1.0, r), -6.35, FLOOR, -1.3, 1.4), at(jasmine(1.1, r), 6.2, FLOOR, -1.5, 2.3), at(jasmine(0.85, r), 0.3, FLOOR, 6.75, 4.0)];
    ch.stagger(green, 0.38, 0.02, 'pop', { dur: 0.1 }); green.forEach((t) => g.add(t));

    /* ---------------------------------------------------------------- the monogram on its stepped plinth, along the back */
    const MZ = -4.9, MY = FLOOR + 0.5;
    const sign = (c) => window.__content?.label(c, true) ?? c;   // admin override (docs/ADMIN.md): the couple's initials
    const sT = letter(sign('S'), 4.4, 1.3, PAL.cream, PAL.pink), aT = letter(sign('&'), 2.7, 0.95, PAL.blush, PAL.rani), tT = letter(sign('T'), 4.4, 1.3, PAL.cream, PAL.pink);
    // an open lockup: every letter stands clear of its neighbours, and the S clear of the mast behind it
    const X0 = -5.2, xS = X0 - sT.userData.ink[0], xA = xS + sT.userData.ink[1] + 1.0 - aT.userData.ink[0], xT = xA + aT.userData.ink[1] + 0.62 - tT.userData.ink[0], X1 = xT + tT.userData.ink[1];
    const PCX = (X0 + X1) / 2, PW = X1 - X0 + 0.8;
    g.add(ch.pop(at(box(PW + 0.8, 0.24, 3.3, '#4a2cb0', 0.1), PCX, FLOOR, MZ + 0.35), 0.45, { dur: 0.09 }));
    g.add(ch.rise(at(box(PW, 0.5, 2.3, '#6d48e6', 0.12), PCX, FLOOR, MZ), 0.47, { dur: 0.09 }));
    [[sT, xS, MZ, 0.55], [aT, xA, MZ + 0.6, 0.63], [tT, xT, MZ, 0.71]].forEach(([t, x, z, when]) => g.add(ch.drop(at(group(t), x, MY, z), when, { from: 8, dur: 0.15 })));
    // garlands along the plinth
    const gars = [0, 1, 2].map((i) => { const x0 = PCX - PW / 2 + 0.3 + (i * (PW - 0.6)) / 3, x1 = x0 + (PW - 0.6) / 3; const gar = tk.garland(new THREE.Vector3(x0, MY - 0.03, MZ + 1.2), new THREE.Vector3(x1, MY - 0.03, MZ + 1.2), { n: 12, r: 0.12, sag: 0.42, colors: [PAL.marigold, PAL.turmeric, PAL.white], every: 4 }); g.add(ch.pop(gar, 0.76 + i * 0.012, { dur: 0.08 })); return gar; });

    /* ---------------------------------------------------------------- masts and strings of bulbs: a diamond of light from the back mast down to the lamps */
    const APEX = [-6.85, 7.0, -5.2], LEFT = [-6.85, 5.7, 6.85], RIGHT = [6.85, 5.7, -6.85], POSTL = [2.3, 2.1, 6.95], POSTR = [6.95, 2.1, 1.7];
    const mast = (p, when, rad = 0.085) => g.add(ch.rise(at(group(cyl(0.3, 0.36, 0.22, metal(PAL.gold), 18), at(cyl(rad * 0.8, rad, p[1] - FLOOR - 0.2, metal(PAL.gold), 10), 0, 0.2, 0)), p[0], FLOOR, p[2]), when, { dur: 0.09 }));
    mast(APEX, 0.76, 0.1); mast(LEFT, 0.775); mast(RIGHT, 0.79); mast(POSTL, 0.8, 0.07); mast(POSTR, 0.81, 0.07);
    const bulbs = [];                                                           // [x, y, z, radius, onAt (show), appearAt (assembly), colour]
    const wires = [];
    const GOLD = [1, 0.8, 0.44], ROSE = [1, 0.5, 0.68], WHITE = [1, 0.93, 0.78];
    const string = (a, b, n, sag, on0, on1, ap0, lower) => {
      for (let i = 0; i < n; i++) { const t = (i + 0.8) / (n + 0.6); bulbs.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t) - Math.sin(Math.PI * t) * sag - 0.12, lerp(a[2], b[2], t), 0.125, lerp(on0, on1, t), ap0 + t * 0.05, i % 3 === 1 ? ROSE : GOLD]); }
      // the wire the bulbs hang from
      const pts = []; for (let i = 0; i <= 12; i++) { const t = i / 12; pts.push(new THREE.Vector3(lerp(a[0], b[0], t), lerp(a[1], b[1], t) - Math.sin(Math.PI * t) * sag + 0.02, lerp(a[2], b[2], t))); }
      const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 18, 0.03, 5, false);
      const uv = geo.attributes.uv, n2 = uv.count, len = new Float32Array(n2), rad = new Float32Array(n2);
      for (let i = 0; i < n2; i++) { const t = uv.getX(i); len[i] = (lower ? 0.5 : 0) + t * 0.5; rad[i] = (lerp(on0, on1, t) - 0.5) / 0.22; }
      geo.setAttribute('aLen', new THREE.BufferAttribute(len, 1)); geo.setAttribute('aRad', new THREE.BufferAttribute(rad, 1));
      wires.push(geo);
    };
    bulbs.push([APEX[0], APEX[1] + 0.26, APEX[2], 0.32, 0.5, 0.8, WHITE]);
    string(APEX, LEFT, 15, 1.25, 0.52, 0.62, 0.82, false); string(APEX, RIGHT, 15, 1.25, 0.52, 0.62, 0.82, false);
    bulbs.push([LEFT[0], LEFT[1] + 0.2, LEFT[2], 0.25, 0.625, 0.84, WHITE], [RIGHT[0], RIGHT[1] + 0.2, RIGHT[2], 0.25, 0.625, 0.84, WHITE]);
    string(LEFT, POSTL, 11, 0.8, 0.63, 0.7, 0.87, true); string(RIGHT, POSTR, 11, 0.8, 0.63, 0.7, 0.87, true);
    bulbs.push([POSTL[0], POSTL[1] + 0.14, POSTL[2], 0.17, 0.705, 0.9, GOLD], [POSTR[0], POSTR[1] + 0.14, POSTR[2], 0.17, 0.705, 0.9, GOLD]);
    for (let i = 0; i < 10; i++) { const x = PCX + (i - 4.5) * ((PW - 0.5) / 10); bulbs.push([x, FLOOR + 0.3, MZ + 1.72, 0.15, 0.6 + Math.abs(i - 4.5) * 0.014, 0.74 + i * 0.006, i % 2 ? ROSE : GOLD]); }
    // lanterns on the masts are smooth glass globes; the bulbs on the strings are small beads
    const isGlobe = (b) => b[3] >= 0.17;
    const globes = bulbs.filter(isGlobe), beads = bulbs.filter((b) => !isGlobe(b));
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const globeMesh = instanced(new THREE.SphereGeometry(1, 16, 11), bulbMat, globes.length), beadMesh = instanced(new THREE.SphereGeometry(1, 8, 6), bulbMat, beads.length);
    g.add(globeMesh, beadMesh);
    const wireMat = lineMaterial(new THREE.Color('#8f7ae0').multiplyScalar(0.55), new THREE.Color('#ffcf8a').multiplyScalar(0.7));
    const wire = new THREE.Mesh(mergeGeometries(wires), wireMat); wire.frustumCulled = false; g.add(wire);
    const fill = new THREE.PointLight('#ffc27a', 0, 17, 1.4); fill.position.set(PCX - 1.4, 5.6, -1.0); g.add(fill);

    /* ---------------------------------------------------------------- the sky: sparkles that hang from the top edge of the frame, drawn behind everything */
    const N = quality.count(330, 130);
    const skyMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
    const stars = instanced(sparkleGeometry(0.26, 0.74), skyMat, N); stars.renderOrder = -900; g.add(stars);
    const S = { sx: new Float32Array(N), t: new Float32Array(N), c: new Float32Array(N), size: new Float32Array(N), ph: new Float32Array(N), sp: new Float32Array(N), rgb: new Float32Array(N * 3), at: new Float32Array(N), late: new Uint8Array(N) };
    const TINTS = [[1, 0.97, 0.9], [1, 0.97, 0.9], [1, 0.97, 0.9], [0.82, 0.86, 1], [1, 0.82, 0.5], [1, 0.62, 0.8]];
    for (let i = 0; i < N; i++) {
      // a wide band for landscape screens, plus a tall column below it for portrait ones
      if (r() < 0.6) { S.sx[i] = (r() - 0.5) * 56; S.t[i] = -0.5 + r() * 20; } else { S.sx[i] = (r() - 0.5) * 29; S.t[i] = 19.5 + r() * 25; }
      S.c[i] = -8 - r() * 30;
      const big = r(); S.size[i] = big > 0.95 ? 0.3 + r() * 0.08 : big > 0.72 ? 0.2 + r() * 0.1 : 0.1 + r() * 0.1;      // none as large as either of the twin stars
      S.ph[i] = r() * TAU; S.sp[i] = 0.9 + r() * 1.9;
      const tint = TINTS[Math.floor(r() * TINTS.length)], b = 0.95 + r() * 0.75; S.rgb[i * 3] = tint[0] * b; S.rgb[i * 3 + 1] = tint[1] * b; S.rgb[i * 3 + 2] = tint[2] * b;
      S.late[i] = r() < 0.36 ? 1 : 0;                                           // these ones pop into being when the twin star flares
      S.at[i] = S.late[i] ? 0.44 + 0.24 * r() : 0.84 + 0.13 * clamp(1 - S.t[i] / 26) * (0.6 + 0.4 * r());
    }
    // the twin star is drawn after the whole world, so nothing (not the river, not a lantern) can ever cover it
    const TWIN = [[-0.66, 0, 0.7, [1, 0.96, 0.84]], [0.8, 0.44, 0.5, [1, 0.84, 0.62]]];   // Vasishtha, and Arundhati close beside
    const topMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true });
    const twin = instanced(sparkleGeometry(0.26, 0.74), topMat, 2); twin.renderOrder = 902; g.add(twin);
    const rays = instanced(sparkleGeometry(0.05, 1), topMat, 4); rays.renderOrder = 901; g.add(rays);
    const halo = new THREE.Mesh(glowGeometry('#ffcf8a', true), glowMaterial({ depthTest: false })); halo.renderOrder = 900; halo.frustumCulled = false; g.add(halo);

    /* ---------------------------------------------------------------- the two sparks and their trails */
    const TRAIL = 13;
    const sparks = instanced(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }), 2 * (TRAIL + 1)); g.add(sparks);
    const flame = lampAt.map(([x, z]) => { const y = LY + 2.0 * 0.78; return [(x - z) / S2, KY * y - KXZ * (x + z), x + z]; });
    const F0X = (flame[0][0] + flame[1][0]) / 2, F0Y = (flame[0][1] + flame[1][1]) / 2;

    /* ---------------------------------------------------------------- the celebration: sky lanterns, lamps on the river, confetti */
    // [sx, sy, depth, size] round the island, always clear of the copy and of the twin star: one arrangement for each shape of screen
    const LAN_WIDE = [[-12.6, 6.4, -3, 1.2], [12.4, 6.6, -6, 1.15], [-16.6, 9.0, -9, 0.95], [15.6, 2.6, 1, 1.05], [-14.6, 2.0, 3, 1.1], [-13.4, 15.6, -14, 0.85], [12.2, -3.6, 2, 0.9], [-19.6, 4.6, 2, 0.95], [19.0, 7.6, -4, 1.0], [-19.4, 14.2, -12, 0.8]];
    const LAN_SHORT = [[-4.6, 15.2, -3, 0.95], [9.0, 9.6, -6, 0.9], [-9.6, -2.4, 3, 0.9], [8.4, -5.8, 2, 0.9], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    const LAN_TALL = [[-10.7, 7.3, -3, 1.0], [11.6, 5.4, -6, 0.95], [-12.1, 2.4, 3, 0.95], [11.9, 0.4, 1, 0.9], [-7.8, 9.2, -9, 0.85], [10.3, -5.8, 2, 0.9], [-11.9, -2.0, 3, 0.85], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    const lanGeo = new THREE.LatheGeometry([[0.22, 0], [0.34, 0.08], [0.4, 0.3], [0.42, 0.55], [0.4, 0.8], [0.34, 1.02], [0.22, 1.1]].map(([x, y]) => new THREE.Vector2(x, y)), 14);
    { const p = lanGeo.attributes.position, c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { const k = Math.exp(-Math.pow((p.getY(i) - 0.48) / 0.34, 2)); c[i * 3] = 0.82 + 0.5 * k; c[i * 3 + 1] = 0.3 + 0.62 * k; c[i * 3 + 2] = 0.08 + 0.32 * k; } lanGeo.setAttribute('color', new THREE.BufferAttribute(c, 3)); }
    const lanBody = instanced(lanGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true }), LAN_WIDE.length);
    const lanCap = instanced(mergeGeometries([new THREE.CylinderGeometry(0.16, 0.25, 0.14, 10).translate(0, 1.16, 0), new THREE.CylinderGeometry(0.25, 0.18, 0.12, 10).translate(0, -0.05, 0), new THREE.CylinderGeometry(0.05, 0.05, 0.34, 5).translate(0, -0.26, 0), new THREE.SphereGeometry(0.1, 6, 4).translate(0, -0.48, 0)]), mat(PAL.gold, { rough: 0.45 }), LAN_WIDE.length, false);
    g.add(lanBody, lanCap);
    // [x, z, y]: two are left on the steps of the dock, the rest float along the far side of the river, clear of the boat's lane
    const DIYA = [[NX + 0.16, 5.95, 0.4], [NX + 0.5, 7.0, 0.2], [3.9, 8.45, 0], [1.5, 8.1, 0], [-0.9, 8.55, 0], [-3.1, 8.0, 0], [-5.6, 8.35, 0], [9.3, 7.95, 0], [11.6, 8.5, 0]];
    const diyaBowl = instanced(new THREE.CylinderGeometry(0.3, 0.15, 0.14, 12).translate(0, 0.07, 0), metal(PAL.brass), DIYA.length, false);
    const diyaFlame = instanced(new THREE.SphereGeometry(0.1, 8, 6).scale(1, 1.9, 1).translate(0, 0.3, 0), glowMat('#ffb347', 3.2), DIYA.length, false);
    g.add(diyaBowl, diyaFlame);
    const confetti = tk.shower({ count: quality.count(120, 50), size: [16, 9, 16], colors: [PAL.cream, PAL.pink, PAL.gold, PAL.lilac], shape: 'square', scale: 0.8, seed: 21 });
    at(confetti, 0, FLOOR + 0.3, 0); g.add(confetti);

    /* ---------------------------------------------------------------- the Krishna after dark: an indigo skin laid over the world's river while the camera is here */
    // (its shape is taken from the world's own curve the first time the island is on stage; it steps aside if the world ever paints its river for the night itself)
    const skinU = { uTime: { value: 0 }, uLen: { value: 1 }, uAlpha: { value: 0 }, uA: { value: new THREE.Color(NIGHT.a) }, uB: { value: new THREE.Color(NIGHT.b) }, uFoam: { value: new THREE.Color(NIGHT.foam) }, uKerb: { value: new THREE.Color(NIGHT.kerb).multiplyScalar(0.8) }, uFoamMix: { value: NIGHT.foamMix } };
    const skin = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(9, 3)).setAttribute('uv', new THREE.Float32BufferAttribute(6, 2)), new THREE.ShaderMaterial({
      uniforms: skinU, side: THREE.DoubleSide, transparent: true, depthWrite: false,
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `precision highp float;
        uniform float uTime, uLen, uAlpha, uFoamMix; uniform vec3 uA, uB, uFoam, uKerb; varying vec2 vUv;
        void main() {
          float x = vUv.x, y = vUv.y * uLen;
          vec3 col = mix(uA, uB, smoothstep(0.0, 1.0, x) * 0.6 + 0.2 * sin(y * 0.35 + uTime * 0.4));
          // the same flow lines as by day, now a soft lilac
          float lane = floor(x * 5.0);
          float dash = fract(y * 0.22 - uTime * (0.22 + 0.05 * lane) + lane * 0.37);
          float w = smoothstep(0.42, 0.5, abs(fract(x * 5.0) - 0.5));
          float d = (1.0 - w) * smoothstep(0.0, 0.08, dash) * smoothstep(0.42, 0.3, dash) * step(0.5, fract(lane * 0.5 + 0.25) + 0.3);
          col = mix(col, uFoam, d * uFoamMix);
          float edge = smoothstep(0.0, 0.06, x) * smoothstep(1.0, 0.94, x);
          col = mix(uFoam * 0.8, col, 0.4 + 0.6 * edge);
          if (vUv.x > 1.5) col = uKerb;                                          // the two kerbs
          gl_FragColor = vec4(col, uAlpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    skin.renderOrder = -4; skin.frustumCulled = false; skin.visible = false; g.add(skin);
    let skinLaid = false, skinTried = false, riverU = null;
    function layNightRiver() {
      skinTried = true;
      let root = g, river = null;
      while (root.parent) root = root.parent;
      root.traverse((o) => { if (!river && o.isMesh && o.userData && o.userData.curve && o.userData.u && o.userData.u.uA) river = o; });
      if (!river) return;
      const curve = river.userData.curve; riverU = river.userData.u;
      river.updateWorldMatrix(true, false); g.updateWorldMatrix(true, false);
      const toLocal = new THREE.Matrix4().copy(g.matrixWorld).invert().multiply(river.matrixWorld);
      const pos = [], uv = [], idx = [], p = new THREE.Vector3(), t = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
      // strips along the curve, from `lo` to `hi` across it (in world units from the middle), lifted by `y`; `u` tells the shader what it is painting
      const strip = (n, lo, hi, y, u0, u1) => {
        const base = pos.length / 3;
        for (let i = 0; i <= n; i++) {
          const k = i / n; curve.getPointAt(k, p); curve.getTangentAt(k, t); const l = Math.hypot(t.x, t.z) || 1, nx = -t.z / l, nz = t.x / l;
          a.set(p.x + nx * hi, y, p.z + nz * hi).applyMatrix4(toLocal); b.set(p.x + nx * lo, y, p.z + nz * lo).applyMatrix4(toLocal);
          pos.push(a.x, a.y, a.z, b.x, b.y, b.z); uv.push(u0, k, u1, k);
          if (i < n) { const q = base + i * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
        }
      };
      strip(quality.pick(160, 260, 360), -2.6, 2.6, 0.052, 0, 1);              // the water, with the world's own tessellation
      const n2 = quality.pick(160, 240, 320);
      strip(n2, -3.0, -2.56, 0.148, 2, 2); strip(n2, 2.56, 3.0, 0.148, 2, 2);  // the kerbs, which turn from cream to lilac
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx);
      skinU.uLen.value = curve.getLength();
      skin.geometry.dispose(); skin.geometry = geo; skinLaid = true;
    }

    /* ---------------------------------------------------------------- the two timelines: assembly A and the show W, both 0..1 */
    let A = 0, W = 0, fresh = true, slope = 0, cand = 0, u0 = NaN, d0 = NaN;

    return {
      group: g,
      choreo: { play() {} },                // the assembly is driven below, so that it plays where the page really shows it
      update({ time, d, dt, frame }) {
        // ---- how much of the section has slid into view (0..1)
        // The engine may hand it over as frame.reveal. Until it does, it is worked out from the scroll itself: while the section
        // wipes in, `d` and the scroll position move in step, and that step says how many screens the wipe has left to go.
        const u = frame.scrollUnits || 0;
        if (d > -0.119 && d < 0.119) { if (d0 === d0 && Math.abs(u - u0) > 1e-4) { const k = (d - d0) / (u - u0); if (k > 0.002 && k < 0.6) { if (!slope || Math.abs(k - slope) < slope * 0.25 || Math.abs(k - cand) < cand * 0.1) slope = k; cand = k; } } u0 = u; d0 = d; } else { u0 = NaN; d0 = NaN; }
        const reveal = typeof frame.reveal === 'number' ? frame.reveal : d >= 0.12 ? 1 : slope > 0 ? 1 - (0.12 - d) / slope : NaN;
        const solo = Math.abs((frame.s ?? 5 + d) - 5 - d) > 0.5;                 // the isolated dev viewer: nothing covers the island there
        const locked = !!(frame.quality && frame.quality.locked);
        // assembly: as the section slides up into view.  show: across the pinned scroll.
        // Both follow the scroll but never faster than their own tempo and never backwards; once the page rests on the island the show
        // also carries on by itself, slowly, so nobody misses the ending. They start over only after the island has been out of sight.
        const tA = solo ? clamp((d + 0.05) / 0.1) : reveal === reveal ? clamp((reveal - 0.2) / 0.75) : clamp((d - 0.1) / 0.019);
        const tW = clamp((d - 0.12) / 0.88 / 0.8);
        if (frame.reduced) { A = 1; W = 1; }
        else if (solo && locked) { A = tA; W = tW; }
        else if (!solo && (reveal === reveal ? reveal < -0.3 : d < 0.045)) { A = 0; W = 0; fresh = true; }
        else {
          if ((fresh && d >= 0.125) || dt < 0.002 || locked) { A = Math.max(A, tA); W = Math.max(W, tW); }     // arrived by a jump, motion paused, or a locked dev capture: show exactly this scroll position
          else {
            A = Math.max(A, Math.min(tA, A + dt * 0.45));
            if (A >= 1) W = tW > W ? Math.min(tW, W + dt * 0.25) : d >= 0.119 ? Math.min(1, W + dt * 0.07) : W;
          }
          fresh = false;
        }
        ch.play(A);
        if (!skinTried && g.parent) layNightRiver();

        // ---- where the frame is, in the island's own picture (sx to the right, sy up, in world units)
        const rig = frame.rig, asp = frame.aspect || 1, hp = g.parent ? g.parent.position : ZERO;
        const hh = Math.max(rig.size / 2, rig.minWidth / asp / 2), hw = hh * asp;
        const shift = frame.stage && frame.stage.shift ? frame.stage.shift : ZERO;
        const tx = rig.target.x - hp.x, ty = rig.target.y - hp.y, tz = rig.target.z - hp.z;
        const cxF = (tx - tz) / S2 - shift.x * hw, cyF = KY * ty - KXZ * (tx + tz) - shift.y * hh, top = cyF + hh;
        const portrait = asp < 0.85, tablet = portrait && (frame.width || 390) >= 600, wideShort = !portrait && asp >= 1.6 && (frame.height || 900) <= 719;
        const big = Math.pow(clamp(hh / 13.5, 1, 1.9), 0.8), bigStar = Math.min(1.2, Math.sqrt(big));
        // the twin star's pocket of sky: on the right flank (landscape), above the island's right shoulder (wide and short), up-right of the monogram (portrait)
        let starX, starY;
        const wide = clamp((asp - 0.72) / 0.12);                                   // tall tablets: the wider the frame, the lower and smaller the pocket between the copy and the monogram
        if (portrait) { starX = tablet ? lerp(8.6, 10.2, wide) : hw - 3.1; starY = Math.min(tablet ? lerp(8.9, 7, wide) : lerp(12, 8, clamp((asp - 0.47) / 0.09)), top - 0.24 * hh); }
        else { starX = cxF + (wideShort ? 0.28 : 0.72) * hw; starY = cyF + (wideShort ? 0.51 : 0.58) * hh; }
        const bigT = portrait ? (tablet ? lerp(1.25, 0.95, wide) : 1.15) : Math.max(1, big);

        // ---- show beats
        const climb = smooth(0.05, 0.42, W);                                     // the sparks' way up
        const flare = clamp((W - 0.4) / 0.12);                                   // the twin star answers
        const lit = smooth(0.5, 0.8, W);                                         // the island lights up
        const twinIn = pop((A - 0.9) / 0.1);

        // ---- stars (the ones near the twin star keep small and quiet, so the pair stands alone)
        const ripple = clamp((W - 0.42) / 0.26), rippleR = ripple * 48, rippleOn = smooth(0, 0.12, ripple) * (1 - smooth(0.8, 1, ripple));
        for (let i = 0; i < N; i++) {
          const sy = top - S.t[i], dist = Math.hypot(S.sx[i] - starX, sy - starY), far = dist > 12 ? 1 : 0;
          const born = S.late[i] ? pop((W - S.at[i]) / 0.07) : pop((A - S.at[i]) / 0.08);
          const tw = Math.sin(time * S.sp[i] + S.ph[i]);
          const gl = (time * 0.11 + S.ph[i] * 0.1592) % 1, glint = far && gl < 0.035 ? Math.sin((gl / 0.035) * Math.PI) : 0;
          const wave = rippleOn * Math.exp(-Math.pow((dist - rippleR) / 3.2, 2));
          iso(v, S.sx[i], sy, S.c[i]);
          put(stars, i, Math.max(0.0001, (far ? S.size[i] : Math.min(S.size[i], 0.2)) * bigStar * born * smooth(0.5, 3.5, sy) * smooth(3.2 * bigT, 5.4 * bigT, dist) * (0.86 + 0.14 * tw + wave * 0.7 + glint * 0.6)));
          const b = 0.82 + 0.3 * Math.sin(time * S.sp[i] * 0.7 + S.ph[i] * 2) + lit * 0.18 + wave * 1.6 + glint * 1.2;
          stars.setColorAt(i, col.setRGB(S.rgb[i * 3] * b, S.rgb[i * 3 + 1] * b, S.rgb[i * 3 + 2] * b));
        }
        stars.instanceMatrix.needsUpdate = true; stars.instanceColor.needsUpdate = true;
        // the twin star: a close, unequal pair that brightens and steps a little apart when the sparks arrive
        const grow = 1 + 0.26 * pop(flare), apart = 1 + 0.24 * smooth(0, 1, flare);
        for (let i = 0; i < 2; i++) {
          const dx = TWIN[i][0] * apart, dy = TWIN[i][1] * apart, size = TWIN[i][2], tint = TWIN[i][3];
          iso(v, starX + dx * bigT, starY + dy * bigT, 0);
          put(twin, i, Math.max(0.0001, size * bigT * twinIn * grow * (1 + 0.05 * Math.sin(time * 2.1 + i * 2))));
          const b = lerp(1.7, 2.3, flare) + 0.16 * Math.sin(time * 3 + i);
          twin.setColorAt(i, col.setRGB(tint[0] * b, tint[1] * b, tint[2] * b));
          for (let j = 0; j < 2; j++) {
            const out = twinIn * (0.4 + 0.6 * pop((W - 0.42 - j * 0.02) / 0.1)) * (i ? 1.45 : 2.1) * Math.pow(bigT, 0.75) * (j ? 0.56 * smooth(0.4, 0.5, W) : 1) * (1 + 0.06 * Math.sin(time * 1.7 + i + j));
            q4.setFromAxisAngle(FWD, j ? Math.PI / 4 - time * 0.1 : time * 0.07);
            s3.setScalar(Math.max(0.0001, out)); m4.compose(v, q4, s3); rays.setMatrixAt(i * 2 + j, m4);
            rays.setColorAt(i * 2 + j, col.setRGB(tint[0] * 1.4, tint[1] * 1.4, tint[2] * 1.4));
          }
        }
        twin.instanceMatrix.needsUpdate = true; twin.instanceColor.needsUpdate = true; rays.instanceMatrix.needsUpdate = true; rays.instanceColor.needsUpdate = true;
        iso(halo.position, starX + 0.06 * bigT, starY + 0.2 * bigT, 0);
        halo.scale.setScalar(Math.max(0.0001, twinIn * bigT * lerp(2.1, 3, smooth(0, 1, flare)) * (1 + 0.04 * Math.sin(time * 1.3))));
        halo.material.color.setScalar(lerp(0.2, 0.4, flare));

        // ---- two sparks leave the two flames and climb, winding round each other, to the two stars:
        //      straight up at first, then leaning over toward the pair
        const turns = 2.25, cX = F0X + (starX - F0X) * 0.12, cY = F0Y + (starY - F0Y) * 0.62;
        for (let i = 0; i < 2; i++) {
          const f0 = flame[i], tw = TWIN[i];
          for (let j = 0; j <= TRAIL; j++) {
            const e = climb - j * 0.012;
            let k = 0;
            if (e > 0 && climb < 1) {
              const e1 = 1 - e, ph = e * TAU * turns + i * Math.PI + Math.PI, rad = lerp(0.99, 0.45, e) + Math.sin(Math.PI * e) * 0.8, w = smooth(0.84, 1, e);
              const px = e1 * e1 * F0X + 2 * e * e1 * cX + e * e * starX, py = e1 * e1 * F0Y + 2 * e * e1 * cY + e * e * starY;
              let nx = -(e1 * (cY - F0Y) + e * (starY - cY)), ny = e1 * (cX - F0X) + e * (starX - cX); const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
              const off = Math.cos(ph) * rad;
              iso(v, lerp(px + nx * off, starX + tw[0] * apart * bigT, w), lerp(py + ny * off, starY + tw[1] * apart * bigT, w), lerp(f0[2], 0, e * e) + Math.sin(ph) * rad * 1.4 * (1 - w));
              k = big * (j ? 0.15 * Math.pow(1 - j / (TRAIL + 1), 1.3) * (1 - smooth(0.9, 1, climb)) : 0.2 * (1 + 0.14 * Math.sin(time * 9 + i))) * (1 + 0.22 * Math.sin(ph)) * smooth(0, 0.02, e) * (1 - smooth(0.975, 1, e));
            }
            if (k <= 0) { iso(v, f0[0], f0[1], f0[2]); k = 0.0001; }
            put(sparks, i * (TRAIL + 1) + j, k);
            const b = (j ? 2.4 : 3.6) * (1 + 0.2 * Math.sin(time * 7 + j * 1.3 + i));
            sparks.setColorAt(i * (TRAIL + 1) + j, col.setRGB(b, b * (i ? 0.72 : 0.86), b * (i ? 0.6 : 0.5)));
          }
        }
        sparks.instanceMatrix.needsUpdate = true; sparks.instanceColor.needsUpdate = true;

        // ---- the lamps: always burning, a little taller once the island is lit
        const lampIn = clamp((A - 0.08) / 0.1);
        for (let i = 0; i < 2; i++) { const w = 1 + Math.sin(time * 9 + i * 2.1) * 0.06; lamps[i].userData.flame.scale.set(w, 1 + lit * 0.1 + Math.sin(time * 12.5 + i * 1.3) * 0.1, w); }
        warm.intensity = lampIn * (16 + lit * 2 + Math.sin(time * 8.3) * 1.1);
        pool.material.color.setScalar(lampIn * (0.5 + lit * 0.06 + Math.sin(time * 8.3) * 0.025));
        fill.intensity = lit * 24;

        // ---- bulbs: lilac glass until the light reaches them: the mast lantern first, then down both sides to the lamps, then the footlights
        for (let n = 0; n < 2; n++) {
          const list = n ? beads : globes, im = n ? beadMesh : globeMesh;
          for (let i = 0; i < list.length; i++) {
            const b = list[i], on = clamp((W - b[4]) / 0.035), born = pop((A - b[5]) / 0.06), tint = b[6];
            v.set(b[0], b[1], b[2]);
            put(im, i, Math.max(0.0001, b[3] * born * (n ? 0.84 : 1) * (1 + 0.45 * Math.sin(Math.PI * on) + (n ? 0.3 : 0.12) * on)));
            const k = lerp(0.72, 1.62 + 0.3 * Math.sin(time * 3 + i * 1.7), easeOutCubic(on));
            im.setColorAt(i, col.setRGB(lerp(0.5, tint[0], on) * k, lerp(0.4, tint[1], on) * k, lerp(1, tint[2], on) * k));
          }
          im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true;
        }
        wireMat.uniforms.uDraw.value = clamp((A - 0.8) / 0.1); wireMat.uniforms.uGold.value = clamp((W - 0.5) / 0.22); wireMat.uniforms.uTime.value = time;

        // ---- the muggu: the dots ripple out, the two ribbons draw themselves round them, and in the show the chalk turns to gold light from the middle outward
        const gold = clamp((W - 0.6) / 0.14);
        for (let i = 0; i < dots.length; i++) {
          const dt2 = dots[i], born = pop((A - 0.2 - dt2[2] * 0.08) / 0.06), on = clamp((gold * 1.25 - dt2[2]) / 0.25);
          v.set(MX + dt2[0], FLOOR + 0.042, MZ2 + dt2[1]);
          put(dotMesh, i, Math.max(0.0001, 0.1 * born * (1 + 0.25 * Math.sin(Math.PI * on) + 0.15 * on)));
          const k = lerp(0.74, 1.25 + 0.2 * Math.sin(time * 2.2 - dt2[2] * 6), on);
          dotMesh.setColorAt(i, col.setRGB(lerp(0.78, 1, on) * k, lerp(0.72, 0.72, on) * k, lerp(1, 0.3, on) * k));
        }
        dotMesh.instanceMatrix.needsUpdate = true; dotMesh.instanceColor.needsUpdate = true;
        mugguMat.uniforms.uDraw.value = clamp((A - 0.26) / 0.18); mugguMat.uniforms.uGold.value = gold; mugguMat.uniforms.uTime.value = time;

        // ---- sky lanterns pop into being around the island and hover
        const LAN = portrait ? LAN_TALL : wideShort ? LAN_SHORT : LAN_WIDE;
        for (let i = 0; i < LAN.length; i++) {
          const L = LAN[i], born = L[3] ? clamp((W - 0.64 - i * 0.03) / 0.09) : 0;
          iso(v, L[0], L[1] + Math.sin(time * 0.9 + i * 1.3) * 0.22 - (1 - easeOutCubic(born)) * 1.6, L[2]);
          const k = Math.max(0.0001, L[3] * Math.sqrt(big) * pop(born));
          put(lanBody, i, k); put(lanCap, i, k);
          lanBody.setColorAt(i, col.setScalar(1.02 + 0.12 * Math.sin(time * 2.3 + i * 2)));
        }
        lanBody.instanceMatrix.needsUpdate = true; lanBody.instanceColor.needsUpdate = true; lanCap.instanceMatrix.needsUpdate = true;

        // ---- little lamps set afloat on the river, one after another
        for (let i = 0; i < DIYA.length; i++) {
          const born = pop((W - 0.74 - i * 0.028) / 0.07);
          const afloat = DIYA[i][2] === 0 ? 1 : 0;
          v.set(DIYA[i][0] + afloat * Math.sin(time * 0.4 + i) * 0.12, DIYA[i][2] + afloat * (0.07 + Math.sin(time * 1.5 + i * 1.7) * 0.02), DIYA[i][1]);
          put(diyaBowl, i, Math.max(0.0001, born));
          m4.makeScale(born || 0.0001, (born || 0.0001) * (1 + Math.sin(time * 11 + i * 2) * 0.12), born || 0.0001); m4.setPosition(v); diyaFlame.setMatrixAt(i, m4);
        }
        diyaBowl.instanceMatrix.needsUpdate = true; diyaFlame.instanceMatrix.needsUpdate = true;
        confetti.userData.update(time, smooth(0.7, 1, W) * 0.999, 0.5);

        // ---- the river wears its night colours while the camera is on this island (the same blend as the world's own theme)
        if (skinLaid) {
          const day = riverU && riverU.uA ? riverU.uA.value.r + riverU.uA.value.g + riverU.uA.value.b > 0.6 : true;      // false once the world itself darkens the river
          const k = day ? clamp((d + 0.14) / 0.26) : 0;
          skin.visible = k > 0.001; skinU.uAlpha.value = k * k * k * (k * (k * 6 - 15) + 10); skinU.uTime.value = time;
        }

        // ---- the story: he points at the pair of stars, she looks up along his arm, and the telescope is trained on them too
        const lean = 0.1 + 0.08 * smooth(0, 1, flare), sway = Math.sin(time * 0.7);
        groomRig.rotation.set(-lean, Math.PI / 4 + 0.5 + sway * 0.05, Math.sin(time * 0.9) * 0.02);
        brideRig.rotation.set(-lean * 0.8, Math.PI / 4 + 0.32 + Math.sin(time * 0.7 + 1) * 0.05, Math.sin(time * 0.9 + 0.6) * 0.025 - 0.07 - lit * 0.03);
        groom.position.y = Math.sin(Math.PI * clamp((W - 0.43) / 0.07)) * 0.5 + lit * Math.abs(Math.sin(time * 2.4)) * 0.07;
        bride.position.y = Math.sin(Math.PI * clamp((W - 0.45) / 0.07)) * 0.5 + lit * Math.abs(Math.sin(time * 2.4 + 0.5)) * 0.07;
        aim(starX - (CX + 0.56 - CZ + 0.56) / S2, starY - KY * (FLOOR + 1.3) + KXZ * (CX + CZ));
        v.y += 0.06 * Math.sin(time * 1.1) + 0.1 * flare; v.normalize();                // the arm is never quite still, and lifts when the pair flares
        arm.quaternion.setFromUnitVectors(UP, v.applyQuaternion(q4.copy(groomRig.quaternion).invert()));
        tube.quaternion.setFromUnitVectors(UP, aim(starX - (SX - SZ) / S2, starY - KY * (FLOOR + 1.5) + KXZ * (SX + SZ)));

        // ---- life: the ampersand floats, the letters take a bow when the lights reach them, garlands stir
        const bow = clamp((W - 0.59) / 0.1);                                     // (the ampersand only ever sways: turned edge-on it would stop reading as "&")
        aT.position.y = 0.16 + Math.sin(time * 1.4) * 0.1 + Math.sin(Math.PI * bow) * 0.6;
        aT.rotation.y = Math.sin(time * 0.7) * 0.16 + Math.sin(TAU * bow) * 0.4;
        sT.position.y = Math.sin(Math.PI * clamp((W - 0.56) / 0.1)) * 0.6;
        tT.position.y = Math.sin(Math.PI * clamp((W - 0.62) / 0.1)) * 0.6;
        for (let i = 0; i < gars.length; i++) gars[i].userData.sway(time, 0.05);
      },
    };
  },
};
