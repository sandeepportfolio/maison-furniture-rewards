// One continuous isometric world. Six islands on a zig-zag along the Krishna; the camera glides
// from one to the next as the page scrolls, and each island assembles itself as it comes into view.
import * as THREE from '../lib/three.js';
import * as tk from './toolkit.js';
import { clamp, lerp, smoothstep, smootherstep, damp, rng, TAU } from '../lib/util.js';

export const STOPS = ['hero', 'sangeet', 'haldi', 'wedding', 'reception', 'finale'];
export const SPACING = 30;
// +x reads as "down-right" on screen and +z as "down-left", so alternating them makes the classic isometric zig-zag.
const GRID = [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2], [3, 2]];
export const CENTERS = GRID.map(([gx, gz]) => new THREE.Vector3(gx * SPACING, 0, gz * SPACING));

const DEFAULT_THEME = { top: '#1b1140', bottom: '#5b2a9d', glow: '#ff5fa2', grid: '#ffffff', gridAlpha: 0.06, shadow: '#0c0524', sky: '#fff1e0', ground: '#7a4bd6', sun: '#fff0d6', sunPower: 2.1, hemiPower: 0.72, exposure: 1.0, bloom: 0.3 };

const registry = new Array(STOPS.length).fill(null);
let world = null;

/* Build timings stay in the page: performance.getEntriesByType('measure') lists 'world:create', 'world:island:<id>', … */
const now = () => performance.now();
function timed(name, t0) { try { performance.measure('world:' + name, { start: t0, end: performance.now() }); } catch (e) { /* no User Timing L3 */ } }

