# Guesty — the OAuth quota and how the token survives

Guesty is the PMS behind every listing: availability, pricing, quotes and
bookings. Almost everything about this integration is shaped by one constraint.

## The constraint

**Guesty issues 5 OAuth access tokens per 24 hours, per client, account-wide**,
resetting at **00:00 UTC** — not on a rolling timer. That pool is shared by
production, every deploy, every local dev server and the Guesty MCP. A token
itself is valid for ~24h.

The client is `GUESTY_CLIENT_ID` / `GUESTY_CLIENT_SECRET` in `.env` and in
Render's environment. The account is *Regent Capital Ventures*.

Data-API limits are separate and generous: 15 req/s, 120/min, 5,000/h.

## Why a deploy used to cost a slot, and no longer does

Render's filesystem is ephemeral and `render.yaml` declares **no disk**, so
`db/guesty-token.json` is wiped on every deploy. Historically every new
container therefore minted a token, and the deploy script capped deploys to stop
the quota being drained.

`guesty-token-handoff.js` removed that cost. Render keeps the **old container
serving traffic until the new one is healthy**, so the booting container simply
asks the live site for the token it already holds:

- server: `GET /api/internal/guesty-handoff`, mounted in `server.js`
- client: `fetchFromPeer()`, called by `guesty.js` before it would call OAuth

The request carries an HMAC of a timestamp; the response is the token
**AES-256-GCM encrypted** under a key derived from `GUESTY_CLIENT_SECRET`. Both
ends already hold that secret, so this exports nothing a holder could not
already obtain — it only avoids spending a daily slot. Unauthenticated, stale,
replayed and over-rate requests all get a bare `404`. It is consulted *only*
when the process has no usable token, is bounded by a 1.5s timeout, never
throws, and backs off for a minute after a real failure.

**Net effect: a normal deploy mints zero tokens.** Verified repeatedly —
`scripts/deploy.sh` prints *"no OAuth slot spent"* and logs `mint=0`.

### Do NOT add a Render persistent disk

It looks like the obvious fix for ephemeral storage. It would make things
worse: attaching a disk to a Render web service **pins it to a single instance
and disables zero-downtime deploys**, which destroys the container overlap the
handoff depends on. You would trade a solved problem for an unsolved one. This
was explicitly considered and rejected.

The only case the handoff does not cover is **no live peer at all** — a full
outage, or a token that has already expired when the new container boots. That
costs one mint, which is normal and within quota.

## Token lifecycle in `guesty.js`

In priority order, a booting process tries:

1. **Env bootstrap** — `GUESTY_ACCESS_TOKEN` plus an expiry under any of
   `GUESTY_ACCESS_TOKEN_EXPIRY` / `_EXPIRES_AT` / `GUESTY_TOKEN_*`. Wins
   outright, even past its stated expiry — but one with no expiry, or an expired
   one, is *unproven*: the peer handoff still runs at startup and a dated token
   from the live site replaces it. `server.js` does not listen until that
   handoff has answered, so during a deploy it can only reach the old container.
2. **Disk cache** — `db/guesty-token.json` (gitignored; also restores the
   burned-token hashes and any in-flight rate-limit cooldown).
3. **Peer handoff** — the live site's token.
4. **Mint** — only if all of the above fail.

Rules worth knowing before you touch any of it:

- **Only a 401/403 from Guesty retires a token.** A stated expiry passing does
  not; Guesty routinely honours tokens past the `expires_in` it quoted, and the
  alternative is an OAuth call we know is rate-limited. Expired-by-our-clock
  tokens are kept as a last-resort candidate.
- A token on an **assumed** expiry is used until Guesty 401s it and never
  justifies a mint.
- Refreshes are **single-flighted** through an `inflight` promise, so concurrent
  requests collapse into one mint.
- Burned tokens are tracked by SHA-256 hash and persisted, so a dead env
  bootstrap is not re-adopted after a restart.
- Rate-limit backoff honours `Retry-After` in full and is persisted, so a cold
  start during a 429 window does not immediately fire again.
- There is a proactive daily refresh scheduled off the request path; startup
  deliberately does **not** refresh, because overlapping container restarts used
  to keep Guesty rate-limited indefinitely.

## How open dates stay quick and correct

One 186 day calendar per home is kept in memory (`calendarCache` in `guesty.js`)
and every page reads from it.

| Age of a calendar | What happens |
|---|---|
| under 10 minutes | served |
| 10 to 20 minutes | served, and a newer copy is fetched behind it |
| over 20 minutes | the request waits for Guesty |

- All calendar calls go through `calendarSlot`: 10 in flight at most, one new start
  every 80 ms. Do not add pauses around it in the routes.
- Nothing runs on a timer. A page view is what starts a refresh.
- The homepage and Available now carry tonight and tomorrow inside the page
  (`peekNow` in `server.js`). If that copy is over 20 minutes old the page says it is
  checking for changes and asks again at once. It never uses a copy from an
  earlier day or from more than 6 hours ago.
- Booking never relies on any of this. Book opens Guesty's own live calendar, and
  reservations are created with `ignoreCalendar: false`.

`node scripts/test-availability-speed.js` covers all of it.

## Observability

```bash
curl -s https://www.bookwithregent.com/api/guesty/token-status
```

Returns, among others: `hasToken`, `tokenExpiry`, `tokenExpiryAssumed`,
`tokenPastStatedExpiry`, `bootstrapEnvSet`, `bootstrapBurned`, `burnedCount`,
`hasOAuthCredentials`, `rateLimited`, `rateLimitScope`, `retryAfter`,
**`mintCount`**, `lastMintAt`, and `handoff: {configured, paused, lastFetch,
served}`.

- `mintCount` — tokens this container has minted. `scripts/deploy.sh` reads it.
- `handoff.lastFetch` — `hit` means it borrowed the peer's token (spent
  nothing); `miss` means the peer had nothing; `error` means the peer failed.
- **No token value ever crosses this endpoint.** Keep it that way.

`.deploy-log` is the running tally of slots spent per UTC day.

## Tests

```bash
node scripts/test-guesty-token-reuse.js
```

8 scenarios, each in its own process with a stubbed `global.fetch` — **nothing
reaches the network**. They assert in units of *slots spent*, not "did it return
a token", because a scenario can work perfectly and still be a bug if it spent a
slot it did not need:

valid cached token reused · near-expiry token still served · expired token held
pending a 401 · missing storage mints exactly once · corrupt token file degrades
to a cold start · a 401 burns and refreshes exactly once · concurrent callers
collapse into one mint · unwritable storage falls back to memory.

Run this before touching anything in `guesty.js`'s token path.

## The Guesty MCP is read-only

The MCP server exposes **only `Get`/`List` tools** plus `authenticate` /
`set_token`. There is no update, create, patch or delete operation anywhere — no
house-rules write, no amenities write, no listing PUT. Its own instructions also
forbid reaching the API by curl or raw HTTP.

So: use it freely for research — does a listing exist, what are its amenities,
address, coordinates, rates, house rules. **Any change to a Guesty listing has
to be made by a human in the Guesty UI.** Write the exact field-by-field steps
out for the owner instead of attempting it.

One caution: if the MCP's own bearer token has expired, calling `authenticate`
performs a client-credentials exchange and **spends one of the 5 daily slots**.
Check whether a cached token still works before calling it.

## Booking Engine API

`guesty-beapi.js` handles quotes. Without BEAPI credentials it logs
*"no credentials — using Open API with local quote calculation"* and falls back,
which is the normal local-dev state.
