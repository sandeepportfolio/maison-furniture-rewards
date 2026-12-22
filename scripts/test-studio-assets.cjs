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
  need(piece.controls.length >= 2 && piece.controls.length <= 6, 'needs 2 to 6 controls');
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
  need(!/https?:\/\/(?!www\.w3\.org)/.test(all) && !/@import|<img|<link|<iframe|\son\w+\s*=\s*"|javascript:/i.test(css + piece.html), 'nothing may load from outside or use inline handlers');
  need(!/outline\s*:\s*(none|0)\b/.test(css) || /focus-visible/.test(css), 'removes the focus outline without adding :focus-visible');
  for (const [, name] of piece.html.matchAll(/\sid="([^"]+)"/g)) need(name.startsWith(id), `id "${name}" must start with ${id}`);
  need(!/[\u{1F300}-\u{1FAFF}\u2728\u2B50]/u.test(all), 'draw icons, do not use emoji');
  for (const [tag] of piece.html.matchAll(/<button\b[^>]*>/g)) need(/type="/.test(tag), 'buttons need type="button"');
  if (piece.js) {
    need(piece.js.startsWith(`document.querySelectorAll('.${id}').forEach(`), `script must start with document.querySelectorAll('.${id}').forEach(`);
    need(!/requestAnimationFrame/.test(piece.js) || /isConnected/.test(piece.js), 'the frame loop must stop when !root.isConnected');
    need(!/\beval\b|new Function|window\.add|document\.add|localStorage|fetch\(/.test(piece.js), 'no globals, storage or network');
    try { new Function(piece.js); } catch (error) { bad.push('script does not parse: ' + error.message); }
  }
  if (piece.credit) need(piece.credit.by && /^https:\/\//.test(piece.credit.url) && /^(MIT|ISC|BSD|Apache-2\.0|CC0)/.test(piece.credit.license || ''), 'credit needs by, url and an open license');
  if (piece.demo) need(['hover', 'cycle', 'toggle', 'click', 'type'].some(k => piece.demo[k]), 'demo must be hover, cycle, toggle, click or type');
  const limit = shelf === 'isometric-glass' ? 26000 : shelf.endsWith('-filters') ? 32000 : 12000; // a filter is a scene and its controls
  need(source.length <= limit, `${source.length} bytes, limit ${limit}`);
  return bad;
}
for (const shelf of fs.readdirSync(root).filter(d => !d.startsWith('.'))) {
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
  assert.ok(library.count >= 100, `the library promises 100 or more pieces, found ${library.count}`);
  for (const piece of all) {
    const color = piece.controls.find(c => c.type === 'color');
    const code = words.code(piece, { [color.var]: '#123456' });
    assert.ok(new RegExp(`${color.var}:\\s*#123456;`).test(code), `${piece.id}: a chosen color reaches the copied code`);
    assert.ok(!/data-edit/.test(code.replace(piece.js, '')), `${piece.id}: editor marks stay out of the copied code`);
    const text = piece.controls.find(c => c.type === 'text');
    if (text) assert.ok(!words.code(piece, { [text.key]: '<b>x</b>' }).includes('<b>x</b>'), `${piece.id}: typed text is escaped`);
    assert.deepEqual(words.clean(piece, { [color.var]: 'red;} body{display:none', nope: 1 }), {}, `${piece.id}: bad link values are dropped`);
  }
  for (const cols of [2, 3, 4]) for (const sizes of [['l', 's', 's', 's'], ['s', 's', 's'], ['l', 't', 's', 'w', 's']]) assert.ok(holes(fitSizes(sizes, cols), cols) <= holes(sizes, cols));

  const app = require('express')();
  mountStudioAssets(app);
  const listener = http.createServer(app);
  await new Promise(done => listener.listen(0, done));
  const get = (url, headers = {}) => new Promise((ok, no) => http.get({ port: listener.address().port, path: url, headers }, res => {
    const parts = []; res.on('data', d => parts.push(d)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts).toString() }));
  }).on('error', no));
  const page = await get('/studio/assets');
  assert.equal(page.status, 200);
  assert.match(page.headers['cache-control'], /must-revalidate/);
  assert.doesNotMatch(page.headers['cache-control'], /no-store/);
  assert.equal((page.body.match(/class="tile"/g) || []).length, library.count, 'every piece is in the first HTML');
  assert.doesNotMatch(page.body, /\{\{\w+\}\}/, 'no unfilled slots');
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
  assert.equal(JSON.parse(hashed.body).pieces.length, library.count);
  assert.doesNotMatch((await get(catalog.replace(library.version, 'oldoldoldold'))).headers['cache-control'], /immutable/);
  assert.equal((await get(`/studio/assets/_/${library.version}/constructor`)).status, 404);
  assert.match((await get('/studio/assets/licenses.txt')).body, /Permission is hereby granted/);
  listener.close();
  console.log('routes, caching and copy checks pass');
  process.exit(failed ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
