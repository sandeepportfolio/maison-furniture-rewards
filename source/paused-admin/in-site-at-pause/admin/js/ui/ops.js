// Pure operations on the content overlay (the shape of content.json, docs/ADMIN.md section 2). Nothing here touches the DOM.

export const blank = () => ({ v: 1, rev: 0, updatedAt: null, text: {}, attr: {}, hide: {}, lists: {}, world: { labels: {} }, settings: {} });

export function normalize(c) {
  const b = blank();
  if (!c || typeof c !== 'object') return b;
  return {
    ...c, v: 1, rev: Number(c.rev) || 0, updatedAt: c.updatedAt || null,
    text: { ...(c.text || {}) }, attr: { ...(c.attr || {}) }, hide: { ...(c.hide || {}) }, lists: { ...(c.lists || {}) },
    world: { ...(c.world || {}), labels: { ...((c.world && c.world.labels) || {}) } }, settings: { ...(c.settings || {}) },
  };
}

const without = (obj, key) => { const o = { ...obj }; delete o[key]; return o; };

export function withText(c, key, value, def) {
  return { ...c, text: value === def || value === undefined || value === null ? without(c.text, key) : { ...c.text, [key]: value } };
}
export function withAttr(c, key, name, value, def) {
  const cur = { ...(c.attr[key] || {}) };
  if (value === def || value === undefined || value === null) delete cur[name]; else cur[name] = value;
  return { ...c, attr: Object.keys(cur).length ? { ...c.attr, [key]: cur } : without(c.attr, key) };
}
export function withHidden(c, key, hidden) {
  return { ...c, hide: hidden ? { ...c.hide, [key]: true } : without(c.hide, key) };
}
export function withList(c, id, state) {
  const s = state || {};
  const emptyState = !(s.order && s.order.length) && !(s.removed && s.removed.length) && !(s.added && s.added.length);
  return { ...c, lists: emptyState ? without(c.lists, id) : { ...c.lists, [id]: { order: s.order || [], removed: s.removed || [], added: s.added || [] } } };
}
export function withLabel(c, def, value) {
  const labels = value === def || !value ? without(c.world.labels, def) : { ...c.world.labels, [def]: value };
  return { ...c, world: { ...c.world, labels } };
}
export function withSetting(c, name, value, def) {
  return { ...c, settings: value === def || value === undefined || value === null || value === '' ? without(c.settings, name) : { ...c.settings, [name]: value } };
}

// A patch is what a structured field turns into: { op: 'text'|'attr'|'hide'|'list'|'label'|'setting', … }.
export function applyPatch(c, p) {
  switch (p.op) {
    case 'text': return withText(c, p.key, p.value, p.def);
    case 'attr': return withAttr(c, p.key, p.name, p.value, p.def);
    case 'hide': return withHidden(c, p.key, !!p.hidden);
    case 'list': return withList(c, p.id, p.state);
    case 'label': return withLabel(c, p.def, p.value);
    case 'setting': return withSetting(c, p.name, p.value, p.def);
    default: return c;
  }
}
export const applyPatches = (c, patches) => (patches || []).reduce(applyPatch, c);

// Sends one patch to the preview. False means the page does not show it yet: the caller applies the whole draft
// (api.load), and reloads the frame when that cannot show it either (see js/content/edit.js).
export function sendPatch(api, p) {
  try {
    switch (p.op) {
      case 'text': return api.set(p.key, p.value === undefined || p.value === null ? p.def : p.value) !== false;
      case 'attr': return api.setAttr(p.key, p.name, p.value === undefined || p.value === null ? p.def : p.value) !== false;
      case 'hide': return api.setHidden(p.key, !!p.hidden) !== false;
      case 'list': return api.setList(p.id, p.state) !== false;
      case 'label': return api.setLabel(p.def, p.value || p.def) !== false;
      case 'setting': return /^m\./.test(p.name); // the admin's own notes never change the page; the others need a full load
      default: return false;
    }
  } catch (e) { return false; }
}

const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).sort().reduce((o, key) => { o[key] = x[key]; return o; }, {}) : x));
const body = (c) => { const n = normalize(c); return stable({ text: n.text, attr: n.attr, hide: n.hide, lists: n.lists, labels: n.world.labels, settings: n.settings }); };
export const sameContent = (a, b) => body(a) === body(b);

// Every difference between two overlays, as a flat list the publish summary and the change counters can read.
export function diff(from, to) {
  const a = normalize(from); const b = normalize(to); const out = [];
  const keys = (x, y) => [...new Set([...Object.keys(x), ...Object.keys(y)])];
  for (const k of keys(a.text, b.text)) if (a.text[k] !== b.text[k]) out.push({ type: 'text', key: k, from: a.text[k], to: b.text[k] });
  for (const k of keys(a.attr, b.attr)) {
    const x = a.attr[k] || {}; const y = b.attr[k] || {};
    for (const n of keys(x, y)) if (x[n] !== y[n]) out.push({ type: 'attr', key: k, name: n, from: x[n], to: y[n] });
  }
  for (const k of keys(a.hide, b.hide)) if (!!a.hide[k] !== !!b.hide[k]) out.push({ type: 'hide', key: k, from: !!a.hide[k], to: !!b.hide[k] });
  for (const k of keys(a.lists, b.lists)) if (stable(a.lists[k] || null) !== stable(b.lists[k] || null)) out.push({ type: 'list', key: k, from: a.lists[k], to: b.lists[k] });
  for (const k of keys(a.world.labels, b.world.labels)) if (a.world.labels[k] !== b.world.labels[k]) out.push({ type: 'label', key: k, from: a.world.labels[k], to: b.world.labels[k] });
  for (const k of keys(a.settings, b.settings)) if (a.settings[k] !== b.settings[k]) out.push({ type: 'setting', key: k, from: a.settings[k], to: b.settings[k] });
  return out;
}

// How many edits the overlay holds in total (against the site's defaults).
export function editCount(c) {
  const n = normalize(c);
  return Object.keys(n.text).length + Object.values(n.attr).reduce((s, o) => s + Object.keys(o).length, 0) + Object.keys(n.hide).length
    + Object.keys(n.lists).length + Object.keys(n.world.labels).length + Object.keys(n.settings).length;
}

export const scopeOf = (key) => String(key).split('/')[0];
