// Chromium QA: use installed Playwright and a saved copy of the public Cal.com embed loader.
// PLAYWRIGHT_MODULE=/absolute/path/to/playwright CAL_EMBED_JS=/absolute/path/to/embed.js \
//   node --test scripts/test-studio-booking-utm.cjs
// All page requests are intercepted; no real Cal.com scheduling page or backend is contacted.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { before, after, test } = require('node:test');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const origin = 'https://studio-utm-qa.test';
const cal = 'https://cal.com/regentstudio/demo';
const engine = 'https://app.cal.com';
const embed = engine + '/regentstudio/demo/embed';
const loader = engine + '/embed/embed.js';
const fixture = fs.readFileSync(process.env.CAL_EMBED_JS);
const publicDir = path.resolve(__dirname, '../public');
const files = new Map([
  ['/studio', 'studio.html'],
  ['/studio/book', 'studio-book.html'],
  ['/js/studio/booking-utm.js', 'js/studio/booking-utm.js'],
  ['/js/studio/hairline-kernel.js', 'js/studio/hairline-kernel.js'],
  ...['belt', 'layers', 'month'].map(name => [`/js/studio/figures/${name}.js`, `js/studio/figures/${name}.js`]),
]);
const iframeDefaults = {
  layout: 'month_view', theme: 'light', embedType: 'inline', 'ui.color-scheme': 'light', embed: 'studio',
};
const configDefaults = { layout: 'month_view', theme: 'light' };
const allTags = {
  utm_source: 'regent_qa', utm_medium: 'test', utm_campaign: 'booking_readback',
  utm_content: 'Demo-CTA_7', utm_term: 'd'.repeat(64),
};
const allQuery = '?' + new URLSearchParams(allTags);
const cases = [
  ['no tags', '', {}],
  ['all five known tags including the length boundary', allQuery, allTags],
  ['duplicate and encoded duplicate keys are dropped individually',
    '?utm_source=one&%75tm_source=two&utm_medium=test&utm_medium=test&utm_campaign=kept', { utm_campaign: 'kept' }],
  ['empty, whitespace, bad escape, control and oversized values',
    '?utm_source=&utm_medium=two+words&utm_campaign=%E0%A4%A&utm_content=desktop%0A&utm_term=' + 'd'.repeat(65), {}],
  ['unknown, personal-data, click-ID and token parameters',
    '?utm_source=allowed&UTM_MEDIUM=wrong&utm_extra=x&name=QA&email=qa%40example.invalid&notes=private&phone=5550100&fbclid=qa&gclid=qa&token=discard&forwardQueryParams=true&layout=other',
    { utm_source: 'allowed' }],
  ['URL-shaped, markup and nested query values cannot change destinations',
    '?utm_source=https%3A%2F%2Fexample.invalid%2F&utm_medium=%2F%2Fexample.invalid&utm_campaign=demo%26name%3DQA&utm_content=%3Cb%3Etest%3C%2Fb%3E&redirect=https%3A%2F%2Fexample.invalid&utm_term=retained',
    { utm_term: 'retained' }],
  ['vendor debug query is removed before the loader runs',
    '?cal.embed.logging=1&utm_source=regent_qa', { utm_source: 'regent_qa' }],
  ['encoded vendor debug key is removed before the loader runs',
    '?cal%2Eembed%2Elogging=1&utm_source=regent_qa', { utm_source: 'regent_qa' }],
  ['debug-looking text in a discarded value cannot enable parent logging',
    '?other=cal.embed.logging=1&utm_source=regent_qa', { utm_source: 'regent_qa' }],
];
let browser;
before(async () => {
  browser = await chromium.launch({ channel: 'chrome', timeout: 10000,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
  console.log('Chrome ' + browser.version());
});
after(async () => { if (browser) await browser.close(); });

async function run(options, fn) {
  const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', ...options.context });
  context.setDefaultTimeout(5000);
  const errors = [];
  const parentLogs = [];
  const unexpected = [];
  let release;
  const loaderGate = new Promise(resolve => { release = resolve; });
  try {
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() !== 'GET') {
        unexpected.push('non-GET request');
        return route.abort();
      }
      if (url.origin === origin && files.has(url.pathname)) {
        const file = path.join(publicDir, files.get(url.pathname));
        if (!fs.existsSync(file)) return route.fulfill({ status: 404 });
        return route.fulfill({ path: file, contentType: file.endsWith('.html') ? 'text/html' : 'application/javascript' });
      }
      if (url.href === loader) {
        if (options.blockEmbed) return route.abort();
        await loaderGate;
        return route.fulfill({ contentType: 'application/javascript', body: fixture });
      }
      if (url.origin + url.pathname === embed || url.origin + url.pathname === cal) {
        return route.fulfill({ contentType: 'text/html', body: '<h1>Offline calendar</h1>' });
      }
      if (['image', 'stylesheet', 'font', 'media'].includes(request.resourceType())) return route.abort();
      unexpected.push('unexpected ' + request.resourceType() + ' request: ' + url.origin + url.pathname);
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'log' && message.text().startsWith('Parent:')) parentLogs.push('Cal parent log');
    });
    await fn(page, release);
    assert.deepEqual(errors, [], 'no uncaught page errors');
    assert.deepEqual(parentLogs, [], 'no vendor parent debug logs');
    assert.deepEqual(unexpected, [], 'no unapproved requests');
  } finally {
    release();
    await context.close();
  }
}

