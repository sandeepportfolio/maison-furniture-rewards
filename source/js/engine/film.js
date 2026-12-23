// The film ties stage + overlay + chapters together. Used by the real page (main.js) and the dev harness.
import * as THREE from '../lib/three.js';
import { makeEnvironment } from '../lib/kit.js';
import { createStage } from './stage.js';
import { createOverlay } from './overlay.js';

// how long each step of the first build took: performance.getEntriesByType('measure'), names 'st-…'
const timed = (name, fn) => {
  const t0 = performance.now();
  try { return fn(); } finally { try { performance.measure('st-' + name, { start: t0, end: performance.now() }); } catch (e) {} }
};

/**
 * modules: chapter modules in running order (see js/chapters/README.md for the contract).
 */
export function createFilm({ canvas, quality, modules }) {
  const stage = timed('stage', () => createStage({ canvas, quality }));
  const env = timed('env', () => makeEnvironment(stage.renderer));
  const overlay = createOverlay({ quality });
  stage.setOverlay(overlay);
  stage.warmPasses(); // the GPU compiles the bloom chain while the first chapter is being built below
  const ctx = { THREE, renderer: stage.renderer, quality, env, size: stage.size };

  const instances = new Array(modules.length).fill(null);
  const warmed = new WeakSet(); // scenes whose programs have been requested (the six stops share one world)
  let active = -1;
  let overlayOn = true;

  function ensure(i) {
    if (i < 0 || i >= modules.length) return null;
    if (!instances[i]) {
      let inst;
      try {
        inst = timed('create-' + modules[i].id, () => modules[i].create(ctx));
        if (inst.scene.environment === null) inst.scene.environment = env;
      } catch (e) {
        console.error('[film] chapter failed to build:', modules[i].id, e);
        inst = brokenChapter();
      }
      instances[i] = inst;
      if (!warmed.has(inst.scene)) { warmed.add(inst.scene); timed('warm-' + modules[i].id, () => stage.warm(inst)); }
    }
    return instances[i];
  }

  /**
   * Build chapter i and ask the GPU for its shaders. The promise resolves when a frame can be drawn without
   * waiting for the compiler (at once in browsers that cannot say: the first frame then waits, as before).
   */
  function prepare(i = 0) {
    ensure(i);
    return stage.ready();
  }

  const frame = {
    time: 0, dt: 0.016, progress: 0, hold: 0,
    pointer: stage.pointer, rig: stage.rig, camera: stage.camera, stage,
    aspect: 1, portrait: false, width: 1, height: 1, heightPx: 1,
    scrollVelocity: 0, scrollUnits: 0, reduced: quality.reduced, quality,
  };

  /** sample: a journey sample { index, progress, hold, veil, veilDir, units } */
  function render(sample, time, dt, ms = 16, scrollVelocity = 0) {
    if (sample.index !== active) {
      active = sample.index;
      const inst = ensure(active);
      stage.setChapter(inst);
      overlay.configure(modules[active].overlay || {});
      if (frame.time === 0) overlay.snap();
    }
    // light of the chapter we are travelling toward floods the frame
    const veilOwner = sample.veilDir === 1 ? modules[active] : modules[Math.min(modules.length - 1, active + 1)];
    const vc = (veilOwner && veilOwner.veil) || ['#fff3d6', '#3a0a16'];
    // a chapter that borders a page section dissolves into that section's exact ground colour
    const ground = sample.veilDir === 1 ? sample.groundBefore : sample.groundAfter;
    if (ground) stage.setVeil(sample.veil, sample.veilDir, ground, vc[0], 1);
    else if (modules[active].continuous && !quality.reduced) stage.setVeil(0, 0);   // (reduced motion keeps a soft colour cut instead of travelling)
    else stage.setVeil(sample.veil, sample.veilDir, vc[0], vc[1], 0);

    frame.time = time;
    frame.dt = dt;
    frame.index = sample.index;
    frame.s = sample.s ?? sample.index + sample.progress;   // continuous journey coordinate (chapter index + progress)
    frame.progress = sample.progress;
    frame.hold = sample.hold;
    frame.aspect = stage.size.aspect;
    frame.portrait = stage.size.aspect < 0.85;
    frame.width = stage.size.w;
    frame.height = stage.size.h;
    frame.heightPx = stage.size.h * stage.size.dpr;
    frame.scrollVelocity = scrollVelocity;
    frame.scrollUnits = sample.units || 0;
    stage.render(frame, ms);
  }

  /** Build the remaining chapters one at a time while the main thread is idle. */
  function prebuild(onDone) {
    let i = 0;
    const idle = window.requestIdleCallback ? (fn) => window.requestIdleCallback(fn, { timeout: 1200 }) : (fn) => setTimeout(fn, 250);
    const step = () => {
      while (i < modules.length && instances[i]) i++;
      if (i >= modules.length) { if (onDone) onDone(); return; }
      ensure(i);
      idle(step);
    };
    idle(step);
  }

  function brokenChapter() {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#14060c');
    return { scene, update() {}, dispose() {} };
  }

  /** Where should the subject sit in frame? x/y in NDC (-1..1). */
  function setSubject(x, y, immediate = false) {
    stage.shift.tx = x; stage.shift.ty = y;
    if (immediate) { stage.shift.x = x; stage.shift.y = y; }
  }

  return {
    stage, overlay, ctx, modules, render, ensure, prepare, prebuild, setSubject,
    setOverlayEnabled(on) { overlayOn = on; stage.setOverlay(on ? overlay : null); },
    get overlayEnabled() { return overlayOn; },
    resize(w, h) { stage.resize(w, h); },
    dispose() { instances.forEach((i) => i && i.dispose && i.dispose()); stage.dispose(); },
  };
}
