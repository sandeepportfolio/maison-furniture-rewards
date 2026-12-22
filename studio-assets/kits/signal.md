## The idea
Everything is measured with one mark, an upright stroke, and every stroke stands for something you can count: ten minutes of sales, a night, a second. One giant rounded figure gives the answer, the strokes show how it came about, and a single hot color shows where you are now or what you can press.

## Color
Flat fills only. Each component sits on one panel color, with one hot color and one color for what is chosen.

| Use | Hex |
|---|---|
| Page | `#e2e1e6` |
| Panels | paper `#fcfcfb`, black `#121014`, pink `#ffbcd6`, butter `#ffd95c`, sky `#bcd8ff` |
| Hot `--c1` | `#ff4417`: the needle, the text caret, one main button |
| Chosen `--c2` | `#121014` on light panels, `#ffbcd6` on black |

Give neighbors different panels. Text is worked out from whatever it sits on, so it stays readable on any color. Put this on the panel and on every filled button, tag or selected row, each with its own `--surface`:

```css
--flip: (.18 - y) * 99999;
--deep: ((y + .05) / 5.3 - .05) / max(y, .1);
--pale: ((y + .05) * 5.6 - .05);
--ink: color(from var(--surface) xyz clamp(x * .004, var(--flip), .95) clamp(y * .004, var(--flip), 1) clamp(z * .004, var(--flip), 1.089));
--quiet: color(from var(--surface) xyz clamp(x * var(--deep), var(--flip), .95 * var(--pale)) clamp(y * var(--deep), var(--flip), var(--pale)) clamp(z * var(--deep), var(--flip), 1.089 * var(--pale)));
background: var(--surface);
color: var(--ink);
```

Use `--quiet` for secondary words. Mix ink into the surface for the rest: 10% for soft fills, 16% for strokes at rest, about 30% for them on black or a strong color.

## Type
Google Sans Flex, with `font-variation-settings: "ROND" 100`, so letters end as round as the strokes.

- Giant figure: 92 to 172px, weight 540, width 112%, tracking -.055em, line height 1. One per component. It shrinks to fit and never wraps.
- Titles and questions: 27 to 42px, weight 500, tracking -.04em.
- Labels and buttons: 17 to 19px, weight 600.
- Body: 17px, weight 500, width 104%, tracking -.012em. Small text: 15px, never under 13.

Leave the sizes between 42 and 92 empty. That jump is the look. Sentence case everywhere.

## Shape, size and space
- Panels have 32px corners and 24 to 32px of padding, 20px on phones.
- Buttons, tabs and tags are fully round. A selected row has 16px corners.
- In a chosen run of blocks, outer corners are 17px and inner ones 5px.
- Main buttons are 56px high, small ones 44 to 48. Nothing you press is smaller than 44px.
- Strokes are 3 to 5px wide with round ends, 14px long at rest and 28 at round values. The needle is 5px wide and 44 to 64 long. When more than about 50 strokes must share a row, keep what a stroke stands for and make them 2px wide.
- Strokes may hang from a panel's edge. Set text and figure on one left line.

## States
- Selected: filled with `--c2`, text worked out again.
- Pressed: scale to .955. Hover: quiet text turns to ink.
- Focus: a 3px solid ring in ink, 2 to 3px away, round the part that moves.
- Off or unavailable: soft fill, or a low row of short strokes. Never faded text.
- Near the needle, strokes grow in a bell curve up to 40px, four or five to each side.

## Motion
```css
--press: .08s;
--release: .38s cubic-bezier(.42, 1.67, .21, .9);
--move: .42s cubic-bezier(.3, 1.12, .3, 1);
--fade: .2s ease-out;
```
Strokes, needle and selection move, 4 to 6ms apart, starting at the needle. The same strokes regroup from one state to the next and are never swapped. Digits turn in columns, like a counter. Any move can be interrupted. Panels never slide, bounce or fade in, and nothing moves by itself. With reduced motion every change is instant.

## Building the parts
- **Button.** A 56px pill, `--surface: var(--c1)`, 19px label at weight 600. The second button uses the soft fill. When pressed it becomes the next thing you may do, such as Undo, in the same place.
- **Field.** No box and no line: large text straight on the panel, a quiet placeholder and a hot caret.
- **Tab row.** A soft 44px pill with 15px labels. A `--c2` pill slides inside with 4px to spare. Letters turn color exactly where it passes: draw the labels twice and clip the top copy.
- **Card.** One panel: a short title, the giant figure, one line that explains it, then strokes across the full width.

## Never
No shadows, borders, gradients, blur, texture or icons as decoration. No uppercase labels or second typeface. No hot color on anything you cannot press that is not happening now. No spinners, pop-ups or separate success screens: the change happens where you pressed.
