// node js/content/keys.test.mjs    Unit tests for keys.js and the pure parts of the content runtime. No browser.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as K from './keys.js';

const here = (name) => new URL(name, import.meta.url);
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}\n`, e); process.exitCode = 1; } };

test('hash is FNV-1a 32 over UTF-16 code units, base36', () => {
  assert.equal(K.hash(''), (0x811c9dc5).toString(36));
  assert.equal(K.hash('a'), (0xe40c292c).toString(36));           // published FNV-1a test vectors (ASCII)
  assert.equal(K.hash('foobar'), (0xbf9cf968).toString(36));
  assert.match(K.hash('చి. శ్రీనివాస్'), /^[0-9a-z]{1,7}$/);
  assert.notEqual(K.hash('Sangeet'), K.hash('sangeet'));
  assert.equal(K.hash('Sangeet'), K.hash('Sangeet'));
});

test('norm collapses every kind of whitespace', () => {
  assert.equal(K.norm('  Fri \n\t 12\u00a0Feb  '), 'Fri 12 Feb');
  assert.equal(K.norm(null), '');
  assert.equal(K.norm(12), '12');
});

test('keys', () => {
  const h = K.hash('Vijayawada, India');
  assert.equal(K.textKey('hero', '  Vijayawada,\n India '), `hero/t:${h}`);
  assert.equal(K.textKey('hero', 'Vijayawada, India', 2), `hero/t:${h}.2`);
  assert.equal(K.dynKey('finale', 'Link copied'), `finale/dyn/t:${K.hash('Link copied')}`);
  assert.equal(K.elKey('page', 'section', 'sangeet'), `page/e:section:${K.hash('sangeet')}`);
  assert.equal(K.elKey('sangeet', 'time', '2027-02-12', 1), `sangeet/e:time:${K.hash('2027-02-12')}.1`);
  assert.equal(K.listId('faq', 'faq__list'), 'faq');
  assert.equal(K.listId('glance', 'fabrics', 2), 'glance.fabrics.2');
  assert.equal(K.listId('a b', 'x/y'), 'a-b.x-y');
  assert.match(K.listId('travel', 'way__chips'), /^[A-Za-z0-9_.:-]{1,64}$/);
  assert.equal(K.itemId(' Where and  when? '), K.hash('Where and when?'));
  assert.equal(K.itemId('x', 1), `${K.hash('x')}.1`);
  assert.equal(K.itemScope('faq', 'n1'), 'faq/n1');
  assert.equal(K.textKey(K.itemScope('faq', 'n1'), 'Question?'), `faq/n1/t:${K.hash('Question?')}`);
  assert.equal(K.labelKey('sangeet', 'FRI 12 FEB'), 'sangeet/3d:FRI 12 FEB');
  assert.equal(K.joinText(['01', 'Where?', ' All four']), '01 Where? All four');
});

test('counter numbers repeats in order', () => {
  const next = K.counter();
  assert.deepEqual([next('a'), next('a'), next('b'), next('a')], ['a', 'a.1', 'b', 'a.2']);
});

test('parseKey', () => {
  assert.deepEqual(K.parseKey('hero/t:abc12.3'), { scope: 'hero', kind: 't', hash: 'abc12', n: 3 });
  assert.deepEqual(K.parseKey('faq/n1/t:abc'), { scope: 'faq/n1', kind: 't', hash: 'abc', n: 0 });
  assert.deepEqual(K.parseKey('finale/dyn/t:abc'), { scope: 'finale', kind: 'dyn', hash: 'abc', n: 0 });
  assert.deepEqual(K.parseKey('sangeet/e:time:zz9.1'), { scope: 'sangeet', kind: 'e', tag: 'time', hash: 'zz9', n: 1 });
  assert.deepEqual(K.parseKey('sangeet/3d:FRI 12 FEB'), { scope: 'sangeet', kind: '3d', hash: 'FRI 12 FEB', n: 0 });
  assert.equal(K.parseKey('nonsense'), null);
});

test('safeUrl lets only ordinary links through', () => {
  const ok = ['https://maps.app.goo.gl/x?y=1&z=2', 'http://example.com/', 'mailto:a@b.co', 'tel:+911234567890', '#travel', 'assets/map.pdf', './x', '../x', '/x', 'a/b:c', '  https://x.y/ '];
  const bad = ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)', 'java\nscript:alert(1)', '\u0001javascript:alert(1)', 'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)', 'blob:https://x/y', 'file:///etc/passwd', '//evil.example/x', '\\\\evil.example', '/\\evil.example', 'https:evil', 'https:/evil', 'ftp://x', 'intent://x', '', '   ', null, undefined, 5, {}, 'x'.repeat(4001)];
  for (const v of ok) assert.equal(K.safeUrl(v), String(v).trim(), `should allow ${JSON.stringify(v)}`);
  for (const v of bad) assert.equal(K.safeUrl(v), null, `should refuse ${JSON.stringify(v)}`);
});

test('cleanAttr follows the allow-list', () => {
  for (const name of ['datetime', 'aria-label', 'title', 'alt', 'data-roll', 'data-num']) assert.equal(K.cleanAttr(name, 'x'), 'x');
  for (const name of ['onclick', 'onerror', 'style', 'src', 'srcset', 'class', 'id', 'target', 'rel', 'HREF', 'data-x', 'srcdoc', 'action', 'formaction', '__proto__']) assert.equal(K.cleanAttr(name, 'x'), null, name);
  assert.equal(K.cleanAttr('href', 'javascript:alert(1)'), null);
  assert.equal(K.cleanAttr('href', 'https://x.y/'), 'https://x.y/');
  assert.equal(K.cleanAttr('content', 'A description'), null);              // only on <meta name="description">
  assert.equal(K.cleanAttr('content', 'A description', true), 'A description');
  assert.equal(K.cleanAttr('title', 5), null);
  assert.equal(K.cleanAttr('title', '<img src=x onerror=alert(1)>'), '<img src=x onerror=alert(1)>');   // inert as an attribute value
  assert.deepEqual(K.ATTRS, ['href', 'datetime', 'aria-label', 'title', 'alt', 'data-roll', 'data-num', 'content']);
  for (const name of K.ATTRS) assert.notEqual(K.cleanAttr(name, name === 'href' ? '#x' : 'x', true), null, name);
});

test('fitLabel keeps to the 3D glyph set', () => {
  assert.equal(K.fitLabel('FRI 12 FEB', 'THU 11 FEB'), 'THU 11 FEB');
  assert.equal(K.fitLabel('FRI 12 FEB', ' thu 11 feb '), 'THU 11 FEB');
  assert.equal(K.fitLabel('FRI 12 FEB', undefined), 'FRI 12 FEB');
  assert.equal(K.fitLabel('FRI 12 FEB', ''), 'FRI 12 FEB');
  assert.equal(K.fitLabel('FRI 12 FEB', 'THU, 11 FEB'), 'FRI 12 FEB');      // a comma is not in the set
  assert.equal(K.fitLabel('FRI 12 FEB', 'శుక్ర 12'), 'FRI 12 FEB');
  assert.equal(K.fitLabel('FRI 12 FEB', '<b>X</b>'), 'FRI 12 FEB');
  assert.equal(K.fitLabel('S', { toString: () => 'X' }), 'S');
  assert.equal(K.fitLabel('S', 'X'.repeat(33)), 'S');
  assert.equal(K.fitLabel('12', '11', true), '11');
  assert.equal(K.fitLabel('12', '9', true), '09');                           // islands address two digits
  assert.equal(K.fitLabel('12', '123', true), '12');
  assert.equal(K.fitLabel('12', '1 1', true), '1 1');
  assert.equal(K.fitLabel('S', 'SR', true), 'S');
  assert.equal(K.fitLabel('S', 'r', true), 'R');
  assert.equal(K.fitLabel('&', 'A', true), 'A');
  assert.equal(K.fitLabel('VIJAYAWADA', 'GUNTUR'), 'GUNTUR');               // ground lettering may change length
});

test('clean always returns the full shape', () => {
  const blank = { v: 1, rev: 0, updatedAt: null, text: {}, attr: {}, hide: {}, lists: {}, world: { labels: {} }, settings: {} };
  for (const junk of [null, undefined, 5, 'x', [], [1, 2], { text: 5, attr: [], hide: 'x', lists: 7, world: 9, settings: [] }, { world: { labels: [] } }]) assert.deepEqual(K.clean(junk), blank);
  const c = K.clean({ rev: '7', updatedAt: 'now', text: { a: 'b' }, lists: { faq: { order: ['x', 5], removed: 'no', added: [{ id: 'n1', cloneOf: 'x' }, { id: 'bad id' }, { id: 'n2' }, null, 'x'] } },
    settings: { countdown: 'not a date', title: 'T', description: '', share: 'S', 'm.events.sangeet.venue': 'Hall', n: 3, flag: true, obj: { a: 1 }, nothing: null }, extra: 1 });
  assert.equal(c.rev, 7);
  assert.equal(c.extra, undefined);
  assert.deepEqual(c.lists.faq, { order: ['x'], removed: [], added: [{ id: 'n1', cloneOf: 'x' }, { id: 'n2', cloneOf: '' }] });
  assert.deepEqual(c.settings, { title: 'T', description: '', share: 'S', 'm.events.sangeet.venue': 'Hall', n: 3, flag: true });   // the admin's own settings are kept
  assert.equal(K.clean({ settings: { countdown: '2027-02-13T19:00:00+05:30' } }).settings.countdown, '2027-02-13T19:00:00+05:30');
  assert.equal(K.clean({ settings: { countdown: 5 } }).settings.countdown, undefined);
  // values that cannot be turned into a string must not reach sig(), or a cached copy would stop every later visit
  const odd = { toString: 1, valueOf: 1 };
  const p = K.clean({ rev: odd, updatedAt: odd, text: { a: 'b' }, lists: { faq: { order: [odd, 'x'], removed: [odd], added: [{ id: 'n1', cloneOf: odd }] } } });
  assert.deepEqual([p.rev, p.updatedAt, p.lists.faq], [0, null, { order: ['x'], removed: [], added: [{ id: 'n1', cloneOf: '' }] }]);
  assert.equal(K.sig(p), '0|');
  assert.equal(K.clean({ updatedAt: 'x'.repeat(41) }).updatedAt, null);
});

test('isEmpty and sig', () => {
  assert.equal(K.isEmpty(K.clean({})), true);
  assert.equal(K.isEmpty(K.clean({ v: 1, rev: 9, updatedAt: 'x' })), true);
  for (const part of [{ text: { a: 'b' } }, { attr: { a: {} } }, { hide: { a: true } }, { lists: { a: {} } }, { world: { labels: { 12: '11' } } }, { settings: { title: 'x' } }]) assert.equal(K.isEmpty(K.clean(part)), false);
  assert.equal(K.sig(K.clean({})), '0|');
  assert.equal(K.sig(K.clean({ rev: 3, updatedAt: '2026-12-23' })), '3|2026-12-23');
  assert.notEqual(K.sig(K.clean({ rev: 3 })), K.sig(K.clean({ rev: 4 })));
});

const boot = await readFile(here('boot.js'), 'utf8');
const edit = await readFile(here('edit.js'), 'utf8');
const keys = await readFile(here('keys.js'), 'utf8');

test('boot.js carries an identical copy of the shared block', () => {
  const a = /\/\/ >>> shared with boot\.js\n([\s\S]*?)\/\/ <<< shared with boot\.js/.exec(keys);
  const b = /\/\/ >>> shared with keys\.js[^\n]*\n([\s\S]*?)\/\/ <<< shared with keys\.js/.exec(boot);
  assert.ok(a && b, 'both files mark the block');
  assert.equal(b[1], a[1].replace(/^export /gm, ''));
});

test('boot.js imports nothing statically and the runtime never writes markup', () => {
  assert.equal(/^\s*import\s[^(]/m.test(boot), false, 'boot.js has a static import');
  assert.deepEqual(boot.match(/import\((['"])[^'"]+\1\)/g), ["import('./edit.js')", "import('../../admin/js/app.js')"]);
  for (const [name, src] of [['boot.js', boot], ['edit.js', edit]]) {
    for (const bad of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'DOMParser', 'createContextualFragment', 'eval(', 'new Function', 'setAttributeNS', '.style.cssText = v', 'srcdoc']) {
      assert.equal(src.includes(bad), false, `${name} uses ${bad}`);
    }
  }
});

console.log(process.exitCode ? 'keys.test.mjs: FAILED' : `keys.test.mjs: ${passed} tests passed`);
