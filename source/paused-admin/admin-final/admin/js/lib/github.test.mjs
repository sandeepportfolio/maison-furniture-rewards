import test from 'node:test';
import assert from 'node:assert/strict';
import { createGitHub } from './github.js';
import { fakeGitHub } from './fake-github.mjs';
import { memoryStorage, fakeTime } from './testkit.mjs';

const PAGE = { hostname: 'kotha.github.io', pathname: '/wedding/admin/' };
const TELUGU = { v: 1, rev: 0, updatedAt: null, text: { 'hero/t:abc': 'శ్రీరస్తు · శుభమస్తు · అవిఘ్నమస్తు', 'invitation/t:x1': 'చి.ల.సౌ. తపస్విని', 'faq/t:9z': '33 °C “warm” — 🎉' }, attr: {}, hide: {}, lists: {}, world: { labels: {} }, settings: {} };

function setup(o = {}) {
  const gh = fakeGitHub(o.fake);
  const clock = fakeTime();
  const storage = o.storage || memoryStorage();
  const sleeps = [];
  const client = createGitHub({
    fetch: gh.fetch, location: o.location || PAGE, siteUrl: o.siteUrl === undefined ? gh.site : o.siteUrl, storage, now: clock.now,
    sleep: async (ms) => { sleeps.push(ms); clock.advance(ms); if (o.onSleep) o.onSleep(sleeps.length, gh); },
    configUrl: o.configUrl,
  });
  return { gh, client, clock, storage, sleeps };
}
/** The token may appear in exactly one place: the Authorization header of calls to api.github.com. */
function assertTokenContained(gh, ...results) {
  for (const r of gh.requests) {
    assert.ok(!r.url.includes(gh.token), `token in a URL: ${r.url.slice(0, 60)}`);
    assert.ok(!(r.body || '').includes(gh.token), 'token in a request body');
    for (const [k, v] of Object.entries(r.headers)) if (k !== 'authorization') assert.ok(!String(v).includes(gh.token), `token in header ${k}`);
    if (r.headers.authorization) assert.ok(r.url.startsWith('https://api.github.com/'), 'the token went to another host');
  }
  for (const r of results) assert.ok(!JSON.stringify(r).includes(gh.token), 'token in a result or error message');
}

test('detect: project site, user site, config.json, manual entry, nothing', async () => {
  const a = setup();
  assert.deepEqual(await a.client.detect(), { owner: 'kotha', repo: 'wedding', branch: 'gh-pages', path: 'content.json', source: 'pages' });

  const user = createGitHub({ fetch: async () => new Response('', { status: 404 }), location: { hostname: 'kotha.github.io', pathname: '/admin/' }, siteUrl: 'https://kotha.github.io/', storage: memoryStorage() });
  assert.equal((await user.detect()).repo, 'kotha.github.io');

  const cfg = { owner: 'family', repo: 'site', branch: 'main', path: 'docs/content.json' };
  const custom = createGitHub({ fetch: async (u) => (String(u).endsWith('/admin/config.json') ? new Response(JSON.stringify(cfg)) : new Response('', { status: 404 })), location: { hostname: 'wedding.example.com', pathname: '/admin/' }, siteUrl: 'https://wedding.example.com/', storage: memoryStorage() });
  assert.deepEqual(await custom.detect(), { ...cfg, source: 'config' });

  // on GitHub Pages the address wins over config.json, which still supplies branch and path
  const both = createGitHub({ fetch: async () => new Response(JSON.stringify(cfg)), location: PAGE, siteUrl: 'https://kotha.github.io/wedding/', storage: memoryStorage() });
  assert.deepEqual(await both.detect(), { owner: 'kotha', repo: 'wedding', branch: 'main', path: 'docs/content.json', source: 'pages' });

  const none = createGitHub({ fetch: async () => new Response('{"owner":"","repo":""}'), location: { hostname: '127.0.0.1', pathname: '/admin/' }, siteUrl: 'http://127.0.0.1:4200/', storage: memoryStorage() });
  assert.equal(await none.detect(), null);
  assert.equal(none.configure({ owner: 'bad owner', repo: 'x' }).ok, false);
  assert.equal(none.configure({ owner: 'kotha', repo: 'wedding.git' }).ok, true);
  assert.deepEqual(await none.detect(), { owner: 'kotha', repo: 'wedding', branch: 'gh-pages', path: 'content.json', source: 'manual' });
  none.configure(null);
  assert.equal(await none.detect(), null);
});

