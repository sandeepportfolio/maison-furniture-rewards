(() => {
  'use strict';
  const allowed = {
    utm_source: ['meta'],
    utm_medium: ['paid_social'],
    utm_campaign: ['studio_calendar'],
    utm_content: ['crew_noon_book', 'salon_afterhours_book', 'bakery_pickup_book', 'liquid_glass_book'],
    utm_term: ['facebook_feed', 'instagram_feed', 'fb_feed', 'ig_feed']
  };
  function campaign(raw) {
    if (!raw || raw.length > 2048) return '';
    const seen = new Set(), tags = new Map();
    try {
      for (const pair of raw.split('&')) {
        const equals = pair.indexOf('=');
        if (equals < 1) return '';
        const key = decodeURIComponent(pair.slice(0, equals).replace(/\+/g, ' '));
        const value = decodeURIComponent(pair.slice(equals + 1).replace(/\+/g, ' '));
        // Reject malformed/ambiguous keys, including encoded duplicates.
        if (!/^[a-z][a-z0-9_]*$/.test(key) || seen.has(key)) return '';
        seen.add(key);
        if (Object.hasOwn(allowed, key)) tags.set(key, value);
      }
      if (tags.get('utm_campaign') === 'studio_five_1220') {
        if (tags.size !== 4 || tags.has('utm_term') || tags.get('utm_source') !== 'meta' ||
            tags.get('utm_medium') !== 'paid_social' ||
            !['seats', 'store', 'evergrove', 'booking', 'watch'].includes(tags.get('utm_content'))) return '';
        return new URLSearchParams(['utm_source', 'utm_medium', 'utm_campaign', 'utm_content']
          .map(key => [key, tags.get(key)])).toString();
      }
      const keys = Object.keys(allowed);
      if (!keys.every(key => allowed[key].includes(tags.get(key)))) return '';
      return new URLSearchParams(keys.map(key => [key, tags.get(key)])).toString();
    } catch {
      return '';
    }
  }
  const booking = location.pathname === '/studio/book';
  if (!booking && location.pathname !== '/studio/privacy') return;
  // Read before booking URL cleanup. Privacy carries only safe tags in its
  // fragment; no query fallback, persistence, redirect input or booking hooks.
  const tags = campaign((booking ? location.search : location.hash).slice(1));
  const target = booking ? '/studio/privacy' : '/studio/book';
  for (const link of document.querySelectorAll('a[data-studio-privacy-return]')) {
    if (link.getAttribute('href') === target) {
      link.setAttribute('href', target + (tags ? (booking ? '#' : '?') + tags : ''));
    }
  }
})();
