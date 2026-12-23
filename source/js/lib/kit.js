// Scene-building kit shared by every chapter so the six worlds feel like one film.
import * as THREE from './three.js';
import { mergeGeometries } from './three.js';
import { hash, vnoise, dither } from './glsl.js';
import { glowTexture } from './textures.js';
import { rng, TAU } from './util.js';
import { petalGeometry } from '../engine/overlay.js';

export { petalGeometry };

/* ------------------------------------------------------------------ sky */

/**
 * Gradient sky dome with an optional glowing horizon band and a soft sun/moon glow.
 * opts: { top, mid, bottom, midPos:0.12, topPos:0.5, glow, glowDir:[x,y,z], band:0, bandHeight:0.06, bandWidth:2.5, sun:0, sunTight:60, radius:180 }
 * NOTE: a 35-40° camera only ever sees ~20° of sky, so midPos/topPos are in sin(elevation) and deliberately small.
 * Unlit, ignores fog, always behind everything. The grain pass removes banding.
 */
export function skyDome(opts = {}) {
  const u = {
    uTop: { value: new THREE.Color(opts.top ?? '#0b0614') },
    uMid: { value: new THREE.Color(opts.mid ?? '#2a0b22') },
    uBottom: { value: new THREE.Color(opts.bottom ?? '#5a1420') },
    uGlow: { value: new THREE.Color(opts.glow ?? '#ffb45a') },
    uGlowDir: { value: new THREE.Vector3(...(opts.glowDir ?? [0, 0.05, -1])).normalize() },
    uBand: { value: opts.band ?? 0 },               // strength of the glowing band hugging the horizon
    uBandHeight: { value: opts.bandHeight ?? 0.06 }, // how high it reaches (in sin(elevation))
    uBandWidth: { value: opts.bandWidth ?? 2.5 },    // how tightly it gathers around glowDir (higher = narrower)
    uSun: { value: opts.sun ?? 0 },                 // strength of a soft round glow at glowDir
    uSunTight: { value: opts.sunTight ?? 60 },      // higher = smaller glow
    uHorizon: { value: opts.horizon ?? 0 },
    uMidPos: { value: opts.midPos ?? 0.12 },        // sin(elevation) where the sky reaches the mid colour
    uTopPos: { value: opts.topPos ?? 0.5 },         // ...and the top colour
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: u,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() { vDir = normalize(position); gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + position, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uTop, uMid, uBottom, uGlow, uGlowDir;
      uniform float uBand, uBandHeight, uBandWidth, uSun, uSunTight, uHorizon, uMidPos, uTopPos;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y - uHorizon;
        vec3 col = mix(uBottom, uMid, smoothstep(0.0, uMidPos, h));
        col = mix(col, uTop, smoothstep(uMidPos, uTopPos, h));
        float az = max(dot(normalize(d.xz + 1e-5), normalize(uGlowDir.xz + 1e-5)), 0.0);
        col += uGlow * uBand * exp(-max(h, 0.0) / uBandHeight) * pow(az, uBandWidth);
        col += uGlow * uSun * pow(max(dot(d, uGlowDir), 0.0), uSunTight);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(opts.radius ?? 180, 32, 20), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.userData.uniforms = u;
  return mesh;
}

/* ------------------------------------------------------------------ environment (reflections for gold / brass / silk) */

/**
 * Builds a small warm "studio" and bakes it into a PMREM environment map.
 * opts: { key:'#ffd9a0', fill:'#ff7a3c', rim:'#7aa8ff', ambient:'#1a0c10', intensity:1 }
 */
export function makeEnvironment(renderer, opts = {}) {
  const scene = new THREE.Scene();
  const k = opts.intensity ?? 1;
  const room = new THREE.Mesh(
    new THREE.SphereGeometry(20, 24, 16),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(opts.ambient ?? '#1a0c10'), side: THREE.BackSide }),
  );
  scene.add(room);
  const panel = (color, strength, pos, size) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size[0], size[1]), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(strength * k), side: THREE.DoubleSide }));
    m.position.set(...pos);
    m.lookAt(0, 0, 0);
    scene.add(m);
  };
  panel(opts.key ?? '#ffd9a0', 9, [6, 9, 6], [9, 9]);       // warm key from above-right
  panel(opts.fill ?? '#ff7a3c', 3.5, [-10, 2, 4], [8, 12]); // amber fill from the left
  panel(opts.rim ?? '#7aa8ff', 2.2, [2, 4, -12], [14, 6]);  // cool rim from behind
  panel(opts.key ?? '#ffd9a0', 2.5, [0, -8, 2], [16, 16]);  // floor bounce
  for (let i = 0; i < 10; i++) {                           // small lamps → sparkle in the reflections
    const a = (i / 10) * TAU;
    panel('#ffe2b0', 14, [Math.cos(a) * 11, 1.5 + Math.sin(i * 2.1) * 3, Math.sin(a) * 11], [0.9, 0.9]);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(scene, 0.035).texture;
  pmrem.dispose();
  scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  return tex;
}

