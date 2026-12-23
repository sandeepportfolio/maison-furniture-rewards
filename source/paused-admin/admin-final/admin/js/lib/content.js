// The content overlay (the shape of content.json, docs/ADMIN.md section 2) as pure data: cleaning, validation,
// comparison, patches, three-way merge and list state. No DOM, no storage.
//
// Overlays are treated as immutable: every function returns a new object.
//
//   blank() -> overlay                           normalize(any) -> overlay   (lenient: drops what it cannot keep)
//   validate(text | object) -> { ok: true, content, warnings } | { ok: false, code, error }
//        strict, for files chosen by a person. code: 'not-json' | 'not-backup' | 'too-large' | 'newer' | 'malformed' | 'hostile'
//   sameContent(a, b) -> boolean                 diff(a, b) -> [{ type, key, name?, from, to }]      editCount(overlay)
//   applyPatch(overlay, patch) / applyPatches(overlay, patches)
//        patch: { op: 'text', key, value, def } | { op: 'attr', key, name, value, def } | { op: 'hide', key, hidden }
//             | { op: 'list', id, state } | { op: 'label', def, value } | { op: 'setting', name, value, def }
//        a value that is null, undefined or equal to def removes the override
//   resetScope(overlay, scope) -> overlay        every text, attribute and hide of one section back to the default
//   merge3(base, mine, theirs) -> { content, taken, conflicts }      both sides' changes; where both changed one entry, mine wins
//   orphans(overlay, schema) -> [{ type, key, name?, value }]        edits whose target is no longer on the page
//   listItems(list, state) / listMove / listRemove / listRestore / listAdd      the state of one re-orderable list
//   isSafeHref(value) -> boolean                 scopeOf(key) -> string
export const ATTRS = ['href', 'datetime', 'aria-label', 'title', 'alt', 'data-roll', 'data-num', 'content'];
const ATTR_SET = new Set(ATTRS);
// never settable, whatever a file says
const ATTR_DENY = /^(on|style$|src$|srcset$|srcdoc$|class$|id$|action$|formaction$|xlink:|ping$|background$|poster$|data$|code|manifest$|integrity$|nonce$|is$)/i;
const BAD_NAMES = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_BYTES = 1024 * 1024;
const MAX_ENTRIES = 5000;
const MAX_TEXT = 20000;

