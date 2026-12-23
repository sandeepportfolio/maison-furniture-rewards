import test from 'node:test';
import assert from 'node:assert/strict';
import { createVault, seal, open, parseEnvelope, VaultError } from './vault.js';
import { createGitHub } from './github.js';
import { makeAuth, MIN_ITERATIONS } from './auth.js';
import { fakeGitHub } from './fake-github.mjs';
import { memoryStorage } from './testkit.mjs';

const A = await makeAuth('admin', 'first-password-' + Math.random(), { iterations: MIN_ITERATIONS });
const B = await makeAuth('admin', 'other-password-' + Math.random(), { iterations: MIN_ITERATIONS });
const metaA = { salt: A.auth.vaultSalt, iterations: A.auth.iterations };
const TOKEN = 'github_pat_' + 'Q1w2E3r4T5'.repeat(4);
const code = async (p) => { try { await p; return 'no error'; } catch (e) { assert.ok(e instanceof VaultError); return e.code; } };

test('seal and open: round trip, new IV every write, nothing readable in the envelope', async () => {
  const data = { token: TOKEN, repo: 'kotha/wedding', note: 'తెలుగు' };
  const e1 = await seal(A.key, data, metaA);
  const e2 = await seal(A.key, data, metaA);
  assert.deepEqual(await open(A.key, e1), data);
  assert.deepEqual(await open(A.key, JSON.stringify(e1)), data);
  assert.notEqual(e1.iv, e2.iv);
  assert.notEqual(e1.data, e2.data);
  assert.deepEqual(Object.keys(e1).sort(), ['alg', 'data', 'iterations', 'iv', 'kdf', 'salt', 'updatedAt', 'v']);
  assert.equal(e1.v, 1);
  assert.equal(e1.salt, A.auth.vaultSalt);
  assert.ok(!JSON.stringify(e1).includes(TOKEN) && !JSON.stringify(e1).includes('kotha'));
});

test('open: a wrong password and a damaged vault give different, clear errors', async () => {
  const env = await seal(A.key, { token: TOKEN }, metaA);
  assert.equal(await code(open(B.key, env)), 'wrong-password');
  assert.equal(await code(open(B.key, env, { expectSalt: B.auth.vaultSalt })), 'wrong-password', 'locked under another password: not even tried');
  const flipped = { ...env, data: env.data.slice(0, -4) + (env.data.slice(-4) === 'AAAA' ? 'BBBB' : 'AAAA') };
  assert.equal(await code(open(A.key, flipped, { expectSalt: A.auth.vaultSalt })), 'corrupt', 'right password, damaged data');
  assert.equal(await code(open(A.key, { ...env, salt: B.auth.vaultSalt })), 'wrong-password', 'the header is authenticated too');
  assert.equal(await code(open(A.key, '{not json')), 'corrupt');
  assert.equal(await code(open(A.key, { v: 1, iv: 'AAAA', data: env.data })), 'corrupt');
  assert.equal(await code(open(A.key, { ...env, iv: '!!!' })), 'corrupt');
  assert.equal(await code(open(A.key, { ...env, v: 2 })), 'unsupported');
  assert.equal(await code(open(A.key, { ...env, alg: 'ROT13' })), 'unsupported');
  assert.equal(await code(open(A.key, null)), 'empty');
  assert.throws(() => parseEnvelope([]), VaultError);
  for (const c of ['wrong-password', 'corrupt', 'unsupported', 'empty']) assert.ok(new VaultError(c).message.length > 20);
});

function setup({ shared = undefined, storage = memoryStorage(), meta = metaA } = {}) {
  const gh = fakeGitHub();
  const client = createGitHub({ fetch: gh.fetch, location: { hostname: 'kotha.github.io', pathname: '/wedding/admin/' }, siteUrl: gh.site, storage: memoryStorage() });
  const vault = createVault({ storage, fetch: gh.fetch, sharedUrl: gh.site + 'admin/vault.json', github: shared === null ? null : client, keyMeta: async () => meta, verifyKey: async (k) => k === A.key });
  return { gh, client, vault, storage };
}

