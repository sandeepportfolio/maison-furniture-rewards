// Regent Studio demo calls — the website side of the booking engine.
//
// The booking engine is Cal.com (cal.com/regentstudio/demo, Cal.com's free
// hosted plan). Availability, the Google Calendar connection and the Google
// Meet links live there. Cal.com sends every booking, reschedule and
// cancellation to the "regent-studio-relay" Cloud Run service (source and
// runbook: the sibling folder regent-studio-booking/relay/), which emails the
// team and pushes the full list here.
//
// This module gives the admin dashboard a copy of those bookings. It holds no
// secret: the relay pushes a full snapshot signed with Ed25519, and we check
// it against the PUBLIC key below. db/ is wiped on every Render deploy, so on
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
  return { applied: true, count: rows.length };
}

let lastResyncRequest = 0;
/** Asks the relay to push a fresh snapshot. Fire-and-forget; never throws. */
function requestResync(reason, { force = false } = {}) {
  const now = Date.now();
  if (!force && now - lastResyncRequest < RESYNC_MIN_GAP_MS) return false;
  lastResyncRequest = now;
  fetch(BOOKING_ORIGIN + '/api/regent/resync', { method: 'POST', signal: AbortSignal.timeout(60000) })
    .then((r) => { if (!r.ok) console.warn(`Studio bookings resync (${reason}) answered ${r.status}`); })
    .catch((e) => console.warn(`Studio bookings resync (${reason}) failed: ${e.message}`));
  return true;
}

/**
 * Mount BEFORE app.use(express.json()): the sync route needs the raw body to
 * check the signature, and a route that answers first keeps the global JSON
 * parser from consuming it.
 */
function mountStudioBookings(app, { db, requireAuth }) {
  ensureTables(db);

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
      bookingPageUrl: '/studio/book',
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
