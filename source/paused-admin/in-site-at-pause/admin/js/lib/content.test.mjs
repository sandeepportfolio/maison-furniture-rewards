import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, normalize, validate, sameContent, diff, editCount, applyPatch, applyPatches, resetScope, merge3, orphans, dropOrphans, isSafeHref, listItems, listMove, listRemove, listRestore, listAdd, scopeOf } from './content.js';

const T = 'hero/t:1abc'; const T2 = 'sangeet/t:9zz.1'; const E = 'sangeet/e:a:k3j2'; const TM = 'sangeet/e:time:77aa';
const sample = () => ({
  v: 1, rev: 3, updatedAt: '2026-12-01T10:00:00.000Z',
  text: { [T]: 'శ్రీనివాస్', [T2]: 'Thu ' },
  attr: { [E]: { href: 'https://maps.app.goo.gl/x' }, [TM]: { datetime: '2027-02-11', 'data-roll': '11' } },
  hide: { 'haldi/e:section:abc': true },
  lists: { faq: { order: ['q2', 'q1', 'n1'], removed: ['q3'], added: [{ id: 'n1', cloneOf: 'q1' }] } },
  world: { labels: { 'FRI 12 FEB': 'THU 11 FEB', 12: '11' } },
  settings: { countdown: '2027-02-13T00:00:00+05:30', title: 'Srinivas & Thapaswini', 'm.events.sangeet.venue': 'Hall', 'm.events.haldi.visible': false },
});

test('blank and normalize: always the full shape; a good overlay passes through unchanged', () => {
  assert.deepEqual(normalize(null), blank());
  assert.deepEqual(normalize('x'), blank());
  assert.deepEqual(normalize([]), blank());
  assert.deepEqual(normalize({}), blank());
  assert.deepEqual(normalize(sample()), sample());
  assert.deepEqual(normalize({ text: { [T]: 'a' }, extra: 1 }), { ...blank(), text: { [T]: 'a' } }, 'unknown top-level fields are dropped');
});

test('normalize is lenient with odd keys (they are just orphans) but never keeps dangerous entries', () => {
  const n = normalize({
    text: { 'odd-key-format': 'kept', [T]: 5, ['__proto__']: 'x' },
    attr: { [E]: { href: 'javascript:alert(1)', onclick: 'x()', style: 'color:red', title: 'ok', 'data-foo': '1' } },
    hide: { [E]: 'yes', 'x/e:div:1': true },
    world: { labels: { 12: 'eleven', 13: '14' } },
    settings: { countdown: 'tomorrow', title: 'T', obj: { a: 1 } },
    rev: -4,
  });
  assert.deepEqual(n.text, { 'odd-key-format': 'kept' });
  assert.deepEqual(n.attr, { [E]: { title: 'ok' } });
  assert.deepEqual(n.hide, { 'x/e:div:1': true });
  assert.deepEqual(n.world.labels, { 13: '14' });
  assert.deepEqual(n.settings, { title: 'T' });
  assert.equal(n.rev, 0);
  assert.equal({}.polluted, undefined);
});

test('validate accepts a real backup, as text or as an object', () => {
  const r = validate(JSON.stringify(sample()));
  assert.equal(r.ok, true);
  assert.deepEqual(r.content, sample());
  assert.deepEqual(r.warnings, []);
  assert.equal(validate(sample()).ok, true);
  assert.deepEqual(validate('{}').content, blank());
});

test('validate rejects files that are not backups, with words a person can read', () => {
  const cases = [
    ['', 'not-json'], ['{"text":', 'not-json'], ['<html></html>', 'not-json'], ['[]', 'not-backup'], ['"hi"', 'not-backup'], ['42', 'not-backup'],
    [JSON.stringify({ name: 'package', version: '1.0.0' }), 'not-backup'],
    [JSON.stringify({ v: 2, text: {} }), 'newer'],
    [JSON.stringify({ v: 1, text: 'nope' }), 'malformed'],
    [JSON.stringify({ v: 1, text: { [T]: 12 } }), 'malformed'],
    [JSON.stringify({ v: 1, text: { 'no marker': 'x' } }), 'malformed'],
    [JSON.stringify({ v: 1, rev: 'abc' }), 'malformed'],
    [JSON.stringify({ v: 1, attr: { [TM]: { datetime: 'next friday' } } }), 'malformed'],
    [JSON.stringify({ v: 1, lists: { faq: { order: 'q1' } } }), 'malformed'],
    [JSON.stringify({ v: 1, settings: { countdown: 'soon' } }), 'malformed'],
    [JSON.stringify({ v: 1, world: 'flat' }), 'malformed'],
    [JSON.stringify({ v: 1, text: { [T]: 'x'.repeat(20001) } }), 'too-large'],
    ['{"v":1,"text":{"a/t:1":"' + 'x'.repeat(1024 * 1024) + '"}}', 'too-large'],
  ];
  for (const [text, code] of cases) {
    const r = validate(text);
    assert.deepEqual([r.ok, r.code], [false, code], text.slice(0, 50));
    assert.ok(r.error.length > 15 && !/undefined|object Object/.test(r.error));
  }
});

