# final-fix-report

## summary

Both critiques are applied: both blockers, every major and every minor. A few were solved differently from the suggestion or only in part, as noted per finding. The final end-to-end run passes 62 of 62, both with `--write-tree` and without it. `content.json` is back to its default. GitHub was mocked throughout, so nothing has touched the real service.

**Read this before merging: the live project has moved on**
- `/home/user/srinivas-weds-thapaswini` already contains the earlier admin (since about 18:10 UTC). Its page now describes seven events over three days.
- The structured fields for dates, events and names were built for four events on four days, and they no longer fit that page. On a copy of the live project, 17 of the 22 structured-field checks fail. The cause is the new content, not this pass.
- Free texts, questions, publishing and all failure cases work on that copy: 45 of 45 checks in the groups that do not use structured fields.
- The editor now warns on the affected areas. `admin/js/lib/model.js` must be adapted before anyone relies on the event forms.
- To update the live project, follow the new first section of `docs/ADMIN-MERGE.md`: copy the files and apply four hooks.

**What changed for the family**
- One edit counts as one change everywhere, described in plain words, with a line naming the other places it updated.
- Unfinished questions are held back before publishing.
- The Publish button is always visible in the confirmation.
- Opening an area moves the preview to that part of the page.
- Failed password changes, lost replies, GitHub outages, renewed keys and reset files are reported truthfully, and the editor can recover from them.

**One decision for the owner**
- Sharing the publishing key is now off until someone ticks the box. The contract had it on by default.
- The chosen password is short, and the locked key would be a public file that can be attacked offline.

**Screenshots:** 90 files in `/tmp/claude-0/s/903989358250/scratchpad/admin-work/final/shots/`.
- `d1440-01-signin.png` to `d1440-42-menu.png` (1440x900)
- `p390-01-signin.png` to `p390-42-menu.png` (390x844)
- `d1440-x1-reset.png`, `d1440-x2-offline.png`, `p390-x1-reset.png`, `p390-x2-offline.png`
- `public-late-pill-3000.png`, `public-late-pill-6000.png`

I viewed most of them on contact sheets, not every file at full size.

## files

- admin/admin.css
- admin/index.html
- admin/js/lib/auth.js
- admin/js/lib/vault.js
- admin/js/lib/github.js
- admin/js/lib/store.js
- admin/js/lib/model.js
- admin/js/lib/sitepage.js (new here; taken over from the live project, with its uses in preview, publish, signin and workspace)
- admin/js/lib/auth.test.mjs
- admin/js/lib/vault.test.mjs
- admin/js/lib/github.test.mjs
- admin/js/lib/store.test.mjs
- admin/js/ui/summary.js (new)
- admin/js/ui/workspace.js
- admin/js/ui/publish.js
- admin/js/ui/areas.js
- admin/js/ui/texts.js
- admin/js/ui/fields.js
- admin/js/ui/preview.js
- admin/js/ui/dialog.js
- admin/js/ui/toast.js
- admin/js/ui/signin.js
- admin/js/ui/ops.js
- js/content/boot.js
- js/content/edit.js
- js/content/keys.js
- js/content/keys.test.mjs
- js/main.js
- src/index.html
- tools/build.mjs
- tools/deploy-pages.mjs (new)
- tools/admin-test.cjs
- docs/ADMIN.md
- docs/ADMIN-HOOKS.md
- docs/ADMIN-MERGE.md

## api

The `content.json` format and the existing storage keys are unchanged. `docs/ADMIN.md` is updated to match everything below.

**Deviations from the original contract**
- Key sharing is OFF until someone chooses it (it was on by default).
- `auth.changePassword(old, new)` only prepares the change and returns `{ body, auth, key, oldKey }`. `auth.commitPassword(prepared)` puts it in force. `auth.onRekey` is removed.

**Vault**
- New: `readShared(key)`, `adopt(text)`, `chosen()`, `relock(...)`, `store(text)`, `resend()` (on instances). `rekey` is still there.

**GitHub client**
- New codes: `unknown` (a write that could not be confirmed) and `unreadable`.
- `publish(overlay, { replace })` replaces an unreadable file on request. A result can carry `already: true`.
- The same revision number with a different date now counts as a conflict.
- `read()` returns null instead of falling back to an older public copy when connected.
- `tokenUrl({ until })` sets the key's expiry.

**Store**
- New: `volatile()`, `otherTab(key, text)`, `markPublished(content, { changes })`, `adoptPublished(content, { force, keepDraft })`, and subscribe reason `tab`.