// the last segment of a key says what it is: "t:<hash>[.n]" for a text, "e:<tag>:<hash>[.n]" for an element.
// Imports check only that marker, so a backup made by this admin always imports again.
const TEXT_KEY = /(?:^|\/)t:[^/]{1,40}$/;
const EL_KEY = /(?:^|\/)e:[^/]{1,80}$/;
const ANY_KEY = /^[^/]/;
const ID = /^[A-Za-z0-9_.:-]{1,64}$/;
const SETTING = /^[A-Za-z][A-Za-z0-9_.:-]{0,79}$/;
const LABEL = /^[A-Z0-9& ]{1,40}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\ufeff]/;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const own = (o) => Object.keys(o);
const without = (obj, key) => { const o = { ...obj }; delete o[key]; return o; };
const goodKey = (k, re) => typeof k === 'string' && k.length <= 200 && !CONTROL.test(k) && !/[<>"'`\\\s]/.test(k) && !k.split('/').some((p) => BAD_NAMES.has(p)) && re.test(k);

export const blank = () => ({ v: 1, rev: 0, updatedAt: null, text: {}, attr: {}, hide: {}, lists: {}, world: { labels: {} }, settings: {} });
export const scopeOf = (key) => String(key).split('/')[0];

/** Only https:, http:, mailto:, tel:, #fragment or a path on this site. Nothing with control characters or tricks. */
export function isSafeHref(v) {
  if (typeof v !== 'string' || v.length > 4000 || CONTROL.test(v) || /[\t\n\r]/.test(v)) return false;
  const s = v;
  if (s === '' || s !== s.trim()) return false;
  if (s.startsWith('#')) return true;
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(s);
  if (scheme) return /^(https?|mailto|tel)$/i.test(scheme[1]) && (!/^https?$/i.test(scheme[1]) || /^https?:\/\/[^/\s\\]/i.test(s));
  if (/^[/\\]{2}/.test(s) || /^\/\\/.test(s) || s.includes('\\')) return false;   // //host and its backslash spellings leave the site
  return true;
}

/**
 * One pass over anything that claims to be an overlay. In strict mode the first serious problem is thrown as
 * { code, error }; in lenient mode problem entries are dropped. `notes` collects what was dropped and why.
 */
function clean(input, strict, notes) {
  const bad = (code, error) => { if (strict) throw { code, error }; notes.push(error); };
  const out = blank();
  const c = input;
  if (c.v !== undefined && c.v !== 1) {
    if (Number(c.v) > 1) bad('newer', 'This backup was made by a newer version of the admin. Reload the admin and try again.');
    else bad('malformed', 'This file is not a backup from this site.');
  }
  const rev = Number(c.rev ?? 0);
  if (!Number.isFinite(rev) || rev < 0) bad('malformed', 'This backup has a revision number that makes no sense.'); else out.rev = Math.floor(rev);
  if (typeof c.updatedAt === 'string' && c.updatedAt.length <= 40 && !Number.isNaN(Date.parse(c.updatedAt))) out.updatedAt = c.updatedAt;

  const section = (name, v) => {
    if (v === undefined || v === null) return null;
    if (!isObj(v)) { bad('malformed', `This file is not a backup from this site (its "${name}" part is not a list of entries).`); return null; }
    const keys = own(v);
    if (keys.length > MAX_ENTRIES) { bad('too-large', 'This file is too large to be a backup of this site.'); return null; }
    return keys;
  };
  const hostileName = (k) => typeof k === 'string' && k.split('/').some((p) => BAD_NAMES.has(p));

  // drafts made by this admin are kept whatever their keys look like; a file from outside must use the key format
  const textKey = strict ? TEXT_KEY : ANY_KEY; const elKey = strict ? EL_KEY : ANY_KEY;
  for (const k of section('text', c.text) || []) {
    const v = c.text[k];
    if (hostileName(k)) { bad('hostile', 'This file contains an entry that is not text for the page. It was not imported.'); continue; }
    if (!goodKey(k, textKey)) { bad('malformed', 'This file has a text entry the site does not understand.'); continue; }
    if (typeof v !== 'string') { bad('malformed', 'This file has a text entry that is not text.'); continue; }
    if (v.length > MAX_TEXT) { bad('too-large', 'One of the texts in this file is far too long.'); continue; }
    out.text[k] = v;
  }

  for (const k of section('attr', c.attr) || []) {
    const names = c.attr[k];
    if (hostileName(k)) { bad('hostile', 'This file contains an entry that is not a setting for the page. It was not imported.'); continue; }
    if (!goodKey(k, elKey)) { bad('malformed', 'This file has a link or attribute entry the site does not understand.'); continue; }
    if (!isObj(names)) { bad('malformed', 'This file has a link or attribute entry that is not readable.'); continue; }
    const kept = {};
    for (const rawName of own(names)) {
      const name = String(rawName).toLowerCase();
      const v = names[rawName];
      if (BAD_NAMES.has(name) || ATTR_DENY.test(name)) { bad('hostile', `This file tries to set "${name.slice(0, 30)}" on the page, which could run code or load something from elsewhere. It was not imported.`); continue; }
      if (!ATTR_SET.has(name)) { notes.push(`An unknown setting ("${name.slice(0, 30)}") was left out.`); continue; }
      if (typeof v !== 'string' || v.length > 4000 || CONTROL.test(v)) { bad('malformed', `This file has a "${name}" value that is not plain text.`); continue; }
      if (name === 'href' && !isSafeHref(v)) { bad('hostile', 'This file contains a link that is not a normal web, email or phone link. It was not imported.'); continue; }
      if (name === 'datetime' && !DATETIME.test(v)) { bad('malformed', 'This file has a date that is not written as a date.'); continue; }
      if ((name === 'data-roll' || name === 'data-num') && !/^\d{0,6}$/.test(v)) { bad('malformed', 'This file has a number that is not a number.'); continue; }
      kept[name] = v;
    }
    if (own(kept).length) out.attr[k] = kept;
  }

  for (const k of section('hide', c.hide) || []) {
    if (hostileName(k)) { bad('hostile', 'This file contains an entry that is not part of the page. It was not imported.'); continue; }
    if (!goodKey(k, elKey)) { bad('malformed', 'This file hides something the site does not understand.'); continue; }
    if (c.hide[k] === true) out.hide[k] = true;
  }

  for (const id of section('lists', c.lists) || []) {
    const s = c.lists[id];
    if (BAD_NAMES.has(id) || !ID.test(id) || !isObj(s)) { bad(BAD_NAMES.has(id) ? 'hostile' : 'malformed', 'This file has a list the site does not understand.'); continue; }
    const ids = (a) => (Array.isArray(a) ? a : []);
    const okId = (x) => typeof x === 'string' && ID.test(x) && !BAD_NAMES.has(x);
    const noSource = (x) => x === undefined || x === null || x === '';   // "copy the first item"
    if ([s.order, s.removed, s.added].some((a) => a !== undefined && (!Array.isArray(a) || a.length > 500))
      || !ids(s.order).every(okId) || !ids(s.removed).every(okId)
      || !ids(s.added).every((a) => isObj(a) && okId(a.id) && (noSource(a.cloneOf) || okId(a.cloneOf)))) { bad('malformed', 'This file has a list the site does not understand.'); continue; }
    const state = { order: [...new Set(ids(s.order))], removed: [...new Set(ids(s.removed))], added: [] };
    const seen = new Set();
    for (const a of ids(s.added)) { if (seen.has(a.id)) continue; seen.add(a.id); state.added.push(noSource(a.cloneOf) ? { id: a.id } : { id: a.id, cloneOf: a.cloneOf }); }
    if (state.order.length || state.removed.length || state.added.length) out.lists[id] = state;
  }

  if (c.world !== undefined && c.world !== null && !isObj(c.world)) bad('malformed', 'This file is not a backup from this site (its "world" part is not readable).');
  const labels = isObj(c.world) ? c.world.labels : undefined;
  for (const def of section('world.labels', labels) || []) {
    const v = labels[def];
    if (BAD_NAMES.has(def)) { bad('hostile', 'This file contains an entry that is not 3D lettering. It was not imported.'); continue; }
    if (typeof v !== 'string' || !LABEL.test(def) || !LABEL.test(v)) { notes.push(`3D lettering can only use capital letters, digits, "&" and spaces: "${String(v).slice(0, 30)}" was left out.`); continue; }
    if (v !== def) out.world.labels[def] = v;
  }

  for (const name of section('settings', c.settings) || []) {
    const v = c.settings[name];
    if (BAD_NAMES.has(name)) { bad('hostile', 'This file contains an entry that is not a site setting. It was not imported.'); continue; }
    if (!SETTING.test(name)) { bad('malformed', 'This file has a setting the site does not understand.'); continue; }
    if (v === null || v === undefined) continue;
    if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) { out.settings[name] = v; continue; }
    if (typeof v !== 'string') { bad('malformed', `This file has a setting ("${name}") that is not plain text.`); continue; }
    if (v.length > 5000 || CONTROL.test(v)) { bad('malformed', `This file has a setting ("${name}") that is not plain text.`); continue; }
    if (name === 'countdown' && (!DATETIME.test(v) || Number.isNaN(Date.parse(v)))) { bad('malformed', 'The countdown date in this file is not a date.'); continue; }
    out.settings[name] = v;
  }
  return out;
}

