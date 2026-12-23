// Small math + helper toolkit shared by the engine and every chapter.

export const TAU = Math.PI * 2;
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => (b === a ? 0 : (v - a) / (b - a));
export const remap = (v, a, b, c, d) => lerp(c, d, clamp(invLerp(a, b, v)));
export const smoothstep = (a, b, v) => {
  const t = clamp(invLerp(a, b, v));
  return t * t * (3 - 2 * t);
};
export const smootherstep = (a, b, v) => {
  const t = clamp(invLerp(a, b, v));
  return t * t * t * (t * (t * 6 - 15) + 10);
};

/** Frame-rate independent exponential smoothing. lambda ≈ speed (higher = snappier). */
export const damp = (current, target, lambda, dt) => lerp(current, target, 1 - Math.exp(-lambda * dt));

export const ease = {
  inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inCubic: (t) => t * t * t,
  outQuart: (t) => 1 - Math.pow(1 - t, 4),
  outExpo: (t) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  inOutQuart: (t) => (t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2),
  outBack: (t) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2),
};

/**
 * Deterministic random number generator (mulberry32). Always use this instead of Math.random()
 * so that every visitor — and every screenshot — sees the same composition.
 */
export function rng(seed = 1) {
  let a = seed >>> 0 || 1;
  const next = () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (a2, b2) => a2 + (b2 - a2) * next();
  next.int = (a2, b2) => Math.floor(next.range(a2, b2 + 1));
  next.pick = (arr) => arr[Math.floor(next() * arr.length)];
  next.sign = () => (next() < 0.5 ? -1 : 1);
  /** gaussian-ish (sum of 3 uniforms), mean 0, roughly -1..1 */
  next.gauss = () => (next() + next() + next()) / 1.5 - 1;
  return next;
}

/**
 * Sample a keyframe track. keys = [[t, value], ...] sorted by t; values are numbers or arrays of numbers.
 * Optional easing applied per segment. Example: track([[0,[0,2,10]],[0.5,[0,1,6]],[1,[2,1,3]]], p, ease.inOutSine)
 */
export function track(keys, t, easing = ease.inOutSine) {
  if (t <= keys[0][0]) return keys[0][1];
  const last = keys[keys.length - 1];
  if (t >= last[0]) return last[1];
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, v0] = keys[i];
    const [t1, v1] = keys[i + 1];
    if (t >= t0 && t <= t1) {
      const k = easing(invLerp(t0, t1, t));
      if (typeof v0 === 'number') return lerp(v0, v1, k);
      return v0.map((v, j) => lerp(v, v1[j], k));
    }
  }
  return last[1];
}

/**
 * Smooth Catmull-Rom through keyframes (C1 continuous — use for camera paths so there are no
 * visible "corners" at keyframes). keys = [[t, [x,y,z]], ...]; t need not be uniform.
 */
export function spline(keys, t) {
  const n = keys.length;
  if (t <= keys[0][0]) return keys[0][1].slice();
  if (t >= keys[n - 1][0]) return keys[n - 1][1].slice();
  let i = 0;
  while (i < n - 2 && t > keys[i + 1][0]) i++;
  const p0 = keys[Math.max(0, i - 1)][1];
  const p1 = keys[i][1];
  const p2 = keys[i + 1][1];
  const p3 = keys[Math.min(n - 1, i + 2)][1];
  const u = invLerp(keys[i][0], keys[i + 1][0], t);
  const u2 = u * u, u3 = u2 * u;
  return p1.map((_, j) =>
    0.5 * ((2 * p1[j]) + (-p0[j] + p2[j]) * u + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * u2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * u3));
}

/** Vertical FOV (deg) that keeps at least `minHFov` degrees of horizontal view on narrow (portrait) screens. */
export function fitFov(baseVFov, aspect, minHFov = 38, maxVFov = 78) {
  const hFov = 2 * Math.atan(Math.tan((baseVFov * Math.PI) / 360) * aspect) * (180 / Math.PI);
  if (hFov >= minHFov) return baseVFov;
  const v = 2 * Math.atan(Math.tan((minHFov * Math.PI) / 360) / aspect) * (180 / Math.PI);
  return Math.min(maxVFov, v);
}

export const prefersReducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
