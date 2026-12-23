import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from './store.js';
import { blank, applyPatches } from './content.js';
import { memoryStorage, tinyStorage, fakeTime } from './testkit.mjs';

const K = 'hero/t:1abc'; const K2 = 'sangeet/t:9zz'; const E = 'sangeet/e:time:77aa';
function setup({ storage = memoryStorage(), clock = fakeTime(), ...rest } = {}) {
  const store = createStore({ storage, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, ...rest });
  const events = [];
  for (const e of ['change', 'save', 'dirty', 'history', 'published', 'merge']) store.on(e, (p) => events.push([e, p]));
  const reasons = [];
  store.subscribe((r) => reasons.push(r));
  return { store, storage, clock, events, reasons };
}
const text = (c, key, value) => applyPatches(c, [{ op: 'text', key, value }]);

test('init: empty device, then a saved draft and published copy are read back', () => {
  const { store, storage, clock } = setup();
  const first = store.init();
  assert.deepEqual([first.restored, first.draft, first.published], [false, blank(), blank()]);
  assert.equal(store.dirty(), false);
  assert.equal(store.lastSaved(), 0);
  store.commit(text(store.getDraft(), K, 'Srinu'));
  clock.advance(400);
  const again = createStore({ storage });
  const r = again.init();
  assert.equal(r.restored, true);
  assert.equal(again.getDraft().text[K], 'Srinu');
  storage.setItem('st-draft', '{broken');
  assert.deepEqual(createStore({ storage }).init().draft, blank(), 'a damaged draft does not stop the admin');
});

test('the draft is saved to localStorage["st-draft"] in the content.json shape, debounced', () => {
  const { store, storage, clock, events, reasons } = setup();
  store.init();
  store.commit(text(store.getDraft(), K, 'a'));
  assert.equal(storage.getItem('st-draft'), null);
  assert.equal(store.pending(), true);
  assert.equal(store.saveState(), 'pending');
  clock.advance(200);
  store.commit(text(store.getDraft(), K, 'ab'));
  clock.advance(200);
  assert.equal(storage.getItem('st-draft'), null, 'still waiting: the second edit restarted the timer');
  clock.advance(200);
  const saved = JSON.parse(storage.getItem('st-draft'));
  assert.deepEqual(Object.keys(saved), ['v', 'rev', 'updatedAt', 'text', 'attr', 'hide', 'lists', 'world', 'settings']);
  assert.deepEqual(saved.text, { [K]: 'ab' });
  assert.equal(store.pending(), false);
  assert.equal(store.lastSaved(), clock.now() - 50);
  assert.deepEqual(events.filter((e) => e[0] === 'save').map((e) => e[1].state), ['pending', 'pending', 'saved']);
  assert.deepEqual(reasons, ['change', 'change', 'saved']);
  store.commit(text(store.getDraft(), K, 'abc'));
  store.flush();
  assert.equal(JSON.parse(storage.getItem('st-draft')).text[K], 'abc', 'flush writes at once');
  assert.equal(clock.pendingTimers(), 0);
});

test('undo and redo; rapid typing in one field is one step', () => {
  const { store, clock } = setup();
  store.init();
  for (const v of ['S', 'Sr', 'Sri', 'Srin']) { store.commit(text(store.getDraft(), K, v), { coalesce: `text:${K}` }); clock.advance(150); }
  store.commit(text(store.getDraft(), K2, 'Thu'), { coalesce: `text:${K2}` });
  clock.advance(2000);
  store.commit(text(store.getDraft(), K2, 'Thur'), { coalesce: `text:${K2}` });      // same field, but after a pause: its own step
  assert.equal(store.canUndo(), true);
  assert.equal(store.canRedo(), false);
  assert.equal(store.undo().text[K2], 'Thu');
  assert.equal(store.undo().text[K2], undefined);
  assert.equal(store.getDraft().text[K], 'Srin');
  assert.deepEqual(store.undo().text, {}, 'the four keystrokes went back together');
  assert.equal(store.undo(), null);
  assert.equal(store.canUndo(), false);
  assert.equal(store.redo().text[K], 'Srin');
  assert.equal(store.redo().text[K2], 'Thu');
  store.commit(text(store.getDraft(), K, 'new branch'));
  assert.equal(store.canRedo(), false, 'a new edit drops the redo steps');
  assert.equal(store.redo(), null);
});

