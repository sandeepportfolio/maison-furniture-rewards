/* Map of homes. Loaded only when someone opens it (see mapTo in stays.js). */
(function () {
  'use strict';
  var L = window.L, map, ctx, pins = {}, place = null, active = null, list = [], groups = {}, cardsBox = document.getElementById('mapCards'), quiet = 0;
  // CARTO marks tiles "API key required" without this. It is their public browser key, sent with every tile.
  var CARTO_KEY = 'cb1_3ybe_1_5724dc413473bb29ba767126';
  var tiles, theme = function () { return document.documentElement.dataset.theme === 'dark' ? 'dark_all' : 'rastertiles/voyager'; };

  function priceOf(s) { return s.price ? ctx.usd(s.price) : s.name.replace('Regent ', ''); }
  function make(o) {
    ctx = o;
    map = L.map('map', { zoomControl: false, attributionControl: true, zoomSnap: 0.5, scrollWheelZoom: true, minZoom: 5, maxZoom: 17 });
    if (!o.full) L.control.zoom({ position: 'topright' }).addTo(map);
    tiles = L.tileLayer('https://{s}.basemaps.cartocdn.com/' + theme() + '/{z}/{x}/{y}{r}.png?key=' + CARTO_KEY, { subdomains: 'abcd', maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, &copy; <a href="https://carto.com/attributions">CARTO</a>' }).addTo(map);
    new MutationObserver(function () { tiles.setUrl('https://{s}.basemaps.cartocdn.com/' + theme() + '/{z}/{x}/{y}{r}.png?key=' + CARTO_KEY); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    o.stays.forEach(function (s) {
      var m = L.marker([s.lat, s.lng], { keyboard: true, title: s.name, alt: s.name + (s.price ? ', from ' + o.usd(s.price) : ''), icon: L.divIcon({ className: '', iconSize: [0, 0], html: '<span class="pin">' + priceOf(s) + '</span>' }) });
      m.on('click', function () { tap(s.slug); });
      m.on('keypress', function (e) { if (e.originalEvent.key === 'Enter') tap(s.slug); });
      pins[s.slug] = m;
      var c = o.cards[s.slug];
      c.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse' && !document.getElementById('mapPane').hidden) light(s.slug); });
      c.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') light(null); });
    });
    map.on('zoomend moveend', declutter);
    // Swiping the cards moves the map
    var t = 0;
    cardsBox.addEventListener('scroll', function () {
      clearTimeout(t);
      t = setTimeout(function () {
        if (Date.now() < quiet) return;
        var mid = cardsBox.scrollLeft + cardsBox.clientWidth / 2, best = null, gap = 1e9;
        Array.prototype.forEach.call(cardsBox.children, function (c) { var d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid); if (d < gap) { gap = d; best = c; } });
        if (best && best.dataset.slug !== active) select(best.dataset.slug, 'cards');
      }, 90);
    }, { passive: true });
  }
  function pinEl(slug) { var e = pins[slug] && pins[slug].getElement(); return e && e.firstElementChild; }
  function light(slug) {
    if (active) { var a = pinEl(active); if (a) a.classList.remove('on'); ctx.cards[active].classList.remove('lit'); }
    active = slug;
    if (slug) { var b = pinEl(slug); if (b) b.classList.add('on'); pins[slug].setZIndexOffset(1000); }
    Object.keys(pins).forEach(function (k) { if (k !== slug) pins[k].setZIndexOffset(0); });
    declutter();
  }
  function select(slug, from) {
    light(slug);
    Array.prototype.forEach.call(cardsBox.children, function (c) { c.classList.toggle('on', c.dataset.slug === slug); });
    if (ctx.full) {
      if (from === 'pin') { var c = cardsBox.querySelector('[data-slug="' + slug + '"]'); quiet = Date.now() + 700; cardsBox.scrollTo({ left: c.offsetLeft + c.offsetWidth / 2 - cardsBox.clientWidth / 2, behavior: 'smooth' }); }
      else {
        // Close enough that this pin has room of its own, and above the cards
        var z = Math.max(map.getZoom(), 10.5), p = map.project(pins[slug].getLatLng(), z).add([0, 70]);
        map.flyTo(map.unproject(p, z), z, { duration: 0.45 });
      }
    } else {
      ctx.cards[slug].classList.add('lit');
      ctx.cards[slug].scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
  // Homes that would sit on each other share one pin that says how many there are
  function declutter() {
    if (!map) return;
    var lead = [], order = list.slice().sort(function (a, b) { return (b.slug === active) - (a.slug === active); });
    order.forEach(function (s) {
      var p = map.latLngToContainerPoint(pins[s.slug].getLatLng());
      var home = lead.filter(function (q) { return Math.abs(q.p.x - p.x) < 72 && Math.abs(q.p.y - p.y) < 36; })[0];
      if (home) home.all.push(s); else lead.push({ p: p, all: [s] });
      var box = pins[s.slug].getElement(); if (box) box.style.display = home ? 'none' : '';
    });
    groups = {};
    lead.forEach(function (g) {
      var s = g.all[0], e = pinEl(s.slug); groups[s.slug] = g.all;
      if (e) e.textContent = g.all.length > 1 && s.slug !== active ? g.all.length + ' homes' : priceOf(s);
    });
  }
  function tap(slug) {
    var g = groups[slug] || [];
    if (g.length < 2) return select(slug, 'pin');
    var b = L.latLngBounds(g.map(function (s) { return [s.lat, s.lng]; }));
    if (slug !== active && map.getZoom() < 15 && map.getBoundsZoom(b, false, L.point(120, 120)) > map.getZoom()) return map.flyToBounds(b, { paddingTopLeft: [60, 84], paddingBottomRight: [60, ctx.full ? 190 : 60], maxZoom: 15, duration: 0.45 });
    // Same building: each tap shows the next home there
    var names = g.map(function (s) { return s.slug; }).sort();
    select(slug === active ? names[(names.indexOf(slug) + 1) % names.length] : slug, 'pin');
  }
  function update(shown, where) {
    if (!map) return;
    list = shown.slice();
    Object.keys(pins).forEach(function (k) { var on = list.some(function (s) { return s.slug === k; }); if (on && !map.hasLayer(pins[k])) pins[k].addTo(map); if (!on && map.hasLayer(pins[k])) map.removeLayer(pins[k]); });
    if (place) { map.removeLayer(place); place = null; }
    var pts = list.map(function (s) { return [s.lat, s.lng]; });
    if (where && where.type === 'spot') {
      place = L.marker([where.lat, where.lng], { interactive: false, icon: L.divIcon({ className: '', iconSize: [0, 0], html: '<span class="pin place">' + ctx.esc(where.name) + '</span>' }) }).addTo(map);
      pts.push([where.lat, where.lng]);
    }
    if (active && !list.some(function (s) { return s.slug === active; })) active = null;
    if (ctx.full) {
      cardsBox.innerHTML = list.map(function (s) {
        var img = ctx.cards[s.slug].querySelector('.slide img').src.replace(/im_w=\d+/, 'im_w=240').replace(/w_\d+,/, 'w_240,');
        var d = where && where.type === 'spot' ? ctx.plural(Math.max(1, Math.round(ctx.miles(where, s))), 'mile') + ' away' : s.city + ', sleeps ' + s.guests;
        return '<a class="map-card" data-slug="' + s.slug + '" href="/glance/' + s.slug + '"><img src="' + ctx.esc(img) + '" alt="" loading="lazy"><div><b>' + ctx.esc(s.name) + '</b><span>' + ctx.esc(d) + '</span><strong>' + (s.price ? 'From ' + ctx.usd(s.price) + ' a night' : 'See home') + '</strong></div></a>';
      }).join('');
      cardsBox.scrollLeft = 0; quiet = Date.now() + 400;
    }
    if (pts.length) map.fitBounds(pts, { paddingTopLeft: [48, ctx.full ? 84 : 48], paddingBottomRight: [48, ctx.full ? 164 : 48], maxZoom: 13, animate: false });
    declutter();
  }
  window.RegentMap = {
    open: function (o) { if (!map) make(o); ctx = Object.assign(ctx || {}, o); setTimeout(function () { map.invalidateSize(); }, 0); map.invalidateSize(); },
    update: update,
  };
})();
