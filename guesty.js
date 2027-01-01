/**
 * Guesty Open API client — with Booking Engine API (BEAPI) integration.
 *
 * Uses the OAuth2 client_credentials grant against open-api.guesty.com.
 * Credentials are read from environment variables ONLY:
 *   GUESTY_CLIENT_ID, GUESTY_CLIENT_SECRET       (Open API)
 *   GUESTY_BE_CLIENT_ID, GUESTY_BE_CLIENT_SECRET  (Booking Engine API — optional)
 *
 * When BEAPI credentials are configured, createQuote() uses the BEAPI for
 * accurate pricing that includes cleaning fees, taxes, promotions, and rate
 * plans. When they are not configured, it falls back to the local calendar-
 * based calculation.
 *
 * Credentials are never logged or returned to clients.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const tokenHandoff = require('./guesty-token-handoff');

// ── Booking Engine API integration (optional) ─────────────────────────
let beapi;
try {
  beapi = require('./guesty-beapi');
  if (beapi.isConfigured()) {
    console.log('  Guesty BEAPI: credentials detected — quote-based booking enabled');
  } else {
    console.log('  Guesty BEAPI: no credentials — using Open API with local quote calculation');
  }
} catch (e) {
  console.warn('  Guesty BEAPI: module not available —', e.message);
  beapi = null;
}

const START_TIME = Date.now();

const TOKEN_URL = 'https://open-api.guesty.com/oauth2/token';
const API_BASE = 'https://open-api.guesty.com/v1';
const SCOPE = 'open-api';

// Persist the token across process restarts so frequent cold starts (e.g. on
// Render's free tier) don't re-hit Guesty's token endpoint and trip its rate
// limit. The file lives under db/ which is gitignored — the token never enters
// version control.
const TOKEN_FILE = path.join(__dirname, 'db', 'guesty-token.json');

// How many OAuth tokens THIS process has minted, and when it last did.
// Guesty's quota is 5 per 24h per client, so the number that matters
// operationally is not "how many times did we deploy" but "how many times did
// we actually spend a slot" — a deploy that adopts the peer's token via
// guesty-token-handoff.js spends none. Surfaced on /api/guesty/token-status
// and persisted so a restart within the same container keeps the tally.
let mintCount = 0;
let lastMintAt = null;

// ── Allow-listed listings ──────────────────────────────────────────────
// Maps the site's property slugs to their Guesty listing _id. The server
// only ever talks to Guesty about these listings, so the routes can't be
// abused as an open proxy. Slugs match the `data-property` attributes used
// by the front-end gallery/cards.
//
// Static fallback data (basePrice, cleaningFee, minNights, etc.) ensures
// the site always works — even when Guesty's API is rate-limited or down.
// These values are overridden by live API data when available.
const LISTINGS = {
  'regent-villa':   { id: '6a3874d5bcc80700147920ca', name: 'Regent Villa',                       basePrice: 485, cleaningFee: 100, minNights: 2, accommodates: 14, bedrooms: 4, bathrooms: 3.5, city: 'Plano',  state: 'Texas' },
  'cozy-designer':  { id: '6a29dcff12cbdd0015a65a7d', name: 'Cozy Designer Suite',                basePrice: 164, cleaningFee: 55,  minNights: 1, accommodates: 6,  bedrooms: 2, bathrooms: 1,   city: 'Irving',     state: 'Texas' },
  'lake-view':      { id: '6a29dcfa14fca300148799c2', name: 'Regent Waterfront',     basePrice: 159, cleaningFee: 55,  minNights: 1, accommodates: 6,  bedrooms: 2, bathrooms: 2,   city: 'Irving',     state: 'Texas' },
  'designer-game':  { id: '6a29dc9862094a0012dfda6f', name: 'Designer Game Suite',                 basePrice: 159, cleaningFee: 55,  minNights: 1, accommodates: 6,  bedrooms: 2, bathrooms: 1,   city: 'Irving',     state: 'Texas' },
  'executive':      { id: '6a29dc944052f30019465228', name: 'Regent Executive',             basePrice: 169, cleaningFee: 55,  minNights: 1, accommodates: 6,  bedrooms: 2, bathrooms: 2,   city: 'Richardson', state: 'Texas' },
  'stunning-lake':  { id: '6a29dc8f5f85640014dfe380', name: 'Regent Lakefront',                 basePrice: 159, cleaningFee: 55,  minNights: 1, accommodates: 6,  bedrooms: 2, bathrooms: 2,   city: 'Irving',     state: 'Texas' },
  'regent-skyline': { id: '6a4edd9fab1bbe001491a4e4', name: 'Regent Skyline',                      basePrice: 155, cleaningFee: 50,  minNights: 1, accommodates: 5,  bedrooms: 1, bathrooms: 1,   city: 'Dallas', state: 'Texas' },
  'regent-crown':   { id: '6aa1b54d75e76f0072ea85f9', name: 'Regent Crown',                        basePrice: 350, cleaningFee: 238, minNights: 1, accommodates: 11, bedrooms: 4, bathrooms: 4,   city: 'Austin', state: 'Texas' },
  'regent-sol':     { id: '6ab471bc946a45001142aa79', name: 'Regent Sol',                          basePrice: 278, cleaningFee: 120, minNights: 1, accommodates: 8,  bedrooms: 2, bathrooms: 2.5, city: 'Austin', state: 'Texas' },
  'regent-soco':    { id: '6abeb5131911ca0049cbf028', name: 'Regent SoCo',                         basePrice: 288, cleaningFee: 120, minNights: 1, accommodates: 8,  bedrooms: 2, bathrooms: 2.5, city: 'Austin', state: 'Texas' },
  'regent-texan':   { id: '6ad0645f394a9700317801ec', name: 'Regent Texan',                        basePrice: 110, cleaningFee: 85,  minNights: 2, accommodates: 3,  bedrooms: 1, bathrooms: 1,   city: 'Round Rock', state: 'Texas' },
  'regent-highland': { id: '6b32cbf671bd0900133b2db0', name: 'Regent Highland',                     basePrice: 212, cleaningFee: 265, minNights: 1, accommodates: 16, bedrooms: 5, bathrooms: 2.5, city: 'Dallas', state: 'Texas' },
  'regent-fairyland': { id: '6b135df42f9c560014d13b7e', name: 'Regent Fairyland',                   basePrice: 214, cleaningFee: 160, minNights: 1, accommodates: 12, bedrooms: 3, bathrooms: 2,   city: 'Austin', state: 'Texas' },
  'regent-edition': { id: '6aeed2683fcdfe00129937b6', name: 'Regent Edition',                     basePrice: 120, cleaningFee: 0,   minNights: 1, accommodates: 4,  bedrooms: 1, bathrooms: 1,   city: 'Round Rock', state: 'Texas' },
  'regent-oakmont': { id: '6b35ae2ab41dd500f3c6eb7e', name: 'Regent Oakmont',                     basePrice: 244, cleaningFee: 184.8, minNights: 2, accommodates: 8,  bedrooms: 3, bathrooms: 2.5, city: 'Houston', state: 'Texas' },
  'regent-metropolitan': { id: '6b36045ff2da8200fd8849cb', name: 'Regent Metropolitan',                 basePrice: 255, cleaningFee: 160, minNights: 1, accommodates: 12, bedrooms: 5, bathrooms: 2.5, city: 'Houston', state: 'Texas' },
  'regent-bloom': { id: '6b361e0bfaa77c00134d8caf', name: 'Regent Bloom',                        basePrice: 312, cleaningFee: 160, minNights: 1, accommodates: 12, bedrooms: 4, bathrooms: 3, city: 'Houston', state: 'Texas' },
};

// Guest counts the owner has set for the website where Guesty says otherwise.
// Regent Highland sleeps 16 here and 12 in Guesty, on purpose (docs/policies.md).
const SITE_GUEST_COUNT = { 'regent-highland': 16 };
const slugForListingId = (id) => Object.keys(LISTINGS).find(s => LISTINGS[s].id === id) || null;
function siteGuestCount(slugOrId, fromGuesty) {
  return SITE_GUEST_COUNT[slugOrId] || SITE_GUEST_COUNT[slugForListingId(slugOrId)] || fromGuesty;
}

// "15:00" as Guesty stores it, or null when the listing has no usable time.
function clockTime(t) {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)/.exec(String(t == null ? '' : t).trim());
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}

// Build static fallback listing data from LISTINGS — used when both
// API and cache are unavailable (e.g. during prolonged rate limits).
function buildStaticListings() {
  return Object.entries(LISTINGS).map(([slug, meta]) => ({
    slug,
    id: meta.id,
    title: meta.name,
    nickname: null,
    city: meta.city,
    state: meta.state,
    lat: null,
    lng: null,
    address: null,
    basePrice: meta.basePrice,
    cleaningFee: meta.cleaningFee || 0,
    currency: 'USD',
    minNights: meta.minNights || 1,
    accommodates: meta.accommodates,
    bedrooms: meta.bedrooms,
    bathrooms: meta.bathrooms,
    _static: true,  // flag so callers know this is fallback data
  }));
}

const LISTING_IDS = new Set(Object.values(LISTINGS).map(l => l.id));

function isAllowedListing(id) {
  return LISTING_IDS.has(id);
}

function resolveListingId(slugOrId) {
  if (!slugOrId) return null;
  if (LISTINGS[slugOrId]) return LISTINGS[slugOrId].id;
  if (LISTING_IDS.has(slugOrId)) return slugOrId;
  return null;
}

// ── Token cache ────────────────────────────────────────────────────────
let cachedToken = null;
let tokenExpiry = 0; // epoch ms
let inflight = null;  // de-dupe concurrent token fetches

// ── Rate-limit circuit breaker ────────────────────────────────────────
// When the Guesty auth/API endpoint returns 429, stop retrying for a
// cooldown period. This prevents cascading failures where every incoming
// request triggers another auth attempt, extending the rate limit window.
const BASE_RATE_LIMIT_BACKOFF = 60_000;     // first 429 pauses for ~1 min
const MAX_RATE_LIMIT_BACKOFF = 30 * 60_000; // cap at 30 minutes
let rateLimitedUntil = 0;                   // epoch ms — don't hit Guesty before this
let rateLimitBackoffMs = BASE_RATE_LIMIT_BACKOFF;
let rateLimitScope = null;                  // 'auth' | 'api' — which endpoint 429'd

function isRateLimited() {
  return Date.now() < rateLimitedUntil;
}

/**
 * Should we refuse to make a *data* API call right now?
 *
 * Only when the 429 came from the data API itself, or when it came from OAuth
 * and we have no token to try. An auth-only 429 used to block every calendar
 * fetch for the whole cooldown even though a perfectly good token was sitting
 * in GUESTY_ACCESS_TOKEN — that is half of the death spiral. Guesty's OAuth
 * endpoint and its data API are rate-limited separately, so treat them that way.
 */
