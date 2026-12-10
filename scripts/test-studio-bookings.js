// Plain-node tests for studio-bookings.js (the Regent Studio demo-call sync).
//   /Users/rentamac/local/node-v22.14.0-darwin-arm64/bin/node scripts/test-studio-bookings.js
// No network. Uses a throwaway Ed25519 key pair in place of the engine's.
const assert = require('assert');
const crypto = require('crypto');
const Database = require('better-sqlite3');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
process.env.STUDIO_SYNC_PUBLIC_KEY = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const studio = require('../studio-bookings');

function signed(snapshot, { ts = String(Date.now()), key = privateKey } = {}) {
  const body = Buffer.from(JSON.stringify(snapshot));
  const sig = crypto.sign(null, Buffer.concat([Buffer.from(ts + '.'), body]), key).toString('base64');
  return { ts, sig, body };
}

function booking(uid, startTime, extra = {}) {
  return { uid, title: 'Regent Studio demo call', startTime, endTime: startTime.replace('T16', 'T16'), status: 'accepted', attendees: [{ name: 'Ada', email: 'ada@example.com', timeZone: 'America/Chicago', phoneNumber: null }], ...extra };
}

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('  ok  ' + name); }

const db = new Database(':memory:');
studio.ensureTables(db);

test('accepts a correctly signed snapshot', () => {
  const s = signed({ v: 1, generatedAt: '2026-12-10T00:00:00.000Z', bookings: [] });
  assert.deepStrictEqual(studio.verifySnapshot(s.ts, s.sig, s.body), { ok: true });
});

test('rejects a tampered body', () => {
  const s = signed({ v: 1, generatedAt: '2026-12-10T00:00:00.000Z', bookings: [] });
  const tampered = Buffer.from(s.body.toString().replace('"bookings":[]', '"bookings":[{}]'));
  assert.strictEqual(studio.verifySnapshot(s.ts, s.sig, tampered).ok, false);
});

test('rejects a signature from a different key', () => {
  const other = crypto.generateKeyPairSync('ed25519').privateKey;
  const s = signed({ v: 1, generatedAt: '2026-12-10T00:00:00.000Z', bookings: [] }, { key: other });
  assert.strictEqual(studio.verifySnapshot(s.ts, s.sig, s.body).reason, 'signature mismatch');
});

test('rejects a stale timestamp (replay)', () => {
  const s = signed({ v: 1, generatedAt: '2026-12-10T00:00:00.000Z', bookings: [] }, { ts: String(Date.now() - 10 * 60 * 1000) });
  assert.strictEqual(studio.verifySnapshot(s.ts, s.sig, s.body).reason, 'stale timestamp');
});

test('rejects a timestamp that is not milliseconds', () => {
  const s = signed({ v: 1, generatedAt: '2026-12-10T00:00:00.000Z', bookings: [] }, { ts: '12345' });
  assert.strictEqual(studio.verifySnapshot(s.ts, s.sig, s.body).reason, 'bad timestamp');
});

test('rejects a missing signature', () => {
  const s = signed({ v: 1, generatedAt: '2026-12-10T00:00:00.000Z', bookings: [] });
  assert.strictEqual(studio.verifySnapshot(s.ts, undefined, s.body).ok, false);
});

test('applies a snapshot and replaces the previous one', () => {
  studio.applySnapshot(db, { v: 1, generatedAt: '2026-12-10T00:00:00.000Z', bookings: [booking('a', '2026-12-11T16:00:00.000Z'), booking('b', '2026-12-12T16:00:00.000Z')] });
  assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM studio_bookings').get().n, 2);
  const r = studio.applySnapshot(db, { v: 1, generatedAt: '2026-12-10T00:01:00.000Z', bookings: [booking('c', '2026-12-13T16:00:00.000Z', { status: 'CANCELLED' })] });
  assert.deepStrictEqual(r, { applied: true, count: 1 });
  const rows = db.prepare('SELECT uid, status FROM studio_bookings').all();
  assert.deepStrictEqual(rows, [{ uid: 'c', status: 'cancelled' }]);
});

test('ignores a snapshot older than the last applied one', () => {
  const r = studio.applySnapshot(db, { v: 1, generatedAt: '2026-12-09T23:00:00.000Z', bookings: [] });
  assert.deepStrictEqual(r, { applied: false, count: 0 });
  assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM studio_bookings').get().n, 1);
});

test('drops malformed bookings but keeps good ones', () => {
  const r = studio.applySnapshot(db, { v: 1, generatedAt: '2026-12-10T00:02:00.000Z', bookings: [
    booking('ok', '2026-12-14T16:00:00.000Z'), { uid: '', startTime: '2026-12-14T16:00:00.000Z' }, { uid: 'x', startTime: 'tomorrow' }, null,
  ] });
  assert.deepStrictEqual(r, { applied: true, count: 1 });
});

test('refuses an unexpected snapshot shape', () => {
  assert.throws(() => studio.applySnapshot(db, { v: 2, generatedAt: '2026-12-10T00:03:00.000Z', bookings: [] }));
  assert.throws(() => studio.applySnapshot(db, { v: 1, generatedAt: 'now', bookings: [] }));
  assert.throws(() => studio.applySnapshot(db, { v: 1, generatedAt: '2026-12-10T00:03:00.000Z' }));
});

console.log(`\n${passed} passed`);
