// The content overlay on the public page (docs/ADMIN.md §3). The only file the page loads eagerly, so it imports
// nothing. With no content it costs one fetch and never walks the DOM. Values are written as text nodes and as
// allow-listed, validated attributes; never as markup.

// >>> shared with keys.js (keep the two copies identical; keys.test.mjs compares them)
/** Whitespace collapsed (no-break spaces included) and trimmed: the form every key is hashed from. */
const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

/** FNV-1a, 32 bit, over UTF-16 code units, in base36. */
function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

/**
 * A link target that may be written to the page: https://…, http://…, mailto:, tel:, #fragment or a path on this
 * site. Anything else (javascript:, data:, //other-host, control characters, backslashes) gives null.
 */
function safeUrl(v) {
  if (typeof v !== 'string') return null;
  v = v.trim();
  if (!v || v.length > 4000 || /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff\\]/.test(v)) return null;
  if (v[0] === '#') return v;
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(v);
  if (m) return /^(mailto|tel):/i.test(v) || /^https?:\/\/[^/\s]/i.test(v) ? v : null;
  return v.slice(0, 2) === '//' ? null : v;
}

/** The value to write for an allow-listed attribute, or null when the attribute or the value is refused. */
function cleanAttr(name, value, isDescription) {
  if (typeof value !== 'string' || value.length > 4000) return null;
  if (name === 'href') return safeUrl(value);
  if (name === 'content') return isDescription ? value : null;
  return /^(datetime|aria-label|title|alt|data-roll|data-num)$/.test(name) ? value : null;
}

/**
 * 3D lettering: the replacement for `def`, or `def` when there is none or it has a character the glyph set lacks
 * (A-Z, 0-9, & and space). `same` keeps the number of glyphs (the islands address the numerals digit by digit):
 * a shorter number is padded with zeros, anything else of another length is refused.
 */
function fitLabel(def, v, same) {
  if (typeof v !== 'string') return def;
  v = v.trim().toUpperCase();
  if (!/^[A-Z0-9& ]{1,32}$/.test(v)) return def;
  if (same) {
    const glyphs = (s) => s.replace(/ /g, '').length;
    if (glyphs(v) < glyphs(def) && /^\d+$/.test(v) && /^\d+$/.test(def)) v = v.padStart(def.length, '0');
    if (glyphs(v) !== glyphs(def)) return def;
  }
  return v;
}

/**
 * A content object with every known part present and of the right type; never throws. Settings the runtime does not
 * know are kept (the admin stores its own there), a countdown that is not a date is dropped.
 */
function clean(c) {
  const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  const arr = (x) => (Array.isArray(x) ? x : []);
  const ids = (x) => arr(x).filter((s) => typeof s === 'string');
  c = obj(c);
  const out = { v: 1, rev: (/^(number|string)$/.test(typeof c.rev) && Number(c.rev)) || 0, updatedAt: typeof c.updatedAt === 'string' && c.updatedAt.length <= 40 ? c.updatedAt : null, text: obj(c.text), attr: obj(c.attr), hide: obj(c.hide), lists: {}, world: { labels: obj(obj(c.world).labels) }, settings: {} };
  for (const id in obj(c.lists)) {
    const l = obj(c.lists[id]);
    out.lists[id] = {
      order: ids(l.order), removed: ids(l.removed),
      added: arr(l.added).filter((a) => a && typeof a.id === 'string' && /^[\w.:-]{1,64}$/.test(a.id)).map((a) => ({ id: a.id, cloneOf: typeof a.cloneOf === 'string' ? a.cloneOf : '' })),
    };
  }
  const s = obj(c.settings);
  for (const k in s) {
    const v = s[k];
    if (v == null || typeof v === 'object' || (k === 'countdown' && !(typeof v === 'string' && Number.isFinite(Date.parse(v))))) continue;
    out.settings[k] = v;
  }
  return out;
}

/** True when a cleaned content object changes nothing. */
function isEmpty(c) {
  for (const part of [c.text, c.attr, c.hide, c.lists, c.world.labels, c.settings]) for (const k in part) return false;
  return true;
}

