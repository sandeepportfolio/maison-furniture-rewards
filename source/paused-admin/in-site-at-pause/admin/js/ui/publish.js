// Publishing: the connection to GitHub, the publish flow, backups, history and the password.
import { h, plural, stamp, uid, swap, wait, reducedMotion, hasTelugu } from './dom.js';
import { sitePage } from '../lib/sitepage.js';
import { icon } from './icons.js';
import { card } from './fields.js';
import { band } from './areas.js';
import { openDialog, confirmDialog } from './dialog.js';
import { diff, normalize, editCount } from './ops.js';

const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';
const clip = (s, n = 64) => { const t = String(s === undefined || s === null ? '' : s); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

// What differs between the published copy and the draft, in words.
export function changeSummary(ws) {
  const schema = ws.schema || { units: [], sections: [] };
  const text = new Map(); const attr = new Map(); const labels = new Map(); const secs = new Map(schema.sections.map((s) => [s.id, s.title]));
  for (const u of schema.units) { if (u.kind === 'text') text.set(u.key, u); else if (u.kind === 'attr') attr.set(u.key + '@' + u.attr, u); else if (u.kind === 'label3d') labels.set(u.def, u); }
  const groups = new Map(); let hidden = 0;
  const push = (title, line) => {
    if (!groups.has(title)) groups.set(title, []);
    const list = groups.get(title); const same = list.find((l) => l.label === line.label && l.from === line.from && l.to === line.to);
    if (same) same.times += 1; else list.push({ ...line, times: 1 });
  };
  for (const d of diff(ws.published, ws.content)) {
    if (d.type === 'text') { const u = text.get(d.key); push(u ? secs.get(u.section) || u.section : 'No longer on the page', { label: u ? u.label : 'Text', from: d.from === undefined ? (u ? u.def : '') : d.from, to: d.to === undefined ? (u ? u.def : '') : d.to }); }
    else if (d.type === 'attr') { const u = attr.get(d.key + '@' + d.name); push(u ? secs.get(u.section) || u.section : 'No longer on the page', { label: u ? u.label : d.name, from: d.from === undefined ? (u ? u.def : '') : d.from, to: d.to === undefined ? (u ? u.def : '') : d.to }); }
    else if (d.type === 'hide') { const s = schema.sections.find((x) => x.key === d.key); push(s ? s.title : 'Page', { label: 'Section', from: d.from ? 'Hidden' : 'Shown', to: d.to ? 'Hidden' : 'Shown' }); }
    else if (d.type === 'list') { const n = (x) => (x ? (x.added || []).length - (x.removed || []).length : 0); const delta = n(d.to) - n(d.from); push('Questions', { label: 'The list', from: '', to: delta > 0 ? `${plural(delta, 'question')} added` : delta < 0 ? `${plural(-delta, 'question')} removed` : 'New order' }); }
    else if (d.type === 'label') { const u = labels.get(d.key); push(u ? secs.get(u.section) || '3D lettering' : '3D lettering', { label: '3D lettering', from: d.from || d.key, to: d.to || d.key }); }
    else if (d.type === 'setting') { if (d.key.startsWith('m.')) { hidden += 1; continue; } push('Settings', { label: d.key === 'countdown' ? 'Countdown' : d.key === 'title' ? 'Page title' : d.key === 'description' ? 'Description' : d.key, from: d.from || '', to: d.to || '' }); }
  }
  let total = 0; for (const list of groups.values()) total += list.length;
  if (!total && hidden) { push('Details', { label: 'Saved details', from: '', to: 'Updated' }); total = 1; }
  return { total, groups: [...groups].map(([title, lines]) => ({ title, lines })) };
}

function summaryList(sum, limit = 7) {
  let left = limit; const out = [];
  for (const g of sum.groups) {
    if (left <= 0) break;
    const lines = g.lines.slice(0, left); left -= lines.length;
    out.push(h('div.sta-sum__group', h('p.sta-sum__title', g.title, h('span.sta-chip.sta-chip--count', String(g.lines.length))),
      h('ul.sta-sum__lines', lines.map((l) => h('li.sta-sum__line',
        h('span.sta-sum__label', l.label, l.times > 1 ? ` × ${l.times}` : ''),
        h('span.sta-sum__change', l.from !== '' ? h('s', { lang: hasTelugu(l.from) ? 'te' : null }, clip(l.from)) : null, l.from !== '' ? icon('right') : null, h('b', { lang: hasTelugu(l.to) ? 'te' : null }, l.to === '' ? 'Empty' : clip(l.to))))))));
  }
  const rest = sum.total - (limit - left);
  if (rest > 0) out.push(h('p.sta-sum__more', `and ${plural(rest, 'more change')}`));
  return h('div.sta-sum', out);
}

const successArt = () => h('div.sta-win', { 'aria-hidden': 'true' },
  h('span.sta-win__tile', h('i.sta-win__slab'), h('span.sta-win__check', icon('check'))),
  Array.from({ length: 10 }, (_, i) => h('i.sta-win__petal', { style: { '--i': i } })));

// ---------------------------------------------------------------- the publish flow
export async function publishFlow(ws) {
  if (ws.conn.state !== 'connected') {
    const go = await confirmDialog(ws.root, { title: 'Connect GitHub first', text: 'Publishing needs a key from GitHub, where the site is stored. It takes about two minutes and only has to be done once.', confirm: 'Show me how', cancel: 'Not now' });
    if (go) ws.setArea('publish', { guide: true });
    return;
  }
  const sum = changeSummary(ws);
  if (!ws.dirty) { ws.toast.show('Everything is already live. There is nothing new to publish.', { tone: 'info' }); return; }
  const d = openDialog(ws.root, { title: `Publish ${plural(sum.total, 'change')}?`, wide: true });
  const confirmView = () => d.set({
    title: `Publish ${plural(sum.total, 'change')}?`, tone: '', dismissable: true,
    body: [h('p.sta-dialog__text', 'Guests will see this on the live site in about a minute.'), summaryList(sum)],
    actions: [{ label: 'Keep editing', kind: 'ghost', value: false }, { label: 'Publish now', kind: 'primary', icon: 'send', stay: true, run: () => { run(false); return false; } }],
  });

  async function run(force) {
    const steps = [h('li.sta-steps__item.is-now', h('i'), h('span', 'Saving your changes to GitHub')), h('li.sta-steps__item', h('i'), h('span', 'Waiting for the live site to update'))];
    const bar = h('i.sta-progress__fill');
    d.set({ title: 'Publishing', tone: 'busy', dismissable: false, actions: [], body: [h('ol.sta-steps', steps), h('div.sta-progress', { role: 'progressbar', 'aria-label': 'Publishing', 'aria-valuemin': '0', 'aria-valuemax': '100' }, bar), h('p.sta-dialog__fine', 'Keep this page open. This usually takes about a minute.')] });
    bar.style.width = '8%';
    let res;
    try { res = await ws.deps.github.publish(ws.content, { force, onStep: (s) => { bar.style.width = s === 'write' ? '34%' : '16%'; } }); }
    catch (e) { res = { ok: false, code: e && e.code ? e.code : 'network', message: e && e.message }; }
    if (!res || !res.ok) return fail(res || {});
    const published = normalize(res.content || { ...ws.content, rev: res.rev, updatedAt: new Date().toISOString() });
    ws.deps.store.markPublished(published);
    ws.refresh();
    steps[0].classList.replace('is-now', 'is-done'); steps[1].classList.add('is-now'); bar.style.width = '45%';
    let live = false;
    try { live = await ws.deps.github.waitUntilLive(published.rev, { onTick: (f) => { bar.style.width = 45 + Math.round(Math.max(0, Math.min(1, f)) * 55) + '%'; } }); } catch (e) { live = false; }
    steps[1].classList.replace('is-now', 'is-done'); bar.style.width = '100%';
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
            h('div.sta-choice__opt', h('b', 'Publish mine'), h('span', `Your ${plural(sum.total, 'change')} go live on top of theirs. Where you both changed the same words, yours are used.`)),
            h('div.sta-choice__opt', h('b', 'Use theirs'), h('span', 'The editor shows what is live now. One tap on “Bring my changes back” puts yours on top again.')))],
        actions: [{ label: 'Decide later', kind: 'ghost', value: false },
          { label: 'Use theirs', kind: 'ghost', stay: true, run: async () => { await ws.adoptRemote(res.remote); d.close(false); return false; } },
          { label: 'Publish mine', kind: 'primary', icon: 'send', stay: true, run: async () => { const merged = await ws.rebaseOn(res.remote); run(!merged); return false; } }],
      });
    } else if (res.code === 'auth' || res.code === 'forbidden') {
      ws.setConn({ state: 'error', message: res.message });
      d.set({ title: 'The publishing key no longer works', tone: 'error', dismissable: true,
        body: [h('p.sta-dialog__text', res.message || 'GitHub turned the key down. It may have expired or been removed.'), h('p.sta-dialog__text', 'Your changes are still saved on this device. Connect GitHub again, then publish.')],
        actions: [{ label: 'Close', kind: 'ghost', value: false }, { label: 'Connect again', kind: 'primary', run: () => { ws.setArea('publish', { guide: true }); } }] });
    } else {
      d.set({ title: 'That did not go through', tone: 'error', dismissable: true,
        body: [h('p.sta-dialog__text', res.message || 'The changes could not be saved to GitHub. Nothing was published.'), h('p.sta-dialog__text', 'Your changes are still saved on this device.')],
        actions: [{ label: 'Close', kind: 'ghost', value: false }, { label: 'Try again', kind: 'primary', stay: true, run: () => { run(false); return false; } }] });
    }
    d.focusFirst();
  }
  confirmView();
}

