// Run:  ST_ADMIN_PASS=<the admin password> node --test admin/js/lib/auth.test.mjs
// Without ST_ADMIN_PASS the check of the shipped admin/auth.json is skipped; everything else uses throwaway passwords.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createAuth, makeAuth, serialize, parseAuth, MIN_ITERATIONS, DEFAULT_ITERATIONS } from './auth.js';
import { memoryStorage, memoryKeyStore, fakeTime } from './testkit.mjs';

const PASS = `pw-${Math.random().toString(36).slice(2)}-తె`;          // a throwaway password, with Telugu in it
const made = await makeAuth('Admin', PASS, { iterations: MIN_ITERATIONS });
const BODY = serialize(made.auth);

function setup({ body = BODY, keyStore = memoryKeyStore(), storage = memoryStorage(), session = memoryStorage(), clock = fakeTime(), status = 200 } = {}) {
  const state = { body, status, calls: 0 };
  const fetch = async () => { state.calls++; if (state.status === 0) throw new TypeError('offline'); return new Response(state.body, { status: state.status }); };
  const auth = createAuth({ url: 'https://example.test/admin/auth.json', fetch, storage, session, keyStore, now: clock.now });
  return { auth, state, keyStore, storage, session, clock };
}

test('makeAuth: the file holds a verifier, never the password', () => {
  assert.equal(made.auth.user, 'admin');
  assert.equal(made.auth.iterations, MIN_ITERATIONS);
  assert.ok(!BODY.includes(PASS));
  assert.ok(!Buffer.from(BODY).toString('base64').includes(Buffer.from(PASS).toString('base64')));
  assert.notEqual(made.auth.salt, made.auth.vaultSalt, 'the vault key has its own salt');
  assert.ok(DEFAULT_ITERATIONS >= 310000 && MIN_ITERATIONS >= 310000);
});

test('makeAuth refuses weak settings', async () => {
  await assert.rejects(makeAuth('admin', PASS, { iterations: 1000 }));
  await assert.rejects(makeAuth('admin', '', {}));
});

test('parseAuth rejects damaged files and files with too few iterations', () => {
  assert.throws(() => parseAuth('{'));
  assert.throws(() => parseAuth('[]'));
  assert.throws(() => parseAuth({ ...made.auth, iterations: 1000 }), 'a downgraded file is refused');
  assert.throws(() => parseAuth({ ...made.auth, hash: 'AAAA' }));
  assert.throws(() => parseAuth({ ...made.auth, salt: '***' }));
  assert.equal(parseAuth(BODY).hash, made.auth.hash);
});

test('verify: right password signs in and reports progress; the key is a non-extractable AES-GCM key', async () => {
  const { auth, keyStore } = setup();
  const phases = [];
  const r = await auth.verify(' ADMIN ', PASS, { onProgress: (e) => phases.push(e.phase) });
  assert.equal(r.ok, true);
  assert.equal(r.user, 'admin');
  assert.deepEqual(phases, ['loading', 'deriving', 'checking', 'done']);
  assert.equal(r.key.type, 'secret');
  assert.equal(r.key.algorithm.name, 'AES-GCM');
  assert.equal(r.key.extractable, false);
  assert.equal(await auth.verifyKey(r.key), true);
  assert.equal(auth.isSignedIn(), true);
  assert.equal(auth.session().user, 'admin');
  assert.equal(keyStore.peek(), undefined, 'nothing is kept unless asked');
});

test('verify: wrong password and wrong user both fail the same way', async () => {
  const { auth } = setup();
  const a = await auth.verify('admin', PASS + 'x');
  const b = await auth.verify('someone', PASS);
  assert.deepEqual([a.ok, a.code, b.ok, b.code], [false, 'wrong', false, 'wrong']);
  assert.equal(a.message, b.message);
  assert.equal(auth.isSignedIn(), false);
  assert.equal(a.key, undefined);
});

test('verify: delays grow after repeated failures, live in sessionStorage, and clear on success', async () => {
  const { auth, clock, session } = setup();
  const waits = [];
  for (let i = 0; i < 5; i++) {
    const r = await auth.verify('admin', 'nope');
    assert.equal(r.code, 'wrong');
    waits.push(r.retryInMs);
    clock.advance(r.retryInMs);
  }
  assert.deepEqual(waits, [0, 0, 2000, 5000, 10000]);
  const sixth = await auth.verify('admin', 'nope');
  assert.equal(sixth.retryInMs, 20000);
  assert.equal(JSON.parse(session.getItem('st-admin-attempts')).n, 6);
  // while locked, even the right password is not tried
  const locked = await auth.verify('admin', PASS);
  assert.deepEqual([locked.ok, locked.code], [false, 'locked']);
  assert.ok(locked.retryInMs > 0 && locked.retryInMs <= 20000);
  assert.equal(auth.lockState().locked, true);
  clock.advance(20000);
  assert.equal(auth.lockState().locked, false);
  const ok = await auth.verify('admin', PASS);
  assert.equal(ok.ok, true);
  assert.equal(session.getItem('st-admin-attempts'), null);
});

test('verify: a missing or damaged auth.json is reported, not thrown', async () => {
  for (const s of [{ status: 404 }, { status: 0 }, { body: '{"user":"admin"}' }]) {
    const { auth } = setup(s);
    const r = await auth.verify('admin', PASS);
    assert.deepEqual([r.ok, r.code], [false, 'unavailable']);
    assert.ok(r.message.length > 10);
  }
});

