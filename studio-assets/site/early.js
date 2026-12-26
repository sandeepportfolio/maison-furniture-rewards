// Runs before anything is drawn, on a piece's own page only.
// The server draws a piece in its first colors. A link can bring others, and a visitor can have changed it on an earlier visit.
// So that the first ones do not flash by, the piece waits for app.js to dress it (html.given in app.css).
(() => {
  let own = location.search.length > 1;
  try {
    const { edits, grounds, tint, pace } = JSON.parse(localStorage.getItem('regent-studio-assets')) || {}, id = location.pathname.split('/').pop();
    own ||= !!(tint || pace || edits && edits[id] || grounds && grounds[id]);
  } catch { /* a private window: then there is nothing of theirs */ }
  if (own) document.documentElement.classList.add('given');
})();