test('typing after undo, and endTyping(), start a new step', () => {
  const { store, clock } = setup();
  store.init();
  store.commit(text(store.getDraft(), K, 'a'), { coalesce: 't' }); clock.advance(100);
  store.endTyping();
  store.commit(text(store.getDraft(), K, 'ab'), { coalesce: 't' }); clock.advance(100);
  assert.equal(store.undo().text[K], 'a');
  store.commit(text(store.getDraft(), K, 'ax'), { coalesce: 't' });
  assert.equal(store.undo().text[K], 'a');
});

test('a commit that changes nothing is not a step; the undo stack is bounded', () => {
  const { store } = setup({ maxUndo: 5 });
  store.init();
  store.commit(text(store.getDraft(), K, 'a'));
  store.commit(text(store.getDraft(), K, 'a'));
  store.undo();
  assert.equal(store.canUndo(), false);
  for (let i = 0; i < 12; i++) store.commit(text(store.getDraft(), K, 'v' + i));
  let n = 0; while (store.undo()) n++;
  assert.equal(n, 5);
});

test('single-edit helpers, per-field reset and per-section reset', () => {
  const { store } = setup();
  store.init();
  store.setText(K, 'Srinu', 'Srinivas');
  store.setText(K2, 'Thu ');
  store.setAttr(E, 'datetime', '2027-02-11', '2027-02-12');
  store.setHidden('sangeet/e:section:s1', true);
  store.setLabel('12', '11');
  store.setSetting('title', 'Our wedding');
  store.setList('faq', { order: ['q2', 'q1'], removed: [], added: [] });
  assert.equal(store.changeCount(), 7);
  assert.deepEqual(store.changesByScope(), { hero: 1, sangeet: 3, '3d': 1, settings: 1, 'list:faq': 1 });
  assert.equal(store.isEdited('text', K), true);
  assert.equal(store.isEdited('attr', E, 'datetime'), true);
  assert.equal(store.isEdited('attr', E, 'href'), false);
  store.setText(K, 'Srinivas', 'Srinivas');
  assert.equal(store.isEdited('text', K), false, 'typing the default back removes the edit');
  store.resetKey('attr', E, 'datetime');
  assert.deepEqual(store.getDraft().attr, {});
  store.resetKey('label', '12');
  assert.deepEqual(store.getDraft().world.labels, {});
  store.resetSection('sangeet');
  assert.deepEqual([store.getDraft().text, store.getDraft().hide], [{}, {}]);
  assert.equal(store.getDraft().settings.title, 'Our wedding');
  store.undo();
  assert.equal(store.getDraft().text[K2], 'Thu ', 'a reset can be undone');
  store.resetAll();
  assert.equal(store.changeCount(), 0);
  store.undo();
  assert.equal(store.getDraft().settings.title, 'Our wedding');
});

test('dirty tracking against the published copy; revert goes back to what is live', () => {
  const { store, events } = setup();
  store.init();
  store.adoptPublished({ v: 1, rev: 4, text: { [K]: 'Live name', [K2]: 'Live day' } });
  assert.equal(store.dirty(), false);
  assert.equal(store.getDraft().rev, 4, 'a clean draft follows the published copy');
  assert.equal(store.status().state, 'saving');
  store.flush();
  assert.equal(store.status().state, 'live');
  store.setText(K, 'Draft name');
  store.setText('faq/t:n', 'New');
  assert.equal(store.dirty(), true);
  assert.equal(store.isChanged('text', K), true);
  assert.equal(store.isChanged('text', K2), false);
  assert.deepEqual(store.changes().map((c) => c.key).sort(), ['faq/t:n', K].sort());
  store.flush();
  assert.deepEqual([store.status().state, store.status().count], ['unpublished', 2]);
  store.revertKey('text', K);
  assert.equal(store.getDraft().text[K], 'Live name');
  store.setText(K2, 'Other');
  store.revertSection('sangeet');
  assert.equal(store.getDraft().text[K2], 'Live day');
  store.discardDraft();
  assert.equal(store.dirty(), false);
  const dirtyEvents = events.filter((e) => e[0] === 'dirty').map((e) => [e[1].dirty, e[1].count]);
  assert.deepEqual(dirtyEvents.at(-1), [false, 0]);
  assert.ok(dirtyEvents.some((d) => d[0] === true && d[1] === 2));
});