/** What "the same published copy" means: revision and time stamp. */
const sig = (c) => `${c.rev || 0}|${c.updatedAt || ''}`;
// <<< shared with keys.js

const W = window, D = document;
const edit = new URLSearchParams(location.search).get('edit') === '1';   // the admin's preview frame
const HTML = 'http://www.w3.org/1999/xhtml', WA = 'https://wa.me/?text=';
const SKIP = { script: 1, style: 1, noscript: 1, template: 1 }, SCOPE = { section: 1, header: 1, footer: 1, nav: 1 };
const any = (o) => { for (const k in o) return true; return false; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let data = clean(null);   // the overlay in force
let applied = null;       // sig() of it; null until something has been applied
let ix = null;            // index of the page as served, built on first need
let dialogs = null;       // ids that scripts turn into dialogs (the menu): scopes from the start
let mo = null, amo = null;
const on = { text: new Set(), attr: new Map(), href: new Map(), hide: new Map(), lists: new Map(), head: null };   // what is patched now
const core = { on, tap: null, seen: edit ? new Set() : null };   // shared with edit.js
const done = new WeakMap();   // script-made text nodes we rewrote → what we wrote

const count = (base) => { const n = ix.seen.get(base) || 0; ix.seen.set(base, n + 1); return n ? base + '.' + n : base; };
const scopeId = (el) => (el.id && (SCOPE[el.localName] || el.getAttribute('role') === 'dialog' || dialogs.has(el.id)) ? el.id : '');

/* ------------------------------------------------------------------ the index */

/** Index the page as it was served: text units, elements and lists, in document order. */
function index() {
  if (ix) return ix;
  const texts = [], els = [], lists = [], byKey = new Map(), byNode = new WeakMap(), messy = /[^\S ]| {2}/;
  ix = { texts, els, lists, byKey, byNode, seen: new Map(), byEl: null, elKey: null, recOf: null, groups: null, listBy: null };
  dialogs = new Set(Array.from(D.querySelectorAll('[aria-haspopup="dialog"][aria-controls]'), (b) => b.getAttribute('aria-controls')));
  (function walk(parent, scope, list) {
    for (let n = parent.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) {
        const raw = n.nodeValue, txt = raw.trim();
        if (!txt) continue;
        const at = raw.indexOf(txt), odd = messy.test(txt), def = odd ? txt.replace(/[ \t\n\r\f]+/g, ' ') : txt, h = hash(odd ? norm(def) : def);
        const u = { key: count(scope + '/t:' + h), node: n, parent, scope, lead: raw.slice(0, at), trail: raw.slice(at + txt.length), def, h };
        texts.push(u); byKey.set(u.key, u); byNode.set(n, u);
      } else if (n.nodeType === 1) {
        const tag = n.localName;
        if (SKIP[tag] || n.hasAttribute('data-content-skip') || n.hasAttribute('data-unit')) continue;   // data-unit: the ticking countdown digits
        if (n.namespaceURI !== HTML) { if (tag !== 'svg' || n.querySelector('text')) walk(n, scope, null); continue; }   // drawings: lettering only
        const rec = { el: n, scope, t0: texts.length, t1: 0 };
        els.push(rec);
        if (tag === 'ol' || tag === 'ul') { rec.items = []; lists.push(rec); } else if (tag === 'li' && list) list.items.push(rec);
        walk(n, scopeId(n) || scope, rec.items ? rec : null);
        rec.t1 = texts.length;
      }
    }
  })(D.body, 'page', null);
  return ix;
}

/** The default text of an indexed element, as its key hashes it: its text units joined by single spaces. */
const textOf = (r) => { let s = ''; for (let i = r.t0; i < r.t1; i++) s += (s ? ' ' : '') + ix.texts[i].def; return norm(s); };

/**
 * Prepare element keys and list ids (one cheap pass, nothing hashed). Element keys are then worked out a group at a
 * time, a group being one tag in one scope, from the indexed defaults: so this can happen at any time after index().
 */
