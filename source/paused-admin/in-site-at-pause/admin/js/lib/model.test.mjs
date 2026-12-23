// The parts of model.js that need no page. The mappings themselves are tested in a real browser, against the real
// page: node admin/js/lib/model.browser.mjs <baseUrl>
import test from 'node:test';
import assert from 'node:assert/strict';
import { swapPhrases, validate, read, write, check, createModel, EVENTS } from './model.js';
import { blank } from './content.js';

test('swapPhrases replaces whole phrases only, longest first, in any script', () => {
  assert.equal(swapPhrases('Srinivas Kotha and Thapaswini', [['Srinivas', 'Arjun'], ['Kotha', 'Rao']]), 'Arjun Rao and Thapaswini');
  assert.equal(swapPhrases('Srinivasan is not Srinivas.', [['Srinivas', 'Arjun']]), 'Srinivasan is not Arjun.');
  assert.equal(swapPhrases('on Sunday, 14 February 2027, in Vijayawada', [['14 February 2027', '6 March 2027'], ['Sunday, 14 February 2027', 'Saturday, 6 March 2027']]), 'on Saturday, 6 March 2027, in Vijayawada');
  assert.equal(swapPhrases('114 February; 14 February', [['14 February', '6 March']]), '114 February; 6 March');
  assert.equal(swapPhrases('చి. శ్రీనివాస్ గారు', [['శ్రీనివాస్', 'అర్జున్']]), 'చి. అర్జున్ గారు');
  assert.equal(swapPhrases('a.b (c) [d]', [['a.b', 'x'], ['(c)', 'y']]), 'x y [d]');
  assert.equal(swapPhrases('same', [['same', 'same'], ['', 'x'], ['a', undefined]]), 'same');
  assert.equal(swapPhrases('', [['a', 'b']]), '');
  assert.equal(swapPhrases('A & B', [['A', 'B'], ['B', 'A']]), 'B & A', 'one pass: a swap does not undo itself');
});

test('validate', () => {
  const ok = (f, v) => validate(f, v).ok;
  assert.equal(ok('events.sangeet.date', '2027-02-12'), true);
  assert.equal(ok('events.sangeet.date', '2027-02-30'), false);
  assert.equal(ok('events.sangeet.date', ''), false, 'an event always has a date');
  assert.deepEqual([ok('events.haldi.start', ''), ok('events.haldi.start', '07:05'), ok('events.haldi.end', '7:5'), ok('events.haldi.end', '24:00')], [true, true, false, false]);
  assert.deepEqual([ok('events.haldi.map', ''), ok('events.haldi.map', 'https://maps.app.goo.gl/x'), ok('events.haldi.map', 'javascript:alert(1)'), ok('events.haldi.map', '//maps.google.com')], [true, true, false, false]);
  assert.deepEqual([ok('settings.countdown', '2027-02-14T00:00'), ok('settings.countdown', ''), ok('settings.countdown', '14 Feb')], [true, true, false]);
  assert.deepEqual([ok('events.haldi.visible', false), ok('events.haldi.visible', 'false')], [true, false]);
  assert.deepEqual([ok('couple.groom.name', 'Arjun'), ok('couple.groom.name', 7), ok('couple.groom.name', 'x'.repeat(4001))], [true, false, false]);
  assert.ok(validate('events.sangeet.date', 'x').message);
});

test('without a page nothing throws: every field is reported as not found', () => {
  const api = { find: () => [], keyOf: () => null };
  const ctx = { api, schema: { sections: [], units: [], lists: [] }, content: blank() };
  const r = read(ctx);
  assert.equal(Object.keys(r).length, 79);
  assert.equal(r['events.wedding.date'].value, '');
  assert.deepEqual(write(ctx, 'couple.groom.name', 'Arjun'), [], 'nothing to write to');
  assert.deepEqual(write(ctx, 'no.such.field', 'x'), []);
  const problems = check(ctx);
  assert.ok(problems.length > 100);
  assert.ok(problems.every((p) => p.kind === 'missing' && p.field && p.message.length > 20));
  for (const id of EVENTS) assert.ok(problems.some((p) => p.field === `events.${id}.date`));
  const m = createModel(api);
  assert.equal(Object.keys(m.read(ctx.schema, ctx.content)).length, 79);
  assert.ok(m.check(ctx.schema).length > 100);
});

test('an api that throws is survived', () => {
  const api = { find: () => { throw new Error('gone'); }, keyOf: () => { throw new Error('gone'); } };
  const ctx = { api, schema: null, content: null };
  assert.equal(Object.keys(read(ctx)).length, 79);
  assert.deepEqual(write(ctx, 'events.sangeet.date', '2027-02-11'), []);
  // the preview has not attached yet
  assert.equal(Object.keys(read({ api: null, schema: null, content: blank() })).length, 79);
  assert.deepEqual(write({ api: undefined, schema: undefined, content: blank() }, 'couple.groom.name', 'A'), []);
});
