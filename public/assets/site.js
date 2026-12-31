/* Every guest page: theme button, menu, message bar, contents list on legal pages. */
(function () {
  'use strict';
  var root = document.documentElement;
  var $ = function (s, el) { return (el || document).querySelector(s); };

  // Theme. theme-toggle.js owns the stored value so property pages follow it.
  function themeColor() {
    var m = $('meta[name=theme-color]');
    if (m && !document.body.classList.contains('home')) m.content = root.dataset.theme === 'dark' ? '#0D110E' : '#F7F9F5';
  }
  document.addEventListener('click', function (e) {
    if (e.target.closest('[data-theme-toggle]') && window.regentThemeToggle) { window.regentThemeToggle(); themeColor(); }
    if (e.target.closest('[data-banner-close]')) $('#banner').remove();
  });
  themeColor();

  // Menu
  var menu = $('#menu'), opener = $('[data-menu-open]');
  function setMenu(open) {
    menu.hidden = !open;
    opener.setAttribute('aria-expanded', String(open));
    root.classList.toggle('locked', open);
    (open ? $('[data-menu-close]') : opener).focus({ preventScroll: true });
  }
  if (menu && opener) {
    opener.addEventListener('click', function () { setMenu(true); });
    menu.addEventListener('click', function (e) {
      if (e.target.closest('[data-menu-close]') || e.target.closest('a')) setMenu(false);
    });
    menu.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') setMenu(false);
      if (e.key !== 'Tab') return;
      var f = menu.querySelectorAll('a,button'), first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
  }

  // Contents list: open on wide screens, marks the section being read
  var toc = $('#toc');
  if (toc) {
    var wide = matchMedia('(min-width:980px)');
    var sync = function () { toc.open = wide.matches; };
    sync(); wide.addEventListener('change', sync);
    toc.addEventListener('click', function (e) { if (e.target.closest('a') && !wide.matches) toc.open = false; });
    var links = {}, secs = document.querySelectorAll('.doc-sec');
    toc.querySelectorAll('a').forEach(function (a) { links[a.hash.slice(1)] = a; });
    var now = null, ticking = false;
    var mark = function () {
      ticking = false;
      var cur = secs[0];
      secs.forEach(function (s) { if (s.getBoundingClientRect().top < innerHeight * 0.3) cur = s; });
      if (innerHeight + scrollY >= root.scrollHeight - 4) cur = secs[secs.length - 1];
      if (cur === now) return;
      if (now && links[now.id]) links[now.id].removeAttribute('aria-current');
      now = cur;
      var a = links[cur.id];
      if (!a) return;
      a.setAttribute('aria-current', 'true');
      if (wide.matches && (a.offsetTop < toc.scrollTop || a.offsetTop > toc.scrollTop + toc.clientHeight - 60)) toc.scrollTop = a.offsetTop - 120;
    };
    addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(mark); } }, { passive: true });
    mark();
  }
})();
