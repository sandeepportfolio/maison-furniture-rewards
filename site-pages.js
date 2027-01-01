// The guest facing pages that are not a single home: the homepage, Available
// Now, Terms and Privacy. Each is rendered here from PROPERTY_DATA, so a new home
// shows up on all of them without touching this file.
//
//   mountSitePages(app, ctx)   ctx is listed at the bottom of the file
//
// Markup lives in views/, styles in public/assets/site.css, behaviour in
// public/assets/site.js (every page) and public/assets/stays.js (cards, search,
// calendar) with public/assets/map.js loaded only when the map is opened.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { tourFor } = require('./stay-photos');
const GUIDE = require('./area-guide');

const ASSET_DIR = path.join(__dirname, 'public', 'assets');
const VIEW_DIR = path.join(__dirname, 'views');
const DIRECT_DISCOUNT = 0.95; // same rate the property pages and /api/map-data show

const METROS = {
  dallas: { name: 'Dallas', label: 'Dallas and Fort Worth' },
  austin: { name: 'Austin', label: 'Austin and Round Rock' },
  houston: { name: 'Houston', label: 'Houston' },
};
const AUSTIN_METRO = ['austin', 'round rock', 'cedar park', 'georgetown', 'leander', 'pflugerville', 'lakeway', 'bee cave', 'kyle', 'buda', 'san marcos', 'dripping springs'];
const HOUSTON_METRO = ['houston', 'katy', 'sugar land', 'the woodlands', 'spring', 'cypress', 'pearland', 'humble', 'pasadena', 'league city', 'missouri city', 'tomball', 'conroe'];
function metroOf(city) {
  const c = String(city || '').trim().toLowerCase();
  if (AUSTIN_METRO.includes(c)) return 'austin';
  return HOUSTON_METRO.includes(c) ? 'houston' : 'dallas';
}

const FEATURES = [
  ['pool', 'Pool'],
  ['hottub', 'Hot tub'],
  ['games', 'Game room'],
  ['lake', 'Lake view'],
  ['big', 'Sleeps 10 or more'],
];

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const jsonForScript = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' ');
const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;

const icon = {
  search: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
  map: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4 3 6.5v13L9 17l6 3 6-2.5v-13L15 7z"/><path d="M9 4v13M15 7v13"/></svg>',
  close: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  menu: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16M4 16h16"/></svg>',
  sun: '<svg class="i theme-icon-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/></svg>',
  moon: '<svg class="i theme-icon-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg>',
  star: '<svg class="i i-fill" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.500 2.600 5.400 5.900.8-4.300 4.100 1 5.900L12 16.900l-5.200 2.800 1-5.900L3.500 9.700l5.900-.8z"/></svg>',
  prev: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 6-6 6 6 6"/></svg>',
  next: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="m9.500 6 6 6-6 6"/></svg>',
};