**Model**
- New: `explain(ctx, base)` returns `{ was, now, changed, owner(diffEntry) }`.

**`admin/js/ui/summary.js`**
- `changeSummary(ws)` and `editSummary(ws)` hold the single definition of a change used by the chip, button, badges, dialog and history.

**Public runtime (`window.__content`)**
- `restart()`: loads the page once more, behind the curtain, when edits arrived too late.
- `window.__contentPull` in the head starts the content request early.
- A small "Details were updated. Refresh" pill appears for edits that arrive after opening.
- In edit mode: `show(sectionId)`; units carry `block` and `blockLabel`; lists carry `own`.

**New storage keys**
- `st-late` (session storage) and `st-vault-unsent` (local storage).

**Build and deploy**
- `tools/build.mjs pages` leaves out `content.json`, `admin/vault.json` and `admin/auth.json`.
- `CONTENT=default` ships this folder's copies. `CONTENT=published` with `SITE_URL` ships the live ones and stops on an unreadable or invalid file.
- `tools/deploy-pages.mjs [--remote] [--branch] [--dir] [--dry-run]` takes those three files from the hosting branch and pushes without force.

## checks

- AD blocker, unwritten question goes live: FIXED. New questions start empty with placeholders. Publishing stops with 'Finish it' or 'Remove it and publish', and older starter words count as empty.
- AD major, Publish button below the fold: FIXED. Only the middle of the dialog scrolls. Measured bottom of the buttons: 857 of 900 px and 825 of 844 px.
- AD major, summary written for a machine: FIXED. Rows show the detail with from and to, an 'Also updated' line, no addresses, and excerpts around the difference.
- AD major, counts disagree: FIXED. One venue gives 1 on the chip, button and badge; history shows the number the dialog showed.
- AD major, preview does not follow the area: FIXED, with the old outline cleared.
- AD major, added and removed questions misdescribed: FIXED. Added, Removed and Order are separate rows with titles.
- AD major, meaningless labels and split headings: FIXED. Pieces of one sentence sit side by side under the whole sentence, and labels are renamed.
- AD major, venue too far down: FIXED. Where comes first, name and visibility last, and the band is shorter on phones.
- AD major, Questions badge lights up wrongly: FIXED by the single count.
- AD major, WhatsApp-style card: FIXED. The card is removed and the texts replaced.
- AD major, tab bar with the Android keyboard: CHANGED as proposed (resizes-visual, needs a focused text field, search row hidden). NOT TESTED on a real phone or in emulation in this pass.
- AD major, History not updated after publishing: FIXED.
- AD minor, two navigation groups: FIXED. The second is folded under 'All other words' with its count, and Publishing moved up.
- AD minor, builder's words: FIXED. The Health check shows only when there is a problem.
- AD minor, '48 places' chips: FIXED. It is now a line under a used or changed field. It stays after leaving the field, so buttons do not move while being pressed.
- AD minor, contradicting help texts: FIXED.
- AD minor, 'Live' meaning three things: FIXED ('All published', 'Preview', 'Same as the live site').
- AD minor, pink or violet focus: FIXED, focus is always violet.
- AD minor, faint input outlines: FIXED with the proposed .52 value. I did not measure the contrast again.
- AD minor, conflict dialog: FIXED. The two explanations are now the buttons.
- AD minor, selection tag covers words: FIXED. Hidden when the selection comes from the editor, scaled and right-aligned otherwise.
- AD minor, GitHub guide wording: FIXED, except that owner and repository in admin/config.json are still empty because no name is known.
- AD minor, change-password form: FIXED (one button, Cancel, eyes, hint, red field).
- AD minor, dragging stops at the edge: FIXED. The list scrolls and folds to headlines. Checked by a scripted drag at both sizes.
- AD minor, phone and desktop switch loses the place: FIXED.
- AD minor, untidiness on phones: FIXED.
- AD minor, sign-in card jumps: FIXED on wide screens. On phones the card still moves about 12 px in the screenshots when an error appears.
- AD minor, search results without the word: FIXED. The original words are shown, and the empty state links to the four days.
- AD minor, black corners in the preview phone: fix applied (clip-path). Not seen in the new shots, but not checked on a real GPU.
- AD minor, messages that stay: FIXED. Undo messages go on the next edit or change of area.
- SEC blocker, failed password change: FIXED (prepare, write auth.json, then commit). End-to-end check with a 500: old password works, vault unchanged.
- SEC major, slow first visit shows old details: FIXED. Content 1.5 s late is shown after one hidden reload. At 2.5 s and later (headless, ?nowebgl) a Refresh pill offers it. I used an early request instead of a preload link, because a preload could accept a ten-minute-old cached copy.
- SEC major, reset content.json called live: FIXED. It is confirmed with GitHub, then 'Publish your last version again' is offered.
- SEC major, build overwrites published edits: FIXED. The deploy script was tested on a local bare repository: first deploy, later deploy, publish in between refused, damaged file refused.
- SEC major, wording about password and key: FIXED, with sharing off until chosen.
- SEC major, outage shown as a bad key: FIXED, with Try again and automatic recovery.
- SEC major, renewed key on another phone: FIXED, two-device check added.
- SEC major, lost reply after saving: FIXED. The file is looked up again, no double write, nobody else blamed.
- SEC minor, unreadable published file overwritten: FIXED. Large files are read raw, and replacing needs an explicit choice.
- SEC minor, poisoned cache: FIXED in boot.js and keys.js.
- SEC minor, link without https://: FIXED. It is completed; unusable links are refused and not stored.
- SEC minor, two tabs and blocked storage: FIXED. Edits of both tabs are merged, and blocked storage says 'Not saved'.
- SEC minor, progress and focus for screen readers: FIXED, with a 'Skip to the editor' link. No real screen reader was used.
- SEC minor, double click on Publish: FIXED.
- SEC minor, tests miss failure cases: FIXED. A 'faults' group of 11 checks covers them.
- Unit tests: 93 of 93 in admin/js/lib; 12 of 12 in js/content/keys.test.mjs.
- model.browser.mjs on this tree: 22 of 22.
- tools/admin-test.cjs on http://127.0.0.1:4200/: 62 passed, 0 failed with --write-tree and 62 passed, 0 failed without. An earlier --write-tree run had 2 failures caused by the test itself (its extra repositories fell back to the file on disk); fixed in the test.
- tools/smoke.cjs on http://127.0.0.1:4200/: errors [], six islands ok, overflow [].
- content.json is byte-identical to the default. The plain password is in no text file of the tree (search).
- Hooks: undoing and re-applying the base list in docs/ADMIN-HOOKS.md reproduces all 9 changed files. The four update hooks (2c, 2d, 7e, 7f) each matched once on a copy of the live project.
- Copy of the live project: smoke passes on its dev server and on its bundled build. admin-test passes 45 of 45 for the groups edit, lists, draft, backup, publish, safety, phone, hash, password and faults. model.browser.mjs: 5 passed, 17 failed because the page now has different content.
- Loading cost on that bundle, phone at 4x slowdown, ?nowebgl, 9 runs each, medians before and after: first paint 540 and 584 ms, opened 3745 and 3711 ms, 9 requests both. boot.js grew from 5.7 to 6.3 KB gzipped.