test('markPublished: new published copy, draft rebased, history keeps the last 20 newest first', () => {
  const { store, storage, reasons } = setup();
  store.init();
  for (let rev = 1; rev <= 23; rev++) {
    store.setText(K, 'v' + rev);
    store.markPublished({ ...store.getDraft(), rev, updatedAt: `2027-01-${String(rev).padStart(2, '0')}T00:00:00.000Z` });
    assert.equal(store.dirty(), false);
    assert.equal(store.getDraft().rev, rev);
  }
  const h = store.history();
  assert.equal(h.length, 20);
  assert.deepEqual([h[0].rev, h[19].rev], [23, 4]);
  assert.equal(h[0].changes, 1);
  assert.equal(h[0].content.text[K], 'v23');
  assert.equal(JSON.parse(storage.getItem('st-admin-published')).rev, 23);
  assert.equal(JSON.parse(storage.getItem('st-draft')).rev, 23, 'the draft is saved at once after a publish');
  assert.ok(reasons.includes('published'));
  // restoring an old snapshot is an edit like any other: it can be undone and then published
  const restored = store.restore(10);
  assert.equal(restored.text[K], 'v10');
  assert.equal(restored.rev, 23, 'restoring does not pretend to be an old revision');
  assert.equal(store.dirty(), true);
  assert.equal(store.undo().text[K], 'v23');
  assert.equal(store.restore(999), null);
});

test('history survives a full disk by keeping fewer snapshots', () => {
  const storage = tinyStorage(6000);
  const { store } = setup({ storage });
  store.init();
  for (let rev = 1; rev <= 12; rev++) { store.setText(K, 'x'.repeat(300) + rev); store.markPublished({ ...store.getDraft(), rev }); }
  const h = store.history();
  assert.ok(h.length >= 1 && h.length < 12);
  assert.equal(h[0].rev, 12, 'the newest is always kept');
});

test('adoptPublished: an older copy is ignored; a dirty draft is kept (so publishing reports the conflict) or merged on request', () => {
  const { store, events } = setup();
  store.init();
  store.adoptPublished({ v: 1, rev: 5, text: { a: '1', b: '2', c: '3' } });
  assert.deepEqual(store.adoptPublished({ v: 1, rev: 4, text: {} }), { adopted: false, stale: true, followed: false, merged: false, taken: 0, conflicts: [] });
  assert.equal(store.getPublished().rev, 5);
  store.commit({ ...store.getDraft(), text: { a: 'mine', b: '2', c: 'mine too' } });
  const r = store.adoptPublished({ v: 1, rev: 6, updatedAt: '2027-01-02T00:00:00.000Z', text: { a: '1', b: 'theirs', c: 'theirs too', d: 'new' } }, { merge: true });
  assert.deepEqual([r.adopted, r.merged, r.taken], [true, true, 2]);
  assert.deepEqual(r.conflicts, [{ type: 'text', key: 'c', mine: 'mine too', theirs: 'theirs too' }]);
  assert.deepEqual(store.getDraft().text, { a: 'mine', b: 'theirs', c: 'mine too', d: 'new' });
  assert.equal(store.getDraft().rev, 6, 'the merged draft is based on the newest published copy');
  assert.equal(store.dirty(), true);
  assert.deepEqual(store.changes().map((c) => c.key).sort(), ['a', 'c']);
  assert.equal(events.filter((e) => e[0] === 'merge').length, 1);
  assert.deepEqual(store.undo().text, { a: 'mine', b: '2', c: 'mine too' }, 'the merge is one undo step');
  // without { merge: true } the draft is left alone and keeps its base, so publishing it reports the conflict
  const s2 = setup().store; s2.init();
  s2.adoptPublished({ v: 1, rev: 1, text: { a: '1' } });
  s2.setText('a', 'mine');
  const kept = s2.adoptPublished({ v: 1, rev: 2, text: { a: 'theirs' } });
  assert.deepEqual([kept.merged, s2.getDraft().text.a, s2.getDraft().rev, s2.getPublished().rev], [false, 'mine', 1, 2]);
  // "use theirs": committing the live copy moves the base forward; undo brings the draft back without moving it back
  s2.commit(s2.getPublished());
  assert.deepEqual([s2.getDraft().text.a, s2.getDraft().rev, s2.dirty()], ['theirs', 2, false]);
  const back = s2.undo();
  assert.deepEqual([back.text.a, back.rev, s2.dirty()], ['mine', 2, true]);
  // committing the same words with a newer rev is not an undo step, only a new base
  const s3 = setup().store; s3.init();
  s3.commit({ ...s3.getDraft(), rev: 7, updatedAt: '2027-01-03T00:00:00.000Z' });
  assert.deepEqual([s3.getDraft().rev, s3.canUndo()], [7, false]);
  s3.setText('a', 'x');
  s3.commit({ ...s3.getDraft(), rev: 3, text: { a: 'y' } });
  assert.equal(s3.getDraft().rev, 7, 'an older rev never moves the base back');
});

