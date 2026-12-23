// Publishing: the connection to GitHub, the publish flow, backups, history and the password.
import { h, plural, stamp, uid, swap, wait, reducedMotion, hasTelugu, longDay } from './dom.js';
import { sitePage } from '../lib/sitepage.js';
import { icon } from './icons.js';
import { card, fullLink } from './fields.js';
import { band, unfinished } from './areas.js';
import { openDialog, confirmDialog } from './dialog.js';
import { normalize, blank } from './ops.js';
import { changeSummary, summarize, summaryList } from './summary.js';

const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';
// said wherever the key can be put with the site: what it means, without softening it
const risk = () => ['The key is locked with the admin password and stored in a public place, so it works on every phone. ', h('b', 'Whoever knows the password can edit this site.'), ' Someone can also download the locked key and try passwords on their own computer. A short or common password can be guessed in minutes, and then they can change anything in this site’s repository.'];
const clip = (s, n = 64) => { const t = String(s === undefined || s === null ? '' : s); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

const successArt = () => h('div.sta-win', { 'aria-hidden': 'true' },
  h('span.sta-win__tile', h('i.sta-win__slab'), h('span.sta-win__check', icon('check'))),
  Array.from({ length: 10 }, (_, i) => h('i.sta-win__petal', { style: { '--i': i } })));

// ---------------------------------------------------------------- the publish flow
export async function publishFlow(ws) {
  if (ws.root.querySelector('.sta-dialog:not(.is-out)')) return;   // a double click asks once
  if (ws.conn.state === 'offline' || ws.conn.state === 'checking') {
    ws.toast.show('Connecting to GitHub', { tone: 'info' });
    const state = ws.conn.state === 'offline' ? await ws.retryConn() : await new Promise((done) => { const t0 = Date.now(); const look = () => (ws.conn.state !== 'checking' || Date.now() - t0 > 15000 ? done(ws.conn.state) : setTimeout(look, 120)); look(); });
    if (state === 'offline' || state === 'checking') {
      const again = await confirmDialog(ws.root, { title: 'GitHub cannot be reached right now', text: 'Your key is fine and your changes are saved on this device. Check the internet connection, then try again.', confirm: 'Try again', cancel: 'Later', tone: 'warn' });
      if (again) publishFlow(ws);
      return;
    }
  }
  if (ws.conn.state !== 'connected') {
    const go = await confirmDialog(ws.root, { title: 'Connect GitHub first', text: 'Publishing needs a key from GitHub, where the site is stored. It takes about two minutes and only has to be done once.', confirm: 'Show me how', cancel: 'Not now' });
    if (go) ws.setArea('publish', { guide: true });
    return;
  }
  if (!ws.dirty) { ws.toast.show(ws.live === 'same' ? 'Everything is already live. There is nothing new to publish.' : 'Everything is published. The live site is still catching up.', { tone: 'info' }); return; }
  if (!(await readyToGo(ws))) return;
  const sum = changeSummary(ws);
  if (!ws.dirty) { ws.toast.show('Nothing is left to publish.', { tone: 'info' }); return; }
  const d = openDialog(ws.root, { title: `Publish ${plural(sum.total, 'change')}?`, wide: true });
  const confirmView = () => d.set({
    title: `Publish ${plural(sum.total, 'change')}?`, tone: '', dismissable: true,
    body: [h('p.sta-dialog__text', 'Guests will see this on the live site in about a minute.'), summaryList(sum)],
    actions: [{ label: 'Keep editing', kind: 'ghost', value: false }, { label: 'Publish now', kind: 'primary', icon: 'send', stay: true, run: () => { run(false); return false; } }],
  });

  async function run(force, replace) {
    const said = h('p.sta-sr', { role: 'status' }, 'Saving your changes to GitHub');
    const go = (n) => { bar.style.width = n + '%'; track.setAttribute('aria-valuenow', String(n)); };
    const steps = [h('li.sta-steps__item.is-now', h('i'), h('span', 'Saving your changes to GitHub')), h('li.sta-steps__item', h('i'), h('span', 'Waiting for the live site to update'))];
    const bar = h('i.sta-progress__fill');
    const track = h('div.sta-progress', { role: 'progressbar', 'aria-label': 'Publishing', 'aria-valuemin': '0', 'aria-valuemax': '100' }, bar);
    d.set({ title: 'Publishing', tone: 'busy', dismissable: false, actions: [], body: [h('ol.sta-steps', steps), track, h('p.sta-dialog__fine', 'Keep this page open. This usually takes about a minute.'), said] });
    d.el.focus({ preventScroll: true });   // the button that had the focus is gone
    go(8);
    let res;
    try { res = await ws.deps.github.publish(ws.content, { force, replace, onStep: (s) => go(s === 'write' ? 34 : 16) }); }
    catch (e) { res = { ok: false, code: 'unknown', message: 'Something went wrong, and we could not confirm whether GitHub saved this. Try again: nothing is saved twice.' }; }
    if (!res || !res.ok) return fail(res || {});
    const published = normalize(res.content || { ...ws.content, rev: res.rev, updatedAt: new Date().toISOString() });
    ws.deps.store.markPublished(published, { changes: sum.total });
    ws.live = 'behind'; ws.refresh();
    steps[0].classList.replace('is-now', 'is-done'); steps[1].classList.add('is-now'); go(45); said.textContent = 'Saved. Waiting for the live site to update';
    let live = false;
    try { live = await ws.deps.github.waitUntilLive(published.rev, { onTick: (f) => go(45 + Math.round(Math.max(0, Math.min(1, f)) * 55)) }); } catch (e) { live = false; }
    if (live) { ws.live = 'same'; ws.refresh(); }
    steps[1].classList.replace('is-now', 'is-done'); go(100);
    if (!reducedMotion()) await wait(250);
    d.set({
      title: live ? 'It is live' : 'Published', tone: 'ok', dismissable: true,
      body: [successArt(), h('p.sta-dialog__text.sta-dialog__text--center', live ? 'Your changes are on the site now. Guests who already have it open will see them the next time they load the page.' : 'Your changes are saved. The live site is taking a little longer than usual to update. Live in about a minute.')],
      actions: [{ label: 'Done', kind: 'ghost', value: true }, { label: 'Open the site', kind: 'primary', icon: 'external', run: () => { window.open(sitePage(ws.siteUrl), '_blank', 'noopener'); } }],
    });
    d.focusFirst();
  }

  function fail(res) {
    if (res.code === 'conflict') {
      const when = res.remote && res.remote.updatedAt ? stamp(res.remote.updatedAt) : '';
      d.set({
        title: 'Someone else published first', tone: 'warn', dismissable: true,
        body: [h('p.sta-dialog__text', `The live site changed ${when ? when + ' ' : ''}after you started editing, probably from another phone. Nothing of yours is lost. Choose which version should be live.`),
          h('div.sta-choice',
            h('button.sta-choice__opt.sta-choice__opt--mine', { type: 'button', 'data-autofocus': '', onclick: async () => {
              if (await ws.rebaseOn(res.remote)) { run(false); return; }
              d.set({ title: 'The live version could not be loaded', tone: 'error', body: [h('p.sta-dialog__text', 'Without it, your version could wipe out what the other person published. Nothing was published. Check the connection and try again.')], actions: [{ label: 'Close', kind: 'ghost', value: false }, { label: 'Try again', kind: 'primary', stay: true, run: () => { run(false); return false; } }] });
              d.focusFirst();
            } }, h('b', icon('send'), 'Publish mine'), h('span', `Your ${sum.total === 1 ? 'change goes' : `${sum.total} changes go`} live on top of theirs. Where you both changed the same words, yours are used.`)),
            h('button.sta-choice__opt', { type: 'button', onclick: async () => { d.close(false); await ws.adoptRemote(res.remote); } }, h('b', icon('download'), 'Use theirs'), h('span', 'The editor shows what is live now. “Bring my changes back” puts yours on top again.')))],
        actions: [{ label: 'Decide later', kind: 'ghost', value: false }],
      });
    } else if (res.code === 'unreadable') {
      d.set({ title: 'The published file cannot be read', tone: 'warn', dismissable: true,
        body: [h('p.sta-dialog__text', 'The file with the published changes is on GitHub, but it is damaged. You can replace it with your version. Changes that only another person published would be lost, so ask them first.')],
        actions: [{ label: 'Not now', kind: 'ghost', value: false }, { label: 'Replace it with mine', kind: 'danger', stay: true, run: () => { run(true, true); return false; } }] });
    } else if (res.code === 'auth' || res.code === 'forbidden') {
      ws.setConn({ state: 'error', message: res.message });
      d.set({ title: 'The publishing key no longer works', tone: 'error', dismissable: true,
        body: [h('p.sta-dialog__text', res.message || 'GitHub turned the key down. It may have expired or been removed.'), h('p.sta-dialog__text', 'Your changes are still saved on this device. Connect GitHub again, then publish.')],
        actions: [{ label: 'Close', kind: 'ghost', value: false }, { label: 'Connect again', kind: 'primary', run: () => { ws.setArea('publish', { guide: true }); } }] });
    } else {
      const unsure = res.code === 'unknown';
      d.set({ title: unsure ? 'We are not sure it was saved' : 'That did not go through', tone: unsure ? 'warn' : 'error', dismissable: true,
        body: [h('p.sta-dialog__text', res.message || 'The changes could not be saved to GitHub. Nothing was published.'), h('p.sta-dialog__text', 'Your changes are still saved on this device.')],
        actions: [{ label: 'Close', kind: 'ghost', value: false }, { label: 'Try again', kind: 'primary', stay: true, run: () => { run(false); return false; } }] });
    }
    d.focusFirst();
  }
  confirmView();
}

/** Before the confirmation: nothing half-written goes to the guests. Resolves true when publishing can go on. */
async function readyToGo(ws) {
  // links typed or restored without their beginning
  for (const [key, set] of Object.entries(ws.content.attr)) if (set.href && fullLink(set.href) !== set.href) ws.patch([{ op: 'attr', key, name: 'href', value: fullLink(set.href) }]);
  const ask = (title, text, second) => openDialog(ws.root, { title, tone: 'warn', body: h('p.sta-dialog__text', text), actions: [{ label: second, kind: 'ghost', value: 'drop' }, { label: 'Finish it', kind: 'primary', value: 'finish' }] }).done;
  const bad = ws.editorEl.querySelector('.sta-field--url.is-invalid');
  if (bad) {
    const v = await ask('One link does not work', `“${bad.querySelector('.sta-field__label').textContent}” is not a link that can be used, so the site keeps the earlier one.`, 'Publish without it');
    if (v === 'finish') { bad.scrollIntoView({ block: 'center' }); bad.querySelector('input').focus(); }
    if (v !== 'drop') return false;
  }
  const open = unfinished(ws);
  if (open.length) {
    const f = open[0];
    const text = open.length === 1 ? `Question ${f.n} ${f.what}. Guests would see it like that.` : `Questions ${open.map((x) => x.n).join(', ')} are missing words. Guests would see them like that.`;
    const v = await ask(open.length === 1 ? 'One question is not finished' : `${open.length} questions are not finished`, text, open.length === 1 ? 'Remove it and publish' : 'Remove them and publish');
    if (v === 'finish') ws.setArea('questions', { key: f.key });
    if (v !== 'drop') return false;
    ws.removeItems(open);
  }
  return true;
}

// ---------------------------------------------------------------- the panel
export function renderPublish(ws, opts = {}) {
  const repoName = () => (ws.repo && ws.repo.owner && ws.repo.repo ? `${ws.repo.owner}/${ws.repo.repo}` : '');
  const repo = repoName() || 'this site’s repository';
  // the key should outlive the wedding by a few weeks, so nobody has to renew it in the busiest days
  const wed = Date.parse(((ws.values['events.wedding.date'] || {}).value || '2027-02-14') + 'T00:00:00Z'); const until = new Date((Number.isFinite(wed) ? wed : Date.now()) + 45 * 86400000).toISOString().slice(0, 10);
  let tokenUrl = TOKEN_URL; try { const t = ws.deps.github.tokenUrl({ until }); if (typeof t === 'string' && t.startsWith(TOKEN_URL)) tokenUrl = t; } catch (e) { tokenUrl = TOKEN_URL; }
  const out = [band({ ident: 'publish', eyebrow: 'Go live', title: 'Publishing', text: 'Your words are saved on this device as you type. Publishing puts them on the live site for every guest.', art: h('span.sta-band__tile', h('i.sta-band__slab'), h('span.sta-band__glyph', icon('cloud'))) })];
  let guideOpen = !!opts.guide;

  // ---- connection
  const status = h('section.sta-status');
  const guide = h('section.sta-guide', { hidden: true });
  function paintStatus() {
    const c = ws.conn; status.dataset.state = c.state;
    const sum = ws.schema ? changeSummary(ws) : { total: 0 };
    if (c.state === 'checking' || c.state === 'unknown') {
      swap(status, h('span.sta-status__ic', h('i.sta-spin')), h('div.sta-status__copy', h('h3', 'Checking the connection'), h('p', 'One moment.')));
    } else if (c.state === 'connected') {
      const share = h('button.sta-switch', { type: 'button', role: 'switch', 'aria-checked': String(ws.deps.vault.shared()), 'aria-labelledby': 'sta-share-l', onclick: async () => {
        const on = share.getAttribute('aria-checked') !== 'true'; share.setAttribute('aria-checked', String(on)); share.disabled = true;
        let r; try { r = await ws.deps.vault.setShared(on); } catch (e) { r = { ok: false }; }
        share.disabled = false;
        if (r && r.ok === false) { share.setAttribute('aria-checked', String(!on)); ws.toast.show(r.message || 'That could not be changed just now. Try again.', { tone: 'error' }); return; }
        ws.toast.show(on ? 'Family can now publish with the admin password.' : 'New phones will no longer get the key. Older copies stay in the site’s history: delete the key on GitHub to be sure.', { ms: on ? 3600 : 12000 });
      } }, h('span.sta-switch__knob'));
      swap(status,
        h('span.sta-status__ic', icon('check')),
        h('div.sta-status__copy', h('h3', 'Connected to GitHub'), h('p', h('code', c.repo || repo)), c.login ? h('p.sta-status__as', `Signed in as ${c.login}`) : null),
        h('div.sta-status__act',
          ws.dirty ? h('button.sta-btn.sta-btn--primary', { type: 'button', onclick: () => publishFlow(ws) }, icon('send'), h('span', `Publish ${plural(sum.total, 'change')}`)) : h('p.sta-okline', icon('check'), h('span', 'Everything is live'))),
        h('div.sta-status__share', share, h('div', h('b', { id: 'sta-share-l' }, 'Let family publish with just the admin password'), h('span', risk()))),
        h('button.sta-link.sta-status__off', { type: 'button', onclick: async () => { if (await confirmDialog(ws.root, { title: 'Disconnect GitHub?', text: 'You can keep editing, but nothing can be published from this device until it is connected again.', confirm: 'Disconnect', danger: true })) ws.disconnect(); } }, 'Disconnect'));
    } else {
      if (c.state === 'offline') {
        swap(status, h('span.sta-status__ic', icon('alert')), h('div.sta-status__copy', h('h3', 'GitHub cannot be reached right now'), h('p', 'Your key is fine. Keep editing: your changes are saved on this device. Publishing works again as soon as GitHub answers.')),
          h('div.sta-status__act', h('button.sta-btn.sta-btn--primary', { type: 'button', onclick: () => ws.retryConn() }, icon('reset'), h('span', 'Try again'))));
        return;
      }
      const err = c.state === 'error';
      swap(status,
        h('span.sta-status__ic', icon(err ? 'alert' : 'cloud')),
        h('div.sta-status__copy', h('h3', err ? 'The publishing key no longer works' : 'Not connected yet'), h('p', err ? (c.message || 'It may have expired or been removed. Make a new one to publish again.') : 'To publish, this editor needs a key from GitHub, where the site is stored. It takes about two minutes, once.')),
        h('div.sta-status__act', h('button.sta-btn.sta-btn--primary', { type: 'button', 'aria-expanded': String(guideOpen), onclick: () => { guideOpen = !guideOpen; paintGuide(true); paintStatus(); } }, icon('key'), h('span', guideOpen ? 'Hide the steps' : err ? 'Connect again' : 'Connect GitHub'))));
    }
  }

  function paintGuide(focus) {
    const show = guideOpen && ws.conn.state !== 'connected';
    guide.hidden = !show;
    if (!show) { swap(guide); return; }
    const id = uid('tok');
    const input = h('input.sta-input.sta-input--mono', { id, type: 'password', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none', placeholder: 'github_pat_…', 'aria-describedby': id + '-m' });
    const msg = h('p.sta-guide__msg', { id: id + '-m', role: 'status' });
    const eye = h('button.sta-gate__eye', { type: 'button', 'aria-label': 'Show the key', 'aria-pressed': 'false', onclick: () => { const s = input.type === 'password'; input.type = s ? 'text' : 'password'; eye.setAttribute('aria-pressed', String(s)); eye.replaceChildren(icon(s ? 'eyeOff' : 'eye')); } }, icon('eye'));
    const share = h('input.sta-check__box', { id: id + '-s', type: 'checkbox', checked: ws.deps.vault.chosen() });   // off until someone decides: it puts the locked key in a public place
    const repoInput = repoName() ? null : h('input.sta-input', { id: id + '-r', type: 'text', placeholder: 'owner/name', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false' });
    const go = h('button.sta-btn.sta-btn--primary', { type: 'submit' }, h('span', 'Connect'));
    const say = (tone, text) => { msg.dataset.tone = tone; swap(msg, tone === 'busy' ? h('i.sta-spin') : icon(tone === 'ok' ? 'check' : tone === 'info' ? 'info' : 'alert'), h('span', text)); msg.hidden = false; };
    msg.hidden = true;
    input.addEventListener('input', () => { msg.hidden = true; input.removeAttribute('aria-invalid'); });
    const form = h('form.sta-guide__form', { novalidate: true },
      repoInput ? [h('label.sta-field__label', { for: id + '-r' }, 'Where the site lives on GitHub'), h('div.sta-field__control', repoInput), h('p.sta-field__hint', h('span.sta-field__note', 'The owner and the repository, as in github.com/owner/name. This is asked once.'))] : null,
      h('label.sta-field__label', { for: id }, 'The key from GitHub'),
      h('div.sta-field__control', input, eye), msg,
      h('label.sta-check', { for: id + '-s' }, share, h('span.sta-check__mark', icon('check')), h('span', 'Let family publish with just the admin password')),
      h('p.sta-guide__plain', icon('shield'), h('span', risk(), ' Leave the box empty to keep the key on this device only; each other phone then needs a key of its own.')),
      go);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const t = input.value.trim();
      if (repoInput) {
        const m = /^(?:https?:\/\/)?(?:www\.)?(?:github\.com\/)?([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(repoInput.value.trim());
        if (!m) { repoInput.setAttribute('aria-invalid', 'true'); say('error', 'Write where the site lives as owner/name, for example srinivas/wedding.'); repoInput.focus(); return; }
        repoInput.removeAttribute('aria-invalid'); await ws.setRepo(m[1], m[2]);
      }
      if (!t) { input.setAttribute('aria-invalid', 'true'); say('error', 'Paste the key first. It is the long line GitHub shows once, after “Generate token”.'); input.focus(); return; }
      if (!/^(github_pat_|ghp_)/.test(t)) { input.setAttribute('aria-invalid', 'true'); say('error', 'That does not look like a GitHub key. It starts with github_pat_ and is about 90 characters long.'); input.focus(); return; }
      go.disabled = true; input.readOnly = true; say('busy', 'Asking GitHub to check the key');
      const res = await ws.connect(t, share.checked);
      go.disabled = false; input.readOnly = false;
      if (res.ok) { say('ok', 'Connected.'); guideOpen = false; paintStatus(); paintGuide(); ws.toast.show('GitHub is connected. You can publish now.'); const b = status.querySelector('.sta-btn--primary'); if (b) b.focus(); }
      else { input.setAttribute('aria-invalid', 'true'); say('error', res.message || 'GitHub did not accept this key. Copy it again and paste all of it.'); input.focus(); input.select(); }
    });
    const at = repoName(); const name = at ? at.split('/')[1] : '';
    const opt = (k, v, note) => h('li', h('span', k), h('b', v), note ? h('small', note) : null);
    swap(guide,
      h('h3.sta-guide__title', 'Connect GitHub in three steps'),
      h('p.sta-guide__lead', 'Only one person needs to do this, once. It is easiest for whoever set up the site.'),
      h('ol.sta-guide__steps',
        h('li.sta-guide__step', h('span.sta-guide__n', '1'), h('div', h('h4', 'Open the key page on GitHub'), h('p', at ? ['Sign in as ', h('b', at.split('/')[0]), ', the account that holds this site.'] : 'Sign in with the account that holds this site.', ' GitHub calls the key a “token”. The page opens in a new tab with most of it filled in; come back here afterwards.'),
          h('a.sta-btn.sta-btn--ghost', { href: tokenUrl, target: '_blank', rel: 'noopener' }, h('span', 'Open GitHub'), icon('external')), h('p.sta-guide__url', TOKEN_URL))),
        h('li.sta-guide__step', h('span.sta-guide__n', '2'), h('div', h('h4', 'Choose exactly these options'),
          h('ul.sta-guide__opts',
            opt('Token name', 'Wedding site editor', 'Any name you will recognise.'),
            opt('Expiration', longDay(until).replace(/^\w+ /, ''), 'Or any date a few weeks after the wedding. Choose Custom to pick it.'),
            opt('Repository access', 'Only select repositories', name ? `Then choose ${name}. Nothing else.` : 'Then choose the one that holds this site. Nothing else.'),
            opt('Permissions', 'Repository permissions → Contents → Read and write', 'Leave every other permission as it is.')),
          h('p', 'Press ', h('b', 'Generate token'), ' at the bottom. GitHub shows the new key only once: copy it.'))),
        h('li.sta-guide__step', h('span.sta-guide__n', '3'), h('div', h('h4', 'Paste the key here'), form))));
    if (focus) requestAnimationFrame(() => { guide.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' }); const t = guide.querySelector('.sta-guide__title'); if (t) { t.tabIndex = -1; t.focus({ preventScroll: true }); } });
  }
  paintStatus(); paintGuide(!!opts.guide);
  ws.onRefresh(paintStatus); ws.onConn(() => { paintStatus(); paintGuide(); });
  out.push(status, guide);

  // ---- waiting changes
  const waiting = h('div');
  const reset = h('div.sta-alert', { hidden: true }, icon('alert'), h('div', h('b', 'The live site was reset to an older version'), h('p', 'Your last published version is still here, listed below. Publish it again to put it back.')), h('button.sta-btn.sta-btn--primary', { type: 'button', onclick: () => publishFlow(ws) }, h('span', 'Publish your last version again')));
  const paintWaiting = () => {
    reset.hidden = ws.live !== 'reset' || !ws.dirty;
    if (!ws.schema) { swap(waiting, h('p.sta-card__text', 'Loading the page.')); return; }
    const sum = changeSummary(ws);
    swap(waiting, ws.dirty ? [summaryList(sum, 12), h('div.sta-cardrow', h('button.sta-btn.sta-btn--quiet', { type: 'button', onclick: async () => { if (await confirmDialog(ws.root, { title: 'Discard your unpublished changes?', text: `The editor goes back to what is live now. ${plural(sum.total, 'change')} will be removed. You can still undo this.`, confirm: 'Discard changes', danger: true })) ws.replaceDraft(ws.published, 'Unpublished changes discarded.'); } }, icon('reset'), h('span', 'Discard these changes')))] : h('div.sta-empty', h('span.sta-empty__ic', icon('check')), h('p', h('b', 'Nothing is waiting.'), ws.live === 'same' ? ' The live site matches what you see here.' : ' Your last version is saved on GitHub. The live site is still catching up.')));
  };
  paintWaiting(); ws.onRefresh(paintWaiting);
  out.splice(1, 0, reset);
  out.push(card('Waiting to be published', { icon: 'send' }, waiting));

  // ---- left-over edits
  const orphans = ws.orphans();
  if (orphans.length) {
    out.push(card('Edits that no longer match the page', { icon: 'alert', text: 'The page was redesigned after these were written, so they are not shown anywhere. Copy what you still need, then remove them.' },
      h('ul.sta-orphans', orphans.map((o) => {
        const what = o.type === 'attr' ? `${o.name === 'href' ? 'Link' : 'Detail'}: ${o.value}` : o.type === 'hide' ? 'Something that was hidden' : o.type === 'label' ? `3D lettering: ${o.key} became ${o.value}` : o.type === 'list' ? 'A list that was reordered or changed' : String(o.value);
        return h('li', h('span', { lang: hasTelugu(what) ? 'te' : null }, clip(what, 120)), h('button.sta-btn.sta-btn--quiet', { type: 'button', onclick: () => ws.dropOrphan(o) }, icon('trash'), h('span', 'Remove')));
      }))));
  }

  // ---- backup
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, 'aria-hidden': 'true', tabindex: '-1' });
  file.addEventListener('change', async () => {
    const f = file.files[0]; file.value = '';
    if (!f) return;
    const res = ws.deps.store.importText(await f.text());
    if (!res.ok) { ws.toast.show(res.error || 'This file could not be read.', { tone: 'error' }); return; }
    if (await confirmDialog(ws.root, { title: 'Replace your draft with this backup?', text: `“${f.name}” holds ${plural(summarize(ws, blank(), res.content, 'file').total, 'change')} to the original site. It replaces what is in the editor now. Nothing goes live until you publish.`, confirm: 'Use this backup' })) ws.replaceDraft(res.content, 'Backup loaded as your draft.');
  });
  out.push(card('Backup', { icon: 'download', text: 'A small file with every edit. Keep one before big changes, or move your work to another device.' },
    h('div.sta-cardrow',
      h('button.sta-btn.sta-btn--ghost', { type: 'button', onclick: () => ws.downloadBackup() }, icon('download'), h('span', 'Download a backup')),
      h('button.sta-btn.sta-btn--ghost', { type: 'button', onclick: () => file.click() }, icon('upload'), h('span', 'Restore from a file')), file)));

  // ---- history
  const history = h('div'); let shownRev = null;
  const paintHistory = () => {
    const hist = ws.deps.store.history() || []; const rev = `${hist.length}|${hist.length ? hist[0].rev : ''}|${ws.live}`;
    if (rev === shownRev) return; shownRev = rev;
    swap(history, hist.length
      ? h('ol.sta-history', hist.map((v, i) => h('li.sta-history__row',
        h('span.sta-history__rev', `v${v.rev}`),
        h('span.sta-history__what', h('b', i || ws.live === 'reset' ? `Published ${stamp(v.at)}` : ws.live === 'same' ? 'Live now' : 'Going live'), h('span', i || ws.live === 'reset' ? plural(v.changes || 0, 'change') : `Published ${stamp(v.at)} · ${plural(v.changes || 0, 'change')}`)),
        i === 0 ? null : h('button.sta-btn.sta-btn--quiet', { type: 'button', onclick: async () => { if (await confirmDialog(ws.root, { title: `Restore version ${v.rev}?`, text: `The editor will show the site as it was published ${stamp(v.at)}. Your current draft is replaced. Nothing goes live until you publish.`, confirm: 'Restore as a draft' })) ws.replaceDraft(v.content, `Version ${v.rev} restored as your draft.`); } }, icon('history'), h('span', 'Restore')))))
      : h('div.sta-empty', h('span.sta-empty__ic', icon('history')), h('p', h('b', 'Nothing published from this device yet.'), ' Each time you publish, a copy is kept here.')));
  };
  paintHistory(); ws.onRefresh(paintHistory);
  out.push(card('History', { icon: 'history', text: 'The last 20 versions published from this device. Restoring one loads it as a draft; it goes live when you publish.' }, history));

  // ---- password
  out.push(card('Admin password', { icon: 'lock', text: 'Everyone who edits the site signs in as “admin” with this one password.' }, passwordForm(ws)));
  out.push(h('div.sta-cardrow.sta-cardrow--end', h('button.sta-btn.sta-btn--quiet', { type: 'button', onclick: () => ws.signOut() }, icon('logout'), h('span', 'Sign out'))));
  return out;
}

const KEYS_PAGE = 'https://github.com/settings/personal-access-tokens';
function passwordForm(ws) {
  const ids = [uid('pw'), uid('pw'), uid('pw')];
  const mk = (id, label, auto, note) => {
    const input = h('input.sta-input', { id, type: 'password', autocomplete: auto, 'aria-describedby': note ? id + '-n' : null });
    input.addEventListener('input', () => input.removeAttribute('aria-invalid'));
    const eye = h('button.sta-gate__eye', { type: 'button', 'aria-label': `Show: ${label}`, 'aria-pressed': 'false', onclick: () => { const on = input.type === 'password'; input.type = on ? 'text' : 'password'; eye.setAttribute('aria-pressed', String(on)); eye.replaceChildren(icon(on ? 'eyeOff' : 'eye')); } }, icon('eye'));
    return { input, el: h('div.sta-field', h('div.sta-field__head', h('label.sta-field__label', { for: id }, label)), h('div.sta-field__control', input, eye), note ? h('p.sta-field__hint', { id: id + '-n' }, note) : null) };
  };
  const cur = mk(ids[0], 'Current password', 'current-password'); const next = mk(ids[1], 'New password', 'new-password', 'At least 8 characters. Longer is safer: three or four words are easy to remember.'); const again = mk(ids[2], 'New password, once more', 'new-password');
  const msg = h('p.sta-guide__msg', { role: 'status', hidden: true });
  const say = (tone, text) => { msg.dataset.tone = tone; swap(msg, tone === 'busy' ? h('i.sta-spin') : icon(tone === 'ok' ? 'check' : 'alert'), h('span', text)); msg.hidden = false; };
  const wrong = (f, text) => { say('error', text); if (f) { f.input.setAttribute('aria-invalid', 'true'); f.input.focus(); } };
  const go = h('button.sta-btn.sta-btn--primary', { type: 'submit' }, h('span', 'Save new password'));
  const show = (on) => { body.hidden = !on; open.hidden = on; if (on) { msg.hidden = true; cur.input.focus(); } else { [cur, next, again].forEach((f) => { f.input.value = ''; f.input.removeAttribute('aria-invalid'); }); open.focus(); } };
  const body = h('div.sta-pw__fields', { hidden: true }, cur.el, h('div.sta-row', next.el, again.el), h('div.sta-cardrow', go, h('button.sta-btn.sta-btn--quiet', { type: 'button', onclick: () => { msg.hidden = true; show(false); } }, h('span', 'Cancel'))));
  const open = h('button.sta-btn.sta-btn--ghost', { type: 'button', 'aria-expanded': 'false', onclick: () => show(true) }, icon('key'), h('span', 'Change the password'));
  const done = h('div.sta-pw__done', { hidden: true });
  const form = h('form.sta-pw', { novalidate: true }, open, body, msg, done);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!cur.input.value) { wrong(cur, 'Enter the current password.'); return; }
    if (next.input.value.length < 8) { wrong(next, 'Choose at least 8 characters for the new password.'); return; }
    if (next.input.value !== again.input.value) { wrong(again, 'The two new passwords are not the same.'); return; }
    if (ws.conn.state !== 'connected') { say('error', 'Connect GitHub first. The new password has to be saved with the site so it works on every device.'); return; }
    go.disabled = true; say('busy', 'Locking the site with the new password');
    const res = await ws.changePassword(cur.input.value, next.input.value);
    go.disabled = false;
    if (!res.ok) { wrong(res.code === 'wrong-password' ? cur : null, res.message || 'The password could not be changed.'); return; }
    show(false);
    say('ok', res.again ? 'Password changed. It works everywhere in about a minute. Other phones must connect GitHub again.' : 'Password changed. It works everywhere in about a minute. Tell the family.');
    swap(done, h('p.sta-note', icon('info'), h('span', 'The old password can still open older copies of the key. To close that door, make a new key on GitHub, connect with it here, and delete the old one. ', h('a.sta-link', { href: KEYS_PAGE, target: '_blank', rel: 'noopener' }, 'Keys on GitHub'))));
    done.hidden = !ws.deps.vault.shared();
  });
  return form;
}
