/* ── The Regent mark as a solid thing, in a small WebGL2 canvas ─────────────────────────────────────────────
 * Nothing is modelled. The outline of the R is turned once into a distance field (how far every point is from
 * the edge), and each pixel then walks a ray up to the surface of that outline pushed out into depth with
 * rounded edges. So the edge stays smooth at any size and from any side, the face carries the mark's own
 * colours, and seen from above the solid is a bar of those colours: the line the page begins with.
 * The flat SVG mark lies under the canvas in the same box. It is what shows first, without WebGL, with
 * reduced motion and after a lost context. */
const MARK_W = 77.36, MARK_H = 100, MARK_PAD = .16;
const MARK_RAMP = [[35, 33, 253], [96, 40, 238], [162, 37, 197], [247, 53, 131], [255, 97, 94], [254, 160, 46]];

const MARK_VERT = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }`;

const MARK_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uField;   // distance to the outline in mark heights, negative inside
uniform sampler2D uPaint;   // the mark's own colours, spread a little past its edge
uniform vec2 uRes;          // canvas, backing px
uniform vec3 uBox;          // centre x, centre y (from the top), height of the mark, backing px
uniform mat3 uTurn;         // the solid's turn
uniform vec2 uSpan;         // size of the field in mark heights
uniform float uAspect;      // width of the mark over its height
uniform float uEye;         // distance of the eye in mark heights
uniform float uDepth;       // thickness in mark heights
uniform float uRound;       // radius of the edge
uniform float uSweep;       // -1..2, a band of light that crosses the face once
uniform float uFloor;       // strength of the reflection under it
out vec4 o;

float field(vec2 p) {
  vec2 uv = p / uSpan + .5;
  float d = texture(uField, clamp(uv, 0., 1.)).r;
  vec2 past = max(abs(p) - uSpan * .5, 0.);
  return d + length(past);
}
float solid(vec3 p) {
  vec2 w = vec2(field(p.xy) + uRound, abs(p.z) - uDepth * .5 + uRound);
  return min(max(w.x, w.y), 0.) + length(max(w, 0.)) - uRound;
}
vec3 normalAt(vec3 p) {
  const vec2 e = vec2(.0035, -.0035);
  return normalize(e.xyy * solid(p + e.xyy) + e.yyx * solid(p + e.yyx) + e.yxy * solid(p + e.yxy) + e.xxx * solid(p + e.xxx));
}
// A studio: one long soft light above, one to the left, a thin edge light from behind on the right.
vec3 studio(vec3 r) {
  float top = smoothstep(.25, .95, r.y) * smoothstep(-.9, .2, r.z + .35);
  float left = smoothstep(.55, .98, -r.x * .8 + r.y * .25) * .7;
  float rim = smoothstep(.72, .99, r.x * .85 - r.z * .4) * .55;
  float ground = smoothstep(-.2, -.95, r.y) * .12;
  return vec3(1., .985, .97) * top + vec3(.96, .97, 1.) * left + vec3(1.) * rim + vec3(.5, .45, .6) * ground;
}
vec4 march(vec3 ro, vec3 rd, out float nearest) {
  // The solid fits inside a ball; rays that never come near it stop at once.
  nearest = 1e3;
  float b = dot(ro, rd), c = dot(ro, ro) - .58, h = b * b - c;
  if (h < 0.) return vec4(0.);
  float t = max(-b - sqrt(h), 0.), far = -b + sqrt(h);
  for (int i = 0; i < 44; i++) {
    vec3 p = ro + rd * t;
    float d = solid(p);
    nearest = min(nearest, d);
    if (d < .0012) return vec4(p, 1.);
    t += d * .92;
    if (t > far) break;
  }
  return vec4(ro + rd * t, 0.);
}
vec3 shade(vec3 p, vec3 rd, mat3 turn) {
  vec3 n = normalAt(p), nw = turn * n, vw = turn * rd;
  vec2 uv = vec2(p.x / uAspect + .5, .5 - p.y);
  vec3 paint = pow(texture(uPaint, clamp(uv, .004, .996)).rgb, vec3(2.2));
  float facing = clamp(dot(nw, -vw), 0., 1.);
  float fres = pow(1. - facing, 4.);
  vec3 r = reflect(vw, nw);
  float diff = clamp(dot(nw, normalize(vec3(-.45, .8, .6))) * .5 + .5, 0., 1.);
  // The side walls are a little deeper in colour than the face, as paint is on an edge.
  float side = 1. - smoothstep(.35, .8, abs(n.z));
  vec3 base = paint * mix(1., .78, side);
  vec3 lit = base * (.5 + diff * .62);
  vec3 gloss = studio(r) * (.05 + .5 * fres);
  // One band of light that crosses the face from left to right, once.
  float along = (p.x / uAspect + .5) * .8 + (.5 - p.y) * .35;
  float band = exp(-pow((along - uSweep) * 5.2, 2.)) * (1. - side) * .16;
  vec3 col = lit + gloss + base * band * 2.2 + vec3(band) * .5;
  return pow(col, vec3(1. / 2.2));
}
void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 s = (px - uBox.xy) / uBox.z; s.y = -s.y;                 // mark heights from the centre of the mark, y up
  vec3 ro = vec3(0., 0., uEye), rd = normalize(vec3(s, -uEye));
  mat3 back = transpose(uTurn);
  // The solid turns about its own middle, and at rest its face lies exactly where the flat mark is drawn.
  vec3 mid = vec3(0., 0., -uDepth * .5);
  float nearest;
  vec4 hit = march(back * (ro - mid), back * rd, nearest);
  float edge = 1.4 / uBox.z;                                     // about a pixel and a half, for a soft outline
  if (hit.w > .5 || nearest < edge) {
    vec3 col = shade(hit.xyz, back * rd, uTurn);
    float a = hit.w > .5 ? 1. : 1. - smoothstep(0., edge, nearest);
    o = vec4(col * a, a);
    return;
  }
  // The floor it stands over: a faint picture of it, upside down, that fades with distance.
  float floorY = -.575;
  if (uFloor > 0. && rd.y < -.0005) {
    float t = (floorY - ro.y) / rd.y;
    vec3 at = ro + rd * t;
    if (abs(at.z) < 1.4) {
      vec3 up = vec3(rd.x, -rd.y, rd.z);
      float near2;
      vec4 again = march(back * (at - mid), back * up, near2);
      if (again.w > .5 || near2 < edge * 1.5) {
        vec3 col = shade(again.xyz, back * up, uTurn);
        float height = (uTurn * again.xyz + mid).y - floorY;
        float a = (again.w > .5 ? 1. : 1. - smoothstep(0., edge * 1.5, near2)) * uFloor * exp(-height * 6.) * .42 * smoothstep(0., uRes.y * .14, gl_FragCoord.y) * (1. - smoothstep(.45, 1.35, at.z));
        o = vec4(col * a, a);
        return;
      }
    }
  }
  o = vec4(0.);
}`;