## gaps

- The structured fields do not fit the live project's new page (seven events, three days). admin/js/lib/model.js and its list of events need adapting. Until then the event forms may update only part of that page; the editor warns about it.
- Real GitHub was never contacted: key creation, the prefilled expiry, GitHub Pages caching and the deploy script are untested against it.
- Not tested: a real phone or its keyboard, Safari, Firefox, a screen reader, a real GPU.
- I did not re-run the --webgl check in this pass. The new 'show this section' jump has no check of its own with the 3D world running in the preview.
- The password stays guessable offline because it is short and its verifier is a public file. The owner should decide on a longer one before key sharing is switched on.
- admin/config.json still has no owner or repository name. Outside <owner>.github.io the guide asks for it once.
- An output of 'build.mjs pages' lacks content.json and admin/auth.json on purpose. Copying it over a whole branch by hand would remove them, so use tools/deploy-pages.mjs. The live README still describes pushing the folder by hand.
- The live project is still being changed by others. I rehearsed on a copy taken around 18:25 UTC, so run the tests again after the real merge.
- A guest whose edits arrive after the page has opened sees the old details until they press Refresh.
- tools/shot.cjs was not used; the screenshots came from my own script in admin-work/final.

## hooks

- js/main.js, hook 2c (new): before 'app.started = true;' the page starts over once when published edits arrived too late.
- src/index.html, hook 2d (new): an inline script before the first stylesheet starts the content.json request early.
- tools/build.mjs, hooks 7a, 7b and 7d (changed): new ownedFiles(); pages leaves the three published files out; copyAdmin takes the target; invalid published files stop the build.
- docs/ADMIN-HOOKS.md also has a new section for a project that already has the earlier admin: apply 2c and 2d, then 7e and 7f (two replacements in tools/build.mjs).
- All other hooks are unchanged.