function keys() {
  if (ix.byEl) return;
  ix.byEl = new Map(); ix.elKey = new WeakMap(); ix.recOf = new WeakMap(); ix.groups = new Map(); ix.listBy = new Map();
  for (const r of ix.els) { const g = r.scope + '/e:' + r.el.localName, a = ix.groups.get(g); ix.recOf.set(r.el, r); if (a) a.push(r); else ix.groups.set(g, [r]); }
  ix.groups.set('page/e:meta', Array.from(D.querySelectorAll('meta[name],meta[property]'), (el) => ({ el, scope: 'page' })));
  const safe = (s) => String(s).replace(/[^\w.:-]/g, '-');
  for (const l of ix.lists) {
    const name = l.el.classList[0] || l.el.localName;
    l.id = count(name === l.scope + '__list' ? safe(l.scope) : (safe(l.scope) + '.' + safe(name)).slice(0, 56));
    ix.listBy.set(l.id, l);
  }
}
function group(g) {
  const list = ix.groups.get(g);
  if (!list || list.done) return;
  list.done = true;
  for (const r of list) {
    const el = r.el, tag = el.localName;
    const primary = tag === 'meta' ? el.getAttribute('name') || el.getAttribute('property') : el.id || (tag === 'a' && el.getAttribute('href')) || (tag === 'time' && el.getAttribute('datetime')) || textOf(r);
    const key = count(g + ':' + hash(norm(primary)));
    ix.byEl.set(key, el); ix.elKey.set(el, key);
  }
}
/** The element a key names, or undefined. */
function elOf(key) {
  key = String(key);
  let el = ix.byEl.get(key);
  const at = el ? -1 : key.lastIndexOf('/e:');
  if (at > 0) { group(key.slice(0, key.indexOf(':', at + 3))); el = ix.byEl.get(key); }
  return el;
}
/** The key of an element of the page as served, or undefined. */
function keyOfEl(el) {
  let key = ix.elKey.get(el);
  const r = key ? null : el.localName === 'meta' ? { scope: 'page' } : ix.recOf.get(el);
  if (r) { group(r.scope + '/e:' + el.localName); key = ix.elKey.get(el); }
  return key;
}
/** Ids of a list's own items (hash of their default text) and which of an item's texts is its number ("03"). */
function itemsOf(l) {
  if (l.ready) return l.items;
  const same = new Map();
  l.ready = true;
  l.items.forEach((it, pos) => {
    const h = hash(textOf(it)), n = same.get(h) || 0;
    same.set(h, n + 1); it.id = n ? h + '.' + n : h; it.num = -1;
    for (let i = it.t0; i < it.t1 && it.num < 0; i++) { const d = ix.texts[i].def; if (/^\d{1,3}$/.test(d) && +d === pos + 1) it.num = i - it.t0; }
  });
  return l.items;
}

/* ------------------------------------------------------------------ applying */

const put = (u, v) => { const s = u.lead + (v == null ? u.def : v) + u.trail; if (u.node.nodeValue !== s) u.node.nodeValue = s; };

function setTexts(want) {
  for (const k of on.text) if (typeof want[k] !== 'string') { const u = ix.byKey.get(k); if (u) put(u); }
  on.text = new Set();
  for (const k in want) { const u = ix.byKey.get(k); if (u && typeof want[k] === 'string') { put(u, want[k]); on.text.add(k); } }
}

/** Attributes back to their defaults, then (unless `want` is null) the wanted ones, each checked by cleanAttr(). */
function setAttrs(want) {
  on.attr.forEach((defs, el) => { for (const n in defs) { if (defs[n] == null) el.removeAttribute(n); else el.setAttribute(n, defs[n]); } });
  on.attr = new Map(); on.href = new Map();
  if (!want) return;
  const one = (el, name, value) => {
    const v = cleanAttr(name, value, el.matches('meta[name="description"]'));
    if (v == null) return;
    const defs = on.attr.get(el) || {};
    if (!(name in defs)) defs[name] = el.getAttribute(name);
    on.attr.set(el, defs); el.setAttribute(name, v);
    if (name === 'href') on.href.set(el, v);
  };
  if (typeof data.settings.share === 'string') D.querySelectorAll('a[href^="' + WA + '"]').forEach((a) => one(a, 'href', WA + encodeURIComponent(data.settings.share)));
  for (const k in want) { const el = elOf(k); if (el) for (const n in want[k]) one(el, n, want[k][n]); }
}