/* ------------------------------------------------------------------ materials */

/** Polished temple gold. Needs scene.environment (ctx.env) to look right. */
export function goldMaterial(opts = {}) {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(opts.color ?? '#e9b24a'),
    metalness: 1,
    roughness: opts.roughness ?? 0.26,
    envMapIntensity: opts.envMapIntensity ?? 1.25,
    emissive: new THREE.Color(opts.emissive ?? '#3a1c00'),
    emissiveIntensity: opts.emissiveIntensity ?? 0.35,
    side: opts.side ?? THREE.FrontSide,
    flatShading: opts.flatShading ?? false,
  });
}

/** Aged brass for lamps and bells — warmer, rougher than gold. */
export function brassMaterial(opts = {}) {
  return goldMaterial({ color: '#c98f3c', roughness: 0.38, emissive: '#2a1200', emissiveIntensity: 0.3, ...opts });
}

/** Heavy silk with a soft sheen (drapes, canopies, ribbons). */
export function silkMaterial(color = '#8e1230', opts = {}) {
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(color),
    roughness: opts.roughness ?? 0.48,
    metalness: 0,
    sheen: 1,
    sheenRoughness: 0.35,
    sheenColor: new THREE.Color(opts.sheenColor ?? '#ffc98a'),
    side: THREE.DoubleSide,
    envMapIntensity: opts.envMapIntensity ?? 0.6,
    emissive: new THREE.Color(color).multiplyScalar(0.12),
  });
}

/* ------------------------------------------------------------------ particles */

/**
 * A field of soft glowing points (fairy lights, fireflies, stars, embers, bokeh).
 * opts: {
 *   count, positions?: Float32Array (xyz)  — or  bounds:[x,y,z] box centred on origin (random fill),
 *   color:'#ffd98a' | colors:['#..','#..'] (random mix), size: world units, sizeJitter:0.6,
 *   twinkle:0.6 (0..1 amount), speed:1, drift:0 (world-units of lazy wander), rise:0 (units/sec upward, wraps in bounds),
 *   texture (default soft glow), opacity:1, seed, additive:true, depthTest:true
 * }
 * Call field.userData.update(time) each frame. field.userData.uniforms exposes uOpacity, uSize, uColorA/B.
 */
