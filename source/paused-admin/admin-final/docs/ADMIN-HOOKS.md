# Hooks into existing files (docs/ADMIN.md section 5)

Every change the admin work made to a file that existed before it, exactly as made, so it can be re-applied by hand
after other people have changed the same files. **To merge, use the "Re-apply list" at the end of this file**: it is
complete, current and machine-checked. The sections before it explain why each change exists. The order of work and the
checks are in `docs/ADMIN-MERGE.md`.

## Content runtime (js/content/*, content.json)

New files, nothing to merge: `js/content/boot.js`, `js/content/edit.js`, `js/content/keys.js`, `js/content/attach.js`,
`js/content/keys.test.mjs`, `content.json` (`{"v":1,"rev":0}`).

### 1. `src/sections/opener.html`: load the runtime before `js/main.js`

Added as the very first line of the file (above the opening comment):

```html
<script type="module" src="js/content/boot.js"></script>
```

It must stay the first module script of the assembled page (module scripts run in document order; boot.js has to run
before main.js). See hook 6 for what that means for the import map of the artifact build.

### 2. `js/main.js`: edit mode, and waiting for the content

(a) Directly under `const params = new URLSearchParams(location.search);` and above `const quality = detectQuality(params);`, added:

```js
if (window.__content?.edit) { params.set('reduce', '1'); params.set('skipintro', '1'); }   // the admin's preview frame (docs/ADMIN.md): still, and no opener
```

The integration added a second line under it (hook 2a):

```js
else if (location.hash === '#admin') { params.set('nowebgl', '1'); params.set('skipintro', '1'); }   // the admin opens over this page and shows it again in its preview: no second 3D world underneath
```

(`?edit=1` then behaves like `?reduce&skipintro`: reduced motion, no opener, `window.__ready` set as for `?skipintro`.)

(b) In `boot()`, under `// ---------- sections ----------`, between `await fontsReady;` and
`await Promise.all(SECTION_MODULES.map(async (name) => {`, added:

```js
  // content overlay (docs/ADMIN.md): published edits are in place before any section reads or splits its text
  if (window.__content) { await Promise.race([window.__content.ready, wait(1200)]); window.__content.sealed = true; }
```

Keep `window.__content.sealed = true`: it tells the runtime that the sections have started, after which content that
arrives late is kept for the next visit instead of being written over split text. (Without it the runtime falls back
to "1.15 s after main.js began to wait", which it learns from the `Promise.race` call. Keep the `Promise.race` form.)

(c) Directly above `app.started = true;` (the line before the curtain opens), added:

```js
  if (window.__content?.restart?.()) return;   // published edits arrived too late for the sections: start over with them, once, still behind the curtain
```

On a slow connection the edits can arrive after the sections have started but before the guest sees anything. They are
on the device by then, so the page loads again with them. `restart()` does this once per published copy and never when
storage is off. When they arrive after the curtain has opened, the runtime offers them in a small "Details were
updated. Refresh" pill and needs no hook for that.

### 2d. `src/index.html`: ask for the content early

Under the `format-detection` meta tag, before the first stylesheet, added:

```html
<script>window.__contentPull = fetch('content.json', { cache: 'no-cache' }).catch(function () {});   // the published edits (docs/ADMIN.md), asked for before the styles and scripts</script>
```

It is the same single request `boot.js` would make, only earlier (inline scripts below a stylesheet wait for it).
A `<link rel="preload">` is not used on purpose: it would accept a copy GitHub Pages has let the browser keep for ten
minutes. Without this line `boot.js` makes the request itself.

### 3. `js/world/toolkit.js`: 3D lettering

First statement of `text3d(str, opts = {})`, added:

```js
  str = window.__content?.label(str, true) ?? str;   // admin override (docs/ADMIN.md); same number of glyphs
```

First statement of `textFlat(str, opts = {})`, added:

```js
  str = window.__content?.label(str) ?? str;   // admin override (docs/ADMIN.md)
```