function mountSitePages(app, ctx) {
  const { PROPERTY_DATA, photoUrl, bookingUrlFor, getPrices, getNow, getSettings, siteOrigin } = ctx;

  // ── Assets ── every URL carries a hash of the file, so browsers keep them
  const versions = {};
  const asset = (file) => {
    if (!versions[file] || process.env.NODE_ENV !== 'production') {
      const body = fs.readFileSync(path.join(ASSET_DIR, file));
      versions[file] = crypto.createHash('sha1').update(body).digest('hex').slice(0, 8);
    }
    return `/assets/${file}?v=${versions[file]}`;
  };
  const views = {};
  const view = (name) => {
    if (!views[name] || process.env.NODE_ENV !== 'production') {
      views[name] = fs.readFileSync(path.join(VIEW_DIR, name), 'utf8');
    }
    return views[name];
  };
  const fill = (tpl, vars) => tpl.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));

  // ── Homes ──
  // Tours are taken from the hand written galleries at boot, before any live
  // gallery replaces them (see stay-photos.js).
  const tours = {};
  for (const [slug, p] of Object.entries(PROPERTY_DATA)) {
    tours[slug] = tourFor(slug, p).map(([i, caption]) => ({ file: p.photos[i], caption }));
  }

  function features(slug, p) {
    const labels = (p.amenities || []).map(a => a.label).join(' | ').toLowerCase();
    const seen = tours[slug].map(t => t.caption).join(' | ').toLowerCase();
    const all = `${labels} | ${seen}`;
    const out = [];
    if (/\bpool\b(?! table)/.test(all)) out.push('pool');
    if (/hot tub/.test(all)) out.push('hottub');
    if (/game room|game table|arcade|pool table|foosball|skee ball/.test(all)) out.push('games');
    if (/lake view|over the lake|on the lake/.test(all)) out.push('lake');
    if (p.guests >= 10) out.push('big');
    return out;
  }

  // Biggest first inside each city, because groups have the fewest choices.
  const order = { dallas: 0, austin: 1, houston: 2 };
  const slugs = () => Object.keys(PROPERTY_DATA).sort((a, b) => {
    const A = PROPERTY_DATA[a], B = PROPERTY_DATA[b];
    return order[metroOf(A.city)] - order[metroOf(B.city)] || B.guests - A.guests || (B.reviews || 0) - (A.reviews || 0);
  });

  const highlights = (p) => {
    const a = p.amenities || [];
    return [...a.filter(x => x.premium), ...a.filter(x => !x.premium)]
      .map(x => x.label.replace(/[–—]/g, ' ').replace(/ & /g, ' and '))
      .filter(l => !/^sleeps/i.test(l)).slice(0, 3)
      .map((l, i) => l.split(' ').map((w, j) => (
        // "Pool Table" reads as "pool table", while TV, EV, DART, 85" and Google stay as they are
        /^(Google|Gbps|Mbps|Wi-?Fi|Airbnb)$/i.test(w) || !/^[A-Z][a-z’'-]+(-[A-Z][a-z]+)*$/.test(w) || (i === 0 && j === 0) ? w : w.toLowerCase()
      )).join(' '));
  };

  function direct(listPrice) { return listPrice ? Math.round(listPrice * DIRECT_DISCOUNT) : null; }

  function stay(slug, prices) {
    const p = PROPERTY_DATA[slug];
    const list = prices[slug] && prices[slug].lowestPrice != null ? Math.round(prices[slug].lowestPrice) : null;
    return {
      slug, name: p.name, city: p.city, metro: metroOf(p.city), lat: p.lat, lng: p.lng,
      guests: p.guests, bedrooms: p.beds, baths: p.baths,
      home: !!p.isVilla, rating: p.rating || null, reviews: p.reviews || 0,
      list, price: direct(list), book: bookingUrlFor(slug), feats: features(slug, p),
    };
  }

  function srcset(p, file, widths) {
    if (typeof file === 'string' && file.startsWith('/')) return '';
    return widths.map(w => `${photoUrl(p, file, w)} ${w}w`).join(', ');
  }

  function card(s, index) {
    const p = PROPERTY_DATA[s.slug];
    const tour = tours[s.slug];
    const eager = index < 3;
    const slides = tour.map((t, i) => {
      const src = esc(photoUrl(p, t.file, 720));
      const set = srcset(p, t.file, [480, 720]);
      const alt = esc(`${s.name}${t.caption ? ', ' + t.caption.toLowerCase() : `, photo ${i + 1}`}`);
      const attrs = i === 0
        ? `src="${src}"${set ? ` srcset="${esc(set)}" sizes="(min-width:1100px) 400px, (min-width:680px) 46vw, 92vw"` : ''}${eager ? '' : ' loading="lazy"'}`
        : `data-src="${src}"`;
      return `<a class="slide" href="/glance/${s.slug}" tabindex="-1"${i ? ' aria-hidden="true"' : ''}><img ${attrs} alt="${alt}" decoding="async" draggable="false">${t.caption ? `<span class="slide-cap">${esc(t.caption)}</span>` : ''}</a>`;
    }).join('');
    const rating = s.rating
      ? `<span class="rate">${icon.star}<b>${s.rating.toFixed(2).replace(/0$/, '')}</b> <span class="muted">(${s.reviews})</span></span>`
      : '<span class="rate muted">New</span>';
    const price = s.price
      ? `<span class="muted">From</span> <b>$${s.price.toLocaleString('en-US')}</b> <s>$${s.list.toLocaleString('en-US')}</s> <span class="muted">a night</span>`
      : '';
    return `<article class="stay" data-slug="${s.slug}">
<div class="tour" data-n="${tour.length}">
<div class="tour-track">${slides}</div>
<div class="tour-bars" aria-hidden="true">${tour.map((_, i) => `<i${i ? '' : ' class="on"'}></i>`).join('')}</div>
<button class="tour-next" type="button" aria-label="Next photo of ${esc(s.name)}">${icon.next}</button>
<span class="tag" hidden></span>
</div>
<div class="stay-body">
<div class="stay-top"><h3><a href="/glance/${s.slug}">${esc(s.name)}</a></h3>${rating}</div>
<p class="stay-facts">${esc(s.city)}. Sleeps ${s.guests}, ${plural(s.bedrooms, 'bedroom')}, ${plural(s.baths, 'bath')}</p>
<p class="stay-high">${highlights(p).map(esc).join(', ')}</p>
<p class="stay-note" hidden></p>
<div class="stay-foot"><p class="stay-price">${price}</p><a class="btn btn-quiet stay-book" href="${esc(s.book)}" aria-label="Book ${esc(s.name)}">Book</a></div>
</div>
</article>`;
  }

  async function currentPrices() {
    // Never hold the page for Guesty. The browser asks again if this was empty.
    try {
      return await Promise.race([getPrices(), new Promise(r => setTimeout(() => r({}), 250))]) || {};
    } catch (e) { return {}; }
  }

  function totals() {
    let n = 0, sum = 0;
    for (const p of Object.values(PROPERTY_DATA)) if (p.rating && p.reviews) { n += p.reviews; sum += p.rating * p.reviews; }
    return { reviews: n, rating: n ? (sum / n).toFixed(1) : null };
  }

  // ── Shared shell ──
  const FAVICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%2311201A'/%3E%3Ctext x='50%25' y='54%25' dominant-baseline='central' text-anchor='middle' font-family='Georgia,serif' font-size='40' fill='%23C99845'%3ER%3C/text%3E%3C/svg%3E";
  const NAV = [['/#homes', 'Homes'], ['/availability', 'Available now'], ['/#nearby', 'Nearby'], ['/#story', 'Our story'], ['/management', 'For owners'], ['/#contact', 'Contact']];

  function header(current, overPhoto) {
    const links = NAV.map(([href, label]) => `<a href="${href}"${href === current ? ' aria-current="page"' : ''}>${label}</a>`).join('');
    return `<a class="skip" href="#main">Skip to content</a>
<header class="top${overPhoto ? ' top-over' : ''}">
<a class="mark" href="/" aria-label="Regent home">REGENT</a>
<nav class="top-links" aria-label="Main">${links}</nav>
<button class="icon-btn theme-toggle-btn" type="button" data-theme-toggle aria-label="Switch theme">${icon.sun}${icon.moon}</button>
<button class="icon-btn top-menu" type="button" data-menu-open aria-label="Open menu" aria-expanded="false">${icon.menu}</button>
</header>
<div class="menu" id="menu" hidden>
<div class="menu-head"><span class="mark">REGENT</span><button class="icon-btn" type="button" data-menu-close aria-label="Close menu">${icon.close}</button></div>
<nav aria-label="Menu">${links}</nav>
<div class="menu-foot"><p class="menu-more"><a href="/careers">Careers</a><a href="/regent-inbox">Regent AI</a><a href="https://regentstudio.dev" target="_blank" rel="noopener">Studio</a></p><a class="btn btn-gold" href="/availability">See open dates</a></div>
</div>`;
  }

  function footer(settings) {
    const phone = settings.contact_phone || '(281) 307-1280';
    const email = settings.contact_email || 'hello@bookwithregent.com';
    const socials = [['instagram', 'Instagram'], ['facebook', 'Facebook'], ['tiktok', 'TikTok']]
      .filter(([k]) => /^https?:\/\//.test(settings['social_' + k] || ''))
      .map(([k, n]) => `<li><a href="${esc(settings['social_' + k])}" target="_blank" rel="noopener">${n}</a></li>`).join('');
    const copy = settings.footer_text || `&copy; ${new Date().getFullYear()} Regent Capital Ventures LLC. All rights reserved.`;
    return `<footer class="foot">
<div class="foot-in">
<div class="foot-brand"><a class="mark" href="/">REGENT</a><p>Homes and suites in Dallas, Austin and Houston, booked straight from us.</p></div>
<div><h2>Stay</h2><ul><li><a href="/#homes">All homes</a></li><li><a href="/availability">Available now</a></li><li><a href="/#nearby">Nearby</a></li><li><a href="/#story">Our story</a></li></ul></div>
<div><h2>Work with us</h2><ul><li><a href="/management">For owners</a></li><li><a href="/careers">Careers</a></li><li><a href="/regent-inbox">Regent AI</a></li><li><a href="https://regentstudio.dev" target="_blank" rel="noopener">Studio</a></li></ul></div>
<div><h2>Talk to us</h2><ul><li><a href="tel:${esc(phone.replace(/[^+\d]/g, ''))}">${esc(phone)}</a></li><li><a href="mailto:${esc(email)}">${esc(email)}</a></li>${socials}</ul></div>
</div>
<div class="foot-end"><p>${copy}</p><p><a href="/terms-of-service" target="_blank" rel="noopener">Terms of Service</a><a href="/privacy-policy" target="_blank" rel="noopener">Privacy Policy</a></p></div>
</footer>`;
  }

  function page(o) {
    const settings = o.settings || {};
    const url = siteOrigin + o.path;
    const image = o.image || photoUrl(PROPERTY_DATA['regent-highland'] || Object.values(PROPERTY_DATA)[0], (tours['regent-highland'] || Object.values(tours)[0])[0].file, 1200);
    const banner = settings.announcement_banner
      ? `<div class="banner" id="banner"><p>${settings.announcement_banner}</p><button class="icon-btn" type="button" data-banner-close aria-label="Close message">${icon.close}</button></div>` : '';
    return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(o.title)}</title>
<meta name="description" content="${esc(o.desc)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Regent">
<meta property="og:title" content="${esc(o.title)}">
<meta property="og:description" content="${esc(o.desc)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${esc(image)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(o.title)}">
<meta name="twitter:description" content="${esc(o.desc)}">
<meta name="twitter:image" content="${esc(image)}">
<meta name="theme-color" content="${o.over ? '#11201A' : '#F7F9F5'}">
<link rel="icon" href="${FAVICON}">
<script>try{var t=localStorage.getItem('regent-theme');if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t)}catch(e){}</script>
<link rel="preload" href="${asset('fonts/outfit.woff2')}" as="font" type="font/woff2" crossorigin>
${o.head || ''}
<style>@font-face{font-family:Outfit;font-weight:100 900;font-display:swap;src:url(${asset('fonts/outfit.woff2')}) format('woff2')}</style>
<link rel="stylesheet" href="${asset('site.css')}">${o.css ? `\n<link rel="stylesheet" href="${o.css}">` : ''}
</head>
<body class="${o.body || ''}">
${banner}${header(o.path, o.over)}
<main id="main">
${o.main}
</main>
${footer(settings)}
${o.end || ''}
<script src="/js/theme-toggle.js" defer></script>
<script src="${asset('site.js')}" defer></script>
${(o.scripts || []).map(f => `<script src="${asset(f)}" defer></script>`).join('\n')}
</body>
</html>`;
  }

  function maintenance(res, settings) {
    res.status(503).set('Retry-After', '3600').send(page({
      title: 'Back soon | Regent', desc: 'We are making a few changes.', path: '/', settings: { ...settings, announcement_banner: '' },
      main: '<section class="wrap plain"><h1>Back soon</h1><p>We are making a few changes to the site. Call or text us and we can still help with your stay.</p></section>',
    }));
  }

  // ── Search bar and results, shared by the homepage and /availability ──
  function searchBar() {
    return `<div class="search-dock" id="searchDock"><div class="wrap">
<button class="search-pill" type="button" id="searchOpen" aria-haspopup="dialog">${icon.search}<span><b id="pillWhere">Where to?</b><small id="pillMeta">Any dates, any group</small></span></button>
<form class="search" id="search" action="/availability" role="search" aria-label="Find a home">
<div class="search-head"><h2>Find a home</h2><button class="icon-btn" type="button" id="searchClose" aria-label="Close search">${icon.close}</button></div>
<div class="field f-where">
<label for="where">Where</label>
<input id="where" type="text" placeholder="City, landmark or home" autocomplete="off" autocapitalize="off" spellcheck="false" role="combobox" aria-expanded="false" aria-controls="whereList" aria-autocomplete="list">
<button class="field-x" type="button" id="whereClear" aria-label="Clear location" hidden>${icon.close}</button>
<div class="pop pop-where" id="whereList" role="listbox" aria-label="Places" hidden></div>
</div>
<div class="field f-when">
<button type="button" id="when" aria-expanded="false" aria-controls="cal"><span class="lab">When</span><span id="whenText">Any dates</span></button>
<div class="pop pop-cal" id="cal" hidden></div>
</div>
<div class="field f-who" role="group" aria-labelledby="whoLab">
<span class="lab" id="whoLab">Guests</span>
<div class="step"><button type="button" id="less" aria-label="Fewer guests">&minus;</button><output id="who" aria-live="polite">Any</output><button type="button" id="more" aria-label="More guests">+</button></div>
</div>
<div class="search-go"><button class="btn btn-clear" type="button" id="searchReset">Clear all</button><button class="btn btn-gold" type="submit" id="searchGo">${icon.search}<span>Search</span></button></div>
</form>
</div></div>`;
  }

  function results(list, { title, tabs, groups: given }) {
    const count = (m) => list.filter(s => s.metro === m).length;
    const sets = given || Object.keys(METROS).filter(count).map(m => ({ key: m, label: METROS[m].label, homes: list.filter(s => s.metro === m) }));
    let at = 0;
    const groups = sets.map(g => `<h2 class="group"${g.key ? ` data-group="${g.key}"` : ''}>${g.label} <span>${plural(g.homes.length, 'home')}</span></h2>` + g.homes.map(s => card(s, at++)).join('\n')).join('\n');
    return `<section class="results wrap" id="homes" aria-label="Homes">
${tabs || ''}
<div class="tools">
<div class="tabs" role="group" aria-label="City">
<button type="button" data-metro="all" aria-pressed="true">All <span>${list.length}</span></button>
${Object.keys(METROS).filter(count).map(m => `<button type="button" data-metro="${m}" aria-pressed="false">${METROS[m].name} <span>${count(m)}</span></button>`).join('\n')}
</div>
<div class="chips" role="group" aria-label="Filters">
<button type="button" data-kind="home" aria-pressed="false">Whole homes</button>
<button type="button" data-kind="suite" aria-pressed="false">Suites</button>
${FEATURES.filter(([k]) => list.some(s => s.feats.includes(k))).map(([k, l]) => `<button type="button" data-feat="${k}" aria-pressed="false">${l}</button>`).join('\n')}
</div>
<button class="btn btn-line map-btn" type="button" id="mapBtn" aria-expanded="false" aria-controls="mapPane">${icon.map}<span>Map</span></button>
</div>
<div class="status"><p id="status" aria-live="polite">${title}</p><button class="link" type="button" id="statusClear" hidden>Clear all</button><p class="hint"><span class="for-mouse">Move across a photo to look inside</span><span class="for-touch">Swipe a photo to look inside</span></p></div>
<div class="split">
<div class="grid" id="grid">
${groups}
</div>
<div class="map-pane" id="mapPane" hidden>
<div class="map-top"><button class="btn btn-solid" type="button" id="mapClose">${icon.close}<span>Close map</span></button></div>
<div id="map" role="region" aria-label="Map of homes"></div>
<div class="map-cards" id="mapCards"></div>
</div>
</div>
<div class="none" id="none" hidden><h2>No home fits all of that</h2><p>Try fewer filters or another city. Or tell us what you need and we will look for you.</p><p><button class="btn btn-line" type="button" id="noneClear">Clear filters</button> <a class="btn btn-line" href="/#contact">Message us</a></p></div>
</section>`;
  }

  // Tonight and tomorrow as the server knows them, or null. See peekNow in server.js.
  function now() {
    try { return getNow(); } catch (err) { console.warn('Open homes not ready for the page:', err.message); return null; }
  }

  // Open homes first, in the same groups stays.js makes, so nothing moves when it starts.
  function openFirst(list, known) {
    if (!known) return null;
    const by = Object.fromEntries(known.properties.map(p => [p.slug, p]));
    const tonight = (n) => n && n.today.available && !((n.today.minNights || 1) > 1 && !n.tomorrow.available);
    const A = list.filter(s => tonight(by[s.slug]));
    const B = list.filter(s => !A.includes(s) && by[s.slug] && by[s.slug].tomorrow.available);
    const open = [...A, ...B], rest = list.filter(s => !open.includes(s));
    const day = new Date(known.forDate + 'T00:00:00Z'); day.setUTCDate(day.getUTCDate() + 1);
    const label = A.length && B.length ? 'Open tonight or tomorrow' : A.length ? 'Open tonight'
      : 'Open tomorrow, ' + day.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
    return [{ label, homes: open }, { label: 'Booked tonight and tomorrow', homes: rest }].filter(g => g.homes.length);
  }

  function staysData(list, known) {
    return `<script type="application/json" id="stays">${jsonForScript({
      stays: list, now: known,
      metros: Object.fromEntries(Object.entries(METROS).map(([k, v]) => [k, v.name])),
      spots: GUIDE.map(g => ({ name: g.name, lat: g.lat, lng: g.lng, metro: metroOf(g.area) })),
      assets: { map: asset('map.js'), leafletJs: asset('leaflet/leaflet.js'), leafletCss: asset('leaflet/leaflet.css') },
    })}</script>`;
  }

  // ── Homepage ──
  const HERO = { dallas: ['regent-highland', 0], austin: ['regent-crown', 0], houston: ['regent-metropolitan', 0] };

  function heroPhotos() {
    return Object.entries(HERO).filter(([, [slug]]) => PROPERTY_DATA[slug]).map(([metro, [slug, i]], n) => {
      const p = PROPERTY_DATA[slug];
      const t = tours[slug][i];
      const set = esc(srcset(p, t.file, [720, 1200, 1440, 1920]));
      const src = esc(photoUrl(p, t.file, 1200));
      return { metro, slug, name: p.name, set, src, first: n === 0, alt: `${p.name}, ${t.caption.toLowerCase()}` };
    });
  }

  function guideHtml() {
    const AREAS = [['dallas', 'Dallas area'], ['austin', 'Austin'], ['houston', 'Houston']];
    const tabs = AREAS.map(([k, l], i) => `<button type="button" data-guide="${k}" aria-pressed="${i === 0}">${l} <span>${GUIDE.filter(g => metroOf(g.area) === k).length}</span></button>`).join('');
    const items = GUIDE.map(g => {
      const m = metroOf(g.area);
      return `<li data-area="${m}"${m === 'dallas' ? '' : ' hidden'}><a class="spot" href="${esc(g.url)}" target="_blank" rel="noopener"><img src="/images/attractions/sm/${g.img}.webp" alt="" width="560" height="400" loading="lazy" decoding="async"><h3>${esc(g.name)}</h3><p>${esc(g.desc)}</p></a><button class="link" type="button" data-near="${esc(g.name)}">Homes near here</button></li>`;
    }).join('\n');
    const credits = GUIDE.filter(g => g.credit).map(g => `<li>${esc(g.name)}: <a href="${esc(g.credit.source)}" target="_blank" rel="noopener">${esc(g.credit.author)}</a>, <a href="${esc(g.credit.licenseUrl)}" target="_blank" rel="noopener">${esc(g.credit.license)}</a></li>`).join('');
    return { tabs, items, credits };
  }

  app.get('/index.html', (req, res) => res.redirect(301, '/'));

  app.get('/', async (req, res) => {
    const settings = getSettings();
    if (settings.maintenance_mode === 'true') return maintenance(res, settings);
    const prices = await currentPrices();
    const list = slugs().map(s => stay(s, prices));
    const known = now();
    const t = totals();
    const hero = heroPhotos();
    const guide = guideHtml();
    const phone = settings.contact_phone || '(281) 307-1280';
    const email = settings.contact_email || 'hello@bookwithregent.com';
    const cityButtons = hero.map(h => `<button type="button" data-hero="${h.metro}" aria-pressed="false">${METROS[h.metro].name}</button>`);
    const headline = settings.hero_headline
      ? settings.hero_headline
      // Each comma stays on the line of the city before it
      : `Stay in ${cityButtons.slice(0, -1).map((b, i, all) => `<span class="nowrap">${b}${i < all.length - 1 ? ',' : ''}</span>`).join(' ')} or ${cityButtons.slice(-1)}`;
    const sub = settings.hero_subheadline
      ? esc(settings.hero_subheadline)
      : `${list.length} homes and suites, booked straight from us. That saves you 5% every night.`;
    const crown = PROPERTY_DATA['regent-crown'];
    const main = fill(view('home.html'), {
      heroPhotos: hero.map(h => `<img data-metro="${h.metro}" ${h.first ? `class="on" src="${h.src}" srcset="${h.set}" fetchpriority="high"` : `data-src="${h.src}" data-srcset="${h.set}"`} sizes="100vw" alt="${esc(h.alt)}" decoding="async">`).join('\n'),
      heroLinks: hero.map(h => `<a data-metro="${h.metro}" href="/glance/${h.slug}"${h.first ? '' : ' hidden'}>${esc(h.name)}</a>`).join(''),
      headline, sub,
      proof: t.rating ? `<span class="rate">${icon.star}<b>${t.rating}</b></span> from ${t.reviews} guest reviews` : '',
      search: searchBar(),
      results: results(list, { title: `${list.length} homes in Texas` }),
      homeCount: list.length,
      storyPhoto: esc(photoUrl(crown, tours['regent-crown'][2].file, 1200)),
      storySet: esc(srcset(crown, tours['regent-crown'][2].file, [480, 720, 1200])),
      guideTabs: guide.tabs, guideItems: guide.items, guideCredits: guide.credits,
      prev: icon.prev, next: icon.next,
      phone: esc(phone), phoneHref: esc(phone.replace(/[^+\d]/g, '')), email: esc(email),
      homeOptions: list.map(s => `<option value="${esc(s.name)}">${esc(s.name)}, ${esc(s.city)}</option>`).join(''),
    });
    res.set('Cache-Control', 'no-cache');
    res.send(page({
      title: 'Regent | Short stays in Dallas, Austin and Houston',
      desc: `${list.length} homes and suites across Dallas and Fort Worth, Austin and Houston. Search by city or landmark, look through every home, and book direct for 5% less.`,
      path: '/', settings, over: true, body: 'home', main,
      head: `<link rel="preconnect" href="https://a0.muscache.com">
<link rel="preload" as="image" href="${hero[0].src}" imagesrcset="${hero[0].set}" imagesizes="100vw" fetchpriority="high">
<script type="application/ld+json">${jsonForScript({
        '@context': 'https://schema.org', '@type': 'LodgingBusiness', name: 'Regent', legalName: 'Regent Capital Ventures LLC',
        description: 'Homes and suites for short stays across Dallas and Fort Worth, Austin and Houston.',
        url: siteOrigin + '/', image: photoUrl(PROPERTY_DATA['regent-highland'], tours['regent-highland'][0].file, 1200),
        telephone: '+1-281-307-1280', email: 'hello@bookwithregent.com', priceRange: '$$$',
        areaServed: ['Dallas-Fort Worth, Texas', 'Austin, Texas', 'Houston, Texas'].map(name => ({ '@type': 'AdministrativeArea', name })),
        address: { '@type': 'PostalAddress', addressRegion: 'Texas', addressCountry: 'US' }, brand: { '@type': 'Brand', name: 'Regent' },
      })}</script>`,
      end: staysData(list, known), scripts: ['stays.js'],
    }));
  });

  // ── Available now ──
  app.get('/availability', async (req, res) => {
    const settings = getSettings();
    if (settings.maintenance_mode === 'true') return maintenance(res, settings);
    const prices = await currentPrices();
    const list = slugs().map(s => stay(s, prices));
    const known = now();
    const main = fill(view('availability.html'), {
      search: searchBar(),
      results: results(list, { title: 'Checking tonight and tomorrow', groups: openFirst(list, known) }),
    });
    res.set('Cache-Control', 'no-cache');
    res.send(page({
      title: 'Available now | Regent',
      desc: 'See which Regent homes are open tonight, tomorrow or this weekend in Dallas, Austin and Houston, or check your own dates.',
      path: '/availability', settings, body: 'avail', main,
      head: '<link rel="preconnect" href="https://a0.muscache.com">',
      end: staysData(list, known), scripts: ['stays.js'],
    }));
  });

  // ── Terms and privacy ──
  // views/terms.html and views/privacy.html hold the legal text and nothing else.
  const legal = (file, o) => (req, res) => {
    const settings = getSettings();
    const body = view(file);
    const toc = [...body.matchAll(/<section class="doc-sec" id="([^"]+)">\s*<h2>([\s\S]*?)<\/h2>/g)]
      .map(m => `<li><a href="#${m[1]}">${m[2]}</a></li>`).join('');
    res.set('Cache-Control', 'no-cache');
    res.send(page({
      ...o, settings, body: 'legal',
      main: fill(view('legal.html'), { heading: o.heading, lede: o.lede, updated: o.updated, toc, body, other: o.other }),
    }));
  };
  // ── Owners, careers, guest rewards ── same shell, their own forms and scripts
  const EXTRA = {
    management: ['/management', 'Property management in Dallas and Fort Worth | Regent', 'Regent runs short term rentals for homeowners across Dallas and Fort Worth. See what your home could earn and get a free estimate.', 'own-page'],
    careers: ['/careers', 'Careers | Regent', 'Join Regent as our Property Operations & Automation Manager, a hybrid hospitality and AI automation role based in Dallas and Fort Worth.', ''],
    reward: ['/reward', 'Guest rewards | Regent', "Loved your stay at a Regent property? Leave a review, share your proof, and we'll send you a $5 gift card.", ''],
  };
  for (const [name, [route, title, desc, body]] of Object.entries(EXTRA)) {
    app.get(route, (req, res) => {
      const settings = getSettings();
      const css = asset('pages.css');
      res.set('Cache-Control', 'no-cache').send(page({
        title, desc, path: route, settings, body,
        css: name === 'management' ? '' : css,
        main: view(`${name}.html`).split('{{css}}').join(css),
      }));
    });
  }

  app.get('/terms-of-service', legal('terms.html', {
    title: 'Terms of Service | Regent', path: '/terms-of-service', heading: 'Terms of Service',
    desc: 'The terms for booking and staying at a Regent short-term rental: payment, cancellations, house rules, damage, safety and liability.',
    lede: 'The agreement between you and Regent when you book, stay with us or use this website. Please read it before you book.',
    updated: '31 December 2026', other: '<a href="/privacy-policy">Read the Privacy Policy</a>',
  }));
  app.get('/terms', (req, res) => res.redirect(301, '/terms-of-service'));
  app.get('/privacy-policy', legal('privacy.html', {
    title: 'Privacy Policy | Regent', path: '/privacy-policy', heading: 'Privacy Policy',
    desc: 'How Regent collects, uses, shares and protects your personal information, and how to ask us to change or delete it.',
    lede: 'Book with Regent is a direct-booking business, which means the people we hear from are usually our own guests. This page explains exactly what we collect, why we collect it, who else sees it, and how to ask us to change or delete it.',
    updated: '20 September 2026', other: '<a href="/terms-of-service">Read the Terms of Service</a>',
  }));
  app.get('/privacy', (req, res) => res.redirect(301, '/privacy-policy'));

  return { page, asset };
}

module.exports = { mountSitePages, metroOf };
