// ISLAND 3 — The Wedding. A toy mandapam with the sacred fire, the tera between bride and groom,
// talambralu, seven lamps for the seven steps, and a giant 14 standing behind it all.
//
// Layout (15 × 15, seen from +x +y +z): the 14 stands on a plinth along the back-right edge, the mandapam sits
// centre-left so nothing covers the numeral, the plaza in front holds the musicians, the guests and a muggu at the threshold.
// Inside the mandapam the front pillar splits the view into two bays. Everything the couple do happens in the sunlit
// left bay (the tera, the knots, the rice, the seven steps along the row of lamps); the fire has the right bay to itself.
import * as tk from '../toolkit.js';
import { RoundedBoxGeometry, SVGLoader } from '../../lib/three.js';
import { WEDDING_BEATS as BEATS, beatAmount } from '../../lib/beats.js';
const { THREE, PAL, mat, metal, glowMat, cyl, cone, ball, lathe, disc, group, at, Choreo, TAU, rng, clamp, lerp, easeOutBack, easeOutCubic, easeOutBounce, mergeGeometries } = tk;

/* ------------------------------------------------------------------ small helpers */
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const ramp = (a, b, v) => clamp((v - a) / (b - a));
const smooth = (a, b, v) => { const t = ramp(a, b, v); return t * t * (3 - 2 * t); };
const bump = (c, w, v) => { const t = (v - c) / w; return Math.exp(-t * t); };

const JASMINE = '#fffaf0', KANAKAMBARAM = '#ff7a3d', BRICK = '#b5562a', PEARL = '#fff3dc', JAGGERY = '#c07a26';

// Two vertex-coloured materials let a whole prop (many colours) be a single draw call.
const CLAY = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 });
const GILT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.85 });
const GLOW = new THREE.MeshBasicMaterial({ color: 0xffffff });   // instanced flames and bulbs: the instance colour carries the glow
const _m4 = new THREE.Matrix4();
const _pan = [0, 0, 0];

/** Merge every mesh under `root` into one clay mesh + one gilt mesh (plus one per special material). Keeps root's transform. */
function bake(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const clay = [], gilt = [], special = new Map(), loose = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    if (o.isInstancedMesh || Array.isArray(m) || o.userData.loose) { loose.push(o); return; }
    const src = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    src.applyMatrix4(_m4.multiplyMatrices(inv, o.matrixWorld));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', src.attributes.position); geo.setAttribute('normal', src.attributes.normal);
    const plain = m.isMeshStandardMaterial && m.side === THREE.FrontSide && !(m.emissiveIntensity > 0) && !m.flatShading;
    if (!plain) { if (!special.has(m)) special.set(m, []); special.get(m).push(geo); return; }
    const n = geo.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = m.color.r; col[i * 3 + 1] = m.color.g; col[i * 3 + 2] = m.color.b; }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    (m.metalness > 0.5 ? gilt : clay).push(geo);
  });
  const out = new THREE.Group();
  loose.forEach((o) => { _m4.multiplyMatrices(inv, o.matrixWorld).decompose(o.position, o.quaternion, o.scale); out.add(o); });
  const push = (list, material, shadow = true) => {
    if (!list.length) return;
    const mesh = new THREE.Mesh(list.length === 1 ? list[0] : mergeGeometries(list), material);
    mesh.castShadow = shadow; mesh.receiveShadow = shadow; out.add(mesh);
  };
  push(clay, CLAY); push(gilt, GILT);
  special.forEach((list, material) => push(list, material, !material.isMeshBasicMaterial));
  out.position.copy(root.position); out.quaternion.copy(root.quaternion); out.scale.copy(root.scale);
  return out;
}

/** A rounded box with fewer segments than tk.box, for small parts. Sits on the floor. */
const lbox = (w, h, d, color, r = 0.05) => { const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001)).translate(0, h / 2, 0), typeof color === 'string' ? mat(color) : color); m.castShadow = true; m.receiveShadow = true; return m; };
/** A 20-triangle ball with smooth normals: every instanced bead, petal and dash is one of these. */
const puff = () => { const geo = new THREE.IcosahedronGeometry(1, 0); geo.setAttribute('normal', geo.attributes.position.clone()); return geo; };
const lowRing = (R, r, color, seg = 18) => new THREE.Mesh(new THREE.TorusGeometry(R, r, 6, seg).rotateX(Math.PI / 2), typeof color === 'string' ? mat(color) : color);

/**
 * The toolkit's "4" is one self-crossing outline (stem over crossbar), which triangulates with hairline seams on the face.
 * This is the same glyph as a clean outer outline plus its counter, extruded exactly as tk.text3d does.
 */
function cleanFour(size, depth) {
  const k = size / 660, dz = depth / k, bevel = Math.min(18, dz * 0.12);
  const d = 'M15 119V270Q63 324 96 373Q130 422 154 468Q178 515 196 562Q215 610 234 661H498V254H584V119H498V0H337V119Z'
    + 'M337 254V540H333Q316 487 292 438Q268 388 240 344Q212 299 179 258V254Z';
  const data = new SVGLoader().parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${d}"/></svg>`);
  const shapes = []; data.paths.forEach((p) => shapes.push(...SVGLoader.createShapes(p)));
  const geo = new THREE.ExtrudeGeometry(shapes, { depth: dz - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 10 });
  geo.translate(0, 0, bevel);
  return geo;
}

/**
 * A lighter cousin of tk.person: the same proportions with a third of the triangles, so a whole wedding party fits the budget.
 * kind: 'bride' | 'groom' | 'woman' | 'man'. fine = rounder (for the couple). Returns an unbaked group.
 * The couple are dressed properly: a deep zari border, a vaddanam and a gold pallu for her; a gold-bordered pancha, a zari
 * waistband and a kumkum kanduva over one shoulder for him; garlands of jasmine and marigold and a pearl basikam for both.
 */
function doll({ kind = 'woman', body, accent = PAL.gold, h = 1.6, skin = PAL.skin, fine = false }) {
  const female = kind === 'bride' || kind === 'woman', wed = kind === 'bride' || kind === 'groom', k = h * 0.62, bh = k;
  const seg = fine ? 22 : 14, bw = fine ? 16 : 12, bhh = fine ? 12 : 7, tube = fine ? 6 : 5, around = fine ? 18 : 12;
  const ring = (R, r, material, sx = 1) => { const geo = new THREE.TorusGeometry(R, r, tube, around).rotateX(Math.PI / 2); if (sx !== 1) geo.scale(sx, 1, 1); return new THREE.Mesh(geo, material); };
  const orb = (r, color, w = bw, hh = bhh) => new THREE.Mesh(new THREE.SphereGeometry(r, w, hh), typeof color === 'string' ? mat(color) : color);
  const cloth = mat(body ?? (kind === 'bride' ? PAL.kumkum : kind === 'groom' ? PAL.cream : female ? PAL.pink : PAL.teal));
  const hem = (female ? (wed ? 0.43 : 0.46) : 0.3) * k;
  const prof = female
    ? [[0, 0], [hem, 0], [hem - 0.02 * k, 0.06 * h], [0.24 * k, bh * 0.72], [0.2 * k, bh], [0, bh]]
    : [[0, 0], [hem, 0], [hem + 0.02 * k, 0.05 * h], [0.27 * k, bh * 0.8], [0.2 * k, bh], [0, bh]];
  const radAt = (y) => { for (let i = 2; i < prof.length - 1; i++) if (y <= prof[i][1]) return lerp(prof[i - 1][0], prof[i][0], (y - prof[i - 1][1]) / (prof[i][1] - prof[i - 1][1])); return prof[prof.length - 2][0]; };
  // a band of cloth lying on the body between two heights (zari borders, waistbands)
  const band = (y0, y1, material, e = 0.012 * h) => lathe([[radAt(y0), y0], [radAt(y0) + e, y0], [radAt((y0 + y1) / 2) + e, (y0 + y1) / 2], [radAt(y1) + e, y1], [radAt(y1), y1]], material, seg);
  // a sash from one shoulder to the opposite hip, optionally with a gold edge
  const drape = (y, tilt, R, w, material, edge) => {
    const s = new THREE.Group(); s.position.y = y; s.rotation.z = tilt;
    const m = ring(R, w, material, 1 / Math.cos(tilt)); m.scale.y = 1.7; s.add(m);
    if (edge) s.add(at(ring(R + w * 0.3, w * 0.55, edge, 1 / Math.cos(tilt)), 0, w * 1.5, 0));
    return s;
  };
  const g = new THREE.Group();
  g.add(lathe(prof, cloth, seg));
  g.add(at(ring(female ? hem - 0.015 * k : hem + 0.01 * k, 0.035 * h, wed ? metal(accent) : mat(accent, { rough: 0.5 })), 0, 0.045 * h, 0));
  if (kind === 'bride') {
    g.add(band(0, 0.16 * h, metal(PAL.gold)));
    g.add(at(ring(radAt(bh * 0.5) + 0.004 * h, 0.03 * h, metal(PAL.gold)), 0, bh * 0.5, 0));            // vaddanam
    g.add(drape(bh * 0.8, 0.55, 0.245 * k, 0.03 * h, metal(PAL.gold)));                                   // pallu
  } else if (kind === 'groom') {
    g.add(band(0, 0.1 * h, metal(PAL.gold)));
    g.add(at(ring(radAt(0.125 * h) + 0.004 * h, 0.021 * h, mat(PAL.kumkum)), 0, 0.125 * h, 0));
    g.add(band(bh * 0.43, bh * 0.54, metal(PAL.gold)));
    g.add(drape(bh * 0.79, -0.6, 0.262 * k, 0.03 * h, mat(PAL.kumkum, { rough: 0.6 }), metal(PAL.gold)));   // kanduva
  } else {
    const sash = at(ring(0.235 * k, 0.03 * h, mat(accent, { rough: 0.5 })), 0, bh * 0.74, 0); sash.rotation.z = 0.5; g.add(sash);
  }
  // head, with the hair as a cap that sits clear of the skin so the hairline is a clean arc
  const hy = bh + 0.13 * h, hz = 0.02 * h, hr = 0.17 * h;
  g.add(at(orb(hr, skin), 0, hy, hz));
  g.add(at(new THREE.Mesh(new THREE.SphereGeometry(hr * 1.09, bw, Math.max(5, Math.round(bhh * 0.6)), 0, TAU, 0, Math.PI * (female ? 0.52 : 0.45)).rotateX(female ? -0.85 : -0.75), mat(PAL.hair)), 0, hy, hz));
  if (female) {
    g.add(at(orb(0.085 * h, PAL.hair, 8, 6), 0, hy + 0.07 * h, hz - 0.185 * h));
    const fl = at(ring(0.07 * h, 0.028 * h, mat(kind === 'bride' ? PAL.white : PAL.marigold)), 0, hy + 0.07 * h, hz - 0.205 * h); fl.rotation.x = Math.PI / 2; g.add(fl);
  }
  if (wed) {
    // the garland: jasmine and marigold beads lying on the shoulders and hanging to the waist, a rani pompom at the front
    const n = 14, br = 0.052 * h, cols = kind === 'bride' ? [JASMINE, PAL.marigold] : [PAL.marigold, JASMINE];
    for (let i = 0; i < n; i++) {
      const ph = (i / n) * TAU, w = (1 + Math.cos(ph)) / 2, y = bh * 0.9 - w * bh * 0.3, R = radAt(y) + br * 0.7;
      g.add(at(orb(i ? br : br * 1.25, i ? cols[i % 2] : PAL.rani, 7, 5), Math.sin(ph) * R, y, Math.cos(ph) * R));
    }
    // basikam: pearls across the forehead with a gold drop, and a string at each temple
    const put = (az, el, color, r = 0.03 * h) => g.add(at(orb(r, color, 6, 4), Math.sin(az) * Math.cos(el) * hr * 1.1, hy + Math.sin(el) * hr * 1.1, hz + Math.cos(az) * Math.cos(el) * hr * 1.1));
    [-0.66, -0.33, 0.33, 0.66].forEach((az) => put(az, 0.4, PAL.white));
    put(0, 0.37, metal(PAL.gold), 0.038 * h);
    [-1, 1].forEach((s) => { put(s * 1.0, 0.14, PAL.white); put(s * 1.04, -0.16, PAL.white); });
  }
  return g;
}