export function sparkField(opts = {}) {
  const count = opts.count ?? 200;
  const r = rng(opts.seed ?? 11);
  const b = opts.bounds ?? [10, 10, 10];
  const pos = opts.positions ?? new Float32Array(count * 3);
  if (!opts.positions) for (let i = 0; i < count; i++) pos.set([(r() - 0.5) * b[0], (r() - 0.5) * b[1], (r() - 0.5) * b[2]], i * 3);
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) seed.set([r(), r(), r(), r()], i * 4);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const cols = opts.colors ?? [opts.color ?? '#ffd98a', opts.color ?? '#ffd98a'];
  const u = {
    uTime: { value: 0 },
    uSize: { value: opts.size ?? 0.12 },
    uSizeJitter: { value: opts.sizeJitter ?? 0.6 },
    uTwinkle: { value: opts.twinkle ?? 0.6 },
    uSpeed: { value: opts.speed ?? 1 },
    uDrift: { value: opts.drift ?? 0 },
    uRise: { value: opts.rise ?? 0 },
    uBounds: { value: new THREE.Vector3(...b) },
    uColorA: { value: new THREE.Color(cols[0]) },
    uColorB: { value: new THREE.Color(cols[1] ?? cols[0]) },
    uOpacity: { value: opts.opacity ?? 1 },
    uMap: { value: opts.texture ?? glowTexture(128) },
    uScale: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: u,
    transparent: true,
    depthWrite: false,
    depthTest: opts.depthTest ?? true,
    blending: opts.additive === false ? THREE.NormalBlending : THREE.AdditiveBlending,
    fog: false,
    vertexShader: /* glsl */ `
      uniform float uTime, uSize, uSizeJitter, uTwinkle, uSpeed, uDrift, uRise, uScale;
      uniform vec3 uBounds;
      attribute vec4 aSeed;
      varying float vAlpha;
      varying float vMix;
      void main() {
        vec3 p = position;
        float t = uTime * uSpeed;
        if (uRise != 0.0) { p.y = mod(p.y + uBounds.y * 0.5 + t * uRise * (0.6 + aSeed.x * 0.8), uBounds.y) - uBounds.y * 0.5; }
        if (uDrift > 0.0) {
          p.x += sin(t * (0.3 + aSeed.y * 0.5) + aSeed.z * 6.2831) * uDrift;
          p.y += cos(t * (0.25 + aSeed.x * 0.4) + aSeed.w * 6.2831) * uDrift * 0.6;
          p.z += sin(t * (0.2 + aSeed.w * 0.4) + aSeed.x * 6.2831) * uDrift;
        }
        float tw = 1.0 - uTwinkle * (0.5 + 0.5 * sin(t * (1.0 + aSeed.y * 2.5) + aSeed.z * 6.2831));
        float edge = 1.0;
        if (uRise != 0.0) { float e = (p.y + uBounds.y * 0.5) / uBounds.y; edge = smoothstep(0.0, 0.12, e) * smoothstep(1.0, 0.82, e); }
        vAlpha = tw * edge;
        vMix = aSeed.w;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float s = uSize * mix(1.0 - uSizeJitter, 1.0 + uSizeJitter, aSeed.x * aSeed.x);
        gl_PointSize = max(1.0, s * uScale * projectionMatrix[1][1] / -mv.z);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D uMap;
      uniform vec3 uColorA, uColorB;
      uniform float uOpacity;
      varying float vAlpha;
      varying float vMix;
      void main() {
        float a = texture2D(uMap, gl_PointCoord).a * vAlpha * uOpacity;
        vec3 col = mix(uColorA, uColorB, vMix);
        gl_FragColor = vec4(col * a, a);
      }
    `,
  });
  // premultiplied output: correct for additive, and for normal blending we switch the factors
  if (opts.additive === false) { mat.blending = THREE.CustomBlending; mat.blendSrc = THREE.OneFactor; mat.blendDst = THREE.OneMinusSrcAlphaFactor; }
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.userData.uniforms = u;
  points.userData.update = (time, viewportHeightPx) => {
    u.uTime.value = time;
    if (viewportHeightPx) u.uScale.value = viewportHeightPx * 0.5;
  };
  return points;
}

/* ------------------------------------------------------------------ flame */

/**
 * A living flame on a camera-facing quad (lamp flames, the sacred fire's tongues).
 * Returns a Mesh; call mesh.userData.update(time, camera). Size via mesh.scale. opts: { core:'#fff4c2', mid:'#ffae33', tip:'#ff4a12', seed, intensity:1.6 }
 */
