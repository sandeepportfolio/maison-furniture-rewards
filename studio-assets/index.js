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
const { mountAi, fromQuery, groundFrom } = require('./ai');

const ORIGIN = 'https://www.bookwithregent.com';
const BASE = '/studio/assets';
const SITE = path.join(__dirname, 'site');
const PIECES = path.join(__dirname, 'pieces');
const SIZES = ['s', 'w', 't', 'l'];
// How each tool connects to the library: [id, name, what to copy, where it goes, a link that does it in one press].
const MCP = ORIGIN + BASE + '/mcp';
const TOOLS = [
  ['claude-code', 'Claude Code', `claude mcp add --transport http regent-assets ${MCP}`, 'Run it in a terminal.'],
  ['claude', 'Claude', MCP, 'Settings, Connectors, Add custom connector. Paste this address.', 'https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Regent%20Studio%20Assets&connectorUrl=' + encodeURIComponent(MCP)],
  ['chatgpt', 'ChatGPT', MCP, 'Open chatgpt.com/plugins, press plus, choose Add custom MCP server. Paste this address.'],
  ['cursor', 'Cursor', JSON.stringify({ mcpServers: { 'regent-assets': { url: MCP } } }), 'Goes in .cursor/mcp.json.', 'cursor://anysphere.cursor-deeplink/mcp/install?name=regent-assets&config=' + encodeURIComponent(Buffer.from(JSON.stringify({ url: MCP })).toString('base64'))],
  ['vscode', 'VS Code', `code --add-mcp '${JSON.stringify({ name: 'regent-assets', type: 'http', url: MCP })}'`, 'Run it in a terminal.', 'vscode:mcp/install?' + encodeURIComponent(JSON.stringify({ name: 'regent-assets', type: 'http', url: MCP }))],
  ['codex', 'Codex', `codex mcp add regent-assets --url ${MCP}`, 'Run it in a terminal.'],
  ['shadcn', 'shadcn', `npx shadcn@latest add ${ORIGIN}${BASE}/r/icon-bell.json`, 'Swap icon-bell for any piece.']
];
const EAGER = 8; // tiles whose code ships inside the first HTML response

// The library has three rooms. Each has its own page, its own data file and its own
// opening, so opening one never downloads the other. A shelf picks its room in shelves.json.
const ROOMS = {
  glass: {
    path: BASE, name: 'Glass', files: '', hero: ['glass-stack', 'cube-core'], strip: 0,
    title: 'Animated components, backgrounds and glass illustrations | Regent Studio',
    describe: n => `${n} animated components, backgrounds and isometric glass illustrations you can recolor and copy as a prompt or as code. Free, from Regent Studio.`,
    intro: n => `${n} moving pieces for your website. Change the words, copy, and paste into the AI tool you build with. Free, no account.`,
    headline: 'Animated components, ready for your site.',
    lead: n => `${n} live pieces in soft glass. Every one is free, and there is no account to make.`,
    share: 'share-studio-assets.png', shareAlt: 'The sentence “Add a glass stack to my site, in cobalt” beside a floating glass stack, a glass bakery and a glass music player.'
  },
  flat: {
    path: BASE + '/flat', name: 'Flat', files: 'flat-', strip: 2, fonts: ['monasans'],
    // The line of pieces the room opens on. It starts with the first and goes on into the rest.
    hero: ['slab-sales', 'signal-timer', 'bright-stay', 'signal-forecast', 'slab-menu', 'bright-player', 'signal-slots', 'slab-table', 'bright-sheet', 'signal-price', 'slab-tabs', 'bright-crowd', 'signal-stay', 'bright-chat', 'slab-stay'],
    title: 'Three flat UI kits and moving icons | Regent Studio',
    describe: n => `Three flat UI kits and a set of moving icons: ${n} working components you can recolor and copy as a prompt or as code. Free, from Regent Studio.`,
    intro: n => `Three UI kits and a set of moving icons, ${n} pieces in all. Swipe to one you like, change the words, copy, and paste into the AI tool you build with. Free, no account.`,
    headline: 'Flat UI kits that move and work.',
    lead: n => `Three matching kits and a set of moving icons, ${n} live pieces in all. Free, with no account to make.`,
    share: 'share-studio-assets-flat.png', shareAlt: 'The sentence “Add a Slab table booking to my site, in black on coral” beside flat components: a table booking, a focus timer and a trip sheet.'
  },
  soft: {
    path: BASE + '/soft', name: 'Soft', files: 'soft-', strip: 2, fonts: ['inter'],
    // A soft piece is pressed out of the page it stands on, so the page behind it always has the color of the card.
    melt: true,
    hero: ['soft-onboarding', 'soft-player', 'soft-code'],
    title: 'Soft UI components, whole flows and icons | Regent Studio',
    describe: n => `A soft UI kit: ${n} working components, whole flows and icons, by day and by night, that you can recolor and copy as a prompt or as code. Free, from Regent Studio.`,
    intro: n => `One soft UI kit, ${n} pieces in all: whole flows, controls, cards and icons, by day and by night. Swipe to one you like, change the words, copy, and paste into the AI tool you build with. Free, no account.`,
    headline: 'Soft UI, pressed out of the page.',
    lead: n => `Whole flows, controls, cards and icons that sink, rise and glow. ${n} live pieces, by day and by night. Free, with no account to make.`,
    share: 'share-studio-assets-soft.png', shareAlt: 'The sentence “Add a soft onboarding to my site, in coral on off-white” beside soft raised components: an onboarding card, a code screen and a player.'
  }
};