/** A person on a little rig: holder (entrance) > rig (hops, leans, walking) > inner (which way they face). */
function onRig(fig, x, y, z, ry = 0) {
  const inner = group(fig); inner.rotation.y = ry;
  const rig = group(inner);
  return { holder: at(group(rig), x, y, z), rig, inner, x, z, ry };
}

/** A banana plant with broad arching leaves. fan = [[direction, tilt, scale], …]: direction is the compass angle a leaf leans toward (0 = +z, π/2 = +x). */
const LEAF = (() => {
  const geo = new THREE.PlaneGeometry(1, 2.4, 2, 8), p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = (p.getY(i) + 1.2) / 2.4, x = p.getX(i), w = Math.sin(Math.min(1, t * 0.9 + 0.1) * Math.PI) * 0.95 + 0.12 * (1 - t);
    p.setXYZ(i, x * w, t * 2.4 * (1 - 0.2 * t), -t * t * 1.45 + Math.abs(x) * w * 0.3);
  }
  geo.computeVertexNormals(); return geo;
})();
function bananaPlant(h, fan) {
  const g = group(cyl(0.14, 0.23, h * 0.62, '#8bbf4a', 10), at(cyl(0.215, 0.225, 0.1, PAL.turmeric, 10), 0, h * 0.24, 0), at(cone(0.1, h * 0.36, PAL.banana, 6), 0, h * 0.6, 0));
  const leafMat = mat(PAL.banana, { side: THREE.DoubleSide, rough: 0.8 });
  fan.forEach(([dir, tilt, s]) => {
    const l = new THREE.Mesh(LEAF, leafMat); l.castShadow = true; l.receiveShadow = true; l.rotation.x = -tilt; l.scale.setScalar((s * h) / 3.8);
    const holder = group(l); holder.position.y = h * 0.58; holder.rotation.y = dir + Math.PI; g.add(holder);
  });
  return g;
}

/* ------------------------------------------------------------------ instanced systems (one draw call each) */
/** Flower beads for every garland on the island. They unroll bead by bead with `a`, then sway. Roof flowers follow the canopy when it bounces. */
function beadField(max) {
  const im = new THREE.InstancedMesh(puff(), mat('#ffffff', { rough: 0.85 }), max);
  im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false; im.count = 0;
  const P = new Float32Array(max * 3), R = new Float32Array(max), AT = new Float32Array(max), SW = new Float32Array(max * 2), PH = new Float32Array(max), RF = new Uint8Array(max);
  const c = new THREE.Color(), m4 = new THREE.Matrix4();
  let n = 0;
  const add = (x, y, z, r, color, when, swx = 0, swz = 0, ph = 0, roof = 0) => {
    if (n >= max) return;
    P[n * 3] = x; P[n * 3 + 1] = y; P[n * 3 + 2] = z; R[n] = r; AT[n] = Math.min(when, 0.95); SW[n * 2] = swx; SW[n * 2 + 1] = swz; PH[n] = ph; RF[n] = roof;
    im.setColorAt(n, c.set(color)); n++; im.count = n;
  };
  /** a string of beads hanging from p to q; it unrolls from `t0` to `t1` of the assembly */
  const swag = (p, q, o = {}) => {
    const k = o.n ?? 12, sag = o.sag ?? 0.55, colors = o.colors ?? [JASMINE, JASMINE, JASMINE, KANAKAMBARAM];
    const dx = q.x - p.x, dz = q.z - p.z, len = Math.hypot(dx, dz) || 1, sway = o.sway ?? 0.12;
    for (let i = 0; i < k; i++) {
      const t = k === 1 ? 0.5 : i / (k - 1), w = Math.sin(Math.PI * t);
      add(lerp(p.x, q.x, t), lerp(p.y, q.y, t) - w * sag, lerp(p.z, q.z, t), o.r ?? 0.12, colors[i % colors.length],
        lerp(o.t0 ?? 0.6, o.t1 ?? 0.7, t), (-dz / len) * sway * w, (dx / len) * sway * w, i * 0.4);
    }
  };
  const update = (time, a, roofY, stretch) => {
    for (let i = 0; i < n; i++) {
      const k = a >= 1 ? 1 : easeOutBack(clamp((a - AT[i]) / 0.05));
      const s = Math.max(0.0001, R[i] * k), sw = Math.sin(time * 1.7 + PH[i]);
      const y = RF[i] ? roofY + (P[i * 3 + 1] - roofY) * stretch : P[i * 3 + 1];
      m4.makeScale(s, s, s).setPosition(P[i * 3] + SW[i * 2] * sw, y, P[i * 3 + 2] + SW[i * 2 + 1] * sw);
      im.setMatrixAt(i, m4);
    }
    im.instanceMatrix.needsUpdate = true;
  };
  return { mesh: im, add, swag, update };
}

/** Every flame on the island. `lit` takes a flame from nothing to full size once; after that it only flickers and swells, never dims. */
function flameField(max) {
  const geo = new THREE.LatheGeometry([[0, 0], [0.2, 0.05], [0.3, 0.25], [0.26, 0.45], [0.15, 0.7], [0.05, 0.9], [0, 1]].map(([x, y]) => new THREE.Vector2(x, y)), 8);
  const im = new THREE.InstancedMesh(geo, GLOW, max);
  im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false; im.count = 0;
  const list = [], c = new THREE.Color(), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const add = (x, y, z, w, h, color, power = 3, phase = 0) => {
    const f = { x, y, z, w, h, phase, lit: 1, swell: 1 };
    im.setColorAt(list.length, c.set(color).multiplyScalar(power)); list.push(f); im.count = list.length;
    return f;
  };
  const update = (time) => {
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      const fl = 1 + Math.sin(time * (8 + (i % 4) * 1.7) + f.phase) * 0.1 + Math.sin(time * 17.3 + f.phase * 2.1) * 0.05;
      const k = Math.max(0.0001, f.lit) * f.swell;
      s.set(f.w * k * (2 - fl), f.h * k * fl, f.w * k * (2 - fl));
      p.set(f.x + Math.sin(time * 3.1 + f.phase) * 0.02 * f.h, f.y, f.z);
      q.setFromAxisAngle(up, time * 1.3 + f.phase);
      m4.compose(p, q, s); im.setMatrixAt(i, m4);
    }
    im.instanceMatrix.needsUpdate = true;
  };
  return { mesh: im, add, update };
}

