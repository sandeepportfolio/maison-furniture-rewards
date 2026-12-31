// node --test scripts/test-studio-moved.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { movedTo, mountStudioMoved } = require('../studio-moved');

test('every old page has its new address, with the campaign labels', () => {
  for (const [from, to] of [
    ['/studio', '/'], ['/studio/', '/'], ['/Studio', '/'], ['/studio?utm_source=meta', '/?utm_source=meta'],
    ['/studio/book', '/book'], ['/studio/book/?utm_source=meta&fbclid=a%2Fb', '/book?utm_source=meta&fbclid=a%2Fb'],
    ['/studio/demo', '/book'], ['/book-demo?x=1', '/book?x=1'], ['/studio-book.html', '/book'], ['/studio.html', '/'],
    ['/studio/privacy', '/privacy'], ['/studio/assets', '/assets'], ['/studio/assets/flat/', '/assets/flat'],
    ['/studio/assets/r/registry.json', '/assets/r/registry.json'],
  ]) assert.equal(movedTo(from), 'https://regentstudio.dev' + to, from);
});

test('what the new site and its emails use stays here, and nobody is sent elsewhere', () => {
  for (const url of ['/', '/api/studio/demo/slots', '/api/studio/demo/bookings', '/studio/emails/studio-build-v2.gif',
    '/studio/emails/preview/BOOKING_CREATED', '/images/studio/regent-studio-mark.png', '/studio/assetsx', '/studios',
    '/management', '//evil.example/studio', '/constructor', '/__proto__']) assert.equal(movedTo(url), null, url);
  for (const url of ['/studio/assets//evil.example', '/studio/assets/@evil.example', '/studio/assets/..%2f..'])
    assert.equal(new URL(movedTo(url)).origin, 'https://regentstudio.dev', url);
});

test('over http', async t => {
  const app = express();
  mountStudioMoved(app);
  app.use((req, res) => res.status(200).send('here'));
  const server = app.listen(0);
  t.after(() => server.close());
  const ask = (url, method = 'GET') => fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, redirect: 'manual' });
  const page = await ask('/studio/book?utm_source=meta');
  assert.deepEqual([page.status, page.headers.get('location')], [301, 'https://regentstudio.dev/book?utm_source=meta']);
  assert.equal((await ask('/studio/assets/mcp', 'POST')).status, 308);
  assert.equal((await ask('/api/studio/demo/bookings', 'POST')).status, 200);
});

test('no page here links to the old ones, and the menus open Regent Studio in a new tab', () => {
  const root = path.join(__dirname, '..');
  const pages = dir => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.html') && !/^studio/.test(f)).map(f => `${dir}/${f}`);
  let links = 0;
  // site-pages.js holds the one menu and footer that the pages in views/ share.
  for (const file of [...pages('public'), ...pages('views'), 'site-pages.js']) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    assert.doesNotMatch(html, /href="(?:https:\/\/www\.bookwithregent\.com)?\/studio(?:\/book|\/privacy|\/assets)?"/, file);
    for (const [tag] of html.matchAll(/<a [^>]*href="https:\/\/regentstudio\.dev[^"]*"[^>]*>/g)) {
      assert.match(tag, /target="_blank"/, file); assert.match(tag, /rel="noopener"/, file); links++;
    }
  }
  assert.match(fs.readFileSync(path.join(root, 'site-pages.js'), 'utf8'), /regentstudio\.dev/);
  assert.ok(links >= 4, String(links));
});