`js/world/world.js` is NOT changed: its `LEGS` ground labels are drawn with `tk.textFlat(label, …)`, so they already pass
through the line above. Do not add a second `label()` call there: the lookup is by default text, and when a date moves
by one day the replacement of one label is the default of the next ("FRI 12 FEB" → "SAT 13 FEB" → "SUN 14 FEB"), so a
string looked up twice would skip a day.

The islands (added by the integration, hooks 5a to 5d): some of them draw letters without `text3d`, so they ask
`label()` themselves. `js/world/islands/sangeet.js`: the marquee bulbs and the finial follow the numeral on show.
`js/world/islands/reception.js`: the initials on the board. `js/world/islands/finale.js`: only in the newer version,
which draws its monogram with a function of its own. If an island gains lettering drawn from `GLYPHS` directly, wrap its
string the same way: `window.__content?.label('…', true) ?? '…'`, once per string.

### 4. `js/ui/invitation.js`: the countdown target

In `initCountdown`, the two lines

```js
  const target = Date.parse(el.dataset.target);
  const end = Date.parse(el.dataset.end);
```

became

```js
  const moved = Date.parse(window.__content?.data?.settings?.countdown);   // admin override (docs/ADMIN.md)
  const target = Number.isFinite(moved) ? moved : Date.parse(el.dataset.target);
  const end = Number.isFinite(moved) ? moved + 2 * 86400000 : Date.parse(el.dataset.end);
```

(The default `data-end` is two days after `data-target`; a moved target keeps that distance.)

### 5. `tools/build.mjs`: ship the admin and the content, never overwrite what is published

(a) New functions `ownedFiles(out, target)` and `copyAdmin(out, target)`, added above `async function buildPages(out) {`.
`copyAdmin` copies `admin/` (without `*.md` and `*.mjs`, which are all tests there). `ownedFiles` decides about the three
files that belong to the live site, `content.json`, `admin/vault.json` and `admin/auth.json`: the `pages` output leaves
them out and says so; the `artifact` output carries the published copies when `SITE_URL` is set, else the ones in this
folder. `CONTENT=default` ships this folder's copies on purpose, `CONTENT=published` the published ones. A published file
that cannot be read or is not valid JSON stops the build. See the function's comment.

(b) In `buildPages`: the copy line gained `|| s.endsWith('.test.mjs')` in its filter, and `await copyAdmin(out, 'pages');` was
added after it:

```js
  for (const dir of ['css', 'js', 'vendor', 'fonts', 'assets']) await copyTree(dir, join(out, dir), (s) => s.endsWith('.md') || s.endsWith('.test.mjs'));
  await copyAdmin(out, 'pages');
```

(c) In `buildArtifact`: the same two changes on its copy line, and the import map is now inserted before the FIRST
module script of the page instead of before `js/main.js`. The line

```js
    .replace('<script type="module" src="js/main.js"></script>', `<script type="importmap">${JSON.stringify(importmap)}</script>\n<script type="module" src="js/main.js"></script>`);
```

became

```js
    .replace(/<script type="module" src="[^"]*"><\/script>/, (first) => `<script type="importmap">${JSON.stringify(importmap)}</script>\n${first}`);   // before the FIRST module script (js/content/boot.js): an import map after one is ignored by many browsers
```

Reason: `js/content/boot.js` (hook 1) is now the first module script, and an import map that comes after a module
script has started loading is ignored by browsers without multiple-import-map support, which would break the
three / gsap / lenis imports of the artifact build.

Deploying: a deploy must not replace a published `content.json`, `admin/vault.json` or `admin/auth.json` on the hosting
branch. The `pages` build leaves them out, and the new `tools/deploy-pages.mjs` takes them from the branch itself at the
moment of the push (it needs no hook). An edit published in between makes the push fail instead of getting lost.

### Not done by this part

