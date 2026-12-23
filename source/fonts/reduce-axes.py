# Reduce the self-hosted variable fonts to the axes the site uses, without changing a single outline the page can ask for.
#   Bricolage Grotesque: width axis removed (pinned at its default, 100); opsz 12-96 and wght 200-800 untouched.
#   Anek Telugu:         width axis removed (pinned at its default, 100); wght limited to 500-800 (default 500 kept).
#   Figtree:             unchanged.
# Glyphs, cmap and layout tables are kept whole; glyph names (post table) are dropped.
# fontTools' instancer rewrites every surviving gvar delta set (it makes inferred deltas explicit and rounds them), which
# moves points by a fraction of a unit. The delta sets that survive here are untouched by the change of axes, so they are
# copied back verbatim from the original font.
# usage: python3 fonts/reduce-axes.py <dir with the original woff2 files> <out dir>     (needs fontTools and brotli)
import sys, os
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
jobs = {
    'bricolage.woff2': {'wdth': 100},
    'anek-telugu.woff2': {'wdth': 100, 'wght': (500, 800)},
}
for name, limits in jobs.items():
    orig = TTFont(os.path.join(src, name))
    f = instancer.instantiateVariableFont(TTFont(os.path.join(src, name)), limits)
    assert f.getGlyphOrder() == orig.getGlyphOrder()
    kept_axes = {a.axisTag for a in f['fvar'].axes}
    for a in f['fvar'].axes:   # the default of every kept axis must not have moved, or the deltas would need rescaling
        o = next(x for x in orig['fvar'].axes if x.axisTag == a.axisTag)
        assert a.defaultValue == o.defaultValue and a.maxValue == o.maxValue, name
    limited_low = {a.axisTag for a in f['fvar'].axes if a.minValue == a.defaultValue}   # e.g. wght 500-800: only the heavy side is left
    for g in orig.getGlyphOrder():
        kept = []
        for tv in orig['gvar'].variations.get(g, []):
            if any(tag not in kept_axes for tag in tv.axes): continue                       # needs the removed axis: zero at its default
            if any(tag in limited_low and tv.axes[tag][1] < 0 for tag in tv.axes): continue  # lives on the removed light side
            assert all(tv.axes[tag][0] >= 0 for tag in tv.axes if tag in limited_low), (name, g, tv.axes)
            kept.append(tv)
        got = sorted(tuple(sorted(tv.axes.items())) for tv in f['gvar'].variations.get(g, []))
        want = sorted(tuple(sorted(tv.axes.items())) for tv in kept)
        # the instancer may drop a delta set that rounds to nothing; never the other way round
        assert set(got) <= set(want), (name, g, got, want)
        f['gvar'].variations[g] = kept
    f['post'].formatType = 3.0   # no glyph names
    f.flavor = 'woff2'
    f.save(os.path.join(out, name))
    print(name, os.path.getsize(os.path.join(src, name)), '->', os.path.getsize(os.path.join(out, name)))
