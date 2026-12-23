# Srinivas & Thapaswini

The wedding website for Sai Srinivas Kotha and Thapaswini Kapalavai. Sunday 14 February 2027, Samrajya Resorts, Vijayawada.

A scrolling isometric world: six small 3D islands (the temple hill, the Meet & Greet, Saturday's Haldi, Mehendi and Sangeeth, the wedding, the
reception and a night sky) joined by a river, with the invitation, the three-day programme, travel notes and questions in between.

## Change the words

Every section is a plain HTML file in `src/sections/`. Edit the text there.

| What | File |
|---|---|
| Names, date, opening line | `src/sections/hero.html` |
| The invitation and countdown | `src/sections/invitation.html` |
| Meet & Greet (Fri), Haldi, Mehendi & Sangeeth (Sat), wedding, reception (Sun) | `src/sections/sangeet.html`, `haldi.html`, `wedding.html`, `reception.html` (the file names are from the first draft of the programme) |
| The programme at a glance | `src/sections/glance.html` |
| Getting to Vijayawada | `src/sections/travel.html` |
| Questions | `src/sections/faq.html` |
| Closing | `src/sections/finale.html` |

The names, dates, times and the venue come from the printed invitation and are written down in `docs/CONTENT.md`.
An admin portal for editing the page without touching files was built and then paused at the owner's request;
it is not part of the site. Everything needed to resume it is in `paused-admin/` (start with `paused-admin/RESUME.md`).

## Run it

```bash
node tools/serve.mjs          # http://127.0.0.1:4173  (no install step)
node tools/smoke.cjs          # loads every stop and checks for errors (needs Playwright)
```

## Publish

```bash
SITE_URL=https://<user>.github.io/<repo>/ node tools/build.mjs pages   # writes dist/pages
```

`dist/pages` is a self-contained static site. Push its contents to the `gh-pages` branch, or upload it to any static host.

## How it is built

No framework and no install step for development: plain ES modules, [three.js](https://threejs.org), [GSAP](https://gsap.com) and
[Lenis](https://lenis.darkroom.engineering), all vendored in `vendor/`. Fonts are Bricolage Grotesque, Figtree and Anek Telugu
(SIL Open Font License). The architecture is described in `docs/BRIEF.md` and `js/world/README.md`.

Visitors with reduced motion turned on get still scenes, and the page works without WebGL and without JavaScript.
