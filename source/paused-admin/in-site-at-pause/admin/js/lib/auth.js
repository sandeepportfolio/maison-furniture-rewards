// Sign-in for the admin. There is no server: the password is checked in the browser against admin/auth.json, which
// holds only a PBKDF2-SHA256 verifier. The same password, with a second salt, gives the AES-GCM key that locks the
// publishing token (vault.js). The password itself is never stored anywhere; only derived keys are kept.
//
// What this protects: the editor's doors, and the token at rest. What it cannot protect: auth.json is public, so a
// short or common password can be guessed offline. The real barrier to changing the site is the GitHub token.
//
// Exports (the default instance reads admin/auth.json next to this module):
//   verify(user, password, { remember?, onProgress? }) -> { ok: true, key, user } | { ok: false, code, message, retryInMs?, attempts? }
//        code: 'wrong' | 'locked' | 'unavailable'      key: a non-extractable AES-GCM CryptoKey for vault.js
//        remember: true = "stay signed in on this device", false = until this tab closes (survives a reload),
//        left out = in memory only (the caller keeps the session itself). Only the derived key is ever kept.
//        onProgress({ phase: 'loading'|'deriving'|'checking'|'done'|'failed', expectedMs? })
//   resume() -> { ok: true, key, user } | { ok: false, code }      a remembered or same-tab session, re-checked
//   verifyKey(key) -> boolean                                       is this the key of the current password?
//   signOut()            session() -> { user, key, since } | null   lockState() -> { attempts, locked, retryInMs }
//   changePassword(oldPassword, newPassword, { onProgress? })
//        -> { ok: true, body, auth, key, files } | { ok: false, code: 'wrong-password'|'weak'|'same'|'locked'|'unavailable', message }
//        body = the new admin/auth.json text. The caller publishes it (github.putFile('admin/auth.json', body)).
//   pending() -> { body } | null      a changed auth.json that this device has not yet seen live
//   vaultMeta() -> { salt, iterations } | null                      which salt the vault key of the current password uses
//   prepare() -> { ok, user?, iterations? }     fetch auth.json early      estimate() -> ms a sign-in will take here
//   subscribe(fn({ type: 'progress'|'signed-in'|'signed-out', ... })) -> unsubscribe
//   onRekey(fn({ oldKey, newKey, auth })) -> unsubscribe            vault.js uses this to re-lock the token
//   makeAuth(user, password, { iterations? }) -> auth object        serialize(auth) -> file text      parseAuth(text|object)
//   createAuth({ url, fetch, storage, session, keyStore, crypto, now }) -> an instance with the functions above
import { utf8, fromUtf8, toB64, fromB64, randomBytes, timingSafeEqual, pbkdf2, aesKey, aesEncrypt, aesDecrypt, wipe } from './bytes.js';

export const MIN_ITERATIONS = 310000;
export const DEFAULT_ITERATIONS = 600000;
export const MIN_PASSWORD_LENGTH = 6;

const ATTEMPTS = 'st-admin-attempts';   // sessionStorage: { n, until }
const TAB = 'st-admin-tab';             // sessionStorage: this tab signed in
const PENDING = 'st-admin-auth';        // localStorage: an auth.json changed on this device, kept until it is live
const CHECK_TEXT = 'st-vault-check:v1';
// seconds to wait after the nth wrong attempt in a row (index n - 1); the last value repeats
const DELAYS = [0, 0, 2, 5, 10, 20, 30];

const MESSAGES = {
  wrong: 'That username or password is not right.',
  locked: 'Too many tries. Wait a moment, then try again.',
  unavailable: 'The sign-in file could not be loaded. Check the connection and reload the page.',
  'wrong-password': 'The current password is not right.',
  weak: `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`,
  same: 'The new password is the same as the current one.',
};

export class AuthError extends Error {
  constructor(code, message) { super(message || MESSAGES[code] || code); this.name = 'AuthError'; this.code = code; }
}

const normUser = (u) => String(u ?? '').trim().toLowerCase();
const isB64 = (s, bytes) => { try { const b = fromB64(s); return bytes ? b.length === bytes : b.length > 0; } catch (e) { return false; } };

