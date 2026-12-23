# Merging the admin portal into the live project

The admin was built in a separate copy of the site. This is how to bring it into the current project.
`docs/ADMIN.md` describes the design, `docs/ADMIN-HOOKS.md` the changes to existing files.

This merge was rehearsed on a copy of the live project as it stood on 23 December 2026, 17:00 UTC (idle-time sections, bundling
`tools/build.mjs`): the smoke test and the admin test passed on the dev server and on the built, bundled `pages` output
served from a sub-folder. The live project itself was not touched.

**If the project already has an earlier version of the admin** (the live project does, since 23 December 2026, 18:10 UTC):
copy the files of step 1 over the old ones, delete nothing else, keep its `content.json`, `admin/auth.json` and
`admin/config.json`, and apply only the hooks named in the last section of `docs/ADMIN-HOOKS.md` (2c, 2d, 7e, 7f).

**Open at that time:** the live page's programme was rewritten (seven events over three days). The structured fields
for events, dates and names (`admin/js/lib/model.js`) were made for four events on four days and no longer fit it. The
editor then shows "Check the preview after a change here" on those areas. Everything under "All other words", the
questions and publishing work there. Adapt `model.js` and its `EVENTS` list before relying on the event forms.

## 1. Copy the new files

| Copy | What it is |
|---|---|
| `admin/` (all of it) | the portal: page, styles, `js/lib` (logic), `js/ui` (interface), `auth.json` (password verifier), `config.json` |
| `js/content/` | the content runtime: `boot.js` (public page), `edit.js`, `attach.js`, `keys.js` |
| `content.json` | the published edits; `{"v":1,"rev":0}` means none |
| `tools/admin-test.cjs`, `tools/admin-auth.mjs` | the end-to-end test; the tool that writes `admin/auth.json` |
| `tools/deploy-pages.mjs` | puts `dist/pages` on the hosting branch and keeps what the family published there |
| `docs/ADMIN.md`, `docs/ADMIN-HOOKS.md`, `docs/ADMIN-MERGE.md` | documentation |

`js/lib/beats.js` must stay where it is: `js/content/edit.js` imports it.

## 2. Apply the hooks

Follow the "Re-apply list" at the end of `docs/ADMIN-HOOKS.md` from top to bottom. For the live project take the entries
marked **any** and **live**.

Files changed: `src/index.html`, `src/sections/opener.html`, `src/sections/finale.html`, `js/main.js`, `js/world/toolkit.js`,
`js/world/islands/{sangeet,reception,finale}.js`, `js/ui/invitation.js`, `tools/build.mjs`.

## 3. What the build has to do

The hooks 7a to 7d do this; if the build changes again, these are the requirements.

- `js/content/boot.js` stays a file of its own and the FIRST module script of the page. Do not bundle it into the app:
  it must read the page before the app touches it. An import map has to come before it.
- The inline `window.__contentPull` line (hook 2d) stays in `<head>` above the first stylesheet. A build that hoists or
  inlines styles may move it, but not below them.
- Ship unbundled, at the same addresses: `admin/` (without `*.mjs`, `*.md`), `js/content/` (without `*.mjs`),
  `js/lib/beats.js`, `css/tokens.css`, `content.json`. The admin loads them on demand; visitors never do, except
  `boot.js` and `content.json`.
- `admin/` uses the fonts in `fonts/`. An output without them (`artifact`) links Google Fonts in `admin/index.html`.
- `js/content/boot.js` may be minified (the bundling build does: 6.3 KB gzipped instead of 9.9 KB).

## 4. Deploying: never overwrite what the family published

Once the site is live these three files on the hosting branch belong to the admin, not to the source folder:

    content.json          the published edits
    admin/vault.json      the encrypted GitHub key
    admin/auth.json       the password verifier (changes when the password is changed in the admin)