/* ------------------------------------------------------------------ background: gradient + drifting isometric grid + soft glow */
function makeBackdrop() {
  const u = {
    uTop: { value: new THREE.Color(DEFAULT_THEME.top) }, uBottom: { value: new THREE.Color(DEFAULT_THEME.bottom) },
    uGlow: { value: new THREE.Color(DEFAULT_THEME.glow) }, uGrid: { value: new THREE.Color('#ffffff') }, uGridAlpha: { value: 0.06 },
    uPan: { value: new THREE.Vector2() }, uTime: { value: 0 }, uAspect: { value: 1 }, uScale: { value: 12 }, uTravel: { value: 0 }, uDir: { value: new THREE.Vector2(1, -0.58) },
  };
  const m = new THREE.Mesh(
    new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)),
    new THREE.ShaderMaterial({
      uniforms: u, depthTest: false, depthWrite: false, fog: false,
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform vec3 uTop, uBottom, uGlow, uGrid; uniform float uGridAlpha, uTime, uAspect, uScale, uTravel; uniform vec2 uPan, uDir;
        varying vec2 vUv;
        float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float ring(vec2 p, vec2 c, float r, float w) { return 1.0 - smoothstep(w * 0.5, w * 0.5 + 0.006, abs(length(p - c) - r)); }
        void main() {
          vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
          // a diagonal wash, like a studio backdrop
          float g = smoothstep(-0.75, 0.85, p.y * 0.9 - p.x * 0.28);
          vec3 col = mix(uBottom, uTop, g);
          // one big soft bloom of colour that drifts
          vec2 c = vec2(0.34 * sin(uTime * 0.07), -0.12 + 0.1 * cos(uTime * 0.05));
          col += uGlow * 0.28 * smoothstep(0.95, 0.0, length(p - c));
          // motion-graphics furniture: big slow rings and discs that slide at their own depth as the world scrolls
          vec2 par = uPan * 0.035;
          vec2 q1 = p + par * 0.6, q2 = p + par * 1.4;
          float shapes = ring(q1, vec2(-0.62 + 0.03 * sin(uTime * 0.21), 0.26), 0.2, 0.012) * 0.5
                       + ring(fract(q2 * 0.55 + 0.5) - 0.5, vec2(0.18, -0.12), 0.09, 0.018) * 0.38
                       + (1.0 - smoothstep(0.045, 0.05, length(fract(q1 * 0.42 + vec2(0.3, 0.1)) - 0.5))) * 0.3;
          col = mix(col, uGrid, shapes * uGridAlpha * 1.9);
          // faint isometric lattice with a dot at every crossing (a muggu grid) that slides slower than the world
          vec2 q = (p * uScale) + uPan;
          vec2 iso = vec2(q.x / 0.866 * 0.5 + q.y, -q.x / 0.866 * 0.5 + q.y);
          vec2 f = abs(fract(iso) - 0.5);
          float line = 1.0 - smoothstep(0.0, 0.03, min(f.x, f.y));
          float dotm = 1.0 - smoothstep(0.05, 0.085, length(fract(iso + 0.5) - 0.5));
          col = mix(col, uGrid, (line * 0.4 + dotm * 0.9) * uGridAlpha * smoothstep(1.25, 0.15, length(p)));
          // speed lines while the camera travels between islands
          if (uTravel > 0.002) {
            vec2 d = normalize(uDir); vec2 nrm = vec2(-d.y, d.x);
            float lane = floor(dot(p, nrm) * 26.0);
            float along = dot(p, d) * 1.6 - uTime * (1.6 + hash(vec2(lane, 3.0)) * 2.2) + hash(vec2(lane, 7.0)) * 9.0;
            float dash = smoothstep(0.0, 0.1, fract(along)) * smoothstep(0.5, 0.25, fract(along)) * step(0.72, hash(vec2(lane, 1.0)));
            float thin = 1.0 - smoothstep(0.1, 0.2, abs(fract(dot(p, nrm) * 26.0) - 0.5));
            col = mix(col, uGrid, dash * thin * 0.22 * uTravel);
          }
          gl_FragColor = vec4(col, 1.0);
        }`,
    }),
  );
  m.frustumCulled = false; m.renderOrder = -1000;
  m.userData.u = u;
  return m;
}

/* ------------------------------------------------------------------ the river: one ribbon along the route */
function routePoints(off = 0) {
  // the route passes just in front of every island (toward the viewer), rounding each corner
  const pts = [];
  const lead = new THREE.Vector3(-SPACING * 0.9, 0, 0).add(CENTERS[0]);
  const all = [lead, ...CENTERS, CENTERS[CENTERS.length - 1].clone().add(new THREE.Vector3(SPACING * 0.9, 0, 0))];
  all.forEach((c) => pts.push(new THREE.Vector3(c.x + 6.5 + off, 0, c.z + 6.5 + off)));
  return pts;
}
function makeRiver(quality) {
  const curve = new THREE.CatmullRomCurve3(routePoints(), false, 'catmullrom', 0.12);
  const N = quality.pick(160, 260, 360), W = 5.2;
  const pos = [], uv = [], idx = [];
  const p = new THREE.Vector3(), t = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i <= N; i++) {
    const k = i / N;
    curve.getPointAt(k, p); curve.getTangentAt(k, t); n.set(-t.z, 0, t.x).normalize();
    pos.push(p.x + n.x * W / 2, 0.04, p.z + n.z * W / 2, p.x - n.x * W / 2, 0.04, p.z - n.z * W / 2);
    uv.push(0, k, 1, k);
    if (i < N) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const u = { uTime: { value: 0 }, uA: { value: new THREE.Color('#2f8fe0') }, uB: { value: new THREE.Color('#57c7ff') }, uFoam: { value: new THREE.Color('#ffffff') }, uLen: { value: curve.getLength() } };
  const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    uniforms: u, side: THREE.DoubleSide,
    vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uTime, uLen; uniform vec3 uA, uB, uFoam;
      varying vec2 vUv;
      void main() {
        float x = vUv.x, y = vUv.y * uLen;
        vec3 col = mix(uA, uB, smoothstep(0.0, 1.0, x) * 0.6 + 0.2 * sin(y * 0.35 + uTime * 0.4));
        // graphic flow lines: dashes that travel downstream
        float lane = floor(x * 5.0);
        float dash = fract(y * 0.22 - uTime * (0.22 + 0.05 * lane) + lane * 0.37);
        float w = smoothstep(0.42, 0.5, abs(fract(x * 5.0) - 0.5));
        float d = (1.0 - w) * smoothstep(0.0, 0.08, dash) * smoothstep(0.42, 0.3, dash) * step(0.5, fract(lane * 0.5 + 0.25) + 0.3);
        col = mix(col, uFoam, d * 0.55);
        // soft banks
        float edge = smoothstep(0.0, 0.06, x) * smoothstep(1.0, 0.94, x);
        col = mix(uFoam, col, 0.25 + 0.75 * edge);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  m.userData.u = u; m.userData.curve = curve; m.renderOrder = -5;
  return m;
}

/* ------------------------------------------------------------------ the little boat that carries the flame along the river */
function makeBoat() {
  const g = new THREE.Group();
  const light = new THREE.PointLight('#ffb347', 5, 8, 1.8); light.position.set(0, 1.2, 1.1); g.add(light);
  g.scale.setScalar(1.25);
  // Only the light exists at first (the shaders are compiled for the number of lights); the boat itself is fitted
  // while they compile.
  g.userData.fit = () => {
    const hull = tk.lathe([[0, 0], [0.42, 0.02], [0.7, 0.22], [0.78, 0.5], [0.66, 0.52], [0.52, 0.24], [0, 0.16]], tk.mat(tk.PAL.wood), 20);
    hull.scale.set(0.82, 1, 2.1); g.add(hull);
    const rim = tk.torus(0.72, 0.07, tk.mat(tk.PAL.cream)); rim.scale.set(0.82, 1, 2.1); rim.position.y = 0.51; g.add(rim);
    // a marigold canopy on two hoops, and the lamp at the prow
    [-0.45, 0.45].forEach((z) => { const hoop = tk.torus(0.52, 0.045, tk.metal(tk.PAL.gold), 20); hoop.rotation.x = Math.PI / 2; hoop.scale.set(1, 1, 1.25); hoop.position.set(0, 0.55, z); g.add(hoop); });
    const roof = tk.box(0.95, 0.12, 1.15, tk.PAL.pink, 0.05); roof.position.y = 1.2; g.add(roof);
    for (let i = 0; i < 5; i++) { const m = tk.marigold(0.11, i % 2 ? tk.PAL.marigold : tk.PAL.turmeric); m.position.set(-0.48, 1.14 - Math.sin((i / 4) * Math.PI) * 0.12, -0.5 + i * 0.25); g.add(m); const m2 = m.clone(); m2.position.x = 0.48; g.add(m2); }
    const l = tk.lamp(0.95); l.position.set(0, 0.42, 1.15); g.add(l);
    g.userData.flame = l.userData.flame;
  };
  return g;
}

/**
 * The clay colours the boat, the river and the petals share with the islands, made before the first island is built.
 * Opaque surfaces are drawn in the order their materials were made, so this keeps every shared colour in the place it
 * has always had in that order (the boat and the river used to be built before the first island).
 */
function primeMaterials() {
  const P = tk.PAL;
  tk.mat(P.wood); tk.mat(P.cream); tk.metal(P.gold); tk.mat(P.pink);
  tk.mat(P.turmeric, { rough: 0.85 }); tk.mat(P.marigold, { rough: 0.85 });
  tk.metal(P.brass); tk.glowMat('#ffb347', 3.2); tk.glowMat('#fff3c4', 4);
  tk.mat(P.cream, { side: THREE.DoubleSide }); tk.mat('#2fa866'); tk.mat(P.pink, { rough: 0.6 });
  tk.mat('#ffffff', { rough: 0.8, side: THREE.DoubleSide });
}

/* ------------------------------------------------------------------ along the river: banks, lamp posts that spring up ahead of you, lotus drifting downstream */
function makeRoute(curve, q) {
  const g = new THREE.Group();
  const len = curve.getLength();
  const inIsland = (x, z) => CENTERS.some((c) => Math.abs(x - c.x) < 8.1 && Math.abs(z - c.z) < 8.1);
  const p = new THREE.Vector3(), t = new THREE.Vector3(), n = new THREE.Vector3();

  // banks: two low kerbs (two-sided: the ribbon folds over itself on the inside of each bend)
  [-1, 1].forEach((side) => {
    const N = q.pick(160, 240, 320), W = 0.38, off = 2.78 * side;
    const pos = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const k = i / N; curve.getPointAt(k, p); curve.getTangentAt(k, t); n.set(-t.z, 0, t.x).normalize();
      const cx = p.x + n.x * off, cz = p.z + n.z * off;
      pos.push(cx + n.x * W / 2, 0.14, cz + n.z * W / 2, cx - n.x * W / 2, 0.14, cz - n.z * W / 2);
      if (i < N) { const a2 = i * 2; idx.push(a2, a2 + 2, a2 + 1, a2 + 1, a2 + 2, a2 + 3); }
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, tk.mat(tk.PAL.cream, { side: THREE.DoubleSide })); m.receiveShadow = true; g.add(m);
  });

  // lamp posts on both banks
  const posts = [];
  const step = 3.4;
  for (let d = 2; d < len - 2; d += step) {
    const k = d / len; curve.getPointAt(k, p); curve.getTangentAt(k, t); n.set(-t.z, 0, t.x).normalize();
    [-1, 1].forEach((side) => { const x = p.x + n.x * 3.35 * side, z = p.z + n.z * 3.35 * side; if (!inIsland(x, z)) posts.push([x, z, posts.length]); });
  }
  const postGeo = new THREE.CylinderGeometry(0.05, 0.07, 1.5, 8).translate(0, 0.75, 0);
  const postMesh = new THREE.InstancedMesh(postGeo, tk.metal(tk.PAL.gold), posts.length);
  const bulbMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.16, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }), posts.length);
  postMesh.castShadow = true; postMesh.frustumCulled = false; bulbMesh.frustumCulled = false;
  const warm = new THREE.Color('#ffd27a');
  bulbMesh.setColorAt(0, warm);                     // the bulbs carry a colour per instance from the start
  postMesh.count = bulbMesh.count = 0; postMesh.visible = bulbMesh.visible = false;
  g.add(postMesh, bulbMesh);

  // lotus pads and flowers drifting downstream (every third pad carries a flower)
  const L = q.count(34, 14);
  const r = rng(404);
  const pads = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.42, 0.42, 0.04, 14), tk.mat('#2fa866'), L);
  const buds = new THREE.InstancedMesh(new THREE.SphereGeometry(0.2, 10, 8).scale(1, 0.75, 1), tk.mat(tk.PAL.pink, { rough: 0.6 }), Math.ceil(L / 3));
  const seeds = Array.from({ length: L }, () => [r(), (r() - 0.5) * 3.6, r()]);
  pads.frustumCulled = false; buds.frustumCulled = false;
  g.add(pads, buds);

  const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), sc = new THREE.Vector3(), v = new THREE.Vector3(), col = new THREE.Color();
  function update(target, time) {
    // posts spring up as the camera comes near, in a wave; only the ones that are up are drawn
    let up = 0;
    for (let i = 0; i < posts.length; i++) {
      const [x, z, id] = posts[i];
      const dist = Math.hypot(x - target.x, z - target.z);
      const k = clamp((21 - dist) / 5);
      if (k <= 0) continue;
      const e = 1 + 2.4 * Math.pow(k - 1, 3) + 1.4 * Math.pow(k - 1, 2);
      sc.set(e, e, e); v.set(x, 0, z); m4.compose(v, q4, sc); postMesh.setMatrixAt(up, m4);
      v.set(x, 1.62 * e, z); m4.compose(v, q4, sc); bulbMesh.setMatrixAt(up, m4);
      bulbMesh.setColorAt(up, col.copy(warm).multiplyScalar(2.2 + Math.sin(time * 2.4 + id * 0.9) * 0.7));
      up++;
    }
    postMesh.count = bulbMesh.count = up; postMesh.visible = bulbMesh.visible = up > 0;
    if (up) { postMesh.instanceMatrix.needsUpdate = true; bulbMesh.instanceMatrix.needsUpdate = true; bulbMesh.instanceColor.needsUpdate = true; }
    for (let i = 0; i < L; i++) {
      const sd = seeds[i];
      const k = (sd[0] + time * 0.0035) % 1;
      curve.getPointAt(k, p); curve.getTangentAt(k, t); n.set(-t.z, 0, t.x);
      const x = p.x + n.x * sd[1] * 0.62, z = p.z + n.z * sd[1] * 0.62;
      const bob = Math.sin(time * 1.2 + i) * 0.015;
      const s1 = 0.7 + sd[2] * 0.6;
      sc.set(s1, 1, s1); v.set(x, 0.07 + bob, z); m4.compose(v, q4, sc); pads.setMatrixAt(i, m4);
      if (i % 3 === 0) { sc.set(0.85, 0.85, 0.85); v.set(x + 0.1, 0.2 + bob, z); m4.compose(v, q4, sc); buds.setMatrixAt(i / 3, m4); }
    }
    pads.instanceMatrix.needsUpdate = true; buds.instanceMatrix.needsUpdate = true;
  }
  return { group: g, update };
}

/* ------------------------------------------------------------------ ground lettering: the day and date painted on the floor of each leg */
// ground lettering on the way to each stop (docs/CONTENT.md): the reception is on Sunday evening, before the muhurtham
const LEGS = ['FRI 12 FEB', 'SAT 13 FEB', 'SUN 14 FEB', 'SUN 6 PM', 'VIJAYAWADA'];
function makeGroundType() {
  const g = new THREE.Group();
  // A label is only made when it is needed: the first with the world, the others in idle time, or at the latest as the
  // camera sets off toward them (they are still fully transparent at that distance).
  const items = LEGS.map((label, i) => ({ label, i, mid: new THREE.Vector3().lerpVectors(CENTERS[i], CENTERS[i + 1], 0.5), t: null, chars: null, mat: null }));
  function ensure(i) {
    const it = items[i];
    if (!it || it.t) return;
    const t0 = now();
    const a2 = CENTERS[i], b2 = CENTERS[i + 1];
    const alongX = Math.abs(b2.x - a2.x) > Math.abs(b2.z - a2.z);
    const t = tk.textFlat(it.label, { size: 2.05, color: '#ffffff', opacity: 0.0 });
    // on the far side of the route from the river, reading left-to-right on screen
    if (alongX) { t.position.set(it.mid.x, 0.02, it.mid.z - 4.6); t.rotation.y = 0; }
    else { t.position.set(it.mid.x - 4.6, 0.02, it.mid.z); t.rotation.y = Math.PI / 2; }
    // SUN 14 FEB sits a little further along its leg, so its first letter clears Saturday's island and the river bank
    if (i === 2) t.position.addScaledVector(b2.clone().sub(a2).normalize(), 1.1);
    t.visible = false;
    g.add(t);
    it.t = t; it.chars = t.userData.chars; it.mat = t.userData.material;
    timed('label:' + i, t0);
  }
  /** Index of a label that has not been made yet, or -1. */
  const pending = () => items.findIndex((it) => !it.t);
  function update(target, tint) {
    for (const it of items) {
      const dist = Math.hypot(it.mid.x - target.x, it.mid.z - target.z);
      if (!it.t) { if (dist > 31) continue; ensure(it.i); }
      const near = clamp((30 - dist) / 14);
      it.t.visible = near > 0;
      if (near <= 0) continue;
      it.mat.opacity = 0.26 * near;
      it.mat.color.copy(tint);
      // letters stamp down one after another as the camera reaches them
      const n = it.chars.length;
      for (let c = 0; c < n; c++) {
        const k = clamp(near * 2.2 - (c / n) * 1.1);
        const e = k <= 0 ? 0.0001 : 1 + 2.2 * Math.pow(k - 1, 3) + 1.2 * Math.pow(k - 1, 2);
        it.chars[c].scale.set(e, 1, e);
      }
    }
  }
  return { group: g, update, ensure, pending };
}

/* ------------------------------------------------------------------ tap bursts: a pop of petals wherever the visitor taps the world */
function makeBursts(q) {
  const SLOTS = 4, PER = q.pick(14, 20, 26), N = SLOTS * PER;
  const geo = new THREE.SphereGeometry(0.16, 6, 5).scale(1, 0.2, 0.72);
  const im = new THREE.InstancedMesh(geo, tk.mat('#ffffff', { rough: 0.8, side: THREE.DoubleSide }), N);
  const r = rng(909);
  const seeds = Array.from({ length: N }, () => [r() * TAU, 0.5 + r() * 0.9, 2.2 + r() * 3.2, r() * 6, r() * 6]);
  const cols = ['#ff9f1c', '#ffc531', '#ff5fa2', '#fff6e6', '#12b5a6'].map((c) => new THREE.Color(c));
  for (let i = 0; i < N; i++) im.setColorAt(i, cols[i % cols.length]);
  im.instanceColor.needsUpdate = true; im.frustumCulled = false; im.castShadow = true;
  const slots = Array.from({ length: SLOTS }, () => ({ t0: -99, x: 0, y: 0, z: 0 }));
  let next = 0;
  const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
  // Between taps every petal is parked far below the floor at no size, so the mesh is simply not drawn.
  sc.setScalar(0.0001); m4.compose(p.set(0, -50, 0), qq, sc);
  for (let i = 0; i < N; i++) im.setMatrixAt(i, m4);
  im.visible = false;
  let live = false, held = 0;
  function fire(x, y, z, time) { const s = slots[next]; next = (next + 1) % SLOTS; s.t0 = time; s.x = x; s.y = y; s.z = z; live = true; im.visible = true; }
  /** Draws the parked petals once in a quiet moment, so their shaders exist before the first tap. */
  function prime() { if (!live) { held = 2; im.visible = true; } }
  function update(time) {
    if (!live) { if (held > 0 && --held === 0) im.visible = false; return; }
    live = false;
    for (let s = 0; s < SLOTS; s++) {
      const sl = slots[s]; const t = time - sl.t0; const on = t >= 0 && t < 2.2;
      if (on) live = true;
      for (let k = 0; k < PER; k++) {
        const i = s * PER + k;
        if (!on) { sc.setScalar(0.0001); m4.compose(p.set(0, -50, 0), qq, sc); im.setMatrixAt(i, m4); continue; }
        const sd = seeds[i];
        const out = sd[1] * (1 - Math.exp(-t * 2.6)) * 1.6;          // outward, easing off
        const up = sd[2] * t - 4.6 * t * t;                          // up, then down
        p.set(sl.x + Math.cos(sd[0]) * out, Math.max(0.05, sl.y + up), sl.z + Math.sin(sd[0]) * out);
        e.set(sd[3] + t * 5, sd[4] + t * 4, t * 3); qq.setFromEuler(e);
        const k2 = Math.min(1, t * 9) * (1 - Math.max(0, (t - 1.5) / 0.7));
        sc.setScalar(Math.max(0.0001, k2 * 1.25));
        m4.compose(p, qq, sc); im.setMatrixAt(i, m4);
      }
    }
    im.instanceMatrix.needsUpdate = true;
    if (!live) { held = 0; im.visible = false; }
  }
  return { mesh: im, fire, update, prime };
}

/* ------------------------------------------------------------------ the world */
function createWorld(ctx, first = 0) {
  const tCreate = now();
  const q = ctx.quality, renderer = ctx.renderer;
  tk.setDetail(q.pick(0.5, 0.66, 1));
  const scene = new THREE.Scene();
  scene.environment = ctx.env;            // reflections for brass and gold only…
  scene.environmentIntensity = 0.16;      // …the sun and sky lights do the real work
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;   // the soft filter of three r187 (it has no separate "soft" type any more)

  const backdrop = makeBackdrop();
  scene.add(backdrop);

  const hemi = new THREE.HemisphereLight('#fff1e0', '#7a4bd6', 1.25);
  const sun = new THREE.DirectionalLight('#fff0d6', 2.6);
  const SUN_OFFSET = new THREE.Vector3(-14, 26, 11);
  sun.castShadow = true;
  const smap = q.pick(1024, 1536, 2048);
  sun.shadow.mapSize.set(smap, smap);
  const R = q.pick(19, 21, 25);
  Object.assign(sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: 1, far: 90 });
  // on phones the shadow map is refreshed every other frame
  sun.shadow.autoUpdate = q.tier === 2;
  let shadowTick = 0, shadows = true;
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.035; sun.shadow.radius = 3.5;

  // an invisible floor that only shows shadows, so everything sits on the coloured backdrop
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(600, 600).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ color: new THREE.Color(DEFAULT_THEME.shadow), opacity: 0.3 }));
  floor.receiveShadow = true; floor.position.set(SPACING * 1.5, 0, SPACING);

  primeMaterials();
  const boat = makeBoat();
  scene.add(hemi, sun, sun.target, floor, boat);

  // islands
  const colorKeys = ['top', 'bottom', 'glow', 'grid', 'shadow', 'sky', 'ground', 'sun'];
  const numKeys = ['gridAlpha', 'sunPower', 'hemiPower', 'exposure', 'bloom'];
  const islands = STOPS.map((id, i) => {
    const def = registry[i];
    const holder = new THREE.Group();
    holder.position.copy(CENTERS[i]);
    scene.add(holder);
    const theme = { ...DEFAULT_THEME, ...((def && def.theme) || {}) };
    return {
      id, def, holder, built: null, tried: false, finished: false, lights: 0, theme,
      colors: colorKeys.map((k) => new THREE.Color(theme[k])),
      focus: { size: 27, minWidth: 27, offset: [0, 1.5, 0], ...((def && def.focus) || {}) },
    };
  });
  const n = STOPS.length;

  // An island is on stage from a little before the camera sets off toward it until a while after it has left.
  const SEE_AHEAD = 0.8, SEE_BEHIND = q.tier === 2 ? 1.5 : 1.12;

  // Islands are built one at a time so the page never freezes: the first right away, the rest while the page is at rest
  // (or on demand, the moment one comes within sight). Building is two steps: the island's own build(), then finish().
  function buildIsland(k) {
    const isl = islands[k];
    if (isl.tried || !isl.def) return;
    isl.tried = true;
    const t0 = now();
    try { isl.built = isl.def.build({ ...ctx, tk, THREE, index: k }); isl.holder.add(isl.built.group); }
    catch (e) { console.error(`[world] island "${isl.id}" failed to build`, e); isl.built = null; }
    timed('island:' + isl.id, t0);
  }
  const ws = new THREE.Vector3();
  function finishIsland(k) {
    const isl = islands[k];
    if (!isl.built || isl.finished) return;
    isl.finished = true;
    const t0 = now();
    // tiny things do not need to cast shadows (it halves the shadow pass on a busy island)
    const minR = q.pick(0.3, 0.24, 0.15);
    let points = 0, plain = true;
    isl.holder.updateMatrixWorld(true);
    isl.holder.traverse((o) => {
      if (o.isLight) {
        // how many lights the island switches on with it (the shaders are compiled per number of lights)
        let seen = true;
        for (let a = o; a && a !== isl.holder; a = a.parent) if (!a.visible) seen = false;
        if (seen) { if (o.isPointLight && !o.castShadow) points++; else plain = false; }
        return;
      }
      if (!o.isMesh || !o.castShadow || o.isInstancedMesh || !o.geometry) return;
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
      o.getWorldScale(ws);
      if (o.geometry.boundingSphere.radius * Math.max(Math.abs(ws.x), Math.abs(ws.y), Math.abs(ws.z)) < minR) o.castShadow = false;
    });
    isl.lights = plain ? points : -1;
    timed('finish:' + isl.id, t0);
  }

  /* ---- shaders, compiled ahead of the moment they are needed ------------------------------------------------------
     three compiles a shader the first time a surface is drawn, and again for every different number of lights it is
     drawn under: a stall on the first frame, and again when an island with lamps of its own comes on stage. warm()
     asks for the same programs earlier, while there is other work to do or nothing at all, from a stand-in scene that
     only holds the right number of lights. Programs are requested for the composer's linear buffer (any render target
     gives the same ones), not for the canvas. (The engine's own warm-up, right after create(), then finds them made.) */
  const probe = new THREE.Scene();
  probe.environment = scene.environment;
  const probeSun = new THREE.DirectionalLight(), probePoints = [];
  probe.add(probeSun, new THREE.HemisphereLight());
  const warmTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const warmCamera = new THREE.OrthographicCamera();
  const bag = new THREE.Group();
  bag.visible = false;                       // its lights (if any) are not counted; its materials are still compiled
  const warmSeen = new Map();                // light set → material variants already asked for
  const warmDone = new Set();                // island sets (as bit masks, with the shadow flag) already warmed
  const lightKey = (mask) => {
    let points = 1;                          // the boat's lamp
    for (let k = 0; k < n; k++) if (mask & (1 << k)) points += Math.max(0, islands[k].lights);
    return points * 2 + (shadows ? 1 : 0);
  };
  function variants(root, seen, out) {
    root.traverse((o) => {
      if (!(o.isMesh || o.isPoints || o.isLine || o.isSprite) || !o.material) return;
      const at = o.geometry ? o.geometry.attributes : null, mo = o.geometry ? o.geometry.morphAttributes : null;
      const flags = (o.isInstancedMesh ? 1 : 0) | (o.isInstancedMesh && o.instanceColor ? 2 : 0) | (at && at.uv1 ? 4 : 0) | (at && at.uv2 ? 8 : 0)
        | (at && at.uv3 ? 16 : 0) | (at && at.color && at.color.itemSize === 4 ? 32 : 0) | (at && at.tangent ? 64 : 0) | (o.isSkinnedMesh ? 128 : 0)
        | (mo && (mo.position || mo.normal || mo.color) ? 256 : 0);
      let fresh = false;
      const one = (m) => { const key = m.id * 512 + flags; if (!seen.has(key)) { seen.add(key); fresh = true; } };
      if (Array.isArray(o.material)) o.material.forEach(one); else one(o.material);
      if (fresh) out.push(o);
    });
  }
  /** A warm-up job for the islands in `mask` (bit k = island k) together with everything the world itself draws. */
  function warmJob(mask) {
    const key = lightKey(mask);
    if (!warmSeen.has(key)) warmSeen.set(key, new Set());
    const seen = warmSeen.get(key), list = [];
    for (const c of scene.children) { const k = islands.findIndex((x) => x.holder === c); if (k < 0 || (mask & (1 << k))) variants(c, seen, list); }
    return { mask, key, done: mask * 2 + (shadows ? 1 : 0), list, i: 0, t0: now(), ms: 0 };
  }
  /** Works through a job for about `budget` ms (and never starts a second new program in one go). True when finished. */
  function warm(job, budget = Infinity) {
    const t0 = now(), prev = renderer.getRenderTarget();
    const points = job.key >> 1;
    probeSun.castShadow = (job.key & 1) === 1;
    while (probePoints.length < points) { const l = new THREE.PointLight(); probePoints.push(l); probe.add(l); }
    probePoints.forEach((l, i) => { l.visible = i < points; });
    try {
      renderer.setRenderTarget(warmTarget);
      while (job.i < job.list.length) {
        const before = renderer.info.programs ? renderer.info.programs.length : 0;
        if (budget === Infinity) { bag.children = job.list; job.i = job.list.length; } else { bag.children = [job.list[job.i++]]; }
        renderer.compile(bag, warmCamera, probe);
        if (budget !== Infinity && ((renderer.info.programs && renderer.info.programs.length > before) || now() - t0 > budget)) break;
      }
    } catch (e) { job.i = job.list.length; /* not fatal: the first draw compiles instead */ }
    bag.children = [];
    renderer.setRenderTarget(prev);
    job.ms += now() - t0;
    if (job.i < job.list.length) return false;
    warmDone.add(job.done);
    try { performance.measure('world:warm:' + job.mask.toString(2) + (job.key & 1 ? '' : ':noshadow'), { start: job.t0, duration: job.ms }); } catch (e) { /* no User Timing L3 */ }
    return true;
  }

  // The island the visitor lands on (the first, unless the page opens further down), and the programs of that view, as
  // early as possible: they then compile while the rest of the world is put together below.
  const opening = islands[first] && islands[first].def ? first : 0;
  buildIsland(opening);
  finishIsland(opening);
  const canWarm = !!islands[opening].built && islands[opening].lights >= 0;
  let t0 = now();
  if (canWarm) warm(warmJob(1 << opening));
  timed('compile', t0);

  t0 = now();
  const river = makeRiver(q);
  scene.add(river);
  timed('river', t0); t0 = now();
  boat.userData.fit();
  timed('boat', t0); t0 = now();
  const route = makeRoute(river.userData.curve, q);
  scene.add(route.group);
  timed('route', t0); t0 = now();
  const groundType = makeGroundType();
  scene.add(groundType.group);
  groundType.ensure(0);
  timed('ground', t0); t0 = now();
  const bursts = makeBursts(q);
  scene.add(bursts.mesh);
  timed('bursts', t0); t0 = now();
  if (canWarm) warm(warmJob(1 << opening));     // the few programs only the river, the boat and the lettering use
  timed('compile:rest', t0);
  // back into the order they have always been drawn in (the shadow pass walks the children as they come)
  scene.add(river, boat, route.group, groundType.group, bursts.mesh, ...islands.map((x) => x.holder));

  let lastTime = 0, lastCamera = null;
  const ray = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.7), hit = new THREE.Vector3(), ndc = new THREE.Vector2();
  /** Called by the page with a tap position in NDC (-1..1): pops petals where the tap meets the island floor. */
  function tap(nx, ny) {
    if (!lastCamera) return;
    ndc.set(nx, ny); ray.setFromCamera(ndc, lastCamera);
    if (ray.ray.intersectPlane(plane, hit)) bursts.fire(hit.x, 0.7, hit.z, lastTime);
  }

  /* ---- background work ------------------------------------------------------------------------------------------
     Everything the opening view does not need is made later, one job at a time, and only while the page is at rest:
     never during the opening, while the page is scrolling or a finger is down, or in a hidden tab. An island's build()
     cannot be interrupted, so those are spaced out; every other job is a few milliseconds.
     Scrolling does not hold the work up while a page section covers the whole canvas: the next islands are then made on
     the way past the invitation, not at the moment they come into view. */
  const stages = [];                         // every set of islands that is on stage together along the journey
  for (let i = 0, last = -1; i < n * 100; i++) {
    let mask = 0;
    for (let k = 0; k < n; k++) { const d = i / 100 - k; if (d > -SEE_AHEAD && d < SEE_BEHIND) mask |= 1 << k; }
    if (mask !== last) { last = mask; if (!stages.some((x) => x.mask === mask)) stages.push({ mask, s: i / 100 }); }
  }
  let lastS = opening, lastFrame = 0, opened = 0, still = false, lastScroll = 0, touching = false, lastBuild = 0, lastJob = 0, slowUntil = 0, job = null, queued = false, stageMask = 1 << opening;
  const HAS_WINDOW = typeof window !== 'undefined';
  if (HAS_WINDOW) {
    const moved = () => { lastScroll = now(); };
    window.addEventListener('scroll', moved, { passive: true });
    window.addEventListener('wheel', moved, { passive: true });
    window.addEventListener('touchstart', () => { touching = true; lastScroll = now(); }, { passive: true });
    window.addEventListener('touchmove', moved, { passive: true });
    const lifted = () => { touching = false; lastScroll = now(); };
    window.addEventListener('touchend', lifted, { passive: true });
    window.addEventListener('touchcancel', lifted, { passive: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
  }
  /** The set of islands (all built) that should be warmed next, nearest the camera first; 0 when there is none. */
  function nextStage() {
    let best = 0, bestGap = Infinity;
    for (const st of stages) {
      let mask = 0, ready = true;
      for (let k = 0; k < n; k++) {
        if (!(st.mask & (1 << k))) continue;
        const isl = islands[k];
        if (isl.def && !isl.tried) ready = false;
        else if (isl.built) { if (!isl.finished || isl.lights < 0) ready = false; else mask |= 1 << k; }
      }
      if (!ready || !mask || warmDone.has(mask * 2 + (shadows ? 1 : 0))) continue;
      const gap = Math.abs(st.s - lastS);
      if (gap < bestGap) { bestGap = gap; best = mask; }
    }
    return best;
  }
  /** The island to build next: the nearest one ahead of the camera, else the nearest behind. */
  function nextIsland() {
    let best = -1, bestGap = Infinity;
    for (let k = 0; k < n; k++) {
      if (islands[k].tried || !islands[k].def) continue;
      const gap = k >= lastS ? k - lastS : (lastS - k) + n;
      if (gap < bestGap) { bestGap = gap; best = k; }
    }
    return best;
  }
  let primed = false;
  function work(deadline) {
    queued = false;
    if (!HAS_WINDOW) return;
    const t = now();
    // ms left before the browser wants the thread back for the next frame (unknown without requestIdleCallback)
    const spare = deadline && deadline.timeRemaining && !deadline.didTimeout ? deadline.timeRemaining() : 50;
    // (with reduced motion the film clock does not run, so the page's own "opened" mark says when the opening is over)
    const quiet = !document.hidden && opened > 0 && t - opened > 3400 && !touching && (t - lastScroll > 400 || t - lastFrame > 250)
      && (!still || document.documentElement.classList.contains('opened'))
      && !(navigator.scheduling && navigator.scheduling.isInputPending && navigator.scheduling.isInputPending());
    if (!quiet) return kick(300);
    const label = groundType.pending();
    const half = islands.findIndex((x) => x.built && !x.finished);
    const k = nextIsland();
    let mask = 0;
    if (k >= 0 && label < 0 && half < 0 && t - lastBuild > (t < slowUntil ? 1600 : 700)) {
      // the one long job: they are kept apart, and further apart when frames are already running late
      buildIsland(k);
      islands[k].holder.visible = false;
      lastBuild = now();
    }
    else if (spare < 4 && (label >= 0 || half >= 0 || job)) return kick();   // too close to the next frame: wait for the next gap
    else if (label >= 0) groundType.ensure(label);
    else if (half >= 0) finishIsland(half);
    else if (job) { if (warm(job, Math.min(4, spare - 1))) job = null; }
    else if ((mask = nextStage())) job = warmJob(mask);
    else if (k >= 0) return kick(120);        // nothing else to do until the next island is due
    else if (!primed) { primed = true; bursts.prime(); }
    else return;                              // all done
    lastJob = now();
    kick();
  }
  function kick(delay = 0) {
    if (queued || !HAS_WINDOW) return;
    queued = true;
    const go = () => (window.requestIdleCallback ? window.requestIdleCallback(work, { timeout: 400 }) : setTimeout(work, 50));
    if (delay) setTimeout(go, delay); else go();
  }

  // theme colours are blended between neighbouring stops as the camera travels
  const themeNow = {};
  colorKeys.forEach((k) => { themeNow[k] = new THREE.Color(); });
  function blendTheme(i0, i1, w) {
    const a = islands[i0], b = islands[i1];
    for (let c = 0; c < colorKeys.length; c++) themeNow[colorKeys[c]].copy(a.colors[c]).lerp(b.colors[c], w);
    numKeys.forEach((k) => { themeNow[k] = lerp(a.theme[k], b.theme[k], w); });
  }

  const SUBJECT_X = { left: -0.45, center: 0, right: 0.45 }, SUBJECT_Y = { top: 0.3, center: 0, bottom: -0.34 };
  const subjects = STOPS.map((id) => {
    const el = typeof document !== 'undefined' ? document.querySelector(`section[data-chapter="${id}"]`) : null;
    return el ? { x: SUBJECT_X[el.dataset.subject || 'center'] ?? 0, y: SUBJECT_Y[el.dataset.subjectMobile || 'center'] ?? 0 } : null;
  });
  const target = new THREE.Vector3(), tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  const ISO = new THREE.Vector3(1, 1, 1).normalize();
  const boatPos = new THREE.Vector3(), boatTan = new THREE.Vector3();

  /** s = journey coordinate: stop index + progress through that stop. */
  function update(f, s) {
    s = clamp(s, 0, n - 0.0001);
    lastS = s; lastFrame = now();             // (the page draws no frames while a section covers the canvas)
    if (!opened && (f.time > 0 || f.reduced)) { opened = now(); still = !!f.reduced; kick(); }   // the film clock runs: the opening has begun
    if (f.dt > 0.04 && opened) { const t = now(); if (t - lastJob > 150) slowUntil = t + 1500; }
    // The camera stays on an island while its copy is on screen, then makes the crossing to the next island around the
    // boundary between the two page sections: it leaves at 86% of one stop and has settled by 12% of the next.
    const LEAVE = 0.86, ARRIVE = 0.12;
    const si = Math.min(n - 1, Math.floor(s)), su = s - si;
    let i = si, travel = 0;
    if (su > LEAVE && si < n - 1) travel = smootherstep(0, 1, (su - LEAVE) / (1 - LEAVE + ARRIVE));
    else if (su < ARRIVE && si > 0) { i = si - 1; travel = smootherstep(0, 1, (su + 1 - LEAVE) / (1 - LEAVE + ARRIVE)); }
    const next = Math.min(n - 1, i + 1);
    // linger on the island, then glide to the next one
    const hold = clamp((s - i) / LEAVE);
    const A = islands[i], B = islands[next];

    // ---- camera
    const fa = A.focus, fb = B.focus;
    target.copy(CENTERS[i]).add(tmp.set(fa.offset[0], fa.offset[1], fa.offset[2]))
      .lerp(tmp2.copy(CENTERS[next]).add(tmp.set(fb.offset[0], fb.offset[1], fb.offset[2])), travel);
    // a slow push across the island while it holds, so the frame never sits still
    if (A.def && A.def.pan) { const p = A.def.pan(hold, f); target.x += p[0] * (1 - travel); target.y += p[1] * (1 - travel); target.z += p[2] * (1 - travel); }
    const arc = Math.sin(travel * Math.PI);                      // 0 at islands, 1 mid-journey
    const size = lerp(fa.size, fb.size, travel) * (1 + arc * 0.16) * lerp(1.09, 1.03, hold * (1 - travel));
    const swing = (Math.sin(f.time * 0.12) * 0.02 + (hold - 0.5) * 0.11 * (i % 2 ? -1 : 1)) * (1 - arc);
    tmp.copy(ISO).applyAxisAngle(THREE.Object3D.DEFAULT_UP, swing).multiplyScalar(90);
    f.rig.ortho = true;
    f.rig.target.copy(target);
    f.rig.pos.copy(target).add(tmp);
    f.rig.size = size;
    f.rig.minWidth = lerp(fa.minWidth, fb.minWidth, travel);
    f.rig.parallax = 0.8;
    f.rig.roll = 0;
    if (f.stage && subjects[i] && subjects[next]) {
      const sa = subjects[i], sb = subjects[next];
      f.stage.shift.tx = f.portrait ? 0 : lerp(sa.x, sb.x, travel);
      f.stage.shift.ty = f.portrait ? lerp(sa.y, sb.y, travel) : -0.04;
      if (f.time === 0 || f.reduced) { f.stage.shift.x = f.stage.shift.tx; f.stage.shift.y = f.stage.shift.ty; }
    }

    // ---- theme
    blendTheme(i, next, travel);
    const bu = backdrop.userData.u;
    bu.uTop.value.copy(themeNow.top); bu.uBottom.value.copy(themeNow.bottom); bu.uGlow.value.copy(themeNow.glow);
    bu.uGrid.value.copy(themeNow.grid); bu.uGridAlpha.value = themeNow.gridAlpha;
    bu.uTime.value = f.time; bu.uAspect.value = f.aspect;
    bu.uPan.value.set((target.x - target.z) * 0.05, -(target.x + target.z) * 0.03);
    bu.uTravel.value = f.reduced ? 0 : arc;
    // which way the world is sliding on screen: +x reads down-right, +z down-left
    const gx = GRID[next][0] - GRID[i][0], gz = GRID[next][1] - GRID[i][1];
    bu.uDir.value.set(gx - gz, -(gx + gz) * 0.58);
    hemi.color.copy(themeNow.sky); hemi.groundColor.copy(themeNow.ground); hemi.intensity = themeNow.hemiPower;
    sun.color.copy(themeNow.sun); sun.intensity = themeNow.sunPower;
    floor.material.color.copy(themeNow.shadow);
    f.rig.exposure = themeNow.exposure;
    if (f.stage) f.stage.bloomPass.strength = themeNow.bloom;

    // ---- light follows the frame
    sun.target.position.copy(target);
    sun.position.copy(target).add(SUN_OFFSET);
    if (q.lowPower && shadows) {
      // Last resort on a struggling GPU: no more shadows. They go at once without touching a shader (no strength, no
      // shadow pass); the light is switched to shadowless shaders once those have been compiled in the background.
      shadows = false;
      sun.shadow.intensity = 0; sun.shadow.autoUpdate = false; sun.shadow.needsUpdate = false;
      job = null;
      kick();
    }
    if (shadows && !sun.shadow.autoUpdate) { shadowTick ^= 1; sun.shadow.needsUpdate = shadowTick === 0; }
    if (!shadows && sun.castShadow && warmDone.has(stageMask * 2)) sun.castShadow = false;

    // ---- river + boat (the flame travels a little ahead of the camera)
    river.userData.u.uTime.value = f.time;
    const curve = river.userData.curve;
    const along = clamp((1 + i + (i === n - 1 ? hold * 0.35 : travel) + 0.035 + Math.sin(f.time * 0.3) * 0.004) / (n + 1), 0.02, 0.98);
    curve.getPointAt(along, boatPos); curve.getTangentAt(along, boatTan);
    route.update(target, f.time);
    groundType.update(target, themeNow.grid);
    lastTime = f.time; lastCamera = f.camera;
    bursts.update(f.time);
    boat.position.set(boatPos.x, 0.1 + Math.sin(f.time * 1.6) * 0.04, boatPos.z);
    boat.rotation.set(Math.sin(f.time * 1.3) * 0.04, Math.atan2(boatTan.x, boatTan.z), Math.sin(f.time * 1.1) * 0.05);
    boat.userData.flame.scale.set(1 + Math.sin(f.time * 9) * 0.06, 1 + Math.sin(f.time * 11 + 1) * 0.1, 1);

    // ---- islands: assemble on approach, then live
    let mask = 0;
    for (let k = 0; k < n; k++) {
      const isl = islands[k];
      const d = s - k;                                          // <0 approaching, 0..1 on it, >1 gone
      if (!isl.tried && d > -0.9 && d < 1.55) buildIsland(k);   // not built in the background yet: now, before it shows
      if (!isl.built) continue;
      // the first island builds itself as the page opens; the others assemble while the camera makes its crossing to them
      let a = k === 0 ? clamp(f.time / 3.4) : clamp((d + 0.13) / 0.22);
      // reduced motion: no assembly animation. An island is simply there from the moment the camera sets off toward it,
      // so the next stop never peeks into the corner of the one being read.
      if (f.reduced) a = d > -(1 - LEAVE) ? 1 : 0;
      const near = clamp(1 - Math.abs(d - 0.3) / 1.4);
      isl.holder.visible = d > -SEE_AHEAD && d < SEE_BEHIND;
      if (!isl.holder.visible) continue;
      if (!isl.finished) finishIsland(k);
      mask |= 1 << k;
      if (isl.built.choreo) isl.built.choreo.play(a);
      if (isl.built.update) isl.built.update({ a, u: clamp(d / 0.6), d, near, time: f.time, dt: f.dt, frame: f });
    }
    stageMask = mask;
  }

  timed('create', tCreate);
  return { scene, update, islands, tap };
}

/** Called once per stop file (js/chapters/<id>.js). `island` is the module from js/world/islands/<id>.js. */
export function makeStop(island, index) {
  registry[index] = island;
  const t = { ...DEFAULT_THEME, ...(island.theme || {}) };
  return {
    id: STOPS[index],
    continuous: true,
    veil: [t.glow, t.top],
    overlay: island.overlay || { petals: 0.25, dust: 0.0, colors: ['#ff9f1c', '#ff5fa2', '#fff6e6'], light: 1.15 },
    create(ctx) {
      if (!world) world = createWorld(ctx, index);
      return {
        scene: world.scene,
        world,
        bloom: { strength: 0.35, radius: 0.55, threshold: 1.0 },
        look: { vignette: 0.16, grain: 0.025, toneMapping: THREE.NeutralToneMapping },
        update(f) { world.update(f, index + f.progress); },
        dispose() {},
      };
    },
  };
}