function urlParams(raw, destination) {
  const url = new URL(raw);
  assert.equal(url.origin + url.pathname, destination);
  assert.equal(url.username + url.password + url.hash, '');
  return [...url.searchParams].sort();
}

function checkUrl(raw, destination, expected) {
  assert.deepEqual(urlParams(raw, destination), Object.entries(expected).sort());
}

function fallback(page) { return page.getByRole('link', { name: /Open the booking calendar directly/ }); }

async function checkBooking(page, release, expected) {
  const config = await page.evaluate(() => Array.from(window.Cal.ns.studio.q).find(args => args[0] === 'inline')[1]);
  const request = page.waitForRequest(r => r.url().startsWith(embed + '?') && r.resourceType() === 'document');
  release();
  const frameUrl = (await request).url();
  assert.equal(await page.locator('#calInline iframe').getAttribute('src'), frameUrl);
  assert.equal(await fallback(page).isVisible(), true);
  assert.deepEqual({
    directLink: urlParams(await fallback(page).getAttribute('href'), cal),
    inlineCall: config,
    iframeRequest: urlParams(frameUrl, embed),
  }, {
    directLink: Object.entries(expected).sort(),
    inlineCall: { elementOrSelector: '#calInline', calLink: 'regentstudio/demo', config: { ...configDefaults, ...expected } },
    iframeRequest: Object.entries({ ...iframeDefaults, ...expected }).sort(),
  });
}

for (const [label, search, expected] of cases) {
  test('booking page: ' + label, async () => run({}, async (page, release) => {
    await page.goto(origin + '/studio/book' + search, { waitUntil: 'domcontentloaded' });
    const query = new URLSearchParams(expected).toString();
    const expectedUrl = origin + '/studio/book' + (query ? '?' + query : '');
    await checkBooking(page, release, expected);
    assert.equal(page.url(), expectedUrl, 'only validated UTMs remain on the booking page');
  }));
}