function shouldSkipLiveFetch() {
  if (!isRateLimited()) return false;
  if (rateLimitScope === 'auth') return !haveUsableToken();
  return true;
}

/** A token we could put on the wire without calling OAuth first. */
function haveUsableToken() {
  if (cachedToken && !isBurned(cachedToken)) return true;
  const bootstrap = process.env.GUESTY_ACCESS_TOKEN;
  return Boolean(bootstrap && !isBurned(bootstrap));
}

/** Remaining cooldown in whole seconds (0 when not rate-limited). */
function rateLimitRetryAfter() {
  return isRateLimited() ? Math.ceil((rateLimitedUntil - Date.now()) / 1000) : 0;
}

/**
 * Open the circuit breaker with exponential backoff.
 *
 * `retryAfterHeader` is Guesty's Retry-After (seconds, or an HTTP date) when
 * present — always prefer what the API tells us over our own guess. Jitter
 * keeps overlapping Render instances from retrying in lockstep and immediately
 * re-tripping the limit.
 */
function enterRateLimit(retryAfterHeader, scope = 'api') {
  const advised = parseRetryAfter(retryAfterHeader);
  rateLimitScope = scope;
  // When Guesty supplies Retry-After, honor it in FULL. The OAuth quota is
  // 5 tokens/24h, so a real auth reset can be hours away — capping the wait at
  // 30 min guaranteed the retry landed inside the penalty window and renewed
  // it, which is how the account stayed pinned at 429. Our own guessed backoff
  // (no header) still uses the capped exponential schedule.
  const backoff = advised > 0
    ? advised
    : Math.min(rateLimitBackoffMs, MAX_RATE_LIMIT_BACKOFF);
  const jitter = Math.round(Math.min(backoff * 0.1, 60_000) * Math.random());
  rateLimitedUntil = Date.now() + backoff + jitter;
  console.warn(`Guesty ${scope} rate-limited — backing off for ${Math.round((backoff + jitter) / 1000)}s (until ${new Date(rateLimitedUntil).toISOString()})${advised ? ' [Retry-After honored]' : ''}`);
  rateLimitBackoffMs = Math.min(rateLimitBackoffMs * 2, MAX_RATE_LIMIT_BACKOFF);
  persistToken(); // survive a cold start so we don't resume hammering
}

/**
 * Close the circuit breaker after a success.
 *
 * `scope` is what the success is evidence for. A data-API 2xx proves nothing
 * about the OAuth endpoint's 5-per-24h quota — clearing an *auth* cooldown on
 * a data success meant the next token refresh fired immediately, got a fresh
 * 429, and extended the penalty. Pass no scope only when the success genuinely
 * clears everything (an OAuth 200, or an operator-injected token).
 */
function clearRateLimit(scope) {
  if (scope && rateLimitScope && rateLimitScope !== scope) return;
  const wasLimited = rateLimitedUntil !== 0;
  rateLimitedUntil = 0;
  rateLimitScope = null;
  rateLimitBackoffMs = BASE_RATE_LIMIT_BACKOFF; // reset backoff on success
  if (wasLimited) persistToken();
}

/** Retry-After is either delta-seconds or an HTTP date. Returns ms.
 *  Honored up to 24h — Guesty's auth quota window is a day, not an hour. */
const MAX_RETRY_AFTER_MS = 24 * 60 * 60_000;
function parseRetryAfter(value) {
  if (!value) return 0;
  const secs = Number(value);
  if (Number.isFinite(secs) && secs > 0) return Math.min(secs * 1000, MAX_RETRY_AFTER_MS);
  const when = Date.parse(value);
  if (Number.isNaN(when)) return 0;
  return Math.max(0, Math.min(when - Date.now(), MAX_RETRY_AFTER_MS));
}

function parseTokenExpiry(value) {
  if (!value) return 0;
  const str = String(value).trim();
  if (/^\d+$/.test(str)) {
    const n = Number(str);
    // Accept both seconds and milliseconds since epoch. Anything below this
    // threshold is far too small to be an ms timestamp, so treat it as seconds.
    return n < 1e11 ? n * 1000 : n;
  }
  const parsed = Date.parse(str);
  return Number.isNaN(parsed) ? 0 : parsed;
}

// True when tokenExpiry is our own guess (assumed TTL) rather than a real
// expiry Guesty or the operator stated. An assumed clock must never trigger
// an OAuth call — a token in this state is used until Guesty 401s it. The old
// behavior re-attempted OAuth every time the 1h assumed TTL lapsed, which
// could quietly burn the 5-tokens-per-24h quota while the token still worked.
let tokenExpiryAssumed = false;

function useToken(token, expiry, assumed = false) {
  if (token && expiry && Date.now() < expiry - 60_000) {
    cachedToken = token;
    tokenExpiry = expiry;
    tokenExpiryAssumed = assumed;
    return true;
  }
  return false;
}

// Tokens Guesty itself has rejected with a 401/403. This is the ONLY way a
// token is retired: a local clock comparison is a guess, a 401 is an answer.
// Nothing else may add to this set.
//
// Burns are persisted as SHA-256 hashes (never the token itself) so a restart
// doesn't re-adopt a dead GUESTY_ACCESS_TOKEN env bootstrap and pay a 401 +
// an OAuth attempt on every cold start — the exact trigger of the production
// rate-limit spiral on hosts with frequent cold starts.
const burnedTokens = new Set();
const burnedHashes = new Set();
const MAX_PERSISTED_BURNS = 20;

