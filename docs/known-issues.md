# Known issues, traps and past incidents

Things that have actually gone wrong here. Most cost real debugging time.

## Verification

### Grepping the HTML source proves nothing

The glance and property pages are **client-rendered**. An audit that grepped the
inline script for `name: 'Pets', detail: '...'` matched *both* branches of an
if/else and reported every property as pet-friendly. The result was wrong for
every listing.

**Check the rendered DOM in a browser**, not the served HTML.

### Measuring an element mid-transition

`.calendar-popup` carries `scale(.98)` while closed. Measuring it then reported
a 36px circle as 35.28px and a "mismatch" that did not exist. Likewise, toggling
a card and measuring 700ms later caught the panel mid-animation and produced a
nonsense −136px.

Either wait for the transition to settle **and confirm the element is in the
state you think**, or inject `*{transition:none !important}` before measuring
and remove it after. Several "bugs" here were measurement artifacts.

### The in-app browser pane downscales

The pane renders 1440px wide content into ~800px. A 2px visual artifact is
invisible there. For pixel evidence use headless Chromium at `scale: "device"`,
or magnify the crop. Screenshots of a 2px clip at 0.55 scale show nothing.

### Non-compositing pane artifacts

In the browser pane, screenshots can time out, `scroll-behavior: smooth` may not
advance, `IntersectionObserver` may not fire, CSS transitions can stick
mid-value and lazy images may never load. Distinguish these from real bugs
before "fixing" anything. Removing `loading="lazy"` from an avatar was once the
right call for exactly this reason.

## CSS

- `overflow-x: hidden` creates a scroll container and **breaks
  `position: sticky`** in ancestors. Use `overflow-x: clip`.
- `flex: 1` means `flex-basis: 0`, so the item contributes **nothing** to an
  auto-height flex container's content height. `.map-card-section{flex:1}`
  collapsed a panel to a ~35px sliver on phones; `flex: 0 1 auto; min-height: 0`
  fixed it.
- A `position: fixed` element at a higher `z-index` than a drawer will sit
  **on top of the open drawer** — that is how the admin hamburger ended up
  printed over the drawer's own logo. Hide it with `visibility: hidden` (which
  also leaves the a11y tree and hit-testing), not just `opacity: 0`.
- Band/pill geometry: size a connector to the **circle**, not the cell. A
  40px-tall band behind a 36px circle squares off its edges and reads as a
  semicircle. That was the Available Now date-picker bug.

## Data

- **`beds` means bedrooms.** See [adding-a-property.md](adding-a-property.md).
- Amenity strings and `Home Highlights` arrays **recur across properties**. A
  global find/replace hits the wrong home — scope edits to the property's entry.
- `stunning-lake` is Regent **Lakefront**; `lake-view` is Regent **Waterfront**.
  A host change was once applied to the wrong one.
- New properties show a `—` price for a few minutes: the server-side
  lowest-prices cache has a 10-minute TTL and the endpoint sets
  `Cache-Control: max-age=120`. Both self-heal; don't chase it.
- `/api/guesty/listings` returns **only slugs present in `LISTINGS`**, so it
  cannot be used to discover a Guesty listing you have not registered yet.

## Environment

- **`node` may be aliased to `bun`.** `node --check server.js` then *executes*
  the file and fails on `better-sqlite3`. Use the explicit launcher Node:
  `/Users/rentamac/local/node-v22.14.0-darwin-arm64/bin/node`.
- `better-sqlite3` is native. If `npm install` ran under a different Node you
  get `NODE_MODULE_VERSION 137 … requires 127` on boot. Fix with
  `npm rebuild better-sqlite3` with the right Node first on `PATH`.
- Port 3456 is often already held by a stale server. `autoPort: true` moves the
  preview to 3457+; don't kill a process another agent may be using.
- Playwright's Chrome launch can time out (the Google updater interferes). The
  in-app browser pane is the fallback, and vice versa.
- A privacy hook blocks Bash commands that read `server.js` inline (it contains
  an email address). Reading it via the Read tool or from a **written script
  file** works; inline `grep`/`sed` on it does not.

## Incidents

### Regent Crown — pets contradiction

Structured `petsAllowed: true` and the “Pets allowed” amenity, but the free-text
house rules still read “🐾 No pets, please.” Airbnb shows that text verbatim, so
the listing contradicted its own booking flow. **Flag and fix all three
surfaces** — flag, amenity, free text.

### Stale briefs

Task briefs have twice described a state that no longer existed: a page
"redesigned 20 minutes ago", and pricing located in the wrong file. Both would
have produced confidently wrong work.

**Investigate before building.** State the discrepancy and proceed on what you
verified. The `/regent-ai` vs `/regent-inbox` crossover in
[runbook.md](runbook.md) is the single most common version of this.

### The deploy cap counted the wrong thing

`scripts/deploy.sh` originally capped **deploys**, on the premise that every deploy
minted a token. After `guesty-token-handoff.js` that was false: it refused safe
deploys while saying nothing about the quota that actually mattered. It now
counts **mints**. If you find yourself about to use `FORCE_DEPLOY=1`, check
`/api/guesty/token-status` first — the real answer is usually that nothing has
been spent at all.

### Guesty MCP authenticate spends a slot

When the MCP's cached bearer token expires, `authenticate` performs a
client-credentials exchange against the same 5/24h pool. One property lookup
cost a slot this way. Check whether reads still work before calling it.
