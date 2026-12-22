'use strict';
// Regent Studio Assets: the live component library at /studio/assets.
//
// Every piece is one file, studio-assets/pieces/<shelf>/<id>.html: a JSON comment,
// then the exact code a visitor copies. This module reads them once at boot,
// renders the wall as real HTML (the first tiles paint before any script runs) and
// serves the client under content-hashed URLs. See docs/studio-assets.md.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const words = require('./site/prompt');

const ORIGIN = 'https://www.bookwithregent.com';
const BASE = '/studio/assets';
const SITE = path.join(__dirname, 'site');
const PIECES = path.join(__dirname, 'pieces');
const SIZES = ['s', 'w', 't', 'l'];
const EAGER = 8; // tiles whose code ships inside the first HTML response

// Named stage grounds. The lights share one lightness and the darks another, so any
// two can sit side by side on the wall. Text on them is worked out by words.inkOf.
const GROUNDS = {
  paper: '#E9E5DC', card: '#F1F1EE', ink: '#17171C', night: '#1C2148', cobalt: '#2B3FDB',
  sky: '#A9D3F7', blush: '#FFC4BC', leaf: '#C2E394', clay: '#DB8E5C', ember: '#FF6F4D',
  mint: '#93E5C0', butter: '#FFDB72', plum: '#551539', pine: '#0D3D2C', lilac: '#CBC2FF',
  fog: '#C3CFDF', sand: '#F2CB9C', brick: '#B8305C'
};

const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inlineJson = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const sha = value => crypto.createHash('sha256').update(value).digest('hex').slice(0, 12);

/** Split one piece file into its settings and the three kinds of code. */
function parsePiece(source, id, shelf, plan = {}) {
  const head = source.match(/^\s*<!--\s*(\{[\s\S]*?\})\s*-->/);
  if (!head) throw new Error('missing the JSON comment at the top');
  const meta = JSON.parse(head[1]);
  const body = source.slice(head[0].length).trim();
  const css = (body.match(/<style>([\s\S]*?)<\/style>/) || [])[1];
  const js = (body.match(/<script>([\s\S]*?)<\/script>/) || [])[1] || '';
  const html = body.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<script>[\s\S]*?<\/script>/, '').trim();
  if (!css || !html) throw new Error('needs one <style> block and some markup');
  // Custom properties are global to a document and ignored inside a shadow root.
  const props = (css.match(/@property\s+--[\w-]+\s*\{[^}]*\}/g) || []).join('\n');
  const first = css.match(new RegExp('\\.' + id + '\\s*\\{([^}]*)\\}'));
  const controls = (meta.controls || []).map(control => {
    if (control.type === 'text') return { ...control, value: textOf(html, control.key) };
    const found = first && first[1].match(new RegExp('(?:^|[;\\s])' + control.var + '\\s*:\\s*([^;]+);'));
    if (!found) throw new Error(`control ${control.var} has no default on .${id}`);
    const raw = found[1].trim();
    return { ...control, value: control.type === 'range' ? parseFloat(raw) : raw };
  });
  return {
    id, shelf, name: meta.name, about: meta.about, motion: meta.motion, notes: meta.notes || [],
    tags: meta.tags || [], size: SIZES.includes(meta.size) ? meta.size : 's',
    frame: meta.fill ? null : meta.frame, fill: !!meta.fill, webgl: !!meta.webgl,
    ground: GROUNDS[meta.ground] || meta.ground || GROUNDS.paper,
    controls, demo: meta.demo || null, credit: meta.credit || null,
    css: css.trim(), html, js: js.trim(), props,
    // How the piece is said in a sentence: "a glass cube", "a folding map button".
    say: meta.say || (plan.say && plan.say[id]) || '', noun: plan.noun || '', nounAlways: !!plan.always
  };
}
function textOf(html, key) {
  const found = html.match(new RegExp('data-edit="' + key + '"[^>]*>([^<]*)<'));
  if (!found) throw new Error(`text control ${key} has no data-edit="${key}" element`);
  return found[1].trim();
}

function readLibrary({ log = console.warn } = {}) {
  const plan = JSON.parse(fs.readFileSync(path.join(__dirname, 'shelves.json'), 'utf8'));
  const shelves = [];
  for (const shelf of plan) {
    const dir = path.join(PIECES, shelf.id);
    const ids = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^[a-z0-9-]+\.html$/.test(f)).map(f => f.slice(0, -5)).sort() : [];
    const order = [...(shelf.order || []).filter(id => ids.includes(id)), ...ids.filter(id => !(shelf.order || []).includes(id))];
    const pieces = [];
    for (const id of order) {
      // One bad file must never take the booking site down with it.
      try { pieces.push(parsePiece(fs.readFileSync(path.join(dir, id + '.html'), 'utf8'), id, shelf.id, shelf)); }
      catch (error) { log(`[studio-assets] skipped ${shelf.id}/${id}: ${error.message}`); }
    }
    if (pieces.length) shelves.push({ id: shelf.id, title: shelf.title, short: shelf.short || shelf.title, add: shelf.add || shelf.title, ground: GROUNDS[shelf.ground] || GROUNDS.card, blurb: shelf.blurb, find: [shelf.title, shelf.find].filter(Boolean).join(' '), pieces });
  }
  return shelves;
}