function tokenHash(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function isBurned(token) {
  return Boolean(token) && (burnedTokens.has(token) || burnedHashes.has(tokenHash(token)));
}

// How long we keep using a token whose stated expiry we don't trust (absent,
// unparseable, or already passed) before re-checking whether something better
// is available. The token stays in play for this window; if it is genuinely
// dead, the first 401 burns it well before the window is up.
const ASSUMED_BOOTSTRAP_TTL = 60 * 60_000; // 1 hour

function burnToken(token) {
  if (!token) return;
  burnedTokens.add(token);
  burnedHashes.add(tokenHash(token));
  persistToken(); // record the burn on disk so restarts don't retry a dead token
}

// Adopt the token the live site (the previous container, or production when
// this is a dev server) already holds instead of spending an OAuth slot on a
// new one — see guesty-token-handoff.js. Only called when this process has no
// usable token, or, for the daily refresh, to prefer a newer token over
// minting. `newerThan` is the expiry the shared token must beat.
// Returns the adopted token or null; never throws and never calls OAuth.
const SHARED_TOKEN_MIN_RUNWAY_MS = 35 * 60_000; // beyond the 30-min refresh margin
async function adoptSharedToken(newerThan = 0) {
  const shared = await tokenHandoff.fetchFromPeer();
  if (!shared) return null;
  if (isBurned(shared.token)) return null;
  if (shared.expiry - Date.now() < SHARED_TOKEN_MIN_RUNWAY_MS) return null;
  // Never replace a token we already hold with one that is no fresher — the
  // startup read can land after a request has already minted its own.
  // An assumed expiry is our own guess, so it never outranks a real one.
  const heldUntil = cachedToken && !tokenExpiryAssumed ? tokenExpiry : 0;
  if (shared.expiry <= Math.max(newerThan, heldUntil)) return null;
  cachedToken = shared.token;
  tokenExpiry = shared.expiry;
  tokenExpiryAssumed = false;
  persistToken();
  scheduleProactiveRefresh();
  console.log(`Guesty: adopted the shared token, valid until ${new Date(tokenExpiry).toISOString()} (no OAuth call spent)`);
  return cachedToken;
}

function loadBootstrapToken() {
  // Optional deploy-time bootstrap for hosts with ephemeral filesystems. This is
  // especially useful after a Render redeploy because Guesty's OAuth endpoint is
  // aggressively rate-limited; the access token itself still stays server-side.
  const token = process.env.GUESTY_ACCESS_TOKEN;
  if (!token || isBurned(token)) return false;

  // Accept every spelling that has been used for this variable across .env,
  // render.yaml and the Render dashboard. GUESTY_ACCESS_TOKEN_EXPIRY is the
  // name actually configured in production — reading only the *_EXPIRES_AT
  // spellings silently discarded the token and forced an OAuth call on every
  // cold start, which is exactly what Guesty rate-limits.
  const expiry = parseTokenExpiry(
    process.env.GUESTY_ACCESS_TOKEN_EXPIRY ||
    process.env.GUESTY_ACCESS_TOKEN_EXPIRES_AT ||
    process.env.GUESTY_TOKEN_EXPIRES_AT ||
    process.env.GUESTY_TOKEN_EXPIRY
  );

  if (useToken(token, expiry)) return true;

  // The stated expiry is absent, unparseable, or already passed — none of which
  // proves the token is dead. Guesty routinely keeps honouring tokens past the
  // expires_in it quoted, and the alternative is an OAuth call we know is being
  // 429'd. So put the token on the wire and let Guesty rule on it: if it works
  // we're up instantly, and if it's dead guestyFetch's 401/403 handler burns it
  // and we fall through to a refresh then.
  console.warn(
    expiry
      ? 'GUESTY_ACCESS_TOKEN is past its stated expiry — using it anyway; only a 401 from Guesty retires a token'
      : 'GUESTY_ACCESS_TOKEN has no parseable expiry (set GUESTY_ACCESS_TOKEN_EXPIRY) — using it with a 1h assumed TTL'
  );
  return useToken(token, Date.now() + ASSUMED_BOOTSTRAP_TTL, true);
}

function loadPersistedToken() {
  let persisted = null;
  try {
    const raw = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
    persisted = raw;
    // Restore burned-token hashes BEFORE evaluating any candidate token, so a
    // dead env bootstrap isn't re-adopted after a restart.
    if (Number.isFinite(raw?.mintCount) && raw.mintCount > mintCount) mintCount = raw.mintCount;
    if (Number.isFinite(raw?.lastMintAt)) lastMintAt = raw.lastMintAt;
    if (Array.isArray(raw?.burnedHashes)) {
      raw.burnedHashes.slice(-MAX_PERSISTED_BURNS).forEach(h => {
        if (typeof h === 'string' && /^[0-9a-f]{64}$/.test(h)) burnedHashes.add(h);
      });
    }
    // Restore any in-flight rate-limit cooldown first, so a cold start during a
    // 429 window doesn't immediately fire another request at Guesty.
    if (raw?.rateLimitedUntil && raw.rateLimitedUntil > Date.now()) {
      rateLimitedUntil = raw.rateLimitedUntil;
      rateLimitScope = raw.rateLimitScope === 'auth' ? 'auth' : 'api';
      rateLimitBackoffMs = Math.min(
        Math.max(Number(raw.rateLimitBackoffMs) || BASE_RATE_LIMIT_BACKOFF, BASE_RATE_LIMIT_BACKOFF),
        MAX_RATE_LIMIT_BACKOFF
      );
      console.warn(`Startup: resuming Guesty ${rateLimitScope} rate-limit cooldown until ${new Date(rateLimitedUntil).toISOString()}`);
    }
  } catch (_) { /* no/invalid cache file — ignore */ }

  // The env bootstrap wins outright — before the cache file, and regardless of
  // its stated expiry. It is deployed deliberately and is the freshest thing we
  // have; a cache file is of unknown age. Only a 401 from Guesty retires it.
  if (loadBootstrapToken()) return;

  // No usable bootstrap: fall back to the cache file while its own clock says
  // it is still good.
  if (useToken(persisted?.token, persisted?.expiry)) return;

  // Still nothing: try the persisted token even though its stated expiry has
  // passed, for the same reason as the bootstrap token above.
  if (persisted?.token && !isBurned(persisted.token)) {
    console.warn('Cached Guesty token is past its stated expiry — using it anyway pending a 401');
    useToken(persisted.token, Date.now() + ASSUMED_BOOTSTRAP_TTL, true);
  }
}
loadPersistedToken();

// ── Startup: log token status ────────────────────────────────────────
// Do NOT proactively refresh at startup — repeated startup retries across
// overlapping Render instances keep Guesty rate-limited indefinitely.
// Instead, the first user request triggers getToken() which handles
// backoff correctly.
if (!cachedToken) {
  console.log('Startup: no valid token available — serving static data (token refresh will happen on first user request)');
} else {
  console.log(`Startup: Guesty token loaded, valid until ${new Date(tokenExpiry).toISOString()}`);
}
// Schedule the once-a-day refresh off the request path (no-op without creds).
setTimeout(() => scheduleProactiveRefresh(), 0);
// Ask the live site for its token before anything needs one. server.js waits for
// the answer before it listens: during a deploy the public URL can only reach the
// old container until then. An env token on an assumed expiry is unproven, so it
// does not count as having one — a long-dead GUESTY_ACCESS_TOKEN once made every
// deploy spend a slot. This only ever reads; it never calls OAuth.
let startupHandoff = null;
if ((!cachedToken || tokenExpiryAssumed) && tokenHandoff.isConfigured()) {
  // Deferred one turn so the 1.5s limit starts after the files that are still
  // loading have finished, not while they block.
  startupHandoff = new Promise(resolve => setTimeout(resolve, 0))
    .then(() => adoptSharedToken())
    .catch(() => null)
    .finally(() => { startupHandoff = null; });
}

/** Resolves once the startup handoff has answered (at once if there was none). */
function startupSettled() {
  return Promise.resolve(startupHandoff);
}

function persistToken() {
  try {
    fs.mkdirSync(path.dirname(TOKEN_FILE), { recursive: true });
    fs.writeFileSync(
      TOKEN_FILE,
      JSON.stringify({
        token: cachedToken,
        expiry: tokenExpiry,
        // Persisting the cooldown means a Render cold start mid-429 waits out
        // the remaining window instead of restarting the backoff from zero.
        rateLimitedUntil,
        rateLimitBackoffMs,
        rateLimitScope,
        // Hashes (never tokens) of tokens Guesty has 401'd, so restarts don't
        // re-adopt a dead bootstrap and burn an OAuth attempt finding out.
        burnedHashes: [...burnedHashes].slice(-MAX_PERSISTED_BURNS),
        // Tally of slots actually spent, so a restart that re-reads this file
        // does not report zero and hide a mint that already happened.
        mintCount,
        lastMintAt,
      }),
      { mode: 0o600 }
    );
  } catch (_) { /* best-effort cache; ignore write failures */ }
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function requestTokenWithBackoff(id, secret) {
  // If we're in a rate-limit cooldown, fail fast instead of hitting Guesty again.
  if (isRateLimited()) {
    const e = new Error(`Guesty rate-limited — retry after ${new Date(rateLimitedUntil).toISOString()}`);
    e.status = 429;
    e.retryAfter = rateLimitRetryAfter();
    throw e;
  }

  // Conservative retry: fewer attempts with longer delays to avoid extending
  // Guesty's rate-limit window. The circuit breaker stops retries on first 429.
  const delays = [0, 3_000, 10_000];
  let lastStatus = null;
  for (let attempt = 0; attempt < delays.length; attempt++) {
    if (delays[attempt]) await sleep(delays[attempt]);
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        scope: SCOPE,
        client_id: id,
        client_secret: secret,
      }),
      signal: AbortSignal.timeout(20_000), // a hung OAuth call must not wedge callers
    });

    if (res.ok) {
      clearRateLimit(); // success — reset backoff
      mintCount += 1;
      lastMintAt = Date.now();
      // Deliberately loud: this line is the evidence that a deploy spent a
      // slot. Never logs the token itself.
      console.warn(`Guesty: OAuth token MINTED (slot spent) — ${mintCount} by this process since ${new Date(START_TIME).toISOString()}`);
      persistToken();
      return res.json();
    }
    lastStatus = res.status;

    // On 429, activate the circuit breaker and stop retrying immediately.
    if (res.status === 429) {
      enterRateLimit(res.headers.get('retry-after'), 'auth');
      break;
    }
    // Do not surface the response body verbatim — it can echo request params.
    if (![500, 502, 503, 504].includes(res.status)) break;
  }
  const e = new Error(`Guesty auth failed (${lastStatus})`);
  e.status = lastStatus;
  if (lastStatus === 429) e.retryAfter = rateLimitRetryAfter();
  throw e;
}

// ── Proactive daily refresh ───────────────────────────────────────────
// Guesty's guidance: one token per day, refreshed 30-60 min before expiry —
// not on the request path at the moment a guest is waiting. The timer is
// unref'd so it never keeps the process alive, and it respects the breaker.
const REFRESH_MARGIN_MS = 30 * 60_000;
let refreshTimer = null;

function scheduleProactiveRefresh() {
  if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; }
  if (!cachedToken || !tokenExpiry) return;
  // An assumed expiry is a guess, not a deadline — refreshing against it
  // would spend OAuth quota on a token that may be fine for many more hours.
  if (tokenExpiryAssumed) return;
  if (!(process.env.GUESTY_CLIENT_ID && process.env.GUESTY_CLIENT_SECRET)) return;
  // Aim 45 min before expiry, minus 0-10 min of jitter so overlapping
  // instances don't refresh in lockstep.
  const jitter = Math.round(Math.random() * 10 * 60_000);
  const delay = Math.max(tokenExpiry - REFRESH_MARGIN_MS - 15 * 60_000 - jitter - Date.now(), 60_000);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    proactiveRefresh().catch(() => {});
  }, delay);
  if (refreshTimer.unref) refreshTimer.unref();
}

async function proactiveRefresh() {
  if (isRateLimited()) return; // request path retries later; never fight the breaker
  const id = process.env.GUESTY_CLIENT_ID;
  const secret = process.env.GUESTY_CLIENT_SECRET;
  if (!id || !secret) return;
  if (inflight) return; // a request-path refresh is already running
  try {
    // The live site may already have a newer token — take it.
    if (await adoptSharedToken(tokenExpiry)) return;
    const json = await requestTokenWithBackoff(id, secret);
    cachedToken = json.access_token;
    tokenExpiry = Date.now() + (json.expires_in || 86400) * 1000;
    tokenExpiryAssumed = false; // real expiry straight from Guesty
    persistToken();
    scheduleProactiveRefresh();
    console.log(`Proactive Guesty token refresh OK — valid until ${new Date(tokenExpiry).toISOString()}`);
  } catch (err) {
    // Leave the old token in place — getToken() falls back to it and only a
    // 401 from Guesty retires it.
    console.warn('Proactive Guesty token refresh failed:', err.status || '', err.message);
  }
}

