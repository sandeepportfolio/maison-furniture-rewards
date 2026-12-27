'use strict';
// node scripts/test-studio-assets.cjs [shelf or id ...]
// Checks each piece against docs/studio-assets.md, then the routes around them.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { parsePiece, build, fitSizes, holes, mountStudioAssets } = require('../studio-assets');
const words = require('../studio-assets/site/prompt');
const root = path.join(__dirname, '..', 'studio-assets', 'pieces');
const want = process.argv.slice(2);
let failed = 0, checked = 0;
const names = new Map();
const plan = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(root, '..', 'shelves.json'), 'utf8')).map(s => [s.id, s]));

const softKit = [...stripComments(fs.readFileSync(path.join(root, '..', 'kits', 'soft.md'), 'utf8')).matchAll(/^\s*(--(?:ink|quiet|mark): [^;]*;)/gm)].map(m => m[1]);

function stripComments(css) { return css.replace(/\/\*[\s\S]*?\*\//g, ''); }
/** Walk the rules at the top level and inside @media: [selector, body]. */
function* rules(css) {
  let i = 0;
  while (i < css.length) {
    const open = quoteAware(css, '{', i); if (open < 0) return;
    const head = css.slice(i, open).trim();
    let depth = 1, j = open + 1;
    while (j < css.length && depth) { if (css[j] === '"') j = css.indexOf('"', j + 1); else if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++; }
    const body = css.slice(open + 1, j - 1);
    if (/^@(media|supports|container|layer)/.test(head)) yield* rules(body); else yield [head, body];
    i = j;
  }
}
function quoteAware(css, char, from) { for (let i = from; i < css.length; i++) { if (css[i] === '"') { i = css.indexOf('"', i + 1); if (i < 0) return -1; } else if (css[i] === char) return i; } return -1; }

/** The first atan2() that holds more than pixels, or ''. A name in it is a number times 1px, or a length registered with @property.
    Next to a registered length the other side is one too, never a plain 1px: in a zoomed Safari only one of the two would grow. */
function badAngle(css) {
  const lengths = new Set([...css.matchAll(/@property\s+(--[\w-]+)\s*\{[^}]*syntax:\s*"<length>"/g)].map(m => m[1]));
  for (let i = css.indexOf('atan2('); i >= 0; i = css.indexOf('atan2(', i + 6)) {
    if (css.slice(i - 5, i) === 'Math.') continue;
    let j = i + 6, depth = 1; while (j < css.length && depth) { depth += css[j] === '(' ? 1 : css[j] === ')' ? -1 : 0; j++; }
    const inside = css.slice(i + 6, j - 1), loose = [...inside.replace(/var\(--[\w-]+\)\s*\*\s*1px/g, '1px').matchAll(/var\((--[\w-]+)/g)].some(m => !lengths.has(m[1]));
    const mixed = /var\(--[\w-]+\)(?!\s*\*\s*1px)/.test(inside) && /\dpx/.test(inside);
    if (loose || mixed || /\d(cq\w+|[sld]?v(h|w|i|b|min|max)|r?(em|ex|ch|lh)|%)/.test(inside)) return inside;
  }
  return '';
}
/** Safari up to 26.2 does not follow `A:has(D) B` inside a shadow root, where the wall shows every piece: D changes and B keeps its old look.
    It does follow when D or B is a direct child (`A:has(> D) B`, `A:has(D) > B`) and when the rule styles A itself. */
function staleHas(selector) {
  for (let i = selector.indexOf(':has('); i >= 0; i = selector.indexOf(':has(', i + 5)) {
    let j = i + 5, depth = 1; while (j < selector.length && depth) { depth += selector[j] === '(' ? 1 : selector[j] === ')' ? -1 : 0; j++; }
    const before = selector.slice(0, i), flat = text => { let was; do { was = text; text = text.replace(/\([^()]*\)/g, ''); } while (text !== was); return text; };
    let rest = selector.slice(j); for (let open = before.split('(').length - before.split(')').length; open > 0; open--) rest = flat(rest).replace(/^[^)]*\)/, '');
    rest = flat(rest).replace(/^[^\s>+~]+/, '').trim(); if (!rest) continue;
    const child = part => /^>\s*[^\s>+~]+$/.test(part.trim());
    if (!child(rest) && (/^[+~]/.test(rest) || !flat(selector.slice(i + 5, j - 1)).split(',').every(child))) return true;
  }
  return false;
}
/** A list of selectors, split where a comma stands outside of all brackets. */
function each(list) { const out = ['']; let depth = 0; for (const c of list) { if (c === '(' || c === '[') depth++; else if (c === ')' || c === ']') depth--; if (c === ',' && !depth) out.push(''); else out[out.length - 1] += c; } return out.map(s => s.trim()); }
function check(shelf, id) {
  const source = fs.readFileSync(path.join(root, shelf, id + '.html'), 'utf8');
  const bad = [], need = (ok, message) => { if (!ok) bad.push(message); };
  let piece; try { piece = parsePiece(source, id, shelf); } catch (error) { return [error.message]; }
  const css = stripComments(piece.css), all = css + piece.html + piece.js;
  need(piece.name && piece.name.length >= 2 && piece.name.length <= 26, 'name must be 2 to 26 characters');
  need(!names.has(piece.name), `name already used by ${names.get(piece.name)}`); names.set(piece.name, id);
  for (const key of ['about', 'motion']) need(typeof piece[key] === 'string' && /[.!?]$/.test(piece[key]) && piece[key].length < 240, `${key} must be a sentence under 240 characters`);
  need(piece.tags.length >= 3, 'needs at least 3 tags');
  need(piece.fill || (Array.isArray(piece.frame) && piece.frame.length === 2 && piece.frame.every(n => n >= 40 && n <= 700)), 'frame must be [width, height], or use fill');
  need(/^#[0-9a-f]{6}$/i.test(piece.ground), 'ground must be a known name or a hex');
  need(piece.controls.length >= 2 && piece.controls.length <= (plan[shelf] && (plan[shelf].layout === 'icons' || plan[shelf].room === 'soft') ? 7 : 6), 'needs 2 to 6 controls, 7 for an icon or a soft piece');
  need(piece.controls.some(c => c.type === 'color' && c.role === 'main'), 'needs one color control with role main');
  for (const c of piece.controls) {
    need(c.label && c.label.length <= 16, `control ${c.var || c.key}: label must be 1 to 16 characters`);
    if (c.type === 'color') need(/^#[0-9a-f]{6}$/i.test(c.value), `${c.var} default must be a six-digit hex, found ${c.value}`);
    if (c.type === 'range') need(c.min < c.max && c.step > 0 && c.value >= c.min && c.value <= c.max, `${c.var} default is outside its range`);
    if (c.type === 'select') need(c.options.some(o => o.value === c.value), `${c.var} default is not one of its options`);
    if (c.var) need((all.match(new RegExp(c.var + '(?![\\w-])', 'g')) || []).length > 1, `${c.var} is declared but never used`);
  }
  need(new RegExp('^<\\w+[^>]*class="' + id + '(\\s[^"]*)?"').test(piece.html), `the first element must have class "${id}"`);
  for (const [head, body] of rules(css)) {
    if (/^@keyframes/.test(head)) need(head.split(/\s+/)[1].startsWith(id), `keyframes ${head.split(/\s+/)[1]} must start with ${id}`);
    else if (/^@property/.test(head)) need(head.split(/\s+/)[1].startsWith('--' + id), `${head} must start with --${id}`);
    else if (/^@/.test(head)) need(false, `${head} is not supported`);
    else {
      for (const part of head.replace(/\((?:[^()]|\([^()]*\))*\)/g, '').split(',')) need(part.trim().startsWith('.' + id), `selector "${part.trim()}" must start with .${id}`);
      need(!/[{}]/.test(body.replace(/"[^"]*"/g, '')), `nested CSS is not supported in ${head}`);
    }
  }
  need(!/transition(-property)?\s*:\s*all|transition\s*:\s*[\d.]+m?s/.test(css), 'name the properties in a transition, never "all"');
  need(/prefers-reduced-motion/.test(css), 'needs a prefers-reduced-motion rule');
  // Safari up to 26.2 reads degrees as radians there, and places a sticky box wrongly inside a scaled piece. See "Look at it in the Safari people have" in the docs.
  need(!badAngle(all), 'atan2() may hold only pixels, or registered lengths on both sides, no cqw, svh, vw, em or %');
  need(!/position\s*:\s*(-webkit-)?sticky/.test(css), 'position: sticky lands in the wrong place inside a scaled piece');
  // The hand that shows a kit piece on the wall is not a real pointer, so taking hold of it fails, and a visitor may have let go already.
  if (piece.demo && piece.demo.play && piece.demo.play.some(s => s.drag || s.hold)) need([...piece.js.matchAll(/setPointerCapture\(/g)].every(m => /try\s*\{[^}]*$/.test(piece.js.slice(Math.max(0, m.index - 90), m.index))), 'setPointerCapture() stands in try { } catch { }');
  need(!/setPointerCapture\(/.test(piece.js) || /['"](selectstart|mousedown)['"]/.test(piece.js), "Safari marks the words beside a part that is dragged: part.addEventListener('selectstart', event => event.preventDefault())");
  // A phone page has 288 to 361px for it. What is wider gives way by itself, or the copied code makes the whole piece smaller, and for that it has to know its size.
  const own = [...rules(css)].filter(([head]) => head === '.' + id).map(([, body]) => body).join(';');
  if (piece.frame && piece.frame[0] > 288) need(/max-width/.test(own) || words.sizeOf(piece), `.${id} is wider than a phone page: width: 100% and a max-width, or width and height in px in its first rule`);
  need(piece.least === undefined || piece.least > 288 && piece.least <= piece.frame[0] && (piece.least === piece.frame[0] || piece.phone && piece.phone[0] >= piece.least), '"least" is the least width in px the design is made for: more than 288, not more than the frame, and a wider frame needs "phone" for the height there');
  // A phone lays a gray or blue box over whatever was tapped. The page of the library switches that off, a visitor's own page may not.
  if (/<(button|input|label|a|summary|select|textarea)\b|role="(button|switch|slider)|'(click|pointerdown)'/.test(all)) need([...rules(css)].some(([head, body]) => head.split(',').some(part => part.trim() === '.' + id) && /-webkit-tap-highlight-color:\s*transparent/.test(body)), `.${id} needs -webkit-tap-highlight-color: transparent`);
  need(!/\.readOnly\s*=/.test(piece.js) || /\.key === ' ' && \w+\.readOnly/.test(piece.js), "a field that is readOnly for a moment lets the space bar move the page: if (event.key === ' ' && field.readOnly) event.preventDefault()");
  need(!piece.js.split('\n').some(line => /pointerType === 'mouse'|\('(pointer|mouse)\w+',/.test(line) && [...line.matchAll(/\.focus\(([^)]*)\)/g)].some(call => !/focusVisible/.test(call[1]))), 'a press with the mouse that moves the focus shows the ring for the keyboard in Safari: focus({ preventScroll: true, focusVisible: false })');
  need(!/\.movement[XY]\b/.test(piece.js), 'an iPhone knows no movementX and no movementY: keep the last clientX and clientY');
  need(!piece.fill || !(css.match(/min-height:\s*[\d.]+px/g) || []).some(h => parseFloat(h.split(':')[1]) > 170), 'a piece that fills its place may ask for 170px of height at the most, or it is cut off in a flat tile');
  need(!/counter-(reset|set|increment):[^;}]*var\(/.test(css), 'Safari never paints a counter() again whose number comes from a variable: write the number by script');
  // What a soft piece makes from its surface is made as the kit says, or a visitor's own color hides its icons.
  if (plan[shelf] && plan[shelf].room === 'soft') for (const line of softKit) { const name = line.slice(0, line.indexOf(':') + 1), own = css.split('\n').map(l => l.trim()).filter(l => l.startsWith(name)); need(own.every(l => l === line), `${name.slice(0, -1)} is not the line of kits/soft.md`); }
  const stale = [...rules(css)].flatMap(([head]) => each(head)).filter(staleHas);
  need(!stale.length, `Safari keeps the old look after a press for ${stale.slice(0, 3).join(' and ')}: write :has(> x) for a direct child, or set a variable on the element that has it`);
  // Most visitors have a finger. A hover style that is not kept for a mouse sticks after a tap.
  const bare = css.replace(/@media \(hover: hover\) \{(?:[^{}]|\{[^{}]*\})*\}/g, '');
  need(![...rules(bare)].some(([head]) => /:hover/.test(head.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, ''))), 'a hover style stands in @media (hover: hover)');
  if (/<(button|input|textarea|select|summary|label|a)\b|tabindex="0"|role="(slider|switch|radio|option|tab)"/.test(piece.html)) need(/touch-action/.test(css), 'a piece with controls sets touch-action, or a double press zooms the page');
  need(!/https?:\/\/(?!www\.w3\.org)/.test(all) && !/@import|<img|<link|<iframe|\son\w+\s*=\s*"|javascript:/i.test(css + piece.html), 'nothing may load from outside or use inline handlers');
  need(!/outline\s*:\s*(none|0)\b/.test(css) || /focus-visible/.test(css), 'removes the focus outline without adding :focus-visible');
  for (const [, name] of piece.html.matchAll(/\sid="([^"]+)"/g)) need(name.startsWith(id), `id "${name}" must start with ${id}`);
  need(!/[\u{1F300}-\u{1FAFF}\u2728\u2B50]/u.test(all), 'draw icons, do not use emoji');
  for (const [tag] of piece.html.matchAll(/<button\b[^>]*>/g)) need(/type="/.test(tag), 'buttons need type="button"');
  if (piece.js) {
    need(!/data-edit/.test(piece.js), 'the script must not look for data-edit: those marks are gone from the copied code, so use a class');
    need(piece.js.startsWith(`document.querySelectorAll('.${id}').forEach(`), `script must start with document.querySelectorAll('.${id}').forEach(`);
    need(!/requestAnimationFrame/.test(piece.js) || /isConnected/.test(piece.js), 'the frame loop must stop when !root.isConnected');
    need(!/\beval\b|new Function|window\.add|document\.add|localStorage|fetch\(/.test(piece.js), 'no globals, storage or network');
    try { new Function(piece.js); } catch (error) { bad.push('script does not parse: ' + error.message); }
  }
  if (piece.credit) need(piece.credit.by && /^https:\/\//.test(piece.credit.url) && /^(MIT|ISC|BSD|Apache-2\.0|CC0)/.test(piece.credit.license || ''), 'credit needs by, url and an open license');
  if (piece.demo) need(['hover', 'cycle', 'toggle', 'click', 'type', 'play'].some(k => piece.demo[k]), 'demo must be hover, cycle, toggle, click, type or play');
  const room = plan[shelf] && plan[shelf].room, flat = room === 'flat', soft = room === 'soft', kit = plan[shelf] && plan[shelf].kit;
  if (kit) {
    // A kit only looks like one if every piece follows the same few rules.
    need(id.startsWith((kit.id || shelf) + '-'), `an id on this shelf starts with ${kit.id || shelf}-`);
    const shell = [...rules(css)].filter(([head]) => head === '.' + id).map(([, body]) => body).join(';').replace(/\s+/g, ' ');
    for (const line of ['container-type: inline-size', 'width: 100%', 'max-width: ', `"${kit.font}"`]) need(shell.includes(line), `.${id} needs "${line}"`);
    if (flat) need(['--c1', '--c2', '--surface', '--speed'].every(v => piece.controls.some(c => c.var === v)), 'the controls are --c1, --c2, --surface, --speed and up to two texts');
    if (soft) need(['--c1', '--surface', '--depth', '--speed'].every(v => piece.controls.some(c => c.var === v)), 'the controls are --c1, --surface, --depth, --round, --speed and up to two texts');
    need(piece.controls.find(c => c.var === '--surface')?.role === 'surface', '--surface needs "role": "surface", so the sentence can name the color of the card');
    const [w, h] = piece.frame || [], most = { s: [340, 240], w: [700, 240], t: [340, soft ? 620 : 580], l: [700, soft ? 620 : 580] }[piece.size];
    need(w <= most[0] && h <= most[1], `size ${piece.size} is shown in a frame of up to ${most.join(' by ')}, found ${piece.frame}`);
    need(Array.isArray(piece.phone) && piece.phone[0] === 358 && piece.phone[1] >= 60 && piece.phone[1] <= 660, '"phone" is [358, height], up to 660 high');
    if (flat) need(!/gradient\(|backdrop-filter|blur\(|text-shadow|text-transform\s*:\s*uppercase|monospace/.test(css.replace(/mask(-image)?\s*:[^;}]+/g, '')), 'flat color only: no gradient (but in a mask), blur, uppercase or monospace');
    if (flat) need(![...css.matchAll(/box-shadow\s*:\s*([^;}]+)/g)].some(([, v]) => !/^none|^(inset )?0 0 0 /.test(v.trim())), 'no shadows');
    need(piece.demo && Array.isArray(piece.demo.play) && piece.demo.play.length >= 2, 'a kit piece shows itself being used: demo.play');
    need(piece.js, 'a kit piece really works, so it has a script');
    need(!/\b(watch|wrist)\b/i.test(piece.name + piece.about + piece.motion + piece.tags), 'these are website components, not watch screens');
  }
  if (soft) {
    // One sheet, one light: every piece works its colors out of --surface in the same way.
    need(css.includes('font-feature-settings: "cv11"') || !kit, 'Inter is set with its round a: font-feature-settings: "cv11"');
    for (const line of ['--base: var(--surface)', '--day: clamp(0, (l - .6) * 9999, 1)', '--lite: oklab(from var(--base) calc(l + (.01 + .036 * l) * var(--depth)) a b)', '--dark: oklab(from var(--base) calc(l - (.06 + .042 * l) * var(--depth))', '--dome: linear-gradient(145deg, var(--top) 12%, var(--base) 52%, var(--low) 92%)']) need(css.includes(line), `the soft material needs "${line}"`);
    need(!/backdrop-filter|monospace|[\s:]filter:\s*blur|text-shadow/.test(css), 'no blur, text shadow or monospace');
    need(['#f3f2ee', '#151518'].includes(piece.ground.toLowerCase()) && piece.ground.toLowerCase() === piece.controls.find(c => c.role === 'surface')?.value.toLowerCase(), 'the ground is the surface: #f3f2ee by day or #151518 by night');
  }
  if (soft && plan[shelf].layout === 'icons') {
    need(id.startsWith('soft-icon-') && piece.frame && piece.frame.join() === '120,120', 'a soft icon id starts with soft-icon- and its frame is [120, 120]');
    need(/<svg viewBox="0 0 24 24" aria-hidden="true">/.test(piece.html), 'the drawing is one svg on a 24 by 24 grid, hidden from screen readers');
    need(/^<button[^>]*aria-label="[^"]+"/.test(piece.html) && piece.demo && piece.demo.click === '.' + id, 'a soft icon is a button with an aria-label and demo.click on itself');
  }
  if (flat && plan[shelf].layout === 'icons') {
    // One family: the same grid, size, thickness and ends, and the same few lines that play a moving one.
    need(id.startsWith('icon-') && piece.frame && piece.frame.join() === '120,120', 'an icon id starts with icon- and its frame is [120, 120]');
    need(/<svg viewBox="0 0 24 24" aria-hidden="true">/.test(piece.html), 'the drawing is one svg on a 24 by 24 grid, hidden from screen readers');
    need(/aria-label="[^"]+"/.test(piece.html), 'an icon needs an aria-label');
    for (const line of ['--size: 96px', '--weight: 2.5', 'width: var(--size)', 'height: var(--size)', 'stroke-width: var(--weight)', 'stroke-linecap: round', 'stroke: currentColor', 'color: var(--c1)']) need(css.includes(line), `the icon shell needs "${line}"`);
    if (shelf === 'moving-icons') need(piece.js === fs.readFileSync(path.join(root, shelf, 'icon-bell.html'), 'utf8').match(/<script>\n([\s\S]*?)\n?<\/script>/)[1].trim().replaceAll('icon-bell', id), 'a moving icon uses the script in icon-bell.html, unchanged but for the name');
    if (shelf === 'switch-icons') need(/^<button[^>]*aria-pressed="false"/.test(piece.html) && piece.demo && piece.demo.click === '.' + id, 'a switching icon is a button with aria-pressed="false" and demo.click on itself');
  }
  if (piece.demo && piece.demo.play) for (const step of piece.demo.play) need(step && (step.wait > 0 || step.key && step.on || ['press', 'slide', 'hold', 'type', 'drag'].filter(k => typeof step[k] === 'string').length === 1 && (!step.slide || typeof step.to === 'number') && (!step.type || typeof step.text === 'string') && (!step.drag || step.onto || step.by)), 'each demo.play step is {press}, {type, text}, {drag, onto or by}, {slide, to}, {hold}, {key, on} or {wait}');
  const limit = soft ? (kit ? (shelf === 'soft-screens' ? 34400 : 32000) : 8800) : flat ? (plan[shelf].layout === 'icons' ? 6000 : 26460) : shelf === 'isometric-glass' ? 26000 : shelf.endsWith('-filters') ? 32400 : 12260; // a filter is a scene and its controls
  need(source.length <= limit, `${source.length} bytes, limit ${limit}`);
  return bad;
}
for (const shelf of fs.readdirSync(root).filter(d => !d.startsWith('.'))) {
  if (!plan[shelf]) { failed++; console.log(`✗ ${shelf} is not in shelves.json`); continue; }
  for (const file of fs.readdirSync(path.join(root, shelf)).filter(n => n.endsWith('.html'))) {
    const id = file.slice(0, -5);
    if (want.length && !want.includes(shelf) && !want.includes(id)) continue;
    checked++;
    const bad = check(shelf, id);
    if (bad.length) { failed++; console.log(`✗ ${shelf}/${id}\n    ${[...new Set(bad)].join('\n    ')}`); }
  }
}
console.log(`${checked - failed} of ${checked} pieces pass`);
if (want.length) process.exit(failed ? 1 : 0);

// ── The words, the layout and the routes ───────────────────────────────────
(async () => {
  const library = build(), all = [...library.byId.values()];
  for (const file of ['app.js', 'prompt.js']) new (require('node:vm').Script)(fs.readFileSync(path.join(root, '../site', file), 'utf8'), { filename: file }); // a typo here would stop the whole page
  assert.ok(library.count >= 100, `the library promises 100 or more pieces, found ${library.count}`);
  for (const piece of all) {
    const color = piece.controls.find(c => c.type === 'color');
    const code = words.code(piece, { [color.var]: '#123456' });
    assert.ok(new RegExp(`${color.var}:\\s*#123456;`).test(code), `${piece.id}: a chosen color reaches the copied code`);
    assert.ok(!/data-edit/.test(code.replace(piece.js, '')), `${piece.id}: editor marks stay out of the copied code`);
    const size = words.sizeOf(piece), box = piece.id + '-fit', all3 = [code, words.react(piece, {}), words.prompt(piece, {})];
    if (!size) assert.ok(!all3.some(text => text.includes(box)), `${piece.id}: needs no box around it`);
    else {
      assert.ok(all3[0].includes(`<div class="${box}"><div>\n`) && new RegExp(`<div className="${box}">\\s*<div>\\s*<`).test(all3[1]), `${piece.id}: stands in its two boxes`);
      assert.ok(all3.every(text => text.includes(`.${box} { display: grid; grid-template-columns: minmax(0, ${size[0]}px); max-width: ${size[0]}px; }\n.${box} > div { container-type: inline-size; contain: layout; }`) && text.includes(`--fit-full: ${size[1]}px;`)), `${piece.id}: its boxes make it smaller where there is less room`);
      assert.ok(all3[2].includes(`The two boxes around it, .${box} and the div in it`), `${piece.id}: the prompt says what the boxes are for`);
    }
    const text = piece.controls.find(c => c.type === 'text');
    if (text) assert.ok(!words.code(piece, { [text.key]: '<b>x</b>' }).includes('<b>x</b>'), `${piece.id}: typed text is escaped`);
    assert.deepEqual(words.clean(piece, { [color.var]: 'red;} body{display:none', nope: 1 }), {}, `${piece.id}: bad link values are dropped`);
    // Two copies on one page, or React running an effect twice: each copy is set up once and shares no names with the other.
    if (piece.js) { assert.match(words.jsFor(piece), /^document\.querySelectorAll\('\.[\w-]+:not\(\[data-ready\]\)'\)/, `${piece.id}: the copied script sets each copy up once`); new Function(words.jsFor(piece)); }
    const jsx = words.react(piece, {}).split('\n  return (\n    <>\n')[1];
    assert.ok(!/ (enterkeyhint|datetime|autocapitalize|tabindex|maxlength|for|class)=/.test(jsx), `${piece.id}: attributes have their React names`);
    // A server with React 18 writes <style>{css}</style> with &quot; in it, leaves a bare inert out and does not know transform-origin on a drawing.
    assert.ok(jsx.includes('<style dangerouslySetInnerHTML={{ __html: css }} />') && !/ transformOrigin=| inert(?!="inert")[ >]/.test(jsx), `${piece.id}: React 18 and 19 both take it on a server`);
    if (/type="radio"/.test(piece.html)) assert.ok(piece.js ? /el\.name \+= own/.test(words.jsFor(piece)) : /type="radio" name=\{id/.test(jsx), `${piece.id}: every copy has its own radio group`);
  }
  // React: JSX drops the spaces at both ends of a line, reads a bare name as true and turns &copy; into a sign.
  const jsx = words.react({ ...all[0], js: '', controls: [], html: '<p class="x">9 <b data-x="">of 25</b> jobs &amp;copy;\n  <i>a&nbsp;b</i><input value=""><svg viewBox="0 0 9 9"><path d=""/></svg></p>' }, {});
  for (const part of ['{"9 "}\n', '{" jobs &copy; "}\n', 'data-x=""', 'd=""', 'a&nbsp;b', 'defaultValue=""']) assert.ok(jsx.includes(part), `React code has ${part}`);
  // The logo: in the header as code so it is there at once, and every file the pages point at exists.
  const pub = path.join(root, '../../public');
  for (const page of ['studio.html', 'studio-book.html', 'studio-privacy.html', '../studio-assets/site/page.html']) {
    const html = fs.readFileSync(path.join(pub, page), 'utf8');
    for (const [, src] of html.matchAll(/(?:href|src)="(\/images\/studio\/[^"{]+)"/g)) assert.ok(fs.existsSync(path.join(pub, src)), `${page}: ${src} is missing`);
    assert.ok(/rel="icon"[^>]*favicon\.svg/.test(html) && /rel="apple-touch-icon"/.test(html), `${page}: has the tab and phone icons`);
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]); assert.equal(new Set(ids).size, ids.length, `${page}: an id is used twice`);
  }
  // A class on the whole page is a state. If a part of the page had the same class, its style would hit the body too.
  const code = ['app.js', 'page.html'].map(file => fs.readFileSync(path.join(root, '../site', file), 'utf8')).join('');
  const states = new Set([...code.matchAll(/document\.(?:body|documentElement)\.classList\.\w+\('([\w-]+)'/g)].map(m => m[1])); assert.ok(states.has('still') && states.has('benched'));
  const parts = [...code.matchAll(/class="([^"{$]+)"/g)].flatMap(m => m[1].split(/\s+/));
  for (const state of states) assert.ok(!parts.includes(state), `.${state} is a state of the whole page and also the class of a part`);
  assert.deepEqual(['email daily', 'an AI box', 'date-picker', 'calendar'].map(t => words.says(t.toLowerCase(), 'ai')), [false, true, false, false], 'a short search word matches the start of a word');
  for (const shelf of library.shelves.filter(s => s.kit)) for (const cols of shelf.room === 'soft' ? [2, 3, 4] : [2, 4]) assert.equal(holes(shelf.pieces.map(p => p.size), cols), 0, `${shelf.id}: the order in shelves.json leaves a hole at ${cols} columns`);
  for (const cols of [2, 3, 4]) for (const sizes of [['l', 's', 's', 's'], ['s', 's', 's'], ['l', 't', 's', 'w', 's']]) assert.ok(holes(fitSizes(sizes, cols), cols) <= holes(sizes, cols));

  assert.equal(badAngle(stripComments(fs.readFileSync(path.join(root, '..', 'site', 'app.css'), 'utf8'))), '', 'atan2() in app.css may hold only pixels and registered lengths: Safari up to 26.2 turns every piece upside down otherwise');

  // @property counts for the whole document, shadow roots included. A name the page or a kit registers must not be the name of anything in a piece:
  // once `--rim` was kept from being handed down on the page, the piece "Day and night" stood there as an empty white pill.
  const global = new Set(['site/app.css', 'site/shell.css', 'site/shadow.css', ...fs.readdirSync(path.join(root, '..', 'kits')).map(k => 'kits/' + k)].flatMap(file => [...fs.readFileSync(path.join(root, '..', file), 'utf8').matchAll(/@property\s+(--[\w-]+)/g)].map(m => m[1])));
  assert.ok(global.has('--page-edge'));
  for (const shelf of fs.readdirSync(root)) for (const file of fs.readdirSync(path.join(root, shelf))) for (const [name] of fs.readFileSync(path.join(root, shelf, file), 'utf8').matchAll(/(?<![\w-])--[a-zA-Z][\w-]*/g)) assert.ok(!global.has(name), `${shelf}/${file} uses ${name}, a name registered for the whole page`);

  const app = require('express')();
  mountStudioAssets(app);
  const listener = http.createServer(app);
  await new Promise(done => listener.listen(0, done));
  const get = (url, headers = {}) => new Promise((ok, no) => http.get({ port: listener.address().port, path: url, headers }, res => {
    const parts = []; res.on('data', d => parts.push(d)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts).toString() }));
  }).on('error', no));
  const post = (body, headers = {}) => new Promise((ok, no) => { const req = http.request({ port: listener.address().port, path: '/studio/assets/mcp', method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers } }, res => {
    const parts = []; res.on('data', d => parts.push(d)); res.on('end', () => { const t = Buffer.concat(parts).toString(); ok({ status: res.statusCode, headers: res.headers, body: t ? JSON.parse(t) : null }); });
  }).on('error', no); req.end(typeof body === 'string' ? body : JSON.stringify(body)); });
  const page = await get('/studio/assets');
  assert.equal(page.status, 200);
  assert.match(page.headers['cache-control'], /must-revalidate/);
  assert.equal(/<body[^>]*--page-edge:(#\w{6})/.exec(page.body)?.[1], /id="open" style="--g:(#\w{6})/.exec(page.body)?.[1], 'the page itself has the color of its opening, for the strip behind the Dynamic Island');
  assert.doesNotMatch(page.headers['cache-control'], /no-store/);
  assert.equal((page.body.match(/class="tile[ "]/g) || []).length, library.rooms.glass.count, 'every piece is in the first HTML');
  assert.doesNotMatch(page.body, /\{\{\w+\}\}/, 'no unfilled slots');
  // A press that just misses a button must not open the editor, so a piece with parts of its own says so on its tile.
  for (const id of ['chip-shelf', 'till-keys', 'turning-tiles', 'letter-cradle']) assert.match(page.body, new RegExp(`class="tile(?: solid)? own" data-id="${id}"`), `${id} has parts of its own`);
  for (const id of ['cube-core', 'paper-boat', 'silk-drape']) assert.match(page.body, new RegExp(`class="tile(?: solid)?" data-id="${id}"`), `${id} has nothing to press, so a press on it opens it`);
  for (const [room, address] of [['glass', ''], ['flat', '/flat'], ['soft', '/soft']]) assert.equal(((await get('/studio/assets' + address)).body.match(/<button class="edit"/g) || []).length, library.rooms[room].count, 'every tile has its own Customize button');
  assert.equal((await get('/studio/assets', { 'if-none-match': page.headers.etag })).status, 304);
  assert.equal((await get('/studio/assets', { 'accept-encoding': 'br' })).headers['content-encoding'], 'br');
  assert.equal((await get('/studio/assets/')).status, 301);
  const one = all[0], detail = await get('/studio/assets/' + one.id);
  assert.match(detail.body, new RegExp(`<link rel="canonical" href="https://www.bookwithregent.com/studio/assets/${one.id}">`));
  assert.equal((await get('/studio/assets/not-a-piece')).status, 404);
  assert.equal((await get('/studio/assets/%2e%2e%2fpackage.json')).status, 404);
  assert.equal((await get(`/studio/assets/${one.id}.txt`)).body.trim(), words.prompt(one).trim());
  const catalog = JSON.parse(page.body.match(/id="boot">(.*?)<\/script>/s)[1]).catalog, hashed = await get(catalog);
  assert.match(hashed.headers['cache-control'], /immutable/);
  assert.equal(JSON.parse(hashed.body).pieces.length, library.rooms.glass.count);
  const hash = catalog.match(/\/_\/(\w+)\//)[1];
  assert.doesNotMatch((await get(catalog.replace(hash, 'oldoldoldold'))).headers['cache-control'], /immutable/);
  assert.equal((await get(`/studio/assets/_/${hash}/constructor`)).status, 404);
  // The other room: its own page, its own data, and pieces that open in it.
  assert.equal(library.shelves.flatMap(s => s.pieces).length, library.count);
  const flat = library.rooms.flat, flatPage = await get('/studio/assets/flat');
  assert.equal((flatPage.body.match(/class="tile[ "]/g) || []).length, flat.count);
  assert.match(flatPage.body, /<link rel="canonical" href="https:\/\/www\.bookwithregent\.com\/studio\/assets\/flat">/);
  assert.doesNotMatch(flatPage.body, /\{\{\w+\}\}/, 'no unfilled slots');
  assert.match((await get('/studio/assets/' + flat.pieces[0].id)).body, /flat-catalog\.json/);
  for (const id of ['flat', 'soft', 'mcp', 'r', 'llms', '_']) assert.ok(!library.byId.has(id), `${id} is an address, not a piece`);

  const softRoom = library.rooms.soft, softPage = await get('/studio/assets/soft');
  assert.equal((softPage.body.match(/class="tile[ "]/g) || []).length, softRoom.count);
  assert.match(softPage.body, /<link rel="canonical" href="https:\/\/www\.bookwithregent\.com\/studio\/assets\/soft">/);
  assert.doesNotMatch(softPage.body, /\{\{\w+\}\}/, 'no unfilled slots');
  assert.match((await get('/studio/assets/' + softRoom.pieces[0].id)).body, /soft-catalog\.json/);
  for (const room of Object.values(library.rooms)) for (const other of Object.values(library.rooms)) if (room !== other) assert.ok((await get(room.path)).body.includes(`data-room="${other.key}"`), `${room.key} can show what a search finds in ${other.key}`);
  assert.match(words.prompt(softRoom.pieces[0]), /rsms\.me\/inter/, 'a soft piece says where its typeface comes from');
  assert.doesNotMatch(words.plain(words.sentence(softRoom.pieces[0], {}, softRoom.pieces[0].ground)), /page behind it/, 'a soft piece and its page are one surface');

  // What an AI tool sees.
  const main = one.controls.find(c => c.type === 'color'), short = main.var.replace(/^--/, '');
  const index = (await get('/studio/assets/llms.txt')).body;
  for (const piece of all) assert.ok(index.includes(`/studio/assets/${piece.id}.md)`), `${piece.id} is in llms.txt`);
  const sheet = await get(`/studio/assets/${one.id}.md?${short}=123456&nope=1`);
  assert.match(sheet.headers['content-type'], /text\/markdown/);
  assert.ok(sheet.body.includes(`${main.var}: #123456;`) && !sheet.body.includes('nope'));
  assert.ok((await get(`/studio/assets/${one.id}.txt?${short}=123456`)).body.includes(`${main.var}: #123456;`));
  assert.ok(!(await get(`/studio/assets/${one.id}.md?${short}=red%3B%7D%3Cscript%3E`)).body.includes('red;}'), 'a bad setting is dropped');
  assert.equal((await get('/studio/assets/not-a-piece.md')).status, 404);
  assert.equal((await get('/studio/assets/r/not-a-piece.json')).status, 404);
  const asked = await get('/studio/assets/' + one.id, { accept: 'text/markdown, text/html;q=0.9, */*;q=0.1' });
  assert.ok(/text\/markdown/.test(asked.headers['content-type']) && /^Accept,/.test(asked.headers.vary) && asked.body.startsWith('# ' + one.name));
  assert.match((await get('/studio/assets/flat', { accept: 'text/markdown' })).body, /^# Regent Studio Assets/);
  assert.match((await get('/studio/assets/' + one.id, { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' })).headers['content-type'], /text\/html/);
  const lent = all.find(p => p.credit && p.js) || all.find(p => p.credit);
  for (const text of [words.code(lent, {}), words.react(lent, {})]) assert.ok(text.includes(words.notice(lent)) && /WITHOUT WARRANTY|DISCLAIMS ALL/.test(text), 'a borrowed piece carries its license in every copy');
  for (const piece of all) if (piece.credit) assert.ok(words.notice(piece), `${piece.id}: no license text for ${piece.credit.license}`);
  assert.match((await get('/studio/assets/SKILL.md')).body, /^---\nname: regent-studio-assets\n/);
  const registry = JSON.parse((await get('/studio/assets/r/registry.json')).body);
  assert.equal(registry.items.length, library.count);
  const install = JSON.parse((await get(`/studio/assets/r/${one.id}.json?${short}=123456`)).body);
  assert.ok(install.files[0].content.includes(`${main.var}: #123456;`) && install.files[0].path === `components/${one.id}.tsx`);
  const now = '2026-07-28', meta = { 'io.modelcontextprotocol/protocolVersion': now, 'io.modelcontextprotocol/clientCapabilities': {} };
  const rpc = (method, params = {}, extra = {}) => post({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: meta } }, { 'mcp-protocol-version': now, 'mcp-method': method, ...(params.name ? { 'mcp-name': params.name } : {}), ...extra });
  const hello = await rpc('server/discover');
  assert.deepEqual([hello.status, hello.body.result.resultType, hello.body.result.supportedVersions, hello.body.result.cacheScope], [200, 'complete', [now], 'public']);
  assert.equal((await rpc('tools/list')).body.result.tools.length, 3);
  // Each kit can be handed over whole: its rules, then every piece in it.
  for (const kit of library.kits) {
    const sheet = await get(`/studio/assets${kit.at}/${kit.id}.md`), tool = await rpc('tools/call', { name: 'get_style', arguments: { kit: kit.id } });
    assert.ok(kit.rules.length > 1200, `kits/${kit.id}.md holds the rules of the kit`);
    for (const text of [sheet.body, tool.body.result.content[0].text]) assert.ok(text.includes(kit.rules) && kit.pieces.every(p => text.includes(`/studio/assets/${p.id}.md)`)), `${kit.id} is handed over whole`);
  }
  assert.equal((await rpc('tools/call', { name: 'get_style', arguments: { kit: 'nope' } })).body.result.isError, true);
  assert.equal((await get('/studio/assets/flat/nope.md')).status, 404);
  const found = await rpc('tools/call', { name: 'search_assets', arguments: { query: 'ringing bell icon' } });
  assert.equal(found.body.result.structuredContent.results[0].id, 'icon-bell');
  const got = await rpc('tools/call', { name: 'get_asset', arguments: { id: 'icon-bell', format: 'react', settings: { c1: '#123456', c2: 'nonsense' } } });
  assert.ok(got.body.result.content[0].text.includes('--c1: #123456;') && !got.body.result.content[0].text.includes('nonsense'));
  assert.equal((await rpc('tools/call', { name: 'get_asset', arguments: { id: 'icon bel' } })).body.result.isError, true);
  assert.deepEqual([(await rpc('tools/list', {}, { 'mcp-method': 'other' })).body.error.code, (await rpc('nope')).status, (await rpc('nope')).body.error.code], [-32020, 404, -32601]);
  const stale = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { ...meta, 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } } }, { 'mcp-protocol-version': '1900-01-01', 'mcp-method': 'tools/list' });
  assert.deepEqual([stale.status, stale.body.error.code, stale.body.error.data.supported[0]], [400, -32022, now]);
  // Tools that still open with a handshake.
  const legacy = await post({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
  assert.deepEqual([legacy.status, legacy.body.result.protocolVersion, legacy.body.result.resultType], [200, '2025-06-18', undefined]);
  assert.equal((await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { 'mcp-protocol-version': '2025-06-18' })).status, 202);
  assert.equal((await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { 'mcp-protocol-version': '2025-06-18' })).body.result.tools.length, 3);
  assert.deepEqual([(await post('{')).status, (await post([])).status, (await get('/studio/assets/mcp')).status], [400, 400, 405]);
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { origin: 'null' })).status, 403);
  assert.match((await get('/studio/assets/licenses.txt')).body, /Permission is hereby granted/);
  listener.close();
  console.log('routes, caching, copy and AI checks pass');
  process.exit(failed ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
