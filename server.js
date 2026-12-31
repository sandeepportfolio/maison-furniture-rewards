const express = require('express');
const multer = require('multer');
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const Database = require('better-sqlite3');
const { isDirectRegentBookingCandidate, DEFAULT_ALLOWED_DOMAINS } = require('./guesty-damage-protection-gate');

// ── Load .env locally (Render sets these in the dashboard) ──
// Minimal loader so we don't add a dependency. Existing env vars win, so
// Render's dashboard values always take precedence over any committed file.
(function loadDotEnv() {
  try {
    const envPath = path.join(__dirname, '.env');
    if (!fs.existsSync(envPath)) return;
    for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) {
        process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    }
  } catch (_) { /* ignore */ }
})();

const jwt = require('jsonwebtoken');
const guesty = require('./guesty');
const tokenHandoff = require('./guesty-token-handoff');
const truvi = require('./guesty-truvi-provider');

const app = express();
const PORT = process.env.PORT || 3456;
// Ensure directories
// 'private/' is NOT under the /uploads static mount below — resumes contain PII
// and must only ever be reachable through an authenticated admin route.
['db', 'uploads', 'uploads/maintenance', 'private', 'private/resumes'].forEach(d => { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); });

// Database
const DB_PATH = process.env.TRUVI_DB_PATH || './db/reviews.db';
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT DEFAULT '',
    email TEXT NOT NULL,
    platform TEXT DEFAULT 'google',
    proof_filename TEXT,
    status TEXT DEFAULT 'pending' CHECK(status IN ('pending','approved','sent','rejected')),
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')),
    processed_at TEXT
  )
`);

// Booking requests captured from the Guesty-powered booking flow.
db.exec(`
  CREATE TABLE IF NOT EXISTS booking_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    listing_id TEXT NOT NULL,
    listing_name TEXT DEFAULT '',
    guest_name TEXT DEFAULT '',
    guest_email TEXT NOT NULL,
    guest_phone TEXT DEFAULT '',
    check_in TEXT NOT NULL,
    check_out TEXT NOT NULL,
    guests INTEGER DEFAULT 1,
    nights INTEGER DEFAULT 0,
    total REAL,
    currency TEXT DEFAULT 'USD',
    quote_id TEXT,
    guesty_reservation_id TEXT,
    status TEXT DEFAULT 'requested' CHECK(status IN ('requested','confirmed','failed','cancelled')),
    message TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  )
`);

// Messages / contact form submissions.
db.exec(`
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT DEFAULT '',
    email TEXT NOT NULL,
    phone TEXT DEFAULT '',
    property TEXT DEFAULT '',
    message TEXT NOT NULL,
    status TEXT DEFAULT 'unread' CHECK(status IN ('unread','read','replied','archived')),
    reply TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')),
    replied_at TEXT
  )
`);

// Migration: add subject column if not already present.
try { db.exec("ALTER TABLE messages ADD COLUMN subject TEXT DEFAULT ''"); } catch (e) { /* column already exists */ }

// Property management inquiries.
db.exec(`
  CREATE TABLE IF NOT EXISTS pm_inquiries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT DEFAULT '',
    email TEXT NOT NULL,
    phone TEXT DEFAULT '',
    property_address TEXT DEFAULT '',
    bedrooms TEXT DEFAULT '',
    message TEXT DEFAULT '',
    status TEXT DEFAULT 'new' CHECK(status IN ('new','contacted','archived')),
    created_at TEXT DEFAULT (datetime('now'))
  )
`);

// ── Truvi plan (staged: full $1M host damage protection, direct-bookings only) ──
// Program: Truvi "Screening + Protection $0–$1M" preset — verified list price
// $31.95/booking on truvi.com/platform/pricing (2026-07). Covers from dollar one
// to $1,000,000 with no self-covered gap. Overridable via env for future re-pricing.
const TRUVI_PLAN_AMOUNT = (() => {
  const parsed = Number(process.env.TRUVI_PLAN_AMOUNT || '31.95');
  return Number.isFinite(parsed) ? parsed : 31.95;
})();
const TRUVI_PLAN_NAME = process.env.TRUVI_PLAN_NAME || 'Truvi Host Damage Protection ($1M)';
const TRUVI_PLAN_COVERAGE_LIMIT = (() => {
  const parsed = Number(process.env.TRUVI_PLAN_COVERAGE_LIMIT || '1000000');
  return Number.isFinite(parsed) ? parsed : 1000000;
})();
const TRUVI_PLAN_PROGRAM = process.env.TRUVI_PLAN_PROGRAM || 'screening_protection_0_1m';
const TRUVI_ALLOWED_DOMAINS = ((process.env.TRUVI_ALLOWED_BOOKING_DOMAINS || DEFAULT_ALLOWED_DOMAINS.join(','))
  .split(',')
  .map((d) => d.trim())
  .filter(Boolean));

const TRUVI_BOOKING_MIGRATIONS = [
  "ALTER TABLE booking_requests ADD COLUMN direct_booking INTEGER DEFAULT 0",
  "ALTER TABLE booking_requests ADD COLUMN protection_plan_amount REAL",
  "ALTER TABLE booking_requests ADD COLUMN protection_plan_name TEXT",
  "ALTER TABLE booking_requests ADD COLUMN protection_source TEXT",
  "ALTER TABLE booking_requests ADD COLUMN protection_domain TEXT",
  "ALTER TABLE booking_requests ADD COLUMN protection_reason TEXT",
  "ALTER TABLE booking_requests ADD COLUMN truvi_provider_policy_id TEXT",
  "ALTER TABLE booking_requests ADD COLUMN truvi_provider_status TEXT",
  "ALTER TABLE booking_requests ADD COLUMN truvi_provider_error TEXT",
  "ALTER TABLE booking_requests ADD COLUMN truvi_last_action TEXT",
  "ALTER TABLE booking_requests ADD COLUMN truvi_last_action_at TEXT",
  "ALTER TABLE booking_requests ADD COLUMN truvi_reconciled_at TEXT",
];
for (const migration of TRUVI_BOOKING_MIGRATIONS) {
  try { db.exec(migration); } catch (e) { /* already exists */ }
}

// ── Truvi lifecycle infrastructure ──
const TRUVI_WORKER_BATCH_SIZE = Number(process.env.TRUVI_WORKER_BATCH_SIZE || 10);
const TRUVI_WORKER_INTERVAL_MS = Number(process.env.TRUVI_WORKER_INTERVAL_MS || 8000);
const TRUVI_REQUIRE_CANONICAL_MARKER = String(process.env.TRUVI_REQUIRE_CANONICAL_MARKER || 'true') !== 'false';

db.exec(`
  CREATE TABLE IF NOT EXISTS truvi_action_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_request_id INTEGER NOT NULL,
    action TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 5,
    next_attempt_at TEXT NOT NULL DEFAULT (datetime('now')),
    payload_json TEXT NOT NULL DEFAULT '{}',
    last_error TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS truvi_webhook_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_request_id INTEGER,
    event_id TEXT UNIQUE,
    event_type TEXT,
    payload_json TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS truvi_audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_request_id INTEGER NOT NULL,
    action TEXT NOT NULL,
    status TEXT NOT NULL,
    details TEXT,
    payload_json TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  )
`);

// ── Admin sessions ──
db.exec(`
  CREATE TABLE IF NOT EXISTS admin_sessions (
    token TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL
  )
`);

// ── Reviews ──
db.exec(`
  CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guest_name TEXT NOT NULL,
    guest_email TEXT DEFAULT '',
    property_slug TEXT DEFAULT '',
    rating INTEGER DEFAULT 5 CHECK(rating BETWEEN 1 AND 5),
    review_text TEXT DEFAULT '',
    photo_path TEXT DEFAULT '',
    gift_card_sent INTEGER DEFAULT 0,
    gift_card_amount REAL DEFAULT 0,
    gift_card_type TEXT DEFAULT '',
    gift_card_date TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  )
`);

// ── Price overrides ──
db.exec(`
  CREATE TABLE IF NOT EXISTS price_overrides (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    property_slug TEXT NOT NULL,
    override_price REAL NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    label TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  )
`);

// ── Property display overrides ──
db.exec(`
  CREATE TABLE IF NOT EXISTS property_overrides (
    property_slug TEXT PRIMARY KEY,
    display_name TEXT DEFAULT '',
    description TEXT DEFAULT '',
    tagline TEXT DEFAULT '',
    featured_amenities TEXT DEFAULT '',
    category_badge TEXT DEFAULT '',
    sort_order INTEGER DEFAULT 0,
    visible INTEGER DEFAULT 1,
    updated_at TEXT DEFAULT (datetime('now'))
  )
`);

// ── Site settings (key-value) ──
db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT DEFAULT ''
  )
`);

// ── Availability response cache (survives restarts) ─────────────────
// Persists the last successful /api/availability/now response so we never
// show "temporarily unavailable" after a cold start or prolonged rate limit.
db.exec(`
  CREATE TABLE IF NOT EXISTS availability_cache (
    key TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT DEFAULT (datetime('now'))
  )
`);

// Seed default settings if empty
const seedSettings = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
seedSettings.run('contact_email', '');
seedSettings.run('contact_phone', '');
seedSettings.run('maintenance_mode', 'false');
seedSettings.run('announcement_banner', '');
seedSettings.run('hero_headline', '');
seedSettings.run('hero_subheadline', '');
seedSettings.run('footer_text', '');
seedSettings.run('social_instagram', '');
seedSettings.run('social_facebook', '');
seedSettings.run('social_tiktok', '');
seedSettings.run('booking_cta_text', '');
seedSettings.run('min_nights_override', '');
seedSettings.run('checkout_message', '');


// -- Maintenance request tables --
db.exec(`
  CREATE TABLE IF NOT EXISTS maintenance_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guest_name TEXT NOT NULL,
    guest_email TEXT,
    guest_phone TEXT,
    property_name TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    urgency TEXT DEFAULT 'medium',
    status TEXT DEFAULT 'new',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS maintenance_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER NOT NULL,
    filename TEXT NOT NULL,
    original_name TEXT,
    uploaded_by TEXT DEFAULT 'guest',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS maintenance_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER NOT NULL,
    sender TEXT DEFAULT 'guest',
    message TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// -- Career application table --
db.exec(`
  CREATE TABLE IF NOT EXISTS career_applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT,
    position TEXT DEFAULT 'Property Operations & Automation Manager',
    portfolio_url TEXT,
    intro TEXT NOT NULL,
    resume_filename TEXT,
    resume_original_name TEXT,
    status TEXT DEFAULT 'new',
    notes TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// Multer
const storage = multer.diskStorage({
  destination: './uploads/',
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `proof-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['.jpg','.jpeg','.png','.gif','.webp','.heic'].includes(
      path.extname(file.originalname).toLowerCase()
    );
    cb(null, ok);
  }
});


// Maintenance photo storage
const maintenanceStorage = multer.diskStorage({
  destination: './uploads/maintenance/',
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `maint-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
  }
});
const maintenanceUpload = multer({
  storage: maintenanceStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['.jpg','.jpeg','.png','.gif','.webp'].includes(
      path.extname(file.originalname).toLowerCase()
    );
    cb(null, ok);
  }
});

// Resumes go to ./private/resumes/ (NOT ./uploads/) — that tree is never
// mounted as a static route, so a file only ever leaves the server through
// the authenticated GET /api/admin/careers/resume/:filename route below.
const resumeStorage = multer.diskStorage({
  destination: './private/resumes/',
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `resume-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
  }
});
const resumeUpload = multer({
  storage: resumeStorage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['.pdf','.doc','.docx'].includes(
      path.extname(file.originalname).toLowerCase()
    );
    cb(null, ok);
  }
});

// Regent Studio's pages moved to regentstudio.dev. Before anything that would still serve them.
require('./studio-moved').mountStudioMoved(app);
// Regent Studio demo calls (see studio-bookings.js). Mounted before the JSON
// parser because the sync route checks a signature over the raw request body.
const studioBookings = require('./studio-bookings');
studioBookings.mountStudioBookings(app, { db, requireAuth });
// Public Studio adapter is scoped and parsed before global middleware; private sync stays unchanged.
require('./studio-demo').mountStudioDemo(app, { db });
// Public component library at /studio/assets (see docs/studio-assets.md). It only
// reads files, so a fault in it is logged and never stops the booking site.
let studioAssets = null;
try {
  studioAssets = require('./studio-assets').mountStudioAssets(app);
} catch (error) {
  console.error('[studio-assets] not mounted:', error);
}

app.use(express.json());
// Files under /assets carry a content hash in their URL (site-pages.js), so they
// can be cached for a year. Must come before the general static folder.
app.use('/assets', express.static(path.join(__dirname, 'public', 'assets'), { maxAge: '365d', immutable: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Property page route is defined below (before app.listen) using property.html template

// ── Admin Authentication ──
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'saibaba9';
const SESSION_DURATION_HOURS = 24;

function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

function createAdminSession(username) {
  const token = generateToken();
  const expires = new Date(Date.now() + SESSION_DURATION_HOURS * 3600000).toISOString();
  // Clean expired sessions
  db.prepare("DELETE FROM admin_sessions WHERE expires_at < datetime('now')").run();
  db.prepare('INSERT INTO admin_sessions (token, username, expires_at) VALUES (?, ?, ?)').run(token, username, expires);
  return token;
}

function validateAdminSession(token) {
  if (!token) return null;
  const session = db.prepare("SELECT * FROM admin_sessions WHERE token = ? AND expires_at > datetime('now')").get(token);
  return session || null;
}

function destroyAdminSession(token) {
  if (token) db.prepare('DELETE FROM admin_sessions WHERE token = ?').run(token);
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  cookieHeader.split(';').forEach(c => {
    const [k, ...v] = c.trim().split('=');
    if (k) cookies[k.trim()] = decodeURIComponent(v.join('='));
  });
  return cookies;
}

function requireAuth(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies.admin_session;
  const session = validateAdminSession(token);
  if (!session) {
    return res.status(401).json({ error: 'Unauthorized', login: '/admin' });
  }
  req.adminUser = session.username;
  next();
}

// Serve admin page
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// The homepage, /availability, the legal pages, /management, /careers and /reward are rendered
// by site-pages.js, mounted further down once PROPERTY_DATA exists.

// ── SEO: robots.txt + sitemap.xml ──
// The apex domain 301s to www, so every canonical/sitemap URL uses the www
// host: pointing search engines at a redirect wastes the crawl and splits
// ranking signals between two hostnames.
const SITE_ORIGIN = 'https://www.bookwithregent.com';

app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(
    'User-agent: *\n' +
    'Allow: /\n' +
    // Nothing here is useful to a crawler and some of it is private.
    'Disallow: /admin\n' +
    'Disallow: /api/\n' +
    'Disallow: /trip\n' +
    'Disallow: /uploads/\n' +
    '\n' +
    'Sitemap: ' + SITE_ORIGIN + '/sitemap.xml\n'
  );
});

// Generated rather than a static file so it can never drift from
// PROPERTY_DATA when a listing is added, renamed or removed.
app.get('/sitemap.xml', (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const staticPages = [
    { loc: '/', priority: '1.0', changefreq: 'daily' },
    { loc: '/availability', priority: '0.9', changefreq: 'daily' },
    { loc: '/management', priority: '0.7', changefreq: 'monthly' },
    { loc: '/regent-inbox', priority: '0.6', changefreq: 'monthly' },
    { loc: '/regent-inbox/privacy', priority: '0.3', changefreq: 'yearly' },
    { loc: '/privacy-policy', priority: '0.3', changefreq: 'yearly' },
    { loc: '/terms-of-service', priority: '0.3', changefreq: 'yearly' }
  ];
  // Property URLs are listed at /property/<slug> because that is what the
  // glance pages declare as their canonical. A sitemap should only ever
  // contain canonical URLs.
  const propertyPages = Object.keys(PROPERTY_DATA).map(slug => ({
    loc: '/property/' + slug, priority: '0.8', changefreq: 'weekly'
  }));

  const urls = staticPages.concat(propertyPages).map(p =>
    '  <url>\n' +
    '    <loc>' + SITE_ORIGIN + p.loc + '</loc>\n' +
    '    <lastmod>' + today + '</lastmod>\n' +
    '    <changefreq>' + p.changefreq + '</changefreq>\n' +
    '    <priority>' + p.priority + '</priority>\n' +
    '  </url>'
  ).join('\n');

  res.type('application/xml').send(
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls + '\n' +
    '</urlset>\n'
  );
});

// ── Admin Login / Logout ──
app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body || {};
  if (username === ADMIN_USER && password === ADMIN_PASS) {
    const token = createAdminSession(username);
    res.setHeader('Set-Cookie', `admin_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DURATION_HOURS * 3600}`);
    res.json({ success: true, username });
  } else {
    res.status(401).json({ error: 'Invalid credentials' });
  }
});

app.post('/api/admin/logout', (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  destroyAdminSession(cookies.admin_session);
  res.setHeader('Set-Cookie', 'admin_session=; Path=/; HttpOnly; Max-Age=0');
  res.json({ success: true });
});

app.get('/api/admin/auth-check', (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  const session = validateAdminSession(cookies.admin_session);
  res.json({ authenticated: !!session, username: session?.username || null });
});

// Health check endpoint (also used for keep-alive pings)
app.get('/health', (req, res) => res.status(200).json({ status: 'ok', uptime: process.uptime() }));

// Which commit is actually live — Render sets RENDER_GIT_COMMIT on every
// deploy automatically (no config needed). scripts/deploy.sh polls this to
// confirm a deploy landed instead of guessing from cache headers.
app.get('/api/version', (req, res) => res.status(200).json({
  commit: process.env.RENDER_GIT_COMMIT || null,
  branch: process.env.RENDER_GIT_BRANCH || null,
  deployedAt: process.env.RENDER_DEPLOY_START_TIME || null,
}));

// ── PUBLIC ──
app.post('/api/submit', upload.single('proof'), (req, res) => {
  try {
    const { name, email, platform } = req.body;
    if (!email || !email.includes('@')) return res.status(400).json({ error: 'Valid email required' });
    if (!req.file) return res.status(400).json({ error: 'Screenshot proof required' });

    const stmt = db.prepare('INSERT INTO submissions (name, email, platform, proof_filename) VALUES (?, ?, ?, ?)');
    const r = stmt.run(name || '', email.trim().toLowerCase(), platform || 'google', req.file.filename);

    // Fire-and-forget: send email notification for new reward submission
    sendRewardSubmissionEmail({ name: name || 'Guest', email: email.trim(), platform: platform || 'google', filename: req.file.filename });

    res.json({ success: true, id: r.lastInsertRowid });
  } catch (err) {
    console.error('Submit error:', err);
    res.status(500).json({ error: 'Submission failed' });
  }
});

/**
 * Send an email notification when a guest submits a review proof.
 * Uses Web3Forms (same as contact form). Fire-and-forget.
 */
function sendRewardSubmissionEmail({ name, email, platform, filename }) {
  return new Promise((resolve) => {
    const accessKey = process.env.WEB3FORMS_ACCESS_KEY;
    if (!accessKey) {
      console.warn('WEB3FORMS_ACCESS_KEY not set – skipping reward submission email');
      return resolve({ skipped: true });
    }

    const timestamp = new Date().toLocaleString('en-US', {
      dateStyle: 'full',
      timeStyle: 'short',
      timeZone: 'America/Chicago'
    });

    const platformLabel = { google: 'Google', airbnb: 'Airbnb', vrbo: 'VRBO', other: 'Other' }[platform] || platform;

    const htmlBody = `
      <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#333;">
        <div style="background:#1a1a2e;padding:20px 24px;border-radius:8px 8px 0 0;">
          <h2 style="margin:0;color:#ffffff;font-size:20px;">New Review Submission &mdash; $5 Gift Card</h2>
        </div>
        <div style="border:1px solid #e0e0e0;border-top:none;padding:24px;border-radius:0 0 8px 8px;">
          <p style="margin:0 0 16px;color:#666;font-size:14px;">A guest submitted proof of a review and is requesting their $5 Amazon gift card.</p>
          <table style="width:100%;border-collapse:collapse;">
            <tr>
              <td style="padding:10px 0;font-weight:bold;color:#555;width:110px;vertical-align:top;border-bottom:1px solid #f0f0f0;">Guest:</td>
              <td style="padding:10px 0;border-bottom:1px solid #f0f0f0;">${name}</td>
            </tr>
            <tr>
              <td style="padding:10px 0;font-weight:bold;color:#555;vertical-align:top;border-bottom:1px solid #f0f0f0;">Email:</td>
              <td style="padding:10px 0;border-bottom:1px solid #f0f0f0;"><a href="mailto:${email}" style="color:#C76B42;">${email}</a></td>
            </tr>
            <tr>
              <td style="padding:10px 0;font-weight:bold;color:#555;vertical-align:top;border-bottom:1px solid #f0f0f0;">Platform:</td>
              <td style="padding:10px 0;border-bottom:1px solid #f0f0f0;">${platformLabel}</td>
            </tr>
            <tr>
              <td style="padding:10px 0;font-weight:bold;color:#555;vertical-align:top;border-bottom:1px solid #f0f0f0;">Submitted:</td>
              <td style="padding:10px 0;border-bottom:1px solid #f0f0f0;">${timestamp}</td>
            </tr>
          </table>
          <div style="margin-top:20px;padding:16px;background:#FFF8F0;border-radius:8px;border-left:4px solid #C76B42;">
            <p style="margin:0;font-size:13px;color:#666;">Log in to the <a href="https://www.bookwithregent.com/admin" style="color:#C76B42;font-weight:bold;">Admin Dashboard</a> to view the screenshot proof and send the gift card.</p>
          </div>
          <div style="text-align:center;padding:16px 0;color:#999;font-size:12px;">
            Regent Capital Ventures LLC
          </div>
        </div>
      </div>
    `.trim();

    const payload = JSON.stringify({
      access_key: accessKey,
      subject: `Review Reward Request from ${name}`,
      from_name: 'Regent Rewards',
      email: email,
      cc: 'jatinshekara@gmail.com, sparx.sandeep@gmail.com',
      message: htmlBody
    });

    const https = require('https');
    const options = {
      hostname: 'api.web3forms.com',
      path: '/submit',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }
    };

    const req = https.request(options, (resp) => {
      let body = '';
      resp.on('data', (chunk) => { body += chunk; });
      resp.on('end', () => {
        try {
          const result = JSON.parse(body);
          if (result.success) {
            console.log('Reward submission email sent successfully');
          } else {
            console.error('Reward email API error:', body);
          }
        } catch (e) {
          console.error('Reward email parse error:', body);
        }
        resolve({ sent: true });
      });
    });

    req.on('error', (err) => {
      console.error('Reward email request error:', err.message);
      resolve({ error: err.message });
    });

    req.write(payload);
    req.end();
  });
}

// ── GUESTY (live availability + booking) ──

// Validation helpers
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function isValidDate(s) {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
function todayUTC() { return new Date().toISOString().slice(0, 10); }

// "Today" for guests means today in DALLAS, not UTC. From 7 PM Central
// onward the UTC date has already rolled to tomorrow, which silently made
// "available tonight" mean tomorrow night and rejected same-day searches as
// "in the past" — the root of the recurring wrong-availability reports.
// en-CA formatting yields YYYY-MM-DD directly.
const CT_DATE_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' });
function todayCT() { return CT_DATE_FMT.format(new Date()); }

// Named sleepMs rather than `delay` — getTruviBackoff() already has a local
// `delay` const that would shadow it.
function sleepMs(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── Staggered fan-out over the 7 listings ─────────────────────────────
// Firing all 7 calendar requests at once is what turns a single cold-start
// request into a burst that trips Guesty's rate limit — and once the limiter
// engages, all 7 fail together. Run them in small batches with a short gap
// instead. `isCached` lets us skip the gap entirely when a listing is already
// cached, so the warm path stays fast (no added latency at all on cache hits).
const AVAILABILITY_BATCH_SIZE = 2;
const AVAILABILITY_BATCH_GAP_MS = 350;

async function staggeredMap(items, fn, { isCached } = {}) {
  const out = [];
  let pendingGap = false;

  for (let i = 0; i < items.length; i += AVAILABILITY_BATCH_SIZE) {
    const batch = items.slice(i, i + AVAILABILITY_BATCH_SIZE);
    // Only pay the delay when the previous batch actually hit the network.
    if (pendingGap) await sleepMs(AVAILABILITY_BATCH_GAP_MS);
    pendingGap = isCached ? batch.some(item => !isCached(item)) : true;
    out.push(...await Promise.allSettled(batch.map(fn)));
  }
  return out;
}

// Shared shape for "we could not reach Guesty" so both availability endpoints
// report degradation the same way.
function availabilityDegradation(errors) {
  if (!errors.length) return null;
  const retryAfter = Math.max(0, ...errors.map(e => e.retryAfter || 0));
  const rateLimited = errors.some(e => e.status === 429);
  return {
    degraded: true,
    degradedCount: errors.length,
    reason: rateLimited ? 'rate_limited' : 'upstream_error',
    notice: rateLimited
      ? 'Live availability is temporarily unavailable while our booking system catches up. Please retry in a few minutes or contact us to confirm these dates.'
      : 'Live availability could not be confirmed for some properties. Please retry shortly or contact us to confirm these dates.',
    ...(retryAfter ? { retryAfter } : {}),
  };
}

// List the bookable properties (live data from Guesty, cached 60 min server-side).
app.get('/api/guesty/listings', async (req, res) => {
  try {
    const listings = await guesty.getListings();
    applyLivePhotos(listings);
    // Raw picture lists stay server-side; only live-managed listings ship
    // their gallery so the homepage cards and detail view can use it.
    const out = listings.map(({ pictures, ...rest }) =>
      liveGalleries[rest.slug] ? { ...rest, photos: liveGalleries[rest.slug].photos, photoLabels: liveGalleries[rest.slug].photoLabels } : rest)
      .map(l => awaitingBookingSite.has(l.slug) ? { ...l, bookUrl: bookingUrlFor(l.slug) } : l);
    // Allow browsers/CDNs to cache for 5 min (server cache is 60 min)
    res.set('Cache-Control', 'public, max-age=120, stale-while-revalidate=300');
    res.json({ listings: out });
  } catch (err) {
    console.error('Guesty listings error:', err.status || '', err.message);
    res.status(502).json({ error: 'Could not load listings' });
  }
});

// Lowest available nightly prices for all listings (scans 90-day calendar, cached 2h server-side).
app.get('/api/guesty/lowest-prices', async (req, res) => {
  try {
    const prices = await guesty.getLowestPrices();
    // Allow browsers/CDNs to cache for 2 min (server cache is 10 min)
    res.set('Cache-Control', 'public, max-age=120, stale-while-revalidate=300');
    res.json({ prices });
  } catch (err) {
    console.error('Guesty lowest-prices error:', err.status || '', err.message);
    res.status(502).json({ error: 'Could not load lowest prices' });
  }
});

// ── Map data — coordinates + current nightly price, one compact call ──
//   GET /api/map-data
//
// Everything here comes from data the server ALREADY holds: coordinates from
// PROPERTY_DATA (static) and prices from guesty.getLowestPrices(), which is
// the same 10-minute, disk-persisted, de-duplicated cache that
// /api/guesty/lowest-prices serves. Hitting this endpoint therefore adds ZERO
// Guesty API calls — it shares the cache rather than fetching alongside it.
// If prices are unavailable the map still gets coordinates and simply renders
// pins without a price, which is the correct degradation for a rate-limited
// upstream (never invent a price).
app.get('/api/map-data', async (req, res) => {

  let prices = {};
  try {
    prices = await guesty.getLowestPrices();
  } catch (err) {
    // Non-fatal: coordinates alone still render a usable map.
    console.warn('Map data: prices unavailable —', err.status || '', err.message);
  }

  const properties = Object.entries(PROPERTY_DATA)
    .filter(([, p]) => typeof p.lat === 'number' && typeof p.lng === 'number')
    .map(([slug, p]) => {
      const lp = prices[slug];
      const nightly = lp && lp.lowestPrice != null ? lp.lowestPrice : null;
      return {
        slug,
        name: p.name,
        city: p.city,
        state: p.state,
        category: p.category,
        lat: p.lat,
        lng: p.lng,
        guests: p.guests,
        beds: p.beds,
        baths: p.baths,
        rating: p.rating,
        reviews: p.reviews,
        // `price` is the direct-booking rate guests actually pay (5% off the
        // lowest calendar rate), matching what the property cards display.
        price: nightly != null ? Math.round(nightly * 0.95) : null,
        listPrice: nightly,
        currency: (lp && lp.currency) || 'USD',
        photo: p.photos && p.photos[0] ? photoUrl(p, p.photos[0], 480) : null,
      };
    });

  res.set('Cache-Control', 'public, max-age=120, stale-while-revalidate=300');
  res.json({ properties, asOf: new Date().toISOString() });
});

// "Available Now" — today+tomorrow availability for all listings.
//   GET /api/availability/now
// Returns { asOf, properties: [{ slug, name, city, guests, beds, baths,
//   photo, today: {available, minNights, price}, tomorrow: {…} }] }
app.get('/api/availability/now', async (req, res) => {
  try {
    const today = todayCT();
    const dayAfterTomorrow = new Date(today + 'T00:00:00Z');
    dayAfterTomorrow.setUTCDate(dayAfterTomorrow.getUTCDate() + 2);
    const to = dayAfterTomorrow.toISOString().slice(0, 10);

    const slugs = Object.keys(PROPERTY_DATA);
    const errors = [];

    const results = await staggeredMap(slugs, async (slug) => {
        const prop = PROPERTY_DATA[slug];
        const listingId = guesty.resolveListingId(slug);
        if (!listingId) return null;

        const base = {
          slug,
          name: prop.name,
          city: prop.city,
          category: prop.category,
          guests: prop.guests,
          beds: prop.beds,
          baths: prop.baths,
          photo: photoUrl(prop, prop.photos[0], 480),
        };

        let days;
        try {
          days = await guesty.getCalendar(listingId, today, to);
        } catch (calErr) {
          console.warn(`Calendar fetch failed for ${slug}:`, calErr.message);
          errors.push(calErr);
          const listing = guesty.LISTINGS[slug];
          const fallbackPrice = listing?.basePrice || null;
          // availabilityUnknown distinguishes "we could not check" from "these
          // dates are genuinely booked" — without it the UI renders a confident
          // and wrong "not available" for every property.
          const unknown = { available: false, availabilityUnknown: true, minNights: listing?.minNights || 1, price: fallbackPrice, currency: 'USD' };
          return {
            ...base,
            today: { ...unknown },
            tomorrow: { ...unknown },
            availabilityUnknown: true,
            _fallback: true,
          };
        }

        const dayMap = {};
        (days || []).forEach(d => { dayMap[d.date] = d; });

        const todayDate = today;
        const tomorrowDate = new Date(today + 'T00:00:00Z');
        tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
        const tomorrowStr = tomorrowDate.toISOString().slice(0, 10);

        const todayDay = dayMap[todayDate] || {};
        const tomorrowDay = dayMap[tomorrowStr] || {};

        return {
          ...base,
          today: {
            available: !!todayDay.available && !todayDay.cta,
            minNights: todayDay.minNights || null,
            price: todayDay.price || null,
            currency: todayDay.currency || 'USD'
          },
          tomorrow: {
            available: !!tomorrowDay.available && !tomorrowDay.cta,
            minNights: tomorrowDay.minNights || null,
            price: tomorrowDay.price || null,
            currency: tomorrowDay.currency || 'USD'
          }
        };
      },
      { isCached: (slug) => !!guesty.getCachedCalendar(guesty.resolveListingId(slug), today, to) }
    );

    const properties = results
      .filter(r => r.status === 'fulfilled' && r.value)
      .map(r => r.value);

    const degradation = availabilityDegradation(errors);

    // When ALL properties degraded, serve the last known good response from
    // the DB so the page never shows "temporarily unavailable" — but ONLY if
    // it was computed for TODAY (Central Time). A cached payload from an
    // earlier date labels a different night "today"; serving it as current
    // showed properties as bookable tonight that were booked. Stale cache is
    // sanitized to "unknown", never passed off as live truth.
    if (degradation && degradation.degradedCount >= properties.length) {
      try {
        const row = db.prepare('SELECT data, updated_at FROM availability_cache WHERE key = ?').get('now');
        if (row) {
          const cached = JSON.parse(row.data);
          if (cached.forDate === today) {
            console.log(`Serving DB-cached availability (from ${row.updated_at}) — Guesty fully degraded`);
            res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
            return res.json({ ...cached, _cachedAt: row.updated_at, _cachedFallback: true });
          }
          console.log(`DB availability cache is for ${cached.forDate}, today is ${today} — refusing to serve stale dates as current`);
        }
      } catch (dbErr) {
        console.warn('Failed to read availability cache from DB:', dbErr.message);
      }
      // Absolute last resort: build from PROPERTY_DATA so properties still
      // show — but availability is UNKNOWN, never fabricated. Claiming
      // "available tonight" without a verified calendar is worse than
      // admitting we can't check right now.
      console.log('No fresh cache — serving static property list with availability marked unknown');
      const unknownDay = { available: false, availabilityUnknown: true, minNights: 1, price: null, currency: 'USD' };
      const staticProps = Object.keys(PROPERTY_DATA).map(slug => {
        const p = PROPERTY_DATA[slug];
        return {
          slug, name: p.name, city: p.city, category: p.category,
          guests: p.guests, beds: p.beds, baths: p.baths,
          photo: photoUrl(p, p.photos[0], 480),
          today: { ...unknownDay },
          tomorrow: { ...unknownDay },
          availabilityUnknown: true,
        };
      });
      res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      return res.json({ asOf: new Date().toISOString(), properties: staticProps, _staticFallback: true, availabilityUnknown: true });
    }

    // Persist successful (non-degraded) responses so they survive restarts.
    // forDate records which Central-Time day this snapshot describes.
    if (!degradation) {
      const payload = { asOf: new Date().toISOString(), forDate: today, properties };
      try {
        db.prepare('INSERT OR REPLACE INTO availability_cache (key, data, updated_at) VALUES (?, ?, datetime(\'now\'))').run('now', JSON.stringify(payload));
      } catch (dbErr) {
        console.warn('Failed to persist availability cache:', dbErr.message);
      }
    }

    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    if (degradation?.retryAfter) res.set('Retry-After', String(degradation.retryAfter));
    res.json({ asOf: new Date().toISOString(), properties, ...(degradation || {}) });
  } catch (err) {
    console.error('Availability/now error:', err.message);
    // Last resort: serve DB cache even on total crash — but only if it
    // describes TODAY in Central Time (see the degraded path above).
    try {
      const row = db.prepare('SELECT data, updated_at FROM availability_cache WHERE key = ?').get('now');
      if (row) {
        const cached = JSON.parse(row.data);
        if (cached.forDate === todayCT()) {
          res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
          return res.json({ ...cached, _cachedAt: row.updated_at, _cachedFallback: true });
        }
      }
    } catch (_) { /* fallthrough */ }
    // Absolute last resort — static PROPERTY_DATA with availability UNKNOWN,
    // never fabricated as available.
    const unknownDay3 = { available: false, availabilityUnknown: true, minNights: 1, price: null, currency: 'USD' };
    const emergencyProps = Object.keys(PROPERTY_DATA).map(slug => {
      const p = PROPERTY_DATA[slug];
      return {
        slug, name: p.name, city: p.city, category: p.category,
        guests: p.guests, beds: p.beds, baths: p.baths,
        photo: photoUrl(p, p.photos[0], 480),
        today: { ...unknownDay3 },
        tomorrow: { ...unknownDay3 },
        availabilityUnknown: true,
      };
    });
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.json({ asOf: new Date().toISOString(), properties: emergencyProps, _staticFallback: true, availabilityUnknown: true });
  }
});

// ── "Similar dates" search ────────────────────────────────────────────
// When a property is booked for the requested window we shift the whole stay
// by ±1..3 days and look for the nearest window that IS open. The scan uses
// the SAME single calendar fetch per listing as the exact-date check — we just
// widen that one request by ALT_SHIFT_DAYS on each side and slice locally, so
// suggesting alternatives costs zero additional Guesty calls.
const ALT_SHIFT_DAYS = 3;
const ALT_MAX_SUGGESTIONS = 3;

function addDaysUTC(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Offsets ordered by closeness to the requested dates; later dates win ties. */
function shiftOffsets(max) {
  const out = [];
  for (let i = 1; i <= max; i++) out.push(i, -i);
  return out;
}

/** Evaluate one [from, to) window against an already-fetched day map. */
function evaluateWindow(dayMap, from, to, nights) {
  const stayDays = [];
  for (let i = 0; i < nights; i++) {
    const day = dayMap[addDaysUTC(from, i)];
    if (!day) return null; // outside the fetched calendar — can't judge it
    stayDays.push(day);
  }
  const first = stayDays[0];
  const available = stayDays.every(d => d.available && !d.cta);
  const totalPrice = available ? stayDays.reduce((s, d) => s + (d.price || 0), 0) : null;
  return {
    available,
    minNights: first.minNights || 1,
    totalPrice,
    nightlyRate: available && nights > 0 ? Math.round(totalPrice / nights) : (first.price || null),
    currency: first.currency || 'USD',
  };
}

/** Nearest open windows of the same length, closest first. */
function findAlternativeWindows(dayMap, checkIn, checkOut, nights, today) {
  const out = [];
  for (const offset of shiftOffsets(ALT_SHIFT_DAYS)) {
    const altIn = addDaysUTC(checkIn, offset);
    if (altIn < today) continue; // never suggest a check-in in the past
    const win = evaluateWindow(dayMap, altIn, addDaysUTC(checkOut, offset), nights);
    if (!win || !win.available) continue;
    // A window the guest could not actually book is noise, not a suggestion.
    if (win.minNights > nights) continue;
    out.push({
      checkIn: altIn,
      checkOut: addDaysUTC(checkOut, offset),
      nights,
      offset,
      available: true,
      minNights: win.minNights,
      price: win.totalPrice,
      totalPrice: win.totalPrice,
      nightlyRate: win.nightlyRate,
      currency: win.currency,
    });
    if (out.length >= ALT_MAX_SUGGESTIONS) break;
  }
  return out;
}

// Check availability for a date range across all listings.
//   GET /api/availability/check?checkIn=YYYY-MM-DD&checkOut=YYYY-MM-DD
//   Legacy single-date:  ?date=YYYY-MM-DD  (still supported)
// Returns { checkIn, checkOut, nights, properties: [{ slug, name, city,
//   guests, beds, baths, photo, available, minNights, nightlyRate, totalPrice,
//   currency, alternativeDates: [{ checkIn, checkOut, price, available }] }] }
app.get('/api/availability/check', async (req, res) => {
  try {
    const dateFmt = /^\d{4}-\d{2}-\d{2}$/;
    let checkIn = req.query.checkIn || req.query.date;
    let checkOut = req.query.checkOut;

    if (!checkIn || !dateFmt.test(checkIn)) {
      return res.status(400).json({ error: 'checkIn date required (YYYY-MM-DD)' });
    }
    if (checkIn < todayCT()) {
      return res.status(400).json({ error: 'Check-in cannot be in the past' });
    }
    if (!checkOut) {
      const next = new Date(checkIn + 'T00:00:00Z');
      next.setUTCDate(next.getUTCDate() + 1);
      checkOut = next.toISOString().slice(0, 10);
    }
    if (!dateFmt.test(checkOut)) {
      return res.status(400).json({ error: 'checkOut must be YYYY-MM-DD' });
    }
    if (checkOut <= checkIn) {
      return res.status(400).json({ error: 'Check-out must be after check-in' });
    }

    const nights = Math.round((new Date(checkOut + 'T00:00:00Z') - new Date(checkIn + 'T00:00:00Z')) / 86_400_000);
    if (nights > 90) {
      return res.status(400).json({ error: 'Maximum 90 nights' });
    }

    const slugs = Object.keys(PROPERTY_DATA);
    const errors = [];

    // One widened calendar fetch per listing covers both the exact window and
    // every ±3-day alternative, so the API-call count is unchanged.
    const today = todayCT();
    const scanFrom = (() => {
      const earliest = addDaysUTC(checkIn, -ALT_SHIFT_DAYS);
      return earliest < today ? today : earliest;
    })();
    const scanTo = addDaysUTC(checkOut, ALT_SHIFT_DAYS);

    const results = await staggeredMap(slugs, async (slug) => {
        const prop = PROPERTY_DATA[slug];
        const listingId = guesty.resolveListingId(slug);
        if (!listingId) return null;

        const base = {
          slug,
          name: prop.name,
          city: prop.city,
          guests: prop.guests,
          beds: prop.beds,
          baths: prop.baths,
          photo: photoUrl(prop, prop.photos[0], 480),
        };

        let days;
        try {
          days = await guesty.getCalendar(listingId, scanFrom, scanTo);
        } catch (calErr) {
          console.warn(`Calendar check failed for ${slug} on ${checkIn}:`, calErr.message);
          errors.push(calErr);
          const listing = guesty.LISTINGS[slug];
          return {
            ...base,
            available: false,
            // We could not reach Guesty — this is NOT a "booked" answer.
            availabilityUnknown: true,
            minNights: listing?.minNights || 1,
            nightlyRate: listing?.basePrice || null,
            totalPrice: null,
            currency: 'USD',
            alternativeDates: [],
            _fallback: true,
          };
        }

        const dayMap = {};
        (days || []).forEach(d => { dayMap[d.date] = d; });

        const stayDays = (days || []).filter(d => d.date >= checkIn && d.date < checkOut);
        const firstDay = stayDays[0] || {};
        const minN = firstDay.minNights || 1;
        const allAvailable = stayDays.length === nights && stayDays.every(d => d.available && !d.cta);
        const totalPrice = allAvailable ? stayDays.reduce((s, d) => s + (d.price || 0), 0) : null;
        const avgNightly = allAvailable && nights > 0 ? Math.round(totalPrice / nights) : (firstDay.price || null);

        return {
          ...base,
          available: allAvailable,
          minNights: minN,
          nightlyRate: avgNightly,
          totalPrice,
          currency: firstDay.currency || 'USD',
          alternativeDates: allAvailable
            ? []
            : findAlternativeWindows(dayMap, checkIn, checkOut, nights, today),
        };
      },
      { isCached: (slug) => !!guesty.getCachedCalendar(guesty.resolveListingId(slug), scanFrom, scanTo) }
    );

    const properties = results
      .filter(r => r.status === 'fulfilled' && r.value)
      .map(r => r.value);

    const degradation = availabilityDegradation(errors);
    const alternativeCount = properties.reduce((n, p) => n + (p.alternativeDates?.length || 0), 0);

    res.set('Cache-Control', 'no-store');
    if (degradation?.retryAfter) res.set('Retry-After', String(degradation.retryAfter));
    res.json({
      checkIn,
      checkOut,
      nights,
      properties,
      availableCount: properties.filter(p => p.available).length,
      alternativeCount,
      ...(degradation || {}),
    });
  } catch (err) {
    console.error('Availability/check error:', err.message);
    res.status(502).json({ error: 'Could not load availability' });
  }
});

// Availability calendar for one listing.
//   GET /api/guesty/calendar?listing=<slug|id>&from=YYYY-MM-DD&to=YYYY-MM-DD
app.get('/api/guesty/calendar', async (req, res) => {
  try {
    const listingId = guesty.resolveListingId(req.query.listing);
    if (!listingId) return res.status(400).json({ error: 'Unknown listing' });

    const from = req.query.from || todayCT();
    let to = req.query.to;
    if (!to) {
      const d = new Date(from + 'T00:00:00Z');
      d.setUTCDate(d.getUTCDate() + 90);
      to = d.toISOString().slice(0, 10);
    }
    if (!isValidDate(from) || !isValidDate(to) || to <= from) {
      return res.status(400).json({ error: 'Invalid date range' });
    }
    // Cap the window to one year to keep responses small.
    if (guesty.countNights(from, to) > 366) {
      return res.status(400).json({ error: 'Date range too large (max 366 days)' });
    }

    const days = await guesty.getCalendar(listingId, from, to);
    // Availability must always be live — never let browsers or proxies cache it.
    res.set('Cache-Control', 'no-store');
    res.json({ listingId, from, to, days });
  } catch (err) {
    console.error('Guesty calendar error:', err.status || '', err.message);
    res.status(502).json({ error: 'Could not load availability' });
  }
});

// Live price quote for a stay.
//   POST { listing, checkIn, checkOut, guests, coupon? }
// When BEAPI is configured, returns full pricing with cleaning fees, taxes,
// promotions, and rate plans. Otherwise falls back to local calculation.
app.post('/api/guesty/quote', async (req, res) => {
  try {
    const { listing, checkIn, checkOut, coupon } = req.body || {};
    const guests = Math.max(1, parseInt(req.body?.guests, 10) || 1);
    const listingId = guesty.resolveListingId(listing);
    if (!listingId) return res.status(400).json({ error: 'Unknown listing' });
    if (!isValidDate(checkIn) || !isValidDate(checkOut)) {
      return res.status(400).json({ error: 'Invalid dates' });
    }
    if (checkOut <= checkIn) return res.status(400).json({ error: 'Check-out must be after check-in' });
    if (checkIn < todayCT()) return res.status(400).json({ error: 'Check-in cannot be in the past' });

    const { summary } = await guesty.createQuote({
      listingId,
      checkIn,
      checkOut,
      guests,
      coupons: coupon || undefined,
    });
    if (!summary.total) return res.status(409).json({ error: 'No price available for those dates' });
    res.json(summary);
  } catch (err) {
    const detail = err.body?.error?.message || err.body?.message || err.message;
    console.error('Guesty quote error:', err.status || '', err.message);
    // Surface Guesty's user-facing validation (e.g. min-nights) when present.
    if (err.status === 400 && detail) return res.status(400).json({ error: detail });
    // Surface unavailable-date conflicts so the frontend can show a clear message.
    if (err.status === 409) {
      return res.status(409).json({
        error: detail || 'Some dates are not available',
        unavailableDates: err.body?.unavailableDates || [],
      });
    }
    if (err.status === 429) {
      return res.status(503).json({ error: 'Our pricing service is temporarily busy. Please try again in a few minutes.' });
    }
    res.status(502).json({ error: 'Could not get a price for those dates' });
  }
});

// Auth/rate-limit health — booleans and timestamps only, no secrets. Exists so a
// degraded deploy can be diagnosed ("is the env token present? has Guesty burned
// it? are we in a cooldown?") without shell access to the host.
app.get('/api/guesty/token-status', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(guesty.tokenStatus());
});

// Token handoff for a booting container (see guesty-token-handoff.js): a signed,
// encrypted read of the token this process already holds, so a deploy or dev
// server adopts it instead of spending one of Guesty's 5 daily OAuth tokens.
// Answers 404 to anything unsigned, stale, replayed or over the rate limit.
app.get(tokenHandoff.PATH, tokenHandoff.handler(() => guesty.shareableToken()));

// Inject a fresh OAuth token into the running server. This breaks the
// rate-limit death spiral by bypassing Guesty's OAuth endpoint entirely.
app.post('/api/guesty/inject-token', (req, res) => {
  const secret = process.env.GUESTY_CLIENT_SECRET;
  const beSecret = process.env.GUESTY_BE_CLIENT_SECRET;
  const injectSecret = process.env.INJECT_TOKEN_SECRET;
  if (!secret && !beSecret && !injectSecret) {
    return res.status(500).json({ error: 'No auth secret configured — cannot verify caller' });
  }

  const auth = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const validSecrets = [secret, beSecret, injectSecret].filter(Boolean);
  if (!auth || !validSecrets.includes(auth)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const { access_token, expires_in } = req.body || {};
  if (!access_token || typeof access_token !== 'string') {
    return res.status(400).json({ error: 'access_token (string) is required' });
  }

  const expiresIn = Number(expires_in) || 86400;

  try {
    guesty.injectToken(access_token, expiresIn);
    const status = guesty.tokenStatus();
    res.json({
      ok: true,
      message: 'Token injected successfully',
      tokenExpiry: status.tokenExpiry,
      rateLimited: status.rateLimited,
    });
  } catch (err) {
    console.error('Token injection failed:', err.message);
    res.status(500).json({ error: 'Token injection failed', detail: err.message });
  }
});

// BEAPI status — lets the frontend know whether BEAPI features are available.
app.get('/api/guesty/beapi-status', (req, res) => {
  res.json({ enabled: guesty.beapiAvailable() });
});

// Payment provider — returns the Guesty Pay provider connected to a listing.
//   GET /api/guesty/payment-provider?listing=<slug|id>
app.get('/api/guesty/payment-provider', async (req, res) => {
  try {
    const listingId = guesty.resolveListingId(req.query.listing);
    if (!listingId) return res.status(400).json({ error: 'Unknown listing' });
    const provider = await guesty.getPaymentProvider(listingId);
    const normalized = guesty.normalizePaymentProvider(provider);
    if (!normalized.paymentProviderId) {
      return res.status(502).json({ error: 'Payment provider is not configured for this listing' });
    }
    // Only expose what the frontend needs — never echo API credentials.
    res.json({
      listingId,
      paymentProviderId: normalized.paymentProviderId,
      provider: normalized.provider,
      method: normalized.method,
      status: normalized.status,
      active: normalized.active,
    });
  } catch (err) {
    console.error('Payment provider error:', err.status || '', err.message);
    // Not fatal — the frontend can fall back to request-to-book mode.
    res.status(502).json({ error: 'Could not load payment provider' });
  }
});

// Create a guest profile in Guesty.
//   POST { firstName, lastName, email, phone }
app.post('/api/guesty/create-guest', async (req, res) => {
  try {
    const { firstName, lastName, email, phone } = req.body || {};
    if (!firstName || !(firstName || '').trim()) {
      return res.status(400).json({ error: 'First name is required' });
    }
    if (!lastName || !(lastName || '').trim()) {
      return res.status(400).json({ error: 'Last name is required' });
    }
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'A valid email is required' });
    }
    const guest = await guesty.createGuest({
      firstName: firstName.trim(),
      lastName: (lastName || '').trim(),
      email: email.trim().toLowerCase(),
      phone: (phone || '').trim(),
    });
    res.json({ guestId: guest._id || guest.id, guest });
  } catch (err) {
    console.error('Create guest error:', err.status || '', err.message);
    const detail = err.body?.error?.message || err.body?.message;
    res.status(err.status === 400 ? 400 : 502).json({ error: detail || 'Could not create guest profile' });
  }
});

// Attach a Guesty Pay tokenized payment method to a guest.
//   POST { guestId, paymentToken, paymentProviderId, reservationId? }
app.post('/api/guesty/attach-payment', async (req, res) => {
  try {
    const { guestId, paymentToken, paymentProviderId, reservationId, reuse } = req.body || {};
    if (!guestId) return res.status(400).json({ error: 'Guest ID is required' });
    if (!paymentProviderId) return res.status(400).json({ error: 'Payment provider ID is required' });
    if (!paymentToken) return res.status(400).json({ error: 'Payment token is required' });

    const result = await guesty.attachPaymentMethod(guestId, {
      token: paymentToken,
      paymentProviderId,
      reservationId,
      reuse: reuse !== false,
    });
    res.json({
      paymentMethodId: result._id || result.id || null,
      status: result.status || 'attached',
    });
  } catch (err) {
    console.error('Attach payment error:', err.status || '', err.message);
    const detail = err.body?.error?.message || err.body?.message;
    // Common card/processor errors surface here.
    if (detail && /declined|expired|insufficient|card|cvv|cvc|processor/i.test(detail)) {
      return res.status(400).json({ error: detail, code: 'card_error' });
    }
    res.status(502).json({ error: detail || 'Could not attach payment method' });
  }
});

function sanitizeGuestPayload(g) {
  return {
    firstName: (g.firstName || '').trim(),
    lastName: (g.lastName || '').trim(),
    email: (g.email || '').trim().toLowerCase(),
    phone: (g.phone || '').trim(),
  };
}

function extractPaymentToken(paymentMethod) {
  return paymentMethod?._id || paymentMethod?.id || paymentMethod?.tokenId || paymentMethod?.payload?.tokenId || paymentMethod?.payload?.id || null;
}

function normalizeHostname(input) {
  if (!input) return '';
  return String(input)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]
    .split('?')[0]
    .split(':')[0];
}

function getRequestOrigin(req) {
  return (
    req.get('referer') ||
    req.get('origin') ||
    req.headers?.referer ||
    req.headers?.origin ||
    req.headers?.host ||
    req.headers?.['x-forwarded-host'] ||
    req.get('x-forwarded-host') ||
    ''
  );
}

function inferTruviSourceHint(req, sourceHint) {
  const normalized = String(sourceHint || '').trim().toLowerCase();
  if (normalized && !['beapi', 'local'].includes(normalized)) return sourceHint;

  // Local API payload does not reliably preserve a durable Regent-only source field.
  // If the request is arriving on a canonical Regent direct domain, infer a trusted
  // direct-marker from the route context instead of trusting the raw `beapi` label.
  const host = normalizeHostname(getRequestOrigin(req));
  if (!host) return sourceHint;

  return isAllowedTruviDomain(host) ? 'Guesty Booking Engine' : sourceHint;
}

function isAllowedTruviDomain(host) {
  return TRUVI_ALLOWED_DOMAINS
    .map((item) => normalizeHostname(item))
    .some((item) => {
      return host === item || host.endsWith(`.${item}`);
    });
}

function getTruviProtectionDecision(req, sourceHint) {
  const host = normalizeHostname(getRequestOrigin(req));
  const inferredSource = inferTruviSourceHint(req, sourceHint);
  const decision = isDirectRegentBookingCandidate({
    source: inferredSource,
    platform: req.body?.platform,
    bookingSource: req.body?.bookingSource,
    websiteUrl: host,
    request: {
      referer: req.get('referer'),
      origin: req.get('origin'),
      host: req.headers?.host,
    },
    allowedDomains: TRUVI_ALLOWED_DOMAINS,
    requireWebsiteDomain: true,
  });

  return {
    host,
    inferredSource,
    ...decision,
  };
}

function persistTruviProtectionDecision(requestId, decision, sourceHint) {
  db.prepare(`
    UPDATE booking_requests
    SET
      direct_booking = ?,
      protection_plan_amount = ?,
      protection_plan_name = ?,
      protection_source = ?,
      protection_domain = ?,
      protection_reason = ?
    WHERE id = ?
  `).run(
    decision.eligible ? 1 : 0,
    decision.eligible ? TRUVI_PLAN_AMOUNT : null,
    decision.eligible ? TRUVI_PLAN_NAME : null,
    sourceHint || null,
    decision.host || null,
    decision.reason || null,
    requestId
  );
}

function parseJsonSafely(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return value;
  if (typeof value !== 'string') return null;
  try {
    return JSON.parse(value);
  } catch (_e) {
    return null;
  }
}

function logTruviAudit(bookingRequestId, action, status, details, payload = null) {
  db.prepare(`
    INSERT INTO truvi_audit_log (booking_request_id, action, status, details, payload_json)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    bookingRequestId,
    action,
    status,
    details ? String(details) : null,
    payload ? JSON.stringify(payload) : null
  );
}

function nowIso() {
  return new Date().toISOString();
}

function getTruviBackoff(attempt) {
  const base = Number(process.env.TRUVI_RETRY_BASE_SECONDS || 8);
  const max = Number(process.env.TRUVI_RETRY_MAX_SECONDS || 1800);
  const delay = Math.min(max, base * Math.pow(2, Math.max(0, attempt - 1)));
  return Math.max(8, delay);
}

function scheduleNextAttempt(stmt) {
  const attempts = Number(stmt.attempts || 0) + 1;
  const nextDelay = getTruviBackoff(attempts);
  return {
    attempts,
    nextAttemptIso: new Date(Date.now() + nextDelay * 1000).toISOString(),
  };
}

function normalizeCanonicalSource(source, bookingReq) {
  if (!source) return null;
  if (typeof source === 'string') return source.trim();
  if (source.name) return String(source.name);
  if (bookingReq && bookingReq.protection_source) return String(bookingReq.protection_source);
  return null;
}

function isCanonicalRegentMarker(reservation, bookingReq) {
  if (!bookingReq || !bookingReq.direct_booking) return false;
  const source = normalizeCanonicalSource(reservation?.source || reservation?.bookingSource || null, bookingReq);
  if (!source) return false;
  return source.toLowerCase() === 'guesty booking engine';
}

function buildTruviPayloadFromRequest(bookingReq, reservation) {
  return {
    reservationId: bookingReq.guesty_reservation_id,
    requestId: bookingReq.id,
    checkIn: reservation?.checkInDateLocalized || bookingReq.check_in,
    checkOut: reservation?.checkOutDateLocalized || bookingReq.check_out,
    guests: reservation?.guestsCount || bookingReq.guests,
    total: reservation?.money?.totalPaid != null ? Number(reservation.money.totalPaid) : null,
    currency: reservation?.money?.currency || null,
    status: reservation?.status || null,
    source: reservation?.source || bookingReq.protection_source || null,
    listingId: reservation?.listing?._id || bookingReq.listing_id || reservation?.listingId || null,
    hostPayout: reservation?.money?.hostPayout || null,
    canonical: {
      source: reservation?.source || null,
      confirmedAt: reservation?.confirmedAt || null,
    },
    planAmount: bookingReq.protection_plan_amount,
    planName: bookingReq.protection_plan_name,
    coverageLimit: TRUVI_PLAN_COVERAGE_LIMIT,
    program: TRUVI_PLAN_PROGRAM,
  };
}

function getByRequestId(requestId) {
  return db.prepare(`
    SELECT *
      FROM booking_requests
     WHERE id = ?
  `).get(requestId);
}

function getByReservationId(reservationId) {
  return db.prepare(`
    SELECT *
      FROM booking_requests
     WHERE guesty_reservation_id = ?
     LIMIT 1
  `).get(String(reservationId));
}

async function getCanonicalReservationRow(bookingReq) {
  if (!bookingReq || !bookingReq.guesty_reservation_id) {
    const err = new Error('No Guesty reservation id is available');
    err.code = 'MISSING_RESERVATION';
    throw err;
  }

  const reservation = await guesty.getReservationById(bookingReq.guesty_reservation_id);
  if (!reservation) {
    const err = new Error('Canonical reservation fetch returned no payload');
    err.code = 'MISSING_CANONICAL_RESERVATION';
    throw err;
  }

  return reservation;
}

function upsertTruviQueue(bookingRequestId, action, payload = {}, maxAttempts = 6) {
  const existing = db.prepare(`
    SELECT id, status
      FROM truvi_action_queue
     WHERE booking_request_id = ? AND action = ? AND status IN ('pending','processing')
     LIMIT 1
  `).get(bookingRequestId, action);

  const payloadJson = JSON.stringify(payload || {});

  if (existing) {
    db.prepare(`
      UPDATE truvi_action_queue
         SET payload_json = ?, attempts = 0, updated_at = datetime('now'), status = 'pending', next_attempt_at = datetime('now')
       WHERE id = ?
    `).run(payloadJson, existing.id);
    return existing.id;
  }

  return db.prepare(`
    INSERT INTO truvi_action_queue (booking_request_id, action, payload_json, max_attempts)
    VALUES (?, ?, ?, ?)
  `).run(bookingRequestId, action, payloadJson, maxAttempts).lastInsertRowid;
}

function markTruviQueueFailed(queueId, message) {
  db.prepare(`
    UPDATE truvi_action_queue
       SET status = 'failed', last_error = ?, updated_at = datetime('now')
     WHERE id = ?
  `).run(message ? String(message).slice(0, 2000) : null, queueId);
}

function markTruviQueueSuccess(queueId, message) {
  db.prepare(`
    UPDATE truvi_action_queue
       SET status = 'completed', last_error = ?, updated_at = datetime('now')
     WHERE id = ?
  `).run(message ? String(message).slice(0, 2000) : null, queueId);
}

function setTruviRequestState(requestId, data = {}) {
  const cols = [];
  const vals = [];

  for (const [k, v] of Object.entries(data)) {
    cols.push(`${k} = ?`);
    vals.push(v);
  }

  if (!cols.length) return;

  db.prepare(`
    UPDATE booking_requests
    SET ${cols.join(', ')}, truvi_last_action_at = datetime('now')
    WHERE id = ?
  `).run(...vals, requestId);
}

async function loadCanonicalAndRequireDirect(bookingReq) {
  if (!bookingReq || !bookingReq.id) {
    const err = new Error('Booking request not found');
    err.code = 'MISSING_REQUEST';
    throw err;
  }

  if (!TRUVI_REQUIRE_CANONICAL_MARKER) {
    return bookingReq;
  }

  const canonical = await getCanonicalReservationRow(bookingReq);
  if (!isCanonicalRegentMarker(canonical, bookingReq)) {
    const reason = 'non-canonical source marker';
    setTruviRequestState(bookingReq.id, {
      truvi_provider_status: 'not_applicable',
      truvi_provider_error: reason,
      truvi_last_action: 'skip',
    });

    throw Object.assign(new Error(reason), { code: 'NON_CANONICAL_SOURCE' });
  }

  return canonical;
}

async function reconcileTruviBooking(bookingReq) {
  if (!bookingReq) return { ok: false, skipped: 'missing' };

  if (!bookingReq.guesty_reservation_id || Number(bookingReq.direct_booking) !== 1) {
    return { ok: false, skipped: 'not_applicable' };
  }

  try {
    const canonical = TRUVI_REQUIRE_CANONICAL_MARKER ? await getCanonicalReservationRow(bookingReq) : bookingReq;

    if (TRUVI_REQUIRE_CANONICAL_MARKER && !isCanonicalRegentMarker(canonical, bookingReq)) {
      return { ok: false, skipped: 'non_canonical' };
    }

    if (String(canonical.status || '').toLowerCase() === 'canceled') {
      upsertTruviQueue(bookingReq.id, 'cancel', { reason: 'reconcile-cancel' });
      return { ok: true, action: 'queued_cancel' };
    }

    if (Number(bookingReq.direct_booking) !== 1 || Number(bookingReq.protection_plan_amount) <= 0) {
      return { ok: false, skipped: 'not_eligible' };
    }

    if (!bookingReq.truvi_provider_policy_id) {
      upsertTruviQueue(bookingReq.id, 'enroll', { reason: 'reconcile-enroll' });
      return { ok: true, action: 'queued_enroll' };
    }

    return { ok: true, action: 'already_has_policy' };
  } catch (err) {
    setTruviRequestState(bookingReq.id, {
      truvi_provider_status: 'error',
      truvi_provider_error: `reconcile ${err.code || 'error'}: ${err.message}`,
    });
    return { ok: false, error: err.message };
  }
}

function recoverProcessingQueueRows(staleSeconds = Number(process.env.TRUVI_PROCESSING_TTL_SECONDS || 900)) {
  const ttl = Number.isFinite(staleSeconds) && staleSeconds > 0 ? staleSeconds : 900;
  const threshold = new Date(Date.now() - ttl * 1000).toISOString();

  try {
    const res = db
      .prepare(`
        UPDATE truvi_action_queue
           SET status = 'pending',
               next_attempt_at = datetime('now')
         WHERE status = 'processing'
           AND updated_at IS NOT NULL
           AND updated_at < ?
      `)
      .run(threshold);
    return Number(res?.changes || 0);
  } catch (_err) {
    return 0;
  }
}

async function processTruviQueue(limit = TRUVI_WORKER_BATCH_SIZE) {
  recoverProcessingQueueRows();

  const dueActions = db.prepare(`
    SELECT *
      FROM truvi_action_queue
     WHERE status = 'pending'
       AND next_attempt_at <= datetime('now')
     ORDER BY created_at ASC
     LIMIT ?
  `).all(limit);

  let processed = 0;
  let failed = 0;

  for (const action of dueActions) {
    const queueId = action.id;
    const req = getByRequestId(action.booking_request_id);

    if (!req) {
      markTruviQueueFailed(queueId, 'booking request missing');
      failed += 1;
      continue;
    }

    try {
      db.prepare(`
        UPDATE truvi_action_queue
           SET status = 'processing', updated_at = datetime('now')
         WHERE id = ?
      `).run(queueId);

      const payload = parseJsonSafely(action.payload_json) || {};

      if (action.action === 'enroll') {
        const canonical = await loadCanonicalAndRequireDirect(req);
        const apiPayload = buildTruviPayloadFromRequest(req, canonical);

        if (req.truvi_provider_policy_id) {
          markTruviQueueSuccess(queueId, 'already_enrolled');
          continue;
        }

        const providerResponse = await truvi.enroll(apiPayload, {
          idempotencyKey: `truvix:${req.guesty_reservation_id}`,
        });
        const policyId = truvi.normalizePolicyId(providerResponse.policyId || providerResponse.id || null);

        setTruviRequestState(req.id, {
          truvi_provider_policy_id: policyId || null,
          truvi_provider_status: truvi.normalizeStatus(providerResponse.status || 'enrolled'),
          truvi_provider_error: null,
          truvi_last_action: 'enroll',
        });

        db.prepare(`
          INSERT OR REPLACE INTO truvi_webhook_events (booking_request_id, event_id, event_type, payload_json)
          VALUES (?, ?, ?, ?)
        `).run(req.id, providerResponse.eventId || `enroll-${req.id}-${Date.now()}`, 'internal.enroll', JSON.stringify(providerResponse));

        logTruviAudit(req.id, 'enroll', 'success', 'provider enrolled', providerResponse);
        markTruviQueueSuccess(queueId, 'enrolled');
      } else if (action.action === 'update') {
        const canonical = await loadCanonicalAndRequireDirect(req);
        const policyId = truvi.normalizePolicyId(req.truvi_provider_policy_id);

        if (!policyId) {
          upsertTruviQueue(req.id, 'enroll', { reason: payload.reason || 'update->enroll' });
          markTruviQueueSuccess(queueId, 'queued_enroll');
          continue;
        }

        const canonicalUpdated = buildTruviPayloadFromRequest(req, canonical);
        const response = await truvi.update(policyId, {
          reservation: canonicalUpdated,
          requestId: req.id,
          reason: payload.reason || null,
        }, { idempotencyKey: `truvix:${req.guesty_reservation_id}` });

        setTruviRequestState(req.id, {
          truvi_provider_status: truvi.normalizeStatus(response.status || 'updated'),
          truvi_provider_error: null,
          truvi_last_action: 'update',
        });
        logTruviAudit(req.id, 'update', 'success', 'provider updated', response);
        markTruviQueueSuccess(queueId, 'updated');
      } else if (action.action === 'cancel') {
        const canonical = await loadCanonicalAndRequireDirect(req);
        if (!req.truvi_provider_policy_id) {
          markTruviQueueSuccess(queueId, 'no_policy');
          continue;
        }

        await truvi.cancel(truvi.normalizePolicyId(req.truvi_provider_policy_id), {
          reason: payload.reason || null,
          status: canonical.status || null,
        }, { idempotencyKey: `truvix:${req.guesty_reservation_id}:cancel` });

        setTruviRequestState(req.id, {
          truvi_provider_status: 'cancelled',
          truvi_provider_error: null,
          truvi_last_action: 'cancel',
        });
        markTruviQueueSuccess(queueId, 'cancelled');
      } else if (action.action === 'refund') {
        const policyId = truvi.normalizePolicyId(req.truvi_provider_policy_id);
        if (!policyId) {
          markTruviQueueSuccess(queueId, 'nothing_to_refund');
          continue;
        }

        const refundResp = await truvi.refund(policyId, {
          amount: payload.amount || null,
          reason: payload.reason || null,
          requestId: req.id,
        }, { idempotencyKey: `truvix:${req.guesty_reservation_id}:refund` });

        setTruviRequestState(req.id, {
          truvi_provider_status: truvi.normalizeStatus(refundResp.status || 'refunded'),
          truvi_provider_error: null,
          truvi_last_action: 'refund',
        });
        logTruviAudit(req.id, 'refund', 'success', 'provider refund', refundResp);
        markTruviQueueSuccess(queueId, 'refunded');
      } else {
        throw new Error(`Unsupported Truvi action: ${action.action}`);
      }

      processed += 1;
    } catch (err) {
      const attempt = scheduleNextAttempt(action);
      if (attempt.attempts >= action.max_attempts) {
        markTruviQueueFailed(queueId, err.message || 'provider failure');
        failed += 1;
        setTruviRequestState(req.id, {
          truvi_provider_status: 'error',
          truvi_provider_error: String(err.message || err).slice(0, 2000),
          truvi_last_action: `failed:${action.action}`,
        });
      } else {
        db.prepare(`
          UPDATE truvi_action_queue
             SET status = 'pending', attempts = ?, next_attempt_at = ?, last_error = ?, updated_at = datetime('now')
           WHERE id = ?
        `).run(
          attempt.attempts,
          attempt.nextAttemptIso,
          String(err.message || err).slice(0, 2000),
          queueId
        );
        failed += 1;

        setTruviRequestState(req.id, {
          truvi_provider_status: 'retrying',
          truvi_provider_error: String(err.message || err).slice(0, 2000),
          truvi_last_action: `retry:${action.action}`,
        });
      }
    }
  }

  return { processed, failed };
}

// Create a short-lived Guesty reservation intent for Guesty Pay tokenization.
// The frontend tokenizes against this reservationId using Guesty's PCI-safe iframe.
//   POST { listing, checkIn, checkOut, guests, guest: { firstName, lastName, email, phone } }
app.post('/api/guesty/reservation-intent', async (req, res) => {
  try {
    const { listing, checkIn, checkOut, guest } = req.body || {};
    const guests = Math.max(1, parseInt(req.body?.guests, 10) || 1);
    const listingId = guesty.resolveListingId(listing);
    if (!listingId) return res.status(400).json({ error: 'Unknown listing' });
    if (!isValidDate(checkIn) || !isValidDate(checkOut) || checkOut <= checkIn) {
      return res.status(400).json({ error: 'Invalid dates' });
    }
    if (checkIn < todayCT()) return res.status(400).json({ error: 'Check-in cannot be in the past' });

    const g = sanitizeGuestPayload(guest || {});
    if (!g.email.includes('@')) return res.status(400).json({ error: 'A valid email is required' });
    if (!g.firstName) return res.status(400).json({ error: 'First name is required' });
    if (!g.lastName) return res.status(400).json({ error: 'Last name is required' });

    const meta = Object.values(guesty.LISTINGS).find(l => l.id === listingId);
    const { summary } = await guesty.createQuote({ listingId, checkIn, checkOut, guests });
    const truviDecision = getTruviProtectionDecision(req, summary.source);
    const providerRaw = await guesty.getPaymentProvider(listingId);
    const provider = guesty.normalizePaymentProvider(providerRaw);
    if (!provider.paymentProviderId) {
      return res.status(502).json({ error: 'Guesty Pay is not configured for this listing' });
    }

    const row = db.prepare(`
      INSERT INTO booking_requests
        (listing_id, listing_name, guest_name, guest_email, guest_phone,
         check_in, check_out, guests, nights, total, currency, quote_id, status, message)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(
      listingId, meta ? meta.name : '', `${g.firstName} ${g.lastName}`.trim(), g.email, g.phone,
      checkIn, checkOut, guests, summary.nights, summary.total, summary.currency,
      summary.quoteId, 'requested', (guest?.message || '').trim()
    );
    const requestId = row.lastInsertRowid;
    persistTruviProtectionDecision(requestId, truviDecision, truviDecision.inferredSource);

    const guestResult = await guesty.createGuest(g);
    const guestId = guestResult._id || guestResult.id;
    const reservation = await guesty.createReservation({
      listingId,
      checkIn,
      checkOut,
      guests,
      guestId,
      status: 'reserved',
      source: truviDecision.inferredSource || summary.source || 'manual',
      // Keep the hold short so a failed/abandoned payment does not block the calendar indefinitely.
      reservedUntil: 0.5,
      // Use total (includes 5% direct booking discount) so Guesty shows the actual charge
      money: { fareAccommodation: summary.total },
    });
    const reservationId = reservation._id || reservation.reservationId || reservation.id;

    db.prepare("UPDATE booking_requests SET guesty_reservation_id=? WHERE id=?")
      .run(reservationId || null, requestId);

    const createdReq = getByRequestId(requestId);
    if (createdReq && Number(createdReq.direct_booking) === 1 && reservationId) {
      upsertTruviQueue(requestId, 'enroll', { source: 'reservation-intent-create' });
    }

    res.json({
      success: true,
      status: 'payment_pending',
      requestId,
      listingId,
      guestId,
      reservationId,
      paymentProviderId: provider.paymentProviderId,
      quote: summary,
      truviProtection: {
        enabled: truviDecision.eligible,
        amount: truviDecision.eligible ? TRUVI_PLAN_AMOUNT : null,
        planName: truviDecision.eligible ? TRUVI_PLAN_NAME : null,
        coverageLimit: truviDecision.eligible ? TRUVI_PLAN_COVERAGE_LIMIT : null,
        reason: truviDecision.reason,
        domain: truviDecision.host,
      },
    });
  } catch (err) {
    const detail = err.body?.error?.message || err.body?.message || err.message;
    console.error('Guesty reservation intent error:', err.status || '', err.message);
    if (err.status === 400 && detail) return res.status(400).json({ error: detail });
    if (err.status === 409) return res.status(409).json({ error: detail || err.message });
    res.status(502).json({ error: detail || 'Could not start Guesty Pay checkout' });
  }
});

// Attach the Guesty Pay token to the reservation and confirm it.
//   POST { requestId, guestId, reservationId, paymentProviderId, paymentMethod }
app.post('/api/guesty/confirm-payment', async (req, res) => {
  try {
    const { requestId, guestId, reservationId, paymentProviderId, paymentMethod } = req.body || {};
    const paymentToken = typeof paymentMethod === 'string' ? paymentMethod : extractPaymentToken(paymentMethod);
    if (!requestId) return res.status(400).json({ error: 'Request ID is required' });
    if (!guestId) return res.status(400).json({ error: 'Guest ID is required' });
    if (!reservationId) return res.status(400).json({ error: 'Reservation ID is required' });
    if (!paymentProviderId) return res.status(400).json({ error: 'Payment provider ID is required' });
    if (!paymentToken) return res.status(400).json({ error: 'Guesty Pay did not return a payment token' });

    const pmResult = await guesty.attachPaymentMethod(guestId, {
      token: paymentToken,
      paymentProviderId,
      reservationId,
      reuse: true,
    });

    let reservation;
    try {
      reservation = await guesty.updateReservationStatus(reservationId, {
        status: 'confirmed',
      });
    } catch (confirmErr) {
      console.error('Guesty reservation confirm error:', confirmErr.status || '', confirmErr.message);
      db.prepare("UPDATE booking_requests SET status='requested' WHERE id=?").run(requestId);
      return res.json({
        success: true,
        status: 'requested',
        requestId,
        reservationId,
        paymentMethodId: pmResult._id || pmResult.id || null,
        note: 'Payment method was saved, but the reservation still needs host confirmation in Guesty.',
      });
    }

    const resId = reservation._id || reservation.reservationId || reservation.id || reservationId;
    db.prepare("UPDATE booking_requests SET status='confirmed', guesty_reservation_id=? WHERE id=?")
      .run(resId, requestId);

    const reqRow = getByRequestId(requestId);
    if (reqRow && Number(reqRow.direct_booking) === 1) {
      upsertTruviQueue(requestId, 'enroll', { source: 'confirm-payment-success' });
    }

    res.json({
      success: true,
      status: 'confirmed',
      requestId,
      reservationId: resId,
      paymentMethodId: pmResult._id || pmResult.id || null,
    });
  } catch (err) {
    const detail = err.body?.error?.message || err.body?.message || err.message;
    console.error('Guesty confirm payment error:', err.status || '', err.message);
    if (detail && /declined|expired|insufficient|card|cvv|cvc|processor/i.test(detail)) {
      return res.status(400).json({ error: detail, code: 'card_error' });
    }
    res.status(502).json({ error: detail || 'Could not confirm Guesty Pay booking' });
  }
});

// Request-to-book fallback without online payment.
// Guesty Pay card payments use the two-step reservation-intent/confirm-payment flow above.
// When BEAPI is configured, uses the BEAPI inquiry flow for better Guesty integration.
//   POST { listing, checkIn, checkOut, guests, guest: { firstName, lastName, email, phone } }
app.post('/api/guesty/reservation', async (req, res) => {
  try {
    const { listing, checkIn, checkOut, guest } = req.body || {};
    const guests = Math.max(1, parseInt(req.body?.guests, 10) || 1);
    const listingId = guesty.resolveListingId(listing);
    if (!listingId) return res.status(400).json({ error: 'Unknown listing' });
    if (!isValidDate(checkIn) || !isValidDate(checkOut) || checkOut <= checkIn) {
      return res.status(400).json({ error: 'Invalid dates' });
    }
    if (checkIn < todayCT()) return res.status(400).json({ error: 'Check-in cannot be in the past' });

    const g = sanitizeGuestPayload(guest || {});
    if (!g.email.includes('@')) return res.status(400).json({ error: 'A valid email is required' });
    if (!g.firstName) return res.status(400).json({ error: 'First name is required' });
    if (!g.lastName) return res.status(400).json({ error: 'Last name is required' });

    const meta = Object.values(guesty.LISTINGS).find(l => l.id === listingId);

    // Always re-quote server-side — never trust a price from the client.
    const { quote, summary } = await guesty.createQuote({ listingId, checkIn, checkOut, guests });
    const truviDecision = getTruviProtectionDecision(req, summary.source);

    const row = db.prepare(`
      INSERT INTO booking_requests
        (listing_id, listing_name, guest_name, guest_email, guest_phone,
         check_in, check_out, guests, nights, total, currency, quote_id, status, message)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(
      listingId, meta ? meta.name : '', `${g.firstName} ${g.lastName}`.trim(), g.email, g.phone,
      checkIn, checkOut, guests, summary.nights, summary.total, summary.currency,
      summary.quoteId, 'requested', (guest?.message || '').trim()
    );
    const requestId = row.lastInsertRowid;
    persistTruviProtectionDecision(requestId, truviDecision, truviDecision.inferredSource);

    // Create the reservation in Guesty so dates are blocked and the host
    // can see/manage it inside the Guesty dashboard.
    let guestyReservationId = null;

    // Path A: BEAPI inquiry flow (preferred when BEAPI is configured)
    if (guesty.beapiAvailable() && summary.source === 'beapi' && summary.ratePlanId) {
      try {
        const beapiRes = await guesty.beapiCreateInquiryReservation(summary.quoteId, {
          ratePlanId: summary.ratePlanId,
          guest: {
            firstName: g.firstName,
            lastName: g.lastName,
            phone: g.phone,
            email: g.email,
          },
        });
        guestyReservationId = beapiRes._id || beapiRes.reservationId || null;
        if (guestyReservationId) {
          db.prepare("UPDATE booking_requests SET guesty_reservation_id=?, status='confirmed' WHERE id=?")
            .run(guestyReservationId, requestId);
        }
      } catch (beapiErr) {
        console.warn('BEAPI inquiry creation failed, trying Open API:', beapiErr.message);
      }
    }

    // Path B: Open API reservation (fallback when BEAPI is unavailable or failed)
    if (!guestyReservationId) {
      try {
        const guestResult = await guesty.createGuest(g);
        const guestId = guestResult._id || guestResult.id;
        const reservation = await guesty.createReservation({
          listingId,
          checkIn,
          checkOut,
          guests,
          guestId,
          status: 'inquiry',
          source: truviDecision.inferredSource || summary.source || 'manual',
          money: { fareAccommodation: summary.total },
        });
        guestyReservationId = reservation._id || reservation.reservationId || reservation.id || null;
        if (guestyReservationId) {
          db.prepare("UPDATE booking_requests SET guesty_reservation_id=?, status='confirmed' WHERE id=?")
            .run(guestyReservationId, requestId);
        }
      } catch (apiErr) {
        // Log but don't fail — the booking request is already recorded locally.
        console.warn('Open API reservation creation failed (local record preserved):', apiErr.message);
      }
    }

    const finalStatus = guestyReservationId ? 'confirmed' : 'requested';

    if (guestyReservationId) {
      const row = getByRequestId(requestId);
      if (row && Number(row.direct_booking) === 1) {
        upsertTruviQueue(requestId, 'enroll', { source: 'reservation-route', status: finalStatus });
      }
    }

    res.json({
      success: true,
      status: finalStatus,
      requestId,
      reservationId: guestyReservationId,
      quote: summary,
      truviProtection: {
        enabled: truviDecision.eligible,
        amount: truviDecision.eligible ? TRUVI_PLAN_AMOUNT : null,
        planName: truviDecision.eligible ? TRUVI_PLAN_NAME : null,
        coverageLimit: truviDecision.eligible ? TRUVI_PLAN_COVERAGE_LIMIT : null,
        reason: truviDecision.reason,
        domain: truviDecision.host,
      },
    });
  } catch (err) {
    const detail = err.body?.error?.message || err.body?.message;
    console.error('Guesty booking request error:', err.status || '', err.message);
    if (err.status === 400 && detail) return res.status(400).json({ error: detail });
    if (err.status === 409) return res.status(409).json({ error: detail || err.message });
    res.status(502).json({ error: 'Could not complete the booking request' });
  }
});

// ── MESSAGES / CONTACT ──

/**
 * Send a contact-form notification email via Web3Forms.
 * Returns a Promise that always resolves (never rejects) so email
 * failures cannot break the API response.
 */
function sendContactEmail({ name, email, phone, property, subject, message }) {
  return new Promise((resolve) => {
    const accessKey = process.env.WEB3FORMS_ACCESS_KEY;
    if (!accessKey) {
      console.warn('WEB3FORMS_ACCESS_KEY not set – skipping email notification');
      return resolve({ skipped: true });
    }

    const timestamp = new Date().toLocaleString('en-US', {
      dateStyle: 'full',
      timeStyle: 'short',
      timeZone: 'America/New_York'
    });

    // Leads from bookwithregent.com/studio send subjects like
    // "Regent Studio: Website, AI automation". Label them so they stand out.
    // The subject line, sender name and reply-to address are plain text, so
    // they use the raw values; only the HTML body below is escaped.
    const rawName = name, rawEmail = email;
    const isStudio = /^Regent Studio\b/.test(subject || '');
    const heading = isStudio ? 'New Regent Studio lead' : 'New Message from bookwithregent.com';
    const emailSubject = isStudio
      ? `New Regent Studio lead from ${name || 'a visitor'}: ${(subject.replace(/^Regent Studio:?\s*/, '') || 'New project')}`
      : `New Contact: ${subject || 'General Inquiry'} from ${name || 'Guest'}`;

    // Every value below comes straight from a public form, so escape it before
    // it goes into the HTML email; otherwise a visitor can inject markup.
    const h = (v) => String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    ({ name, email, phone, property, subject, message } = {
      name: h(name), email: h(email), phone: h(phone),
      property: h(property), subject: h(subject), message: h(message)
    });

    const htmlBody = `
      <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#333;">
        <div style="background:${isStudio ? '#2E3BEF' : '#1a1a2e'};padding:20px 24px;border-radius:8px 8px 0 0;">
          <h2 style="margin:0;color:#ffffff;font-size:20px;">${heading}</h2>
        </div>
        <div style="border:1px solid #e0e0e0;border-top:none;padding:24px;border-radius:0 0 8px 8px;">
          <table style="width:100%;border-collapse:collapse;">
            <tr>
              <td style="padding:8px 0;font-weight:bold;color:#555;width:100px;vertical-align:top;">From:</td>
              <td style="padding:8px 0;">${name || 'N/A'} (${email})</td>
            </tr>
            ${phone ? `<tr>
              <td style="padding:8px 0;font-weight:bold;color:#555;vertical-align:top;">Phone:</td>
              <td style="padding:8px 0;">${phone}</td>
            </tr>` : ''}
            <tr>
              <td style="padding:8px 0;font-weight:bold;color:#555;vertical-align:top;">Subject:</td>
              <td style="padding:8px 0;">${subject || 'General Inquiry'}</td>
            </tr>
            ${property ? `<tr>
              <td style="padding:8px 0;font-weight:bold;color:#555;vertical-align:top;">Property:</td>
              <td style="padding:8px 0;">${property}</td>
            </tr>` : ''}
            <tr>
              <td style="padding:8px 0;font-weight:bold;color:#555;vertical-align:top;">Message:</td>
              <td style="padding:8px 0;white-space:pre-wrap;">${message}</td>
            </tr>
            <tr>
              <td style="padding:8px 0;font-weight:bold;color:#555;vertical-align:top;">Submitted:</td>
              <td style="padding:8px 0;">${timestamp}</td>
            </tr>
          </table>
        </div>
        <div style="text-align:center;padding:16px 0;color:#999;font-size:12px;">
          Regent Capital Ventures LLC
        </div>
      </div>
    `.trim();

    const payload = JSON.stringify({
      access_key: accessKey,
      subject: emailSubject,
      from_name: rawName || (isStudio ? 'Regent Studio visitor' : 'Website Visitor'),
      email: rawEmail,
      cc: 'jatinshekara@gmail.com, sparx.sandeep@gmail.com',
      message: htmlBody
    });

    const https = require('https');
    const options = {
      hostname: 'api.web3forms.com',
      path: '/submit',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }
    };

    const req = https.request(options, (resp) => {
      let body = '';
      resp.on('data', (chunk) => { body += chunk; });
      resp.on('end', () => {
        try {
          const result = JSON.parse(body);
          if (result.success) {
            console.log('Web3Forms email sent successfully');
          } else {
            console.error('Web3Forms API error:', body);
          }
        } catch (e) {
          console.error('Web3Forms response parse error:', body);
        }
        resolve({ sent: true });
      });
    });

    req.on('error', (err) => {
      console.error('Web3Forms request error:', err.message);
      resolve({ error: err.message });
    });

    req.write(payload);
    req.end();
  });
}

/**
 * Send a career-application notification email via Web3Forms. This is the
 * durable copy of every application: uploads/ and db/ both live on Render's
 * ephemeral disk and are wiped on redeploy, so the email is what survives
 * even if the DB row or resume file does not. Fire-and-forget — resolves,
 * never rejects.
 */
function sendCareerApplicationEmail({ fullName, email, phone, portfolioUrl, intro, position, hasResume }) {
  return new Promise((resolve) => {
    const accessKey = process.env.WEB3FORMS_ACCESS_KEY;
    if (!accessKey) {
      console.warn('WEB3FORMS_ACCESS_KEY not set – skipping career application email');
      return resolve({ skipped: true });
    }

    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const timestamp = new Date().toLocaleString('en-US', {
      dateStyle: 'full',
      timeStyle: 'short',
      timeZone: 'America/New_York'
    });

    const htmlBody = `
      <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#333;">
        <div style="background:#1a1a2e;padding:20px 24px;border-radius:8px 8px 0 0;">
          <h2 style="margin:0;color:#ffffff;font-size:20px;">New Career Application — ${esc(position)}</h2>
        </div>
        <div style="border:1px solid #e0e0e0;border-top:none;padding:24px;border-radius:0 0 8px 8px;">
          <table style="width:100%;border-collapse:collapse;">
            <tr><td style="padding:8px 0;font-weight:bold;color:#555;width:120px;vertical-align:top;">Name:</td><td style="padding:8px 0;">${esc(fullName)}</td></tr>
            <tr><td style="padding:8px 0;font-weight:bold;color:#555;vertical-align:top;">Email:</td><td style="padding:8px 0;">${esc(email)}</td></tr>
            ${phone ? `<tr><td style="padding:8px 0;font-weight:bold;color:#555;vertical-align:top;">Phone:</td><td style="padding:8px 0;">${esc(phone)}</td></tr>` : ''}
            ${portfolioUrl ? `<tr><td style="padding:8px 0;font-weight:bold;color:#555;vertical-align:top;">Portfolio:</td><td style="padding:8px 0;">${esc(portfolioUrl)}</td></tr>` : ''}
            <tr><td style="padding:8px 0;font-weight:bold;color:#555;vertical-align:top;">Resume:</td><td style="padding:8px 0;">${hasResume ? 'Attached in the admin panel — review under Careers.' : 'No resume file was uploaded.'}</td></tr>
            <tr><td style="padding:8px 0;font-weight:bold;color:#555;vertical-align:top;">Introduction:</td><td style="padding:8px 0;white-space:pre-wrap;">${esc(intro)}</td></tr>
            <tr><td style="padding:8px 0;font-weight:bold;color:#555;vertical-align:top;">Submitted:</td><td style="padding:8px 0;">${timestamp}</td></tr>
          </table>
        </div>
        <div style="text-align:center;padding:16px 0;color:#999;font-size:12px;">
          Regent Capital Ventures LLC
        </div>
      </div>
    `.trim();

    const payload = JSON.stringify({
      access_key: accessKey,
      subject: `New Career Application: ${fullName} — ${position}`,
      from_name: fullName || 'Career Applicant',
      email: email,
      cc: 'jatinshekara@gmail.com, sparx.sandeep@gmail.com',
      message: htmlBody
    });

    const https = require('https');
    const options = {
      hostname: 'api.web3forms.com',
      path: '/submit',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }
    };

    const req = https.request(options, (resp) => {
      let body = '';
      resp.on('data', (chunk) => { body += chunk; });
      resp.on('end', () => {
        try {
          const result = JSON.parse(body);
          if (result.success) {
            console.log('Career application email sent successfully');
          } else {
            console.error('Web3Forms API error (career application):', body);
          }
        } catch (e) {
          console.error('Web3Forms response parse error (career application):', body);
        }
        resolve({ sent: true });
      });
    });

    req.on('error', (err) => {
      console.error('Web3Forms request error (career application):', err.message);
      resolve({ error: err.message });
    });

    req.write(payload);
    req.end();
  });
}

// Public: submit a contact / message form.
app.post('/api/messages', (req, res) => {
  try {
    const { name, email, phone, property, subject, message } = req.body || {};
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'A valid email is required' });
    }
    if (!message || !message.trim()) {
      return res.status(400).json({ error: 'Message is required' });
    }
    const stmt = db.prepare(
      'INSERT INTO messages (name, email, phone, property, subject, message) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const r = stmt.run(
      (name || '').trim(),
      email.trim().toLowerCase(),
      (phone || '').trim(),
      (property || '').trim(),
      (subject || '').trim(),
      message.trim()
    );
    res.json({ success: true, id: r.lastInsertRowid });

    // Fire-and-forget: send email notification via Web3Forms.
    sendContactEmail({
      name: (name || '').trim(),
      email: email.trim().toLowerCase(),
      phone: (phone || '').trim(),
      property: (property || '').trim(),
      subject: (subject || '').trim(),
      message: message.trim()
    }).catch(() => {});
  } catch (err) {
    console.error('Message submit error:', err);
    res.status(500).json({ error: 'Failed to save message' });
  }
});

// Admin: list messages, optionally filtered by ?status=
app.get('/api/admin/messages', requireAuth, (req, res) => {
  try {
    const { status } = req.query;
    let q = 'SELECT * FROM messages';
    const p = [];
    if (status && ['unread', 'read', 'replied', 'archived'].includes(status)) {
      q += ' WHERE status = ?';
      p.push(status);
    }
    q += ' ORDER BY created_at DESC';
    res.json(db.prepare(q).all(...p));
  } catch (err) {
    console.error('Messages list error:', err);
    res.status(500).json({ error: 'Failed to load messages' });
  }
});

// Admin: update a message's status and/or reply.
app.patch('/api/admin/messages/:id', requireAuth, (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id || isNaN(id)) return res.status(400).json({ error: 'Invalid message id' });

    const existing = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Message not found' });

    const { status, reply } = req.body || {};
    const validStatuses = ['unread', 'read', 'replied', 'archived'];

    if (status && !validStatuses.includes(status)) {
      return res.status(400).json({ error: `Invalid status. Must be one of: ${validStatuses.join(', ')}` });
    }
    if (!status && reply === undefined) {
      return res.status(400).json({ error: 'Provide status and/or reply to update' });
    }

    const updates = [];
    const params = [];

    if (status) {
      updates.push('status = ?');
      params.push(status);
    }
    if (reply !== undefined) {
      updates.push('reply = ?');
      params.push(reply);
      updates.push("replied_at = datetime('now')");
      // Auto-set status to 'replied' when a reply is added (unless explicitly set otherwise).
      if (!status && reply.trim()) {
        updates.push("status = 'replied'");
      }
    }

    params.push(id);
    db.prepare(`UPDATE messages SET ${updates.join(', ')} WHERE id = ?`).run(...params);

    const updated = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
    res.json({ success: true, message: updated });
  } catch (err) {
    console.error('Message update error:', err);
    res.status(500).json({ error: 'Failed to update message' });
  }
});

// ── PROPERTY MANAGEMENT INQUIRIES ──

// Public: submit a PM inquiry.
app.post('/api/pm/inquire', (req, res) => {
  try {
    const { name, email, phone, property_address, bedrooms, message } = req.body || {};
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'A valid email is required' });
    }
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Name is required' });
    }
    const stmt = db.prepare(
      'INSERT INTO pm_inquiries (name, email, phone, property_address, bedrooms, message) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const r = stmt.run(
      name.trim(),
      email.trim().toLowerCase(),
      (phone || '').trim(),
      (property_address || '').trim(),
      (bedrooms || '').toString().trim(),
      (message || '').trim()
    );
    res.json({ success: true, id: r.lastInsertRowid });

    // Fire-and-forget: send email notification
    sendContactEmail({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      phone: (phone || '').trim(),
      property: (property_address || '').trim(),
      subject: 'Property Management Inquiry',
      message: `New PM inquiry from ${name.trim()}\n\nProperty: ${(property_address || 'Not provided').trim()}\nBedrooms: ${(bedrooms || 'Not specified')}\n\n${(message || '').trim()}`
    }).catch(() => {});
  } catch (err) {
    console.error('PM inquiry submit error:', err);
    res.status(500).json({ error: 'Failed to save inquiry' });
  }
});

// Admin: list PM inquiries.
app.get('/api/admin/pm-inquiries', requireAuth, (req, res) => {
  try {
    const { status } = req.query;
    let q = 'SELECT * FROM pm_inquiries';
    const p = [];
    if (status && ['new', 'contacted', 'archived'].includes(status)) {
      q += ' WHERE status = ?';
      p.push(status);
    }
    q += ' ORDER BY created_at DESC';
    res.json(db.prepare(q).all(...p));
  } catch (err) {
    console.error('PM inquiries list error:', err);
    res.status(500).json({ error: 'Failed to load PM inquiries' });
  }
});

// Admin: update a PM inquiry's status.
app.put('/api/admin/pm-inquiries/:id', requireAuth, (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id || isNaN(id)) return res.status(400).json({ error: 'Invalid inquiry id' });

    const existing = db.prepare('SELECT * FROM pm_inquiries WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Inquiry not found' });

    const { status } = req.body || {};
    const validStatuses = ['new', 'contacted', 'archived'];
    if (!status || !validStatuses.includes(status)) {
      return res.status(400).json({ error: `Status must be one of: ${validStatuses.join(', ')}` });
    }

    db.prepare('UPDATE pm_inquiries SET status = ? WHERE id = ?').run(status, id);
    const updated = db.prepare('SELECT * FROM pm_inquiries WHERE id = ?').get(id);
    res.json({ success: true, inquiry: updated });
  } catch (err) {
    console.error('PM inquiry update error:', err);
    res.status(500).json({ error: 'Failed to update inquiry' });
  }
});

// Regent Inbox product marketing remains at /regent-inbox, with its privacy
// policy at /regent-inbox/privacy. The scripted playground lives at /regent-ai.
app.get(['/regent-inbox', '/regent-inbox/'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'regent-ai.html'));
});
app.get(['/regent-inbox/privacy', '/regent-inbox/privacy/'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'regent-inbox-privacy.html'));
});
app.get(['/regent-ai', '/regent-ai/'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'regent-ai-playground.html'));
});

// Regent Studio: websites, AI automation and custom apps for business owners.
app.get(['/studio', '/studio/'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'studio.html'));
});
// Book a 30-minute Regent Studio demo call; the scoped adapter above serves
// the single-submit page and fixed-event API. See studio-demo.js.
app.get(['/studio/demo', '/book-demo'], (req, res) => res.redirect(301, '/studio/book'));
// Regent Studio privacy policy. Meta lead forms for Studio ads link here.
app.get(['/studio/privacy', '/studio/privacy/'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'studio-privacy.html'));
});

// ── ADMIN: Custom Invoice ──
// Creates a reservation in Guesty with admin-specified pricing. Guesty's Guest
// Invoice feature is then used to send a payment link to the guest.
//   POST { listing, checkIn, checkOut, guests, totalPrice, cleaningFee?,
//          guest: { firstName, lastName, email, phone }, notes? }
app.post('/api/guesty/modify-reservation', async (req, res) => {
  let reqRow = null;
  try {
    const {
      requestId,
      reservationId,
      checkIn,
      checkOut,
      guests,
      cancelOnly,
      amount,
      currency,
    } = req.body || {};

    const id = Number(requestId);

    if (id) {
      reqRow = getByRequestId(id);
    } else if (reservationId) {
      reqRow = getByReservationId(reservationId);
    }

    if (!reqRow) return res.status(404).json({ error: 'Booking request not found' });

    if (!reqRow.guesty_reservation_id) {
      return res.status(400).json({ error: 'No Guesty reservation id on this booking request' });
    }

    const canonical = TRUVI_REQUIRE_CANONICAL_MARKER
      ? await getCanonicalReservationRow(reqRow)
      : null;
    const canonicalStatus = String(
      TRUVI_REQUIRE_CANONICAL_MARKER
        ? canonical?.status || ''
        : reqRow.status || '',
    )
      .trim()
      .toLowerCase();
    const isCanceled = canonicalStatus === 'canceled' || canonicalStatus === 'cancelled';
    const shouldSyncGuesty = canonicalStatus === 'confirmed';
    if (isCanceled) {
      return res.status(409).json({ error: 'Cannot modify a canceled reservation' });
    }

    const updates = {};
    if (checkIn) updates.checkInDateLocalized = checkIn;
    if (checkOut) updates.checkOutDateLocalized = checkOut;
    if (guests) updates.guestsCount = Number(guests);
    if (typeof amount === 'number') updates.total = Number(amount);
    if (typeof currency === 'string') updates.currency = currency.trim().toUpperCase();

    let updatedGuestyReservation = null;

    if (!cancelOnly && (checkIn || checkOut || guests)) {
      if (shouldSyncGuesty) {
        if (process.env.TRUVI_DEBUG === 'true') {
          console.log('Modify reservation payload', {
            reservationId: reqRow.guesty_reservation_id,
            updates,
          });
        }

        updatedGuestyReservation = await guesty.updateReservation(reqRow.guesty_reservation_id, {
          ...updates,
        });
      }
      db.prepare(`
        UPDATE booking_requests
           SET check_in = COALESCE(?, check_in),
               check_out = COALESCE(?, check_out),
               guests = COALESCE(?, guests),
               total = COALESCE(?, total)
         WHERE id = ?
      `).run(
        checkIn || null,
        checkOut || null,
        guests ? Number(guests) : null,
        typeof amount === 'number' ? Number(amount) : null,
        reqRow.id
      );
    }

    upsertTruviQueue(reqRow.id, 'update', {
      reason: 'guesty-modify-request',
      source: 'api.modify',
    });

    res.json({
      success: true,
      requestId: reqRow.id,
      reservationId: reqRow.guesty_reservation_id,
      modification: updatedGuestyReservation || null,
      queueQueued: true,
    });
  } catch (err) {
    const detail =
      err.body?.raw ||
      err.body?.error?.message ||
      err.body?.message ||
      err.message;
    const targetId = reqRow && reqRow.id ? reqRow.id : Number(req.body?.requestId || 0);
    if (targetId) {
      setTruviRequestState(targetId, {
        truvi_provider_status: 'error',
        truvi_provider_error: detail || String(err),
        truvi_last_action: 'modify-error',
      });
    }
    if (err.code === 'NON_CANONICAL_SOURCE') {
      return res.status(400).json({ error: detail || 'Invalid source for protection enrollment', code: 'non_canonical' });
    }
    console.error('Modify reservation error:', err.status || '', err.message, JSON.stringify(err.body || err));
    res.status(502).json({ error: detail || 'Could not modify reservation' });
  }
});

// Cancel a Guesty reservation and queue Truvi cancellation/refund actions.
app.post('/api/guesty/cancel', async (req, res) => {
  try {
    const { requestId, reservationId, reason = 'guest_cancel', requestRefund = true } = req.body || {};

    const id = Number(requestId);
    let reqRow = null;
    if (id) reqRow = getByRequestId(id);
    else if (reservationId) reqRow = getByReservationId(reservationId);

    if (!reqRow) return res.status(404).json({ error: 'Booking request not found' });
    if (!reqRow.guesty_reservation_id) return res.status(400).json({ error: 'No Guesty reservation id on this booking request' });

    const canonical = TRUVI_REQUIRE_CANONICAL_MARKER
      ? await getCanonicalReservationRow(reqRow)
      : null;
    const canonicalStatus = String(
      TRUVI_REQUIRE_CANONICAL_MARKER
        ? canonical?.status || ''
        : reqRow.status || '',
    )
      .trim()
      .toLowerCase();
    const isCanceled = canonicalStatus === 'canceled' || canonicalStatus === 'cancelled';
    if (isCanceled) {
      return res.json({ success: true, status: 'already_canceled', requestId: reqRow.id });
    }

    try {
      await guesty.updateReservationStatus(reqRow.guesty_reservation_id, { status: 'canceled' });
      db.prepare("UPDATE booking_requests SET status='cancelled' WHERE id=?").run(reqRow.id);
    } catch (guestyErr) {
      console.warn('Guesty cancel returned error, continuing with provider cancellation:', guestyErr.message);
      db.prepare("UPDATE booking_requests SET status='cancelled' WHERE id=?").run(reqRow.id);
    }

    if (requestRefund && Number(reqRow.direct_booking) === 1) {
      upsertTruviQueue(reqRow.id, 'refund', { reason, requestRefund });
    } else {
      upsertTruviQueue(reqRow.id, 'cancel', { reason, requestRefund: false });
    }

    res.json({
      success: true,
      requestId: reqRow.id,
      reservationId: reqRow.guesty_reservation_id,
      requestedRefund: !!requestRefund,
    });
  } catch (err) {
    const detail = err.body?.error?.message || err.body?.message || err.message;
    console.error('Cancel reservation error:', err.status || '', err.message);
    res.status(502).json({ error: detail || 'Could not cancel reservation' });
  }
});

// Truvi webhook sink. Keeps provider event stream idempotent and auditable.
app.post('/api/truvi/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    const raw =
      Buffer.isBuffer(req.body)
        ? req.body.toString('utf8')
        : req.body
            ? typeof req.body === 'string'
              ? req.body
              : JSON.stringify(req.body)
            : '';
    const signature = req.get('x-truvi-signature');
    if (!raw) return res.status(400).json({ error: 'Missing webhook payload' });

    const verified = truvi.verifyWebhookSignature(raw, signature, process.env.TRUVI_WEBHOOK_SECRET || '');
    if (!verified.ok) {
      if (process.env.TRUVI_DEBUG === 'true') {
        console.error('Webhook signature check failed', {
          header: signature,
          secret: process.env.TRUVI_WEBHOOK_SECRET || '',
          bodyPreview: raw.slice(0, 200),
        });
      }
      return res.status(401).json({ error: 'Invalid webhook signature', reason: verified.reason });
    }

    const payload = parseJsonSafely(raw);
    if (!payload) return res.status(400).json({ error: 'Invalid JSON payload' });

    const eventId = truvi.extractEventId(payload) || `no-id-${Date.now()}`;
    const eventType = payload.type || payload.eventType || 'unknown';
    const reservationId = payload.data?.reservationId || payload.reservationId;
    const policyId = payload.data?.policyId || payload.policyId;

    const reqRow = reservationId ? getByReservationId(reservationId) : null;
    const bookingRequestId = reqRow ? reqRow.id : payload.data?.requestId || null;

    const inserted = db.prepare(`
      INSERT OR IGNORE INTO truvi_webhook_events (booking_request_id, event_id, event_type, payload_json)
      VALUES (?, ?, ?, ?)
    `).run(bookingRequestId, eventId, eventType, raw);

    if (!inserted.changes) {
      return res.json({ success: true, duplicate: true, eventId });
    }

    if (bookingRequestId && reqRow) {
      if (eventType.startsWith('policy.')) {
        if (eventType.includes('activated') || eventType.includes('created') || eventType.includes('updated')) {
          setTruviRequestState(reqRow.id, {
            truvi_provider_status: truvi.normalizeStatus('activated'),
            truvi_provider_error: null,
            truvi_last_action: eventType,
          });
        }
        if (eventType.includes('cancel')) {
          if (TRUVI_REQUIRE_CANONICAL_MARKER) {
            const canonical = await getCanonicalReservationRow(reqRow);
            if (canonical && String(canonical.status || '').toLowerCase() === 'canceled') {
              setTruviRequestState(reqRow.id, {
                truvi_provider_status: 'cancelled',
                truvi_last_action: eventType,
              });
            }
          } else {
            setTruviRequestState(reqRow.id, {
              truvi_provider_status: 'cancelled',
              truvi_last_action: eventType,
            });
          }
        }
        if (eventType.includes('refund')) {
          const canonical = await getCanonicalReservationRow(reqRow);
          setTruviRequestState(reqRow.id, {
            truvi_provider_status: 'refunded',
            truvi_last_action: eventType,
            truvi_provider_error: null,
          });
        }
        if (eventType.includes('failed')) {
          upsertTruviQueue(reqRow.id, 'enroll', { reason: 'webhook_failure_retry', source: eventId });
        }
      }

      if (policyId) {
        db.prepare('UPDATE booking_requests SET truvi_provider_policy_id = ? WHERE id = ?').run(policyId, reqRow.id);
      }

      db.prepare(`
        INSERT INTO truvi_audit_log (booking_request_id, action, status, details, payload_json)
        VALUES (?, ?, ?, ?, ?)
      `).run(reqRow.id, 'webhook', 'received', eventType, raw);
    }

    res.json({ success: true, eventId, eventType });
  } catch (err) {
    console.error('Truvi webhook error:', err.message);
    res.status(400).json({ error: err.message || 'Webhook processing failed' });
  }
});

app.get('/api/admin/truvi/queue', requireAuth, (req, res) => {
  const limit = Math.max(1, Math.min(500, parseInt(req.query.limit, 10) || 100));
  const rows = db.prepare(`
    SELECT q.*, br.guesty_reservation_id, br.guest_name, br.guest_email, br.listing_id, br.status AS booking_status
      FROM truvi_action_queue q
      LEFT JOIN booking_requests br ON br.id = q.booking_request_id
     ORDER BY q.created_at DESC
     LIMIT ?
  `).all(limit);

  const events = db.prepare(`
    SELECT e.*, br.guesty_reservation_id, br.guest_name
      FROM truvi_webhook_events e
      LEFT JOIN booking_requests br ON br.id = e.booking_request_id
     ORDER BY e.created_at DESC
     LIMIT ?
  `).all(limit);

  res.json({
    queue: rows,
    events,
  });
});

app.post('/api/admin/truvi/retry', requireAuth, async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(100, parseInt(req.body?.limit || 20, 10) || TRUVI_WORKER_BATCH_SIZE));
    const result = await processTruviQueue(limit);
    res.json({ success: true, ...result });
  } catch (err) {
    console.error('Truvi retry error:', err);
    res.status(500).json({ error: err.message || 'Retry processing failed' });
  }
});

app.post('/api/admin/truvi/reconcile', requireAuth, async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(200, parseInt(req.body?.limit || 200, 10) || 200));
    const rows = db.prepare(`
      SELECT *
        FROM booking_requests
       WHERE direct_booking = 1
         AND protection_plan_amount IS NOT NULL
         AND guesty_reservation_id IS NOT NULL
       ORDER BY created_at DESC
       LIMIT ?
    `).all(limit);

    const results = [];
    for (const row of rows) {
      results.push({ requestId: row.id, request: await reconcileTruviBooking(row) });
    }

    const queued = db.prepare(`
      SELECT COUNT(*) as c FROM truvi_action_queue WHERE status = 'pending'
    `).get().c;

    res.json({ success: true, processed: rows.length, queued, results });
  } catch (err) {
    console.error('Truvi reconcile error:', err);
    res.status(500).json({ error: err.message || 'Reconciliation failed' });
  }
});

app.get('/api/admin/truvi/audit/:requestId', requireAuth, (req, res) => {
  try {
    const requestId = Number(req.params.requestId);
    if (!requestId) return res.status(400).json({ error: 'Invalid request id' });
    const reqRow = getByRequestId(requestId);
    if (!reqRow) return res.status(404).json({ error: 'Booking request not found' });

    const audit = db.prepare(`
      SELECT * FROM truvi_audit_log
       WHERE booking_request_id = ?
       ORDER BY created_at DESC
    `).all(requestId);

    const queue = db.prepare(`
      SELECT * FROM truvi_action_queue
       WHERE booking_request_id = ?
       ORDER BY created_at DESC
    `).all(requestId);

    res.json({ request: reqRow, audit, queue });
  } catch (err) {
    console.error('Truvi audit read error:', err);
    res.status(500).json({ error: 'Failed to load Truvi audit data' });
  }
});

// ── ADMIN: Custom Invoice ──
// Creates a reservation in Guesty with admin-specified pricing. Guesty's Guest
// Invoice feature is then used to send a payment link to the guest.
//   POST { listing, checkIn, checkOut, guests, totalPrice, cleaningFee?,
//          guest: { firstName, lastName, email, phone }, notes? }
app.post('/api/admin/custom-invoice', requireAuth, async (req, res) => {
  try {
    const { listing, checkIn, checkOut, totalPrice, cleaningFee, notes, guest } = req.body || {};
    const guests = Math.max(1, parseInt(req.body?.guests, 10) || 1);
    const listingId = guesty.resolveListingId(listing);
    if (!listingId) return res.status(400).json({ error: 'Unknown listing' });
    if (!isValidDate(checkIn) || !isValidDate(checkOut) || checkOut <= checkIn) {
      return res.status(400).json({ error: 'Invalid dates' });
    }
    const price = parseFloat(totalPrice);
    if (!price || price <= 0) return res.status(400).json({ error: 'A valid total price is required' });

    const g = sanitizeGuestPayload(guest || {});
    if (!g.email.includes('@')) return res.status(400).json({ error: 'A valid guest email is required' });
    if (!g.firstName) return res.status(400).json({ error: 'Guest first name is required' });
    if (!g.lastName) return res.status(400).json({ error: 'Guest last name is required' });

    const meta = Object.values(guesty.LISTINGS).find(l => l.id === listingId);
    const nights = guesty.countNights(checkIn, checkOut);

    // 1. Create guest in Guesty
    const guestResult = await guesty.createGuest(g);
    const guestId = guestResult._id || guestResult.id;

    // 2. Create reservation with custom pricing (status: reserved = booking request,
    //    guest will pay via Guesty Invoice which triggers auto-confirm)
    const moneyObj = { fareAccommodation: price };
    const reservation = await guesty.createReservation({
      listingId,
      checkIn,
      checkOut,
      guests,
      guestId,
      status: 'reserved',
      money: moneyObj,
    });
    const reservationId = reservation._id || reservation.reservationId || reservation.id;

    // 3. Save to local DB for admin tracking
    const row = db.prepare(`
      INSERT INTO booking_requests
        (listing_id, listing_name, guest_name, guest_email, guest_phone,
         check_in, check_out, guests, nights, total, currency, quote_id,
         guesty_reservation_id, status, message)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(
      listingId,
      meta ? meta.name : '',
      `${g.firstName} ${g.lastName}`.trim(),
      g.email,
      g.phone,
      checkIn,
      checkOut,
      guests,
      nights,
      price,
      'USD',
      'custom-invoice',
      reservationId || null,
      'requested',
      (notes || 'Custom invoice created from admin').trim()
    );

    const requestId = row.lastInsertRowid;
    const truviDecision = getTruviProtectionDecision(req, 'manual-admin');
    persistTruviProtectionDecision(requestId, truviDecision, truviDecision.inferredSource);

    const bookingReq = getByRequestId(requestId);
    if (bookingReq && Number(bookingReq.direct_booking) === 1 && reservationId) {
      upsertTruviQueue(requestId, 'enroll', { source: 'custom-invoice-created' });
    }

    res.json({
      success: true,
      requestId,
      reservationId,
      guestId,
      nights,
      total: price,
      note: 'Reservation created in Guesty. Send the Guest Invoice from Guesty dashboard to collect payment.',
      truviProtection: {
        enabled: truviDecision.eligible,
        amount: truviDecision.eligible ? TRUVI_PLAN_AMOUNT : null,
        planName: truviDecision.eligible ? TRUVI_PLAN_NAME : null,
        coverageLimit: truviDecision.eligible ? TRUVI_PLAN_COVERAGE_LIMIT : null,
        reason: truviDecision.reason,
        domain: truviDecision.host,
      },
    });
  } catch (err) {
    const detail = err.body?.error?.message || err.body?.message || err.message;
    console.error('Custom invoice error:', err.status || '', err.message);
    if (err.status === 400 && detail) return res.status(400).json({ error: detail });
    if (err.status === 409) return res.status(409).json({ error: detail || 'Dates are not available' });
    res.status(502).json({ error: detail || 'Could not create custom invoice' });
  }
});

// ── ADMIN ──
app.get('/api/admin/booking-requests', requireAuth, (req, res) => {
  res.json(db.prepare('SELECT * FROM booking_requests ORDER BY created_at DESC').all());
});

// Alias so the bookings list is also available at /api/admin/bookings.
app.get('/api/admin/bookings', requireAuth, (req, res) => {
  res.json(db.prepare('SELECT * FROM booking_requests ORDER BY created_at DESC').all());
});

app.get('/api/admin/submissions', requireAuth, (req, res) => {
  const { status } = req.query;
  let q = 'SELECT * FROM submissions';
  const p = [];
  if (status && status !== 'all') { q += ' WHERE status = ?'; p.push(status); }
  q += ' ORDER BY created_at DESC';
  res.json(db.prepare(q).all(...p));
});

app.post('/api/admin/update', requireAuth, (req, res) => {
  const { id, status, notes } = req.body;
  if (!id || !status) return res.status(400).json({ error: 'id and status required' });
  db.prepare("UPDATE submissions SET status = ?, notes = COALESCE(?, notes), processed_at = datetime('now') WHERE id = ?")
    .run(status, notes || null, id);
  res.json({ success: true });
});

app.delete('/api/admin/delete/:id', requireAuth, (req, res) => {
  const sub = db.prepare('SELECT proof_filename FROM submissions WHERE id = ?').get(req.params.id);
  if (sub && sub.proof_filename) {
    const fp = path.join('uploads', sub.proof_filename);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  }
  db.prepare('DELETE FROM submissions WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

app.get('/api/admin/stats', requireAuth, (req, res) => {
  const total = db.prepare('SELECT COUNT(*) as c FROM submissions').get().c;
  const g = (s) => db.prepare('SELECT COUNT(*) as c FROM submissions WHERE status = ?').get(s).c;
  res.json({ total, pending: g('pending'), sent: g('sent'), rejected: g('rejected'), approved: g('approved') });
});

// ── ADMIN: Dashboard ──
app.get('/api/admin/dashboard', requireAuth, async (req, res) => {
  try {
    const now = new Date();
    const weekAgo = new Date(now - 7 * 86400000).toISOString();
    const monthAgo = new Date(now - 30 * 86400000).toISOString();

    const messagesWeek = db.prepare("SELECT COUNT(*) as c FROM messages WHERE created_at >= ?").get(weekAgo).c;
    const messagesMonth = db.prepare("SELECT COUNT(*) as c FROM messages WHERE created_at >= ?").get(monthAgo).c;
    const messagesUnread = db.prepare("SELECT COUNT(*) as c FROM messages WHERE status = 'unread'").get().c;
    const totalMessages = db.prepare("SELECT COUNT(*) as c FROM messages").get().c;

    const totalBookings = db.prepare("SELECT COUNT(*) as c FROM booking_requests").get().c;
    const confirmedBookings = db.prepare("SELECT COUNT(*) as c FROM booking_requests WHERE status = 'confirmed'").get().c;
    const pendingBookings = db.prepare("SELECT COUNT(*) as c FROM booking_requests WHERE status = 'requested'").get().c;
    const revenue = db.prepare("SELECT COALESCE(SUM(total), 0) as r FROM booking_requests WHERE status = 'confirmed'").get().r;

    const totalReviews = db.prepare("SELECT COUNT(*) as c FROM reviews").get().c;
    const pendingGiftCards = db.prepare("SELECT COUNT(*) as c FROM reviews WHERE gift_card_sent = 0").get().c;

    // Recent activity
    const recentMessages = db.prepare("SELECT id, name, email, subject, property, status, created_at FROM messages ORDER BY created_at DESC LIMIT 5").all();
    const recentBookings = db.prepare("SELECT id, guest_name, listing_name, check_in, check_out, total, status, created_at FROM booking_requests ORDER BY created_at DESC LIMIT 5").all();
    const recentReviews = db.prepare("SELECT id, guest_name, property_slug, rating, gift_card_sent, created_at FROM reviews ORDER BY created_at DESC LIMIT 5").all();

    // Guesty live revenue data (best-effort — doesn't block the dashboard)
    let guestyRevenue = null;
    try {
      const today = new Date().toISOString().slice(0, 10);
      const yearStart = today.slice(0, 4) + '-01-01';
      const monthStart = today.slice(0, 7) + '-01';
      const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      const monthEnd = new Date(nextMonth - 86400000).toISOString().slice(0, 10);
      const yearEnd = today.slice(0, 4) + '-12-31';

      // Fetch confirmed/checked-in reservations for the year
      const yearData = await guesty.getReservations({
        from: yearStart, to: yearEnd, limit: 100,
      });
      const allRes = yearData.reservations || [];

      // Aggregate
      let totalRevYTD = 0, totalRevMonth = 0;
      let totalPaidYTD = 0, totalPaidMonth = 0;
      let upcomingCheckins = 0, activeStays = 0;
      let occupiedNightsMonth = 0;
      const upcomingList = [];
      const resByProperty = {};

      for (const r of allRes) {
        const ci = r.checkInDateLocalized || '';
        const co = r.checkOutDateLocalized || '';
        const payout = r.money?.hostPayout || r.money?.fareAccommodation || 0;
        const paid = r.money?.totalPaid || 0;
        const status = r.status || '';
        const listingTitle = r.listing?.title || r.listing?.nickname || 'Unknown';
        const isConfirmed = ['confirmed', 'checked_in', 'checked_out'].includes(status);

        if (isConfirmed) {
          totalRevYTD += payout;
          totalPaidYTD += paid;

          if (ci >= monthStart && ci <= monthEnd) {
            totalRevMonth += payout;
            totalPaidMonth += paid;
            occupiedNightsMonth += r.nightsCount || 0;
          }

          // Aggregate by property
          if (!resByProperty[listingTitle]) resByProperty[listingTitle] = { revenue: 0, bookings: 0, nights: 0 };
          resByProperty[listingTitle].revenue += payout;
          resByProperty[listingTitle].bookings += 1;
          resByProperty[listingTitle].nights += r.nightsCount || 0;
        }

        // Upcoming check-ins (next 7 days)
        if (ci >= today && ci <= new Date(now.getTime() + 7 * 86400000).toISOString().slice(0, 10) && status !== 'canceled') {
          upcomingCheckins++;
          upcomingList.push({
            guest: r.guest ? `${r.guest.firstName || ''} ${r.guest.lastName || ''}`.trim() : 'Guest',
            guestEmail: r.guest?.email || '',
            guestPhone: r.guest?.phone || '',
            property: listingTitle,
            checkIn: ci,
            checkOut: co,
            nights: r.nightsCount || 0,
            guests: r.guestsCount || 0,
            payout,
            paid,
            balanceDue: r.money?.balanceDue || 0,
            status,
            confirmationCode: r.confirmationCode || '',
          });
        }

        // Currently active
        if (ci <= today && co > today && ['confirmed', 'checked_in'].includes(status)) {
          activeStays++;
        }
      }

      // Occupancy rate: (occupied nights / total possible nights this month)
      const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      const totalPossibleNights = Object.keys(guesty.LISTINGS).length * daysInMonth;
      const occupancyRate = totalPossibleNights > 0 ? Math.round((occupiedNightsMonth / totalPossibleNights) * 100) : 0;

      guestyRevenue = {
        yearToDate: totalRevYTD,
        monthToDate: totalRevMonth,
        paidYTD: totalPaidYTD,
        paidMonth: totalPaidMonth,
        outstandingBalance: totalRevYTD - totalPaidYTD,
        upcomingCheckins,
        activeStays,
        upcoming: upcomingList.sort((a, b) => a.checkIn.localeCompare(b.checkIn)),
        occupancyRate,
        totalReservations: allRes.filter(r => ['confirmed', 'checked_in', 'checked_out'].includes(r.status)).length,
        byProperty: Object.entries(resByProperty).map(([name, d]) => ({ name, ...d })).sort((a, b) => b.revenue - a.revenue),
      };
    } catch (gErr) {
      console.warn('Dashboard Guesty revenue fetch failed (non-fatal):', gErr.message);
    }

    res.json({
      messages: { total: totalMessages, week: messagesWeek, month: messagesMonth, unread: messagesUnread },
      bookings: { total: totalBookings, confirmed: confirmedBookings, pending: pendingBookings, revenue },
      reviews: { total: totalReviews, pendingGiftCards },
      recent: { messages: recentMessages, bookings: recentBookings, reviews: recentReviews },
      guesty: guestyRevenue,
    });
  } catch (err) {
    console.error('Dashboard error:', err);
    res.status(500).json({ error: 'Failed to load dashboard data' });
  }
});

// ── ADMIN: Delete message ──
app.delete('/api/admin/messages/:id', requireAuth, (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id || isNaN(id)) return res.status(400).json({ error: 'Invalid message id' });
    db.prepare('DELETE FROM messages WHERE id = ?').run(id);
    res.json({ success: true });
  } catch (err) {
    console.error('Message delete error:', err);
    res.status(500).json({ error: 'Failed to delete message' });
  }
});

// ── ADMIN: Reviews CRUD ──
app.get('/api/admin/reviews', requireAuth, (req, res) => {
  try {
    const { property, rating, gift_card } = req.query;
    let q = 'SELECT * FROM reviews';
    const conditions = [];
    const params = [];
    if (property) { conditions.push('property_slug = ?'); params.push(property); }
    if (rating) { conditions.push('rating = ?'); params.push(parseInt(rating, 10)); }
    if (gift_card === 'sent') { conditions.push('gift_card_sent = 1'); }
    else if (gift_card === 'pending') { conditions.push('gift_card_sent = 0'); }
    if (conditions.length) q += ' WHERE ' + conditions.join(' AND ');
    q += ' ORDER BY created_at DESC';
    res.json(db.prepare(q).all(...params));
  } catch (err) {
    console.error('Reviews list error:', err);
    res.status(500).json({ error: 'Failed to load reviews' });
  }
});

// Review photo upload
const reviewUpload = multer({
  storage: multer.diskStorage({
    destination: './uploads/',
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `review-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
    }
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['.jpg','.jpeg','.png','.gif','.webp','.heic'].includes(path.extname(file.originalname).toLowerCase());
    cb(null, ok);
  }
});

app.post('/api/admin/reviews', requireAuth, reviewUpload.single('photo'), (req, res) => {
  try {
    const { guest_name, guest_email, property_slug, rating, review_text, gift_card_sent, gift_card_amount, gift_card_type, gift_card_date } = req.body || {};
    if (!guest_name || !guest_name.trim()) return res.status(400).json({ error: 'Guest name is required' });

    const photo_path = req.file ? req.file.filename : '';
    const stmt = db.prepare(`
      INSERT INTO reviews (guest_name, guest_email, property_slug, rating, review_text, photo_path, gift_card_sent, gift_card_amount, gift_card_type, gift_card_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const r = stmt.run(
      guest_name.trim(),
      (guest_email || '').trim(),
      (property_slug || '').trim(),
      parseInt(rating, 10) || 5,
      (review_text || '').trim(),
      photo_path,
      gift_card_sent === 'true' || gift_card_sent === '1' ? 1 : 0,
      parseFloat(gift_card_amount) || 0,
      (gift_card_type || '').trim(),
      (gift_card_date || '').trim()
    );
    res.json({ success: true, id: r.lastInsertRowid });
  } catch (err) {
    console.error('Review create error:', err);
    res.status(500).json({ error: 'Failed to create review' });
  }
});

app.patch('/api/admin/reviews/:id', requireAuth, (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id || isNaN(id)) return res.status(400).json({ error: 'Invalid review id' });

    const existing = db.prepare('SELECT * FROM reviews WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Review not found' });

    const fields = ['guest_name', 'guest_email', 'property_slug', 'rating', 'review_text', 'gift_card_sent', 'gift_card_amount', 'gift_card_type', 'gift_card_date'];
    const updates = [];
    const params = [];

    for (const f of fields) {
      if (req.body[f] !== undefined) {
        updates.push(`${f} = ?`);
        if (f === 'rating') params.push(parseInt(req.body[f], 10) || 5);
        else if (f === 'gift_card_sent') params.push(req.body[f] ? 1 : 0);
        else if (f === 'gift_card_amount') params.push(parseFloat(req.body[f]) || 0);
        else params.push(req.body[f]);
      }
    }

    if (!updates.length) return res.status(400).json({ error: 'No fields to update' });

    params.push(id);
    db.prepare(`UPDATE reviews SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    res.json({ success: true, review: db.prepare('SELECT * FROM reviews WHERE id = ?').get(id) });
  } catch (err) {
    console.error('Review update error:', err);
    res.status(500).json({ error: 'Failed to update review' });
  }
});

app.delete('/api/admin/reviews/:id', requireAuth, (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const review = db.prepare('SELECT photo_path FROM reviews WHERE id = ?').get(id);
    if (review && review.photo_path) {
      const fp = path.join('uploads', review.photo_path);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    }
    db.prepare('DELETE FROM reviews WHERE id = ?').run(id);
    res.json({ success: true });
  } catch (err) {
    console.error('Review delete error:', err);
    res.status(500).json({ error: 'Failed to delete review' });
  }
});

// ── ADMIN: Price Overrides ──
app.get('/api/admin/price-overrides', requireAuth, (req, res) => {
  try {
    const { property } = req.query;
    let q = 'SELECT * FROM price_overrides';
    const params = [];
    if (property) { q += ' WHERE property_slug = ?'; params.push(property); }
    q += ' ORDER BY start_date ASC';
    res.json(db.prepare(q).all(...params));
  } catch (err) {
    console.error('Price overrides list error:', err);
    res.status(500).json({ error: 'Failed to load price overrides' });
  }
});

app.post('/api/admin/price-overrides', requireAuth, (req, res) => {
  try {
    const { property_slug, override_price, start_date, end_date, label } = req.body || {};
    if (!property_slug) return res.status(400).json({ error: 'Property is required' });
    if (!override_price || isNaN(parseFloat(override_price))) return res.status(400).json({ error: 'Valid price is required' });
    if (!start_date || !end_date) return res.status(400).json({ error: 'Start and end dates are required' });

    const stmt = db.prepare('INSERT INTO price_overrides (property_slug, override_price, start_date, end_date, label) VALUES (?, ?, ?, ?, ?)');
    const r = stmt.run(property_slug, parseFloat(override_price), start_date, end_date, (label || '').trim());
    res.json({ success: true, id: r.lastInsertRowid });
  } catch (err) {
    console.error('Price override create error:', err);
    res.status(500).json({ error: 'Failed to create price override' });
  }
});

app.put('/api/admin/price-overrides/:id', requireAuth, (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id || isNaN(id)) return res.status(400).json({ error: 'Invalid override id' });

    const { override_price, start_date, end_date, label } = req.body || {};
    const updates = [];
    const params = [];

    if (override_price !== undefined) { updates.push('override_price = ?'); params.push(parseFloat(override_price)); }
    if (start_date) { updates.push('start_date = ?'); params.push(start_date); }
    if (end_date) { updates.push('end_date = ?'); params.push(end_date); }
    if (label !== undefined) { updates.push('label = ?'); params.push(label); }

    if (!updates.length) return res.status(400).json({ error: 'No fields to update' });

    params.push(id);
    db.prepare(`UPDATE price_overrides SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    res.json({ success: true });
  } catch (err) {
    console.error('Price override update error:', err);
    res.status(500).json({ error: 'Failed to update price override' });
  }
});

app.delete('/api/admin/price-overrides/:id', requireAuth, (req, res) => {
  try {
    db.prepare('DELETE FROM price_overrides WHERE id = ?').run(parseInt(req.params.id, 10));
    res.json({ success: true });
  } catch (err) {
    console.error('Price override delete error:', err);
    res.status(500).json({ error: 'Failed to delete price override' });
  }
});

// ── ADMIN: Property Overrides ──
app.get('/api/admin/properties', requireAuth, async (req, res) => {
  try {
    const guesty = require('./guesty');
    const listings = await guesty.getListings();
    const overrides = db.prepare('SELECT * FROM property_overrides').all();
    const overrideMap = {};
    overrides.forEach(o => { overrideMap[o.property_slug] = o; });

    const properties = listings.map(l => ({
      ...l,
      overrides: overrideMap[l.slug] || null
    }));
    res.json(properties);
  } catch (err) {
    console.error('Properties list error:', err);
    res.status(500).json({ error: 'Failed to load properties' });
  }
});

app.put('/api/admin/properties/:slug', requireAuth, (req, res) => {
  try {
    const slug = req.params.slug;
    const { display_name, description, tagline, featured_amenities, category_badge, sort_order, visible } = req.body || {};

    const existing = db.prepare('SELECT * FROM property_overrides WHERE property_slug = ?').get(slug);
    if (existing) {
      db.prepare(`
        UPDATE property_overrides SET
          display_name = COALESCE(?, display_name),
          description = COALESCE(?, description),
          tagline = COALESCE(?, tagline),
          featured_amenities = COALESCE(?, featured_amenities),
          category_badge = COALESCE(?, category_badge),
          sort_order = COALESCE(?, sort_order),
          visible = COALESCE(?, visible),
          updated_at = datetime('now')
        WHERE property_slug = ?
      `).run(
        display_name ?? null, description ?? null, tagline ?? null,
        featured_amenities ?? null, category_badge ?? null,
        sort_order !== undefined ? sort_order : null,
        visible !== undefined ? (visible ? 1 : 0) : null,
        slug
      );
    } else {
      db.prepare(`
        INSERT INTO property_overrides (property_slug, display_name, description, tagline, featured_amenities, category_badge, sort_order, visible)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        slug,
        display_name || '', description || '', tagline || '',
        featured_amenities || '', category_badge || '',
        sort_order || 0, visible !== undefined ? (visible ? 1 : 0) : 1
      );
    }
    const updated = db.prepare('SELECT * FROM property_overrides WHERE property_slug = ?').get(slug);
    res.json({ success: true, overrides: updated });
  } catch (err) {
    console.error('Property override update error:', err);
    res.status(500).json({ error: 'Failed to update property' });
  }
});

// ── ADMIN: Settings ──
app.get('/api/admin/settings', requireAuth, (req, res) => {
  try {
    const rows = db.prepare('SELECT * FROM settings').all();
    const settings = {};
    rows.forEach(r => { settings[r.key] = r.value; });
    res.json(settings);
  } catch (err) {
    console.error('Settings load error:', err);
    res.status(500).json({ error: 'Failed to load settings' });
  }
});

app.put('/api/admin/settings', requireAuth, (req, res) => {
  try {
    const updates = req.body || {};
    const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    const allowed = [
      'contact_email', 'contact_phone', 'maintenance_mode', 'announcement_banner',
      'hero_headline', 'hero_subheadline', 'footer_text',
      'social_instagram', 'social_facebook', 'social_tiktok',
      'booking_cta_text', 'min_nights_override', 'checkout_message',
    ];
    for (const [key, value] of Object.entries(updates)) {
      if (allowed.includes(key)) {
        stmt.run(key, String(value));
      }
    }
    res.json({ success: true });
  } catch (err) {
    console.error('Settings update error:', err);
    res.status(500).json({ error: 'Failed to update settings' });
  }
});

// ── ADMIN: Listings data for pricing page ──
app.get('/api/admin/listings', requireAuth, async (req, res) => {
  try {
    const guesty = require('./guesty');
    const listings = await guesty.getListings();
    res.json(listings);
  } catch (err) {
    console.error('Admin listings error:', err);
    res.status(500).json({ error: 'Failed to load listings' });
  }
});

// ── Cache refresh (admin only) ──
// POST /api/admin/clear-cache — clears all Guesty caches so changes
// made in the Guesty dashboard are reflected on the website immediately.
app.post('/api/admin/clear-cache', requireAuth, (req, res) => {
  guesty.clearAllCaches();
  res.json({ ok: true, message: 'All Guesty caches cleared. Next request will fetch fresh data.' });
});

// ── PUBLIC: Site settings (non-sensitive fields only) ──
// The main site fetches these to reflect admin-configured values.
app.get('/api/site-settings', (req, res) => {
  try {
    const rows = db.prepare('SELECT * FROM settings').all();
    const all = {};
    rows.forEach(r => { all[r.key] = r.value; });
    // Only expose non-sensitive keys
    const publicKeys = [
      'contact_email', 'contact_phone', 'maintenance_mode', 'announcement_banner',
      'hero_headline', 'hero_subheadline', 'footer_text',
      'social_instagram', 'social_facebook', 'social_tiktok',
      'booking_cta_text', 'min_nights_override', 'checkout_message',
    ];
    const result = {};
    publicKeys.forEach(k => { if (all[k] !== undefined) result[k] = all[k]; });
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
    res.json(result);
  } catch (err) {
    console.error('Public settings error:', err);
    res.status(500).json({});
  }
});

// ── EVENTS (Ticketmaster Discovery API proxy with 6-hour cache) ──

const eventsCache = new Map(); // key: "lat,lng,radius" → { ts, data }
const EVENTS_CACHE_TTL = 6 * 60 * 60 * 1000; // 6 hours

app.get('/api/events', async (req, res) => {
  try {
    const lat = parseFloat(req.query.lat);
    const lng = parseFloat(req.query.lng);
    const radius = parseInt(req.query.radius, 10) || 25;

    if (isNaN(lat) || isNaN(lng)) {
      return res.status(400).json({ error: 'lat and lng are required' });
    }

    const key = `${lat.toFixed(2)},${lng.toFixed(2)},${radius}`;
    const cached = eventsCache.get(key);
    if (cached && Date.now() - cached.ts < EVENTS_CACHE_TTL) {
      return res.json({ events: cached.data, cached: true });
    }

    const apiKey = process.env.TICKETMASTER_API_KEY;
    if (!apiKey) {
      // No API key configured — return curated sample events
      return res.json({ events: getSampleEvents(lat, lng), sample: true });
    }

    const url = `https://app.ticketmaster.com/discovery/v2/events.json?apikey=${apiKey}&latlong=${lat},${lng}&radius=${radius}&unit=miles&size=20&sort=date,asc&startDateTime=${new Date().toISOString().slice(0, 19)}Z`;

    const https = require('https');
    const data = await new Promise((resolve, reject) => {
      https.get(url, resp => {
        let body = '';
        resp.on('data', chunk => body += chunk);
        resp.on('end', () => {
          try {
            const json = JSON.parse(body);
            if (json._embedded && json._embedded.events) {
              const events = json._embedded.events.map(e => ({
                id: e.id,
                name: e.name,
                date: e.dates?.start?.localDate || '',
                time: e.dates?.start?.localTime || '',
                venue: e._embedded?.venues?.[0]?.name || '',
                city: e._embedded?.venues?.[0]?.city?.name || '',
                category: e.classifications?.[0]?.segment?.name || 'Event',
                subcategory: e.classifications?.[0]?.genre?.name || '',
                // Best available art: largest 16:9 (matches the card crop),
                // else the largest image of any ratio. TM virtually always
                // supplies images, so cards get real photos, not placeholders.
                image: (() => {
                  const imgs = Array.isArray(e.images) ? e.images.filter(i => i && i.url) : [];
                  if (!imgs.length) return '';
                  const wide = imgs.filter(i => i.ratio === '16_9').sort((a, b) => (b.width || 0) - (a.width || 0));
                  if (wide.length) return wide[0].url;
                  return imgs.slice().sort((a, b) => (b.width || 0) - (a.width || 0))[0].url;
                })(),
                url: e.url || '',
                lat: parseFloat(e._embedded?.venues?.[0]?.location?.latitude) || null,
                lng: parseFloat(e._embedded?.venues?.[0]?.location?.longitude) || null,
                priceRange: e.priceRanges?.[0] ? {
                  min: e.priceRanges[0].min,
                  max: e.priceRanges[0].max,
                  currency: e.priceRanges[0].currency
                } : null
              }));
              resolve(events);
            } else {
              resolve([]);
            }
          } catch (parseErr) {
            reject(new Error('Failed to parse Ticketmaster response'));
          }
        });
        resp.on('error', reject);
      }).on('error', reject);
    });

    eventsCache.set(key, { ts: Date.now(), data });
    res.json({ events: data, cached: false });
  } catch (err) {
    console.error('Events API error:', err.message);
    // Fallback to sample events on any error
    const lat = parseFloat(req.query.lat) || 32.85;
    const lng = parseFloat(req.query.lng) || -96.94;
    res.json({ events: getSampleEvents(lat, lng), sample: true });
  }
});

// Curated sample events for when the API key is missing or API is down.
// South of Waco is Houston east of College Station and Austin west of it;
// everything else is DFW.
function getSampleEvents(lat, lng) {
  const now = new Date();
  const makeDate = (daysAhead) => {
    const d = new Date(now);
    d.setDate(d.getDate() + daysAhead);
    return d.toISOString().slice(0, 10);
  };
  if (lat < 31.5 && lng > -96.3) {
    return [
      { id:'h1', name:'Live at 713 Music Hall — Concert Night', date:makeDate(2), time:'20:00:00', venue:'713 Music Hall', city:'Houston', category:'Music', subcategory:'Rock', image:'https://images.unsplash.com/photo-1470229722913-7c0e2dbbafd3?w=640&q=80', url:'https://www.713musichall.com', lat:29.7655, lng:-95.3664, priceRange:{min:35,max:120,currency:'USD'} },
      { id:'h2', name:'Houston Dynamo FC Home Match', date:makeDate(4), time:'19:30:00', venue:'Shell Energy Stadium', city:'Houston', category:'Sports', subcategory:'Soccer', image:'https://images.unsplash.com/photo-1574629810360-7efbbe195018?w=640&q=80', url:'https://www.houstondynamofc.com', lat:29.7522, lng:-95.3524, priceRange:{min:25,max:140,currency:'USD'} },
      { id:'h3', name:'Live at Toyota Center', date:makeDate(6), time:'19:00:00', venue:'Toyota Center', city:'Houston', category:'Music', subcategory:'Pop', image:'https://images.unsplash.com/photo-1571902943202-507ec2618e8f?w=640&q=80', url:'https://www.toyotacenter.com', lat:29.7508, lng:-95.3621, priceRange:{min:45,max:250,currency:'USD'} },
      { id:'h4', name:'Alley Theatre: Mainstage Performance', date:makeDate(1), time:'19:30:00', venue:'Alley Theatre', city:'Houston', category:'Arts & Theatre', subcategory:'Theatre', image:'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=640&q=80', url:'https://www.alleytheatre.org', lat:29.7616, lng:-95.3653, priceRange:{min:30,max:95,currency:'USD'} },
      { id:'h5', name:'Urban Harvest Farmers Market', date:makeDate(3), time:'08:00:00', venue:'St. John\'s School', city:'Houston', category:'Arts & Theatre', subcategory:'Food & Drink', image:'https://images.unsplash.com/photo-1488459716781-31db52582fe9?w=640&q=80', url:'https://www.urbanharvest.org', lat:29.733, lng:-95.425, priceRange:null },
      { id:'h6', name:'Discovery Green: Community Nights', date:makeDate(8), time:'18:00:00', venue:'Discovery Green', city:'Houston', category:'Arts & Theatre', subcategory:'Food & Drink', image:'https://images.unsplash.com/photo-1414235077428-338989a2e8c0?w=640&q=80', url:'https://www.discoverygreen.com', lat:29.7533, lng:-95.3595, priceRange:null },
      { id:'h7', name:'White Oak Music Hall: Lawn Show', date:makeDate(9), time:'19:00:00', venue:'White Oak Music Hall', city:'Houston', category:'Music', subcategory:'Indie', image:'', url:'https://whiteoakmusichall.com', lat:29.7822, lng:-95.3655, priceRange:{min:20,max:75,currency:'USD'} },
      { id:'h8', name:'Miller Outdoor Theatre: Free Performance', date:makeDate(5), time:'20:00:00', venue:'Miller Outdoor Theatre', city:'Houston', category:'Arts & Theatre', subcategory:'Performance', image:'', url:'https://www.milleroutdoortheatre.com', lat:29.7189, lng:-95.389, priceRange:null }
    ];
  }
  if (lat < 31.5) {
    return [
      { id:'a1', name:'Live at ACL Live — Concert Night', date:makeDate(2), time:'20:00:00', venue:'ACL Live at The Moody Theater', city:'Austin', category:'Music', subcategory:'Rock', image:'https://images.unsplash.com/photo-1470229722913-7c0e2dbbafd3?w=640&q=80', url:'https://www.acllive.com', lat:30.2653, lng:-97.7473, priceRange:{min:35,max:120,currency:'USD'} },
      { id:'a2', name:'Austin FC Home Match', date:makeDate(4), time:'19:30:00', venue:'Q2 Stadium', city:'Austin', category:'Sports', subcategory:'Soccer', image:'https://images.unsplash.com/photo-1574629810360-7efbbe195018?w=640&q=80', url:'https://www.austinfc.com', lat:30.3882, lng:-97.7194, priceRange:{min:30,max:150,currency:'USD'} },
      { id:'a3', name:'Live at Moody Center', date:makeDate(6), time:'19:00:00', venue:'Moody Center', city:'Austin', category:'Music', subcategory:'Pop', image:'https://images.unsplash.com/photo-1571902943202-507ec2618e8f?w=640&q=80', url:'https://moodycenteratx.com', lat:30.2819, lng:-97.7322, priceRange:{min:45,max:250,currency:'USD'} },
      { id:'a4', name:'Alamo Drafthouse South Lamar: Classic Film Night', date:makeDate(1), time:'19:00:00', venue:'Alamo Drafthouse South Lamar', city:'Austin', category:'Film', subcategory:'Cinema', image:'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=640&q=80', url:'https://drafthouse.com', lat:30.2560, lng:-97.7627, priceRange:{min:12,max:22,currency:'USD'} },
      { id:'a5', name:'SFC Farmers\' Market Downtown', date:makeDate(3), time:'09:00:00', venue:'Republic Square', city:'Austin', category:'Arts & Theatre', subcategory:'Food & Drink', image:'https://images.unsplash.com/photo-1488459716781-31db52582fe9?w=640&q=80', url:'https://sustainablefoodcenter.org', lat:30.2681, lng:-97.7472, priceRange:null },
      { id:'a6', name:'East Austin Food & Drink Crawl', date:makeDate(8), time:'18:00:00', venue:'East 6th Street', city:'Austin', category:'Arts & Theatre', subcategory:'Food & Drink', image:'https://images.unsplash.com/photo-1414235077428-338989a2e8c0?w=640&q=80', url:'https://www.austintexas.org', lat:30.2640, lng:-97.7290, priceRange:{min:25,max:60,currency:'USD'} },
      { id:'a7', name:'Circuit of The Americas: Track Night', date:makeDate(9), time:'17:00:00', venue:'Circuit of The Americas', city:'Austin', category:'Sports', subcategory:'Motorsports', image:'', url:'https://circuitoftheamericas.com', lat:30.1346, lng:-97.6411, priceRange:{min:20,max:80,currency:'USD'} },
      { id:'a8', name:'Paramount Theatre: Live Comedy', date:makeDate(5), time:'20:00:00', venue:'Paramount Theatre', city:'Austin', category:'Arts & Theatre', subcategory:'Comedy', image:'', url:'https://austintheatre.org', lat:30.2690, lng:-97.7425, priceRange:{min:30,max:75,currency:'USD'} }
    ];
  }
  return [
    { id:'s1', name:'Live at the Pavilion — Summer Concert Series', date:makeDate(3), time:'19:30:00', venue:'Toyota Music Factory', city:'Irving', category:'Music', subcategory:'Pop', image:'https://images.unsplash.com/photo-1470229722913-7c0e2dbbafd3?w=640&q=80', url:'https://www.toyotamusicfactory.com', lat:32.8779, lng:-96.9430, priceRange:{min:25,max:85,currency:'USD'} },
    { id:'s2', name:'FC Dallas vs. Austin FC', date:makeDate(5), time:'20:00:00', venue:'Toyota Stadium', city:'Frisco', category:'Sports', subcategory:'Soccer', image:'https://images.unsplash.com/photo-1574629810360-7efbbe195018?w=640&q=80', url:'https://www.fcdallas.com', lat:33.1543, lng:-96.8352, priceRange:{min:30,max:120,currency:'USD'} },
    { id:'s3', name:'Dallas Mavericks Summer Showcase', date:makeDate(7), time:'19:00:00', venue:'American Airlines Center', city:'Dallas', category:'Sports', subcategory:'Basketball', image:'https://images.unsplash.com/photo-1546519638-68e109498ffc?w=640&q=80', url:'https://www.mavs.com', lat:32.7905, lng:-96.8103, priceRange:{min:45,max:200,currency:'USD'} },
    { id:'s4', name:'DFW Restaurant Week', date:makeDate(10), time:'11:00:00', venue:'Various Locations', city:'Dallas-Fort Worth', category:'Arts & Theatre', subcategory:'Food & Drink', image:'https://images.unsplash.com/photo-1414235077428-338989a2e8c0?w=640&q=80', url:'https://www.dfwrestaurantweek.com', lat:32.78, lng:-96.80, priceRange:{min:25,max:55,currency:'USD'} },
    { id:'s5', name:'Alamo Drafthouse: Classic Film Festival', date:makeDate(2), time:'19:00:00', venue:'Alamo Drafthouse Las Colinas', city:'Irving', category:'Film', subcategory:'Cinema', image:'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=640&q=80', url:'https://drafthouse.com', lat:32.8687, lng:-96.9445, priceRange:{min:15,max:25,currency:'USD'} },
    { id:'s6', name:'Medieval Times Tournament & Feast', date:makeDate(4), time:'18:00:00', venue:'Medieval Times', city:'Dallas', category:'Arts & Theatre', subcategory:'Performance', image:'https://images.unsplash.com/photo-1533174072545-7a4b6ad7a6c3?w=640&q=80', url:'https://www.medievaltimes.com', lat:32.9074, lng:-96.7685, priceRange:{min:40,max:80,currency:'USD'} },
    { id:'s7', name:'Topgolf Live: DJ Night', date:makeDate(1), time:'20:00:00', venue:'Topgolf Dallas', city:'Dallas', category:'Music', subcategory:'DJ', image:'https://images.unsplash.com/photo-1571902943202-507ec2618e8f?w=640&q=80', url:'https://topgolf.com', lat:33.0270, lng:-96.7040, priceRange:{min:0,max:65,currency:'USD'} },
    { id:'s8', name:'Dallas Farmers Market Weekend', date:makeDate(6), time:'09:00:00', venue:'Dallas Farmers Market', city:'Dallas', category:'Arts & Theatre', subcategory:'Food & Drink', image:'https://images.unsplash.com/photo-1488459716781-31db52582fe9?w=640&q=80', url:'https://dallasfarmersmarket.org', lat:32.7822, lng:-96.7965, priceRange:null }
  ];
}

// Per-slug pet policy for the JSON-LD petsAllowed flag, which otherwise
// defaults to "villas allow pets". Regent Crown welcomes pets; Regent Sol's
// Guesty house rules say petsAllowed:false.
const PETS_ALLOWED_OVERRIDE = { 'regent-crown': true, 'regent-sol': false, 'regent-metropolitan': false };

// ── Property Data for Standalone Pages ──
const PROPERTY_DATA = {
  'regent-villa': {
    name: 'Regent Villa',
    slug: 'regent-villa',
    category: 'villa',
    city: 'Plano',
    state: 'Texas',
    hostingId: '1711340298974810369',
    guests: 14, beds: 4, baths: 3.5,
    rating: 5.0, reviews: 7,
    lat: 33.02050, lng: -96.75080,
    isVilla: true,
    amenities: [
      { label: 'Hot Tub', premium: true },
      { label: '85" TV', premium: true },
      { label: 'Game Room', premium: true },
      { label: 'BBQ', premium: false },
      { label: 'Piano', premium: true },
      { label: 'Mini Golf', premium: false }
    ],
    description: 'Luxury Plano vacation rental in a prime location, perfect for families, groups, and weekend getaways. Sleeps up to 14 guests with 4 beds plus couch space. Enjoy a private hot tub, 85-inch TV, foosball, indoor basketball, mini fridge, piano, mini golf in the master, and 6 TVs total. An entertainment-filled home base near shopping, dining, events, and Plano/Dallas attractions.',
    fullAmenities: {Bathroom:['Bathtub','Hair dryer','Cleaning products','Shampoo','Conditioner','Body soap','Hot water','Shower gel','Vanity mirrors','Bathrobes','Slippers'],'Bedroom & Laundry':['Washer','Dryer','Essentials','Hangers','Bed linens','Extra pillows & blankets','Room-darkening shades','Iron','Drying rack','Clothing storage'],'Heating & Cooling':['Indoor fireplace','Ceiling fans'],Entertainment:['TV (6 total)','Piano','Sound system','Theatre room with 7.1 surround','Foosball','Indoor basketball','Books','Theme room','Mini golf','Streaming services'],'Kitchen & Dining':['Full kitchen','Refrigerator','Microwave','Cooking basics','Dishes & silverware','Mini fridge','Freezer','Dishwasher','Stove','Oven','Hot water kettle','Coffee maker','Wine glasses','Toaster','Baking sheet','Rice maker','BBQ utensils','Dining table','Coffee','Kitchen island with bar seating'],'Work & Tech':['Dedicated workspace','Smart thermostat'],Outdoor:['Private patio','Outdoor furniture','Outdoor dining area','Outdoor kitchen','BBQ grill','Private hot tub'],'Parking & Facilities':['Free parking','Street parking','2-car garage','Smart lock entry'],Family:['Children\'s books & toys','Children\'s dinnerware','Board games','Children\'s playroom'],'Home Highlights':['LED accent lighting','Reading nook']},
    amenityPhotos: {'Bathtub':48,'Vanity mirrors':53,'Bathrobes':49,'Slippers':27,'Clothing storage':49,'Indoor fireplace':8,'Piano':2,'Foosball':71,'Mini golf':25,'Streaming services':0,'Coffee maker':13,'Wine glasses':17,'BBQ utensils':63,'Kitchen island with bar seating':4,'Dedicated workspace':60,'Smart thermostat':61,'Outdoor furniture':64,'BBQ grill':62,'Private hot tub':65,'Reading nook':20,'Six smart TVs':0,'TV (6 total)':0,'Smart lighting':68,'LED accent lighting':68,'Home theatre':67},
    photoLabels: ['Living Room','Living Room Alternate View','Piano Room','Entryway','Kitchen Island','Staircase','Media Console','Piano Corner','Indoor Fireplace','Open Concept Living','Den','Kitchen Counter','Beverage Station','Coffee Maker','Kitchen Prep Area','Stove & Utensils','Stocked Pantry','Wine Glasses','Master Bedroom','Bed Linens','Reading Nook','Bedroom Dresser','Master Bedroom Alternate','Wireless Charging','Guest Bedroom','Mini Golf','Game Room Dresser','Slippers','Humidifier & Cabinet','Throw Blanket','Game Room','Queen Bedroom','Queen Bedroom','Guest Bedroom','Bedroom with TV','Queen Bed','Neutral Bedroom','Queen Bed with Teal Pillows','Queen Bed with Blue Accents','Bedroom Wall Art','Queen Bed','Red Curtain Bedroom','Double Vanity','Bathroom Vanity','Bathroom Sink','Bathroom Counter','Garden Tub','Bath Products','Bathtub','Bathrobes','Vessel Sink','Tiled Shower','Guest Bathroom','Vanity Mirrors','Bathroom Mirror','Towel Rack','Shower','Bath Amenities','Pedestal Sink','Bathroom Vanity','Dedicated Workspace','Smart Thermostat','BBQ Grill','BBQ Utensils','Outdoor Furniture','Private Hot Tub','Patio at Night','Game Room Lounge','LED Game Room','Green Wall Entrance','Lounge Corner','Foosball Table','Game Table','Bunk Bed Room','Mini Fridge'],
    photos: [
      'c4264787-996e-49d3-b314-ffd1ec44a651.jpeg',
      'c5ccfab6-d77f-4b90-a60c-829c31cb09e5.png',
      '9c451b0b-2135-4698-a02f-9b26f8280041.png',
      '59b44781-e807-4dc6-9ae2-8d09ca0bb7c0.png',
      '4a2dff78-c8c7-4211-b022-e173a571c327.png',
      '8b49eeec-0e36-43ed-b5d9-40db469fb15f.png',
      'bb25e746-e4d0-4a72-8852-e9459dec36c8.jpeg',
      'e7440c21-7760-47ed-b5ec-11b9a1d3b182.jpeg',
      'b40c9963-98b9-49a0-aa20-39825f9b1b59.jpeg',
      '89401bdf-de33-48f3-8986-eb95009ae017.jpeg',
      '5dfe2116-ab82-4ab5-8f52-cc4a03ff1cd8.png',
      'b719d51a-18f7-42f6-9cf3-cae62e5c378b.png',
      'b943d204-dbb0-43f7-b900-9123a9a6d50f.png',
      '2278e117-6107-4c6f-be85-f40cfcaf53b3.jpeg',
      '2fd173a5-dfad-4bc4-aae9-ebdb30ebdb1a.jpeg',
      '9fe2d932-972d-465c-b18b-8b6b12cd6bad.jpeg',
      'b909b4be-56f8-47d2-a37b-fd54c89be3eb.png',
      '6cd76139-d32f-4dcf-be28-45a268f5add4.jpeg',
      '1dc0b413-0ed7-4129-9e9e-189f0d2718a5.png',
      '2cf353eb-9c60-43cc-a88d-7136ed45c2c7.png',
      '42c6659c-d3c2-4cfd-b8c2-ddf425be37d2.png',
      '0e485c2c-4c22-4a60-895c-91af76e5378d.png',
      '633d2662-bcc3-4f23-9cfc-3624e1482137.png',
      '1cd3fdc1-2c8e-486b-801b-057b27e6f44f.png',
      '63c592a8-e248-4345-ac10-08a61bfb04fb.png',
      '66f0e161-ee51-4591-9de9-ca7f1142608b.png',
      'ed478c60-8614-4ce2-bff2-5baf219de6cd.png',
      'e6a6a067-2e4d-4ebb-a0c0-caa3245aabbe.jpeg',
      '2ef8b75b-b9a1-408f-a79c-ee3a373ca964.png',
      '86952afa-9bf0-4492-b8f4-227b509cbf53.jpeg',
      '3074a9bf-4fb8-4743-8a4e-f26190c7efe5.png',
      '6bc01faf-a8de-45ab-b924-eacaf28a1129.png',
      '0ea9db57-530a-412b-81ea-846f57ef71c0.png',
      '67e7c78f-1578-4ab0-accf-d734019b7807.png',
      '5fc87cfd-fcbe-4bca-8207-11af284f21d2.png',
      '1f4f868c-b8d4-40b5-8535-b9f5dfb1070a.png',
      '596ac246-9020-488d-8a91-2141a3d269a9.jpeg',
      '88ffa3b7-9a61-4da0-8e0d-2eca5d29bbf2.jpeg',
      'f7a78d2b-b489-4c48-b86b-7cf2cabc0aa1.png',
      '37b2be7a-cf22-4d9f-abe9-8cb8f9ba42df.jpeg',
      '94890f87-af94-47b0-bc02-e13083a5115a.jpeg',
      '32730d6c-a9f3-4fe2-80ca-e7a8edf851d4.jpeg',
      'dad9310a-28db-4132-a4bf-a3f6f014d06a.jpeg',
      '91ce69c2-e4ca-4f98-a823-cd71778ccb24.png',
      '532f1ff1-0597-43f6-ab97-02ea4f391d19.jpeg',
      'c4800a9d-5242-44b8-82b7-f49a0d287e82.png',
      'c677cee3-a5cc-4d71-a45c-526e16b942d6.png',
      'ea185108-faf7-4e15-a108-15fc91bc3531.jpeg',
      'b67fa4fa-41b9-4570-9942-1f8543b8ae82.png',
      '25a35ab3-a529-4d6a-9229-bf2a97c60036.jpeg',
      'f78c0672-1ec9-4a1e-bb76-5863a6d7229c.png',
      'cf8cadfe-188f-4ed2-b872-339775eb84c7.png',
      '6c0ca956-a040-4379-b277-376d78ffa34c.png',
      '437f5166-503d-4af8-94bf-902d52b46608.jpeg',
      '0afa2081-bf1c-4362-b99f-51be77eeb068.png',
      '275abe46-7922-4d8a-a1b6-0b5c666ff7f7.jpeg',
      '1134344b-c0d6-450e-a8cf-e98d86c502a4.png',
      '0e40c70e-98fe-43c7-a937-2bfc99b84b5a.jpeg',
      'f96adb75-c592-4f64-ae0e-e712678bfa60.jpeg',
      'e7900c36-f237-4ac9-bfa0-71b81b2cd3e7.jpeg',
      '627d554f-e930-4afa-80d5-af1a714d173d.jpeg',
      '66846975-b48e-497a-9dda-068025ea4cd4.png',
      'd0d2b129-1e8a-419c-a580-7caa140163f8.jpeg',
      '3f740632-7440-4a15-adf3-8a2df5212864.jpeg',
      'fe59c585-48de-4c4f-a0c3-f885d13450cd.jpeg',
      '4bac69fb-4e58-4943-9a38-7c43cdfb3736.png',
      'a4f242ba-e02b-46a4-a699-4b17837ac4b7.png',
      '757c3522-7f84-426c-a895-e152ad80c8e3.png',
      'e43f4fb0-d20c-4a7a-8dd2-c33a59a2f64a.png',
      '54e8c02c-6c93-4595-8c43-0f3f1e235a31.jpeg',
      '474ef342-597c-4b0d-b549-ba4d91bcf2e3.png',
      '887eeca6-6321-4301-a345-d7841a994572.png',
      '0a64ee8f-8cd9-490f-b891-bbf97110e863.png',
      '05dbd5e8-dc1c-4962-bc76-691131db342e.png',
      '7ea01a07-b7a7-4673-8e54-69530a7817d3.png'
    ]
  },
  'regent-skyline': {
    name: 'Regent Skyline',
    slug: 'regent-skyline',
    category: 'suite',
    city: 'Dallas',
    state: 'Texas',
    hostingId: '1725649500272518567',
    guests: 5, beds: 1, baths: 1,
    rating: null, reviews: 2,
    lat: 32.7772411, lng: -96.7956303,
    isVilla: false,
    amenities: [
      { label: 'Skyline Views', premium: true },
      { label: 'Valet Parking', premium: true },
      { label: 'Cinema Room', premium: true },
      { label: 'Pool', premium: true },
      { label: 'Exposed Brick', premium: false },
      { label: '24/7 Gym', premium: false }
    ],
    description: 'Experience millionaire-level luxury in a cinematic loft in downtown Dallas. 1910 industrial charm — exposed brick and soaring 10-foot ceilings — meets bespoke modern design. Free valet parking, resort-style pool, private cinema, 24/7 gym, and a fully stocked kitchen. Steps from the Dallas Farmers Market and Deep Ellum. The premier luxury Airbnb in the Butler Brothers Building.',
    fullAmenities: {Bathroom:['Full bathroom','Hair dryer','Cleaning products','Shampoo','Body soap','Hot water','Shower gel','Full-length mirror'],'Bedroom & Laundry':['Washer','Dryer','Essentials','Hangers','Bed linens','Extra pillows & blankets','Room-darkening shades','Iron','Clothing storage','Air mattress'],Entertainment:['Smart TV (living room)','Smart TV (bedroom)','Board games','Premium LED lighting'],'Kitchen & Dining':['Full kitchen','Refrigerator','Microwave','Cooking basics','Dishes & silverware','Freezer','Dishwasher','Stove','Oven','Coffee station','Spices','Cookware','Dining table'],Outdoor:['Resort-style courtyard pool','Luxury lounge seating'],'Parking & Facilities':['Free valet parking','Pool','Elevator','24/7 Fitness center','Private cinema & screening room','Karaoke lounge','Game room','Art & music studio','24-hour security'],'Work & Tech':['Dedicated workspace','1GB high-speed internet','USB ports throughout'],Building:['Exposed brick walls','10-foot ceilings','Controlled access','Co-working spaces','Meeting rooms','Entertainment & arcade room'],Location:['Downtown Dallas','Near Farmers Market','Near Deep Ellum','AT&T Discovery District','Butler Brothers Building']},
    amenityPhotos: {'Smart TV (living room)':5,'Full kitchen':9,'Dishwasher':9,'Coffee station':11,'Microwave':15,'Smart TV (bedroom)':19,'Full-length mirror':25,'Clothing storage':27,'Dedicated workspace':37,'Washer':40,'Dryer':40,'24/7 Fitness center':43,'Pool':44,'Game room':51,'Resort-style courtyard pool':44,'Private cinema & screening room':47,'Art & music studio':50,'Entertainment & arcade room':53,'Downtown Dallas':7,'Exposed brick walls':0},
    photoLabels: ['Living Room','Living Room Alternate View','Living Room Sofa','Sofa Seating','Accent Lighting','Smart TV','Lounge Nook','Downtown Dallas View','Chaise Lounge','Full Kitchen','Kitchen Counter','Coffee Station','Kitchen Detail','Kitchen Essentials','Spices & Cookware','Microwave','Dining Table','Lounge Seating','Entryway','Smart TV (Bedroom)','Velvet King Bed','Dresser Detail','Tufted Headboard','Bedroom Detail','Bedroom Dresser','Full-length Mirror','King Bed','Clothing Storage','Bathroom Vanity','Shower','Bathroom Detail','Full Bathroom','Vanity Counter','Walk-in Shower','Bath Amenities','Shower Detail','Workspace & Living','Dedicated Workspace','Desk Setup','City View','Washer & Dryer','Laundry Area','Gym Weights','Fitness Center','Resort Pool','Pool Lounge','Cinema Seating','Cinema Room','Music Studio Drums','Music Studio Keys','Art & Music Studio','Game Room','Skee-Ball Arcade','Arcade Room','Hallway','View from Living Room','Entry Hallway','Sound System','Decor Detail'],
    photos: [
      '8e867888-7159-4313-b7c4-b64ff0fbd07e.png',
      'ffbb21b8-5e89-4658-bcb3-2bc399ee8e8e.png',
      '7d9a6051-8212-4b9e-bd5b-3e35f62e2f16.png',
      '94a6a3a7-4a2d-4824-9b35-c48ead279a28.png',
      'f178ad17-0c7e-414e-bd86-41b38ab788fc.png',
      'ccb42a9c-2734-4bec-bbd6-556d2a6ee375.png',
      'd6013af3-b747-45b4-9ea5-6ab0902c700a.jpeg',
      'e54b3ea3-5d1a-405f-8fbf-38938ba58a4a.jpeg',
      'de5ef0c9-3ca6-4722-9b56-50456c5f7268.png',
      '8f2df525-3bba-4aff-8e93-f563e7e39804.png',
      'f80a9c8f-1ba4-4deb-973f-5a72e88779e5.png',
      '93de7cf1-6903-4104-812f-abdfdde249db.png',
      '9a707629-9778-4344-8c77-df242154cdeb.jpeg',
      'f10eb581-3f35-4637-8757-208dca9b2435.png',
      'b99224fa-4194-46c1-aeb7-55eaafc98268.png',
      '13572235-1dd8-4f3b-abcc-0fc2728f6f2f.jpeg',
      '659b04b1-f272-49f3-9236-87c1e4aa5fd7.png',
      '4317e5f2-ff46-4cab-93ee-c87ce4e064b2.jpeg',
      'd8f1e185-1569-455a-b26d-0a07bec2dc22.jpeg',
      'df2c07dc-adc3-4f3c-8391-26c52a9d83c1.jpeg',
      'c668228a-5cfd-4493-a9c3-af26f74e575f.png',
      '712f17df-36bb-424e-99c8-dc4d964dfe3b.png',
      '7d447224-951e-46b3-828c-1b635421deb8.jpeg',
      'ccc2c434-b4a3-4695-bcde-fef5bae95d96.png',
      'b9857d4f-2532-4080-954a-5ee1f5eb5481.jpeg',
      'fcec8620-f8c6-4714-9249-78b2e89472d7.png',
      '451aa52c-6fc3-4613-aa8a-8dcda70e6f6c.png',
      '66858593-fb7c-4251-8845-08c7d58a4b23.jpeg',
      '767b42d3-8e59-477a-a3bf-41c1d23897a8.jpeg',
      'b22fe5d9-ff5b-4a64-a888-e6b3f7c5140e.png',
      'd7ba60fd-1455-4fea-89e7-87505edd3622.jpeg',
      '585cb183-437d-4e4c-81d4-cef6d1288713.jpeg',
      'bd378b7e-00e1-4f99-8a11-68ad16a5990f.png',
      'a55565c8-d7da-48cb-bf8b-7fd61e46346c.jpeg',
      'adb83a98-6a53-4048-b101-0ef7ea12cb4f.png',
      'ed58fc31-0ffa-46cf-848c-ddc45c366bb6.png',
      'ab7c2e12-ff35-4286-941a-4fe53e014e43.png',
      '1759b3d9-fde8-4d11-b167-3d876b62baa5.jpeg',
      '92ae9fcc-9b9f-4500-bd0f-9c8e65e05988.png',
      '6dc42c0f-f38c-4f77-9920-a4142c0f6a82.jpeg',
      '4fc2242c-fa32-4d81-9905-bd85e686e991.png',
      '5bb52bff-5754-48ee-a26e-d1b618df0254.jpeg',
      'd712c5be-0683-4aa2-a282-75a8db90dc0a.jpeg',
      'c34691ad-81b7-48bd-96a6-b78648242a3b.jpeg',
      'c0dd4bae-15b4-4bb8-a057-7c5763c362aa.jpeg',
      '569e164d-3d3c-4763-8c34-7d657dcaba4f.png',
      '322f943e-fbb0-4e7d-a0b9-1dc4f27628c1.jpeg',
      '6f26a567-6292-4462-8156-0efab6db306e.jpeg',
      '2ccc579a-9b17-4219-896b-b1229cd43380.jpeg',
      'b6c88164-457f-45ff-91e2-7d0b8e1a0de7.jpeg',
      '27a9b50c-120b-44f4-b231-d24845163457.jpeg',
      'f58b0127-fa24-409f-97b1-e34c629c3931.png',
      'db87b971-be0d-47e1-be18-3a1e093eec39.png',
      '66fd9af8-2184-43f9-9e05-523d1f5f410b.png',
      'be1b6604-3735-45b0-a921-687dd49b7dac.jpeg',
      'ee43abec-d053-40ea-b88f-78a358d477ec.png',
      '41fabb07-b043-47c1-945d-e72383da8117.png',
      '5414c779-859a-4c19-89f3-1b4e0454541e.jpeg',
      '25123892-fa41-4ff8-a0be-d8c6cc7c8a96.jpeg'
    ]
  },
  'cozy-designer': {
    name: 'Cozy Designer Suite',
    slug: 'cozy-designer',
    category: 'suite',
    city: 'Irving',
    state: 'Texas',
    hostingId: '1656911479326581139',
    guests: 3, beds: 1, baths: 1,
    bedConfig: [{ label: 'Queen Bed', quantity: 1 }, { label: 'L-Shaped Couch', quantity: 1 }],
    rating: 4.93, reviews: 14,
    lat: 32.8758610678049, lng: -96.937335804104,
    isVilla: false,
    amenities: [
      { label: 'Soaking Tub', premium: true },
      { label: '65" TV', premium: true },
      { label: 'DART Rail', premium: true },
      { label: 'Lake Trails', premium: false },
      { label: 'Gym', premium: true },
      { label: 'Pool', premium: true }
    ],
    description: 'Steps from Toyota Music Factory, Water Street dining, and the Lake Carolyn trails. 10-foot ceilings, a fully stocked kitchen with a big prep island, deep soaking tub, and a living room you\'ll actually want to hang out in. DART rail is a 5-minute walk for easy access to DFW Airport and Downtown Dallas. Resort-style pool, 24/7 gym, covered parking. We handle all the supplies -- just show up.',
    fullAmenities: {Bathroom:['Bathtub','Deep soaking tub','Hair dryer','Cleaning products','Conditioner','Body soap','Bidet','Shower gel','Full-length mirror'],'Bedroom & Laundry':['Washer','Dryer','Essentials','Hangers','Bed linens','Extra pillows & blankets','Room-darkening shades','Iron','Drying rack','Clothing storage'],Entertainment:['65" Smart TV','Exercise equipment','Pool table','Theme room','Board games'],'Kitchen & Dining':['Full kitchen','Refrigerator','Microwave','Cooking basics','Dishes & silverware','Mini fridge','Freezer','Dishwasher','Stove','Oven','Coffee maker','Wine glasses','Toaster','Baking sheet','Dining table','Coffee'],Outdoor:['Patio or balcony','Outdoor furniture','Outdoor dining area','Shared BBQ grill','Sun loungers'],'Parking & Facilities':['Free parking','Pool','Elevator','Gym','Gated community'],'Location':['Lake access','Private entrance','Steps to DART rail','Toyota Music Factory nearby']},
    amenityPhotos: {'Coffee maker':4,'Board games':10,'Full kitchen':13,'Dishwasher':2,'Toaster':7,'Microwave':16,'Bathtub':21,'Washer':23,'Dryer':23,'Clothing storage':25,'Pool':27,'Gym':28,'65" Smart TV':1,'Refrigerator':15,'Iron':23},
    photoLabels: ['Living Room','65" Smart TV','Kitchen Island','Game Corner','Coffee Maker','Island Sink','Entry Hallway','Kitchen Essentials','Accent Decor','Living Room Sofa','Gaming Wall','Bedroom Detail','Bedroom Dresser','Full Kitchen','Open Living Area','Refrigerator','Microwave','Cookware','Toaster & Range','Stocked Essentials','Kitchen Sink','Bathtub','Shower','Washer & Dryer','Resident Lounge','Clothing Storage','Bedroom Corner','Pool','Gym'],
    photos: [
      'fd9864bd-5a7f-4a14-997d-ca799df2850f.png',
      '46546182-9e9e-475d-bd14-3ca27823b1af.png',
      '7fc6f924-2e3a-4be6-874d-2be4bb232a33.jpeg',
      '5bf49e1c-74e1-4f26-aea4-aad9a7456210.png',
      '95e9f9a9-111a-4245-932b-dde0a60efd14.png',
      '089400a2-5c79-4691-bf66-e994f418167f.png',
      'f97a2735-5cce-4b30-aab3-c670fdc3e002.png',
      'c58f7e65-8dac-47c8-8233-2d18351c9c41.png',
      '16c5a890-5f75-4f7d-b3f0-fae5bdb94f60.png',
      'c0d048a4-38cf-4182-b955-cfd50b07edaa.jpeg',
      '46975f85-7704-4966-806a-135afe436803.jpeg',
      '7a325fde-d0be-4c89-ad05-013926bbf98e.png',
      '4832a41e-48e7-4a5b-af6e-1c90b06bedde.jpeg',
      'ffdef78e-166a-4e60-a20d-af8a9abb2847.jpeg',
      '5ae69a9c-fa81-4320-bbd7-9a707f3214da.png',
      'afb850b8-d6b5-478b-954d-ad3cfcad98d4.png',
      '5972d91b-d597-460e-965e-7da0823fabff.jpeg',
      '2c798f29-2b00-4903-b88b-6fb5af4a49e1.png',
      '9ffa7920-b0f6-479c-8a28-f5fb383ba428.png',
      'e0090857-45ce-4877-8edd-5d64839b9fc0.png',
      '84709410-c8d3-4aa7-a457-ce4565af3c4f.png',
      '906eef0c-6b72-4713-9c81-9e8df158d703.jpeg',
      'de97a3c2-86a4-44aa-a987-f59f0fb09273.jpeg',
      '02b44469-3233-4aff-a0a6-0890f2fa32e6.jpeg',
      '10db5be4-a628-4f62-aa60-14555be22ab1.png',
      'b0edba7c-57a6-49ce-9635-22323cb7dc9a.jpeg',
      '66581778-c057-41c8-a1f1-947084dc605e.png',
      '317aadf9-8b20-45d5-850b-599fea5427a7.png',
      'f7487bd2-1cb4-4f41-b7b2-1a20fa7af35c.png'
    ]
  },
  'designer-game': {
    name: 'Designer Game Suite',
    slug: 'designer-game',
    category: 'suite',
    city: 'Irving',
    state: 'Texas',
    hostingId: '1691507762565991335',
    guests: 3, beds: 1, baths: 1,
    bedConfig: [{ label: 'Queen Bed', quantity: 1 }, { label: 'Couch w/ Extra Sheets', quantity: 1 }],
    rating: 5.0, reviews: 12,
    lat: 32.8751259, lng: -96.9369134,
    isVilla: false,
    amenities: [
      { label: 'Sky Lounge', premium: true },
      { label: 'Mini Golf', premium: true },
      { label: 'Marble Finishes', premium: true },
      { label: 'EV Charging', premium: false },
      { label: 'Coffee Bar', premium: false },
      { label: 'DART Rail', premium: true }
    ],
    description: 'Designer one-bedroom in the heart of Las Colinas -- full marble finishes, soft candlelight, and the DART rail just steps from your door. Cozy up under layered comforters, brew from a fully stocked coffee bar, fire up the 65" TV, or break out the board games, mini golf, and a mini hoop. Cook in a chef-grade kitchen. Walk to Toyota Music Factory, Lake Carolyn, and Alamo Drafthouse. DFW Airport is 10 minutes by train.',
    fullAmenities: {Bathroom:['Bathtub','Hair dryer','Cleaning products','Shampoo','Conditioner','Dove body soap','Shower gel','Full-length mirror'],'Bedroom & Laundry':['Washer','Dryer','Essentials (eco-friendly)','Hangers','Bed linens','Extra pillows & blankets','Room-darkening shades','Iron','Drying rack','Clothing storage'],Entertainment:['65" Smart TV','Second TV in bedroom','Exercise equipment','Pool table','Theme room','Mini golf','Mini basketball hoop','Board games'],'Kitchen & Dining':['Full kitchen','Refrigerator','Microwave','Cooking basics','Dishes & silverware','Mini fridge','Freezer','Dishwasher','Electric stove','Oven','Keurig coffee machine','Wine glasses','Toaster','Baking sheet','Dining table','Coffee'],Outdoor:['Private patio or balcony','Outdoor furniture','Outdoor dining area','BBQ grill','Sun loungers'],'Parking & Facilities':['Free covered parking','Pool','Elevator','Gym','Gated community','EV charging stations'],Building:['Sky Lounge with skyline views','24/7 fitness center & yoga studio','Resort-style pool','On-site putting green','Clubhouse & game room'],'Location':['3-min walk to DART station','Lake Carolyn access','Alamo Drafthouse nearby','Toyota Music Factory']},
    amenityPhotos: {'Full-length mirror':19,'Board games':9,'Full kitchen':10,'Keurig coffee machine':13,'Microwave':14,'Refrigerator':12,'65" Smart TV':5,'Clothing storage':21,'Iron':21,'Bathtub':24,'Washer':28,'Dryer':28,'Gym':29,'Pool':30,'Mini basketball hoop':31,'Dishwasher':10},
    photoLabels: ['Living Room','Plush Bedroom','Living Room Sofa','Sofa Seating','Living Corner','65" Smart TV','Putting Green','Open Living Area','Resident Lounge','Board Games','Full Kitchen','Kitchen Counter','Refrigerator','Keurig Coffee Machine','Microwave','Kitchen Detail','Island Detail','Bedroom Decor','Bed Linens','Full-length Mirror','Bathroom','Clothing Storage','Bathroom Vanity','Shower','Bathtub','Bathroom Detail','Vanity Amenities','Full Bathroom','Washer & Dryer','Gym','Pool','Mini Basketball Hoop','Entry Hall'],
    photos: [
      '80e3dcf4-ac70-4765-a5c8-f9c08d908cb4.png',
      '94b1c54b-c7c4-4165-b70c-285623ef5be8.png',
      'b716d376-c708-407f-b233-44184657bfb6.png',
      '29166219-5878-44bc-ab59-d13c1ce11a07.png',
      'f78f8f72-f6bb-41bc-b01c-ac6add4081d4.png',
      '7b56bd2d-2ad6-43b1-92cb-785ef9fbc25a.png',
      'bec987ee-0e35-42cf-bd34-e5c18fb655d9.png',
      '888e0caf-322e-418e-a2bd-cf9b8f86343e.png',
      '7bb5f8aa-6088-4ca7-accc-feab56064618.png',
      '65e39e41-8b69-49d6-a560-ab7cdf816e2a.png',
      '3fc5ca96-5c9c-48d1-a73f-c0370205819c.png',
      '40d329aa-4178-4ffe-a673-f2902f181d8d.png',
      '1f8fdc61-1f45-46b0-81ca-9cbea62b4d4a.png',
      '25f8f969-f092-4bff-ad8f-7510e74b09dd.png',
      'a85b0b0e-8ad0-4577-9b1e-e1d18d2cd745.png',
      'e32a374a-936d-455b-a609-567483316baf.png',
      '2ca282c3-0d14-4339-8611-dccb6a853358.png',
      'b1d1a84e-e7c7-47ae-bb64-bdf0f0c52b18.png',
      'bc1080b7-f594-4ec0-891e-7a285daa8166.png',
      'e0a022bc-1714-4a92-9851-afb3b5b2a940.png',
      '76a6dba6-6689-4781-845a-64b156c47334.jpeg',
      '0befff2f-9c99-4cbc-811b-12ca3b1f4c35.png',
      'b94047c8-22b3-43b6-9d9c-2381fa59ed99.png',
      '44675a4e-213a-40f9-8c4e-24cf6b0d5d4a.png',
      '40aa4173-3498-48a1-a7a6-1f5e3e7b85c5.png',
      '2bd51e06-9b25-42aa-b1d4-31be76c700b4.png',
      '500ffaa6-9262-40e1-a293-92e4b15e2c07.png',
      '564169ec-c5ab-45b8-8c9d-08740fd17379.jpeg',
      '328806b5-5e8a-4234-9e3a-fd2d67de58a2.png',
      '0a7a6a65-e33e-42f7-b8d4-c37a440908a3.png',
      '932bb8fb-b009-4abf-ae5f-ac7298698891.png',
      '1c8e9928-0fdc-462b-b1c6-34778bd9bda8.png',
      '50958b47-caf6-46f6-a5e8-75dd6fa93119.png'
    ]
  },
  'lake-view': {
    name: 'Regent Waterfront',
    slug: 'lake-view',
    category: 'suite',
    city: 'Irving',
    state: 'Texas',
    hostingId: '1579365691674889946',
    guests: 3, beds: 1, baths: 1,
    bedConfig: [{ label: 'Queen Bed', quantity: 1 }],
    rating: 4.96, reviews: 47,
    lat: 32.868187373138625, lng: -96.93422075361013,
    isVilla: false,
    amenities: [
      { label: 'Lake View', premium: true },
      { label: '27" Monitor', premium: true },
      { label: 'Wine Cooler', premium: true },
      { label: '500Mbps WiFi', premium: false },
      { label: 'Punching Bag', premium: false },
      { label: 'Pool', premium: true }
    ],
    description: 'Wake up to tranquil lake views in an ultra-high luxury yet irresistibly cozy 600 sq ft suite in Las Colinas. Designer interiors, refined finishes, and plush comfort. 70" Smart TV, dedicated workspace with 27" monitor, 500 Mbps fiber Wi-Fi. Steps to DART Orange Line, dining, gondola rides, trails, and more. Resort amenities: 24/7 gym, pool, billiards, game room, and conference spaces with lake views.',
    fullAmenities: {'Scenic Views':['Lake view from private balcony'],Bathroom:['Bathtub','Hair dryer','Cleaning products','Conditioner','Body soap','Shower gel','Full-length mirror'],'Bedroom & Laundry':['Washer','Dryer','Essentials','Hangers','Bed linens','Extra pillows & blankets','Room-darkening shades','Iron','Walk-in closet'],Entertainment:['70" Smart TV','TV in bedroom','Exercise equipment','Pool table','Theme room','UFC punching bag','Board games','Wine cooler'],'Kitchen & Dining':['Full kitchen','Refrigerator','Microwave','Cooking basics','Dishes & silverware','Mini fridge','Freezer','Dishwasher','Stove','Oven','Keurig coffee station','Toaster','Baking sheet','BBQ utensils','Dining table','Coffee'],'Work & Tech':['Dedicated workspace','27" mounted monitor','500 Mbps fiber WiFi'],Outdoor:['Private balcony','Outdoor kitchen','BBQ grill','Sun loungers'],'Parking & Facilities':['Free parking','Pool','Elevator','Gym','2-Story gym (24/7)','Business center & conference rooms','Smart lock entry'],'Location':['Waterfront','Lake access','Private entrance','Steps to DART Orange Line']},
    amenityPhotos: {'Keurig coffee station':8,'Board games':6,'Full kitchen':7,'Wine cooler':11,'Refrigerator':10,'Microwave':9,'Walk-in closet':13,'Iron':13,'Hair dryer':15,'Dedicated workspace':17,'27" mounted monitor':20,'70" Smart TV':18,'Washer':21,'Exercise equipment':22,'Gym':23,'Pool':24,'Sun loungers':24,'Pool table':25,'UFC punching bag':27,'Private balcony':1},
    photoLabels: ['Living Room','Private Balcony','Living Room Media','Living Room Sofa','Living Room Detail','Living Room Seating','Board Games','Full Kitchen','Keurig Coffee Station','Kitchen Counter','Refrigerator','Wine Cooler','Bedroom','Walk-in Closet','Bed Linens','Hair Dryer','Bathroom','Dedicated Workspace','70" Smart TV','Office Detail','27" Mounted Monitor','Washer','Exercise Equipment','Gym','Pool','Pool Table','Game Room','UFC Punching Bag'],
    photos: [
      'd4cb708a-3694-4e6f-bd63-6757450a95e0.png',
      'b5fe1afc-e3e3-445d-8c9c-c0d12ceb727c.jpeg',
      '4978cb0b-9144-4789-ae18-7a7822f7d99c.png',
      'f761a4f2-b2a1-4b26-aa28-7744c7aebf61.png',
      'c160bc46-1c53-4762-aa0a-7551bb21216e.jpeg',
      'a4378967-edda-42b0-815e-1394290750f2.jpeg',
      '23dc3027-a60d-4f65-b24d-da14d9090e89.png',
      'cc082589-4ee5-491e-b6ba-2c93e84b0a57.png',
      '61731f7c-ff37-4ae1-8515-fe74cb072343.png',
      'f31c1277-9f9d-4dd0-bcdf-70d04b63db04.jpeg',
      '7b1d6dc7-feaa-4beb-9241-464a3ec9f9aa.jpeg',
      'fbbb6191-c06b-44c0-84b1-7f5e3a2c23a1.jpeg',
      'bc00f64d-21d6-4907-93c2-bf91d3726c10.png',
      '05aa2270-e7b9-4269-a1f1-468f82d8a5ed.png',
      'beb4e0dc-6035-42a1-a5df-af609f3e499d.png',
      'f6e44ee9-a989-4ac8-a2b9-acd7713880cb.jpeg',
      '4b0be1b8-f953-4968-b2da-fdd70de84277.jpeg',
      '1a729f61-a2e8-4a71-b77f-c8d0711ee30e.jpeg',
      '1ed18b59-a8a7-41dc-9ecd-a97167dbf446.jpeg',
      '215b33bd-e810-45ed-8e6c-3946c2201d1d.jpeg',
      '0206f9cb-0e6b-4c1d-9863-fda86b06bab9.png',
      'bd64e520-ede8-4554-b87f-e40419c87ee0.png',
      '09827101-3a74-4445-a66e-19be02f26265.png',
      '623e2542-f69a-4254-9e15-1c09c8221483.png',
      '017e4670-5f73-462c-ad6d-6a01526fe46d.jpeg',
      '66ecca87-a6aa-4083-b10f-df80855890a6.png',
      'b4e37b38-c9dc-447e-a729-93969188df9d.png',
      '3e8bd5cf-653c-4b24-bdab-3216a32b99e5.png'
    ]
  },
  'executive': {
    name: 'Regent Executive',
    slug: 'executive',
    category: 'suite',
    city: 'Richardson',
    state: 'Texas',
    hostingId: '1622247533469388804',
    guests: 5, beds: 1, baths: 1,
    bedConfig: [{ label: 'Queen Bed', quantity: 1 }, { label: 'Queen Air Mattress', quantity: 1 }, { label: 'L-Shaped Couch', quantity: 1 }],
    rating: 4.86, reviews: 36,
    lat: 32.984401, lng: -96.710101,
    isVilla: false,
    amenities: [
      { label: '65" TV', premium: true },
      { label: 'EV Charger', premium: true },
      { label: 'Sky Lounge', premium: true },
      { label: 'Arcade Room', premium: false },
      { label: 'Fire Pit', premium: false },
      { label: 'DART Rail', premium: true }
    ],
    description: 'Soaring high ceilings with light pouring in. Fully stocked coffee station, private oversized patio, and a 3-minute walk to DART Station to go anywhere without needing your car. 65" Smart TV, dedicated desk with 27" monitor. Resort pool, 24/7 gym, sky lounge, arcade room -- all free. Sleeps 5. Everything you need, nothing you don\'t.',
    fullAmenities: {Bathroom:['Bathtub','Hair dryer','Cleaning products','Shampoo','Conditioner','Body soap','Shower gel','Full-length mirror'],'Bedroom & Laundry':['Washer','Dryer','Essentials','Hangers','Bed linens','Extra pillows & blankets','Room-darkening shades','Iron','Clothing storage','Air mattress available','Walk-in closet'],Entertainment:['65" Smart TV','Exercise equipment','Ping pong table','Pool table','Arcade games','Theme room','Board games','Star projector'],'Heating & Cooling':['Electric fireplace'],'Kitchen & Dining':['Full kitchen','Refrigerator','Microwave','Cooking basics','Dishes & silverware','Freezer','Dishwasher','Stove','Oven','Hot water kettle','Coffee maker','Wine glasses','Toaster','Baking sheet','BBQ utensils','Dining table','Coffee'],Outdoor:['Patio or balcony','Fire pit','Outdoor furniture','Outdoor dining area','Shared BBQ grill','Sun loungers'],'Parking & Facilities':['Free parking','Pool with tanning ledge','Elevator','EV charger','Gym with spin room'],Building:['Sky lounge with panoramic views','Arcade room & billiards lounge','Co-working spaces','Outdoor firepit & courtyard kitchen','Private pocket park'],'Location':['0.2mi to DART Galatyn Park','CityLine shopping next door','Near UT Dallas','Private entrance']},
    amenityPhotos: {'Star projector':1,'Electric fireplace':2,'Board games':6,'Coffee maker':9,'Full kitchen':10,'Microwave':15,'Refrigerator':10,'Patio or balcony':26,'Full-length mirror':19,'Walk-in closet':20,'Hair dryer':21,'Gym with spin room':28,'Pool with tanning ledge':29,'Sun loungers':29,'Sky lounge with panoramic views':30,'Co-working spaces':31,'Arcade games':32,'Pool table':33,'65" Smart TV':3},
    photoLabels: ['Living Room','Star Projector','Electric Fireplace','65" Smart TV','Media Console','Fireplace & Star Ceiling','Board Games','Dining Area','Living Room Sectional','Coffee Maker','Full Kitchen','Kitchen Counter','Sink & Utensils','Kitchen Decor','Cookware','Microwave','Open Concept','Nightstand','Bedroom Decor','Full-length Mirror','Walk-in Closet','Hair Dryer','Bathroom','Bathroom Vanity','Workspace','Workspace Detail','Patio','Outdoor Seating','Gym with Spin Room','Pool with Tanning Ledge','Sky Lounge','Co-working Spaces','Arcade Games','Pool Table'],
    photos: [
      '93dafcdf-b571-4c4b-8eb5-4cbe3ce87677.jpeg',
      '89ccfecb-1862-4182-bd20-c4bbad80caef.png',
      '32484433-972c-47e0-8f71-74462c4ff6c6.png',
      'fca432a6-c703-4f76-a38f-429966930dca.png',
      '4623846d-d060-4e0e-9b6b-79ce0e3e0150.jpeg',
      '2f796afc-1784-4b2c-b871-7233cd347dd9.jpeg',
      '48d75aba-1d3a-4b74-9c58-354fdf012b6c.png',
      '2c4c6ba7-97b6-4e24-a8f3-22d187206bb5.jpeg',
      '3b3051d2-ff83-4c43-b4f6-fe3a3eee2edb.jpeg',
      '46bd1a12-c297-450c-813c-734d85be26c7.png',
      '1d77fb88-808e-4202-8224-abe02b70b989.png',
      'da58c93b-d4db-4696-b8b3-815d1fbca757.jpeg',
      '574fa453-2e6d-4c98-aafd-5b0433886e8f.png',
      '80fd19b7-2ead-4c54-aaf3-a789ac440dfb.jpeg',
      'ec99ba51-29c7-4616-b82c-4855a5093b41.png',
      'f8af5452-9666-4907-a39c-07c438ba3f63.png',
      'a818f74a-be97-4f4a-86df-b8198233aefd.png',
      'b1f68077-5234-470e-804b-9bc825f5f647.png',
      '804a0e54-f561-4e04-a6f7-5aabc726a43f.jpeg',
      'f13e365e-018d-4a43-aebe-116cac62d919.jpeg',
      'ee9d9278-c947-44de-963f-759dc89db0f8.png',
      'febd1f96-b1ea-445f-9972-6aa68bd870dc.jpeg',
      '59cfd6a2-6b19-452b-948f-01ed09afba51.png',
      'ca31f19c-2689-4b64-b5d8-1714d44c26b2.jpeg',
      'f603692c-be96-4688-8128-8da3ddda4a19.jpeg',
      '7863f6ca-df14-44be-a4a6-efa9242a7712.jpeg',
      '41a4b00f-3e81-4e5c-89f4-82af12c1af00.png',
      'e7984b71-dd78-4ecc-80e5-b030d3c43fe9.jpeg',
      'd133944b-1605-45d8-a844-c3731f3045fb.jpeg',
      '5bb56974-c9f6-4f32-bead-d8744a24996d.png',
      '115b3a6e-8344-41d3-b001-eaad10d55f5e.jpeg',
      'c796c9be-c3e8-44cd-a12f-03a8a6c5a31a.jpeg',
      'cfe26ff4-417a-4adc-86dc-4e1c157a922b.png',
      'dbeb219e-5bd2-405c-8ee9-1090fdcc9c1f.jpeg'
    ]
  },
  'stunning-lake': {
    name: 'Regent Lakefront',
    slug: 'stunning-lake',
    category: 'suite',
    city: 'Irving',
    state: 'Texas',
    hostingId: '862596563097784023',
    guests: 3, beds: 1, baths: 1,
    bedConfig: [{ label: 'Queen Bed', quantity: 1 }, { label: 'Queen Air Mattress', quantity: 1 }, { label: 'L-Shaped Couch', quantity: 1 }],
    rating: 4.74, reviews: 34,
    lat: 32.8686393, lng: -96.9340601,
    isVilla: false,
    amenities: [
      { label: 'Lake View', premium: true },
      { label: '1GB Fiber', premium: true },
      { label: 'Dual TVs', premium: true },
      { label: 'L-Shaped Couch', premium: false },
      { label: 'Pool', premium: true },
      { label: 'Gym', premium: true }
    ],
    description: 'Wake up to stunning lake views in this modern designer suite in Las Colinas. Private balcony, 65" Smart TV in living room plus 50" TV in bedroom. Massive L-shaped couch for epic streaming sessions. 1GB Fiber Wi-Fi, dedicated workspace with 27" monitor. Steps to DART Orange Line. 24/7 access to 2-story gym, waterfront pool, game room, and business center with conference rooms.',
    fullAmenities: {'Scenic Views':['Lake view from private balcony'],Bathroom:['Bathtub','Hair dryer','Cleaning products','Shampoo','Conditioner','Body soap','Shower gel','Full-length mirror'],'Bedroom & Laundry':['Washer','Dryer (in-unit)','Essentials','Hangers','Bed linens','Extra pillows & blankets','Room-darkening shades','Iron','Drying rack','Walk-in closet'],Entertainment:['65" Smart TV (living room)','50" Smart TV (bedroom)','Exercise equipment','Pool table','Board games','Mini basketball hoop'],'Kitchen & Dining':['Full kitchen','Refrigerator','Microwave','Cooking basics','Dishes & silverware','Freezer','Dishwasher','Stove','Oven','Keurig coffee station','Toaster','Baking sheet','BBQ utensils','Dining table','Coffee'],'Work & Tech':['Dedicated workspace','27" monitor','1GB Fiber Internet'],Outdoor:['Private balcony','Outdoor furniture','Outdoor dining area','Shared outdoor kitchen','BBQ grill'],'Parking & Facilities':['Free parking','Pool','Elevator','Gym','2-Story gym (24/7)','Business center','Smart lock entry'],'Location':['Waterfront','Lake access','Steps to DART Orange Line','24-hour housekeeping available']},
    amenityPhotos: {'Private balcony':0,'65" Smart TV (living room)':1,'Full-length mirror':2,'Board games':4,'Full kitchen':5,'Dishwasher':5,'Microwave':8,'Keurig coffee station':13,'Walk-in closet':15,'Iron':15,'Hair dryer':16,'Dedicated workspace':19,'27" monitor':19,'Exercise equipment':20,'Gym':21,'Pool':23,'Pool table':24,'BBQ grill':27,'Washer':28,'Dryer (in-unit)':28},
    photoLabels: ['Private Balcony','65" Smart TV','Full-length Mirror','Open Living','Board Games','Full Kitchen','Kitchen Counter','Cookware','Microwave','Dining Table','Dining & Living','Kitchen Island','Bed Linens','Keurig Coffee Station','Bedroom Detail','Walk-in Closet','Bath Amenities','Bathroom','Fresh Towels','Dedicated Workspace','Exercise Equipment','Gym','Lakefront Promenade','Pool','Pool Table','Game Room','Outdoor Dining','BBQ Grill','Washer & Dryer'],
    photos: [
      '9198323c-4b1b-49c9-a728-37d07c6c7658.jpeg',
      '888a837d-221c-422d-9286-aeaa2ba95d2a.jpeg',
      'f3df3c99-2d91-42db-9705-80968567f456.jpeg',
      '98efe0d1-aac5-4554-b4b8-84153d5df622.jpeg',
      'b76b23f6-3623-4aea-97f3-3c3dd903d629.jpeg',
      '9d2caa63-3829-4cc7-a019-3d6ca1a5b882.jpeg',
      '4260e8e2-f9ee-4820-890c-0f8edc4ef95c.jpeg',
      'b3897dcb-5b0d-4fff-8cc5-ce9579f152ff.jpeg',
      '3d6e90a5-e521-4f4c-b12a-b09f415eef7e.jpeg',
      '23041dc0-7b63-433d-91c8-15e14cd4a4bf.jpeg',
      '9e261182-070d-4223-9a5b-ab806c202fb9.jpeg',
      '8991b94c-d184-4bb5-aff4-c2516ff4a670.jpeg',
      'e0d098ae-a435-4b83-85ed-08fe81487f69.jpeg',
      '05630623-b2ed-4d81-aec7-6e8e8c61be61.jpeg',
      '57af5f40-9b15-4c16-946e-b2821d633df1.jpeg',
      'bc021c4d-d5aa-4251-a8d6-e1de40aca485.jpeg',
      '016fc28d-75be-4583-b494-d375432a7c60.jpeg',
      'f9f79444-ec4a-44c1-ae9c-b690370f061b.jpeg',
      '0790150c-c9d8-4168-9bbc-dc89401a45b2.jpeg',
      'fca0c998-8bf0-409e-bebe-95fa6ebb5872.jpeg',
      '289e15e1-2409-4e53-bf5b-f2be2dc47863.jpeg',
      'bc77a8c4-514c-4dd0-bc4d-df11df6406ea.jpeg',
      '44b8311c-ed9b-4239-af4c-601ee9fd52e6.jpeg',
      '80d97c23-010b-4ed4-bb1e-5f5b3cf4eb50.png',
      '801da323-6bfb-4ef5-8686-3f48ef54aeaa.png',
      '8f7ab31c-9823-41cb-981c-70296403d58a.png',
      '4886a581-3213-4c65-ac6d-9e21930131ad.png',
      '9cd45fb9-89b9-4f2a-9295-d7dc4ee73625.png',
      'ded91f49-7c81-4f69-b23f-3c1a2c8db944.jpeg'
    ]
  },
  'regent-crown': {
    name: 'Regent Crown',
    slug: 'regent-crown',
    category: 'villa',
    city: 'Austin',
    state: 'Texas',
    hostingId: '1226412680139915514',
    guests: 11, beds: 4, baths: 4,
    bedConfig: [{ label: 'King Bed', quantity: 3 }, { label: 'Queen Bed', quantity: 1 }, { label: 'Sleeper Sofa', quantity: 1 }, { label: 'Queen Air Mattress', quantity: 1 }],
    rating: 4.96, reviews: 51,
    lat: 30.2782284, lng: -97.7206557,
    isVilla: true,
    amenities: [
      { label: 'Hot Tub', premium: true },
      { label: '10-in-1 Game Table', premium: true },
      { label: '1 Gbps Google Fiber', premium: true },
      { label: 'Gated Entrance', premium: true },
      { label: 'TV in Every Bedroom', premium: false },
      { label: 'BBQ Grill', premium: false }
    ],
    description: 'Welcome to your Central East Austin retreat! This spacious 4-bedroom, 4-bathroom home comfortably sleeps up to 11 guests, blending modern luxury with cozy comfort. Just 2 miles from Downtown Austin, 2.3 miles from Rainey Street, and 1.5 miles from East 6th Street\'s nightlife, it\'s the ideal home base for family trips, group getaways, or extended stays. Enjoy a 6-person hot tub in the fenced backyard, a 10-in-1 game table, TVs in every ensuite bedroom, a fully equipped kitchen with seating for 8, a private balcony, dedicated workspace, and 1 Gbps Google Fiber Wi-Fi throughout.',
    fullAmenities: {Bathroom:['Bathtub','Body soap','Conditioner','Hair dryer','Hot water','Shampoo','Shower gel'],'Bedroom & Laundry':['Bed linens','Clothing storage','Crib','Dryer','Essentials','Hangers','Iron','Pack ’n Play/travel crib','Room-darkening shades','Washer'],'Heating & Cooling':['Air conditioning','Ceiling fan','Heating'],Entertainment:['Board games','Ping pong table','Pool table','TV'],'Kitchen & Dining':['Baking sheet','Blender','Coffee','Coffee maker','Cookware','Dining table','Dishes and silverware','Dishwasher','Kettle','Kitchen','Microwave','Oven','Refrigerator','Stove','Toaster','Wine glasses'],'Work & Tech':['Laptop friendly workspace','Wireless Internet'],Outdoor:['BBQ grill','Barbeque utensils','Garden or backyard','Hot tub','Outdoor seating (furniture)','Patio or balcony'],'Parking & Facilities':['Free parking on street','Private two-car driveway (gated)','Private entrance'],Safety:['Carbon monoxide detector','Cleaning products','Fire extinguisher','First aid kit','Smoke detector'],'Home Highlights':['Pets allowed','Long term stays allowed']},
    photos: [
      'https://assets.guesty.com/image/upload/v1789014495/production/6a244b0b5428397ca54b4ebf/zomvnsuafnmiwauykxb5.jpg',
      'https://assets.guesty.com/image/upload/v1789012862/production/6a244b0b5428397ca54b4ebf/jhafejunu3hriiskgrsy.jpg',
      'https://assets.guesty.com/image/upload/v1789015191/production/6a244b0b5428397ca54b4ebf/xy59dcujpqpn5ncvnodg.jpg',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/45ed9385-43c0-49-xGFQA',
      'https://assets.guesty.com/image/upload/v1789019466/production/6a244b0b5428397ca54b4ebf/rsgfubxunrvb9alinho8.jpg',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/a33801f8-0a62-4b-SIFod',
      'https://assets.guesty.com/image/upload/v1789016270/production/6a244b0b5428397ca54b4ebf/uxl6jvbmvba59p4mzey0.jpg',
      'https://assets.guesty.com/image/upload/v1788993075/production/6a244b0b5428397ca54b4ebf/p3hvqfxrhkuckmlehyhn.jpg',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/e9ba120a-c5c4-4f-mrsyV',
      'https://assets.guesty.com/image/upload/v1789017894/production/6a244b0b5428397ca54b4ebf/tcvmaywi2vgjeiwuyxbe.jpg',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/8842eea4-509a-42-YDjC5',
      'https://assets.guesty.com/image/upload/v1789005238/production/6a244b0b5428397ca54b4ebf/dmgmay62xuvjtq7dtpan.jpg',
      'https://assets.guesty.com/image/upload/v1789018468/production/6a244b0b5428397ca54b4ebf/zk1caowqkczp5k90xyzu.jpg',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/524ec362-134e-44-gyQ_9',
      'https://assets.guesty.com/image/upload/v1789236663/production/6a244b0b5428397ca54b4ebf/ijxmoetyjqdwcrvmuhzt.jpg',
      'https://assets.guesty.com/image/upload/v1789018631/production/6a244b0b5428397ca54b4ebf/ptfej6egvfpjsp6i3jwx.jpg',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/d3df49f9-4a36-48-Tv7Db',
      'https://assets.guesty.com/image/upload/v1789014094/production/6a244b0b5428397ca54b4ebf/lrwgypnoiswffvsid853.jpg',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/cf03286a-d555-4a-v9QN2',
      'https://assets.guesty.com/image/upload/v1789000700/production/6a244b0b5428397ca54b4ebf/q48ftmn0qkyyjipnvqpx.jpg',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/6e03e9a4-489c-41-tzWfA',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/4dcded55-acd5-4d-sVzRH',
      'https://assets.guesty.com/image/upload/v1789236291/production/6a244b0b5428397ca54b4ebf/rwsfjzuvonklwcoxmuaz.jpg',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/f8b8a90f-b03a-4d-fyMF7',
      'https://assets.guesty.com/image/upload/v1789014900/production/6a244b0b5428397ca54b4ebf/zukzcsmujgy2qask4rq7.jpg',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/18f87f57-1b5d-44-49xw8',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/3de33bf7-e10d-40-4sZj2',
      'https://assets.guesty.com/image/upload/v1789017102/production/6a244b0b5428397ca54b4ebf/il8e5jjkbdkpcc3fvesf.jpg',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/c3267c3a-0ac7-40-5OZGr',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/cc789a46-1827-4a-5Yu6O',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/615700ca-152c-43-Y3Q_m',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/d2501d51-7ada-45-Qq-Z2',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/4ede43fe-6141-41-OpYMJ',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/878b7e43-d62b-4f-c-FQ6',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/e760062b-99f9-46-3MTUy',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/14528500-5c7c-4c-KjI8h',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/abc6b14b-96a1-47-0n9ni',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/91a9d96a-5581-40-NNPlO',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/1d61f048-26a3-48-AQM_0',
      'https://assets.guesty.com/image/upload/v1789016378/production/6a244b0b5428397ca54b4ebf/puhra6mbbu5hve21bcxg.jpg',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/fc0bc63b-0b6d-4f-w5A-_',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/25ef930a-f23b-47-dxJv6',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/bd73ff5c-4c1c-4c-i5y2Z',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/9fab2182-d044-42-ZDS4k',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/55c15803-be73-4d-gsl5R',
      'https://assets.guesty.com/image/upload/v1789013702/production/6a244b0b5428397ca54b4ebf/aywq5bbrlpvfbalgoq5a.jpg',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/52d4f7f7-f112-49-j_Xnh',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/b512979c-dca9-48-wGcOC',
      'https://assets.guesty.com/image/upload/v1788993153/production/6a244b0b5428397ca54b4ebf/iqqhuthaxqigj150jgpl.jpg',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/ec591cfa-9a4d-47-El8fr',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/1be58e38-e4e3-4c-E9dMT',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/df10c306-8ec4-4c-5QqXC',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/8ce6ef70-b4de-4b-NUNkE',
      'https://assets.guesty.com/image/upload/v1789018558/production/6a244b0b5428397ca54b4ebf/majwnvgbovnhtqjo9nyg.jpg',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/d88de9d1-7947-4c-XOrEX',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/a769a60c-560d-4e-SQjMl',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/ece96352-bfab-4a-EzFvP',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/7f24673c-f462-49-nzgzY',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/6a38ce59-bcd9-4d-GEBPo',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/c81d46e7-c98e-4e-taOU6',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/709ed397-3deb-48-XX57s',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/0eee6f8c-2476-45-2E4Ng',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/f3e4608e-5fcc-41-HiM7b',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/3009cd64-1025-40-mDasq',
      'https://assets.guesty.com/image/upload/v1789019028/production/6a244b0b5428397ca54b4ebf/axinjex3cl06gjlwxw0f.jpg',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/d2953759-7e3e-41-eAR2-',
      'https://assets.guesty.com/image/upload/listing_images_s3/production/property-photos/37a28e84556bd0c3cd4270d50fee33d633d5948255c28a92/6aa1b54d75e76f0072ea85f9/ef3dc798-00f1-4f-COaQJ'
    ]
  },
  'regent-sol': {
    name: 'Regent Sol',
    slug: 'regent-sol',
    category: 'villa',
    city: 'Austin',
    state: 'Texas',
    hostingId: '1781499486583237457',
    airbnbUrl: 'https://www.airbnb.com/h/regent-sol',
    guests: 8, beds: 2, baths: 2.5,
    bedConfig: [{ label: 'Queen Bed', quantity: 1 }, { label: 'Full Bed', quantity: 1 }, { label: 'Air Mattress', quantity: 2 }],
    rating: null, reviews: 0,
    lat: 30.2292802, lng: -97.7155341,
    isVilla: true,
    amenities: [
      { label: 'Private Garage', premium: true },
      { label: 'City Skyline View', premium: true },
      { label: 'Private Balcony', premium: true },
      { label: 'Gigabit Wi-Fi', premium: true },
      { label: 'TV in Every Room', premium: false },
      { label: 'Washer & Dryer', premium: false }
    ],
    description: 'Scandinavian luxury in central Austin engineered for beautiful natural light. There are soft throws to go around, plenty of plush towels, and warm lighting after dark. Sleeps 8, with 2.5 baths, a private garage, a private backyard and balcony, TVs in every room, and gigabit Wi-Fi. All about five minutes from downtown Austin and popular hiking trails. Experience Regent Sol: luxury you can actually settle into.',
    fullAmenities: {Bathroom:['Bathtub','Body soap','Conditioner','Hair dryer','Hot water','Shampoo','Shower gel','Towels provided'],'Bedroom & Laundry':['Bed linens','Clothing storage','Dryer','Dryer in common space','Essentials','Extra pillows and blankets','Hangers','Iron','Washer','Washer in common space'],'Heating & Cooling':['Air conditioning','Ceiling fan','Heating'],Entertainment:['Board games','TV'],'Kitchen & Dining':['Baking sheet','Blender','Coffee','Coffee maker','Cookware','Dishes and silverware','Dishwasher','Freezer','Ice maker','Kettle','Kitchen','Microwave','Oven','Refrigerator','Stove','Toaster','Wine glasses'],'Work & Tech':['Internet','Laptop friendly workspace','Wireless Internet'],Outdoor:['Balcony','Garden or backyard','Outdoor seating (furniture)','Patio or balcony'],'Parking & Facilities':['Free parking on premises','Free parking on street','Garage'],Family:['Children’s books and toys','Children’s dinnerware','Family/kid friendly'],Accessibility:['Wide doorway','Wide hallway clearance'],Safety:['Carbon monoxide detector','Cleaning products','Emergency exit','First aid kit','Smoke detector'],Cleaning:['Cleaning Disinfection','Cleaning before checkout','Enhanced cleaning practices','High touch surfaces disinfected'],'Home Highlights':['City View','Long term stays allowed'],'Nearby & Activities':['Cycling','Downtown','Fishing','Golf - Optional','Horseback Riding','Museums','Rock Climbing','Shopping','Theme Parks','Water Parks','Water Sports','Zoo']},
    photoLabels: [
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Dining Area',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 2',
      'Bedroom 2',
      'Bedroom 2',
      'Bedroom 2',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 2',
      'Full Bathroom 2',
      'Full Bathroom 2',
      'Half Bathroom',
      'Half Bathroom',
      'Laundry Area',
      'Private Balcony — Downtown Skyline',
      'Private Balcony at Sunset',
      'Entryway',
      'Upstairs Landing',
      'Entry Hall & Staircase',
      'Reading Nook',
      'Landing Seating Area',
      'Staircase',
      'Living Room — Ambient Lighting'
    ],
    photos: [
      'cdce8b75-70e8-428b-aecf-230ee3c10eff.png',
      'dceb2fef-0038-4a7c-a683-bb8c292f92f8.png',
      '14683042-487d-4b30-91aa-9a9fedc1e1be.png',
      'f9217182-fce6-4c7e-88df-cd72e53cb39b.png',
      'ec8467e4-f818-4960-bb8b-d345a570f81c.png',
      'a58483b4-805d-46a3-8c01-45d3bf3157b8.png',
      '7c93f5ff-372f-47f9-936f-80d1797dc4a5.png',
      '5514dfdb-f7a6-48e4-9b04-6a85aee23554.png',
      'b1b0b853-cf2e-46a5-b0c7-7d760d972782.png',
      '968ba27e-d5e7-4234-a360-77d652e68a09.png',
      '9fa5b763-6d82-4c10-acd0-2525d7aae0da.png',
      '77a388c8-0679-4b41-a222-a9bd02b5c4a1.jpeg',
      '09f5e009-20e2-4391-b301-d257199c03cf.png',
      '92b4d2db-80ca-4f68-b419-6bddd1a6522b.jpeg',
      'b37c67ea-bbb6-463b-ad1a-186a365f0dd4.jpeg',
      'f1a04ae2-3135-4753-a0da-10c3b129e30a.png',
      'a3182f3b-d568-4c73-ae24-d91207f94c3f.png',
      'bd1aa62f-177b-4ac9-96d1-afe562884488.png',
      '68ac3333-392e-4e0b-89c2-6339cc4612a5.png',
      '38bd9a4c-861e-4e96-8a51-dd0525b4e2d8.png',
      '7f65fbdb-8425-4fd9-8c75-85fabc42b501.png',
      '9106a041-ffaa-40e2-a906-3c5a6b49f2a6.png',
      'ba0ebbce-de6d-47ed-833a-a824e8f093b9.png',
      '50b2ab81-116a-4570-9ef9-182f31dcb3fb.jpeg',
      '1293a956-3299-451d-ab73-e895ccdc7957.png',
      '5d7ab0ee-e2b9-46b4-8a4d-ccacf950afa3.png',
      'c1c14eed-76a7-4f7a-b28b-8c4614702445.png',
      'de8b0560-d75e-47c9-8979-ad7eace7d188.jpeg',
      '005c9b99-050c-43ba-8c7c-9cfa5e2b651f.png',
      '9a749e1f-80f2-4a86-bdd2-fa0c6be40fe8.png',
      '33067b48-6187-4a84-ac3f-bbf370bb9087.png',
      '1a828aa0-19bd-465b-9107-24cc0a6f76c3.png',
      'ce0101cd-294b-4227-988a-37df29a5a700.png',
      'a5e82fd6-76e2-49d6-83e5-9e95b24a842f.png',
      '305514a1-b649-4b1b-ae84-fd5de6ec7f7b.png',
      '21e128d4-f7ec-42e5-a6a4-9c91fcaa9f07.png',
      'c82a8e00-c914-4fcd-92bf-997f2281b678.png',
      '0fd1faa7-be48-4d2c-a7e9-479aee179ea0.png',
      '14f79013-0ce2-497c-b0e1-4ede8208b29a.png',
      '070117d9-0718-4c08-bf93-bd65f947d2d2.png',
      '957ee0ac-3b04-46f2-b826-6964ada42591.png',
      'bd30e0ef-a07d-47c0-bbd0-194263be0101.jpeg',
      '79d88c97-1fa5-4fd8-851d-e3ee3b5d6581.png',
      '558b452b-5018-4c57-ae7a-8626bc598a4a.png',
      'c2222a2a-828f-4f83-a286-35780fae1b04.png',
      '3b55c5e6-4f8f-4726-b48e-a7c26af6e514.png',
      'ec5488e3-efc6-4a0a-b993-9f610ce7be55.png',
      '75dcc991-767d-48e9-a826-0109feec79e8.png',
      'd50361fc-1c0c-45a2-8ab7-6b768aa100a9.png',
      'fa80f0f7-9f5f-4603-8bff-c58037d07d2e.png',
      'caf22dd0-7632-457f-ad7e-f669054594b2.png',
      '86cd07c1-814a-4e4d-805d-9f4460042ea2.png',
      '72c4595a-e595-485d-b687-a6966689dd84.png',
      '4ffe6849-bd1f-477e-9748-f9fa21f786a2.png',
      '465d368e-d457-4151-b834-e8a0b3c84a77.png',
      'dfd79328-ded7-4824-af91-91a50c234fa7.png',
      '917a3be8-474c-4788-a41e-27555862966d.jpeg'
    ]
  },
  'regent-soco': {
    name: 'Regent SoCo',
    slug: 'regent-soco',
    category: 'villa',
    city: 'Austin',
    state: 'Texas',
    hostingId: '1787134948454273037',
    airbnbUrl: 'https://www.airbnb.com/h/regent-soco',
    guests: 8, beds: 2, baths: 2.5,
    bedConfig: [{ label: 'King Bed', quantity: 1 }, { label: 'Queen Bed', quantity: 1 }, { label: 'Sofa Bed', quantity: 1 }, { label: 'Air Mattress', quantity: 1 }],
    rating: null, reviews: 0,
    lat: 30.196768, lng: -97.7740115,
    isVilla: true,
    amenities: [
      { label: 'Home Theatre', premium: true },
      { label: 'Game Room', premium: true },
      { label: 'Private Garage', premium: true },
      { label: 'Private Backyard', premium: true },
      { label: '1 Gbps Wi-Fi', premium: false },
      { label: 'Smart TV in Every Room', premium: false }
    ],
    description: 'Stay close to South Congress in a brand-new private designer home made for easy Austin days and cozy nights in, just minutes from live music, coffee, shopping, and downtown Austin. Furnished with $1,500 Tempur-Pedic mattresses, a built-in living room home theatre with 7.1 surround, foosball, indoor golf and basketball, board games, and a private backyard. You\u2019ll also have 1 Gbps Wi-Fi, smart TVs in every room, complimentary laundry, walk-in closets, and a private garage.',
    fullAmenities: {Bathroom:['Bathtub','Conditioner','Hair dryer','Hot water','Shampoo','Shower gel'],'Bedroom & Laundry':['Bed linens','Clothing storage','Dryer','Essentials','Extra pillows and blankets','Hangers','Iron','Room-darkening shades','Washer'],'Heating & Cooling':['Air conditioning','Ceiling fan','Heating','Indoor fireplace'],Entertainment:['Board games','Game console','Sound system','TV'],'Kitchen & Dining':['Baking sheet','Blender','Coffee','Coffee maker','Cookware','Dining table','Dishes and silverware','Dishwasher','Freezer','Kettle','Kitchen','Microwave','Oven','Refrigerator','Stove','Toaster','Wine glasses'],'Work & Tech':['Laptop friendly workspace','Wireless Internet'],Outdoor:['Garden or backyard','Hot tub','Outdoor seating (furniture)','Patio or balcony'],'Parking & Facilities':['Free parking on street','Garage','Private entrance'],Family:['Children’s books and toys','Children’s dinnerware','Crib'],Safety:['Carbon monoxide detector','Cleaning products','First aid kit','Smoke detector'],Cleaning:['Cleaning before checkout'],'Home Highlights':['Long term stays allowed']},
    photoLabels: [
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Dining Area',
      'Dining Area',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 2',
      'Bedroom 2',
      'Bedroom 2',
      'Bedroom 2',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 2',
      'Full Bathroom 2',
      'Full Bathroom 2',
      'Full Bathroom 2',
      'Half Bathroom',
      'Private Backyard',
      'Private Backyard',
      'Laundry Area',
      'Exterior — Private Garage',
      'Game Room',
      'Game Room',
      'Game Room',
      'Game Room',
      'Game Room',
      'Game Room',
      'Entry & Staircase',
      'Stairwell Gallery'
    ],
    photos: [
      '830f39db-f39d-4ff6-998e-4cd0a49dc646.png',
      '72ae152a-646a-4806-b4df-8b621026c015.png',
      'a231bd4d-038b-49d1-865a-a642386dbe3b.png',
      '25f24220-84c3-4c71-a2dc-02492764ce15.png',
      '81a69614-820c-4a95-8126-cc9a2e465bf8.png',
      '9f1ed5f2-3d5a-4c87-b9a9-19ded1bc6de2.png',
      'ddb6bd30-23cb-4e60-9365-365fa149174e.png',
      '0a4e7993-8644-4a07-aa33-1111c56ad22d.png',
      '775839cd-b527-49db-8fcf-9e9331d82d7e.png',
      '85e644e0-55e8-4e87-835a-b92ff884b983.png',
      '0909df2a-a58a-4bc5-9f70-46264593de40.png',
      'c43e9343-0441-4a74-b3e9-85216b3a5260.png',
      '16a7e54c-96f8-4d04-a99f-589234fa063c.png',
      'f83e9147-3ecd-481e-94f7-8215f95e91b2.png',
      '21bd2c21-9db4-49a6-ab6f-296ef37e8a22.png',
      '42becee5-63b1-4df6-a391-82c4423a306e.png',
      '7cbeec15-84e4-4c3d-8496-07a95610406c.png',
      '95838f44-dd50-45ae-96ca-91b7d5d9a348.png',
      '0fae0f43-0384-4a73-8f56-334405cf05a9.png',
      'e100ed3a-072b-4fc5-b4e1-ad1f8430a2e3.png',
      'fbb0c65a-6c92-4382-a7b1-79ffce3fe1b0.png',
      '13f107ca-e580-46a9-a94e-c4d5f45242ce.png',
      '3e8c4639-7cd1-415a-bb0c-335b69556007.png',
      '64598e14-f52a-4dbd-bcdc-5181aaa15c60.png',
      'c27df973-cbe4-4c69-a782-fb06de00a467.png',
      '48f54743-d035-4556-8ed0-193ab9e2eaa1.png',
      'a3a1c599-5fb9-4dab-9ed1-8fe289683fc7.png',
      '93553285-d20f-4cc0-bb05-e7506e18f2ee.png',
      'a8ab5fc2-81f6-4fbb-a38d-00f94c1a1beb.png',
      '8832104a-5cdb-4d2a-8fc2-985baf3cf156.png',
      '714b32f9-e7d7-48cb-b76e-22fb636f2921.png',
      'e0f613b8-2993-49fa-895b-813937a6171a.png',
      'cf1acace-6675-4406-94f4-5f638d97c9d0.png',
      '95215d3b-32b3-4673-af5d-a2ff7bcf92e4.png',
      '0acb337c-1051-4f3e-b7ea-7de608d271aa.png',
      'a2c6e9f3-49c5-4e02-a480-06e1d09dff8f.png',
      '9c21887a-cd17-4d12-b59e-0d99fb0b5aad.png',
      'd49584d7-984d-4115-9bb0-5c8f0ce1e6de.png',
      '9fd30936-ecaf-435d-8ce3-8ddbc83bee90.png',
      'cc3cb288-2e6d-4bbd-9a0a-a46c66751ff3.png',
      'ba18dc46-f63c-47ac-9031-31dd537cc574.png',
      '67a5e149-b513-47fe-b9a8-f7692d4ffd97.png',
      '3ed54260-a1e3-482b-afd2-426882a85e4a.png',
      '6999923a-16f3-4774-ace9-b05af47ceb2d.png',
      'd5bdb113-e79b-4cc2-bbe2-a6f0c3d911d3.png',
      '55cbd6d1-c4f9-440e-8bfc-4e03da5bcc5d.png',
      'cd470ae5-78c4-4394-957a-cc2907a2a2b8.png',
      'b9755b84-51a2-4799-983d-5ff4e73c6f53.png',
      '90cd96ae-650e-4197-8534-4d1e701b82e0.png',
      'd9495fa6-c193-48d3-b855-bb6a014a0799.png'
    ]
  },
  'regent-texan': {
    name: 'Regent Texan',
    slug: 'regent-texan',
    category: 'suite',
    city: 'Round Rock',
    state: 'Texas',
    hostingId: '1796850479451712186',
    airbnbUrl: 'https://www.airbnb.com/h/regent-texan',
    guests: 3, beds: 1, baths: 1,
    bedConfig: [{ label: 'King Bed', quantity: 1 }, { label: 'Sleeper Couch', quantity: 1 }],
    rating: null, reviews: 0,
    lat: 30.4811013, lng: -97.6516299,
    isVilla: false,
    amenities: [
      { label: 'Arcade Basketball', premium: true },
      { label: 'Resort-Style Pool', premium: true },
      { label: '75\" Smart TV', premium: true },
      { label: 'Private Patio', premium: false },
      { label: '24/7 Gym', premium: false },
      { label: 'Washer & Dryer', premium: false }
    ],
    description: 'Stay in a sunlit designer 1BR/1BA in Round Rock, close to The Domain and convenient to Kalahari and Dell Diamond. Start with coffee on your private patio, then head to the resort-style pool. Back home, shoot hoops on the dual-hoop basketball arcade, choose a board game, or stretch out for a movie on the 75-inch TV. A fully stocked kitchen, free parking, in-unit laundry, plush towels and soft throws, a walk-in closet, a vanity mirror and a bedroom TV make it easy to settle in.',
    fullAmenities: {Bathroom:['Bathtub','Body soap','Conditioner','Hair dryer','Hot water','Shampoo'],'Bedroom & Laundry':['Bed linens','Clothing storage','Dryer','Essentials','Extra pillows and blankets','Hangers','Iron','Washer'],'Heating & Cooling':['Air conditioning','Ceiling fan','Heating'],Entertainment:['Board games','Sound system','TV'],'Kitchen & Dining':['Baking sheet','Coffee','Coffee maker','Cookware','Dishes and silverware','Dishwasher','Freezer','Kitchen','Microwave','Refrigerator','Stove','Toaster','Wine glasses'],'Work & Tech':['Internet','Laptop friendly workspace','Wireless Internet'],Outdoor:['Balcony','Outdoor kitchen','Outdoor seating (furniture)','Patio or balcony'],'Parking & Facilities':['Free parking on street','Garage','Private entrance'],'Building & Resort':['Game room','Gym','Resort access','Swimming pool'],Family:['Suitable for children (2-12 years)','Suitable for infants (under 2 years)'],Safety:['Cleaning products','Smoke detector'],Cleaning:['Cleaning before checkout'],'Home Highlights':['Garden View','Long term stays allowed','Pets allowed','Single level home'],'Nearby & Activities':['Cycling','Fishing','Museums','Rock Climbing','Shopping','Theme Parks','Water Parks','Water Sports','Zoo']},
    photoLabels: [
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Workspace',
      'Workspace',
      'Resort Pool',
      'Resort Pool',
      'Arcade & Games',
      'Arcade & Games',
      'Arcade & Games',
      'In-Unit Laundry',
      'Private Patio',
      'In-Unit Laundry',
      'Private Patio'
    ],
    photos: [
      'd2835652-5328-41e1-991a-ba39e2d34b95.png',
      'a9104646-a2aa-49ec-b80d-ec2d3df4a2dc.png',
      '557012da-c062-43c2-a844-7b1a9ac94d2d.png',
      '4c803bfc-487d-446e-a04e-18b401fbd477.jpeg',
      '321a14b7-fb82-4c49-bf00-e295b394c673.png',
      'ef335267-aae3-4edb-b1ff-9b65d0750110.jpeg',
      'd25f815b-ab42-4278-94bf-65a2b3bec8b5.png',
      'dee2bfbe-83c0-4ac0-a6b6-e0e63322b818.jpeg',
      '3edd6535-69b4-4bb9-970e-84a39383f579.png',
      '27eb8c34-7f2b-48d3-9c7e-c33083613f07.png',
      '9cbdfacd-444f-4e02-9cdb-89f5d59545f7.jpeg',
      '8b98a0bb-834b-44ff-9de6-24126a15129d.png',
      '834a31b4-b96b-4fab-83dd-9febae8c4b5d.png',
      'ae9d9441-9559-4761-9980-97db9bdb2922.png',
      '0ee707bd-8ce3-4948-bfad-7624c74e8903.png',
      'e29f29ba-37ad-41ba-a8e2-91a7043dd013.png',
      'a29e5b70-51ab-4539-a74e-dbc6f3122566.png',
      'da0c77ab-29f9-4977-a026-320a19b9e2e1.png',
      '7d39c99d-ae25-4950-850b-898569224175.png',
      '869ce78b-a07a-49f9-8daa-830a3cdd62f8.png',
      'dfa8a22f-f149-41eb-82ac-ac6a429e7436.png',
      'b4ceb38a-ff8a-474a-8ac9-26bf31c2fcde.png',
      '3a09090e-abef-44ce-bf80-22e874dc27bf.png',
      '8ecb7382-b264-44bb-84e6-ecaa6c1af682.jpeg',
      '67068169-5e79-4a1c-ad4f-af2fc46a47ab.png',
      '5056e4ea-8692-4c3c-8ffc-6bcac841382a.png',
      '302ea1c6-6c09-4850-ba86-c33c562c6eba.jpeg',
      '3dd2e94b-8756-4e33-916d-8413cb796880.jpeg',
      'd31aa558-1b8f-4fd8-b156-b70d09243538.png',
      '2cea42e3-6719-440c-a9d3-300ecd5f8226.png',
      'd0ce2bcc-bb02-4e69-90be-e2a88a67fb8d.png',
      'd2e16214-c30a-4bcc-bd29-932256c8322f.png',
      '/images/properties/regent-texan-patio-seating.jpg',
      '/images/properties/regent-texan-laundry-shelf.jpg',
      '/images/properties/regent-texan-covered-patio.jpg'
    ]
  },
  'regent-highland': {
    name: 'Regent Highland',
    slug: 'regent-highland',
    category: 'villa',
    city: 'Dallas',
    state: 'Texas',
    hostingId: '1800288693260869611', // photo CDN path only (Hosting-<id>/original/...); the Airbnb link is airbnbUrl
    airbnbUrl: 'https://www.airbnb.com/h/regent-highland',
    guests: 16, beds: 5, baths: 2.5,
    bedConfig: [{ label: 'King Bed', quantity: 2 }, { label: 'Queen Bed', quantity: 2 }, { label: 'Full Bed', quantity: 2 }, { label: 'Sleeper Couch', quantity: 1 }, { label: 'Queen Air Mattress', quantity: 1 }],
    rating: null, reviews: 0,
    lat: 32.9183339, lng: -96.719317,
    isVilla: true,
    amenities: [
      { label: 'Private Pool & Hot Tub', premium: true },
      { label: 'Game Room', premium: true },
      { label: 'Pool Table', premium: true },
      { label: 'Arcade & Foosball', premium: true },
      { label: 'Fire Pit & BBQ', premium: false },
      { label: 'Kids’ Playroom', premium: false }
    ],
    description: 'Your own pool and spa, a game room with a pool table, foosball, arcade and mini hoops, and a kitchen big enough for everybody to cook together. This five-bedroom Lake Highlands home feels like a boutique resort, with designer touches in every room and a backyard you won’t want to leave. Sleeps up to 16 for family trips, birthdays and friend getaways, a short drive from White Rock Lake and the Dallas Arboretum.',
    fullAmenities: {Bathroom:['Bathtub','Body soap','Conditioner','Hair dryer','Hot water','Shampoo','Shower gel','Cleaning products'],'Bedroom & Laundry':['Bed linens','Clothing storage','Dryer','Egyptian cotton linens','Essentials','Extra pillows and blankets','Hangers','Iron','Mosquito net','Room-darkening shades','Washer'],'Heating & Cooling':['Air conditioning','Ceiling fan','Heating','Indoor fireplace'],Entertainment:['Arcade games','Books and reading material','Life size games','Pool table','Sound system','Theme room','TV'],'Kitchen & Dining':['Baking sheet','Barbecue utensils','Blender','Coffee','Coffee maker','Cooking basics','Dining table','Dishes and silverware','Dishwasher','Freezer','Hot water kettle','Kitchen','Microwave','Mini fridge','Oven','Refrigerator','Rice maker','Stove','Toaster','Wine glasses'],'Work & Tech':['Dedicated workspace','Ethernet connection','Wifi'],Outdoor:['Backyard','Fire pit','Outdoor dining area','Outdoor furniture','Private BBQ grill: charcoal','Private outdoor kitchen','Private patio or balcony','Sun loungers','Beach essentials'],'Parking & Facilities':['Free parking garage on premises','Hot tub','Pool','Private entrance','Free resort access','Laundromat nearby'],Family:['Board games','Babysitter recommendations','Children’s books and toys','Children’s dinnerware','Children\'s playroom','Crib','Fireplace guards','Outlet covers','Pack ’n play/Travel crib','Window guards'],Safety:['Carbon monoxide alarm','Exterior security cameras on property','Fire extinguisher','First aid kit','Smoke alarm'],'Home Highlights':['Cleaning available during stay','Composting','Long term stays allowed','Pets allowed','Recycling','Self check-in','Solar panels']},
    photoLabels: [
      'Pool & Backyard',
      'Pool & Backyard',
      'Pool & Backyard',
      'Pool & Backyard',
      'Pool & Backyard',
      'Pool & Backyard',
      'Exterior',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Kitchen & Dining',
      'Kitchen & Dining',
      'Kitchen & Dining',
      'Kitchen & Dining',
      'Kitchen & Dining',
      'Kitchen & Dining',
      'Kitchen & Dining',
      'Kitchen & Dining',
      'Game Room',
      'Game Room',
      'Game Room',
      'Game Room',
      'Game Room',
      'Game Room',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Workspace',
      'Workspace',
      'Laundry',
      'Entryway'
    ],
    photos: [
      '6714449d-0708-41a8-a939-2ce3bde078b6.png',
      '058ee034-22ba-4b8f-a095-fba1a094874e.png',
      '8268a75f-165a-4c47-b6eb-fc37f917cb1c.png',
      '1da8df0b-b7e7-43d1-8cb9-7d3e0a6f2bae.png',
      '2b96279f-e664-46ee-886c-ea5d89e10708.png',
      '0deb29aa-0eca-49d0-877c-21bee060203f.png',
      '22d65859-76f2-4676-ab8e-e5f1edc84e3d.png',
      '3e6f11e8-7e0f-4634-ade2-eaa8248157c7.jpeg',
      '38bfa8ef-01ff-46ac-b539-284790a3244e.jpeg',
      '80f52a49-f96b-4fd8-8c74-4545f68a5aa6.jpeg',
      '314f813a-d4aa-46c2-9adb-cf76a6c3cf95.png',
      '1a62585b-2c18-4efa-87a7-455232db37b4.jpeg',
      'bc968aac-891c-4db2-9f9c-9eb30aa15bdc.jpeg',
      '44e729af-c8df-40f7-a21e-37e95d00bb7f.png',
      'a7724c9a-352e-4cc5-bbd8-6d3af8d87e49.png',
      'c69d32e7-ad4e-4509-9563-04609de1504b.png',
      '9e82a603-5170-4f59-9e60-334981befff9.jpeg',
      '362dd874-5854-45ba-b2ef-fba933573194.jpeg',
      '74a25cea-4db4-43e6-bb35-35af26fb33d4.png',
      'db0b234c-f52b-4075-975d-e7c9d3556f0b.png',
      '6abf1e35-05c0-499f-8419-58aee1292406.jpeg',
      'f8103018-bfdc-45fc-82bf-c2af3a3df6ff.png',
      '164b6bfd-950f-427a-8fe5-959275bf0960.jpeg',
      'a1565ede-d476-46e5-9d3a-a2f62939a777.png',
      '523ace52-d5ed-4307-bafa-d9d8529daf99.png',
      'dbfc460d-9c45-4503-90a9-554f80f8d9c9.jpeg',
      '7a1e2bb5-e484-42bd-b1e0-1178fc7297f7.jpeg',
      'b0cb1686-9e6d-4507-9386-c8dc5de83038.png',
      '5c82ac36-c8c6-479a-ba13-31b41e8fa9e7.png',
      '85d6886e-dfdd-4ac4-ab83-4d90ffb046a9.png',
      '6f4d293d-2a48-4cfb-9c10-54ae0db80a8b.png',
      '3fa654d6-02c9-4812-8926-5ae8deb43060.jpeg',
      'fdb53bdf-b7e0-4e43-895b-f03dff7ce80b.png',
      '3f09c99b-95a6-40bd-85d1-26bf2c7e7d6c.png',
      '226dc398-3069-4502-8464-6669c9985c55.jpeg',
      '24169c8e-7af7-4599-abeb-39c0f1b64ddf.png',
      '759d3f62-e336-44fc-b6b6-8f01becc9612.png',
      '4a961f3b-e29c-4d3b-adfc-455fd7e2cb3d.png',
      '0bd9b2b7-d021-4b9b-85c7-3f74b193f97d.jpeg',
      'c09c6f05-9572-4f2f-8697-6196ca4dc5c6.jpeg',
      '5d4d04a6-0fa6-483a-9c63-4c31213ac5a2.jpeg',
      'd0f6a4ba-a50b-4f19-b8b2-a4dca96865d5.jpeg',
      'fe5bea8a-c785-4c87-9f71-b75b0ca2896e.jpeg',
      'a33bc8d1-2436-4201-aeda-c275fd02bb11.png',
      '55ad4616-bd80-490a-9490-1e95629a2eaf.png',
      '42cef8f8-f265-43ad-bfa0-7767a4fcf9be.jpeg',
      '24ccc4a5-56f6-4574-9971-6166693730d4.jpeg',
      '5c193887-6649-4c62-938b-4443d7919746.jpeg',
      'b195619a-e455-45f3-9bc9-0deb482f23e7.jpeg',
      '56608dfb-5c61-46dd-af71-5b95655dcdcb.jpeg',
      'e3a3ce7f-b936-4dad-9929-73af0e91dda9.jpeg',
      '0e94c4ff-9652-4519-b037-31dd2da8381b.jpeg',
      '394c9c9b-ee76-42ab-9fec-70d961290765.jpeg',
      '76f4ac7a-c14b-4418-93cd-634170da1fad.png',
      '887071a4-d06e-4f48-9795-eaeaa56dbf7d.png'
    ]
  },
  'regent-edition': {
    name: 'Regent Edition',
    slug: 'regent-edition',
    category: 'suite',
    city: 'Round Rock',
    state: 'Texas',
    hostingId: '1813448223321148346',
    airbnbUrl: 'https://www.airbnb.com/h/regent-edition',
    guests: 4, beds: 1, baths: 1,
    bedConfig: [{ label: 'Queen Bed', quantity: 1 }, { label: 'Sleeper Couch', quantity: 1 }, { label: 'Air Mattress', quantity: 1 }],
    rating: null, reviews: 0,
    lat: 30.481227968837214, lng: -97.6510330450391,
    isVilla: false,
    amenities: [
      { label: 'Arcade Basketball', premium: true },
      { label: 'Resort-Style Pool', premium: true },
      { label: 'Private Patio', premium: true },
      { label: '24/7 Gym', premium: false },
      { label: 'Washer & Dryer', premium: false },
      { label: 'Walk-In Closet', premium: false }
    ],
    description: 'Most short-term rentals feel like sterile showrooms. This sunlit Round Rock 1BR actually feels like home. Start the morning with coffee on your private lounge patio, shoot hoops on the dual-hoop arcade basketball setup, or spend the afternoon at the resort-style pool. A fully stocked kitchen, in-unit washer and dryer, a walk-in closet, a dedicated vanity mirror and a bedroom TV make it easy to settle in, just minutes from The Domain, Kalahari, Dell and Downtown Round Rock.',
    fullAmenities: {Bathroom:['Hair dryer','Hot water','Shampoo'],'Bedroom & Laundry':['Dryer','Essentials','Hangers','Iron','Washer'],'Heating & Cooling':['Air conditioning','Heating'],Entertainment:['TV'],'Kitchen & Dining':['Coffee maker','Cookware','Kitchen','Refrigerator'],'Work & Tech':['Laptop friendly workspace','Wireless Internet'],Outdoor:['Outdoor seating (furniture)'],'Parking & Facilities':['Garage'],'Building & Resort':['Gym','Swimming pool'],Family:['Suitable for children (2-12 years)','Suitable for infants (under 2 years)'],Safety:['Carbon monoxide detector','Smoke detector']},
    photoLabels: [
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Workspace',
      'Workspace',
      'In-Unit Laundry',
      'Game Room',
      'Game Room',
      'Game Room'
    ],
    photos: [
      '122d4d34-ea19-455f-9bfd-58ca127a8aa9.png',
      'fd54af4d-c267-4760-9374-0e0ea05da380.png',
      '2417820c-251e-4412-81d1-336bf4b78085.png',
      '5aa6619a-c847-48e3-9af7-b33881a14281.png',
      'f4d3d745-aa30-44a9-a6b0-15fcc4a738e7.png',
      '8b4d7342-f8aa-4cf9-bb11-42435edc7bdf.png',
      '4abeac62-9aac-4c48-bfac-99e5f283691b.png',
      'f7cac74f-b557-453b-80b0-69e01506b116.png',
      'aebdd3c4-d1f3-458a-9aae-515b6a72c098.png',
      '11960fbe-874b-4054-b0cf-f011bb0b933c.png',
      '5a68ddf6-bb41-477b-af92-06d6aff4f616.png',
      'ee07a5d6-2ccb-43ea-ab5f-fbf9ee7db290.jpeg',
      'b1804225-373d-4b30-b6ff-19096a55ed10.png',
      'c89614f3-55ff-4ea5-bef2-b3dfb5cbbedd.png',
      '0532506e-1db6-4507-bf24-51a1eb719b09.png',
      '21b89a72-16dc-4d2c-aa36-e454a4a9d814.png',
      '4ce32608-5670-4325-ad1f-1f5ffc5891a7.png',
      '1f3c47d7-68ea-4858-aa8a-3cc83c55ab54.png',
      '7e99db4e-f0fc-47b5-b0f7-fe27180f9100.png',
      'd949f11c-5705-484f-a0cd-a26c0ea43965.jpeg',
      'bcfa1a03-b96f-49d2-bec9-a3d20dd867f8.png',
      '52eb582a-c49f-4cf7-970a-cb058ecfdc19.jpeg',
      'b9d5e1e9-bd35-4901-af06-b6ecf7edc983.png',
      '933a0570-70ec-41d9-b8ae-6ae76cc8ca47.png',
      '7b89536e-ed90-44d8-b66e-683d8807a0a6.jpeg',
      'c36a0629-82fe-4b47-a9e8-4847098a53c4.png',
      '9149ddf0-cd1c-4238-9608-2b6d0c57f4bf.png',
      '2836a553-4fb3-4082-bb5b-b73a1133a454.jpeg'
    ]
  },
  'regent-fairyland': {
    name: 'Regent Fairyland',
    slug: 'regent-fairyland',
    category: 'villa',
    city: 'Austin',
    state: 'Texas',
    hostingId: '1833527431805726866',
    airbnbUrl: 'https://www.airbnb.com/h/regent-fairyland',
    guests: 12, beds: 3, baths: 2,
    bedConfig: [{ label: 'Queen Bunk Bed', quantity: 2 }, { label: 'Queen Bed', quantity: 2 }, { label: 'Sleeper Couch', quantity: 1 }],
    rating: null, reviews: 0,
    lat: 30.2549702, lng: -97.7130758,
    isVilla: true,
    amenities: [
      { label: 'Secluded Gazebo', premium: true },
      { label: 'Sleeps Twelve', premium: true },
      { label: 'Marble Finishes', premium: true },
      { label: 'TV in Every Room', premium: false },
      { label: 'Backyard & BBQ', premium: false },
      { label: 'Dedicated Workspace', premium: false }
    ],
    description: 'A newly renovated designer house in East Austin, built around a secluded, storybook gazebo strung with lights. Three bedrooms sleep twelve — two queen bunk beds in the first, a queen in each of the other two, and a sleeper couch in the living room — with marble finishes, a TV in every room and a fully stocked kitchen. Minutes from Lady Bird Lake, East Sixth Street and downtown, with Launderette, La Barbecue and Juan in a Million close by.',
    fullAmenities: {Bathroom:['Bathtub','Body soap','Conditioner','Hair dryer','Hot water','Shampoo','Shower gel','Towels provided'],'Bedroom & Laundry':['Accessible-height bed','Bed linens','Clothing storage','Dryer','Dryer in common space','Essentials','Extra pillows and blankets','Hangers','Iron','Mosquito net','Washer','Washer in common space'],'Heating & Cooling':['Air conditioning','Ceiling fan','Heating'],Entertainment:['TV'],'Kitchen & Dining':['Baking sheet','Blender','Coffee','Coffee maker','Cookware','Dishes and silverware','Dishwasher','Freezer','Ice maker','Kitchen','Microwave','Oven','Refrigerator','Stove','Toaster','Wine glasses'],'Work & Tech':['Desk','Internet','Laptop friendly workspace','Wireless Internet'],Outdoor:['BBQ grill','Balcony','Barbeque utensils','Garden or backyard','Outdoor seating (furniture)','Patio or balcony'],'Parking & Facilities':['Free parking on street','Private entrance','Single level home'],Family:['Family/kid friendly','High chair','Suitable for children (2-12 years)','Suitable for infants (under 2 years)','Window guards'],Safety:['Carbon monoxide detector','Fire extinguisher','First aid kit','Smoke detector'],Cleaning:['Cleaning Disinfection','Cleaning before checkout','Cleaning products','Enhanced cleaning practices','High touch surfaces disinfected'],'Home Highlights':['Long term stays allowed','Pets allowed'],'Nearby & Activities':['Cycling','Fishing','Museums','Rock Climbing','Shopping','Theme Parks','Water Parks','Water Sports']},
    photoLabels: [
      'Gazebo & Patio',
      'Gazebo & Patio',
      'Gazebo & Patio',
      'Gazebo & Patio',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Dining Room',
      'Dining Room',
      'Dining Room',
      'Dining Room',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Bedroom',
      'Workspace',
      'Workspace',
      'Workspace',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Bathroom',
      'Laundry',
      'Hallway',
      'Hallway',
      'Backyard',
      'Backyard',
      'Backyard'
    ],
    photos: [
      '92e365d4-fa5d-4c82-a3cd-68d1f6af30c3.png',
      '447fa9a5-1b94-445f-9777-6c8262b12719.png',
      '11cebc9b-bb57-4bae-9be2-1a95efebcd11.jpeg',
      '32bc456a-d8f4-4e1b-9169-c763e0a30b59.png',
      'ce6adaab-8658-43ad-a844-865053affd0c.png',
      'f12849ab-99df-4072-8da0-3e7881d086fa.png',
      '2ac824db-550a-404a-a6d7-beced96ff66c.png',
      '104b2560-57bf-4214-b95a-9f9894e374e9.png',
      '2cc6a405-5b29-49c0-b154-a042b2dbcf51.png',
      '484ba861-d409-4d65-8855-1e6f2a3aa886.jpeg',
      '5428fdce-b3f7-4c7f-8ea4-4df0e7460ba1.png',
      '6bbd1af6-e470-4961-bbcd-88b2651602a9.png',
      '83d9a271-4079-4b4a-98b2-a37e0679bf2f.jpeg',
      'cff30473-6b1a-401d-b778-7940728b3d81.jpeg',
      '982d03bb-c98c-4f58-b731-21778139c558.jpeg',
      '9827dae2-3dda-4149-b7f6-4eb32d84486f.png',
      'b73236f6-9959-4bd6-8494-72c71cc55d61.jpeg',
      '5d3a7f64-7272-4890-8a81-9a1d69748863.jpeg',
      'a2a26bed-d24a-45f0-8fd3-c5c14d7d1989.jpeg',
      '2d0b6516-b732-462b-9733-c5d425222ed5.jpeg',
      'c8a714dd-aead-48ef-a985-33becc190af4.jpeg',
      '6d456ca0-f314-4cb2-9928-ea7caf1fa1c9.png',
      '61ec11fd-1a4e-4ad0-8b10-2830c2f404ea.jpeg',
      'a797fe41-c6ea-418f-a381-c80fbb94d49f.jpeg',
      '7f61483b-c6c6-411c-9125-884399fcc99b.png',
      '0c9dd6c7-4646-4f7b-bbbb-be74dc7b38a6.png',
      'b17e03ac-d9f4-4768-bdeb-4c50fa9fdafa.jpeg',
      'dab16870-19af-4a78-aaa8-930207298da2.png',
      '644e49b7-9fcf-40f7-b1bf-30120cb27046.png',
      '9a40fc66-872f-416d-94f0-e78a284f2375.png',
      '91c11ecd-c063-44e3-b8d8-b3aa9b26d3bb.jpeg',
      '12b4ac1d-ff9a-45ed-9116-a4c89d39d6b1.jpeg',
      '056b4819-86d6-4ad2-957b-91d1ba52587e.jpeg',
      '2fd9e3e5-c127-41f9-9f8a-2e07a918e656.jpeg',
      '862afada-b737-477a-a427-8d389320c6c0.jpeg',
      'f6043c2a-60cb-4b3e-8c2c-24cd51c1179d.jpeg',
      '0ade8a64-594f-4a8d-b35a-9dfe4ded4992.png',
      'e51cfaa1-a1be-41e5-8bcc-2e667d306ae8.jpeg',
      'd8c8a367-c721-47dd-b9a1-62f26515bc71.jpeg',
      '3c8900fe-9be8-47e7-851a-4385f8bc2ef0.jpeg',
      'f52c15db-374d-434f-bab4-58d0d079eb3c.png',
      'f8f43ece-629e-4643-b7ed-87ea86756c16.png',
      'ac213e50-dd73-484d-94a8-9d47d798a6b5.png'
    ]
  },
  'regent-oakmont': {
    name: 'Regent Oakmont',
    slug: 'regent-oakmont',
    category: 'villa',
    city: 'Houston',
    state: 'Texas',
    hostingId: '1558877725206722464',
    airbnbUrl: 'https://www.airbnb.com/h/oakmontheightsstay',
    guests: 8, beds: 3, baths: 2.5,
    bedConfig: [{ label: 'King Bed', quantity: 1 }, { label: 'Queen Bed', quantity: 1 }, { label: 'Single Bed', quantity: 2 }, { label: 'Couch', quantity: 1 }],
    rating: 4.71, reviews: 17,
    lat: 29.846748, lng: -95.431939,
    isVilla: true,
    amenities: [
      { label: 'Private Backyard', premium: true },
      { label: 'Gated Community', premium: true },
      { label: 'Two-Car Garage', premium: true },
      { label: 'Soaking Tub', premium: false },
      { label: 'Smart TVs', premium: false },
      { label: 'Dedicated Workspace', premium: false }
    ],
    description: 'A three-bedroom house in a quiet gated community in northwest Houston — about 2,200 square feet, with a fenced private backyard, a covered front porch and an attached two-car garage. Upstairs are a king primary suite with a soaking tub and walk-in closet, a queen room and a room with two single beds; a deep sectional in the open living room brings it to eight. Every bedroom has a smart TV, and one pet is welcome (a fee applies). The Heights, Oak Forest, Memorial Park and downtown are all close by. Houston registration STR-2026-000607.',
    fullAmenities: {Bathroom:['Bathtub','Body soap','Conditioner','Hair dryer','Hot water','Shampoo','Shower gel'],'Bedroom & Laundry':['Bed linens','Dryer','Essentials','Extra pillows and blankets','Hangers','Iron','Washer'],'Heating & Cooling':['Air conditioning','Ceiling fan','Heating'],Entertainment:['TV'],'Kitchen & Dining':['Blender','Coffee','Coffee maker','Cookware','Dining table','Dishes and silverware','Dishwasher','Freezer','Kettle','Kitchen','Microwave','Oven','Refrigerator','Stove','Toaster','Wine glasses'],'Work & Tech':['Laptop friendly workspace','Wireless Internet'],Outdoor:['Garden or backyard','Patio or balcony'],'Parking & Facilities':['Garage','Private entrance'],Family:['Suitable for children (2-12 years)','Suitable for infants (under 2 years)'],Safety:['Carbon monoxide detector','Fire extinguisher','Smoke detector'],Cleaning:['Cleaning products'],'Home Highlights':['Long term stays allowed','Pets allowed']},
    photoLabels: [
      'Living Room',
      'Living Room',
      'Kitchen',
      'Kitchen',
      'Dining Area',
      'Dining Area',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Bedroom 2',
      'Bedroom 2',
      'Bedroom 3',
      'Bedroom 3',
      'Full Bathroom 2',
      'Full Bathroom 2',
      'Half Bathroom',
      'Half Bathroom',
      'Laundry Area',
      'Backyard Patio',
      'Front Porch',
      'Exterior — Private Garage',
      'Exterior — Private Garage'
    ],
    photos: [
      'e0565c6b-4309-4af7-8a1a-48924ee91254.jpeg',
      '53f34c2e-c53b-4c16-8dd8-3f6f692eb34b.jpeg',
      '6c91a66c-d256-41a7-bf92-ae97f69e4d39.jpeg',
      'd1d8788a-d82b-4264-b7ff-73035a9123f0.jpeg',
      '5031a060-bcd9-44ee-8fd2-1491cf3d746f.jpeg',
      '91e5938e-1504-4bad-a910-2ff97bb17bd9.jpeg',
      '54e55da6-2348-4a6f-b85a-5646761c0be4.jpeg',
      '1ab8fc36-d46c-4ed9-90ce-3a501c129f1d.jpeg',
      'ce4ac949-9fa2-4378-be1e-f16c7ab7619e.jpeg',
      'fbd04443-e5cf-46cf-8207-8782af5d9846.jpeg',
      '68be82cc-73df-4e91-93d4-119c2ace769e.jpeg',
      '7947ee75-d17b-4a36-99f1-0e88c627f7f4.jpeg',
      '1de972bc-a120-4bf7-bf97-b3937ff571ac.jpeg',
      'ce9168ca-f2b3-495b-bd96-666f4b88fa3e.jpeg',
      '7434fa2d-2e65-4864-950a-4202692ef24f.jpeg',
      'b9603abd-f64f-4c0f-b7ad-178571596919.jpeg',
      'c284dd0d-033f-480a-959a-4ab012c438ca.jpeg',
      '0b5417df-eb85-457f-802c-92143a06d8e3.jpeg',
      'd516794c-eb51-468d-9506-90f5a8e8683c.jpeg',
      '0f853a41-a0b5-44da-8585-b339aa829469.jpeg',
      '5928fc93-5ad6-4643-bac3-b0130dc4feb8.jpeg',
      '6219481d-aed5-4e9f-ab4e-1867a7629127.jpeg',
      '26aa03f4-40ca-4d35-96cb-16ca1c28fa2e.jpeg',
      '58d9e4cc-9229-4b36-88e3-eb27252ea136.jpeg',
      '638882bc-eb1b-4b93-90c3-e84bef280154.jpeg'
    ]
  },
  'regent-metropolitan': {
    name: 'Regent Metropolitan',
    slug: 'regent-metropolitan',
    category: 'villa',
    city: 'Houston',
    state: 'Texas',
    hostingId: '1852724173982561411',
    airbnbUrl: 'https://www.airbnb.com/h/regent-metropolitan',
    guests: 12, beds: 5, baths: 2.5,
    bedConfig: [{ label: 'King Bed', quantity: 1 }, { label: 'Queen Bed', quantity: 4 }, { label: 'Couch', quantity: 1 }, { label: 'Air Mattress', quantity: 1 }],
    rating: null, reviews: 0,
    lat: 29.670789, lng: -95.373773,
    isVilla: true,
    amenities: [
      { label: 'Private Garage', premium: true },
      { label: 'Soaking Tub', premium: true },
      { label: 'LED Lighting', premium: true },
      { label: 'Smart TVs', premium: false },
      { label: 'Dedicated Workspace', premium: false },
      { label: 'Washer & Dryer', premium: false }
    ],
    description: 'A recently built five-bedroom house on the south side of Houston, about 2,300 square feet for up to twelve guests. The open living room runs into a kitchen with a gas range, an island with seating and a pantry, with a dining table beside it. A king and four queens each have their own bedroom with a smart TV, and a couch and an air mattress bring it to twelve. The primary bathroom has a freestanding soaking tub, a separate glass shower and two sinks. There is customizable LED lighting, a dedicated workspace, a washer and dryer and a private garage. Reliant Stadium, the Texas Medical Center, Hermann Park and the Houston Zoo are a short drive away.',
    fullAmenities: {Bathroom:['Body soap','Conditioner','Hair dryer','Hot water','Shampoo','Shower gel','Towels provided'],'Bedroom & Laundry':['Bed linens','Clothing storage','Dryer','Dryer in common space','Essentials','Extra pillows and blankets','Hangers','Iron','Washer','Washer in common space'],'Heating & Cooling':['Air conditioning','Ceiling fan','Heating'],Entertainment:['Board games','TV'],'Kitchen & Dining':['Baking sheet','Blender','Coffee','Coffee maker','Cookware','Dining table','Dishes and silverware','Dishwasher','Freezer','Ice maker','Kettle','Kitchen','Microwave','Oven','Refrigerator','Stove','Toaster','Wine glasses'],'Work & Tech':['Desk','Internet','Laptop friendly workspace','Wireless Internet'],Outdoor:['Patio or balcony'],'Parking & Facilities':['Free parking on premises','Free parking on street','Garage','Private entrance'],Family:['Crib','Family/kid friendly','Suitable for children (2-12 years)','Suitable for infants (under 2 years)'],Safety:['Carbon monoxide detector','Emergency exit','Fire extinguisher','First aid kit','Smoke detector'],Cleaning:['Cleaning Disinfection','Cleaning before checkout','Cleaning products','Enhanced cleaning practices','High touch surfaces disinfected'],'Home Highlights':['Long term stays allowed'],'Nearby & Activities':['Cycling','Fishing','Golf - Optional','Museums','Rock Climbing','Shopping','Theme Parks','Water Parks','Water Sports','Zoo']},
    photoLabels: [
      'Exterior',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Dining Area',
      'Dining Area',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Bedroom 2',
      'Bedroom 2',
      'Bedroom 2',
      'Bedroom 2',
      'Bedroom 3',
      'Bedroom 3',
      'Bedroom 3',
      'Bedroom 3',
      'Bedroom 3',
      'Bedroom 4',
      'Bedroom 4',
      'Bedroom 4',
      'Bedroom 4',
      'Bedroom 5',
      'Bedroom 5',
      'Bedroom 5',
      'Bedroom 5',
      'Bedroom 5',
      'Full Bathroom 2',
      'Full Bathroom 2',
      'Full Bathroom 2',
      'Full Bathroom 2',
      'Full Bathroom 2',
      'Full Bathroom 2',
      'Half Bathroom',
      'Half Bathroom',
      'Half Bathroom',
      'Half Bathroom',
      'Laundry Area',
      'Staircase',
      'Staircase',
      'Hallway',
      'Hallway',
      'Hallway',
      'Closet',
      'Closet',
      'Closet',
      'Garage',
      'Garage'
    ],
    photos: [
      'bf7eb629-90e4-4443-8835-d86de8eae7e1.jpeg',
      '021cbeb2-83c2-4ae2-bd8e-2b211f4adf8b.jpeg',
      '470dae6a-13f5-4717-bc3e-0844b163c346.jpeg',
      '9df91e49-b11d-447b-b6b8-73455dfe70c8.png',
      'e9c15bdd-42dc-4e61-8a3a-b24adbeee099.jpeg',
      '307e3bf3-0bcc-4843-aa1b-045dded4c46d.png',
      '8ad92039-c03d-42db-b874-3fb2eed135f1.png',
      '59feae87-fdc6-4cdd-a696-bc7dc74b7743.jpeg',
      '06a1db80-88c7-4aea-afb9-b4fd13b276da.png',
      '2347e629-5672-4a64-8066-2b97d2e352f9.jpeg',
      'e3650884-5c7c-47b2-ba6e-f7a5800dffc9.jpeg',
      '9ad50266-a575-4514-ab4e-debf6397d967.png',
      '2a8b1aaf-9f4c-4e5a-88a6-3ae76d053499.png',
      '501c1491-b78c-459a-8335-6da2553d6ca9.png',
      '45d244f1-ed80-46e4-93dc-5078aa491c7b.png',
      '5e91edae-ae5f-4cbb-9a21-cfec42ac6ab1.png',
      '384436d6-38fb-4003-9b13-e3c0305acd52.jpeg',
      '70c7118b-a112-4ca2-ba27-2d5b7bbed6e8.png',
      'a520ae57-ad2d-4200-8bd4-84d009229661.png',
      'd4d85547-897c-4693-b1bb-9c47783f8a05.png',
      '6c53b18a-c4be-40db-8111-66499b12322f.jpeg',
      '8b38f9a9-2731-4539-ab22-5c725eb5b197.png',
      '9cffaec8-b7c1-4589-90b9-dcfa2c02db09.jpeg',
      'a560a51d-c7d2-4ab4-9e49-bfacfe534a5b.jpeg',
      '918996e5-cdbb-439b-8e0f-0c16312a870f.png',
      '4a344be8-b323-4af3-bfee-5f7c6a34172d.jpeg',
      '503bc305-d32a-49ce-99a1-b0766050a1c5.jpeg',
      '8fd66cb1-ec82-47f6-ba01-84e9dec17e98.jpeg',
      '02c86811-a58e-4f60-84a2-0a864b286f1e.jpeg',
      '5a59d9b4-5992-48dc-b09c-ba86641de7e7.png',
      '37d3911e-3179-4cae-87c8-c8b1c7e94fac.jpeg',
      '68fe8ab7-d75b-4580-bb3f-903c93ca806f.jpeg',
      '7ca743dc-0e42-4cc3-920d-bb3b251409e0.jpeg',
      '2226658d-6620-40e9-863c-abc9a2a6671d.png',
      'f6ce72c2-1e09-40c2-9bee-9b87d4c971d3.png',
      '9313e192-6d14-44b3-b32b-986f20f9048b.jpeg',
      '578f1268-e84c-4f55-8562-47a3f87965d3.jpeg',
      '0a11904e-a019-4702-947b-bc223c7a76a4.jpeg',
      'f821ea38-c046-4856-a555-3a633651e620.jpeg',
      '703f0927-8980-49d8-ac8f-e48ca396b915.png',
      '70a6c536-b724-4112-81ec-5d81fcd315ff.jpeg',
      '529d7dff-7e3a-45cc-9bba-59ff84d63009.png',
      'ebf056cb-d984-49a1-850e-8b097a3921a4.png',
      '986add1b-7e5a-4f2b-84e7-9d79ce235844.jpeg',
      'ef6b4c61-763d-4326-be8b-e96ef8288c5a.png',
      'beea6ba6-8487-4a34-a569-55d42d9201e5.png',
      '6b077a69-9b1f-4dab-85b4-8f15b2ecc7ff.jpeg',
      '2f437d9a-2bfd-4745-8d26-d6ef3b536efc.png',
      'd2511136-6c42-4a12-9d58-2d3bf38e41df.jpeg',
      '15db4efb-8ad3-49bc-b06c-1db11120d986.jpeg',
      '2e01c9e7-8ffd-477b-b867-b1ab14a0c019.jpeg',
      '2fae7c7f-2cad-4964-bb75-374886e22d3d.jpeg',
      '70013456-3818-412e-ba3d-3c1a825d1ab6.png',
      '83352e9f-7ca1-4066-883a-57b98786d4a4.png',
      'e20ba358-1c0f-45fa-b6ea-b7ec3b10b409.jpeg',
      '9a472edc-7b1e-4546-b090-19ba0f39f02b.png',
      '4c4b0220-466e-4d5b-a5b1-ac88dd9e5366.jpeg',
      '0b486223-e7af-424d-a273-a1ac8b5149a3.png',
      'a9044155-d8f6-44ae-9fc2-17c3d0b2cfee.jpeg',
      '01682018-8223-4dfd-aed7-04c4f4235899.png',
      'b3f7eb6a-a9b2-4a4f-af95-62276a046e54.png',
      '0d99b9ad-8339-4fc0-a72c-4acc8e358ffd.jpeg',
      '65cbd11b-41f8-4fbd-b4ee-1eb36dbda6ed.jpeg',
      'da8ff948-2a96-4c21-8e8a-24ccf41fe6b3.png',
      'ca0c26b8-6f1c-48e0-8506-f817d201a9bd.jpeg',
      '3d448bee-837b-499c-bb17-c830b6a559b0.png',
      '586f0631-069b-4311-9d0e-f3c8444da2e7.png',
      '6305ebb9-0d3c-4491-addf-d156d9ecb767.jpeg',
      '47207a73-2c74-4ca4-9691-b38701ab9e3d.jpeg',
      '9fc8108c-fe14-4651-9972-1ac25a3327c9.png',
      '26c158d6-8236-48b8-bdd9-345378796494.png',
      'fda34bf1-0f44-4b25-83e1-c49d7b7c6e1a.png'
    ]
  },
  'regent-bloom': {
    name: 'Regent Bloom',
    slug: 'regent-bloom',
    category: 'villa',
    city: 'Houston',
    state: 'Texas',
    hostingId: '1852700906571951119',
    airbnbUrl: 'https://www.airbnb.com/h/regent-bloom',
    guests: 12, beds: 4, baths: 3,
    bedConfig: [{ label: 'King Bed', quantity: 1 }, { label: 'Queen Bed', quantity: 4 }, { label: 'Couch', quantity: 1 }, { label: 'Air Mattress', quantity: 1 }],
    rating: null, reviews: 0,
    lat: 29.684697, lng: -95.369154,
    isVilla: true,
    amenities: [
      { label: 'Hot Tub', premium: true },
      { label: 'Game Room', premium: true },
      { label: 'Balcony', premium: true },
      { label: 'BBQ Grill', premium: false },
      { label: 'Dedicated Workspace', premium: false },
      { label: 'Washer & Dryer', premium: false }
    ],
    description: 'A two-story, four-bedroom house near the Texas Medical Center for up to twelve guests. The garage is now a game room with a pool table that converts to ping-pong, a retro arcade machine and a golf practice net. Out back are a private jetted hot tub, a grill, outdoor dining under string lights and a trampoline for the kids, and upstairs there is a covered balcony with a hanging egg chair. The living room, with an electric fireplace, opens into the kitchen and dining area. A king bedroom, a bedroom with two queens and two more queen bedrooms each have their own look, and a couch and an air mattress bring it to twelve. There are three full bathrooms, a dedicated workspace and a washer and dryer.',
    fullAmenities: {Bathroom:['Bathtub','Body soap','Conditioner','Hair dryer','Hot water','Shampoo','Shower gel','Towels provided'],'Bedroom & Laundry':['Bed linens','Clothing storage','Dryer','Dryer in common space','Essentials','Extra pillows and blankets','Hangers','Iron','Room-darkening shades','Washer','Washer in common space'],'Heating & Cooling':['Air conditioning','Ceiling fan','Heating','Indoor fireplace'],Entertainment:['Board games','Game room','Ping pong table','Pool table','TV'],'Kitchen & Dining':['Baking sheet','Blender','Coffee','Coffee maker','Cookware','Dining table','Dishes and silverware','Dishwasher','Freezer','Ice maker','Kettle','Kitchen','Microwave','Oven','Refrigerator','Stove','Toaster','Wine glasses'],'Work & Tech':['Desk','Internet','Laptop friendly workspace','Wireless Internet'],Outdoor:['BBQ grill','Balcony','Barbeque utensils','Garden or backyard','Hammock','Hot tub','Outdoor kitchen','Outdoor seating (furniture)','Patio or balcony'],'Parking & Facilities':['Free parking on premises','Free parking on street','Private entrance'],Family:['Babysitter recommendations','Children’s books and toys','Family/kid friendly','Suitable for children (2-12 years)','Suitable for infants (under 2 years)'],Safety:['Carbon monoxide detector','Emergency exit','First aid kit','Smoke detector'],Cleaning:['Cleaning Disinfection','Cleaning before checkout','Cleaning products','Enhanced cleaning practices','High touch surfaces disinfected'],'Home Highlights':['Long term stays allowed','Luggage dropoff allowed','Pets allowed'],'Nearby & Activities':['Cycling','Downtown','Fishing','Horseback Riding','Museums','Rock Climbing','Shopping','Theme Parks','Water Parks','Water Sports','Zoo']},
    photoLabels: [
      'Exterior',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Living Room',
      'Game Room',
      'Game Room',
      'Game Room',
      'Game Room',
      'Game Room',
      'Game Room',
      'Game Room',
      'Game Room',
      'Game Room',
      'Hot Tub',
      'Hot Tub',
      'Hot Tub',
      'Hot Tub',
      'Backyard',
      'Backyard',
      'Backyard',
      'Backyard',
      'Backyard',
      'Backyard',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Kitchen',
      'Dining Area',
      'Dining Area',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Bedroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Full Bathroom 1',
      'Bedroom 2',
      'Bedroom 2',
      'Bedroom 2',
      'Bedroom 2',
      'Bedroom 2',
      'Bedroom 2',
      'Bedroom 3',
      'Bedroom 3',
      'Bedroom 3',
      'Bedroom 3',
      'Full Bathroom 2',
      'Full Bathroom 2',
      'Full Bathroom 2',
      'Full Bathroom 2',
      'Bedroom 4',
      'Bedroom 4',
      'Bedroom 4',
      'Bedroom 4',
      'Bedroom 4',
      'Full Bathroom 3',
      'Full Bathroom 3',
      'Full Bathroom 3',
      'Full Bathroom 3',
      'Balcony',
      'Balcony',
      'Balcony',
      'Balcony',
      'Laundry Area',
      'Laundry Area',
      'Hallway',
      'Closet',
      'Closet',
      'Closet',
      'Closet',
      'Exterior',
      'Exterior'
    ],
    photos: [
      'f5186580-fcdc-4deb-a594-f99387fd0c33.png',
      '3b3590fa-af13-472b-86f3-213b2c16aa2d.png',
      'c327cde3-1bc8-453b-bddd-82681531f049.png',
      '45ef118c-e94a-44ae-97de-e215a4516b4c.png',
      'faf3747f-9257-4659-9bdb-47451048d510.png',
      '3d999e9e-7cf2-4be4-ba55-47b4c4606945.png',
      '5ec8c19d-ae8b-40f9-bf95-91fce15230a5.png',
      '9c5d275d-0ac1-434b-93d7-d90ccfe5737d.png',
      'a6b1b650-c769-4b33-b97e-147295aed82e.png',
      '259c4dd4-a04b-4296-9005-69cc5392a2f4.png',
      '5a05383b-9350-4c06-b49e-433a6bbb61e2.png',
      '45be153e-eabd-48b3-b354-6dd5a014e04a.png',
      '91678fe5-3f5b-4e0b-87f4-70a79742845b.png',
      'ee682426-66be-4e8f-b71d-7f5cf4adcc6a.png',
      '99e51bc3-005b-4943-805a-0937bf5ce00e.png',
      '65607d96-9f4e-4a76-ae67-0acf4e70b70e.png',
      '105f4ec5-870b-46cc-a4ec-f54c0b970e25.png',
      '2a1789db-5238-4c9e-8850-292547b7e5ed.png',
      'a1bd99a7-51e8-4d14-9137-b85e3fcee1b6.png',
      'bb3920ac-92a7-40b1-b9d9-33264fbe0ceb.png',
      '8541dfaf-13c9-446b-8ba6-2622b21e8d85.png',
      '6bed8f73-9a39-4d08-b627-90d9aeec46de.png',
      '9ffe27e2-d27f-4941-a547-85e25631e7b9.png',
      '61c40164-2b6a-42b8-918c-a3c9035e1b70.png',
      'ac3d43b7-ad3a-45ec-baa2-011984347b0a.png',
      '8fc717eb-8567-44aa-b2be-34ddc9373ba5.png',
      '357fd734-99ef-4ed9-8a70-ecb35856d3d2.png',
      '92249638-6502-42a3-bd3c-d74d68383e40.png',
      'c5eb0346-f449-4e7b-ad0a-8c8da548f4b0.png',
      '030fe392-a44e-4b93-b471-a40225b0819c.png',
      'da94686d-39d0-4c0a-80f7-bbad4a4b43ce.png',
      'fe6aac3b-c249-4f8a-ba1d-a2bcbe8901ea.png',
      '26c58e4b-1ae6-4e1f-89b9-a1706f88a794.png',
      'dc5a04d9-6ee0-4612-afc0-c8a6cfb5f3c6.png',
      '930e04dc-8ad8-400d-87d4-f707fec4b2a1.png',
      'e326ab36-8cf7-426a-81ce-6cd62ca15062.png',
      '9f951653-e95c-40ea-8d2a-19562106ca92.png',
      '474bc7c8-fdc1-428c-9daf-7b3773c5e82f.png',
      'a3193946-87cc-4524-9388-26580df12a99.png',
      '70e9b81b-efd4-4ea6-b820-59d35bd325dc.png',
      '65396d64-a05f-4b76-a9d2-198177ed508a.png',
      '1042912b-ff32-4831-84df-831da3ee57a4.png',
      'e542525c-6fb4-48cf-ab47-b90031f34860.png',
      'd2c0a418-d4f1-4bd9-98b8-334a8a203617.png',
      'c8f4b5ae-8fec-420e-98aa-6c2fcc6e1bc1.png',
      'edc95ead-aa92-49f9-8c6f-04d2b899c3c0.png',
      '34213533-9160-4e06-aaad-adb7659bc1b8.png',
      '9fc25112-f11e-4a10-88a7-1dc3b58c867a.png',
      'ef469cf8-06dd-42e2-ac19-49413067e537.png',
      '82d98dd3-4e23-4f79-842f-b11fed2e0080.png',
      'fc2b2b26-f498-4614-99fc-195a97c82b17.png',
      '6fcce8e7-20ba-49dc-b9c9-93dedbd505c9.png',
      '8cb0b50f-625a-4dff-a550-be4da11ec10a.png',
      'dc19c0ea-1346-4e4b-889a-0f1d2087dbd6.png',
      '1f72ea35-f866-4a5c-b798-c4d409e41e84.png',
      '659ebdf0-f9d3-42dc-981c-27a5b4a9a039.png',
      '445be037-12be-44b0-b441-9693f9b93541.png',
      'e59d9878-93c7-48df-b949-5ee7ec2ca471.png',
      'd7b784e9-9ca5-419a-b495-3a77f6ae476b.png',
      '96ad88ee-4968-4ac1-bd5e-865dca7e3e0e.png',
      '52ab0537-404c-4f8c-ab1c-ad3e3b8d1f61.png',
      '2bda7fc8-503b-451e-956c-98c1570da839.png',
      '945c80e4-7289-49a7-a322-88182d3d51c1.png',
      'a8cc818b-d59c-4401-8264-bff5fd8cfff1.png',
      '2a391779-9e1c-4320-8dd8-bdfce16a08e3.png',
      '2169ec30-b4b4-4317-bdf0-1843cebef3a4.png',
      '0ba61bc2-013c-459d-a561-aeb585140c59.png',
      'ace2336a-cfe2-440d-8dc5-69d039b4090e.png',
      'e21686c4-8748-43ab-8a1b-81952ecf1948.png',
      '8a2b26d8-15d2-4c7d-a37f-376c12c5cdea.png',
      '61e1ae87-cd84-4a98-81b0-ea3b2d98eec3.png',
      '8c691aa3-9e76-4fd1-8fbc-1198caf72af1.png',
      '476df1d2-8a10-4468-b5d8-1e7aa0fc7d41.png',
      'b2076e32-a278-4e7a-aed3-67ad3c86253a.png',
      '02329e42-3827-4d45-96ff-ba8690cdd3b0.png',
      '002f1f17-981f-45a6-bf00-afca8ebe1e72.png',
      '72f1813d-b82f-4ce6-89ae-cd935f74c3e0.png',
      'b199f1e6-cf63-417f-9e0e-789889ad0802.png',
      'b6595c20-3840-49c6-8108-daac42383475.png',
      '63861b9b-1db5-491d-9692-832e4c624a7d.png',
      '3b90e8c6-faa4-43bf-a987-2022fa2ffafd.png',
      '26b5d8f2-fda3-4d0a-bd40-035dbc518fb1.png',
      '695316fc-3fd0-4885-a823-8a95f9f5abfc.png',
      'd8fc0ef9-b60c-4202-92a4-cdbc7ee5ca1d.png',
      'e6aed2d1-9a42-4d45-853a-06992253bf56.png'
    ]
  },
};

const GUESTY_MAP = {
  'regent-villa': '6a3874d5bcc80700147920ca',
  'regent-skyline': '6a4edd9fab1bbe001491a4e4',
  'cozy-designer': '6a29dcff12cbdd0015a65a7d',
  'designer-game': '6a29dc9862094a0012dfda6f',
  'lake-view': '6a29dcfa14fca300148799c2',
  'executive': '6a29dc944052f30019465228',
  'stunning-lake': '6a29dc8f5f85640014dfe380',
  'regent-crown': '6aa1b54d75e76f0072ea85f9',
  'regent-sol': '6ab471bc946a45001142aa79',
  'regent-soco': '6abeb5131911ca0049cbf028',
  'regent-texan': '6ad0645f394a9700317801ec',
  'regent-highland': '6b32cbf671bd0900133b2db0',
  'regent-edition': '6aeed2683fcdfe00129937b6',
  'regent-fairyland': '6b135df42f9c560014d13b7e',
  'regent-oakmont': '6b35ae2ab41dd500f3c6eb7e',
  'regent-metropolitan': '6b36045ff2da8200fd8849cb',
  'regent-bloom': '6b361e0bfaa77c00134d8caf',
};

// Builds a displayable photo URL for a property photo entry. Legacy
// properties store bare Airbnb photo UUIDs (synced by hand) and need the
// muscache hosting CDN prefix; newer properties pulled straight from Guesty
// store full Cloudinary asset URLs already, which just need a width
// transform inserted for responsive sizing.
function photoUrl(prop, filename, width) {
  // Locally hosted photos (served from public/) are stored pre-sized and
  // already compressed, with no CDN to resize them, so they pass through
  // untouched and the requested width is ignored.
  if (typeof filename === 'string' && filename.startsWith('/')) return filename;
  if (typeof filename === 'string' && /^https?:\/\//.test(filename)) {
    return filename.includes('/image/upload/')
      ? filename.replace('/image/upload/', `/image/upload/w_${width},q_auto,f_auto/`)
      : filename;
  }
  return `https://a0.muscache.com/im/pictures/hosting/Hosting-${prop.hostingId}/original/${filename}?im_w=${width}`;
}

// ── Live galleries ──
// Listings whose photos are read from Guesty at runtime rather than the hand-
// synced arrays in PROPERTY_DATA, so a gallery updated in Guesty (new photos,
// new order, new captions) reaches every page without a code change. The
// static arrays stay as the fallback whenever Guesty is unreachable or returns
// too few pictures to be a real gallery.
// ── Homes not yet on the booking website ──
// A listing can exist in Guesty before it is switched on for Guesty's booking
// website, and until then every Book button opens "Page Not Found". Slugs listed
// here are checked every 10 minutes; while the page is missing, Book goes to the
// home's Airbnb listing. The first 200 switches the home to direct booking.
const BOOKING_SITE = 'https://regent.guestybookings.com/en/properties/';
const awaitingBookingSite = new Set(['regent-oakmont']);

function bookingUrlFor(slug) {
  const airbnb = PROPERTY_DATA[slug] && PROPERTY_DATA[slug].airbnbUrl;
  if (awaitingBookingSite.has(slug) && airbnb) return airbnb;
  return `${BOOKING_SITE}${GUESTY_MAP[slug] || ''}`;
}

function checkBookingSite() {
  for (const slug of awaitingBookingSite) {
    const req = require('https').get(`${BOOKING_SITE}${GUESTY_MAP[slug]}`, (res) => {
      res.resume();
      if (res.statusCode === 200) {
        awaitingBookingSite.delete(slug);
        console.log(`Booking site: ${slug} is published, Book now goes direct.`);
      }
    });
    req.setTimeout(10000, () => req.destroy());
    req.on('error', () => {});
  }
}

const LIVE_PHOTO_SLUGS = ['regent-sol'];
const MIN_LIVE_PHOTOS = 5;
const STATIC_GALLERIES = {};
const liveGalleries = {}; // slug -> { photos, photoLabels }

function captionLabel(caption) {
  const c = String(caption || '').replace(/\s+/g, ' ').trim();
  return c.length > 70 ? c.slice(0, 67).trimEnd() + '…' : c;
}

// Swap the live gallery into PROPERTY_DATA in place, so every reader (pages,
// JSON-LD, map/availability APIs) sees the same photos. Synchronous: callers
// pass the listings they already fetched.
function applyLivePhotos(listings) {
  for (const slug of LIVE_PHOTO_SLUGS) {
    const prop = PROPERTY_DATA[slug];
    if (!prop) continue;
    if (!STATIC_GALLERIES[slug]) {
      STATIC_GALLERIES[slug] = { photos: prop.photos, photoLabels: prop.photoLabels, amenityPhotos: prop.amenityPhotos };
    }
    const l = (listings || []).find(x => x.slug === slug);
    const pics = (l && Array.isArray(l.pictures) ? l.pictures : []).filter(p => p && /^https?:\/\//.test(p.url));
    if (pics.length < MIN_LIVE_PHOTOS) continue; // keep whatever is current (live or static)
    const photos = pics.map(p => p.url);
    const photoLabels = pics.map(p => captionLabel(p.caption));
    liveGalleries[slug] = { photos, photoLabels };
    prop.photos = photos;
    prop.photoLabels = photoLabels;
    // amenityPhotos are indices into the old gallery; they would now point at
    // the wrong pictures, so the amenity-to-photo links are dropped.
    prop.amenityPhotos = {};
  }
}

async function refreshLivePhotos() {
  try {
    applyLivePhotos(await guesty.getListings());
  } catch (err) {
    console.warn('Live gallery refresh failed:', err.message);
  }
}

// ── Standalone Property Pages ──

// Reverse lookup: Guesty listing _id -> local slug (derived from GUESTY_MAP).
// Lets Google Vacation Rentals / Guesty booking URLs shaped like
// /properties/<guestyListingId> resolve to the same full-page property view.
const LISTING_ID_TO_SLUG = Object.fromEntries(
  Object.entries(GUESTY_MAP).map(([slug, listingId]) => [listingId, slug])
);

// Accepts a local slug (e.g. "executive") OR a Guesty listing _id
// (e.g. "6a29dc944052f30019465228") and returns the canonical local slug, or null.
function resolvePropertySlug(idOrSlug) {
  if (!idOrSlug) return null;
  if (Object.prototype.hasOwnProperty.call(PROPERTY_DATA, idOrSlug)) return idOrSlug;
  if (Object.prototype.hasOwnProperty.call(LISTING_ID_TO_SLUG, idOrSlug)) return LISTING_ID_TO_SLUG[idOrSlug];
  return null;
}

const PROPERTY_NOT_FOUND_HTML = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Property Not Found</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f5f5f5;color:#333}
.box{text-align:center;padding:40px}.box h1{font-size:120px;margin:0;color:#ccc}.box p{font-size:18px;margin:12px 0}
.box a{color:#b08d57;text-decoration:none;font-weight:600}</style></head>
<body><div class="box"><h1>404</h1><p>Property not found.</p><p><a href="/">Browse all properties</a></p></div></body></html>`;

// Renders the standalone full-page property view for a known local slug.
function renderPropertyPage(slug, res) {
  const prop = PROPERTY_DATA[slug];
  if (!prop) {
    return res.status(404).send(PROPERTY_NOT_FOUND_HTML);
  }

  const templatePath = path.join(__dirname, 'public', 'property.html');
  if (!fs.existsSync(templatePath)) {
    return res.status(500).send('Property template not found');
  }
  let html = fs.readFileSync(templatePath, 'utf8');

  const coverPhoto = prop.photos[0];
  const coverImage = photoUrl(prop, coverPhoto, 1200);
  const guestyUrl = bookingUrlFor(slug);
  // www, not the apex: the apex 301s here, and a canonical that points at a
  // redirect is a wasted signal.
  const ogUrl = `${SITE_ORIGIN}/property/${slug}`;

  // Escape for safe embedding in JS single-quoted string literal
  const propertyJson = JSON.stringify(prop)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/<\//g, '<\\/');

  html = html
    .replace(/\{\{PROPERTY_JSON\}\}/g, propertyJson)
    .replace(/\{\{SLUG\}\}/g, slug)
    .replace(/\{\{NAME\}\}/g, prop.name)
    .replace(/\{\{DESCRIPTION\}\}/g, prop.description)
    .replace(/\{\{CITY\}\}/g, prop.city)
    .replace(/\{\{STATE\}\}/g, prop.state)
    .replace(/\{\{GUESTS\}\}/g, String(prop.guests))
    .replace(/\{\{BEDS\}\}/g, String(prop.beds))
    .replace(/\{\{BEDS_SUFFIX\}\}/g, prop.beds > 1 ? 's' : '')
    .replace(/\{\{BATHS\}\}/g, String(prop.baths))
    .replace(/\{\{BATHS_SUFFIX\}\}/g, prop.baths > 1 ? 's' : '')
    .replace(/\{\{AIR_MATTRESS_PILL\}\}/g, (slug === 'regent-skyline' || slug === 'lake-view' || slug === 'executive' || slug === 'regent-crown' || slug === 'regent-sol' || slug === 'regent-soco' || slug === 'regent-highland' || slug === 'regent-edition' || slug === 'regent-metropolitan' || slug === 'regent-bloom')
      ? '<div class="stat-pill air-mattress"><svg viewBox="0 0 24 24"><path d="M2 18v-1a4 4 0 0 1 4-4h12a4 4 0 0 1 4 4v1"/><path d="M6 13V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v9"/><path d="M2 18h20"/><path d="M4 21h16"/></svg><span class="stat-text">+ ' + (slug === 'regent-edition' || slug === 'regent-metropolitan' || slug === 'regent-bloom' ? 'Air Mattress' : 'Queen Air Mattress') + '</span></div>'
      : '')
    .replace(/\{\{HOSTING_ID\}\}/g, prop.hostingId)
    .replace(/\{\{COVER_IMAGE\}\}/g, coverImage)
    .replace(/\{\{GUESTY_BOOKING_URL\}\}/g, guestyUrl)
    .replace(/\{\{OG_URL\}\}/g, ogUrl)
    .replace(/\{\{AIRBNB_URL\}\}/g, prop.airbnbUrl || ('https://www.airbnb.com/rooms/' + prop.hostingId))
    .replace(/\{\{IS_VILLA\}\}/g, String(prop.isVilla))
    .replace(/\{\{RATING\}\}/g, prop.rating !== null ? String(prop.rating) : '')
    .replace(/\{\{REVIEWS\}\}/g, String(prop.reviews))
    .replace(/\{\{LAT\}\}/g, String(prop.lat))
    .replace(/\{\{LNG\}\}/g, String(prop.lng))
    .replace(/\{\{CATEGORY\}\}/g, prop.category);

  res.send(html);
}

// Builds the VacationRental JSON-LD block for a property page. Every value is
// read from PROPERTY_DATA — nothing is invented. Fields the data cannot back
// (a rating on a listing with none, a price when the live rate has not been
// fetched) are omitted rather than guessed, because a schema that overstates
// is worse than one that is merely incomplete.
function buildPropertyJsonLd(prop, ogUrl, coverImage) {
  const images = prop.photos.slice(0, 8).map(
    f => photoUrl(prop, f, 1200)
  );

  const amenities = [];
  Object.keys(prop.fullAmenities || {}).forEach(cat => {
    prop.fullAmenities[cat].forEach(name => {
      amenities.push({ '@type': 'LocationFeatureSpecification', name: name, value: true });
    });
  });

  const ld = {
    '@context': 'https://schema.org',
    '@type': 'VacationRental',
    name: prop.name,
    description: prop.description,
    url: ogUrl,
    image: images,
    identifier: prop.slug,
    address: {
      '@type': 'PostalAddress',
      addressLocality: prop.city,
      addressRegion: prop.state,
      addressCountry: 'US'
    },
    geo: { '@type': 'GeoCoordinates', latitude: prop.lat, longitude: prop.lng },
    numberOfRooms: prop.beds,
    numberOfBathroomsTotal: prop.baths,
    occupancy: { '@type': 'QuantitativeValue', maxValue: prop.guests, unitText: 'guests' },
    petsAllowed: prop.slug in PETS_ALLOWED_OVERRIDE ? PETS_ALLOWED_OVERRIDE[prop.slug] : !!prop.isVilla,
    brand: { '@type': 'Brand', name: 'Regent' },
    amenityFeature: amenities
  };

  // Only claim a rating when the listing actually has one. Regent Skyline has
  // reviews but no aggregate score yet, so it gets no aggregateRating.
  if (prop.rating && prop.reviews > 0) {
    ld.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: prop.rating,
      reviewCount: prop.reviews,
      bestRating: 5,
      worstRating: 1
    };
  }

  // JSON-LD sits in a <script>, so the one sequence that could break out of it
  // has to be neutralised.
  return JSON.stringify(ld, null, 2).replace(/<\//g, '<\\/');
}

// ── Glance View (new mobile-first property preview) ──
async function renderGlancePage(slug, res) {
  const prop = PROPERTY_DATA[slug];
  if (!prop) {
    return res.status(404).send(PROPERTY_NOT_FOUND_HTML);
  }

  const templatePath = path.join(__dirname, 'public', 'glance.html');
  if (!fs.existsSync(templatePath)) {
    return res.status(500).send('Glance template not found');
  }
  let html = fs.readFileSync(templatePath, 'utf8');

  // Per-property hero photo overrides (Airbnb cover photo index)
  const HERO_PHOTO_INDEX = {
    'regent-villa': 66 // outdoor patio wide-angle (hot tub, BBQ, Netflix TV)
  };
  const heroIdx = HERO_PHOTO_INDEX[slug] || 0;
  const coverPhoto = prop.photos[heroIdx] || prop.photos[0];
  const coverImage = photoUrl(prop, coverPhoto, 1200);
  const guestyUrl = bookingUrlFor(slug);
  // www, not the apex: the apex 301s here, and a canonical that points at a
  // redirect is a wasted signal.
  const ogUrl = `${SITE_ORIGIN}/property/${slug}`;

  const propertyJson = JSON.stringify(prop)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/<\//g, '<\\/');

// Per-property host / co-host overrides.
  // 'stunning-lake' is Regent Lakefront; 'lake-view' is Regent Waterfront.
  // Those two names read alike and the slugs do not match them in the obvious
  // order, so check guesty.js LISTINGS before editing this list.
  const SANDEEP_HOST_SLUGS = ['regent-soco', 'regent-skyline', 'designer-game', 'executive', 'stunning-lake', 'regent-crown', 'regent-highland', 'regent-oakmont', 'regent-metropolitan', 'regent-bloom'];
  // Both faces come from the hosts' own Airbnb profiles: the avatar rendered
  // beside "Hosted by Sandeep" on Regent SoCo, and beside "Hosted by Jatin"
  // on Regent Sol.
  const HOST_AVATARS = {
    Sandeep: 'fcc53636-8e42-4282-8315-0bbb9ae56fd4',
    Jatin: 'cfcc56a0-6613-450a-bed5-6426106cf3ec',
  };
  const hostName = SANDEEP_HOST_SLUGS.includes(slug) ? 'Sandeep' : 'Jatin';
  const hostAvatar = `https://a0.muscache.com/im/pictures/user/User/original/${HOST_AVATARS[hostName]}.jpeg?im_w=120`;
  const coHostLine = SANDEEP_HOST_SLUGS.includes(slug)
    ? 'CO-HOST JATIN'
    : slug === 'regent-villa'
      ? 'CO-HOSTS SANDEEP &amp; CHAMANTHI'
      : 'CO-HOST SANDEEP';

  html = html
    .replace(/\{\{PROPERTY_JSON\}\}/g, propertyJson)
    .replace(/\{\{SLUG\}\}/g, slug)
    .replace(/\{\{NAME\}\}/g, prop.name)
    .replace(/\{\{DESCRIPTION\}\}/g, prop.description)
    .replace(/\{\{CITY\}\}/g, prop.city)
    .replace(/\{\{STATE\}\}/g, prop.state)
    .replace(/\{\{GUESTS\}\}/g, String(prop.guests))
    .replace(/\{\{BEDS\}\}/g, String(prop.beds))
    .replace(/\{\{BATHS\}\}/g, String(prop.baths))
    .replace(/\{\{HOSTING_ID\}\}/g, prop.hostingId)
    .replace(/\{\{COVER_IMAGE\}\}/g, coverImage)
    .replace(/\{\{GUESTY_BOOKING_URL\}\}/g, guestyUrl)
    .replace(/\{\{OG_URL\}\}/g, ogUrl)
    .replace(/\{\{RATING\}\}/g, prop.rating !== null ? String(prop.rating) : '')
    .replace(/\{\{REVIEWS\}\}/g, String(prop.reviews))
    .replace(/\{\{IS_VILLA\}\}/g, String(prop.isVilla))
    .replace(/\{\{CATEGORY\}\}/g, prop.category)
    .replace(/\{\{HERO_INDEX\}\}/g, String(heroIdx))
    .replace(/\{\{STAY_TIMES\}\}/g, JSON.stringify(await guesty.getStayTimes(slug)))
    .replace(/\{\{JSON_LD\}\}/g, buildPropertyJsonLd(prop, ogUrl, coverImage))
    .replace(/\{\{HOST_NAME\}\}/g, hostName)
    .replace(/\{\{HOST_AVATAR\}\}/g, hostAvatar)
    .replace(/\{\{CO_HOST_LINE\}\}/g, coHostLine);

  res.send(html);
}

// ── Homepage, Available Now, Terms, Privacy, Owners, Careers, Rewards ──
require('./site-pages').mountSitePages(app, {
  PROPERTY_DATA, photoUrl, bookingUrlFor, siteOrigin: SITE_ORIGIN,
  getPrices: () => guesty.getLowestPrices(),
  getSettings: () => {
    try {
      return Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map(r => [r.key, r.value]));
    } catch (err) {
      console.error('Site settings unavailable:', err.message);
      return {};
    }
  },
});

app.get('/glance/:slug', (req, res, next) => {
  renderGlancePage(req.params.slug, res).catch(next);
});

// Canonical, slug-based property URL (unchanged behavior): /property/<slug>
app.get('/property/:slug', (req, res) => {
  renderPropertyPage(req.params.slug, res);
});

// Google Vacation Rentals / Guesty booking URL (plural), keyed by Guesty
// listing _id. Guesty's metasearch URL template substitutes (PARTNER-HOTEL-ID)
// with the listing _id, producing /properties/<listingId>. A local slug is also
// accepted. Serves HTTP 200 with the same full-page view; the page's
// rel="canonical" still points to /property/<slug>, so there is no duplicate
// content and existing SEO is unaffected.
app.get('/properties/:id', (req, res) => {
  const slug = resolvePropertySlug(req.params.id);
  if (!slug) return res.status(404).send(PROPERTY_NOT_FOUND_HTML);
  return renderPropertyPage(slug, res);
});

// ══════════════════════════════════════════════════════════════════════
// ── GUEST TRIP PORTAL ────────────────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════

// ── Session signing secret ────────────────────────────────────────────
//
// IMPORTANT (Render deploy): set TRIP_JWT_SECRET in the Render dashboard
// (Environment → Add Environment Variable). Any long random string works:
//     node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
//
// Without it we previously generated a fresh random secret on every boot, so
// every trip session cookie and magic-link token was invalidated the moment
// Render restarted the service (which on the free tier is constantly). Guests
// saw "Link Expired" minutes after signing in.
//
// The fallback below is now DETERMINISTIC: it derives the secret from other
// env vars that are already stable for the life of the service, so tokens keep
// verifying across restarts even if TRIP_JWT_SECRET was never set. Setting
// TRIP_JWT_SECRET explicitly is still strongly preferred — the derived secret
// changes if the Guesty credentials are ever rotated, which would sign every
// guest out.
function resolveTripSecret() {
  const explicit = (process.env.TRIP_JWT_SECRET || '').trim();
  if (explicit) return explicit;

  // Stable per-service values. GUESTY_CLIENT_ID/SECRET are required for the app
  // to function at all; RENDER_SERVICE_ID is injected by Render automatically.
  const seed = [
    process.env.GUESTY_CLIENT_ID,
    process.env.GUESTY_CLIENT_SECRET,
    process.env.RENDER_SERVICE_ID,
    process.env.WEB3FORMS_ACCESS_KEY,
  ].filter(Boolean).join('|');

  if (seed) {
    console.warn('[trip] TRIP_JWT_SECRET is not set — using a derived fallback secret. Set TRIP_JWT_SECRET on Render to make guest sessions independent of credential rotation.');
    return crypto.createHash('sha256').update('regent-trip-portal-v1|' + seed).digest('hex');
  }

  console.warn('[trip] TRIP_JWT_SECRET is not set and no stable seed is available — falling back to a random per-boot secret. Guest sessions will NOT survive a restart.');
  return crypto.randomBytes(32).toString('hex');
}

const TRIP_JWT_SECRET = resolveTripSecret();

// Guest sessions are intentionally long-lived: a magic link has to keep working
// for the whole booking window (booked months ahead), the whole stay, and after
// checkout. 400 days is the maximum lifetime Chrome will honour on a cookie, so
// the JWT expiry and the cookie Max-Age are both pinned to it — previously the
// cookie expired after 24h while the JWT lasted 7 days, so returning guests were
// silently logged out overnight.
const TRIP_SESSION_TTL_SECONDS = 400 * 24 * 3600;

// How long after the checkout date the portal keeps showing stay details before
// switching to the post-stay thank-you screen.
const POST_CHECKOUT_GRACE_HOURS = 24;

// ── Trip DB tables ──
db.exec(`
  CREATE TABLE IF NOT EXISTS trip_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservation_id TEXT NOT NULL,
    guest_email TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS guest_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservation_id TEXT NOT NULL,
    guest_email TEXT NOT NULL,
    guest_name TEXT DEFAULT '',
    property_name TEXT DEFAULT '',
    sender TEXT NOT NULL DEFAULT 'guest' CHECK(sender IN ('guest','host')),
    message TEXT NOT NULL,
    read INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
  )
`);

// ── Short magic link codes ──
db.exec(`
  CREATE TABLE IF NOT EXISTS trip_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    reservation_id TEXT NOT NULL,
    guest_email TEXT NOT NULL,
    confirmation_code TEXT DEFAULT '',
    guest_name TEXT DEFAULT '',
    property_name TEXT DEFAULT '',
    expires_at TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  )
`);

const TRIP_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars, no I/O/0/1

// Trip codes are DERIVED, not random.
//
// The SQLite database lives on Render's ephemeral filesystem (and db/ is
// gitignored), so the trip_codes table is wiped on every restart. A randomly
// generated code was unrecoverable once that happened — every magic link that
// had already gone out to a guest resolved to nothing and redirected to
// "Link Expired".
//
// Deriving the code from (reservationId, guestEmail) with an HMAC keyed on the
// stable session secret means the exact same code is regenerated after a wipe,
// so re-seeding the table from Guesty (see seedTripCodesFromGuesty) restores
// every previously issued link. 32 divides 256 evenly, so the byte-modulo below
// is uniform.
function deriveTripCode(reservationId, guestEmail, salt = 0) {
  const h = crypto.createHmac('sha256', TRIP_JWT_SECRET)
    .update(`tripcode|v1|${reservationId}|${(guestEmail || '').toLowerCase()}|${salt}`)
    .digest();
  let code = 'R-';
  for (let i = 0; i < 6; i++) code += TRIP_CODE_ALPHABET[h[i] % TRIP_CODE_ALPHABET.length];
  return code;
}

function createOrGetTripCode(reservationId, guestEmail, confirmationCode, guestName, propertyName, expiresAt) {
  const email = (guestEmail || '').toLowerCase();

  // Check for existing code (including previously expired — trip codes persist).
  // An existing row wins even if it holds a legacy random code, so links that
  // are already in guests' inboxes keep resolving.
  const existing = db.prepare(
    "SELECT code, expires_at FROM trip_codes WHERE reservation_id = ? AND guest_email = ?"
  ).get(reservationId, email);
  if (existing) {
    // Always refresh the expiry to keep the code alive
    if (existing.expires_at !== expiresAt) {
      try {
        db.prepare(
          "UPDATE trip_codes SET expires_at = ? WHERE reservation_id = ? AND guest_email = ?"
        ).run(expiresAt, reservationId, guestEmail);
      } catch (_) {}
    }
    return existing.code;
  }

  // Derive a stable code, salting only on the (vanishingly rare) case where the
  // code already belongs to a different reservation.
  let code = deriveTripCode(reservationId, email);
  let salt = 0;
  while (salt < 20) {
    const clash = db.prepare('SELECT reservation_id, guest_email FROM trip_codes WHERE code = ?').get(code);
    if (!clash) break;
    if (clash.reservation_id === reservationId && (clash.guest_email || '').toLowerCase() === email) return code;
    code = deriveTripCode(reservationId, email, ++salt);
  }

  db.prepare(
    'INSERT OR REPLACE INTO trip_codes (code, reservation_id, guest_email, confirmation_code, guest_name, property_name, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(code, reservationId, email, confirmationCode || '', guestName || '', propertyName || '', expiresAt);
  return code;
}

// ── Session token + cookie helpers ────────────────────────────────────
//
// The token is fully self-describing: everything /trip needs to identify the
// reservation is inside the signed payload, so validating a session never
// touches the database. That is what lets a link survive a Render restart.
function signTripToken({ reservationId, email, confirmationCode }) {
  return jwt.sign(
    { reservationId, email: email || '', confirmationCode: confirmationCode || '' },
    TRIP_JWT_SECRET,
    { expiresIn: TRIP_SESSION_TTL_SECONDS }
  );
}

function tripCookieOptions(value, maxAgeSeconds) {
  const opts = [
    `trip_session=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (process.env.RENDER_EXTERNAL_URL || process.env.NODE_ENV === 'production') opts.push('Secure');
  return opts.join('; ');
}

function setTripSessionCookie(res, token) {
  res.setHeader('Set-Cookie', tripCookieOptions(token, TRIP_SESSION_TTL_SECONDS));
}

function clearTripSessionCookie(res) {
  res.setHeader('Set-Cookie', tripCookieOptions('', 0));
}

// A stay is "over" once the checkout date has passed plus a grace period, so a
// guest still travelling home on departure day keeps their details.
function isStayOver(checkOutDateLocalized) {
  if (!checkOutDateLocalized) return false;
  const coEnd = new Date(checkOutDateLocalized + 'T23:59:59');
  if (isNaN(coEnd.getTime())) return false;
  return Date.now() > coEnd.getTime() + POST_CHECKOUT_GRACE_HOURS * 3600000;
}

// ── Re-seed trip codes from Guesty ────────────────────────────────────
//
// Runs shortly after boot and every 6 hours, and lazily when an unknown code is
// hit. Because deriveTripCode is deterministic this rebuilds exactly the same
// code → reservation mapping that existed before the filesystem was wiped.
let tripSeedInFlight = null;
let tripSeedLastRun = 0;

async function seedTripCodesFromGuesty({ reason = 'scheduled' } = {}) {
  if (tripSeedInFlight) return tripSeedInFlight;

  tripSeedInFlight = (async () => {
    const started = Date.now();
    const today = new Date();
    const iso = d => d.toISOString().slice(0, 10);
    // Past bookings stay reachable for a while (guests look up receipts), and
    // future bookings need their link to work the moment it is emailed out.
    const from = iso(new Date(today.getTime() - 180 * 86400000));
    const to = iso(new Date(today.getTime() + 400 * 86400000));

    let seeded = 0;
    try {
      for (let page = 0; page < 10; page++) {
        if (page > 0) await sleepMs(500); // pace paged calls — the budget is account-wide
        const { reservations, count } = await guesty.getReservations({
          from, to, limit: 100, skip: page * 100,
        });
        if (!reservations.length) break;

        for (const r of reservations) {
          if (!r._id) continue;
          const status = (r.status || '').toLowerCase();
          if (status === 'inquiry' || status === 'declined' || status === 'expired') continue;

          const email = (r.guest?.email || '').toLowerCase()
            || (r.guest?.phone ? `phone:${normalizeGuestPhone(r.guest.phone)}` : '');
          if (!email) continue;

          const checkOut = r.checkOutDateLocalized || '';
          const coDate = checkOut ? new Date(checkOut + 'T23:59:59') : new Date(Date.now() + 365 * 86400000);
          const expiresAt = new Date(coDate.getTime() + 730 * 86400000).toISOString();
          const guestName = `${r.guest?.firstName || ''} ${r.guest?.lastName || ''}`.trim();
          const propertyName = r.listing?.title || r.listing?.nickname || '';

          try {
            createOrGetTripCode(r._id, email, r.confirmationCode || '', guestName, propertyName, expiresAt);
            seeded++;
          } catch (_) { /* one bad row must not abort the seed */ }
        }

        if ((page + 1) * 100 >= (count || 0)) break;
      }
      tripSeedLastRun = Date.now();
      console.log(`[trip] seeded ${seeded} trip codes from Guesty (${reason}, ${Date.now() - started}ms)`);
    } catch (err) {
      console.error(`[trip] trip code seed failed (${reason}):`, err.message);
    } finally {
      tripSeedInFlight = null;
    }
    return seeded;
  })();

  return tripSeedInFlight;
}

// Normalize to the last 10 digits so a phone-based lookup and a Guesty-sourced
// phone number key the same trip code.
function normalizeGuestPhone(p) {
  if (!p) return '';
  const digits = String(p).replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

// ── Rate limiter (in-memory, per IP) ──
const tripRateLimits = new Map();
function checkTripRateLimit(ip, maxPerHour = 5) {
  const now = Date.now();
  const key = `trip:${ip}`;
  const entry = tripRateLimits.get(key) || { attempts: [], blocked: false };
  // Prune old attempts
  entry.attempts = entry.attempts.filter(t => now - t < 3600000);
  if (entry.attempts.length >= maxPerHour) return false;
  entry.attempts.push(now);
  tripRateLimits.set(key, entry);
  return true;
}

// Clean rate limit map every 30 min
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of tripRateLimits) {
    v.attempts = v.attempts.filter(t => now - t < 3600000);
    if (!v.attempts.length) tripRateLimits.delete(k);
  }
}, 30 * 60000);

// ── Guesty field whitelist — NEVER expose these fields ──
const GUESTY_BLOCKED_FIELDS = new Set([
  'accountId', 'integrationId', 'payoutAccountId',
  'money.payments', 'money.payoutAccountId', 'money.hostPayoutAmount',
  'guest.paymentMethods', 'guest.creditCards',
  'internalNotes', 'privateNotes', 'notes',
]);

function sanitizeReservationData(res) {
  if (!res) return null;
  const safe = { ...res };
  for (const field of GUESTY_BLOCKED_FIELDS) {
    const parts = field.split('.');
    let obj = safe;
    for (let i = 0; i < parts.length - 1; i++) {
      if (obj && typeof obj === 'object') obj = obj[parts[i]];
      else break;
    }
    if (obj && typeof obj === 'object') delete obj[parts[parts.length - 1]];
  }
  // Remove payment methods from guest object
  if (safe.guest) {
    delete safe.guest.paymentMethods;
    delete safe.guest.creditCards;
  }
  return safe;
}

// ── Trip auth middleware ──
function requireTripAuth(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies.trip_session;
  if (!token) return res.status(401).json({ error: 'Not authenticated' });

  try {
    const payload = jwt.verify(token, TRIP_JWT_SECRET);
    req.tripReservationId = payload.reservationId;
    req.tripGuestEmail = payload.email;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Session expired or invalid' });
  }
}

// ── Serve trip page ──
app.get('/trip', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'trip.html'));
});

// ── Self-contained magic link: /trip/t/:token ──
// Needs no database row at all — the signed token carries the reservation.
// This is the link that always works, even immediately after a restart and
// before the trip_codes table has been re-seeded from Guesty.
app.get('/trip/t/:token', (req, res) => {
  try {
    const payload = jwt.verify(req.params.token, TRIP_JWT_SECRET);
    if (!payload.reservationId) throw new Error('missing reservationId');
    setTripSessionCookie(res, req.params.token);
    return res.redirect('/trip');
  } catch (_) {
    return res.redirect('/trip?expired=1');
  }
});

// ── Short code route: /trip/:code ──
app.get('/trip/:code', async (req, res) => {
  const code = (req.params.code || '').toUpperCase().trim();
  const lookup = () => db.prepare("SELECT * FROM trip_codes WHERE code = ?").get(code);

  // Trip codes persist indefinitely — no expiration check
  let row = lookup();

  // A miss on a well-formed code usually means the ephemeral SQLite file was
  // wiped by a restart, not that the code is bad. Rebuild the table from Guesty
  // and try once more (throttled so a burst of misses — or a crawler walking
  // /trip/* — cannot hammer the Guesty API).
  const looksLikeTripCode = /^R-[A-Z0-9]{6}$/.test(code);
  if (!row && looksLikeTripCode && Date.now() - tripSeedLastRun > 60_000) {
    try {
      await seedTripCodesFromGuesty({ reason: `miss:${code}` });
      row = lookup();
    } catch (_) { /* fall through to the expired page */ }
  }

  if (!row) {
    return res.redirect('/trip?expired=1');
  }

  setTripSessionCookie(res, signTripToken({
    reservationId: row.reservation_id,
    email: row.guest_email,
    confirmationCode: row.confirmation_code,
  }));
  res.redirect('/trip');
});

// ── Trip lookup: verify confirmation code + email/phone ──
app.post('/api/trip/lookup', async (req, res) => {
  try {
    const ip = req.ip || req.connection.remoteAddress || 'unknown';
    if (!checkTripRateLimit(ip)) {
      return res.status(429).json({ error: 'Too many attempts. Please try again in an hour.' });
    }

    const { confirmationCode, email, phone } = req.body || {};
    const hasEmail = email && email.includes('@');
    const hasPhone = phone && phone.trim().length >= 7;
    if (!confirmationCode || (!hasEmail && !hasPhone)) {
      return res.status(400).json({ error: 'Confirmation code and email or phone number are required' });
    }
    if (confirmationCode.length > 50 || (email && email.length > 254) || (phone && phone.length > 30)) {
      return res.status(400).json({ error: 'Invalid input' });
    }

    const code = confirmationCode.trim();
    const guestEmail = hasEmail ? email.trim().toLowerCase() : null;
    // Normalize phone to last 10 digits for comparison
    const normalizePhone = normalizeGuestPhone;
    const guestPhone = hasPhone ? normalizePhone(phone) : null;

    let reservation = null;
    try {
      const filterParam = encodeURIComponent(JSON.stringify([
        { operator: '$eq', field: 'confirmationCode', value: code }
      ]));
      const fieldsParam = encodeURIComponent([
        '_id', 'confirmationCode', 'status',
        'checkInDateLocalized', 'checkOutDateLocalized',
        'nightsCount', 'guestsCount',
        'listing._id', 'listing.title', 'listing.nickname',
        'guest.firstName', 'guest.lastName', 'guest.email', 'guest.phone',
        'money.totalPaid', 'money.balanceDue', 'money.fareAccommodation',
        'money.currency', 'money.invoiceItems', 'money.totalTaxes',
      ].join(' '));

      const searchResult = await guesty.guestyFetch(`/reservations?filters=${filterParam}&fields=${fieldsParam}&limit=5`);

      const results = searchResult.results || [];
      // Match by email or phone (last 10 digits), prefer most recent check-in
      const matches = results
        .filter(r => {
          if (guestEmail) {
            return (r.guest?.email || '').toLowerCase() === guestEmail;
          }
          if (guestPhone) {
            return normalizePhone(r.guest?.phone) === guestPhone;
          }
          return false;
        })
        .sort((a, b) => (b.checkInDateLocalized || '').localeCompare(a.checkInDateLocalized || ''));
      reservation = matches[0] || null;

      if (!reservation && results.length > 0) {
        const identType = guestEmail ? 'email' : 'phone number';
        return res.status(401).json({ error: `The ${identType} does not match our records for this confirmation code.` });
      }
    } catch (err) {
      console.error('Trip lookup Guesty error:', err.message);
      return res.status(502).json({ error: 'Could not verify your reservation. Please try again.' });
    }

    if (!reservation) {
      return res.status(404).json({ error: 'No reservation found with that confirmation code.' });
    }

    // Check reservation status — allow canceled bookings through so guests
    // can view their past reservation details and contact concierge.
    const status = (reservation.status || '').toLowerCase();
    const isCanceled = status === 'canceled' || status === 'cancelled';
    if (status === 'declined' || status === 'closed' || status === 'expired') {
      return res.status(410).json({ error: 'This reservation is no longer active.' });
    }
    if (status === 'inquiry') {
      return res.status(400).json({ error: 'This reservation is still an inquiry and has not been confirmed yet.' });
    }

    // Generate JWT magic link token + short code
    // For canceled bookings, give 30 days from now so guests can still access details
    const checkOut = reservation.checkOutDateLocalized || '';
    const coDate = isCanceled
      ? new Date(Date.now() + 365 * 86400000)
      : (checkOut ? new Date(checkOut + 'T23:59:59Z') : new Date(Date.now() + 365 * 86400000));
    const expiresAt = new Date(coDate.getTime() + 730 * 86400000);

    // Key both the session token and the trip code on Guesty's canonical guest
    // email, whichever way the guest signed in. The startup re-seed only knows
    // the Guesty email, so keying on anything else would derive a different
    // trip code after a restart and break the link.
    const tripEmail = (reservation.guest?.email || '').toLowerCase()
      || guestEmail
      || `phone:${guestPhone}`;

    const jwtToken = signTripToken({
      reservationId: reservation._id,
      email: tripEmail,
      confirmationCode: code,
    });

    const guestName = `${reservation.guest?.firstName || ''} ${reservation.guest?.lastName || ''}`.trim();
    const propertyName = reservation.listing?.title || reservation.listing?.nickname || '';

    // Generate short magic code
    const tripCode = createOrGetTripCode(
      reservation._id, tripEmail, code, guestName, propertyName,
      expiresAt.toISOString()
    );

    const baseUrl = process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;
    const magicLink = `${baseUrl}/trip/${tripCode}`;
    // Database-free fallback link. Handed to the client so it can restore the
    // session later without the guest re-entering their confirmation code.
    const fullLink = `${baseUrl}/trip/t/${jwtToken}`;

    res.json({
      success: true,
      magicLink,
      fullLink,
      tripCode,
      jwtToken,
      guestName,
      firstName: reservation.guest?.firstName || '',
      propertyName,
      checkIn: reservation.checkInDateLocalized,
      checkOut: reservation.checkOutDateLocalized,
      guests: reservation.guestsCount || 1,
      isCanceled,
    });
  } catch (err) {
    console.error('Trip lookup error:', err.message);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
});

// ── Trip verify token (set session cookie) ──
app.post('/api/trip/verify', (req, res) => {
  const { token: magicToken } = req.body || {};
  if (!magicToken) return res.status(400).json({ error: 'Token required' });

  try {
    const payload = jwt.verify(magicToken, TRIP_JWT_SECRET);

    // Cookie lifetime matches the token lifetime exactly — a shorter cookie
    // would silently sign the guest out while their link was still valid.
    setTripSessionCookie(res, magicToken);
    res.json({
      success: true,
      reservationId: payload.reservationId,
      email: payload.email,
    });
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired link. Please request a new one.' });
  }
});

// ── Trip auth check ──
app.get('/api/trip/auth-check', (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies.trip_session;
  if (!token) return res.json({ authenticated: false });
  try {
    const payload = jwt.verify(token, TRIP_JWT_SECRET);
    res.json({ authenticated: true, reservationId: payload.reservationId });
  } catch (_) {
    res.json({ authenticated: false });
  }
});

// ── Trip data endpoint — returns all reservation + listing data ──
// Per-listing cache for the two listing-detail Guesty calls this route makes.
const tripListingCache = new Map();
const TRIP_LISTING_CACHE_TTL = 60 * 60_000; // 1 hour

app.get('/api/trip/data', requireTripAuth, async (req, res) => {
  try {
    const reservationId = req.tripReservationId;

    // Fetch full reservation
    let reservation;
    try {
      reservation = await guesty.getReservationById(reservationId);
    } catch (err) {
      console.error('Trip data - reservation fetch error:', err.message);
      return res.status(502).json({ error: 'Could not load reservation data' });
    }

    if (!reservation) {
      return res.status(404).json({ error: 'Reservation not found' });
    }

    // Check reservation status
    const resStatus = (reservation.status || '').toLowerCase();
    const isCanceled = ['canceled', 'cancelled', 'declined', 'closed', 'expired', 'no-show', 'no_show'].includes(resStatus);

    // Fetch listing details.
    // NOTE: /listings/:id truncates long custom-field values (appends "…"), so we also hit
    // /listings/:id/custom-fields which returns `fullText` for anything truncated.
    const listingId = reservation.listing?._id || reservation.listingId;
    let listing = null;
    let listingCustomFields = [];
    if (listingId) {
      // Listing details + custom fields change rarely — cache per listing for
      // an hour so each trip-portal page view doesn't cost 2 Guesty calls.
      const cached = tripListingCache.get(listingId);
      if (cached && Date.now() - cached.ts < TRIP_LISTING_CACHE_TTL) {
        listing = cached.listing;
        listingCustomFields = cached.customFields;
      } else {
        const encId = encodeURIComponent(listingId);
        const [listingRes, cfRes] = await Promise.allSettled([
          guesty.guestyFetch(`/listings/${encId}`),
          guesty.guestyFetch(`/listings/${encId}/custom-fields`),
        ]);
        if (listingRes.status === 'fulfilled') listing = listingRes.value;
        else console.error('Trip data - listing fetch error:', listingRes.reason?.message);
        if (cfRes.status === 'fulfilled' && Array.isArray(cfRes.value)) listingCustomFields = cfRes.value;
        else if (cfRes.status === 'rejected') console.error('Trip data - custom fields fetch error:', cfRes.reason?.message);
        if (listing) {
          tripListingCache.set(listingId, { ts: Date.now(), listing, customFields: listingCustomFields });
        } else if (cached) {
          // Live fetch failed — serve the stale entry rather than nothing.
          listing = cached.listing;
          listingCustomFields = cached.customFields;
        }
      }
    }
    // Prefer the dedicated endpoint (untruncated); fall back to the values embedded in the listing.
    const customFields = buildCustomFieldMap(listingCustomFields.length ? listingCustomFields : (listing?.customFields || []));

    // Determine check-in time and whether we should reveal door codes
    const now = new Date();
    const checkInDate = reservation.checkInDateLocalized || '';
    const checkInTime = listing?.defaultCheckInTime || reservation.listing?.defaultCheckInTime || '16:00';
    const checkInDateTime = checkInDate ? new Date(`${checkInDate}T${checkInTime}:00`) : null;
    const isAfterCheckIn = checkInDateTime ? now >= checkInDateTime : false;

    // Build safe response
    const safeReservation = sanitizeReservationData(reservation);

    // Stay-window gating. Practical arrival info (directions, parking, house manual, wifi,
    // amenity access) is shown to a confirmed guest before and during the stay, then hidden
    // once the stay is over. Numeric entry codes stay locked until check-in time (below).
    const isPastCheckout = isStayOver(reservation.checkOutDateLocalized);
    const showStayInfo = !isCanceled && !isPastCheckout;

    // ── Post-checkout: the stay is over ──
    // Nothing about the reservation is returned any more — no address, no
    // codes, no money, no message history, no contact details. The client gets
    // just enough to say thank you by name and point the guest at the booking
    // site, and the session cookie is cleared in the same response so nothing
    // is left behind on the device.
    if (isPastCheckout && !isCanceled) {
      let postStaySlug = null;
      let postStayPhotos = [];
      let postStayHostingId = null;
      const postStayListingId = reservation.listing?._id || reservation.listingId;
      if (postStayListingId) {
        for (const [slug, meta] of Object.entries(guesty.LISTINGS)) {
          if (meta.id === postStayListingId) {
            postStaySlug = slug;
            const staticData = PROPERTY_DATA[slug] || null;
            if (staticData) {
              postStayPhotos = staticData.photos.slice(0, 1);
              postStayHostingId = staticData.hostingId;
            }
            break;
          }
        }
      }
      const heroPhoto = (listing?.pictures || [])[0];
      clearTripSessionCookie(res);
      return res.json({
        postStay: true,
        firstName: reservation.guest?.firstName || '',
        propertyName: listing?.title || reservation.listing?.title || reservation.listing?.nickname || 'your Regent home',
        propertySlug: postStaySlug,
        propertyPhotos: postStayPhotos,
        propertyHostingId: postStayHostingId,
        heroPhoto: heroPhoto ? (heroPhoto.original || heroPhoto.large || heroPhoto.regular || '') : '',
        bookUrl: 'https://www.bookwithregent.com',
      });
    }
    const stayOnly = v => (showStayInfo ? (v || '') : '');

    const pd = listing?.publicDescription || {};
    const cf = key => customFields[key] || '';

    // Extract listing details — fallback to reservation's listing sub-object or static data if full listing unavailable
    const resListing = reservation.listing || {};
    const listingData = {
      // ── Identity ──
      title: (listing?.title || resListing.title || resListing.nickname || 'Your Property'),
      nickname: (listing?.nickname || resListing.nickname || ''),
      unitLabel: cf('unitLabel') || cf('unitNumber') || '',
      propertyType: (listing?.propertyType || ''),
      roomType: (listing?.roomType || ''),
      timezone: (listing?.timezone || ''),

      // ── Capacity ──
      accommodates: guesty.siteGuestCount(listingId, listing?.accommodates || 0),
      bedrooms: (listing?.bedrooms || 0),
      bathrooms: (listing?.bathrooms || 0),
      beds: (listing?.beds || 0),
      areaSquareFeet: (listing?.areaSquareFeet || 0),
      minimumAge: (listing?.minimumAge || 0),
      bedConfig: buildBedConfig(listing?.listingRooms),

      // ── Times ──
      // Blank rather than assumed when Guesty has no time. Door codes still stay
      // locked until checkInDateTime above, which keeps its own safe default.
      checkInTime: (listing?.defaultCheckInTime || resListing.defaultCheckInTime || ''),
      checkInEndTime: (listing?.defaultCheckInEndTime || ''),
      checkOutTime: (listing?.defaultCheckOutTime || '11:00'),
      minNights: (listing?.terms?.minNights || 0),
      maxNights: (listing?.terms?.maxNights || 0),

      // ── Address ──
      address: {
        full: (listing?.address?.full || ''),
        street: (listing?.address?.street || ''),
        city: (listing?.address?.city || ''),
        state: (listing?.address?.state || ''),
        zipcode: (listing?.address?.zipcode || ''),
        country: (listing?.address?.country || ''),
        lat: (listing?.address?.lat || null),
        lng: (listing?.address?.lng || null),
      },

      // ── Public description (Guesty listing content) ──
      description: (pd.summary || pd.space || ''),   // kept for backwards compatibility
      summary: (pd.summary || ''),
      space: (pd.space || ''),
      access: (pd.access || ''),
      neighborhood: (pd.neighborhood || pd.neighborhoodOverview || ''),
      transit: (pd.transit || ''),
      notes: (pd.notes || ''),
      interactionWithGuests: (pd.interactionWithGuests || ''),
      houseRules: (pd.houseRules || ''),

      // ── Arrival & house manual (Guest App fields) ──
      checkInMethod: checkInMethodLabel(listing?.checkInInstructions?.primaryCheckIn),
      checkInNotes: stayOnly(listing?.checkInInstructions?.notes),
      buildingEntry: stayOnly(cf('buildingEntry')),
      welcomeMessage: stayOnly(cf('welcomeMessage')),
      houseManual: stayOnly(listing?.houseManual),
      amenitiesAccess: stayOnly(cf('amenitiesAccess')),
      parkingInstructions: stayOnly(listing?.parkingInstructions),
      trashInstructions: stayOnly(listing?.trashCollectedOn || cf('trashInstructions')),
      checkOutInstructions: stayOnly(listing?.checkOutInstructions),
      teaser: cf('teaser'),
      // Legacy aliases
      parkingInfo: stayOnly(listing?.parkingInstructions),
      trashSchedule: stayOnly(listing?.trashCollectedOn || cf('trashInstructions')),

      // ── Host ──
      hostName: (listing?.hostName || ''),
      contactPhone: stayOnly(listing?.contactPhone),

      // ── Amenities & photos ──
      amenities: (listing?.amenities || []),
      amenitiesNotIncluded: (listing?.amenitiesNotIncluded || []),
      photos: (listing?.pictures || []).slice(0, 30).map(p => ({
        url: p.original || p.large || p.regular || p.thumbnail || '',
        thumbnail: p.thumbnail || p.original || '',
        caption: p.caption || '',
      })),

      // ── WiFi ──
      wifiName: stayOnly(listing?.wifiName),
      wifiPassword: stayOnly(listing?.wifiPassword),
    };

    // Door / lockbox codes — ONLY during active stay (not canceled, not past checkout + 24h)
    let accessInfo = null;
    if (isAfterCheckIn && showStayInfo) {
      accessInfo = {
        doorCode: (listing?.doorCode || cf('entryCode') || ''),
        lockboxCode: (listing?.lockCode || cf('lockboxCode') || ''),
        checkInMethod: listingData.checkInMethod,
        checkInInstructions: (listing?.checkInInstructions?.notes || cf('buildingEntry') || pd.access || ''),
      };
    }

    // Get thread messages
    const messages = db.prepare(`
      SELECT id, sender, message, created_at FROM guest_messages
      WHERE reservation_id = ? ORDER BY created_at ASC
    `).all(reservationId);

    // Find the property slug for photo CDN
    let propertySlug = null;
    let propertyStaticData = null;
    if (listingId) {
      for (const [slug, meta] of Object.entries(guesty.LISTINGS)) {
        if (meta.id === listingId) {
          propertySlug = slug;
          propertyStaticData = PROPERTY_DATA[slug] || null;
          break;
        }
      }
    }

    // Personalization: compute stay timing
    const nowMs = now.getTime();
    const checkInDateObj = reservation.checkInDateLocalized ? new Date(reservation.checkInDateLocalized + 'T12:00:00') : null;
    const checkOutDateObj = reservation.checkOutDateLocalized ? new Date(reservation.checkOutDateLocalized + 'T12:00:00') : null;
    let stayTiming = 'upcoming';
    if (checkInDateObj && checkOutDateObj) {
      if (nowMs > checkOutDateObj.getTime()) stayTiming = 'past';
      else if (nowMs >= checkInDateObj.getTime()) stayTiming = 'ongoing';
    }
    const daysUntilCheckIn = checkInDateObj ? Math.ceil((checkInDateObj.getTime() - nowMs) / 86400000) : null;

    // Get or create short trip code for sharing
    const guestEmail = safeReservation.guest?.email || req.tripGuestEmail || '';
    const guestFullName = `${safeReservation.guest?.firstName || ''} ${safeReservation.guest?.lastName || ''}`.trim();
    let tripCode = null;
    try {
      const expiresAt = checkOutDateObj ? new Date(checkOutDateObj.getTime() + 730 * 86400000) : new Date(Date.now() + 730 * 86400000);
      tripCode = createOrGetTripCode(
        safeReservation._id, guestEmail,
        safeReservation.confirmationCode || '', guestFullName,
        listingData.title, expiresAt.toISOString()
      );
    } catch (_) {}
    const baseUrl = process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;

    res.json({
      reservation: {
        id: safeReservation._id,
        confirmationCode: safeReservation.confirmationCode || '',
        status: safeReservation.status || '',
        checkIn: safeReservation.checkInDateLocalized || '',
        checkOut: safeReservation.checkOutDateLocalized || '',
        nights: safeReservation.nightsCount || 0,
        guests: safeReservation.guestsCount || 0,
        guest: {
          firstName: safeReservation.guest?.firstName || '',
          lastName: safeReservation.guest?.lastName || '',
          email: safeReservation.guest?.email || '',
          phone: safeReservation.guest?.phone || '',
        },
        money: {
          totalPaid: safeReservation.money?.totalPaid || 0,
          balanceDue: safeReservation.money?.balanceDue || 0,
          fareAccommodation: safeReservation.money?.fareAccommodation || 0,
          currency: safeReservation.money?.currency || 'USD',
          invoiceItems: (safeReservation.money?.invoiceItems || []).map(i => ({
            title: i.title || '',
            amount: i.amount || 0,
            currency: i.currency || 'USD',
          })),
          totalTaxes: safeReservation.money?.totalTaxes || 0,
        },
        source: safeReservation.source || '',
      },
      listing: listingData,
      accessInfo,
      showStayInfo,
      isAfterCheckIn,
      checkInDateTime: checkInDateTime ? checkInDateTime.toISOString() : null,
      messages,
      propertySlug,
      propertyPhotos: propertyStaticData ? propertyStaticData.photos.slice(0, 5) : [],
      propertyHostingId: propertyStaticData ? propertyStaticData.hostingId : null,
      // Personalization
      stayTiming,
      daysUntilCheckIn,
      isCanceled,
      canceledStatus: isCanceled ? resStatus : null,
      cancellationDate: isCanceled ? (reservation.canceledAt || reservation.updatedAt || '') : null,
      tripCode,
      shareLink: tripCode ? `${baseUrl}/trip/${tripCode}` : null,
    });
  } catch (err) {
    console.error('Trip data error:', err.message);
    res.status(500).json({ error: 'Could not load trip data' });
  }
});

// ── Guesty listing custom fields ──
// The Open API returns custom fields as {fieldId, value} only — it does not expose the
// field *names* configured in the Guesty dashboard. These IDs were identified by reading
// the values across all Regent listings. If a new custom field is added in Guesty, add its
// ID here (GET /listings/:id/custom-fields lists the IDs in use).
const LISTING_CUSTOM_FIELDS = {
  '6a4355fef9a9480013cf4e04': 'unitLabel',        // "Regent Villa", "397", "611" …
  '6a437bb6065302001b83c1c7': 'unitNumber',       // "397", "113", "611" …
  '6a435d74f1374d00140d1043': 'buildingEntry',    // how to get from the street to the door
  '6a4370227e501b00155ab92d': 'amenitiesAccess',  // how to reach pool/gym/lounge
  '6a43720d04d0a0001516f275': 'trashInstructions',
  '6a5861303ad12b001227c6dc': 'welcomeMessage',   // full pre-arrival welcome letter
  '6a4455672b3ea60014d636d6': 'teaser',           // one-line "you'll love it" blurb
  '6a4357782c0c090013e8c86e': 'entryCode',        // sensitive — gated behind check-in
  '6a4ee001c5c9b40010c6da6b': 'lockboxCode',      // sensitive — gated behind check-in
};

// Turn Guesty's [{fieldId, value, fullText?}] into {semanticKey: value}.
// `fullText` is present (and authoritative) when Guesty truncated a long value.
function buildCustomFieldMap(fields) {
  const out = {};
  if (!Array.isArray(fields)) return out;
  for (const f of fields) {
    const key = LISTING_CUSTOM_FIELDS[f.fieldId];
    if (!key) continue;
    const val = f.fullText != null ? f.fullText : f.value;
    if (val === null || val === undefined || val === '') continue;
    out[key] = String(val);
  }
  return out;
}

// Guesty's checkInInstructions.primaryCheckIn enum → guest-facing label
function checkInMethodLabel(method) {
  switch (method) {
    case 'DOOR_CODE': return 'Smart lock door code';
    case 'LOCK_BOX': return 'Lockbox';
    case 'SMART_LOCK': return 'Smart lock';
    case 'IN_PERSON': return 'In-person greeting';
    case 'KEYS_HANDOVER': return 'Key handover';
    case 'OTHER': return 'See instructions below';
    default: return '';
  }
}

// listingRooms → [{label: 'King Bed', quantity: 1}] for the sleeping-arrangement card.
// Guesty's roomNumber is not a reliable bedroom index (a 1-bedroom unit can report
// roomNumber 3, and two entries can share roomNumber 0), so we aggregate by bed type.
function buildBedConfig(rooms) {
  if (!Array.isArray(rooms)) return [];
  const titleCase = t => String(t || '').toLowerCase().split('_')
    .map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  const counts = new Map();
  for (const room of rooms) {
    for (const bed of (room.beds || [])) {
      if (!bed.type) continue;
      const label = titleCase(bed.type);
      counts.set(label, (counts.get(label) || 0) + (bed.quantity || 1));
    }
  }
  return [...counts.entries()].map(([label, quantity]) => ({ label, quantity }));
}

// ── Guest send message ──
app.post('/api/trip/messages', requireTripAuth, (req, res) => {
  try {
    const { message } = req.body || {};
    if (!message || !message.trim()) return res.status(400).json({ error: 'Message is required' });
    if (message.length > 2000) return res.status(400).json({ error: 'Message is too long (max 2000 characters)' });

    const reservationId = req.tripReservationId;
    const guestEmail = req.tripGuestEmail;

    // Get guest name from a recent message or reservation lookup
    const existing = db.prepare('SELECT guest_name, property_name FROM guest_messages WHERE reservation_id = ? LIMIT 1').get(reservationId);

    const stmt = db.prepare(`
      INSERT INTO guest_messages (reservation_id, guest_email, guest_name, property_name, sender, message)
      VALUES (?, ?, ?, ?, 'guest', ?)
    `);
    const r = stmt.run(
      reservationId,
      guestEmail,
      existing?.guest_name || '',
      existing?.property_name || '',
      message.trim()
    );

    // Fire-and-forget: send email notification
    sendGuestMessageEmail({
      guestEmail,
      guestName: existing?.guest_name || 'Guest',
      propertyName: existing?.property_name || '',
      message: message.trim(),
      reservationId,
    });

    res.json({ success: true, id: r.lastInsertRowid });
  } catch (err) {
    console.error('Guest message error:', err.message);
    res.status(500).json({ error: 'Could not send message' });
  }
});

// ── Get messages for current trip ──
app.get('/api/trip/messages', requireTripAuth, (req, res) => {
  try {
    const messages = db.prepare(`
      SELECT id, sender, message, created_at FROM guest_messages
      WHERE reservation_id = ? ORDER BY created_at ASC
    `).all(req.tripReservationId);

    // Mark guest's messages as read
    db.prepare("UPDATE guest_messages SET read = 1 WHERE reservation_id = ? AND sender = 'host'").run(req.tripReservationId);

    res.json({ messages });
  } catch (err) {
    console.error('Trip messages error:', err.message);
    res.status(500).json({ error: 'Could not load messages' });
  }
});

// ── Update guest name/property for messages (called on first load) ──
app.post('/api/trip/messages/context', requireTripAuth, (req, res) => {
  try {
    const { guestName, propertyName } = req.body || {};
    const reservationId = req.tripReservationId;
    // Update all messages for this reservation that lack names
    if (guestName) {
      db.prepare("UPDATE guest_messages SET guest_name = ? WHERE reservation_id = ? AND guest_name = ''").run(guestName, reservationId);
    }
    if (propertyName) {
      db.prepare("UPDATE guest_messages SET property_name = ? WHERE reservation_id = ? AND property_name = ''").run(propertyName, reservationId);
    }
    res.json({ success: true });
  } catch (err) {
    res.json({ success: true }); // Non-critical
  }
});

// ── Trip logout ──
app.post('/api/trip/logout', (req, res) => {
  clearTripSessionCookie(res);
  res.json({ success: true });
});

// Send guest message email notification
function sendGuestMessageEmail({ guestEmail, guestName, propertyName, message, reservationId }) {
  return new Promise((resolve) => {
    const accessKey = process.env.WEB3FORMS_ACCESS_KEY;
    if (!accessKey) return resolve({ skipped: true });

    const timestamp = new Date().toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short', timeZone: 'America/Chicago' });
    const htmlBody = `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#333;">
        <div style="background:#0d0d0d;padding:20px 24px;border-radius:8px 8px 0 0;">
          <h2 style="margin:0;color:#C76B42;font-size:20px;">New Guest Message</h2>
        </div>
        <div style="border:1px solid #e0e0e0;border-top:none;padding:24px;border-radius:0 0 8px 8px;">
          <table style="width:100%;border-collapse:collapse;">
            <tr><td style="padding:8px 0;font-weight:bold;color:#555;width:100px;">Guest:</td><td style="padding:8px 0;">${guestName} (${guestEmail})</td></tr>
            <tr><td style="padding:8px 0;font-weight:bold;color:#555;">Property:</td><td style="padding:8px 0;">${propertyName}</td></tr>
            <tr><td style="padding:8px 0;font-weight:bold;color:#555;">Message:</td><td style="padding:8px 0;white-space:pre-wrap;">${message}</td></tr>
            <tr><td style="padding:8px 0;font-weight:bold;color:#555;">Sent:</td><td style="padding:8px 0;">${timestamp}</td></tr>
          </table>
          <div style="margin-top:20px;padding:16px;background:#FFF8F0;border-radius:8px;border-left:4px solid #C76B42;">
            <p style="margin:0;font-size:13px;color:#666;">Reply via the <a href="https://www.bookwithregent.com/admin" style="color:#C76B42;font-weight:bold;">Admin Dashboard</a> → Guest Messages</p>
          </div>
        </div>
      </div>`.trim();

    const payload = JSON.stringify({
      access_key: accessKey,
      subject: `Guest Message from ${guestName} — ${propertyName}`,
      from_name: 'Regent Guest Portal',
      email: guestEmail,
      cc: 'jatinshekara@gmail.com, sparx.sandeep@gmail.com',
      message: htmlBody,
    });

    const https = require('https');
    const req = https.request({
      hostname: 'api.web3forms.com', path: '/submit', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
    }, (resp) => {
      let body = '';
      resp.on('data', c => body += c);
      resp.on('end', () => resolve({ sent: true }));
    });
    req.on('error', () => resolve({ error: true }));
    req.write(payload);
    req.end();
  });
}

// ── Admin: Guest Messages ──
app.get('/api/admin/guest-messages', requireAuth, (req, res) => {
  try {
    const { reservation_id } = req.query;
    if (reservation_id) {
      const messages = db.prepare('SELECT * FROM guest_messages WHERE reservation_id = ? ORDER BY created_at ASC').all(reservation_id);
      return res.json({ messages });
    }
    // Get all threads (grouped by reservation_id)
    const threads = db.prepare(`
      SELECT reservation_id, guest_email, guest_name, property_name,
             MAX(created_at) as last_message_at,
             COUNT(*) as message_count,
             SUM(CASE WHEN sender='guest' AND read=0 THEN 1 ELSE 0 END) as unread_count
      FROM guest_messages
      GROUP BY reservation_id
      ORDER BY last_message_at DESC
    `).all();
    res.json({ threads });
  } catch (err) {
    console.error('Admin guest messages error:', err.message);
    res.status(500).json({ error: 'Failed to load guest messages' });
  }
});

// Admin: reply to guest
app.post('/api/admin/guest-messages/reply', requireAuth, (req, res) => {
  try {
    const { reservation_id, message } = req.body || {};
    if (!reservation_id || !message?.trim()) {
      return res.status(400).json({ error: 'Reservation ID and message are required' });
    }

    // Get guest info from existing messages
    const existing = db.prepare('SELECT guest_email, guest_name, property_name FROM guest_messages WHERE reservation_id = ? LIMIT 1').get(reservation_id);
    if (!existing) return res.status(404).json({ error: 'No conversation found for this reservation' });

    const stmt = db.prepare(`
      INSERT INTO guest_messages (reservation_id, guest_email, guest_name, property_name, sender, message)
      VALUES (?, ?, ?, ?, 'host', ?)
    `);
    const r = stmt.run(reservation_id, existing.guest_email, existing.guest_name, existing.property_name, message.trim());

    // Mark all guest messages as read
    db.prepare("UPDATE guest_messages SET read = 1 WHERE reservation_id = ? AND sender = 'guest'").run(reservation_id);

    // Send email to guest
    sendHostReplyEmail({
      guestEmail: existing.guest_email,
      guestName: existing.guest_name,
      propertyName: existing.property_name,
      message: message.trim(),
    });

    res.json({ success: true, id: r.lastInsertRowid });
  } catch (err) {
    console.error('Admin reply error:', err.message);
    res.status(500).json({ error: 'Failed to send reply' });
  }
});

// Send host reply email to guest
function sendHostReplyEmail({ guestEmail, guestName, propertyName, message }) {
  return new Promise((resolve) => {
    const accessKey = process.env.WEB3FORMS_ACCESS_KEY;
    if (!accessKey) return resolve({ skipped: true });

    const htmlBody = `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#333;">
        <div style="background:#0d0d0d;padding:20px 24px;border-radius:8px 8px 0 0;">
          <h2 style="margin:0;color:#C76B42;font-size:18px;">Message from Your Host — ${propertyName}</h2>
        </div>
        <div style="border:1px solid #e0e0e0;border-top:none;padding:24px;border-radius:0 0 8px 8px;">
          <p style="margin:0 0 8px;color:#888;font-size:13px;">Hi ${guestName || 'there'},</p>
          <div style="padding:16px;background:#f9f9f9;border-radius:8px;white-space:pre-wrap;font-size:15px;line-height:1.6;">${message}</div>
          <div style="margin-top:20px;padding:16px;background:#FFF8F0;border-radius:8px;border-left:4px solid #C76B42;">
            <p style="margin:0;font-size:13px;color:#666;">View your trip details and reply at your <a href="https://www.bookwithregent.com/trip" style="color:#C76B42;font-weight:bold;">Guest Portal</a></p>
          </div>
          <div style="text-align:center;padding:16px 0;color:#999;font-size:12px;">Regent Capital Ventures LLC</div>
        </div>
      </div>`.trim();

    const payload = JSON.stringify({
      access_key: accessKey,
      subject: `Message from your host — ${propertyName}`,
      from_name: 'Regent Hospitality',
      email: guestEmail,
      replyto: 'jatinshekara@gmail.com',
      message: htmlBody,
    });

    const https = require('https');
    const req = https.request({
      hostname: 'api.web3forms.com', path: '/submit', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
    }, (resp) => {
      let body = '';
      resp.on('data', c => body += c);
      resp.on('end', () => resolve({ sent: true }));
    });
    req.on('error', () => resolve({ error: true }));
    req.write(payload);
    req.end();
  });
}


// ====================================================================
// -- MAINTENANCE REQUEST SYSTEM --
// ====================================================================

// Public: list property names for the maintenance form dropdown
app.get('/api/properties/list', (req, res) => {
  try {
    const names = Object.values(PROPERTY_DATA).map(p => p.name).sort();
    res.json({ properties: names });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load properties' });
  }
});

// Public: submit a maintenance request with up to 5 photos
app.post('/api/maintenance/submit', maintenanceUpload.array('photos', 5), (req, res) => {
  try {
    const { guest_name, guest_email, guest_phone, property_name, category, description, urgency } = req.body;
    if (!guest_name || !property_name || !category || !description) {
      return res.status(400).json({ error: 'Missing required fields: guest_name, property_name, category, description' });
    }
    const validUrgencies = ['low', 'medium', 'high', 'emergency'];
    const urg = validUrgencies.includes(urgency) ? urgency : 'medium';

    const result = db.prepare(
      'INSERT INTO maintenance_requests (guest_name, guest_email, guest_phone, property_name, category, description, urgency) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(guest_name, guest_email || '', guest_phone || '', property_name, category, description, urg);

    const requestId = result.lastInsertRowid;

    // Save photo records
    if (req.files && req.files.length > 0) {
      const insertPhoto = db.prepare(
        'INSERT INTO maintenance_photos (request_id, filename, original_name, uploaded_by) VALUES (?, ?, ?, ?)'
      );
      for (const file of req.files) {
        insertPhoto.run(requestId, file.filename, file.originalname, 'guest');
      }
    }

    res.json({ success: true, id: requestId, message: 'Maintenance request submitted successfully' });
  } catch (err) {
    console.error('Maintenance submit error:', err);
    res.status(500).json({ error: 'Failed to submit maintenance request' });
  }
});

// Admin: list all maintenance requests
app.get('/api/maintenance/requests', requireAuth, (req, res) => {
  try {
    const requests = db.prepare(
      'SELECT * FROM maintenance_requests ORDER BY created_at DESC'
    ).all();
    // Attach photo count and message count
    const photoCount = db.prepare('SELECT request_id, COUNT(*) as count FROM maintenance_photos GROUP BY request_id').all();
    const msgCount = db.prepare('SELECT request_id, COUNT(*) as count FROM maintenance_messages GROUP BY request_id').all();
    const photoCounts = Object.fromEntries(photoCount.map(r => [r.request_id, r.count]));
    const msgCounts = Object.fromEntries(msgCount.map(r => [r.request_id, r.count]));
    const enriched = requests.map(r => ({
      ...r,
      photo_count: photoCounts[r.id] || 0,
      message_count: msgCounts[r.id] || 0
    }));
    res.json({ requests: enriched });
  } catch (err) {
    console.error('Maintenance list error:', err);
    res.status(500).json({ error: 'Failed to load maintenance requests' });
  }
});

// Admin: get single maintenance request with photos and messages
app.get('/api/maintenance/requests/:id', requireAuth, (req, res) => {
  try {
    const request = db.prepare('SELECT * FROM maintenance_requests WHERE id = ?').get(req.params.id);
    if (!request) return res.status(404).json({ error: 'Request not found' });
    const photos = db.prepare('SELECT * FROM maintenance_photos WHERE request_id = ? ORDER BY created_at').all(req.params.id);
    const messages = db.prepare('SELECT * FROM maintenance_messages WHERE request_id = ? ORDER BY created_at').all(req.params.id);
    res.json({ request, photos, messages });
  } catch (err) {
    console.error('Maintenance detail error:', err);
    res.status(500).json({ error: 'Failed to load maintenance request' });
  }
});

// Admin: update maintenance request status
app.patch('/api/maintenance/requests/:id', requireAuth, (req, res) => {
  try {
    const { status } = req.body;
    const validStatuses = ['new', 'in_progress', 'scheduled', 'completed', 'closed'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid status. Must be one of: ' + validStatuses.join(', ') });
    }
    db.prepare('UPDATE maintenance_requests SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(status, req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error('Maintenance status update error:', err);
    res.status(500).json({ error: 'Failed to update status' });
  }
});

// Admin: reply to maintenance request with optional photo
app.post('/api/maintenance/requests/:id/message', maintenanceUpload.single('photo'), requireAuth, (req, res) => {
  try {
    const { message } = req.body;
    if (!message) return res.status(400).json({ error: 'Message is required' });

    db.prepare(
      'INSERT INTO maintenance_messages (request_id, sender, message) VALUES (?, ?, ?)'
    ).run(req.params.id, 'admin', message);

    if (req.file) {
      db.prepare(
        'INSERT INTO maintenance_photos (request_id, filename, original_name, uploaded_by) VALUES (?, ?, ?, ?)'
      ).run(req.params.id, req.file.filename, req.file.originalname, 'admin');
    }

    // Update the request's updated_at
    db.prepare('UPDATE maintenance_requests SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(req.params.id);

    res.json({ success: true });
  } catch (err) {
    console.error('Maintenance message error:', err);
    res.status(500).json({ error: 'Failed to send message' });
  }
});

// Serve maintenance photos
app.get('/api/maintenance/photos/:filename', (req, res) => {
  const filePath = path.join(__dirname, 'uploads', 'maintenance', req.params.filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Photo not found' });
  res.sendFile(filePath);
});

// ── Career Applications ──

const CAREER_POSITION = 'Property Operations & Automation Manager';
const CAREER_STATUSES = ['new', 'reviewing', 'interviewing', 'offered', 'rejected', 'hired'];

// Public: submit a career application with a resume
app.post('/api/careers/apply', resumeUpload.single('resume'), (req, res) => {
  try {
    const { full_name, email, phone, portfolio_url, intro } = req.body;
    if (!full_name || !email || !intro) {
      return res.status(400).json({ error: 'Missing required fields: full_name, email, intro' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'A resume file (PDF, DOC, or DOCX) is required' });
    }

    const result = db.prepare(
      'INSERT INTO career_applications (full_name, email, phone, position, portfolio_url, intro, resume_filename, resume_original_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(full_name, email, phone || '', CAREER_POSITION, portfolio_url || '', intro, req.file.filename, req.file.originalname);

    // Fire-and-forget: the durable copy, since uploads/db are on ephemeral disk.
    sendCareerApplicationEmail({
      fullName: full_name, email, phone, portfolioUrl: portfolio_url, intro,
      position: CAREER_POSITION, hasResume: true
    });

    res.json({ success: true, id: result.lastInsertRowid, message: 'Application submitted successfully' });
  } catch (err) {
    console.error('Career application submit error:', err);
    if (err && err.message && err.message.includes('File too large')) {
      return res.status(400).json({ error: 'Resume file is too large (8MB max).' });
    }
    res.status(500).json({ error: 'Failed to submit application' });
  }
});

// Admin: list all career applications
app.get('/api/admin/careers', requireAuth, (req, res) => {
  try {
    const applications = db.prepare(
      'SELECT id, full_name, email, phone, position, portfolio_url, resume_filename, resume_original_name, status, created_at, updated_at FROM career_applications ORDER BY created_at DESC'
    ).all();
    res.json({ applications });
  } catch (err) {
    console.error('Career applications list error:', err);
    res.status(500).json({ error: 'Failed to load applications' });
  }
});

// Admin: get a single application (includes the full intro text)
app.get('/api/admin/careers/:id', requireAuth, (req, res) => {
  try {
    const application = db.prepare('SELECT * FROM career_applications WHERE id = ?').get(req.params.id);
    if (!application) return res.status(404).json({ error: 'Application not found' });
    res.json({ application });
  } catch (err) {
    console.error('Career application detail error:', err);
    res.status(500).json({ error: 'Failed to load application' });
  }
});

// Admin: update application status / notes
app.patch('/api/admin/careers/:id', requireAuth, (req, res) => {
  try {
    const { status, notes } = req.body;
    if (status !== undefined && !CAREER_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Invalid status. Must be one of: ' + CAREER_STATUSES.join(', ') });
    }
    const existing = db.prepare('SELECT id FROM career_applications WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Application not found' });

    if (status !== undefined) {
      db.prepare('UPDATE career_applications SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(status, req.params.id);
    }
    if (notes !== undefined) {
      db.prepare('UPDATE career_applications SET notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(notes, req.params.id);
    }
    res.json({ success: true });
  } catch (err) {
    console.error('Career application update error:', err);
    res.status(500).json({ error: 'Failed to update application' });
  }
});

// Admin-only: serve a resume file. Resumes live under ./private/resumes/ —
// NOT ./uploads/ — specifically so they are never reachable without auth.
app.get('/api/admin/careers/resume/:filename', requireAuth, (req, res) => {
  const filename = path.basename(req.params.filename); // defeat path traversal
  const filePath = path.join(__dirname, 'private', 'resumes', filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Resume not found' });
  res.sendFile(filePath);
});

// -- Guest Maintenance Form Page --
app.get('/maintenance', (req, res) => {
  res.send(getMaintenanceFormHTML());
});

function getMaintenanceFormHTML() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Maintenance Request | Book with Regent</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700&display=swap" rel="stylesheet">
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    :root {
      --bg: #0d0d0d; --surface: #1a1a1a; --surface-2: #242424; --border: #2a2a2a;
      --copper: #C76B42; --copper-hover: #d4794f; --text: #ffffff; --text-2: #a0a0a0;
      --font: 'Outfit', sans-serif; --radius: 12px; --radius-sm: 8px;
      --success: #34d399; --error: #f87171; --warning: #fbbf24;
    }
    html { scroll-behavior: smooth; }
    body { font-family: var(--font); background: var(--bg); color: var(--text); min-height: 100vh; line-height: 1.6; }
    a { color: var(--copper); text-decoration: none; }
    .container { max-width: 680px; margin: 0 auto; padding: 2rem 1.5rem 4rem; }
    .brand { display: flex; align-items: center; gap: .6rem; margin-bottom: 2.5rem; }
    .brand svg { color: var(--copper); }
    .brand h1 { font-size: 1.3rem; font-weight: 600; letter-spacing: .03em; }
    .brand span { font-size: .55rem; font-weight: 600; letter-spacing: .1em; text-transform: uppercase;
      padding: .15rem .45rem; background: var(--copper); color: #fff; border-radius: 4px; }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 2rem; }
    .card-title { font-size: 1.5rem; font-weight: 600; margin-bottom: .4rem; }
    .card-subtitle { color: var(--text-2); font-size: .92rem; margin-bottom: 2rem; }
    .form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
    .form-group { margin-bottom: 1.25rem; }
    .form-group label { display: block; font-size: .85rem; font-weight: 500; margin-bottom: .4rem; color: var(--text-2); }
    .form-group label .req { color: var(--copper); }
    .form-group input, .form-group select, .form-group textarea {
      width: 100%; padding: .75rem 1rem; background: var(--surface-2); border: 1px solid var(--border);
      border-radius: var(--radius-sm); color: var(--text); font-family: var(--font); font-size: .92rem;
      transition: border-color .2s;
    }
    .form-group input:focus, .form-group select:focus, .form-group textarea:focus {
      outline: none; border-color: var(--copper);
    }
    .form-group textarea { resize: vertical; min-height: 100px; }
    .form-group select { cursor: pointer; appearance: none;
      background-image: url("data:image/svg+xml,%3Csvg width='12' height='8' viewBox='0 0 12 8' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1.5L6 6.5L11 1.5' stroke='%23a0a0a0' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
      background-repeat: no-repeat; background-position: right 1rem center;
    }
    .form-group select option { background: var(--surface-2); color: var(--text); }
    .urgency-group { display: flex; gap: .75rem; flex-wrap: wrap; }
    .urgency-option { position: relative; }
    .urgency-option input { position: absolute; opacity: 0; pointer-events: none; }
    .urgency-option label {
      display: inline-flex; align-items: center; gap: .4rem; padding: .5rem 1rem;
      background: var(--surface-2); border: 1px solid var(--border); border-radius: 20px;
      cursor: pointer; font-size: .85rem; transition: all .2s;
    }
    .urgency-option input:checked + label { border-color: var(--copper); background: rgba(199,107,66,.15); color: var(--copper); }
    .urgency-option label:hover { border-color: var(--text-2); }
    .urgency-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
    .urgency-dot.low { background: var(--success); }
    .urgency-dot.medium { background: var(--warning); }
    .urgency-dot.high { background: #f97316; }
    .urgency-dot.emergency { background: var(--error); }
    .dropzone {
      border: 2px dashed var(--border); border-radius: var(--radius-sm); padding: 2rem;
      text-align: center; cursor: pointer; transition: all .2s; position: relative;
    }
    .dropzone:hover, .dropzone.drag-over { border-color: var(--copper); background: rgba(199,107,66,.05); }
    .dropzone input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
    .dropzone-icon { margin-bottom: .5rem; color: var(--text-2); }
    .dropzone-text { font-size: .88rem; color: var(--text-2); }
    .dropzone-text strong { color: var(--copper); }
    .dropzone-hint { font-size: .75rem; color: var(--text-2); margin-top: .3rem; opacity: .7; }
    .preview-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(100px, 1fr)); gap: .75rem; margin-top: 1rem; }
    .preview-item { position: relative; border-radius: var(--radius-sm); overflow: hidden; aspect-ratio: 1; }
    .preview-item img { width: 100%; height: 100%; object-fit: cover; }
    .preview-remove {
      position: absolute; top: 4px; right: 4px; width: 22px; height: 22px;
      background: rgba(0,0,0,.7); border: none; border-radius: 50%; color: #fff;
      font-size: 14px; cursor: pointer; display: flex; align-items: center; justify-content: center;
      line-height: 1;
    }
    .btn-submit {
      width: 100%; padding: .9rem; background: var(--copper); color: #fff; border: none;
      border-radius: var(--radius-sm); font-family: var(--font); font-size: 1rem; font-weight: 600;
      cursor: pointer; transition: background .2s; display: flex; align-items: center; justify-content: center; gap: .5rem;
    }
    .btn-submit:hover:not(:disabled) { background: var(--copper-hover); }
    .btn-submit:disabled { opacity: .6; cursor: not-allowed; }
    .spinner { width: 18px; height: 18px; border: 2px solid rgba(255,255,255,.3); border-top-color: #fff; border-radius: 50%; animation: spin .6s linear infinite; display: inline-block; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .result { margin-top: 1.5rem; padding: 1.2rem; border-radius: var(--radius-sm); display: none; }
    .result.success { display: block; background: rgba(52,211,153,.1); border: 1px solid rgba(52,211,153,.3); color: var(--success); }
    .result.error { display: block; background: rgba(248,113,113,.1); border: 1px solid rgba(248,113,113,.3); color: var(--error); }
    .result h3 { font-size: 1rem; margin-bottom: .3rem; }
    .result p { font-size: .88rem; opacity: .9; }
    .footer-note { text-align: center; margin-top: 2rem; font-size: .8rem; color: var(--text-2); }
    @media (max-width: 600px) {
      .form-row { grid-template-columns: 1fr; }
      .container { padding: 1.5rem 1rem 3rem; }
      .card { padding: 1.5rem; }
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="brand">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6"/></svg>
      <h1>Regent</h1>
      <span>Maintenance</span>
    </div>
    <div class="card" id="formCard">
      <h2 class="card-title">Submit a Maintenance Request</h2>
      <p class="card-subtitle">Let us know about any issues at your property and we will address them promptly.</p>
      <form id="maintenanceForm" novalidate>
        <div class="form-row">
          <div class="form-group">
            <label>Your Name <span class="req">*</span></label>
            <input type="text" id="mGuestName" placeholder="Full name" required>
          </div>
          <div class="form-group">
            <label>Email</label>
            <input type="email" id="mGuestEmail" placeholder="you@email.com">
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Phone</label>
            <input type="tel" id="mGuestPhone" placeholder="+1 (555) 000-0000">
          </div>
          <div class="form-group">
            <label>Property <span class="req">*</span></label>
            <select id="mProperty" required>
              <option value="">Select property...</option>
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Category <span class="req">*</span></label>
            <select id="mCategory" required>
              <option value="">Select category...</option>
              <option value="plumbing">Plumbing</option>
              <option value="electrical">Electrical</option>
              <option value="hvac">HVAC / Heating / Cooling</option>
              <option value="appliance">Appliance Issue</option>
              <option value="lock_key">Lock / Key / Access</option>
              <option value="pest">Pest Control</option>
              <option value="cleaning">Cleaning</option>
              <option value="damage">Property Damage</option>
              <option value="wifi_tech">WiFi / Tech</option>
              <option value="outdoor">Outdoor / Yard</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div class="form-group">
            <label>Urgency</label>
            <div class="urgency-group">
              <div class="urgency-option">
                <input type="radio" name="urgency" id="urgLow" value="low">
                <label for="urgLow"><span class="urgency-dot low"></span> Low</label>
              </div>
              <div class="urgency-option">
                <input type="radio" name="urgency" id="urgMedium" value="medium" checked>
                <label for="urgMedium"><span class="urgency-dot medium"></span> Medium</label>
              </div>
              <div class="urgency-option">
                <input type="radio" name="urgency" id="urgHigh" value="high">
                <label for="urgHigh"><span class="urgency-dot high"></span> High</label>
              </div>
              <div class="urgency-option">
                <input type="radio" name="urgency" id="urgEmergency" value="emergency">
                <label for="urgEmergency"><span class="urgency-dot emergency"></span> Emergency</label>
              </div>
            </div>
          </div>
        </div>
        <div class="form-group">
          <label>Description <span class="req">*</span></label>
          <textarea id="mDescription" placeholder="Please describe the issue in detail..." rows="4" required></textarea>
        </div>
        <div class="form-group">
          <label>Photos (optional, max 5)</label>
          <div class="dropzone" id="dropzone">
            <input type="file" id="mPhotos" multiple accept="image/jpeg,image/png,image/gif,image/webp">
            <div class="dropzone-icon">
              <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
            </div>
            <div class="dropzone-text"><strong>Click to upload</strong> or drag and drop</div>
            <div class="dropzone-hint">JPG, PNG, GIF, WebP up to 10MB each</div>
          </div>
          <div class="preview-grid" id="previewGrid"></div>
        </div>
        <button type="submit" class="btn-submit" id="submitBtn">
          Submit Request
        </button>
      </form>
      <div class="result" id="resultBox"></div>
    </div>
    <p class="footer-note">Book with Regent &middot; <a href="/">Back to website</a> &middot; <a href="/privacy-policy">Privacy Policy</a></p>
  </div>
  <script>
    const form = document.getElementById('maintenanceForm');
    const dropzone = document.getElementById('dropzone');
    const fileInput = document.getElementById('mPhotos');
    const previewGrid = document.getElementById('previewGrid');
    const submitBtn = document.getElementById('submitBtn');
    const resultBox = document.getElementById('resultBox');
    let selectedFiles = [];

    // Load properties
    fetch('/api/properties/list')
      .then(r => r.json())
      .then(data => {
        const sel = document.getElementById('mProperty');
        (data.properties || []).forEach(name => {
          const opt = document.createElement('option');
          opt.value = name; opt.textContent = name;
          sel.appendChild(opt);
        });
      }).catch(() => {});

    // Drag and drop
    ['dragenter','dragover'].forEach(e => dropzone.addEventListener(e, ev => { ev.preventDefault(); dropzone.classList.add('drag-over'); }));
    ['dragleave','drop'].forEach(e => dropzone.addEventListener(e, ev => { ev.preventDefault(); dropzone.classList.remove('drag-over'); }));
    dropzone.addEventListener('drop', ev => { handleFiles(ev.dataTransfer.files); });
    fileInput.addEventListener('change', () => { handleFiles(fileInput.files); fileInput.value = ''; });

    function handleFiles(files) {
      for (const f of files) {
        if (selectedFiles.length >= 5) break;
        if (!['image/jpeg','image/png','image/gif','image/webp'].includes(f.type)) continue;
        if (f.size > 10 * 1024 * 1024) continue;
        selectedFiles.push(f);
      }
      renderPreviews();
    }

    function renderPreviews() {
      previewGrid.innerHTML = '';
      selectedFiles.forEach((f, i) => {
        const div = document.createElement('div');
        div.className = 'preview-item';
        const img = document.createElement('img');
        img.src = URL.createObjectURL(f);
        const btn = document.createElement('button');
        btn.className = 'preview-remove';
        btn.innerHTML = '&times;';
        btn.onclick = () => { selectedFiles.splice(i, 1); renderPreviews(); };
        div.appendChild(img); div.appendChild(btn);
        previewGrid.appendChild(div);
      });
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('mGuestName').value.trim();
      const property = document.getElementById('mProperty').value;
      const category = document.getElementById('mCategory').value;
      const description = document.getElementById('mDescription').value.trim();
      if (!name || !property || !category || !description) {
        showResult('error', 'Missing Fields', 'Please fill in all required fields.');
        return;
      }
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span class="spinner"></span> Submitting...';
      resultBox.className = 'result'; resultBox.style.display = 'none';

      const fd = new FormData();
      fd.append('guest_name', name);
      fd.append('guest_email', document.getElementById('mGuestEmail').value.trim());
      fd.append('guest_phone', document.getElementById('mGuestPhone').value.trim());
      fd.append('property_name', property);
      fd.append('category', category);
      fd.append('description', description);
      fd.append('urgency', document.querySelector('input[name=urgency]:checked')?.value || 'medium');
      selectedFiles.forEach(f => fd.append('photos', f));

      try {
        const resp = await fetch('/api/maintenance/submit', { method: 'POST', body: fd });
        const data = await resp.json();
        if (resp.ok && data.success) {
          showResult('success', 'Request Submitted!', 'Your maintenance request #' + data.id + ' has been received. We will address it as soon as possible.');
          form.reset();
          selectedFiles = [];
          renderPreviews();
          document.querySelector('input[name=urgency][value=medium]').checked = true;
        } else {
          showResult('error', 'Submission Failed', data.error || 'Something went wrong. Please try again.');
        }
      } catch (err) {
        showResult('error', 'Network Error', 'Could not connect to the server. Please check your connection and try again.');
      }
      submitBtn.disabled = false;
      submitBtn.innerHTML = 'Submit Request';
    });

    function showResult(type, title, msg) {
      resultBox.className = 'result ' + type;
      resultBox.style.display = 'block';
      resultBox.innerHTML = '<h3>' + title + '</h3><p>' + msg + '</p>';
      resultBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  </script>
</body>
</html>`;
}

const startServer = () => app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  Regent Review Portal`);
  console.log(`  Local:  http://localhost:${PORT}`);
  console.log(`  Admin:  http://localhost:${PORT}/admin\n`);

  // Pull live galleries (e.g. Regent Sol) now and keep them fresh; pages read
  // the cached result synchronously.
  refreshLivePhotos();
  setInterval(refreshLivePhotos, 30 * 60 * 1000).unref();
  checkBookingSite();
  setInterval(checkBookingSite, 10 * 60 * 1000).unref();

  // Keep-alive: ping own /health endpoint every 13 minutes to prevent Render free-tier sleep
  if (process.env.RENDER_EXTERNAL_URL) {
    const pingUrl = `${process.env.RENDER_EXTERNAL_URL}/health`;
    setInterval(() => {
      const mod = pingUrl.startsWith('https') ? require('https') : require('http');
      mod.get(pingUrl, () => {}).on('error', () => {});
    }, 13 * 60 * 1000);
    console.log(`  Keep-alive: pinging ${pingUrl} every 13 min`);
  }

  // Background Truvi worker.
  setInterval(() => {
    processTruviQueue(TRUVI_WORKER_BATCH_SIZE)
      .catch((err) => {
        console.error('Truvi worker error:', err.message);
      });
  }, TRUVI_WORKER_INTERVAL_MS);

  // Rebuild the trip_codes table from Guesty. The database sits on Render's
  // ephemeral disk and is wiped by every restart, so without this every magic
  // link already in a guest's inbox would resolve to "Link Expired". This is
  // the only Guesty call this server makes that isn't in direct response to
  // an incoming request — guesty.js no longer has a startup pre-warm to
  // stagger around, so the delay here just gives the process a moment to
  // finish booting. It shares the same request-path circuit breaker as every
  // other Guesty call, so it never retries into an active cooldown.
  //
  // Production hosts only. Guesty's OAuth quota is 5 tokens per 24h per client
  // and a local dev server shares the production credentials, so a developer
  // booting the app for a UI check used to spend one of production's tokens 45
  // seconds later, purely to seed codes into a database that persists locally
  // anyway. Set GUESTY_SEED_TRIP_CODES=true to opt a local run back in.
  const isProductionHost = Boolean(process.env.RENDER) || process.env.NODE_ENV === 'production';

  // Studio demo calls live in the booking engine; rebuild the admin's copy
  // that this deploy just wiped, then keep it fresh.
  studioBookings.startStudioBookingsSync({ isProductionHost });
  if (isProductionHost || process.env.GUESTY_SEED_TRIP_CODES === 'true') {
    setTimeout(() => {
      seedTripCodesFromGuesty({ reason: 'startup' }).catch(() => {});
    }, 45_000);
    setInterval(() => {
      seedTripCodesFromGuesty({ reason: 'refresh' }).catch(() => {});
    }, 6 * 3600 * 1000);
  } else {
    console.log('Trip-code seeding from Guesty skipped (not a production host) — set GUESTY_SEED_TRIP_CODES=true to run it.');
  }
});

// Listen only once the startup handoff has answered (1.5s at most): until this
// server listens, the public URL can only reach the one it is replacing.
// Until 00:00 UTC on 1 January 2027 there is also no Guesty token left to mint,
// so a new version that could not borrow one exits and Render keeps the old one
// serving. That clause does nothing afterwards and can be deleted.
const NO_SPARE_TOKEN_UNTIL = Date.parse('2027-01-01T00:00:00Z');
(async () => {
  await guesty.startupSettled();
  if (process.env.RENDER && Date.now() < NO_SPARE_TOKEN_UNTIL && !guesty.shareableToken()
      && await tokenHandoff.liveRunsAnotherVersion(process.env.RENDER_GIT_COMMIT)) {
    console.error('Startup: could not borrow the live Guesty token and none can be minted today. Not taking over.');
    process.exit(1);
  }
  startServer();
})();
