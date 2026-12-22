'use strict';
// Drawing kit for the isometric glass shelf in /studio/assets.
//
// World axes: x runs down-right, y runs down-left, z runs up. Units are pixels.
// Every solid is a prism (a rounded outline pushed up by h) and comes back as one
// HTML layer: a clipped element that really blurs what is behind it, with an SVG
// on top for the light. Layers are positioned boxes, so a piece animates them
// with transform alone. Light comes from the back left in every scene.
//
//   const { Scene } = require('./studio-iso.cjs');
//   const s = new Scene({ id: 'glass-stack', w: 360, h: 300, ox: 180, oy: 190 });
//   s.shadow({ x: -80, y: -80, w: 160, d: 160, r: 30 });
//   s.solid('core', { x: -30, y: -30, z: 0, w: 60, d: 60, h: 34, r: 12, color: 'var(--c2)' });
//   s.glass('lid', { x: -80, y: -80, z: 60, w: 160, d: 160, h: 14, r: 30, color: 'var(--c1)' });
//   s.solid('can', { x: 0, y: 0, w: 40, d: 40, h: 30, r: 20 });   r of half the width makes a cylinder
//   s.flat(z, svg), s.wallLeft(x, y, z, svg), s.wallRight(x, y, z, svg)  ->  art lying on a plane, pass as `on`
//   s.html()  ->  layers, back to front in the order you called them
//   s.css()   ->  the positioned boxes and clip paths they need
const C = Math.cos(Math.PI / 6), S = 0.5, K = 0.265216; // K: handle length for a 45 degree arc
const f = n => String(Math.round(n * 10) / 10);
const g = n => String(Math.round(n * 1000) / 1000);

class Scene {
  constructor({ id, w, h, ox, oy, blur = 7 }) { Object.assign(this, { id, w, h, ox, oy, blur, layers: [], rules: [], n: 0, shared: new Map() }); }
  /** One gradient per look, reused by every layer that needs it, so the copied code stays short. */
  def(x1, y1, x2, y2, stops) {
    const body = `x1="${g(x1)}" y1="${g(y1)}" x2="${g(x2)}" y2="${g(y2)}">` + stops.map(([o, c, a]) => `<stop offset="${g(o)}" stop-color="${c}"${a === undefined ? '' : ` stop-opacity="${a}"`}/>`).join('');
    const known = this.shared.get(body); if (known) return { id: known, def: '' };
    const id = this.gid(); this.shared.set(body, id);
    return { id, def: `<linearGradient id="${id}" ${body}</linearGradient>` };
  }
  p(x, y, z = 0) { return [this.ox + (x - y) * C, this.oy + (x + y) * S - z]; }

