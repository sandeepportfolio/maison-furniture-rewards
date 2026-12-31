# Runbook — architecture, running, deploying

## The service

| | |
|---|---|
| Render service | **maison-rewards** (`render.yaml`, type `web`, runtime `node`) |
| Build / start | `npm install` / `node server.js` |
| Port | `3456` (`PORT` env var) |
| Live site | https://www.bookwithregent.com (apex 301s to `www`) |
| Deploys from | `main` — **auto-deploy is OFF**, see below |
| Persistent disk | **none** — the filesystem is wiped every deploy |

`render.yaml` also declares `TRIP_JWT_SECRET` with `generateValue: true`. Render
generates it once and keeps it stable, which is what makes `/trip` magic links
survive restarts. If the service was created outside the blueprint, that var has
to exist in the dashboard or every trip link breaks.

## Stack

Node + Express. One `server.js` (~7,150 lines) holds every route, the property
dataset and the page templating. `public/` holds the pages; they are plain HTML
with inline `<style>` and `<script>`. There is **no build step, no bundler, no
framework and no TypeScript** — what is in `public/` is what ships.

Dependencies are only `express`, `better-sqlite3`, `jsonwebtoken`, `multer`.

## Routes

`app.use(express.static('public'))` serves `public/` at the root, so
`/images/...` and any `*.html` resolve directly. On top of that, 21 page routes
and 69 `/api/*` routes.

### The two Regent AI pages — read this before editing either

These are the single easiest thing to get wrong in this repo:

| URL | File |
|---|---|
| `/regent-inbox`, `/regent-inbox/` | **`public/regent-ai.html`** |
| `/regent-ai`, `/regent-ai/` | **`public/regent-ai-playground.html`** |
| `/regent-inbox/privacy` | `public/regent-inbox-privacy.html` |

The filename and the URL are crossed over. `regent-ai.html` is the **product
marketing page** (dark theme, gold accent, Manrope/JetBrains Mono) and contains
the Base/Premium pricing at `#pricing`. `regent-ai-playground.html` is the
**light, scroll-driven explainer** at `/regent-ai`. A brief that says "the
pricing on /regent-ai" means `regent-ai.html` at `/regent-inbox#pricing`.

### Other page routes

| URL | File |
|---|---|
| `/` | `site-pages.js` + `views/home.html`, built from `PROPERTY_DATA` |
| `/glance/:slug` | `public/glance.html`, templated per property |
| `/property/:slug` | `public/property.html`, templated per property |
| `/properties/:id` | redirect helper |
| `/availability` | `site-pages.js` + `views/availability.html` ("Available now") |
| `/admin` | `public/admin.html` (session-cookie login) |
| `/trip`, `/trip/:code`, `/trip/t/:token` | `public/trip.html` guest portal |
| `/studio`, `/studio/book`, `/studio/privacy`, `/studio/assets` | Moved to https://regentstudio.dev, see `studio-moved.js`. The booking engine (`/api/studio/*`) and the email pictures (`/studio/emails/*`) stay. The library's source is still `studio-assets/` ([docs/studio-assets.md](studio-assets.md)) |
| `/management`, `/careers`, `/reward`, `/maintenance` | their matching files |
| `/privacy-policy` (`/privacy` 301s to it) | `views/privacy.html`, in the shell from `site-pages.js` |
| `/terms-of-service` (`/terms` 301s to it) | `views/terms.html`, in the shell from `site-pages.js` |
| `/robots.txt`, `/sitemap.xml`, `/health`, `/api/version` | generated in `server.js` |

The sitemap is generated from `Object.keys(PROPERTY_DATA)`, so a property added
to that object appears in it automatically — no separate sitemap edit.

## Running locally

Use the preview/launch tooling, not a raw `node server.js` that holds a tool
call open. `.claude/launch.json` defines entry **`regent`** on port 3456 with
`autoPort: true`, so it moves to 3457+ if something already holds 3456.

Local notes:

- `npm install` must run under the **same Node** the launcher uses
  (`v22.14.0`). `better-sqlite3` is a native module; if it was built by a
  different Node you get `NODE_MODULE_VERSION` on boot. Fix:
  `npm rebuild better-sqlite3` with that Node first on `PATH`.
- Locally there is usually **no valid Guesty token**, so prices show `—` and
  `/api/availability/check` returns `degraded: true`. That is expected and not
  a bug. Static fallbacks come from `basePrice` in `guesty.js`'s `LISTINGS`.

## Deploying

**Pushing to `main` does not deploy anything.** Auto-deploy is disabled on the
service; a deploy is triggered by POSTing the Render deploy hook.

```bash
./scripts/deploy.sh
```

`scripts/deploy.sh` (132 lines, read it — it documents itself) does, in order:

1. Reads `RENDER_DEPLOY_HOOK_URL` from `.env` (Render dashboard → maison-rewards
   → Settings → Deploy Hook). It greps the line rather than sourcing `.env`.
2. Refuses if the working tree is dirty.
3. Checks the **Guesty mint cap** (see below) and refuses if it is spent.
4. Refuses if you are not on `main`.
5. `git fetch origin main`; pushes only if local `main` is strictly ahead
   (fast-forward). If `origin/main` has diverged it refuses rather than forcing.
6. POSTs the deploy hook.
7. Polls `https://www.bookwithregent.com/api/version` every 15s for up to 600s
   until `"commit"` matches the pushed SHA. `/api/version` works because Render
   sets `RENDER_GIT_COMMIT` on every deploy and `server.js` exposes it.
8. Reads `mintCount` from the new container's `/api/guesty/token-status` and
   appends `<date> <time> <sha> mint=<n>` to `.deploy-log`.

On success it prints either *"no OAuth slot spent (token adopted from the live
site)"* or how many it minted.

### The mint cap

`MAX_MINTS_PER_UTC_DAY=4`, out of Guesty's 5, leaving one for an unplanned
restart. The cap counts **tokens actually minted**, not deploys — a deploy that
borrows the live container's token logs `mint=0` and costs nothing. Legacy log
lines with no `mint=` field count as 1 each.

`FORCE_DEPLOY=1 ./scripts/deploy.sh` overrides the cap. Only use it when you
have checked the true remaining quota — see [guesty.md](guesty.md). If the
deploy times out, the script logs `mint=1 (unverified)` rather than losing a
slot from the tally.

### Verifying a deploy

```bash
curl -s https://www.bookwithregent.com/api/version
# {"commit":"<sha>","branch":"main","deployedAt":null}
```

`deployedAt` is `null` in normal operation; don't read anything into it. Then
check the thing you actually changed in a browser, not just the commit hash.

## Admin

`/admin` uses a session cookie; `POST /api/admin/login` with username/password
from `ADMIN_USER` / `ADMIN_PASS` (defaults exist in code for local use).
`GET /api/admin/auth-check` tells the page which view to show. 29 `/api/admin/*`
routes sit behind `requireAuth`.