/** Points along the outline of the mark, in its own 77.36 by 100 box. */
async function markOutline(pathData, count = 420) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText = 'position:absolute;left:-9999px;top:0;overflow:hidden';
  path.setAttribute('d', pathData);
  svg.appendChild(path); document.body.appendChild(svg);
  const total = path.getTotalLength(), points = [];
  // a few milliseconds at a time: asking a path for hundreds of points in one go holds the page up as it loads
  let until = performance.now() + 5;
  for (let i = 0; i < count; i++) {
    const at = path.getPointAtLength(total * i / count); points.push([at.x, at.y]);
    if (performance.now() > until) { await new Promise(resolve => setTimeout(resolve, 0)); until = performance.now() + 5; }
  }
  svg.remove();
  return points;
}

/** How far every cell of a grid is from the outline, in mark heights, negative inside. Worked out a few
 *  milliseconds at a time so the page never waits for it. */
async function markField(points, cols, rows, spanX, spanY) {
  const n = points.length, field = new Float32Array(cols * rows);
  const xs = new Float32Array(n), ys = new Float32Array(n);
  for (let i = 0; i < n; i++) { xs[i] = (points[i][0] - MARK_W / 2) / MARK_H; ys[i] = (MARK_H / 2 - points[i][1]) / MARK_H; }
  let row = 0;
  while (row < rows) {
    const until = performance.now() + 6;
    do {
      const y = ((row + .5) / rows - .5) * spanY;
      for (let col = 0; col < cols; col++) {
        const x = ((col + .5) / cols - .5) * spanX;
        let best = 1e9, inside = false;
        for (let i = 0, j = n - 1; i < n; j = i++) {
          const ax = xs[j], ay = ys[j], bx = xs[i], by = ys[i];
          const ex = bx - ax, ey = by - ay, wx = x - ax, wy = y - ay;
          const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey || 1)));
          const dx = wx - ex * t, dy = wy - ey * t, d = dx * dx + dy * dy;
          if (d < best) best = d;
          if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
        }
        field[row * cols + col] = (inside ? -1 : 1) * Math.sqrt(best);
      }
      row++;
    } while (row < rows && performance.now() < until);
    if (row < rows) await new Promise(next => setTimeout(next, 0));
  }
  return field;
}