  /** A rounded rectangle on the floor plan as cubic segments, clockwise on screen from the back corner. */
  outline({ x, y, w, d, r = 0 }) {
    r = Math.max(0.01, Math.min(r, w / 2, d / 2));
    const corners = [[x + r, y + r, 180], [x + w - r, y + r, 270], [x + w - r, y + d - r, 0], [x + r, y + d - r, 90]];
    const seg = [];
    for (const [cx, cy, a0] of corners) for (const half of [0, 1]) {
      const a = (a0 + half * 45) * Math.PI / 180, b = a + Math.PI / 4, at = t => [cx + r * Math.cos(t), cy + r * Math.sin(t)];
      const A = at(a), B = at(b), k = r * K;
      seg.push([A, [A[0] - k * Math.sin(a), A[1] + k * Math.cos(a)], [B[0] + k * Math.sin(b), B[1] - k * Math.cos(b)], B]);
    }
    return seg; // 8 arcs; straight sides join the end of one corner to the start of the next
  }
  /** Any floor outline: list of [x,y] points (straight edges) or arcs from outline(). */
  draw(seg, z, from = 0, to = seg.length, move = true) {
    let d = '';
    for (let i = from; i < to; i++) {
      const [A, h1, h2, B] = seg[((i % seg.length) + seg.length) % seg.length].map(q => this.p(q[0], q[1], z));
      d += `${i === from && move ? 'M' : 'L'}${f(A[0])} ${f(A[1])}C${f(h1[0])} ${f(h1[1])} ${f(h2[0])} ${f(h2[1])} ${f(B[0])} ${f(B[1])}`;
    }
    return d;
  }
  back(seg, z, from, to) { // the same run, drawn the other way
    let d = '';
    for (let i = to - 1; i >= from; i--) {
      const [A, h1, h2, B] = seg[i % seg.length].map(q => this.p(q[0], q[1], z));
      d += `L${f(B[0])} ${f(B[1])}C${f(h2[0])} ${f(h2[1])} ${f(h1[0])} ${f(h1[1])} ${f(A[0])} ${f(A[1])}`;
    }
    return d;
  }
  /** Paths for one prism: lid, wall (the two visible sides), hull (both together). */
  prism(o) {
    const seg = this.outline(o), z = o.z || 0, h = o.h || 0;
    // Screen left is the 45 degree point of the front-left corner (arc 7 start), screen right that of the right corner (arc 3 start).
    const lid = this.draw(seg, z + h) + 'Z';
    const wall = this.draw(seg, z + h, 3, 7) + this.back(seg, z, 3, 7) + 'Z';
    const hull = this.draw(seg, z + h, 7, 11) + this.draw(seg, z, 3, 7, false) + 'Z';
    const base = this.draw(seg, z) + 'Z', front = this.draw(seg, z, 3, 7), lip = this.draw(seg, z + h, 3, 7);
    const pts = seg.flat().flatMap(q => [this.p(q[0], q[1], z), this.p(q[0], q[1], z + h)]);
    const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]);
    const nose = this.p(o.x + o.w - (o.r || 0) * .293, o.y + o.d - (o.r || 0) * .293, z + h);
    return { lid, wall, hull, base, front, lip, nose, h, box: [Math.min(...xs) - 1.5, Math.min(...ys) - 1.5, Math.max(...xs) + 1.5, Math.max(...ys) + 1.5] };
  }
  /** Move every coordinate of an absolute path. */
  shift(d, dx, dy) { let i = 0; return d.replace(/-?\d+(?:\.\d+)?/g, n => f(Number(n) - (i++ % 2 ? dy : dx))); }

  layer(name, box, inner, clip, extra = '') {
    const [x0, y0, x1, y1] = [Math.floor(box[0]), Math.floor(box[1]), Math.ceil(box[2]), Math.ceil(box[3])], w = x1 - x0, h = y1 - y0, cls = `${this.id}-${name}`;
    this.rules.push(`.${cls} { left: ${x0}px; top: ${y0}px; width: ${w}px; height: ${h}px; }`);
    // A mask, not clip-path: Chromium drops the backdrop blur when clip-path meets a rounded, clipped card.
    if (clip) this.rules.push(`.${cls} i { --m: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}'%3E%3Cpath d='${this.shift(clip, x0, y0)}'/%3E%3C/svg%3E"); }`);
    this.layers.push(`<div class="${this.id}-layer ${cls}">${clip ? '<i></i>' : ''}<svg viewBox="${x0} ${y0} ${w} ${h}" aria-hidden="true">${inner}</svg>${extra}</div>`);
    return this;
  }
  gid() { return `${this.id}-g${++this.n}`; }

  /** Frosted glass. `on` is SVG drawn over the lid: wrap floor-plan art in flat(). `tint` 0 to 1 sets how colored it is. */
  glass(name, o) {
    const p = this.prism(o), c = o.color || 'var(--c1)', t = o.tint ?? .22, k = this.gid();
    const [x0, , x1] = p.box, nose = (p.nose[0] - x0) / (x1 - x0), near = Math.round(nose * 50) / 50;
    const mix = (n, to = '#fff') => `color-mix(in oklab, ${c} ${n}%, ${to})`;
    const lid = this.def(.12, 0, .82, 1, [[0, '#fff', .7], [.45, mix(22), .28], [1, mix(70), t]]);
    const wall = this.def(0, 0, 1, 0, [[0, mix(46), .6], [Math.max(.02, near - .1), mix(58), .66], [near, '#fff', .95], [Math.min(.98, near + .08), mix(92), .6], [1, mix(84, '#000'), .55]]);
    const rim = this.def(0, 0, 1, .7, [[0, '#fff'], [.5, '#fff', .4], [1, '#fff', .95]]);
    const edge = this.def(0, 0, 1, 0, [[0, c, .15], [near, mix(78, '#000'), .5], [1, c, .2]]);
    const inner = `<defs>${lid.def}${wall.def}${rim.def}${edge.def}${o.sheen === false ? '' : `<clipPath id="${k}"><path d="${p.lid}"/></clipPath>`}</defs>` +
      (o.inside ? this.ribs(o) : '') +
      `<path d="${p.wall}" fill="url(#${wall.id})"/><path d="${p.lid}" fill="url(#${lid.id})"/>` +
      (o.sheen === false ? '' : `<g clip-path="url(#${k})"><path class="${this.id}-sheen" d="${this.band(p.box)}" fill="#fff" fill-opacity=".2"/></g>`) +
      `<g fill="none"><path d="${p.front}" stroke="url(#${edge.id})"/><path d="${p.lip}" stroke="#fff" stroke-opacity=".8"/><path d="${p.lid}" stroke="url(#${rim.id})" stroke-width="1.3"/></g>` + (o.on || '');
    return this.layer(name, p.box, inner, p.hull);
  }
  /** The far edges of a hollow glass box, seen through its walls. Use with `inside: true` on tall boxes. */
  ribs(o) {
    const seg = this.outline(o), z = o.z || 0, r = (o.r || 0) * .293, [ax, ay] = this.p(o.x + r, o.y + r, z), [bx, by] = this.p(o.x + r, o.y + r, z + o.h);
    return `<g fill="none" stroke="#fff" stroke-opacity=".5"><path d="${this.draw(seg, z, 7, 11)}"/><path d="M${f(ax)} ${f(ay)}L${f(bx)} ${f(by)}"/></g>`;
  }
  band([x0, y0, x1, y1]) { const w = x1 - x0, m = x0 + w * .3; return `M${f(m)} ${f(y0)}L${f(m + w * .2)} ${f(y0)}L${f(m + w * .02)} ${f(y1)}L${f(m - w * .18)} ${f(y1)}Z`; }

  /** A solid, satin block for the glass to blur. */
  solid(name, o) {
    const p = this.prism(o), c = o.color || 'var(--c2)', mix = (n, to = '#fff') => `color-mix(in oklab, ${c} ${n}%, ${to})`;
    const [x0, , x1] = p.box, near = Math.round((p.nose[0] - x0) / (x1 - x0) * 50) / 50;
    const lid = this.def(.1, 0, .85, 1, [[0, mix(56)], [1, mix(86)]]);
    const wall = this.def(0, 0, 1, 0, [[0, mix(94, '#000')], [Math.max(.02, near - .08), c], [near, mix(80)], [Math.min(.98, near + .1), mix(82, '#000')], [1, mix(66, '#000')]]);
    const inner = (lid.def || wall.def ? `<defs>${lid.def}${wall.def}</defs>` : '') +
      `<path d="${p.hull}" fill="url(#${wall.id})"/><path d="${p.lid}" fill="url(#${lid.id})" stroke="#fff" stroke-opacity=".5" stroke-width=".9"/>` + (o.on || '');
    return this.layer(name, p.box, inner, null);
  }
  /** Soft contact shadow, tinted by the glass above it. Static blur, so it is painted once. */
  shadow(o = {}) {
    const name = o.name || 'shadow', spread = o.spread ?? 12, seg = this.outline({ ...o, r: o.r ?? 20 }), d = this.draw(seg, o.z || 0) + 'Z';
    const pts = seg.flat().map(q => this.p(q[0], q[1], o.z || 0)), xs = pts.map(q => q[0]), ys = pts.map(q => q[1]), pad = spread * 3, id = this.gid();
    return this.layer(name, [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad],
      `<defs><filter id="${id}" x="-30%" y="-40%" width="160%" height="180%"><feGaussianBlur stdDeviation="${spread}"/></filter></defs><path d="${d}" fill="${o.color || 'color-mix(in oklab, var(--c1) 60%, #000)'}" fill-opacity="${o.opacity ?? .34}" filter="url(#${id})"/>`, null);
  }
  /** Flat marks on a plane. `inner` is SVG in floor units (x right-down, y left-down), at height z. */
  flat(z, inner) { const o = this.p(0, 0, z); return `<g transform="matrix(.866 .5 -.866 .5 ${f(o[0])} ${f(o[1])})">${inner}</g>`; }
  /** Art standing on a wall that faces left-front (constant y) or right-front (constant x). Inner units: right, down. */
  wallLeft(x, y, z, inner) { const o = this.p(x, y, z); return `<g transform="matrix(.866 .5 0 1 ${f(o[0])} ${f(o[1])})">${inner}</g>`; }
  wallRight(x, y, z, inner) { const o = this.p(x, y, z); return `<g transform="matrix(.866 -.5 0 1 ${f(o[0])} ${f(o[1])})">${inner}</g>`; }
  /** Free SVG as its own layer, in screen pixels. */
  art(name, box, inner) { return this.layer(name, box, inner, null); }

  html() { return `<div class="${this.id}" aria-hidden="true">\n  ${this.layers.join('\n  ')}\n</div>`; }
  css() {
    const id = this.id;
    return `.${id}-layer { position: absolute; }\n.${id}-layer svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }\n` +
      `.${id}-layer i { position: absolute; inset: 0; -webkit-backdrop-filter: blur(var(--frost)) saturate(1.6); backdrop-filter: blur(var(--frost)) saturate(1.6); -webkit-mask: var(--m) 0 0 / 100% 100% no-repeat; mask: var(--m) 0 0 / 100% 100% no-repeat; }\n` + this.rules.join('\n');
  }
}
module.exports = { Scene };