function setHides(want) {
  on.hide.forEach((was, el) => { el.hidden = was; });
  on.hide = new Map();
  for (const k in want) { const el = want[k] === true && elOf(k); if (el) { on.hide.set(el, el.hidden); el.hidden = true; } }
}

/** A copy of a list item with the default words of its source and fresh keys under `<listId>/<itemId>`. */
function copy(l, src, id) {
  const el = src.el.cloneNode(true), scope = l.id + '/' + id, seen = new Map(), pair = new Map(), keyList = [], elList = [], ids = {};
  const next = (base) => { const n = seen.get(base) || 0; seen.set(base, n + 1); return n ? base + '.' + n : base; };
  const a = D.createTreeWalker(src.el, 4), b = D.createTreeWalker(el, 4);
  for (let x = a.nextNode(), y = b.nextNode(); x && y; x = a.nextNode(), y = b.nextNode()) pair.set(x, y);
  const units = ix.texts.slice(src.t0, src.t1).map((u) => {
    const node = pair.get(u.node);
    if (!node) return null;
    const c = { key: next(scope + '/t:' + u.h), node, parent: node.parentNode, scope, lead: u.lead, trail: u.trail, def: u.def, h: u.h, item: id };
    put(c); ix.byKey.set(c.key, c); ix.byNode.set(node, c); keyList.push(c.key);
    return c;
  });
  const from = [src.el, ...src.el.querySelectorAll('*')];
  [el, ...el.querySelectorAll('*')].forEach((y, i) => {
    if (y.id) y.id = ids[y.id] = y.id + '-' + id;
    if (y.localName === 'details') y.removeAttribute('open');
    const k = keyOfEl(from[i]);
    if (!k) return;
    const key = next(scope + '/e:' + k.slice(k.indexOf('/e:') + 3).replace(/\.\d+$/, ''));
    ix.byEl.set(key, y); ix.elKey.set(y, key); elList.push(key);
  });
  el.querySelectorAll('[aria-labelledby]').forEach((y) => { const v = ids[y.getAttribute('aria-labelledby')]; if (v) y.setAttribute('aria-labelledby', v); });
  return { id, el, units, num: src.num, keys: keyList, els: elList };
}

/** Lists back to the page's own items in their own order, then each wanted state: add copies, remove, order, renumber. */
function setLists(want) {
  on.lists.forEach((st, l) => {
    st.made.forEach((c) => { c.el.remove(); c.keys.forEach((k) => ix.byKey.delete(k)); c.els.forEach((k) => ix.byEl.delete(k)); });
    st.nums.forEach((u) => put(u));
    if (st.total) { put(st.total); st.total.parent.setAttribute('data-roll', st.total.def); }
    l.el.append(...l.items.map((r) => r.el));
  });
  on.lists = new Map();
  for (const id in want) {
    const l = ix.listBy.get(id), st = want[id];
    if (!l || !l.items.length) continue;
    const all = new Map(itemsOf(l).map((r) => [r.id, { el: r.el, units: ix.texts.slice(r.t0, r.t1), num: r.num }])), made = [], nums = [];
    const source = (ref, depth) => l.items.find((r) => r.id === ref) || (depth < 9 && st.added.some((a) => a.id === ref) ? source(st.added.find((a) => a.id === ref).cloneOf, depth + 1) : l.items[0]);
    for (const a of st.added) if (!all.has(a.id)) { const c = copy(l, source(a.cloneOf, 0), a.id); made.push(c); all.set(a.id, c); }
    const shown = [...new Set([...st.order.filter((i) => all.has(i)), ...all.keys()])].filter((i) => !st.removed.includes(i)).map((i) => all.get(i));
    all.forEach((it) => it.el.remove());
    l.el.append(...shown.map((it) => it.el));
    // the numbers follow the new order ("01", "02", …) unless a number has words of its own
    shown.forEach((it, pos) => { const u = it.num >= 0 && it.units[it.num]; if (u && typeof data.text[u.key] !== 'string') { put(u, String(pos + 1).padStart(u.def.length, '0')); nums.push(u); } });
    // …and so does a counter of the list beside it (<b data-roll="8">8</b>)
    if (l.total === undefined) { const n = String(l.items.length); l.total = ix.texts.find((u, i) => u.scope === l.scope && (i < l.t0 || i >= l.t1) && u.def === n && u.parent.getAttribute('data-roll') === n) || null; }
    const total = shown.length !== l.items.length && l.total && typeof data.text[l.total.key] !== 'string' ? l.total : null;
    if (total) { put(total, String(shown.length)); total.parent.setAttribute('data-roll', String(shown.length)); }
    on.lists.set(l, { made, nums, total });
  }
}

