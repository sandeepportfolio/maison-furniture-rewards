# Studio Assets: the component library at /studio/assets

A wall of live, animated pieces. Visitors recolor one and copy it as a prompt, as
HTML or as a React component. It is served by `studio-assets/index.js`, which
`server.js` mounts. There is no build step: the module reads the files at boot.

It has two rooms. **Glass** is `/studio/assets` and **Flat** is `/studio/assets/flat`.
Each has its own page, opening and data file, so one never downloads the other. A shelf
picks its room with `"room": "flat"` in `shelves.json`, and its grid with `"layout"`:
`quilt` (the default, tiles of four sizes), `cards` or `icons`. A piece lives at
`/studio/assets/<id>` whichever room it is in.

| Path | What it is |
|---|---|
| `studio-assets/pieces/<shelf>/<id>.html` | One piece. The file is the code people copy |
| `studio-assets/shelves.json` | Shelf names, blurbs, grounds, the order of pieces and how each is said |
| `studio-assets/index.js` | Routes, server rendering, caching, layout |
| `studio-assets/ai.js` | What AI tools read: markdown, the shadcn registry, `llms.txt`, the MCP server |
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
- Three typefaces, all subset and served from `site/`: Schibsted Grotesk for the page,
  Funnel Sans inside the glass pieces, Plus Jakarta Sans inside the flat ones. Their license is in `site/OFL.txt` and is part of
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
  Every file has a hash of its own, so changing a piece never makes anyone fetch the fonts
  or the other room again.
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
   Flat pieces use `play` instead (see Flat cards).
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
10. **Size.** Under 12 KB, 26 KB for isometric scenes, 32 KB for filters, 16 KB for
    flat cards, 6 KB for icons.
11. **Filters.** The count is worked out from the piece's own sample data, never typed in.
    Choices that would give nothing are visibly unavailable. Everything applied can be
    removed one at a time and all at once. App filters have 44px targets, dashboard
    filters at least 24px. Controls work by keyboard, and the demo stops when used.

## Flat cards

Watch-sized cards that each do one job and really do it. `pieces/watch/goal-ring.html` is
the pattern: copy its shell exactly, because the test compares it.

- **Shell.** `--size: 252px` wide and `--u: calc(var(--size) / 378)`. Every length is
  `calc(var(--u) * n)`, where `n` is a pixel on a 378 by 451 card. Radius 98, padding 32.
  `"frame": [252, 301]`, `"ground": "mist"`, `"size": "s"`. No shadow, border, glow or blur.
- **Color.** `--card` is the card and can be any color: `--ink` flips between near-black
  and near-white from it, `--mute` is quiet text and `--wash` is tracks and idle buttons.
  Never write a fixed black, white or gray. The accent is `--a` (and `--b`, a step further
  along), a mix of `--c1` and `--c2` that drifts slowly through a registered
  `--<id>-t`. One accent per card, on the one thing that matters.
- **Type.** Plus Jakarta Sans. Label 24 at weight 600 in `--mute`. Title 50 to 54 at 800,
  line height 1.08, tracking -.045em. A big number 88 to 100 at 800. Small text 22 to 24.
  Sentence case. Titles are two or three short lines and never touch the edge.
- **Controls.** A real button, range or checkbox. Pills are 84 to 88 tall at the foot of the
  card, 32 from its edges. Pressing scales to .97. Numbers roll digit by digit. State
  changes happen in place: the button that said Reorder says Ordered.
- **Motion.** One idea per card, on a spring such as `cubic-bezier(.3, 1.3, .4, 1)`. Loops
  are slow and small. Nothing blinks.
- **Controls list.** `--c1` "Color" main, `--c2` "Second color" accent, `--card` "Card",
  `--speed` "Speed", then one or two texts.
- **Demo.** `"demo": { "play": [...], "every": 2600 }`. The site draws a fingertip and does
  each step for real: `{"press": ".x"}` clicks, `{"slide": ".x-range", "to": 80, "ms": 900}`
  drags a range input, `{"hold": ".x", "ms": 1400}` presses and holds (it sends
  `pointerdown` and `pointerup`). The list repeats, so the last step must lead back to the
  first. `:active` rules show while the finger is down.

## Icons

Two shelves share one family. `moving-icons` play a short move and rest.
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
| `/studio/assets/mcp` | MCP server with `search_assets` and `get_asset` |
| `/studio/assets/SKILL.md` | A skill file: `npx skills add <address>` |

A page address also answers in markdown when the caller asks for `text/markdown` ahead of
HTML, as Claude Code does. The "Open in" links in the editor are in `SEND_TO` in `app.js`
with the length each tool takes. Several are not documented by their owners, so every press
puts the whole prompt on the clipboard too.

Settings go in the address (`?c1=0f62fe&speed=1.5`) and pass through `clean()`, like the
editor's own share links. The MCP server is read-only, needs no sign-in and keeps nothing
between calls. It speaks the stateless 2026-07-28 protocol and the older ones that begin
with `initialize`. React output is made on the server by a small markup reader in
`prompt.js`, so keep pieces to plain, well-formed HTML.

Run `node scripts/test-studio-assets.cjs` after adding one, and look at it at
`http://localhost:4180/studio/assets?only=<id>` on a desktop and a phone width.
