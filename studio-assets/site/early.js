// Runs before anything is drawn.
(() => {
  const root = document.documentElement;
  // On a piece's own page: the server draws a piece in its first colors. A link can bring others, and a visitor can have changed it on an earlier visit.
  // So that the first ones do not flash by, the piece waits for app.js to dress it (html.given in app.css).
  if (document.currentScript.dataset.piece) {
    let own = location.search.length > 1;
    try {
      const { edits, grounds, tint, pace } = JSON.parse(localStorage.getItem('regent-studio-assets')) || {}, id = location.pathname.split('/').pop();
      own ||= !!(tint || pace || edits && edits[id] || grounds && grounds[id]);
    } catch { /* a private window: then there is nothing of theirs */ }
    if (own) root.classList.add('given');
  }
  // On a slow line the page is there before app.js is, and a press in that time would be lost. The last one is kept, its button shows that it was heard,
  // and app.js carries it out as soon as it runs. A link works without any script, so it is left alone.
  let kept = null;
  addEventListener('click', e => {
    if (root.classList.contains('js') || !e.target.closest || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const el = e.target.closest('button.w,.open button,.edit,.copy,[data-do],[data-line]'); if (!el) return;
    e.preventDefault(); if (kept) kept.el.classList.remove('wait');
    kept = { el, x: e.clientX, y: e.clientY }; el.classList.add('wait');
  }, true);
  self.RSAKept = () => { const was = kept; kept = null; if (was) was.el.classList.remove('wait'); return was; };
})();