/** The garland lights: pearl beads until `lit(order)` says otherwise, then warm bulbs that twinkle. */
function bulbField(max) {
  const im = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 7, 5), GLOW, max);
  im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false; im.count = 0;
  const list = [], c = new THREE.Color(), off = new THREE.Color(PEARL).multiplyScalar(0.9), m4 = new THREE.Matrix4();
  const add = (x, y, z, r, color, when, order) => { list.push({ x, y, z, r, color: new THREE.Color(color), when: Math.min(when, 0.96), order }); im.count = list.length; im.setColorAt(list.length - 1, off); };
  const update = (time, a, lit) => {
    for (let i = 0; i < list.length; i++) {
      const b = list[i], on = lit(b.order);
      const k = a >= 1 ? 1 : easeOutBack(clamp((a - b.when) / 0.04));
      const s = Math.max(0.0001, b.r * k * (1 + Math.sin(Math.PI * on) * 0.7));
      m4.makeScale(s, s, s).setPosition(b.x, b.y, b.z); im.setMatrixAt(i, m4);
      im.setColorAt(i, c.copy(b.color).multiplyScalar(2.5 * (0.8 + 0.2 * Math.sin(time * 3 + i * 1.7))).lerp(off, 1 - on));
    }
    im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true;
  };
  return { mesh: im, add, update };
}

/** Talambralu: turmeric rice and pearls arcing from each to the other, a soft rain from above, and what stays on the carpet and the steps. */
function riceField(count, y0, land) {
  const flying = Math.round(count * 0.8), total = count;
  const im = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), mat('#ffffff', { rough: 0.85 }), total);
  im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false;
  const r = rng(14), seeds = [], c = new THREE.Color();
  const colors = ['#ffd23f', '#ffc531', '#ffe27a', '#ffb81f', '#fffaf0'];
  for (let i = 0; i < total; i++) {
    const pearl = r() < 0.16;
    const s = { ph: r(), mode: i < flying ? (r() < 0.36 ? 2 : i % 2) : 3, ang: r() * TAU, rad: r(), spin: r(), on: r(), pearl, sp: 0.7 + r() * 0.35, x: 0, y: 0, z: 0 };
    if (s.mode === 3) land(s, r);
    seeds.push(s);
    im.setColorAt(i, c.set(pearl ? '#ffffff' : colors[Math.floor(r() * 4)]));
  }
  im.instanceColor.needsUpdate = true;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
  /** amount: how hard they shower each other (0..1); rain: blessings from the guests (0..1); settled: rice that has landed for good; g/b = where groom and bride stand; big = grain size */
  const update = (time, amount, rain, settled, gx, gz, bx, bz, big) => {
    const cx = (gx + bx) / 2, cz = (gz + bz) / 2;
    for (let i = 0; i < total; i++) {
      const d = seeds[i];
      let k = 0;
      if (d.mode === 3) {            // landed around their feet, with a few handfuls over the edge of the dais and down the steps
        k = easeOutBack(clamp((settled - d.on * 0.85) / 0.12));
        p.set(d.x, d.y, d.z);
        e.set(1.5, d.ang, d.spin * 3);
      } else if ((d.mode === 2 ? Math.max(amount, rain) : amount) > d.on) {
        const t = (d.ph + time * d.sp * 0.8) % 1;
        k = Math.min(1, t * 12) * Math.min(1, (1 - t) * 9);
        if (d.mode === 2) {          // blessings from above
          p.set(cx + Math.cos(d.ang) * d.rad * 1.7 + Math.sin(time * 1.2 + d.ph * 20) * 0.12, y0 + 4.2 - t * 4.15, cz + Math.sin(d.ang) * d.rad * 1.3);
        } else {                     // one showers the other: up from the hands, high over, and down around the head and shoulders
          const fx = d.mode ? bx : gx, fz = d.mode ? bz : gz, tx = d.mode ? gx : bx, tz = d.mode ? gz : bz;
          if (t < 0.5) {
            const u = t / 0.5;
            p.set(lerp(fx, tx, 0.18 + u * 0.82) + Math.cos(d.ang) * 0.16, y0 + 1.6 + u * 1.3 + Math.sin(Math.PI * u) * (0.75 + d.rad * 0.55), lerp(fz, tz, u) + Math.sin(d.ang) * 0.18);
          } else {
            const u = (t - 0.5) / 0.5, rr = 0.3 + u * (0.4 + d.rad * 0.75);
            p.set(tx + Math.cos(d.ang) * rr, y0 + 2.9 - u * u * 2.85, tz + Math.sin(d.ang) * rr);
          }
        }
        e.set(time * (2 + d.spin * 3) + d.ang, time * (1 + d.rad * 2), d.spin * 6);
      }
      q.setFromEuler(e);
      if (d.pearl) s.setScalar(0.095 * k * big); else s.set(0.06 * k * big, 0.15 * k * big, 0.06 * k * big);
      if (k <= 0) s.setScalar(0.0001);
      m4.compose(p, q, s); im.setMatrixAt(i, m4);
    }
    im.instanceMatrix.needsUpdate = true;
  };
  return { mesh: im, update };
}

/**
 * Solid motion-graphics bursts: two of them (A and B), each a ring of short radial strokes that runs out across the dais and
 * over its edge, with petals flung above it. Plus a few jasmine petals always drifting down under the canopy.
 * Set ring.t (0..1; anything else hides it), .x, .z, .R, .lift, then update(time).
 */
function burstField(DASH, PETAL, DRIFT, y0, edge, ledgeAt, floorAt) {
  const per = DASH + PETAL, total = per * 2 + DRIFT;
  const im = new THREE.InstancedMesh(puff(), mat('#ffffff', { rough: 0.6 }), total);
  im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false;
  const r = rng(77), seeds = [], c = new THREE.Color();
  const petals = [PAL.marigold, JASMINE, PAL.turmeric, PAL.rani];
  for (let i = 0; i < total; i++) {
    const ringIx = i < per ? 0 : i < per * 2 ? 1 : 2, j = i - Math.min(ringIx, 2) * per;
    seeds.push([r(), r(), r(), r()]);
    im.setColorAt(i, c.set(ringIx === 2 ? (j % 4 === 3 ? KANAKAMBARAM : JASMINE) : j < DASH ? (ringIx ? PAL.rani : JASMINE) : petals[(j + ringIx) % 4]));
  }
  im.instanceColor.needsUpdate = true;
  const rings = [{ t: 0, x: 0, z: 0, R: 4.5, lift: 1.3 }, { t: 0, x: 0, z: 0, R: 4.5, lift: 1.3 }];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const update = (time) => {
    for (let k = 0; k < 2; k++) {
      const g = rings[k], t = g.t, live = t > 0 && t < 1, out = live ? easeOutCubic(t) : 0;
      for (let j = 0; j < per; j++) {
        const i = k * per + j, sd = seeds[i];
        if (!live) { s.setScalar(0.0001); p.set(g.x, y0, g.z); q.identity(); }
        else if (j < DASH) {
          const ang = (j / DASH) * TAU + k * 0.5, rad = lerp(0.6, g.R, out);
          const px = g.x + Math.cos(ang) * rad, pz = g.z + Math.sin(ang) * rad, m = Math.max(Math.abs(px), Math.abs(pz));
          p.set(px, m > edge + 0.4 ? floorAt + 0.07 : m > edge ? ledgeAt + 0.07 : y0 + 0.07, pz);      // off the carpet, over the edge, onto the plaza
          q.setFromAxisAngle(up, -ang);
          const fade = Math.min(1, t * 12) * (1 - smooth(0.6, 1, t));
          s.set(lerp(0.46, 0.2, t) * fade + 0.0001, 0.06 * fade + 0.0001, 0.085 * fade + 0.0001);
        } else {
          const ang = ((j - DASH + 0.5) / PETAL) * TAU + k * 0.9 + sd[0] * 0.3, rad = lerp(0.3, g.R * (0.7 + sd[1] * 0.4), out);
          p.set(g.x + Math.cos(ang) * rad, y0 + 0.3 + Math.sin(Math.PI * Math.min(1, t * 1.1)) * g.lift * (0.55 + sd[2] * 0.9) - t * t * 0.7, g.z + Math.sin(ang) * rad);
          e.set(t * 9 * (0.5 + sd[3]) + sd[0] * 6, ang + t * 5, t * 7 * sd[1]); q.setFromEuler(e);
          const fade = Math.min(1, t * 10) * (1 - smooth(0.7, 1, t));
          s.set(0.17 * fade + 0.0001, 0.05 * fade + 0.0001, 0.12 * fade + 0.0001);
        }
        m4.compose(p, q, s); im.setMatrixAt(i, m4);
      }
    }
    for (let j = 0; j < DRIFT; j++) {     // jasmine shaken loose from the canopy: it appears under the valance and settles on the carpet
      const i = per * 2 + j, sd = seeds[i], t = (sd[0] + time * (0.07 + sd[1] * 0.04)) % 1, right = j % 3 === 2;
      const along = right ? -2.3 + sd[2] * 2.4 : -2.7 + sd[2] * 3.3, depth = 3.0 - t * 1.7 + Math.sin(time * 0.9 + sd[3] * 20) * 0.16;
      p.set(right ? depth : along, y0 + 3.9 - t * 3.85, right ? along : depth);
      e.set(time * (0.8 + sd[1]) + sd[2] * 6, time * 0.6 + sd[3] * 6, time * (0.5 + sd[0])); q.setFromEuler(e);
      const fade = Math.min(1, t * 8) * Math.min(1, (1 - t) * 12);
      s.set(0.1 * fade + 0.0001, 0.035 * fade + 0.0001, 0.075 * fade + 0.0001);
      m4.compose(p, q, s); im.setMatrixAt(i, m4);
    }
    im.instanceMatrix.needsUpdate = true;
  };
  return { mesh: im, rings, update };
}