// ---------------------------------------------------------------- the panel
export function renderPublish(ws, opts = {}) {
  const repoName = () => (ws.repo && ws.repo.owner && ws.repo.repo ? `${ws.repo.owner}/${ws.repo.repo}` : '');
  const repo = repoName() || 'this site’s repository';
  let tokenUrl = TOKEN_URL; try { const t = ws.deps.github.tokenUrl ? ws.deps.github.tokenUrl() : ''; if (typeof t === 'string' && t.startsWith(TOKEN_URL)) tokenUrl = t; } catch (e) { tokenUrl = TOKEN_URL; }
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
        ws.toast.show(on ? 'Family can now publish with the admin password.' : 'The key now stays on this device only.');
      } }, h('span.sta-switch__knob'));
      swap(status,
        h('span.sta-status__ic', icon('check')),
        h('div.sta-status__copy', h('h3', 'Connected to GitHub'), h('p', h('code', c.repo || repo)), c.login ? h('p.sta-status__as', `Signed in as ${c.login}`) : null),
        h('div.sta-status__act',
          ws.dirty ? h('button.sta-btn.sta-btn--primary', { type: 'button', onclick: () => publishFlow(ws) }, icon('send'), h('span', `Publish ${plural(sum.total, 'change')}`)) : h('p.sta-okline', icon('check'), h('span', 'Everything is live'))),
        h('div.sta-status__share', share, h('div', h('b', { id: 'sta-share-l' }, 'Let family publish with just the admin password'), h('span', 'The key is locked with the admin password and kept with the site, so it works on every phone. Whoever knows the password can edit this site.'))),
        h('button.sta-link.sta-status__off', { type: 'button', onclick: async () => { if (await confirmDialog(ws.root, { title: 'Disconnect GitHub?', text: 'You can keep editing, but nothing can be published from this device until it is connected again.', confirm: 'Disconnect', danger: true })) ws.disconnect(); } }, 'Disconnect'));
    } else {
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
    const share = h('input.sta-check__box', { id: id + '-s', type: 'checkbox', checked: true });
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
      h('p.sta-guide__plain', icon('shield'), h('span', 'In plain words: the key is locked with the admin password and saved with the site, so anyone who signs in with that password, on any phone, can publish. ', h('b', 'Whoever knows the password can edit this site.'), ' Untick the box to keep the key on this device only.')),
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
    const opt = (k, v, note) => h('li', h('span', k), h('b', v), note ? h('small', note) : null);
    swap(guide,
      h('h3.sta-guide__title', 'Connect GitHub in three steps'),
      h('ol.sta-guide__steps',
        h('li.sta-guide__step', h('span.sta-guide__n', '1'), h('div', h('h4', 'Open the key page on GitHub'), h('p', 'Sign in with the GitHub account that holds this site. The link opens in a new tab; come back here afterwards.'),
          h('a.sta-btn.sta-btn--ghost', { href: tokenUrl, target: '_blank', rel: 'noopener' }, h('span', 'Open GitHub'), icon('external')), h('p.sta-guide__url', TOKEN_URL))),
        h('li.sta-guide__step', h('span.sta-guide__n', '2'), h('div', h('h4', 'Choose exactly these options'),
          h('ul.sta-guide__opts',
            opt('Token name', 'Wedding site editor', 'Any name you will recognise.'),
            opt('Expiration', 'A date after the wedding', 'For example 31 March 2027. Choose Custom to pick the date.'),
            opt('Repository access', 'Only select repositories', repoName() ? `Then pick ${repoName()}. Nothing else.` : 'Then pick the repository of this site. Nothing else.'),
            opt('Permissions', 'Repository permissions → Contents → Read and write', 'Leave every other permission as it is.')),
          h('p', 'Press ', h('b', 'Generate token'), ' at the bottom. GitHub shows the key once: copy it.'))),
        h('li.sta-guide__step', h('span.sta-guide__n', '3'), h('div', h('h4', 'Paste the key here'), form))));
    if (focus) requestAnimationFrame(() => { guide.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' }); const t = guide.querySelector('.sta-guide__title'); if (t) { t.tabIndex = -1; t.focus({ preventScroll: true }); } });
  }
  paintStatus(); paintGuide(!!opts.guide);
  ws.onRefresh(paintStatus); ws.onConn(() => { paintStatus(); paintGuide(); });
  out.push(status, guide);

  // ---- waiting changes
  const waiting = h('div');
  const paintWaiting = () => {
    if (!ws.schema) { swap(waiting, h('p.sta-card__text', 'Loading the page.')); return; }
    const sum = changeSummary(ws);
    swap(waiting, ws.dirty ? [summaryList(sum, 12), h('div.sta-cardrow', h('button.sta-btn.sta-btn--quiet', { type: 'button', onclick: async () => { if (await confirmDialog(ws.root, { title: 'Discard your unpublished changes?', text: `The editor goes back to what is live now. ${plural(sum.total, 'change')} will be removed. You can still undo this.`, confirm: 'Discard changes', danger: true })) ws.replaceDraft(ws.published, 'Unpublished changes discarded.'); } }, icon('reset'), h('span', 'Discard these changes')))] : h('div.sta-empty', h('span.sta-empty__ic', icon('check')), h('p', h('b', 'Nothing is waiting.'), ' The live site matches what you see here.')));
  };
  paintWaiting(); ws.onRefresh(paintWaiting);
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
    if (await confirmDialog(ws.root, { title: 'Replace your draft with this backup?', text: `“${f.name}” holds ${plural(editCount(res.content), 'edit')}. It replaces what is in the editor now. Nothing goes live until you publish.`, confirm: 'Use this backup' })) ws.replaceDraft(res.content, 'Backup loaded as your draft.');
  });
  out.push(card('Backup', { icon: 'download', text: 'A small file with every edit. Keep one before big changes, or move your work to another device.' },
    h('div.sta-cardrow',
      h('button.sta-btn.sta-btn--ghost', { type: 'button', onclick: () => ws.downloadBackup() }, icon('download'), h('span', 'Download a backup')),
      h('button.sta-btn.sta-btn--ghost', { type: 'button', onclick: () => file.click() }, icon('upload'), h('span', 'Restore from a file')), file)));

  // ---- history
  const hist = ws.deps.store.history() || [];
  out.push(card('History', { icon: 'history', text: 'The last 20 versions published from this device. Restoring one loads it as a draft; it goes live when you publish.' },
    hist.length
      ? h('ol.sta-history', hist.map((v, i) => h('li.sta-history__row',
        h('span.sta-history__rev', `v${v.rev}`),
        h('span.sta-history__what', h('b', i === 0 ? 'Live now' : `Published ${stamp(v.at)}`), h('span', i === 0 ? `Published ${stamp(v.at)} · ${plural(v.changes || 0, 'change')}` : plural(v.changes || 0, 'change'))),
        i === 0 ? h('span.sta-chip.sta-chip--live', 'Live') : h('button.sta-btn.sta-btn--quiet', { type: 'button', onclick: async () => { if (await confirmDialog(ws.root, { title: `Restore version ${v.rev}?`, text: `The editor will show the site as it was published ${stamp(v.at)}. Your current draft is replaced. Nothing goes live until you publish.`, confirm: 'Restore as a draft' })) ws.replaceDraft(v.content, `Version ${v.rev} restored as your draft.`); } }, icon('history'), h('span', 'Restore')))))
      : h('div.sta-empty', h('span.sta-empty__ic', icon('history')), h('p', h('b', 'Nothing published from this device yet.'), ' Each time you publish, a copy is kept here.'))));

  // ---- password
  out.push(card('Admin password', { icon: 'lock', text: 'Everyone who edits the site signs in as “admin” with this one password.' }, passwordForm(ws)));
  out.push(h('div.sta-cardrow.sta-cardrow--end', h('button.sta-btn.sta-btn--quiet', { type: 'button', onclick: () => ws.signOut() }, icon('logout'), h('span', 'Sign out'))));
  return out;
}

