# Merging the admin portal into the live project

The admin was built in a separate copy of the site. This is how to bring it into the current project.
`docs/ADMIN.md` describes the design, `docs/ADMIN-HOOKS.md` the changes to existing files.

This merge was rehearsed on a copy of the live project as it stood on 23 December 2026, 17:00 UTC (idle-time sections, bundling
`tools/build.mjs`): the smoke test and the admin test passed on the dev server and on the built, bundled `pages` output
served from a sub-folder. The live project itself was not touched.

## 1. Copy the new files

| Copy | What it is |
|---|---|
| `admin/` (all of it) | the portal: page, styles, `js/lib` (logic), `js/ui` (interface), `auth.json` (password verifier), `config.json` |
| `js/content/` | the content runtime: `boot.js` (public page), `edit.js`, `attach.js`, `keys.js` |
| `content.json` | the published edits; `{"v":1,"rev":0}` means none |
| `tools/admin-test.cjs`, `tools/admin-auth.mjs` | the end-to-end test; the tool that writes `admin/auth.json` |
| `docs/ADMIN.md`, `docs/ADMIN-HOOKS.md`, `docs/ADMIN-MERGE.md` | documentation |

`js/lib/beats.js` must stay where it is: `js/content/edit.js` imports it.

## 2. Apply the hooks

Follow the "Re-apply list" at the end of `docs/ADMIN-HOOKS.md` from top to bottom. For the live project take the entries
marked **any** and **live**.

Files changed: `src/sections/opener.html`, `src/sections/finale.html`, `js/main.js`, `js/world/toolkit.js`,
`js/world/islands/{sangeet,reception,finale}.js`, `js/ui/invitation.js`, `tools/build.mjs`.

## 3. What the build has to do

The hooks 7a to 7d do this; if the build changes again, these are the requirements.

- `js/content/boot.js` stays a file of its own and the FIRST module script of the page. Do not bundle it into the app:
  it must read the page before the app touches it. An import map has to come before it.
- Ship unbundled, at the same addresses: `admin/` (without `*.mjs`, `*.md`), `js/content/` (without `*.mjs`),
  `js/lib/beats.js`, `css/tokens.css`, `content.json`. The admin loads them on demand; visitors never do, except
  `boot.js` and `content.json`.
- `admin/` uses the fonts in `fonts/`. An output without them (`artifact`) links Google Fonts in `admin/index.html`.
- `js/content/boot.js` may be minified (the bundling build does: 5.7 KB gzipped instead of 9 KB).

## 4. Deploying: never overwrite what the family published

Once the site is live these three files on the hosting branch belong to the admin, not to the source folder:

    content.json          the published edits
    admin/vault.json      the encrypted GitHub key
    admin/auth.json       the password verifier (changes when the password is changed in the admin)

Losing `content.json` undoes every edit. Restoring an old `admin/auth.json` brings the old password back and makes the
vault unreadable. So either

- leave the three files out when copying a build onto a hosting branch that already has them (safest), or
- build with `SITE_URL=https://<owner>.github.io/<repo>/ node tools/build.mjs pages`. The output then carries the
  published copies as they were at build time, and the build stops if it cannot read them. An edit published between
  the build and the push would still be lost.

The very first deploy ships the copies in this folder.

## 5. Settings

- **Repository.** On `https://<owner>.github.io/<repo>/` the admin finds the repository by itself. On any other address
  fill in `owner` and `repo` in `admin/config.json`; otherwise the admin asks once, when GitHub is connected.
- **Branch.** `admin/config.json` says `gh-pages` and `content.json`. If the site is published another way, `branch` and
  `path` must name the file the public site really serves.
- **Password.** `node tools/admin-auth.mjs <new password>` rewrites `admin/auth.json`; the admin can also change it under
  Publishing. Never write the password itself into a file. `admin/auth.json` and `admin/vault.json` are public files, so
  a short or common password can be guessed offline. Someone who guesses it can edit the site with the saved key (that
  key should be limited to this one repository). A long password, or switching off "save the key with the site",
  closes that.
- **Publishing needs GitHub.** On another host (for example a Claude artifact) the editor may open, but publishing writes
  to the repository, not to that host. This was not tested there; assume that editing is for the GitHub Pages address.

## 6. After the merge: test

The dev server serves the folder: `node tools/serve.mjs 4205`. Playwright has to be resolvable.

```bash
ST_ADMIN_PASS=<password> node --test admin/js/lib/*.test.mjs            # logic, 85 tests
node js/content/keys.test.mjs                                           # keys, 12 tests
ST_ADMIN_PASS=<password> node admin/js/lib/model.browser.mjs http://127.0.0.1:4205/     # structured fields, 22 checks
node tools/smoke.cjs http://127.0.0.1:4205/                             # the public page
ST_ADMIN_PASS=<password> node tools/admin-test.cjs http://127.0.0.1:4205/               # everything, end to end
```

`admin-test.cjs` takes any address, also a built copy or a sub-folder. `--webgl` adds the 3D check, `--write-tree` really
writes `content.json` in the folder (and puts it back), `--only a,b` runs some groups. It never contacts GitHub.
Run it against a build as well as the dev server: the two load different files.

**When section markup changes**, the structured fields are what breaks: `admin/js/lib/model.js` finds its places by
selectors (table `S` near the top). `model.browser.mjs` and the check "the structured model finds every place it writes"
name each selector that no longer matches. The rehearsal found and fixed two (the rituals list, the dates in the menu);
the model now accepts the old and the new markup. Free texts need no care: their keys come from the words themselves.
An edit whose original words were changed in the source is listed in the admin under Publishing as left over.
