// The vault: the GitHub publishing token, encrypted with AES-256-GCM under the key that auth.js derives from the
// admin password (PBKDF2-SHA256 with the vault's own salt). A fresh random IV is used for every write.
//
// It is kept in localStorage["st-vault"]. When sharing is on (the default) the same encrypted envelope is also
// committed to the repository as admin/vault.json, so signing in on another phone is enough to publish from it.
// That file is public. Whoever knows the admin password can open it, and so can edit the site.
// Turning sharing off deletes the file but not its history: to revoke a token for good, delete it on GitHub.
//
// Envelope (JSON):  { v: 1, alg: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iterations, salt, iv, data, updatedAt }
//   salt       the vault salt of the auth.json this was locked under (how a changed password is recognised)
//   data       the encrypted JSON { token, repo, savedAt }, with the envelope's v, alg and salt as authenticated data
//
// Exports (default instance: localStorage + admin/vault.json + the default github.js):
//   load(key) -> Promise<token | null>          never throws; this device first, then the shared file
//   read(key) -> { ok: true, token, data, source: 'local'|'shared' } | { ok: false, code, message }
//        code: 'empty' | 'wrong-password' | 'corrupt' | 'unsupported'
//   save(token, key, { shared?, repo? }) -> { ok, shared, sharedError? }
//   clear()                                     forget the token on this device. The shared file is left alone, and
//                                               this device does not pick it up again until a token is saved here.
//   shared() -> boolean                         setShared(on) -> { ok, code?, message? }   publishes or deletes admin/vault.json
//   lastError() -> { code, message } | null     why the last load() returned null
//   chosen() -> boolean                         was sharing chosen on this device, or did its key come from the shared copy?
//   readShared(key) -> as read(), plus text     the copy kept with the site only: this device's own copy is left alone
//   adopt(text)                                 make that envelope this device's copy (its key was found to work)
//   relock(oldKey, newKey, { salt, iterations }) -> { ok, changed, text? }     the token locked under a new key; nothing is stored
//   store(text) -> { ok, shared }               keep a relocked envelope here and, when sharing is on, in the repository.
//                                               A share that fails is sent again at the next connect.
//   rekey(oldKey, newKey, meta)                 relock() and store() in one go
//   seal(key, data, { salt?, iterations? }) -> envelope        open(key, envelope) -> data   (throws VaultError)
//   parseEnvelope(text | object) -> envelope   (throws VaultError)
//   createVault({ storage, fetch, sharedUrl, github, keyMeta, verifyKey, now, crypto }) -> an instance
import { utf8, fromUtf8, toB64, fromB64, randomBytes, aesEncrypt, aesDecrypt } from './bytes.js';
import { safeStorage, vaultMeta, verifyKey as authVerifyKey } from './auth.js';
import * as defaultGitHub from './github.js';

const LOCAL = 'st-vault';
const SHARED_FLAG = 'st-vault-shared';   // '0' when sharing was turned off on this device
const LEFT = 'st-vault-left';            // '1' after clear(): do not pick the shared copy up again by itself
const UNSENT = 'st-vault-unsent';        // '1' while the shared copy still has to be replaced by this device's one
const SHARED_PATH = 'admin/vault.json';

const TEXT = {
  empty: 'No GitHub connection is saved yet.',
  'wrong-password': 'The saved GitHub connection was locked with a different password. Connect GitHub again.',
  corrupt: 'The saved GitHub connection is damaged and cannot be read. Connect GitHub again.',
  unsupported: 'The saved GitHub connection was made by a newer version of this admin. Reload the page.',
};

export class VaultError extends Error {
  constructor(code, message) { super(message || TEXT[code] || code); this.name = 'VaultError'; this.code = code; }
}

const aad = (env) => utf8(`st-vault|${env.v}|${env.alg}|${env.salt || ''}`);

