# The admin portal and the content layer

The owner's request, verbatim: "Create an admin site as well, where users can update the site. The username should be admin,
password should be [given separately]. Every single part of the website should be edited, including all details and events.
Ensure a gorgeous admin portal experience."

The site is static (GitHub Pages; also previewed as a Claude artifact). There is no server. This document is the contract
between the three parts that are built in parallel: the **content runtime** on the public page, the **admin logic**
(auth, storage, publishing, structured model) and the **admin interface**.

## 1. Principles

1. The HTML in `src/sections/*.html` stays the source of truth for the DEFAULT content, so the page still works with no
   script and nothing here slows the first load. Edits are a small overlay, `content.json`, applied at runtime.
2. The public runtime is dumb and safe: it replaces text nodes with text (`textContent`/`nodeValue`, never HTML), sets a
   small allow-list of attributes after validating them, hides or re-orders registered blocks, and hands a few settings to
   the page. All intelligence (forms, structured event editing, deriving twelve strings from one date) lives in the admin.
3. Section markup is still being polished by other people. Nothing here may depend on hand-added attributes in section
   partials. Keys are derived from the default content at runtime.
4. Everything visible must be editable: every text node in `<body>` (HTML and inline SVG `<text>`), link targets, the
   document title and description, the 3D lettering, the countdown target. Plus structured editors for the things a family
   actually changes: names, dates, each event's time, venue, address, map link and dress code, the wedding rituals,
   travel notes, questions (add, remove, reorder), closing words.

## 2. `content.json` (site root, same origin)

```json
{
  "v": 1,
  "rev": 0,
  "updatedAt": null,
  "text": { "<key>": "replacement text" },
  "attr": { "<key>": { "href": "https://…", "datetime": "2027-02-12" } },
  "hide": { "<blockKey>": true },
  "lists": { "<listId>": { "order": ["<itemId>", "…"], "removed": ["<itemId>"], "added": [{ "id": "n1", "cloneOf": "<itemId>" }] } },
  "world": { "labels": { "FRI 12 FEB": "THU 11 FEB", "12": "11" } },
  "settings": { "countdown": "2027-02-14T00:00:00+05:30", "title": "…", "description": "…" }
}
```

An empty object `{}` means "all defaults" and must cost nothing. Unknown fields are ignored. Unknown keys are ignored
(the default text changed in the source since the edit was made: the admin lists these as "orphaned edits").

### Keys

- **Text key**: `<scope>/t:<hash>[.<n>]`. `scope` is the id of the nearest ancestor `<section>` / `<header>` / `<footer>` /
  `<nav>` / `[role=dialog]` with an id, else `page`. `hash` is a short stable hash (FNV-1a, base36) of the node's default
  text with whitespace collapsed. `.n` (1, 2, …) disambiguates repeats of the same text inside one scope, in document order.
  Whitespace-only nodes, `<script>`, `<style>`, `<noscript>` and anything inside `[data-content-skip]` are not units.
- **Element key** (for `attr` and `hide`): `<scope>/e:<tag>:<hash of the default value of its primary attribute or text>[.<n>]`.
- Text inside list items that were added by the admin: `<listId>/<itemId>/t:<hash>[.<n>]`.
- **Attribute allow-list**: `href` (only `https:`, `http:`, `mailto:`, `tel:`, `#…`, or a relative path; anything else is
  dropped), `datetime`, `aria-label`, `title`, `alt`, `data-roll`, `data-num`, `content` (on `<meta name=description>` only).
  Never event handlers, `style`, `src`, `srcset`, `class`, `id`.

Keys are computed once, on the pristine DOM, before any other module touches it.

## 3. The public runtime: `js/content/`

- `js/content/boot.js` is the only file the public page loads eagerly. It must be tiny and must not block rendering.
  1. Compute nothing unless there is content: if the cache and the fetched file are both empty, do no DOM walk at all.
  2. Apply the cached copy (`localStorage["st-content"]`) synchronously, so repeat visitors never see defaults flash.
  3. Fetch `content.json` (relative URL, `cache: "no-cache"`); when it arrives and `rev` differs from what was applied,
     apply it and refresh the cache.
  4. Expose `window.__content = { ready: Promise, data, rev, apply(content), keyOf(node), … }`. `ready` resolves when the
     fetched copy has been applied or the fetch failed (never rejects; cap 1.5 s). The page's `main.js` will await
     `window.__content.ready` (capped) before it initialises sections, because several sections split text into spans.
     Content that arrives after the sections have started is not written over split text: `restart()` (called by `main.js`
     before the curtain opens) loads the page once more with it, and after the curtain a small "Refresh" pill offers it.
  5. `world.labels` is exposed as `window.__content.label(str)` → the replacement or `str`; the 3D toolkit's `text3d` and
     `textFlat` call it (hook). Only `A–Z 0–9 & space` survive (the 3D glyph set); anything else falls back to the default.
  6. `settings.countdown` is exposed for the countdown; `settings.title` / `description` update `<title>` and the meta tags.
