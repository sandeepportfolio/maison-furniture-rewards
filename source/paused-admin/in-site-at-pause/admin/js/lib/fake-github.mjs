// A pretend GitHub for the unit tests: one repository held in memory, served through a fetch() look-alike.
// It records every request so tests can check where the token went. Not loaded by the admin.
import { json } from './testkit.mjs';

const sha = (text) => { let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, '0').repeat(5); };

export function fakeGitHub({ owner = 'kotha', repo = 'wedding', branch = 'gh-pages', token = 'github_pat_' + 'A1b2C3d4E5'.repeat(4), files = {}, site = 'https://kotha.github.io/wedding/' } = {}) {
  const gh = {
    owner, repo, branch, token, site,
    files: new Map(Object.entries(files)),         // path -> text (base64 text for the repository copy is derived)
    live: new Map(),                               // what the public site serves (lags behind the repository)
    requests: [],
    mode: {},                                      // set flags to force behaviours, see below
    commits: 0, blobs: 0,
  };
  const b64 = (text) => Buffer.from(text, 'utf8').toString('base64').replace(/(.{60})/g, '$1\n');

  gh.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = (init.method || 'GET').toUpperCase();
    const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    gh.requests.push({ method, url: String(url), headers, body: init.body || null });
    if (gh.mode.offline) throw new TypeError('Failed to fetch');

    // ---- the public site ----
    if (u.origin === new URL(site).origin && u.pathname.startsWith(new URL(site).pathname)) {
      const path = u.pathname.slice(new URL(site).pathname.length);
      if (headers.authorization) throw new Error('the token was sent to the public site');
      if (!gh.live.has(path)) return new Response('404', { status: 404 });
      return new Response(gh.live.get(path), { status: 200 });
    }
    if (u.origin !== 'https://api.github.com') throw new Error('unexpected host ' + u.origin);

    // ---- api.github.com ----
    if (gh.mode.server) return json(503, { message: 'Service unavailable' });
    if (gh.mode.rateLimit) return json(403, { message: 'API rate limit exceeded for user ID 1.' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(gh.mode.rateLimit) });
    if (gh.mode.secondary) return json(429, { message: 'You have exceeded a secondary rate limit.' }, { 'retry-after': '120' });
    if (headers.authorization !== `Bearer ${gh.token}`) return json(401, { message: 'Bad credentials' });
    const base = `/repos/${owner}/${repo}`;
    if (u.pathname === '/user') return json(200, { login: 'srinivas' });
    if (!u.pathname.startsWith(base) || gh.mode.noRepo) return json(404, { message: 'Not Found' });
    const rest = u.pathname.slice(base.length);
    if (rest === '') return json(200, { full_name: `${owner}/${repo}`, private: false, default_branch: 'main', permissions: { push: true } });
    if (rest.startsWith('/branches/')) return decodeURIComponent(rest.slice(10)) === branch ? json(200, { name: branch }) : json(404, { message: 'Branch not found' });
    if (rest === '/git/blobs' && method === 'POST') {
      if (gh.mode.readOnly) return json(403, { message: 'Resource not accessible by personal access token' });
      gh.blobs++;
      return json(201, { sha: sha(String(init.body)) });
    }
    if (rest.startsWith('/contents/')) {
      const path = decodeURIComponent(rest.slice(10));
      const cur = gh.files.get(path);
      if (method === 'GET') {
        if (u.searchParams.get('ref') !== branch) return json(404, { message: 'No commit found for the ref' });
        if (cur === undefined) return json(404, { message: 'Not Found' });
        return json(200, { type: 'file', path, sha: sha(cur), encoding: 'base64', content: b64(cur) });
      }
      const body = JSON.parse(init.body);
      if (gh.mode.readOnly) return json(403, { message: 'Resource not accessible by personal access token' });
      if (body.branch !== branch) return json(404, { message: 'Branch not found' });
      if (method === 'PUT') {
        if (gh.mode.raceOnce) { gh.mode.raceOnce = false; gh.files.set(path, gh.mode.raceText); return json(409, { message: `${path} does not match ${body.sha}` }); }
        if (cur !== undefined && !body.sha) return json(422, { message: 'Invalid request.\n\n"sha" wasn\'t supplied.' });
        if (cur !== undefined && body.sha !== sha(cur)) return json(409, { message: `${path} does not match ${body.sha}` });
        if (gh.mode.reject422) return json(422, { message: 'Validation Failed' });
        const text = Buffer.from(body.content, 'base64').toString('utf8');
        gh.files.set(path, text); gh.commits++;
        gh.lastCommit = { path, message: body.message, text };
        return json(cur === undefined ? 201 : 200, { content: { path, sha: sha(text) }, commit: { sha: 'c' + gh.commits, html_url: `https://github.com/${owner}/${repo}/commit/c${gh.commits}` } });
      }
      if (method === 'DELETE') {
        if (cur === undefined) return json(404, { message: 'Not Found' });
        if (body.sha !== sha(cur)) return json(409, { message: 'sha mismatch' });
        gh.files.delete(path); gh.commits++;
        return json(200, { commit: { sha: 'c' + gh.commits } });
      }
    }
    return json(404, { message: 'Not Found' });
  };
  /** GitHub Pages catches up with the repository. */
  gh.deploy = () => { for (const [k, v] of gh.files) gh.live.set(k, v); for (const k of [...gh.live.keys()]) if (!gh.files.has(k)) gh.live.delete(k); };
  return gh;
}