test('resume: "stay signed in" survives a new tab; without it only the same tab resumes', async () => {
  const keyStore = memoryKeyStore();
  const first = setup({ keyStore });
  await first.auth.verify('admin', PASS, { remember: true });
  assert.equal(keyStore.peek().stay, true);
  assert.deepEqual(Object.keys(keyStore.peek()).sort(), ['at', 'hash', 'key', 'stay', 'user'], 'a derived key and the public verifier: never the password');
  assert.equal(keyStore.peek().key.extractable, false);
  const again = setup({ keyStore });                       // a new tab: fresh sessionStorage, same IndexedDB
  const r = await again.auth.resume();
  assert.equal(r.ok, true);
  assert.equal(await again.auth.verifyKey(r.key), true);

  const ks2 = memoryKeyStore();
  const tab = setup({ keyStore: ks2 });
  await tab.auth.verify('admin', PASS, { remember: false });   // this tab only
  const sameTab = setup({ keyStore: ks2, session: tab.session });
  assert.equal((await sameTab.auth.resume()).ok, true, 'a reload in the same tab keeps the session');
  const otherTab = setup({ keyStore: ks2 });
  assert.equal((await otherTab.auth.resume()).ok, false);
  assert.equal(ks2.peek(), undefined, 'the leftover record is removed');
});

test('resume: a forged or outdated record is refused', async () => {
  const keyStore = memoryKeyStore();
  const forged = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await keyStore.put({ user: 'admin', key: forged, stay: true, hash: made.auth.hash, at: 1 });
  const { auth } = setup({ keyStore });
  const r = await auth.resume();
  assert.deepEqual([r.ok, r.code], [false, 'expired']);
  assert.equal(keyStore.peek(), undefined);
});

test('signOut forgets the session', async () => {
  const { auth, keyStore } = setup();
  await auth.verify('admin', PASS, { remember: true });
  await auth.signOut();
  assert.equal(auth.isSignedIn(), false);
  assert.equal(keyStore.peek(), undefined);
  assert.equal((await auth.resume()).ok, false);
});

test('changePassword only prepares; commitPassword moves this device, also before the file is live', async () => {
  const { auth, storage, keyStore, state } = setup();
  const signedIn = await auth.verify('admin', PASS, { remember: true });
  const NEW = PASS + '-new';
  assert.equal((await auth.changePassword('wrong', NEW)).code, 'wrong-password');
  assert.equal((await auth.changePassword(PASS, 'abc')).code, 'weak');
  assert.equal((await auth.changePassword(PASS, PASS)).code, 'same');
  const r = await auth.changePassword(PASS, NEW);
  assert.equal(r.ok, true);
  const next = parseAuth(r.body);
  // prepared, not done: if the file cannot be written, nothing has changed on this device
  assert.equal(await auth.verifyKey(r.oldKey), true, 'the old key still opens the vault');
  assert.equal(await auth.verifyKey(signedIn.key), true);
  assert.equal(auth.pending(), null);
  assert.equal(storage.getItem('st-admin-auth'), null);
  assert.equal(keyStore.peek().hash, made.auth.hash);
  assert.equal((await auth.verify('admin', NEW)).ok, false);
  assert.equal((await auth.verify('admin', PASS, { remember: true })).ok, true);
  await auth.commitPassword(r);
  assert.notEqual(next.hash, made.auth.hash);
  assert.notEqual(next.salt, made.auth.salt);
  assert.notEqual(next.vaultSalt, made.auth.vaultSalt);
  assert.ok(next.iterations >= DEFAULT_ITERATIONS, 'a changed password moves to the current default cost');
  assert.ok(!r.body.includes(NEW) && !r.body.includes(PASS));
  assert.deepEqual(r.files.map((f) => f.path), ['admin/auth.json']);
  assert.equal(auth.pending().body, r.body);
  assert.equal(keyStore.peek().hash, next.hash, 'the remembered session moves to the new key');
  assert.equal(keyStore.peek().stay, true);
  // the site still serves the old file: this device must already use the new password
  const later = createAuth({ url: 'https://example.test/admin/auth.json', fetch: async () => new Response(state.body), storage, session: memoryStorage(), keyStore: null });
  assert.equal((await later.verify('admin', PASS)).ok, false);
  assert.equal((await later.verify('admin', NEW)).ok, true);
  // once the new file is live the local copy is dropped
  const live = createAuth({ url: 'https://example.test/admin/auth.json', fetch: async () => new Response(r.body), storage, session: memoryStorage(), keyStore: null });
  assert.equal((await live.verify('admin', NEW)).ok, true);
  assert.equal(storage.getItem('st-admin-auth'), null);
  assert.equal(live.pending(), null);
});

test('the shipped admin/auth.json: shape, cost, and no password inside', async () => {
  const text = await readFile(new URL('../../auth.json', import.meta.url), 'utf8');
  const a = parseAuth(text);
  assert.equal(a.user, 'admin');
  assert.ok(a.iterations >= 310000);
  assert.ok(a.vaultCheck, 'has the key check used by "stay signed in"');
  assert.deepEqual(Object.keys(JSON.parse(text)).sort(), ['hash', 'iterations', 'kdf', 'salt', 'updatedAt', 'user', 'v', 'vaultCheck', 'vaultSalt']);
});

test('the shipped admin/auth.json opens with the admin password (ST_ADMIN_PASS)', { skip: process.env.ST_ADMIN_PASS ? false : 'set ST_ADMIN_PASS to run' }, async () => {
  const text = await readFile(new URL('../../auth.json', import.meta.url), 'utf8');
  assert.ok(!text.includes(process.env.ST_ADMIN_PASS));
  const { auth } = setup({ body: text });
  const bad = await auth.verify('admin', process.env.ST_ADMIN_PASS + '?');
  assert.equal(bad.ok, false);
  const r = await auth.verify('admin', process.env.ST_ADMIN_PASS);
  assert.equal(r.ok, true);
  assert.equal(await auth.verifyKey(r.key), true);
});
