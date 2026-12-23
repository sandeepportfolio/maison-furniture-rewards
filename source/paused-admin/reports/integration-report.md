# integration-report

## summary

The admin portal now works end to end on the real modules, at `/admin/` and at `/#admin`. The new end-to-end test passes 47 of 47 checks, and 48 of 48 with the 3D check. GitHub was always mocked, so publishing has never touched the real service.

**What I kept from the cut-off attempt:** I reviewed its edits against an earlier snapshot, found them sound and kept them. The interface's stand-ins are gone from `admin/`.

**Bugs fixed in this pass**
- **Lost edits:** a structured change (date, venue, show/hide) made while the preview was refreshing itself was silently dropped, though the field showed it as set. Such edits now wait for the page and are applied.
- **Focus after a refresh:** focus landed on the field's Reset button, so a space could wipe the edit. The field and caret position are now kept.
- **Misleading note:** the settings screen said a rebuild would update WhatsApp link previews. It would not, so I corrected the text.

**The live project has changed since this copy was made:** its build is now a bundler, and sections start in idle time. I rehearsed the merge on a scratch copy of it and only read the live folder.
- The rehearsal showed that two parts of the structured editor (wedding rituals and menu dates) would have broken. The model now fits both versions.
- The rehearsed copy passes smoke and all 47 checks, both from the dev server and as a bundled build in a sub-folder.

**Sangeet moved to Thursday 11 February:** 38 places changed. A separate scan found no old date on the page or in the 3D labels. The only leftover is the static `og:description` tag that chat apps read. Moving the date back leaves no edit behind.

**Cost to the public page**
- With no edits, `boot.js` takes a median 3.2 ms (minimum 1.9 ms) and adds two requests: the script (9 KB gzipped, 5.7 KB in the bundled build) and `content.json`.
- At 4x CPU slowdown it takes a median 13 ms.
- On the live bundle with an emulated phone, the page opens at 1895 ms with the admin and 1857 ms without, which is within the noise.

**For whoever merges**
1. Follow `docs/ADMIN-MERGE.md`. Applied by script, its hook list reproduced this tree's changed files byte for byte.
2. A deploy must never replace a published `content.json`, `admin/vault.json` or `admin/auth.json`.
3. The chosen password is short and its verifier is a public file, so it can be guessed offline. Whoever guesses it can edit the site. A longer password, or turning off key sharing, reduces that risk.

There are 121 fresh screenshots (40 at each desktop size, 41 phone) in `/tmp/claude-0/s/903989358250/scratchpad/admin-work/integrated/shots/`.

## files

- admin/js/ui/workspace.js
- admin/js/ui/areas.js
- admin/js/lib/model.js
- admin/js/lib/model.browser.mjs
- tools/admin-test.cjs
- docs/ADMIN-HOOKS.md
- docs/ADMIN-MERGE.md (new)
- Changed by the earlier integration attempt, reviewed and kept: admin/js/deps.js
- admin/js/ui/publish.js
- admin/js/ui/preview.js
- admin/js/ui/ops.js
- admin/admin.css
- js/content/boot.js
- js/content/edit.js
- js/main.js
- js/world/islands/sangeet.js
- js/world/islands/reception.js
- tools/build.mjs
- Removed by the earlier attempt: admin/js/dev/, admin/js/deps.dev.js, admin/js/deps.live.js, admin/js/ui/session.js (kept in admin-work/integrated/removed-stand-ins)

## api

The public surface is as the three part reports describe. Differences after integration:

**Wiring**
- `admin/js/deps.js` is the only wiring and exports `deps = { auth, store, github, vault, model, content, session, merge3 }`, all real modules.

**Preview runtime (`js/content/edit.js`)**
- New `has(key)` → boolean: whether the key is part of the page.
- `load()` returns false when only a frame reload can show the change (countdown target, or 3D lettering while the world runs).

**Structured model (`admin/js/lib/model.js`)**
- Same functions, now accepting both markups. Rituals are found by `#wedding li.ritual:nth-child(n)`; menu dates work with or without `.menu__dd`, `.menu__mon` and `.menu__toy--num`.

**Workspace**
- `ws.editModel()` queues an edit made while the preview reloads and applies it when the page is back.
- "Publish mine" in a conflict merges my edits on top of the other person's published copy (`merge3`).

**`#admin` on the public page**
- The page starts without its 3D world. If the world was already running, the page reloads first; leaving `#admin` reloads it with the world again.

**`tools/admin-test.cjs <baseUrl> [--write-tree] [--webgl] [--only a,b] [--keep]`**
- Reads the password from `ST_ADMIN_PASS`, prints one line per check and exits 1 on failure.
- `--write-tree` publishes to the real `content.json` in the folder and restores it.

**`tools/build.mjs`**
- `copyAdmin(out)` ships `admin/` and `content.json`. With `SITE_URL` set it carries over the published `content.json`, `admin/vault.json` and `admin/auth.json`, and aborts if they cannot be read.
- The bundling version for the live project is in `docs/ADMIN-HOOKS.md` (hooks 7a, 7b, 7d, marked live).

Storage keys and file formats are unchanged. Deviations from `docs/ADMIN.md` are those already listed by the three parts (the model takes a ctx object, script-written strings use kind "text" with `dynamic: true`, and so on).

## checks

