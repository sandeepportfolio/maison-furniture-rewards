// The stage: one WebGL renderer, one camera rig, the post-processing chain and the frame loop plumbing.
// Chapters never touch the renderer directly — they own a THREE.Scene and move the rig.
import * as THREE from '../lib/three.js';
import { EffectComposer, RenderPass, UnrealBloomPass, ShaderPass, OutputPass } from '../lib/three.js';
import { clamp, damp, fitFov } from '../lib/util.js';

const FinalShader = {
  name: 'FinalShader',
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVeil: { value: 0 },
    uVeilDir: { value: 0 },
    uVeilA: { value: new THREE.Color('#ffffff') },
    uVeilB: { value: new THREE.Color('#000000') },
    uVeilFlat: { value: 0 },
    uVignette: { value: 0.4 },
    uGrain: { value: 0.04 },
    uAspect: { value: 1 },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uRes: { value: new THREE.Vector2(1, 1) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tDiffuse;
    uniform float uTime, uVeil, uVeilDir, uVeilFlat, uVignette, uGrain, uAspect;
    uniform vec3 uVeilA, uVeilB;
    uniform vec2 uCenter, uRes;
    varying vec2 vUv;

    float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float vnoise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
    }

    void main() {
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      vec2 q = (vUv - uCenter) * vec2(uAspect, 1.0);
      float r = length(q) / max(1.0, uAspect * 0.62);

      // vignette — gentle, keeps the eye on the subject
      col *= mix(1.0, smoothstep(1.25, 0.2, r), uVignette);

      // veil — a bloom of coloured light that floods the frame between chapters
      if (uVeil > 0.001) {
        float n = vnoise(q * 2.3 + vec2(uTime * 0.12, -uTime * 0.07)) * 0.62 + vnoise(q * 5.1 - uTime * 0.09) * 0.38;
        float d = clamp(r * 0.62 + (1.0 - n) * 0.38, 0.0, 1.0);
        d = mix(d, 1.0 - d, uVeilDir);              // rising: centre → edge.  falling: reveals centre → edge.
        float k = 1.35;
        float m = smoothstep(0.0, 1.0, uVeil * (1.0 + k) - k * d);
        vec3 vc = mix(uVeilA, uVeilB, smoothstep(0.0, 1.05, r + (n - 0.5) * 0.25));
        // at full veil the frame is exactly uVeilB... unless both are equal, when it is one flat colour
        vc = mix(vc, uVeilA, smoothstep(0.82, 1.0, uVeil) * uVeilFlat);
        col = mix(col, vc, m);
      }

      // film grain + dither (also kills gradient banding)
      float g = hash(vUv * uRes + fract(uTime * 7.13) * 91.7) - 0.5;
      col += g * uGrain * (0.55 + 0.45 * (1.0 - dot(col, vec3(0.299, 0.587, 0.114)))) * (1.0 - 0.8 * uVeilFlat * smoothstep(0.8, 1.0, uVeil));
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export function createStage({ canvas, quality }) {
  // main.js may already have opened this canvas's context (quality.js: openContext, same attributes): three then gets that one
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false, // MSAA happens on the composer's render target instead
    alpha: false,
    stencil: false,
    depth: true,
    powerPreference: 'high-performance',
  });
  // reading back compile logs costs four blocking round trips to the GPU per program: development only
  renderer.debug.checkShaderErrors = !!quality.debug;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.setClearColor(0x000000, 1);
  renderer.info.autoReset = false; // we total a whole frame (scene + post + overlay) ourselves

  const perspCamera = new THREE.PerspectiveCamera(40, 1, 0.1, 400);
  const orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 600);
  let camera = perspCamera;
  const emptyScene = new THREE.Scene();

  const size = { w: 1, h: 1, aspect: 1, dpr: Math.min(window.devicePixelRatio || 1, quality.maxDpr) };

  const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: quality.msaa, depthBuffer: true });
  const composer = new EffectComposer(renderer, target);
  const renderPass = new RenderPass(emptyScene, camera);
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.7, 0.8);
  const outputPass = new OutputPass();
  const finalPass = new ShaderPass(FinalShader);
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(outputPass);
  composer.addPass(finalPass);

  // The rig is what chapters animate. The stage turns it into a camera every frame.
  const rig = {
    pos: new THREE.Vector3(0, 0, 10),
    target: new THREE.Vector3(0, 0, 0),
    ortho: false,      // true → orthographic (isometric) camera; `size` then replaces `fov`
    size: 24,          // ortho: world units visible top-to-bottom on a landscape screen
    minWidth: 0,       // ortho: on narrow screens widen the view until at least this many world units fit across
    fov: 40,           // vertical FOV in degrees as composed for a landscape frame
    minHFov: 38,       // on portrait screens the vertical FOV widens until this much horizontal view is kept
    roll: 0,           // radians
    parallax: 0.35,    // world units the camera slides with the pointer
    exposure: 1.0,
  };
  // Where the subject sits in the frame (NDC offset of the look target). Set by the journey from the DOM layout.
  const shift = { x: 0, y: 0, tx: 0, ty: 0 };
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };

  const _right = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _dir = new THREE.Vector3();
  const _pos = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _m = new THREE.Matrix4();

  let current = null;       // active chapter instance
  let overlay = null;       // { scene, camera, update }
  let frames = 0;
  let slowFrames = 0;
  let emaMs = 16;

  function resize(w, h) {
    size.w = Math.max(1, Math.round(w));
    size.h = Math.max(1, Math.round(h));
    size.aspect = size.w / size.h;
    renderer.setPixelRatio(size.dpr);
    renderer.setSize(size.w, size.h, false);
    composer.setPixelRatio(size.dpr);
    composer.setSize(size.w, size.h);
    finalPass.uniforms.uAspect.value = size.aspect;
    finalPass.uniforms.uRes.value.set(size.w * size.dpr, size.h * size.dpr);
    perspCamera.aspect = size.aspect;
    if (overlay && overlay.resize) overlay.resize(size);
  }

  function setChapter(instance) {
    current = instance;
    renderPass.scene = instance ? instance.scene : emptyScene;
    const b = (instance && instance.bloom) || {};
    bloomPass.strength = b.strength ?? 0.6;
    bloomPass.radius = b.radius ?? 0.7;
    bloomPass.threshold = b.threshold ?? 0.8;
    const look = (instance && instance.look) || {};
    finalPass.uniforms.uVignette.value = look.vignette ?? 0.4;
    finalPass.uniforms.uGrain.value = look.grain ?? 0.04;
    renderer.toneMapping = look.toneMapping ?? THREE.ACESFilmicToneMapping;
  }

  /** flat = 1 → at full veil the whole frame is exactly colA (used to dissolve into a page section's CSS ground) */
  function setVeil(amount, dir, colA, colB, flat = 0) {
    const u = finalPass.uniforms;
    u.uVeilFlat.value = flat;
    u.uVeil.value = clamp(amount);
    u.uVeilDir.value = dir;
    // raw sRGB (no linear conversion): the veil is mixed in display space and must match CSS colours exactly
    if (colA) u.uVeilA.value.setStyle(colA, THREE.LinearSRGBColorSpace);
    if (colB) u.uVeilB.value.setStyle(colB, THREE.LinearSRGBColorSpace);
  }

  function applyRig(dt) {
    // smooth pointer + subject shift
    pointer.x = damp(pointer.x, pointer.tx, 3.2, dt);
    pointer.y = damp(pointer.y, pointer.ty, 3.2, dt);
    shift.x = damp(shift.x, shift.tx, 4, dt);
    shift.y = damp(shift.y, shift.ty, 4, dt);

    _dir.subVectors(rig.target, rig.pos).normalize();
    _right.crossVectors(_dir, THREE.Object3D.DEFAULT_UP).normalize();
    if (_right.lengthSq() < 1e-6) _right.set(1, 0, 0);
    _up.crossVectors(_right, _dir).normalize();

    camera = rig.ortho ? orthoCamera : perspCamera;
    renderPass.camera = camera;
    _pos.copy(rig.pos)
      .addScaledVector(_right, pointer.x * rig.parallax)
      .addScaledVector(_up, pointer.y * rig.parallax * 0.6);

    if (rig.ortho) {
      // isometric: a parallel projection. `size` world units fit top-to-bottom; narrow screens widen to keep `minWidth` across.
      let halfH = rig.size / 2;
      if (rig.minWidth > 0 && halfH * 2 * size.aspect < rig.minWidth) halfH = rig.minWidth / size.aspect / 2;
      const halfW = halfH * size.aspect;
      // the subject shift is a simple slide of the camera in its own plane
      _pos.addScaledVector(_right, -shift.x * halfW).addScaledVector(_up, -shift.y * halfH);
      camera.position.copy(_pos);
      camera.up.set(0, 1, 0);
      camera.quaternion.setFromRotationMatrix(_m.lookAt(rig.pos, rig.target, camera.up));
      if (rig.roll) { _q.setFromAxisAngle(_dir, rig.roll); camera.quaternion.premultiply(_q); }
      camera.left = -halfW; camera.right = halfW; camera.top = halfH; camera.bottom = -halfH;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      stage.orthoHalf = halfH;
    } else {
      camera.position.copy(_pos);
      camera.up.set(0, 1, 0);
      camera.lookAt(rig.target);
      if (rig.roll) { _q.setFromAxisAngle(_dir, rig.roll); camera.quaternion.premultiply(_q); }
      camera.fov = fitFov(rig.fov, size.aspect, rig.minHFov);
      camera.updateProjectionMatrix();
      // off-centre the projection so the look target lands at NDC (shift.x, shift.y)
      camera.projectionMatrix.elements[8] = -shift.x;
      camera.projectionMatrix.elements[9] = -shift.y;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      camera.updateMatrixWorld();
    }
    renderer.toneMappingExposure = rig.exposure;
  }

  function adapt(ms) {
    if (quality.locked) return;
    emaMs = emaMs * 0.9 + ms * 0.1;
    frames++;
    if (frames < 45) return; // ignore warm-up (shader compiles, first uploads)
    if (emaMs > 25) slowFrames++; else slowFrames = Math.max(0, slowFrames - 2);
    if (slowFrames > 50) {
      slowFrames = 0;
      if (size.dpr > quality.minDpr + 0.01) {
        size.dpr = Math.max(quality.minDpr, size.dpr - 0.25);
        resize(size.w, size.h);
      } else if (bloomPass.enabled && emaMs > 34) {
        bloomPass.enabled = false; // weak GPU: drop the bloom…
      } else if (!quality.lowPower && emaMs > 40) {
        quality.lowPower = true;   // …and then let the scene shed its own extras (shadows)
      }
    }
  }

  /** Render one frame. `frame` is passed straight to the active chapter. */
  const stats = { calls: 0, triangles: 0, points: 0 };
  function render(frame, ms = 16) {
    renderer.info.reset();
    finalPass.uniforms.uTime.value = frame.time;
    frame.camera = camera;
    if (current && !current.__broken) {
      try { current.update(frame); }
      catch (e) { current.__broken = true; console.error('[chapter] update failed', e); }
    }
    applyRig(frame.dt);
    finalPass.uniforms.uCenter.value.set(0.5 + shift.x * 0.5, 0.5 + shift.y * 0.5);
    composer.render(frame.dt);
    if (overlay) {
      overlay.update(frame);
      const auto = renderer.autoClear;
      renderer.autoClear = false;
      renderer.setRenderTarget(null);
      renderer.clearDepth();
      renderer.render(overlay.scene, overlay.camera);
      renderer.autoClear = auto;
    }
    stats.calls = renderer.info.render.calls; stats.triangles = renderer.info.render.triangles; stats.points = renderer.info.render.points;
    adapt(ms);
  }

  // ---------- shader warm-up ----------
  // A program is keyed by where it draws: into a render target (linear, no tone mapping) or to the screen (sRGB and the
  // chapter's tone mapping). So everything is compiled with the same kind of target bound as when it is really drawn;
  // otherwise the renderer would build a second, unused set. Nothing here waits for the GPU: see ready().
  const compileTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const quadScene = new THREE.Scene();
  const quad = new THREE.Mesh(new THREE.BufferGeometry(), null); // same attributes as the passes' full-screen triangle
  quad.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
  quad.geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2));
  quad.frustumCulled = false;
  quadScene.add(quad);
  function compileQuads(materials, target) {
    renderer.setRenderTarget(target);
    for (const m of materials) { if (!m) continue; quad.material = m; renderer.compile(quadScene, camera); }
    quad.material = null;
  }

  /** The bloom chain does not depend on the chapter: it can compile while the first chapter is still being built. */
  function warmPasses() {
    try {
      const b = bloomPass;
      compileQuads([b.materialHighPassFilter, ...(b.separableBlurMaterials || []), b.compositeMaterial, b.blendMaterial], compileTarget);
    } catch (e) { /* non-fatal: they compile on first use */ }
    renderer.setRenderTarget(null);
  }

  /** Start compiling everything a chapter's first frame draws (its scene, the grade, the overlay). */
  function warm(instance) {
    const tone = renderer.toneMapping;
    try {
      renderer.toneMapping = ((instance && instance.look) || {}).toneMapping ?? THREE.ACESFilmicToneMapping;
      // three r187 turns the retired soft shadow type into PCF on its first shadow pass; programs are keyed by the type
      if (renderer.shadowMap.type === THREE.PCFSoftShadowMap) renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.setRenderTarget(compileTarget);
      renderer.compile(instance.scene, camera);
      // the output pass picks its variant from the renderer's settings inside render(): run that step against a
      // stand-in that draws nothing, then compile what it chose
      const none = () => {};
      outputPass.render({ outputColorSpace: renderer.outputColorSpace, toneMapping: renderer.toneMapping, toneMappingExposure: renderer.toneMappingExposure, autoClearColor: true, autoClearDepth: true, autoClearStencil: true, setRenderTarget: none, clear: none, render: none }, compileTarget, compileTarget);
      compileQuads([outputPass.material], compileTarget);
      compileQuads([finalPass.material], null);
      if (overlay) renderer.compile(overlay.scene, overlay.camera);
    } catch (e) { /* non-fatal: whatever is missing compiles on first use */ }
    renderer.toneMapping = tone;
    renderer.setRenderTarget(null);
  }

  /**
   * Resolves when every program requested so far can be used without stalling. Where the browser can report this
   * (KHR_parallel_shader_compile) the page stays responsive while the GPU works; elsewhere it resolves at once and the
   * first frame waits for the compiler, as it always did.
   */
  function ready(timeout = 6000) {
    const programs = renderer.info.programs || [];
    const gl = renderer.getContext();
    const t0 = performance.now();
    return new Promise((resolve) => {
      const check = () => {
        let pending = false;
        try { for (let i = 0; i < programs.length; i++) { if (!programs[i].isReady()) { pending = true; break; } } } catch (e) { pending = false; }
        if (!pending || gl.isContextLost() || performance.now() - t0 > timeout) resolve();
        else setTimeout(check, 12);
      };
      check();
    });
  }

  /**
   * Resolves when the GPU has finished everything drawn so far, or after `timeout` ms. Linking a program is not the end
   * of its cost on many drivers (the first draw builds the real pipeline), so "the frame was submitted" is not yet
   * "the frame is there". The page stays responsive while this waits.
   */
  function drawn(timeout = 1500) {
    const gl = renderer.getContext();
    return new Promise((resolve) => {
      let sync = null;
      try { sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush(); } catch (e) { /* resolve below */ }
      if (!sync) { resolve(); return; }
      const t0 = performance.now();
      const check = () => {
        let state = gl.WAIT_FAILED;
        try { state = gl.clientWaitSync(sync, 0, 0); } catch (e) { /* treated as failed */ }
        if (state === gl.TIMEOUT_EXPIRED && !gl.isContextLost() && performance.now() - t0 < timeout) { gl.flush(); setTimeout(check, 16); return; }
        try { gl.deleteSync(sync); } catch (e) { /* context gone */ }
        resolve();
      };
      setTimeout(check, 0);
    });
  }

  const stage = {
    renderer, get camera() { return camera; }, perspCamera, orthoCamera, composer, bloomPass, finalPass, rig, shift, pointer, size, stats,
    orthoHalf: 12,
    resize, setChapter, setVeil, render, warm, warmPasses, ready, drawn,
    setOverlay(o) { overlay = o; if (o && o.resize) o.resize(size); },
    get current() { return current; },
    dispose() { composer.dispose(); target.dispose(); compileTarget.dispose(); quad.geometry.dispose(); renderer.dispose(); },
  };
  return stage;
}