Hook 6 of docs/ADMIN.md (a discreet "Admin" link, `href="#admin"`, in the footer of `src/sections/finale.html`) was not
part of this work; it is recorded by the admin interface part below. The runtime side: any link to `#admin` on the
page, or opening `<site>/#admin`, mounts `admin/js/app.js` full-screen (`mount(el, { siteUrl: './' })`); if `admin/` is
missing nothing happens. In edit mode (`?edit=1`) links do not navigate, so the link is inert inside the preview.

## Admin interface (admin/index.html, admin/admin.css, admin/js/app.js, admin/js/deps.js, admin/js/ui/*)

Everything of this part is new files under `admin/`, with one exception:

### 6. `src/sections/finale.html`: the discreet "Admin" link in the footer

Anchor: the footer note, `<p class="foot__note">This page is updated as plans are confirmed. …</p>`.

Changed line (one link added before `</p>`; it uses the shared `.link` class, no CSS was added or changed):

```html
    <p class="foot__note">This page is updated as plans are confirmed. <b>Your invitation has the final word.</b> <a class="link" href="#admin">Admin</a></p>
```

`js/content/boot.js` already opens the admin for any link to `#admin` (see "Not done by this part" above), so nothing
else is needed. To move or restyle the link, keep `href="#admin"`.

### For the build

`admin/js/deps.js` is the only wiring and imports the real modules. The stand-ins the interface was designed with
(`admin/js/dev/*`, `deps.dev.js`, `deps.live.js`, `ui/session.js`) are gone; nothing refers to them.

## Re-apply list (all hooks, in the order to apply them)

This is the complete and current list; the sections above explain the reasons. Each entry names a file, the text to
find (it occurs exactly once in that file) and the text that replaces it. Where a file has two shapes, take the entry
whose text you can find: **base** is the project as it was when the admin was built (sections started in one go,
`tools/build.mjs` copies files), **live** is the project as it stood on 23 December 2026, 17:00 UTC (idle-time sections, a
bundling `tools/build.mjs`). **any** fits both. If an anchor is gone, the title says what the change is for.

Checked by applying exactly this list with a script: **base** onto a copy without the hooks gives the files of this
tree, byte for byte; **live** onto a copy of the live project passes `tools/smoke.cjs` and `tools/admin-test.cjs`.

### Hook 1 [any] `src/sections/opener.html`: load the runtime before the page's own script

Find:

```html
<!-- The opening. A muggu (the line pattern drawn at a Telugu threshold) draws itself while the world loads,
```

Replace with:

```html
<script type="module" src="js/content/boot.js"></script>
<!-- The opening. A muggu (the line pattern drawn at a Telugu threshold) draws itself while the world loads,
```

### Hook 2a [any] `js/main.js`: edit mode, and "#admin" without a second 3D world

Find:

```js
const params = new URLSearchParams(location.search);
```

Replace with:

```js
const params = new URLSearchParams(location.search);
if (window.__content?.edit) { params.set('reduce', '1'); params.set('skipintro', '1'); }   // the admin's preview frame (docs/ADMIN.md): still, and no opener
else if (location.hash === '#admin') { params.set('nowebgl', '1'); params.set('skipintro', '1'); }   // the admin opens over this page and shows it again in its preview: no second 3D world underneath
```

### Hook 2b [base] `js/main.js`: wait for the content before any section starts

Find:

```js
  await Promise.all(SECTION_MODULES.map(async (name) => {
```

Replace with:

```js
  // content overlay (docs/ADMIN.md): published edits are in place before any section reads or splits its text
  if (window.__content) { await Promise.race([window.__content.ready, wait(1200)]); window.__content.sealed = true; }
  await Promise.all(SECTION_MODULES.map(async (name) => {
```

### Hook 2b [live] `js/main.js`: wait for the content before any section starts

The newer `main.js` starts the first view, then the rest in idle slices. Nothing may initialise a section before this line.

Find:

```js
  for (const name of FIRST_VIEW) initSection(name, await uiCode[name]);
```