- Unit tests: 85 of 85 in admin/js/lib; 12 of 12 in js/content/keys.test.mjs.
- tools/admin-test.cjs on http://127.0.0.1:4200/ with --write-tree: 47 passed, 0 failed (77 s); an immediate second run exited 0; a wrong password makes it exit 1. content.json was back at its default afterwards.
- tools/admin-test.cjs with --write-tree --webgl: 48 passed, 0 failed (179 s). This includes a date change rebuilding the 3D lettering in the preview. It ran before the final model.js selector change.
- tools/admin-test.cjs against this tree's pages build served under /wedding/: 47 passed (also before the final model.js change).
- Lost-edit and focus fixes: a dedicated probe, plus a new permanent check in admin-test.cjs that edits at the moment the preview reloads. The show/hide check failed in 2 of 3 targeted runs before the fix and passed 5 of 5 after it.
- Sangeet to 11 February, separate scan of every text node and attribute in the preview: no Friday or 12 February left on the page; labels are {12: 11, FRI 12 FEB: THU 11 FEB}; model.check returned nothing. Only og:description still says 12 to 15.
- admin/js/lib/model.browser.mjs: 22 of 22 on this tree and 22 of 22 on the copy of the live project (10 failed there before the selector fix).
- tools/smoke.cjs on this tree with the default content.json, with 66 varied patches, and with 72 patches including a hidden reception: errors [], six islands ok, overflow [] each time.
- Merge rehearsal: the hook list in docs/ADMIN-HOOKS.md, applied by script to a copy without the hooks, gave the changed files byte for byte; applied to a copy of the live project, every anchor matched exactly once.
- Rehearsed live copy: smoke passes; admin-test 47 of 47 on its dev server and 47 of 47 on its bundled pages build under /wedding/; smoke on that build passes with default, 66-patch and 72-patch content.
- Deploy safety on this tree's build: with SITE_URL set, the published content.json and vault.json were carried into the output; an unreachable site aborted the build with exit 1.
- Runtime cost, 10 runs each on this tree (?nowebgl), median (minimum) of boot.js top level: default content 3.2 ms (1.9) at normal speed and 13.0 ms (1.8) at 4x slowdown; cached rich content 8.7 ms (5.8) and 77 ms (28).
- perf.cjs on this tree, two runs each: WebGL desktop st-open 4709 and 5132 ms, opened 10855 and 9893 ms; ?nowebgl --cpu 4 st-open 4113 and 3923 ms, opened 6078 and 5907 ms. No errors.
- Live bundle with and without the admin, 7 runs each, medians: emulated phone fcp 1408 against 1460 ms, open 1895 against 1857 ms, opened 3834 against 3817 ms; desktop WebGL opened 6342 against 6348 ms. Two extra requests.
- Desktop WebGL on the live bundle: the hero's own script now starts at about 1.8 s instead of 0.3 s, still behind the closed curtain. The curtain opens at the same time.
- Leaving #admin with the 3D world running: the editor closes, the world comes back, no errors.
- Runtime agent's scratch test: 14 passed, 1 failed ('leaving #admin closes it'). The failure is an outdated expectation: leaving #admin now reloads the page, which wipes the marker that test looks for.
- Screenshots: 121 files, no console errors at 1440x900, 1280x720 or 390x844. I viewed contact sheets of all the 1440 and phone shots and the first 12 of the 1280 set, not each file at full size.
- The plain password is in no file of the tree (grep).

## gaps

- Real GitHub was never contacted. Still unverified: that a fine-grained key with Contents write passes the write check, that the prefilled key link works, and how GitHub Pages caching affects 'It is live'.
- The merge was rehearsed on the live project as it stood around 17:20 UTC. Other teams are still changing it, so rerun model.browser.mjs and admin-test.cjs after the real merge. docs/ADMIN-MERGE.md gives the time as 17:00.
- The final edits to the live project's artifact build were built and inspected, not opened in a browser. Whether the admin works inside a Claude artifact is untested, and publishing from there would not update the artifact.
- Link previews in WhatsApp and similar apps use the static title and description; the admin cannot change them. The editor says so.
- admin/config.json has no repository name, because none exists yet. On <owner>.github.io/<repo>/ it is detected; elsewhere the admin asks once.
- Undo on a message such as 'Question removed' undoes the latest change. If something else is edited within the 7 seconds the message stays, that newer edit is undone instead.
- Content that arrives after the sections have started is shown only on the next visit (very slow first visits).
- Only headless Chromium was used: no Safari, no Firefox, no real phone, no screen reader. Dragging a question by its handle has no automated check.
- Renaming the city leaves the travel notes, the questions and the live site's new Telugu city line alone; they are edited as ordinary texts.
- The preview's 3D lettering needs a frame reload after a date or name change: correct, but slower than text edits.
- admin/vault.json returns a harmless 404 in the browser console until a key has been shared.

## hooks

- src/sections/opener.html: first line loads js/content/boot.js (hook 1).
- js/main.js: edit mode forces reduced motion and no opener; #admin starts without the 3D world (hook 2a).
- js/main.js: waits for the content, capped at 1.2 s, before any section starts (hook 2b, with separate versions for this tree and the live project).
- js/world/toolkit.js: text3d and textFlat ask window.__content.label (hooks 3a, 3b).
- js/ui/invitation.js: the countdown target can come from settings (hook 4).
- js/world/islands/sangeet.js: bulbs and finial follow the numeral on show (hooks 5a, 5b).
- js/world/islands/reception.js: the board's initials follow the couple's names (hook 5c).
- js/world/islands/finale.js: the same for the monogram, needed only in the live project's newer version (hook 5d, not in this tree).
- src/sections/finale.html: discreet Admin link in the footer (hook 6).
- tools/build.mjs: copyAdmin, its calls in both outputs, and the import map before the first module script (hooks 7a to 7d, with a separate version for the live project's bundling build).
- All are recorded in docs/ADMIN-HOOKS.md with exact find and replace text. In this pass I changed no further pre-existing file; the island, #admin and build-filter edits came from the earlier integration attempt and are now documented.