test('export and import: a backup round-trips; bad files are refused with a reason and change nothing', () => {
  const { store, clock } = setup();
  store.init();
  store.adoptPublished({ v: 1, rev: 7, text: {} });
  store.setText(K, 'చి. శ్రీనివాస్');
  store.setAttr(E, 'datetime', '2027-02-11');
  const file = store.exportFile();
  assert.match(file.name, /^wedding-site-content-\d{4}-\d{2}-\d{2}-rev7\.json$/);
  assert.equal(file.type, 'application/json');
  assert.equal(file.text, store.exportText());
  const other = setup().store; other.init();
  other.adoptPublished({ v: 1, rev: 9, text: {} });
  const r = other.importText(file.text);
  assert.equal(r.ok, true);
  assert.equal(r.content.rev, 9, 'an imported backup sits on top of what is published now');
  other.commit(r.content);
  assert.equal(other.getDraft().text[K], 'చి. శ్రీనివాస్');
  assert.equal(other.getDraft().attr[E].datetime, '2027-02-11');
  assert.equal(other.undo().text[K], undefined, 'an import can be undone');
  for (const [bad, code] of [['not json', 'not-json'], ['{"v":1,"attr":{"a/e:a:1":{"href":"javascript:alert(1)"}}}', 'hostile'], ['{"name":"x"}', 'not-backup']]) {
    const before = other.getDraft();
    const x = other.importText(bad);
    assert.deepEqual([x.ok, x.code], [false, code]);
    assert.ok(x.error);
    assert.equal(other.getDraft(), before);
  }
  clock.advance(1);
});

test('orphaned edits are listed and can be removed in one undoable step', () => {
  const { store } = setup();
  store.init();
  store.setText(K, 'a'); store.setText('hero/t:gone', 'old words');
  const schema = { sections: [], units: [{ key: K, kind: 'text' }], lists: [] };
  assert.deepEqual(store.orphans(schema), [{ type: 'text', key: 'hero/t:gone', value: 'old words' }]);
  store.dropOrphans(schema);
  assert.deepEqual(store.getDraft().text, { [K]: 'a' });
  assert.equal(store.undo().text['hero/t:gone'], 'old words');
});

test('a browser that refuses to store is reported, not thrown', () => {
  const storage = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem: () => {} };
  const { store, clock, events } = setup({ storage });
  store.init();
  store.setText(K, 'a');
  clock.advance(500);
  assert.equal(store.saveState(), 'error');
  assert.equal(store.pending(), true);
  assert.equal(store.status().state, 'error');
  assert.equal(events.filter((e) => e[0] === 'save').at(-1)[1].state, 'error');
  assert.equal(store.getDraft().text[K], 'a', 'the edit is still in memory');
});