Replace with:

```js
  // content overlay (docs/ADMIN.md): published edits are in place before any section reads or splits its text
  if (window.__content) { await Promise.race([window.__content.ready, wait(1200)]); window.__content.sealed = true; }
  for (const name of FIRST_VIEW) initSection(name, await uiCode[name]);
```

### Hook 2c [any] `js/main.js`: edits that arrived while the page was starting

Find:

```js
  app.started = true;
```

Replace with:

```js
  if (window.__content?.restart?.()) return;   // published edits arrived too late for the sections: start over with them, once, still behind the curtain
  app.started = true;
```

### Hook 2d [any] `src/index.html`: ask for the content before the styles and scripts

Find:

```html
<meta name="format-detection" content="telephone=no, date=no, address=no">
```

Replace with:

```html
<meta name="format-detection" content="telephone=no, date=no, address=no">
<script>window.__contentPull = fetch('content.json', { cache: 'no-cache' }).catch(function () {});   // the published edits (docs/ADMIN.md), asked for before the styles and scripts</script>
```

### Hook 3a [any] `js/world/toolkit.js`: 3D lettering, `text3d`

Find:

```js
export function text3d(str, opts = {}) {
```

Replace with:

```js
export function text3d(str, opts = {}) {
  str = window.__content?.label(str, true) ?? str;   // admin override (docs/ADMIN.md); same number of glyphs
```

### Hook 3b [any] `js/world/toolkit.js`: 3D lettering, `textFlat`

Find:

```js
export function textFlat(str, opts = {}) {
```

Replace with:

```js
export function textFlat(str, opts = {}) {
  str = window.__content?.label(str) ?? str;   // admin override (docs/ADMIN.md)
```

### Hook 4 [any] `js/ui/invitation.js`: the countdown target

Find:

```js
  const target = Date.parse(el.dataset.target);
  const end = Date.parse(el.dataset.end);
```

Replace with:

```js
  const moved = Date.parse(window.__content?.data?.settings?.countdown);   // admin override (docs/ADMIN.md)
  const target = Number.isFinite(moved) ? moved : Date.parse(el.dataset.target);
  const end = Number.isFinite(moved) ? moved + 2 * 86400000 : Date.parse(el.dataset.end);
```

### Hook 5a [any] `js/world/islands/sangeet.js`: the marquee bulbs trace the numeral on show

Find:

```js
    [...'12'].forEach((c, ci) => {
```

Replace with:

```js
    const shown = (window.__content?.label('12', true) ?? '12').replace(/ /g, '');   // admin override (docs/ADMIN.md): the bulbs trace the numeral that is shown
    [...shown].forEach((c, ci) => {
```

### Hook 5b [any] `js/world/islands/sangeet.js`: the finial sits on the first digit on show

Find:

```js
mat(PAL.turmeric)), 143 - GLYPHS['1'].adv / 2, 660
```

Replace with:

```js
mat(PAL.turmeric)), (shown[0] === '1' ? 143 : GLYPHS[shown[0]].adv / 2) - GLYPHS[shown[0]].adv / 2, 660
```

### Hook 5c [any] `js/world/islands/reception.js`: the initials on the reception's board

Find:

```js
    board.add(fuse(group(at(letter('S', 0.66, K.ink), -0.6, 1.14, 0.14), at(letter('&', 0.66, K.rani), 0.02, 1.14, 0.14), at(letter('T', 0.66, K.ink), 0.6, 1.14, 0.14))));
```

Replace with:

```js
    const sign = (c) => window.__content?.label(c, true) ?? c;   // admin override (docs/ADMIN.md): the couple's initials
    board.add(fuse(group(at(letter(sign('S'), 0.66, K.ink), -0.6, 1.14, 0.14), at(letter(sign('&'), 0.66, K.rani), 0.02, 1.14, 0.14), at(letter(sign('T'), 0.66, K.ink), 0.6, 1.14, 0.14))));
```

