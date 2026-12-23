// End-to-end test of the admin portal and the content layer (docs/ADMIN.md section 6), in a real headless browser.
//
//   ST_ADMIN_PASS=<the admin password> node tools/admin-test.cjs <baseUrl> [options]
//
//   <baseUrl>        the site, for example http://127.0.0.1:4173/ (any copy; a path prefix is fine)
//   --write-tree     "publishing" also writes ../content.json on disk, and puts it back afterwards. Use it when
//                    <baseUrl> is served from this folder, to test the real file path. Without it the published
//                    content.json is answered from the pretend repository inside the browser (works for any copy).
//   --webgl          also run the checks that need the 3D world in the preview (slow without a GPU)
//   --only a,b       run only the groups whose tag is listed (sign-in always runs)
//   --keep           leave the browser's downloads folder in place
//
// GitHub is never contacted: https://api.github.com/** is answered by a pretend repository (page.route).
// The password is read from ST_ADMIN_PASS and is never written anywhere. One line per check; exit code 1 on failure.
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const args = process.argv.slice(2);
const flag = (n) => args.includes('--' + n);
const opt = (n) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : ''; };
const BASE = (args.find((a) => /^https?:\/\//.test(a)) || '').replace(/[?#].*$/, '').replace(/\/?$/, '/');
const PASS = process.env.ST_ADMIN_PASS || '';
const ONLY = opt('only') ? opt('only').split(',') : null;
const WRITE_TREE = flag('write-tree');
const TREE_CONTENT = path.resolve(__dirname, '..', 'content.json');
const TOKEN = 'github_pat_' + 'T3stOnlyK3y'.repeat(4);     // has the shape of a key, opens nothing
const REPO = 'st-test/wedding-site';

if (!BASE || !PASS) {
  console.error('usage: ST_ADMIN_PASS=<password> node tools/admin-test.cjs <baseUrl> [--write-tree] [--webgl] [--only tags]');
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
let failed = 0;
function line(ok, name, detail) {
  results.push({ ok, name });
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ').slice(0, 300)})` : ''}`);
}
/** One check: fn returns a detail string (or nothing), or throws. A failure never stops the run. */
async function check(name, fn) {
  try { const d = await fn(); line(true, name, typeof d === 'string' ? d : ''); return true; } catch (e) { line(false, name, e && e.message ? e.message : e); return false; }
}
const must = (cond, msg) => { if (!cond) throw new Error(msg); };
async function until(fn, what, timeout = 30000) {
  const t0 = Date.now(); let last = null;
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch (e) { last = e; }
    if (Date.now() - t0 > timeout) throw new Error(`waited ${Math.round(timeout / 1000)} s for: ${what}${last ? ` [${last.message.slice(0, 120)}]` : ''}`);
    await sleep(150);
  }
}
const wants = (tag) => !ONLY || ONLY.includes(tag);

// ------------------------------------------------------------------ the pretend repository
// hook(route, method, path, json) may answer a request itself (return true) to fail it, drop it or answer late.
const makeRepo = () => ({ files: new Map(), calls: [], n: 0, token: TOKEN, hook: null });
const repo = makeRepo();     // the one the main run publishes to; the failure checks each get their own
const repoText = (p, r = repo) => (r.files.has(p) ? r.files.get(p).text : null);
function repoPut(p, text, r = repo) {
  r.files.set(p, { sha: (++r.n).toString(16).padStart(40, '0'), text });
  if (WRITE_TREE && r === repo && p === 'content.json') fs.writeFileSync(TREE_CONTENT, text);
}
const sentText = (route) => Buffer.from(JSON.parse(route.request().postData()).content, 'base64').toString('utf8');
const leaks = [];     // the key seen anywhere but in the Authorization header of an api.github.com call
const trouble = [];   // console errors, uncaught errors and failed requests, per page

async function wire(ctx, label, repo) {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const json = (route, status, body) => route.fulfill({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
  await ctx.route('https://api.github.com/**', async (route) => {
    const req = route.request(); const u = new URL(req.url()); const m = req.method();
    repo.calls.push(`${m} ${u.pathname}`);
    if (u.href.includes(TOKEN) || (req.postData() || '').includes(TOKEN)) leaks.push(`in the ${u.href.includes(TOKEN) ? 'address' : 'body'} of ${m} ${u.pathname}`);
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (repo.hook && await repo.hook(route, m, decodeURIComponent(u.pathname), json)) return undefined;
    if ((req.headers().authorization || '') !== `Bearer ${repo.token}`) return json(route, 401, { message: 'Bad credentials' });
    if (u.pathname === '/user') return json(route, 200, { login: 'test-owner' });
    const mm = /^\/repos\/[^/]+\/[^/]+(\/.*)?$/.exec(u.pathname);
    if (!mm) return json(route, 404, { message: 'Not Found' });
    const rest = mm[1] || '';
    if (rest === '') return json(route, 200, { private: false, permissions: { push: true, pull: true }, default_branch: 'main' });
    if (rest.startsWith('/branches/')) return json(route, 200, { name: decodeURIComponent(rest.slice(10)) });
    if (rest === '/git/blobs') return json(route, 201, { sha: 'b'.repeat(40) });
    if (rest.startsWith('/contents/')) {
      const p = decodeURIComponent(rest.slice(10));
      const cur = repo.files.get(p);
      if (m === 'GET') return cur ? json(route, 200, { type: 'file', path: p, sha: cur.sha, encoding: 'base64', content: Buffer.from(cur.text, 'utf8').toString('base64') }) : json(route, 404, { message: 'Not Found' });
      if (m === 'PUT') {
        const body = JSON.parse(req.postData());
        if (cur && body.sha !== cur.sha) return json(route, 409, { message: `${p} does not match ${cur.sha}` });
        if (!cur && body.sha) return json(route, 422, { message: 'sha was supplied for a new file' });
        repoPut(p, Buffer.from(body.content, 'base64').toString('utf8'), repo);
        return json(route, cur ? 200 : 201, { content: { sha: repo.files.get(p).sha, path: p }, commit: { sha: 'c'.repeat(40), html_url: `https://github.com/${REPO}/commit/${'c'.repeat(40)}` } });
      }
      if (m === 'DELETE') { repo.files.delete(p); return json(route, 200, { commit: { sha: 'd'.repeat(40) } }); }
    }
    return json(route, 404, { message: 'Not Found' });
  });
  // the "site" serves what the repository holds, as GitHub Pages would
  const served = (file) => async (route) => {
    // a repository of its own starts from the site as built, whatever the main run has published in this folder
    const t = repoText(file, repo) ?? (label.startsWith('own:') && file === 'content.json' ? '{"v":1,"rev":0}' : null);
    if (t === null) return route.fallback();
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'cache-control': 'no-store' }, body: t });
  };
  const at = (file) => (url) => url.href.split(/[?#]/)[0] === BASE + file;
  await ctx.route(at('admin/vault.json'), served('admin/vault.json'));
  await ctx.route(at('admin/auth.json'), served('admin/auth.json'));
  if (!WRITE_TREE || label.startsWith('own:')) await ctx.route(at('content.json'), served('content.json'));
  ctx.on('request', (r) => {
    const u = r.url();
    if (u.startsWith('https://api.github.com/')) return;
    const h = r.headers();
    if (u.includes(TOKEN) || (r.postData() || '').includes(TOKEN) || Object.values(h).some((v) => String(v).includes(TOKEN))) leaks.push(`sent to ${u.slice(0, 80)}`);
  });
  ctx.on('page', (page) => {
    page.setDefaultTimeout(60000);
    page.on('pageerror', (e) => trouble.push(`[${label}] uncaught: ${String(e.message || e).slice(0, 200)}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) trouble.push(`[${label}] console: ${m.text().slice(0, 200)}`); });
    page.on('response', (r) => { if (r.status() >= 400 && !/\/admin\/vault\.json/.test(r.url()) && !r.url().startsWith('https://api.github.com/')) trouble.push(`[${label}] HTTP ${r.status()} ${r.url().slice(0, 120)}`); });
  });
}

// ------------------------------------------------------------------ helpers for the admin page
const NOGL = flag('webgl') ? '' : 'nowebgl';
const adminUrl = () => `${BASE}admin/${NOGL ? '?' + NOGL : ''}`;
const publicUrl = (extra = '') => `${BASE}?skipintro&nowebgl${extra}`;
const previewOf = (p) => p.frames().find((f) => f !== p.mainFrame() && /[?&]edit=1/.test(f.url()));
const ready = (p, timeout = 120000) => p.waitForFunction(() => {
  const v = document.querySelector('.sta-pv');
  return !!v && !v.classList.contains('is-loading') && !v.classList.contains('is-refreshing') && !v.classList.contains('is-failed') && !document.querySelector('.sta-ed__body .sta-sk--band');
}, null, { timeout });
async function signIn(p, password = PASS) {
  await p.waitForSelector('.sta-gate__card');
  await p.fill('input[name=username]', 'admin');
  await p.fill('input[name=password]', password);
  await p.click('.sta-gate__go');
}
const openWorkspace = async (p) => { await p.waitForSelector('.sta-app', { timeout: 90000 }); await ready(p); };
/** Run fn(workspace, arg) inside the admin page (admin/index.html keeps its mount on window.__admin). */
const inWs = (p, fn, arg) => p.evaluate(async ([src, a]) => { const ws = (await window.__admin).workspace; return (0, eval)(`(${src})`)(ws, a); }, [fn.toString(), arg]);
/** Open an area of the editor and wait until it has arrived (its fields rise into place for half a second). */
const area = async (p, id) => {
  if (id.startsWith('text:') && await p.getAttribute('.sta-nav__more', 'aria-expanded') !== 'true') await p.click('.sta-nav__more');
  await p.click(`.sta-nav__item[data-area="${id}"]`);
  await p.waitForFunction(() => !document.querySelector('.sta-ed__body').getAnimations({ subtree: true }).some((a) => a.animationName === 'sta-rise' && a.playState === 'running'), null, { timeout: 5000 }).catch(() => {});
};
/** Run a check's body, then always put things back; a failure while putting back never hides the first one. */
async function withRestore(body, restore) {
  let err = null; let out;
  try { out = await body(); } catch (e) { err = e; }
  try { await restore(); } catch (e) { err = err ? new Error(`${err.message}; and while putting things back: ${e.message}`) : e; }
  if (err) throw err;
  return out;
}
const field = (p, id) => p.locator(`.sta-ed__body [data-field="${id}"] :is(input, textarea)`).first();
const textField = (p, key) => p.locator(`.sta-ed__body [data-key="${key}"] :is(input, textarea)`).first();
const saveState = (p) => p.getAttribute('.sta-save', 'data-state');
const draft = (p) => inWs(p, (ws) => JSON.parse(JSON.stringify(ws.content)));
/** What differs between two overlays, in a few words (for failure messages). */
function diffDraft(a, b) {
  const out = [];
  const parts = [['text', a.text, b.text], ['attr', a.attr, b.attr], ['hide', a.hide, b.hide], ['list', a.lists, b.lists], ['label', a.world.labels, b.world.labels], ['setting', a.settings, b.settings]];
  for (const [name, x, y] of parts) for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (JSON.stringify(x[k]) !== JSON.stringify(y[k])) out.push(`${name} ${k}: ${JSON.stringify(x[k])} -> ${JSON.stringify(y[k])}`.slice(0, 140));
  return out;
}
const editCount = (c) => Object.keys(c.text).length + Object.keys(c.attr).length + Object.keys(c.hide).length + Object.keys(c.lists).length + Object.keys(c.world.labels).length + Object.keys(c.settings).length;
/** The words a text key shows in a page that runs js/content (the preview frame or the public page). */
const shownText = (f, key) => f.evaluate((k) => {
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) if (window.__content.keyOf(n) === k) return n.nodeValue.replace(/\s+/g, ' ').trim();
  return null;
}, key);
/** Click the words of a text key in the preview, as a person would (nothing selected there beforehand). */
async function clickWords(p, f, key) {
  await f.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  const at = await f.evaluate((k) => {
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (window.__content.keyOf(n) === k) { n.parentElement.scrollIntoView({ block: 'center' }); const r = document.createRange(); r.selectNodeContents(n); const b = r.getClientRects()[0]; return b ? { x: b.left + Math.min(12, b.width / 2), y: b.top + b.height / 2, w: innerWidth } : null; }
    return null;
  }, key);
  must(at, 'the words are not drawn in the preview');
  const fb = await (await p.$('.sta-pv__frame')).boundingBox(); const scale = fb.width / at.w;
  await p.mouse.click(fb.x + at.x * scale, fb.y + at.y * scale);
}
const pageText = (f) => f.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
/** Does the page hold these words? White space is ignored, so words the page split into spans for motion still match. */
const hasWords = (f, words) => f.evaluate((w) => document.body.textContent.replace(/\s+/g, '').includes(w.replace(/\s+/g, '')), words);
/** Every text node and every meaningful attribute of a page, with the section it sits in. */
const scanPage = (f) => f.evaluate(() => {
  const out = [];
  const skip = 'script,style,noscript,template,#st-edit,#opener,[data-content-skip]';
  const owner = (el) => { const s = el.closest('section[id],header[id],footer[id],nav[id],[role=dialog][id]'); return s ? s.id : 'page'; };
  const where = (el) => { const parts = []; for (let e = el; e && e !== document.body && parts.length < 3; e = e.parentElement) parts.unshift(e.localName + (e.classList[0] ? '.' + e.classList[0] : '')); return parts.join('>'); };
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const p = n.parentElement; if (!p || p.closest(skip) || p.closest('[data-unit]')) continue;
    const t = n.nodeValue.replace(/\s+/g, ' ').trim(); if (t) out.push({ in: owner(p), at: where(p), kind: 'text', v: t });
  }
  for (const el of document.body.querySelectorAll('[href],[datetime],[aria-label],[title],[alt],[data-roll],[data-num]')) {
    if (el.closest(skip)) continue;
    for (const name of ['href', 'datetime', 'aria-label', 'title', 'alt', 'data-roll', 'data-num']) if (el.hasAttribute(name)) out.push({ in: owner(el), at: where(el), kind: '@' + name, v: el.getAttribute(name) });
  }
  return out;
});
const waitPublic = (p) => p.waitForFunction(() => window.__ready === true || window.__error, null, { timeout: 90000 });

/** Wait until the draft is back at `base`; on failure name what is left over. */
async function backTo(p, base, what) {
  let left = [];
  await until(async () => { left = diffDraft(base, await draft(p)); return !left.length; }, what, 10000).catch(() => { throw new Error(`${what}: ${left.length} edits left, e.g. ${left.slice(0, 3).join(' | ')}`); });
}

// dates, spelled the way the page spells them (calendar days, no time zone involved)
function day(iso, add = 0) {
  const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + add);
  const f = (o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(d);
  const isoOut = d.toISOString().slice(0, 10);
  return { iso: isoOut, compact: isoOut.replace(/-/g, ''), d: String(d.getUTCDate()), dow: f({ weekday: 'long' }), dow3: f({ weekday: 'short' }), month: f({ month: 'long' }), mon3: f({ month: 'short' }), year: String(d.getUTCFullYear()) };
}

// ------------------------------------------------------------------ the run
(async () => {
  const originalContent = WRITE_TREE ? fs.readFileSync(TREE_CONTENT, 'utf8') : null;
  const restoreTree = () => { if (WRITE_TREE && originalContent !== null) { try { fs.writeFileSync(TREE_CONTENT, originalContent); } catch (e) { console.error('could not restore content.json:', e.message); } } };
  process.on('exit', restoreTree);
  process.on('SIGINT', () => process.exit(130));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-admin-test-'));
  const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
  const device = async (label, o = {}) => { const ctx = await browser.newContext({ viewport: { width: o.w || 1360, height: o.h || 860 }, isMobile: !!o.mobile, hasTouch: !!o.mobile, acceptDownloads: true }); if (o.init) await ctx.addInitScript(o.init); await wire(ctx, (o.repo ? 'own:' : '') + label, o.repo || repo); return ctx; };
  /** A device of its own, signed in: { ctx, p, frame() }. With `connect` it is also connected to GitHub (key shared or not). */
  const editorOn = async (label, o = {}) => {
    const ctx = await device(label, o); const p = await ctx.newPage(); await p.goto(adminUrl()); await signIn(p); await openWorkspace(p);
    if (o.connect) {
      await area(p, 'publish'); await p.click('.sta-status .sta-btn--primary');
      if (await p.locator('.sta-guide__form input[type=text]').count()) await p.fill('.sta-guide__form input[type=text]', REPO);
      await p.fill('.sta-guide__form input[type=password]', o.repo.token); await p.check('.sta-guide__form .sta-check__box', { force: true }); await p.click('.sta-guide__form button[type=submit]');
      await p.waitForSelector('.sta-status[data-state=connected]', { timeout: 60000 }); await until(() => o.repo.files.has('admin/vault.json'), 'the shared vault', 15000);
    }
    return { ctx, p };
  };
  const openPublish = async (p) => { await p.click('.sta-top__publish'); await p.waitForSelector('.sta-dialog__card'); };
  const dialogTitle = (p) => p.locator('.sta-dialog:not(.is-out) .sta-dialog__title').textContent();
  const titled = (p, re, ms = 60000) => p.waitForFunction((src) => { const t = document.querySelector('.sta-dialog:not(.is-out) .sta-dialog__title'); return t && new RegExp(src).test(t.textContent); }, re.source, { timeout: ms });
  const t0 = Date.now();
  console.log(`# admin test against ${BASE}${WRITE_TREE ? '  (publishing writes content.json in this folder)' : ''}${flag('webgl') ? '  (with the 3D world)' : ''}`);

  if (WRITE_TREE) {
    const served = await (await fetch(BASE + 'content.json', { cache: 'no-store' })).text().catch(() => null);
    if (served !== originalContent) { console.error(`--write-tree: ${BASE}content.json is not the file ${TREE_CONTENT}. Run without --write-tree against this address.`); process.exit(2); }
  }

  const A = await device('desk');
  const p = await A.newPage();
  let signedIn = false; let frame = null; let S = null;   // S: facts read from the schema once

  // ---------------------------------------------------------------- sign-in
  await p.goto(adminUrl());
  await check('sign-in: a wrong password is refused, with a message', async () => {
    await signIn(p, `${PASS}-not`);
    await p.waitForSelector('.sta-gate__error:not([hidden])', { timeout: 60000 });
    must(!(await p.$('.sta-app')), 'the workspace opened');
    return (await p.textContent('.sta-gate__error')).trim();
  });
  signedIn = await check('sign-in: user "admin" with the right password opens the workspace', async () => {
    await p.fill('input[name=password]', PASS); await p.click('.sta-gate__go');
    await openWorkspace(p);
  });
  if (!signedIn) { await browser.close(); console.log(`\n${failed} failed (could not sign in; nothing else was run)`); process.exit(1); }

  await check('preview: the page loads in edit mode and hands over its editing functions', async () => {
    frame = previewOf(p);
    must(frame, 'no frame with ?edit=1');
    const info = await frame.evaluate(() => ({ edit: window.__content.edit, fns: ['schema', 'set', 'setAttr', 'setHidden', 'setList', 'setLabel', 'load', 'get', 'focus', 'find', 'onSelect', 'onInlineEdit'].filter((n) => typeof window.__content[n] !== 'function'), reduced: document.documentElement.classList.contains('reduced'), opener: !!document.querySelector('#opener:not([hidden])') && !document.documentElement.classList.contains('opened') }));
    must(info.edit === true, 'window.__content.edit is not true');
    must(!info.fns.length, `missing: ${info.fns.join(', ')}`);
    must(info.reduced, 'the preview is not in reduced motion');
    must(/^Same as the live site$/.test(await p.textContent('.sta-pv__state')), `the preview says "${await p.textContent('.sta-pv__state')}"`);
    return frame.url().replace(BASE, '');
  });

  S = await inWs(p, (ws) => {
    const s = ws.schema; const texts = s.units.filter((u) => u.kind === 'text');
    const once = (u) => texts.filter((x) => x.section === u.section && x.def === u.def).length === 1;
    const plain = (sec, min) => texts.find((u) => u.section === sec && !u.item && !u.dynamic && u.def.length >= min && /^[\x20-\x7e]+$/.test(u.def) && !u.context.sr && !u.context.decor && once(u) && !(ws.deps.model.fieldOf && ws.deps.model.fieldOf({ api: ws.api, schema: ws.schema, content: ws.content }, u.key)));
    return {
      sections: s.sections.map((x) => x.id), units: s.units.length, texts: texts.length,
      a: plain('hero', 30) || plain('invitation', 30), b: plain('finale', 20) || plain('travel', 30), c: plain('travel', 40),
      faq: (s.lists.find((l) => l.id === 'faq' || l.section === 'faq') || {}).id || null,
      fields: Object.keys(ws.values).length,
      dates: Object.fromEntries(['sangeet', 'haldi', 'wedding', 'reception'].map((e) => [e, (ws.values[`events.${e}.date`] || {}).def || ''])),
      groom: (ws.values['couple.groom.name'] || {}).def || '', bride: (ws.values['couple.bride.name'] || {}).def || '',
    };
  });
  frame = previewOf(p);

  // ---------------------------------------------------------------- the editor is filled from the page
  if (wants('editor')) {
    await check('editor: every section of the page is listed', async () => {
      const listed = await p.$$eval('.sta-nav__item[data-area^="text:"]', (els) => els.map((e) => e.dataset.area.slice(5)));
      const missing = S.sections.filter((id) => !listed.includes(id));
      must(!missing.length, `not listed: ${missing.join(', ')}`);
      for (const id of ['hero', 'invitation', 'sangeet', 'haldi', 'wedding', 'reception', 'glance', 'travel', 'faq', 'finale']) must(listed.includes(id), `the page has no section "${id}"`);
      return `${listed.length} sections, ${S.units} editable pieces`;
    });
    await check('editor: every text, link, label and 3D lettering of every section has a field', async () => {
      const lost = []; let total = 0;
      for (const id of S.sections) {
        await area(p, 'text:' + id);
        await p.evaluate(() => document.querySelectorAll('.sta-ed__body details.sta-fold').forEach((d) => { if (d.reveal) d.reveal(); else d.open = true; }));
        const have = await p.$$eval('.sta-ed__body :is(textarea, input)', (els) => els.map((e) => e.value));
        const want = await inWs(p, (ws, sec) => ws.schema.units.filter((u) => u.section === sec).map((u) => ({ k: u.kind, v: String(ws.valueOf(u)) })), id);
        total += want.length;
        for (const w of want) if (!have.includes(w.v)) lost.push(`${id}: ${w.k} "${w.v.slice(0, 30)}"`);
      }
      must(!lost.length, `${lost.length} without a field, e.g. ${lost.slice(0, 4).join(' | ')}`);
      return `${total} fields across ${S.sections.length} sections`;
    });
    await check('editor: the structured model finds every place it writes (model.check is empty)', async () => {
      const problems = await inWs(p, (ws) => ws.modelProblems().map((x) => `${x.field}: ${x.message}`));
      must(!problems.length, `${problems.length} problems, e.g. ${problems.slice(0, 3).join(' | ')}`);
      must(S.fields >= 79, `only ${S.fields} structured fields`);
      const off = [];
      for (const a of ['couple', 'dates', 'event:sangeet', 'event:haldi', 'event:wedding', 'event:reception', 'rituals', 'settings']) { await area(p, a); const n = await p.locator('.sta-field--off').count(); if (n) off.push(`${a}: ${n}`); }
      must(!off.length, `fields not connected to the page: ${off.join(', ')}`);
      return `${S.fields} structured fields connected`;
    });
  }

  // ---------------------------------------------------------------- finding one's way, and one count for everything
  if (wants('guide')) {
    await check('preview: opening an event, the questions or a section moves the preview there, with nothing selected', async () => {
      const seen = [];
      for (const [a, sec] of [['event:wedding', 'wedding'], ['questions', 'faq'], ['dates', 'glance'], ['text:travel', 'travel'], ['couple', 'hero']]) {
        await area(p, a);
        const at = () => frame.evaluate((id) => { const r = document.getElementById(id).getBoundingClientRect(); return { top: Math.round(r.top), box: getComputedStyle(document.querySelector('#st-edit .st-sel')).display }; }, sec);
        await until(async () => Math.abs((await at()).top) < 4, `the preview to show #${sec}`, 6000);
        must((await at()).box === 'none', `an outline is left over in ${sec}`); seen.push(sec);
      }
      return seen.join(', ');
    });
    await check('counting: one venue is one change on the chip, the button, the badge and in the summary, in plain words', async () => {
      await area(p, 'event:wedding'); await field(p, 'events.wedding.venue').fill('Hotel One');
      await until(async () => (await saveState(p)) === 'draft', 'the change to be counted', 8000);
      const got = await p.evaluate(() => ({ chip: document.querySelector('.sta-save__long').textContent, btn: document.querySelector('.sta-top__publish .sta-btn__count').textContent, badges: [...document.querySelectorAll('.sta-nav__item[data-area]')].filter((b) => !b.querySelector('.sta-nav__badge').hidden).map((b) => b.dataset.area + '=' + b.querySelector('.sta-nav__badge').textContent).join(' ') }));
      must(got.chip === '1 unpublished change' && got.btn === '1' && got.badges === 'event:wedding=1', JSON.stringify(got));
      await area(p, 'publish');
      const sum = (await p.innerText('.sta-sum')).replace(/\s+/g, ' ');
      must(/The wedding Venue Not announced yet Hotel One/.test(sum) && /Also updated: .*At a glance.*calendar/.test(sum) && !/https?:/.test(sum), `summary: "${sum}"`);
      await area(p, 'event:wedding'); await field(p, 'events.wedding.venue').fill('');
      await until(async () => (await saveState(p)) === 'live', 'the field to empty', 8000);
      return sum;
    });
    await check('links: one without https:// is completed, one that cannot be used is refused and not stored', async () => {
      await area(p, 'text:sangeet');
      await p.evaluate(() => document.querySelectorAll('.sta-ed__body details.sta-fold').forEach((d) => { if (d.reveal) d.reveal(); }));
      const box = p.locator('.sta-ed__body .sta-field--url').first(); const f = box.locator('input'); const def = await f.inputValue();
      await f.fill('maps.app.goo.gl/abc'); await sleep(200);
      must(JSON.stringify((await draft(p)).attr).includes('"https://maps.app.goo.gl/abc"'), 'https:// was not added');
      await f.blur(); must((await f.inputValue()) === 'https://maps.app.goo.gl/abc', `the field shows ${await f.inputValue()}`);
      for (const bad of ['javascript:alert(1)', 'my map']) { await f.fill(bad); await sleep(200); must(!Object.keys((await draft(p)).attr).length, `"${bad}" was stored`); must(await box.evaluate((e) => e.classList.contains('is-invalid')), `"${bad}" is not explained`); }
      await f.fill(def); await sleep(200);
      must((await saveState(p)) === 'live' && !(await box.evaluate((e) => e.classList.contains('is-invalid'))), 'the original link is not accepted again');
    });
  }

  // ---------------------------------------------------------------- live editing
  const WORDS = 'Typed by the admin test.';
  if (wants('edit')) {
    must(S.a && S.b, 'the page has no plain paragraph to test with');
    await area(p, 'text:' + S.a.section);
    await check('edit: typing in a field changes the preview on every keystroke', async () => {
      const f = textField(p, S.a.key);
      await f.click(); await f.fill('');
      const seen = [];
      for (const part of ['Typed by', ' the admin', ' test.']) { await p.keyboard.type(part); await until(async () => (await shownText(frame, S.a.key)) === (await f.inputValue()), 'the preview to follow the field', 8000); seen.push(await shownText(frame, S.a.key)); }
      must(seen[2] === WORDS, `the preview says "${seen[2]}"`);
      must((await saveState(p)) === 'draft', 'the save chip does not say there are unpublished changes');
    });
    await check('edit: a field in focus is outlined in the preview (editor to preview)', async () => {
      await textField(p, S.a.key).focus();
      const box = await until(() => frame.evaluate(() => { const b = document.querySelector('#st-edit .st-sel'); return b && b.style.display === 'block' ? b.textContent : ''; }), 'the selection outline in the preview', 8000);
      return `outline labelled "${box}"`;
    });
    await check('edit: clicking words in the preview opens their field (preview to editor)', async () => {
      await area(p, 'couple');
      await clickWords(p, frame, S.b.key);
      await until(async () => (await p.evaluate(() => { const a = document.activeElement; return a && a.closest('[data-key]') ? a.closest('[data-key]').dataset.key : ''; })) === S.b.key, 'the field of the clicked words to take focus', 10000);
      must((await p.evaluate(() => document.activeElement.value)) === S.b.def, 'the focused field holds other words');
      return `opened "${await p.textContent('.sta-band__title')}"`;
    });
    await check('edit: clicking a name in the preview opens the structured field for it', async () => {
      const k = await inWs(p, (ws) => { const c = { api: ws.api, schema: ws.schema, content: ws.content }; return (ws.deps.model.targets(c, 'couple.groom.name') || [])[0]; });
      must(k, 'the model has no place for the groom\'s name');
      await clickWords(p, frame, k);
      await until(() => p.evaluate(() => { const a = document.activeElement; const h = a && a.closest('[data-field]'); return h && h.dataset.field === 'couple.groom.name'; }), 'the groom\'s name field to take focus', 10000);
    });
    await check('edit: words typed in the preview itself arrive in the editor (inline edit)', async () => {
      await area(p, 'text:' + S.b.section);
      await frame.evaluate((k) => window.__content.editInline(k), S.b.key);
      const box = frame.locator('.st-inline'); await box.waitFor({ timeout: 8000 });
      await box.press('Control+a'); await box.type('Written on the page itself'); await box.press('Enter');
      await until(async () => (await textField(p, S.b.key).inputValue()) === 'Written on the page itself', 'the editor field to show the typed words', 8000);
      must((await draft(p)).text[S.b.key] === 'Written on the page itself', 'the draft does not hold the typed words');
      must(!(await frame.locator('.st-inline').count()), 'the page is still in typing mode');
    });
    await check('edit: undo and redo (Ctrl+Z, Ctrl+Shift+Z) reach the field and the preview', async () => {
      await p.locator('.sta-band__title').first().click();
      await p.keyboard.press('Control+z');
      await until(async () => (await shownText(frame, S.b.key)) === S.b.def, 'undo to restore the original words in the preview', 8000);
      must((await textField(p, S.b.key).inputValue()) === S.b.def, 'the field kept the edited words after undo');
      await p.keyboard.press('Control+Shift+z');
      await until(async () => (await shownText(frame, S.b.key)) === 'Written on the page itself', 'redo to bring the words back', 8000);
    });
    await check('edit: "Reset" on a field puts the original back; "Reset this section" clears the section', async () => {
      await p.locator(`.sta-ed__body [data-key="${S.b.key}"] .sta-reset`).click();
      await until(async () => (await shownText(frame, S.b.key)) === S.b.def, 'the original words in the preview', 8000);
      await textField(p, S.b.key).fill('One more change'); await sleep(250);
      await p.click('.sta-sectools .sta-btn--quiet'); await p.waitForSelector('.sta-dialog__card'); await p.click('.sta-dialog__foot .sta-btn--danger');
      await until(async () => !(await draft(p)).text[S.b.key], 'the section to be reset', 8000);
      must((await shownText(frame, S.b.key)) === S.b.def, 'the preview kept the edited words');
      must((await draft(p)).text[S.a.key] === WORDS, 'the reset reached another section');
    });
  }

  // ---------------------------------------------------------------- structured fields
  if (wants('model')) {
    const old = day(S.dates.sangeet); const neu = day(S.dates.sangeet, -1); const wed = day(S.dates.wedding); const last = day(S.dates.reception);
    let before = null; let edits0 = 0; let base0 = null;
    await check(`dates: moving the Sangeet from ${old.dow} ${old.d} to ${neu.dow} ${neu.d} ${neu.month} leaves no trace of the old date`, async () => {
      await area(p, 'event:sangeet');
      base0 = await draft(p); edits0 = editCount(base0);
      before = await scanPage(frame);
      await field(p, 'events.sangeet.date').fill(neu.iso);
      await until(async () => /datetime/.test(JSON.stringify((await draft(p)).attr)), 'the draft to take the new date', 8000);
      await sleep(400);
      const after = await scanPage(frame);
      // a place still "belongs to the old date" when it shows the old ISO date, its compact form, its weekday, or its
      // day number where a date is being told (alone, beside a month or weekday, or in a date attribute)
      const month = new RegExp(`\\b(${old.month}|${old.mon3})\\b`, 'i');
      const dayNum = new RegExp(`(?<![\\d])${old.d}(?![\\d])`);
      const weekday = new RegExp(`\\b(${old.dow}|${old.dow3}|${old.dow3.toUpperCase()})\\b`);
      const holds = (x) => {
        let v = x.v;
        if (x.kind === '@href') v = v.replace(`dates=${neu.compact}/${old.compact}`, 'dates=NEW/END');   // an all-day entry ends on the morning after: that is the new date's end, not the old date
        if (v.includes(old.iso) || v.includes(old.compact) || weekday.test(v)) return true;
        if (!dayNum.test(v)) return false;
        if (x.kind === 'text') return v === old.d || month.test(v) || / to \d/.test(v);
        return /^@(datetime|data-roll|data-num|aria-label)$/.test(x.kind) || (x.kind === '@href' && /calendar/.test(v) && new RegExp(`%20${old.d}(th|st|nd|rd)?%20|the%20${old.d}`).test(v));
      };
      const was = before.filter(holds); const still = after.filter(holds);
      must(was.length >= 30, `only ${was.length} places showed the old date before the change: the scan is not seeing the page`);
      must(!still.length, `${still.length} places still show it, e.g. ${still.slice(0, 4).map((x) => `${x.in} ${x.kind} "${x.v.slice(0, 50)}"`).join(' | ')}`);
      return `${was.length} places showed ${old.dow3} ${old.d}; none does now`;
    });
    await check('dates: … the date pill, the giant numeral, the top bar, the menu and the island map', async () => {
      const got = await frame.evaluate(() => {
        const t = (sel) => { const e = document.querySelector(sel); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; };
        const a = (sel, n) => { const e = document.querySelector(sel); return e ? e.getAttribute(n) : null; };
        const own = (sel) => { const e = document.querySelector(sel); return e ? Array.from(e.childNodes).filter((n) => n.nodeType === 3).map((n) => n.nodeValue.trim()).filter(Boolean).join(' ') : null; };
        return {
          pill: t('#sangeet time.event__date'), pillIso: a('#sangeet time.event__date', 'datetime'), roll: a('#sangeet time.event__date .event__roll', 'data-roll'), toy: t('#sangeet .event__toy b'),
          nav: (own('#nav .nav__day') || '') + (t('#nav .nav__strip b') || ''), menu: t('#menu .menu__link[href="#sangeet"] time.menu__date'), menuIso: a('#menu .menu__link[href="#sangeet"] time.menu__date', 'datetime'),
          rail: t('#rail [data-stop="sangeet"] .rail__tip'),
        };
      });
      const pad = neu.d.padStart(2, '0');
      must(new RegExp(`${neu.dow3}\\s*${neu.d}\\s*${neu.mon3} ${neu.year}`).test(got.pill || ''), `date pill: "${got.pill}"`);
      must(got.pillIso === neu.iso && got.roll === neu.d, `date pill attributes: ${got.pillIso}, ${got.roll}`);
      must(got.toy === neu.d, `giant numeral on the page: "${got.toy}"`);
      must(got.nav === pad, `top bar date: "${got.nav}"`);
      must(new RegExp(`${neu.dow3}\\s*${neu.d} ${neu.mon3}`).test(got.menu || '') && got.menuIso === neu.iso, `menu: "${got.menu}" ${got.menuIso}`);
      must((got.rail || '').includes(`${neu.dow3} ${neu.d} ${neu.mon3}`), `island map: "${got.rail}"`);
      return `${got.pill} | top bar ${got.nav} | menu ${got.menu}`;
    });
    await check('dates: … the four-day picker, the at-a-glance card and the date range lines', async () => {
      const got = await frame.evaluate(() => {
        const t = (sel) => { const e = document.querySelector(sel); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; };
        const a = (sel, n) => { const e = document.querySelector(sel); return e ? e.getAttribute(n) : null; };
        return { num: t('#invitation .day--sangeet .day__num'), dow: t('#invitation .day--sangeet .day__dow'), card: t('#glance .gday--sangeet'), cardIso: a('#glance .gday--sangeet .gday__date time', 'datetime'), cardNum: a('#glance .gday--sangeet .gday__num', 'data-num'), tile: t('#glance .gsave__tiles i:nth-child(1)'), range: t('#glance .glance__when'), menuRange: t('#menu .menu__tick:nth-of-type(2)') || t('#menu .menu__ticker') };
      });
      must(got.num === neu.d && got.dow === neu.dow, `picker: ${got.num} ${got.dow}`);
      must((got.card || '').includes(neu.dow) && got.cardIso === neu.iso && got.cardNum === neu.d, `at-a-glance card: ${got.cardIso} ${got.cardNum}`);
      must(got.tile === neu.d, `save-all tile: ${got.tile}`);
      const range = `${neu.d} to ${last.d} ${last.month} ${last.year}`;
      must(got.range === range, `range in the heading: "${got.range}"`);
      must((got.menuRange || '').includes(range), `range in the menu: "${got.menuRange}"`);
      return range;
    });
    await check('dates: … both "Add to calendar" links and "Save all four days"', async () => {
      const got = await frame.evaluate(() => ({ ev: document.querySelector('#sangeet .event__cal').getAttribute('href'), card: document.querySelector('#glance .gday--sangeet .gday__cal').getAttribute('href'), all: document.querySelector('#glance .glance__all').getAttribute('href') }));
      const one = `dates=${neu.compact}/${old.compact}`;
      must(got.ev.includes(one) && got.card.includes(one), `event links: ${/dates=[^&]*/.exec(got.ev)}, ${/dates=[^&]*/.exec(got.card)}`);
      must(got.all.includes(`dates=${neu.compact}/${day(last.iso, 1).compact}`), `save all: ${/dates=[^&]*/.exec(got.all)}`);
      must(/^https:\/\/calendar\.google\.com\/calendar\/render\?action=TEMPLATE&/.test(got.ev), 'the link is no longer a Google Calendar link');
      return one;
    });
    await check('dates: … and the 3D numeral and ground lettering (world.labels)', async () => {
      const labels = (await draft(p)).world.labels;
      const ground = `${old.dow3.toUpperCase()} ${old.d} ${old.mon3.toUpperCase()}`; const groundNew = `${neu.dow3.toUpperCase()} ${neu.d} ${neu.mon3.toUpperCase()}`;
      must(labels[old.d] === neu.d, `labels["${old.d}"] is ${labels[old.d]}`);
      must(labels[ground] === groundNew, `labels["${ground}"] is ${labels[ground]}`);
      const inFrame = await frame.evaluate(([a, b]) => [window.__content.label(a, true), window.__content.label(b)], [old.d, ground]);
      must(inFrame[0] === neu.d && inFrame[1] === groundNew, `the page would draw ${inFrame.join(' / ')}`);
      for (const k of Object.keys(labels)) must(k === old.d || k === ground, `an unrelated label changed: ${k}`);
      return JSON.stringify(labels);
    });
    await check('dates: changing it back leaves no edit behind and the page exactly as it was', async () => {
      await field(p, 'events.sangeet.date').fill(old.iso);
      await backTo(p, base0, 'the draft to return to where it was');
      if (flag('webgl')) await sleep(1500);   // lettering in a running 3D world makes the preview reload
      else await sleep(300);
      await ready(p); frame = previewOf(p);
      const again = await scanPage(frame);
      const a = JSON.stringify(before); const b = JSON.stringify(again);
      if (a !== b) { const i = before.findIndex((x, n) => JSON.stringify(x) !== JSON.stringify(again[n])); throw new Error(`the page differs at ${JSON.stringify(before[i])} vs ${JSON.stringify(again[i])}`); }
    });
    await check('venue and times: the "Where and when" card, the at-a-glance line and the calendar entry follow', async () => {
      await field(p, 'events.sangeet.venue').fill('Test Convention Hall');
      await field(p, 'events.sangeet.start').fill('18:30'); await field(p, 'events.sangeet.end').fill('22:00');
      await until(async () => /Test Convention Hall/.test(await frame.evaluate(() => document.querySelector('#sangeet .event__card--where').textContent)), 'the venue on the card', 8000);
      const got = await frame.evaluate(() => ({ where: document.querySelector('#sangeet .event__card--where').textContent.replace(/\s+/g, ' ').trim(), line: document.querySelector('#glance .gday--sangeet .gday__line').textContent.replace(/\s+/g, ' ').trim(), href: decodeURIComponent(document.querySelector('#sangeet .event__cal').getAttribute('href')) }));
      must(/6:30 pm to 10 pm at Test Convention Hall/.test(got.where), `card: "${got.where}"`);
      must(/Test Convention Hall/.test(got.line), `at-a-glance line: "${got.line}"`);
      must(got.href.includes(`dates=${old.compact}T183000/${old.compact}T220000`) && got.href.includes('ctz=Asia/Kolkata'), `calendar times: ${/dates=[^&]*(&ctz=[^&]*)?/.exec(got.href)[0]}`);
      must(/location=Test Convention Hall/.test(got.href), 'calendar location');
      await field(p, 'events.sangeet.map').fill('not a link'); await sleep(200);
      must(await p.locator('[data-field="events.sangeet.map"].is-invalid').count() === 1, 'an unusable map link is not explained');
      for (const f of ['map', 'venue', 'start', 'end']) await field(p, `events.sangeet.${f}`).fill('');
      await backTo(p, base0, 'the venue and time fields to empty');
      return got.where;
    });
    await check('names: renaming the groom changes every place, the monograms and the 3D initial', async () => {
      await area(p, 'couple');
      return withRestore(async () => {
        await field(p, 'couple.groom.name').fill('Ravindra');
        await until(async () => (await pageText(frame)).includes('Ravindra'), 'the new name in the preview', 8000);
        const name = new RegExp(`\\b${S.groom}\\b`);
        const leftovers = async () => (await scanPage(frame)).filter((x) => name.test(decodeURIComponent(x.v.replace(/%(?![0-9a-f]{2})/gi, '%25'))));
        let left = [];
        await until(async () => { left = await leftovers(); return !left.length; }, 'every place to follow', 8000).catch(() => {});
        must(!left.length, `${left.length} places still say ${S.groom}, e.g. ${left.slice(0, 3).map((x) => `${x.in} ${x.kind} "${x.v.slice(0, 50)}"`).join(' | ')}`);
        const d = await draft(p);
        must(d.world.labels[S.groom[0].toUpperCase()] === 'R', `3D initial: ${JSON.stringify(d.world.labels)}`);
        must(await frame.evaluate(() => document.title.includes('Ravindra')), 'the page title kept the old name');
        return `title "${await frame.evaluate(() => document.title)}", 3D ${JSON.stringify(d.world.labels)}`;
      }, async () => {
        await field(p, 'couple.groom.name').fill(S.groom);
        await backTo(p, base0, 'the name to return');
      });
    });
    await check('show or hide an event: the section and every door to it', async () => {
      await area(p, 'event:reception');
      const sw = p.locator('[data-field="events.reception.visible"] .sta-switch');
      await sw.click();
      must((await sw.getAttribute('aria-checked')) === 'false', 'the switch did not move');
      await withRestore(async () => {
        await until(() => frame.evaluate(() => document.querySelector('#reception').hidden), 'the section to hide', 8000);
        const got = await frame.evaluate(() => ({ menu: document.querySelector('#menu .menu__link[href="#reception"]').closest('li').hidden, day: document.querySelector('#invitation .day--reception').hidden, card: document.querySelector('#glance .gday--reception').hidden, range: document.querySelector('#glance .glance__when').textContent.trim() }));
        must(got.menu && got.day && got.card, `still shown: ${Object.keys(got).filter((k) => got[k] === false).join(', ')}`);
        must(got.range === `${old.d} to ${wed.d} ${wed.month} ${wed.year}`, `range with the reception hidden: "${got.range}"`);
        must(!(await inWs(p, (ws) => ws.orphans().length)), 'the hidden blocks are reported as left-over edits');
      }, async () => {
        if ((await sw.getAttribute('aria-checked')) === 'false') await sw.click();
        await backTo(p, base0, 'the event to show again');
      });
      must(!(await frame.evaluate(() => document.querySelector('#reception').hidden)), 'the section stayed hidden');
    });
    await check('settings: page title, description, share message and countdown', async () => {
      await area(p, 'settings');
      await field(p, 'settings.title').fill('A test title'); await field(p, 'settings.share').fill('Come and celebrate with us');
      await until(() => frame.evaluate(() => document.title === 'A test title'), 'the title in the preview', 8000);
      let wa = '';
      await until(async () => { wa = await frame.evaluate(() => decodeURIComponent(document.querySelector('#share-whatsapp').getAttribute('href'))); return /text=Come and celebrate with us/.test(wa); }, 'the share link to take the new message', 8000).catch(() => {});
      must(/text=Come and celebrate with us/.test(wa), `share link: ${wa.slice(0, 90)}`);
      const cd = `${day(S.dates.wedding, -1).iso}T09:30`;
      await field(p, 'settings.countdown').fill(cd);
      await until(async () => !!(await draft(p)).settings.countdown, 'the countdown in the draft', 8000);
      // the page reads the countdown once, so the preview is reloaded for it
      const refreshed = () => p.waitForFunction(() => document.querySelector('.sta-pv').classList.contains('is-refreshing'), null, { timeout: 20000 }).then(() => ready(p));
      await refreshed(); frame = previewOf(p);
      const inFrame = await frame.evaluate(() => ({ set: window.__content.data.settings.countdown, note: document.querySelector('#countdown .countdown__how').textContent.trim() }));
      must(inFrame.set && Date.parse(inFrame.set) === Date.parse(`${cd}:00+05:30`), `the preview counts to ${inFrame.set}`);
      must(/9:30 am/.test(inFrame.note), `the note under the countdown: "${inFrame.note}"`);
      for (const f of ['title', 'share']) { await field(p, `settings.${f}`).fill(''); await sleep(150); }
      await field(p, 'settings.countdown').fill('');
      await backTo(p, base0, 'the settings to return');
      await refreshed(); frame = previewOf(p);
      return inFrame.note;
    });
  }

  // ---------------------------------------------------------------- questions: add, remove, reorder
  if (wants('model')) {
    await check('edits made while the preview refreshes itself are kept, and typing keeps its place', async () => {
      const base = await draft(p);
      await area(p, 'settings');
      // the countdown makes the preview reload; at that moment hide an event and type a venue
      await p.evaluate(() => {
        const pv = document.querySelector('.sta-pv'); window.__hit = false;
        const o = new MutationObserver(() => {
          if (window.__hit || !pv.classList.contains('is-refreshing')) return;
          window.__hit = true; o.disconnect();
          document.querySelector('.sta-nav__item[data-area="event:reception"]').click();
          document.querySelector('[data-field="events.reception.visible"] .sta-switch').click();
          const v = document.querySelector('[data-field="events.reception.venue"] :is(input, textarea)');
          v.focus(); v.value = 'Grand Hall'; v.setSelectionRange(5, 5); v.dispatchEvent(new Event('input', { bubbles: true }));
        });
        o.observe(pv, { attributes: true });
      });
      await field(p, 'settings.countdown').fill(`${day(S.dates.wedding, -1).iso}T09:30`);
      return withRestore(async () => {
        await p.waitForFunction(() => window.__hit, null, { timeout: 20000 }); await ready(p); frame = previewOf(p);
        await until(async () => { const d = await draft(p); return Object.keys(d.hide).length > 0 && d.settings['m.events.reception.venue'] === 'Grand Hall'; }, 'both edits in the draft', 8000);
        const got = await p.evaluate(() => { const a = document.activeElement; return { sw: document.querySelector('[data-field="events.reception.visible"] .sta-switch').getAttribute('aria-checked'), at: a.closest('[data-field]') && a.closest('[data-field]').dataset.field, tag: a.localName, caret: a.selectionStart }; });
        must(got.sw === 'false', 'the switch and the draft disagree');
        must(got.at === 'events.reception.venue' && /input|textarea/.test(got.tag) && got.caret === 5, `focus went to ${got.tag} of ${got.at}, caret ${got.caret}`);
      }, async () => {
        const sw = p.locator('[data-field="events.reception.visible"] .sta-switch');
        await area(p, 'event:reception'); if ((await sw.getAttribute('aria-checked')) === 'false') await sw.click();
        await field(p, 'events.reception.venue').fill('');
        await area(p, 'settings'); await field(p, 'settings.countdown').fill('');
        await backTo(p, base, 'the edits to be undone');
        await sleep(1000); await ready(p); frame = previewOf(p);
      });
    });
  }
  if (wants('lists')) {
    const titles = () => frame.evaluate(() => Array.from(document.querySelectorAll('#faq details > summary')).map((s) => s.textContent.replace(/\s+/g, ' ').trim()));
    let n0 = 0;
    await check('questions: add one, write it, and see it numbered on the page', async () => {
      await area(p, 'questions');
      n0 = await p.locator('.sta-q').count();
      must(n0 >= 2, `only ${n0} questions found`);
      await p.click('.sta-btn--add');
      await until(async () => (await p.locator('.sta-q').count()) === n0 + 1, 'the new question in the editor', 8000);
      await sleep(300);
      must((await p.evaluate(() => document.activeElement.value + '|' + document.activeElement.placeholder)) === '|Type the question', 'the new question does not start empty');
      await p.keyboard.type('Is there parking at the venue?');
      await until(async () => (await titles()).some((t) => t.includes('Is there parking at the venue?')), 'the new question in the preview', 8000);
      const t = await titles();
      must(t.length === n0 + 1, `${t.length} questions on the page`);
      must(t[t.length - 1].startsWith(String(n0 + 1).padStart(2, '0')) || /parking/.test(t[t.length - 1]), `last on the page: "${t[t.length - 1]}"`);
      return `${n0} → ${n0 + 1}`;
    });
    await check('questions: move one up, with the page following the new order', async () => {
      const b4 = await titles();
      await p.locator('.sta-q').nth(1).locator('[data-act=up]').click();
      await until(async () => { const t = await titles(); return t[0].replace(/^\d+\s*/, '') === b4[1].replace(/^\d+\s*/, '') && t[1].replace(/^\d+\s*/, '') === b4[0].replace(/^\d+\s*/, ''); }, 'the first two questions to swap on the page', 8000);
      const t = await titles();
      must(/^01/.test(t[0]) || !/^\d/.test(t[0]), `numbers did not follow: "${t[0].slice(0, 20)}"`);
    });
    await check('questions: remove one, and bring it back with Undo', async () => {
      await p.locator('.sta-q').nth(2).locator('[data-act=remove]').click();
      await until(async () => (await titles()).length === n0, 'one question fewer on the page', 8000);
      await p.click('.sta-toast__act');
      await until(async () => (await titles()).length === n0 + 1, 'the question to come back', 8000);
      await p.locator('.sta-q').nth(2).locator('[data-act=remove]').click();
      await until(async () => (await p.locator('.sta-q').count()) === n0, 'the editor to show one fewer', 8000);
    });
  }

  // ---------------------------------------------------------------- the draft is kept; the public page is untouched
  let shownEdit = wants('edit') ? WORDS : null;
  if (!shownEdit) {
    await area(p, 'text:' + S.a.section); await textField(p, S.a.key).fill(WORDS); shownEdit = WORDS;
    await until(async () => (await shownText(frame, S.a.key)) === WORDS, 'the preview to follow', 8000);
  }
  if (wants('draft')) {
    await check('draft: a reload keeps the session and the draft, and the preview shows it', async () => {
      const b4 = await draft(p);
      await sleep(600);
      await p.reload();
      await p.waitForSelector('.sta-app, .sta-gate__card', { timeout: 90000 });
      must(await p.$('.sta-app'), 'the editor asked to sign in again ("Stay signed in" was ticked)');
      await ready(p); frame = previewOf(p);
      const now = await draft(p);
      must(JSON.stringify(now.text) === JSON.stringify(b4.text) && JSON.stringify(now.lists) === JSON.stringify(b4.lists), 'the draft changed over the reload');
      must((await shownText(frame, S.a.key)) === WORDS, 'the preview does not show the draft');
      must((await saveState(p)) === 'draft', 'the save chip says there is nothing to publish');
      const stored = await p.evaluate((pw) => Object.keys(localStorage).concat(Object.keys(sessionStorage)).some((k) => (localStorage.getItem(k) || sessionStorage.getItem(k) || '').includes(pw)), PASS);
      must(!stored, 'the password is in the browser\'s storage');
    });
    await check('public page: still the original words before anything is published, and no work done', async () => {
      const V = await device('visitor-0'); const v = await V.newPage();
      await v.goto(publicUrl()); await waitPublic(v);
      const info = await v.evaluate(() => ({ cost: window.__content.cost, cache: localStorage.getItem('st-content'), edit: window.__content.edit, observers: !!window.__content.deferred }));
      const has = [await hasWords(v, S.a.def), await hasWords(v, WORDS)];
      await V.close();
      must(has[0] && !has[1], `original words on the page: ${has[0]}, draft words on the page: ${has[1]}`);
      must(info.edit === false, 'the public page is in edit mode');
      must(info.cost === null && info.cache === null, `the runtime did work with nothing to apply: ${JSON.stringify(info)}`);
      return 'no DOM walk, nothing cached';
    });
  }

  // ---------------------------------------------------------------- backup: export and import
  if (wants('backup')) {
    const file = path.join(tmp, 'backup.json');
    let saved = null;
    await check('backup: "Download a backup" gives a file with the whole draft', async () => {
      await area(p, 'publish');
      const [dl] = await Promise.all([p.waitForEvent('download'), p.click('.sta-cardrow .sta-btn--ghost:has-text("Download a backup")')]);
      await dl.saveAs(file);
      saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      must(saved.text[S.a.key] === WORDS, 'the file does not hold the edited words');
      must(/\.json$/.test(dl.suggestedFilename()), dl.suggestedFilename());
      return dl.suggestedFilename();
    });
    await check('backup: discard the draft, then "Restore from a file" brings every edit back', async () => {
      await p.click('.sta-cardrow .sta-btn--quiet:has-text("Discard these changes")'); await p.waitForSelector('.sta-dialog__card'); await p.click('.sta-dialog__foot .sta-btn--danger');
      await until(async () => (await saveState(p)) === 'live', 'the draft to be discarded', 8000);
      must((await shownText(frame, S.a.key)) === S.a.def, 'the preview kept the discarded words');
      await p.setInputFiles('.sta-ed__body input[type=file]', file);
      await p.waitForSelector('.sta-dialog__card'); await p.click('.sta-dialog__foot .sta-btn--primary');
      await until(async () => (await draft(p)).text[S.a.key] === WORDS, 'the backup to become the draft', 8000);
      const now = await draft(p);
      must(JSON.stringify(now.text) === JSON.stringify(saved.text) && JSON.stringify(now.lists) === JSON.stringify(saved.lists), 'the restored draft differs from the backup');
      await until(async () => (await shownText(frame, S.a.key)) === WORDS, 'the preview to show the restored words', 8000);
    });
    await check('backup: a file that is not a backup, and one that tries to run code, are refused', async () => {
      const bad = path.join(tmp, 'bad.json'); const evil = path.join(tmp, 'evil.json');
      fs.writeFileSync(bad, 'this is not json');
      fs.writeFileSync(evil, JSON.stringify({ v: 1, text: {}, attr: { 'hero/e:a:abc': { href: 'javascript:alert(1)', onclick: 'alert(2)' } } }));
      const b4 = JSON.stringify(await draft(p));
      const quiet = async () => { await p.evaluate(() => document.querySelectorAll('.sta-toast__x').forEach((x) => x.click())); await until(() => p.evaluate(() => !document.querySelector('.sta-dialog, .sta-toast')), 'the last dialog and message to close', 5000); };
      for (const f of [bad, evil]) {
        await quiet();
        await p.setInputFiles('.sta-ed__body input[type=file]', f);
        await until(async () => /sta-toast--error/.test(await p.innerHTML('.sta-toasts')), 'a message that the file was refused', 8000);
        must(!(await p.$('.sta-dialog')), 'the file was offered for import');
      }
      await quiet();
      must(JSON.stringify(await draft(p)) === b4, 'the draft changed');
    });
  }

  // ---------------------------------------------------------------- publishing, against the pretend GitHub
  let published = null;
  if (wants('publish')) {
    await check('publish: without a connection the Publish button leads to the three-step guide', async () => {
      await p.click('.sta-top__publish'); await p.waitForSelector('.sta-dialog__card');
      must(/Connect GitHub/.test(await p.textContent('.sta-dialog__title')), await p.textContent('.sta-dialog__title'));
      await p.click('.sta-dialog__foot .sta-btn--primary');
      await p.waitForSelector('.sta-guide:not([hidden])');
      must(await p.locator('.sta-guide__step').count() === 3, 'the guide does not have three steps');
      const href = await p.getAttribute('.sta-guide a[target=_blank]', 'href');
      must(/^https:\/\/github\.com\/settings\/personal-access-tokens\/new/.test(href), `link: ${href}`);
      must(/Contents/.test(await p.textContent('.sta-guide')) && /Read and write/.test(await p.textContent('.sta-guide')), 'the guide does not name the permission');
      must(/Whoever knows the password can edit this site/.test(await p.textContent('.sta-guide')) && /download the locked key and try passwords/.test(await p.textContent('.sta-guide')), 'the sharing note is missing');
      must(!(await p.isChecked('.sta-guide__form .sta-check__box')), 'sharing the key is switched on before anyone chose it');
    });
    await check('publish: something that is not a key is refused without asking GitHub', async () => {
      const n = repo.calls.length;
      if (await p.locator('.sta-guide__form input[type=text]').count()) await p.fill('.sta-guide__form input[type=text]', REPO);
      await p.fill('.sta-guide__form input[type=password]', 'my-own-password-pasted-by-mistake'); await p.click('.sta-guide__form button[type=submit]');
      await until(async () => (await p.getAttribute('.sta-guide__msg', 'data-tone')) === 'error', 'an explanation under the field', 8000);
      must(repo.calls.length === n, 'GitHub was asked');
      return (await p.textContent('.sta-guide__msg')).trim();
    });
    await check('publish: connecting with a key; the key is saved encrypted with the site (shared vault)', async () => {
      await p.fill('.sta-guide__form input[type=password]', TOKEN); await p.click('.sta-guide__form .sta-check'); await p.click('.sta-guide__form button[type=submit]');
      await p.waitForSelector('.sta-status[data-state=connected]', { timeout: 60000 });
      await until(() => repo.files.has('admin/vault.json'), 'admin/vault.json in the repository', 15000);
      const v = repoText('admin/vault.json'); const env = JSON.parse(v);
      must(!v.includes(TOKEN) && !v.includes(PASS), 'the vault file holds the key or the password in the clear');
      must(env.alg === 'AES-256-GCM' && env.iv && env.data, 'the vault file is not an encrypted envelope');
      const local = await p.evaluate(([t, pw]) => Object.keys(localStorage).filter((k) => (localStorage.getItem(k) || '').includes(t) || (localStorage.getItem(k) || '').includes(pw)), [TOKEN, PASS]);
      must(!local.length, `in the clear in localStorage: ${local.join(', ')}`);
      return (await p.textContent('.sta-status__copy')).replace(/\s+/g, ' ').trim();
    });
    if (wants('lists')) await check('publish: a question without an answer is held back until it is finished', async () => {
      await openPublish(p);
      must(/not finished/.test(await dialogTitle(p)) && /has no answer yet/.test(await p.innerText('.sta-dialog__body')), await p.innerText('.sta-dialog__card'));
      await p.click('.sta-dialog__foot .sta-btn--primary');
      await until(() => p.evaluate(() => document.activeElement.placeholder === 'Type the answer'), 'the empty answer to take focus', 8000);
      await p.keyboard.type('Yes, and it is free.');
      must(!/New question|Write the answer/.test(JSON.stringify(await draft(p))), 'starter words are in the draft');
    });
    await check('publish: the summary, the progress and "It is live"; content.json is committed', async () => {
      await p.click('.sta-top__publish'); await p.waitForSelector('.sta-dialog .sta-sum');
      const n = (await p.textContent('.sta-dialog__title')).trim();
      const seen = await p.evaluate(() => [...document.querySelectorAll('.sta-dialog__foot .sta-btn')].every((b) => { const r = b.getBoundingClientRect(); return r.bottom <= innerHeight && b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }));
      must(seen, 'the buttons of the confirmation are out of sight');
      must(!/https?:/.test(await p.innerText('.sta-dialog .sta-sum')), 'the summary shows an address');
      await p.click('.sta-dialog__foot .sta-btn--primary');
      await p.waitForFunction(() => /It is live|Published/.test(document.querySelector('.sta-dialog__title').textContent), null, { timeout: 120000 });
      must(/It is live/.test(await p.textContent('.sta-dialog__title')), `ended with "${await p.textContent('.sta-dialog__title')}"`);
      published = JSON.parse(repoText('content.json'));
      must(published.rev === 1 && published.text[S.a.key] === WORDS, `rev ${published.rev}`);
      await p.keyboard.press('Escape'); await sleep(300);
      must((await saveState(p)) === 'live', 'the save chip does not say Live');
      await area(p, 'publish');
      must(await p.locator('.sta-history__row').count() === 1, 'history does not show the published version');
      const said = /(\d+ changes?)/.exec(n)[1]; const row = await p.innerText('.sta-history__row');
      must(row.includes(said), `the dialog said "${said}", history says "${row.replace(/\s+/g, ' ')}"`);
      return `${n} → rev ${published.rev}, ${Object.keys(published.text).length} texts`;
    });
    await check('publish: the key travels only to api.github.com, only as the Authorization header', async () => {
      must(!leaks.length, leaks.join(' | '));
      must(repo.calls.some((c) => c.startsWith('PUT /repos/')), 'nothing was written');
      return `${repo.calls.length} calls to the pretend GitHub`;
    });

    await check('public page, first visit: the published words, list and nothing else', async () => {
      const V = await device('visitor-1'); const v = await V.newPage();
      await v.goto(publicUrl()); await waitPublic(v);
      must(await hasWords(v, WORDS), 'the published words are not on the page');
      if (wants('lists')) must(await hasWords(v, 'Is there parking at the venue?'), 'the added question is not on the page');
      const info = await v.evaluate(() => ({ rev: window.__content.rev, cache: JSON.parse(localStorage.getItem('st-content') || 'null'), admin: !!document.querySelector('.sta'), overflow: document.documentElement.scrollWidth - innerWidth }));
      must(info.rev === 1 && info.cache && info.cache.rev === 1, `rev ${info.rev}, cached ${info.cache && info.cache.rev}`);
      must(info.overflow <= 1, `the page is ${info.overflow}px wider than the screen`);
      // cached visit: the copy on the device is in place before the network answers
      let release; const gate = new Promise((r) => { release = r; });
      await v.route((url) => url.href.split(/[?#]/)[0] === BASE + 'content.json', async (route) => { await gate; return route.fallback(); });
      await v.goto(publicUrl('&again'), { waitUntil: 'domcontentloaded' });
      const early = await hasWords(v, WORDS);
      release();
      await waitPublic(v);
      must(early, 'before content.json arrived the page showed the original words');
      must(await hasWords(v, WORDS), 'the words changed after content.json arrived');
      await V.close();
      return 'first visit and cached visit';
    });

    await check('second device: signing in is enough to publish (the shared vault opens with the password)', async () => {
      const B = await device('phone-b'); const b = await B.newPage();
      await b.goto(adminUrl()); await signIn(b); await openWorkspace(b);
      const fb = previewOf(b);
      must((await shownText(fb, S.a.key)) === WORDS, 'the second device does not start from what is live');
      await area(b, 'publish');
      await b.waitForSelector('.sta-status[data-state=connected]', { timeout: 60000 });
      must(S.c, 'no second paragraph to edit');
      await area(b, 'text:' + S.c.section); await b.locator(`.sta-ed__body [data-key="${S.c.key}"] :is(input, textarea)`).first().fill('Changed on another phone.');
      await until(async () => (await shownText(fb, S.c.key)) === 'Changed on another phone.', 'the second device\'s preview', 8000);
      await b.click('.sta-top__publish'); await b.waitForSelector('.sta-dialog .sta-sum'); await b.click('.sta-dialog__foot .sta-btn--primary');
      await b.waitForFunction(() => /It is live|Published/.test(document.querySelector('.sta-dialog__title').textContent), null, { timeout: 120000 });
      const now = JSON.parse(repoText('content.json'));
      must(now.rev === 2 && now.text[S.c.key] === 'Changed on another phone.' && now.text[S.a.key] === WORDS, `rev ${now.rev}`);
      await B.close();
    });
    await check('conflict: publishing over someone else\'s newer version asks, then keeps both sets of edits', async () => {
      await area(p, 'text:' + S.a.section); await textField(p, S.a.key).fill('The first device writes again.'); await sleep(300);
      await p.click('.sta-top__publish'); await p.waitForSelector('.sta-dialog .sta-sum'); await p.click('.sta-dialog__foot .sta-btn--primary');
      await p.waitForFunction(() => /Someone else/.test(document.querySelector('.sta-dialog__title').textContent), null, { timeout: 60000 });
      must(JSON.parse(repoText('content.json')).rev === 2, 'something was written before the choice');
      await p.click('.sta-choice__opt:has-text("Publish mine")');
      await p.waitForFunction(() => /It is live|Published/.test(document.querySelector('.sta-dialog__title').textContent), null, { timeout: 120000 });
      const now = JSON.parse(repoText('content.json'));
      must(now.rev === 3, `rev ${now.rev}`);
      must(now.text[S.a.key] === 'The first device writes again.', 'my edit is not live');
      must(now.text[S.c.key] === 'Changed on another phone.', 'the other device\'s edit was lost');
      await p.keyboard.press('Escape'); await sleep(300);
      must((await saveState(p)) === 'live', 'the save chip does not say Live');
      published = now;
    });
  }

  // ---------------------------------------------------------------- left-over edits and hostile content
  if (wants('safety')) {
    await check('orphaned edits: an edit whose place is gone is listed under Publishing and can be removed', async () => {
      const ghost = path.join(tmp, 'ghost.json');
      const c = await draft(p);
      fs.writeFileSync(ghost, JSON.stringify({ ...c, text: { ...c.text, 'hero/t:zzzzzz': 'Words for a paragraph that was rewritten' } }));
      await area(p, 'publish');
      await p.setInputFiles('.sta-ed__body input[type=file]', ghost); await p.waitForSelector('.sta-dialog__card'); await p.click('.sta-dialog__foot .sta-btn--primary');
      await p.waitForSelector('.sta-orphans li', { timeout: 15000 });
      must(/Words for a paragraph that was rewritten/.test(await p.textContent('.sta-orphans')), await p.textContent('.sta-orphans'));
      must(await p.locator('.sta-orphans li').count() === 1, `${await p.locator('.sta-orphans li').count()} left-over edits listed (expected 1)`);
      await p.click('.sta-orphans .sta-btn');
      await until(async () => !(await draft(p)).text['hero/t:zzzzzz'], 'the left-over edit to be removed', 8000);
      must(!(await p.locator('.sta-orphans li').count()), 'still listed');
    });
    await check('hostile content.json: markup stays text, script links and handlers are dropped, the page works', async () => {
      const V = await device('visitor-hostile'); const v = await V.newPage();
      const el = await frame.evaluate(() => ({ link: window.__content.keyOf(document.querySelector('#share-whatsapp')), sec: window.__content.keyOf(document.querySelector('#hero')) }));
      const evil = { v: 1, rev: 99, updatedAt: '2027-01-01T00:00:00Z',
        text: { [S.a.key]: '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script><b>bold</b>', __proto__: { polluted: true }, constructor: 'x' },
        attr: { [el.link]: { href: 'javascript:window.__pwned=3', onclick: 'window.__pwned=4', style: 'position:fixed;inset:0', src: 'https://evil.example/x.js', class: 'pwn', id: 'pwn' }, [el.sec]: { 'aria-label': '"><script>window.__pwned=5</script>' } },
        hide: { 'nope/e:div:1': true }, lists: { faq: { order: 'not-a-list', added: [{ id: '<img onerror=1>', cloneOf: {} }] } },
        world: { labels: { 12: '<svg onload=1>' } }, settings: { title: '<script>window.__pwned=6</script>', countdown: 'never', share: 'x' } };
      await v.route((url) => url.href.split(/[?#]/)[0] === BASE + 'content.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(evil).replace('"constructor":"x"', '"constructor":"x","__proto__":{"polluted":true}') }));
      let dialog = false; v.on('dialog', (d) => { dialog = true; d.dismiss(); });
      await v.goto(publicUrl('&reduce')); await waitPublic(v);   // reduced motion: the page leaves its text nodes whole
      const got = await v.evaluate((k) => {
        const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let t = null;
        for (let n = w.nextNode(); n; n = w.nextNode()) if (window.__content.keyOf(n) === k) t = n.nodeValue.trim();
        const a = document.querySelector('#share-whatsapp');
        return { t, pwned: window.__pwned, polluted: {}.polluted, imgs: document.querySelectorAll('img[src="x"], img[onerror]').length, href: a.getAttribute('href'), onclick: a.getAttribute('onclick'), style: a.getAttribute('style'), cls: a.className, id: a.id, label: document.querySelector('#hero').getAttribute('aria-label'), title: document.title, error: window.__error || null };
      }, S.a.key);
      await V.close();
      must(!dialog && got.pwned === undefined && got.polluted === undefined, `code ran: ${JSON.stringify({ dialog, pwned: got.pwned, polluted: got.polluted })}`);
      must(got.t.startsWith('<img src=x onerror=') && got.imgs === 0, 'the markup was not kept as plain text');
      must(/^https:\/\/wa\.me\//.test(got.href), `the link became ${got.href.slice(0, 40)}`);
      must(got.onclick === null && !/pwn/.test(got.cls) && got.id === 'share-whatsapp' && !/inset/.test(got.style || ''), 'a forbidden attribute was set');
      must(got.label.includes('<script>'), 'the spoken label is not plain text');
      must(got.title.includes('<script>') && !got.error, `title "${got.title.slice(0, 30)}", error ${got.error}`);
    });
  }

  // ---------------------------------------------------------------- phone
  if (wants('phone')) {
    await check('phone (390 × 844): one column, three tabs, nothing wider than the screen', async () => {
      const P = await device('phone', { w: 390, h: 844, mobile: true }); const m = await P.newPage();
      await m.goto(adminUrl());
      must((await m.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 1, 'the sign-in screen scrolls sideways');
      await signIn(m); await m.waitForSelector('.sta-app', { timeout: 90000 }); await ready(m);
      const tabs = await m.$$eval('.sta-tabs__btn', (els) => els.map((e) => ({ t: e.textContent.trim().replace(/\d+$/, ''), h: e.getBoundingClientRect().height, shown: e.offsetParent !== null })));
      must(tabs.length === 3 && tabs.every((t) => t.shown && t.h >= 44), `tabs: ${JSON.stringify(tabs)}`);
      const wide = [];
      for (const a of ['couple', 'event:sangeet', 'questions', 'text:travel', 'publish']) {
        await m.evaluate((id) => document.querySelector(`.sta-nav__item[data-area="${id}"]`).click(), a); await sleep(250);
        const over = await m.evaluate(() => Math.max(document.documentElement.scrollWidth, document.querySelector('.sta-ed__scroll').scrollWidth) - innerWidth);
        if (over > 1) wide.push(`${a}: ${over}px`);
        await m.click('.sta-tabs__btn[data-tab=edit]').catch(() => {}); await sleep(100);
        if (await m.locator('.sta-ed__back').isVisible().catch(() => false)) await m.click('.sta-ed__back');
        await sleep(100);
      }
      must(!wide.length, `wider than the screen: ${wide.join(', ')}`);
      await m.click('.sta-tabs__btn[data-tab=preview]'); await sleep(400);
      const fw = await m.evaluate(() => document.querySelector('.sta-pv__frame').getBoundingClientRect().width);
      must(Math.abs(fw - 390) <= 1, `the preview is ${fw}px wide`);
      // tap words in the preview: a sheet edits them
      const fm = previewOf(m);
      await fm.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
      const at = await fm.evaluate((k) => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (window.__content.keyOf(n) === k) { n.parentElement.scrollIntoView({ block: 'center' }); const r = document.createRange(); r.selectNodeContents(n); const b = r.getClientRects()[0]; return { x: b.left + Math.min(12, b.width / 2), y: b.top + b.height / 2 }; } return null; }, S.b.key);
      const fb = await (await m.$('.sta-pv__frame')).boundingBox();
      await m.touchscreen.tap(fb.x + at.x, fb.y + at.y);
      await m.waitForSelector('.sta-sheet', { timeout: 10000 });
      await m.locator('.sta-sheet :is(textarea, input)').first().fill('Edited from a phone');
      await until(async () => (await shownText(fm, S.b.key)) === 'Edited from a phone', 'the preview to follow the sheet', 8000);
      await m.click('.sta-tabs__btn[data-tab=publish]'); await sleep(300);
      must(await m.locator('.sta-status').isVisible(), 'the Publish tab does not show the publishing panel');
      await P.close();
      return tabs.map((t) => t.t).join(' / ');
    });
  }

  // ---------------------------------------------------------------- the same editor on the public address
  if (wants('hash')) {
    await check('"#admin" on the public address opens the same editor over the page, without a second 3D world', async () => {
      const h = await A.newPage();
      await h.goto(`${BASE}?nowebgl#admin`);
      await h.waitForSelector('#st-admin .sta', { timeout: 60000 });
      await h.waitForSelector('#st-admin .sta-app, #st-admin .sta-gate__card', { timeout: 60000 });
      if (await h.$('#st-admin .sta-gate__card')) await signIn(h);
      await h.waitForSelector('#st-admin .sta-app', { timeout: 90000 }); await ready(h);
      const under = await h.evaluate(() => ({ inert: Array.from(document.body.children).filter((e) => e.id !== 'st-admin' && !/^(script|style)$/i.test(e.tagName)).every((e) => e.inert), film: !!(window.__site && window.__site.film), cover: (() => { const r = document.getElementById('st-admin').getBoundingClientRect(); return r.width >= innerWidth && r.height >= innerHeight; })() }));
      must(under.inert && under.cover, `the page underneath is reachable: ${JSON.stringify(under)}`);
      must(!under.film, 'a 3D world is running under the editor');
      const fh = previewOf(h);
      must(fh && /edit=1/.test(fh.url()), 'no preview in edit mode');
      await h.evaluate((id) => document.querySelector(`.sta-nav__item[data-area="text:${id}"]`).click(), S.b.section);
      const f = h.locator(`.sta-ed__body [data-key="${S.b.key}"] :is(input, textarea)`).first();
      await f.fill('Edited at #admin');
      await until(async () => (await shownText(fh, S.b.key)) === 'Edited at #admin', 'the preview to follow', 8000);
      await f.fill(S.b.def); await sleep(500);
      await h.close();
    });
    await check('the footer has a discreet "Admin" link that leads there', async () => {
      const V = await device('visitor-2'); const v = await V.newPage();
      await v.goto(publicUrl()); await waitPublic(v);
      const link = v.locator('footer a[href="#admin"], .foot a[href="#admin"]').first();
      must(await link.count(), 'no link to #admin in the footer');
      await link.scrollIntoViewIfNeeded(); await link.click();
      await v.waitForSelector('#st-admin .sta-gate__card', { timeout: 60000 });
      must(/^Back to the site/.test((await v.textContent('#st-admin .sta-gate__foot')).trim()), 'the sign-in card has no way back to the site');
      await v.goBack();   // leaving "#admin" closes the editor and gives the page back
      await v.waitForFunction(() => !document.getElementById('st-admin') && !document.querySelector('main').inert && window.__ready === true, null, { timeout: 90000 });
      await V.close();
    });
  }

  // ---------------------------------------------------------------- changing the password (its own device: it ends signed out)
  if (wants('password') && wants('publish')) {
    await check('password: changing it commits a new verifier (never the password); the old one stops working', async () => {
      const NEW = `${PASS}-${Math.random().toString(36).slice(2, 10)}-2027`;
      const C = await device('desk-c'); const c = await C.newPage();
      await c.goto(adminUrl()); await signIn(c); await openWorkspace(c);
      await area(c, 'publish'); await c.waitForSelector('.sta-status[data-state=connected]', { timeout: 60000 });
      await c.click('.sta-pw > .sta-btn');
      const pw = c.locator('.sta-pw__fields input');
      const settled = () => c.waitForFunction(() => { const m = document.querySelector('.sta-pw .sta-guide__msg'); return m && !m.hidden && m.dataset.tone !== 'busy'; }, null, { timeout: 120000 });
      await pw.nth(0).fill('not-the-current-one'); await pw.nth(1).fill(NEW); await pw.nth(2).fill(NEW); await c.click('.sta-pw__fields button[type=submit]'); await settled();
      must((await c.getAttribute('.sta-pw .sta-guide__msg', 'data-tone')) === 'error', 'a wrong current password was accepted');
      await pw.nth(0).fill(PASS); await c.click('.sta-pw__fields button[type=submit]');
      await c.waitForFunction(() => { const m = document.querySelector('.sta-pw .sta-guide__msg'); return m && m.dataset.tone === 'ok'; }, null, { timeout: 120000 });
      const auth = repoText('admin/auth.json');
      must(auth && !auth.includes(NEW) && !auth.includes(PASS) && /"hash"/.test(auth) && JSON.parse(auth).iterations >= 310000, 'admin/auth.json is not a verifier');
      must(!repoText('admin/vault.json').includes(TOKEN), 'the vault holds the key in the clear');
      // sign out, then: the old password is refused, the new one opens the editor and the saved connection
      await c.click('.sta-cardrow--end .sta-btn'); await c.waitForSelector('.sta-gate__card', { timeout: 30000 });
      await signIn(c, PASS); await c.waitForSelector('.sta-gate__error:not([hidden])', { timeout: 60000 });
      must(!(await c.$('.sta-app')), 'the old password still opens the editor');
      await c.fill('input[name=password]', NEW); await c.click('.sta-gate__go'); await openWorkspace(c);
      await area(c, 'publish'); await c.waitForSelector('.sta-status[data-state=connected]', { timeout: 60000 });
      await C.close();
      repo.files.delete('admin/auth.json');   // the other devices of this run keep the original password
    });
  }

  // ---------------------------------------------------------------- when things go wrong: each check has its own repository and devices
  if (wants('faults')) {
    const editText = async (q, words) => { await area(q, 'text:' + S.a.section); await textField(q, S.a.key).fill(words); await sleep(500); };
    const failed = trouble.length;   // requests that fail on purpose below are not trouble
    await check('fault: the new password cannot be saved: nothing has changed, here or for the family', async () => {
      const r = makeRepo(); const { ctx, p: q } = await editorOn('pw-500', { repo: r, connect: true });
      const vault = repoText('admin/vault.json', r); const NEW = `${PASS}-Zz-2027`;
      r.hook = async (route, m, path, json) => { if (m === 'PUT' && /auth\.json$/.test(path)) { await json(route, 500, { message: 'boom' }); return true; } return false; };
      await q.click('.sta-pw > .sta-btn'); const f = q.locator('.sta-pw__fields input'); await f.nth(0).fill(PASS); await f.nth(1).fill(NEW); await f.nth(2).fill(NEW); await q.click('.sta-pw__fields button[type=submit]');
      await q.waitForFunction(() => { const m = document.querySelector('.sta-pw .sta-guide__msg'); return m && !m.hidden && m.dataset.tone === 'error'; }, null, { timeout: 60000 });
      const msg = await q.innerText('.sta-pw .sta-guide__msg');
      must(/old password still works/.test(msg), msg);
      must(repoText('admin/vault.json', r) === vault && !r.files.has('admin/auth.json'), 'the shared key was locked with a password that is not in force');
      await q.click('.sta-cardrow--end .sta-btn'); await signIn(q); await openWorkspace(q); await area(q, 'publish'); await q.waitForSelector('.sta-status[data-state=connected]', { timeout: 30000 });
      await ctx.close(); return msg;
    });
    await check('fault: GitHub saved the edits but its answer was lost: published, and nobody else is blamed', async () => {
      const r = makeRepo(); const { ctx, p: q } = await editorOn('lost', { repo: r, connect: true }); await editText(q, 'Saved without an answer');
      let puts = 0;
      r.hook = async (route, m, path) => { if (m === 'PUT' && path.endsWith('content.json') && !puts++) { repoPut('content.json', sentText(route), r); await route.abort(); return true; } return false; };
      await openPublish(q); await q.click('.sta-dialog__foot .sta-btn--primary'); await titled(q, /It is live/);
      must(puts === 1 && JSON.parse(repoText('content.json', r)).rev === 1, `${puts} writes`);
      // the connection stays away after the write: the editor says it does not know, and the next try finds out
      await q.keyboard.press('Escape'); await editText(q, 'Second time'); let cut = false;
      r.hook = async (route, m, path) => { if (m === 'PUT' && path.endsWith('content.json')) { repoPut('content.json', sentText(route), r); cut = true; } if (cut) await route.abort(); return cut; };
      await openPublish(q); await q.click('.sta-dialog__foot .sta-btn--primary'); await titled(q, /not sure/);
      must(!/Nothing was (changed|published)/.test(await q.innerText('.sta-dialog__card')), 'it says nothing was changed');
      r.hook = null; await q.click('.sta-dialog__foot .sta-btn--primary'); await titled(q, /It is live/);
      must(JSON.parse(repoText('content.json', r)).rev === 2, 'it was written twice');
      await ctx.close();
    });
    await check('fault: GitHub out of reach at the start is not called a bad key, and Publish recovers by itself', async () => {
      const r = makeRepo(); const { ctx, p: q } = await editorOn('away', { repo: r, connect: true }); await editText(q, 'Written while GitHub was away');
      r.hook = async (route) => { await route.abort(); return true; };
      await q.reload(); await openWorkspace(q); await area(q, 'publish'); await q.waitForSelector('.sta-status[data-state=offline]', { timeout: 30000 });
      const said = await q.innerText('.sta-status__copy'); must(/Your key is fine/.test(said), said);
      r.hook = null; await openPublish(q); must(/^Publish 1 change\?/.test(await dialogTitle(q)), await dialogTitle(q));
      await ctx.close();
    });
    await check('fault: a key renewed on one device reaches the others that still hold the old one', async () => {
      const r = makeRepo(); const a = await editorOn('renew-a', { repo: r, connect: true }); const b = await editorOn('renew-b', { repo: r });
      await area(b.p, 'publish'); await b.p.waitForSelector('.sta-status[data-state=connected]', { timeout: 30000 });
      r.token = 'github_pat_' + 'N3wOnlyK3yZ'.repeat(4);
      await a.p.reload(); await openWorkspace(a.p); await area(a.p, 'publish'); await a.p.waitForSelector('.sta-status[data-state=error]', { timeout: 30000 });
      await a.p.click('.sta-status .sta-btn--primary'); await a.p.fill('.sta-guide__form input[type=password]', r.token);
      must(await a.p.isChecked('.sta-guide__form .sta-check__box'), 'sharing was on for this device, but is offered as off');
      await a.p.click('.sta-guide__form button[type=submit]'); await a.p.waitForSelector('.sta-status[data-state=connected]', { timeout: 30000 }); await sleep(500);
      await b.p.reload(); await openWorkspace(b.p); await area(b.p, 'publish'); await b.p.waitForSelector('.sta-status[data-state=connected]', { timeout: 30000 });
      await a.ctx.close(); await b.ctx.close();
    });
    await check('fault: a deploy that reset content.json is noticed, and the last version can be published again', async () => {
      const r = makeRepo(); const { ctx, p: q } = await editorOn('reset', { repo: r, connect: true }); await editText(q, 'Do not lose these words');
      await openPublish(q); await q.click('.sta-dialog__foot .sta-btn--primary'); await titled(q, /It is live/); await q.keyboard.press('Escape');
      repoPut('content.json', '{"v":1,"rev":0}', r); await q.reload(); await openWorkspace(q);
      await until(async () => /reset to an older version/.test(await q.textContent('.sta-save__sub')), 'the editor to notice', 30000);
      await area(q, 'publish'); await q.click('.sta-alert .sta-btn'); await q.waitForSelector('.sta-dialog__card'); await q.click('.sta-dialog__foot .sta-btn--primary'); await titled(q, /It is live/);
      const now = JSON.parse(repoText('content.json', r)); must(now.text[S.a.key] === 'Do not lose these words' && now.rev === 2, JSON.stringify(now).slice(0, 120));
      await ctx.close();
    });
    await check('fault: two tabs of one browser keep each other\'s edits', async () => {
      const r = makeRepo(); const { ctx, p: q } = await editorOn('tabs', { repo: r }); const t = await ctx.newPage(); await t.goto(adminUrl()); await openWorkspace(t);
      await editText(q, 'From tab one'); await area(t, 'text:' + S.c.section); await textField(t, S.c.key).fill('From tab two'); await sleep(900);
      const kept = await q.evaluate(() => localStorage.getItem('st-draft')); must(kept.includes('From tab one') && kept.includes('From tab two'), 'an edit was lost');
      await until(async () => (await draft(q)).text[S.c.key] === 'From tab two', 'the first tab to show the other edit', 8000);
      await ctx.close();
    });
    await check('fault: a browser that blocks storage is told so, never "Saved on this device"', async () => {
      const { ctx, p: q } = await editorOn('nostore', { repo: makeRepo(), init: () => { Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } }); } });
      await editText(q, 'Nowhere to keep this'); const said = await q.innerText('.sta-save'); await ctx.close();
      must(/Not saved/.test(said) && /backup/.test(said) && !/Saved on this device/.test(said), said); return said.replace(/\s+/g, ' ');
    });
    await check('keyboard: focus and progress are not lost while signing in and publishing; a double click asks once', async () => {
      const r = makeRepo(); const { ctx, p: q } = await editorOn('keys', { repo: r });
      must(await q.evaluate(() => !!document.activeElement.closest('.sta-app')), 'after signing in the focus is nowhere');
      await ctx.close(); const k = await editorOn('keys-b', { repo: r, connect: true }); await editText(k.p, 'Slowly');
      await k.p.dblclick('.sta-top__publish', { delay: 40 }); await sleep(600); must(await k.p.locator('.sta-dialog').count() === 1, 'the dialog is gone after a double click');
      r.hook = async (route, m) => { if (m === 'PUT') await sleep(1500); return false; };
      await k.p.click('.sta-dialog__foot .sta-btn--primary'); await sleep(700);
      const got = await k.p.evaluate(() => ({ inside: !!document.activeElement.closest('.sta-dialog'), now: document.querySelector('[role=progressbar]').getAttribute('aria-valuenow'), live: document.querySelector('.sta-dialog [role=status]').textContent }));
      must(got.inside && Number(got.now) > 0 && /Saving/.test(got.live), JSON.stringify(got));
      await titled(k.p, /It is live/); await k.ctx.close();
    });
    // the public page
    const slow = (ms, body) => async (route) => { await sleep(ms); await route.fulfill({ status: 200, contentType: 'application/json', body }).catch(() => {}); };
    const isContent = (url) => url.href.split(/[?#]/)[0] === BASE + 'content.json';
    const words = JSON.stringify({ v: 1, rev: 3, updatedAt: '2027-01-01T00:00:00Z', text: { [S.a.key]: 'Published in time' } });
    await check('public page, first visit on a slow connection: late edits are shown, or offered, never dropped', async () => {
      const out = [];
      for (const ms of [1500, 5000]) {
        const V = await device('visitor-slow', { repo: makeRepo() }); const v = await V.newPage(); await v.route(isContent, slow(ms, words));
        await v.goto(`${BASE}?nowebgl`); await sleep(ms + 300); await waitPublic(v);
        const pill = v.locator('#st-news'); if (!(await hasWords(v, 'Published in time'))) { await pill.waitFor({ timeout: 8000 }); await pill.locator('button').first().click(); await waitPublic(v); out.push(`${ms} ms: offered`); } else out.push(`${ms} ms: shown`);
        must(await hasWords(v, 'Published in time'), `${ms} ms late: not shown`); await V.close();
      }
      return out.join(', ');
    });
    await check('public page: a damaged file that was cached does not outlive its repair', async () => {
      const V = await device('visitor-poison', { repo: makeRepo() }); const v = await V.newPage(); let body = '{"v":1,"rev":4,"text":{"a/t:b":"c"},"updatedAt":{"toString":1,"valueOf":1}}';
      await v.route(isContent, (route) => route.fulfill({ status: 200, contentType: 'application/json', body }));
      for (let i = 0; i < 2; i++) { await v.goto(publicUrl()); await waitPublic(v); }
      await v.evaluate((b) => localStorage.setItem('st-content', b), body); body = words;   // also as an older version of this page would have kept it
      for (let i = 0; i < 2; i++) { await v.goto(publicUrl()); await waitPublic(v); }
      must(await hasWords(v, 'Published in time'), 'the repaired file is not shown'); await V.close();
    });
    await check('hostile content in every text, label and link of the page, with motion on: nothing runs', async () => {
      const all = await frame.evaluate(() => window.__content.schema().units.filter((u) => u.kind !== 'label3d').map((u) => [u.kind, u.key, u.attr]));
      const M = '<img src=x onerror="window.__pwned=1"><svg onload="window.__pwned=2">'; const evil = { v: 1, rev: 5, updatedAt: 'x', text: {}, attr: {}, settings: { title: M, description: M, share: M } };
      for (const [k, key, a] of all) if (k === 'text') evil.text[key] = M; else (evil.attr[key] = evil.attr[key] || {})[a] = a === 'href' ? 'javascript:window.__pwned=3' : `${M}" onmouseover="window.__pwned=4`;
      const V = await device('visitor-evil', { repo: makeRepo() }); const v = await V.newPage(); await v.route(isContent, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(evil) }));
      await v.goto(publicUrl()); await waitPublic(v);
      const got = await v.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 900) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 30)); } return { pwned: window.__pwned, made: document.querySelectorAll('img[src=x],[onerror],[onload],[onmouseover]').length, js: [...document.querySelectorAll('[href]')].filter((a) => /^\s*javascript/i.test(a.getAttribute('href'))).length }; });
      await V.close(); must(got.pwned === undefined && !got.made && !got.js, JSON.stringify(got)); return `${all.length} places`;
    });
    trouble.splice(failed, trouble.length, ...trouble.slice(failed).filter((t) => /uncaught/.test(t)));
  }

  // ---------------------------------------------------------------- with the 3D world (slow without a GPU)
  if (flag('webgl') && wants('webgl')) {
    await check('3D: a date change redraws the lettering in the preview (the frame is reloaded for it)', async () => {
      await ready(p, 240000); frame = previewOf(p);
      must(await frame.evaluate(() => !!(window.__site && window.__site.film)), 'the preview has no 3D world');
      const old = day(S.dates.sangeet); const neu = day(S.dates.sangeet, -1);
      await area(p, 'event:sangeet');
      await field(p, 'events.sangeet.date').fill(neu.iso);
      await p.waitForFunction(() => document.querySelector('.sta-pv').classList.contains('is-refreshing'), null, { timeout: 20000 });
      await ready(p, 240000); frame = previewOf(p);
      await until(() => frame.evaluate(() => !!(window.__site && window.__site.film)), 'the 3D world of the reloaded preview', 120000);
      const got = await frame.evaluate((d) => ({ label: window.__content.label(d, true), asked: window.__content.schema().units.filter((u) => u.kind === 'label3d').length }), old.d);
      must(got.label === neu.d, JSON.stringify(got));
      must((await frame.evaluate(() => document.querySelector('#sangeet time.event__date').getAttribute('datetime'))) === neu.iso, 'the reloaded preview lost the draft');
      await field(p, 'events.sangeet.date').fill(old.iso);
      await p.waitForFunction(() => document.querySelector('.sta-pv').classList.contains('is-refreshing'), null, { timeout: 20000 });
      await ready(p, 240000);
      return `the world was rebuilt with "${got.label}"`;
    });
  }

  await check('no uncaught error, console error or failed request on any page of the run', async () => {
    must(!trouble.length, [...new Set(trouble)].slice(0, 6).join(' | '));
  });

  await browser.close();
  restoreTree();
  if (!flag('keep')) fs.rmSync(tmp, { recursive: true, force: true });
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed} passed, ${failed} failed, ${Math.round((Date.now() - t0) / 1000)} s`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
