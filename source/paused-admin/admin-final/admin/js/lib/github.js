// Publishing: the admin writes content.json (and two small admin files) to the site's GitHub repository through the
// Contents API. Every network call goes through one injectable fetch. The token lives only in this module's memory
// and in the Authorization header: never in a URL, a log line, an error message or a returned object.
//
// Every async function resolves to a plain result and does not throw for the failures it expects:
//   { ok: true, ... }  or  { ok: false, code, message, status?, retryAt?, detail? }
//   code: 'network' | 'bad-token' | 'auth' | 'no-access' | 'forbidden' | 'not-found' | 'no-repo' | 'no-branch'
//         | 'conflict' | 'invalid' | 'rate-limit' | 'server' | 'aborted' | 'unknown' | 'unreadable'
//   'unknown': a write was sent, no clear answer came back and the file could not be read again to find out.
//   'unreadable': the published file is there but is not content we can read; publish() stops unless `replace` is set.
//   message is written for someone who has never seen GitHub.
//
// Exports (default instance: repository found from the page address or admin/config.json):
//   detect(location?) -> Promise<{ owner, repo, branch, path, source } | null>
//        source: 'manual' | 'pages' | 'config'. On <owner>.github.io/<repo>/ the address wins over config.json.
//   configure({ owner, repo, branch?, path? } | null)       set the repository by hand (kept on this device); null clears
//   connect(token, { probe? }) -> { ok, login, repo: 'owner/name', owner, name, branch, private, canWrite }
//        checks that the token can read AND write this repository (the write check creates one unreferenced blob,
//        once per token per device). Keeps the token in memory when it passes.
//   disconnect()        isConnected() -> boolean        onConnect(fn) -> unsubscribe   (runs after each successful connect)
//   read() -> Promise<overlay | null>                         the published content.json ({} when there is none yet), from the
//        repository when connected (never an older public copy instead), else from the site; null when it cannot be read
//   publish(overlay, { onStep?, force?, replace?, message? }) -> { ok, rev, content, sha, commitUrl, already? }
//        onStep('read' | 'write'). overlay.rev and overlay.updatedAt name the published copy the draft started from: when
//        the repository holds a newer or another one the result is { ok: false, code: 'conflict', remote } unless force is
//        set, or unless that copy already says exactly what the draft says ({ ok: true, already: true }).
//        A write whose answer was lost is looked up again, so a stored file is never reported as failed.
//   publishFile(path, text, { message? }) -> { ok, sha, commitUrl }      only admin/vault.json and admin/auth.json,
//        written beside content.json (config path "docs/content.json" → "docs/admin/vault.json")
//   putFile                                                    the same function under the interface's name
//   removeFile(path) -> { ok }
//   waitUntilLive(rev, { onTick?, signal?, timeoutMs?, intervalMs? }) -> Promise<boolean>
//        polls the public content.json until it shows rev. onTick(fraction 0..1, { attempt, elapsedMs, seenRev }).
//   tokenUrl({ until? }) -> the GitHub page that creates a fine-grained token (name, expiry and Contents: write filled in).
//        until: 'YYYY-MM-DD', the day the key should last to (default: 90 days)
//   repoUrl() -> the repository's page
//   createGitHub({ fetch, location, siteUrl, configUrl, storage, apiBase, sleep, now, files }) -> an instance
import { textToB64, b64ToText, utf8, toB64 } from './bytes.js';
import { safeStorage } from './auth.js';
import { sameContent, normalize } from './content.js';