test('events: change carries the draft and its source; listeners can unsubscribe; a failing listener is contained', () => {
  const { store, events } = setup();
  store.init();
  const off = store.on('change', () => { throw new Error('boom'); });
  let n = 0; const unsub = store.subscribe(() => { n++; });
  store.setText(K, 'a');
  store.undo();
  store.redo();
  off(); unsub();
  store.resetAll();
  assert.deepEqual(events.filter((e) => e[0] === 'change').map((e) => e[1].source), ['commit', 'undo', 'redo', 'reset']);
  assert.equal(events.filter((e) => e[0] === 'change')[0][1].draft.text[K], 'a');
  assert.equal(n, 3);
  assert.deepEqual(events.filter((e) => e[0] === 'history').at(-1)[1], { canUndo: true, canRedo: false });
});

test('a confirmed reset of the live file: the edits count as unpublished again and can be published', () => {
  const { store } = setup();
  store.init();
  store.commit(text(store.getDraft(), K, 'mine'));
  store.markPublished({ ...store.getDraft(), rev: 7, updatedAt: '2027-01-01T00:00:00.000Z' }, { changes: 1 });
  assert.equal(store.history()[0].changes, 1);
  const old = { v: 1, rev: 0 };
  assert.equal(store.adoptPublished(old).stale, true, 'unconfirmed: a cache that lags');
  store.adoptPublished(old, { force: true, keepDraft: true });
  assert.equal(store.dirty(), true);
  assert.equal(store.getDraft().text[K], 'mine');
  assert.deepEqual([store.getDraft().rev, store.getDraft().updatedAt], [7, null], 'the next revision is still higher than any published one');
  // reset, then published by someone else: taken over, and still based on that copy
  const b = setup(); b.store.init();
  b.store.markPublished({ ...text(blank(), K, 'mine'), rev: 7, updatedAt: '2027-01-01T00:00:00.000Z' });
  b.store.commit(text(b.store.getPublished(), K, 'mine'), {}); b.store.markPublished({ ...b.store.getDraft(), rev: 8, updatedAt: '2027-01-02T00:00:00.000Z' });
  b.store.adoptPublished({ ...text(blank(), K2, 'theirs'), rev: 1, updatedAt: '2027-02-01T00:00:00.000Z' }, { force: true });
  assert.equal(b.store.dirty(), false);
  assert.deepEqual([b.store.getDraft().text, b.store.getDraft().updatedAt], [{ [K2]: 'theirs' }, '2027-02-01T00:00:00.000Z']);
});

test('two tabs: neither loses the other one\'s edits, with or without the storage event', () => {
  const storage = memoryStorage(); const clock = fakeTime();
  const one = setup({ storage, clock }); const two = setup({ storage, clock });
  one.store.init(); two.store.init();
  one.store.commit(text(one.store.getDraft(), K, 'from tab one')); clock.advance(400);
  two.store.commit(text(two.store.getDraft(), K2, 'from tab two')); clock.advance(400);      // no event reached tab two
  assert.deepEqual(JSON.parse(storage.getItem('st-draft')).text, { [K]: 'from tab one', [K2]: 'from tab two' });
  assert.ok(two.reasons.includes('tab'));
  one.store.otherTab('st-draft', storage.getItem('st-draft'));
  assert.equal(one.store.getDraft().text[K2], 'from tab two');
  one.store.undo();
  assert.deepEqual(one.store.getDraft().text, { [K2]: 'from tab two' }, 'undo here leaves the other tab\'s edit alone');
  clock.advance(400);
  two.store.otherTab('st-admin-published', JSON.stringify({ ...text(blank(), K2, 'from tab two'), rev: 3, updatedAt: 'x' }));
  assert.equal(two.store.getPublished().rev, 3);
});

test('blocked storage is reported: never "saved"', () => {
  const { store, clock } = setup({ storage: { ...memoryStorage(), volatile: true } });
  store.init();
  assert.equal(store.volatile(), true);
  store.commit(text(store.getDraft(), K, 'x')); clock.advance(400);
  assert.deepEqual([store.saveState(), store.pending()], ['error', true]);
});
