# bookwithregent.com — operator notes

Short-term rental site for Regent. Node + Express, one big `server.js`, static
pages in `public/`, deployed to Render as **maison-rewards**. No build step, no
framework, no TypeScript. 17 properties, booked through Guesty.

Read this file first, then the doc for whatever you are about to touch.

| Doc | When you need it |
|---|---|
| [docs/runbook.md](docs/runbook.md) | Architecture, routes, how to run and deploy |
| [docs/guesty.md](docs/guesty.md) | The OAuth quota, the token handoff, the MCP |
| [docs/adding-a-property.md](docs/adding-a-property.md) | Adding a listing (23 places) |
| [docs/studio-assets.md](docs/studio-assets.md) | The component library at /studio/assets, and adding a piece |
| [docs/policies.md](docs/policies.md) | Standing decisions the owner has made |
| [docs/known-issues.md](docs/known-issues.md) | Traps, past incidents, environment quirks |

## Hard rules

1. **Work on `main`.** Render deploys `main`. Never rebase, amend or
   force-push shared history. Other agents work in this repo concurrently —
   `git fetch` and fast-forward before you start, and never stash or discard
   someone else's uncommitted work.
2. **Deploy only with `./scripts/deploy.sh`.** Pushing does nothing on its own;
   auto-deploy is **off**. The script enforces a clean tree, `main`, a
   fast-forward push, the Guesty mint cap, and then verifies the commit is live.
3. **Guesty OAuth is capped at 5 tokens per 24h, account-wide.** Deploys
   normally spend **zero** (see [docs/guesty.md](docs/guesty.md)). Do not use
   `FORCE_DEPLOY=1` unless you have confirmed the real remaining quota.
4. **Never print or commit secrets.** `.env`, tokens, door codes and wifi
   passwords are not public content. Guesty listings carry `doorCode`,
   `lockCode` and `wifiPassword` fields — none of them belong on the website.
5. **Never start a dev server with `node server.js` from a tool call that holds
   the terminal.** Use the preview/launch tooling (`.claude/launch.json`,
   entry `regent`, port 3456).
6. **Verify in a real browser before claiming something works.** The pages are
   client-rendered; grepping the HTML source proves nothing. See
   [docs/known-issues.md](docs/known-issues.md) for the mistakes this has caused.
7. **The Guesty MCP is read-only.** It can answer any question about Guesty
   state and change none of it. Listing edits are done by a human in the Guesty
   UI — write the exact steps out for the owner instead.

## Orientation

```
server.js                 ~7k lines: all routes, PROPERTY_DATA, GUESTY_MAP, page templating
guesty.js                 Guesty Open API client, token lifecycle, price/calendar caches
guesty-token-handoff.js   Lets a booting container borrow the live one's token
guesty-beapi.js           Booking Engine API (quotes); falls back to local calculation
site-pages.js             Homepage, /availability, terms, privacy, /management, /careers, /reward (shell in one place)
views/                    The words of those pages. terms.html and privacy.html hold legal text only
stay-photos.js            Which photos each home card shows, in order, with captions checked by eye
area-guide.js             "Nearby" places on the homepage
public/assets/            CSS, JS, font and map library for those pages. Links carry a hash, so they cache for a year
public/                   Every other page (glance.html and property.html are the property pages)
scripts/deploy.sh         The only supported way to deploy
scripts/test-*.js         Runnable test suites (no framework, plain node)
db/                       Runtime state only — gitignored, and EPHEMERAL on Render
docs/                     This handbook
```

`package.json` has one script, `start`. There is nothing to build.

## Fast checks

```bash
./scripts/deploy.sh                              # push + deploy + verify
curl -s https://www.bookwithregent.com/api/version
curl -s https://www.bookwithregent.com/api/guesty/token-status
node scripts/test-guesty-token-reuse.js          # 8 scenarios, no network
```
