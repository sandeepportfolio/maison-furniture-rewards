# The front of regentstudio.dev

The finished public pages of Regent Studio, and what they are made from.

| Folder | What it holds |
| --- | --- |
| `public/` | The finished files, exactly as a browser gets them, in the layout of `apps/site/public` in the regent-studio repository: `index.html` (the home page), `book/index.html` (the booking page), `_site/**` (pictures, fonts and icons, each with a fingerprint in its name). Whoever releases copies this folder there. |
| `src/` | The parts those two pages are put together from, and the scripts that do it. |

Nothing in this folder is served by bookwithregent.com, and nothing here changes that site.

## Making the pages again

```bash
cd studio-site/src
node assemble.cjs          # the home page's parts -> root/studio.html (in-between, not committed)
node make-site.cjs --check # packs ../public and runs the checks the release also runs
node serve-site.cjs        # http://127.0.0.1:3511 with stand-in answers for times, bookings and messages
node make-preview.cjs      # optional: a stand-alone copy in out/preview (relative paths, sample times, nothing sent)
```

`make-site.cjs` reads pictures, fonts and icons from this repository's `public/images/studio/` and writes
copies with fingerprinted names into `public/_site/`.

## The home page (`src/parts`, `src/pictures`)

- `parts/page.html`, `parts/style.css`, `parts/js/*.js` (joined in name order into one module).
- Seven scenes on one stage that fills the screen: start, websites, custom apps, AI automation, everything
  included, why so cheap, showcase. Inside the film nothing scrolls: the page is one screen and the film script
  (`parts/js/20-film.js`) moves it from rest to rest. One push of the wheel, one key or one swipe moves exactly
  one scene; a finger drags the film while it is down. So no browser bar slides in or out, nothing rubber-bands,
  and there is no browser snapping to depend on (that is what failed in Safari before).
- What follows the film (questions, the contact form, the footer) is a sheet that rises over the last scene and
  scrolls inside itself. A pull down or a push up at its top leads back into the film.
- The top and the bottom of the screen take each scene's colour (`EDGE` in the film script): the bar, the dock,
  the page background and the theme colour. A phone's browser tints its status bar, the space around a Dynamic
  Island and its own bar from those, so the page runs on under them without a seam.
- `pictures/apps`, `pictures/automation`, `pictures/included`, `pictures/pricing`, `pictures/showcase` are the
  moving pictures of five scenes; `pictures/menu` is the full-screen menu. Each is `component.html`,
  `component.css` and one function in `component.js` that returns `{reset, play, stop, seek}` (the menu:
  `{open, close, setCurrent}`).
- The showcase shows example designs from webild.io. They are Webild's templates and are labelled as examples.
- With reduced motion, without script, or where the words would not fit the window, the same content is an
  ordinary page that scrolls.

## The booking page (`src/book`)

- `book/page.html` is the page: an invitation that fills itself in beside three steps (a day, a time, your details).
- `book/demo.js` is the Studio's booking script (`public/js/studio/demo.js`) with this address's words and
  time-zone naming. Everything that decides is unchanged: the same calendar (`GET /api/studio/demo/slots`,
  `POST /api/studio/demo/bookings`), the same request key, one send per booking, the same answers when unsure.
  So both addresses share one set of times and one ledger.
- Times are shown in the visitor's own time zone, read from their device, and the zone is named in plain words
  ("Central Time"). A device that reports no zone, or only UTC, is shown Central time and can choose another.

## Links the pages rely on

`/book`, `/assets`, `/privacy`, `/sign-in`, `/admin`, `POST /api/messages`. The pages name no other site.