/** The mark's colours as pixels, spread outward so its edge has colour too. */
async function markPaint(svgElement, pathData, size) {
  const width = Math.round(size * MARK_W / MARK_H), height = size;
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let drawn = false;
  if (svgElement) {
    try {
      const copy = svgElement.cloneNode(true);
      copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      copy.setAttribute('width', String(width)); copy.setAttribute('height', String(height));
      copy.removeAttribute('class'); copy.removeAttribute('style');
      const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml' }));
      const image = new Image();
      await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = url; });
      ctx.drawImage(image, 0, 0, width, height);
      URL.revokeObjectURL(url);
      drawn = ctx.getImageData(Math.round(width * .28), Math.round(height * .1), 1, 1).data[3] > 200;
    } catch { drawn = false; }
  }
  if (!drawn) {
    // The short form of the gradient, from the top left to the bottom right.
    ctx.clearRect(0, 0, width, height);
    const fill = ctx.createLinearGradient(0, 0, width, height);
    [[0, '#3e25f9'], [.45, '#a225c5'], [.72, '#ff5a63'], [1, '#fea02e']].forEach(([at, colour]) => fill.addColorStop(at, colour));
    ctx.save(); ctx.scale(width / MARK_W, height / MARK_H); ctx.fillStyle = fill; ctx.fill(new Path2D(pathData)); ctx.restore();
  }
  const image = ctx.getImageData(0, 0, width, height), data = image.data;
  // Spread: every empty pixel takes the colour of the nearest painted one, a few rings deep.
  let ring = [];
  const done = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) if (data[i * 4 + 3] > 250) { ring.push(i); done[i] = 1; }
  for (let depth = 0; depth < Math.ceil(size * .09) && ring.length; depth++) {
    const next = [];
    for (const i of ring) {
      const x = i % width, y = (i - x) / width;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx; if (done[j]) continue;
        done[j] = 1; data[j * 4] = data[i * 4]; data[j * 4 + 1] = data[i * 4 + 1]; data[j * 4 + 2] = data[i * 4 + 2]; data[j * 4 + 3] = 255;
        next.push(j);
      }
    }
    ring = next;
  }
  // Whatever is still empty takes the nearest of the six stops, so nothing ever samples black.
  for (let i = 0; i < width * height; i++) if (!done[i]) {
    const t = Math.min(.999, Math.max(0, (i % width) / width * .6 + Math.floor(i / width) / height * .4)) * (MARK_RAMP.length - 1), k = Math.floor(t), f = t - k;
    for (let c = 0; c < 3; c++) data[i * 4 + c] = MARK_RAMP[k][c] + (MARK_RAMP[k + 1][c] - MARK_RAMP[k][c]) * f;
    data[i * 4 + 3] = 255;
  }
  return image;
}

