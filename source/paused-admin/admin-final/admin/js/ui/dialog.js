// Dialogs: a centred sticker card on desktop, a bottom sheet on phones. Focus is trapped and returned.
import { h, uid, swap } from './dom.js';
import { icon } from './icons.js';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function openDialog(root, opts) {
  const id = uid('dlg');
  const title = h('h2.sta-dialog__title', { id: id + '-t' });
  const body = h('div.sta-dialog__body');
  const foot = h('div.sta-dialog__foot');
  const x = h('button.sta-iconbtn.sta-dialog__x', { type: 'button', 'aria-label': 'Close', onclick: () => api.close(null) }, icon('close'));
  const card = h(`div.sta-dialog__card${opts.wide ? '.sta-dialog__card--wide' : ''}`, { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': id + '-t', tabindex: '-1' }, h('div.sta-dialog__head', title, x), body, foot);
  const opened = performance.now();   // the second press of a double click lands on the new backdrop: not a wish to close
  const wrap = h('div.sta-dialog', { onmousedown: (e) => { if (e.target === wrap && api.dismissable && performance.now() - opened > 400) api.close(null); } }, card);
  const before = document.activeElement;
  const others = Array.from(root.children).filter((c) => !c.classList.contains('sta-toasts'));
  let resolve; const done = new Promise((r) => { resolve = r; });
  let closed = false;

  const api = {
    el: card, done, dismissable: opts.dismissable !== false,
    set(next) {
      if (next.title !== undefined) title.textContent = next.title;
      if (next.tone !== undefined) card.dataset.tone = next.tone || '';
      if (next.body !== undefined) swap(body, next.body);
      if (next.dismissable !== undefined) { api.dismissable = next.dismissable; x.hidden = !next.dismissable; }
      if (next.actions !== undefined) {
        swap(foot, (next.actions || []).map((a) => {
          const b = h(`button.sta-btn.sta-btn--${a.kind || 'ghost'}`, { type: 'button', disabled: !!a.disabled, 'data-act': a.id || '' }, a.icon ? icon(a.icon) : null, h('span', a.label));
          b.addEventListener('click', async () => { const r = a.run ? await a.run(api, b) : undefined; if (r !== false && !a.stay) api.close(a.value === undefined ? true : a.value); });
          return b;
        }));
        foot.hidden = !(next.actions && next.actions.length);
      }
      body.scrollTop = 0;
      requestAnimationFrame(() => { const long = body.scrollHeight > body.clientHeight + 2; body.classList.toggle('is-long', long); if (long) { body.tabIndex = 0; body.setAttribute('aria-label', 'Details'); body.setAttribute('role', 'region'); } else { body.removeAttribute('tabindex'); body.removeAttribute('role'); body.removeAttribute('aria-label'); } });
      return api;
    },
    focusFirst() { const f = card.querySelector('[data-autofocus]') || foot.querySelector('.sta-btn--primary') || card.querySelector(FOCUSABLE) || card; f.focus({ preventScroll: true }); },
    close(result) {
      if (closed) return; closed = true;
      document.removeEventListener('keydown', onKey, true);
      others.forEach((o) => { o.inert = false; });
      wrap.classList.add('is-out');
      setTimeout(() => wrap.remove(), 200);
      if (before && before.isConnected && before.focus) before.focus({ preventScroll: true });
      resolve(result);
    },
  };
  function onKey(e) {
    if (e.key === 'Escape') { e.stopPropagation(); if (api.dismissable) { e.preventDefault(); api.close(null); } return; }
    if (e.key !== 'Tab') return;
    const f = Array.from(card.querySelectorAll(FOCUSABLE)).filter((el) => el.offsetParent !== null);
    if (!f.length) { e.preventDefault(); card.focus(); return; }
    const first = f[0]; const last = f[f.length - 1];
    if (!card.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  api.set({ title: opts.title || '', tone: opts.tone || '', body: opts.body || null, actions: opts.actions || [], dismissable: api.dismissable });
  others.forEach((o) => { o.inert = true; });
  root.append(wrap);
  document.addEventListener('keydown', onKey, true);
  requestAnimationFrame(() => api.focusFirst());
  return api;
}

// A yes/no question. Resolves true only on the confirming button.
export function confirmDialog(root, { title, text, confirm = 'Continue', cancel = 'Cancel', tone = '', danger = false }) {
  const d = openDialog(root, {
    title, tone, body: typeof text === 'string' ? h('p.sta-dialog__text', text) : text,
    actions: [{ label: cancel, kind: 'ghost', value: false }, { label: confirm, kind: danger ? 'danger' : 'primary', value: true }],
  });
  return d.done.then((v) => v === true);
}
