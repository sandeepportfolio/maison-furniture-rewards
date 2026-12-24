// Regent Studio demo calls — the website side of the booking engine.
//
// The booking engine is Cal.com (cal.com/regentstudio/demo, Cal.com's free
// hosted plan). Availability, the Google Calendar connection and the Google
// Meet links live there. Cal.com sends every booking, reschedule and
// cancellation to the "regent-studio-relay" Cloud Run service (source and
// runbook: the sibling folder regent-studio-booking/relay/), which handles
// email delivery and pushes the full list here.
//
// The relay signs the snapshot with Ed25519. We verify it with the PUBLIC
// key below. Its temporary email-settings credential stays in server memory
// and is never part of a booking. db/ is wiped on every Render deploy, so on
// boot (and every 15 minutes, and when the admin opens the list) we ask the
// relay to push again. That request carries nothing and needs no secret.
const crypto = require('crypto');
const express = require('express');

// Public half of the relay's signing key (secret regent-booking-sync-private-key
// in Secret Manager, project regent-ai-504623). Safe to commit.
const SYNC_PUBLIC_KEY_B64 = process.env.STUDIO_SYNC_PUBLIC_KEY || 'MCowBQYDK2VwAyEA+Z533sKHBg9yMNZpq9gbTnrd9A4L7JjtEBFp8OfLK2c=';
const BOOKING_ORIGIN = (process.env.STUDIO_BOOKING_ORIGIN || 'https://regent-studio-relay-748395929960.us-central1.run.app').replace(/\/+$/, '');
const BOOKING_LINK = process.env.STUDIO_BOOKING_LINK || 'regentstudio/demo';
const CALCOM_APP_URL = 'https://app.cal.com';
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
const RESYNC_INTERVAL_MS = 15 * 60 * 1000;
const RESYNC_MIN_GAP_MS = 30 * 1000;
const EMAIL_SWITCHES = ['customerCopies', 'copyReminders', 'providerAlerts', 'reminderDay', 'reminder30'];
const EMAIL_PREVIEWS = ['BOOKING_CREATED', 'BOOKING_RESCHEDULED', 'BOOKING_CANCELLED', 'REMINDER_DAY', 'REMINDER_30'];
const EMAIL_GRAPHICS = ['/studio/emails/studio-build-v1.gif', '/studio/emails/studio-build-v2.gif'];
const emailTokens = new WeakMap();

let publicKey = null;
function getPublicKey() {
  if (!publicKey) {
    publicKey = crypto.createPublicKey({ key: Buffer.from(SYNC_PUBLIC_KEY_B64, 'base64'), format: 'der', type: 'spki' });
  }
  return publicKey;
}

function ensureTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS studio_bookings (
      uid TEXT PRIMARY KEY,
      start_time TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'accepted',
      data TEXT NOT NULL,
      synced_at TEXT DEFAULT (datetime('now'))
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS studio_sync_meta (
      key TEXT PRIMARY KEY,
      value TEXT
    )
  `);
}

function getMeta(db, key) {
  const row = db.prepare('SELECT value FROM studio_sync_meta WHERE key = ?').get(key);
  return row ? row.value : null;
}

function setMeta(db, key, value) {
  db.prepare('INSERT INTO studio_sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value == null ? null : String(value));
}

/** Verifies `${timestamp}.${body}` against the engine's Ed25519 public key. */
function verifySnapshot(timestamp, signatureB64, rawBody) {
  if (!/^\d{13}$/.test(timestamp || '')) return { ok: false, reason: 'bad timestamp' };
  if (Math.abs(Date.now() - Number(timestamp)) > MAX_CLOCK_SKEW_MS) return { ok: false, reason: 'stale timestamp' };
  if (!signatureB64 || !/^[A-Za-z0-9+/=]{80,100}$/.test(signatureB64)) return { ok: false, reason: 'bad signature format' };
  let valid = false;
  try {
    valid = crypto.verify(null, Buffer.concat([Buffer.from(timestamp + '.'), rawBody]), getPublicKey(), Buffer.from(signatureB64, 'base64'));
  } catch (e) {
    return { ok: false, reason: 'verify error' };
  }
  return valid ? { ok: true } : { ok: false, reason: 'signature mismatch' };
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/** Applies a verified snapshot. Returns { applied, count } or throws on bad shape. */
function applySnapshot(db, snapshot) {
  if (!snapshot || snapshot.v !== 1 || !Array.isArray(snapshot.bookings)) throw new Error('unexpected snapshot shape');
  if (typeof snapshot.generatedAt !== 'string' || !ISO_RE.test(snapshot.generatedAt)) throw new Error('bad generatedAt');
  if (snapshot.bookings.length > 1000) throw new Error('too many bookings');

  // Pushes can arrive out of order; never let an older snapshot replace a newer one.
  const last = getMeta(db, 'last_generated_at');
  if (last && snapshot.generatedAt < last) return { applied: false, count: 0 };

  const rows = snapshot.bookings.filter((b) =>
    b && typeof b.uid === 'string' && b.uid.length > 0 && b.uid.length <= 200 &&
    typeof b.startTime === 'string' && ISO_RE.test(b.startTime));

  const insert = db.prepare('INSERT INTO studio_bookings (uid, start_time, status, data) VALUES (?, ?, ?, ?)');
  db.transaction(() => {
    db.prepare('DELETE FROM studio_bookings').run();
    for (const b of rows) insert.run(b.uid, b.startTime, String(b.status || 'accepted').toLowerCase(), JSON.stringify(b));
    setMeta(db, 'last_generated_at', snapshot.generatedAt);
    setMeta(db, 'last_synced_at', new Date().toISOString());
    setMeta(db, 'last_reason', typeof snapshot.reason === 'string' ? snapshot.reason.slice(0, 80) : '');
  })();
  // Only after verification, ordering checks and a successful commit.
  if (typeof snapshot.emailAdminToken === 'string' && /^\d{13}\.[a-f0-9]{64}$/.test(snapshot.emailAdminToken)) {
    emailTokens.set(db, snapshot.emailAdminToken);
  }
  return { applied: true, count: rows.length };
}

let lastResyncRequest = 0;
let resyncInFlight = null;
/** Asks the relay to push a fresh snapshot. Fire-and-forget; never throws. */
function requestResync(reason, { force = false } = {}) {
  const now = Date.now();
  if (resyncInFlight) return false;
  if (!force && now - lastResyncRequest < RESYNC_MIN_GAP_MS) return false;
  lastResyncRequest = now;
  resyncInFlight = fetch(BOOKING_ORIGIN + '/api/regent/resync', { method: 'POST', signal: AbortSignal.timeout(60000), redirect: 'error' })
    .then((r) => { if (!r.ok) console.warn(`Studio bookings resync (${reason}) answered ${r.status}`); })
    .catch((e) => console.warn(`Studio bookings resync (${reason}) failed: ${e.message}`))
    .finally(() => { resyncInFlight = null; });
  return true;
}

async function getEmailToken(db) {
  const token = emailTokens.get(db);
  if (token && Date.now() - Number(token.slice(0, 13)) < 59 * 60000) return token;
  emailTokens.delete(db);
  // The list and the settings load in parallel. Share a cold-start resync.
  requestResync('email settings', { force: true });
  let timer;
  try {
    await Promise.race([resyncInFlight, new Promise(resolve => { timer = setTimeout(resolve, 12000); })]);
  } finally { clearTimeout(timer); }
  const fresh = emailTokens.get(db);
  if (!fresh || Date.now() - Number(fresh.slice(0, 13)) >= 60 * 60000) throw new Error('Email settings unavailable');
  return fresh;
}

function validEmailSettings(data) {
  return Number.isSafeInteger(data?.revision) && data.revision >= 0 &&
    data.settings && Object.keys(data.settings).length === EMAIL_SWITCHES.length &&
    EMAIL_SWITCHES.every(key => typeof data.settings[key] === 'boolean');
}

function validateEmailUpdate(req, res, next) {
  const host = req.get('host');
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const origin = req.get('origin');
  const site = req.get('sec-fetch-site');
  if (!host || (site && site !== 'same-origin') ||
      (origin !== 'https://' + host && !(local && origin === 'http://' + host))) {
    return res.status(403).json({ error: 'Same-origin request required' });
  }
  if (!req.is('application/json')) return res.status(415).json({ error: 'JSON required' });
  express.json({ limit: '2kb' })(req, res, err => {
    if (err || !validEmailSettings(req.body) || Object.keys(req.body).length !== 2) {
      return res.status(400).json({ error: 'Invalid email settings' });
    }
    next();
  });
}

async function proxyEmailSettings(db, req, res) {
  try {
    const write = req.method === 'PUT';
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await getEmailToken(db);
      const upstream = await fetch(BOOKING_ORIGIN + '/api/regent/email-settings', {
        method: write ? 'PUT' : 'GET',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: write ? JSON.stringify(req.body) : undefined,
        signal: AbortSignal.timeout(6500), redirect: 'error'
      });
      if (!upstream.ok) {
        await upstream.body?.cancel();
        if (upstream.status === 409) return res.status(409).json({ error: 'Settings changed' });
        if (upstream.status === 401 || upstream.status === 403) {
          // A refused credential is safe to retry. Never repeat an uncertain write.
          if (emailTokens.get(db) === token) emailTokens.delete(db);
          continue;
        }
        break;
      }
      // Only return known UI fields. Never forward upstream errors or raw headers.
      const data = await upstream.json();
      const { revision, settings, providers, copyRecipients, previews } = data;
      if (!validEmailSettings(data) || ![providers, copyRecipients].every(list =>
        Array.isArray(list) && list.every(v => typeof v === 'string' && !v.includes(token) && /^[^\s@]+@[^\s@]+$/.test(v)))) break;
      const links = {};
      for (const kind of EMAIL_PREVIEWS) {
        const path = '/studio/emails/preview/' + kind;
        if (previews?.[kind] === path || previews?.[kind] === 'https://www.bookwithregent.com' + path) {
          links[kind] = previews[kind];
        }
      }
      return res.json({ revision, settings, providers, copyRecipients, previews: links });
    }
  } catch { /* No upstream error details in logs or in responses. */ }
  res.status(503).json({ error: 'Studio email settings unavailable' });
}

async function proxyEmailPreview(req, res) {
  res.set({
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src 'self' https://www.bookwithregent.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
  });
  const kind = req.params.kind;
  const graphic = !kind;
  if (!graphic && kind !== 'MEET' && !EMAIL_PREVIEWS.includes(kind)) return res.sendStatus(404);
  const path = graphic ? req.route.path : '/studio/emails/preview/' + kind;
  const type = graphic ? 'image/gif' : 'text/html';
  try {
    const upstream = await fetch(BOOKING_ORIGIN + path, { signal: AbortSignal.timeout(12000), redirect: 'error' });
    if (upstream.status !== 200 || upstream.headers.get('content-type')?.split(';')[0] !== type) {
      await upstream.body?.cancel();
      return res.sendStatus(502);
    }
    const bytes = Buffer.from(await upstream.arrayBuffer());
    if (graphic) res.set('Cache-Control', 'public, max-age=3600');
    res.set('Content-Type', graphic ? type : type + '; charset=utf-8').send(bytes);
  } catch { res.sendStatus(502); }
}

/**
 * Mount BEFORE app.use(express.json()): the sync route needs the raw body to
 * check the signature, and a route that answers first keeps the global JSON
 * parser from consuming it.
 */
function mountStudioBookings(app, { db, requireAuth }) {
  ensureTables(db);

  app.get('/studio/emails/preview/:kind', proxyEmailPreview);
  for (const graphic of EMAIL_GRAPHICS) app.get(graphic, proxyEmailPreview);
  const settings = (req, res) => proxyEmailSettings(db, req, res);
  app.route('/api/admin/studio-emails')
    .all((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }, requireAuth)
    .get(settings)
    .put(validateEmailUpdate, settings);

  app.post('/api/studio/bookings/sync', express.raw({ type: '*/*', limit: '4mb' }), (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const check = verifySnapshot(req.get('x-regent-timestamp'), req.get('x-regent-signature'), raw);
    if (!check.ok) {
      console.warn('Studio bookings sync rejected:', check.reason);
      return res.status(401).json({ error: 'Invalid signature' });
    }
    let snapshot;
    try {
      snapshot = JSON.parse(raw.toString('utf8'));
    } catch (e) {
      return res.status(400).json({ error: 'Invalid JSON' });
    }
    try {
      const result = applySnapshot(db, snapshot);
      return res.json({ ok: true, ...result });
    } catch (e) {
      console.warn('Studio bookings sync not applied:', e.message);
      return res.status(422).json({ error: e.message });
    }
  });

  app.get('/api/admin/studio-demos', requireAuth, (req, res) => {
    const rows = db.prepare('SELECT data FROM studio_bookings ORDER BY start_time DESC').all();
    const bookings = [];
    for (const row of rows) {
      try { bookings.push(JSON.parse(row.data)); } catch (e) { /* skip a corrupt row */ }
    }
    // Ask for a fresh copy so a reload a few seconds later shows anything new.
    const resyncRequested = requestResync('admin');
    res.set('Cache-Control', 'no-store').json({
      bookings,
      lastSyncedAt: getMeta(db, 'last_synced_at'),
      lastGeneratedAt: getMeta(db, 'last_generated_at'),
      resyncRequested,
      engineUrl: CALCOM_APP_URL,
      bookingPageUrl: 'https://regentstudio.dev/book',
      calLink: 'https://cal.com/' + BOOKING_LINK,
    });
  });
}

/** Call from app.listen: rebuild the copy that the last deploy wiped. */
function startStudioBookingsSync({ isProductionHost }) {
  if (!isProductionHost && process.env.STUDIO_BOOKINGS_SYNC !== 'true') {
    console.log('Studio bookings sync skipped (not a production host) — set STUDIO_BOOKINGS_SYNC=true to run it.');
    return;
  }
  setTimeout(() => requestResync('startup', { force: true }), 10_000).unref();
  setInterval(() => requestResync('interval', { force: true }), RESYNC_INTERVAL_MS).unref();
}

module.exports = {
  mountStudioBookings,
  startStudioBookingsSync,
  verifySnapshot,
  applySnapshot,
  ensureTables,
  BOOKING_ORIGIN,
  BOOKING_LINK,
};