// Named stage grounds. The lights share one lightness and the darks another, so any
// two can sit side by side on the wall. Text on them is worked out by words.inkOf.
const GROUNDS = {
  paper: '#E9E5DC', card: '#F1F1EE', ink: '#17171C', night: '#1C2148', cobalt: '#2B3FDB',
  sky: '#A9D3F7', blush: '#FFC4BC', leaf: '#C2E394', clay: '#DB8E5C', ember: '#FF6F4D',
  mint: '#93E5C0', butter: '#FFDB72', plum: '#551539', pine: '#0D3D2C', lilac: '#CBC2FF',
  fog: '#C3CFDF', sand: '#F2CB9C', brick: '#B8305C', mist: '#DBD9E3'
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
    frame: meta.fill ? null : meta.frame, phone: meta.phone || undefined, least: meta.least || undefined, fill: !!meta.fill, webgl: !!meta.webgl, sharp: !meta.fill && !/^icon-/.test(id) && !PLACES.test(js) && !BOXES.test(css) && !ROOTS.test(html + js) || undefined,
    ground: GROUNDS[meta.ground] || meta.ground || GROUNDS.paper,
    controls, demo: meta.demo || null, credit: meta.credit || null, hands: HANDS.test(html + js) || undefined,
    css: css.trim(), html, js: js.trim(), props,
    melt: !!plan.melt || undefined,
    // How the piece is said in a sentence: "a glass cube", "a folding map button".
    say: meta.say || (plan.say && plan.say[id]) || '', noun: plan.noun || '', nounAlways: !!plan.always
  };
}
function textOf(html, key) {
  const found = html.match(new RegExp('data-edit="' + key + '"[^>]*>([^<]*)<'));
  if (!found) throw new Error(`text control ${key} has no data-edit="${key}" element`);
  return found[1].trim();
}