async function getToken() {
  // Give the startup handoff (1.5s at most) its answer before putting an
  // unproven token on the wire or thinking about OAuth.
  if (startupHandoff && (!cachedToken || tokenExpiryAssumed)) await startupHandoff;

  // A token on an ASSUMED expiry is used until Guesty 401s it — its clock is
  // our own guess and must never justify an OAuth call (quota: 5/24h).
  if (cachedToken && tokenExpiryAssumed) {
    return cachedToken;
  }
  // Reuse the cached token until shortly before it expires (docs recommend a
  // 30-60 min refresh margin; the proactive timer usually beats this path).
  // Checked BEFORE the credential check so a deploy that only has
  // GUESTY_ACCESS_TOKEN (no client id/secret) still works.
  if (cachedToken && Date.now() < tokenExpiry - REFRESH_MARGIN_MS) {
    return cachedToken;
  }
  // Inside the margin but not expired: keep serving the current token, and
  // let the proactive timer (or the next expiry) do the refresh.
  if (cachedToken && Date.now() < tokenExpiry - 60_000) {
    return cachedToken;
  }

  // The in-memory token just aged out by our own clock. That is not grounds for
  // throwing it away — hold it as a last-resort candidate. Only a 401/403 from
  // Guesty burns a token.
  const stale = cachedToken && !isBurned(cachedToken) ? cachedToken : null;
  cachedToken = null;
  tokenExpiry = 0;

  // Re-check the server-side env bootstrap before hitting Guesty's rate-limited
  // OAuth endpoint. This keeps cold deploys from failing while a valid token is
  // already available in Render env.
  if (loadBootstrapToken()) return cachedToken;

  const id = process.env.GUESTY_CLIENT_ID;
  const secret = process.env.GUESTY_CLIENT_SECRET;
  if (!id || !secret) {
    if (stale) return keepStaleToken(stale, 'no OAuth credentials configured');
    throw new Error('Guesty credentials not configured (GUESTY_CLIENT_ID / GUESTY_CLIENT_SECRET)');
  }

  // Collapse concurrent refreshes into a single request.
  if (inflight) return inflight;

  inflight = (async () => {
    // The live site's token beats spending an OAuth slot.
    const adopted = await adoptSharedToken();
    if (adopted) return adopted;
    const json = await requestTokenWithBackoff(id, secret);
    cachedToken = json.access_token;
    tokenExpiry = Date.now() + (json.expires_in || 86400) * 1000;
    tokenExpiryAssumed = false; // real expiry straight from Guesty
    persistToken();
    scheduleProactiveRefresh();
    return cachedToken;
  })();

  try {
    return await inflight;
  } catch (err) {
    // Refresh unavailable (429 cooldown, auth outage). Trying the token we
    // already hold costs one request and might just work; giving up guarantees
    // a degraded page.
    if (stale) return keepStaleToken(stale, `refresh failed (${err.status || err.message})`);
    throw err;
  } finally {
    inflight = null;
  }
}

/**
 * Non-secret snapshot of auth state, for diagnosing a degraded deploy without
 * shell access to the host. Deliberately reports only booleans, timestamps and
 * lengths — never any part of a token or credential.
 */
function tokenStatus() {
  const bootstrap = process.env.GUESTY_ACCESS_TOKEN || null;
  return {
    startedAt: new Date(START_TIME).toISOString(),
    hasToken: Boolean(cachedToken),
    tokenExpiry: tokenExpiry ? new Date(tokenExpiry).toISOString() : null,
    tokenPastStatedExpiry: Boolean(cachedToken) && Date.now() >= tokenExpiry - 60_000,
    tokenExpiryAssumed,
    bootstrapEnvSet: Boolean(bootstrap),
    bootstrapEnvLength: bootstrap ? bootstrap.length : 0,
    bootstrapEnvExpiryRaw: process.env.GUESTY_ACCESS_TOKEN_EXPIRY || null,
    bootstrapBurned: Boolean(bootstrap && isBurned(bootstrap)),
    burnedCount: burnedTokens.size,
    burnedHashCount: burnedHashes.size, // includes burns restored from disk
    hasOAuthCredentials: Boolean(process.env.GUESTY_CLIENT_ID && process.env.GUESTY_CLIENT_SECRET),
    rateLimited: isRateLimited(),
    rateLimitScope,
    retryAfter: rateLimitRetryAfter(),
    skippingLiveFetch: shouldSkipLiveFetch(),
    mintCount,
    lastMintAt: lastMintAt ? new Date(lastMintAt).toISOString() : null,
    handoff: tokenHandoff.describe(),
  };
}

/**
 * The token this process is willing to hand to a booting peer: one Guesty
 * itself dated (not our assumed-expiry guess), not rejected, with enough life
 * left that the peer won't immediately need a refresh. Null otherwise.
 */
function shareableToken() {
  if (!cachedToken || tokenExpiryAssumed || isBurned(cachedToken)) return null;
  if (tokenExpiry - Date.now() < SHARED_TOKEN_MIN_RUNWAY_MS) return null;
  return { token: cachedToken, expiry: tokenExpiry };
}

/** Re-adopt a token past its stated expiry for another re-validation window. */
function keepStaleToken(token, why) {
  console.warn(`Guesty: reusing token past its stated expiry — ${why}`);
  useToken(token, Date.now() + ASSUMED_BOOTSTRAP_TTL, true);
  return cachedToken;
}

// How long a Retry-After we're willing to sleep through inline before failing
// the request instead. Guesty's DATA limits are short-window (15/s, 120/min,
// 5000/h), so a data 429 almost always advises a few seconds. The AUTH quota
// (5 tokens/24h) advises ~1800s — sleeping through that would hang a guest
// request for half an hour, so anything above this cap arms the breaker and
// fails fast so the caller can serve cache instead.
const MAX_INLINE_RETRY_MS = 5_000;
const DEFAULT_429_RETRY_MS = 1_000;

async function guestyFetch(pathname, { method = 'GET', body, retryOnAuth = true, retryOn429 = true } = {}) {
  // Fail fast if we're in a rate-limit cooldown that actually applies to us —
  // an OAuth-only 429 must not block a call we can make with a token in hand.
  if (shouldSkipLiveFetch()) {
    const err = new Error(`Guesty rate-limited — retry after ${new Date(rateLimitedUntil).toISOString()}`);
    err.status = 429;
    err.retryAfter = rateLimitRetryAfter();
    throw err;
  }

  const token = await getToken();

  if (process.env.GUESTY_DEBUG === 'true') {
    console.log('Guesty request', method, API_BASE + pathname, body ? Object.keys(body) : 'nobody');
  }

  const res = await fetch(API_BASE + pathname, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25_000), // never let a stuck request hang a guest page
  });

  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }

  // Persisted tokens can become invalid outside their nominal expiry window.
  // Clear cache and retry once on auth failure without logging token contents.
  if ((res.status === 401 || res.status === 403) && retryOnAuth) {
    // Burn it so the bootstrap/persisted loaders don't hand the same dead token
    // straight back on the retry. Do NOT delete the token file — it also holds
    // the rate-limit cooldown and the burn ledger; wiping it meant a cold start
    // right after a 401 forgot the cooldown and resumed hammering Guesty.
    burnToken(token);
    // Forget it only if it is still the one held: a newer token may have been
    // adopted while this request was in flight.
    if (cachedToken === token) {
      cachedToken = null;
      tokenExpiry = 0;
    }
    persistToken();
    return guestyFetch(pathname, { method, body, retryOnAuth: false });
  }

  // 429 handling. A short Retry-After means we brushed the per-second or
  // per-minute limit — waiting it out and retrying once recovers transparently
  // instead of surfacing an error (or a stale-cache fallback) to the guest.
  // Retrying is safe for every method here because a rate-limited request is
  // rejected by the limiter BEFORE it reaches the handler, so nothing was
  // created; this is not a timeout, where a retry could double-book.
  //
  // Exactly one retry, and only when the advised delay is short — a persistent
  // limit can therefore never turn into a retry storm, which is precisely the
  // failure mode that kept this account pinned in the past.
  if (res.status === 429) {
    const retryAfterHeader = res.headers.get('retry-after');
    const advisedMs = parseRetryAfter(retryAfterHeader);
    const waitMs = advisedMs > 0 ? advisedMs : DEFAULT_429_RETRY_MS;

    if (retryOn429 && waitMs <= MAX_INLINE_RETRY_MS) {
      console.warn(`Guesty 429 on ${method} ${pathname} — waiting ${Math.round(waitMs)}ms and retrying once`);
      await sleep(waitMs + 250); // small cushion so we land after the window
      return guestyFetch(pathname, { method, body, retryOnAuth, retryOn429: false });
    }

    // Long cooldown, or the retry already failed: arm the breaker and fail
    // fast so callers fall back to cached/stale data.
    enterRateLimit(retryAfterHeader);
    const err = new Error('Guesty rate-limited');
    err.status = 429;
    err.retryAfter = rateLimitRetryAfter();
    err.body = json;
    throw err;
  }

  if (!res.ok) {
    const err = new Error('Guesty API error');
    err.status = res.status;
    err.body = json;
    if (process.env.GUESTY_DEBUG === 'true') {
      console.error('Guesty API error', res.status, API_BASE + pathname, JSON.stringify(json));
    }
    throw err;
  }

  clearRateLimit('api'); // data success clears only a data-API cooldown, never an auth one
  return json;
}

