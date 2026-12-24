/* The page's menu. `button` is the Menu button in the bar, `dialog` is the <dialog class="mn">, and `onGo(id)` is
 * called once the menu has closed after a section row was chosen (the page then travels there). Without `onGo`
 * the rows are left to work as the ordinary links they are.
 * While the menu is open the dialog has its `open` attribute, the page behind is inert, and neither the wheel,
 * a finger nor the scrolling keys can move the page underneath. */
function makeMenu({ button, dialog, onGo }) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const rows = Array.from(dialog.querySelectorAll('.mn-row'));
  const figures = Array.from(dialog.querySelectorAll('.mn-fig i'));
  const light = dialog.querySelector('.mn-light'), closer = dialog.querySelector('.mn-close');
  const idOf = row => decodeURIComponent((row.getAttribute('href') || '').replace(/^.*#/, ''));
  const LEAVE = 200;                      // ms: the glass clears, then the dialog really closes

  let current = Math.max(0, rows.findIndex(row => row.hasAttribute('aria-current')));
  let pointed = -1, focused = -1, shown = -1;
  let leaving = 0, going = null, watching = null;

  /* ── the light, and the large figure: on the row being pointed at or focused, else on the row the visitor is in ── */
  function shine() {
    const at = pointed > -1 ? pointed : focused > -1 ? focused : current;
    const item = rows[at] && rows[at].parentElement;
    if (!item) return;
    if (light) light.style.setProperty('--mn-ly', (item.offsetTop + item.offsetHeight) + 'px');
    if (at !== shown) { shown = at; figures.forEach((figure, i) => figure.classList.toggle('mn-on', i === at)); }
    dialog.classList.add('mn-lit');
  }

  /* ── when "Menu" is in the corner where "Close" belongs, "Close" takes its exact place: the button changes where it is ── */
  function place() {
    dialog.classList.remove('mn-placed');
    const box = button.getBoundingClientRect(), own = closer ? closer.getBoundingClientRect() : box;
    if (box.width && Math.abs(box.left - own.left) <= 28 && Math.abs(box.top - own.top) <= 16) {
      const frame = dialog.getBoundingClientRect();
      dialog.style.setProperty('--mn-bx', (box.left - frame.left) + 'px');
      dialog.style.setProperty('--mn-by', (box.top - frame.top) + 'px');
      dialog.classList.add('mn-placed');
    }
    shine();
  }

  function setCurrent(id) {
    const at = rows.findIndex(row => idOf(row) === id);
    if (at < 0 || at === current && rows[at].hasAttribute('aria-current')) return;
    current = at;
    rows.forEach((row, i) => { if (i === at) row.setAttribute('aria-current', 'location'); else row.removeAttribute('aria-current'); });
    if (dialog.open) shine();
  }

  function open() {
    if (dialog.open || !dialog.isConnected) return;
    clearTimeout(leaving); leaving = 0; going = null; pointed = focused = -1;
    const moving = !calm.matches;
    dialog.classList.remove('mn-out');
    dialog.classList.toggle('mn-pre', moving);
    // a visitor who came to the button by keyboard lands on "Close", with its ring; after a tap, a click or a call
    // from a script, focus rests on the dialog itself (it is named "Menu") and Tab or the arrows go on from there
    dialog.toggleAttribute('autofocus', !button.matches(':focus-visible'));
    dialog.showModal();
    button.setAttribute('aria-expanded', 'true');
    place();
    // where the list has to scroll (a phone held sideways), it opens with the visitor's own row in view
    const row = rows[current], pane = row && scrollerOf(row);
    if (pane) { const item = row.parentElement; pane.scrollTop = Math.max(0, item.offsetTop - (pane.clientHeight - item.offsetHeight) / 2); }
    if ('ResizeObserver' in window) { watching = new ResizeObserver(place); watching.observe(dialog); }
    if (moving) { void dialog.offsetWidth; dialog.classList.remove('mn-pre'); }
  }

  /** Close, with the short exit. `id` is the section to travel to afterwards, if a row was chosen. */
  function shut(id) {
    if (!dialog.open) return;
    if (id != null) going = id;
    if (leaving) return;
    if (calm.matches) { dialog.close(); return; }
    dialog.classList.add('mn-out');
    leaving = setTimeout(() => dialog.close(), LEAVE);
  }
  function close() { shut(null); }

  dialog.addEventListener('close', () => {
    // however it closed (the button, a row, Escape, the back gesture): tidy up, hand focus back, then travel
    clearTimeout(leaving); leaving = 0;
    dialog.classList.remove('mn-out', 'mn-pre');
    if (watching) { watching.disconnect(); watching = null; }
    button.setAttribute('aria-expanded', 'false');
    pointed = focused = -1;
    button.focus({ preventScroll: true });
    const id = going; going = null;
    if (id != null && typeof onGo === 'function') onGo(id);
  });
  // Escape (and the back gesture on Android) asks first: play the exit, then close
  dialog.addEventListener('cancel', event => { if (event.cancelable && !calm.matches) { event.preventDefault(); shut(null); } });

  button.addEventListener('click', open);
  dialog.addEventListener('click', event => {
    const target = event.target.closest ? event.target : event.target.parentElement;
    if (!target) return;
    if (target.closest('.mn-close')) { shut(null); return; }
    const row = target.closest('.mn-row');
    if (!row || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const id = idOf(row);
    setCurrent(id);
    if (typeof onGo === 'function') { event.preventDefault(); shut(id); } else shut(null);
  });

  /* ── pointing and focus move the light ── */
  const rowAt = node => rows.indexOf(node && node.closest ? node.closest('.mn-row') : null);
  dialog.addEventListener('pointerover', event => { if (event.pointerType === 'touch') return; const at = rowAt(event.target); if (at !== pointed) { pointed = at; shine(); } });
  dialog.addEventListener('pointerleave', () => { if (pointed > -1) { pointed = -1; shine(); } });
  dialog.addEventListener('focusin', event => { const at = rowAt(event.target); focused = at > -1 && event.target.matches(':focus-visible') ? at : -1; shine(); });
  dialog.addEventListener('focusout', () => { if (focused > -1) { focused = -1; shine(); } });

  /* ── nothing behind the menu moves ── */
  function scrollerOf(node) {
    for (let el = node; el && el !== dialog; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
    }
    return null;
  }
  const canTake = (node, dy) => { const pane = scrollerOf(node); return !!pane && (dy < 0 ? pane.scrollTop > 0 : pane.scrollTop + pane.clientHeight < pane.scrollHeight - 1); };
  dialog.addEventListener('wheel', event => {
    event.stopPropagation();
    if (event.ctrlKey) return;                                             // pinch to zoom on a trackpad
    if (event.cancelable && !canTake(event.target, event.deltaY)) event.preventDefault();
  }, { passive: false });
  let touchY = 0;
  dialog.addEventListener('touchstart', event => { touchY = event.touches[0] ? event.touches[0].clientY : 0; }, { passive: true });
  dialog.addEventListener('touchmove', event => {
    event.stopPropagation();
    if (event.touches.length !== 1 || !event.cancelable) return;
    if (!canTake(event.target, touchY - event.touches[0].clientY)) event.preventDefault();
  }, { passive: false });
  dialog.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key, at = rowAt(event.target);
    let to = -1;
    if (key === 'ArrowDown') to = Math.min(rows.length - 1, at + 1);
    else if (key === 'ArrowUp') to = at < 0 ? rows.length - 1 : Math.max(0, at - 1);
    else if (key === 'Home') to = 0;
    else if (key === 'End') to = rows.length - 1;
    else if (key === 'PageDown' || key === 'PageUp' || key === ' ') {
      event.stopPropagation();
      if (key === ' ' && event.target.closest('button')) return;         // Space presses a button
      event.preventDefault();
      const pane = scrollerOf(rows[0]);
      if (pane) pane.scrollBy({ top: (key === 'PageUp' || event.shiftKey ? -1 : 1) * pane.clientHeight * .85, behavior: calm.matches ? 'auto' : 'smooth' });
      return;
    }
    if (to < 0) return;
    event.preventDefault(); event.stopPropagation();
    rows[to].focus();
  });

  return { open, close, setCurrent };
}