/** Check the shape of an auth.json body. Returns a clean copy or throws AuthError('unavailable'). */
export function parseAuth(input) {
  let a = input;
  if (typeof input === 'string') { try { a = JSON.parse(input); } catch (e) { throw new AuthError('unavailable'); } }
  const ok = a && typeof a === 'object' && !Array.isArray(a)
    && typeof a.user === 'string' && a.user && a.user.length <= 64
    && Number.isInteger(a.iterations) && a.iterations >= MIN_ITERATIONS && a.iterations <= 20000000
    && isB64(a.salt) && isB64(a.hash, 32) && isB64(a.vaultSalt)
    && (a.kdf === undefined || a.kdf === 'PBKDF2-SHA256');
  if (!ok) throw new AuthError('unavailable', 'The sign-in file is damaged. Ask whoever set up the site to recreate it.');
  const out = { v: 1, user: normUser(a.user), kdf: 'PBKDF2-SHA256', iterations: a.iterations, salt: a.salt, hash: a.hash, vaultSalt: a.vaultSalt };
  if (a.vaultCheck && isB64(a.vaultCheck.iv, 12) && isB64(a.vaultCheck.data)) out.vaultCheck = { iv: a.vaultCheck.iv, data: a.vaultCheck.data };
  out.updatedAt = typeof a.updatedAt === 'string' && !Number.isNaN(Date.parse(a.updatedAt)) ? a.updatedAt : null;
  return out;
}

export const serialize = (auth) => JSON.stringify(auth, null, 2) + '\n';

/** The two derivations of a sign-in, side by side: the verifier and the vault key. */
async function derive(password, auth, subtle) {
  const [hash, raw] = await Promise.all([
    pbkdf2(password, fromB64(auth.salt), auth.iterations, 256, subtle),
    pbkdf2(password, fromB64(auth.vaultSalt), auth.iterations, 256, subtle),
  ]);
  const key = await aesKey(raw, subtle);
  wipe(raw);
  return { hash, key };
}

/** Build a new auth.json object for a user and password. Used by tools/admin-auth.mjs and by changePassword. */
export async function makeAuth(user, password, { iterations = DEFAULT_ITERATIONS, crypto: c = globalThis.crypto, now = Date.now } = {}) {
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS) throw new AuthError('weak', `Use at least ${MIN_ITERATIONS} iterations.`);
  if (typeof password !== 'string' || !password) throw new AuthError('weak');
  const auth = {
    v: 1, user: normUser(user), kdf: 'PBKDF2-SHA256', iterations,
    salt: toB64(randomBytes(16, c)), hash: '', vaultSalt: toB64(randomBytes(16, c)),
  };
  const { hash, key } = await derive(password, auth, c.subtle);
  auth.hash = toB64(hash);
  const iv = randomBytes(12, c);
  auth.vaultCheck = { iv: toB64(iv), data: toB64(await aesEncrypt(key, iv, utf8(CHECK_TEXT), null, c.subtle)) };
  auth.updatedAt = new Date(now()).toISOString();
  return { auth, key };
}

/** A Storage that never throws (private mode, Node): falls back to memory. */
export function safeStorage(name) {
  try {
    const s = globalThis[name];
    if (s) { const k = '__st_probe__'; s.setItem(k, '1'); s.removeItem(k); return s; }
  } catch (e) { /* fall through */ }
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
}

/** Keeps the session record ({ user, key, stay, hash }) in IndexedDB, which can hold a CryptoKey without exposing its bytes. */
export function idbKeyStore(name = 'st-admin-auth') {
  const idb = globalThis.indexedDB;
  if (!idb) return null;
  const open = () => new Promise((resolve, reject) => {
    const r = idb.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('session');
    r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
  });
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction('session', mode); const req = fn(t.objectStore('session'));
      t.oncomplete = () => { db.close(); resolve(req && req.result); }; t.onerror = () => { db.close(); reject(t.error); };
    });
  };
  return {
    get: () => tx('readonly', (s) => s.get('current')),
    put: (rec) => tx('readwrite', (s) => s.put(rec, 'current')),
    delete: () => tx('readwrite', (s) => s.delete('current')),
  };
}