/** Check an envelope's shape. Throws VaultError('corrupt' | 'unsupported' | 'empty'). */
export function parseEnvelope(input) {
  let e = input;
  if (input === null || input === undefined || input === '') throw new VaultError('empty');
  if (typeof input === 'string') { try { e = JSON.parse(input); } catch (err) { throw new VaultError('corrupt'); } }
  if (!e || typeof e !== 'object' || Array.isArray(e)) throw new VaultError('corrupt');
  if (e.v !== undefined && e.v !== 1) throw new VaultError(Number(e.v) > 1 ? 'unsupported' : 'corrupt');
  if (e.alg !== undefined && e.alg !== 'AES-256-GCM') throw new VaultError('unsupported');
  let iv; let data;
  try { iv = fromB64(e.iv); data = fromB64(e.data); } catch (err) { throw new VaultError('corrupt'); }
  if (iv.length !== 12 || data.length < 17) throw new VaultError('corrupt');
  if (e.salt !== undefined && typeof e.salt !== 'string') throw new VaultError('corrupt');
  return {
    v: 1, alg: 'AES-256-GCM', kdf: 'PBKDF2-SHA256',
    iterations: Number.isInteger(e.iterations) ? e.iterations : undefined,
    salt: e.salt || '', iv: e.iv, data: e.data,
    updatedAt: typeof e.updatedAt === 'string' ? e.updatedAt : null,
  };
}

/** Encrypt any JSON value into a new envelope (new random IV every time). */
export async function seal(key, data, { salt = '', iterations, now = Date.now, crypto: c = globalThis.crypto } = {}) {
  const env = { v: 1, alg: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iterations, salt, iv: '', data: '', updatedAt: new Date(now()).toISOString() };
  const iv = randomBytes(12, c);
  env.iv = toB64(iv);
  env.data = toB64(await aesEncrypt(key, iv, utf8(JSON.stringify(data)), aad(env), c.subtle));
  return env;
}

/**
 * Decrypt an envelope. `expectSalt` is the vault salt of the password in force, when known: an envelope locked under
 * another salt is reported as 'wrong-password' without trying; with the right salt a failure means the data is damaged.
 */
export async function open(key, envelope, { expectSalt, crypto: c = globalThis.crypto } = {}) {
  const env = parseEnvelope(envelope);
  if (expectSalt && env.salt && env.salt !== expectSalt) throw new VaultError('wrong-password');
  let plain;
  try { plain = await aesDecrypt(key, fromB64(env.iv), fromB64(env.data), aad(env), c.subtle); } catch (e) {
    const err = new VaultError(expectSalt && env.salt === expectSalt ? 'corrupt' : 'wrong-password');
    err.decrypt = true;       // the cipher refused: either the key or the data is not the right one
    throw err;
  }
  try { return JSON.parse(fromUtf8(plain)); } catch (e) { throw new VaultError('corrupt'); }
}