/** Lenient cleaning, for drafts and published copies: always returns a usable overlay. */
export function normalize(c) {
  if (!isObj(c)) return blank();
  return clean(c, false, []);
}

/** Strict check of a file a person chose to import. */
export function validate(input) {
  let data = input;
  if (typeof input === 'string') {
    if (input.length > MAX_BYTES) return { ok: false, code: 'too-large', error: 'This file is too large to be a backup of this site.' };
    try { data = JSON.parse(input); } catch (e) { return { ok: false, code: 'not-json', error: 'This file is not a backup from this site (it could not be read).' }; }
  }
  if (!isObj(data)) return { ok: false, code: 'not-backup', error: 'This file is not a backup from this site.' };
  const known = ['v', 'rev', 'text', 'attr', 'hide', 'lists', 'world', 'settings'];
  if (own(data).length && !known.some((k) => k in data)) return { ok: false, code: 'not-backup', error: 'This file is not a backup from this site.' };
  if (own(data).some((k) => BAD_NAMES.has(k))) return { ok: false, code: 'hostile', error: 'This file contains something that is not content for the page. It was not imported.' };
  const warnings = [];
  try {
    const content = clean(data, true, warnings);
    const markup = own(content.text).filter((k) => /<[a-z!/]/i.test(content.text[k])).length;
    if (markup) warnings.push(`${markup} text${markup === 1 ? '' : 's'} contain${markup === 1 ? 's' : ''} angle brackets. They will be shown exactly as typed, never run as code.`);
    return { ok: true, content, warnings: [...new Set(warnings)] };
  } catch (e) {
    if (e && e.code && e.error) return { ok: false, code: e.code, error: e.error };
    throw e;
  }
}