test('validate rejects hostile files outright', () => {
  const hostile = [
    { v: 1, attr: { [E]: { href: 'javascript:alert(document.cookie)' } } },
    { v: 1, attr: { [E]: { href: 'JAVASCRIPT:alert(1)' } } },
    { v: 1, attr: { [E]: { href: 'java\tscript:alert(1)' } } },
    { v: 1, attr: { [E]: { href: ' javascript:alert(1)' } } },
    { v: 1, attr: { [E]: { href: 'data:text/html,<script>alert(1)</script>' } } },
    { v: 1, attr: { [E]: { href: '//evil.example/phish' } } },
    { v: 1, attr: { [E]: { onerror: 'alert(1)' } } },
    { v: 1, attr: { [E]: { ONCLICK: 'alert(1)' } } },
    { v: 1, attr: { [E]: { style: 'position:fixed;inset:0' } } },
    { v: 1, attr: { [E]: { src: 'https://evil.example/x.js' } } },
    { v: 1, attr: { [E]: { srcdoc: '<script>1</script>' } } },
    { v: 1, attr: { [E]: { class: 'x' } } },
    { v: 1, attr: { [E]: { id: 'top' } } },
  ];
  for (const h of hostile) {
    const r = validate(JSON.stringify(h));
    assert.deepEqual([r.ok, r.code], [false, 'hostile'], JSON.stringify(h));
    assert.match(r.error, /not imported/);
  }
  for (const text of ['{"v":1,"__proto__":{"polluted":1}}', '{"v":1,"text":{"__proto__":"x"}}', '{"v":1,"text":{"hero/__proto__/t:1":"x"}}', '{"v":1,"attr":{"constructor":{"href":"#x"}}}', '{"v":1,"settings":{"__proto__":"x"}}', '{"v":1,"lists":{"__proto__":{"order":[]}}}', '{"v":1,"world":{"labels":{"__proto__":"A"}}}']) {
    const r = validate(text);
    assert.deepEqual([r.ok, r.code], [false, 'hostile'], text);
  }
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
});

test('markup in a text is kept as plain text, with a warning (the page never treats text as HTML)', () => {
  const r = validate(JSON.stringify({ v: 1, text: { [T]: '<img src=x onerror=alert(1)>', [T2]: 'a < b' } }));
  assert.equal(r.ok, true);
  assert.equal(r.content.text[T], '<img src=x onerror=alert(1)>');
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /^1 text contains angle brackets/);
});

