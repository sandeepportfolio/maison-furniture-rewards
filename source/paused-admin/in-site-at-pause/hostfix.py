#!/usr/bin/env python3
"""Make the admin work on a host that serves exact file paths only (no folder index), e.g. a raw-file host:
links to the site and the preview frame use ".../index.html" when this page itself was addressed that way.
Idempotent. usage: python3 hostfix.py <project root>   (re-run after admin/ is re-copied from the admin build copy)"""
import pathlib, sys, re
root = pathlib.Path(sys.argv[1]); ui = root / 'admin/js/ui'; done = []
lib = root / 'admin/js/lib/sitepage.js'
lib.write_text("""// The address of the site's own page, for links and for the preview frame.
// Most hosts answer a folder address ("../") with its index.html. A host that serves exact file paths only does not,
// and is recognised by how this page itself was addressed: ".../index.html". There, name the file.
export function sitePage(siteUrl, loc = globalThis.location) {
  return /\\.html?$/i.test((loc && loc.pathname) || '') ? siteUrl + 'index.html' : siteUrl;
}
""")
def patch(name, pairs):
    p = ui / name; s = p.read_text()
    if 'sitepage.js' in s: done.append(name + ': already'); return
    for a, b in pairs:
        if a not in s: sys.exit(f'{name}: expected text not found: {a[:80]}')
        s = s.replace(a, b, 1)
    m = re.search(r'^import .*?;\s*$', s, re.M)
    if not m: sys.exit(name + ': no import line')
    s = s[:m.end()] + "\nimport { sitePage } from '../lib/sitepage.js';" + s[m.end():]
    p.write_text(s); done.append(name + ': patched')
patch('signin.js', [("h('a.sta-link', { href: siteUrl }, icon('left'), 'Back to the site')", "h('a.sta-link', { href: sitePage(siteUrl) }, icon('left'), 'Back to the site')")])
patch('workspace.js', [
  ("{ href: siteUrl, target: '_blank', rel: 'noopener' }, h('span', 'View site')", "{ href: sitePage(siteUrl), target: '_blank', rel: 'noopener' }, h('span', 'View site')"),
  ("item('View the site', 'external', () => window.open(siteUrl, '_blank', 'noopener'))", "item('View the site', 'external', () => window.open(sitePage(siteUrl), '_blank', 'noopener'))")])
patch('preview.js', [("return ws.siteUrl + (ws.siteUrl.includes('?') ? '&' : '?') + q;", "const page = sitePage(ws.siteUrl);\n    return page + (page.includes('?') ? '&' : '?') + q;")])
patch('publish.js', [("window.open(ws.siteUrl, '_blank', 'noopener')", "window.open(sitePage(ws.siteUrl), '_blank', 'noopener')")])
print('; '.join(done))
