// Toasts: short, polite, one line; an optional action (for example Undo).
import { h } from './dom.js';
import { icon } from './icons.js';

export function toaster(root) {
  const box = h('div.sta-toasts', { role: 'status', 'aria-live': 'polite' });
  root.append(box);
  function show(message, opts = {}) {
    const tone = opts.tone || 'ok';
    const el = h(`div.sta-toast.sta-toast--${tone}`, h('span.sta-toast__ic', icon(tone === 'error' ? 'alert' : tone === 'info' ? 'info' : 'check')), h('span.sta-toast__msg', message));
    let timer = 0;
    const close = () => { clearTimeout(timer); el.classList.add('is-out'); setTimeout(() => el.remove(), 220); };
    el.dismiss = close; if (opts.action) el.dataset.action = '';
    if (opts.action) el.append(h('button.sta-toast__act', { type: 'button', onclick: () => { close(); opts.action.run(); } }, opts.action.label));
    el.append(h('button.sta-toast__x', { type: 'button', 'aria-label': 'Dismiss', onclick: close }, icon('close')));
    while (box.children.length > 2) box.firstChild.remove();
    box.append(el);
    timer = setTimeout(close, opts.ms || (opts.action ? 7000 : 3600));
    return close;
  }
  /** An "Undo" belongs to the last change: it goes as soon as something else is edited or opened. */
  const dismissActions = () => box.querySelectorAll('[data-action]:not(.is-out)').forEach((t) => t.dismiss());
  return { show, dismissActions, el: box };
}