/** What a hand can use: a part to press, or a listener for a press. */
// Safari draws a part with frost, depth or motion at its own size and enlarges the picture, so it is blurred in the editor. A piece can be drawn large
// instead, with `zoom` (see .sharp in app.css), when its styles know no container and mix no % with px in a gradient, no `<svg>` hands a line width down, and its script reads no other places
// than getBoundingClientRect (which app.js sets right) and the sizes from before the zoom, like offsetWidth. The flat icons are one drawing each and sharp anyway.
const PLACES = /(?:offset|page|screen|layer)[XY]\b|getClientRects|createRange|IntersectionObserver|inner(?:Width|Height)\b/;
const BOXES = /@container|container-type|\d(?:cq[whib]|cqmin|cqmax|[sld]?v[wh]|vmin|vmax)\b|gradient\([^;{}]*calc\([^()]*%[^()]*px/;
const ROOTS = /<svg[^>]*\s(?:stroke-width|font-size|letter-spacing)=/;
const HANDS = /<(?:a|button|input|select|textarea|summary|label)\b|tabindex="0"|role="(?:button|switch|slider|radio|option|tab|checkbox|menuitem|spinbutton)"|addEventListener\('(?:pointerdown|mousedown|click)'/;

/** One way to say what is an icon, in any room. */
const ICON_ID = /^(?:soft-)?icon-/;

function readLibrary({ log = console.warn } = {}) {
  const plan = JSON.parse(fs.readFileSync(path.join(__dirname, 'shelves.json'), 'utf8'));
  const shelves = [];
  for (const shelf of plan) {
    const room = ROOMS[shelf.room] ? shelf.room : 'glass'; shelf.melt = ROOMS[room].melt;
    const dir = path.join(PIECES, shelf.id);
    const ids = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^[a-z0-9-]+\.html$/.test(f)).map(f => f.slice(0, -5)).sort() : [];
    const order = [...(shelf.order || []).filter(id => ids.includes(id)), ...ids.filter(id => !(shelf.order || []).includes(id))];
    const pieces = [];
    for (const id of order) {
      // One bad file must never take the booking site down with it.
      try { pieces.push(parsePiece(fs.readFileSync(path.join(dir, id + '.html'), 'utf8'), id, shelf.id, shelf)); }
      catch (error) { log(`[studio-assets] skipped ${shelf.id}/${id}: ${error.message}`); }
    }
    if (pieces.length) shelves.push({ id: shelf.id, room, layout: shelf.layout || 'quilt', kit: shelf.kit ? { id: shelf.id, name: shelf.title, ...shelf.kit } : null, title: shelf.title, short: shelf.short || shelf.title, add: shelf.add || shelf.title, ground: GROUNDS[shelf.ground] || shelf.ground || GROUNDS.paper, blurb: shelf.blurb, find: [shelf.title, shelf.find].filter(Boolean).join(' '), pieces });
  }
  return shelves;
}

/** The UI kits: one for a shelf of the flat room, one for all the shelves of the soft room together. */
function kitsOf(shelves, log = console.warn) {
  const kits = new Map();
  for (const shelf of shelves) if (shelf.kit) {
    const { id, name, blurb } = shelf.kit;
    if (!kits.has(id)) kits.set(id, { id, title: name, blurb: blurb || shelf.blurb, at: `${ROOMS[shelf.room].path.slice(BASE.length)}`, spot: name === shelf.title ? '#' + shelf.id : '', rules: guideOf(id, log), pieces: [] });
    kits.get(id).pieces.push(...shelf.pieces);
  }
  return [...kits.values()];
}
/** The written rules of a UI kit: what an AI needs to build more in the same style. */
function guideOf(id, log) {
  try { return fs.readFileSync(path.join(__dirname, 'kits', id + '.md'), 'utf8').trim(); }
  catch (error) { log(`[studio-assets] no rules for ${id}: ${error.message}`); return ''; }
}

/** The desktop frame: Astryx components, drawn ahead of time by studio-assets/shell. Phones never load its styles. */
const SHELL = JSON.parse(fs.readFileSync(path.join(SITE, 'shell.json'), 'utf8'));
const fill = (text, slots) => text.replace(/\{\{([\w:@-]+)\}\}/g, (all, key) => slots[key] ?? (key.startsWith('icon:') ? SHELL.icons[key.slice(5)] : all));

/** The header changes color with every piece, so the logo wears its own tile there. */
const MARK = fs.readFileSync(path.join(__dirname, '../public/images/studio/regent-icon.svg'), 'utf8').trim().replace('<svg ', '<svg class="brand-mark" width="30" height="30" aria-hidden="true" focusable="false" ').replace(/(id="|url\(#)r/g, '$1rm-');

function shadowTemplate(piece, shadowCss) {
  return `<template shadowrootmode="open"><style>${shadowCss}</style><style>${words.shownCss(piece)}</style>${piece.html}</template>`;
}
const host = (piece, inner) => `<div class="host${piece.fill ? ' fill' : ''}${piece.sharp ? ' sharp' : ''}"${piece.frame ? ` style="${words.frameCss(piece)}"` : ''} aria-hidden="true">${inner}</div>`;
/** A ground and the text colors that belong on it. */
const tone = ground => { const { ink, soft, pill } = words.inkOf(ground.toLowerCase()); return `--g:${ground};--i:${ink};--s:${soft};--p:${pill}`; };
/** The bar with the shelves wears the color of the first one until somebody scrolls (markShelf in app.js). */
const barTone = ground => { const { ink, soft } = words.inkOf(ground.toLowerCase()); return `--bg:${ground};--bi:${ink};--bs:${soft}`; };
const COPY = '<svg viewBox="0 0 20 20" aria-hidden="true"><path class="sheets" d="M7.5 7.5h8v8h-8zM12.5 7.5v-3h-8v8h3"/><path class="tick" d="M4.5 10.5l3.8 3.8 7.2-8"/></svg>';
/** On a desktop every row is one height and a wide piece takes two places. For each number of columns, this picks
 *  the pieces that go wide: the widest ones, and as many as it takes for the shelf to end on a full row. */
function widePlaces(pieces) {
  const shape = p => p.fill ? { w: 2.8, l: 1.8 }[p.size] || .5 : p.frame[0] / p.frame[1];
  const order = pieces.map((p, i) => ({ i, by: shape(p) })).sort((a, b) => b.by - a.by || a.i - b.i), natural = order.filter(x => x.by > 1.7).length;
  const out = pieces.map(() => []);
  for (const cols of [2, 3, 4, 5, 6]) {
    const full = order.map((_, k) => k).concat(order.length).filter(k => (pieces.length + k) % cols === 0);
    const count = full.sort((a, b) => Math.abs(a - natural) - Math.abs(b - natural))[0] ?? natural;
    order.slice(0, count).forEach(x => out[x.i].push(cols));
  }
  return out.map(cols => cols.join(' '));
}

/** Icon tiles are narrow, and people look for the noun: icon-coffee reads "Coffee". Under a kit's own heading its name need not be said again. */
const shortName = (piece, small, kit) => small ? piece.id.replace(ICON_ID, '').replace(/^./, c => c.toUpperCase()).replace(/-/g, ' ') : kit ? piece.name.replace(`${kit} `, '').replace(/^./, c => c.toUpperCase()) : piece.name;
function tile(piece, layout, eager, shadowCss, small, kit, solid) {
  const name = shortName(piece, small, kit), edit = `<button class="edit" type="button"${kit ? '' : ' tabindex="-1"'} aria-label="Customize ${esc(piece.name)}">${words.icon('tune')}<span>Customize</span></button>`;
  return `<article class="tile${solid ? ' solid' : ''}${piece.hands ? ' own' : ''}" data-id="${piece.id}" data-c4="${layout.c4}" data-c3="${layout.c3}" data-c2="${layout.c2}"${layout.wide ? ` data-wide="${layout.wide}"` : ''} style="${tone(piece.ground)}${piece.phone ? `;--ph:${piece.phone[1]}` : ''}">` +
    `<div class="stage">${host(piece, eager ? shadowTemplate(piece, shadowCss) : '')}</div>${small ? edit : ''}` +
    `<div class="cap"><h3><a href="${BASE}/${piece.id}">${esc(name)}</a></h3>${small ? '' : edit}` +
    `<button class="copy" type="button" aria-label="Copy the prompt for ${esc(piece.name)}">${kit ? '' : COPY}${small ? '' : '<span class="txt">Copy</span>'}</button></div></article>`;
}
/** The sentence as HTML. The words that can change are real links and buttons. */
const sayHtml = (parts, piece, live) => words.say(parts, live, `${BASE}/${piece.id}`);

function build({ only, quick } = {}) {
  let shelves = readLibrary();
  if (only) shelves = shelves.map(s => ({ ...s, pieces: s.pieces.filter(p => only.includes(p.id)) })).filter(s => s.pieces.length);
  const all = shelves.flatMap(s => s.pieces), kits = kitsOf(shelves);
  const byId = new Map(all.map(p => [p.id, p]));

  const read = name => fs.readFileSync(path.join(SITE, name), 'utf8');
  // A name the page gives to one of its variables would reach into every piece. So a name that both use begins empty there, as on anybody else's page.
  // The class is needed: in Chrome a bare :host is also true inside every copy that <use> draws, and would empty the names a piece hands to it.
  // :where() is needed too: it keeps the rule as weak as the piece's own first rule, which comes later and so wins.
  const named = text => new Set(text.match(/--[a-zA-Z][\w-]*/g)), theirs = named(all.map(p => p.css + p.html + p.js).join('\n'));
  const shared = [...named(read('app.css') + read('shell.css'))].filter(name => theirs.has(name)).sort();
  const shadowCss = read('shadow.css').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s*\n\s*/g, '') + `:host(:where(.host))>*{${shared.map(name => name + ':initial').join(';')}}`;
  const files = {
    'app.css': { type: 'text/css; charset=utf-8', body: read('app.css') },
    'shell.css': { type: 'text/css; charset=utf-8', body: read('shell.css') },
    'early.js': { type: 'text/javascript; charset=utf-8', body: read('early.js') },
    'app.js': { type: 'text/javascript; charset=utf-8', body: read('prompt.js') + '\n' + read('app.js') }
  };
  for (const font of ['schibsted', 'funnelsans', 'monasans', 'gsflex', 'inter']) files[font + '.woff2'] = { type: 'font/woff2', body: fs.readFileSync(path.join(SITE, font + '.woff2')), raw: true };
  for (const [key, room] of Object.entries(ROOMS)) {
    const own = shelves.filter(s => s.room === key).flatMap(s => s.pieces);
    files[room.files + 'catalog.json'] = { type: 'application/json; charset=utf-8', body: JSON.stringify({ pieces: own.map(({ props, js, ...p }) => ({ ...p, js })), styles: Object.fromEntries(kits.filter(k => k.at === room.path.slice(BASE.length)).map(k => [k.id, words.style(k, ORIGIN + BASE)])) }) };
    files[room.files + 'pieces.js'] = { type: 'text/javascript; charset=utf-8', body: '// Runs each piece’s own script against its preview instead of the page.\nself.RSA_PIECES={\n' +
      own.filter(p => p.js).map(p => `${JSON.stringify(p.id)}:function(document,requestAnimationFrame,cancelAnimationFrame,setTimeout,clearTimeout,setInterval,clearInterval){\n${p.js}\n}`).join(',\n') + '\n};\n' };
  }
  // What a search looks through, for every room, so each one can point at matches in the others: a piece's own words, then the ones for its whole shelf.
  files['words.json'] = { type: 'application/json; charset=utf-8', body: JSON.stringify(Object.fromEntries(Object.keys(ROOMS).map(key => [key, shelves.filter(s => s.room === key).flatMap(s => s.pieces.map(p => [p.id, [p.name, words.callOf(p), p.about, ...p.tags, s.title].join(' ').toLowerCase(), s.find.toLowerCase()]))]))) };
  // Every file is addressed by its own contents, so a change to one piece never makes anyone fetch the rest again.
  const url = name => `${BASE}/_/${files[name].v}/${name}`;
  for (const file of Object.values(files).sort((x, y) => !!y.raw - !!x.raw)) {
    if (!file.raw) file.body = file.body.replace(/\/studio\/assets\/_\/\{\{v\}\}\/([\w.-]+)/g, (_, name) => url(name));
    file.v = sha(file.body);
    file.body = Buffer.from(file.body);
    if (!file.raw) {
      file.br = zlib.brotliCompressSync(file.body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quick ? 2 : 9 } });
      file.gzip = zlib.gzipSync(file.body, { level: 9 });
    }
  }
  const version = sha(Object.values(files).map(f => f.v).join('') + read('page.html') + read('shell.json') + shadowCss + fs.readFileSync(__filename, 'utf8'));

  const rooms = {};
  for (const [key, plan] of Object.entries(ROOMS)) {
    const own = shelves.filter(s => s.room === key), pieces = own.flatMap(s => s.pieces);
    if (!pieces.length) continue;
    let seen = 0;
    const wall = own.map(shelf => {
      const base = shelf.pieces.map(p => p.size), fit = cols => shelf.layout === 'quilt' ? words.fitSizes(base, cols) : base;
      const c4 = fit(4), c3 = fit(3), c2 = fit(2), wide = shelf.layout === 'quilt' ? widePlaces(shelf.pieces) : [];
      return `<section class="shelf ${shelf.layout}${shelf.layout === 'icons' && shelf.pieces.length % 5 === 1 ? ' four' : ''}"${shelf.layout === 'quilt' ? '' : ` style="${tone(shelf.ground)}"`} id="${shelf.id}" aria-labelledby="h-${shelf.id}" data-title="${esc(shelf.title)}" data-find="${esc(shelf.find)}"><header class="shelf-head" style="${tone(shelf.ground)}"><h2 id="h-${shelf.id}"><span class="call">${esc(shelf.add)}</span><span class="name">${esc(shelf.title)} <small>${shelf.pieces.length}</small></span></h2><div><p>${esc(shelf.blurb)}</p>${shelf.kit ? `<button class="copy" type="button" data-style="${shelf.kit.id}"><span class="txt">Copy the style</span></button>` : ''}</div></header><div class="grid">` +
        shelf.pieces.map((p, i) => tile(p, { c4: c4[i], c3: c3[i], c2: c2[i], wide: wide[i] }, seen++ < (plan.strip ? 0 : EAGER), shadowCss, shelf.layout === 'icons', shelf.kit && shelf.kit.name, plan.melt && p.ground.toLowerCase() !== shelf.ground.toLowerCase())).join('') + '</div></section>';
    }).join('\n');
    rooms[key] = { ...plan, key, wall, pieces, shelves: own, count: pieces.length, props: pieces.map(p => p.props).filter(Boolean).join('\n'), hero: plan.hero.map(id => byId.get(id)).find(Boolean) || pieces[0] };
    if (plan.strip) { const first = plan.hero.map(id => byId.get(id)).filter(Boolean); const ends = first.slice(-plan.strip); // the line has no ends, so these stand to the left of the first
      rooms[key].line = [...first.slice(0, -plan.strip), ...pieces.filter(p => !first.includes(p)), ...ends];
      rooms[key].hero = rooms[key].line[0]; } // the one in the middle, so the sentence is about it from the first paint on
  }
  const page = read('page.html').replace('{{shellopen}}', () => fill(SHELL.open, { mark: MARK.replace(/rm-/g, 'rw-') })).replace('{{shellclose}}', () => SHELL.close).replace('{{hello}}', () => SHELL.intro).replace('{{steps}}', () => SHELL.steps);
  const count = all.length;
  /** The flat and the soft room open on a line of pieces. The nearest few are drawn before any script runs. */
  function strip(room) {
    const line = room.line, n = line.length, at = words.along(line, false), small = words.along(line, true);
    return `<div class="strip" id="strip">` + Array.from({ length: Math.min(n, 2 * room.strip + 1) }, (_, i) => i - Math.min(room.strip, (n - 1) >> 1)).map(k => {
      const p = line[(k % n + n) % n];
      return `<div class="slot${ICON_ID.test(p.id) ? ' icon' : ''}${p.melt && p.ground.toLowerCase() !== room.hero.ground.toLowerCase() ? ' solid' : ''}" data-id="${p.id}" data-at="${k}" style="--x:${at(k)};--px:${small(k)};${p.melt ? `--sg:${p.ground};` : ''}${words.slotCss(p)}">${host(p, shadowTemplate(p, shadowCss))}</div>`;
    }).join('') + '</div>';
  }

  function render(piece, missing, name = piece ? shelves.find(s => s.id === piece.shelf).room : 'glass') {
    const room = rooms[name] || Object.values(rooms)[0], hero = room.hero, others = Object.values(rooms).filter(r => r !== room);
    const canonical = ORIGIN + (piece ? `${BASE}/${piece.id}` : room.path);
    const title = piece ? `${piece.name}: animated component by Regent Studio` : room.title;
    const description = room.describe(room.count);
    const summary = piece ? `${piece.about} Recolor it, then copy the prompt or the code.` : description;
    const ld = piece
      ? { '@context': 'https://schema.org', '@type': 'SoftwareSourceCode', name: piece.name, description: piece.about, url: canonical, programmingLanguage: ['HTML', 'CSS'].concat(piece.js ? ['JavaScript'] : []), isPartOf: { '@type': 'CollectionPage', name: 'Regent Studio Assets', url: ORIGIN + room.path } }
      : { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'Regent Studio Assets', description, url: canonical, publisher: { '@type': 'Organization', name: 'Regent Studio', url: ORIGIN + '/studio', logo: ORIGIN + '/images/studio/regent-studio-mark.png' } };
    const shelf = piece && shelves.find(s => s.id === piece.shelf);
    const bench = piece ? words.frame({
      host: host(piece, shadowTemplate(piece, shadowCss)), kind: words.kindOf(piece), name: esc(shortName(piece, shelf.layout === 'icons', shelf.kit && shelf.kit.name)), title: esc(piece.name), about: esc(piece.about), motion: esc(piece.motion),
      say: sayHtml(words.sentence(piece, {}, piece.ground), piece, false), text: esc(words.prompt(piece)), more: `<noscript><p><a href="${room.path}">See the whole library</a></p></noscript>`
    }) : '';
    const opening = words.lead(hero, {}, hero.ground);
    const slots = {
      title: esc(title), description: esc(summary), canonical, robots: missing ? '<meta name="robots" content="noindex">' : '',
      css: url('app.css'), shellcss: url('shell.css'), js: url('app.js'), pieces: url(room.files + 'pieces.js'), catalog: url(room.files + 'catalog.json'),
      fonts: ['schibsted', ...(room.fonts || [])].map(f => `<link rel="preload" href="${url(f + '.woff2')}" as="font" type="font/woff2" crossorigin>`).join('\n'), ld: inlineJson(ld), props: room.props, share: `${ORIGIN}/images/studio/${room.share}`, sharealt: esc(room.shareAlt),
      early: `<script src="${url('early.js')}"${piece ? ` data-piece="${piece.id}"` : ''}></script>`, still: words.icon('pause'), bartone: barTone(room.shelves[0].ground),
      mark: MARK, wall: room.wall, home: room.path, intro: esc(room.intro(room.count)),
      rooms: Object.values(rooms).map(r => `<a href="${r.path}"${r === room ? ' aria-current="page"' : ''}>${r.name}</a>`).join(''),
      headline: esc(room.headline), lead: esc(room.lead(room.count)), searchhint: `Search ${room.count} pieces`,
      roomitems: Object.values(rooms).map(r => fill(r === room ? SHELL.room.on : SHELL.room.off, { label: r.name, href: r.path })).join(''),
      sideitems: room.shelves.map(s => fill(SHELL.side, { label: esc(s.title), href: `${room.path}#${s.id}`, icon: SHELL.icons[s.id] || SHELL.icons['@any'], count: s.pieces.length }).replace('<a ', `<a data-side="${s.id}" `)).join(''),
      cats: room.shelves.map(s => `<a href="${room.path}#${s.id}" data-shelf="${s.id}" data-g="${s.ground}">${esc(s.short)}</a>`).join(''),
      opentone: tone(hero.ground), openground: hero.ground, openlong: String(words.plain(opening).length), opensay: sayHtml(opening, hero, true),
      openhost: room.strip ? strip(room) : host(hero, piece ? '' : shadowTemplate(hero, shadowCss)),
      next: others.map(r => `<a class="next" href="${r.path}" style="${tone(r.hero.ground)}"><span class="say">${sayHtml(words.lead(r.hero, {}, r.hero.ground), r.hero, false)}</span><b>${r.count} more in ${esc(r.name)}</b></a>`).join(''),
      over: others.map(r => `<a class="next over" data-room="${r.key}" href="${r.path}" hidden><span class="say"><span class="w"></span> <span></span></span><b>Show them</b></a>`).join('\n'),
      alttype: piece ? 'text/markdown' : 'text/plain', althref: ORIGIN + BASE + (piece ? `/${piece.id}.md` : '/llms.txt'),
      aitools: TOOLS.map(([id, name], i) => `<label><input type="radio" name="tool" value="${id}"${i ? '' : ' checked'}><span>${name}</span></label>`).join(''),
      ailines: TOOLS.map(([id, name, line, note, link]) => `<div data-for="${id}"><pre tabindex="0"><code>${esc(line)}</code></pre><p>${esc(note)}${link ? ` Or <a href="${esc(link)}"${/^https/.test(link) ? ' target="_blank" rel="noopener"' : ''}>add it to ${esc(name)} in one press</a>.` : ''}</p></div>`).join(''),
      themecolor: (piece || hero).ground, benchtone: piece ? tone(piece.ground) : '',
      benchopen: piece ? ' open' : '', bodyclass: `in-${room.key}${room.strip ? ' lined' : ''}${piece ? ' benched' : ''}`, bench,
      boot: inlineJson({ v: version, base: BASE, room: room.key, home: room.path, title: room.title, origin: ORIGIN, catalog: url(room.files + 'catalog.json'), words: url('words.json'), others: others.map(r => ({ key: r.key, name: r.name, path: r.path, tone: tone(r.hero.ground) })), shadow: shadowCss, piece: piece ? { ...piece, props: undefined } : null, hero: { ...hero, props: undefined }, line: room.line && room.line.map(p => p.id), grounds: Object.values(GROUNDS).map(g => g.toLowerCase()), missing: !!missing })
    };
    return page.replace(/\{\{(\w+)\}\}/g, (_, key) => slots[key] ?? '');
  }
  return { version, files, byId, shelves, kits, rooms, count, render, url };
}

function licenses(library) {
  const borrowed = [...library.byId.values()].filter(p => p.credit);
  return 'Regent Studio Assets\n' + ORIGIN + BASE + '\n\nPieces drawn by Regent Studio are free to use on any personal or commercial site.\n\n' +
    'These pieces are adapted from open-source work and keep its license:\n\n' +
    borrowed.map(p => `- ${p.name} (${BASE}/${p.id}): ${p.credit.by}, ${p.credit.url}, ${p.credit.license || 'MIT'} License${p.credit.copyright ? ', ' + p.credit.copyright : ''}`).join('\n') +
    '\n\n' + fs.readFileSync(path.join(__dirname, 'MIT.txt'), 'utf8') +
    '\n\nThe desktop frame of the page is drawn with Astryx (https://github.com/facebook/astryx), Copyright (c) Meta Platforms, Inc. and affiliates, under the same MIT License.' +
    '\n\nISC License\n\nCopyright (c) 2026 Lucide Icons and Contributors\n\n' + words.NOTICE.ISC +
    '\n\nThe typefaces on the page keep their own license:\n\n' + fs.readFileSync(path.join(SITE, 'OFL.txt'), 'utf8');
}

const HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  // Inline styles are how shadow previews are drawn. No inline or evaluated script runs.
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
};

