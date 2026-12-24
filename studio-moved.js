// Regent Studio lives at https://regentstudio.dev since December 2026. Its old
// pages here only send people there, with everything that was in the address:
// campaign labels (utm_…, fbclid) are how a booking is traced to an ad.
//
// Still answered here, because the new site and its emails use them:
//   /api/studio/*     the booking engine behind regentstudio.dev/book
//   /studio/emails/*  pictures and previews of the booking emails
//   /images/studio/*  the logo in those emails, and link previews already sent
const HOME = 'https://regentstudio.dev';
const PAGES = {
  '/studio': '/', '/studio.html': '/',
  '/studio/book': '/book', '/studio-book.html': '/book', '/studio/demo': '/book', '/book-demo': '/book',
  '/studio/privacy': '/privacy', '/studio-privacy.html': '/privacy',
};
const ASSETS = '/studio/assets';

/** Where an old address lives now, or null when it is not one of the moved pages. */
function movedTo(url) {
  const cut = url.indexOf('?');
  const path = cut < 0 ? url : url.slice(0, cut);
  const query = cut < 0 ? '' : url.slice(cut);
  const plain = path.replace(/\/+$/, ''), low = plain.toLowerCase();
  if (Object.hasOwn(PAGES, low)) return HOME + PAGES[low] + query;
  if (low === ASSETS || low.startsWith(ASSETS + '/')) return HOME + '/assets' + plain.slice(ASSETS.length) + query;
  return null;
}

/** Mount before the pages themselves and before express.static. */
function mountStudioMoved(app) {
  app.use((req, res, next) => {
    const to = movedTo(req.originalUrl);
    if (!to) return next();
    // For good, but browsers ask again after an hour, so this can still be changed.
    // 308 keeps a POST a POST (the component library also answers coding agents).
    res.set('Cache-Control', 'public, max-age=3600').redirect(req.method === 'GET' || req.method === 'HEAD' ? 301 : 308, to);
  });
}

module.exports = { HOME, movedTo, mountStudioMoved };