test('connect: a good token is checked for reading and writing, and only then kept', async () => {
  const { gh, client, storage } = setup();
  assert.equal(client.isConnected(), false);
  const r = await client.connect(`  ${gh.token}\n`);
  assert.deepEqual(r, { ok: true, login: 'srinivas', repo: 'kotha/wedding', owner: 'kotha', name: 'wedding', branch: 'gh-pages', private: false, canWrite: true });
  assert.equal(client.isConnected(), true);
  assert.equal(gh.blobs, 1, 'write access was proven with one unreferenced blob');
  assert.equal(gh.commits, 0, 'connecting changes nothing on the site');
  assertTokenContained(gh, r);
  assert.ok(!JSON.stringify(storage.dump()).includes(gh.token), 'the token is not written to storage by github.js');
  // the same token on the same device is not probed again
  await client.connect(gh.token);
  assert.equal(gh.blobs, 1);
});

test('connect: something that is not a key is never sent anywhere', async () => {
  const { gh, client } = setup();
  for (const bad of ['', 'a-password-typed-by-mistake', 'ghp_short', 'github_pat_ with spaces']) {
    const r = await client.connect(bad);
    assert.deepEqual([r.ok, r.code], [false, 'bad-token']);
    assert.match(r.message, /does not look like a GitHub key/);
  }
  assert.equal(gh.requests.filter((q) => q.url.startsWith('https://api.github.com')).length, 0);
});

test('connect: bad token, missing repository, read-only token, missing branch, rate limit, network down, server error', async () => {
  const wrong = 'github_pat_' + 'Z9y8X7w6V5'.repeat(4);
  let s = setup();
  let r = await s.client.connect(wrong);
  assert.deepEqual([r.ok, r.code, r.status], [false, 'bad-token', 401]);
  assert.ok(!JSON.stringify(r).includes(wrong));
  assert.equal(s.client.isConnected(), false);

  s = setup(); s.gh.mode.noRepo = true;
  r = await s.client.connect(s.gh.token);
  assert.deepEqual([r.ok, r.code], [false, 'not-found']);

  s = setup(); s.gh.mode.readOnly = true;
  r = await s.client.connect(s.gh.token);
  assert.deepEqual([r.ok, r.code], [false, 'no-access']);
  assert.match(r.message, /Read and write/);
  assert.equal(s.client.isConnected(), false);

  s = setup({ fake: { branch: 'main' } });           // the site expects gh-pages, the repository only has main
  r = await s.client.connect(s.gh.token);
  assert.deepEqual([r.ok, r.code], [false, 'no-branch']);

  s = setup(); s.gh.mode.rateLimit = Math.floor(s.clock.now() / 1000) + 17 * 60;
  r = await s.client.connect(s.gh.token);
  assert.deepEqual([r.ok, r.code], [false, 'rate-limit']);
  assert.match(r.message, /about 17 minutes/);
  assert.equal(r.retryAt, s.gh.mode.rateLimit * 1000);

  s = setup(); s.gh.mode.secondary = true;
  r = await s.client.connect(s.gh.token);
  assert.deepEqual([r.ok, r.code], [false, 'rate-limit']);
  assert.match(r.message, /about 2 minutes/);

  s = setup(); s.gh.mode.offline = true;
  r = await s.client.connect(s.gh.token);
  assert.deepEqual([r.ok, r.code], [false, 'network']);
  assertTokenContained(s.gh, r);

  s = setup(); s.gh.mode.server = true;
  r = await s.client.connect(s.gh.token);
  assert.deepEqual([r.ok, r.code, r.status], [false, 'server', 503]);
  for (const x of [r]) assert.ok(x.message && !/\b(401|403|404|sha|JSON|HTTP)\b/.test(x.message), 'messages are plain words');
});