/** A flat, solid, unlit ring on the floor whose radius and thickness are set every frame it is alive: the "ring of light", drawn as a graphic. */
function floorRing(color, N = 56) {
  const pos = new Float32Array((N + 1) * 6), idx = [], COS = new Float32Array(N + 1), SIN = new Float32Array(N + 1);
  for (let i = 0; i <= N; i++) { COS[i] = Math.cos((i / N) * TAU); SIN[i] = Math.sin((i / N) * TAU); if (i < N) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })); mesh.frustumCulled = false; mesh.visible = false;
  const set = (x, y, z, rin, rout) => {
    mesh.visible = rout > rin;
    if (!mesh.visible) return;
    for (let i = 0; i <= N; i++) { const o = i * 6; pos[o] = x + COS[i] * rin; pos[o + 1] = y; pos[o + 2] = z + SIN[i] * rin; pos[o + 3] = x + COS[i] * rout; pos[o + 4] = y; pos[o + 5] = z + SIN[i] * rout; }
    geo.attributes.position.needsUpdate = true;
  };
  return { mesh, set };
}

/** Embers rising from the sacred fire and drifting out from under the canopy. They are sparks, not flames: the fire itself never changes. */
function emberField(n, x0, y0, z0) {
  const im = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), GLOW, n);
  im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false;
  const r = rng(31), seeds = [], c = new THREE.Color(), m4 = new THREE.Matrix4();
  for (let i = 0; i < n; i++) { seeds.push([r(), r(), r(), r()]); im.setColorAt(i, c.set(i % 3 ? '#ffb030' : '#ffe0a0').multiplyScalar(i % 3 ? 2.1 : 2.5)); }
  im.instanceColor.needsUpdate = true;
  const update = (time, lit, swell) => {
    for (let i = 0; i < n; i++) {
      const sd = seeds[i], t = (sd[0] + time * (0.26 + sd[1] * 0.16)) % 1;
      const k = Math.max(0.0001, lit * swell * (0.05 + sd[2] * 0.035) * Math.min(1, t * 7) * Math.pow(1 - t, 0.6));
      const wob = Math.sin(time * 2.3 + sd[3] * 20) * 0.12 * t;
      m4.makeScale(k, k * 1.5, k).setPosition(x0 + (sd[2] - 0.5) * 0.5 + t * 1.0 + wob, y0 + 0.5 + t * 2.3, z0 + (sd[3] - 0.5) * 0.5 - t * 0.1 + wob * 0.5);
      im.setMatrixAt(i, m4);
    }
    im.instanceMatrix.needsUpdate = true;
  };
  return { mesh: im, update };
}

