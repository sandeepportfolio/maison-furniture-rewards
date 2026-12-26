## The idea
Every component is one solid block, cut completely into slabs by 3px seams. The chosen thing comes loose, and the slab you press grows until it takes the whole block.

## Color
Flat fills only, always on whole slabs. The page is `#DAD7DF`, and it shows through every seam. `--surface` fills most slabs, `--c1` the action and the choice, `--c2` a second meaning such as a file, an end date or what is done. Each block has its own set (c1, c2, surface):

- `#130D0B`, `#FFFFFF`, `#FF4C1F`
- `#FFB4DF`, `#D3FA5B`, `#0A4F3D`
- `#1F36FF`, `#C3D1FF`, `#FFFFFF`
- `#D8FF3E`, `#8FD3FF`, `#100F14`
- `#130D11`, `#FFFFFF`, `#FFA6D9`

Text is worked out from the fill it stands on, so any color can be swapped:

```css
.slab {
  --fill: var(--surface);
  --y: (.2126*r + .7152*g + .0722*b);
  --dark: clamp(0, (.179 - var(--y)) * 9999, 1);
  --ink: calc(var(--dark) + clamp(0, var(--y) / 4.7 - .0394, .0045));
  background: var(--fill);
  color: color(from var(--fill) srgb-linear var(--ink) var(--ink) var(--ink));
}
.quiet {
  --keep: (var(--dark)*(1 - min(1, 5.6*var(--y) + .23))/(1.0001 - var(--y)) + (1 - var(--dark))*max(0, var(--y)/5.6 - .041)/(var(--y) + .0001));
  --lift: var(--dark) * (1 - var(--keep));
  color: color(from var(--fill) srgb-linear calc(r*var(--keep) + var(--lift)) calc(g*var(--keep) + var(--lift)) calc(b*var(--keep) + var(--lift)));
}
```

## Type
"Mona Sans", then system-ui. Sentence case. These sizes and nothing between:

- 14px, weight 540: quiet labels
- 17px, weight 640: buttons and text
- 19px, weight 640: rows
- 25px or 34px, weight 640, tracking -.035em, line height 1.15: questions, titles, messages
- 52px, weight 720: results
- 72 to 118px, weight 720: the one main number

Figures and 52px words use `font-stretch: 112%` and -.04em. Small text has -.02em. A figure that must fit a narrow slab may shrink, down to 19px.

## Shape, sizes and spacing
The four outer corners of a block are 32px. Every corner inside is 6px. The seam is always 3px: `display: grid; gap: 3px; border-radius: 32px; overflow: clip`.

Rows are 55px high, buttons and tabs 64px (60px on phones), headers 76px. Words stand 20 to 30px from the edge, top left in large slabs, centered in buttons. Seams line up across the block. On phones the slabs stack. Icons are 24px, with 2.7px strokes and square ends.

## States
- Chosen: all four corners 32px, filled with `--c1` or `--c2`. A slab narrower than 64px becomes a pill.
- Hover: corners open to 16px. Pressed: 32px. Nothing else changes.
- Focus: `outline: 3px solid; outline-offset: -7px`, corners 32px.
- Disabled: the slab is missing, its words stand on the page at 62%.
- Progress: a cut travels through the slab from left to right. Behind it the slab is `--c2`, ahead `--c1`, and letters change color exactly at the cut.

## Motion
```css
:root {
  --spring: linear(0, .086, .264, .459, .633, .77, .87, .936, .977, 1, 1.011, 1.014, 1.012, 1.006, 1.002, 1);
  --grow: linear(0, .087, .263, .449, .611, .739, .832, .897, .94, .967, .983, .993, 1);
}
```

Corners: 400ms `--spring`. A choice moves like a knife: its front edge takes 280ms, its back edge 390ms. A slab that takes the room: 340ms `--grow`. Colors: 90ms. Changed words roll up one line in 440ms.

Edges move, panels never do. The next page lies finished underneath, and the growing slab is a window onto it, so no slab is ever empty. With reduced motion everything changes at once.

## Build a button
A `<button class="slab">`, 64px high, no border, 17px words. The main one has `--fill: var(--c1)`.

## Build a field
The largest slab in the block: 25px or 34px text, padding 25px 30px, no border, placeholder at 62%. The button that sends it is the slab below. While the field is empty, that slab is missing.

## Build a tab row
Equal slabs with 3px gaps. Draw the row twice, the second time as one slab in the chosen color, and clip both. For tab 2 of 3, `--tab-start` is 1/3 and `--tab-end` is 2/3:

```css
@property --tab-start { syntax: "<number>"; inherits: true; initial-value: 0; }
@property --tab-end { syntax: "<number>"; inherits: true; initial-value: .3333; }
.tabs {
  --from: calc(var(--tab-start) * (100% + 3px));
  --edge: calc(var(--from) - 3px);
  --to: calc(var(--tab-end) * (100% + 3px));
  transition: --tab-start .39s var(--spring), --tab-end .28s var(--spring); /* swap the times when it moves left */
}
.chosen { clip-path: inset(0 calc(100% + 3px - var(--to)) 0 var(--from) round 32px); }
.plain { clip-path: polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, var(--edge) 0, var(--edge) 100%, var(--to) 100%, var(--to) 0, var(--edge) 0); }
```

## Build a card
A narrow slab in `--c2` with a large letter or icon, a wide slab with a 14px label and a 25px message, and below them the answers as buttons, the first in `--c1`.

## Never
No shadows, gradients, blur, outlines around slabs, divider lines, text in `--c1` or `--c2`, uppercase labels, emoji, spinners, separate progress bars, fades between pages, or cards inside cards.