function passwordForm(ws) {
  const ids = [uid('pw'), uid('pw'), uid('pw')];
  const mk = (id, label, auto) => { const input = h('input.sta-input', { id, type: 'password', autocomplete: auto }); return { input, el: h('div.sta-field', h('div.sta-field__head', h('label.sta-field__label', { for: id }, label)), h('div.sta-field__control', input)) }; };
  const cur = mk(ids[0], 'Current password', 'current-password'); const next = mk(ids[1], 'New password', 'new-password'); const again = mk(ids[2], 'New password, once more', 'new-password');
  const msg = h('p.sta-guide__msg', { role: 'status', hidden: true });
  const say = (tone, text) => { msg.dataset.tone = tone; swap(msg, tone === 'busy' ? h('i.sta-spin') : icon(tone === 'ok' ? 'check' : 'alert'), h('span', text)); msg.hidden = false; };
  const go = h('button.sta-btn.sta-btn--ghost', { type: 'submit' }, icon('key'), h('span', 'Change password'));
  const body = h('div.sta-pw__fields', { hidden: true }, cur.el, h('div.sta-row', next.el, again.el), msg, go);
  const open = h('button.sta-btn.sta-btn--ghost', { type: 'button', 'aria-expanded': 'false', onclick: () => { body.hidden = !body.hidden; open.setAttribute('aria-expanded', String(!body.hidden)); if (!body.hidden) cur.input.focus(); } }, icon('key'), h('span', 'Change the password'));
  const form = h('form.sta-pw', { novalidate: true }, open, body);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!cur.input.value) { say('error', 'Enter the current password.'); cur.input.focus(); return; }
    if (next.input.value.length < 8) { say('error', 'Choose at least 8 characters for the new password.'); next.input.focus(); return; }
    if (next.input.value !== again.input.value) { say('error', 'The two new passwords are not the same.'); again.input.focus(); return; }
    if (ws.conn.state !== 'connected') { say('error', 'Connect GitHub first. The new password has to be saved with the site so it works on every device.'); return; }
    go.disabled = true; say('busy', 'Locking the site with the new password');
    const res = await ws.changePassword(cur.input.value, next.input.value);
    go.disabled = false;
    if (res.ok) { [cur, next, again].forEach((f) => { f.input.value = ''; }); say('ok', 'Password changed. It works everywhere in about a minute. Tell the family.'); }
    else say('error', res.message || 'The password could not be changed.');
  });
  return form;
}