/* ------------------------------------------------------------------ the island */
export default {
  id: 'wedding',
  theme: { top: '#9c0f2c', bottom: '#ff5a36', glow: '#ffc531', ground: '#ff8f73', shadow: '#560716', gridAlpha: 0.07, sunPower: 2.0, hemiPower: 0.74, bloom: 0.34 },
  focus: { size: 25, minWidth: 25.5, offset: [0.5, 2.0, -0.5] },
  overlay: { petals: 0.3, dust: 0, colors: ['#ffc531', '#fff6e6', '#ff9f1c'], light: 1.15 },
  // a slow push toward the viewer; on narrower landscape screens the island also slides left, clear of the page's progress rail
  pan: (h, f) => {
    const k = f && !f.portrait ? clamp((1.76 - (f.aspect || 1.6)) / 0.4) * (1 + h * 0.5) : 0;
    _pan[0] = h * 0.5 + k; _pan[1] = 0; _pan[2] = h * 0.5 - k;
    return _pan;
  },

  build({ quality }) {
    const g = new THREE.Group(); const ch = new Choreo();
    const lite = quality.tier < 2;
    const FLOOR = 0.6;                       // top of the platform
    const MX = -2.45, MZ = 0.05;             // where the mandapam stands
    const DAIS = 0.75, D = 0.81;             // dais top and carpet top (above the mandapam's origin)
    const P = 2.9, HC = 5.2, YB = DAIS + HC; // pillar offset, pillar height, underside of the canopy

    // Assembly: structure first (it happens while the island is still sliding into the frame), showpieces from 0.6 on.
    g.add(ch.pop(tk.platform({ w: 15, d: 15, h: FLOOR, top: '#fff1dc', side: PAL.maroon }), 0, { dur: 0.2 }));

    /* ---------- the giant 14 on its plinth, along the back-right edge */
    const NX = 3.3, NZ = -6.0;
    const plinth = bake(group(lbox(7.7, 0.5, 2.4, PAL.kumkum, 0.12), at(lbox(7.3, 0.3, 2.0, PAL.turmeric, 0.1), 0, 0.5, 0)));
    g.add(ch.pop(at(plinth, NX, FLOOR, NZ), 0.04, { dur: 0.2 }));
    const num = at(tk.text3d('14', { size: 5.2, depth: 1.5, color: PAL.cream, side: PAL.rani }), NX, FLOOR + 0.8, NZ);
    num.userData.chars[1].children[0].geometry = cleanFour(5.2, 1.5);
    const fu = 1 / num.children[0].scale.x;                  // the characters live in font units
    ch.drop(num.userData.chars[0], 0.66, { from: 9 * fu, dur: 0.16 }); ch.drop(num.userData.chars[1], 0.74, { from: 9 * fu, dur: 0.16 });
    g.add(num);

    /* ---------- the mandapam */
    const M = at(new THREE.Group(), MX, FLOOR, MZ); g.add(M);
    M.add(ch.pop(lbox(8.1, 0.35, 8.1, PAL.kumkum, 0.12), 0.06, { dur: 0.18 }));
    M.add(ch.pop(at(lbox(7.4, 0.4, 7.4, PAL.cream, 0.12), 0, 0.35, 0), 0.1, { dur: 0.18 }));
    M.add(ch.pop(at(bake(group(lbox(5.2, 0.05, 5.2, PAL.rani, 0.02), at(lbox(4.9, 0.08, 4.9, PAL.turmeric, 0.03), 0, 0, 0))), 0, D - 0.08, 0), 0.14, { dur: 0.16 }));
    const SZ = 3.9, TREAD = 0.38;            // the entrance steps
    M.add(ch.rise(at(bake(group([0, 1, 2].map((i) => at(lbox(2.6, (DAIS / 3) * (3 - i), TREAD + 0.02, PAL.kumkum, 0.04), 0, 0, i * TREAD)))), 0, 0, SZ), 0.18, { dur: 0.14 }));

    const pillarShape = [[0, 0], [0.44, 0], [0.46, 0.1], [0.4, 0.2], [0.3, 0.26], [0.34, 0.36], [0.26, 0.46], [0.24, 2.4], [0.21, 4.55], [0.22, 4.8], [0.36, 5.05], [0.42, HC], [0, HC]];
    const makePillar = () => bake(group(lathe(pillarShape, metal(PAL.gold), 16),
      at(cyl(0.3, 0.3, 0.14, metal(PAL.rani), 16), 0, 2.4, 0), at(cyl(0.27, 0.27, 0.14, metal(PAL.rani), 16), 0, 4.5, 0)));
    [[-P, -P], [-P, P], [P, -P], [P, P]].forEach(([x, z], i) => M.add(ch.rise(at(makePillar(), x, DAIS, z), 0.22 + i * 0.04, { dur: 0.18 })));

    // the canopy: a kumkum beam with a gold cornice and a scalloped valance, three flower-decked tiers with scalloped lips, a kalasam.
    // It all hangs in one rig so the whole roof can bounce at the muhurtham.
    const roof = at(new THREE.Group(), 0, YB, 0); M.add(roof);
    const tabGeo = new THREE.CylinderGeometry(0.3, 0.3, 0.1, 12).rotateX(Math.PI / 2), tabSmall = new THREE.CylinderGeometry(0.2, 0.2, 0.1, 10).rotateX(Math.PI / 2);
    const finial = (x, y, z, s = 1) => at(lathe([[0, 0], [0.14, 0], [0.16, 0.04], [0.07, 0.1], [0.17, 0.22], [0.18, 0.3], [0.07, 0.4], [0.035, 0.52], [0, 0.56]], metal(PAL.gold), 10), x, y, z, 0, s);
    const scallops = (parts, geo, color, half, y, step) => {      // along the two sides we can see
      const n = Math.max(2, Math.round((half * 2) / step)), c = mat(color);
      for (let i = 0; i < n; i++) {
        const t = ((i + 0.5) / n - 0.5) * half * 2;
        const a1 = new THREE.Mesh(geo, c); a1.position.set(t, y, half); parts.push(a1);
        const a2 = new THREE.Mesh(geo, c); a2.rotation.y = Math.PI / 2; a2.position.set(half, y, t); parts.push(a2);
      }
    };
    const beamParts = [lbox(6.7, 0.55, 6.7, PAL.kumkum, 0.14), at(lbox(7.0, 0.16, 7.0, '#ffcb52', 0.06), 0, 0.55, 0)];
    scallops(beamParts, tabGeo, PAL.rani, 3.3, 0.02, 0.6);
    [[-1, 1], [1, 1], [1, -1]].forEach(([sx, sz]) => beamParts.push(finial(sx * 3.3, 0.69, sz * 3.3)));
    roof.add(ch.drop(bake(group(beamParts)), 0.42, { from: 6, dur: 0.16 }));
    const TIERS = [[5.5, PAL.cream, PAL.kumkum], [4.1, PAL.turmeric, PAL.rani], [2.7, PAL.rani, PAL.gold]];
    TIERS.forEach(([w, c, lip], i) => {
      const tier = [lbox(w, 0.6, w, c, 0.16), at(lbox(w + 0.14, 0.17, w + 0.14, lip, 0.07), 0, 0.43, 0), at(lbox(w - 0.1, 0.06, w - 0.1, c, 0.02), 0, 0.575, 0)];
      scallops(tier, tabSmall, lip, w / 2, 0.43, 0.42);
      if (i < 2) [[-1, 1], [1, 1], [1, -1]].forEach(([sx, sz]) => tier.push(finial(sx * (w / 2 - 0.3), 0.62, sz * (w / 2 - 0.3), 0.85 - i * 0.1)));
      roof.add(ch.drop(at(bake(group(tier)), 0, 0.71 + i * 0.6, 0), 0.48 + i * 0.04, { from: 5, dur: 0.14 }));
    });
    const kalasam = bake(group(lathe([[0, 0], [0.62, 0], [0.66, 0.1], [0.34, 0.22], [0.28, 0.34], [0.52, 0.52], [0.6, 0.72], [0.5, 0.9], [0.24, 1.02], [0.3, 1.1], [0.14, 1.2], [0.08, 1.42], [0, 1.5]], metal(PAL.gold), 20), at(ball(0.13, metal(PAL.gold), 12), 0, 1.52, 0)));
    const KY = 0.71 + 3 * 0.6 + 0.03;
    const kalasamRig = at(group(kalasam), 0, KY, 0);
    roof.add(ch.spin(kalasamRig, 0.62, { dur: 0.14 }));

    // a mango-leaf toranam across the entrance side, hanging below the scallops where it can be seen
    M.add(ch.pop(at(group(tk.toranam(V3(-P - 0.1, 0, 0), V3(P + 0.1, 0, 0), 19)), 0, YB - 0.2, 3.36), 0.76, { dur: 0.12 }));

    /* ---------- instanced systems live in the mandapam's space */
    const toM = (x, y, z) => [x - MX, y - FLOOR, z - MZ];
    const beads = beadField(320), flames = flameField(32), bulbs = bulbField(64);
    M.add(beads.mesh, flames.mesh, bulbs.mesh);

    // the roof in flower: a zigzag of blossoms on every ledge we can see, a ring of jasmine round the kalasam
    const ledge = (o, y, cols, when) => {
      const L = o - 0.44, n = Math.max(5, Math.round((2 * L) / (lite ? 0.44 : 0.34)));     // the corners belong to the finials
      for (let s = 0; s < 2; s++) for (let j = 0; j < n; j++) {         // the two sides we can see
        const t = lerp(L, -L, j / (n - 1)), oo = o + (j % 2 ? 0.12 : -0.12);
        beads.add(s ? oo : t, y + 0.035, s ? t : oo, 0.118, cols[j % cols.length], when + (j / n) * 0.07 + s * 0.015, 0, 0, 0, 1);
      }
    };
    ledge(3.14, YB + 0.71, [JASMINE, KANAKAMBARAM], 0.64);
    ledge(2.41, YB + 1.345, [PAL.marigold, PAL.rani], 0.68);
    ledge(1.71, YB + 1.945, [JASMINE, PAL.rani], 0.72);
    for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU + 0.3; beads.add(Math.cos(a) * 0.98, YB + KY + 0.03, Math.sin(a) * 0.98, 0.115, i % 2 ? KANAKAMBARAM : JASMINE, 0.76 + i * 0.006, 0, 0, 0, 1); }

    // swags of jasmine and kanakambaram on the two open sides, with tassels; a jasmine spiral up three pillars
    const SY = YB - 0.2, SO = P + 0.34;
    [0, 1].forEach((side) => {
      const pt = (t, y) => (side ? V3(SO, y, t) : V3(t, y, SO));
      [[-P, 0], [0, P]].forEach(([t0, t1], j) => beads.swag(pt(side ? -t0 : t0, SY), pt(side ? -t1 : t1, SY), { n: quality.count(13, 9), sag: 0.6, t0: 0.76 + side * 0.03 + j * 0.02, t1: 0.82 + side * 0.03 + j * 0.02 }));
      [-P, 0, P].forEach((t, j) => { for (let i = 0; i < 4; i++) { const p = pt(t, SY - 0.05 - i * 0.27); beads.add(p.x, p.y, p.z, i === 3 ? 0.17 : 0.11, i === 3 ? PAL.marigold : i === 2 ? KANAKAMBARAM : JASMINE, 0.84 + j * 0.015 + i * 0.01, side ? 0.05 * i : 0, side ? 0 : 0.05 * i, j); } });
    });
    [[-P, P], [P, P], [P, -P]].forEach(([x, z], j) => {
      const n = quality.count(20, 12);
      for (let i = 0; i < n; i++) { const t = i / (n - 1), a = t * TAU * 2.4 + j; beads.add(x + Math.cos(a) * 0.31, DAIS + 0.62 + t * 3.75, z + Math.sin(a) * 0.31, 0.09, i % 4 === 3 ? KANAKAMBARAM : JASMINE, 0.42 + j * 0.03 + t * 0.14); }
    });
    // a marigold garland along the front of the plinth
    { const [x0, y0, z0] = toM(NX - 3.65, FLOOR + 0.46, NZ + 1.24); for (let j = 0; j < 4; j++) beads.swag(V3(x0 + j * 1.825, y0, z0), V3(x0 + (j + 1) * 1.825, y0, z0), { n: quality.count(8, 6), sag: 0.22, r: 0.1, colors: [PAL.marigold, PAL.turmeric], t0: 0.84 + j * 0.02, t1: 0.88 + j * 0.02, sway: 0.03 }); }

    // garland lights: along the beam on the two open sides, then along the plinth of the 14
    const NB = quality.count(11, 8);
    for (let i = 0; i < NB; i++) {
      const t = lerp(3.0, -3.0, i / (NB - 1)), o = (i / (NB - 1)) * 0.6;
      bulbs.add(t, YB + 0.3, 3.43, 0.085, '#ffd27a', 0.9 + o * 0.08, o);
      bulbs.add(3.43, YB + 0.3, t, 0.085, '#ffd27a', 0.9 + o * 0.08, o);
    }
    const NP = quality.count(13, 9);
    for (let i = 0; i < NP; i++) { const [x, y, z] = toM(lerp(NX - 3.5, NX + 3.5, i / (NP - 1)), FLOOR + 0.6, NZ + 1.1); bulbs.add(x, y, z, 0.1, i % 2 ? '#ffd27a' : '#ff9fc0', 0.92 + (i / NP) * 0.04, 0.62 + (i / (NP - 1)) * 0.38); }

    /* ---------- the sacred fire, alone in the right bay */
    const FX = 1.0, FZ = -1.0;
    const kundam = bake(group(lbox(1.55, 0.17, 1.55, '#cf6a3c'), at(lbox(1.3, 0.16, 1.3, BRICK), 0, 0.17, 0), at(lbox(1.05, 0.14, 1.05, '#8a3a1a'), 0, 0.33, 0),
      disc(0.42, glowMat('#ff7a1a', 1.7), 0.475, 20)));
    M.add(ch.pop(at(kundam, FX, D, FZ), 0.5, { dur: 0.14 }));
    const FY = D + 0.47;
    const tongues = [
      flames.add(FX - 0.06, FY, FZ - 0.06, 1.4, 1.7, '#ff7a12', 1.2, 0.0), flames.add(FX + 0.3, FY, FZ - 0.14, 0.85, 1.15, '#ff4a0e', 1.1, 1.7), flames.add(FX - 0.16, FY, FZ + 0.3, 0.85, 1.2, '#ff4a0e', 1.1, 3.1),
      flames.add(FX - 0.3, FY, FZ - 0.3, 0.7, 1.0, '#ff5a10', 1.1, 4.4), flames.add(FX + 0.2, FY, FZ + 0.2, 0.8, 1.3, '#ffc02a', 2.0, 5.6), flames.add(FX + 0.34, FY + 0.02, FZ + 0.34, 0.42, 0.72, '#fff0b4', 2.6, 2.3),
    ];
    const fireLight = new THREE.PointLight('#ff9a2e', 14, 13, 1.6); fireLight.position.set(FX, D + 1.7, FZ); M.add(fireLight);
    const embers = emberField(quality.count(16, 10), FX, FY, FZ); M.add(embers.mesh);

    /* ---------- seven lamps for the seven steps, in a row along the front of the left bay */
    const LZ = 3.33, LS = 0.82, lampX = (i) => -1.8 + i * 0.6;
    const bowlGeo = new THREE.LatheGeometry([[0, 0], [0.22, 0], [0.24, 0.04], [0.1, 0.1], [0.08, 0.22], [0.3, 0.32], [0.34, 0.4], [0.3, 0.42], [0, 0.36]].map(([x, y]) => new THREE.Vector2(x, y)), 12);
    const bowls = new THREE.InstancedMesh(bowlGeo, metal(PAL.brass), 7); bowls.castShadow = true; bowls.receiveShadow = true; bowls.frustumCulled = false; M.add(bowls);
    // a lamp flame is gold with a pale heart, like the sacred fire in small
    const lampFlame = (x, y, z, s, ph) => { const f = flames.add(x, y, z, s, s, '#ff8a14', 1.25, ph), core = flames.add(x + s * 0.15, y + s * 0.03, z + s * 0.15, s * 0.42, s * 0.6, '#ffe9a6', 2.3, ph + 1); return { set(lit, swell) { f.lit = lit; f.swell = swell; core.lit = lit; core.swell = swell; } }; };
    const stepFlames = []; for (let i = 0; i < 7; i++) stepFlames.push(lampFlame(lampX(i), DAIS + 0.37 * LS, LZ, 0.48, i * 1.3));

    /* ---------- the tera: rani silk with a gold border, hung from the canopy between bride and groom */
    const TX = -1.1, TZ = 1.8, TH = 2.3, TW = 1.7, teraTop = 2.62;   // teraTop = rod height above the carpet
    const wave = (geo) => { const p = geo.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i), z = p.getZ(i); p.setX(i, p.getX(i) + Math.sin(z * 6.6) * 0.075 * (0.3 + 0.7 * clamp(-y / TH))); } geo.computeVertexNormals(); return geo; };
    const strip = (y0, y1, color, glow, thick = 0.07) => new THREE.Mesh(wave(new THREE.BoxGeometry(thick, y1 - y0, TW, 1, Math.max(1, Math.round((y1 - y0) / 0.3)), 20).translate(0, -(y0 + y1) / 2, 0)), mat(color, { rough: 0.55, emissive: color, emissiveIntensity: glow }));
    const silk = [strip(0.1, 1.8, PAL.rani, 0.5), strip(0, 0.1, PAL.gold, 0.3, 0.085), strip(1.8, 1.88, PAL.cream, 0.3, 0.085), strip(1.88, TH, PAL.gold, 0.3, 0.085)];
    const buttaGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.03, 8).rotateZ(Math.PI / 2);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3 + (r % 2); c++) {   // little zari buttas on the side we see
      const y = 0.45 + r * 0.48, z = (c - (2 + (r % 2)) / 2) * 0.46;
      const b = new THREE.Mesh(buttaGeo, mat(PAL.gold, { rough: 0.55, emissive: PAL.gold, emissiveIntensity: 0.3 })); b.position.set(0.045 + Math.sin(z * 6.6) * 0.075 * (0.3 + 0.7 * y / TH), -y, z); silk.push(b);
    }
    const cloth = bake(group(silk));
    const rod = bake(group(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, TW + 0.3, 10).rotateX(Math.PI / 2), metal(PAL.gold)), at(ball(0.11, metal(PAL.gold), 10), 0, 0, -(TW + 0.3) / 2), at(ball(0.11, metal(PAL.gold), 10), 0, 0, (TW + 0.3) / 2)));
    const CL = YB - D - teraTop;
    const cords = bake(group(at(cyl(0.035, 0.035, CL, metal(PAL.gold), 6), 0, -CL, -TW / 2), at(cyl(0.035, 0.035, CL, metal(PAL.gold), 6), 0, -CL, TW / 2)));
    const clothRig = group(cloth), rodRig = group(rod), cordRig = at(group(cords), 0, YB - D, 0);
    const tera = at(group(clothRig, rodRig, cordRig), TX, D, TZ);
    M.add(ch.slide(tera, 0.8, { from: [0, 3.2, 0], dur: 0.14 }));
    const bursts = burstField(quality.count(18, 12), quality.count(12, 8), quality.count(12, 6), D, 3.7, 0.35, 0);
    const halo = [floorRing(JASMINE), floorRing(PAL.rani)];
    M.add(bursts.mesh, halo[0].mesh, halo[1].mesh);
    const moment = new THREE.PointLight('#ffe2a8', 0, 11, 1.5); moment.position.set(TX + 0.2, D + 3.1, TZ + 1.4); M.add(moment);

    /* ---------- bride and groom */
    const HB = 2.3, HG = 2.45;
    const bride = onRig(bake(doll({ kind: 'bride', h: HB, fine: true })), -2.5, D, TZ, Math.PI / 2);
    const groom = onRig(bake(doll({ kind: 'groom', h: HG, fine: true })), 0.3, D, TZ, -Math.PI / 2);
    M.add(ch.drop(bride.holder, 0.84, { from: 3.4, dur: 0.12 }), ch.drop(groom.holder, 0.87, { from: 3.4, dur: 0.12 }));
    // jeelakarra bellam: the little dab of cumin and jaggery each presses on the other's head
    const dabs = [[groom, HG], [bride, HB]].map(([who, h]) => { const d = ball(0.1, mat(JAGGERY, { rough: 0.5 }), 10); d.castShadow = false; d.position.set(0, h * 0.62 + 0.13 * h + 0.17 * h * 1.06, 0.01 * h); d.scale.setScalar(0.0001); who.inner.add(d); return d; });
    // the mangalasutram: a turmeric thread with two gold discs, there from the first knot on
    const sutram = bake(group(lowRing(0.33, 0.03, mat(PAL.turmeric, { rough: 0.5 }), 16), ...[-0.1, 0.1].map((x) => { const d = cyl(0.1, 0.1, 0.04, metal(PAL.gold), 10); d.rotation.x = Math.PI / 2; d.position.set(x, -0.03, 0.36); return d; })));
    sutram.children.forEach((m) => { m.castShadow = false; });
    at(sutram, 0, HB * 0.62 * 0.86, 0.02); sutram.rotation.x = 0.4; bride.inner.add(sutram);
    // where they stand for the knots and the rice (side by side on screen), and the short path of the seven steps
    const KNOT_G = [-0.5, 1.42], KNOT_B = [-1.9, 2.28], PATH_G = [-0.95, 1.95], PATH_B = [-1.95, 2.35], STEP = 0.26;   // she walks at his side, half a pace behind
    const RX = (KNOT_G[0] + KNOT_B[0]) / 2, RZ = (KNOT_G[1] + KNOT_B[1]) / 2;
    const rice = riceField(quality.count(420, 200), D, (s, r) => {
      if (r() < 0.2) { const j = Math.floor(r() * 3); s.x = (r() - 0.5) * 2.2; s.y = (DAIS / 3) * (3 - j) + 0.03; s.z = SZ + j * TREAD + (r() - 0.5) * 0.3; }      // spilled down the steps
      else { s.x = RX + Math.cos(s.ang) * (0.35 + s.rad * 1.75); s.z = RZ + Math.sin(s.ang) * (0.3 + s.rad * 1.25); s.y = (Math.max(Math.abs(s.x), Math.abs(s.z)) > 2.47 ? DAIS : D) + 0.03; }
    });
    M.add(rice.mesh);

    /* ---------- kalashams at the entrance, banana plants tied to the outer pillars, lamp posts */
    const makeKalasham = () => {
      const k = group(at(cyl(0.34, 0.38, 0.16, PAL.kumkum, 14), 0, 0, 0), at(lathe([[0, 0], [0.2, 0], [0.4, 0.22], [0.42, 0.42], [0.3, 0.6], [0.2, 0.66], [0.26, 0.76], [0, 0.76]], metal(PAL.brass), 16), 0, 0.16, 0));
      for (let i = 0; i < 5; i++) { const leaf = cone(0.11, 0.5, PAL.moss, 6); leaf.scale.set(1, 1, 0.35); const h = group(leaf); h.rotation.set(0, (i / 5) * TAU, 0); leaf.rotation.x = 0.62; leaf.position.set(0, 0.86, 0.1); k.add(h); }
      const nut = at(ball(0.2, PAL.wood, 12), 0, 1.12, 0); nut.scale.set(1, 1.2, 1); k.add(nut);
      return bake(k);
    };
    [-1.95, 1.95].forEach((x, i) => M.add(ch.spin(at(makeKalasham(), x, 0, 4.7), 0.7 + i * 0.03, { dur: 0.14 })));
    const bananas = [
      [-3.88, 0.35, 3.88, 3.9, [[-2.3, 0.62, 1.0], [-1.45, 0.85, 1.12], [-0.6, 0.7, 1.05], [0.25, 0.95, 1.0], [1.0, 0.55, 0.85]]],
      [4.35, 0, -2.1, 3.7, [[0.3, 0.9, 1.0], [0.95, 0.7, 1.1], [1.6, 0.9, 1.05], [2.25, 0.62, 0.9], [1.25, 0.3, 0.8]]],
    ].map(([x, y, z, h, fan], i) => { const b = group(bake(bananaPlant(h, fan))); M.add(ch.pop(at(group(b), x, y, z), 0.72 + i * 0.04, { dur: 0.16 })); return b; });

    const makeLampPost = (h) => bake(group(cyl(0.3, 0.38, 0.14, metal(PAL.brass), 16), at(cyl(0.06, 0.09, h - 0.5, metal(PAL.brass), 10), 0, 0.12, 0), at(ball(0.13, metal(PAL.brass), 10), 0, h * 0.5, 0),
      at(lathe([[0, 0], [0.22, 0], [0.24, 0.04], [0.1, 0.1], [0.08, 0.22], [0.3, 0.32], [0.34, 0.4], [0.3, 0.42], [0, 0.36]], metal(PAL.brass), 16), 0, h - 0.42, 0)));
    const postFlames = [[4.3, -3.6, 1.8], [7.0, -3.9, 1.8]].map(([x, z, h], i) => {
      g.add(ch.rise(at(makeLampPost(h), x, FLOOR, z), 0.86 + i * 0.03, { dur: 0.1 }));
      const [mx, my, mz] = toM(x, FLOOR + h - 0.03, z); const f = lampFlame(mx, my, mz, 0.62, 7 + i * 2); f.at = 0.95 + i * 0.01; return f;
    });

    /* ---------- the plaza: a muggu at the threshold, nadaswaram and dolu on a rug, guests in jewel tones */
    // rice-flour lines in white, filled with rani and turmeric: three layers of flat discs
    const muggu = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2), mat('#ffffff', { rough: 0.85 }), 60);
    muggu.castShadow = false; muggu.receiveShadow = true; muggu.frustumCulled = false; g.add(muggu);
    const mug = []; { const c = new THREE.Color(); const put = (x, z, sx, sz, rot, color, when, layer = 0) => { if (mug.length >= 60) return; muggu.setColorAt(mug.length, c.set(color)); mug.push({ x, z, sx, sz, rot, when, y: FLOOR + 0.012 + layer * 0.007 }); };
      const cx = MX, cz = 6.14, W = '#ffffff', K = 1.2;
      put(cx, cz, 0.27 * K, 0.27 * K, 0, W, 0.86); put(cx, cz, 0.19 * K, 0.19 * K, 0, PAL.turmeric, 0.87, 1); put(cx, cz, 0.08 * K, 0.08 * K, 0, PAL.kumkum, 0.88, 2);
      for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU, x = cx + Math.cos(a) * 0.5 * K, z = cz + Math.sin(a) * 0.5 * K; put(x, z, 0.25 * K, 0.14 * K, -a, W, 0.88 + i * 0.004); put(x, z, 0.18 * K, 0.08 * K, -a, PAL.rani, 0.89 + i * 0.004, 1); }
      for (let i = 0; i < 8; i++) { const a = ((i + 0.5) / 8) * TAU, x = cx + Math.cos(a) * 0.78 * K, z = cz + Math.sin(a) * 0.78 * K; put(x, z, 0.17 * K, 0.1 * K, -a, W, 0.91 + i * 0.004); put(x, z, 0.1 * K, 0.05 * K, -a, PAL.turmeric, 0.92 + i * 0.004, 1); }
      for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU; put(cx + Math.cos(a) * 0.96 * K, cz + Math.sin(a) * 0.96 * K, 0.05 * K, 0.05 * K, 0, W, 0.94 + i * 0.002); }
      muggu.count = mug.length; muggu.instanceColor.needsUpdate = true; }

    const rug = bake(group(lbox(2.3, 0.07, 3.7, PAL.gold, 0.03), lbox(2.0, 0.09, 3.4, PAL.rani, 0.03)));
    g.add(ch.pop(at(rug, 5.1, FLOOR, -0.4), 0.8, { dur: 0.12 }));
    const look = (x, z) => Math.atan2(MX + TX - x, MZ + TZ - z);
    // nadaswaram: a long dark reed with a flared brass bell, swung to the beat; dolu: a barrel drum worn across the body, a hand at each end.
    // Both players are turned a little toward us so the instruments read.
    const horn = bake(group(cyl(0.1, 0.06, 0.95, PAL.bark, 10), at(cyl(0.34, 0.1, 0.42, metal(PAL.brass), 14), 0, 0.95, 0)));
    const hornRig = at(group(horn), 0, 1.22, 0.22); hornRig.rotation.x = 1.75;
    const piper = group(bake(doll({ kind: 'man', body: PAL.marigold, accent: PAL.cream, h: 1.7 })), hornRig);
    const drum = group(lathe([[0, 0], [0.26, 0], [0.38, 0.32], [0.38, 0.68], [0.26, 1.0], [0, 1.0]], mat(PAL.wood), 14), at(cyl(0.27, 0.27, 0.05, PAL.cream, 14), 0, -0.04, 0), at(cyl(0.27, 0.27, 0.05, PAL.cream, 14), 0, 0.99, 0), at(cyl(0.395, 0.395, 0.09, PAL.kumkum, 14), 0, 0.455, 0));
    drum.rotation.z = Math.PI / 2; drum.position.set(0.5, 0.66, 0.52);
    const hands = [-1, 1].map((s) => { const hnd = ball(0.11, PAL.skin, 10); hnd.position.set(s * 0.66, 0.7, 0.52); return hnd; });
    const drummer = group(bake(group(doll({ kind: 'man', body: PAL.peacock, accent: PAL.gold, h: 1.7 }), drum)), ...hands);
    const band = [onRig(piper, 5.0, FLOOR + 0.09, 0.5, look(5.0, 0.5) + 0.62), onRig(drummer, 5.3, FLOOR + 0.09, -1.3, look(5.3, -1.3) + 0.62)];
    band.forEach((m, i) => g.add(ch.drop(m.holder, 0.86 + i * 0.03, { from: 3, dur: 0.1 })));

    const crowd = [
      [-6.7, 5.0, 'man', PAL.teal, 1.7], [-5.75, 6.4, 'woman', PAL.violet, 1.6], [-4.65, 6.65, 'woman', PAL.peacock, 1.55],
      [-0.3, 6.4, 'woman', PAL.pink, 1.6], [1.1, 6.75, 'man', PAL.leaf, 1.7], [2.3, 6.15, 'woman', PAL.marigold, 1.1],
      [4.4, 6.9, 'man', PAL.violet, 1.7], [4.0, 4.3, 'woman', PAL.maroon, 1.6],
      [6.6, 2.9, 'woman', PAL.teal, 1.6], [6.8, 4.2, 'man', PAL.river, 1.7],
    ].map(([x, z, kind, body, h], i) => { const p = onRig(bake(doll({ kind, body, h, accent: i % 3 === 1 ? PAL.turmeric : PAL.gold })), x, FLOOR, z, look(x, z)); p.ph = (x - z) * 0.22; g.add(ch.drop(p.holder, 0.84 + i * 0.006, { from: 3, dur: 0.1 })); return p; });

    /* ---------- scroll beats */
    const J0 = BEATS.jeelakarra[0], M0 = BEATS.mangalya[0], M1 = BEATS.mangalya[1], T0 = BEATS.talambralu[0], T1 = BEATS.talambralu[1], S0 = BEATS.saptapadi[0];
    const KNOTS = [1 / 6, 3 / 6, 5 / 6].map((t) => lerp(M0, M1, t));
    const WALK0 = S0 + 0.002, DSTEP = 0.0144, DONE0 = WALK0 + 7.15 * DSTEP + 0.002;   // seven steps from 0.822 to 0.925, then the tableau holds until the camera leaves (0.974)
    const CAM = Math.PI / 4;                                  // the compass angle that faces the camera
    let hNow = 0;
    const litNow = (order) => clamp((hNow - (J0 + 0.062 + order * 0.07)) / 0.012);
    const m4 = new THREE.Matrix4(), v3 = new THREE.Vector3();
    const big = lite ? 1.5 : 1;

    return {
      group: g, choreo: ch,
      update({ a, d, time, frame }) {
        const still = !!(frame && frame.reduced);            // reduced motion: one deliberate tableau, the end of the ceremony
        // The captions run on the journey's "hold" for this stop: (progress - 0.12) / 0.76. frame.hold belongs to whichever stop the
        // camera is on, so it is rebuilt here from d, which is this island's own progress.
        const h = still ? 1 : a >= 1 ? clamp((d - 0.12) / 0.76) : 0;
        hNow = h;
        const B = time * 3.4, live = still ? 0 : 1;          // one shared beat for everything that keeps time

        // ----- jeelakarra bellam: the tera drops with a soft bounce, the rod is hoisted away, rings of gold and rani run out across the dais
        const drop = ramp(J0 + 0.008, J0 + 0.075, h), sweep = smooth(J0 + 0.118, J0 + 0.156, h);
        const top = lerp(teraTop, 0.26, easeOutBounce(drop)), foot = lerp(0.3, 0.02, clamp(drop * 4));
        clothRig.visible = sweep < 0.999;
        clothRig.position.y = top; clothRig.scale.set(Math.max(0.0001, lerp(1, 2.7, smooth(0.08, 0.5, drop)) * (1 - sweep)), Math.max(0.02, (top - foot) / TH), Math.max(0.0001, 1 - sweep * sweep));
        clothRig.rotation.x = Math.sin(B * 0.5) * 0.09 * (1 - drop);
        const hoist = smooth(0.02, 0.4, drop);
        rodRig.position.y = lerp(teraTop + 0.05, YB - D - 0.16, hoist); rodRig.rotation.x = clothRig.rotation.x;
        cordRig.scale.y = Math.max(0.0001, 1 - hoist * 0.96);
        const seen = smooth(J0 + 0.05, J0 + 0.09, h);
        const blessing = smooth(J0 + 0.06, J0 + 0.085, h) * (1 - smooth(J0 + 0.13, J0 + 0.165, h)) * 0.8;   // akshintalu at the muhurtham
        const dab = easeOutBack(ramp(J0 + 0.07, J0 + 0.09, h));
        const jt = ramp(J0 + 0.05, J0 + 0.12, h), jolt = jt > 0 && jt < 1 ? Math.sin(jt * TAU * 1.5) * (1 - jt) * 0.14 : 0;

        // ----- mangalya dharana: three warm pulses, one per knot
        let pulse = 0, knotT = 0;
        for (let i = 0; i < 3; i++) { pulse += bump(KNOTS[i], 0.011, h); const t = ramp(KNOTS[i] - 0.003, KNOTS[i] + 0.045, h); if (t > 0 && t < 1) knotT = t; }
        pulse = Math.min(1, pulse);

        // ----- talambralu and saptapadi
        const shower = still ? 0 : beatAmount('talambralu', h, 0.04);
        const settled = ramp(T0, T1, h);
        const toKnot = smooth(J0 + 0.175, M0 + 0.012, h), toPath = smooth(T1 - 0.015, S0, h);
        const walk = clamp((h - WALK0) / DSTEP, 0, 7.15), done = smooth(DONE0, DONE0 + 0.016, h);

        // the bursts: two rings at the muhurtham, a small one for each knot, one more when the seventh step lands
        const A = bursts.rings[0], Bq = bursts.rings[1];
        const tA = ramp(J0 + 0.045, J0 + 0.14, h), tB = ramp(J0 + 0.078, J0 + 0.172, h), tD = ramp(DONE0 - 0.004, DONE0 + 0.04, h);
        if (tA > 0 && tA < 1) { A.t = tA; A.x = TX; A.z = TZ; A.R = 4.6; A.lift = 1.5; } else if (knotT) { A.t = knotT; A.x = RX; A.z = RZ; A.R = 2.5; A.lift = 0.9; } else A.t = 0;
        if (tB > 0 && tB < 1) { Bq.t = tB; Bq.x = TX; Bq.z = TZ; Bq.R = 4.2; Bq.lift = 1.1; } else if (tD > 0 && tD < 1) { Bq.t = tD; Bq.x = (PATH_G[0] + PATH_B[0]) / 2 + 7 * STEP; Bq.z = (PATH_G[1] + PATH_B[1]) / 2; Bq.R = 3.6; Bq.lift = 1.3; } else Bq.t = 0;
        bursts.update(time);
        // each burst starts as a solid ring on the carpet that thins to nothing by the time it reaches the edge of the dais
        for (let i = 0; i < 2; i++) { const q = bursts.rings[i], live2 = q.t > 0 && q.t < 0.62, e = easeOutCubic(clamp(q.t / 0.62)), rr = 0.4 + e * Math.min(1.75, q.R * 0.48); halo[i].set(q.x, D + 0.03 + i * 0.012, q.z, live2 ? rr - 0.03 - 0.56 * Math.pow(1 - e, 0.8) : 1, live2 ? rr : 0); }

        // the couple: they face each other (turned out a little toward us, as on a stage) until the walk, then face down the path, then turn to the guests
        for (let i = 0; i < 2; i++) {
          const who = i ? bride : groom, k = i ? KNOT_B : KNOT_G, p0 = i ? PATH_B : PATH_G;
          const w = clamp(walk - (i ? 0.15 : 0), 0, 7), wi = Math.min(6, Math.floor(w)), wf = w - wi, we = wf * wf * (3 - 2 * wf);
          const x = lerp(lerp(who.x, k[0], toKnot), p0[0], toPath) + STEP * (wi + we), z = lerp(lerp(who.z, k[1], toKnot), p0[1], toPath);
          const beat = Math.sin(B * 1.5) * (i ? 1 : -1);                  // they take turns
          const hop = bump(J0 + 0.085, 0.012, h) * 0.34 + Math.sin(Math.PI * toKnot) * 0.3 + Math.abs(Math.sin(TAU * toPath)) * 0.3
            + Math.sin(Math.PI * wf) * (w > 0 && w < 7 ? 0.24 : 0) + shower * Math.max(0, beat) * 0.16 + live * done * Math.abs(Math.sin(B + i * 0.5)) * 0.12
            + live * (1 - seen) * Math.max(0, Math.sin(B + i * Math.PI)) * 0.05;
          who.rig.position.set(x - who.x, hop, z - who.z);
          who.lean = (seen * (1 - toKnot) * 0.12 + (i ? 0.05 : 0.2) * pulse + shower * Math.max(0, beat) * 0.17) * (1 - toPath);
        }
        const gx = groom.x + groom.rig.position.x, gz = groom.z + groom.rig.position.z, bx = bride.x + bride.rig.position.x, bz = bride.z + bride.rig.position.z;
        const dl = Math.hypot(bx - gx, bz - gz) || 1, ux = (bx - gx) / dl, uz = (bz - gz) / dl;   // from groom to bride
        const out = lerp(0.7, 0.45, toKnot);                              // how far the groom is turned out toward us
        for (let i = 0; i < 2; i++) {
          const who = i ? bride : groom, sg = i ? -1 : 1;
          const facing = i ? Math.atan2(-ux, -uz) - out * 0.35 : Math.atan2(ux, uz) + out;   // bride: π/2 … 2.2, groom: -π/2 … -1 (no wrap in between)
          who.inner.rotation.y = lerp(lerp(facing, Math.PI / 2, toPath), CAM - 0.45, done) + live * Math.sin(B * 0.5 + i * 2) * 0.05;
          who.rig.rotation.z = -who.lean * sg * ux; who.rig.rotation.x = who.lean * sg * uz;
        }
        dabs[0].scale.setScalar(Math.max(0.0001, dab)); dabs[1].scale.setScalar(Math.max(0.0001, dab));
        rice.update(time, shower, still ? 0 : blessing, settled, gx, gz, bx, bz, frame && frame.portrait ? 1.5 : big);

        // lamps: the fire, the two posts, the seven steps
        const warm = 1 + pulse * 0.28 + done * 0.12;
        const fa = a >= 1 ? 1 : easeOutBack(clamp((a - 0.6) / 0.1));
        for (let i = 0; i < tongues.length; i++) { tongues[i].lit = fa; tongues[i].swell = warm; }
        for (let i = 0; i < postFlames.length; i++) postFlames[i].set(a >= 1 ? 1 : easeOutBack(clamp((a - postFlames[i].at) / 0.04)), warm);
        for (let i = 0; i < 7; i++) {
          const on = clamp((walk - (i + 0.62)) / 0.3), ba = a >= 1 ? 1 : easeOutBack(clamp((a - 0.9 - i * 0.01) / 0.04));
          stepFlames[i].set(easeOutBack(on), 1 + done * 0.25 + Math.sin(Math.PI * on) * 0.5);
          const s = Math.max(0.0001, LS * ba * (1 + Math.sin(Math.PI * on) * 0.25));
          m4.makeScale(s, s, s).setPosition(lampX(i), DAIS, LZ); bowls.setMatrixAt(i, m4);
        }
        bowls.instanceMatrix.needsUpdate = true;
        flames.update(time);
        embers.update(time, fa, 1 + pulse * 0.5);
        fireLight.intensity = (12.5 + Math.sin(time * 8) * 1.2 + Math.sin(time * 13.7) * 0.8) * fa * (1 + pulse * 0.45);
        moment.intensity = Math.min(3, seen * 1.1 + Math.sin(Math.PI * tA) * 1.9 + pulse * 1.7 + done * 1.2);
        roof.scale.y = 1 + jolt + pulse * 0.025;
        kalasamRig.position.y = KY + bump(J0 + 0.09, 0.014, h) * 0.6;
        kalasam.scale.setScalar(1 + pulse * 0.16);
        num.position.y = FLOOR + 0.8 + bump(J0 + 0.118, 0.012, h) * 0.5 + live * done * Math.abs(Math.sin(B)) * 0.12;
        num.scale.setScalar(1 + pulse * 0.03);
        sutram.scale.setScalar(Math.max(0.0001, easeOutBack(ramp(KNOTS[0] - 0.004, KNOTS[0] + 0.012, h)) * (1 + pulse * 0.25)));

        beads.update(time, a, YB, roof.scale.y);
        bulbs.update(time, a, litNow);
        if (a < 1 || !muggu.userData.done) {
          for (let i = 0; i < mug.length; i++) { const q = mug[i], k = Math.max(0.0001, a >= 1 ? 1 : easeOutBack(clamp((a - q.when) / 0.04))); m4.makeRotationY(q.rot).scale(v3.set(q.sx * k, 1, q.sz * k)).setPosition(q.x, q.y, q.z); muggu.setMatrixAt(i, m4); }
          muggu.instanceMatrix.needsUpdate = true; muggu.userData.done = a >= 1;
        }

        // life, all on the one beat: the piper rocks and swings his horn, the drummer leans from hand to hand, the guests sway in a wave
        // (and jump for the big moments), banana leaves breathe
        const joy = bump(J0 + 0.09, 0.014, h) + shower * 0.5 + done * 0.6;
        for (let i = 0; i < crowd.length; i++) {
          const p = crowd[i], sway = Math.sin(B - p.ph) * 0.13 * live;
          p.rig.rotation.z = sway * 0.707; p.rig.rotation.x = sway * 0.707;           // side to side as we see them
          p.rig.position.y = live * (Math.pow(Math.abs(Math.sin(B * 0.5 - p.ph * 0.5)), 6) * 0.1 + Math.abs(Math.sin(B * 1.25 + i * 0.9)) * 0.24 * Math.min(1, joy));
        }
        const rock = Math.sin(B) * live;
        band[0].rig.rotation.z = rock * 0.16; band[0].rig.rotation.x = rock * 0.16; band[0].rig.position.y = Math.abs(rock) * 0.05;
        hornRig.rotation.x = 1.75 + Math.sin(B + 0.6) * 0.25 * live;
        band[1].rig.rotation.z = -rock * 0.13; band[1].rig.rotation.x = -rock * 0.13; band[1].rig.position.y = Math.pow(Math.abs(Math.cos(B)), 3) * 0.14 * live;
        hands[0].position.x = -0.66 - Math.max(0, Math.sin(B * 2)) * 0.16 * live; hands[1].position.x = 0.66 + Math.max(0, -Math.sin(B * 2)) * 0.16 * live;
        for (let i = 0; i < bananas.length; i++) { bananas[i].rotation.z = Math.sin(B * 0.25 + i * 2) * 0.05; bananas[i].rotation.x = Math.sin(B * 0.21 + i) * 0.03; }
      },
    };
  },
};