export function createVault(opts = {}) {
  const storage = opts.storage || safeStorage('localStorage');
  const doFetch = opts.fetch || ((...a) => globalThis.fetch(...a));
  const github = opts.github === undefined ? defaultGitHub : opts.github;
  const now = opts.now || Date.now;
  const c = opts.crypto || globalThis.crypto;
  // { salt, iterations } of the auth.json in force, so envelopes say which password locked them
  const keyMeta = opts.keyMeta || (async () => null);
  // (key) -> is this the key of the password in force? Lets a failed decryption be blamed on the right thing.
  const verifyKey = opts.verifyKey || null;
  let sharedUrl = opts.sharedUrl || null;
  if (!sharedUrl) { try { const u = new URL('../../vault.json', import.meta.url); if (/^https?:$/.test(u.protocol)) sharedUrl = u.href; } catch (e) { sharedUrl = null; } }
  let last = null;

  const fail = (code, extra = {}) => ({ ok: false, code, message: TEXT[code] || code, ...extra });
  const localText = () => { try { return storage.getItem(LOCAL); } catch (e) { return null; } };
  const meta = async () => { try { return (await keyMeta()) || {}; } catch (e) { return {}; } };

  function shared() { try { return storage.getItem(SHARED_FLAG) !== '0'; } catch (e) { return true; } }

  async function fetchShared() {
    if (!sharedUrl) return null;
    try {
      const res = await doFetch(sharedUrl, { cache: 'no-cache', credentials: 'omit' });
      if (!res || !res.ok) return null;
      const text = await res.text();
      return text && text.trim() ? text : null;
    } catch (e) { return null; }
  }

  function chosen() {
    try { const f = storage.getItem(SHARED_FLAG); return f === '1' || (f === null && !!localText()); } catch (e) { return false; }
  }

  async function opener(key) {
    const m = await meta();
    return async (text, source) => {
      let data;
      try { data = await open(key, text, { expectSalt: m.salt, crypto: c }); } catch (e) {
        if (e instanceof VaultError && e.decrypt && e.code === 'corrupt' && verifyKey && !(await verifyKey(key))) throw new VaultError('wrong-password');
        throw e;
      }
      if (!data || typeof data.token !== 'string' || !data.token) throw new VaultError('corrupt');
      return { ok: true, token: data.token, data, source };
    };
  }

  /** The shared copy, whatever this device holds: the key may have been renewed on another phone. */
  async function readShared(key) {
    if (!key) return fail('wrong-password');
    if (!shared()) return fail('empty');
    const text = await fetchShared();
    if (!text) return fail('empty');
    try { return { ...(await (await opener(key))(text, 'shared')), text }; } catch (e) { return fail(e instanceof VaultError ? e.code : 'corrupt'); }
  }
  function adopt(text) { try { storage.setItem(LOCAL, text); storage.removeItem(UNSENT); } catch (e) { /* used for this visit only */ } }

  async function read(key) {
    if (!key) return fail('wrong-password');
    const tryOpen = await opener(key);
    const local = localText();
    let localError = null;
    if (local) {
      try { return await tryOpen(local, 'local'); } catch (e) { localError = e instanceof VaultError ? e : new VaultError('corrupt'); }
    }
    // nothing usable on this device: try the copy in the repository, unless sharing was turned off here
    // or GitHub was disconnected here on purpose
    let left = false;
    try { left = storage.getItem(LEFT) === '1'; } catch (e) { left = false; }
    if (shared() && !left) {
      const remote = await fetchShared();
      if (remote) {
        try {
          const r = await tryOpen(remote, 'shared');
          try { storage.setItem(LOCAL, remote); } catch (e) { /* stays in memory for this visit */ }
          return r;
        } catch (e) { if (!localError) localError = e instanceof VaultError ? e : new VaultError('corrupt'); }
      }
    }
    return localError ? fail(localError.code, { message: localError.message }) : fail('empty');
  }

  async function load(key) {
    const r = await read(key);
    last = r.ok ? null : { code: r.code, message: r.message };
    return r.ok ? r.token : null;
  }

  async function publishShared(text) {
    if (!github || !github.publishFile) return fail('unavailable', { message: 'Publishing is not available here.' });
    return github.publishFile(SHARED_PATH, text, { message: 'Update the saved admin connection' });
  }

  async function save(token, key, o = {}) {
    const t = String(token ?? '').trim();
    if (!t || !key) return fail('corrupt', { message: 'There is no key to save.' });
    const m = await meta();
    const data = { token: t, savedAt: new Date(now()).toISOString() };
    if (o.repo) data.repo = String(o.repo);
    const env = await seal(key, data, { salt: m.salt || '', iterations: m.iterations, now, crypto: c });
    const text = JSON.stringify(env, null, 2) + '\n';
    try { storage.setItem(LOCAL, text); storage.removeItem(LEFT); storage.removeItem(UNSENT); } catch (e) { return fail('corrupt', { message: 'This browser would not store the connection. It will be asked for again next time.' }); }
    const wantShared = o.shared === undefined ? shared() : !!o.shared;
    try { storage.setItem(SHARED_FLAG, wantShared ? '1' : '0'); } catch (e) { /* default stays on */ }
    if (!wantShared) return { ok: true, shared: false };
    const r = await publishShared(text);
    return r.ok ? { ok: true, shared: true } : { ok: true, shared: false, sharedError: { code: r.code, message: r.message } };
  }

  function clear() { try { storage.removeItem(LOCAL); storage.setItem(LEFT, '1'); } catch (e) { /* nothing stored */ } last = null; }

  async function setShared(on) {
    try { storage.setItem(SHARED_FLAG, on ? '1' : '0'); } catch (e) { /* ignore */ }
    if (on) {
      const text = localText();
      if (!text) return { ok: true, shared: false };            // nothing to share yet: the next save() publishes it
      const r = await publishShared(text);
      return r.ok ? { ok: true, shared: true } : r;
    }
    if (!github || !github.removeFile) return { ok: true, shared: false };
    const r = await github.removeFile(SHARED_PATH, { message: 'Stop sharing the saved admin connection' });
    return r.ok ? { ok: true, shared: false } : r;
  }

  /** The token locked under a new key (for a changed password). Only prepares the envelope. */
  async function relock(oldKey, newKey, newMeta = {}) {
    const local = localText();
    if (!local) return { ok: true, changed: false };
    let data;
    try { data = await open(oldKey, local, { crypto: c }); } catch (e) { return fail(e.code || 'corrupt', { message: 'The saved GitHub connection could not be re-locked with the new password. Connect GitHub again.' }); }
    const env = await seal(newKey, data, { salt: newMeta.salt || '', iterations: newMeta.iterations, now, crypto: c });
    return { ok: true, changed: true, text: JSON.stringify(env, null, 2) + '\n' };
  }
  async function store(text) {
    try { storage.setItem(LOCAL, text); } catch (e) { return fail('corrupt'); }
    if (!shared()) return { ok: true, shared: null };
    const r = await publishShared(text);
    try { if (r.ok) storage.removeItem(UNSENT); else storage.setItem(UNSENT, '1'); } catch (e) { /* ignore */ }
    return { ok: true, shared: !!r.ok };
  }
  async function rekey(oldKey, newKey, newMeta) {
    const r = await relock(oldKey, newKey, newMeta);
    if (!r.ok || !r.changed) return r;
    const s = await store(r.text);
    return s.ok ? { ...r, shared: s.shared } : s;
  }
  /** After a connect: a share that failed earlier is sent again. */
  async function resend() {
    let due = false; try { due = storage.getItem(UNSENT) === '1'; } catch (e) { due = false; }
    const text = due && localText();
    if (!text) return null;
    try {   // renewed from another device in the meantime: that copy stands
      if ((parseEnvelope(await fetchShared()).updatedAt || '') > (parseEnvelope(text).updatedAt || '')) { storage.removeItem(UNSENT); return null; }
    } catch (e) { /* no shared copy, or an unreadable one */ }
    return store(text);
  }

  return { load, read, readShared, adopt, save, clear, shared, chosen, setShared, relock, store, rekey, resend, fetchShared, lastError: () => last, exportText: localText, hasLocal: () => !!localText() };
}

// ---- the default instance ----
let instance = null;
const getDefault = () => (instance ||= createVault({ keyMeta: vaultMeta, verifyKey: authVerifyKey }));
export const load = (...a) => getDefault().load(...a);
export const read = (...a) => getDefault().read(...a);
export const save = (...a) => getDefault().save(...a);
export const clear = () => getDefault().clear();
export const shared = () => getDefault().shared();
export const setShared = (...a) => getDefault().setShared(...a);
export const chosen = () => getDefault().chosen();
export const readShared = (...a) => getDefault().readShared(...a);
export const adopt = (...a) => getDefault().adopt(...a);
export const relock = (...a) => getDefault().relock(...a);
export const store = (...a) => getDefault().store(...a);
export const rekey = (...a) => getDefault().rekey(...a);
export const lastError = () => getDefault().lastError();

defaultGitHub.onConnect(() => getDefault().resend());