test('unknown but harmless entries are left out with a note', () => {
  const r = validate(JSON.stringify({ v: 1, attr: { [E]: { 'data-foo': '1', title: 'ok' } }, world: { labels: { 12: 'eleven!' } }, somethingNew: true }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.content.attr, { [E]: { title: 'ok' } });
  assert.deepEqual(r.content.world.labels, {});
  assert.equal(r.warnings.length, 2);
});

test('isSafeHref', () => {
  for (const ok of ['https://maps.app.goo.gl/abc', 'http://example.com/', 'mailto:a@b.co', 'tel:+919999999999', '#travel', 'faq.html', './a/b', '/x?y=1', 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=%E0%B0%A4']) assert.equal(isSafeHref(ok), true, ok);
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:1', 'vbscript:x', 'data:text/html,x', 'blob:https://x', 'file:///etc/passwd', '//evil.com', '/\\evil.com', '\\\\evil.com', 'https:evil.com', 'java\nscript:1', ' https://x.y', '', 5, null, 'https://' + 'a'.repeat(5000)]) assert.equal(isSafeHref(bad), false, String(bad).slice(0, 30));
});

test('sameContent ignores rev, date and key order; diff lists every difference', () => {
  const a = sample(); const b = { ...sample(), rev: 9, updatedAt: null, text: { [T2]: 'Thu ', [T]: 'శ్రీనివాస్' } };
  assert.equal(sameContent(a, b), true);
  assert.deepEqual(diff(a, b), []);
  const c = applyPatches(a, [
    { op: 'text', key: T, value: 'Srinu', def: 'Srinivas' }, { op: 'attr', key: TM, name: 'datetime', value: '2027-02-10', def: '2027-02-12' },
    { op: 'hide', key: 'haldi/e:section:abc', hidden: false }, { op: 'label', def: '12', value: '10' }, { op: 'setting', name: 'title', value: 'New', def: 'Old' },
    { op: 'list', id: 'faq', state: { order: ['q1'], removed: [], added: [] } },
  ]);
  assert.equal(sameContent(a, c), false);
  assert.deepEqual(diff(a, c).map((d) => [d.type, d.key, d.name].filter(Boolean).join(' ')).sort(), ['attr sangeet/e:time:77aa datetime', 'hide haldi/e:section:abc', 'label 12', 'list faq', 'setting title', 'text hero/t:1abc']);
  assert.deepEqual(diff(a, c).find((d) => d.type === 'text'), { type: 'text', key: T, from: 'శ్రీనివాస్', to: 'Srinu' });
  assert.equal(editCount(a), 2 + 3 + 1 + 1 + 2 + 4);
  assert.equal(editCount(blank()), 0);
});

test('applyPatch: a value equal to the default (or null) removes the override; the input is never mutated', () => {
  const a = Object.freeze({ ...blank(), text: Object.freeze({ [T]: 'x' }), attr: Object.freeze({ [E]: Object.freeze({ href: '#a', title: 't' }) }) });
  assert.deepEqual(applyPatch(a, { op: 'text', key: T, value: 'Default', def: 'Default' }).text, {});
  assert.deepEqual(applyPatch(a, { op: 'text', key: T, value: null }).text, {});
  assert.deepEqual(applyPatch(a, { op: 'text', key: T2, value: '' , def: 'x' }).text, { [T]: 'x', [T2]: '' }, 'an empty text is a real edit');
  assert.deepEqual(applyPatch(a, { op: 'attr', key: E, name: 'href', value: null }).attr, { [E]: { title: 't' } });
  assert.deepEqual(applyPatch(applyPatch(a, { op: 'attr', key: E, name: 'href', value: null }), { op: 'attr', key: E, name: 'title', value: 't', def: 't' }).attr, {});
  assert.deepEqual(applyPatch(a, { op: 'hide', key: E, hidden: true }).hide, { [E]: true });
  assert.deepEqual(applyPatch(a, { op: 'label', def: '12', value: '12' }).world.labels, {});
  assert.deepEqual(applyPatch(a, { op: 'setting', name: 'm.x', value: false, def: true }).settings, { 'm.x': false });
  assert.deepEqual(applyPatch(a, { op: 'setting', name: 'title', value: '' }).settings, {});
  assert.deepEqual(applyPatch(a, { op: 'list', id: 'faq', state: { order: [], removed: [], added: [] } }).lists, {});
  assert.equal(applyPatch(a, { op: 'nonsense' }), a);
  assert.equal(applyPatch(a, { op: 'text', key: '__proto__', value: 'x' }), a);
  assert.equal(scopeOf(T2), 'sangeet');
});

test('resetScope clears one section and nothing else', () => {
  const r = resetScope(sample(), 'sangeet', { labels: ['12', 'FRI 12 FEB'], settings: ['m.events.sangeet.venue'] });
  assert.deepEqual(r.text, { [T]: 'శ్రీనివాస్' });
  assert.deepEqual(r.attr, {});
  assert.deepEqual(r.hide, { 'haldi/e:section:abc': true });
  assert.deepEqual(r.world.labels, {});
  assert.deepEqual(Object.keys(r.settings).sort(), ['countdown', 'm.events.haldi.visible', 'title']);
  assert.deepEqual(r.lists, sample().lists);
});

test('merge3: both sides keep their own edits; where both changed one entry, mine wins and is reported', () => {
  const base = { ...blank(), rev: 3, text: { a: '1', b: '2', c: '3', gone: 'x' }, attr: { k: { href: '#1', title: 't' } }, settings: { title: 'Old' }, world: { labels: { 12: '11' } } };
  const mine = { ...base, text: { a: 'mine', b: '2', c: 'both-mine', gone: 'x', added: 'm' }, attr: { k: { href: '#mine', title: 't' } }, hide: { h: true } };
  const theirs = { ...base, rev: 4, updatedAt: '2027-01-01T00:00:00.000Z', text: { a: '1', b: 'theirs', c: 'both-theirs', other: 't' }, attr: { k: { href: '#1', title: 'theirs' } }, settings: {}, world: { labels: { 12: '10' } } };
  const m = merge3(base, mine, theirs);
  assert.deepEqual(m.content.text, { a: 'mine', b: 'theirs', c: 'both-mine', added: 'm', other: 't' });
  assert.deepEqual(m.content.attr, { k: { href: '#mine', title: 'theirs' } });
  assert.deepEqual(m.content.hide, { h: true });
  assert.deepEqual(m.content.settings, {}, 'their removal of a setting I did not touch is taken');
  assert.deepEqual(m.content.world.labels, { 12: '10' });
  assert.equal(m.content.rev, 4);
  assert.deepEqual(m.conflicts, [{ type: 'text', key: 'c', mine: 'both-mine', theirs: 'both-theirs' }]);
  assert.equal(m.taken, 6);
  assert.deepEqual(merge3(base, base, theirs).content.text, theirs.text, 'an untouched draft becomes theirs');
  assert.deepEqual(merge3(base, mine, base).conflicts, []);
});

test('orphans: edits whose target left the page are found and can be dropped', () => {
  const schema = {
    sections: [{ id: 'sangeet', key: 'sangeet/e:section:s1' }],
    units: [{ key: T, kind: 'text' }, { key: E, kind: 'attr', attr: 'href' }, { key: '3d:12', kind: 'label3d', def: '12' }],
    lists: [{ id: 'faq', items: [] }],
  };
  const c = { ...sample(), text: { [T]: 'a', [T2]: 'old', 'faq/n1/t:zz': 'new question' }, hide: { 'sangeet/e:section:s1': true, 'haldi/e:section:abc': true }, lists: { faq: { order: [], removed: [], added: [{ id: 'n1', cloneOf: 'q1' }] }, places: { order: ['a'], removed: [], added: [] } } };
  const o = orphans(c, schema);
  assert.deepEqual(o.map((x) => [x.type, x.key, x.name].filter(Boolean).join(' ')).sort(), ['attr sangeet/e:time:77aa data-roll', 'attr sangeet/e:time:77aa datetime', 'hide haldi/e:section:abc', 'label FRI 12 FEB', 'list places', 'text sangeet/t:9zz.1']);
  const d = dropOrphans(c, o);
  assert.deepEqual(orphans(d, schema), []);
  assert.equal(d.text['faq/n1/t:zz'], 'new question', 'texts of added list items are not orphans');
  assert.deepEqual(orphans(blank(), schema), []);
});

test('lists: order, remove, restore and add', () => {
  const qs = [{ id: 'q1', title: 'Where?' }, { id: 'q2', title: 'When?' }, { id: 'q3', title: 'Wear?' }];
  const ids = (s) => listItems(qs, s).filter((i) => !i.removed).map((i) => i.id);
  assert.deepEqual(ids(null), ['q1', 'q2', 'q3']);
  let s = listMove(qs, null, 'q3', 0);
  assert.deepEqual(ids(s), ['q3', 'q1', 'q2']);
  s = listMove(qs, s, 'q3', 99);
  assert.deepEqual(ids(s), ['q1', 'q2', 'q3']);
  s = listRemove(qs, s, 'q2');
  assert.deepEqual(ids(s), ['q1', 'q3']);
  assert.deepEqual(listItems(qs, s).map((i) => [i.id, i.removed]), [['q1', false], ['q3', false], ['q2', true]]);
  const a = listAdd(qs, s, 'q1');
  assert.equal(a.id, 'n1');
  assert.deepEqual(ids(a.state), ['q1', 'q3', 'n1']);
  assert.deepEqual(a.state.added, [{ id: 'n1', cloneOf: 'q1' }]);
  const b = listAdd(qs, a.state, undefined, 0);
  assert.equal(b.id, 'n2');
  assert.deepEqual(ids(b.state), ['n2', 'q1', 'q3', 'n1']);
  assert.equal(b.state.added[1].cloneOf, 'n1', 'with no source named, the last visible item is copied');
  s = listRemove(qs, b.state, 'n1');
  assert.deepEqual(s.added, [{ id: 'n2', cloneOf: 'n1' }]);
  assert.deepEqual(ids(s), ['n2', 'q1', 'q3']);
  s = listRestore(qs, s, 'q2');
  assert.deepEqual(ids(s).sort(), ['n2', 'q1', 'q2', 'q3']);
  // the state passes validation as part of an overlay
  assert.equal(validate({ v: 1, lists: { faq: b.state } }).ok, true);
  // an added item without a source (as the page's own runtime writes it) is kept
  assert.deepEqual(normalize({ lists: { faq: { order: ['x1'], removed: [], added: [{ id: 'x1', cloneOf: '' }, { id: 'x2', cloneOf: null }] } } }).lists.faq.added, [{ id: 'x1' }, { id: 'x2' }]);
});
