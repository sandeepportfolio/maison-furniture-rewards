## The idea
Everything is one sheet of soft material, lit from the top left. Nothing is drawn with a border or a second color: a part stands up out of the sheet, or it is pressed into it. The page behind has the same color as the card. One accent color shows what is on, and it glows a little, because it is the only light in the room.

## Color
By day the sheet is `#f3f2ee`, by night `#151518`. The accent is coral `#f96149` or violet `#7c6bff`. Everything else is worked out from the sheet, so one variable changes the whole look:

```css
.piece {
  --c1: #f96149; --surface: #f3f2ee; --depth: 1; --round: 1;
  --base: var(--surface);
  --day: clamp(0, (l - .6) * 9999, 1); /* 1 on a light sheet, 0 on a dark one */
  --ink: oklab(from var(--base) calc(.985 - .78 * var(--day)) 0 0);
  --quiet: oklab(from var(--base) calc(var(--day) * min(.53, l - .34) + (1 - var(--day)) * max(.66, l + .34)) a b);  /* small text */
  --mark: oklab(from var(--base) calc(var(--day) * min(.67, l - .24) + (1 - var(--day)) * max(.56, l + .24)) a calc(b + .004 * var(--day)));  /* icons that are off */
  --say: oklab(from color-mix(in oklab, var(--c1), oklab(from var(--base) 0 0 0 / l)) clamp(2 * alpha - .7 - 9 * clamp(0, (alpha - .8) * 9999, 1), 2 * l * alpha, 2 * alpha + 7.75 - 9 * clamp(0, (alpha - .8) * 9999, 1)) calc(2 * a * alpha) calc(2 * b * alpha) / 1); /* words in the accent, never too close to the sheet */
  --lite: oklab(from var(--base) calc(l + (.01 + .036 * l) * var(--depth)) a b);
  --dark: oklab(from var(--base) calc(l - (.06 + .042 * l) * var(--depth)) calc(a + .002 * var(--day)) calc(b + .006 * var(--day)));
  --deep: oklab(from var(--base) calc(l - .17 * var(--depth)) calc(a + .003 * var(--day)) calc(b + .007 * var(--day)));
  --top: oklab(from var(--base) calc(l + .018) a b);
  --low: oklab(from var(--base) calc(l - .008 - .036 * l) calc(a + .001 * var(--day)) calc(b + .001 * var(--day)));
  --dome: linear-gradient(145deg, var(--top) 12%, var(--base) 52%, var(--low) 92%);
}
```

## Light and shadow
Light first, then shadow. In that order the light stays clean at the top left edge.

| Part | Fill | box-shadow |
|---|---|---|
| Card | `--base` | `-28px -28px 30px var(--lite), 28px 28px 48px var(--dark)` |
| Tile, 68px | `--dome` | `-6px -6px 9px var(--lite), 6px 7px 14px var(--dark)` |
| Round button, 54px | `--dome` | `-5px -5px 8px 2px var(--lite), 5px 6px 13px var(--dark), 2px 2px 6px var(--deep)` |
| Key, 48px high | `--dome` | `-4px -4px 5px var(--lite), 4px 4px 8px var(--dark), 1px 1px 3px var(--dark)` |
| Knob, 25px | `--dome` | `-1px -1px 3px var(--lite), 3px 3px 6px 1px var(--dark)` |
| Well, track, field | none | `inset -2px -2px 3px .5px var(--lite), inset 2px 2px 5px var(--dark)` |
| Trough, 56px high | none | `inset -3px -3px 4px .5px var(--lite), inset 3px 3px 6px .5px var(--dark)` |

The dial is a disc standing in a groove. Groove: `--base` with `inset -3px -3px 6px var(--lite), inset 3px 3px 7px var(--dark), -3px -3px 9px var(--lite), 5px 6px 12px` in the sheet color .045 darker. Disc, 12px smaller all round: `--dome` with `-4px -4px 6px 1px var(--lite), 8px 9px 13px 1px var(--dark), 2px 3px 6px var(--deep)`.

## Type
Inter with its round “a” (`font-feature-settings: "cv11"`), weights 500 and 600.

| Use | Size / line | Weight | Tracking |
|---|---|---|---|
| Large figure | 40 to 56 | 600 | -.045em |
| Title | 21.5 / 28 | 600 | -.03em |
| Number on a key | 20.5 | 500 | -.01em |
| Row, button | 13 / 17 | 600 | -.005em |
| Text | 11.5 / 17 | 500 | 0 |
| State under a row | 10 to 10.7 | 500 | 0 |
| Step label | 10.6, capitals | 600 | .02em |

## Shape and space
- Cards: 340 wide, 46px corners. Text starts 24px from the edge, troughs 27px.
- Trough 56px high with 18px corners, icon 16px at 18px, words at 47px, the switch 15px from the end.
- Switch 53 by 29. Key 82 by 48 with 17px corners, 8 to 10px apart. Tile 68 with 21px corners. Well for one letter 39 by 49 with 14.5px corners.
- Write each of these corners as `calc(46px * var(--round))`, so one number makes everything rounder or squarer. Dials, knobs, switches and round buttons stay round.
- Everything you press reaches 44px, with an unseen edge where the drawing is smaller. What works by pointing also works with a finger.
- Icons: 24 grid, one line, round ends, about 2 thick. Gray when off, accent when on.

## States
- Pressed: the raised part sinks and turns into a well of the same shape, .16s.
- On: the icon takes the accent, and a soft round glow of it fills the dial. A switch fills with the accent under its knob.
- Chosen in a row: the raised part slides there. The others are flat on the sheet.
- Active field: a 1.4px line in the accent at 46%, just outside the well.
- Wrong: red `#e4574e`, a short shake, plain words. Done: a ring draws itself, then a check.
- Focus from the keyboard: 2px accent ring, 3px away.

## Motion
- `cubic-bezier(.22, 1, .36, 1)` for things that move, .45s to .6s. `cubic-bezier(.3, 1.5, .5, 1)` for things that pop.
- Each picture does what its thing does: a bell swings, a pin drops and bounces, a lens closes.
- Day turns to night in a circle that spreads from the switch over card and page, .8s.
- Nothing moves without a reason. With reduced motion, changes are instant.

## Never
Borders as decoration, a second accent, black shadows by day, shadows on text, flat gray boxes, a card in another color than its page, emoji.
