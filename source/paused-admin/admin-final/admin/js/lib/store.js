// The draft and everything around it: autosave, undo and redo, the published copy, local history, backups.
// Overlays (the content.json shape) are immutable values: every change replaces the draft with a new object.
//
// Storage (localStorage):
//   st-draft             the draft, exactly in the content.json shape (the preview frame reads this key)
//   st-admin-published   the published copy this device last saw
//   st-admin-history     the last 20 published snapshots, newest first: [{ rev, at, changes, content }]
//
// In an overlay, `rev` is the revision of the published copy the draft is based on (github.publish uses it to notice
// that someone else published in between).
//
// Exports (default instance on localStorage; the same functions on createStore({ storage, now, timers, ... })):
//   init() -> { draft, published, restored }      read both copies from this device (restored: a draft was found)
//   getDraft() / getPublished() -> overlay
//   commit(overlay, { coalesce?, label?, source? }) -> overlay     replace the draft: one undo step. Commits with the
//        same `coalesce` tag within 1.2 s are folded into one step (typing in one field). An overlay with a newer
//        `rev` than the draft's (the live copy, taken over) moves the draft's base forward; undo never moves it back.
//   apply(patches, opts?) -> overlay               commit(applyPatches(draft, patches)); patches as in content.js
//   setText(key, value, def?) / setAttr(key, name, value, def?) / setHidden(key, hidden) / setList(id, state)
//        / setLabel(def, value) / setSetting(name, value, def?)   single edits; typing coalesces per key
//   resetKey(type, key, name?)                     one edit back to the site's default (type as in diff())
//   resetSection(scope, { lists?, labels?, settings? })       every edit of a section back to the default
//   resetAll()                                     the whole draft back to the defaults
//   revertKey(type, key, name?) / revertSection(scope) / discardDraft()      back to what is published
//   undo() / redo() -> overlay | null              canUndo() / canRedo() -> boolean      endTyping()
//   dirty() -> boolean                             changes() -> diff(published, draft)   changeCount() -> number
//   changesByScope() -> { [scope]: n }             isChanged(type, key, name?) vs published / isEdited(...) vs default
//   pending() -> boolean                           an autosave is queued or failed      saveState() -> 'saved'|'pending'|'error'
//   flush()                                        write the draft now                   lastSaved() -> ms | 0
//   status() -> { state: 'live'|'unpublished'|'saving'|'error', dirty, count, savedAt, rev }
//   volatile() -> boolean                          this browser blocks storage: nothing is kept once the page closes
//   markPublished(overlay, { changes? })           after a successful publish: new published copy + one history entry
//   adoptPublished(overlay, { merge?, force?, keepDraft? }) -> { adopted, followed, merged, taken, conflicts, stale }
//        the remote copy was fetched. A clean draft follows it. A draft with local edits is left as it is and keeps
//        its `rev`, so publishing it reports the conflict; with { merge: true } it takes the remote edits it does
//        not touch instead (three-way merge; where both changed one entry the local one is kept and listed).
//        An older remote copy (a cache that has not caught up) is ignored: { stale: true }, unless `force` says it was
//        confirmed (the file was reset). With `keepDraft` a clean draft does not follow it, so its edits count as
//        unpublished again.
//   otherTab(key, text)                            another tab of this browser wrote st-draft or st-admin-published. Its
//        edits are taken over; edits made here in the meantime stay on top. (The default instance listens for this.)
//   history() -> [{ rev, at, changes, content }]   restore(rev) -> overlay | null   (undoable; then publish)
//   exportText() -> string                         exportFile() -> { name, text, type }
//   importText(text) -> { ok: true, content, warnings } | { ok: false, error, code }      does not change the draft
//   orphans(schema) -> [...]                       dropOrphans(schema) -> overlay
//   subscribe(fn(reason)) -> unsubscribe           reason: 'change' | 'saved' | 'published' | 'tab'
//   on(event, fn) -> unsubscribe                   events and payloads:
//        'change'    { draft, source, label }      source: 'commit'|'undo'|'redo'|'reset'|'revert'|'restore'|'published'|'merge'
//        'save'      { state: 'pending'|'saved'|'error', at }
//        'dirty'     { dirty, count }              only when either value changed
//        'history'   { canUndo, canRedo }
//        'published' { rev, published }
//        'merge'     { taken, conflicts }
import { blank, normalize, validate, sameContent, diff, applyPatches, resetScope, merge3, orphans as findOrphans, dropOrphans as removeOrphans, scopeOf } from './content.js';
import { safeStorage } from './auth.js';

