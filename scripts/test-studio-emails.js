// Run with Node 22. Both the synthetic booking relay and website use loopback.
// No credentials, real bookings, or external network access are required.
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { test } = require('node:test');
const express = require('express');
const Database = require('better-sqlite3');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const adminPath = '/api/admin/studio-emails';
const demoPath = '/api/admin/studio-demos';
const previewPath = '/studio/emails/preview/';
const graphicPath = '/studio/emails/studio-build-v2.gif';
const kinds = ['BOOKING_CREATED', 'BOOKING_RESCHEDULED', 'BOOKING_CANCELLED', 'REMINDER_DAY', 'REMINDER_30'];
const prefs = {
  revision: 0,
  providers: ['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com'],
  copyRecipients: ['c@example.com', 'd@example.com'],
  settings: { customerCopies: true, copyReminders: false, providerAlerts: true, reminderDay: true, reminder30: true },
  previews: Object.fromEntries(kinds.map(kind => [kind, 'https://www.bookwithregent.com' + previewPath + kind])),
};
const newToken = (at = Date.now()) => at + '.' + crypto.randomBytes(32).toString('hex');
const admin = { cookie: 'fixture=admin' };

test('Studio email settings and previews', async t => {
  const app = express();
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const db = new Database(':memory:');
  t.after(() => { server.close(); db.close(); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  process.env.STUDIO_SYNC_PUBLIC_KEY = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  process.env.STUDIO_BOOKING_ORIGIN = origin + '/relay';
  const studio = require('../studio-bookings');
  studio.mountStudioBookings(app, { db, requireAuth: (req, res, next) => {
    if (req.get('cookie') !== admin.cookie) return res.sendStatus(401);
    next();
  } });

  let token, rejectCredential, upstreamError, wrongType;
  let pushesEnabled = false;
  let pushes = 0;
  const calls = [];
  const previews = [];
  const get = path => fetch(origin + path, { headers: admin });
  const put = (body, headers = {}) => fetch(origin + adminPath, {
    method: 'PUT', headers: { ...admin, origin, 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
  const push = async (value, tamper = false) => {
    const ts = String(Date.now());
    const body = JSON.stringify({
      v: 1, generatedAt: new Date().toISOString(), emailAdminToken: value,
      bookings: [{ uid: 'demo123', startTime: '2027-01-01T10:00:00.000Z' }]
    });
    const signature = crypto.sign(null, Buffer.from(ts + '.' + body), privateKey).toString('base64');
    return fetch(origin + '/api/studio/bookings/sync', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-regent-timestamp': ts, 'x-regent-signature': signature },
      body: tamper ? body + ' ' : body
    });
  };

  app.post('/relay/api/regent/resync', async (req, res) => {
    pushes++;
    if (pushesEnabled) {
      token = newToken();
      await push(token);
    }
    res.sendStatus(202);
  });
  app.all('/relay/api/regent/email-settings', express.json(), (req, res) => {
    calls.push({ method: req.method, body: req.body, auth: req.get('authorization'), cookie: req.get('cookie') });
    if (rejectCredential || req.get('authorization') !== 'Bearer ' + token) {
      rejectCredential = false;
      return res.status(401).json({ error: token });
    }
    if (upstreamError) return res.status(502).json({ error: token });
    if (req.method === 'PUT') {
      if (req.body.revision !== prefs.revision) return res.status(409).json({ error: token });
      prefs.settings = req.body.settings;
      prefs.revision++;
    }
    res.set('X-Secret', token).json({ ...prefs, emailAdminToken: token });
  });
  app.get('/relay/studio/emails/*', (req, res) => {
    previews.push({ url: req.originalUrl, auth: req.get('authorization'), cookie: req.get('cookie') });
    if (wrongType) return res.type('application/json').send('{}');
    if (req.path.endsWith('.gif')) return res.type('image/gif').send(Buffer.from('GIF89a'));
    res.type('html').send('<h1>Sample email</h1>');
  });

  await t.test('both admin methods require sign-in, even before a resync', async () => {
    for (const method of ['GET', 'PUT']) {
      const r = await fetch(origin + adminPath, { method });
      assert.equal(r.status, 401);
      assert.equal(r.headers.get('cache-control'), 'no-store');
    }
    assert.equal(pushes, 0);
  });

  await t.test('rejects tampered snapshots, fails closed if resync is unavailable', async () => {
    const fake = newToken();
    assert.equal((await push(fake, true)).status, 401);
    const r = await get(adminPath);
    assert.equal(r.status, 503);
    assert.equal(calls.length, 0);
    assert.ok(!(await r.text()).includes(fake));
  });

  await t.test('cold start shares one resync and never exposes a token in data or headers', async () => {
    const before = pushes;
    pushesEnabled = true;
    const [a, b] = await Promise.all([get(adminPath), get(adminPath)]);
    assert.equal(pushes, before + 1);
    for (const r of [a, b]) {
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('cache-control'), 'no-store');
      assert.equal(r.headers.get('x-secret'), null);
      assert.deepEqual(await r.json(), prefs);
    }
    assert.ok(calls.every(c => c.auth === 'Bearer ' + token && !c.cookie));
    assert.ok(!(await (await get(demoPath)).text()).includes(token));
    assert.ok(!db.prepare('SELECT data FROM studio_bookings').get().data.includes(token));
  });

  const payload = { revision: 0, settings: { ...prefs.settings, customerCopies: false } };
  await t.test('blocks cross-origin, non-JSON, malformed and invalid writes before relay', async () => {
    const count = calls.length;
    assert.equal((await put(payload, { origin: 'https://other.example.com' })).status, 403);
    assert.equal((await put(payload, { origin: '' })).status, 403);
    assert.equal((await put(payload, { 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal((await put(payload, { 'content-type': 'text/plain' })).status, 415);
    assert.equal((await put('bad json')).status, 400);
    assert.equal((await put({ ...payload, providers: ['unlisted@example.com'] })).status, 400);
    assert.equal((await put({ revision: 1, settings: {} })).status, 400);
    assert.equal((await put({ ...payload, settings: { ...payload.settings, copyReminders: 'true' } })).status, 400);
    assert.equal(calls.length, count);
  });

  await t.test('persists exactly the validated snapshot and safely surfaces conflicts', async () => {
    const ok = await put(payload);
    assert.equal(ok.status, 200);
    assert.deepEqual(calls.at(-1).body, payload);
    assert.equal((await ok.json()).revision, 1);
    assert.equal((await (await get(adminPath)).json()).settings.customerCopies, false);
    const stale = await put(payload);
    assert.equal(stale.status, 409);
    assert.ok(!(await stale.text()).includes(token));
  });

  await t.test('refreshes expired tokens and retries one credential refusal', async () => {
    const before = pushes;
    const expired = newToken(Date.now() - 3700000);
    assert.equal((await push(expired)).status, 200);
    assert.equal((await get(adminPath)).status, 200);
    assert.equal(pushes, before + 1);
    assert.ok(!calls.some(c => c.auth === 'Bearer ' + expired));
    rejectCredential = true;
    assert.equal((await get(adminPath)).status, 200);
    assert.equal(pushes, before + 2);
  });

  await t.test('does not retry or expose an uncertain write', async () => {
    const count = calls.length;
    upstreamError = true;
    const r = await put({ ...payload, revision: 1 });
    assert.equal(r.status, 503);
    assert.equal(calls.length, count + 1);
    assert.ok(!(await r.text()).includes(token));
    upstreamError = false;
  });

  await t.test('serves exactly five sample emails and MEET without forwarding headers or queries', async () => {
    for (const kind of [...kinds, 'MEET']) {
      const r = await get(previewPath + kind + '?ignored=yes');
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
      assert.match(r.headers.get('content-type'), /^text\/html/);
      assert.match(r.headers.get('content-security-policy'), /script-src 'none'/);
      assert.match(r.headers.get('x-robots-tag'), /noindex/);
      assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(r.headers.get('cache-control'), 'no-store');
      assert.equal(await r.text(), '<h1>Sample email</h1>');
      assert.equal(previews.at(-1).url, '/relay' + previewPath + kind);
    }
    for (const kind of ['OTHER', 'meet', 'MEET%2FTEST']) assert.equal((await get(previewPath + kind)).status, 404);
    assert.equal(previews.length, 6);
    assert.ok(previews.every(p => !p.cookie && !p.auth));
  });

  await t.test('serves the versioned GIF as binary and refuses wrong content types', async () => {
    const gif = await get(graphicPath);
    assert.equal(gif.status, 200);
    assert.equal(gif.headers.get('content-type'), 'image/gif');
    assert.match(gif.headers.get('cache-control'), /max-age=3600/);
    assert.equal(Buffer.from(await gif.arrayBuffer()).toString(), 'GIF89a');
    assert.equal(previews.at(-1).url, '/relay' + graphicPath);
    const legacy = '/studio/emails/studio-build-v1.gif';
    assert.equal((await get(legacy)).status, 200);
    assert.equal(previews.at(-1).url, '/relay' + legacy);
    assert.equal((await get('/studio/emails/studio-build-v3.gif')).status, 404);
    wrongType = true;
    assert.equal((await get(graphicPath)).status, 502);
    assert.equal((await get(previewPath + kinds[0])).status, 502);
  });
});