export function flame(opts = {}) {
  const u = {
    uTime: { value: 0 },
    uSeed: { value: opts.seed ?? 0 },
    uCore: { value: new THREE.Color(opts.core ?? '#fff4c2') },
    uMid: { value: new THREE.Color(opts.mid ?? '#ffae33') },
    uTip: { value: new THREE.Color(opts.tip ?? '#ff4a12') },
    uIntensity: { value: opts.intensity ?? 1.6 },
    uFlicker: { value: opts.flicker ?? 1 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: u,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uTime, uSeed, uIntensity, uFlicker;
      uniform vec3 uCore, uMid, uTip;
      varying vec2 vUv;
      ${hash}
      ${vnoise}
      void main() {
        vec2 p = vec2(vUv.x - 0.5, vUv.y);
        float t = uTime * 1.6 * uFlicker + uSeed * 17.0;
        // sway grows toward the tip
        p.x += (vnoise(vec2(p.y * 2.2 - t * 0.9, uSeed * 3.0)) - 0.5) * 0.22 * p.y * uFlicker;
        // teardrop: wide near the base, pinched to a tip
        float w = 0.30 * pow(max(1.0 - p.y, 0.0), 0.62) * smoothstep(0.0, 0.16, p.y + 0.02);
        float n = fbm(vec2(p.x * 5.0, p.y * 3.2 - t * 1.4));
        float d = abs(p.x) / max(w, 0.0005);
        float body = smoothstep(1.0, 0.25, d + (n - 0.5) * 0.7 * p.y);
        body *= smoothstep(1.0, 0.72, p.y + (n - 0.5) * 0.22);
        float core = smoothstep(0.62, 0.0, d) * smoothstep(0.75, 0.05, p.y);
        vec3 col = mix(uTip, uMid, smoothstep(0.0, 0.55, body));
        col = mix(col, uCore, core);
        float a = body * (0.55 + 0.45 * core);
        gl_FragColor = vec4(col * a * uIntensity, a);
      }
    `,
  });
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.translate(0, 0.5, 0); // pivot at the wick
  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.uniforms = u;
  const _v = new THREE.Vector3();
  mesh.userData.update = (time, camera) => {
    u.uTime.value = time;
    if (camera) {
      // billboard around Y only so the flame always stands upright
      mesh.getWorldPosition(_v);
      mesh.rotation.y = Math.atan2(camera.position.x - _v.x, camera.position.z - _v.z);
    }
  };
  return mesh;
}

/* ------------------------------------------------------------------ brass lamp (diya) */

/** Lathe-turned diya bowl, ~1 unit wide. Add kit.flame() on top at y≈0.2. */
export function diyaGeometry() {
  const pts = [
    [0.0, 0.0], [0.26, 0.0], [0.3, 0.02], [0.34, 0.07], [0.46, 0.16], [0.5, 0.22], [0.49, 0.25], [0.44, 0.235], [0.3, 0.15], [0.12, 0.11], [0.0, 0.1],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const g = new THREE.LatheGeometry(pts, 28);
  g.computeVertexNormals();
  return g;
}

/* ------------------------------------------------------------------ flowers */

/**
 * A marigold (banti puvvu) as one merged geometry — instance it for garlands and heaps.
 * detail: petals per flower (28 = light, 64 = close-up). ~1 unit diameter. Use with marigoldMaterial().
 */
export function marigoldGeometry(detail = 44, seed = 3) {
  const r = rng(seed);
  const petal = new THREE.PlaneGeometry(1, 1, 2, 2);
  const parts = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < detail; i++) {
    // fibonacci sphere, upper 78% only (the underside is hidden by the calyx / string)
    const k = (i + 0.5) / detail;
    const y = 1 - k * 1.56;
    const rad = Math.sqrt(Math.max(0, 1 - y * y));
    const th = i * 2.399963;
    const n = new THREE.Vector3(Math.cos(th) * rad, y, Math.sin(th) * rad);
    const g = petal.clone();
    const p = g.attributes.position;
    for (let j = 0; j < p.count; j++) {
      const u = p.getX(j), v = p.getY(j) + 0.5;
      const ruffle = Math.sin(u * 9 + i) * 0.05 * v;
      p.setXYZ(j, u * (0.5 + 0.35 * v), v * 0.52, (u * u) * 0.6 + ruffle - v * v * 0.18);
    }
    // vertex colour: deeper in the throat, brighter at the frilled edge
    const c = new Float32Array(p.count * 3);
    const tint = 0.86 + r() * 0.28;
    for (let j = 0; j < p.count; j++) {
      const v = p.getY(j) / 0.52;
      const s = (0.5 + 0.6 * v) * tint;
      c.set([s, s, s], j * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    q.setFromUnitVectors(up, n);
    const twist = new THREE.Quaternion().setFromAxisAngle(n, r() * TAU);
    const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0).applyQuaternion(q), (r() - 0.5) * 0.5);
    m.compose(n.clone().multiplyScalar(0.2 + 0.06 * r()), twist.multiply(tilt).multiply(q), new THREE.Vector3(1, 1, 1).multiplyScalar(0.62 + r() * 0.2));
    g.applyMatrix4(m);
    parts.push(g);
  }
  const merged = mergeGeometries(parts, false);
  merged.computeVertexNormals();
  parts.forEach((g) => g.dispose());
  petal.dispose();
  return merged;
}

/** Soft, slightly translucent petal shading for marigolds / roses / any instanced flower. Supports instanceColor. */
export function flowerMaterial(color = '#f59a12', opts = {}) {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(color),
    roughness: 0.72,
    metalness: 0,
    vertexColors: true,
    side: THREE.DoubleSide,
    emissive: new THREE.Color(opts.emissive ?? color).multiplyScalar(opts.glow ?? 0.22),
    envMapIntensity: 0.35,
  });
}

/**
 * Points along a hanging garland between two anchors (a catenary-like sag).
 * Returns an array of THREE.Vector3. sag in world units, n = number of points.
 */
export function garlandPoints(a, b, sag = 1, n = 24) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const p = new THREE.Vector3().lerpVectors(a, b, t);
    p.y -= Math.sin(Math.PI * t) * sag * (0.85 + 0.15 * Math.sin(Math.PI * t));
    out.push(p);
  }
  return out;
}

/**
 * Fill an InstancedMesh from a list of placements: [{ p:Vector3, s:number, r?:[x,y,z], c?:Color|'#hex' }]
 * Handy for garlands, flower heaps, light strings.
 */
export function instanced(geometry, material, placements) {
  const mesh = new THREE.InstancedMesh(geometry, material, placements.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const s = new THREE.Vector3();
  const col = new THREE.Color();
  placements.forEach((pl, i) => {
    e.set(...(pl.r ?? [0, 0, 0]));
    q.setFromEuler(e);
    const sc = pl.s ?? 1;
    if (Array.isArray(sc)) s.set(sc[0], sc[1], sc[2]); else s.set(sc, sc, sc);
    m.compose(pl.p, q, s);
    mesh.setMatrixAt(i, m);
    if (pl.c !== undefined) mesh.setColorAt(i, col.set(pl.c));
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}

/* ------------------------------------------------------------------ still water */

/**
 * Dark reflective water for lamp-lit scenes. It fakes reflection: it mirrors the sky gradient colours you pass,
 * adds moving ripples and a long glitter path toward a light direction. Lies in XZ at y=0.
 * opts: { size:400, deep:'#05030a', sky:'#3a0f24' (reflection tint at grazing angles), horizon:'#..' (colour it melts into far away — match the sky's bottom),
 *         glint:'#ffc878', glintDir:[x,y,z] (direction TO the light, keep y small e.g. 0.07), glintPower:1, shine:220, ripple:1 }
 * Call mesh.userData.update(time).
 */
export function waterPlane(opts = {}) {
  const u = {
    uTime: { value: 0 },
    uDeep: { value: new THREE.Color(opts.deep ?? '#05030a') },
    uSky: { value: new THREE.Color(opts.sky ?? '#3a0f24') },
    uHorizon: { value: new THREE.Color(opts.horizon ?? opts.sky ?? '#3a0f24') },
    uGlint: { value: new THREE.Color(opts.glint ?? '#ffc878') },
    uLightDir: { value: new THREE.Vector3(...(opts.glintDir ?? [0, 0.07, -1])).normalize() },
    uRipple: { value: opts.ripple ?? 1 },
    uGlintPower: { value: opts.glintPower ?? 1 },
    uShine: { value: opts.shine ?? 220 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: u,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uTime, uRipple, uGlintPower, uShine;
      uniform vec3 uDeep, uSky, uHorizon, uGlint, uLightDir;
      varying vec3 vWorld;
      ${hash}
      ${vnoise}
      void main() {
        vec3 V = normalize(cameraPosition - vWorld);
        float dist = length(cameraPosition.xz - vWorld.xz);
        vec2 p = vWorld.xz;
        float t = uTime * 0.3;
        // two crossing ripple trains → gradient of a height field
        float e = 0.12;
        vec2 q1 = p * 0.6 + vec2(t, t * 0.6), q2 = p * 1.9 - vec2(t * 0.8, -t * 0.5);
        float h0 = fbm(q1) * 0.7 + vnoise(q2) * 0.3;
        float hx = fbm(q1 + vec2(e, 0.0)) * 0.7 + vnoise(q2 + vec2(e * 3.0, 0.0)) * 0.3;
        float hz = fbm(q1 + vec2(0.0, e)) * 0.7 + vnoise(q2 + vec2(0.0, e * 3.0)) * 0.3;
        float amp = 0.55 * uRipple * smoothstep(260.0, 8.0, dist);
        vec3 N = normalize(vec3(-(hx - h0) / e * amp, 1.0, -(hz - h0) / e * amp));
        float fres = pow(1.0 - max(dot(N, V), 0.0), 4.0);
        vec3 col = mix(uDeep, uSky, clamp(fres * 1.1 + 0.03, 0.0, 1.0));
        // glitter: the low sun/lamp line mirrored in the ripples
        vec3 R = reflect(-V, N);
        float spec = pow(max(dot(R, uLightDir), 0.0), uShine);
        col += uGlint * uGlintPower * spec * 2.2 * smoothstep(1.5, 7.0, dist); // (no giant glints right under the lens)
        // a broad, quiet sheen that runs out toward the light on the horizon
        col += uGlint * uGlintPower * pow(max(dot(R, uLightDir), 0.0), 26.0) * 0.16 * smoothstep(4.0, 40.0, dist);
        // melt into the horizon
        col = mix(col, uHorizon, smoothstep(60.0, 260.0, dist));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(opts.size ?? 400, opts.size ?? 400).rotateX(-Math.PI / 2), mat);
  mesh.userData.uniforms = u;
  mesh.userData.update = (time) => { u.uTime.value = time; };
  return mesh;
}

export { dither };