const MARK = '<svg class="brand-mark" viewBox="12 6 84 88" aria-hidden="true" focusable="false"><path fill-rule="evenodd" d="M14 22A14 14 0 0 1 28 8H52A30 30 0 0 1 77.5 53.8C80 70 85 84 93 92C76 92 62 82 55 68H36V81A11 11 0 0 1 14 81Z M36 27H52A11 11 0 0 1 52 49H36Z"/></svg>';
const HERO = ['glass-stack', 'cube-core']; // the piece the page opens with; the first one that exists

function shadowTemplate(piece, shadowCss) {
  return `<template shadowrootmode="open"><style>${shadowCss}</style><style>${piece.css}</style>${piece.html}</template>`;
}
const host = (piece, inner) => `<div class="host${piece.fill ? ' fill' : ''}"${piece.frame ? ` style="--w:${piece.frame[0]};--h:${piece.frame[1]}"` : ''} aria-hidden="true">${inner}</div>`;
/** A ground and the text colors that belong on it. */
const tone = ground => { const { ink, soft, pill } = words.inkOf(ground.toLowerCase()); return `--g:${ground};--i:${ink};--s:${soft};--p:${pill}`; };
function tile(piece, layout, eager, shadowCss) {
  return `<article class="tile" data-id="${piece.id}" data-c4="${layout.c4}" data-c3="${layout.c3}" data-c2="${layout.c2}" style="${tone(piece.ground)}">` +
    `<div class="stage">${host(piece, eager ? shadowTemplate(piece, shadowCss) : '')}</div>` +
    `<div class="cap"><h3><a href="${BASE}/${piece.id}">${esc(piece.name)}</a></h3>` +
    `<button class="copy" type="button" aria-label="Copy the sentence for ${esc(piece.name)}"><span class="txt">Copy</span></button></div></article>`;
}
/** The sentence as HTML. The words that can change are real links and buttons. */
const sayHtml = (parts, piece, live) => words.say(parts, live, `${BASE}/${piece.id}`);