// ------------------------------------------------------------ comparing
export const stable = (v) => JSON.stringify(v, (k, x) => (isObj(x) ? own(x).sort().reduce((o, key) => { o[key] = x[key]; return o; }, {}) : x));
const body = (c) => { const n = isObj(c) ? c : blank(); return stable({ text: n.text || {}, attr: n.attr || {}, hide: n.hide || {}, lists: n.lists || {}, labels: (n.world && n.world.labels) || {}, settings: n.settings || {} }); };
/** Same edits, whatever the rev and date say. */
export const sameContent = (a, b) => body(a) === body(b);

const union = (x, y) => [...new Set([...own(x || {}), ...own(y || {})])];

/** Every difference between two overlays, as a flat list. */
export function diff(from, to) {
  const a = { ...blank(), ...(isObj(from) ? from : {}) }; const b = { ...blank(), ...(isObj(to) ? to : {}) };
  const al = (a.world && a.world.labels) || {}; const bl = (b.world && b.world.labels) || {};
  const out = [];
  for (const k of union(a.text, b.text)) if (a.text[k] !== b.text[k]) out.push({ type: 'text', key: k, from: a.text[k], to: b.text[k] });
  for (const k of union(a.attr, b.attr)) {
    const x = a.attr[k] || {}; const y = b.attr[k] || {};
    for (const n of union(x, y)) if (x[n] !== y[n]) out.push({ type: 'attr', key: k, name: n, from: x[n], to: y[n] });
  }
  for (const k of union(a.hide, b.hide)) if (!!a.hide[k] !== !!b.hide[k]) out.push({ type: 'hide', key: k, from: !!a.hide[k], to: !!b.hide[k] });
  for (const k of union(a.lists, b.lists)) if (stable(a.lists[k] || null) !== stable(b.lists[k] || null)) out.push({ type: 'list', key: k, from: a.lists[k], to: b.lists[k] });
  for (const k of union(al, bl)) if (al[k] !== bl[k]) out.push({ type: 'label', key: k, from: al[k], to: bl[k] });
  for (const k of union(a.settings, b.settings)) if (a.settings[k] !== b.settings[k]) out.push({ type: 'setting', key: k, from: a.settings[k], to: b.settings[k] });
  return out;
}

