// The sign-in screen: the muggu tile from the site's opener, the blessing line, and one calm card.
import { h, svg, uid, reducedMotion, wait } from './dom.js';
import { sitePage } from '../lib/sitepage.js';
import { icon, MUGGU_DOTS } from './icons.js';
import { MUGGU_LINE } from './muggu.js';

export function isoTile() {
  const art = svg(`${MUGGU_DOTS}<path class="sta-muggu__line" pathLength="1" d="${MUGGU_LINE}"/>`, { viewBox: '0 0 200 200', fill: 'none', class: 'sta-muggu' });
  return h('div.sta-iso', { 'aria-hidden': 'true' },
    h('div.sta-iso__shadow'),
    h('div.sta-iso__plane',
      h('i.sta-iso__tile.sta-iso__tile--c'),
      h('i.sta-iso__tile.sta-iso__tile--b'),
      h('div.sta-iso__tile.sta-iso__tile--a', art)),
    h('i.sta-iso__spark.sta-iso__spark--1'), h('i.sta-iso__spark.sta-iso__spark--2'), h('i.sta-iso__spark.sta-iso__spark--3'));
}

// signIn(root, { deps, siteUrl, onDone({ user, key, stay }) })
export function signIn(root, { deps, siteUrl, onDone }) {
  const ids = { u: uid('u'), p: uid('p'), s: uid('s'), e: uid('e') };
  const user = h('input.sta-input', { id: ids.u, type: 'text', name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true, 'data-autofocus': '' });
  const pass = h('input.sta-input', { id: ids.p, type: 'password', name: 'password', autocomplete: 'current-password', required: true, 'aria-describedby': ids.e });
  const eye = h('button.sta-gate__eye', { type: 'button', 'aria-label': 'Show password', 'aria-pressed': 'false' }, icon('eye'));
  eye.addEventListener('click', () => {
    const show = pass.type === 'password';
    pass.type = show ? 'text' : 'password';
    eye.setAttribute('aria-pressed', String(show)); eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    eye.replaceChildren(icon(show ? 'eyeOff' : 'eye'));
    pass.focus();
  });
  const stay = h('input.sta-check__box', { id: ids.s, type: 'checkbox', checked: true });
  const error = h('p.sta-gate__error', { id: ids.e, role: 'alert', hidden: true });
  const caps = h('p.sta-gate__caps', { hidden: true }, icon('info'), 'Caps Lock is on');
  const btnLabel = h('span.sta-gate__go-label', 'Sign in');
  const go = h('button.sta-btn.sta-btn--primary.sta-gate__go', { type: 'submit' }, h('i.sta-gate__bar', { 'aria-hidden': 'true' }), btnLabel, icon('right'));
  const tile = isoTile();

  const form = h('form.sta-gate__card', { novalidate: true, 'aria-labelledby': ids.u + '-t' },
    h('p.sta-gate__badge', h('span.sta-mark', { 'aria-hidden': 'true' }, h('span', 'S'), h('span.sta-mark__amp', '&'), h('span', 'T')), h('span', 'Site editor')),
    h('h1.sta-gate__title', { id: ids.u + '-t' }, 'Welcome back'),
    h('p.sta-gate__lead', 'Sign in to update the wedding site. Your changes stay on this device until you publish them.'),
    h('div.sta-field.has-lead', h('div.sta-field__head', h('label.sta-field__label', { for: ids.u }, 'Username')), h('div.sta-field__control', h('span.sta-field__lead', icon('user')), user)),
    h('div.sta-field.has-lead', h('div.sta-field__head', h('label.sta-field__label', { for: ids.p }, 'Password')), h('div.sta-field__control', h('span.sta-field__lead', icon('lock')), pass, eye)),
    caps, error,
    h('label.sta-check', { for: ids.s }, stay, h('span.sta-check__mark', icon('check')), h('span', 'Stay signed in on this device')),
    go,
    h('p.sta-gate__foot', h('a.sta-link', { href: sitePage(siteUrl) }, icon('left'), 'Back to the site')));

  const el = h('div.sta-gate',
    h('div.sta-gate__ground', { 'aria-hidden': 'true' }),
    h('div.sta-gate__in',
      h('div.sta-gate__art',
        h('p.sta-gate__te', { lang: 'te' }, 'శ్రీరస్తు ', h('i', { 'aria-hidden': 'true' }, '·'), ' శుభమస్తు ', h('i', { 'aria-hidden': 'true' }, '·'), ' అవిఘ్నమస్తు'),
        tile,
        h('p.sta-gate__names', 'Srinivas ', h('span', '&'), ' Thapaswini'),
        h('p.sta-gate__when', h('span.sta-gate__pill', 'Sun 14 Feb 2027'), h('span.sta-gate__pill.sta-gate__pill--ghost', 'Vijayawada'))),
      form),
    h('div.sta-gate__wipe', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i')));

  let busy = false;
  const fail = (msg) => {
    error.replaceChildren(icon('alert'), h('span', msg)); error.hidden = false;
    form.classList.remove('is-shake'); void form.offsetWidth; form.classList.add('is-shake');
  };
  pass.addEventListener('keyup', (e) => { caps.hidden = !(e.getModifierState && e.getModifierState('CapsLock')); });
  [user, pass].forEach((i) => i.addEventListener('input', () => { error.hidden = true; i.removeAttribute('aria-invalid'); }));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const u = user.value.trim(); const p = pass.value;
    if (!u) { user.setAttribute('aria-invalid', 'true'); fail('Enter the username.'); user.focus(); return; }
    if (!p) { pass.setAttribute('aria-invalid', 'true'); fail('Enter the password.'); pass.focus(); return; }
    busy = true; error.hidden = true;
    el.classList.add('is-checking'); go.setAttribute('aria-busy', 'true'); btnLabel.textContent = 'Checking the password';
    let res; const t0 = performance.now();
    try { res = await deps.auth.verify(u, p, { remember: stay.checked, onProgress: (x) => { if (x && x.expectedMs) el.style.setProperty('--sta-check-ms', Math.max(600, Math.min(8000, x.expectedMs)) + 'ms'); } }); } catch (err) { res = { ok: false, code: 'error' }; }
    const min = reducedMotion() ? 0 : 650; // let the line finish one pass
    if (performance.now() - t0 < min) await wait(min - (performance.now() - t0));
    el.classList.remove('is-checking'); go.removeAttribute('aria-busy');
    if (!res || !res.ok) {
      busy = false; btnLabel.textContent = 'Sign in';
      pass.setAttribute('aria-invalid', 'true');
      fail(res && res.code === 'error' ? 'Something went wrong while checking. Reload the page and try again.'
        : res && (res.code === 'locked' || res.code === 'unavailable') && res.message ? res.message
          : 'That username or password is not right. Check it and try again.');
      pass.focus(); pass.select();
      return;
    }
    btnLabel.textContent = 'Welcome';
    el.classList.add('is-in');
    await wait(reducedMotion() ? 0 : 620);
    onDone({ user: u, key: res.key, stay: stay.checked });
  });

  root.append(el);
  requestAnimationFrame(() => user.focus({ preventScroll: true }));
  return { el, remove() { el.classList.add('is-leaving'); setTimeout(() => el.remove(), reducedMotion() ? 0 : 520); } };
}
