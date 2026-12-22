# Studio Assets: the component library at /studio/assets

A wall of live, animated pieces. Visitors recolor one and copy it as a prompt, as
HTML or as a React component. It is served by `studio-assets/index.js`, which
`server.js` mounts. There is no build step: the module reads the files at boot.

| Path | What it is |
|---|---|
| `studio-assets/pieces/<shelf>/<id>.html` | One piece. The file is the code people copy |
| `studio-assets/shelves.json` | Shelf names, blurbs, grounds, the order of pieces and how each is said |
| `studio-assets/index.js` | Routes, server rendering, caching, layout |
| `studio-assets/site/` | Page template, styles, browser code, fonts |
| `studio-assets/site/prompt.js` | Builds the prompt, HTML and React text. Used by server and browser |
| `scripts/studio-iso.cjs` | Drawing kit for isometric glass, used by Glass scenes and both filter shelves |
| `scripts/studio-assets-dev.cjs` | Local preview on port 4180. Never touches Guesty |
| `scripts/test-studio-assets.cjs` | Checks every piece against the rules below |

## The design

The sentence is the interface. The page opens on one line, "Add a glass stack to my
site, in coral on sky blue, moving steadily.", and its words are the controls: press
one to change it, and the piece changes with it. The same sentence is what gets
copied, what follows the visitor down the wall, and what the editor is built from.

- No house color. Each piece brings its own ground from `GROUNDS`, and `inkOf()` in
  `prompt.js` works out readable text for any ground, including a visitor's own.
- Two typefaces, both subset and served from `site/`: Schibsted Grotesk for the page,
  Funnel Sans inside the pieces. Their license is in `site/OFL.txt` and is part of
  `/studio/assets/licenses.txt`.
- Every shelf closes without a hole at 2, 3 and 4 columns. `fitSizes()` in `prompt.js`
  resizes a few tiles to make that true, on the server and again in the browser for search. Neighbors should not share a ground; the
  order in `shelves.json` was chosen for that.
- In `shelves.json`, `say` gives the words for a piece in the sentence ("a folding map
  button"). Without one, the page uses the piece's name and the shelf's `noun`.
- The share image is `public/images/studio/share-studio-assets.png`, 1200 by 630.

## Caching

- Page HTML: `max-age=0, must-revalidate` with an ETag, so a deploy shows at once
  and a repeat view is a 304. It is never `no-store`, which would break Back.
- Everything else sits under `/studio/assets/_/<hash>/` and is immutable for a year.
  Fonts have a hash of their own, so changing a piece never makes anyone fetch them again.
  An old hash still answers, uncached, so a tab left open over a deploy keeps working.
- A visitor's edits, saved pieces and color live in `localStorage` under
  `regent-studio-assets`. Nothing is sent to the server.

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
   Durations are `calc(3s / var(--speed))`. Three to six controls.
3. **Text controls** point at an element with `data-edit="<key>"` holding only text.
4. **Already moving.** A piece is alive on the wall before anyone touches it, by
   looping or through `demo`. `demo` plays the real interaction: `hover` toggles the
   hover state, `cycle` walks it along a list, `toggle` flips a checkbox or steps
   radios, `click` clicks, `type` fills a field (`"type": ".x-input", "text": ["…"]`).
   Hover styles are written as normal `:hover` rules.
5. **Cheap motion.** Animate `transform`, `opacity`, and small `clip-path` or
   `background-position` changes. Never `transition: all`, never an animated blur.
6. **Scripts** start with `document.querySelectorAll('.<id>').forEach(root => {`, find
   everything inside `root`, listen only on `root` or its children, and end any
   `requestAnimationFrame` loop when `!root.isConnected`. Read settings from
   `getComputedStyle(root)` a few times a second, so edits show while it runs.
7. **Calm version.** A `prefers-reduced-motion` rule leaves a finished, good-looking still.
8. **Real controls.** Buttons are buttons, fields have labels, icons are drawn inline.
9. **Nothing from outside.** No images, fonts, libraries, links or brand logos.
   Borrowed work must be MIT, ISC, BSD, Apache-2.0 or CC0, with `credit` filled in.
10. **Size.** Under 12 KB, 26 KB for isometric scenes, 32 KB for filters.
11. **Filters.** The count is worked out from the piece's own sample data, never typed in.
    Choices that would give nothing are visibly unavailable. Everything applied can be
    removed one at a time and all at once. App filters have 44px targets, dashboard
    filters at least 24px. Controls work by keyboard, and the demo stops when used.

Run `node scripts/test-studio-assets.cjs` after adding one, and look at it at
`http://localhost:4180/studio/assets?only=<id>` on a desktop and a phone width.