const DRAFT = 'st-draft'; const PUB = 'st-admin-published'; const HIST = 'st-admin-history';

export function createStore(opts = {}) {
  const storage = opts.storage || safeStorage('localStorage');
  const now = opts.now || Date.now;
  const later = opts.setTimeout || ((fn, ms) => setTimeout(fn, ms));
  const cancel = opts.clearTimeout || ((id) => clearTimeout(id));
  const debounceMs = opts.debounceMs ?? 350;
  const coalesceMs = opts.coalesceMs ?? 1200;
  const maxUndo = opts.maxUndo ?? 200;
  const maxHistory = opts.maxHistory ?? 20;

  let draft = blank(); let pub = blank();
  let past = []; let future = [];
  let lastTag = null; let lastAt = 0;
  let savedAt = 0; let saveFailed = false; let timer = null;
  let lastDirty = null;
  let synced = blank(); let onDisk = null;   // the draft as this tab last wrote or read it, and its exact text
  const subs = new Set();
  const listeners = new Map();

  const readJSON = (k) => { try { const v = storage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } };
  function emit(event, payload) {
    for (const fn of [...(listeners.get(event) || [])]) { try { fn(payload); } catch (e) { /* one listener must not stop the others */ } }
  }
  function tell(reason) { for (const fn of [...subs]) { try { fn(reason); } catch (e) { /* as above */ } } }
  function dirtyCheck() {
    const d = !sameContent(draft, pub); const count = d ? diff(pub, draft).length : 0;
    if (!lastDirty || lastDirty.dirty !== d || lastDirty.count !== count) { lastDirty = { dirty: d, count }; emit('dirty', { ...lastDirty }); }
  }
  const historyState = () => emit('history', { canUndo: past.length > 0, canRedo: future.length > 0 });

  // ------------------------------------------------------------ saving
  function persist() {
    if (timer !== null) { cancel(timer); timer = null; }
    let text = null; try { text = storage.getItem(DRAFT); } catch (e) { text = null; }
    if (text !== null && text !== onDisk) takeOver(text);   // another tab saved since we last looked: keep its edits too
    try { onDisk = JSON.stringify(draft); storage.setItem(DRAFT, onDisk); synced = draft; savedAt = now(); saveFailed = !!storage.volatile; } catch (e) { saveFailed = true; }
    emit('save', { state: saveFailed ? 'error' : 'saved', at: savedAt });
    tell('saved');
  }
  function queue() {
    if (timer !== null) cancel(timer);
    timer = later(persist, debounceMs);
    emit('save', { state: 'pending', at: savedAt });
  }
  function changed(source, label) {
    queue();
    emit('change', { draft, source, label });
    tell('change');
    historyState();
    dirtyCheck();
  }

  /** Bring another tab's saved draft in: its edits, with the ones made here since the last save on top. */
  function takeOver(text) {
    let theirs = null; try { theirs = JSON.parse(text); } catch (e) { theirs = null; }
    onDisk = text;
    if (!theirs || typeof theirs !== 'object') return false;
    theirs = normalize(theirs);
    if (sameContent(theirs, draft)) { synced = theirs; return false; }
    const base = synced;
    const onto = (x) => normalize(merge3(base, x, theirs).content);
    draft = onto(draft); past = past.map(onto); future = future.map(onto); lastTag = null;   // undo here must not undo what was done there
    synced = theirs;
    tell('tab');
    return true;
  }
  function otherTab(key, text) {
    if (typeof text !== 'string' || text === onDisk) return;
    if (key === PUB) { let p = null; try { p = JSON.parse(text); } catch (e) { p = null; } if (p) { pub = normalize(p); draft = { ...draft, rev: Math.max(draft.rev, pub.rev), updatedAt: pub.updatedAt }; tell('published'); dirtyCheck(); } return; }
    if (key !== DRAFT) return;
    takeOver(text);
    if (!sameContent(draft, synced)) queue();   // edits made here that the other tab does not have yet
    dirtyCheck();
  }

  function init() {
    const d = readJSON(DRAFT); const p = readJSON(PUB);
    try { onDisk = storage.getItem(DRAFT); } catch (e) { onDisk = null; }
    pub = normalize(p);
    draft = d ? normalize(d) : pub;
    synced = draft;
    past = []; future = []; lastTag = null; lastAt = 0;
    savedAt = d ? now() : 0; saveFailed = false; lastDirty = null;
    if (timer !== null) { cancel(timer); timer = null; }
    return { draft, published: pub, restored: !!d };
  }

  // ------------------------------------------------------------ editing
  function push(next, { coalesce, label, source = 'commit' } = {}) {
    const clean = normalize(next);
    // `rev` says which published copy the draft is based on. It only moves forward: an overlay that carries a newer
    // one (the live copy, taken over on purpose) brings it along; an edit of the current draft leaves it alone.
    const newer = clean.rev > draft.rev;
    const value = { ...clean, rev: newer ? clean.rev : draft.rev, updatedAt: newer ? clean.updatedAt : draft.updatedAt };
    if (sameContent(value, draft)) {
      if (newer) { draft = { ...draft, rev: value.rev, updatedAt: value.updatedAt }; queue(); }
      return draft;
    }
    const t = now();
    const fold = !!coalesce && coalesce === lastTag && t - lastAt < coalesceMs && past.length > 0;
    if (!fold) { past.push(draft); if (past.length > maxUndo) past.shift(); }
    lastTag = coalesce || null; lastAt = t; future = [];
    draft = value;
    changed(source, label);
    return draft;
  }
  const commit = (next, o) => push(next, o);
  const apply = (patches, o) => push(applyPatches(draft, patches), o);
  const setText = (key, value, def, o) => apply([{ op: 'text', key, value, def }], { coalesce: `text:${key}`, ...o });
  const setAttr = (key, name, value, def, o) => apply([{ op: 'attr', key, name, value, def }], { coalesce: `attr:${key}:${name}`, ...o });
  const setHidden = (key, hidden, o) => apply([{ op: 'hide', key, hidden: !!hidden }], o);
  const setList = (id, state, o) => apply([{ op: 'list', id, state }], o);
  const setLabel = (def, value, o) => apply([{ op: 'label', def, value }], { coalesce: `label:${def}`, ...o });
  const setSetting = (name, value, def, o) => apply([{ op: 'setting', name, value, def }], { coalesce: `setting:${name}`, ...o });
  const endTyping = () => { lastTag = null; };

  function patchFor(type, key, name, value) {
    switch (type) {
      case 'text': return { op: 'text', key, value };
      case 'attr': return { op: 'attr', key, name, value };
      case 'hide': return { op: 'hide', key, hidden: !!value };
      case 'list': return { op: 'list', id: key, state: value || null };
      case 'label': return { op: 'label', def: key, value };
      case 'setting': return { op: 'setting', name: key, value };
      default: return null;
    }
  }
  const valueIn = (c, type, key, name) => {
    switch (type) {
      case 'text': return c.text[key];
      case 'attr': return (c.attr[key] || {})[name];
      case 'hide': return !!c.hide[key];
      case 'list': return c.lists[key];
      case 'label': return c.world.labels[key];
      case 'setting': return c.settings[key];
      default: return undefined;
    }
  };
  const resetKey = (type, key, name) => apply([patchFor(type, key, name, null)], { source: 'reset', label: 'Reset' });
  const resetSection = (scope, extra) => push(resetScope(draft, scope, extra), { source: 'reset', label: 'Reset section' });
  const resetAll = () => push({ ...blank(), rev: draft.rev, updatedAt: draft.updatedAt }, { source: 'reset', label: 'Reset everything' });
  const revertKey = (type, key, name) => apply([patchFor(type, key, name, valueIn(pub, type, key, name))], { source: 'revert', label: 'Revert' });
  function revertSection(scope) {
    const mine = resetScope(draft, scope);
    const inScope = (o) => Object.keys(o).filter((k) => scopeOf(k) === scope).reduce((x, k) => { x[k] = o[k]; return x; }, {});
    return push({ ...mine, text: { ...mine.text, ...inScope(pub.text) }, attr: { ...mine.attr, ...inScope(pub.attr) }, hide: { ...mine.hide, ...inScope(pub.hide) } }, { source: 'revert', label: 'Revert section' });
  }
  const discardDraft = () => push(pub, { source: 'revert', label: 'Discard changes' });

  function undo() {
    if (!past.length) return null;
    future.push(draft); draft = { ...past.pop(), rev: draft.rev, updatedAt: draft.updatedAt }; lastTag = null;
    changed('undo');
    return draft;
  }
  function redo() {
    if (!future.length) return null;
    past.push(draft); draft = { ...future.pop(), rev: draft.rev, updatedAt: draft.updatedAt }; lastTag = null;
    changed('redo');
    return draft;
  }

  // ------------------------------------------------------------ against the published copy
  const dirty = () => !sameContent(draft, pub);
  const changes = () => diff(pub, draft);
  function changesByScope() {
    const out = {};
    for (const c of changes()) {
      const scope = c.type === 'text' || c.type === 'attr' || c.type === 'hide' ? scopeOf(c.key) : c.type === 'label' ? '3d' : c.type === 'list' ? `list:${c.key}` : 'settings';
      out[scope] = (out[scope] || 0) + 1;
    }
    return out;
  }
  const isChanged = (type, key, name) => { const a = valueIn(draft, type, key, name); const b = valueIn(pub, type, key, name); return typeof a === 'object' || typeof b === 'object' ? JSON.stringify(a ?? null) !== JSON.stringify(b ?? null) : a !== b; };
  const isEdited = (type, key, name) => { const a = valueIn(draft, type, key, name); return type === 'hide' ? a === true : a !== undefined; };
  const saveState = () => (saveFailed ? 'error' : timer !== null ? 'pending' : 'saved');
  function status() {
    const d = dirty();
    return { state: saveFailed ? 'error' : timer !== null ? 'saving' : d ? 'unpublished' : 'live', dirty: d, count: d ? changes().length : 0, savedAt, rev: pub.rev };
  }

  function writeHistory(list) {
    let h = list.slice(0, maxHistory);
    // a full disk: keep the newest snapshots that still fit
    while (h.length) {
      try { storage.setItem(HIST, JSON.stringify(h)); return h; } catch (e) { h = h.slice(0, h.length - 1); }
    }
    try { storage.removeItem(HIST); } catch (e) { /* ignore */ }
    return h;
  }
  const history = () => { const h = readJSON(HIST); return Array.isArray(h) ? h.filter((x) => x && typeof x === 'object' && x.content).map((x) => ({ rev: Number(x.rev) || 0, at: x.at || null, changes: Number(x.changes) || 0, content: normalize(x.content) })) : []; };

  function markPublished(content, o = {}) {
    const before = pub;
    pub = normalize(content);
    draft = { ...draft, rev: pub.rev, updatedAt: pub.updatedAt };
    const entry = { rev: pub.rev, at: pub.updatedAt || new Date(now()).toISOString(), changes: o.changes ?? diff(before, pub).length, content: pub };
    writeHistory([entry, ...history().filter((h) => h.rev !== pub.rev)]);
    try { storage.setItem(PUB, JSON.stringify(pub)); } catch (e) { /* the next visit fetches it again */ }
    persist();
    emit('published', { rev: pub.rev, published: pub });
    tell('published');
    dirtyCheck();
    return pub;
  }

  function adoptPublished(content, o = {}) {
    const incoming = normalize(content);
    if (incoming.rev < pub.rev && !o.force) return { adopted: false, stale: true, followed: false, merged: false, taken: 0, conflicts: [] };
    const before = pub;
    const wasClean = sameContent(draft, before);
    const moved = !sameContent(incoming, before);
    pub = incoming;
    try { storage.setItem(PUB, JSON.stringify(pub)); } catch (e) { /* ignore */ }
    const result = { adopted: true, stale: false, followed: false, merged: false, taken: 0, conflicts: [] };
    if (o.force) draft = { ...draft, updatedAt: pub.updatedAt };   // its base is this copy now; `rev` only moves forward
    if (o.force && o.keepDraft) queue();
    else if (wasClean) {
      // nothing was edited here: the draft simply follows what is published (not an undo step)
      if (!sameContent(draft, pub) || draft.rev !== pub.rev) { draft = { ...pub, rev: Math.max(pub.rev, draft.rev) }; lastTag = null; result.followed = true; changed('published'); }
    } else if (moved && o.merge === true) {
      const m = merge3(before, draft, pub);
      const merged = { ...normalize(m.content), rev: Math.max(pub.rev, draft.rev), updatedAt: pub.updatedAt };
      if (!sameContent(merged, draft)) { past.push(draft); if (past.length > maxUndo) past.shift(); future = []; lastTag = null; }
      draft = merged;
      result.merged = true; result.taken = m.taken; result.conflicts = m.conflicts;
      changed('merge');
      emit('merge', { taken: m.taken, conflicts: m.conflicts });
    } else if (draft.rev !== pub.rev && !moved) {
      draft = { ...draft, rev: pub.rev, updatedAt: pub.updatedAt };
      queue();
    }
    emit('published', { rev: pub.rev, published: pub });
    tell('published');
    dirtyCheck();
    return result;
  }

  function restore(rev) {
    const h = history().find((x) => x.rev === Number(rev));
    if (!h) return null;
    return push(h.content, { source: 'restore', label: `Restore revision ${h.rev}` });
  }

  // ------------------------------------------------------------ backups
  const exportText = () => JSON.stringify(draft, null, 2) + '\n';
  function exportFile() {
    const d = new Date(now());
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { name: `wedding-site-content-${stamp}-rev${draft.rev}.json`, text: exportText(), type: 'application/json' };
  }
  function importText(text) {
    const r = validate(text);
    if (!r.ok) return { ok: false, error: r.error, code: r.code };
    // an imported backup becomes the draft on top of what is published now, so publishing it is not a conflict
    return { ok: true, content: { ...r.content, rev: pub.rev, updatedAt: pub.updatedAt }, warnings: r.warnings };
  }

  return {
    init, otherTab, volatile: () => !!storage.volatile, getDraft: () => draft, getPublished: () => pub,
    commit, apply, setText, setAttr, setHidden, setList, setLabel, setSetting, endTyping,
    resetKey, resetSection, resetAll, revertKey, revertSection, discardDraft,
    undo, redo, canUndo: () => past.length > 0, canRedo: () => future.length > 0,
    dirty, changes, changeCount: () => changes().length, changesByScope, isChanged, isEdited,
    pending: () => timer !== null || saveFailed, saveState, flush: () => { if (timer !== null) persist(); }, lastSaved: () => savedAt, status,
    markPublished, adoptPublished, history, restore,
    exportText, exportFile, importText,
    orphans: (schema) => findOrphans(draft, schema),
    dropOrphans: (schema) => push(removeOrphans(draft, findOrphans(draft, schema)), { source: 'reset', label: 'Remove leftover edits' }),
    subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); },
    on: (event, fn) => { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(fn); return () => listeners.get(event).delete(fn); },
  };
}