/** Title and description. */
function setHead(s) {
  const title = typeof s.title === 'string' && s.title.trim(), desc = typeof s.description === 'string' && s.description.trim();
  const meta = (sel, v) => { const el = D.querySelector(sel); if (el && v != null) el.setAttribute('content', v); return el ? el.getAttribute('content') : null; };
  if (!on.head) { if (!title && !desc) return; on.head = [D.title, meta('meta[property="og:title"]'), meta('meta[name="description"]'), meta('meta[property="og:description"]')]; }
  D.title = title || on.head[0];
  meta('meta[property="og:title"]', title || on.head[1]); meta('meta[name="description"]', desc || on.head[2]); meta('meta[property="og:description"]', desc || on.head[3]);
}

/** A text node a script made after load: replace it when the content has words for it (`<scope>/dyn/t:<hash>`). */
function fix(n) {
  const raw = n.nodeValue, p = n.parentElement;
  if (!p || ix.byNode.has(n) || done.get(n) === raw || !/[^\s\d]/.test(raw) || p.closest('[data-content-skip],script,style')) return;   // ours, done, or only digits
  const txt = raw.trim(), at = raw.indexOf(txt);
  let scope = 'page';
  for (let el = p; el && el !== D.body; el = el.parentElement) { const s = scopeId(el); if (s) { scope = s; break; } }
  const key = scope + '/dyn/t:' + hash(norm(txt));
  if (core.tap) core.tap(n, key, scope, txt);
  const v = data.text[key];
  if (typeof v === 'string') { const s = raw.slice(0, at) + v + raw.slice(at + txt.length); done.set(n, s); n.nodeValue = s; }
}
const fixAll = (n) => { if (n.nodeType === 3) fix(n); else if (n.nodeType === 1) for (let c = n.firstChild; c; c = c.nextSibling) fixAll(c); };

/** Observers, only when the content needs them: script-made strings, and links a script rewrites after we set them. */
function watch() {
  let dyn = !!core.tap;
  if (!dyn) for (const k in data.text) if (k.indexOf('/dyn/t:') > 0) { dyn = true; break; }
  if (dyn && !mo) {
    mo = new MutationObserver((recs) => { for (const r of recs) { if (r.type === 'characterData') fix(r.target); else r.addedNodes.forEach(fixAll); } });
    mo.observe(D.body, { childList: true, characterData: true, subtree: true });
  } else if (!dyn && mo) { mo.disconnect(); mo = null; }
  if (amo) { amo.disconnect(); amo = null; }
  if (!on.href.size) return;
  amo = new MutationObserver((recs) => {
    for (const r of recs) {
      const el = r.target, want = on.href.get(el), now = el.getAttribute('href') || '';
      if (!want || now.indexOf(want) === 0) continue;
      const tail = want.indexOf(WA) === 0 && /%20(https?%3A[^&]*)$/i.exec(now);   // the share script ends its message with the page address: keep that
      el.setAttribute('href', tail ? want + '%20' + tail[1] : want);
    }
  });
  on.href.forEach((v, el) => amo.observe(el, { attributes: true, attributeFilter: ['href'] }));
}

