'use strict';
// The library, for AI tools. A person copies; an assistant can use any of these instead:
//   /studio/assets/llms.txt         every piece in one plain list
//   /studio/assets/<id>.md          one piece: what it is, its settings, HTML and React
//   /studio/assets/r/<id>.json      a shadcn registry item: npx shadcn@latest add <that address>
//   /studio/assets/r/registry.json  the registry's index
//   /studio/assets/mcp              an MCP server with three read-only tools
//   /studio/assets/flat/<kit>.md    a whole UI kit: its rules, then every piece in it (the soft one is /soft/soft.md)
//   /studio/assets/SKILL.md         a skill file for coding assistants
// A page address answers in markdown too, when the caller asks for that ahead of HTML.
// Settings travel in the address (?c1=0f62fe&speed=1.5), the same way the editor's share links do.
const words = require('./site/prompt');

/** ?c1=0f62fe&speed=1.5 -> { '--c1': '#0f62fe', '--speed': 1.5 }. Colors may come with or without the #. */
function fromQuery(piece, query) {
  const given = {};
  for (const c of piece.controls) {
    const key = words.keyOf(c), short = key.replace(/^--/, ''), value = Object.hasOwn(query, short) ? query[short] : Object.hasOwn(query, key) ? query[key] : undefined;
    if (typeof value === 'string' || typeof value === 'number') given[key] = c.type === 'color' ? '#' + String(value).replace(/^#/, '') : value;
  }
  return words.clean(piece, given);
}
/** ?ground=1c2148 -> '#1c2148', the color behind the piece. A piece that fills its frame or melts into the page has none of its own. */
function groundFrom(piece, query) {
  const code = String(query.ground ?? '').replace(/^#/, '');
  return !piece.fill && !piece.melt && /^[0-9a-f]{6}$/i.test(code) ? '#' + code.toLowerCase() : undefined;
}
const settingLine = c => {
  const name = words.keyOf(c).replace(/^--/, '');
  const takes = c.type === 'color' ? 'six-digit hex' : c.type === 'range' ? `${c.min} to ${c.max}` : c.type === 'select' ? c.options.map(o => o.value).join(', ') : `text, up to ${c.max || 60} letters`;
  return `- \`${name}\` (${c.label}): ${takes}. Now ${String(c.value).replace(/^#/, '')}.`;
};

function mountAi(app, { base, origin, paths: ROOM_PATHS, fresh, send, sha }) {
  const home = origin + base;
  const plain = (req, res, body, type, status = 200) => {
    res.set({ 'Access-Control-Allow-Origin': '*', 'X-Robots-Tag': 'noindex' });
    return send(req, res, { body: Buffer.from(body) }, type, 'public, max-age=300, stale-while-revalidate=86400', `"${sha(body)}"`, status);
  };
  const MD = 'text/markdown; charset=utf-8', JSON_TYPE = 'application/json; charset=utf-8';
  const none = id => `No piece is called "${id}". Every piece is listed at ${home}/llms.txt\n`;

  const sheetOf = kit => `${home}${kit.at}/${kit.id}.md`;
  function list(lib) {
    const out = ['# Regent Studio Assets', '', `> ${lib.count} free animated components, backgrounds, illustrations and icons. Each is plain HTML and CSS, some with a small script, and needs no library.`, '',
      'Each link below is one piece as markdown: what it is, its settings, and its code as HTML and as React.', '',
      '- Change a setting in the address: `' + home + '/glass-stack.md?c1=0f62fe&speed=1.5`',
      '- Install one in a shadcn project: `npx shadcn@latest add ' + home + '/r/glass-stack.json`',
      '- Search and fetch pieces as tools: MCP server at `' + home + '/mcp` (streamable HTTP, no sign-in)',
      ...lib.kits.map(k => `- Build a whole site in the ${k.title} style: ${sheetOf(k)}`),
      '- Free on any site. Pieces adapted from open-source work say so in their code: ' + home + '/licenses.txt', ''];
    for (const room of Object.values(lib.rooms)) for (const shelf of room.shelves) out.push(`## ${shelf.title}`, '', shelf.blurb, '', ...shelf.pieces.map(p => `- [${p.name}](${home}/${p.id}.md): ${p.about}`), '');
    return out.join('\n');
  }
  function sheet(piece, values, ground) {
    return [`# ${piece.name}`, '', piece.about + ' ' + piece.motion, '', `Live: ${home}/${piece.id}`, `Install in a shadcn project: \`npx shadcn@latest add ${home}/r/${piece.id}.json\``, '',
      '## Settings', '', 'Add any of these to this address to get the code with them applied.', '', ...piece.controls.map(settingLine), '',
      '## HTML', '', words.prompt(piece, values, ground), '', '## React', '', '```tsx', words.react(piece, values).trim(), '```', ''].join('\n');
  }
  function item(piece, values, whole = true) {
    const file = `components/${piece.id}.tsx`;
    // registry:file, because the shadcn CLI rewrites a component's first lines and would drop the credit.
    return {
      name: piece.id, type: 'registry:component', title: piece.name, description: piece.about, author: 'Regent Studio <https://www.bookwithregent.com/studio>',
      files: [{ path: file, type: 'registry:file', target: `@components/${piece.id}.tsx`, ...(whole ? { content: words.react(piece, values) } : {}) }],
      ...(whole ? { $schema: 'https://ui.shadcn.com/schema/registry-item.json', docs: `Render <${words.nameFor(piece)} /> from components/${piece.id}. Its settings are the CSS variables at the top of the file. Change them at ${home}/${piece.id}` } : {}),
      categories: [piece.shelf], meta: { page: `${home}/${piece.id}` }
    };
  }

  const skill = lib => ['---', 'name: regent-studio-assets', 'description: Find and add free animated website components (buttons, cards, icons, backgrounds, loaders, filters, illustrations) and whole flat and soft UI kits written in plain HTML, CSS and JavaScript. Use when someone wants a polished animated piece on a web page.', '---', '',
    `1. Read ${home}/llms.txt and pick one piece.`, `2. Open its .md link. Add settings to the address to have them applied, for example ?c1=0f62fe&speed=1.5.`, '3. Copy the code as it is: HTML for a plain page, React for a React project.',
    '4. To change it later, change only the CSS variables on the outer class.', '5. Keep the credit comment and the prefers-reduced-motion rule.', `6. To build a whole page in one style, read a kit first: ${lib.kits.map(sheetOf).join(', ')}.`, ''].join('\n');

  // Coding assistants ask for markdown first. Browsers never do.
  app.get([base, ...Object.values(ROOM_PATHS), `${base}/:id([a-z0-9-]+)`], (req, res, next) => {
    if (!/text\/markdown/.test(req.headers.accept || '') || req.accepts(['text/html', 'text/markdown']) !== 'text/markdown') return next();
    const lib = fresh(req), piece = req.params.id && lib.byId.get(req.params.id);
    if (req.params.id && !piece) return next();
    return plain(req, res, piece ? sheet(piece, fromQuery(piece, req.query), groundFrom(piece, req.query)) : list(lib), MD);
  });
  app.get(`${base}/SKILL.md`, (req, res) => plain(req, res, skill(fresh(req)), MD));
  app.get(`${base}/llms.txt`, (req, res) => plain(req, res, list(fresh(req)), 'text/plain; charset=utf-8'));
  app.get(`${base}/r/registry.json`, (req, res) => {
    const lib = fresh(req);
    return plain(req, res, JSON.stringify({ $schema: 'https://ui.shadcn.com/schema/registry.json', name: 'regent', homepage: home, items: [...lib.byId.values()].map(p => item(p, {}, false)) }), JSON_TYPE);
  });
  app.get(`${base}/r/:id([a-z0-9-]+).json`, (req, res) => {
    const piece = fresh(req).byId.get(req.params.id);
    return piece ? plain(req, res, JSON.stringify(item(piece, fromQuery(piece, req.query))), JSON_TYPE) : plain(req, res, JSON.stringify({ error: 'Not found', message: none(req.params.id).trim() }), JSON_TYPE, 404);
  });
  for (const path of ROOM_PATHS) if (path !== base) app.get(`${path}/:kit([a-z0-9-]+).md`, (req, res) => {
    const kit = fresh(req).kits.find(k => k.id === req.params.kit && base + k.at === path);
    return plain(req, res, kit ? words.style(kit, home) + '\n' : none(req.params.kit), MD, kit ? 200 : 404);
  });
  app.get(`${base}/:id([a-z0-9-]+).md`, (req, res) => {
    const piece = fresh(req).byId.get(req.params.id);
    return plain(req, res, piece ? sheet(piece, fromQuery(piece, req.query), groundFrom(piece, req.query)) : none(req.params.id), MD, piece ? 200 : 404);
  });

  // ── MCP ──────────────────────────────────────────────────────────────────
  // Three read-only tools over public data: no sign-in, no session, nothing kept between calls.
  // It answers the stateless 2026-07-28 protocol and the older ones that begin with "initialize".
  const NOW = '2026-07-28', OLD = ['2025-11-25', '2025-06-18', '2025-03-26'], META = 'io.modelcontextprotocol/', LIMIT = 64 * 1024;
  const guide = 'Regent Studio Assets is a free library of animated web components, backgrounds, glass illustrations, flat and soft UI kits and moving icons. Call search_assets to find a piece, then get_asset for its code. To build several things that match, call get_style first: it returns the rules of a whole kit. Settings such as colors and speed can be passed to get_asset. Keep the credit comment in the code.';
  const serverInfo = { name: 'regent-studio-assets', title: 'Regent Studio Assets', version: '1.0.0', websiteUrl: home, icons: [{ src: new URL('/images/studio/regent-studio-mark.png', home).href, mimeType: 'image/png', sizes: ['512x512'] }] };
  const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  const tools = lib => [{
    name: 'search_assets', title: 'Search the library', annotations: readOnly,
    description: 'Find animated web components, backgrounds, illustrations, cards and icons by what they are or what they are for. Returns ids, descriptions and links. An empty query lists a shelf.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      query: { type: 'string', maxLength: 120, description: 'Plain words, for example "sales chart", "date filter" or "glass background".' },
      shelf: { type: 'string', enum: lib.shelves.map(s => s.id), description: 'Only look on this shelf.' },
      limit: { type: 'integer', minimum: 1, maximum: 50, default: 12 }
    } }
  }, {
    name: 'get_asset', title: 'Get a piece', annotations: readOnly,
    description: 'Get the code of one piece, with your settings already applied. HTML is self-contained. React is one component file with no dependencies.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['id'], properties: {
      id: { type: 'string', maxLength: 60, description: 'An id from search_assets, for example "slab-sales".' },
      format: { type: 'string', enum: ['html', 'react'], default: 'html' },
      settings: { type: 'object', additionalProperties: { type: ['string', 'number'] }, description: 'Setting names and values, for example {"c1": "#0f62fe", "speed": 1.5}. get_asset lists the settings each piece has.' }
    } }
  }, {
    name: 'get_style', title: 'Get a UI kit', annotations: readOnly,
    description: 'Get the rules of one UI kit (color, type, shape, motion) and the list of its ready-made pieces, so that everything you build next matches. Use it when someone wants a whole page or app in one style.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['kit'], properties: { kit: { type: 'string', enum: lib.kits.map(k => k.id), description: lib.kits.map(k => `${k.id}: ${k.blurb}`).join(' ') } } }
  }];
  function search(lib, { query = '', shelf, limit = 12 }) {
    const terms = String(query).toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length > 1).slice(0, 12).map(t => t.replace(/(ies|s)$/, m => m === 'ies' ? 'y' : ''));
    const scored = [];
    for (const s of lib.shelves) if (!shelf || s.id === shelf) for (const p of s.pieces) {
      const near = [p.name, p.id, ...p.tags].join(' ').toLowerCase(), far = [p.about, p.motion, s.title, s.find].join(' ').toLowerCase();
      const score = terms.reduce((n, t) => n + (words.says(near, t) ? 3 : words.says(far, t) ? 1 : 0), 0);
      if (score || !terms.length) scored.push({ score, p, s });
    }
    return scored.sort((a, b) => b.score - a.score).slice(0, Math.min(50, Math.max(1, Math.trunc(Number(limit)) || 12))).map(({ p, s }) => ({ id: p.id, name: p.name, about: p.about, shelf: s.id, settings: p.controls.map(c => words.keyOf(c).replace(/^--/, '')), page: `${home}/${p.id}` }));
  }
  const text = (body, more) => ({ content: [{ type: 'text', text: body }], ...more });
  function call(lib, name, args) {
    if (name === 'search_assets') {
      const found = search(lib, args);
      return text(found.length ? found.map(f => `${f.id}: ${f.name}. ${f.about} (${f.page})`).join('\n') : 'Nothing matches that. Try one plain word, or leave the query empty and pass a shelf.', { structuredContent: { results: found } });
    }
    if (name === 'get_style') { const kit = lib.kits.find(k => k.id === args.kit); return kit ? text(words.style(kit, home)) : text('No kit by that name. There are: ' + lib.kits.map(k => k.id).join(', ') + '.', { isError: true }); }
    const piece = lib.byId.get(String(args.id || ''));
    if (!piece) { const close = search(lib, { query: String(args.id || '').replace(/-/g, ' '), limit: 5 }); return text(`No piece has the id "${String(args.id || '').slice(0, 60)}".${close.length ? ' Close ones: ' + close.map(c => c.id).join(', ') + '.' : ' Call search_assets to find one.'}`, { isError: true }); }
    const values = fromQuery(piece, args.settings && typeof args.settings === 'object' ? args.settings : {}), react = args.format === 'react';
    return text([`${piece.name}: ${piece.about} ${piece.motion}`, `See it move: ${home}/${piece.id}`, '', 'Settings:', ...piece.controls.map(settingLine), '', ...piece.notes.map(n => 'Note: ' + n), '', react ? '```tsx' : '```html', (react ? words.react(piece, values) : words.code(piece, values)).trim(), '```'].join('\n'));
  }
  /** One JSON-RPC message in, [HTTP status, reply] out. */
  function answer(lib, message, headers) {
    const single = message && typeof message === 'object' && !Array.isArray(message) && message.jsonrpc === '2.0' && typeof message.method === 'string';
    const id = single && (typeof message.id === 'string' || typeof message.id === 'number') ? message.id : undefined;
    const fail = (status, code, text, data) => [status, { jsonrpc: '2.0', ...(id === undefined ? {} : { id }), error: { code, message: text, ...(data ? { data } : {}) } }];
    if (!single) return fail(400, -32600, 'Send one JSON-RPC 2.0 request.');
    const { method } = message, params = message.params && typeof message.params === 'object' ? message.params : {};
    if (message.id === undefined) return [202, null]; // a notification
    const asked = params._meta && params._meta[META + 'protocolVersion'], header = headers['mcp-protocol-version'], modern = asked !== undefined || header !== undefined && !OLD.includes(header);
    if (modern) {
      if (header !== asked) return fail(400, -32020, `Header mismatch: MCP-Protocol-Version is ${header ? `'${header}'` : 'missing'} and the body says ${asked ? `'${asked}'` : 'nothing'}`);
      if (asked !== NOW) return fail(400, -32022, 'Unsupported protocol version', { supported: [NOW, ...OLD], requested: asked });
      if (headers['mcp-method'] !== method) return fail(400, -32020, 'Header mismatch: Mcp-Method does not match the body');
      const coded = /^=\?base64\?(.*)\?=$/.exec(headers['mcp-name'] || '');
      if (method === 'tools/call' && (coded ? Buffer.from(coded[1], 'base64').toString() : headers['mcp-name']) !== params.name) return fail(400, -32020, 'Header mismatch: Mcp-Name does not match the body');
    }
    const done = (result, keep) => [200, { jsonrpc: '2.0', id, result: modern ? { resultType: 'complete', ...result, ...(keep ? { ttlMs: 3600000, cacheScope: 'public' } : {}), _meta: { [META + 'serverInfo']: serverInfo } } : result }];
    if (modern && method === 'server/discover') return done({ supportedVersions: [NOW], capabilities: { tools: {} }, instructions: guide }, true);
    if (!modern && method === 'initialize') return done({ protocolVersion: OLD.includes(params.protocolVersion) ? params.protocolVersion : OLD[0], capabilities: { tools: {} }, serverInfo, instructions: guide });
    if (!modern && method === 'ping') return done({});
    if (method === 'tools/list') return done({ tools: tools(lib) }, true);
    if (method === 'tools/call') return ['search_assets', 'get_asset', 'get_style'].includes(params.name) ? done(call(lib, params.name, params.arguments && typeof params.arguments === 'object' ? params.arguments : {})) : fail(200, -32602, 'Unknown tool: ' + String(params.name).slice(0, 60));
    return fail(modern ? 404 : 200, -32601, 'Method not found');
  }
  const body = req => new Promise((ok, no) => {
    if (req.body && typeof req.body === 'object') return ok(req.body); // the site's own parser got here first
    let size = 0; const parts = [];
    req.on('data', part => { size += part.length; if (size > LIMIT) { no(new Error('large')); req.destroy(); } else parts.push(part); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(parts).toString())); } catch (error) { no(error); } });
    req.on('error', no);
  });
  app.all(`${base}/mcp`, async (req, res) => {
    // Any real website may call it: the data is public and there is no cookie or login to borrow.
    if (req.headers.origin !== undefined && !/^https?:\/\/[^\s/]+$/.test(req.headers.origin)) return res.status(403).end();
    res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type, accept, authorization, mcp-protocol-version, mcp-method, mcp-name, mcp-session-id', 'Access-Control-Max-Age': '86400', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'POST') {
      // Someone opened the address in a browser: tell them what it is.
      if (req.method === 'GET' && /text\/html/.test(req.headers.accept || '')) return res.redirect(303, base + '#ai');
      return res.status(405).set('Allow', 'POST, OPTIONS').end();
    }
    let status, reply;
    try { [status, reply] = answer(fresh(req), await body(req), req.headers); }
    catch { [status, reply] = [400, { jsonrpc: '2.0', error: { code: -32700, message: 'That is not JSON this server can read.' } }]; }
    if (res.headersSent || res.destroyed) return undefined;
    return reply ? res.status(status).type('application/json').end(JSON.stringify(reply)) : res.status(status).end();
  });
}

module.exports = { mountAi, fromQuery, groundFrom };
