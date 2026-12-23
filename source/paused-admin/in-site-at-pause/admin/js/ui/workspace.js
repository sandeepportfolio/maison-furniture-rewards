// The signed-in workspace: top bar, navigation, editor, live preview, and on phones the three tabs.
import { h, debounce, isPhone, plural, swap, wait, reducedMotion } from './dom.js';
import { sitePage } from '../lib/sitepage.js';
import { icon } from './icons.js';
import { toaster } from './toast.js';
import { openDialog, confirmDialog } from './dialog.js';
import { field } from './fields.js';
import { previewPane } from './preview.js';
import { AREAS, renderArea, tile, identVars, fieldMeta } from './areas.js';
import { renderSection, renderSearch } from './texts.js';
import { renderPublish, publishFlow, changeSummary } from './publish.js';
import * as ops from './ops.js';

const UI_KEY = 'st-admin-ui';
const readUI = () => { try { return JSON.parse(localStorage.getItem(UI_KEY)) || {}; } catch (e) { return {}; } };

export function workspace(root, { deps, siteUrl, user, key: firstKey, stay, onSignOut }) {
  const store = deps.store;
  let key = firstKey;
  const ui = readUI();
  const saveUI = () => { try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch (e) { /* not essential */ } };

  let bound = []; let refreshers = []; let connFns = []; let fieldByKey = new Map(); let fieldById = new Map();
  let unitIndex = new Map(); let elIndex = new Map(); let labelIndex = new Map(); let counts = {}; let pending = new Set(); let query = ''; let view = 'list'; let sheet = null;
  const cleanups = [];

  const ws = {
    root, deps, siteUrl, toast: toaster(root), repo: null,
    schema: null, api: null, values: {}, selection: null, area: ui.area || 'couple',
    device: ui.device === 'desktop' ? 'desktop' : 'phone', conn: { state: 'unknown' }, editorEl: null,
    get content() { return store.getDraft(); }, get published() { return store.getPublished(); }, get dirty() { return store.dirty(); },
    onRefresh(fn) { refreshers.push(fn); }, onConn(fn) { connFns.push(fn); }, foldState: {},
  };
  const ctx = () => ({ api: ws.api, schema: ws.schema, content: ws.content });

  // ------------------------------------------------------------ values, counts
  ws.valueOf = (u) => {
    const c = ws.content;
    if (u.kind === 'attr') return (c.attr[u.key] && u.attr in c.attr[u.key]) ? c.attr[u.key][u.attr] : u.def;
    if (u.kind === 'label3d') return c.world.labels[u.def] || u.def;
    return u.key in c.text ? c.text[u.key] : u.def;
  };
  ws.isChanged = (u) => ws.valueOf(u) !== u.def;
  ws.sectionCount = (id) => counts[id] || 0;
  ws.modelProblems = () => { try { return deps.model.check(ctx()) || []; } catch (e) { return []; } };
  ws.itemUnits = (listId, itemId) => {
    if (!ws.schema) return [];
    const units = ws.schema.units;
    let out = units.filter((u) => u.list === listId && u.item === itemId);
    if (!out.length) { const l = (ws.schema.lists || []).find((x) => x.id === listId); const it = l && l.items.find((i) => i.id === itemId); if (it && Array.isArray(it.keys)) out = it.keys.map((k) => unitIndex.get(k)).filter(Boolean); }
    if (!out.length) { const p = `${listId}/${itemId}/`; out = units.filter((u) => u.key.startsWith(p)); }
    return out;
  };
  // edits whose place is no longer on the page (the page was changed after they were made)
  ws.orphans = () => {
    if (!ws.schema) return [];
    let list = null;
    if (store.orphans) { try { list = store.orphans(ws.schema); } catch (e) { list = null; } }
    if (!list) list = Object.keys(ws.content.text).filter((k) => !unitIndex.has(k)).map((k) => ({ type: 'text', key: k, value: ws.content.text[k] }));
    // the schema names an element only where it carries an editable attribute: the page itself answers for the rest
    const onPage = (k) => { try { return !!(ws.api && ws.api.has && ws.api.has(k)); } catch (e) { return false; } };
    const canAsk = !!(ws.api && ws.api.has);
    return list.filter((o) => (o.type === 'hide' || o.type === 'attr' ? canAsk && !onPage(o.key) : true));
  };

  function compute() {
    // while the preview reloads the structured model has no page to read: keep the last values on show
    if (ws.api || !ws.schema) { try { ws.values = ws.schema && ws.api ? deps.model.read(ctx()) || {} : {}; } catch (e) { ws.values = {}; } }
    counts = {};
    if (ws.schema) {
      for (const u of ws.schema.units) if (ws.isChanged(u)) counts[u.section] = (counts[u.section] || 0) + 1;
      for (const s of ws.schema.sections) if (s.key && ws.content.hide[s.key]) counts[s.id] = (counts[s.id] || 0) + 1;
    }
    for (const a of AREAS) {
      if (a.fields) counts[a.id] = Object.keys(ws.values).filter((f) => a.fields.some((p) => f.startsWith(p)) && String(ws.values[f].value) !== String(ws.values[f].def)).length;
    }
    const lists = ws.content.lists || {};
    counts.questions = Object.keys(lists).length + (ws.schema ? ws.schema.units.filter((u) => u.item && u.kind === 'text' && ws.isChanged(u)).length : 0);
    // which parts hold changes that are not published yet
    pending = new Set();
    for (const d of ops.diff(ws.published, ws.content)) {
      if (d.type === 'text' || d.type === 'attr') { const u = d.type === 'text' ? unitIndex.get(d.key) : elIndex.get(d.key); if (u) { pending.add('text:' + u.section); if (u.item) pending.add('questions'); } }
      else if (d.type === 'hide') { const s = ws.schema && ws.schema.sections.find((x) => x.key === d.key); if (s) pending.add('text:' + s.id); }
      else if (d.type === 'label') { const u = labelIndex.get(d.key); if (u) pending.add('text:' + u.section); }
      else if (d.type === 'list') pending.add('questions');
      else if (d.type === 'setting' && d.key.startsWith('m.')) { for (const a of AREAS) if (a.fields && a.fields.some((p) => d.key.slice(2).startsWith(p))) pending.add(a.id); }
    }
  }

  // ------------------------------------------------------------ the edit pipeline
  // Some changes only show after the frame is reloaded (it then reads the saved draft): 3D lettering while the world
  // is running, the countdown's target, a text whose node a script has replaced. One reload after the typing stops.
  const reloadPreview = debounce(() => preview.load({ soft: true }), 700);
  const syncPreview = debounce(() => {
    if (!ws.api) return;
    let ok = false;
    try { ok = ws.api.load(ws.content) !== false; } catch (e) { ok = false; }
    if (!ok) reloadPreview();
  }, 160);
  // show a place in the preview, and remember it so a reloaded frame comes back to it
  ws.showInPreview = (k) => { ws.shown = k; if (ws.api) { try { ws.api.focus(k); } catch (e) { /* preview busy */ } } };

  function apply(patches, tag, source) {
    if (!patches || !patches.length) return;
    store.commit(ops.applyPatches(store.getDraft(), patches), { coalesce: tag });
    let live = !!ws.api; let gone = false;
    if (live) for (const p of patches) if (!ops.sendPatch(ws.api, p)) { live = false; if (p.op === 'text') gone = true; }
    if (gone) reloadPreview(); else if (!live) syncPreview();
    refresh({ source });
  }
  function refresh(o = {}) {
    compute();
    for (const b of bound) { if (!o.force && b.f && document.activeElement === b.f.input) continue; b.sync(); }
    for (const fn of refreshers) fn();
    paintChrome(); paintCounts();
  }
  ws.refresh = () => refresh({ force: true });

  ws.editText = (group, value, f) => apply(group.map((u) => ({ op: 'text', key: u.key, value, def: u.def })), 't:' + group[0].key, f);
  // A structured edit needs the page to work out its patches. One made while the preview reloads waits for it.
  const waiting = new Map();
  ws.editModel = (id, value, f) => {
    if (!ws.api && ws.schema) {
      waiting.delete(id); waiting.set(id, value);
      if (ws.values[id]) ws.values[id] = { ...ws.values[id], value: value === '' || value === null || value === undefined ? ws.values[id].def : value };
      return;
    }
    let patches = [];
    try { patches = deps.model.write(ctx(), id, value) || []; } catch (e) { ws.toast.show('That detail could not be changed just now.', { tone: 'error' }); }
    apply(patches, 'm:' + id, f);
  };
  const flushWaiting = () => { const list = [...waiting]; waiting.clear(); for (const [id, value] of list) ws.editModel(id, value); };
  ws.inlineEdit = (k, value) => { const u = unitIndex.get(k); if (!u) return; apply([{ op: 'text', key: k, value, def: u.def }], 't:' + k); refresh({ force: true }); ws.toast.show('Changed on the page.'); };
  ws.editList = (id, state, o = {}) => {
    const tag = 'list:' + id + ':' + Date.now();
    let next = ops.withList(store.getDraft(), id, state);
    if (o.dropPrefix) { const text = { ...next.text }; for (const k in text) if (k.startsWith(o.dropPrefix)) delete text[k]; next = { ...next, text }; }
    store.commit(next, { coalesce: tag });
    let ok = false;
    try { ok = !!ws.api && ws.api.setList(id, state) !== false; } catch (e) { ok = false; }
    if (!ok && ws.api) { try { ok = ws.api.load(ws.content) !== false; } catch (e) { ok = false; } }
    if (!ok) { preview.load({ soft: true }); return; }
    indexSchema();
    if (o.fill) {
      const patches = o.fill(ws.itemUnits(id, o.item));
      if (patches.length) { store.commit(ops.applyPatches(store.getDraft(), patches), { coalesce: tag }); patches.forEach((p) => ops.sendPatch(ws.api, p)); }
    }
    rerender();
    if (o.then) o.then();
  };
  ws.resetSection = async (section) => {
    const n = ws.sectionCount(section.id);
    if (!n || !(await confirmDialog(root, { title: `Reset “${section.title}”?`, text: `${plural(n, 'change')} in this section go back to the original words. You can undo this.`, confirm: 'Reset the section', danger: true }))) return;
    const patches = [];
    for (const u of ws.schema.units) {
      if (u.section !== section.id || !ws.isChanged(u)) continue;
      if (u.kind === 'text') patches.push({ op: 'text', key: u.key, value: u.def, def: u.def });
      else if (u.kind === 'attr') patches.push({ op: 'attr', key: u.key, name: u.attr, value: u.def, def: u.def });
      else patches.push({ op: 'label', def: u.def, value: u.def });
    }
    if (section.key && ws.content.hide[section.key]) patches.push({ op: 'hide', key: section.key, hidden: false });
    apply(patches, null);
    refresh({ force: true });
    ws.toast.show(`“${section.title}” is back to the original.`, { action: { label: 'Undo', run: () => ws.undo() } });
  };
  ws.dropOrphan = (o) => {
    const p = o.type === 'attr' ? { op: 'attr', key: o.key, name: o.name } : o.type === 'hide' ? { op: 'hide', key: o.key, hidden: false } : o.type === 'label' ? { op: 'label', def: o.key, value: null }
      : o.type === 'list' ? { op: 'list', id: o.key, state: null } : { op: 'text', key: o.key };
    apply([p], null); rerender();
  };

  function afterReplace() {
    let ok = false;
    if (ws.api) { try { ok = ws.api.load(ws.content) !== false; } catch (e) { ok = false; } }
    if (ws.api && !ok) { indexSchema(); rerender(); preview.load({ soft: true }); return; }
    if (ws.api) indexSchema();
    rerender();
  }
  ws.undo = () => { if (store.undo()) afterReplace(); };
  ws.redo = () => { if (store.redo()) afterReplace(); };
  ws.replaceDraft = (content, message) => {
    store.commit(ops.normalize({ ...content, rev: ws.published.rev, updatedAt: ws.published.updatedAt }), {});
    afterReplace();
    if (message) ws.toast.show(message, { action: { label: 'Undo', run: () => ws.undo() } });
  };
  // My unpublished edits on top of someone else's published copy. Where both changed the same words, mine are kept.
  const onTopOf = (remote, base, mine) => {
    let merged = mine;
    if (deps.merge3) { try { merged = deps.merge3(base, mine, remote).content; } catch (e) { merged = mine; } }
    return ops.normalize({ ...merged, rev: remote.rev, updatedAt: remote.updatedAt });
  };
  const liveCopy = async (remote) => {
    let r = remote;
    if (!r && deps.github.read) { try { r = await deps.github.read(); } catch (e) { r = null; } }
    return r ? ops.normalize(r) : null;
  };
  ws.adoptRemote = async (remote) => {
    const r = await liveCopy(remote);
    if (!r) { ws.toast.show('The live version could not be loaded. Try again in a moment.', { tone: 'error' }); return; }
    const base = store.getPublished(); const mine = store.getDraft();
    store.adoptPublished(r); store.commit(r, {});
    afterReplace();
    ws.toast.show('The editor now shows what is live.', { ms: 12000, action: { label: 'Bring my changes back', run: () => { store.commit(onTopOf(r, base, mine), {}); afterReplace(); } } });
  };
  // before "Publish mine": take the live copy as the new starting point and keep my edits on top of it
  ws.rebaseOn = async (remote) => {
    const r = await liveCopy(remote);
    if (!r) return false;
    const base = store.getPublished(); const mine = store.getDraft();
    store.adoptPublished(r); store.commit(onTopOf(r, base, mine), {});
    afterReplace();
    return true;
  };
  ws.downloadBackup = () => {
    const blob = new Blob([store.exportText()], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `wedding-site-backup-${new Date().toISOString().slice(0, 10)}.json` });
    root.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    ws.toast.show('Backup downloaded.');
  };

  // ------------------------------------------------------------ fields bound to the content
  const bind = (f, sync) => { bound.push({ f, sync }); };
  ws.mfield = (id, o = {}) => {
    const v = ws.values[id];
    if (!v) return h('div.sta-field.sta-field--off', h('div.sta-field__head', h('span.sta-field__label', o.label)), h('p.sta-field__hint', h('span.sta-field__note', 'This detail is not connected to the page yet.')));
    const f = modelField(id, o);
    bind(f, () => { const x = ws.values[id]; if (x) f.set(x.value, x.def); });
    fieldById.set(id, f);
    return f.el;
  };
  // the place in the preview that a structured field feeds
  // … preferring the section the field is about, and a place that is visible at the preview's width
  let nodeMap = null;
  function shown(k) {
    if (!nodeMap) {
      nodeMap = new Map();
      try {
        const doc = preview.doc(); const w = doc.createTreeWalker(doc.body, 4); let n;
        while ((n = w.nextNode())) { const key = ws.api.keyOf(n); if (key && !nodeMap.has(key)) nodeMap.set(key, n); }
      } catch (e) { /* no keyOf: every place counts as visible */ return true; }
    }
    const n = nodeMap.get(k); const el = n && n.parentElement;
    if (!el || !el.isConnected) return false;
    const r = el.getClientRects();
    return r.length > 0 && r[0].width > 2 && r[0].height > 2;
  }
  const homeOf = (id) => { const e = /^events\.(\w+)\./.exec(id); return e ? [e[1], 'glance', 'invitation'] : id.startsWith('rituals.') ? ['wedding'] : id.startsWith('couple.') ? ['hero', 'invitation', 'finale'] : id.startsWith('place.') ? ['hero', 'glance', 'travel'] : id === 'settings.share' ? ['finale'] : []; };
  const targetOf = (id) => {
    let keys = [];
    try { keys = (deps.model.targets ? deps.model.targets(ctx(), id) : null) || []; } catch (e) { keys = []; }
    const x = ws.values[id]; if (x && x.key) keys = [x.key, ...keys];
    if (!keys.length) return null;
    const home = homeOf(id);
    const rank = (k) => { const u = unitIndex.get(k); const s = u ? u.section : ''; const i = home.indexOf(s); return i >= 0 ? i : /^(nav|menu|rail|page)$/.test(s) ? 99 : 50; };
    const sorted = [...new Set(keys)].sort((a, b) => rank(a) - rank(b));
    return sorted.find(shown) || sorted[0];
  };
  function modelField(id, o = {}) {
    const v = ws.values[id];
    const f = field({ ...o, id, value: v.value, def: v.def, places: v.places,
      onInput: (val) => {
        let check = null; try { check = deps.model.validate ? deps.model.validate(id, val) : null; } catch (e) { check = null; }
        f.setError(check && check.ok === false ? check.message || 'This value cannot be used.' : '');
        ws.editModel(id, val, f);
      },
      onFocus: () => { const k = targetOf(id); if (k) ws.showInPreview(k); } });
    return f;
  }
  ws.tfield = (group, o = {}) => {
    const u = group[0];
    const fresh = !!u.item && Object.values(ws.content.lists || {}).some((l) => (l.added || []).some((a) => a.id === u.item));
    const f = field({ label: o.label || u.label, kind: o.kind || 'area', value: ws.valueOf(u), def: u.def, repeat: group.length, fresh, onInput: (val) => ws.editText(group, val, f), onFocus: () => ws.select(u.key, 'editor') });
    bind(f, () => f.set(ws.valueOf(u)));
    for (const g of group) fieldByKey.set(g.key, f);
    f.el.dataset.key = u.key;
    if (ws.selection && group.some((g) => g.key === ws.selection)) f.select(true);
    return f.el;
  };
  ws.afield = (u) => {
    const near = u.context && u.context.near ? ` · ${u.context.near}` : '';
    const f = field({ label: u.label + near, kind: u.attr === 'href' ? 'url' : 'text', value: ws.valueOf(u), def: u.def, onInput: (val) => apply([{ op: 'attr', key: u.key, name: u.attr, value: val, def: u.def }], `a:${u.key}@${u.attr}`, f) });
    bind(f, () => f.set(ws.valueOf(u)));
    return f.el;
  };
  ws.lfield = (u) => {
    const f = field({ label: `${u.label} “${u.def}”`, kind: 'label3d', value: ws.valueOf(u), def: u.def, maxLength: u.same ? u.def.length : 24, note: u.same ? `Carved in 3D: exactly ${u.def.length === 1 ? 'one character' : u.def.length + ' characters'}, capitals, numbers or &.` : 'Carved in 3D: capital letters, numbers, & and spaces only.', onInput: (val) => apply([{ op: 'label', def: u.def, value: val }], 'l:' + u.def, f) });
    bind(f, () => f.set(ws.valueOf(u)));
    return f.el;
  };
  ws.hfield = (hideKey, o = {}) => {
    const f = field({ label: o.label, kind: 'toggle', value: !ws.content.hide[hideKey], def: true, onInput: (val) => apply([{ op: 'hide', key: hideKey, hidden: !val }], null, f) });
    bind(f, () => f.set(!ws.content.hide[hideKey]));
    return f.el;
  };

  // ------------------------------------------------------------ chrome: top bar
  const chip = h('span.sta-save__chip'); const chipSub = h('span.sta-save__sub');
  const save = h('div.sta-save', { role: 'status', 'aria-live': 'polite' }, chip, chipSub);
  const undoBtn = h('button.sta-iconbtn', { type: 'button', 'aria-label': 'Undo', title: 'Undo (Ctrl or ⌘ + Z)', 'aria-keyshortcuts': 'Control+Z Meta+Z', onclick: () => ws.undo() }, icon('undo'));
  const redoBtn = h('button.sta-iconbtn', { type: 'button', 'aria-label': 'Redo', title: 'Redo (Ctrl or ⌘ + Shift + Z)', 'aria-keyshortcuts': 'Control+Shift+Z Meta+Shift+Z', onclick: () => ws.redo() }, icon('redo'));
  const devBtn = (d, label, ic) => h('button.sta-seg__btn', { type: 'button', 'aria-pressed': String(ws.device === d), 'data-device': d, title: label, onclick: () => ws.setDevice(d) }, icon(ic), h('span.sta-sr', label));
  const seg = h('div.sta-seg', { role: 'group', 'aria-label': 'Preview size' }, devBtn('phone', 'Phone preview', 'phone'), devBtn('desktop', 'Desktop preview', 'desktop'));
  const showPv = h('button.sta-iconbtn.sta-top__showpv', { type: 'button', 'aria-label': 'Show the preview', title: 'Show the preview', onclick: () => ws.setPreviewOpen(true) }, icon('panel'));
  const viewSite = h('a.sta-btn.sta-btn--ghost.sta-top__view', { href: sitePage(siteUrl), target: '_blank', rel: 'noopener' }, h('span', 'View site'), icon('external'));
  const pubCount = h('span.sta-btn__count', { hidden: true });
  const pubBtn = h('button.sta-btn.sta-btn--primary.sta-top__publish', { type: 'button', onclick: () => publishFlow(ws) }, icon('send'), h('span', 'Publish'), pubCount);
  const moreBtn = h('button.sta-iconbtn', { type: 'button', 'aria-label': 'More', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => toggleMenu() }, icon('more'));
  const menu = h('div.sta-menu', { role: 'menu', hidden: true });
  const top = h('header.sta-top',
    h('div.sta-top__brand', h('span.sta-mark', { 'aria-hidden': 'true' }, h('span', 'S'), h('span.sta-mark__amp', '&'), h('span', 'T')), h('div.sta-top__title', h('b', 'Srinivas & Thapaswini'), h('span', 'Site editor'))),
    save,
    h('div.sta-top__tools', h('div.sta-top__hist', undoBtn, redoBtn), seg, showPv, viewSite, pubBtn, h('div.sta-top__more', moreBtn, menu)));

  function toggleMenu(force) {
    const open = force === undefined ? menu.hidden : force;
    menu.hidden = !open; moreBtn.setAttribute('aria-expanded', String(open));
    if (!open) return;
    const item = (label, ic, run) => h('button.sta-menu__item', { type: 'button', role: 'menuitem', onclick: () => { toggleMenu(false); run(); } }, icon(ic), h('span', label));
    swap(menu,
      item('View the site', 'external', () => window.open(sitePage(siteUrl), '_blank', 'noopener')),
      item('Download a backup', 'download', () => ws.downloadBackup()),
      item('Keyboard shortcuts', 'info', showShortcuts),
      item('Sign out', 'logout', () => ws.signOut()));
    menu.firstChild.focus();
  }
  const onDocDown = (e) => { if (!menu.hidden && !menu.parentElement.contains(e.target)) toggleMenu(false); };
  document.addEventListener('pointerdown', onDocDown);
  cleanups.push(() => document.removeEventListener('pointerdown', onDocDown));
  menu.addEventListener('keydown', (e) => {
    const items = Array.from(menu.children); const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    else if (e.key === 'Escape') { e.stopPropagation(); toggleMenu(false); moreBtn.focus(); }
  });

  function showShortcuts() {
    const k = (...keys) => h('span.sta-keys', keys.map((x) => h('kbd', x)));
    openDialog(root, { title: 'Keyboard shortcuts', body: h('dl.sta-shortcuts',
      h('dt', k('Ctrl / ⌘', 'S')), h('dd', 'Save the draft on this device now'),
      h('dt', k('Ctrl / ⌘', 'Z')), h('dd', 'Undo'),
      h('dt', k('Ctrl / ⌘', 'Shift', 'Z')), h('dd', 'Redo'),
      h('dt', k('/')), h('dd', 'Search every text on the page'),
      h('dt', k('Esc')), h('dd', 'Clear the search, or close a dialog'),
      h('dt', k('↑', '↓')), h('dd', 'On a question’s handle: move it up or down')), actions: [{ label: 'Close', kind: 'primary', value: true }] });
  }

  function paintChrome() {
    const dirty = store.dirty();
    let n = 0;
    if (dirty) { try { n = ws.schema ? changeSummary(ws).total : ops.diff(ws.published, ws.content).length; } catch (e) { n = 1; } }
    save.dataset.state = dirty ? 'draft' : 'live';
    swap(chip, h('i.sta-save__dot', { 'aria-hidden': 'true' }), dirty ? [h('span.sta-save__long', plural(n || 1, 'unpublished change')), h('span.sta-save__short', { 'aria-hidden': 'true' }, `${n || 1} unpublished`)] : 'Live');
    chipSub.textContent = store.pending() ? 'Saving…' : dirty ? 'Saved on this device' : 'Matches the live site';
    undoBtn.disabled = !store.canUndo(); redoBtn.disabled = !store.canRedo();
    pubCount.hidden = !dirty; pubCount.textContent = String(n || 1);
    pubBtn.classList.toggle('is-idle', !dirty);
    pubBtn.setAttribute('aria-label', dirty ? `Publish ${plural(n || 1, 'change')}` : 'Publish: nothing new to publish');
    tabBadge.hidden = !dirty; tabBadge.textContent = String(n || 1);
  }
  cleanups.push(store.subscribe((why) => { if (why === 'saved' || why === 'published') paintChrome(); }));

  // ------------------------------------------------------------ navigation
  const navBody = h('div.sta-nav__body');
  const nav = h('nav.sta-nav', { 'aria-label': 'Parts of the site' }, navBody);
  const navItems = new Map();
  function navItem(id, title, tileEl, sub) {
    const badge = h('span.sta-nav__badge', { hidden: true });
    const b = h('button.sta-nav__item', { type: 'button', 'data-area': id, onclick: () => ws.setArea(id, { user: true }) }, tileEl, h('span.sta-nav__text', h('b', title), sub ? h('small', sub) : null), badge, h('span.sta-nav__chev', icon('right')));
    navItems.set(id, { b, badge, title });
    return h('li', b);
  }
  function paintNav() {
    navItems.clear();
    const groups = [
      h('div.sta-nav__group', h('h2.sta-nav__label', 'The details'), h('ul', AREAS.map((a) => navItem(a.id, a.title, tile(a, ws), a.blurb)))),
      h('div.sta-nav__group', h('h2.sta-nav__label', 'Every text on the page'),
        ws.schema
          ? h('ul', ws.schema.sections.map((s) => navItem('text:' + s.id, s.title, tile({ id: s.id, ident: s.id, event: AREAS.some((a) => a.event === s.id) ? s.id : null }, ws), `${plural(ws.schema.units.filter((u) => u.section === s.id && u.kind === 'text').length, 'text')}`)))
          : h('ul.sta-nav__sk', { 'aria-hidden': 'true' }, Array.from({ length: 8 }, () => h('li', h('i.sta-sk.sta-sk--nav'))))),
      h('div.sta-nav__group', h('h2.sta-nav__label', 'Go live'), h('ul', navItem('publish', 'Publishing', h('span.sta-tile', { style: identVars('publish'), 'aria-hidden': 'true' }, icon('cloud')), 'Connect, publish, backups, history'))),
    ];
    swap(navBody, groups);
    paintCounts(); markNav();
  }
  function paintCounts() {
    for (const [id, it] of navItems) {
      let n = 0;
      if (id === 'publish') n = 0;
      else if (id.startsWith('text:')) n = counts[id.slice(5)] || 0;
      else n = counts[id] || 0;
      const waiting = pending.has(id);
      it.badge.hidden = !n; it.badge.textContent = String(n); it.badge.classList.toggle('is-live', !waiting);
      it.b.setAttribute('aria-label', n ? `${it.title}, ${plural(n, 'change')}${waiting ? ', not published yet' : ', published'}` : it.title);
    }
    const p = navItems.get('publish');
    if (p) { p.b.dataset.conn = ws.conn.state; }
  }
  function markNav() {
    for (const [id, it] of navItems) { const on = id === ws.area && !query; it.b.classList.toggle('is-on', on); if (on) it.b.setAttribute('aria-current', 'page'); else it.b.removeAttribute('aria-current'); }
  }

  // ------------------------------------------------------------ editor
  const search = h('input.sta-search__input', { type: 'search', placeholder: isPhone() ? 'Search every text' : 'Search every text on the page', 'aria-label': 'Search every text on the page', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search' });
  const searchClear = h('button.sta-search__x', { type: 'button', 'aria-label': 'Clear the search', hidden: true, onclick: () => ws.clearSearch(true) }, icon('close'));
  const back = h('button.sta-ed__back', { type: 'button', onclick: () => setView('list') }, icon('left'), h('span', 'All parts'));
  const body = h('div.sta-ed__body');
  const scroll = h('div.sta-ed__scroll', body);
  const editor = h('main.sta-ed', { 'aria-label': 'Editor' }, h('div.sta-ed__bar', back, h('div.sta-search', h('span.sta-search__ic', icon('search')), search, h('kbd.sta-search__kbd', { 'aria-hidden': 'true' }, '/'), searchClear)), scroll);
  ws.editorEl = body;
  const runSearch = debounce(() => { query = search.value.trim(); searchClear.hidden = !search.value; scroll.scrollTop = 0; renderEditor(); markNav(); }, 140);
  search.addEventListener('input', () => { if (view === 'list' && search.value.trim()) setView('editor'); runSearch(); });
  search.addEventListener('keydown', (e) => { if (e.key === 'Escape' && search.value) { e.preventDefault(); e.stopPropagation(); ws.clearSearch(true); } });
  ws.clearSearch = (focus) => { search.value = ''; query = ''; searchClear.hidden = true; renderEditor(); markNav(); if (focus) search.focus(); };

  const skeleton = () => [h('div.sta-sk.sta-sk--band'), h('div.sta-card.sta-card--sk', { 'aria-hidden': 'true' }, h('i.sta-sk.sta-sk--label'), h('i.sta-sk.sta-sk--input'), h('i.sta-sk.sta-sk--label'), h('i.sta-sk.sta-sk--input')), h('div.sta-card.sta-card--sk', { 'aria-hidden': 'true' }, h('i.sta-sk.sta-sk--label'), h('i.sta-sk.sta-sk--input'), h('i.sta-sk.sta-sk--label'), h('i.sta-sk.sta-sk--input.sta-sk--tall')), h('p.sta-sr', { role: 'status' }, 'Loading the page so its words can be edited.')];

  function renderEditor(o = {}) {
    bound = bound.filter((b) => b.sticky); refreshers = []; connFns = []; fieldByKey = new Map(); fieldById = new Map();
    let nodes;
    if (query) nodes = ws.schema ? renderSearch(ws, query) : skeleton();
    else if (ws.area === 'publish') nodes = renderPublish(ws, o);
    else if (!ws.schema) nodes = skeleton();
    else if (ws.area.startsWith('text:')) {
      const s = ws.schema.sections.find((x) => x.id === ws.area.slice(5));
      nodes = s ? renderSection(ws, s) : [h('div.sta-empty.sta-empty--big', h('span.sta-empty__ic', icon('alert')), h('p', h('b', 'This section is not on the page any more.'), ' Choose another part on the left.'))];
    } else {
      const a = AREAS.find((x) => x.id === ws.area) || AREAS[0];
      ws.area = a.id;
      nodes = renderArea(ws, a);
    }
    swap(body, nodes);
    body.dataset.area = query ? 'search' : ws.area;
  }
  function rerender() {
    const top0 = scroll.scrollTop;
    const act = document.activeElement; const holder = act && act.closest ? act.closest('[data-field],[data-key]') : null;
    const sel = holder ? (holder.dataset.key ? `[data-key="${CSS.escape(holder.dataset.key)}"]` : holder.dataset.field ? `[data-field="${CSS.escape(holder.dataset.field)}"]` : null) : null;
    let caret = null; try { caret = sel ? [act.selectionStart, act.selectionEnd] : null; } catch (e) { caret = null; }
    compute(); renderEditor(); paintNav(); paintChrome();
    scroll.scrollTop = top0;
    if (sel) { const again = body.querySelector(sel); const input = again && ((!/^(input|textarea)$/i.test(act.localName) && act.getAttribute('aria-label') && [...again.querySelectorAll('button')].find((x) => !x.hidden && x.getAttribute('aria-label') === act.getAttribute('aria-label'))) || again.querySelector('.sta-input,.sta-switch') || again.querySelector('textarea,input,button')); if (input) { input.focus({ preventScroll: true }); if (caret && caret[0] != null) { try { input.setSelectionRange(caret[0], caret[1]); } catch (e) { /* a date, a time or a switch has no caret */ } } } }
  }

  function reveal(k) {
    let f = fieldByKey.get(k);
    if (!f) { body.querySelectorAll('details.sta-fold').forEach((d) => { if (!fieldByKey.get(k) && d.reveal) d.reveal(); }); f = fieldByKey.get(k); }
    if (!f) return false;
    const fold = f.el.closest('details'); if (fold) fold.open = true;
    for (const b of new Set(fieldByKey.values())) b.select(b === f);
    f.el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    f.input.focus({ preventScroll: true });
    f.el.classList.remove('is-flash'); void f.el.offsetWidth; f.el.classList.add('is-flash');
    return true;
  }

  ws.setArea = (id, o = {}) => {
    ws.area = id; ui.area = id; saveUI();
    if (query && !o.keepSearch) { search.value = ''; query = ''; searchClear.hidden = true; }
    setView('editor');
    renderEditor(o); markNav();
    body.classList.remove('is-enter'); void body.offsetWidth; body.classList.add('is-enter');
    scroll.scrollTop = 0;
    if (o.key) { ws.selection = o.key; requestAnimationFrame(() => { if (reveal(o.key)) ws.showInPreview(o.key); }); }
    else if (o.field) requestAnimationFrame(() => { const f = fieldById.get(o.field); if (f) { f.el.scrollIntoView({ block: 'center' }); f.input.focus({ preventScroll: true }); f.el.classList.add('is-flash'); } });
    else if (o.user) { const t = body.querySelector('.sta-band__title'); if (t) t.focus({ preventScroll: true }); if (id.startsWith('text:') && ws.schema) { const u = ws.schema.units.find((x) => x.section === id.slice(5) && x.kind === 'text'); if (u) ws.showInPreview(u.key); } }
  };

  ws.select = (k, from) => {
    ws.selection = k;
    if (from === 'editor') { ws.showInPreview(k); for (const b of new Set(fieldByKey.values())) b.select(b === fieldByKey.get(k)); return; }
    ws.shown = k;
    const u = unitIndex.get(k); if (!u) return;
    // words that belong to a detail (a name, a date, a venue) open that detail: one change, every place
    let fid = null; try { fid = deps.model.fieldOf ? deps.model.fieldOf(ctx(), k) : null; } catch (e) { fid = null; }
    const meta = fid && ws.values[fid] ? fieldMeta(fid) : null;
    if (isPhone() && view === 'preview') { quickEdit(u, meta && meta.area ? fid : null); return; }
    if (query) ws.clearSearch();
    if (meta && meta.area) {
      const here = fieldById.get(fid);
      if (here && here.el.isConnected) { here.el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' }); here.input.focus({ preventScroll: true }); here.el.classList.remove('is-flash'); void here.el.offsetWidth; here.el.classList.add('is-flash'); }
      else ws.setArea(meta.area, { field: fid });
      return;
    }
    if (!reveal(k)) ws.setArea('text:' + u.section, { key: k });
  };

  // ------------------------------------------------------------ preview
  ws.setDevice = (d) => {
    const was = ws.device; ws.device = d; ui.device = d;
    seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.device === d)));
    if (!isPhone() && d !== was) { // a desktop page needs a wider pane; going back to the phone gives the editor its room again
      if (d === 'desktop') { ui.pvPhone = ui.pv || null; app.style.setProperty('--sta-pv', Math.round(Math.max(preview.el.offsetWidth, Math.min(window.innerWidth * 0.5, window.innerWidth - 700))) + 'px'); }
      else if (ui.pvPhone) app.style.setProperty('--sta-pv', ui.pvPhone + 'px'); else app.style.removeProperty('--sta-pv');
    }
    saveUI(); preview.setDevice(d); placeToasts();
  };
  ws.setPreviewOpen = (open) => { app.dataset.preview = open ? 'open' : 'closed'; ui.preview = open; saveUI(); requestAnimationFrame(() => { if (open) preview.fit(); placeToasts(); }); (open ? collapseTarget() : showPv).focus(); };
  const collapseTarget = () => preview.el.querySelector('.sta-pv__collapse');
  function indexSchema() {
    try { ws.schema = ws.api.schema(); } catch (e) { ws.schema = null; }
    unitIndex = new Map(); elIndex = new Map(); labelIndex = new Map(); nodeMap = null;
    if (ws.schema) for (const u of ws.schema.units) { if (u.kind === 'text') unitIndex.set(u.key, u); else if (u.kind === 'attr') elIndex.set(u.key, u); else if (u.kind === 'label3d') labelIndex.set(u.def, u); }
  }
  ws.onPreview = (api) => {
    ws.api = api;
    if (!api) return;
    indexSchema();
    if (!ws.schema) return;
    flushWaiting();
    rerender();
  };
  const preview = previewPane(ws);

  const split = h('div.sta-split', { role: 'separator', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': 'Resize the preview. Use the left and right arrow keys.' }, h('i'));
  const setPv = (px) => { const max = Math.max(340, Math.min(window.innerWidth * 0.62, window.innerWidth - 700)); const w = Math.round(Math.max(320, Math.min(max, px))); app.style.setProperty('--sta-pv', w + 'px'); ui.pv = w; split.setAttribute('aria-valuenow', String(w)); preview.fit(); placeToasts(); };
  split.addEventListener('pointerdown', (e) => {
    e.preventDefault(); split.setPointerCapture(e.pointerId); app.classList.add('is-resizing');
    const move = (ev) => setPv(window.innerWidth - ev.clientX - 3);
    const up = () => { split.removeEventListener('pointermove', move); split.removeEventListener('pointerup', up); app.classList.remove('is-resizing'); saveUI(); };
    split.addEventListener('pointermove', move); split.addEventListener('pointerup', up);
  });
  split.addEventListener('keydown', (e) => { const cur = preview.el.offsetWidth; if (e.key === 'ArrowLeft') { e.preventDefault(); setPv(cur + 32); saveUI(); } else if (e.key === 'ArrowRight') { e.preventDefault(); setPv(cur - 32); saveUI(); } });
  split.addEventListener('dblclick', () => { app.style.removeProperty('--sta-pv'); delete ui.pv; saveUI(); preview.fit(); });

  // ------------------------------------------------------------ phone: tabs and the quick-edit sheet
  const tabBadge = h('span.sta-tabs__badge', { hidden: true });
  let lastEditView = 'list';
  function onTab(id) {
    if (id === 'publish') ws.setArea('publish');
    else if (id === 'preview') setView('preview');
    else if (ws.area === 'publish') { ws.area = ui.lastEdit || 'couple'; renderEditor(); markNav(); setView('list'); }
    else if (view === 'preview') setView(lastEditView);
    else setView('list');
  }
  const tab = (id, label, ic, extra) => h('button.sta-tabs__btn', { type: 'button', 'data-tab': id, onclick: () => onTab(id) }, h('span.sta-tabs__ic', icon(ic), extra || null), h('span', label));
  const tabs = h('nav.sta-tabs', { 'aria-label': 'Views' }, tab('edit', 'Edit', 'pencil'), tab('preview', 'Preview', 'eye'), tab('publish', 'Publish', 'send', tabBadge));
  function setView(v) {
    view = v; app.dataset.view = v;
    if (ws.area !== 'publish') { ui.lastEdit = ws.area; if (v !== 'preview') lastEditView = v; }
    const cur = v === 'preview' ? 'preview' : (v === 'editor' && ws.area === 'publish') ? 'publish' : 'edit';
    tabs.querySelectorAll('button').forEach((b) => { const on = b.dataset.tab === cur; b.classList.toggle('is-on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    if (v !== 'preview') closeSheet();
    if (v === 'preview') requestAnimationFrame(() => preview.fit());
  }
  function closeSheet() { if (!sheet) return; bound = bound.filter((b) => b !== sheet.bind); sheet.el.remove(); sheet = null; }
  function quickEdit(u, fid) {
    closeSheet();
    const sec = ws.schema.sections.find((s) => s.id === u.section);
    const meta = fid ? fieldMeta(fid) : null;
    const f = meta ? modelField(fid, { label: meta.label, kind: meta.kind }) : field({ label: u.label, kind: 'area', value: ws.valueOf(u), def: u.def, onInput: (val) => ws.editText([u], val, f) });
    const b = { f, sync: meta ? () => { const x = ws.values[fid]; if (x) f.set(x.value, x.def); } : () => f.set(ws.valueOf(u)), sticky: true };
    bound.push(b);
    const el = h('div.sta-sheet', { role: 'group', 'aria-label': 'Edit this text' },
      h('div.sta-sheet__head', tile({ id: u.section, ident: u.section, event: AREAS.some((a) => a.event === u.section) ? u.section : null }, ws), h('b', sec ? sec.title : 'Text'),
        h('button.sta-btn.sta-btn--quiet', { type: 'button', onclick: () => { const k = u.key; closeSheet(); if (meta) ws.setArea(meta.area, { field: fid }); else ws.setArea('text:' + u.section, { key: k }); } }, h('span', 'Open in editor')),
        h('button.sta-iconbtn', { type: 'button', 'aria-label': 'Close', onclick: closeSheet }, icon('close'))),
      f.el);
    sheet = { el, bind: b };
    app.append(el);
    requestAnimationFrame(() => { preview.nudge(el.offsetHeight / 2); });
  }

  // ------------------------------------------------------------ connection to GitHub
  ws.setConn = (c) => { ws.conn = c; paintCounts(); for (const fn of connFns) fn(); };
  ws.connect = async (token, shared) => {
    let res;
    try { res = await deps.github.connect(token); } catch (e) { res = { ok: false, message: e && e.message }; }
    if (res && res.ok) {
      try {
        const kept = await deps.vault.save(token, key, { shared: shared !== false, repo: res.repo || '' });
        if (kept && kept.sharedError) ws.toast.show('Connected on this device. The key could not be saved with the site, so other phones will need it pasted in.', { tone: 'info', ms: 8000 });
      } catch (e) { /* stays connected for this visit */ }
      ws.setConn({ state: 'connected', repo: res.repo || (ws.repo ? `${ws.repo.owner}/${ws.repo.repo}` : ''), login: res.login || '' });
    }
    return res || { ok: false };
  };
  ws.setRepo = async (owner, repo) => {
    try { if (deps.github.configure) await deps.github.configure({ owner, repo }); } catch (e) { /* kept for this visit only */ }
    let found = null; try { found = await deps.github.detect(location); } catch (e) { found = null; }
    ws.repo = found || { owner, repo };
  };
  ws.disconnect = () => { try { deps.vault.clear(); if (deps.github.disconnect) deps.github.disconnect(); } catch (e) { /* nothing stored */ } ws.setConn({ state: 'none' }); ws.toast.show('GitHub is disconnected on this device.', { tone: 'info' }); };
  async function restoreConn() {
    ws.setConn({ state: 'checking' });
    let token = null;
    try {
      const kept = deps.vault.read ? await deps.vault.read(key) : null;
      token = kept ? (kept.ok ? kept.token : null) : await deps.vault.load(key);
      // on a host that does not say which repository it is (a custom domain), the saved connection does
      const m = !ws.repo && kept && kept.ok && kept.data && /^([^/\s]+)\/([^/\s]+)$/.exec(kept.data.repo || '');
      if (m) await ws.setRepo(m[1], m[2]);
    } catch (e) { token = null; }
    if (!token) { ws.setConn({ state: 'none' }); return; }
    let res;
    try { res = await deps.github.connect(token); } catch (e) { res = { ok: false, message: e && e.message }; }
    if (res && res.ok) ws.setConn({ state: 'connected', repo: res.repo || '', login: res.login || '' });
    else ws.setConn({ state: 'error', message: (res && res.message) || 'GitHub could not be reached.' });
  }
  ws.changePassword = async (oldPass, newPass) => {
    let res;
    try { res = await deps.auth.changePassword(oldPass, newPass); } catch (e) { return { ok: false, message: 'The password could not be changed.' }; }
    if (!res || res.ok === false) return { ok: false, message: res && res.code === 'wrong-password' ? 'The current password is not right.' : (res && res.message) || 'The password could not be changed.' };
    const text = typeof res === 'string' ? res : typeof res.body === 'string' ? res.body : JSON.stringify(res.body || res, null, 2) + '\n';
    if (!deps.github.putFile) return { ok: false, message: 'This copy of the editor cannot save a new password to the site.' };
    const put = await deps.github.putFile('admin/auth.json', text);
    if (!put || !put.ok) return { ok: false, message: (put && put.message) || 'The new password could not be saved to GitHub.' };
    try {
      if (res.key) key = res.key;   // auth.js has already locked the saved GitHub connection again with the new key (vault.rekey)
      else {
        const token = await deps.vault.load(key);
        const v = await deps.auth.verify(user, newPass, { remember: stay });
        if (v && v.ok) { key = v.key; if (token) await deps.vault.save(token, key, { shared: deps.vault.shared(), repo: ws.conn.repo || '' }); await deps.session.remember(user, key, stay); }
      }
    } catch (e) { /* the old session keeps working until sign-out */ }
    return { ok: true };
  };
  ws.signOut = async () => {
    if (store.dirty() && !(await confirmDialog(root, { title: 'Sign out?', text: 'Your unpublished changes stay saved on this device. They are not on the live site yet.', confirm: 'Sign out' }))) return;
    store.flush(); try { await deps.session.forget(); } catch (e) { /* nothing kept */ } destroy(); onSignOut();
  };

  // ------------------------------------------------------------ assemble
  const app = h('div.sta-app', { 'data-view': 'list', 'data-preview': ui.preview === false ? 'closed' : 'open' }, top, nav, editor, split, preview.el, tabs);
  if (ui.pv) app.style.setProperty('--sta-pv', ui.pv + 'px');
  root.append(app);

  const onKey = (e) => {
    const mod = e.metaKey || e.ctrlKey; const k = e.key.toLowerCase();
    if (root.querySelector('.sta-dialog')) return;
    if (mod && k === 's') { e.preventDefault(); store.flush(); paintChrome(); ws.toast.show('Draft saved on this device.'); }
    else if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); ws.undo(); }
    else if ((mod && k === 'z' && e.shiftKey) || (mod && k === 'y')) { e.preventDefault(); ws.redo(); }
    else if (e.key === '/' && !mod && !/^(input|textarea|select)$/i.test((e.target.tagName || '')) && !e.target.isContentEditable) { e.preventDefault(); if (isPhone() && view === 'preview') setView('list'); search.focus(); search.select(); }
  };
  // the draft is saved on this device as it is typed: leaving only needs a warning when that save did not work
  const onLeave = (e) => { store.flush(); if (store.pending()) { e.preventDefault(); e.returnValue = ''; } };
  const onHide = () => store.flush();
  const onResize = debounce(() => { preview.fit(); placeToasts(); }, 120);
  // toasts sit under the editor column on wide screens
  function placeToasts() { const r = editor.getBoundingClientRect(); ws.toast.el.style.left = isPhone() || !r.width ? '' : Math.round(r.left + r.width / 2) + 'px'; }
  // phones: keep the field being typed in above the on-screen keyboard
  const vv = window.visualViewport;
  const onVV = () => {
    if (!vv) return;
    const kb = window.innerHeight - vv.height > 140;
    root.style.setProperty('--sta-vh', vv.height + 'px'); root.style.setProperty('--sta-vtop', vv.offsetTop + 'px');
    app.classList.toggle('is-kb', kb);
    const a = document.activeElement;
    if (kb && a && root.contains(a) && /^(input|textarea)$/i.test(a.tagName)) a.scrollIntoView({ block: 'center' });
  };
  const onFocusIn = (e) => { if (isPhone() && /^(input|textarea)$/i.test(e.target.tagName) && scroll.contains(e.target)) setTimeout(() => { if (document.activeElement === e.target) e.target.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' }); }, 280); };
  document.addEventListener('keydown', onKey);
  window.addEventListener('beforeunload', onLeave);
  window.addEventListener('pagehide', onHide);
  window.addEventListener('resize', onResize);
  root.addEventListener('focusin', onFocusIn);
  if (vv) { vv.addEventListener('resize', onVV); vv.addEventListener('scroll', onVV); }
  cleanups.push(() => { document.removeEventListener('keydown', onKey); window.removeEventListener('beforeunload', onLeave); window.removeEventListener('pagehide', onHide); window.removeEventListener('resize', onResize); if (vv) { vv.removeEventListener('resize', onVV); vv.removeEventListener('scroll', onVV); } });

  function destroy() { cleanups.forEach((fn) => fn()); app.remove(); ws.toast.el.remove(); root.style.removeProperty('--sta-vh'); root.style.removeProperty('--sta-vtop'); }

  // ------------------------------------------------------------ start
  (async () => {
    await store.init({ siteUrl });
    compute(); paintNav(); renderEditor(); paintChrome(); setView(isPhone() ? 'list' : 'editor'); placeToasts();
    if (!isPhone() && (document.activeElement === document.body || !document.activeElement)) { const cur = navItems.get(ws.area); if (cur) cur.b.focus({ preventScroll: true }); }
    // a clean editor follows the live site: if someone else published, start from that. The preview frame reads the
    // saved draft when it loads, so this comes first (but never holds the preview up for long).
    const follow = (async () => {
      try {
        const r = await fetch(siteUrl + 'content.json', { cache: 'no-cache' });
        if (!r.ok) return;
        const remote = ops.normalize(await r.json());
        if (remote.rev <= (store.getPublished().rev || 0)) return;
        const clean = !store.dirty();
        store.adoptPublished(remote);
        if (clean) { store.commit(remote, {}); if (ws.api) afterReplace(); else { compute(); paintChrome(); paintCounts(); } } else paintChrome();
      } catch (e) { /* no published content yet */ }
    })();
    await Promise.race([follow, wait(1500)]);
    preview.load();
    try { ws.repo = (await deps.github.detect(location)) || null; } catch (e) { ws.repo = null; }
    restoreConn();
  })();

  return { destroy, ws };
}