- `js/content/edit.js` is loaded only when the page is opened with `?edit=1` (the admin's preview frame). Edit mode forces
  reduced motion and skips the opener so the DOM is stable, reads the DRAFT (`localStorage["st-draft"]`) instead of the
  published content, and exposes the editing API on `window.__content`:
  - `schema()` → `{ sections: [{ id, title }], units: [{ key, kind: "text"|"attr"|"label3d", scope, section, label, context: { tag, role, cls }, def, value, attr? }], lists: [{ id, title, items: [{ id, title }] }] }`
    in document order. `label` is a human name guessed from context ("Heading", "Paragraph", "Button", "Date pill", …).
  - `set(key, value)`, `setAttr(key, name, value)`, `setHidden(key, bool)`, `setList(id, state)`, `setLabel(def, value)`,
    `load(content)` (replace everything), `get()` (the current overlay object).
  - `show(sectionId)` shows a whole section with nothing selected. Pieces of one sentence share `block` in the schema.
  - `focus(key)` scrolls the unit into view and flashes an outline. `find(selector, text?)` → keys of text units inside
    matching elements (used by the structured model to locate "the date pill of the Sangeet section").
  - Inline editing: clicking a text in the preview selects it (`onSelect(cb)`), double-click or Enter makes it editable in
    place (plain text only), committing calls `onInlineEdit(cb)` with `{ key, value }`.
  - If a live patch cannot be applied in place (the node was replaced by a script), `set` returns `false` and the admin
    reloads the frame.
- The admin and the preview frame are same-origin; the admin calls `iframe.contentWindow.__content` directly.

## 4. The admin application: `admin/`

`admin/index.html` + `admin/admin.css` + `admin/js/…` (plain ES modules, no dependencies, no build step needed).
`admin/js/app.js` exports `mount(rootElement, { siteUrl })`; `admin/index.html` calls it with `siteUrl: "../"`.
The public page also opens the admin when its URL ends in `#admin` (boot.js lazy-loads `admin/js/app.js` and mounts it
full-screen with `siteUrl: "./"`), because some hosts only serve one HTML entry point.

### Logic modules (no DOM): `admin/js/lib/`

- `auth.js` — `verify(user, password)` → `{ ok, key }` using PBKDF2-SHA256 (WebCrypto) against `admin/auth.json`
  (`{ user, salt, iterations, hash }`). The plain password must never be written into any file of the project: generate
  `auth.json` with a script that takes the password as an argument. `changePassword(old, new)` → new `auth.json` body.
  A second derived key (different salt) encrypts the vault. It only prepares the change: `commitPassword()` puts it in
  force on this device, after the new file was written to the repository.
- `store.js` — the draft (autosaved to `localStorage["st-draft"]`), undo/redo stack, dirty tracking against the published
  copy, export to / import from a `.json` file, a local history of the last 20 published snapshots, per-field reset.
- `github.js` — publishing. `detect(location)` → `{ owner, repo }` when served from `<owner>.github.io/<repo>/`, else from
  `admin/config.json` (`{ owner, repo, branch: "gh-pages", path: "content.json" }`). `connect(token)` validates the token
  against the repository. `publish(content)` → GET the file's sha, PUT the new file (GitHub Contents API, base64, UTF-8
  safe), handle 401/403/404/409/422 with messages a non-technical person understands. `waitUntilLive(rev)` polls the public
  `content.json` until it shows the new `rev` (GitHub Pages takes about a minute).
- `vault.js` — the publishing token is encrypted with AES-GCM under the password-derived key and stored in
  `localStorage["st-vault"]`. Optionally (a clearly explained switch, OFF until someone chooses it: the locked key is then a
  public file that can be attacked offline, and a short password would not hold) the encrypted vault is also committed to
  the repository as `admin/vault.json`, so anyone who signs in with the admin password on another phone can publish
  without pasting a token. The interface must say plainly what that means: whoever knows the password can edit this site.