export function createAuth(opts = {}) {
  const url = opts.url || new URL('../../auth.json', import.meta.url);
  const doFetch = opts.fetch || ((...a) => globalThis.fetch(...a));
  const storage = opts.storage || safeStorage('localStorage');
  const tab = opts.session || safeStorage('sessionStorage');
  const keyStore = opts.keyStore === undefined ? idbKeyStore() : opts.keyStore;
  const c = opts.crypto || globalThis.crypto;
  const now = opts.now || Date.now;

  let auth = null;          // the auth.json in force
  let authPending = false;  // true when `auth` came from this device, not from the site
  let loading = null;
  let current = null;       // { user, key, since }
  let expected = 0;
  const subs = new Set();
  const rekeyHooks = new Set();
  const tell = (e) => { for (const fn of [...subs]) { try { fn(e); } catch (err) { /* a listener must not break sign-in */ } } };

  const readJSON = (s, k) => { try { return JSON.parse(s.getItem(k)); } catch (e) { return null; } };
  const fail = (code, extra) => ({ ok: false, code, message: MESSAGES[code] || code, ...extra });

  async function load(force) {
    if (auth && !force) return auth;
    if (!loading) {
      loading = (async () => {
        let remote = null;
        try {
          const res = await doFetch(String(url), { cache: 'no-cache', credentials: 'omit' });
          if (res && res.ok) remote = parseAuth(await res.text());
        } catch (e) { remote = null; }
        let local = null;
        try { const raw = storage.getItem(PENDING); if (raw) local = parseAuth(raw); } catch (e) { local = null; }
        if (local && remote && (remote.hash === local.hash || (remote.updatedAt || '') >= (local.updatedAt || ''))) {
          try { storage.removeItem(PENDING); } catch (e) { /* ignore */ }
          local = null;
        }
        auth = local || remote;
        authPending = !!local;
        if (!auth) throw new AuthError('unavailable');
        return auth;
      })().finally(() => { loading = null; });
    }
    return loading;
  }

  function lockState() {
    const a = readJSON(tab, ATTEMPTS) || {};
    const n = Number.isInteger(a.n) && a.n > 0 ? a.n : 0;
    const left = Math.max(0, (Number(a.until) || 0) - now());
    return { attempts: n, locked: left > 0, retryInMs: left };
  }
  function strike() {
    const n = lockState().attempts + 1;
    const wait = DELAYS[Math.min(n, DELAYS.length) - 1] * 1000;
    try { tab.setItem(ATTEMPTS, JSON.stringify({ n, until: now() + wait })); } catch (e) { /* ignore */ }
    return { attempts: n, retryInMs: wait };
  }
  const clearStrikes = () => { try { tab.removeItem(ATTEMPTS); } catch (e) { /* ignore */ } };

  /** How long one sign-in takes on this device, measured once with a small sample. */
  async function estimate() {
    if (expected) return expected;
    let iterations = DEFAULT_ITERATIONS;
    try { iterations = (await load()).iterations; } catch (e) { /* use the default */ }
    const sample = 20000;
    const t0 = performance.now();
    await pbkdf2('sample', new Uint8Array(16), sample, 256, c.subtle);
    expected = Math.max(60, Math.round((performance.now() - t0) * (iterations / sample)));
    return expected;
  }

  async function keep(user, key, stay) {
    try { tab.setItem(TAB, '1'); } catch (e) { /* ignore */ }
    if (!keyStore) return;
    try { await keyStore.put({ user, key, stay: !!stay, hash: auth.hash, at: now() }); } catch (e) { /* private mode: sign in each time */ }
  }
  async function forget() {
    try { tab.removeItem(TAB); } catch (e) { /* ignore */ }
    if (keyStore) { try { await keyStore.delete(); } catch (e) { /* nothing stored */ } }
  }

  async function verifyKey(key) {
    try {
      const a = await load();
      if (!a.vaultCheck || !key) return false;
      const plain = await aesDecrypt(key, fromB64(a.vaultCheck.iv), fromB64(a.vaultCheck.data), null, c.subtle);
      return fromUtf8(plain) === CHECK_TEXT;
    } catch (e) { return false; }
  }

  async function verify(user, password, o = {}) {
    const progress = (phase, extra) => { const e = { type: 'progress', phase, ...extra }; if (o.onProgress) { try { o.onProgress(e); } catch (err) { /* ignore */ } } tell(e); };
    const lock = lockState();
    if (lock.locked) return fail('locked', { retryInMs: lock.retryInMs, attempts: lock.attempts });
    progress('loading');
    let a;
    try { a = await load(); } catch (e) { progress('failed'); return fail('unavailable', e instanceof AuthError && e.message ? { message: e.message } : {}); }
    progress('deriving', { expectedMs: expected || undefined });
    let derived;
    try { derived = await derive(String(password ?? ''), a, c.subtle); } catch (e) { progress('failed'); return fail('unavailable', { message: 'This browser cannot check passwords (WebCrypto is missing). Try a current browser over https.' }); }
    progress('checking');
    // both comparisons always run, so the time taken says nothing about which of the two was wrong
    const userOk = timingSafeEqual(utf8(normUser(user)), utf8(a.user));
    const hashOk = timingSafeEqual(derived.hash, fromB64(a.hash));
    wipe(derived.hash);
    if (!(userOk & hashOk)) {
      const s = strike();
      progress('failed');
      return fail('wrong', s);
    }
    clearStrikes();
    current = { user: a.user, key: derived.key, since: now() };
    // kept beyond this page only when the caller says how: remember true (this device) or false (this tab)
    if (o.remember !== undefined) await keep(a.user, derived.key, o.remember);
    progress('done');
    tell({ type: 'signed-in', user: a.user });
    return { ok: true, key: derived.key, user: a.user };
  }

  /** Pick up a session kept by "stay signed in" (or by this tab before a reload), and check it still fits the password. */
  async function resume() {
    if (current) return { ok: true, key: current.key, user: current.user };
    if (!keyStore) return fail('none');
    let rec = null;
    try { rec = await keyStore.get(); } catch (e) { rec = null; }
    if (!rec || !rec.key) return fail('none');
    let sameTab = false;
    try { sameTab = tab.getItem(TAB) === '1'; } catch (e) { sameTab = false; }
    if (!rec.stay && !sameTab) { await forget(); return fail('none'); }
    let a;
    try { a = await load(); } catch (e) { return fail('unavailable'); }
    if (rec.hash !== a.hash || normUser(rec.user) !== a.user || !(await verifyKey(rec.key))) { await forget(); return fail('expired', { message: 'The password was changed. Sign in again.' }); }
    current = { user: a.user, key: rec.key, since: now() };
    try { tab.setItem(TAB, '1'); } catch (e) { /* ignore */ }
    tell({ type: 'signed-in', user: a.user, resumed: true });
    return { ok: true, key: rec.key, user: a.user };
  }

  async function signOut() {
    current = null;
    await forget();
    tell({ type: 'signed-out' });
  }

  async function changePassword(oldPassword, newPassword, o = {}) {
    const progress = (phase) => { const e = { type: 'progress', phase }; if (o.onProgress) { try { o.onProgress(e); } catch (err) { /* ignore */ } } };
    const lock = lockState();
    if (lock.locked) return fail('locked', { retryInMs: lock.retryInMs });
    let a;
    try { a = await load(); } catch (e) { return fail('unavailable'); }
    if (typeof newPassword !== 'string' || newPassword.length < MIN_PASSWORD_LENGTH) return fail('weak');
    progress('deriving');
    const old = await derive(String(oldPassword ?? ''), a, c.subtle);
    const ok = timingSafeEqual(old.hash, fromB64(a.hash));
    wipe(old.hash);
    if (!ok) { strike(); return fail('wrong-password'); }
    if (newPassword === oldPassword) return fail('same');
    const next = await makeAuth(a.user, newPassword, { iterations: Math.max(a.iterations, DEFAULT_ITERATIONS), crypto: c, now });
    const body = serialize(next.auth);
    progress('checking');
    // let the vault re-lock the token under the new key before the old key is dropped
    const notes = [];
    for (const hook of [...rekeyHooks]) {
      try { const r = await hook({ oldKey: old.key, newKey: next.key, auth: next.auth }); if (r) notes.push(r); } catch (e) { notes.push({ ok: false, message: 'The saved GitHub connection could not be re-locked. Connect GitHub again after this.' }); }
    }
    const wasKept = keyStore ? await keyStore.get().catch(() => null) : null;
    auth = next.auth; authPending = true;
    try { storage.setItem(PENDING, body); } catch (e) { /* the caller still gets the body to publish */ }
    current = { user: next.auth.user, key: next.key, since: now() };
    if (wasKept) await keep(next.auth.user, next.key, !!wasKept.stay);   // a kept session moves to the new key
    clearStrikes();
    progress('done');
    return { ok: true, body, auth: next.auth, key: next.key, files: [{ path: 'admin/auth.json', text: body }], notes };
  }

  return {
    verify, resume, verifyKey, signOut, changePassword, lockState, estimate,
    session: () => (current ? { ...current } : null),
    isSignedIn: () => !!current,
    prepare: async () => { try { const a = await load(); return { ok: true, user: a.user, iterations: a.iterations }; } catch (e) { return fail('unavailable'); } },
    pending: () => (authPending && auth ? { body: serialize(auth) } : null),
    vaultMeta: async () => { try { const a = await load(); return { salt: a.vaultSalt, iterations: a.iterations }; } catch (e) { return null; } },
    reload: () => load(true).then(() => true, () => false),
    subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); },
    onRekey: (fn) => { rekeyHooks.add(fn); return () => rekeyHooks.delete(fn); },
  };
}

// ---- the default instance: admin/auth.json beside this module ----
let instance = null;
const getDefault = () => (instance ||= createAuth());
export const verify = (...a) => getDefault().verify(...a);
export const resume = (...a) => getDefault().resume(...a);
export const verifyKey = (...a) => getDefault().verifyKey(...a);
export const signOut = (...a) => getDefault().signOut(...a);
export const changePassword = (...a) => getDefault().changePassword(...a);
export const lockState = () => getDefault().lockState();
export const estimate = () => getDefault().estimate();
export const session = () => getDefault().session();
export const isSignedIn = () => getDefault().isSignedIn();
export const prepare = () => getDefault().prepare();
export const pending = () => getDefault().pending();
export const vaultMeta = () => getDefault().vaultMeta();
export const subscribe = (fn) => getDefault().subscribe(fn);
export const onRekey = (fn) => getDefault().onRekey(fn);
