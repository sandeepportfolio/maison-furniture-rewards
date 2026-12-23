// Keys and validators of the content overlay (docs/ADMIN.md §2). Pure: no DOM, runs in the browser and under node.
// The public runtime (boot.js) carries its own copy of the block marked "shared" below, because it may not import
// anything; keys.test.mjs fails when the two copies differ.

// >>> shared with boot.js
/** Whitespace collapsed (no-break spaces included) and trimmed: the form every key is hashed from. */
export const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

/** FNV-1a, 32 bit, over UTF-16 code units, in base36. */
export function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

/**
 * A link target that may be written to the page: https://…, http://…, mailto:, tel:, #fragment or a path on this
 * site. Anything else (javascript:, data:, //other-host, control characters, backslashes) gives null.
 */
export function safeUrl(v) {
  if (typeof v !== 'string') return null;
  v = v.trim();
  if (!v || v.length > 4000 || /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff\\]/.test(v)) return null;
  if (v[0] === '#') return v;
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(v);
  if (m) return /^(mailto|tel):/i.test(v) || /^https?:\/\/[^/\s]/i.test(v) ? v : null;
  return v.slice(0, 2) === '//' ? null : v;
}

/** The value to write for an allow-listed attribute, or null when the attribute or the value is refused. */
export function cleanAttr(name, value, isDescription) {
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
export function fitLabel(def, v, same) {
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
export function clean(c) {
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
export function isEmpty(c) {
  for (const part of [c.text, c.attr, c.hide, c.lists, c.world.labels, c.settings]) for (const k in part) return false;
  return true;
}

/** What "the same published copy" means: revision and time stamp. */
export const sig = (c) => `${c.rev || 0}|${c.updatedAt || ''}`;
// <<< shared with boot.js

/** The attributes the runtime will write. `content` only on <meta name="description">. */
export const ATTRS = ['href', 'datetime', 'aria-label', 'title', 'alt', 'data-roll', 'data-num', 'content'];

/** `base` for the first use, `base.1`, `base.2`, … for repeats. */
export const withN = (base, n) => (n ? `${base}.${n}` : base);

/** Hands out keys in document order: counter()(base) → base, base.1, base.2, … */
export function counter() {
  const seen = new Map();
  return (base) => { const n = seen.get(base) || 0; seen.set(base, n + 1); return withN(base, n); };
}

/** Key of a text node: `<scope>/t:<hash>[.n]`. */
export const textKey = (scope, text, n = 0) => withN(`${scope}/t:${hash(norm(text))}`, n);
/** Key of a string a script writes after load: `<scope>/dyn/t:<hash>` (no repeat number: every copy is replaced). */
export const dynKey = (scope, text) => `${scope}/dyn/t:${hash(norm(text))}`;
/** Key of an element: `<scope>/e:<tag>:<hash>[.n]`. `primary` is its id, else href (a) or datetime (time), else its text. */
export const elKey = (scope, tag, primary, n = 0) => withN(`${scope}/e:${tag}:${hash(norm(primary))}`, n);
/**
 * Id of a list (<ol>, <ul>): the scope itself for the section's main list (class `<scope>__list`), else
 * `<scope>.<first class, or the tag>`; `[.n]` for repeats. Only letters, digits and _ . : - (no slash).
 */
export function listId(scope, name, n = 0) {
  const safe = (s) => String(s).replace(/[^\w.:-]/g, '-');
  return withN(name === `${scope}__list` ? safe(scope) : `${safe(scope)}.${safe(name)}`.slice(0, 56), n);
}
/** Id of a list item: the hash of its default text, `[.n]` for repeats inside one list. */
export const itemId = (text, n = 0) => withN(hash(norm(text)), n);
/** Scope of everything inside an item the admin added: `<listId>/<itemId>`. */
export const itemScope = (list, item) => `${list}/${item}`;
/** Key of a piece of 3D lettering in the edit schema (content.json keeps these in world.labels, by default text). */
export const labelKey = (section, def) => `${section}/3d:${def}`;

/** The default text of an element or list item, as hashed: its text units joined by single spaces. */
export const joinText = (parts) => norm(parts.join(' '));

/** Take a key apart: { scope, kind: 't'|'dyn'|'e'|'3d', tag?, hash, n }. Null when it is not a key. */
export function parseKey(key) {
  key = String(key);
  let m = /^(.*)\/3d:(.+)$/.exec(key);
  if (m) return { scope: m[1], kind: '3d', hash: m[2], n: 0 };
  m = /^(.*)\/(t|e):(.*?)(?:\.(\d+))?$/.exec(key);
  if (!m) return null;
  const out = { scope: m[1], kind: m[2], hash: m[3], n: Number(m[4] || 0) };
  if (out.kind === 'e') { const i = out.hash.indexOf(':'); out.tag = out.hash.slice(0, i); out.hash = out.hash.slice(i + 1); }
  else if (/\/dyn$/.test(out.scope)) { out.kind = 'dyn'; out.scope = out.scope.slice(0, -4); }
  return out;
}
