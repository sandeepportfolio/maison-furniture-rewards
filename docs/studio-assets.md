# Studio Assets: the component library at /studio/assets

A wall of live, animated pieces. Visitors recolor one and copy it as a prompt, as
HTML or as a React component. It is served by `studio-assets/index.js`, which
`server.js` mounts. There is no build step: the module reads the files at boot. The one
exception is the desktop frame, which is drawn ahead of time (see The desktop frame).

The same page is published at regentstudio.dev/assets. That site is a static copy, made from
this repository's `main` by the `regent-studio` repository.

It has three rooms. **Glass** is `/studio/assets`, **Flat** is `/studio/assets/flat` and
**Soft** is `/studio/assets/soft`. Each has its own page, opening and data file, so one never
downloads the others. A shelf picks its room with `"room": "flat"` in `shelves.json`, and its grid with `"layout"`:
`quilt` (the default, tiles of four sizes), `kit` (the same, with no seams) or `icons`. A piece lives at
`/studio/assets/<id>` whichever room it is in.

| Path | What it is |
|---|---|
| `studio-assets/pieces/<shelf>/<id>.html` | One piece. The file is the code people copy |
| `studio-assets/shelves.json` | Shelf names, blurbs, grounds, the order of pieces and how each is said |
| `studio-assets/index.js` | Routes, server rendering, caching, layout |
| `studio-assets/ai.js` | What AI tools read: markdown, the shadcn registry, `llms.txt`, the MCP server |
| `studio-assets/kits/<kit>.md` | The written rules of each UI kit. Visitors copy them and AI tools read them |
| `studio-assets/site/` | Page template, styles, browser code, fonts |
| `studio-assets/shell/` | Draws the desktop frame with Astryx. Run by hand, its output is committed |
| `studio-assets/site/prompt.js` | Builds the prompt, HTML and React text. Used by server and browser |
| `scripts/studio-iso.cjs` | Drawing kit for isometric glass, used by Glass scenes and both filter shelves |
| `scripts/studio-assets-dev.cjs` | Local preview on port 4180. Never touches Guesty |
| `scripts/test-studio-assets.cjs` | Checks every piece against the rules below |

## The design

The sentence is the interface. The page opens on one line, "Add a glass stack to my
site, in coral on sky blue, moving steadily.", and its words are the controls: press
one to change it, and the piece changes with it. The same sentence is what gets
copied, and it stands in the editor above the controls.

**On the wall a piece works in place.** Its buttons, fields and sliders do what they do on a real
site, and nothing covers them. The name of a piece and its own **Customize** button open the editor.
A press that just misses a part does nothing: it must never throw anybody into the editor. Only a Glass piece
with nothing to press in it, like a loader or a background, opens by a press on it as well (`hands` in `index.js`).
Every tile carries that button and a Copy button, on every screen: under the piece on both kits and
in Glass, and as a sign in the corner of an icon. After a press on a part of a piece the page must
still be the wall.

**The editor keeps the piece in sight.** The piece and the control for it are on the screen together, on a
phone too, so a change shows while the finger is still on it. The code is a page of its own on a
phone and the end of the panel on a desktop.

- No house color. Each piece brings its own ground from `GROUNDS`, and `inkOf()` in
  `prompt.js` works out readable text for any ground, including a visitor's own.
- Four typefaces, served from `site/`: Schibsted Grotesk for the page and the Bright kit,
  Funnel Sans inside the glass pieces, Mona Sans in the Slab kit, Google Sans Flex in the
  Signal kit. Their license is in `site/OFL.txt` and is part of `/studio/assets/licenses.txt`.
  Mona Sans has a reserved name, so its file must stay exactly as Google Fonts serves it.
- Below 1000 px, every shelf closes without a hole at 2, 3 and 4 columns. `fitSizes()` in `prompt.js`
  resizes a few tiles to make that true, on the server and again in the browser for search. Neighbors should not share a ground; the
  order in `shelves.json` was chosen for that.
- One color on every piece: `partner()` in `app.js` picks the second color that goes with it, and `clearOf()` moves a ground or a surface
  that would swallow it. So the color somebody tries can be seen on every tile.