/** How many edits the overlay holds against the site's defaults. */
export function editCount(c) {
  const n = { ...blank(), ...(isObj(c) ? c : {}) };
  return own(n.text).length + Object.values(n.attr).reduce((s, o) => s + own(o).length, 0) + own(n.hide).length
    + own(n.lists).length + own((n.world && n.world.labels) || {}).length + own(n.settings).length;
}

// ------------------------------------------------------------ patches
const gone = (value, def) => value === undefined || value === null || value === def;

export function applyPatch(c, p) {
  if (!p || typeof p !== 'object' || BAD_NAMES.has(p.key) || BAD_NAMES.has(p.name) || BAD_NAMES.has(p.id) || BAD_NAMES.has(p.def)) return c;
  switch (p.op) {
    case 'text':
      return { ...c, text: gone(p.value, p.def) ? without(c.text, p.key) : { ...c.text, [p.key]: String(p.value) } };
    case 'attr': {
      const cur = { ...(c.attr[p.key] || {}) };
      if (gone(p.value, p.def)) delete cur[p.name]; else cur[p.name] = String(p.value);
      return { ...c, attr: own(cur).length ? { ...c.attr, [p.key]: cur } : without(c.attr, p.key) };
    }
    case 'hide':
      return { ...c, hide: p.hidden ? { ...c.hide, [p.key]: true } : without(c.hide, p.key) };
    case 'list': {
      const s = p.state || {};
      const emptyState = !(s.order && s.order.length) && !(s.removed && s.removed.length) && !(s.added && s.added.length);
      return { ...c, lists: emptyState ? without(c.lists, p.id) : { ...c.lists, [p.id]: { order: [...(s.order || [])], removed: [...(s.removed || [])], added: (s.added || []).map((a) => ({ ...a })) } } };
    }
    case 'label': {
      const labels = (c.world && c.world.labels) || {};
      return { ...c, world: { ...c.world, labels: gone(p.value, p.def) || p.value === '' ? without(labels, p.def) : { ...labels, [p.def]: String(p.value) } } };
    }
    case 'setting':
      return { ...c, settings: gone(p.value, p.def) || p.value === '' ? without(c.settings, p.name) : { ...c.settings, [p.name]: p.value } };
    default:
      return c;
  }
}
export const applyPatches = (c, patches) => (patches || []).reduce(applyPatch, c);

/** Drop every override that belongs to one section (keys that start with "<scope>/"). Lists and 3D labels are named explicitly. */
export function resetScope(c, scope, { lists = [], labels = [], settings = [] } = {}) {
  const inScope = (k) => scopeOf(k) === scope;
  const keep = (o) => own(o).filter((k) => !inScope(k)).reduce((x, k) => { x[k] = o[k]; return x; }, {});
  const dropNames = (o, names) => own(o).filter((k) => !names.includes(k)).reduce((x, k) => { x[k] = o[k]; return x; }, {});
  return {
    ...c, text: keep(c.text), attr: keep(c.attr), hide: keep(c.hide),
    lists: dropNames(c.lists, lists),
    world: { ...c.world, labels: dropNames((c.world && c.world.labels) || {}, labels) },
    settings: dropNames(c.settings, settings),
  };
}

// ------------------------------------------------------------ three-way merge
/**
 * Bring someone else's published changes into a draft. `base` is the published copy the draft started from.
 * An entry only they changed is taken; one only I changed is kept; where both changed it, mine is kept and listed.
 */