test('Studio entry: only all three booking links carry allowed tags; real CTA reaches the booking page', async () => {
  await run({}, async (page, release) => {
    const search = '?utm_source=regent_qa&utm_medium=test&utm_campaign=booking_readback&utm_campaign=other&email=qa%40example.invalid';
    const expected = { utm_source: 'regent_qa', utm_medium: 'test' };
    const links = () => page.locator('a').evaluateAll(anchors => anchors.map(a => ({ href: a.href, raw: a.getAttribute('href') })));
    const isBooking = ({ href }) => new URL(href).origin + new URL(href).pathname === origin + '/studio/book';
    const otherHrefs = anchors => anchors.filter(link => !isBooking(link)).map(link => link.raw);
    await page.goto(origin + '/studio');
    const baseline = await links();
    assert.deepEqual(baseline.filter(isBooking).map(link => link.raw), Array(3).fill('/studio/book'));
    await page.goto(origin + '/studio' + search);
    const tagged = await links();
    const bookingLinks = tagged.filter(isBooking);
    assert.equal(bookingLinks.length, 3);
    for (const { href } of bookingLinks) checkUrl(href, origin + '/studio/book', expected);
    assert.ok(tagged.some(({ raw }) => raw === '/studio/privacy'));
    // Fragment-only links inherit the current document URL when resolved; their attributes must not change.
    assert.deepEqual(otherHrefs(tagged), otherHrefs(baseline));
    await page.getByRole('link', { name: 'Schedule a demo call' }).click({ noWaitAfter: true });
    await page.waitForURL(url => url.pathname === '/studio/book', { waitUntil: 'domcontentloaded' });
    checkUrl(page.url(), origin + '/studio/book', expected);
    await checkBooking(page, release, expected);
  });
});

const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
test('booking query cleanup preserves the calendar fragment and current history state', async () => {
  await run({}, async (page, release) => {
    await page.addInitScript(() => history.replaceState({ studioQa: true }, ''));
    await page.goto(origin + '/studio/book?other=ignored&utm_source=regent_qa#calendar', { waitUntil: 'domcontentloaded' });
    await checkBooking(page, release, { utm_source: 'regent_qa' });
    assert.equal(page.url(), origin + '/studio/book?utm_source=regent_qa#calendar');
    assert.deepEqual(await page.evaluate(() => history.state), { studioQa: true });
  });
});

for (const mode of ['throws', 'no-op']) {
  test(`mobile tagged fallback works without loading Cal when history cleanup ${mode}`, async () => {
    await run({ context: mobile }, async (page, release) => {
      await page.addInitScript(mode => {
        history.replaceState = () => {
          if (mode === 'throws') throw new DOMException('Synthetic history denial', 'SecurityError');
        };
      }, mode);
      let vendorLoads = 0;
      page.on('request', request => { if (request.url() === loader) vendorLoads++; });
      release();
      await page.goto(origin + '/studio/book?utm_source=regent_qa&cal.embed.logging=1');
      assert.equal(vendorLoads, 0, 'Cal loader was never requested');
      await page.getByText('The calendar could not load here.').waitFor();
      assert.equal(await page.locator('#calInline iframe').count(), 0);
      const link = fallback(page);
      assert.equal(await link.isVisible(), true);
      const expected = { utm_source: 'regent_qa' };
      checkUrl(await link.getAttribute('href'), cal, expected);
      await link.tap();
      await page.getByRole('heading', { name: 'Offline calendar' }).waitFor();
      checkUrl(page.url(), cal, expected);
      assert.equal(vendorLoads, 0);
    });
  });
}

for (const javaScriptEnabled of [true, false]) {
  test(javaScriptEnabled ? 'mobile fallback works with embed loader blocked' : 'mobile static fallback works with JavaScript disabled', async () => {
    await run({ blockEmbed: true, context: { ...mobile, javaScriptEnabled } }, async page => {
      await page.goto(origin + '/studio/book?utm_source=regent_qa');
      if (javaScriptEnabled) await page.getByText('The calendar could not load here.').waitFor();
      assert.equal(await page.locator('#calInline iframe').count(), 0);
      const link = fallback(page);
      assert.equal(await link.isVisible(), true);
      const box = await link.boundingBox();
      assert.ok(box && box.y >= 0 && box.y + box.height <= mobile.viewport.height, 'fallback visible above fold');
      const expected = javaScriptEnabled ? { utm_source: 'regent_qa' } : {};
      checkUrl(await link.getAttribute('href'), cal, expected);
      await link.tap();
      await page.getByRole('heading', { name: 'Offline calendar' }).waitFor();
      checkUrl(page.url(), cal, expected);
    });
  });
}