// ── In-flight request deduplication ──────────────────────────────────
// Prevents duplicate API calls when multiple requests arrive for the
// same resource simultaneously (e.g. multiple guests loading the page
// at once). Each key maps to a pending Promise; subsequent callers get
// the same Promise instead of firing a second API request.
const inflightRequests = new Map();

function deduplicatedFetch(key, fetchFn) {
  if (inflightRequests.has(key)) {
    return inflightRequests.get(key);
  }
  const promise = fetchFn().finally(() => {
    inflightRequests.delete(key);
  });
  inflightRequests.set(key, promise);
  return promise;
}

// ── Calendar cache (per-listing, 30 min TTL) ─────────────────────────
// Calendar data changes infrequently — caching it prevents redundant
// API calls from getLowestPrices, createQuote, and direct /calendar
// requests. Key = `${listingId}:${from}:${to}`.
const calendarCache = new Map();
// 20 minutes. A 5-minute TTL meant almost every guest request re-fetched all 7
// calendars, which is what pushed the account into Guesty's rate limit in the
// first place. Stale entries are still served (beyond this TTL) whenever a live
// fetch fails, so the practical freshness cost is bounded.
const CALENDAR_CACHE_TTL = 20 * 60_000;
// Past this age an entry is still served, and a newer copy is fetched behind it.
const CALENDAR_SOFT_TTL = 10 * 60_000;

function getCalendarCacheKey(listingId, from, to) {
  return `${listingId}:${from}:${to}`;
}

function getCachedCalendar(listingId, from, to) {
  const key = getCalendarCacheKey(listingId, from, to);
  const entry = calendarCache.get(key);
  if (entry && Date.now() - entry.ts < CALENDAR_CACHE_TTL) {
    return entry.data;
  }
  return null;
}

/** Cached data regardless of age — the degraded-mode fallback. */
function getStaleCalendar(listingId, from, to) {
  const entry = calendarCache.get(getCalendarCacheKey(listingId, from, to));
  return entry ? { data: entry.data, ageMs: Date.now() - entry.ts } : null;
}

// Entries are kept well past their TTL so they remain available as a fallback
// when Guesty is unreachable; only genuinely ancient ones get pruned.
const CALENDAR_CACHE_MAX_AGE = 12 * 60 * 60_000; // 12 hours

function setCachedCalendar(listingId, from, to, data) {
  const key = getCalendarCacheKey(listingId, from, to);
  calendarCache.set(key, { ts: Date.now(), data });
  // Prune long-expired entries periodically (keep cache bounded)
  if (calendarCache.size > 200) {
    const now = Date.now();
    for (const [k, v] of calendarCache) {
      if (now - v.ts > CALENDAR_CACHE_MAX_AGE) calendarCache.delete(k);
    }
  }
}

// ── Payment provider cache (per-listing, 60 min TTL) ─────────────────
const paymentProviderCache = new Map();
// The payment-provider ID for a listing is effectively static configuration —
// it only changes if the host reconfigures Guesty Pay.
const PAYMENT_PROVIDER_CACHE_TTL = 4 * 60 * 60_000; // 4 hours

// ── Public operations ──────────────────────────────────────────────────

/** Live listings (cached 60 min) with normalized pricing/capacity. */
let listingsCache = null;
let listingsCacheAt = 0;
// Listing metadata (title, capacity, base price, cleaning fee, min nights,
// address) changes on the order of weeks, not minutes. Nightly PRICING and
// AVAILABILITY do not come from here — they come from the calendar cache
// (20 min) and lowest-prices (10 min), both deliberately left short. Admins
// who edit a listing in Guesty can force an immediate refresh via
// /api/guesty/clear-cache.
const LISTINGS_CACHE_TTL = 30 * 60_000; // 30 minutes