- A low piece is drawn larger on the strip of the opening (`--b0`, `--b1`), or it would stand there with blank space above and below.
- In `shelves.json`, `say` gives the words for a piece in the sentence ("a folding map
  button"). Without one, the page uses the piece's name and the shelf's `noun`.
- The share images are `public/images/studio/share-studio-assets.png` and `share-studio-assets-flat.png`, 1200 by 630.
- The logo has two forms, both in `public/images/studio/`. On a light ground that never changes, use `regent-mark.svg`, the mark alone. On a dark ground, or one that changes color like the library's header, use `regent-icon.svg`, the mark on its own light tile, because its blue disappears on dark. `favicon.svg` picks between the two by itself. `apple-touch-icon.png` is square on purpose: the phone rounds it.

## On a phone

- **Nothing floats over the wall.** There used to be a bar for "the piece in front of you". It lay on the
  buttons of the pieces, so it is gone, and what it did is on the tiles and in the editor. Think twice before
  pinning anything there again.
- **The strips around the Dynamic Island and under Safari's bar.** iOS 26 ignores `theme-color`. It takes the color of the
  topmost fixed or sticky thing at the middle of that edge, if it is at least 90% as wide as the screen and taller than
  10 px. Two traps:
  - **It remembers.** Once such a thing has touched the bottom edge, even for a moment, its color covers the page under Safari's
    bar for as long as that thing is visible. So nothing on the wall may be 90% wide and pinned near the bottom: the bar of
    shelves, which lies there on the first screen, is an 88% core (`.bar`) with full-width paint inside (`.bar-in`).
  - **A layer as large as the screen does not count,** the color from before stays. So the opening, the wall and the editor lend the
    edge a thin strip each: `.lid`, `.bar-lid`. They must be the topmost thing there.
- **A page that has just opened.** Until Safari has looked at the edges it shows the page's own color behind the Dynamic Island. So
  the page wears the color of its opening from the first byte (`--page-edge` on `<body>`), `wearEdge` in `app.js` keeps it the same as
  what is at the top, and the white between the parts is painted over it. Anything at the top of a page starts below
  12 px, or the strip cuts it off.
- To see it without an iPhone: a `WKWebView` on macOS 26 with `obscuredContentInsets` paints the same strips
  (`WKColorExtensionView`), with the feature `TopContentInsetBackgroundCanChangeAfterScrolling` turned on for the top.

## A visitor in a hurry

Nobody waits for a page, presses once and reads the answer. The page and the pieces count on all of this:

- **They press before the page is ready.** `early.js` keeps the last press made before `app.js` was there. The button shows that it
  waits, and `app.js` carries the press out (`RSAKept`). Only copying cannot be done late: a browser copies while a button is
  being pressed and at no other time, so a note asks for one more press.
- **They press twice.** The second press of a double press lands on whatever has just come up under the finger: a Close button, a
  color, a link. `swapped()` in `app.js` drops a press that comes within 450 ms and finds something new there. A piece does the same
  for 350 ms where a press puts another part in its place. A stepper counts every press, however fast they come.
- **They press what they see only half of.** A chip that the edge of its row cuts off comes into full view when it is pressed (`chip-shelf`). The row
  does that with its own `scrollTo()`. `scrollIntoView()` would move the page as well, even while the piece only plays its demo.
- **They go back.** Opening a piece, a search and "Saved" are steps in the history, and each step remembers its own place on the
  wall. A browser puts back an older place of its own, after `popstate`, so `history.scrollRestoration` is `manual` for that moment.
- **They turn the phone.** Safari keeps the old layout for a while although the media queries have changed. A hair of padding
  on `body`, one frame later, makes it look again.
- **They come back later.** An iPhone takes the WebGL context from a page in the background. A piece that has one listens for
  `webglcontextlost`, with `preventDefault()`, and builds itself again on `webglcontextrestored`. And every browser puts old
  ticks and words back into the fields of a page, which a piece knows nothing of. So the code people copy has `autocomplete="off"` on
  them (`forgets()` in `prompt.js`).
- **They press Escape.** The editor is a dialog, so Escape closes it. A piece that goes back a step of its own with Escape calls
  `event.preventDefault()`, and only when there was a step to go back.
- **They read large type.** With larger text, or a zoomed page, the buttons of a tile and of the opening go under each other. Nothing
  has a fixed height that holds words. A copy button keeps its width while it says "Copied" (`flash()`), so nothing beside it jumps.

## The desktop frame

From 1000 px wide, the page has a top bar with the search in the middle, a side bar with
every shelf, a short opening that says what the page is, three steps, and shelves in even
rows. Below 1000 px it keeps the sentence as its opening, with the bar of shelves.

- The frame is made of [Astryx](https://github.com/facebook/astryx) components: `AppShell`,
  `TopNav`, `SideNav`, `TextInput`, `Button`, `Heading`, `Text`, `Kbd`. `studio-assets/shell/shell.tsx`
  lays them out and `theme.ts` gives them the library's typeface and ink.
- `cd studio-assets/shell && npm ci && npm run build` writes `site/shell.json` (the markup) and
  `site/shell.css` (only the Astryx rules that markup uses). Commit both. Visitors get plain HTML
  and CSS, never React. Its packages are not in the main `package.json`.
- Words in double braces are filled in by `index.js`, so names and counts always match `shelves.json`.
  A new shelf needs an icon in `icons` in `shell.tsx`; without one it gets a plain grid.
- `shell.css` loads only from 1000 px. Our own desktop rules are in the Desktop part of `app.css`.
  Astryx sits in cascade layers, so any rule outside a layer wins over it.
- There are two search boxes, one per layout. `app.js` keeps them the same. The controls for the
  whole wall (color, pause, saved) are in the side bar.
- Search reads a piece's name, sentence, tags and the title of its shelf. The `find` words of a shelf count only when nothing
  else is found, or every piece on it would answer to the name of one. The words of the other rooms are fetched with the
  first search, and a line under the results says what those rooms have.
- A text field that is full says so ("20 of 20"). `max` on the control sets the limit, 60 letters without it.
- `widePlaces()` in `index.js` picks which pieces take two places at each number of columns, so
  every glass shelf ends on a full row.
- Icon shelves stand in 3, 5, 6 or 8 columns. When five columns would leave the last icon alone in its row, the shelf has the class
  `four` and takes four or six there. The dark ones among the soft icons are spread for all of these widths: move one, and look again.
- In a low window the rows of the side bar stand closer together, so "Pause motion" and "Saved pieces" stay in sight down to 625 px. Lower still, a shade
  along the edge says that there is more.
- In the editor a desktop shows every control at once, beside the piece. A phone has a row of tabs under the piece and
  shows the control of the chosen tab.

## Caching

- Page HTML: `max-age=0, must-revalidate` with an ETag, so a deploy shows at once
  and a repeat view is a 304. It is never `no-store`, which would break Back.
- Everything else sits under `/studio/assets/_/<hash>/` and is immutable for a year.
  Every file has a hash of its own, so changing a piece never makes anyone fetch the fonts
  or the other room again.
  An old hash still answers, uncached, so a tab left open over a deploy keeps working.
- A visitor's edits, saved pieces and color live in `localStorage` under
  `regent-studio-assets`. Nothing is sent to the server.
- **A link never overwrites a visitor's own version.** The address holds what was changed (`?c1=…&ground=…`). Who opens it sees the version of the
  link, their own is kept, and a note leads back to it ("Show mine"). It becomes theirs only when they change something or say so.
- `early.js` runs before the first paint, on every page. When the address or `localStorage` has another look for the piece, it keeps the piece
  hidden until `app.js` has dressed it, so nobody sees the old colors flash. It gives up after three seconds. It also keeps a press
  that comes too early (see "A visitor in a hurry").

## Rules for a piece

The file is a JSON comment, one `<style>`, the markup, and at most one `<script>`.

```html
<!--
{
  "name": "Pull cord",                     2 to 26 characters, plain words
  "about": "One sentence: what it is.",
  "motion": "One sentence: how it moves.",
  "notes": ["Optional build notes that go into the prompt."],
  "tags": ["words", "people", "search"],
  "size": "s",                             s 1x1, w 2x1, t 1x2, l 2x2 on the wall
  "frame": [260, 180],                     natural size in px of the box it needs, or "fill": true
  "least": 340,                            only when the design goes wrong in less room, see rule 13
  "ground": "blush",                       a name from GROUNDS in index.js, or a hex
  "webgl": true,                           only for WebGL
  "controls": [
    { "var": "--c1", "label": "Cord", "type": "color", "role": "main" },
    { "var": "--c2", "label": "Lamp", "type": "color", "role": "accent" },
    { "var": "--size", "label": "Size", "type": "range", "min": 40, "max": 90, "step": 1, "unit": "px" },
    { "var": "--speed", "label": "Speed", "type": "range", "min": 0.25, "max": 2.5, "step": 0.05 },
    { "var": "--align", "label": "Side", "type": "select", "options": [{ "value": "start", "label": "Left" }] },
    { "key": "label", "label": "Label", "type": "text", "max": 24 }
  ],
  "demo": { "hover": ".pull-cord-btn", "every": 2400 },
  "credit": { "by": "Name", "url": "https://…", "license": "MIT", "copyright": "Copyright (c) 2023 Uiverse.io" }
}
-->
```

(The notes on the right are for reading here. The real comment is strict JSON.)

1. **Scope.** The outer element has class `<id>`, and every selector starts with
   `.<id>`. Child classes are `<id>-part`. Keyframes, SVG ids and `@property`
   names start with `<id>` too, so ten pieces can share one page.
2. **Settings.** Every control's variable is declared with its default in the
   first `.<id> { }` rule. Colors are six-digit hex. Derive shades with
   `color-mix()` so the piece still looks right in any color a visitor picks.
   Where words change from dark to light with the color under them, the switch is steep: `clamp(0, (.58 - l) * 9999, 1)`. With 99 a
   color near the limit gets gray words on gray.
   Durations are `calc(3s / var(--speed))`. Three to six controls, seven at most on an icon or a soft piece.
3. **Text controls** point at an element with `data-edit="<key>"` holding only text.
4. **Already moving.** A piece is alive on the wall before anyone touches it, by
   looping or through `demo`. `demo` plays the real interaction: `hover` toggles the
   hover state, `cycle` walks it along a list, `toggle` flips a checkbox or steps
   radios, `click` clicks, `type` fills a field (`"type": ".x-input", "text": ["…"]`).
   Kit pieces use `play` instead (see Flat UI kits).
5. **A finger as well as a mouse.** Most visitors have a phone, where nothing can be pointed at.
   - Whatever pointing at a piece does, a press must do too. Copy the few lines in `door-sign.html`.
   - Hover styles stand in `@media (hover: hover) { … }`, or they stick after a tap. (The wall finds them there and
     plays them, see `ghost` in `app.js`.)
   - The first rule of a piece with controls has `touch-action: manipulation`, or a double press zooms the page. A part that is dragged
     sideways has `pan-y`, and only one that is dragged every way has `none`.
   - What is pressed has `user-select: none` (and `-webkit-`), or a long press marks its words.
   - A field has type of at least 16 px on a touch screen (`@media (pointer: coarse)`), or an iPhone zooms in on it.
   - A dial takes `touchstart` away from the page (`preventDefault()`, with `{ passive: false }`) only on its rim. From the middle a finger
     scrolls the page, and a tap still counts.
   - A number in a round dial stands in its very middle, and the words above and below it are equally far from it. Measure the ink in a picture, not the
     boxes. Two lines without one above are placed in the middle together.
   - A number that rolls moves its reel by a tenth of the reel (`translate: 0 calc(var(--n) * -10%)`), never by the height of a line in px. The site shows
     pieces larger or smaller, Safari rounds the height of a line then, and the digits no longer stand in one row.
   - Every press has an answer that can be seen, and an area of about 44 px in the app kits, 24 px at the very least.
6. **Cheap motion.** Animate `transform`, `opacity`, and small `clip-path` or
   `background-position` changes. Never `transition: all`, never an animated blur.
7. **Scripts** start with `document.querySelectorAll('.<id>').forEach(root => {`, find
   everything inside `root`, listen only on `root` or its children, and end any
   `requestAnimationFrame` loop when `!root.isConnected`. Read settings from
   `getComputedStyle(root)` a few times a second, so edits show while it runs.
   The library shows a piece larger or smaller than it is, so a drag is measured in the piece's own pixels: multiply by
   `box.offsetWidth / box.getBoundingClientRect().width`. A list that the script scrolls has `overflow-anchor: none`, or the browser
   scrolls it as well. To build something whole, without its entrance: `root.getAnimations({ subtree: true }).forEach(a => a.finish())`.
   In the library `document` is a small stand-in: it finds things inside the piece, creates elements, and knows `fonts`, `hidden`
   and `activeElement`. Its `addEventListener` does nothing, so a listener on the whole page would work in the copied code only.
8. **Calm version.** A `prefers-reduced-motion` rule leaves a finished, good-looking still.
9. **Real controls.** Buttons are buttons, fields have labels, icons are drawn inline. The keyboard never loses its place, or the next press on the
   space bar moves the page by a whole screen:
   - A button that goes away when it is pressed hands the focus to what takes its place, with `focus({ preventScroll: true })`, and only when it
     had it: `root.getRootNode().activeElement === button`.
   - A button that is off for a moment says so with `aria-disabled="true"` and does nothing. `disabled` would throw the focus out.
   - A field that is `readOnly` for a moment lets the space bar through to the page, so it holds it back:
     `if (event.key === ' ' && field.readOnly) event.preventDefault()`. The test asks for that line.
10. **Nothing from outside.** No images, fonts, libraries, links or brand logos.
   Borrowed work must be MIT, ISC, BSD, Apache-2.0 or CC0, with `credit` filled in.
11. **Size.** Under 12 KB, 26 KB for isometric scenes, 32 KB for filters, 26 KB for flat kit pieces,
    32 KB for soft ones (34 KB for a whole flow), 6 KB for flat icons, 9 KB for soft ones. The test knows the exact numbers.
12. **Filters.** The count is worked out from the piece's own sample data, never typed in.
    Choices that would give nothing are visibly unavailable. Everything applied can be
    removed one at a time and all at once. App filters have 44px targets, dashboard
    filters at least 24px. Controls work by keyboard, and the demo stops when used.
13. **It fits every page.** The library shows a piece in the size that suits it. The copied code lands on somebody's page, which has 288 to
    361 px for it on a phone.
    - A piece gives way by itself (`width: 100%` and a `max-width`), or its first rule has `width` and `height` in px. When that is more than
      288 px, `code()` and `react()` in `prompt.js` put two boxes around it, `<id>-fit` and a `div` in it, that make the whole piece smaller with its place.
      In full size they change nothing. The outer one is a grid with one column, `minmax(0, 600px)`: only so does a place that takes its width from what is in
      it (a card in a centered row, a column of `1fr`, a table) see something that needs nothing and would like 600 px. One box alone pushed such places open, and a
      grid that is its own container has no width at all in Firefox, so the piece was gone.
    - A piece that gives way only down to a certain width says so in its head: `"least": 340`. Below it the same boxes take over. The soft pieces with a dial, a
      keypad or two columns have it. Without it days were cut off and words lay on buttons.
    - Nothing in a piece makes the page wider. Whatever reaches past its right edge does, even at `opacity: 0`, clipped, or moved there by a transform, and then
      the whole page can be pushed sideways with a finger. `contain: layout` on the outer element makes all of that mere paint. The inner box has it, and so has every
      smaller piece with a shadow or a part that flies off. (What an svg with `overflow: visible` or a `box-shadow` paints never counts.)
    - Firefox forgets that for parts with `position: absolute` directly in that element, as soon as one of them moves. So the part that reaches far (the knob of a
      slider, a notice that flies off) stands in a box of the normal flow, `position: relative; height: 100%`, in the same place.

## Look at it in the Safari people have

Playwright's WebKit is newer than the Safari on a Mac or an iPhone, and Chrome forgives things that Safari does not. On
26 December 2026 the whole library stood on its head in Safari 26.2 while every check here was green. So look at a change in the
Mac's own engine as well: a `WKWebView` in a small Swift program is enough and needs no Xcode. What it has taught us:

- **`atan2()` with a relative length is wrong in Safari up to 26.2.** It takes the degrees for radians as soon as `cqw`, `svh`, `vw`, `em` or a
  percentage stands inside. The page works out the scale of every piece with `tan(atan2(a, b))`, so only pixels and registered lengths
  (`@property … syntax: "<length>"`) go in there. A registered length grows with the page zoom (Cmd and +) and a plain `1px` does not, so next to
  one stands another: `atan2(var(--w), var(--one))`, with `--one: 1px` set on the element. The test refuses anything else.
- **`@property` counts for the whole document**, shadow roots included. A name that `app.css` or a kit registers must not be the name of anything
  in a piece (the test looks for it): `--rim`, registered on the page as "not handed down", left the switch "Day and night" an empty pill.
- **A variable on `<html>` is expensive in Safari**: it works out every shadow tree on the page again, 100 to 180 ms on a desktop. What changes
  while somebody looks (`--page-edge`, the color behind the movement into the editor) sits on one element and is not handed down, or is set
  straight on the part it belongs to.
- **A preloaded file and its `fetch()` must ask alike in Safari.** `<link rel="preload" as="fetch">` without `crossorigin` and
  `fetch(url, { mode: 'no-cors', credentials: 'include' })` share one request in every browser. With `crossorigin` Safari loads the whole
  catalog twice.
- **Zoom counts some sizes twice.** Font sizes in `vw`, `svh`, `cqw` or `cqh` do, and so does a registered length used as it is. `app.css` turns them
  into plain numbers first: `tan(atan2(var(--cqw), var(--one))) * 1px`. A `@container` rule compares zoomed pixels, so on the page its limits are in `rem`.
- **`position: sticky` lands in the wrong place inside a scaled box.** Pieces are scaled, so they do not use it. `bright-chat.html` shows
  the other way: the box lies over the thread, and the thread leaves room for it.
- **`A:has(D) B` stays as it was after a press, inside a shadow root.** The wall and the editor show every piece in one, so a checkbox was checked and
  nothing looked different. Safari does follow when one of the two is a direct child (`A:has(> D) B`, `A:has(D) > B`), when the rule styles A
  itself, and when A sets a variable (`A:has(D) { --on: 1; }`) that its parts use. The test refuses the rest.
- **`A:has(#x:empty) B` stays as it was too, even on the page itself,** once something is put into `#x`. The parts are painted and take no press. A class
  set by the script does not have this problem. After a change to `:has()` rules in `app.css`, press through the page in the Mac's own engine.
- **The pressed look needs a listener on an iPhone.** `:active` shows only on a page that listens for `touchstart`. Our page does, and `code()` in `prompt.js`
  gives a copied piece an empty one. A tap is over in about 80 ms, so the way back from a pressed look takes a little longer than the way in.
- **A press is lost when the words under it are written again.** `button.textContent = 'Pause'` puts in a new text, even when it says the same. When that
  happens between press and release, no click comes. So write only when the words differ, and change the text itself: `button.firstChild.data = words`.
- **Dragging marks words.** A selection begins on a dragged `div`, `span` or `svg` even with `user-select: none`, and then takes in every word the mouse passes,
  far outside the piece. Every dragged part says no: `part.addEventListener('selectstart', event => event.preventDefault())`. In a card that is all
  `user-select: none` the first selection begins outside, where the part never hears of it. There the part takes the press itself:
  `part.addEventListener('mousedown', event => { event.preventDefault(); part.focus({ preventScroll: true, focusVisible: false }); })`, but never on a part
  that holds a text field. The test asks for one of the two. On our own pages `app.js` keeps every press on a piece from marking anything.
- **The ring for the keyboard shows after a press with the mouse.** Safari does not focus a button or a slider that is pressed, so scripts move the focus there. On a
  freshly opened page Safari then draws the ring, as if somebody had used the Tab key. Everything that answers a pointer says
  `focus({ preventScroll: true, focusVisible: false })`. Look at it on a new page: after the first click on anything that takes the focus the ring no longer shows.
- **The page runs away under a drag.** While a dragged part is held near the edge of the window, Safari scrolls the whole page, as if words were being marked.
  Only a refused `mousedown` stops that, so the line with `mousedown` above is the better one for everything that is dragged.
- **A finger is held where `touch-action: none` lies.** Give it to the handle, not to the whole field, or nobody can scroll past the piece. The page around
  a list that scrolls goes on when the list has reached its end, so a list has no `overscroll-behavior: contain`.
- **A running animation keeps the size it began with** when the size comes from a variable that changes. Start it again, or animate `scale`.
- **A `counter()` stands still** when its number comes from an animated variable. Write the number by script.
- **A text keeps the first width it is measured with.** Pieces are built before they are seen, and a hidden one has no width, so a text sized in `cqw` stayed
  a sliver. `Preview.sync()` lays every piece out once before it hides it.
- **What `scale()` enlarges is blurred.** Safari draws every part with frost, depth or motion at its own size and enlarges the finished
  picture. In the editor on a desktop a piece is up to 2.7 times as large, and on the wall of a large window up to 1.6, so there it is drawn
  large with `zoom` instead (`.sharp` in `app.css`). `index.js` picks the pieces that can bear it, which is nearly all of Glass and the soft icons:
   - the styles know no container, and mix no `%` with `px` in a gradient (`calc(100% - 9px)` stays 9 small pixels; write it in `%`),
   - no `<svg>` hands a line width down to its parts, because that one comes out too thick: `stroke-width="…"` stands on the path or the group,
   - the script takes places from `getBoundingClientRect` only. Safari 26 gives those in the pixels from before the zoom, and `app.js` turns them into the
     ones on the screen. Safari 27 gives the ones on the screen by itself, so `app.js` measures which kind it has. `offsetWidth` and its like are the piece's
     own pixels in both.
  Inside a drawing Safari counts the zoom twice, and `shadow.css` takes it out again.
- **A field that a transform moves loses its words.** Move it with `left` and `top`. A layer of its own (`will-change`) helps too, but puts everything that
  lies over it on layers as well, and those are blurred when enlarged.
- **A dash needs two numbers.** With `stroke-dasharray: 100` and a negative `stroke-dashoffset` Safari draws it in the wrong place. `100 100` is right.
- **Safari scrolls to the letter being typed,** and counts `scroll-padding`, so the page crept up with every letter in the search. While a search field
  has the focus the page has none, and the shelves keep their distance with `scroll-margin-top`.
- **Look at both Safaris.** Playwright's WebKit is a newer Safari than the one most people have. What is repaired for the old one has to hold in the new one too, so a
  repair asks what the browser does (`CSS.supports`, or a measured box), never which browser it is.
- Playwright's own pictures of WebKit flatten 3D, so the back of a card looks mirrored there. That is the picture, not the piece.
- **And in Firefox.** All 400 pieces were used there on 26 December 2026. Its pictures leave out `backdrop-filter`, so the glass looks as if it had no blur. Record a
  video (`recordVideo`) and look at its last frame instead: that one comes from the screen, and the blur is there.

## Flat UI kits

Three kits, **Slab**, **Bright** and **Signal**, each a shelf of components that belong
together. `studio-assets/kits/<kit>.md` holds a kit's rules for color, type, shape and motion.
It is what visitors get from "Copy the style", what `/studio/assets/flat/<kit>.md` and the
`get_style` tool return, and what to read before adding a piece. These are components for
websites and apps in general. Nothing here is a watch screen or a phone mockup.

- **Shell.** The id starts with the kit's name (`slab-sales`). The outer element has
  `container-type: inline-size`, `width: 100%` and a `max-width`, and names the kit's typeface
  first in `font-family`. It fills whatever column it is put in and lays itself out with
  `@container` rules, never `@media (min-width)`. Its inner element holds the design.
- **Frame.** `"frame": [w, h]` is the box on a desktop wall, up to 340 by 240 for `s`, 700 by 240
  for `w`, 340 by 580 for `t`, 700 by 580 for `l`. `"phone": [358, h]` is the box on a phone, up to
  660 high. The piece must fill both exactly and look composed in each, so both are pictures
  to check, not numbers to guess.
- **Settings.** `--c1`, `--c2`, `--surface` and `--speed`, then up to two texts. Text color is worked
  out from the lightness of what is under it, so any color a visitor picks stays readable.
- **Flat.** No shadow, border, gradient, glow or blur. No uppercase, monospace, emoji or sparkle.
  The only `box-shadow` allowed is a solid ring, `0 0 0 3px`.
- **It works.** Every number on it is counted by the script, every control does its job by
  mouse, touch and keyboard, and pressing things in any order never leaves it broken.
- **Demo.** `"demo": { "play": [...], "every": 1100 }`. The site draws a pointer and does each step
  as a real event on the real control: `{"press": ".x"}`, `{"type": ".x-input", "text": "…"}`,
  `{"drag": ".x-a", "onto": ".x-b"}` (or `"by": [120, 0]`), `{"slide": ".x-range", "to": 80}`,
  `{"hold": ".x", "ms": 1400}`, `{"key": "ArrowDown", "on": ".x", "times": 2}`, `{"wait": 900}`.
  `"ms"` sets how long a step takes and `"then"` how long to rest after it. The list repeats, so the
  last step must lead back to the first. It stops at the first real touch. The script must
  not check `event.isTrusted`, and may call `setPointerCapture` only inside `try`.

## The soft kit

One kit over three shelves, `soft-screens` (whole flows), `soft-controls` and `soft-cards`, plus
`soft-icons`. The look is neumorphic: one sheet of material, lit from the top left, by day `#f3f2ee`
and by night `#151518`. `studio-assets/kits/soft.md` holds its rules. The frame, demo and "it works" rules
of the flat kits apply here too. What is different:

- **One kit, several shelves.** Each shelf carries the same `"kit": { "id": "soft", … }`. "Copy the
  style" gives the whole kit from any of them.
- **One surface.** All shades come from `--surface` by relative color, in lines the test compares
  letter by letter (`--day` is 1 on a light sheet and 0 on a dark one). List the light shadow
  first, then the dark one: the first is painted on top and stays clean. The patterns are
  `soft-onboarding.html` and `soft-code.html`, measured from the reference videos.
- **The page melts in.** `"ground"` equals `--surface`, and the wall behind a piece always has the color
  of its card (`melt` in `ROOMS`). A piece on another surface than the shelf brings a panel along
  (`.solid`). Nothing with a shadow may be clipped.
- **Day and night.** A flow has a switch above its card. It sends `ground` with `{ color, x, y, ms }`, and the
  site spreads the new color over the tile behind it from the same point and at the same pace.
- **Words in the accent** have `color: var(--say)`, which is `--c1` kept at a distance from the sheet. A pale accent on a pale sheet is fine for a
  ring or an icon and hard to read as a word.
- **Settings.** `--c1`, `--surface`, `--depth`, `--round` (Corners) and `--speed`, then up to two texts. Every radius is
  `calc(18px * var(--round))`. A round thing stays round, so a dial or a knob leaves `--round` out when nothing else is left.
- **Frame.** A flow is 340 by 620, the switch included. The rest is as in the flat kits.
- **Rows.** The order in `shelves.json` leaves no hole at 2, 3 and 4 columns.
- **Icons.** Ids start with `soft-icon-`. The button is the dial, `--size` scales all of it, and the drawing
  comes alive once when it is switched on.

## Icons

Two shelves of the flat room share one family. `moving-icons` play a short move and rest.
`switch-icons` are buttons with two states. The patterns are
`pieces/moving-icons/icon-bell.html` and `pieces/switch-icons/icon-menu.html`.

- **One rule for color.** The part that moves is the part in `--c2`. Everything else is
  `--c1`. The two must both be easy to see on near-white, on near-black, and on each other.
- **Drawing.** One svg on a 24 by 24 grid, `--weight` 2.5, round ends and joins. Start from
  the Lucide drawing (ISC) and fill in `credit`: Lucide's own icons are ISC, "Copyright (c)
  2026 Lucide Icons and Contributors". Those it took from Feather (listed in its license) are
  MIT, "Copyright (c) 2013-present Cole Bemis". Closed bodies take
  `fill: currentColor; fill-opacity: var(--fill)`, so one slider goes from line to solid.
  Check it at Fill 0, .5 and 1: a detail that would vanish in a solid body belongs in `--c2`.
  Icons with no closed body leave out the Fill control.
- **Shape of the file.** `"frame": [120, 120]`, `"size": "s"`, `"ground": "mist"`, id and class
  `icon-<name>`, under 6 KB. The test compares the shell.
- **Moving.** The move is one keyframe run of 600 to 1100 ms on `.is-on`, divided by
  `--speed`, that starts and ends at rest. The script is the one in `icon-bell.html`,
  unchanged but for the name. No `demo`: the icon plays itself.
- **What moves.** One part moves against another that holds still, about its real pivot. If the
  same keyframes would look fine on another icon, it is decoration: do it again.
- **Switching.** A `<button aria-pressed>` driven by transitions, so it can turn back half
  way. `"demo": { "click": ".icon-<name>", "every": 2200 }`. The label names the thing, not
  the state. No cross-fade between two drawings when one can become the other.

## For AI tools

| Address | What it gives |
|---|---|
| `/studio/assets/llms.txt` | Every piece in one plain list |
| `/studio/assets/<id>.md` | One piece: settings, HTML and React |
| `/studio/assets/<id>.txt` | The same prompt the Copy button gives |
| `/studio/assets/r/<id>.json` | A shadcn registry item, for `npx shadcn@latest add <address>` |
| `/studio/assets/r/registry.json` | The registry's index |
| `/studio/assets/flat/<kit>.md`, `/studio/assets/soft/soft.md` | A whole UI kit: its rules, then every piece in it |
| `/studio/assets/mcp` | MCP server with `search_assets`, `get_asset` and `get_style` |
| `/studio/assets/SKILL.md` | A skill file: `npx skills add <address>` |

A page address also answers in markdown when the caller asks for `text/markdown` ahead of
HTML, as Claude Code does. The "Open in" links in the editor are in `SEND_TO` in `app.js`
with the length each tool takes. Several are not documented by their owners, so every press
puts the whole prompt on the clipboard too.

Settings go in the address (`?c1=0f62fe&speed=1.5`) and pass through `clean()`, like the
editor's own share links. The MCP server is read-only, needs no sign-in and keeps nothing
between calls. It speaks the stateless 2026-07-28 protocol and the older ones that begin
with `initialize`. React output is made on the server by a small markup reader in
`prompt.js`, so keep pieces to plain, well-formed HTML. JSX drops the spaces at both ends of a
line, so a space between a word and a tag is written out (`{"9 "}<b>of 25</b>`). The style is given with
`dangerouslySetInnerHTML`: a server with React 18 writes `<style>{css}</style>` with `&quot;` and `&gt;` in it, so the piece came without
half of its style, and React then threw the whole page away. For the same reason it says `inert="inert"`, and the origin of a turn in a
drawing stands in `style`, not in the attribute `transform-origin`. After a change there, show every piece both ways and compare where
each word stands, and render it on a server with React 18 and 19.

Run `node scripts/test-studio-assets.cjs` after adding one, and look at it at
`http://localhost:4180/studio/assets?only=<id>` on a desktop and a phone width.