function mountStudioAssets(app, { dev = false } = {}) {
  let library = build();
  const pages = new Map(); // id, or '/' and a room -> { etag, body, br, gzip }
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
    res.set({ ...HEADERS, 'Content-Type': type, 'Cache-Control': cache, Vary: /html|markdown/.test(type) ? 'Accept, Accept-Encoding' : 'Accept-Encoding', ETag: etag });
    if (status === 200 && req.headers['if-none-match'] && req.headers['if-none-match'].split(/\s*,\s*/).some(t => t.replace(/^W\//, '') === etag)) return res.status(304).end();
    const [encoding, body] = choose(req, item);
    if (encoding) res.set('Content-Encoding', encoding);
    res.status(status).set('Content-Length', String(body.length));
    return req.method === 'HEAD' ? res.end() : res.end(body);
  };
  const page = (req, res, lib, piece, missing, room = piece ? undefined : 'glass') => {
    const key = missing ? '?' : piece ? piece.id : '/' + room;
    let item = pages.get(key);
    if (!item) {
      const body = Buffer.from(lib.render(piece, missing, room));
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
  // Before the pages, because a page address also answers in markdown.
  mountAi(app, { base: BASE, origin: ORIGIN, paths: Object.values(ROOMS).map(r => r.path), fresh, send, sha });
  app.get([BASE, BASE + '/'], (req, res) => {
    if (req.path.endsWith('/')) return res.redirect(301, BASE + (req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : ''));
    return page(req, res, fresh(req), null);
  });
  for (const [key, room] of Object.entries(ROOMS)) if (key !== 'glass') app.get(room.path, (req, res, next) => {
    const lib = fresh(req);
    return lib.rooms[key] ? page(req, res, lib, null, false, key) : next();
  });
  // The prompt as plain text, with any settings in the address applied.
  app.get(`${BASE}/:id([a-z0-9-]+).txt`, (req, res) => {
    const piece = fresh(req).byId.get(req.params.id);
    const body = Buffer.from(piece ? words.prompt(piece, fromQuery(piece, req.query), groundFrom(piece, req.query)) + '\n' : 'No piece by that name. The library is at ' + ORIGIN + BASE + '\n');
    return send(req, res, { body }, 'text/plain; charset=utf-8', 'public, max-age=300, stale-while-revalidate=86400', `"${sha(body)}"`, piece ? 200 : 404);
  });
  app.get(`${BASE}/:id([a-z0-9-]+)`, (req, res) => {
    const lib = fresh(req);
    const piece = lib.byId.get(req.params.id);
    return page(req, res, lib, piece || null, !piece);
  });
  return { get library() { return library; }, sitemap: () => [...Object.values(library.rooms).map(r => ({ loc: r.path, priority: '0.7', changefreq: 'weekly' })), ...[...library.byId.keys()].map(id => ({ loc: `${BASE}/${id}`, priority: '0.4', changefreq: 'monthly' }))] };
}

module.exports = { mountStudioAssets, build, parsePiece, ROOMS, holes: words.holes, fitSizes: words.fitSizes, GROUNDS };
