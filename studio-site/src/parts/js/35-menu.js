/* ── The menu ─────────────────────────────────────────────────────────────────────────────────────────────
 * The button in the bar opens a full-screen list of every part of the page. Choosing one closes the menu and
 * takes the visitor there: a scene of the film by its own journey, anything after the film by an ordinary scroll. */
try {
  const button = $('.mn-button'), dialog = $('dialog.mn');
  if (button && dialog && page.makeMenu && typeof dialog.showModal === 'function') {
    page.menu = page.makeMenu({
      button, dialog,
      onGo(id) {
        const target = document.getElementById(id);
        if (!target) return;
        if (!page.go?.(id)) target.scrollIntoView();
        if (location.hash !== '#' + id) history.pushState(null, '', '#' + id);
        const heading = $('h1,h2', target);
        if (heading) { heading.setAttribute('tabindex', '-1'); heading.focus({ preventScroll: true }); }
      },
    });
    page.menu.setCurrent(page.chapter);
    root.classList.add('has-menu');
  }
} catch (error) {
  console.error('Regent Studio menu:', error);
}