async function getListings() {
  if (listingsCache && Date.now() - listingsCacheAt < LISTINGS_CACHE_TTL) {
    return listingsCache;
  }
  // Return stale cache when rate-limited instead of failing the request.
  if (shouldSkipLiveFetch() && listingsCache) {
    console.log('Guesty rate-limited — returning stale listings cache');
    return listingsCache;
  }
  // If rate-limited and NO cache at all, return static fallback data so the
  // site still shows listings with base prices instead of an error page.
  if (shouldSkipLiveFetch()) {
    console.log('Guesty rate-limited with no cache — returning static listings fallback');
    return buildStaticListings();
  }

  let json;
  try {
    json = await deduplicatedFetch('listings', () => guestyFetch('/listings?limit=25'));
  } catch (err) {
    // If the API call fails (auth error, rate limit, etc.), return static
    // fallback so the site never shows "Could not load listings".
    console.warn('Guesty listings fetch failed:', err.status || '', err.message);
    if (listingsCache) return listingsCache;
    console.log('No listings cache — returning static listings fallback');
    return buildStaticListings();
  }

  const results = json.results || [];
  const byId = new Map(results.map(l => [l._id, l]));

  // Return in the order the site declares them, with a normalized shape.
  const out = Object.entries(LISTINGS).map(([slug, meta]) => {
    const l = byId.get(meta.id) || {};
    return {
      slug,
      id: meta.id,
      // Display name: OUR brand name, not Guesty's listing title — properties
      // were renamed on the site (e.g. Regent Lakefront/Waterfront) while the
      // Guesty/Airbnb listings still carry the old names.
      title: meta.name,
      nickname: l.nickname,
      city: l.address?.city,
      state: l.address?.state,
      lat: l.address?.lat || null,
      lng: l.address?.lng || null,
      address: l.address?.full || l.address?.street || null,
      basePrice: l.prices?.basePrice,
      cleaningFee: l.prices?.cleaningFee || 0,
      currency: l.prices?.currency || 'USD',
      minNights: l.terms?.minNights ?? l.defaultMinNights,
      accommodates: siteGuestCount(slug, l.accommodates),
      checkInTime: clockTime(l.defaultCheckInTime),
      checkOutTime: clockTime(l.defaultCheckOutTime),
      bedrooms: l.bedrooms,
      bathrooms: l.bathrooms,
      // Gallery as Guesty holds it now, in Guesty's order. server.js serves
      // these for listings whose photos are managed live (see LIVE_PHOTO_SLUGS).
      pictures: (Array.isArray(l.pictures) ? l.pictures : [])
        .map(p => ({
          url: (p && (p.original || p.large || p.regular || p.thumbnail)) || '',
          caption: (p && typeof p.caption === 'string') ? p.caption.trim() : '',
        }))
        .filter(p => /^https?:\/\//.test(p.url)),
    };
  });

  listingsCache = out;
  listingsCacheAt = Date.now();
  if (results.length) stayTimes = Object.fromEntries(out.map(l => [l.slug, { checkIn: l.checkInTime, checkOut: l.checkOutTime }]));
  return out;
}

// Check in and check out times as Guesty last gave them, by slug. There is no
// static copy on purpose: a home whose time is not known shows no time at all.
let stayTimes = {};

/** A home's times from Guesty. Waits at most `waitMs`, then answers with the
 *  last known ones (nulls if there are none) while the fetch carries on. */
async function getStayTimes(slug, waitMs = 1500) {
  const fetching = getListings().catch(() => {});
  if (!stayTimes[slug]) await Promise.race([fetching, sleep(waitMs)]);
  return stayTimes[slug] || { checkIn: null, checkOut: null };
}

/** Availability calendar for one listing between two dates (YYYY-MM-DD).
 *
 *  Requests inside the next ~6 months are served from ONE canonical
 *  per-listing window (today → today+186d) and sliced locally. Cache keys
 *  used to be the exact `from:to` pair, so every user-chosen date range —
 *  and the ±3-day widening /api/availability/check applies — was a cache
 *  miss fanning out 7 fresh API calls. With a canonical window the steady
 *  state is 7 calls per TTL regardless of what dates guests search. */
const CANONICAL_WINDOW_DAYS = 186;

// The window starts on today's date in CENTRAL TIME (the properties are in
// DFW). Starting from the UTC date meant that after 7 PM Central the window
// began on tomorrow — requests for "tonight" fell outside it and got clamped
// to tomorrow, corrupting same-evening availability.
const CT_DATE_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' });

function canonicalCalendarWindow() {
  const from = CT_DATE_FMT.format(new Date());
  const end = new Date(new Date(from + 'T00:00:00Z').getTime() + CANONICAL_WINDOW_DAYS * 86_400_000);
  return { from, to: end.toISOString().slice(0, 10) };
}

async function getCalendar(listingId, from, to) {
  const win = canonicalCalendarWindow();
  // Clamp the start to today — dates in the past are never bookable, and the
  // ±3-day widening in the availability route can produce a `from` before
  // today, which must not force a bypass of the canonical window.
  const effFrom = from < win.from ? win.from : from;
  if (effFrom <= to && to <= win.to) {
    const days = await fetchCalendarRange(listingId, win.from, win.to);
    return days.filter(d => d.date >= effFrom && d.date <= to);
  }
  // Out-of-window request (far-future admin queries) — fetch the exact range.
  return fetchCalendarRange(listingId, from, to);
}

// Every calendar request goes through this gate: at most 10 in flight and one new
// start every 80 ms. All 17 homes are asked within a second and a half, which is
// still under Guesty's 15 a second and 120 a minute.
const CALENDAR_PARALLEL = 10;
const CALENDAR_GAP_MS = 80;
let calendarActive = 0;
let calendarNextStart = 0;
const calendarWaiting = [];
async function calendarSlot(fn) {
  if (calendarActive >= CALENDAR_PARALLEL) await new Promise(r => calendarWaiting.push(r));
  else calendarActive++;
  try {
    const wait = calendarNextStart - Date.now();
    calendarNextStart = Math.max(Date.now(), calendarNextStart) + CALENDAR_GAP_MS;
    if (wait > 0) await sleep(wait);
    return await fn();
  } finally {
    const next = calendarWaiting.shift(); // hands this place straight on
    if (next) next(); else calendarActive--;
  }
}

/** What is already known for these dates, without asking Guesty: the days and
 *  how old they are, or null. */
function peekCalendar(listingId, from, to) {
  const win = canonicalCalendarWindow();
  if (from < win.from || to > win.to) return null;
  const known = getStaleCalendar(listingId, win.from, win.to);
  return known && { days: known.data.filter(d => d.date >= from && d.date <= to), ageMs: known.ageMs };
}

/** Start reading every calendar that is missing or ageing. Returns at once. */
let lastWarmAt = 0;
function warmCalendars() {
  // Once every 30 seconds at most, so a failing Guesty is not asked on every page
  if (shouldSkipLiveFetch() || Date.now() - lastWarmAt < 30_000) return;
  lastWarmAt = Date.now();
  const win = canonicalCalendarWindow();
  for (const { id } of Object.values(LISTINGS)) {
    const known = getStaleCalendar(id, win.from, win.to);
    if (!known || known.ageMs > CALENDAR_SOFT_TTL) loadCalendar(id, win.from, win.to).catch(() => {});
  }
}

/** The raw ranged fetch behind getCalendar: cached, deduped, stale-tolerant. */
async function fetchCalendarRange(listingId, from, to) {
  // Check cache first
  const cached = getCachedCalendar(listingId, from, to);
  if (cached) {
    // Ageing but still good: answer now and have a newer copy ready for the
    // next guest. This only ever follows a request, never a timer.
    if (getStaleCalendar(listingId, from, to).ageMs > CALENDAR_SOFT_TTL && !shouldSkipLiveFetch()) {
      loadCalendar(listingId, from, to).catch(() => {});
    }
    return cached;
  }

  // Return stale cache when rate-limited
  if (shouldSkipLiveFetch()) {
    const stale = getStaleCalendar(listingId, from, to);
    if (stale) {
      console.log(`Guesty rate-limited — returning stale calendar cache for ${listingId} (${Math.round(stale.ageMs / 60_000)}m old)`);
      return stale.data;
    }
    const err = new Error('Guesty rate-limited — no calendar cache available');
    err.status = 429;
    err.retryAfter = rateLimitRetryAfter();
    throw err;
  }

  try {
    return await loadCalendar(listingId, from, to);
  } catch (err) {
    // Any live failure (429, 5xx, auth, network) — serving a stale calendar is
    // far better than telling guests the property is unavailable.
    const stale = getStaleCalendar(listingId, from, to);
    if (stale) {
      console.warn(`Calendar fetch failed for ${listingId} (${err.status || ''} ${err.message}) — serving stale cache (${Math.round(stale.ageMs / 60_000)}m old)`);
      return stale.data;
    }
    if (err.status === 429 && !err.retryAfter) err.retryAfter = rateLimitRetryAfter();
    throw err;
  }
}

/** Ask Guesty for one calendar and remember the answer. One call per calendar,
 *  however many guests are waiting for it. */
function loadCalendar(listingId, from, to) {
  return deduplicatedFetch(`calendar:${listingId}:${from}:${to}`, async () => {
    const days = await calendarSlot(() => guestyFetch(
      `/availability-pricing/api/calendar/listings/${listingId}?startDate=${encodeURIComponent(from)}&endDate=${encodeURIComponent(to)}`
    ));
    const arr = Array.isArray(days) ? days : (days.data?.days || days.data || days.results || days.days || []);
    const result = arr.map(d => ({
      date: d.date,
      status: d.status,                 // 'available' | 'unavailable' | 'booked' | ...
      available: d.status === 'available',
      minNights: d.minNights,
      price: d.price,
      currency: d.currency || 'USD',
      cta: !!d.cta,                     // closed to arrival
      ctd: !!d.ctd,                     // closed to departure
    }));

    // Cache the processed result
    setCachedCalendar(listingId, from, to, result);
    return result;
  });
}

/**
 * Create a price quote.
 *
 * When BEAPI credentials are configured, uses the Booking Engine API's quote
 * endpoint which returns accurate pricing with cleaning fees, taxes, promotions,
 * and rate plans. Falls back to local calendar-based calculation when BEAPI is
 * not available.
 *
 * @param {Object} opts
 * @param {string} opts.listingId
 * @param {string} opts.checkIn
 * @param {string} opts.checkOut
 * @param {number} opts.guests
 * @param {string} [opts.coupons] - Comma-separated coupon codes (BEAPI only)
 */
// BEAPI negative cache state — see the comment at the call site in createQuote.
let beapiFailStreak = 0;
let beapiSkipUntil = 0;
const BEAPI_FAIL_THRESHOLD = 3;
const BEAPI_SKIP_MS = 6 * 60 * 60_000; // 6 hours

function noteBeapiFailure() {
  beapiFailStreak++;
  if (beapiFailStreak >= BEAPI_FAIL_THRESHOLD) {
    beapiSkipUntil = Date.now() + BEAPI_SKIP_MS;
    beapiFailStreak = 0;
    console.warn(`BEAPI failed ${BEAPI_FAIL_THRESHOLD} quotes in a row — skipping BEAPI until ${new Date(beapiSkipUntil).toISOString()} (configure rate plans to re-enable)`);
  }
}

async function createQuote({ listingId, checkIn, checkOut, guests, coupons }) {
  const nights = countNights(checkIn, checkOut);
  if (nights < 1) throw Object.assign(new Error('Invalid date range'), { status: 400 });

  // ── Try BEAPI first (gives accurate cleaning fees, taxes, promotions) ──
  // Negative cache: while Booking Engine rate plans aren't configured, every
  // BEAPI attempt fails 400/409 — a doomed request burned from the shared
  // account budget on EVERY quote. After a few consecutive failures, skip
  // BEAPI for a while instead of re-proving it per guest.
  if (beapi && beapi.isConfigured() && Date.now() >= beapiSkipUntil) {
    try {
      const beapiQuote = await beapi.createQuote({
        listingId,
        checkIn,
        checkOut,
        guests,
        coupons,
      });
      const summary = beapi.normalizeQuoteSummary(beapiQuote);
      // Guard: if BEAPI returned 200 but the quote has no rate plans / zero
      // pricing (common when Booking Engine channel isn't configured for a
      // listing), fall through to the local calendar calculation instead of
      // returning a zero-total quote that the route handler rejects as "No
      // price available".
      if (summary.total > 0) {
        beapiFailStreak = 0;
        return { quote: beapiQuote, summary };
      }
      noteBeapiFailure();
      console.warn(
        'BEAPI returned a quote with total=0 (no rate plans?), falling back to local calculation'
      );
    } catch (beapiErr) {
      noteBeapiFailure();
      // Fall back to local calculation for every BEAPI failure, including 4xx.
      // Booking Engine rate plans are not configured yet, so the BEAPI returns
      // errors like "No price available for those dates" (409) and "All rate
      // plans are not applicable" (400) for stays the local calendar can price.
      // Accommodation-only pricing beats surfacing those errors to the guest.
      console.warn(
        `BEAPI quote failed (status ${beapiErr.status ?? 'n/a'}), falling back to local calculation:`,
        beapiErr.message
      );
    }
  }

  // ── Fallback: local calculation from Open API calendar ──
  let stayDays = null;
  let calendarAvailable = false;
  try {
    const calendar = await getCalendar(listingId, checkIn, checkOut);
    // We need exactly `nights` stay-night entries (check-out date is departure, not a stay night)
    stayDays = calendar.slice(0, nights);
    calendarAvailable = stayDays.length > 0;
  } catch (calErr) {
    console.warn('Calendar fetch failed for local quote, using static base price:', calErr.message);
  }

  if (calendarAvailable) {
    // Verify every stay night is available
    const unavailable = stayDays.filter(d => !d.available);
    if (unavailable.length) {
      const err = new Error('Some dates are not available');
      err.status = 409;
      err.body = { unavailableDates: unavailable.map(d => d.date) };
      throw err;
    }

    // Check minimum nights
    const maxMinNights = Math.max(...stayDays.map(d => d.minNights || 1));
    if (nights < maxMinNights) {
      const err = new Error(`Minimum stay is ${maxMinNights} nights`);
      err.status = 400;
      throw err;
    }
  }

  // Use calendar prices when available, otherwise fall back to static base price.
  let baseAccommodation;
  let currency = 'USD';
  if (calendarAvailable) {
    baseAccommodation = stayDays.reduce((sum, d) => sum + (d.price || 0), 0);
    currency = stayDays[0]?.currency || 'USD';
  } else {
    // Static base price fallback — find the listing's base price from LISTINGS.
    const listingMeta = Object.values(LISTINGS).find(l => l.id === listingId);
    const staticBase = listingMeta?.basePrice || 0;
    if (!staticBase) {
      throw Object.assign(new Error('Could not get a price for those dates'), { status: 502 });
    }
    baseAccommodation = staticBase * nights;
    console.log(`Using static base price $${staticBase}/night × ${nights} nights = $${baseAccommodation}`);
  }

  // Pull cleaning fee from cached listing data or static LISTINGS.
  let cleaningFee = 0;
  if (listingsCache) {
    const listing = listingsCache.find(l => l.id === listingId);
    if (listing) cleaningFee = listing.cleaningFee || 0;
  }
  if (!cleaningFee) {
    // Fall back to static data
    const listingMeta = Object.values(LISTINGS).find(l => l.id === listingId);
    cleaningFee = listingMeta?.cleaningFee || 0;
  }

  // Apply 5% direct booking discount — matches the "Save 5%" badge on
  // property cards. Round to the nearest cent so the quote total is clean.
  const DIRECT_BOOKING_DISCOUNT_RATE = 0.05;
  const directBookingDiscount = Math.round(baseAccommodation * DIRECT_BOOKING_DISCOUNT_RATE * 100) / 100;
  const accommodation = baseAccommodation;  // keep original for line-item display
  const total = baseAccommodation - directBookingDiscount + cleaningFee;
  const perNight = nights ? Math.round(baseAccommodation / nights) : 0;

  // Generate a local quote ID for tracking
  const quoteId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    quote: { _id: quoteId, local: true },
    summary: {
      quoteId,
      ratePlanId: null,
      currency,
      nights,
      accommodation,
      cleaningFee,
      taxes: 0,
      directBookingDiscount,
      total,
      perNight,
      invoiceItems: [],
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(), // 30 min
      source: 'local',
    },
  };
}

