# Srinivas & Thapaswini: wedding website

This branch holds a different project from the rest of this repository: the wedding website for Sai Srinivas Kotha and
Thapaswini Kapalavai (Sunday 14 February 2027, Samrajya Resorts, Vijayawada). It shares no history with `main`, is not
deployed by anything here, and should not be merged.

It lives here only because the session that built it could push to this branch and could not create a repository of
its own. To give it a proper home, create a new public repository, copy `source/` into it, and publish `site/` with
GitHub Pages (see `source/README.md`).

| Folder | What it is |
|---|---|
| `site/` | the built website, self-contained. Open `site/index.html` through any static host. Older script and style files are kept beside the current ones on purpose, for visitors holding a cached page. |
| `source/` | the project it is built from: sections, styles, scripts, the 3D world and the build tools |
| `source/paused-admin/` | an admin portal for editing the page, built and then paused at the owner's request. It is not part of the site. `RESUME.md` there says how to pick it up. |

The facts on the site (names, dates, times, venue) come from the printed invitation and are written down in
`source/docs/CONTENT.md`.