- `model.js` — the structured model. It maps friendly fields to concrete patches by locating nodes in the preview document
  (`__content.find`). At least: couple (both names, family names, Telugu names and honorifics), city, the four events
  (name, date, start and end time, venue, address, map link, dress-code line and colours text, description, show/hide),
  the four wedding rituals (Telugu name, transliteration, description), countdown target, document title and description,
  share text. Changing an event's DATE must update every place that shows it: the date pill, the day number tiles, the
  navigation and menu labels, the at-a-glance card, the invitation's four-day picker, the "Add to calendar" link
  (Google Calendar URL: dates, times, location, details), `datetime` attributes, the 3D numeral and the 3D ground lettering
  (`world.labels`), and the date range lines ("12 to 15 February 2027"). Changing a venue/time must update the
  "Where and when" card of that event, the at-a-glance card and the calendar link. A self-check
  (`model.check(schema)`) reports any mapping whose target can no longer be found.

### One definition of "a change"

`admin/js/ui/summary.js` turns the difference between two overlays into rows a person would recognise: one row per
detail, sentence, link or question, however many places it is written to. The save chip, the Publish button, the badges,
the confirmation and the history all use its count. `model.explain()` says which entries a detail wrote.

### Interface: `admin/js/ui/`, `admin/admin.css`

Signed-out: a sign-in card. Signed-in: a three-part workspace.

- **Top bar**: site name, a save-state chip ("Saved on this device" / "Unpublished changes" / "Live"), undo, redo, preview
  size (phone / desktop), "View site", and the primary **Publish** button.
- **Left**: navigation. First the structured areas ("The couple", "Dates and city", one per event, "Wedding rituals",
  "Questions", "Settings"), then "Every text on the page" grouped by section with change counts, then "Publishing".
- **Middle**: the editor for the selected area: labelled fields, the default shown as placeholder/hint, a per-field
  "reset", a marker on changed fields, a search box that filters across every text on the page.
- **Right**: the live preview (`<iframe src="{siteUrl}?edit=1">`), updated on every keystroke; clicking something in the
  preview selects its field and vice versa.
- **Publishing panel**: connection status; a three-step "Connect GitHub" guide with the exact link to create a
  fine-grained token limited to this one repository with "Contents: Read and write"; publish progress; "Live in about a
  minute" confirmation; download / upload a backup; history; change password.
- **Phone layout** (most family members will use a phone): one column, bottom tab bar (Edit / Preview / Publish), large
  touch targets, the preview as a full-screen tab.
- Empty, loading, error and conflict states are designed, not default browser alerts.

### Look

It belongs to the same family as the site: `css/tokens.css` palette (indigo, pink, turmeric, teal, lilac, cream),
Bricolage Grotesque for headings, Figtree for interface text, Anek Telugu where Telugu appears, pills, chunky rounded cards
with hard offset shadows, springy but brief motion. The workspace itself is calm and highly legible (cream paper ground,
indigo ink, colour used for state and for the section identity), with the brand's playfulness in the chrome, the sign-in
screen (a small CSS isometric tile is welcome) and the moments of success. WCAG AA contrast, visible focus, full keyboard
operation, `prefers-reduced-motion` respected. No emoji.

## 5. Hooks into existing files

The admin build happens in an isolated copy of the site. Existing files will be changed again by other people before
this is merged, so keep changes to existing files to the minimum and record each one exactly (file, where, the lines) in
`docs/ADMIN-HOOKS.md`. Expected hooks:

1. `src/sections/opener.html`: `<script type="module" src="js/content/boot.js"></script>` as the first line (so it runs
   before `js/main.js`).
2. `js/main.js`: `if (window.__content) await Promise.race([window.__content.ready, wait(1200)]);` before sections are
   initialised; in edit mode force reduced motion, skip the opener and set `window.__ready` as usual.
3. `js/world/toolkit.js` (`text3d`, `textFlat`) and `js/world/world.js` (`LEGS` ground labels): pass strings through
   `window.__content?.label(str) ?? str`.
4. The countdown (`js/ui/invitation.js`): read `window.__content?.data?.settings?.countdown` when present.
5. `tools/build.mjs`: copy `admin/`, `js/content/` and `content.json` into both build outputs. A deploy must never
   overwrite a published `content.json` or `admin/vault.json` on the hosting branch.
6. A discreet "Admin" link in the footer (`#admin`).

## 6. Tests

`tools/admin-test.cjs <baseUrl>` (Playwright) must be re-runnable against any copy of the site and exit non-zero on
failure: sign-in (wrong and right password), every section's texts appear in the editor, editing a text updates the
preview and survives a reload as a draft, the public page shows defaults until publish, publish against a mocked GitHub
API (`page.route`), the public page then shows the published content (first visit and cached visit), a date change
propagates to every mapped place including the calendar link and 3D labels, list add/remove/reorder for questions,
reset, export/import, orphaned keys, hostile content (`<img onerror>`, `javascript:` links) stays inert, phone layout.
`node admin/js/lib/*.test.mjs` style unit tests for the logic modules (hashing, crypto, GitHub client with a fake fetch).
