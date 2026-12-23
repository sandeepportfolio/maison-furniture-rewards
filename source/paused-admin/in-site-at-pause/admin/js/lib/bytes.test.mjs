import test from 'node:test';
import assert from 'node:assert/strict';
import { utf8, fromUtf8, toB64, fromB64, textToB64, b64ToText, timingSafeEqual, pbkdf2, aesKey, aesEncrypt, aesDecrypt, randomBytes } from './bytes.js';

const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

test('base64 round-trips Telugu, emoji and long text', () => {
  const samples = ['', 'a', 'ab', 'abc', 'శ్రీరస్తు · శుభమస్తు · అవిఘ్నమస్తు', 'చి.ల.సౌ. తపస్విని', '33 °C “quotes” — 🎉', 'x'.repeat(200000) + 'జీలకర్ర బెల్లం'];
  for (const s of samples) assert.equal(b64ToText(textToB64(s)), s);
  assert.equal(textToB64('తలంబ్రాలు'), Buffer.from('తలంబ్రాలు', 'utf8').toString('base64'));
});

test('base64 decoding accepts line breaks (as GitHub sends them) and rejects junk', () => {
  const b64 = Buffer.from('సప్తపది, seven steps', 'utf8').toString('base64');
  assert.equal(b64ToText(b64.replace(/(.{10})/g, '$1\n')), 'సప్తపది, seven steps');
  assert.throws(() => fromB64('not base64!'));
  assert.throws(() => fromB64(42));
  assert.throws(() => fromUtf8(new Uint8Array([0xff, 0xfe, 0xfd])), 'invalid UTF-8 is an error, not mojibake');
});

test('toB64 handles every byte value', () => {
  const all = new Uint8Array(256).map((_, i) => i);
  assert.deepEqual([...fromB64(toB64(all))], [...all]);
});

test('timingSafeEqual', () => {
  assert.equal(timingSafeEqual(utf8('abc'), utf8('abc')), true);
  assert.equal(timingSafeEqual(utf8('abc'), utf8('abd')), false);
  assert.equal(timingSafeEqual(utf8('abc'), utf8('abcd')), false);
  assert.equal(timingSafeEqual(utf8(''), utf8('')), true);
  assert.equal(timingSafeEqual(utf8(''), utf8('a')), false);
});

test('PBKDF2-HMAC-SHA256 matches the published test vectors', async () => {
  assert.equal(hex(await pbkdf2('password', utf8('salt'), 1)), '120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b');
  assert.equal(hex(await pbkdf2('password', utf8('salt'), 2)), 'ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43');
  assert.equal(hex(await pbkdf2('password', utf8('salt'), 4096)), 'c5e478d59288c841aa530db6845c4c8d962893a001ce4e11a4963873aa98134a');
});

test('AES-GCM round trip, and tampering or other associated data is refused', async () => {
  const key = await aesKey(randomBytes(32));
  const iv = randomBytes(12);
  const box = await aesEncrypt(key, iv, utf8('మాంగల్యధారణ'), utf8('aad'));
  assert.equal(fromUtf8(await aesDecrypt(key, iv, box, utf8('aad'))), 'మాంగల్యధారణ');
  await assert.rejects(aesDecrypt(key, iv, box, utf8('other')));
  box[0] ^= 1;
  await assert.rejects(aesDecrypt(key, iv, box, utf8('aad')));
  assert.equal(key.extractable, false);
});
