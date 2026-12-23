// Bytes, base64, UTF-8 and the two WebCrypto primitives the admin uses (PBKDF2-SHA256, AES-GCM).
// Works in browsers and in Node 20+ (tests). No DOM.

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export const utf8 = (str) => enc.encode(String(str));
/** Bytes → string. Throws on invalid UTF-8. */
export const fromUtf8 = (bytes) => dec.decode(bytes);

/** Bytes → base64 (standard alphabet, padded). Safe for any length. */
export function toB64(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** base64 → bytes. Accepts the line breaks GitHub puts in file contents and the URL-safe alphabet. Throws on anything else. */
export function fromB64(str) {
  if (typeof str !== 'string') throw new TypeError('not base64');
  const clean = str.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) throw new TypeError('not base64');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Text (any script: Telugu, emoji) ↔ base64 of its UTF-8 bytes. */
export const textToB64 = (text) => toB64(utf8(text));
export const b64ToText = (b64) => fromUtf8(fromB64(b64));

export function randomBytes(n, c = globalThis.crypto) {
  return c.getRandomValues(new Uint8Array(n));
}

/** Compare two byte arrays without stopping at the first difference. */
export function timingSafeEqual(a, b) {
  const x = a instanceof Uint8Array ? a : new Uint8Array(a);
  const y = b instanceof Uint8Array ? b : new Uint8Array(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i % (x.length || 1)] || 0) ^ (y[i % (y.length || 1)] || 0);
  return diff === 0;
}

/** PBKDF2-HMAC-SHA256 → `bits` bits. `salt` is bytes. */
export async function pbkdf2(password, salt, iterations, bits = 256, subtle = globalThis.crypto.subtle) {
  const base = await subtle.importKey('raw', utf8(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, bits));
}

/** Raw 256-bit key → a non-extractable AES-GCM key. */
export function aesKey(raw, subtle = globalThis.crypto.subtle) {
  return subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function aesEncrypt(key, iv, plain, aad, subtle = globalThis.crypto.subtle) {
  const p = { name: 'AES-GCM', iv };
  if (aad) p.additionalData = aad;
  return new Uint8Array(await subtle.encrypt(p, key, plain));
}

export async function aesDecrypt(key, iv, data, aad, subtle = globalThis.crypto.subtle) {
  const p = { name: 'AES-GCM', iv };
  if (aad) p.additionalData = aad;
  return new Uint8Array(await subtle.decrypt(p, key, data));
}

/** Overwrite a byte array (best effort: JavaScript cannot promise the bytes were never copied). */
export function wipe(bytes) { if (bytes && bytes.fill) bytes.fill(0); }
