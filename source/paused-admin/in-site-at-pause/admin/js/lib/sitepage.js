// The address of the site's own page, for links and for the preview frame.
// Most hosts answer a folder address ("../") with its index.html. A host that serves exact file paths only does not,
// and is recognised by how this page itself was addressed: ".../index.html". There, name the file.
export function sitePage(siteUrl, loc = globalThis.location) {
  return /\.html?$/i.test((loc && loc.pathname) || '') ? siteUrl + 'index.html' : siteUrl;
}