test('save and load on one device; the stored text is the envelope, not the token', async () => {
  const { gh, client, vault, storage } = setup();
  await client.connect(gh.token);
  assert.equal(await vault.load(A.key), null);
  assert.equal(vault.lastError().code, 'empty');
  const r = await vault.save(TOKEN, A.key, { shared: false, repo: 'kotha/wedding' });
  assert.deepEqual(r, { ok: true, shared: false });
  assert.equal(await vault.load(A.key), TOKEN);
  assert.equal(vault.lastError(), null);
  assert.ok(!storage.getItem('st-vault').includes(TOKEN));
  assert.equal(vault.shared(), false);
  assert.equal(gh.files.has('admin/vault.json'), false, 'not shared when the switch is off');
  const full = await vault.read(A.key);
  assert.deepEqual([full.ok, full.source, full.data.repo], [true, 'local', 'kotha/wedding']);
  assert.equal(await vault.load(B.key), null);
  assert.equal(vault.lastError().code, 'wrong-password');
  // right key, damaged data: reported as damage, not as a wrong password
  const env = JSON.parse(storage.getItem('st-vault'));
  storage.setItem('st-vault', JSON.stringify({ ...env, data: env.data.slice(0, -4) + (env.data.slice(-4) === 'AAAA' ? 'BBBB' : 'AAAA') }));
  assert.equal(await vault.load(A.key), null);
  assert.equal(vault.lastError().code, 'corrupt');
  vault.clear();
  assert.equal(await vault.load(A.key), null);
  assert.equal(vault.lastError().code, 'empty');
});

test('sharing: on by default, the encrypted envelope is committed and another phone picks it up', async () => {
  const one = setup();
  await one.client.connect(one.gh.token);
  assert.equal(one.vault.shared(), true);
  const r = await one.vault.save(TOKEN, A.key);
  assert.deepEqual(r, { ok: true, shared: true });
  const committed = one.gh.files.get('admin/vault.json');
  assert.ok(committed && !committed.includes(TOKEN));
  assert.equal(committed, one.storage.getItem('st-vault'));
  one.gh.deploy();
  // a second device: nothing in its storage, not connected to GitHub, same password
  const phone = createVault({ storage: memoryStorage(), fetch: one.gh.fetch, sharedUrl: one.gh.site + 'admin/vault.json', github: null, keyMeta: async () => metaA });
  const got = await phone.read(A.key);
  assert.deepEqual([got.ok, got.token, got.source], [true, TOKEN, 'shared']);
  assert.equal((await phone.read(A.key)).source, 'local', 'it is kept on the device after the first use');
  // the wrong password cannot open the shared file
  const stranger = createVault({ storage: memoryStorage(), fetch: one.gh.fetch, sharedUrl: one.gh.site + 'admin/vault.json', github: null, keyMeta: async () => ({ salt: B.auth.vaultSalt }) });
  assert.equal(await stranger.load(B.key), null);
  assert.equal(stranger.lastError().code, 'wrong-password');
});

test('sharing can be switched off (the file is deleted) and on again', async () => {
  const { gh, client, vault } = setup();
  await client.connect(gh.token);
  await vault.save(TOKEN, A.key);
  assert.ok(gh.files.has('admin/vault.json'));
  assert.deepEqual(await vault.setShared(false), { ok: true, shared: false });
  assert.equal(gh.files.has('admin/vault.json'), false);
  assert.equal(vault.shared(), false);
  assert.equal(await vault.load(A.key), TOKEN, 'this device keeps its own copy');
  assert.deepEqual(await vault.setShared(true), { ok: true, shared: true });
  assert.ok(gh.files.has('admin/vault.json'));
});

test('a failed share does not lose the local save, and says why', async () => {
  const { gh, client, vault } = setup();
  await client.connect(gh.token);
  gh.mode.readOnly = true;
  const r = await vault.save(TOKEN, A.key);
  assert.equal(r.ok, true);
  assert.equal(r.shared, false);
  assert.equal(r.sharedError.code, 'forbidden');
  assert.equal(await vault.load(A.key), TOKEN);
});

test('with sharing off on this device the shared file is not fetched', async () => {
  const one = setup();
  await one.client.connect(one.gh.token);
  await one.vault.save(TOKEN, A.key);
  one.gh.deploy();
  const storage = memoryStorage({ 'st-vault-shared': '0' });
  const v = createVault({ storage, fetch: one.gh.fetch, sharedUrl: one.gh.site + 'admin/vault.json', github: null, keyMeta: async () => metaA });
  const before = one.gh.requests.length;
  assert.equal(await v.load(A.key), null);
  assert.equal(one.gh.requests.length, before);
});