test('publish: creates the file, then updates it with its sha; Telugu survives the base64 round trip', async () => {
  const { gh, client, clock } = setup();
  assert.deepEqual([(await client.publish(TELUGU)).code], ['auth'], 'publishing needs a connection');
  await client.connect(gh.token);
  const steps = [];
  const first = await client.publish(TELUGU, { onStep: (s) => steps.push(s) });
  assert.equal(first.ok, true);
  assert.deepEqual(steps, ['read', 'write']);
  assert.equal(first.rev, 1);
  assert.equal(first.content.updatedAt, new Date(clock.now()).toISOString());
  assert.match(first.commitUrl, /^https:\/\/github\.com\/kotha\/wedding\/commit\//);
  const stored = JSON.parse(gh.files.get('content.json'));
  assert.deepEqual(stored.text, TELUGU.text, 'every character arrived intact');
  assert.equal(stored.rev, 1);
  assert.match(gh.lastCommit.message, /rev 1/);
  const put = gh.requests.filter((q) => q.method === 'PUT').pop();
  assert.equal(JSON.parse(put.body).sha, undefined, 'a new file is created without a sha');
  assert.equal(JSON.parse(put.body).branch, 'gh-pages');

  const second = await client.publish({ ...first.content, text: { ...TELUGU.text, 'hero/t:abc': 'మార్పు' } });
  assert.equal(second.ok, true);
  assert.equal(second.rev, 2);
  const put2 = gh.requests.filter((q) => q.method === 'PUT').pop();
  assert.ok(JSON.parse(put2.body).sha, 'an update carries the sha of the file it replaces');
  assert.equal(JSON.parse(gh.files.get('content.json')).text['hero/t:abc'], 'మార్పు');
  assert.deepEqual(await client.read(), JSON.parse(gh.files.get('content.json')));
  assertTokenContained(gh, first, second);
});

test('publish: someone else published in between → conflict with their copy; force overwrites', async () => {
  const { gh, client } = setup();
  await client.connect(gh.token);
  const mine = (await client.publish(TELUGU)).content;                         // rev 1
  const theirs = { ...mine, rev: 2, text: { 'hero/t:abc': 'theirs' } };
  gh.files.set('content.json', JSON.stringify(theirs));                         // another phone published rev 2
  const commits = gh.commits;
  const r = await client.publish({ ...mine, text: { 'hero/t:abc': 'mine' } });  // still based on rev 1
  assert.deepEqual([r.ok, r.code], [false, 'conflict']);
  assert.deepEqual(r.remote, theirs);
  assert.equal(gh.commits, commits, 'nothing was written');
  const forced = await client.publish({ ...mine, text: { 'hero/t:abc': 'mine' } }, { force: true });
  assert.equal(forced.ok, true);
  assert.equal(forced.rev, 3, 'the forced copy is newer than both');
  assert.equal(JSON.parse(gh.files.get('content.json')).text['hero/t:abc'], 'mine');
});

test('publish: a write that loses a race (409) is read again and reported as a conflict, not overwritten', async () => {
  const { gh, client } = setup();
  await client.connect(gh.token);
  const mine = (await client.publish(TELUGU)).content;
  gh.mode.raceOnce = true; gh.mode.raceText = JSON.stringify({ ...mine, rev: 5, text: { 'hero/t:abc': 'raced' } });
  const r = await client.publish({ ...mine, text: { 'hero/t:abc': 'mine' } });
  assert.deepEqual([r.ok, r.code], [false, 'conflict']);
  assert.equal(r.remote.rev, 5);
  assert.equal(JSON.parse(gh.files.get('content.json')).text['hero/t:abc'], 'raced');
});

test('publish: expired key, read-only key, rate limit, refusal, network down and server trouble', async () => {
  const cases = [
    [(gh) => { gh.token = 'github_pat_' + 'N3wT0k3nXx'.repeat(4); }, 'auth', /Connect GitHub again/],
    [(gh) => { gh.mode.readOnly = true; }, 'forbidden', /Read and write/],
    [(gh) => { gh.mode.rateLimit = 1800000000 + 300; }, 'rate-limit', /slow down/],
    [(gh) => { gh.mode.reject422 = true; }, 'invalid', /Nothing was changed/],
    [(gh) => { gh.mode.offline = true; }, 'network', /could not reach GitHub/],
    [(gh) => { gh.mode.server = true; }, 'server', /Try again/],
    [(gh) => { gh.mode.noRepo = true; }, 'not-found', /repository/],
  ];
  for (const [breakIt, code, words] of cases) {
    const { gh, client } = setup();
    const good = gh.token;
    await client.connect(good);
    breakIt(gh);
    const r = await client.publish(TELUGU);
    assert.deepEqual([r.ok, r.code], [false, code], code);
    assert.match(r.message, words);
    assert.ok(!JSON.stringify(r).includes(good), 'no token in the error');
    assert.equal(gh.files.has('content.json'), false, 'nothing was written');
  }
});

test('publish: a stored file whose reply was lost is success; one that cannot be checked is "unknown"', async () => {
  for (const how of ['dropped', '502']) {
    const { gh, client } = setup();
    await client.connect(gh.token);
    const real = gh.fetch; let lost = 0;
    const c2 = createGitHub({ fetch: async (u, i = {}) => { const r = await real(u, i); if (i.method === 'PUT' && !lost++) { if (how === '502') return new Response('{}', { status: 502 }); throw new TypeError('dropped'); } return r; }, location: PAGE, siteUrl: gh.site, storage: memoryStorage(), sleep: async () => {} });
    await c2.connect(gh.token);
    const r = await c2.publish(TELUGU);
    assert.deepEqual([r.ok, r.rev, gh.commits], [true, 1, 1], how);
  }
  // offline from the write on: say so, and let the next try find out that it is already there
  const { gh } = setup();
  let cut = false;
  const c3 = createGitHub({ fetch: async (u, i = {}) => { const r = cut ? null : await gh.fetch(u, i); if (i.method === 'PUT') cut = true; if (cut) throw new TypeError('offline'); return r; }, location: PAGE, siteUrl: gh.site, storage: memoryStorage(), sleep: async () => {} });
  await c3.connect(gh.token);
  const u = await c3.publish(TELUGU);
  assert.deepEqual([u.ok, u.code], [false, 'unknown']);
  assert.doesNotMatch(u.message, /Nothing was (changed|published)/);
  cut = false;
  const again = await c3.publish(TELUGU);
  assert.deepEqual([again.ok, again.already, again.rev, gh.commits], [true, true, 1, 1], 'not blamed on someone else, not written twice');
  // a write that really failed is not reported as unknown
  const no = setup(); await no.client.connect(no.gh.token);
  const f = createGitHub({ fetch: async (x, i = {}) => { if (i.method === 'PUT') return new Response('{}', { status: 500 }); return no.gh.fetch(x, i); }, location: PAGE, siteUrl: no.gh.site, storage: memoryStorage(), sleep: async () => {} });
  await f.connect(no.gh.token);
  assert.equal((await f.publish(TELUGU)).code, 'server');
  assert.equal((await f.putFile('admin/auth.json', '{}')).code, 'server');
});

test('publish: an unreadable published file is never written over unasked; a large one is read raw', async () => {
  const { gh, client } = setup({ fake: { files: { 'content.json': '{"rev": 7, "text": {' } } });
  await client.connect(gh.token);
  const r = await client.publish({ ...TELUGU, rev: 3 });
  assert.deepEqual([r.ok, r.code, gh.commits], [false, 'unreadable', 0]);
  assert.equal(await client.read(), null);
  assert.equal((await client.publish({ ...TELUGU, rev: 3 }, { force: true })).code, 'unreadable', 'force answers a conflict, not this');
  assert.equal((await client.publish({ ...TELUGU, rev: 3 }, { replace: true })).ok, true);
  // over 1 MB the JSON answer has no text: encoding "none"
  const big = setup({ fake: { files: { 'content.json': JSON.stringify({ v: 1, rev: 7, text: { 'hero/t:abc': 'theirs' } }) } } });
  const c = createGitHub({ fetch: async (u, i = {}) => { const raw = /raw/.test((i.headers || {}).Accept || ''); const x = await big.gh.fetch(u, i); if (!/contents\/content\.json/.test(String(u)) || (i.method || 'GET') !== 'GET') return x; const b = await x.json(); return raw ? new Response(Buffer.from(b.content, 'base64').toString()) : new Response(JSON.stringify({ ...b, encoding: 'none', content: '', size: 2e6 })); }, location: PAGE, siteUrl: big.gh.site, storage: memoryStorage(), sleep: async () => {} });
  await c.connect(big.gh.token);
  const k = await c.publish({ ...TELUGU, rev: 3 });
  assert.deepEqual([k.code, k.remoteRev], ['conflict', 7]);
});

test('publish: the same revision number from another history is a conflict, not a silent overwrite', async () => {
  const { gh, client } = setup({ fake: { files: { 'content.json': JSON.stringify({ v: 1, rev: 2, updatedAt: '2027-01-02T00:00:00.000Z', text: { 'hero/t:abc': 'theirs' } }) } } });
  await client.connect(gh.token);
  assert.equal((await client.publish({ ...TELUGU, rev: 2, updatedAt: '2027-01-01T00:00:00.000Z' })).code, 'conflict');
  assert.equal((await client.publish({ ...TELUGU, rev: 2, updatedAt: '2027-01-02T00:00:00.000Z' })).ok, true);
});

test('publish refuses things that are not an overlay', async () => {
  const { gh, client } = setup();
  await client.connect(gh.token);
  for (const bad of [null, 'text', []]) assert.equal((await client.publish(bad)).code, 'invalid');
});

test('publishFile: only the two admin files, last writer wins, unchanged text makes no commit; removeFile', async () => {
  const { gh, client } = setup();
  assert.equal((await client.putFile('admin/auth.json', '{}')).code, 'auth');
  await client.connect(gh.token);
  for (const p of ['index.html', 'js/main.js', '../x', 'admin/../index.html', 'content.json']) assert.equal((await client.publishFile(p, 'x')).code, 'invalid', p);
  const a = await client.publishFile('admin/vault.json', '{"v":1,"note":"తెలుగు"}\n');
  assert.equal(a.ok, true);
  assert.equal(gh.files.get('admin/vault.json'), '{"v":1,"note":"తెలుగు"}\n');
  const commits = gh.commits;
  const same = await client.publishFile('/admin/vault.json', '{"v":1,"note":"తెలుగు"}\n');
  assert.deepEqual([same.ok, same.unchanged], [true, true]);
  assert.equal(gh.commits, commits);
  gh.mode.raceOnce = true; gh.mode.raceText = 'someone else';
  const raced = await client.putFile('admin/vault.json', 'mine');
  assert.equal(raced.ok, true);
  assert.equal(gh.files.get('admin/vault.json'), 'mine');
  assert.equal((await client.removeFile('admin/vault.json')).ok, true);
  assert.equal(gh.files.has('admin/vault.json'), false);
  assert.deepEqual(await client.removeFile('admin/vault.json'), { ok: true, unchanged: true });
  assert.equal((await client.removeFile('index.html')).code, 'invalid');
  assertTokenContained(gh, a, raced);
});

test('read: through the API when connected, from the public site otherwise', async () => {
  const { gh, client } = setup();
  assert.deepEqual(await client.read(), {}, 'no content.json yet');
  gh.live.set('content.json', JSON.stringify({ v: 1, rev: 4, text: {} }));
  assert.equal((await client.read()).rev, 4);
  await client.connect(gh.token);
  gh.files.set('content.json', JSON.stringify({ v: 1, rev: 5, text: {} }));
  assert.equal((await client.read()).rev, 5, 'the repository copy is fresher than the cached site');
});

test('waitUntilLive: polls the public file until it shows the revision, with progress; stops on abort and timeout', async () => {
  const a = setup({ onSleep: (n, gh) => { if (n === 3) gh.live.set('content.json', JSON.stringify({ rev: 7 })); } });
  a.gh.live.set('content.json', JSON.stringify({ rev: 6 }));
  const ticks = [];
  assert.equal(await a.client.waitUntilLive(7, { onTick: (f, info) => ticks.push([Number(f.toFixed(2)), info.seenRev]) }), true);
  assert.deepEqual(ticks.map((t) => t[1]), [6, 6, 6, 7]);
  assert.equal(ticks.at(-1)[0], 1);
  assert.ok(ticks.slice(0, -1).every((t, i, arr) => t[0] < 1 && (i === 0 || t[0] >= arr[i - 1][0])), 'progress only moves forward and reaches 1 at the end');
  const polls = a.gh.requests.filter((q) => q.url.startsWith(a.gh.site));
  assert.equal(new Set(polls.map((q) => q.url)).size, polls.length, 'every poll has its own address, so no cache answers it');
  assert.ok(polls.every((q) => !q.headers.authorization));

  const ctl = new AbortController();
  const b = setup({ onSleep: (n) => { if (n === 2) ctl.abort(); } });
  assert.equal(await b.client.waitUntilLive(3, { signal: ctl.signal }), false);
  assert.equal(b.sleeps.length, 2);

  const c = setup();
  assert.equal(await c.client.waitUntilLive(3, { timeoutMs: 30000 }), false);
  assert.ok(c.sleeps.reduce((x, y) => x + y, 0) <= 30000);
});

test('links for the guide', async () => {
  const { client } = setup();
  await client.detect();
  const u = new URL(client.tokenUrl());
  assert.equal(u.origin + u.pathname, 'https://github.com/settings/personal-access-tokens/new');
  assert.equal(u.searchParams.get('contents'), 'write');
  assert.equal(u.searchParams.get('expires_in'), '90');
  assert.equal(new URL(client.tokenUrl({ until: new Date(1800000000000 + 98 * 864e5).toISOString().slice(0, 10) })).searchParams.get('expires_in'), '98');
  assert.equal(new URL(client.tokenUrl({ until: '2020-01-01' })).searchParams.get('expires_in'), '90');
  assert.equal(u.searchParams.get('target_name'), 'kotha');
  assert.equal(client.repoUrl(), 'https://github.com/kotha/wedding');
});

test('onConnect: follow-ups run after a successful connect only, and cannot break it', async () => {
  const { gh, client } = setup();
  let runs = 0;
  const off = client.onConnect(async () => { runs++; assert.equal(client.isConnected(), true); throw new Error('follow-up failed'); });
  assert.equal((await client.connect('github_pat_' + 'W0rngW0rng'.repeat(4))).ok, false);
  assert.equal(runs, 0);
  assert.equal((await client.connect(gh.token)).ok, true);
  assert.equal(runs, 1);
  off();
  await client.connect(gh.token);
  assert.equal(runs, 1);
});

test('a site that lives in a folder of the branch: the admin files are written beside content.json', async () => {
  const gh = fakeGitHub({ branch: 'main' });
  const cfg = { owner: 'kotha', repo: 'wedding', branch: 'main', path: 'docs/content.json' };
  const client = createGitHub({ fetch: async (u, init) => (String(u).endsWith('/admin/config.json') ? new Response(JSON.stringify(cfg)) : gh.fetch(u, init)), location: { hostname: 'wedding.example.com', pathname: '/admin/' }, siteUrl: 'https://wedding.example.com/', storage: memoryStorage() });
  assert.equal((await client.connect(gh.token)).ok, true);
  assert.equal((await client.publish(TELUGU)).ok, true);
  assert.equal((await client.publishFile('admin/vault.json', '{}')).ok, true);
  assert.deepEqual([...gh.files.keys()].sort(), ['docs/admin/vault.json', 'docs/content.json']);
  assert.equal((await client.removeFile('admin/vault.json')).ok, true);
  assert.deepEqual([...gh.files.keys()], ['docs/content.json']);
});