### Hook 5d [live] `js/world/islands/finale.js`: the finale's monogram

Only where the finale draws its letters with its own `letter()`. Where it uses `tk.text3d('S', …)`, hook 3a already covers it.

Find:

```js
    const sT = letter('S', 4.4, 1.3, PAL.cream, PAL.pink), aT = letter('&', 2.7, 0.95, PAL.blush, PAL.rani), tT = letter('T', 4.4, 1.3, PAL.cream, PAL.pink);
```

Replace with:

```js
    const sign = (c) => window.__content?.label(c, true) ?? c;   // admin override (docs/ADMIN.md): the couple's initials
    const sT = letter(sign('S'), 4.4, 1.3, PAL.cream, PAL.pink), aT = letter(sign('&'), 2.7, 0.95, PAL.blush, PAL.rani), tT = letter(sign('T'), 4.4, 1.3, PAL.cream, PAL.pink);
```

### Hook 6 [any] `src/sections/finale.html`: the "Admin" link in the footer

Find:

```html
<b>Your invitation has the final word.</b></p>
```

Replace with:

```html
<b>Your invitation has the final word.</b> <a class="link" href="#admin">Admin</a></p>
```

### Hook 7a [base] `tools/build.mjs`: `copyAdmin`

Find:

```js
async function buildPages(out) {
```

Replace with:

```js
// The admin and the content overlay (docs/ADMIN.md). Once the site is live, three files on the hosting branch belong to
// the admin: the published edits, the encrypted key and the password verifier. A build must never bring older copies.
//   pages      leaves the three out. tools/deploy-pages.mjs takes them from the hosting branch when it pushes.
//   artifact   carries the published copies when SITE_URL is set, else the ones in this folder
//   CONTENT=default     any target: the copies in this folder (a very first deploy by hand, local tests)
//   CONTENT=published   any target: the published copies, read from SITE_URL; stops when one cannot be read
const OWNED = ['content.json', 'admin/vault.json', 'admin/auth.json'];
async function ownedFiles(out, target) {
  const site = (process.env.SITE_URL || '').replace(/\/?$/, '/');
  const from = process.env.CONTENT || (target === 'pages' ? 'none' : site === '/' ? 'default' : 'published');
  if (!['none', 'default', 'published'].includes(from)) throw new Error(`CONTENT=${from}: use "default" or "published".`);
  if (from === 'published' && site === '/') throw new Error('CONTENT=published needs SITE_URL, the address of the live site.');
  for (const file of OWNED) {
    await rm(join(out, file), { force: true });
    if (from === 'none') continue;
    let body = null;
    if (from === 'published') {
      const res = await fetch(site + file, { cache: 'no-store' }).catch((e) => ({ ok: false, status: e.message }));
      if (!res.ok && res.status !== 404) throw new Error(`Could not read ${site}${file} (${res.status}). Building now could lose published edits: try again, or set CONTENT=default to ship the copies in this folder on purpose.`);
      if (res.ok) {
        body = await res.text();
        try { JSON.parse(body); } catch (e) { throw new Error(`${site}${file} is there but is not valid JSON. Building now could lose published edits: look at the file first, or set CONTENT=default to ship the copies in this folder on purpose.`); }
      }
    }
    if (body == null) body = await readFile(resolve(root, file), 'utf8').catch(() => (file === 'content.json' ? '{"v":1,"rev":0}\n' : null));
    if (body == null) continue;
    await mkdir(dirname(join(out, file)), { recursive: true });
    await writeFile(join(out, file), body);
  }
  console.log(from === 'none' ? `left out: ${OWNED.join(', ')}. They belong to the live site: deploy with tools/deploy-pages.mjs, which keeps the published ones (CONTENT=default puts this folder's copies in).` : `${OWNED.join(', ')}: ${from === 'published' ? `as published on ${site}` : 'the copies in this folder'}`);
}

