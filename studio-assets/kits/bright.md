## The idea
Very large words on solid cards, and one hot color that goes to whatever matters now. That color never appears or fades: it slides, stretches, or floods the card out of the button you pressed, and every word it crosses changes color exactly at its edge.

## Color
Flat fills only. The page is `#dbdae0`. Give neighboring cards different colors: white `#ffffff`, yellow `#ffd02b`, pink `#ffb5d6`, near black `#0d0b14`, deep green `#0e3d30`.

The hot color is for the one thing to press or the one thing chosen. It runs between two colors, by position: first row to last, start to done. Pairs: `#e4123b` to `#5a1ff2`, `#ff5a1f` to `#ffd21f`, `#1a2bff` to `#8a12e8`. Work the rest out:

```css
.card {
  --surface: #ffffff; --c1: #e4123b; --c2: #5a1ff2; --at: 0; /* 0 to 1 */
  --lit: clamp(.0016, (.183 - y) * 999, 1);
  --words: xyz-d65 calc(.95 * var(--lit)) var(--lit) calc(1.09 * var(--lit));
  --step: clamp(-1, (.35 - l) * (.57 - l) * (.75 - l) * 99999, 1);
  --accent: color-mix(in oklch, var(--c1), var(--c2) calc(var(--at) * 100%));
  --soft: oklab(from var(--surface) calc(max(l, .15) + .055 * var(--step)) calc(a * 1.1 + .003) calc(b * 1.1 - .008));
  --bar: oklab(from var(--surface) calc(max(l, .15) + .11 * var(--step)) calc(a * 1.2 + .004) calc(b * 1.2 - .012));
  --ink: color(from var(--surface) var(--words));
  background: var(--surface); color: var(--ink);
}
```

`color(from <any fill> var(--words))` gives white or near black, whichever reads better. Use it for the text on every fill. `--soft` is for tracks and quiet buttons, `--bar` for bars, fields and second buttons. Labels on the card use `color-mix(in oklab, var(--ink) 75%, var(--surface))`.

## Type
Schibsted Grotesk, weights 600 and 700 only.

| Use | Size / line | Weight | Tracking |
|---|---|---|---|
| Figure, one per card | 136, phone 94 | 700 | -.036em |
| Answer | 80 | 700 | -.05em |
| Heading | 60, phone 44 | 700 | -.045em |
| Sentence, question | 32 to 44 / 1.08 | 700 | -.04em |
| Menu row | 30 | 700 | -.04em |
| Button | 18 to 19 | 700 | -.03em |
| Label, text | 17 / 20 | 600 | -.02em |

Small text is 15px, never under 13. Skip the sizes in between: the jump is the look. Sentence case.

## Shape and space
- Cards: 44px corners, 40 on wide cards on a phone. Controls sit 16px from the edge with 28px corners, so the curves nest: 44 = 28 + 16.
- Text starts 28 to 32px from the edge.
- Controls are 56px high and fully round, 8px apart. Nothing you press is under 44px.
- Bars stand on the card's lower edge, with 22px corners on top.

## Build
- **Button:** 56px high, 28px corners, 26 to 30px side padding, no border. One hot button per card, the others `--bar`.
- **Tabs:** a 56px track in `--soft`, 6px padding, 28px corners. Inside, a 44px pill in `--ink`, 22px corners. Draw the labels twice, in both colors, and cut the second set to the pill with `clip-path: inset(6px R 6px L round 22px)`. Move L and R.
- **Field:** 56px high, `--bar`, 28px corners, 22px side padding, words as large as a menu row. A long question has no box, it is written straight on the card.
- **Card:** a quiet label, one very large thing, one row of controls at the bottom.

## States
- Chosen: the hot shape moves there. In a row, the chosen item grows and the others narrow.
- Pressed: scale .94. Hover changes no color.
- Focus: 3px solid ring in `--ink`, 3px away. Where a hot layer lies over the control, draw the ring on that layer too.
- Done: the button floods the card, its word grows to 80px, and Undo sits at the bottom.
- Shape speaks: circle for ready or done, long pill for at work, square with 18px corners for stop.

## Motion
```css
--press: .18s ease;
--small: .26s cubic-bezier(.25, .24, .17, 1.04);
--move: .38s cubic-bezier(.26, .25, .18, 1.09);
--flood: .6s cubic-bezier(.25, .29, .15, 1);
```
- A pill's front edge takes `--small`, its back edge `--move`, so it stretches toward its goal.
- A flood is a layer over the card, cut with `clip-path` from the button's shape to the card's. Change the content under full cover, then drain it.
- Digits roll like wheels, lined up from the right. Rows that leave close their height, and the rest move up.
- Text never fades. Cover it, cut it or slide it out.
- Nothing moves by itself. Every move can turn back halfway. With reduced motion, changes are instant.

## Never
Gradients, shadows, blur, see-through layers, borders, thin type, capitals for labels, emoji, neutral gray, two hot things at rest.