function build({ only, quick } = {}) {
  let shelves = readLibrary();
  if (only) shelves = shelves.map(s => ({ ...s, pieces: s.pieces.filter(p => only.includes(p.id)) })).filter(s => s.pieces.length);
  const all = shelves.flatMap(s => s.pieces);
  const byId = new Map(all.map(p => [p.id, p]));

  const read = name => fs.readFileSync(path.join(SITE, name), 'utf8');
  const shadowCss = read('shadow.css').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s*\n\s*/g, '');
  const files = {
    'catalog.json': { type: 'application/json; charset=utf-8', body: JSON.stringify({ pieces: all.map(({ props, js, ...p }) => ({ ...p, js })) }) },
    'pieces.js': { type: 'text/javascript; charset=utf-8', body: '// Runs each piece’s own script against its preview instead of the page.\nself.RSA_PIECES={\n' +
      all.filter(p => p.js).map(p => `${JSON.stringify(p.id)}:function(document,requestAnimationFrame,cancelAnimationFrame,setTimeout,clearTimeout,setInterval,clearInterval){\n${p.js}\n}`).join(',\n') + '\n};\n' },
    'app.css': { type: 'text/css; charset=utf-8', body: read('app.css') },
    'app.js': { type: 'text/javascript; charset=utf-8', body: read('prompt.js') + '\n' + read('app.js') }
  };
  for (const font of ['schibsted', 'funnelsans']) files[font + '.woff2'] = { type: 'font/woff2', body: fs.readFileSync(path.join(SITE, font + '.woff2')), raw: true };
  const version = sha(Object.values(files).map(f => sha(f.body)).join('') + read('page.html') + shadowCss + fs.readFileSync(__filename, 'utf8'));
  // Fonts keep an address of their own, so a change to a piece never makes anyone fetch them again.
  for (const file of Object.values(files)) file.v = file.raw ? sha(file.body) : version;
  const url = name => `${BASE}/_/${files[name].v}/${name}`;
  for (const file of Object.values(files)) {
    file.body = Buffer.from(typeof file.body === 'string' ? file.body.replace(/\/studio\/assets\/_\/\{\{v\}\}\/([\w.-]+)/g, (_, name) => url(name)) : file.body);
    if (!file.raw) {
      file.br = zlib.brotliCompressSync(file.body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quick ? 2 : 9 } });
      file.gzip = zlib.gzipSync(file.body, { level: 9 });
    }
  }

  let seen = 0;
  const wall = shelves.map(shelf => {
    const base = shelf.pieces.map(p => p.size);
    const c4 = words.fitSizes(base, 4), c3 = words.fitSizes(base, 3), c2 = words.fitSizes(base, 2);
    return `<section class="shelf" id="${shelf.id}" aria-labelledby="h-${shelf.id}" data-find="${esc(shelf.find)}"><header class="shelf-head" style="${tone(shelf.ground)}"><h2 id="h-${shelf.id}">${esc(shelf.add)}</h2><p>${esc(shelf.blurb)}</p></header><div class="grid">` +
      shelf.pieces.map((p, i) => tile(p, { c4: c4[i], c3: c3[i], c2: c2[i] }, seen++ < EAGER, shadowCss)).join('') + '</div></section>';
  }).join('\n');
  const props = all.map(p => p.props).filter(Boolean).join('\n');
  const page = read('page.html');
  const count = all.length;
  const hero = HERO.map(id => byId.get(id)).find(Boolean) || all[0];
  const description = `${count} animated components, backgrounds and isometric glass illustrations you can recolor and copy as a prompt or as code. Free, from Regent Studio.`;

  function render(piece, missing) {
    const canonical = ORIGIN + BASE + (piece ? '/' + piece.id : '');
    const title = piece ? `${piece.name}: animated component by Regent Studio` : 'Animated components, backgrounds and glass illustrations | Regent Studio';
    const summary = piece ? `${piece.about} Recolor it, then copy the prompt or the code.` : description;
    const ld = piece
      ? { '@context': 'https://schema.org', '@type': 'SoftwareSourceCode', name: piece.name, description: piece.about, url: canonical, programmingLanguage: ['HTML', 'CSS'].concat(piece.js ? ['JavaScript'] : []), isPartOf: { '@type': 'CollectionPage', name: 'Regent Studio Assets', url: ORIGIN + BASE } }
      : { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'Regent Studio Assets', description, url: canonical, publisher: { '@type': 'Organization', name: 'Regent Studio', url: ORIGIN + '/studio' } };
    const bench = piece ? `<div class="bench-stage${piece.fill ? ' full' : ''}">${host(piece, shadowTemplate(piece, shadowCss))}</div>` +
      `<div class="bench-panel"><div class="bench-in"><h1 class="bench-name" style="--len:${words.plain(words.sentence(piece, {}, piece.ground)).length}">${sayHtml(words.sentence(piece, {}, piece.ground), piece, false)}</h1><p class="bench-about">${esc(piece.about)} ${esc(piece.motion)}</p><pre class="plain">${esc(words.prompt(piece))}</pre><p><a href="${BASE}">See the whole library</a></p></div></div>` : '';
    const opening = words.lead(hero, {}, hero.ground);
    const slots = {
      title: esc(title), description: esc(summary), canonical, robots: missing ? '<meta name="robots" content="noindex">' : '',
      css: url('app.css'), js: url('app.js'), pieces: url('pieces.js'), catalog: url('catalog.json'),
      font: url('schibsted.woff2'), ld: inlineJson(ld), props,
      count: String(count), mark: MARK, wall,
      cats: shelves.map(s => `<a href="${BASE}#${s.id}" data-shelf="${s.id}" data-g="${s.ground}">${esc(s.short)}</a>`).join(''),
      opentone: tone(hero.ground), openlong: String(words.plain(opening).length), opensay: sayHtml(opening, hero, true), openhost: host(hero, piece ? '' : shadowTemplate(hero, shadowCss)),
      themecolor: (piece || hero).ground, benchtone: piece ? tone(piece.ground) : '',
      benchopen: piece ? ' open' : '', bodyclass: piece ? 'benched' : '', bench,
      boot: inlineJson({ v: version, base: BASE, origin: ORIGIN, catalog: url('catalog.json'), shadow: shadowCss, piece: piece ? { ...piece, props: undefined } : null, hero: { ...hero, props: undefined }, grounds: Object.values(GROUNDS).map(g => g.toLowerCase()), missing: !!missing })
    };
    return page.replace(/\{\{(\w+)\}\}/g, (_, key) => slots[key] ?? '');
  }
  return { version, files, byId, shelves, count, render, url };
}

function licenses(library) {
  const borrowed = [...library.byId.values()].filter(p => p.credit);
  return 'Regent Studio Assets\n' + ORIGIN + BASE + '\n\nPieces drawn by Regent Studio are free to use on any personal or commercial site.\n\n' +
    'These pieces are adapted from open-source work and keep its license:\n\n' +
    borrowed.map(p => `- ${p.name} (${BASE}/${p.id}): ${p.credit.by}, ${p.credit.url}, ${p.credit.license || 'MIT'} License${p.credit.copyright ? ', ' + p.credit.copyright : ''}`).join('\n') +
    '\n\n' + fs.readFileSync(path.join(__dirname, 'MIT.txt'), 'utf8') +
    '\n\nThe two typefaces on the page keep their own license:\n\n' + fs.readFileSync(path.join(SITE, 'OFL.txt'), 'utf8');
}

const HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  // Inline styles are how shadow previews are drawn. No inline or evaluated script runs.
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
};

function mountStudioAssets(app, { dev = false } = {}) {
  let library = build();
  const pages = new Map(); // id or '' -> { etag, body, br, gzip }
  const fresh = req => {
    if (!dev) return library;
    const only = typeof req.query.only === 'string' ? req.query.only.split(',') : null;
    library = build({ only, quick: true }); pages.clear();
    return library;
  };
  const choose = (req, item) => {
    const accepts = String(req.headers['accept-encoding'] || '');
    if (item.br && /\bbr\b/.test(accepts)) return ['br', item.br];
    if (item.gzip && /\bgzip\b/.test(accepts)) return ['gzip', item.gzip];
    return [null, item.body];
  };
  const send = (req, res, item, type, cache, etag, status = 200) => {
    res.set({ ...HEADERS, 'Content-Type': type, 'Cache-Control': cache, Vary: 'Accept-Encoding', ETag: etag });
    if (status === 200 && req.headers['if-none-match'] && req.headers['if-none-match'].split(/\s*,\s*/).some(t => t.replace(/^W\//, '') === etag)) return res.status(304).end();
    const [encoding, body] = choose(req, item);
    if (encoding) res.set('Content-Encoding', encoding);
    res.status(status).set('Content-Length', String(body.length));
    return req.method === 'HEAD' ? res.end() : res.end(body);
  };
  const page = (req, res, lib, piece, missing) => {
    const key = missing ? '?' : piece ? piece.id : '';
    let item = pages.get(key);
    if (!item) {
      const body = Buffer.from(lib.render(piece, missing));
      item = { body, br: zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6 } }), gzip: zlib.gzipSync(body), etag: `"${sha(body)}"` };
      // Bounded: one entry for each known piece, plus the wall and the missing page.
      pages.set(key, item);
    }
    // Always revalidated, so a deploy shows at once; a repeat view costs a 304.
    // Never no-store: that would drop the page out of the back/forward cache.
    return send(req, res, item, 'text/html; charset=utf-8', 'public, max-age=0, must-revalidate', item.etag, missing ? 404 : 200);
  };

  app.get(`${BASE}/_/:v/:file`, (req, res, next) => {
    const lib = library;
    const file = Object.hasOwn(lib.files, req.params.file) ? lib.files[req.params.file] : null;
    if (!file) return next();
    // An old hash still gets the current file, uncached, so a tab left open
    // across a deploy keeps working.
    const current = req.params.v === file.v && !dev;
    return send(req, res, file, file.type, current ? 'public, max-age=31536000, immutable' : 'no-cache', `"${file.v}-${sha(req.params.file)}"`);
  });
  app.get(`${BASE}/licenses.txt`, (req, res) => {
    const body = Buffer.from(licenses(fresh(req)));
    return send(req, res, { body }, 'text/plain; charset=utf-8', 'public, max-age=3600', `"${sha(body)}"`);
  });
  app.get([BASE, BASE + '/'], (req, res) => {
    if (req.path.endsWith('/')) return res.redirect(301, BASE + (req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : ''));
    return page(req, res, fresh(req), null);
  });
  // The default prompt as plain text, for assistants that can open a link.
  app.get(`${BASE}/:id([a-z0-9-]+).txt`, (req, res) => {
    const piece = fresh(req).byId.get(req.params.id);
    const body = Buffer.from(piece ? words.prompt(piece) + '\n' : 'No piece by that name. The library is at ' + ORIGIN + BASE + '\n');
    return send(req, res, { body }, 'text/plain; charset=utf-8', 'public, max-age=300, stale-while-revalidate=86400', `"${sha(body)}"`, piece ? 200 : 404);
  });
  app.get(`${BASE}/:id([a-z0-9-]+)`, (req, res) => {
    const lib = fresh(req);
    const piece = lib.byId.get(req.params.id);
    return page(req, res, lib, piece || null, !piece);
  });
  return { get library() { return library; }, sitemap: () => [{ loc: BASE, priority: '0.7', changefreq: 'weekly' }, ...[...library.byId.keys()].map(id => ({ loc: `${BASE}/${id}`, priority: '0.4', changefreq: 'monthly' }))] };
}

module.exports = { mountStudioAssets, build, parsePiece, holes: words.holes, fitSizes: words.fitSizes, GROUNDS };
