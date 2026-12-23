// The shared atmosphere: drifting petals and gold dust drawn on top of every chapter.
// It is NOT covered by the between-chapter veil, so it carries the eye from one world to the next,
// and it moves with the scroll at depth-dependent rates (true parallax).
import * as THREE from '../lib/three.js';
import { hash, rotate, dither } from '../lib/glsl.js';
import { glowTexture } from '../lib/textures.js';
import { damp, rng } from '../lib/util.js';

/** A cupped, slightly twisted petal. Unit-ish size, pivot at the base. */
export function petalGeometry(wSeg = 5, hSeg = 8) {
  const geo = new THREE.PlaneGeometry(1, 1, wSeg, hSeg);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i);            // -0.5..0.5 across
    const v = pos.getY(i) + 0.5;      // 0..1 along
    const width = Math.pow(Math.sin(Math.PI * Math.pow(v, 0.72)), 0.85) * 0.62 + 0.02;
    const x = u * width;
    const cup = (u * u) * 1.15 * width;                     // curl the edges up
    const bend = Math.pow(v, 1.6) * 0.34 - 0.06 * Math.sin(v * Math.PI); // lift the tip
    pos.setXYZ(i, x, v * 1.25 - 0.1, cup + bend);
  }
  geo.computeVertexNormals();
  return geo;
}