/** Put a cleaned content object in force, replacing whatever was applied before. */
function use(c) {
  const a = performance.now();
  data = c; applied = sig(c);
  const deep = any(c.attr) || any(c.hide) || any(c.lists);
  if (deep || any(c.text) || ix) index();
  if (ix && (deep || ix.byEl)) keys();
  const b = performance.now();
  setAttrs(null); setHides({});                                    // defaults back first: copies are made from them
  if (ix) { setTexts({}); if (ix.byEl) setLists(c.lists); setTexts(c.text); }
  setAttrs(c.attr); setHides(c.hide); setHead(c.settings); watch();
  api.cost = { index: +(b - a).toFixed(2), apply: +(performance.now() - b).toFixed(2), units: ix ? ix.texts.length : 0 };
}

/* ------------------------------------------------------------------ the public surface */

/**
 * True once the sections may have split or rebuilt their text: content that arrives then waits for the next visit.
 * main.js sets `sealed` when it stops waiting for `ready`. Should that line ever be lost, the moment the page began
 * to wait (`gate`, see below) plus its 1.2 s limit says the same, and so does the opened page.
 */
const late = () => !edit && (api.sealed || (gate > 0 && performance.now() - gate > 1150) || D.documentElement.classList.contains('opened'));
let gate = 0, opening = false;

const api = W.__content = {
  v: 1, edit, ready: null, sealed: false, deferred: null, cost: null,
  get data() { return data; },
  get rev() { return data.rev; },
  /** Apply a content object now. False (and nothing changes) once the page has started. */
  apply(c) { c = clean(c); if (late()) { api.deferred = c; return false; } use(c); return true; },
  /** The key of a text node or an element of the page as served; null when it has none. */
  keyOf(node) {
    if (!node || (!ix && late())) return null;
    index();
    if (node.nodeType === 3) { const u = ix.byNode.get(node); return u ? u.key : null; }
    keys();
    return keyOfEl(node) || null;
  },
  /** 3D lettering: the replacement for `str`, or `str`. `same` keeps the number of glyphs. */
  label(str, same) { if (core.seen) core.seen.add(str); return fitLabel(str, data.world.labels[str], same); },
  /**
   * main.js asks just before the curtain opens. When published edits arrived after the sections had started, the page
   * starts over with them (they are on this device now), still behind the curtain. Once per published copy, never twice.
   */
  restart() {
    opening = true;
    if (edit || !api.deferred || location.hash === '#admin') return false;
    try {
      const s = sig(api.deferred), kept = localStorage.getItem('st-content');
      if (sessionStorage.getItem('st-late') === s || (kept ? sig(clean(JSON.parse(kept))) !== s : !isEmpty(api.deferred))) return false;
      sessionStorage.setItem('st-late', s);
    } catch (e) { return false; }   // storage is off: starting over would meet the same slow answer
    location.reload();
    return true;
  },
};
Object.assign(core, { api, use, put, fix, fixAll, watch, setAttrs, setHides, clean, cleanAttr, fitLabel, norm, hash, done, scopeId, elOf, keyOfEl, itemsOf, index: () => { index(); keys(); return ix; }, data: () => data });

function read(name) {
  try { const o = JSON.parse(localStorage.getItem(name)); return o ? clean(o.content && !o.text ? o.content : o) : null; } catch (e) { return null; }
}