export function merge3(base, mine, theirs) {
  const B = { ...blank(), ...(isObj(base) ? base : {}) }; const M = { ...blank(), ...(isObj(mine) ? mine : {}) }; const T = { ...blank(), ...(isObj(theirs) ? theirs : {}) };
  const conflicts = []; let taken = 0;
  const same = (x, y) => (isObj(x) || isObj(y) || Array.isArray(x) || Array.isArray(y) ? stable(x ?? null) === stable(y ?? null) : x === y);
  const flat = (type, b, m, t, name) => {
    const out = {};
    for (const k of new Set([...own(b), ...own(m), ...own(t)])) {
      let v;
      if (same(m[k], t[k])) v = m[k];
      else if (same(m[k], b[k])) { v = t[k]; taken++; }
      else if (same(t[k], b[k])) v = m[k];
      else { v = m[k]; conflicts.push(name ? { type, key: name, name: k, mine: m[k], theirs: t[k] } : { type, key: k, mine: m[k], theirs: t[k] }); }
      if (v !== undefined) out[k] = v;
    }
    return out;
  };
  const attr = {};
  for (const k of new Set([...own(B.attr), ...own(M.attr), ...own(T.attr)])) {
    const merged = flat('attr', B.attr[k] || {}, M.attr[k] || {}, T.attr[k] || {}, k);
    if (own(merged).length) attr[k] = merged;
  }
  const content = {
    ...M, v: 1, rev: Math.max(Number(T.rev) || 0, Number(M.rev) || 0), updatedAt: T.updatedAt ?? M.updatedAt ?? null,
    text: flat('text', B.text, M.text, T.text), attr, hide: flat('hide', B.hide, M.hide, T.hide), lists: flat('list', B.lists, M.lists, T.lists),
    world: { ...(M.world || {}), labels: flat('label', (B.world && B.world.labels) || {}, (M.world && M.world.labels) || {}, (T.world && T.world.labels) || {}) },
    settings: flat('setting', B.settings, M.settings, T.settings),
  };
  return { content, taken, conflicts };
}

// ------------------------------------------------------------ orphaned edits
/** Edits whose key is not in the page's schema any more (the default text changed since the edit was made). */
export function orphans(c, schema) {
  const units = (schema && schema.units) || [];
  const textKeys = new Set(units.filter((u) => u.kind === 'text').map((u) => u.key));
  const attrKeys = new Set(units.filter((u) => u.kind === 'attr').map((u) => `${u.key}\n${u.attr}`));
  const elKeys = new Set([...units.filter((u) => u.kind === 'attr').map((u) => u.key), ...((schema && schema.sections) || []).map((s) => s.key).filter(Boolean)]);
  const labelDefs = new Set(units.filter((u) => u.kind === 'label3d').map((u) => u.def));
  const listIds = new Set(((schema && schema.lists) || []).map((l) => l.id));
  // texts inside list items added by the admin live under "<listId>/<itemId>/…" and exist only while the item does
  const addedPrefixes = own(c.lists || {}).flatMap((id) => ((c.lists[id].added || []).map((a) => `${id}/${a.id}/`)));
  const out = [];
  for (const k of own(c.text || {})) if (!textKeys.has(k) && !addedPrefixes.some((p) => k.startsWith(p))) out.push({ type: 'text', key: k, value: c.text[k] });
  for (const k of own(c.attr || {})) for (const n of own(c.attr[k])) if (!attrKeys.has(`${k}\n${n}`) && !addedPrefixes.some((p) => k.startsWith(p))) out.push({ type: 'attr', key: k, name: n, value: c.attr[k][n] });
  if (elKeys.size) for (const k of own(c.hide || {})) if (!elKeys.has(k)) out.push({ type: 'hide', key: k, value: true });
  if (labelDefs.size) for (const k of own((c.world && c.world.labels) || {})) if (!labelDefs.has(k)) out.push({ type: 'label', key: k, value: c.world.labels[k] });
  if (listIds.size) for (const k of own(c.lists || {})) if (!listIds.has(k)) out.push({ type: 'list', key: k, value: c.lists[k] });
  return out;
}

/** The overlay without the given orphans. */
export function dropOrphans(c, list) {
  let out = c;
  for (const o of list || []) {
    if (o.type === 'text') out = { ...out, text: without(out.text, o.key) };
    else if (o.type === 'attr') out = applyPatch(out, { op: 'attr', key: o.key, name: o.name, value: null });
    else if (o.type === 'hide') out = { ...out, hide: without(out.hide, o.key) };
    else if (o.type === 'label') out = applyPatch(out, { op: 'label', def: o.key, value: null });
    else if (o.type === 'list') out = { ...out, lists: without(out.lists, o.key) };
  }
  return out;
}

