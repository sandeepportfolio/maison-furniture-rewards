/* Homes on the homepage and Available Now: photo tours, search, calendar, results. */
(function () {
  'use strict';
  var D = JSON.parse(document.getElementById('stays').textContent);
  var STAYS = D.stays, METROS = D.metros, SPOTS = D.spots;
  var bySlug = {}; STAYS.forEach(function (s) { bySlug[s.slug] = s; });
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
  var root = document.documentElement;
  var isAvail = document.body.classList.contains('avail');
  var mouse = matchMedia('(hover:hover) and (pointer:fine)');
  var small = matchMedia('(max-width:859px)');
  var calm = matchMedia('(prefers-reduced-motion:reduce)');
  var usd = function (n) { return '$' + Math.round(n).toLocaleString('en-US'); };
  var plural = function (n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  function el(tag, cls, html) { var n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; }

  // Dates are plain YYYY-MM-DD strings in Texas time, never local Date objects.
  function texasToday() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  function addDays(d, n) { var t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
  function nightsBetween(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 864e5); }
  function short(d) { return new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }); }
  function long(d) { return new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }); }
  function span(a, b) { return short(a) + ' to ' + short(b); }
  var TODAY = texasToday();

  /* ── Photo tours ───────────────────────────────────────────────────────
     Touch: a native swipe strip. Mouse: moving across the photo walks through
     it. Later photos load only once a card is close or being looked at. */
  function load(slide) {
    var img = slide && slide.firstElementChild;
    if (img && img.dataset.src) { img.src = img.dataset.src; delete img.dataset.src; }
    return img;
  }
  function Tour(box) {
    var track = $('.tour-track', box), slides = track.children, bars = $('.tour-bars', box).children;
    var at = 0, wanted = 0;
    function paint(i) { if (i === at) return; bars[at].classList.remove('on'); at = i; bars[i].classList.add('on'); }
    function show(i) {
      wanted = i = Math.max(0, Math.min(slides.length - 1, i));
      var img = load(slides[i]);
      var go = function () { if (wanted === i) { track.scrollLeft = slides[i].offsetLeft; paint(i); } };
      if (!img || img.complete) go(); else { img.addEventListener('load', go, { once: true }); img.addEventListener('error', go, { once: true }); }
    }
    function all() { for (var i = 0; i < slides.length; i++) load(slides[i]); }
    box.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse') all(); });
    box.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse') return;
      var r = box.getBoundingClientRect();
      show(Math.floor((e.clientX - r.left) / r.width * slides.length));
    });
    box.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') show(0); });
    var raf = 0;
    track.addEventListener('scroll', function () {
      if (raf) return;
      raf = requestAnimationFrame(function () {
        raf = 0;
        var i = Math.round(track.scrollLeft / track.clientWidth);
        if (!slides[i]) return;
        if (!mouse.matches) paint(i);
        load(slides[i + 1]); load(slides[i + 2]);
      });
    }, { passive: true });
    track.addEventListener('touchstart', function () { api.touched = true; all(); }, { passive: true });
    $('.tour-next', box).addEventListener('click', function () { show((at + 1) % slides.length); });
    var api = {
      box: box, touched: false, show: show,
      near: function () { load(slides[1]); },
      step: function () {
        var i = Math.round(track.scrollLeft / track.clientWidth) + 1;
        if (i >= slides.length) return false;
        var img = load(slides[i]); load(slides[i + 1]);
        if (img && !img.complete) return true;
        track.scrollTo({ left: slides[i].offsetLeft, behavior: 'smooth' });
        return true;
      },
      rewind: function () { track.scrollTo({ left: 0, behavior: 'smooth' }); }
    };
    return api;
  }
  var tours = new Map();
  $$('.tour').forEach(function (b) { tours.set(b, Tour(b)); });
  var nearby = new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { tours.get(e.target).near(); nearby.unobserve(e.target); } });
  }, { rootMargin: '200px 0px' });
  tours.forEach(function (t, b) { nearby.observe(b); });

  /* On a phone the home you stop on shows its photos by itself, once. A touch,
     data saver or reduced motion turns it off. */
  (function () {
    var saver = navigator.connection && navigator.connection.saveData;
    if (mouse.matches || calm.matches || saver) return;
    var rest = 0, tick = 0, live = null, seen = new WeakSet();
    function stop() { clearInterval(tick); tick = 0; live = null; }
    function centred() {
      var mid = innerHeight * 0.45, best = null, gap = innerHeight * 0.22;
      tours.forEach(function (t, b) {
        var r = b.getBoundingClientRect();
        if (!r.height) return;
        var d = Math.abs(r.top + r.height / 2 - mid);
        if (d < gap) { gap = d; best = t; }
      });
      return best;
    }
    function play() {
      if (document.hidden || root.classList.contains('locked')) return;
      var t = centred();
      if (!t || t.touched || seen.has(t)) return;
      live = t; seen.add(t);
      var turns = 0;
      tick = setInterval(function () {
        if (t.touched) return stop();
        if (++turns > 3 || !t.step()) { stop(); setTimeout(function () { if (!t.touched) t.rewind(); }, 200); }
      }, 1500);
    }
    addEventListener('scroll', function () {
      if (live) stop();
      clearTimeout(rest); rest = setTimeout(play, 700);
    }, { passive: true });
  })();

  /* ── State ─────────────────────────────────────────────────────────── */
  var S = { place: null, from: null, to: null, guests: 0, kind: null, feats: new Set() };
  // The page carries tonight and tomorrow when the server already knows them.
  // `stale` means it is older than usual: show it, say so, and check again now.
  var live = D.now && D.now.forDate === TODAY ? D.now : null;
  var liveAt = live ? Date.now() - live.ageMs : 0;
  var dated = null;     // answer for S.from and S.to
  var cache = new Map();
  var ask = 0;

  function miles(a, b) {
    var r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos((a.lat + b.lat) / 2 * r), y = (b.lat - a.lat) * r;
    return Math.sqrt(x * x + y * y) * 3958.8;
  }

  /* ── Cards ─────────────────────────────────────────────────────────── */
  var grid = $('#grid'), status = $('#status'), none = $('#none'), notice = $('#notice');
  var cards = {}; $$('.stay').forEach(function (c) { cards[c.dataset.slug] = c; });
  var heads = $$('.group');

  function bookUrl(s, from, to) {
    if (!from || s.book.indexOf('guestybookings.com') < 0) return s.book;
    var q = 'checkIn=' + from + '&checkOut=' + to + (S.guests ? '&minOccupancy=' + S.guests : '');
    return s.book + (s.book.indexOf('?') < 0 ? '?' : '&') + q;
  }
  function priceHtml(s) {
    return s.price ? '<span class="muted">From</span> <b>' + usd(s.price) + '</b> <s>' + usd(s.list) + '</s> <span class="muted">a night</span>' : '';
  }
  function nightHtml(day, word) {
    if (!day || !day.price) return null;
    return '<b>' + usd(day.price * 0.95) + '</b> <s>' + usd(day.price) + '</s> <span class="muted">' + word + '</span>';
  }
  function dress(s, o) {
    var c = cards[s.slug], tag = $('.tag', c), note = $('.stay-note', c);
    o = o || {};
    tag.hidden = !o.tag; tag.textContent = o.tag || ''; tag.classList.toggle('good', !!o.good);
    note.hidden = !o.note; note.innerHTML = o.note || '';
    $('.stay-price', c).innerHTML = o.price || priceHtml(s);
    $('.stay-book', c).href = bookUrl(s, o.from, o.to);
    c.classList.toggle('off', !!o.off);
    return c;
  }
  // Tonight needs tomorrow night too when the home asks for two nights.
  function openTonight(n) { return n && n.today && n.today.available && !((n.today.minNights || 1) > 1 && n.tomorrow && !n.tomorrow.available); }
  function openTomorrow(n) { return n && n.tomorrow && n.tomorrow.available; }
  function minNote(day) { var m = day && day.minNights; return m > 1 ? m + ' night minimum. ' : ''; }
  function distNote(s) {
    if (!S.place || S.place.type !== 'spot') return '';
    var m = miles(S.place, s);
    return (m < 0.6 ? 'Under a mile' : 'About ' + plural(Math.round(m), 'mile')) + ' from ' + esc(S.place.name) + '. ';
  }

  function matches(s) {
    var p = S.place;
    if (p) {
      if (p.type === 'metro' && s.metro !== p.key) return false;
      if (p.type === 'city' && s.city !== p.name) return false;
      if (p.type === 'spot' && s.metro !== p.metro) return false;
      if (p.type === 'home' && s.slug !== p.slug) return false;
    }
    if (S.guests && s.guests < S.guests) return false;
    if (S.kind && (S.kind === 'home') !== s.home) return false;
    var ok = true;
    S.feats.forEach(function (f) { if (s.feats.indexOf(f) < 0) ok = false; });
    return ok;
  }
  function placeWords() {
    var p = S.place;
    if (!p) return 'in Texas';
    if (p.type === 'spot') return 'near ' + p.name;
    if (p.type === 'metro') return p.key === 'dallas' ? 'around Dallas' : 'around ' + METROS[p.key];
    if (p.type === 'city') return 'in ' + p.name;
    return '';
  }
  function head(text, n) { return el('h2', 'group', esc(text) + (n == null ? '' : ' <span>' + plural(n, 'home') + '</span>')); }

  var shown = STAYS.slice();
  function render() {
    var list = STAYS.filter(matches);
    if (S.place && S.place.type === 'spot') list.sort(function (a, b) { return miles(S.place, a) - miles(S.place, b); });
    var out = [], order = [];
    function put(s, o) { out.push(dress(s, o)); order.push(s); }
    var words = '';

    if (S.from && S.to) {
      var by = {}; if (dated) dated.properties.forEach(function (p) { by[p.slug] = p; });
      var n = nightsBetween(S.from, S.to), open = [], near = [], gone = [], unsure = [];
      list.forEach(function (s) {
        var a = by[s.slug];
        if (!a || a.availabilityUnknown) unsure.push([s, a]);
        else if (a.available && (a.minNights || 1) <= n) open.push([s, a]);
        else if (a.available || (a.alternativeDates || []).length) near.push([s, a]);
        else gone.push([s, a]);
      });
      if (dated) {
        words = open.length ? plural(open.length, 'home') + ' ' + placeWords() + ' open ' + span(S.from, S.to)
          : 'Nothing ' + placeWords() + ' is open for exactly ' + span(S.from, S.to);
        if (open.length) {
          out.push(head('Open for your dates', open.length));
          open.forEach(function (x) {
            put(x[0], {
              tag: 'Open', good: true, from: S.from, to: S.to, note: distNote(x[0]),
              price: x[1].totalPrice ? '<b>' + usd(x[1].totalPrice) + '</b> <span class="muted">for ' + plural(n, 'night') + '</span><small>Before 5% off, cleaning fee and taxes</small>' : null
            });
          });
        }
        if (near.length) {
          out.push(head('Close to your dates', near.length));
          near.forEach(function (x) {
            var alts = (x[1].alternativeDates || []).slice(0, 3), note = distNote(x[0]);
            if (x[1].available) note += 'Open, but needs ' + plural(x[1].minNights, 'night') + ' or more.';
            else note += 'Booked on part of your dates. Open for:';
            if (alts.length && !x[1].available) note += '<span class="alts">' + alts.map(function (a) { return '<button type="button" data-from="' + a.checkIn + '" data-to="' + a.checkOut + '">' + span(a.checkIn, a.checkOut) + '</button>'; }).join('') + '</span>';
            put(x[0], { note: note });
          });
        }
        if (unsure.length) { out.push(head('Check these on the booking page', unsure.length)); unsure.forEach(function (x) { put(x[0], { from: S.from, to: S.to, note: distNote(x[0]) + 'We could not confirm these dates just now.' }); }); }
        if (gone.length) { out.push(head('Booked for your dates', gone.length)); gone.forEach(function (x) { put(x[0], { tag: 'Booked', off: true, note: distNote(x[0]) }); }); }
      } else {
        words = 'Checking ' + span(S.from, S.to);
        list.forEach(function (s) { put(s, { note: distNote(s) }); });
      }
    } else if (isAvail) {
      var L = {}; if (live) live.properties.forEach(function (p) { L[p.slug] = p; });
      var known = live && !live.availabilityUnknown && !(live.degraded && live.properties.every(function (p) { return p.availabilityUnknown; }));
      if (!live) { words = 'Checking tonight and tomorrow'; list.forEach(function (s) { put(s, {}); }); }
      else if (!known) { words = plural(list.length, 'home') + ' ' + placeWords(); list.forEach(function (s) { put(s, { note: distNote(s) }); }); }
      else {
        var A = list.filter(function (s) { return openTonight(L[s.slug]); });
        var B = list.filter(function (s) { return A.indexOf(s) < 0 && openTomorrow(L[s.slug]); });
        var C = list.filter(function (s) { return A.indexOf(s) < 0 && B.indexOf(s) < 0; });
        words = A.length + B.length ? plural(A.length + B.length, 'home') + ' ' + placeWords() + ' open tonight or tomorrow' : 'Every home ' + placeWords() + ' is booked tonight and tomorrow';
        // One group, so a single open home never sits alone in a row
        if (A.length + B.length) out.push(head(A.length && B.length ? 'Open tonight or tomorrow' : A.length ? 'Open tonight' : 'Open tomorrow, ' + long(addDays(TODAY, 1)), A.length + B.length));
        A.concat(B).forEach(function (s) {
          var day = A.indexOf(s) >= 0 ? 'tonight' : 'tomorrow', d = L[s.slug][day === 'tonight' ? 'today' : 'tomorrow'];
          put(s, { tag: 'Open ' + day, good: true, note: distNote(s) + minNote(d), price: nightHtml(d, day) });
        });
        if (C.length) { out.push(head('Booked tonight and tomorrow', C.length)); C.forEach(function (s) { put(s, { note: distNote(s) + (L[s.slug].availabilityUnknown ? 'We could not check this one just now.' : 'Open on other dates. Pick yours above.') }); }); }
      }
    } else {
      var N = {}; if (live) live.properties.forEach(function (p) { N[p.slug] = p; });
      var plainView = !S.place && !S.guests && !S.kind && !S.feats.size;
      words = plural(list.length, 'home') + ' ' + placeWords();
      var last = null;
      list.forEach(function (s) {
        if (plainView && s.metro !== last) { last = s.metro; out.push(heads.filter(function (h) { return h.dataset.group === last; })[0]); }
        var n = N[s.slug], t = openTonight(n) ? 'Open tonight' : openTomorrow(n) ? 'Open tomorrow' : '';
        put(s, { tag: t, good: true, note: distNote(s) });
      });
    }
    if (isAvail && !S.from && live && live.stale) words += '. Checking for changes';
    // Leave the cards alone when nothing moved, and keep each photo strip where
    // it was when something did: moving an element resets its scroll.
    out = out.filter(Boolean);
    var same = out.length === grid.children.length && out.every(function (el, i) { return grid.children[i] === el; });
    if (!same) {
      var held = $$('.tour-track', grid).map(function (t) { return [t, t.scrollLeft]; });
      grid.replaceChildren.apply(grid, out);
      held.forEach(function (h) { if (h[1]) h[0].scrollLeft = h[1]; });
    }
    status.textContent = S.place && S.place.type === 'home' && !S.from ? S.place.name : words;
    none.hidden = list.length > 0; grid.hidden = !list.length;
    shown = order;
    if (window.RegentMap) window.RegentMap.update(shown, S.place);
    // Tonight's list is noise once someone has picked their own dates
    if ($('#open')) $('#open').hidden = !!S.from || !openCount;
    paintControls();
  }

  /* ── Availability ──────────────────────────────────────────────────── */
  function say(msg) { notice.hidden = !msg; notice.innerHTML = msg ? '<span>' + esc(msg) + '</span>' : ''; }
  function getJson(url, ms) {
    var c = new AbortController(), t = setTimeout(function () { c.abort(); }, ms || 20000);
    return fetch(url, { signal: c.signal }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).finally(function () { clearTimeout(t); });
  }
  function loadNow() {
    return getJson('/api/availability/now', 45000).then(function (d) {
      if (!d || !Array.isArray(d.properties)) throw new Error('empty');
      live = d; liveAt = Date.now(); if (d.degraded && isAvail && !S.from) say(d.notice || 'Live dates are refreshing. Open a home to check exact dates.');
      render(); openStrip();
    }).catch(function () {
      openCount = 0; if ($('#open')) $('#open').hidden = true;
      if (isAvail && !S.from) { live = { properties: [], availabilityUnknown: true }; say('We could not load live dates just now. Open a home to check, or pick your dates above.'); render(); }
    });
  }
  // Answers for a pair of dates, kept for five minutes. A request already on its
  // way is shared, so a weekend asked for ahead of time is never asked for twice.
  var KEEP = 3e5;
  function dates(from, to) {
    var key = from + to, c = cache.get(key);
    if (c && (!c.at || Date.now() - c.at < KEEP)) return c.p;
    c = { at: 0 };
    c.p = getJson('/api/availability/check?checkIn=' + from + '&checkOut=' + to, 45000).then(function (d) {
      if (d.degraded) cache.delete(key); else { c.at = Date.now(); c.d = d; }
      return d;
    }, function (e) { cache.delete(key); throw e; });
    cache.set(key, c);
    return c.p;
  }
  function checkDates() {
    var key = S.from + S.to, mine = ++ask;
    say('');
    var ready = cache.get(key);
    if (ready && ready.d && Date.now() - ready.at < KEEP) { dated = ready.d; render(); return Promise.resolve(); }
    dated = null; grid.classList.add('busy'); render();
    return dates(S.from, S.to).then(function (d) {
      if (mine !== ask) return;
      dated = d; if (d.degraded) say(d.notice || 'Live dates are refreshing. Open a home to check exact dates.');
    }).catch(function () {
      if (mine !== ask) return;
      dated = { properties: [] }; say('We could not check those dates just now. The booking page for each home has the live calendar.');
    }).finally(function () { if (mine === ask) { grid.classList.remove('busy'); render(); } });
  }
  var openCount = 1;   // the strip holds its place until live dates arrive
  function openStrip() {
    var ul = $('#openList'); if (!ul) return;
    var tonight = [], tomorrow = [];
    live.properties.forEach(function (p) {
      var s = bySlug[p.slug]; if (!s) return;
      if (openTonight(p)) tonight.push([s, p.today, 'tonight']); else if (openTomorrow(p)) tomorrow.push([s, p.tomorrow, 'tomorrow']);
    });
    var all = tonight.concat(tomorrow);
    openCount = all.length; $('#open').hidden = !!S.from || !openCount;
    ul.innerHTML = all.map(function (x) {
      var img = $('.slide img', cards[x[0].slug]).src.replace(/im_w=\d+/, 'im_w=240').replace(/w_\d+,/, 'w_240,');
      return '<li><a href="/glance/' + x[0].slug + '"><img src="' + esc(img) + '" alt="" loading="lazy"><div><b>' + esc(x[0].name) + '</b><span>' + esc(x[0].city) + ', sleeps ' + x[0].guests + '</span><span class="now">' + (x[1].price ? usd(x[1].price * 0.95) + ' ' : 'Open ') + x[2] + '</span></div></a></li>';
    }).join('');
  }

  /* ── Search bar ────────────────────────────────────────────────────── */
  var form = $('#search'), dock = $('#searchDock'), where = $('#where'), list = $('#whereList');
  var when = $('#when'), cal = $('#cal'), who = $('#who');

  function paintControls() {
    var p = S.place, name = p ? (p.type === 'metro' ? METROS[p.key] : p.name) : '';
    if (document.activeElement !== where) where.value = name;
    $('#whereClear').hidden = !p;
    $('#whenText').textContent = S.from ? (S.to ? span(S.from, S.to) : short(S.from) + ', pick a last day') : 'Any dates';
    who.textContent = S.guests || 'Any';
    $('#less').disabled = !S.guests; $('#more').disabled = S.guests >= 16;
    $('#pillWhere').textContent = name || 'Where to?';
    $('#pillMeta').textContent = (S.from && S.to ? span(S.from, S.to) : 'Any dates') + ', ' + (S.guests ? plural(S.guests, 'guest') : 'any group');
    $('#statusClear').hidden = !(p || S.from || S.guests || S.kind || S.feats.size);
    var metro = p ? (p.type === 'metro' ? p.key : null) : 'all';
    $$('[data-metro]', $('.tools')).forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.metro === metro)); });
    $$('[data-hero]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.hero === metro)); });
    $$('[data-kind]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.kind === S.kind)); });
    $$('[data-feat]').forEach(function (b) { b.setAttribute('aria-pressed', String(S.feats.has(b.dataset.feat))); });
    $$('[data-quick]').forEach(function (b) { var q = quick(b.dataset.quick); b.setAttribute('aria-pressed', String(q ? q[0] === S.from && q[1] === S.to : !S.from)); });
    if (small.matches) $('#searchGo span').textContent = S.from && S.to ? 'Check dates' : 'Show ' + plural(STAYS.filter(matches).length, 'home');
    else $('#searchGo span').textContent = 'Search';
  }
  function toUrl() {
    var q = new URLSearchParams();
    if (S.place) q.set('where', S.place.type === 'metro' ? S.place.key : S.place.type === 'home' ? S.place.slug : S.place.name);
    if (S.from && S.to) { q.set('checkin', S.from); q.set('checkout', S.to); }
    if (S.guests) q.set('guests', S.guests);
    var s = q.toString();
    history.replaceState(history.state, '', location.pathname + (s ? '?' + s : ''));
  }
  function change(patch) {
    Object.assign(S, patch || {});
    toUrl();
    if (S.from && S.to && ('from' in (patch || {}) || !dated)) checkDates(); else { if (!S.from) { dated = null; ask++; grid.classList.remove('busy'); if (patch && 'from' in patch) say(''); } render(); }
    if (S.place && S.place.type !== 'home' && $('[data-hero]')) heroTo(S.place.key || S.place.metro || (STAYS.filter(function (s) { return s.city === S.place.name; })[0] || {}).metro);
  }

  // Where: cities first, then landmarks and homes that match what is typed
  var cities = [];
  STAYS.forEach(function (s) { if (!cities.some(function (c) { return c.name === s.city; })) cities.push({ type: 'city', name: s.city, metro: s.metro, n: STAYS.filter(function (x) { return x.city === s.city; }).length }); });
  var options = [], pick = -1;
  function suggest() {
    var q = document.activeElement === where && where.value !== (S.place ? (S.place.type === 'metro' ? METROS[S.place.key] : S.place.name) : '') ? where.value.trim().toLowerCase() : '';
    var hit = function (n) { n = n.toLowerCase(); return n.indexOf(q) === 0 || n.indexOf(' ' + q) > -1; };
    var groups = [];
    var metros = Object.keys(METROS).map(function (k) { return { type: 'metro', key: k, name: METROS[k], label: (k === 'houston' ? 'Houston' : METROS[k] + ' area'), n: STAYS.filter(function (s) { return s.metro === k; }).length }; });
    if (!q) {
      groups.push(['', metros]);
      groups.push(['Or a single city', cities.filter(function (c) { return c.metro !== 'houston'; })]);
      groups.push(['Or near a landmark', SPOTS.filter(function (s) { return ['AT&T Stadium', 'Zilker Metropolitan Park', 'Space Center Houston'].indexOf(s.name) > -1; })]);
    } else {
      groups.push(['', metros.filter(function (m) { return hit(m.name); }).concat(cities.filter(function (c) { return hit(c.name) && !METROS[c.name.toLowerCase()]; }))]);
      groups.push(['Landmarks', SPOTS.filter(function (s) { return hit(s.name); }).slice(0, 6)]);
      groups.push(['Homes', STAYS.filter(function (s) { return hit(s.name); }).map(function (s) { return { type: 'home', name: s.name, slug: s.slug, lat: s.lat, lng: s.lng, metro: s.metro, city: s.city }; })]);
    }
    options = []; pick = -1;
    var h = '';
    groups.forEach(function (g) {
      if (!g[1].length) return;
      if (g[0]) h += '<p>' + g[0] + '</p>';
      g[1].forEach(function (o) {
        if (!o.type) o.type = 'spot';
        h += '<button type="button" role="option" id="opt' + options.length + '" data-i="' + options.length + '" aria-selected="false" tabindex="-1">' + esc(o.label || o.name) + '<span>' + (o.n ? plural(o.n, 'home') : o.type === 'home' ? o.city : METROS[o.metro]) + '</span></button>';
        options.push(o);
      });
    });
    list.innerHTML = h || '<p>No match. Try a city like Irving or a place like Deep Ellum.</p>';
    if (q && options.length) mark(0);
  }
  function mark(i) {
    var b = $$('button', list);
    if (b[pick]) b[pick].setAttribute('aria-selected', 'false');
    pick = i;
    if (b[i]) { b[i].setAttribute('aria-selected', 'true'); b[i].scrollIntoView({ block: 'nearest' }); where.setAttribute('aria-activedescendant', 'opt' + i); } else where.removeAttribute('aria-activedescendant');
  }
  // Opens upward when there is no room under the bar
  function flip(pop, need) {
    var r = form.getBoundingClientRect(), below = innerHeight - r.bottom;
    pop.classList.toggle('up', !small.matches && below < need && r.top > below);
  }
  function openWhere(o) {
    if (!small.matches) { openCal(false); if (o) flip(list, 380); }
    list.hidden = !o && !small.matches; where.setAttribute('aria-expanded', String(!list.hidden));
    if (o) suggest();
  }
  function choose(o) {
    where.blur(); openWhere(false); change({ place: o });
    if (small.matches) suggest(); else if (!S.from) when.focus({ preventScroll: true });
  }
  where.addEventListener('focus', function () { openWhere(true); where.select(); });
  where.addEventListener('click', function () { if (list.hidden) openWhere(true); });
  where.addEventListener('input', function () { openWhere(true); });
  where.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (list.hidden) openWhere(true); mark(Math.min(options.length - 1, pick + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); mark(Math.max(0, pick - 1)); }
    else if (e.key === 'Enter') { if (!list.hidden && options[pick]) { e.preventDefault(); choose(options[pick]); } }
    else if (e.key === 'Escape' && !list.hidden && !small.matches) { e.stopPropagation(); openWhere(false); }
  });
  where.addEventListener('blur', function () { setTimeout(function () { if (!list.contains(document.activeElement)) { openWhere(false); paintControls(); } }, 120); });
  list.addEventListener('pointerdown', function (e) { if (!small.matches) e.preventDefault(); });
  list.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) choose(options[+b.dataset.i]); });
  $('#whereClear').addEventListener('click', function () { change({ place: null }); if (small.matches) suggest(); });

  // Guests
  $('#less').addEventListener('click', function () { change({ guests: Math.max(0, S.guests - 1) }); });
  $('#more').addEventListener('click', function () { change({ guests: Math.min(16, S.guests + 1) }); });

  /* ── Calendar ──────────────────────────────────────────────────────── */
  var month = TODAY.slice(0, 7), hold = null;
  function shift(m, n) { var y = +m.slice(0, 4), k = +m.slice(5) - 1 + n; y += Math.floor(k / 12); k = (k % 12 + 12) % 12; return y + '-' + String(k + 1).padStart(2, '0'); }
  function monthHtml(m) {
    var first = new Date(m + '-01T00:00:00Z'), n = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).getUTCDate();
    var h = '<div class="month"><h3>' + first.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) + '</h3><div class="days">';
    ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].forEach(function (d) { h += '<span aria-hidden="true">' + d + '</span>'; });
    for (var i = 1; i <= n; i++) {
      var d = m + '-' + String(i).padStart(2, '0'), c = [], a = S.from, b = S.to;
      if (d === a) c.push('a' + (b ? ' range' : '')); if (d === b) c.push('b range'); if (a && b && d > a && d < b) c.push('in');
      var bad = d < TODAY || (a && !b && nightsBetween(a, d) > 90);
      h += '<button type="button" data-d="' + d + '"' + (i === 1 ? ' style="grid-column:' + (first.getUTCDay() + 1) + '"' : '') + (c.length ? ' class="' + c.join(' ') + '"' : '') + (bad ? ' disabled' : '') + ' aria-label="' + long(d) + (d === a ? ', first day' : d === b ? ', last day' : '') + '" aria-pressed="' + (d === a || d === b) + '" tabindex="' + (d === (hold || a || TODAY) ? 0 : -1) + '">' + i + '</button>';
    }
    return h + '</div></div>';
  }
  function drawCal() {
    var hint = !S.from ? 'Pick your first day' : !S.to ? 'Now your last day' : plural(nightsBetween(S.from, S.to), 'night');
    cal.innerHTML = '<div class="cal-top"><p>' + hint + '</p><div class="cal-nav">' + (S.from ? '<button class="btn btn-clear" type="button" data-cal="clear">Clear dates</button>' : '') +
      '<button class="icon-btn" type="button" data-cal="-1" aria-label="Earlier month"' + (month <= TODAY.slice(0, 7) ? ' disabled style="opacity:.3"' : '') + '><svg class="i" viewBox="0 0 24 24"><path d="m14.5 6-6 6 6 6"/></svg></button>' +
      '<button class="icon-btn" type="button" data-cal="1" aria-label="Later month"><svg class="i" viewBox="0 0 24 24"><path d="m9.5 6 6 6-6 6"/></svg></button></div></div><div class="months">' + monthHtml(month) + monthHtml(shift(month, 1)) + '</div>';
  }
  function openCal(o) {
    if (small.matches && !form.classList.contains('open')) return;
    cal.hidden = !o; when.setAttribute('aria-expanded', String(!!o));
    if (o) { month = (S.from || TODAY).slice(0, 7); hold = null; drawCal(); flip(cal, 440); }
    else if (S.from && !S.to) { S.from = null; paintControls(); }
  }
  when.addEventListener('click', function () { if (small.matches) return; openWhere(false); openCal(cal.hidden); });
  cal.addEventListener('click', function (e) {
    var nav = e.target.closest('[data-cal]');
    if (nav) {
      if (nav.dataset.cal === 'clear') { change({ from: null, to: null }); drawCal(); return; }
      month = shift(month, +nav.dataset.cal); drawCal(); var again = $('[data-cal="' + nav.dataset.cal + '"]', cal); if (again) again.focus(); return;
    }
    var b = e.target.closest('[data-d]'); if (!b) return;
    var d = b.dataset.d; hold = d;
    if (!S.from || S.to || d <= S.from) { S.from = d; S.to = null; paintControls(); drawCal(); }
    else { var from = S.from; S.from = null; change({ from: from, to: d }); drawCal(); if (!small.matches) { setTimeout(function () { openCal(false); when.focus({ preventScroll: true }); }, 160); } return; }
    var f = $('[data-d="' + d + '"]', cal); if (f) f.focus({ preventScroll: true });
  });
  cal.addEventListener('keydown', function (e) {
    var b = e.target.closest('[data-d]'), n = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!b || !n) return;
    e.preventDefault();
    var d = addDays(b.dataset.d, n); if (d < TODAY) return;
    hold = d; var last = shift(month, 1);
    if (d.slice(0, 7) < month) month = shift(month, -1); else if (d.slice(0, 7) > last) month = shift(month, 1);
    drawCal(); var f = $('[data-d="' + d + '"]', cal); if (f) f.focus({ preventScroll: true });
  });
  document.addEventListener('pointerdown', function (e) {
    if (small.matches) return;
    if (!cal.hidden && !e.target.closest('.f-when')) openCal(false);
    if (!list.hidden && !e.target.closest('.f-where')) openWhere(false);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (form.classList.contains('open')) panel(false);
    else if (!cal.hidden) { openCal(false); when.focus(); }
  });

  // Phone: the same form as a full screen panel
  function panel(o) {
    form.classList.toggle('open', o); root.classList.toggle('locked', o);
    if (o) { form.setAttribute('role', 'dialog'); form.setAttribute('aria-modal', 'true'); list.hidden = false; suggest(); openCal(true); paintControls(); $('#searchClose').focus({ preventScroll: true }); form.scrollTop = 0; history.pushState({ panel: 1 }, ''); }
    else { form.setAttribute('role', 'search'); form.removeAttribute('aria-modal'); if (S.from && !S.to) { S.from = null; } cal.hidden = true; paintControls(); if (history.state && history.state.panel) history.back(); $('#searchOpen').focus({ preventScroll: true }); }
  }
  addEventListener('popstate', function () { if (form.classList.contains('open')) { form.classList.remove('open'); root.classList.remove('locked'); cal.hidden = true; form.setAttribute('role', 'search'); toUrl(); } if (!pane.hidden && small.matches) mapTo(false, true); });
  $('#searchOpen').addEventListener('click', function () { panel(true); });
  $('#searchClose').addEventListener('click', function () { panel(false); });
  form.addEventListener('keydown', function (e) {
    if (e.key !== 'Tab' || !form.classList.contains('open')) return;
    var f = $$('button:not([disabled]):not([tabindex="-1"]),input', form).filter(function (n) { return n.offsetParent; });
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  });
  function toResults() {
    var y = $('#homes').getBoundingClientRect().top + scrollY - dock.offsetHeight + 8;
    scrollTo({ top: y, behavior: calm.matches ? 'auto' : 'smooth' });
  }
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!list.hidden && !small.matches && options[pick] && document.activeElement === where) choose(options[pick]);
    openWhere(false); openCal(false);
    var wasOpen = form.classList.contains('open');
    if (wasOpen) panel(false);
    setTimeout(function () { render(); toUrl(); toResults(); }, wasOpen ? 60 : 0);
  });
  function reset() { S.kind = null; S.feats.clear(); change({ place: null, from: null, to: null, guests: 0 }); if (small.matches && form.classList.contains('open')) { suggest(); drawCal(); } }
  ['#searchReset', '#noneClear', '#statusClear'].forEach(function (id) { $(id).addEventListener('click', reset); });

  new IntersectionObserver(function (es) { dock.classList.toggle('stuck', es[0].intersectionRatio < 1 && es[0].boundingClientRect.top < 1); }, { threshold: [1], rootMargin: '-1px 0px 0px 0px' }).observe(dock);

  // Filters
  $('.tools').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.metro) change({ place: b.dataset.metro === 'all' ? null : { type: 'metro', key: b.dataset.metro, name: METROS[b.dataset.metro] } });
    if (b.dataset.kind) change({ kind: S.kind === b.dataset.kind ? null : b.dataset.kind });
    if (b.dataset.feat) { if (S.feats.has(b.dataset.feat)) S.feats.delete(b.dataset.feat); else S.feats.add(b.dataset.feat); change(); }
  });
  grid.addEventListener('click', function (e) {
    var b = e.target.closest('[data-from]'); if (!b) return;
    change({ from: b.dataset.from, to: b.dataset.to }); toResults();
  });
  function quick(k) {
    if (k === 'now') return null;
    var dow = new Date(TODAY + 'T00:00:00Z').getUTCDay(), fri = addDays(TODAY, dow === 6 ? 0 : (5 - dow + 7) % 7);
    if (k === 'next') fri = addDays(dow === 6 ? addDays(TODAY, -1) : fri, 7);
    return [fri, k === 'weekend' && dow === 6 ? addDays(TODAY, 1) : addDays(fri, 2)];
  }
  $$('[data-quick]').forEach(function (b) { b.addEventListener('click', function () { var q = quick(b.dataset.quick); change({ from: q ? q[0] : null, to: q ? q[1] : null }); }); });

  /* ── Map ───────────────────────────────────────────────────────────── */
  var pane = $('#mapPane'), mapBtn = $('#mapBtn'), split = $('.split');
  function add(tag, attrs) { return new Promise(function (ok, no) { var n = document.createElement(tag); Object.assign(n, attrs); n.onload = ok; n.onerror = no; document.head.appendChild(n); }); }
  function mapTo(o, popped) {
    pane.hidden = !o; split.classList.toggle('with-map', o); mapBtn.setAttribute('aria-expanded', String(o)); $('span', mapBtn).textContent = o ? 'Hide map' : 'Map';
    var full = matchMedia('(max-width:959px)').matches;
    root.classList.toggle('locked', o && full);
    if (!o) { if (full && !popped && history.state && history.state.map) history.back(); return; }
    if (full) { history.pushState({ map: 1 }, ''); $('#mapClose').focus({ preventScroll: true }); }
    var ready = window.RegentMap ? Promise.resolve() : add('link', { rel: 'stylesheet', href: D.assets.leafletCss }).then(function () { return add('script', { src: D.assets.leafletJs }); }).then(function () { return add('script', { src: D.assets.map }); });
    ready.then(function () { window.RegentMap.open({ stays: STAYS, metros: METROS, cards: cards, usd: usd, plural: plural, esc: esc, miles: miles, full: full }); window.RegentMap.update(shown, S.place); })
      .catch(function () { mapTo(false); say('The map could not load. Check your connection and try again.'); });
  }
  mapBtn.addEventListener('click', function () { var o = pane.hidden; mapTo(o); if (o && !small.matches) toResults(); });
  $('#mapClose').addEventListener('click', function () { mapTo(false); mapBtn.focus({ preventScroll: true }); });
  // The round Map button on phones only shows while the homes are on screen
  var homes = $('#homes');
  new IntersectionObserver(function (es) { mapBtn.classList.toggle('away', !es[0].isIntersecting); }, { rootMargin: '-45% 0px -35% 0px' }).observe(homes);

  /* ── Homepage only ─────────────────────────────────────────────────── */
  var heroImgs = $$('.hero-photos img'), heroNow = 'dallas', heroWant = 'dallas';
  function heroTo(m) {
    var img = heroImgs.filter(function (i) { return i.dataset.metro === m; })[0];
    if (!img) return;
    heroWant = m;
    if (img.dataset.src) { img.srcset = img.dataset.srcset; img.src = img.dataset.src; delete img.dataset.src; delete img.dataset.srcset; }
    var go = function () {
      if (heroWant !== m || heroNow === m) return;
      heroNow = m;
      heroImgs.forEach(function (i) { i.classList.toggle('on', i === img); });
      $$('.hero-where a').forEach(function (a) { a.hidden = a.dataset.metro !== m; });
    };
    if (img.complete) go(); else img.addEventListener('load', go, { once: true });
  }
  $$('[data-hero]').forEach(function (b) {
    b.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse') heroTo(b.dataset.hero); });
    b.addEventListener('click', function () { change({ place: { type: 'metro', key: b.dataset.hero, name: METROS[b.dataset.hero] } }); toResults(); });
  });

  var spots = $('#spots');
  if (spots) {
    $$('[data-guide]').forEach(function (b) {
      b.addEventListener('click', function () {
        $$('[data-guide]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
        $$('li', spots).forEach(function (li) { li.hidden = li.dataset.area !== b.dataset.guide; });
        spots.scrollLeft = 0;
      });
    });
    var move = function (n) { spots.scrollBy({ left: n * spots.clientWidth * 0.8, behavior: calm.matches ? 'auto' : 'smooth' }); };
    $('#nearPrev').addEventListener('click', function () { move(-1); });
    $('#nearNext').addEventListener('click', function () { move(1); });
    spots.addEventListener('click', function (e) {
      var b = e.target.closest('[data-near]'); if (!b) return;
      var s = SPOTS.filter(function (x) { return x.name === b.dataset.near; })[0];
      s.type = 'spot'; change({ place: s }); toResults();
    });

    // Events appear only when the ticket feed is connected. Sample data stays hidden.
    new IntersectionObserver(function (es, o) {
      if (!es[0].isIntersecting) return; o.disconnect();
      getJson('/api/events?lat=32.78&lng=-96.8&radius=30').then(function (d) {
        if (d.sample || !d.events || !d.events.length) return;
        $('#eventList').innerHTML = d.events.slice(0, 6).map(function (e) { return '<li><span class="muted">' + (e.date ? short(e.date) : '') + '</span><span>' + (e.url ? '<a href="' + esc(e.url) + '" target="_blank" rel="noopener">' + esc(e.name) + '</a>' : esc(e.name)) + '<br><span class="muted">' + esc([e.venue, e.city].filter(Boolean).join(', ')) + '</span></span></li>'; }).join('');
        $('#events').hidden = false;
      }).catch(function () {});
    }, { rootMargin: '600px' }).observe(spots);
  }

  var contact = $('#contactForm');
  if (contact) contact.addEventListener('submit', function (e) {
    e.preventDefault();
    var note = $('#formNote'), btn = $('button[type=submit]', contact), bad = null;
    $$('[required]', contact).forEach(function (f) { var ok = f.checkValidity() && f.value.trim(); f.setAttribute('aria-invalid', String(!ok)); if (!ok && !bad) bad = f; });
    if (bad) { note.className = 'bad'; note.textContent = bad.name === 'email' ? 'Please add an email we can reply to.' : 'Please fill in your ' + bad.name + '.'; bad.focus(); return; }
    btn.disabled = true; btn.textContent = 'Sending'; note.textContent = '';
    fetch('/api/messages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(contact))) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || 'Your message did not go through. Please call or email us.'); }); })
      .then(function () { note.className = 'ok'; note.textContent = 'Thank you. We got it and will write back soon.'; contact.reset(); })
      .catch(function (err) { note.className = 'bad'; note.textContent = err.message === 'Failed to fetch' ? 'You seem to be offline. Please try again, or call us.' : err.message; })
      .finally(function () { btn.disabled = false; btn.textContent = 'Send message'; });
  });

  /* ── Start ─────────────────────────────────────────────────────────── */
  // Prices, when the page was sent before they were ready
  if (!STAYS.some(function (s) { return s.price; })) getJson('/api/guesty/lowest-prices', 60000).then(function (d) {
    STAYS.forEach(function (s) { var p = (d.prices || {})[s.slug]; if (p && p.lowestPrice) { s.list = Math.round(p.lowestPrice); s.price = Math.round(p.lowestPrice * 0.95); } });
    render();
  }).catch(function () {});

  // Links from before the redesign: #map, #map/slug, #property/slug, #properties, #explore
  function hash() {
    var h = decodeURIComponent(location.hash.slice(1));
    if (/^property\/[\w-]+$/.test(h)) { location.replace('/glance/' + h.slice(9)); return; }
    if (h === 'map' || h.indexOf('map/') === 0) { toResults(); mapTo(true); return; }
    var to = { properties: 'homes', explore: 'nearby', locations: 'nearby' }[h]; if (to && $('#' + to)) $('#' + to).scrollIntoView({ behavior: 'instant' });
  }
  addEventListener('hashchange', hash);

  var q = new URLSearchParams(location.search), w = (q.get('where') || q.get('property') || '').trim();
  if (w) {
    var lw = w.toLowerCase();
    if (METROS[lw]) S.place = { type: 'metro', key: lw, name: METROS[lw] };
    else if (bySlug[w]) S.place = Object.assign({ type: 'home' }, bySlug[w]);
    else S.place = cities.filter(function (c) { return c.name.toLowerCase() === lw; })[0] || SPOTS.filter(function (s) { return s.name.toLowerCase() === lw; })[0] || null;
    if (S.place && !S.place.type) S.place.type = 'spot';
  }
  var g = parseInt(q.get('guests'), 10); if (g > 0) S.guests = Math.min(16, g);
  var ci = q.get('checkin') || q.get('checkIn'), co = q.get('checkout') || q.get('checkOut'), iso = /^\d{4}-\d{2}-\d{2}$/;
  if (iso.test(ci) && iso.test(co) && ci >= TODAY && co > ci && nightsBetween(ci, co) <= 90) { S.from = ci; S.to = co; }
  if (S.from) checkDates(); else if (S.place || S.guests || live || isAvail) render(); else paintControls();
  if (live) openStrip();
  if (S.place && $('[data-hero]')) heroTo(S.place.key || S.place.metro);
  if (location.hash) hash();
  var idle = window.requestIdleCallback || function (f) { setTimeout(f, 300); };
  var first = live && !live.stale ? Promise.resolve() : isAvail ? loadNow() : new Promise(function (r) { idle(function () { r(loadNow()); }, { timeout: 1500 }); });
  // The two weekends are the next thing people press here, so have them ready
  if (isAvail) first.then(function () { idle(function () { ['weekend', 'next'].forEach(function (k) { var q = quick(k); dates(q[0], q[1]).catch(function () {}); }); }); });
  addEventListener('visibilitychange', function () {
    if (document.hidden) return;
    if (texasToday() !== TODAY) location.reload();
    else if (Date.now() - liveAt > 6e5) loadNow(); // back after a while: check again
  });
})();