/** The guest is already reading when newer edits arrive: offer them, never change the page under their eyes. */
function offer() {
  if (D.getElementById('st-news') || D.getElementById('st-admin')) return;
  const el = D.createElement('div'), b = D.createElement('button'), x = D.createElement('button');
  el.id = 'st-news';
  el.setAttribute('role', 'status'); el.setAttribute('data-content-skip', '');
  el.style.cssText = 'position:fixed;left:50%;bottom:max(1rem,env(safe-area-inset-bottom));transform:translateX(-50%);z-index:900;display:flex;align-items:center;gap:.6rem;max-width:calc(100vw - 1.5rem);padding:.35rem .4rem .35rem 1.1rem;border-radius:999px;background:#fff6e6;color:#1b1140;border:2px solid #1b1140;box-shadow:.25rem .25rem 0 #1b1140;font:600 .95rem/1.25 Figtree,system-ui,sans-serif';
  const btn = 'min-height:2.75rem;border:0;border-radius:999px;font:inherit;font-weight:700;color:#1b1140;cursor:pointer;';
  b.style.cssText = btn + 'padding:0 1.1rem;background:#ff5fa2'; x.style.cssText = btn + 'width:2.75rem;background:none;font-size:1.3rem';
  b.type = x.type = 'button'; b.textContent = 'Refresh'; x.textContent = '×'; x.setAttribute('aria-label', 'Dismiss');
  b.onclick = () => location.reload(); x.onclick = () => el.remove();
  el.append('Details were updated.', b, x); D.body.append(el);
}

let first = read(edit ? 'st-draft' : 'st-content');
if (edit) { index(); keys(); }
if (first && (edit || !isEmpty(first))) {   // the copy on this device, before anything is drawn from the defaults
  try { use(first); } catch (e) { first = null; applied = null; data = clean(null); try { localStorage.removeItem('st-content'); } catch (e2) { /* storage is off */ } }
}

// index.html starts the request before the styles and modules (window.__contentPull); without that line it starts here
const pull = edit && first ? null : (W.__contentPull || fetch('content.json', { cache: 'no-cache' })).then((r) => (r && r.ok ? r.json() : null)).then((raw) => {
  if (!raw || typeof raw !== 'object') return;
  const c = clean(raw);
  if (!edit && (first ? sig(first) !== sig(c) : !isEmpty(c))) { try { if (isEmpty(c)) localStorage.removeItem('st-content'); else localStorage.setItem('st-content', JSON.stringify(c)); } catch (e) { /* storage is full or off */ } }
  if (sig(c) === applied) return;
  if (applied == null && isEmpty(c)) data = c; else if (late()) { api.deferred = c; if (opening || D.documentElement.classList.contains('opened')) offer(); } else use(c);
}).catch(() => {});

api.ready = edit
  ? Promise.all([pull, import('./edit.js').then((m) => m.init(core)).catch((e) => console.error('[content] edit mode', e))]).then(() => {})
  : Promise.race([pull, wait(1500)]).then(() => {});
// note when the page starts to wait for us (Promise.race in main.js calls then)
const then = api.ready.then.bind(api.ready);
api.ready.then = (a, b) => { gate = gate || performance.now(); return then(a, b); };

/* ------------------------------------------------------------------ "#admin" on the public address opens the admin */

const light = location.hash === '#admin' && !edit;   // main.js then starts this page without its 3D world
function admin() {
  const open = location.hash === '#admin' && !edit;
  let el = D.getElementById('st-admin');
  if (open === !!el) return;
  // the admin shows the page again in its preview: start over without the 3D world underneath, and with it afterwards
  if (open && W.__site && W.__site.film) { location.reload(); return; }
  for (const s of D.body.children) if (s !== el) s.inert = open;
  if (!open) { if (el.close) el.close(); el.remove(); if (light) location.reload(); return; }
  el = D.createElement('div');
  el.id = 'st-admin';
  el.setAttribute('data-content-skip', ''); el.setAttribute('data-lenis-prevent', '');
  el.style.cssText = 'position:fixed;inset:0;z-index:2147483000;overflow:auto;overscroll-behavior:contain;background:#fff6e6;color:#1b1140';
  D.body.append(el);
  import('../../admin/js/app.js').then((m) => m.mount(el, { siteUrl: './' })).then((off) => { el.close = typeof off === 'function' ? off : off && (off.destroy || off.unmount); })
    .catch(() => { if (el.isConnected) { el.remove(); for (const s of D.body.children) s.inert = false; } });   // no admin on this host: stay quiet
}
admin();
W.addEventListener('hashchange', admin);
