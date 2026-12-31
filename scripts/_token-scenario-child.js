/**
 * One token scenario, in its own process.
 *
 * guesty.js keeps its token state in module scope and reads db/guesty-token.json
 * at require time, so every scenario needs a fresh process — and the fetch stub
 * has to be installed BEFORE the require, because loading the module can reach
 * for the peer handoff.
 *
 * NOTHING here may touch the network. Guesty hands out 5 OAuth tokens per 24h
 * per client; a test that really called the endpoint would spend production
 * quota. The stub below is the only fetch these tests ever see, and it counts
 * every OAuth attempt so the assertions can be about slots spent.
 *
 * Usage: node scripts/_token-scenario-child.js <scenario>
 * Prints one line of JSON for the parent to assert on.
 */

const scenario = process.argv[2];

let oauthCalls = 0;
let apiCalls = 0;
let api401sRemaining = Number(process.env.SCENARIO_API_401S || 0);
const bearers = []; // which token each data call carried (test values only)
const startedAt = Date.now();

const MINTED_TOKEN = 'minted-token-' + scenario;

global.fetch = async (url, options) => {
  const href = String(url);

  // OAuth: the only call that spends a Guesty slot.
  if (href.includes('/oauth2/token')) {
    oauthCalls += 1;
    if (process.env.SCENARIO_OAUTH_FAILS === '1') {
      return { ok: false, status: 500, headers: { get: () => null }, async text() { return 'nope'; }, async json() { return {}; } };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      async json() { return { access_token: MINTED_TOKEN, expires_in: 86400 }; },
    };
  }

  // The peer handoff read. A miss unless the scenario gives the "live site" a
  // token. PEER_WINDOW_MS models a deploy: the public URL reaches the old
  // container only until this process is listening, then it reaches itself.
  if (href.includes('/api/internal/guesty-handoff')) {
    const peerToken = process.env.SCENARIO_PEER_TOKEN;
    const windowMs = Number(process.env.SCENARIO_PEER_WINDOW_MS || 0);
    if (peerToken && (!windowMs || Date.now() - startedAt < windowMs)) {
      const handoff = require('../guesty-token-handoff.js');
      let status = 200;
      let payload = {};
      const ttl = Number(process.env.SCENARIO_PEER_TTL_MS || 20 * 3600_000);
      handoff.handler(() => ({ token: peerToken, expiry: Date.now() + ttl }))(
        { get: (h) => options.headers[h] },
        { set() {}, status(c) { status = c; return this; }, json(v) { payload = v; } }
      );
      return { ok: status === 200, status, headers: { get: () => null }, async json() { return payload; } };
    }
    return { ok: false, status: 404, headers: { get: () => null }, async text() { return ''; }, async json() { return {}; } };
  }

  // Any data API call.
  apiCalls += 1;
  const bearer = String(options?.headers?.Authorization || '').replace('Bearer ', '');
  bearers.push(bearer);
  if (process.env.SCENARIO_DEAD_TOKEN && bearer === process.env.SCENARIO_DEAD_TOKEN) {
    await new Promise((r) => setTimeout(r, Number(process.env.SCENARIO_DEAD_401_DELAY_MS || 0)));
    return { ok: false, status: 401, headers: { get: () => null }, async text() { return 'unauthorized'; }, async json() { return {}; } };
  }
  if (api401sRemaining > 0) {
    api401sRemaining -= 1;
    return { ok: false, status: 401, headers: { get: () => null }, async text() { return 'unauthorized'; }, async json() { return {}; } };
  }
  return { ok: true, status: 200, headers: { get: () => null }, async json() { return { results: [] }; }, async text() { return '{}'; } };
};

const guesty = require('../guesty.js');

(async () => {
  const out = { scenario, oauthCalls: 0, apiCalls: 0 };
  try {
    if (scenario === 'concurrent') {
      // Two callers racing with no usable token: single-flight must collapse
      // them into ONE OAuth call.
      const [a, b] = await Promise.all([guesty.getToken(), guesty.getToken()]);
      out.sameToken = a === b;
    } else if (scenario === 'late-401') {
      const day = (n) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
      guesty.injectToken('doomed-token', 6 * 3600); // seconds
      const pending = guesty.getCalendar('listing-under-test', day(1), day(3)).catch(() => null);
      await new Promise((r) => setTimeout(r, 20));
      guesty.injectToken('fresh-token', 6 * 3600);
      await pending;
      out.bearers = bearers;
    } else if (scenario === 'data-call') {
      // A data call, either at once (the listen-time photo refresh) or after
      // the deploy has switched traffic over to this process.
      const delay = Number(process.env.SCENARIO_CALL_DELAY_MS || 0);
      if (delay) await new Promise((r) => setTimeout(r, delay));
      const day = (n) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
      await guesty.getCalendar('listing-under-test', day(1), day(3)).catch(() => null);
      out.bearers = bearers;
      out.shared = guesty.shareableToken()?.token || null;
    } else if (scenario !== 'load-only') {
      out.token = Boolean(await guesty.getToken().catch(() => null));
    }
    const status = guesty.tokenStatus();
    out.hasToken = status.hasToken;
    out.tokenPastStatedExpiry = status.tokenPastStatedExpiry;
    out.mintCount = status.mintCount;
    out.oauthCalls = oauthCalls;
    out.apiCalls = apiCalls;
    out.ok = true;
  } catch (err) {
    out.ok = false;
    out.error = err && err.message;
    out.oauthCalls = oauthCalls;
  }
  process.stdout.write(JSON.stringify(out) + '\n');
  process.exit(0);
})();
