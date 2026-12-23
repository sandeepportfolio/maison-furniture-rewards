// Device capability tiers. Everything that costs GPU time scales from here.
//   tier 0 — low-end phones      tier 1 — typical phones / tablets      tier 2 — laptops / desktops
import { prefersReducedMotion } from '../lib/util.js';

export function detectQuality(params = new URLSearchParams(location.search)) {
  const coarse = matchMedia('(pointer: coarse)').matches;
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 4;
  const shortSide = Math.min(window.screen.width, window.screen.height);

  let tier = 2;
  if (coarse || shortSide < 820) tier = 1;
  if ((coarse || shortSide < 820) && (cores <= 4 || mem <= 2)) tier = 0;
  if (!coarse && (cores <= 2 || mem <= 2)) tier = 1;

  const forced = params.get('q');
  if (forced !== null && forced !== '') tier = Math.max(0, Math.min(2, Number(forced) || 0));

  const q = {
    tier,
    coarse,
    reduced: prefersReducedMotion() || params.has('reduce'),
    /** hard ceiling on device pixel ratio for the WebGL canvas */
    maxDpr: [1.25, 1.75, 2][tier],
    minDpr: [0.8, 1, 1][tier],
    msaa: [0, 2, 4][tier],
    bloom: true,
    /** multiplier for particle / instance counts */
    density: [0.38, 0.62, 1][tier],
    /** scale a "desktop" count down for this device; never below `min` */
    count(n, min = 1) { return Math.max(min, Math.round(n * q.density)); },
    /** pick a value per tier: pick(low, mid, high) */
    pick(low, mid, high) { return [low, mid, high][tier]; },
    /** set by dev tooling: freezes adaptive resolution so screenshots are stable */
    locked: params.has('shot') || params.has('lockq'),
    /** shader compile logs are read back (slow) only while developing; ?debug / ?debug=0 forces either way */
    debug: params.has('debug') ? params.get('debug') !== '0' : /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname),
  };
  const dprParam = Number(params.get('dpr'));
  if (dprParam > 0) { q.maxDpr = dprParam; q.minDpr = dprParam; q.locked = true; }
  return q;
}

/** Is WebGL2 really available? (three r163+ needs it.) */
export function hasWebGL2() {
  return !!openContext(document.createElement('canvas'));
}

/**
 * Open the WebGL2 context on the film's own canvas, with exactly the attributes three.js will ask for when the
 * stage is created (engine/stage.js), so the renderer is handed this same context. Doing it at boot answers
 * "is WebGL2 there?" without a throwaway context, and lets the browser bring up its GPU side while the 3D code
 * is still downloading. Returns null when WebGL2 is not available.
 */
export function openContext(canvas) {
  try {
    return canvas.getContext('webgl2', {
      alpha: true, depth: true, stencil: false, antialias: false, premultipliedAlpha: true,
      preserveDrawingBuffer: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: false,
    }) || null;
  } catch (e) {
    return null;
  }
}
