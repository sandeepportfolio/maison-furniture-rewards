# The admin portal: paused on 23 December 2026

The owner asked to pause all admin work and focus on the website, and to be able to resume later. Nothing of the admin
is shipped with the website now: no "Admin" link, no admin files, no content loader. This folder holds everything needed
to pick it up again. The website's build ignores this folder.

## What exists

| Folder | What it is | State |
|---|---|---|
| `admin-final/` | The finished portal after its design and security review: sign-in, an editor for every text on the page, structured forms, drafts, publishing to GitHub Pages, history, a phone layout. Also its content loader (`js/content/`), its tests and tools (`tools/`), and its handbook (`docs/ADMIN.md`, `ADMIN-HOOKS.md`, `ADMIN-MERGE.md`). | Complete and tested against the OLD page (four events on four days): 93 unit tests and 62 of 62 end-to-end checks passed. GitHub was always a stand-in; the real service was never contacted. |
| `in-site-at-pause/` | The earlier version of the portal as it sat inside the website when work stopped, plus `hostfix.py` (already folded into `admin-final/`). `admin/js/lib/model.js` here holds the first minutes of the adaptation described below; it is unfinished. | For reference only. Start from `admin-final/`. |
| `reports/` | The design critique, the security critique, the final repair report, the integration report, the notes the content writers left for the admin, and `realign-workflow.js` (the full brief for the remaining work). | |

## What is left to do before it can be used

1. **Fit the structured forms to the new programme.** The website was rewritten from the printed invitation (three
   days, seven events, one venue: see `docs/CONTENT.md`). The forms for dates, events and names in
   `admin/js/lib/model.js` still describe the old page: 17 of its 22 page checks fail on the new one. The generic
   "every text on the page" editor, questions, drafts and publishing do work on the new page (45 of 45 checks in those
   groups). The brief for this work, including an adversarial test of every field, is `reports/realign-workflow.js`;
   the content writers' notes are in `reports/what-the-new-programme-needs-from-the-admin.md`. The page already carries
   the `data-ev="…"` markers that work began to add.
2. **Put it back into the website** (all described in `admin-final/docs/ADMIN-MERGE.md` and `ADMIN-HOOKS.md`):
   - copy `admin-final/admin` to `admin/`, `admin-final/js/content` to `js/content/`, `admin-final/tools/*` to `tools/`,
     `admin-final/docs/*` to `docs/`, `admin-final/content.json` to `content.json`;
   - add the loader back as the first line of `src/sections/opener.html`:
     `<script type="module" src="js/content/boot.js"></script>`
   - add the link back at the end of the footer note in `src/sections/finale.html`:
     ` <a class="link" href="#admin">Admin</a>`
   - the other hooks are still in the website's code and do nothing while the loader is absent (`window.__content` in
     `js/main.js`, `js/world/toolkit.js`, `js/ui/invitation.js` and three islands). Apply the four newer hooks
     (2c, 2d, 7e, 7f) from `ADMIN-HOOKS.md`;
   - build with `ADMIN=on` (`tools/build.mjs` ships no admin files without it).
3. **Decide where it publishes.** Publishing commits `content.json` to the site's own GitHub Pages repository, so the
   site must live in a repository of its own, and someone creates a GitHub key once (the portal walks through it).
   `admin/config.json` still has no owner or repository name.
4. **Sign-in.** The user name is `admin`. The password the owner chose is not written in any file here; only its
   scrambled check value is, in `admin/auth.json`. Make a new one with
   `ST_ADMIN_PASS=<password> node tools/admin-auth.mjs`. The chosen password is short: change it to a longer one in
   the portal before a publishing key is shared between devices.

## Never tested

A real phone and its keyboard, Safari, Firefox, a screen reader, the real GitHub, and the portal inside a claude.ai
artifact (publishing cannot work there).