const API = 'https://api.github.com';
const MANUAL = 'st-admin-repo';        // localStorage: a repository typed in by hand
const PROBED = 'st-admin-gh-ok';       // localStorage: fingerprint of a token whose write access was already checked
const DEFAULTS = { branch: 'gh-pages', path: 'content.json' };
const ADMIN_FILES = ['admin/vault.json', 'admin/auth.json'];
const TOKEN_RE = /^(github_pat_[A-Za-z0-9_]{20,255}|gh[pousr]_[A-Za-z0-9]{20,255}|[0-9a-f]{40})$/;
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_RE = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
const BRANCH_RE = /^(?![-/.])[^\s~^:?*[\\\u0000-\u001f\u007f]{1,200}$/;

const TEXT = {
  network: 'We could not reach GitHub. Check the internet connection and try again.',
  unknown: 'We could not confirm whether GitHub saved this. Check the connection, then try again: nothing is saved twice.',
  unreadable: 'The published file on GitHub cannot be read, so it is not safe to write over it.',
  'bad-token': 'GitHub did not accept this key. Copy it again from GitHub, all of it, and paste it here.',
  'bad-format': 'That does not look like a GitHub key. A key starts with "github_pat_" and is one long line with no spaces.',
  auth: 'The publishing key has expired or was removed. Connect GitHub again to publish.',
  'not-connected': 'Connect GitHub first. Publishing needs a key for this site.',
  'no-access': 'This key works, but it cannot change this site. Create it for this repository with Contents set to "Read and write".',
  forbidden: 'GitHub refused this change. The key needs Contents set to "Read and write" for this repository.',
  'not-found': 'GitHub cannot find this site\'s repository with this key. Check that the key was created for this repository.',
  'no-repo': 'We do not know which GitHub repository this site lives in. Enter its owner and name first.',
  'no-branch': 'The repository has no branch for the published site yet. Publish the site once from the computer it was built on, then connect again.',
  conflict: 'Someone else published while you were editing.',
  invalid: 'GitHub refused the file. Nothing was changed.',
  'rate-limit': 'GitHub is asking us to slow down. Try again in a few minutes.',
  server: 'GitHub is having trouble right now. Try again in a minute.',
  aborted: 'Stopped.',
  file: 'This file cannot be changed from the admin.',
};

const enc = encodeURIComponent;
const encPath = (p) => String(p).split('/').map(enc).join('/');
const cleanPath = (p) => String(p || '').replace(/^\/+/, '');

export function createGitHub(opts = {}) {
  const doFetch = opts.fetch || ((...a) => globalThis.fetch(...a));
  const apiBase = (opts.apiBase || API).replace(/\/+$/, '');
  const now = opts.now || Date.now;
  const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const storage = opts.storage || safeStorage('localStorage');
  const allowed = new Set([...(opts.files || ADMIN_FILES)]);
  // the site root is three folders above this module (admin/js/lib/github.js)
  let siteUrl = opts.siteUrl ? String(opts.siteUrl) : null;
  if (!siteUrl) { try { const u = new URL('../../../', import.meta.url); if (/^https?:$/.test(u.protocol)) siteUrl = u.href; } catch (e) { siteUrl = null; } }
  const configUrl = opts.configUrl || (siteUrl ? new URL('admin/config.json', siteUrl).href : null);

  let token = null;
  const connectHooks = new Set();
  let config = null;      // parsed admin/config.json (or {})
  let repo = null;        // the result of the last detect()

  const scrub = (v) => { const s = String(v ?? ''); return token ? s.split(token).join('[key]') : s; };
  const fail = (code, extra = {}) => ({ ok: false, code, message: TEXT[code] || code, ...extra });

  // ------------------------------------------------------------ which repository
  function fromPages(loc) {
    const host = (loc && loc.hostname) || '';
    const m = /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)\.github\.io$/i.exec(host);
    if (!m) return null;
    let rootPath = (loc && loc.pathname) || '/';
    try { if (siteUrl && new URL(siteUrl).hostname === host) rootPath = new URL(siteUrl).pathname; } catch (e) { /* keep the page's path */ }
    const first = rootPath.split('/').filter(Boolean)[0];
    const isFolder = first && first !== 'admin' && !/\.html?$/i.test(first);
    return { owner: m[1], repo: isFolder ? first : `${m[1]}.github.io` };
  }
  function validRepo(r) {
    return !!r && typeof r.owner === 'string' && OWNER_RE.test(r.owner) && typeof r.repo === 'string' && REPO_RE.test(r.repo);
  }
  async function loadConfig() {
    if (config) return config;
    config = {};
    if (!configUrl) return config;
    try {
      const res = await doFetch(configUrl, { cache: 'no-cache', credentials: 'omit' });
      if (res && res.ok) { const c = JSON.parse(await res.text()); if (c && typeof c === 'object' && !Array.isArray(c)) config = c; }
    } catch (e) { config = {}; }
    return config;
  }
  function manual() {
    try { const m = JSON.parse(storage.getItem(MANUAL)); return validRepo(m) ? m : null; } catch (e) { return null; }
  }
  async function detect(loc = opts.location || globalThis.location) {
    const c = await loadConfig();
    const branch = typeof c.branch === 'string' && BRANCH_RE.test(c.branch) ? c.branch : DEFAULTS.branch;
    const path = typeof c.path === 'string' && c.path && !c.path.includes('..') ? cleanPath(c.path) : DEFAULTS.path;
    const m = manual();
    const pages = fromPages(loc);
    let found = null;
    if (m) found = { owner: m.owner, repo: m.repo, branch: BRANCH_RE.test(m.branch || '') ? m.branch : branch, path: m.path && !String(m.path).includes('..') ? cleanPath(m.path) : path, source: 'manual' };
    else if (validRepo(pages)) found = { ...pages, branch, path, source: 'pages' };
    else if (validRepo(c)) found = { owner: c.owner, repo: c.repo, branch, path, source: 'config' };
    repo = found;
    return found ? { ...found } : null;
  }
  function configure(r) {
    try {
      if (!r) storage.removeItem(MANUAL);
      else {
        const clean = { owner: String(r.owner || '').trim(), repo: String(r.repo || '').trim().replace(/\.git$/, '') };
        if (!validRepo(clean)) return fail('no-repo', { message: 'That does not look like a repository. Use the owner and the name, as in github.com/owner/name.' });
        if (r.branch && BRANCH_RE.test(r.branch)) clean.branch = r.branch;
        if (r.path && !String(r.path).includes('..')) clean.path = cleanPath(r.path);
        storage.setItem(MANUAL, JSON.stringify(clean));
      }
    } catch (e) { /* kept in memory only */ }
    repo = null;
    return { ok: true };
  }
  const where = async () => repo || detect();

  // ------------------------------------------------------------ one request
  async function call(method, path, body, t = token) {
    const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (t) headers.Authorization = `Bearer ${t}`;
    const init = { method, headers, cache: 'no-store' };
    if (body !== undefined) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    let res;
    try { res = await doFetch(apiBase + path, init); } catch (e) { return { network: true, status: 0, data: null, header: () => null }; }
    let data = null;
    try { const text = await res.text(); data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    return { status: res.status, ok: res.status >= 200 && res.status < 300, data, header: (n) => { try { return res.headers.get(n); } catch (e) { return null; } } };
  }

  /** Turn a failed response into a result a person can act on. `on401` and `on403` say what those mean here. */
  function explain(r, { on401 = 'auth', on403 = 'forbidden', on404 = 'not-found', on422 = 'invalid' } = {}) {
    if (r.network) return fail('network');
    const msg = scrub((r.data && r.data.message) || '');
    const base = { status: r.status };
    if (msg) base.detail = msg.slice(0, 300);
    const remaining = r.header('x-ratelimit-remaining');
    const retryAfter = Number(r.header('retry-after'));
    if (r.status === 429 || (r.status === 403 && (remaining === '0' || retryAfter > 0 || /rate limit/i.test(msg)))) {
      const reset = Number(r.header('x-ratelimit-reset'));
      const at = retryAfter > 0 ? now() + retryAfter * 1000 : reset > 0 ? reset * 1000 : 0;
      const mins = at ? Math.max(1, Math.ceil((at - now()) / 60000)) : 0;
      return fail('rate-limit', { ...base, ...(at ? { retryAt: at, message: `GitHub is asking us to slow down. Try again in about ${mins} minute${mins === 1 ? '' : 's'}.` } : {}) });
    }
    if (r.status === 401) return fail(on401, base);
    if (r.status === 403) return fail(on403, base);
    if (r.status === 404) return fail(on404, base);
    if (r.status === 409) return fail('conflict', base);
    if (r.status === 422) return fail(on422, base);
    if (r.status >= 500) return fail('server', base);
    return fail('invalid', base);
  }

  // the admin's own files sit beside content.json: "docs/content.json" puts them under "docs/admin/"
  const rootOf = (w) => (w.path.includes('/') ? w.path.slice(0, w.path.lastIndexOf('/') + 1) : '');
  const contentsPath = (w, path, withRef) => `/repos/${enc(w.owner)}/${enc(w.repo)}/contents/${encPath(path)}${withRef ? `?ref=${enc(w.branch)}` : ''}`;
  /** The file as it is. The JSON answer leaves out the text of files over 1 MB. */
  async function rawFile(w, path, t) {
    try {
      const res = await doFetch(apiBase + contentsPath(w, path, true), { method: 'GET', headers: { Accept: 'application/vnd.github.raw+json', 'X-GitHub-Api-Version': '2022-11-28', Authorization: `Bearer ${t}` }, cache: 'no-store' });
      return res && res.ok ? await res.text() : null;
    } catch (e) { return null; }
  }

  /** A file's sha and text, or { missing: true }. */
  async function getFile(w, path, t = token) {
    const r = await call('GET', contentsPath(w, path, true), undefined, t);
    if (r.status === 404) return { ok: true, missing: true, sha: null, text: null };
    if (!r.ok) return explain(r);
    if (!r.data || Array.isArray(r.data) || r.data.type !== 'file') return fail('invalid', { message: 'GitHub has a folder where this file should be.' });
    let text = null;
    try { text = r.data.encoding === 'base64' && typeof r.data.content === 'string' ? b64ToText(r.data.content) : null; } catch (e) { text = null; }
    if (text === null || (text === '' && r.data.size > 0)) text = await rawFile(w, path, t);
    return { ok: true, missing: false, sha: r.data.sha, text };
  }
  /** A write got no clear answer (dropped connection, 5xx). Look at the file: 'saved', 'not-saved' or 'unknown'. */
  async function settle(w, path, sent) {
    for (const ms of [600, 1500]) {
      await sleep(ms);
      const cur = await getFile(w, path);
      if (cur.ok && cur.text === sent) return { state: 'saved', sha: cur.sha };
      if (cur.ok && ms > 600) return { state: 'not-saved' };
    }
    return { state: 'unknown' };
  }
  const unclear = (r) => !!r.network || r.status >= 500;
  async function putRaw(w, path, text, sha, message) {
    const body = { message, content: textToB64(text), branch: w.branch };
    if (sha) body.sha = sha;
    return call('PUT', contentsPath(w, path, false), body);
  }
  const parseOverlay = (text) => { try { const o = JSON.parse(text); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch (e) { return null; } };
  const revOf = (o) => { const n = Number(o && o.rev); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; };

  // ------------------------------------------------------------ connect
  async function fingerprint(t, w) {
    try {
      const d = await globalThis.crypto.subtle.digest('SHA-256', utf8(`${t}|${w.owner}/${w.repo}`));
      return toB64(new Uint8Array(d).subarray(0, 12));
    } catch (e) { return null; }
  }
  async function connect(input, o = {}) {
    const t = String(input ?? '').trim();
    // never send something that is not a key (a password pasted by mistake) to another site
    if (!TOKEN_RE.test(t)) return fail('bad-token', { message: TEXT['bad-format'] });
    const w = await detect();
    if (!w) return fail('no-repo');
    const r = await call('GET', `/repos/${enc(w.owner)}/${enc(w.repo)}`, undefined, t);
    if (!r.ok) return explain(r, { on401: 'bad-token', on403: 'no-access', on404: 'not-found' });
    const b = await call('GET', `/repos/${enc(w.owner)}/${enc(w.repo)}/branches/${encPath(w.branch)}`, undefined, t);
    if (b.status === 404) return fail('no-branch', { status: 404 });
    if (!b.ok) return explain(b, { on401: 'bad-token', on403: 'no-access' });
    // can it read the contents?
    const f = await getFile(w, w.path, t);
    if (!f.ok) return f.code === 'auth' ? fail('bad-token', { status: f.status }) : f.code === 'forbidden' || f.code === 'not-found' ? fail('no-access', { status: f.status }) : f;
    // can it write? An unreferenced blob changes nothing on the site and proves Contents: write.
    const fp = await fingerprint(t, w);
    let probed = false;
    try { probed = !!fp && storage.getItem(PROBED) === fp; } catch (e) { probed = false; }
    if (o.probe !== false && !probed) {
      const p = await call('POST', `/repos/${enc(w.owner)}/${enc(w.repo)}/git/blobs`, { content: 'st-admin write check', encoding: 'utf-8' }, t);
      if (!p.ok) return p.status === 403 || p.status === 404 ? fail('no-access', { status: p.status }) : explain(p, { on401: 'bad-token' });
      try { if (fp) storage.setItem(PROBED, fp); } catch (e) { /* asked again next time */ }
    }
    let login;
    const u = await call('GET', '/user', undefined, t);
    if (u.ok && u.data && typeof u.data.login === 'string') login = u.data.login;
    token = t;
    for (const fn of [...connectHooks]) { try { await fn(); } catch (e) { /* a follow-up must not undo the connection */ } }
    return { ok: true, login, repo: `${w.owner}/${w.repo}`, owner: w.owner, name: w.repo, branch: w.branch, private: !!(r.data && r.data.private), canWrite: true };
  }
  function disconnect() { token = null; }

  // ------------------------------------------------------------ read and publish
  async function publicOverlay(bust) {
    if (!siteUrl) return null;
    const w = await where();
    try {
      const u = new URL((w && w.path) || DEFAULTS.path, siteUrl);
      if (bust) u.searchParams.set('t', String(bust));
      const res = await doFetch(u.href, { cache: 'no-store', credentials: 'omit' });
      if (res.status === 404) return {};
      if (!res.ok) return null;
      return parseOverlay(await res.text());
    } catch (e) { return null; }
  }
  async function read() {
    const w = await where();
    if (token && w) {
      const f = await getFile(w, w.path);
      return f.ok ? (f.missing ? {} : parseOverlay(f.text)) : null;
    }
    return publicOverlay(now());
  }

  async function publish(overlay, o = {}) {
    const step = (s) => { if (o.onStep) { try { o.onStep(s); } catch (e) { /* ignore */ } } };
    if (!overlay || typeof overlay !== 'object' || Array.isArray(overlay)) return fail('invalid', { message: 'There is nothing to publish.' });
    if (!token) return fail('auth', { message: TEXT['not-connected'] });
    const w = await where();
    if (!w) return fail('no-repo');
    for (let attempt = 0; attempt < 2; attempt++) {
      step('read');
      const cur = await getFile(w, w.path);
      if (!cur.ok) return cur;
      const remote = cur.missing ? null : parseOverlay(cur.text);
      if (!cur.missing && !remote && !o.replace) return fail('unreadable');
      const baseRev = revOf(overlay);
      const remoteRev = revOf(remote);
      // newer, or the same number from another history (the file was reset and published again elsewhere)
      const other = remoteRev > baseRev || !!(remote && remoteRev && typeof remote.updatedAt === 'string' && overlay.updatedAt && remote.updatedAt !== overlay.updatedAt);
      if (!o.force && other) {
        if (sameContent(normalize(remote), normalize(overlay))) return { ok: true, already: true, rev: remoteRev, content: remote, sha: cur.sha, commitUrl: repoUrl(w) };
        return fail('conflict', { remote, remoteRev });
      }
      const next = { ...overlay, v: 1, rev: Math.max(remoteRev, baseRev) + 1, updatedAt: new Date(now()).toISOString() };
      step('write');
      const sent = JSON.stringify(next, null, 2) + '\n';
      const r = await putRaw(w, w.path, sent, cur.sha, o.message || `Update the site content (rev ${next.rev})`);
      if (r.ok) return { ok: true, rev: next.rev, content: next, sha: r.data && r.data.content ? r.data.content.sha : null, commitUrl: (r.data && r.data.commit && r.data.commit.html_url) || repoUrl(w) };
      // the file changed between our read and our write: look again once, so a real conflict is reported with what is there
      const shaClash = r.status === 409 || (r.status === 422 && /sha/i.test((r.data && r.data.message) || ''));
      if (shaClash && attempt === 0) continue;
      if (shaClash) return fail('conflict', { status: r.status });
      if (unclear(r)) {
        const s = await settle(w, w.path, sent);
        if (s.state === 'saved') return { ok: true, rev: next.rev, content: next, sha: s.sha, commitUrl: repoUrl(w) };
        if (s.state === 'unknown') return fail('unknown', { status: r.status });
      }
      return explain(r);
    }
    return fail('conflict');
  }

  async function publishFile(path, text, o = {}) {
    const p = cleanPath(path);
    if (!allowed.has(p)) return fail('invalid', { message: TEXT.file });
    if (typeof text !== 'string') return fail('invalid');
    if (!token) return fail('auth', { message: TEXT['not-connected'] });
    const w = await where();
    if (!w) return fail('no-repo');
    const at = rootOf(w) + p;
    for (let attempt = 0; attempt < 2; attempt++) {
      const cur = await getFile(w, at);
      if (!cur.ok) return cur;
      if (!cur.missing && cur.text === text) return { ok: true, sha: cur.sha, unchanged: true, commitUrl: repoUrl(w) };
      const r = await putRaw(w, at, text, cur.sha, o.message || `Update ${p}`);
      if (r.ok) return { ok: true, sha: r.data && r.data.content ? r.data.content.sha : null, commitUrl: (r.data && r.data.commit && r.data.commit.html_url) || repoUrl(w) };
      // for these files the last writer wins: read the new sha and try once more
      if ((r.status === 409 || r.status === 422) && attempt === 0) continue;
      if (unclear(r)) {
        const s = await settle(w, at, text);
        if (s.state === 'saved') return { ok: true, sha: s.sha, commitUrl: repoUrl(w) };
        if (s.state === 'unknown') return fail('unknown', { status: r.status });
      }
      return explain(r);
    }
    return fail('conflict');
  }

  async function removeFile(path, o = {}) {
    const p = cleanPath(path);
    if (!allowed.has(p)) return fail('invalid', { message: TEXT.file });
    if (!token) return fail('auth', { message: TEXT['not-connected'] });
    const w = await where();
    if (!w) return fail('no-repo');
    const at = rootOf(w) + p;
    const cur = await getFile(w, at);
    if (!cur.ok) return cur;
    if (cur.missing) return { ok: true, unchanged: true };
    const r = await call('DELETE', contentsPath(w, at, false), { message: o.message || `Remove ${p}`, sha: cur.sha, branch: w.branch });
    return r.ok ? { ok: true } : explain(r);
  }

  async function waitUntilLive(rev, o = {}) {
    const target = Number(rev) || 0;
    const timeoutMs = o.timeoutMs ?? 240000;
    const intervalMs = o.intervalMs ?? 4000;
    const expectedMs = o.expectedMs ?? 60000;     // GitHub Pages usually takes about a minute
    const t0 = now();
    const tick = (f, info) => { if (o.onTick) { try { o.onTick(f, info); } catch (e) { /* ignore */ } } };
    for (let attempt = 1; ; attempt++) {
      if (o.signal && o.signal.aborted) return false;
      const seen = revOf(await publicOverlay(`${target}-${attempt}`));
      const elapsedMs = now() - t0;
      if (seen >= target && target > 0) { tick(1, { attempt, elapsedMs, seenRev: seen }); return true; }
      tick(Math.min(0.95, elapsedMs / expectedMs), { attempt, elapsedMs, seenRev: seen });
      if (elapsedMs + intervalMs > timeoutMs) return false;
      await sleep(attempt < 4 ? intervalMs : Math.min(intervalMs * 2, 10000));
    }
  }

  const repoUrl = (w = repo) => (w ? `https://github.com/${enc(w.owner)}/${enc(w.repo)}` : 'https://github.com/');
  function tokenUrl({ until, repo: w = repo } = {}) {
    const days = Math.ceil((Date.parse(`${until}T00:00:00Z`) - now()) / 86400000);
    const q = new URLSearchParams({ name: 'Wedding site editor', description: 'Lets the wedding site admin publish changes. Give it only this one repository.', expires_in: String(days >= 7 ? Math.min(days, 366) : 90), contents: 'write' });
    if (w && w.owner) q.set('target_name', w.owner);
    return `https://github.com/settings/personal-access-tokens/new?${q.toString()}`;
  }

  const onConnect = (fn) => { connectHooks.add(fn); return () => connectHooks.delete(fn); };
  return { detect, configure, connect, disconnect, isConnected: () => !!token, onConnect, read, publish, publishFile, putFile: publishFile, removeFile, waitUntilLive, tokenUrl, repoUrl };
}

// ---- the default instance ----
let instance = null;
const getDefault = () => (instance ||= createGitHub());
export const detect = (...a) => getDefault().detect(...a);
export const configure = (...a) => getDefault().configure(...a);
export const connect = (...a) => getDefault().connect(...a);
export const disconnect = () => getDefault().disconnect();
export const isConnected = () => getDefault().isConnected();
export const onConnect = (fn) => getDefault().onConnect(fn);
export const read = () => getDefault().read();
export const publish = (...a) => getDefault().publish(...a);
export const publishFile = (...a) => getDefault().publishFile(...a);
export const putFile = publishFile;
export const removeFile = (...a) => getDefault().removeFile(...a);
export const waitUntilLive = (...a) => getDefault().waitUntilLive(...a);
export const tokenUrl = (...a) => getDefault().tokenUrl(...a);
export const repoUrl = (...a) => getDefault().repoUrl(...a);