export function createOverlay({ quality }) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 60);
  camera.position.set(0, 0, 0);

  const uniforms = {
    uTime: { value: 0 },
    uScroll: { value: 0 },
    uBox: { value: new THREE.Vector3(26, 16, 12) },
    uDensity: { value: 0.6 },
    uColA: { value: new THREE.Color('#f6a21c') },
    uColB: { value: new THREE.Color('#e8452c') },
    uColC: { value: new THREE.Color('#fff1c9') },
    uWind: { value: new THREE.Vector2(0.25, -0.5) },
    uGust: { value: 0 },
    uLight: { value: 1.0 },
  };

  // ---------- petals ----------
  const PETALS = quality.count(150, 40);
  const pGeo = new THREE.InstancedBufferGeometry();
  const base = petalGeometry(4, 6);
  pGeo.index = base.index;
  pGeo.setAttribute('position', base.attributes.position);
  pGeo.setAttribute('normal', base.attributes.normal);
  pGeo.setAttribute('uv', base.attributes.uv);
  const r = rng(7);
  const seedA = new Float32Array(PETALS * 4);
  const seedB = new Float32Array(PETALS * 4);
  for (let i = 0; i < PETALS; i++) {
    seedA.set([r(), r(), r(), i / PETALS], i * 4);
    seedB.set([r(), r(), r(), r()], i * 4);
  }
  pGeo.setAttribute('aSeedA', new THREE.InstancedBufferAttribute(seedA, 4));
  pGeo.setAttribute('aSeedB', new THREE.InstancedBufferAttribute(seedB, 4));
  pGeo.instanceCount = PETALS;

  const petalMat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    depthWrite: true,
    depthTest: true,
    vertexShader: /* glsl */ `
      uniform float uTime, uScroll, uDensity, uGust;
      uniform vec3 uBox;
      uniform vec2 uWind;
      attribute vec4 aSeedA, aSeedB;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying float vMix, vFade, vDepth;
      ${rotate}
      void main() {
        vUv = uv;
        float depth01 = aSeedA.z;                       // 0 = nearest, 1 = farthest
        float speed = mix(1.25, 0.55, depth01) * (0.7 + aSeedB.x * 0.6);
        vec3 p01 = aSeedA.xyz;
        p01.x += uTime * uWind.x * 0.02 * speed + uGust * 0.02 * (1.0 - depth01);
        p01.y += uTime * uWind.y * 0.03 * speed + uScroll * mix(0.11, 0.035, depth01);
        p01.xy = fract(p01.xy);
        vec3 c = vec3((p01.x - 0.5) * uBox.x, (p01.y - 0.5) * uBox.y, -4.5 - depth01 * uBox.z);
        // lazy sway so paths are never straight lines
        float ph = aSeedB.y * 6.2831;
        c.x += sin(uTime * 0.45 * speed + ph) * 0.55 + sin(uTime * 0.17 + ph * 2.0) * 0.35;
        c.y += cos(uTime * 0.31 * speed + ph * 1.7) * 0.22;

        float s = mix(0.16, 0.30, aSeedB.z) * step(aSeedA.w, uDensity) * smoothstep(0.0, 0.08, uDensity - aSeedA.w + 0.08);
        vec3 axis = normalize(aSeedB.xyz - 0.5 + vec3(0.001));
        mat3 R = rotAxis(axis, uTime * (0.5 + aSeedB.w * 0.9) * speed + ph) * rotAxis(vec3(0.0, 0.0, 1.0), ph);
        vec3 local = R * (position * s);
        vNormal = R * normal;
        vMix = aSeedB.w;
        vDepth = depth01;
        // fade petals out near the wrap edges so nothing ever pops
        vec2 e = min(p01.xy, 1.0 - p01.xy);
        vFade = smoothstep(0.0, 0.04, min(e.x, e.y));
        gl_Position = projectionMatrix * vec4(c + local, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uColA, uColB, uColC;
      uniform float uLight;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying float vMix, vFade, vDepth;
      ${dither}
      void main() {
        vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 base = mix(uColA, uColB, smoothstep(0.25, 0.85, vMix));
        base = mix(base, uColC, smoothstep(0.86, 1.0, vMix) * 0.85);
        // deeper at the base of the petal, luminous at the tip, soft central vein
        float tip = smoothstep(0.0, 1.0, vUv.y);
        vec3 col = base * mix(0.55, 1.12, tip);
        col *= 1.0 - 0.16 * smoothstep(0.08, 0.0, abs(vUv.x - 0.5)) * (1.0 - tip);
        float lit = 0.62 + 0.38 * clamp(dot(n, normalize(vec3(0.35, 0.8, 0.5))), 0.0, 1.0);
        float rim = pow(1.0 - abs(n.z), 2.0) * 0.35;
        col = col * lit + base * rim;
        col *= mix(1.0, 0.62, vDepth) * uLight;         // atmospheric falloff with distance
        if (vFade < 0.5) discard;   // (wrap edges are off-screen; this only guards the seam)
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const petals = new THREE.Mesh(pGeo, petalMat);
  petals.frustumCulled = false;
  scene.add(petals);

  // ---------- gold dust ----------
  const DUST = quality.count(420, 120);
  const dGeo = new THREE.BufferGeometry();
  const dPos = new Float32Array(DUST * 3);
  const dSeed = new Float32Array(DUST * 4);
  const r2 = rng(19);
  for (let i = 0; i < DUST; i++) {
    dPos.set([r2(), r2(), r2()], i * 3);
    dSeed.set([r2(), r2(), r2(), i / DUST], i * 4);
  }
  dGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
  dGeo.setAttribute('aSeed', new THREE.BufferAttribute(dSeed, 4));
  const dustUniforms = {
    uTime: uniforms.uTime,
    uScroll: uniforms.uScroll,
    uBox: uniforms.uBox,
    uWind: uniforms.uWind,
    uDensity: { value: 0.7 },
    uColor: { value: new THREE.Color('#ffd98a') },
    uMap: { value: glowTexture(128) },
    uPx: { value: 1 },
  };
  const dustMat = new THREE.ShaderMaterial({
    uniforms: dustUniforms,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uTime, uScroll, uDensity, uPx;
      uniform vec3 uBox;
      uniform vec2 uWind;
      attribute vec4 aSeed;
      varying float vAlpha;
      void main() {
        float depth01 = position.z;
        vec3 p01 = position;
        float sp = 0.5 + aSeed.x;
        p01.x += uTime * uWind.x * 0.008 * sp;
        p01.y += uTime * 0.006 * sp + uScroll * mix(0.14, 0.03, depth01);
        p01.xy = fract(p01.xy);
        vec3 c = vec3((p01.x - 0.5) * uBox.x, (p01.y - 0.5) * uBox.y, -2.5 - depth01 * (uBox.z + 3.0));
        c.x += sin(uTime * 0.3 * sp + aSeed.y * 6.28) * 0.25;
        c.y += cos(uTime * 0.23 * sp + aSeed.z * 6.28) * 0.25;
        float tw = 0.45 + 0.55 * sin(uTime * (0.8 + aSeed.y * 1.8) + aSeed.z * 6.28);
        vec2 e = min(p01.xy, 1.0 - p01.xy);
        vAlpha = tw * smoothstep(0.0, 0.05, min(e.x, e.y)) * step(aSeed.w, uDensity) * mix(1.0, 0.45, depth01);
        vec4 mv = vec4(c, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = uPx * mix(0.6, 1.9, aSeed.x * aSeed.x) * (5.0 / -mv.z) * 6.0;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D uMap;
      uniform vec3 uColor;
      varying float vAlpha;
      void main() {
        float a = texture2D(uMap, gl_PointCoord).a * vAlpha;
        gl_FragColor = vec4(uColor * a, a);
        #include <colorspace_fragment>
      }
    `,
  });
  const dust = new THREE.Points(dGeo, dustMat);
  dust.frustumCulled = false;
  dust.renderOrder = 2;
  scene.add(dust);

  // ---------- state ----------
  const state = {
    petals: 0.5, dust: 0.6, light: 1,
    colA: new THREE.Color('#f6a21c'), colB: new THREE.Color('#e8452c'), colC: new THREE.Color('#fff1c9'),
    dustCol: new THREE.Color('#ffd98a'),
    wind: new THREE.Vector2(0.25, -0.5),
  };
  let scrollAccum = 0;
  let gust = 0;

  /** Chapters describe the atmosphere they want; the overlay eases toward it. */
  function configure(cfg = {}) {
    if (cfg.petals !== undefined) state.petals = cfg.petals;
    if (cfg.dust !== undefined) state.dust = cfg.dust;
    if (cfg.light !== undefined) state.light = cfg.light;
    if (cfg.colors) {
      state.colA.set(cfg.colors[0]); state.colB.set(cfg.colors[1] ?? cfg.colors[0]); state.colC.set(cfg.colors[2] ?? '#fff1c9');
    }
    if (cfg.dustColor) state.dustCol.set(cfg.dustColor);
    if (cfg.wind) state.wind.set(cfg.wind[0], cfg.wind[1]);
  }

  function snap() {
    uniforms.uDensity.value = state.petals;
    dustUniforms.uDensity.value = state.dust;
    uniforms.uColA.value.copy(state.colA); uniforms.uColB.value.copy(state.colB); uniforms.uColC.value.copy(state.colC);
    dustUniforms.uColor.value.copy(state.dustCol);
    uniforms.uWind.value.copy(state.wind);
    uniforms.uLight.value = state.light;
  }

  function update(frame) {
    const dt = frame.dt;
    uniforms.uTime.value = frame.time;
    // scroll parallax: 1 unit per viewport height scrolled
    scrollAccum = frame.scrollUnits ?? scrollAccum;
    uniforms.uScroll.value = scrollAccum;
    gust = damp(gust, (frame.scrollVelocity || 0) * 0.5, 2.5, dt);
    uniforms.uGust.value = gust;
    const k = 1 - Math.exp(-1.6 * dt);
    uniforms.uDensity.value += (state.petals - uniforms.uDensity.value) * k;
    dustUniforms.uDensity.value += (state.dust - dustUniforms.uDensity.value) * k;
    uniforms.uLight.value += (state.light - uniforms.uLight.value) * k;
    uniforms.uColA.value.lerp(state.colA, k);
    uniforms.uColB.value.lerp(state.colB, k);
    uniforms.uColC.value.lerp(state.colC, k);
    dustUniforms.uColor.value.lerp(state.dustCol, k);
    uniforms.uWind.value.lerp(state.wind, k);
  }

  function resize(size) {
    camera.aspect = size.aspect;
    camera.updateProjectionMatrix();
    // the wrap box must always be wider/taller than the frustum at its far end
    const far = 4.5 + 12;
    const halfH = Math.tan((camera.fov * Math.PI) / 360) * far;
    uniforms.uBox.value.set(Math.max(halfH * 2 * size.aspect, 8) * 1.18, halfH * 2 * 1.18, 12);
    dustUniforms.uPx.value = size.h * size.dpr / 900;
  }

  return { scene, camera, update, resize, configure, snap };
}
