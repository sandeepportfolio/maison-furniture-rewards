# Fonts

Self-hosted variable fonts (SIL Open Font Licence), used by the dev server and the `pages` build. The `artifact` build
takes the same families from Google Fonts instead.

| File | Family | Axes kept | Characters |
|---|---|---|---|
| `bricolage.woff2` | Bricolage Grotesque | `opsz` 12–96, `wght` 200–800 | Google's `latin` subset |
| `figtree.woff2` | Figtree | `wght` 300–900 | Google's `latin` subset |
| `anek-telugu.woff2` | Anek Telugu | `wght` 500–800 | Google's `telugu` subset (whole Telugu block, all shaping rules) |

Bricolage and Anek Telugu started as Google's files with every axis
(`css2?family=Bricolage+Grotesque:opsz,wdth,wght@12..96,75..100,200..800` and `family=Anek+Telugu:wdth,wght@75..125,100..800`).
The site never sets `font-stretch`, and sets Telugu only at weights 600 and 700, so `reduce-axes.py` removed the width axis
from both and the weights below 500 from Anek Telugu. Glyphs, character maps, kerning and shaping tables are untouched and
the remaining outlines are identical to the originals. Run it again on fresh downloads if the fonts are ever updated:

    python3 fonts/reduce-axes.py <folder with the original .woff2 files> fonts/     # needs fontTools and brotli

If a design needs a width other than normal, or Telugu lighter than 500, start again from the full files and update the
`@font-face` rules in `css/tokens.css`.