Losing `content.json` undoes every edit. Restoring an old `admin/auth.json` brings the old password back and makes the
vault unreadable. So the `pages` build leaves the three out, and the deploy script keeps the ones on the branch:

```bash
SITE_URL=https://<owner>.github.io/<repo>/ node tools/build.mjs pages
node tools/deploy-pages.mjs                      # --dry-run prepares the commit without pushing
```

`deploy-pages.mjs` takes the three files from the hosting branch at that moment and pushes without force: when someone
publishes in between, the push is refused and it can simply be run again. The very first deploy uses the copies in this
folder. It was tested against a local bare repository (first deploy, later deploy, a publish in between, a damaged
file), never against GitHub.

Without the script: `CONTENT=default` builds an output that holds this folder's copies (only for the very first deploy
and for local tests), `CONTENT=published` with `SITE_URL` one that holds the published copies as of build time. **An
output without the three files must not replace a whole branch**: the site would show the original words and nobody could
sign in. The editor notices such a reset and offers to publish the last version again, but only on a device that had it.

## 5. Settings

- **Repository.** On `https://<owner>.github.io/<repo>/` the admin finds the repository by itself. On any other address
  fill in `owner` and `repo` in `admin/config.json`; otherwise the admin asks once, when GitHub is connected.
- **Branch.** `admin/config.json` says `gh-pages` and `content.json`. If the site is published another way, `branch` and
  `path` must name the file the public site really serves.
- **Password.** `node tools/admin-auth.mjs <new password>` rewrites `admin/auth.json`; the admin can also change it under
  Publishing. Never write the password itself into a file. `admin/auth.json` and `admin/vault.json` are public files, so
  a short or common password can be guessed offline, in minutes for a common word. While the key is shared, someone who
  guesses it can change any file in this repository, scripts included (so the key must be limited to this one repository).
  Sharing the key is off until someone ticks the box when connecting; the editor says what it means. A long password
  (12 characters or more) makes sharing reasonable. After a password change, make a new key on GitHub and delete the old
  one: the old password still opens older copies of the locked key in the repository's history.
- **Publishing needs GitHub.** On another host (for example a Claude artifact) the editor may open, but publishing writes
  to the repository, not to that host. This was not tested there; assume that editing is for the GitHub Pages address.

## 6. After the merge: test

The dev server serves the folder: `node tools/serve.mjs 4205`. Playwright has to be resolvable.

```bash
ST_ADMIN_PASS=<password> node --test admin/js/lib/*.test.mjs            # logic, 93 tests
node js/content/keys.test.mjs                                           # keys, 12 tests
ST_ADMIN_PASS=<password> node admin/js/lib/model.browser.mjs http://127.0.0.1:4205/     # structured fields, 22 checks
node tools/smoke.cjs http://127.0.0.1:4205/                             # the public page
ST_ADMIN_PASS=<password> node tools/admin-test.cjs http://127.0.0.1:4205/               # everything, end to end
```

`admin-test.cjs` takes any address, also a built copy or a sub-folder (build with `CONTENT=default` for that). Its group
`faults` plays through what goes wrong: failed and unanswered writes, GitHub out of reach, a renewed key, a reset
`content.json`, two tabs, blocked storage, a slow first visit, a damaged file, hostile content everywhere. `--webgl` adds the 3D check, `--write-tree` really
writes `content.json` in the folder (and puts it back), `--only a,b` runs some groups. It never contacts GitHub.
Run it against a build as well as the dev server: the two load different files.

**When section markup changes**, the structured fields are what breaks: `admin/js/lib/model.js` finds its places by
selectors (table `S` near the top). `model.browser.mjs` and the check "the structured model finds every place it writes"
name each selector that no longer matches. The rehearsal found and fixed two (the rituals list, the dates in the menu);
the model now accepts the old and the new markup. Free texts need no care: their keys come from the words themselves.
An edit whose original words were changed in the source is listed in the admin under Publishing as left over.
