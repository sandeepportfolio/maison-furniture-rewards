// Canvas-generated textures (no image files anywhere on this site).
import * as THREE from './three.js';

const cache = new Map();

function canvasTexture(key, size, draw, opts = {}) {
  if (cache.has(key)) return cache.get(key);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = opts.data ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  cache.set(key, t);
  return t;
}

/** Soft round glow: white core falling off to transparent. Use with AdditiveBlending for lights, sparks, fireflies. */
export function glowTexture(size = 128) {
  return canvasTexture(`glow${size}`, size, (g, s) => {
    const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.18, 'rgba(255,255,255,0.72)');
    grd.addColorStop(0.45, 'rgba(255,255,255,0.2)');
    grd.addColorStop(0.75, 'rgba(255,255,255,0.045)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, s, s);
  });
}

/** Out-of-focus "bokeh" disc: flat disc with a slightly brighter rim, like a real lens highlight. */
export function bokehTexture(size = 128) {
  return canvasTexture(`bokeh${size}`, size, (g, s) => {
    const r = s / 2;
    const grd = g.createRadialGradient(r, r, 0, r, r, r);
    grd.addColorStop(0, 'rgba(255,255,255,0.55)');
    grd.addColorStop(0.72, 'rgba(255,255,255,0.62)');
    grd.addColorStop(0.86, 'rgba(255,255,255,0.95)');
    grd.addColorStop(0.93, 'rgba(255,255,255,0.35)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, s, s);
  });
}

/** Four-point star sparkle for glints on gold and water. */
export function sparkleTexture(size = 128) {
  return canvasTexture(`sparkle${size}`, size, (g, s) => {
    const r = s / 2;
    g.translate(r, r);
    const core = g.createRadialGradient(0, 0, 0, 0, 0, r * 0.5);
    core.addColorStop(0, 'rgba(255,255,255,1)');
    core.addColorStop(0.3, 'rgba(255,255,255,0.35)');
    core.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = core;
    g.fillRect(-r, -r, s, s);
    for (let i = 0; i < 2; i++) {
      g.rotate(Math.PI / 2);
      const ray = g.createLinearGradient(-r, 0, r, 0);
      ray.addColorStop(0, 'rgba(255,255,255,0)');
      ray.addColorStop(0.5, 'rgba(255,255,255,0.95)');
      ray.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = ray;
      g.beginPath();
      g.moveTo(-r, 0); g.quadraticCurveTo(0, -r * 0.045, r, 0); g.quadraticCurveTo(0, r * 0.045, -r, 0);
      g.fill();
    }
  });
}

/**
 * Vertical gradient texture for sky domes / backdrops.
 * stops: [[0,'#hex'],[0.5,'#hex'],[1,'#hex']] where 0 = bottom, 1 = top.
 */
export function gradientTexture(stops, key = JSON.stringify(stops)) {
  if (cache.has(key)) return cache.get(key);
  const c = document.createElement('canvas');
  c.width = 4; c.height = 512;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 512, 0, 0);
  for (const [t, col] of stops) grd.addColorStop(t, col);
  g.fillStyle = grd;
  g.fillRect(0, 0, 4, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  cache.set(key, t);
  return t;
}