// ------------------------------------------------------------ lists (questions: add, remove, reorder)
const emptyList = () => ({ order: [], removed: [], added: [] });
const stateOf = (s) => ({ order: [...((s && s.order) || [])], removed: [...((s && s.removed) || [])], added: ((s && s.added) || []).map((a) => ({ ...a })) });

/**
 * The items of a list as the page will show them. `defaults` is the list's own items in their original order
 * ([{ id, title }] or ids). Returns [{ id, title?, added, cloneOf?, removed }] with removed items last.
 */
export function listItems(defaults, state) {
  const s = stateOf(state);
  const base = (defaults || []).map((d) => (typeof d === 'string' ? { id: d } : { ...d })).filter((d) => !s.added.some((a) => a.id === d.id));
  const all = [...base.map((d) => ({ ...d, added: false })), ...s.added.map((a) => ({ id: a.id, cloneOf: a.cloneOf, added: true }))];
  const pos = new Map(s.order.map((id, i) => [id, i]));
  const ordered = all.map((it, i) => ({ it, i })).sort((x, y) => {
    const a = pos.has(x.it.id) ? pos.get(x.it.id) : Infinity; const b = pos.has(y.it.id) ? pos.get(y.it.id) : Infinity;
    return a === b ? x.i - y.i : a - b;
  }).map((x) => x.it);
  const removed = new Set(s.removed);
  return [...ordered.filter((it) => !removed.has(it.id)).map((it) => ({ ...it, removed: false })), ...ordered.filter((it) => removed.has(it.id)).map((it) => ({ ...it, removed: true }))];
}
const visibleIds = (defaults, state) => listItems(defaults, state).filter((it) => !it.removed).map((it) => it.id);

/** Move one item to a new place among the visible items. */
export function listMove(defaults, state, id, toIndex) {
  const s = stateOf(state);
  const ids = visibleIds(defaults, s).filter((x) => x !== id);
  const at = Math.max(0, Math.min(ids.length, Math.floor(toIndex)));
  ids.splice(at, 0, id);
  return { ...s, order: ids };
}
/** Remove an item: one of the page's own is hidden, one that was added is deleted. */
export function listRemove(defaults, state, id) {
  const s = stateOf(state);
  if (s.added.some((a) => a.id === id)) return { order: s.order.filter((x) => x !== id), removed: s.removed.filter((x) => x !== id), added: s.added.filter((a) => a.id !== id) };
  return { ...s, order: s.order.filter((x) => x !== id), removed: [...new Set([...s.removed, id])] };
}
export function listRestore(defaults, state, id) {
  const s = stateOf(state);
  return { ...s, removed: s.removed.filter((x) => x !== id) };
}
/** Add a copy of an existing item (the page can only clone what it already has). Returns { state, id }. */
export function listAdd(defaults, state, cloneOf, atIndex) {
  const s = stateOf(state);
  const taken = new Set([...(defaults || []).map((d) => (typeof d === 'string' ? d : d.id)), ...s.added.map((a) => a.id)]);
  let n = 1; while (taken.has(`n${n}`)) n++;
  const id = `n${n}`;
  const source = cloneOf || visibleIds(defaults, s).slice(-1)[0] || (defaults && defaults[0] && (defaults[0].id || defaults[0]));
  const next = { ...s, added: [...s.added, source ? { id, cloneOf: source } : { id }] };
  const ids = visibleIds(defaults, next).filter((x) => x !== id);
  ids.splice(atIndex === undefined ? ids.length : Math.max(0, Math.min(ids.length, atIndex)), 0, id);
  return { state: { ...next, order: ids }, id };
}
export { emptyList };