async function copyAdmin(out, target) {
  const skip = (s) => s.endsWith('.md') || s.endsWith('.mjs');   // under admin/ every .mjs is a test or a test helper
  await copyTree('admin', join(out, 'admin'), skip).catch((e) => { if (e.code !== 'ENOENT') throw e; });
  await ownedFiles(out, target);
}

async function buildPages(out) {
```

### Hook 7b [base] `tools/build.mjs`: the pages output

Find:

```js
  for (const dir of ['css', 'js', 'vendor', 'fonts', 'assets']) await copyTree(dir, join(out, dir), (s) => s.endsWith('.md'));
```

Replace with:

```js
  for (const dir of ['css', 'js', 'vendor', 'fonts', 'assets']) await copyTree(dir, join(out, dir), (s) => s.endsWith('.md') || s.endsWith('.test.mjs'));
  await copyAdmin(out, 'pages');
```

### Hook 7c [base] `tools/build.mjs`: the import map before the first module script

Find:

```js
    .replace('<script type="module" src="js/main.js"></script>', `<script type="importmap">${JSON.stringify(importmap)}</script>\n<script type="module" src="js/main.js"></script>`);
```

Replace with:

```js
    .replace(/<script type="module" src="[^"]*"><\/script>/, (first) => `<script type="importmap">${JSON.stringify(importmap)}</script>\n${first}`);   // before the FIRST module script (js/content/boot.js): an import map after one is ignored by many browsers
```

### Hook 7d [base] `tools/build.mjs`: the artifact output

Find:

```js
  for (const dir of ['css', 'js', 'assets']) await copyTree(dir, join(out, dir), (s) => s.endsWith('.md') || /og\.(jpg|png)$/.test(s));
```

Replace with:

```js
  for (const dir of ['css', 'js', 'assets']) await copyTree(dir, join(out, dir), (s) => s.endsWith('.md') || s.endsWith('.test.mjs') || /og\.(jpg|png)$/.test(s));
  await copyAdmin(out, 'artifact');
```

### Hook 7a [live] `tools/build.mjs`: `copyAdmin`

Find:

```js
async function buildPages(out, esbuild, npm) {
```

Replace with:

```js
// The admin and the content overlay (docs/ADMIN.md). Once the site is live, three files on the hosting branch belong to
// the admin: the published edits, the encrypted key and the password verifier. A build must never bring older copies.
//   pages      leaves the three out. tools/deploy-pages.mjs takes them from the hosting branch when it pushes.
//   artifact   carries the published copies when SITE_URL is set, else the ones in this folder
//   CONTENT=default     any target: the copies in this folder (a very first deploy by hand, local tests)
//   CONTENT=published   any target: the published copies, read from SITE_URL; stops when one cannot be read
const OWNED = ['content.json', 'admin/vault.json', 'admin/auth.json'];
async function ownedFiles(out, target) {
  const site = (process.env.SITE_URL || '').replace(/\/?$/, '/');
  const from = process.env.CONTENT || (target === 'pages' ? 'none' : site === '/' ? 'default' : 'published');
  if (!['none', 'default', 'published'].includes(from)) throw new Error(`CONTENT=${from}: use "default" or "published".`);
  if (from === 'published' && site === '/') throw new Error('CONTENT=published needs SITE_URL, the address of the live site.');
  for (const file of OWNED) {
    await rm(join(out, file), { force: true });
    if (from === 'none') continue;
    let body = null;
    if (from === 'published') {
      const res = await fetch(site + file, { cache: 'no-store' }).catch((e) => ({ ok: false, status: e.message }));
      if (!res.ok && res.status !== 404) throw new Error(`Could not read ${site}${file} (${res.status}). Building now could lose published edits: try again, or set CONTENT=default to ship the copies in this folder on purpose.`);
      if (res.ok) {
        body = await res.text();
        try { JSON.parse(body); } catch (e) { throw new Error(`${site}${file} is there but is not valid JSON. Building now could lose published edits: look at the file first, or set CONTENT=default to ship the copies in this folder on purpose.`); }
      }
    }
    if (body == null) body = await readFile(resolve(root, file), 'utf8').catch(() => (file === 'content.json' ? '{"v":1,"rev":0}\n' : null));
    if (body == null) continue;
    await mkdir(dirname(join(out, file)), { recursive: true });
    await writeFile(join(out, file), body);
  }
  console.log(from === 'none' ? `left out: ${OWNED.join(', ')}. They belong to the live site: deploy with tools/deploy-pages.mjs, which keeps the published ones (CONTENT=default puts this folder's copies in).` : `${OWNED.join(', ')}: ${from === 'published' ? `as published on ${site}` : 'the copies in this folder'}`);
}

async function copyAdmin(out, esbuild, googleFonts = false) {
  const skip = (s) => s.endsWith('.md') || s.endsWith('.mjs');   // under admin/ every .mjs is a test or a test helper
  await copyTree('admin', join(out, 'admin'), skip);
  // These run beside the bundle, not inside it: boot.js has to work before (and without) js/app.js, and the admin and
  // its preview load the rest on demand from these addresses.
  await copyTree('js/content', join(out, 'js/content'), (s) => /\.(md|mjs)$/.test(s));
  await put(out, 'js/content/boot.js', (await esbuild.transform(await readFile(resolve(root, 'js/content/boot.js'), 'utf8'), { minify: true, format: 'esm', target: 'es2020' })).code);
  await put(out, 'js/lib/beats.js', await readFile(resolve(root, 'js/lib/beats.js')));
  let tokens = await readFile(resolve(root, 'css/tokens.css'), 'utf8');
  if (googleFonts) {   // this target carries no font files
    tokens = tokens.replace(/@font-face\s*\{[^}]*\}\s*/g, '');
    const page = join(out, 'admin/index.html');
    await writeFile(page, (await readFile(page, 'utf8')).replace(/^<link rel="preload"[^>]*as="font"[^>]*>\n/gm, '').replace('<link rel="stylesheet" href="../css/tokens.css">', `<link rel="stylesheet" href="${GOOGLE_FONTS}">\n<link rel="stylesheet" href="../css/tokens.css">`));
  }
  await put(out, 'css/tokens.css', tokens);
  await ownedFiles(out, googleFonts ? 'artifact' : 'pages');
}

async function buildPages(out, esbuild, npm) {
```

### Hook 7b [live] `tools/build.mjs`: the pages output

Find:

```js
  await put(out, '.nojekyll', '');
```

Replace with:

```js
  await copyAdmin(out, esbuild);
  await put(out, '.nojekyll', '');
```

### Hook 7d [live] `tools/build.mjs`: the artifact output

There is no 7c here: this build already puts its import map in `<head>`, before every module script.

Find:

```js
  await copyTree('assets', join(out, 'assets'), (s) => s.endsWith('.md') || /og\.(jpg|png)$/.test(s));
```

Replace with:

```js
  await copyTree('assets', join(out, 'assets'), (s) => s.endsWith('.md') || /og\.(jpg|png)$/.test(s));
  await copyAdmin(out, esbuild, true);
```

## Updating a project that already has an earlier version of the admin

The live project took over an earlier version on 23 December 2026, 18:10 UTC. Its hooks 1 to 7d stand. New since then: apply
**2c** and **2d** from the list above, and replace two pieces of `copyAdmin` in `tools/build.mjs`:

### Hook 7e [update] `tools/build.mjs`: who owns the three published files

Find:

```js
// The admin and the content overlay (docs/ADMIN.md). A deploy replaces the hosting branch with the output folder, so
// the output carries what is already PUBLISHED there (content.json, and the admin/vault.json and admin/auth.json the
// admin may have committed), read from SITE_URL, never a fresh copy on top of it. Without SITE_URL, or with
// CONTENT=default, it carries the copies in this folder.
```

Replace with:

```js
// The admin and the content overlay (docs/ADMIN.md). Once the site is live, three files on the hosting branch belong to
// the admin: the published edits, the encrypted key and the password verifier. A build must never bring older copies.
//   pages      leaves the three out. tools/deploy-pages.mjs takes them from the hosting branch when it pushes.
//   artifact   carries the published copies when SITE_URL is set, else the ones in this folder
//   CONTENT=default     any target: the copies in this folder (a very first deploy by hand, local tests)
//   CONTENT=published   any target: the published copies, read from SITE_URL; stops when one cannot be read
const OWNED = ['content.json', 'admin/vault.json', 'admin/auth.json'];
async function ownedFiles(out, target) {
  const site = (process.env.SITE_URL || '').replace(/\/?$/, '/');
  const from = process.env.CONTENT || (target === 'pages' ? 'none' : site === '/' ? 'default' : 'published');
  if (!['none', 'default', 'published'].includes(from)) throw new Error(`CONTENT=${from}: use "default" or "published".`);
  if (from === 'published' && site === '/') throw new Error('CONTENT=published needs SITE_URL, the address of the live site.');
  for (const file of OWNED) {
    await rm(join(out, file), { force: true });
    if (from === 'none') continue;
    let body = null;
    if (from === 'published') {
      const res = await fetch(site + file, { cache: 'no-store' }).catch((e) => ({ ok: false, status: e.message }));
      if (!res.ok && res.status !== 404) throw new Error(`Could not read ${site}${file} (${res.status}). Building now could lose published edits: try again, or set CONTENT=default to ship the copies in this folder on purpose.`);
      if (res.ok) {
        body = await res.text();
        try { JSON.parse(body); } catch (e) { throw new Error(`${site}${file} is there but is not valid JSON. Building now could lose published edits: look at the file first, or set CONTENT=default to ship the copies in this folder on purpose.`); }
      }
    }
    if (body == null) body = await readFile(resolve(root, file), 'utf8').catch(() => (file === 'content.json' ? '{"v":1,"rev":0}\n' : null));
    if (body == null) continue;
    await mkdir(dirname(join(out, file)), { recursive: true });
    await writeFile(join(out, file), body);
  }
  console.log(from === 'none' ? `left out: ${OWNED.join(', ')}. They belong to the live site: deploy with tools/deploy-pages.mjs, which keeps the published ones (CONTENT=default puts this folder's copies in).` : `${OWNED.join(', ')}: ${from === 'published' ? `as published on ${site}` : 'the copies in this folder'}`);
}

```

### Hook 7f [update] `tools/build.mjs`: `copyAdmin` leaves the decision to `ownedFiles`

Find:

```js
  const site = process.env.SITE_URL && process.env.CONTENT !== 'default' ? process.env.SITE_URL.replace(/\/?$/, '/') : '';
  for (const file of ['content.json', 'admin/vault.json', 'admin/auth.json']) {
    let body = null;
    if (site) {
      const res = await fetch(site + file, { cache: 'no-store' }).catch((e) => ({ ok: false, status: e.message }));
      if (!res.ok && res.status !== 404) throw new Error(`Could not read ${site}${file} (${res.status}). Building now could overwrite published edits; try again, or set CONTENT=default to ship the default on purpose.`);
      if (res.ok) { body = await res.text(); try { JSON.parse(body); } catch (e) { body = null; } }
    }
    if (body == null && file === 'content.json') body = await readFile(resolve(root, file), 'utf8').catch(() => '{"v":1,"rev":0}\n');
    if (body == null) continue;
    await mkdir(dirname(join(out, file)), { recursive: true });
    await writeFile(join(out, file), body);
  }
  if (!site) console.log('note: content.json in the output is the default. Do not let a deploy replace a published content.json, admin/vault.json or admin/auth.json (build with SITE_URL, or leave those three out when copying).');
```

Replace with:

```js
  await ownedFiles(out, googleFonts ? 'artifact' : 'pages');
```