/**
 * @param {HTMLCanvasElement} canvas  lies over the flat mark, with room around it for turning
 * @param {{ pathData: string, svg?: SVGElement }} source
 * @returns the solid, or null where it cannot be drawn
 */
async function createMark(canvas, { pathData, svg }) {
  let gl = null;
  try { gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, powerPreference: 'default' }); } catch { gl = null; }
  if (!gl) return null;

  const cols = 148, rows = 180, spanX = MARK_W / MARK_H + MARK_PAD * 2, spanY = 1 + MARK_PAD * 2;
  const field = await markField(await markOutline(pathData), cols, rows, spanX, spanY);
  const paint = await markPaint(svg, pathData, 384);

  let program, uniforms, lost = false;
  const filter = target => { for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(target, key, value); };
  function build() {
    const make = (type, source) => {
      const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'shader');
      return shader;
    };
    program = gl.createProgram();
    gl.attachShader(program, make(gl.VERTEX_SHADER, MARK_VERT)); gl.attachShader(program, make(gl.FRAGMENT_SHADER, MARK_FRAG));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'program');
    uniforms = {};
    for (let i = 0, n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i < n; i++) { const { name } = gl.getActiveUniform(program, i); uniforms[name] = gl.getUniformLocation(program, name); }
    gl.bindVertexArray(gl.createVertexArray());
    // The field is stored upside down on purpose: row 0 is the bottom, as textures are.
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, cols, rows, 0, gl.RED, gl.FLOAT, field);
    filter(gl.TEXTURE_2D);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, paint);
    filter(gl.TEXTURE_2D);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.clearColor(0, 0, 0, 0);
  }
  const listeners = { lost: null, back: null };
  canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); lost = true; listeners.lost?.(); });
  canvas.addEventListener('webglcontextrestored', () => { try { build(); lost = false; listeners.back?.(); } catch { lost = true; } });
  try { build(); } catch { return null; }

  const turn = new Float32Array(9);
  return {
    get lost() { return lost; },
    on(what, fn) { listeners[what] = fn; },
    /** box is in CSS px inside the canvas; angles are in radians. */
    draw({ box, pitch = 0, yaw = 0, roll = 0, depth = .15, round = .028, sweep = -1, floor = 0, dpr = 2, eye = 5.2 }) {
      if (lost) return;
      const ratio = Math.min(window.devicePixelRatio || 1, dpr);
      const w = Math.max(1, Math.round(canvas.clientWidth * ratio)), h = Math.max(1, Math.round(canvas.clientHeight * ratio));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      // Rx(pitch) * Ry(yaw) * Rz(roll), written by columns.
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(pitch), sx = Math.sin(pitch), cz = Math.cos(roll), sz = Math.sin(roll);
      turn.set([cy * cz, sx * sy * cz + cx * sz, -cx * sy * cz + sx * sz, -cy * sz, -sx * sy * sz + cx * cz, cx * sy * sz + sx * cz, sy, -sx * cy, cx * cy]);
      gl.uniformMatrix3fv(uniforms.uTurn, false, turn);
      gl.uniform1i(uniforms.uField, 0); gl.uniform1i(uniforms.uPaint, 1);
      gl.uniform2f(uniforms.uRes, w, h);
      gl.uniform3f(uniforms.uBox, box.cx * ratio, box.cy * ratio, box.height * ratio);
      gl.uniform2f(uniforms.uSpan, spanX, spanY);
      gl.uniform1f(uniforms.uAspect, MARK_W / MARK_H);
      gl.uniform1f(uniforms.uEye, eye);
      gl.uniform1f(uniforms.uDepth, depth);
      gl.uniform1f(uniforms.uRound, Math.min(round, depth * .45));
      gl.uniform1f(uniforms.uSweep, sweep);
      gl.uniform1f(uniforms.uFloor, floor);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}