// ---- the default instance ----
let instance = null;
function getDefault() {
  if (!instance) {
    instance = createStore();
    // never lose the last keystrokes when the tab is closed or put in the background
    if (typeof globalThis.addEventListener === 'function') {
      globalThis.addEventListener('pagehide', () => instance.flush());
      globalThis.addEventListener('storage', (e) => instance.otherTab(e.key, e.newValue));
      globalThis.addEventListener('visibilitychange', () => { if (globalThis.document && globalThis.document.visibilityState === 'hidden') instance.flush(); });
    }
  }
  return instance;
}
const bind = (name) => (...a) => getDefault()[name](...a);
export const volatile = bind('volatile'); export const init = bind('init'); export const getDraft = bind('getDraft'); export const getPublished = bind('getPublished');
export const commit = bind('commit'); export const apply = bind('apply');
export const setText = bind('setText'); export const setAttr = bind('setAttr'); export const setHidden = bind('setHidden');
export const setList = bind('setList'); export const setLabel = bind('setLabel'); export const setSetting = bind('setSetting'); export const endTyping = bind('endTyping');
export const resetKey = bind('resetKey'); export const resetSection = bind('resetSection'); export const resetAll = bind('resetAll');
export const revertKey = bind('revertKey'); export const revertSection = bind('revertSection'); export const discardDraft = bind('discardDraft');
export const undo = bind('undo'); export const redo = bind('redo'); export const canUndo = bind('canUndo'); export const canRedo = bind('canRedo');
export const dirty = bind('dirty'); export const changes = bind('changes'); export const changeCount = bind('changeCount'); export const changesByScope = bind('changesByScope');
export const isChanged = bind('isChanged'); export const isEdited = bind('isEdited');
export const pending = bind('pending'); export const saveState = bind('saveState'); export const flush = bind('flush'); export const lastSaved = bind('lastSaved'); export const status = bind('status');
export const markPublished = bind('markPublished'); export const adoptPublished = bind('adoptPublished'); export const history = bind('history'); export const restore = bind('restore');
export const exportText = bind('exportText'); export const exportFile = bind('exportFile'); export const importText = bind('importText');
export const orphans = bind('orphans'); export const dropOrphans = bind('dropOrphans');
export const subscribe = bind('subscribe'); export const on = bind('on');