test('rekey: after a password change the token opens with the new key only, and the shared copy follows', async () => {
  const { gh, client, vault } = setup();
  await client.connect(gh.token);
  await vault.save(TOKEN, A.key);
  const r = await vault.rekey(A.key, B.key, { salt: B.auth.vaultSalt, iterations: B.auth.iterations });
  assert.deepEqual([r.ok, r.changed, r.shared], [true, true, true]);
  assert.equal(await open(B.key, gh.files.get('admin/vault.json')).then((d) => d.token), TOKEN);
  assert.equal(await code(open(A.key, gh.files.get('admin/vault.json'))), 'wrong-password');
  assert.equal(JSON.parse(gh.files.get('admin/vault.json')).salt, B.auth.vaultSalt);
  // rekey with the wrong old key reports the problem and leaves the vault as it was
  const again = await vault.rekey(A.key, B.key, {});
  assert.equal(again.ok, false);
  assert.deepEqual(await setup().vault.rekey(A.key, B.key), { ok: true, changed: false }, 'no vault, nothing to do');
});

test('a corrupted local vault falls back to the shared copy', async () => {
  const one = setup();
  await one.client.connect(one.gh.token);
  await one.vault.save(TOKEN, A.key);
  one.gh.deploy();
  one.storage.setItem('st-vault', '{"v":1,"iv":"broken"');
  const r = await one.vault.read(A.key);
  assert.deepEqual([r.ok, r.source], [true, 'shared']);
  // no shared copy either: the local problem is the one reported
  const alone = setup({ shared: null });
  alone.storage.setItem('st-vault', 'garbage');
  const bad = await alone.vault.read(A.key);
  assert.deepEqual([bad.ok, bad.code], [false, 'corrupt']);
});

test('disconnecting on this device sticks: the shared copy is not picked up again until a token is saved here', async () => {
  const { gh, client, vault } = setup();
  await client.connect(gh.token);
  await vault.save(TOKEN, A.key);
  gh.deploy();
  vault.clear();
  assert.equal(await vault.load(A.key), null);
  assert.equal(vault.lastError().code, 'empty');
  assert.ok(gh.files.has('admin/vault.json'), 'other devices keep their connection');
  await vault.save(TOKEN, A.key);
  assert.equal(await vault.load(A.key), TOKEN);
});

test('readShared: a key renewed on another device is found although this one still holds the old key', async () => {
  const one = setup();
  await one.client.connect(one.gh.token);
  await one.vault.save(TOKEN, A.key); one.gh.deploy();
  const storage = memoryStorage();
  const other = createVault({ storage, fetch: one.gh.fetch, sharedUrl: one.gh.site + 'admin/vault.json', github: null, keyMeta: async () => metaA });
  assert.equal(other.chosen(), false);
  assert.equal((await other.read(A.key)).source, 'shared');
  assert.equal(other.chosen(), true, 'its key came from the shared copy');
  const NEXT = 'github_pat_' + 'R3newedK3y'.repeat(4);
  await one.vault.save(NEXT, A.key); one.gh.deploy();
  assert.equal(await other.load(A.key), TOKEN, 'the device copy still wins on its own');
  const s = await other.readShared(A.key);
  assert.deepEqual([s.ok, s.token], [true, NEXT]);
  other.adopt(s.text);
  assert.equal(await other.load(A.key), NEXT);
  storage.setItem('st-vault-shared', '0');
  assert.equal((await other.readShared(A.key)).code, 'empty', 'not looked up where sharing is off');
});

test('relock prepares only; a share that fails is sent again at the next connect, unless another device was faster', async () => {
  const { gh, client, vault, storage } = setup();
  await client.connect(gh.token);
  await vault.save(TOKEN, A.key); gh.deploy();
  const before = [storage.getItem('st-vault'), gh.files.get('admin/vault.json')];
  const r = await vault.relock(A.key, B.key, { salt: B.auth.vaultSalt });
  assert.deepEqual([r.ok, r.changed], [true, true]);
  assert.deepEqual([storage.getItem('st-vault'), gh.files.get('admin/vault.json')], before, 'nothing stored yet');
  gh.mode.readOnly = true;
  assert.deepEqual(await vault.store(r.text), { ok: true, shared: false });
  gh.mode.readOnly = false;
  await vault.resend();
  assert.equal(gh.files.get('admin/vault.json'), r.text);
  const n = gh.commits; await vault.resend();
  assert.equal(gh.commits, n, 'sent once');
});