/**
 * Get the payment provider connected to a listing (cached 60 min).
 * Guesty Pay needs the Guesty payment provider ID, not a Stripe publishable
 * key/account ID. The frontend passes this provider ID into Guesty's PCI-safe
 * tokenization iframe.
 */
async function getPaymentProvider(listingId) {
  // Check cache first — payment provider config changes very rarely
  const cached = paymentProviderCache.get(listingId);
  if (cached && Date.now() - cached.ts < PAYMENT_PROVIDER_CACHE_TTL) {
    return cached.data;
  }

  const result = await deduplicatedFetch(`payment-provider:${listingId}`, () =>
    guestyFetch(`/payment-providers/provider-by-listing?listingId=${encodeURIComponent(listingId)}&includeInactiveProviders=false`)
  );

  paymentProviderCache.set(listingId, { ts: Date.now(), data: result });
  return result;
}

function normalizePaymentProvider(provider) {
  const p = Array.isArray(provider) ? provider[0] : (provider?.provider || provider);
  // The provider-by-listing response contains both `_id` and `paymentProviderId`.
  // Guesty's tokenization docs explicitly say `paymentProviderId` is the value
  // to pass into guestyTokenization.render/submit, so prefer it over `_id`.
  const paymentProviderId =
    p?.paymentProviderId ||
    p?.providerId ||
    p?.paymentProvider?.paymentProviderId ||
    p?.paymentProvider?.id ||
    p?.paymentProvider?._id ||
    p?.id ||
    p?._id ||
    null;

  return {
    paymentProviderId,
    provider: p?.paymentProcessorName || p?.provider || p?.providerType || p?.method || 'GuestyPay',
    method: p?.method || p?.paymentProcessorKey || p?.providerType || null,
    status: p?.status || (p?.active === false ? 'INACTIVE' : 'ACTIVE'),
    active: p?.active !== false && p?.status !== 'INACTIVE',
  };
}

/**
 * Create a guest profile in Guesty.
 * Required for attaching payment methods and creating reservations.
 */
async function createGuest({ firstName, lastName, email, phone }) {
  if (!firstName || !lastName || !email) {
    throw Object.assign(new Error('First name, last name, and email are required'), { status: 400 });
  }
  return guestyFetch('/guests-crud', {
    method: 'POST',
    body: {
      firstName,
      lastName,
      email,
      phone: phone || '',
    },
  });
}

/**
 * Attach a Guesty Pay tokenized payment method to an existing guest.
 * `token` is the `_id` returned by Guesty's tokenization SDK/API. Raw card
 * data never touches this server.
 */
async function attachPaymentMethod(guestId, { token, paymentProviderId, reservationId, reuse = true, stripeCardToken, skipSetupIntent }) {
  if (!guestId || (!token && !stripeCardToken) || !paymentProviderId) {
    throw Object.assign(new Error('Guest ID, payment provider ID, and payment token are required'), { status: 400 });
  }

  const body = stripeCardToken
    ? {
        stripeCardToken,
        paymentProviderId,
        ...(reservationId && { reservationId }),
        ...(skipSetupIntent !== undefined && { skipSetupIntent: !!skipSetupIntent }),
        reuse: !!reuse,
      }
    : {
        _id: token,
        paymentProviderId,
        ...(reservationId && { reservationId }),
        reuse: !!reuse,
      };

  return guestyFetch(`/guests/${encodeURIComponent(guestId)}/payment-methods`, {
    method: 'POST',
    body,
  });
}

/**
 * Create a reservation in Guesty. For Guesty Pay we normally create a short
 * `reserved` reservation first, tokenize against that reservation ID, attach
 * the payment method, then confirm the reservation.
 */
async function createReservation({
  listingId,
  checkIn,
  checkOut,
  guests,
  guestId,
  guest,
  paymentMethodId,
  source = 'manual',
  status = 'confirmed',
  reservedUntil,
  money,
}) {
  if (!listingId || !checkIn || !checkOut || (!guestId && !guest)) {
    throw Object.assign(new Error('Missing required reservation fields'), { status: 400 });
  }

  const nights = countNights(checkIn, checkOut);
  if (nights < 1) throw Object.assign(new Error('Invalid date range'), { status: 400 });

  const body = {
    listingId,
    checkInDateLocalized: checkIn,
    checkOutDateLocalized: checkOut,
    status,
    source: source || 'manual',
    ...(guestId ? { guestId } : { guest }),
    guestsCount: guests || 1,
    numberOfGuests: {
      numberOfAdults: guests || 1,
      numberOfChildren: 0,
      numberOfInfants: 0,
      numberOfPets: 0,
    },
    ignoreCalendar: false,
    ignoreTerms: false,
    ignoreBlocks: false,
    ...(status === 'reserved' && reservedUntil !== undefined && { reservedUntil }),
    ...(money?.fareAccommodation !== undefined && { accommodationFare: money.fareAccommodation }),
    ...(paymentMethodId && { paymentMethodId }),
  };

  return guestyFetch('/reservations-v3', { method: 'POST', body });
}

async function updateReservationStatus(reservationId, { status, reservedUntil }) {
  if (!reservationId) {
    throw Object.assign(new Error('Reservation ID is required'), { status: 400 });
  }
  if (!status) {
    throw Object.assign(new Error('Reservation status is required'), { status: 400 });
  }
  return guestyFetch(`/reservations-v3/${encodeURIComponent(reservationId)}/status`, {
    method: 'PUT',
    body: {
      status,
      ...(reservedUntil !== undefined && { reservedUntil }),
    },
  });
}

async function updateReservation(reservationId, body, options = {}) {
  const { retryCount = 0 } = options;
  if (!reservationId) {
    throw Object.assign(new Error('Reservation ID is required'), { status: 400 });
  }

  const encoded = encodeURIComponent(String(reservationId));

  try {
    return await guestyFetch(`/reservations-v3/${encoded}`, {
      method: 'PUT',
      body,
    });
  } catch (err) {
    if (err?.status === 404) {
      try {
        return await guestyFetch(`/reservations/${encoded}`, {
          method: 'PUT',
          body,
        });
      } catch (fallbackErr) {
        if (fallbackErr?.status === 404 && retryCount < 3) {
          const backoffMs = 300 * (retryCount + 1);
          await sleep(backoffMs);
          return updateReservation(reservationId, body, { retryCount: retryCount + 1 });
        }
        throw fallbackErr;
      }
    }
    throw err;
  }
}

// ── Fetch reservations with financial data ─────────────────────────────
/**
 * Fetch reservations from Guesty with financial fields for revenue dashboard.
 * Supports filtering by date range, status, and listing.
 * @param {Object} opts
 * @param {string} [opts.from] - checkIn date filter (YYYY-MM-DD)
 * @param {string} [opts.to]   - checkOut date filter (YYYY-MM-DD)
 * @param {string} [opts.status] - reservation status filter
 * @param {string} [opts.listingId] - filter by listing
 * @param {number} [opts.limit] - max results (default 100)
 * @param {number} [opts.skip]  - offset for pagination
 */
async function getReservationById(reservationId) {
  if (!reservationId) {
    throw Object.assign(new Error('Reservation ID is required'), { status: 400 });
  }

  const encoded = encodeURIComponent(String(reservationId));
  let primary;
  try {
    primary = await guestyFetch(`/reservations-v3/${encoded}`);
  } catch (err) {
    if (err?.status !== 404) throw err;
    primary = await guestyFetch(`/reservations/${encoded}`);
  }

  // Older/mixed Guesty tenants sometimes wrap payload under `reservation` key.
  return primary?.reservation || primary;
}

async function getReservations(opts = {}) {
  const fields = [
    '_id', 'confirmationCode', 'status',
    'checkInDateLocalized', 'checkOutDateLocalized',
    'nightsCount', 'guestsCount', 'source',
    'listing._id', 'listing.title', 'listing.nickname',
    'guest.firstName', 'guest.lastName', 'guest.email', 'guest.phone',
    'money.hostPayout', 'money.totalPaid', 'money.balanceDue',
    'money.fareAccommodation', 'money.currency',
    'money.invoiceItems', 'money.totalTaxes',
    'money.payments.status', 'money.payments.amount', 'money.payments.paidAt',
    'createdAt', 'confirmedAt', 'lastUpdatedAt',
  ].join(' ');

  const params = new URLSearchParams();
  params.set('fields', fields);
  params.set('limit', String(opts.limit || 100));
  params.set('skip', String(opts.skip || 0));
  params.set('sort', '-checkInDateLocalized');

  // Build filters array
  const filters = [];
  if (opts.status) {
    filters.push({ operator: '$eq', field: 'status', value: opts.status });
  }
  if (opts.from && opts.to) {
    filters.push({
      operator: '$between',
      field: 'checkInDateLocalized',
      from: opts.from,
      to: opts.to,
    });
  }
  if (opts.listingId) {
    filters.push({ operator: '$eq', field: 'listingId', value: opts.listingId });
  }
  if (filters.length) {
    params.set('filters', JSON.stringify(filters));
  }

  const result = await guestyFetch(`/reservations?${params.toString()}`);
  // API returns { results: [...], count, limit, skip }
  return {
    reservations: result.results || [],
    count: result.count || 0,
    limit: result.limit || opts.limit || 100,
    skip: result.skip || 0,
  };
}

// ── Lowest available price per listing ───────────────────────────────────
let lowestPricesCache = null;
let lowestPricesCacheAt = 0;
const LOWEST_PRICES_TTL = 10 * 60_000; // 10 minutes (was 120 min — reduced for faster sync)

// Persist real prices to disk so a cold start (every Render deploy) serves
// last-known LIVE prices instantly instead of a $-placeholder or a static
// base price while the 7-listing calendar scan runs.
const PRICES_FILE = path.join(__dirname, 'db', 'guesty-prices.json');

function persistLowestPrices() {
  try {
    fs.mkdirSync(path.dirname(PRICES_FILE), { recursive: true });
    fs.writeFileSync(PRICES_FILE, JSON.stringify({ at: lowestPricesCacheAt, prices: lowestPricesCache }), { mode: 0o600 });
  } catch (_) { /* best-effort */ }
}

(function loadPersistedLowestPrices() {
  try {
    const raw = JSON.parse(fs.readFileSync(PRICES_FILE, 'utf8'));
    if (raw && raw.prices && typeof raw.at === 'number') {
      lowestPricesCache = raw.prices;
      lowestPricesCacheAt = raw.at;
      console.log(`Startup: restored lowest-prices cache from disk (${Math.round((Date.now() - raw.at) / 60_000)}m old)`);
    }
  } catch (_) { /* no cache file — fine */ }
})();

/**
 * Fetch the lowest available nightly rate for each listing by scanning
 * the next 90 days of calendar data. Returns a map of slug → { lowestPrice, currency }.
 *
 * Calendar fetches share one paced gate (see calendarSlot) and the calendar
 * cache, so a scan right after an availability check costs no calls.
 */
async function getLowestPrices() {
  if (lowestPricesCache && Date.now() - lowestPricesCacheAt < LOWEST_PRICES_TTL) {
    return lowestPricesCache;
  }

  // Stale-while-revalidate: once ANY real prices exist, answer instantly with
  // them and refresh in the background. Guests never wait on the serialized
  // 7-calendar scan; only the very first request after a cache-less cold start
  // does (and the disk-restored cache makes that rare).
  if (lowestPricesCache && !shouldSkipLiveFetch()) {
    refreshLowestPricesInBackground();
    return lowestPricesCache;
  }

  // If we're rate-limited, return stale cache or base prices instead of
  // triggering 7 API calls that will all fail with 429.
  if (shouldSkipLiveFetch()) {
    if (lowestPricesCache) {
      console.log('Guesty rate-limited — returning stale lowest prices cache');
      return lowestPricesCache;
    }
    // No cache at all — return base prices from static listing data as fallback.
    // This ensures property cards always show a "From $X" price instead of blank.
    console.log('Guesty rate-limited with no cache — returning static base prices');
    const fallback = {};
    Object.entries(LISTINGS).forEach(([slug, meta]) => {
      fallback[slug] = { lowestPrice: meta.basePrice || null, currency: 'USD' };
    });
    return fallback;
  }

  // Use deduplication so concurrent calls share the same fetch cycle
  return deduplicatedFetch('lowest-prices', fetchLowestPricesCycle);
}

async function fetchLowestPricesCycle() {
  {
    const today = new Date();
    const from = today.toISOString().slice(0, 10);
    const future = new Date(today);
    future.setDate(future.getDate() + 90);
    const to = future.toISOString().slice(0, 10);

    // The gate in fetchCalendarRange paces these, and any calendar that is still
    // fresh costs no call at all. A home that fails keeps its last known price.
    const results = {};
    let successCount = 0;
    await Promise.all(Object.entries(LISTINGS).map(async ([slug, meta]) => {
      try {
        const days = await getCalendar(meta.id, from, to);
        const available = days.filter(d => d.available && d.price > 0);
        results[slug] = available.length
          ? { lowestPrice: Math.min(...available.map(d => d.price)), currency: available[0].currency || 'USD' }
          : { lowestPrice: null, currency: 'USD' };
        successCount++;
      } catch (err) {
        console.warn(`Lowest price fetch failed for ${slug}:`, err.message);
        if (lowestPricesCache && lowestPricesCache[slug]) results[slug] = lowestPricesCache[slug];
      }
    }));

    // Only update cache if we got at least some results.
    if (successCount > 0) {
      lowestPricesCache = results;
      lowestPricesCacheAt = Date.now();
      persistLowestPrices();
    } else if (lowestPricesCache) {
      console.warn('All lowest-price fetches failed — keeping stale cache');
      return lowestPricesCache;
    }

    return results;
  }
}

/** Kick a lowest-prices refresh without making the caller wait on it. */
function refreshLowestPricesInBackground() {
  if (inflightRequests.has('lowest-prices')) return; // already refreshing
  deduplicatedFetch('lowest-prices', fetchLowestPricesCycle)
    .catch(err => console.warn('Background lowest-prices refresh failed:', err.message));
}

// ── Helpers ──────────────────────────────────────────────────────────────
function countNights(checkIn, checkOut) {
  const a = new Date(checkIn + 'T00:00:00Z');
  const b = new Date(checkOut + 'T00:00:00Z');
  return Math.round((b - a) / 86_400_000);
}

// ── BEAPI-specific pass-through functions ──────────────────────────────
// These are only available when BEAPI credentials are configured. The server
// routes check beapiAvailable() before calling them.

function beapiAvailable() {
  return !!(beapi && beapi.isConfigured());
}

async function beapiGetQuote(quoteId) {
  if (!beapi || !beapi.isConfigured()) throw new Error('BEAPI not configured');
  return beapi.getQuote(quoteId);
}

async function beapiCreateInstantReservation(quoteId, opts) {
  if (!beapi || !beapi.isConfigured()) throw new Error('BEAPI not configured');
  return beapi.createInstantReservation(quoteId, opts);
}

async function beapiCreateInquiryReservation(quoteId, opts) {
  if (!beapi || !beapi.isConfigured()) throw new Error('BEAPI not configured');
  return beapi.createInquiryReservation(quoteId, opts);
}

async function beapiUpdateQuoteCoupons(quoteId, coupons) {
  if (!beapi || !beapi.isConfigured()) throw new Error('BEAPI not configured');
  return beapi.updateQuoteCoupons(quoteId, coupons);
}

// ── No background pre-warm ───────────────────────────────────────────────
// This used to proactively fetch listings/prices ~10s after every boot, with
// its own retry chain (5m/15m/30m, up to 3 attempts) on failure. That chain
// runs from a server timer, not a user request — so on a day with several
// deploys, every restart got its own free swing at Guesty's OAuth endpoint,
// and a bad bootstrap token turned each one into a 401 → burn → OAuth retry.
// Worse, the *retry* chain kept swinging on its own schedule for up to 50
// minutes with zero visitors, which is how a short first cooldown escalated
// into Guesty's full ~24h auth penalty with nobody on the site.
//
// Guesty access is now strictly request-driven: the first real request to
// /api/availability/* or /api/guesty/* calls getListings()/getCalendar()
// on demand, which populates the cache and is already protected by the
// isRateLimited()/shouldSkipLiveFetch() circuit breaker above. A cold boot
// simply serves static/cached data until an actual visitor's request earns
// the one live attempt — never a timer.

/**
 * Clear all caches so the next request fetches fresh data from Guesty.
 * Useful when the property manager changes prices or availability in
 * the Guesty dashboard and wants the website to reflect it immediately.
 */
function clearAllCaches() {
  calendarCache.clear();
  listingsCache = null;
  listingsCacheAt = 0;
  lowestPricesCache = null;
  lowestPricesCacheAt = 0;
  paymentProviderCache.clear();
  console.log('All Guesty caches cleared');
}

/**
 * Inject a fresh OAuth token from an external source (e.g. a manual POST).
 * This bypasses the rate-limited OAuth endpoint entirely and resets the
 * circuit breaker so the server immediately resumes live API calls.
 *
 * @param {string} accessToken - A valid Guesty access token
 * @param {number} expiresIn   - Token lifetime in seconds (default 86400)
 */
function injectToken(accessToken, expiresIn = 86400) {
  if (!accessToken || typeof accessToken !== 'string') {
    throw new Error('accessToken is required');
  }
  cachedToken = accessToken;
  tokenExpiry = Date.now() + expiresIn * 1000;
  tokenExpiryAssumed = false; // operator supplied the expiry
  clearRateLimit();
  persistToken();
  scheduleProactiveRefresh();
  console.log(`Token injected externally — valid until ${new Date(tokenExpiry).toISOString()}, rate-limit state cleared`);
}

module.exports = {
  LISTINGS,
  isAllowedListing,
  resolveListingId,
  getListings,
  getStayTimes,
  siteGuestCount,
  getCalendar,
  peekCalendar,
  warmCalendars,
  CALENDAR_CACHE_TTL,
  getLowestPrices,
  getToken,
  guestyFetch,
  createQuote,
  getPaymentProvider,
  normalizePaymentProvider,
  createGuest,
  attachPaymentMethod,
  createReservation,
  updateReservationStatus,
  updateReservation,
  getReservationById,
  getReservations,
  countNights,
  isRateLimited,
  rateLimitRetryAfter,
  tokenStatus,
  shareableToken,
  startupSettled,
  getCachedCalendar,
  clearAllCaches,
  injectToken,
  // BEAPI extensions
  beapiAvailable,
  beapiGetQuote,
  beapiCreateInstantReservation,
  beapiCreateInquiryReservation,
  beapiUpdateQuoteCoupons,
};
