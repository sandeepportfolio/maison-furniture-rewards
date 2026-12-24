// Offline browser QA: every request is fulfilled by a local file or explicit fixture.
// PLAYWRIGHT_MODULE=/installed/playwright node --test scripts/test-studio-booking-utm.cjs
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { before, after, test } = require('node:test');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'https://www.bookwithregent.com';
const publicDir = path.resolve(__dirname, '../public');
const files = new Map([
  ['/studio', 'studio.html'], ['/studio/book', 'studio-book.html'],
  ['/js/studio/booking-utm.js', 'js/studio/booking-utm.js'],
  ['/js/studio/privacy-return.js', 'js/studio/privacy-return.js'],
  ['/js/studio/meta-consent.js', 'js/studio/meta-consent.js'],
  ['/js/studio/demo.js', 'js/studio/demo.js'],
  ['/js/studio/hairline-kernel.js', 'js/studio/hairline-kernel.js'],
  ...['belt', 'layers', 'month'].map(name => [`/js/studio/figures/${name}.js`, `js/studio/figures/${name}.js`]),
]);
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
  browser = await chromium.launch({ ...(process.env.STUDIO_BROWSER_EXECUTABLE ? {executablePath:process.env.STUDIO_BROWSER_EXECUTABLE} : {channel:'chrome'}), timeout: 10000,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
});
after(async () => { if (browser) await browser.close(); });
const start = new Date(Date.now() + 2 * 86400000).toISOString().replace(/T.*/, 'T16:00:00.000Z');
const later = new Date(Date.parse(start) + 86400000).toISOString();
const end = new Date(Date.parse(start) + 1800000).toISOString();
async function run(options, fn) {
  const context = await browser.newContext({ serviceWorkers:'block', reducedMotion:'reduce', ...options.context });
  context.setDefaultTimeout(5000);
  const errors = [], external = [], posts = [];
  await context.route('**/*', async route => {
    const request = route.request(); const url = new URL(request.url());
    if (url.origin === origin && files.has(url.pathname)) {
      const file = path.join(publicDir, files.get(url.pathname));
      return route.fulfill({ path:file, contentType:file.endsWith('.html')?'text/html':'application/javascript' });
    }
    if (url.origin === origin && url.pathname === '/api/studio/demo/slots') {
      return route.fulfill({contentType:'application/json',body:JSON.stringify({requestKey:require('node:crypto').randomUUID(),requestKeyExpiresAt:Date.now()+120000,slots:[start,new Date(Date.parse(start)+1800000).toISOString(),later]})});
    }
    if (url.origin === origin && url.pathname === '/api/studio/demo/bookings') {
      posts.push(request.postDataJSON());
      if(options.reply) return options.reply(route, request);
      return route.fulfill({contentType:'application/json',body:JSON.stringify({state:'accepted',start,end,timeZone:posts.at(-1).timeZone})});
    }
    // The unchanged landing page's legacy font/image requests are blocked too.
    if(options.landing && ['image','stylesheet','font'].includes(request.resourceType())) return route.abort();
    if (url.origin !== origin) external.push(url.origin);
    return route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  try { await fn(page,posts); assert.deepEqual(errors,[]); assert.deepEqual(external,[], 'no external requests'); }
  finally { await context.close(); }
}
async function fill(page) {
  await page.getByLabel('Name',{exact:true}).fill('Ada Lovelace');
  await page.getByLabel('Email',{exact:true}).fill('ada@example.invalid');
}
async function pick(page) { await page.locator('#times input').first().check(); }
for (const [label,search,expected] of cases) {
  test('single-submit attribution: '+label, async () => {
    await run({}, async (page,posts) => {
      await page.goto(origin+'/studio/book'+search);
      await fill(page); await pick(page);
      await page.getByRole('button',{name:'Book my demo',exact:true}).click();
      await page.getByText('Your demo is booked.',{exact:false}).waitFor();
      assert.deepEqual(posts[0].attribution,expected);
      assert.equal(page.url(),origin+'/studio/book'+(Object.keys(expected).length?'?'+new URLSearchParams(expected):''));
      assert.equal(await page.locator('iframe').count(),0);
      assert.equal(await page.locator('form').count(),1);
    });
  });
}
test('Studio links preserve only existing safe tags', async () => {
  await run({landing:true}, async page => {
    await page.goto(origin+'/studio?utm_source=regent_qa&email=private%40example.invalid&fbclid=discard');
    const links=await page.locator('a').evaluateAll(nodes=>nodes.map(a=>a.getAttribute('href')).filter(h=>h?.startsWith('/studio/book')));
    assert.equal(links.length,3); assert.ok(links.every(h=>h==='/studio/book?utm_source=regent_qa'));
  });
});
test('name/email/time required including Enter, optional description empty, date and zone clear selection', async () => {
  await run({}, async (page,posts) => {
    await page.goto(origin+'/studio/book');
    const button=page.getByRole('button',{name:'Book my demo',exact:true});
    assert.equal(await button.isDisabled(),true);
    await page.getByLabel('Name',{exact:true}).press('Enter'); assert.equal(posts.length,0);
    await fill(page); assert.equal(await button.isDisabled(),true);
    await pick(page); assert.equal(await button.isEnabled(),true);
    await page.locator('#days input').last().check(); assert.equal(await button.isDisabled(),true);
    await pick(page); await page.getByLabel('Time zone',{exact:true}).selectOption('UTC');
    assert.equal(await button.isDisabled(),true);
    await pick(page); await page.getByLabel('Email',{exact:true}).fill('invalid'); assert.equal(await button.isDisabled(),true);
    await page.getByLabel('Email',{exact:true}).press('Enter'); assert.equal(posts.length,0);
  });
});
test('race preserves answers, clears stale selection and requires a new selection', async () => {
  await run({reply:route=>route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({state:'conflict'})})}, async (page,posts) => {
    await page.goto(origin+'/studio/book'); await fill(page); await pick(page);
    await page.getByRole('button',{name:'Book my demo',exact:true}).click();
    await page.getByText('That time is no longer available.',{exact:false}).waitFor();
    assert.equal(await page.getByLabel('Name',{exact:true}).inputValue(),'Ada Lovelace');
    assert.equal(await page.locator('#times input:checked').count(),0);
    assert.equal(await page.getByRole('button',{name:'Book my demo',exact:true}).isDisabled(),true);
    assert.equal(posts.length,1);
  });
});
for(const mode of ['uncertain','network','malformed']) test('no confirmation and persistent duplicate lock on '+mode, async () => {
  await run({reply:route=>mode==='network'?route.abort():route.fulfill({status:mode==='uncertain'?503:200,contentType:'application/json',body:JSON.stringify(mode==='malformed'?{state:'accepted',start}:{state:'uncertain'})})}, async(page,posts)=>{
    await page.goto(origin+'/studio/book'); await fill(page); await pick(page);
    await page.getByRole('button',{name:'Book my demo',exact:true}).click();
    await page.getByText('Check your email',{exact:false}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Book my demo',exact:true}).isDisabled(),true);
    assert.equal(await page.getByText('Your demo is booked.',{exact:false}).count(),0);
    await page.reload(); await page.getByText('Check your email',{exact:false}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Book my demo',exact:true}).isDisabled(),true); assert.equal(posts.length,1);
  });
});
for(const width of [320,375,390,430,768,820,1024,1440,1920]) test('responsive single form at '+width,async()=>{
  await run({context:{viewport:{width,height:1000}}},async page=>{
    await page.goto(origin+'/studio/book'); await page.locator('#times input').first().waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
    assert.equal(await page.locator('form').count(),1);
    await fill(page); await pick(page);
    await page.getByLabel('What are you trying to build?',{exact:false}).click();
    await page.keyboard.press('Tab');
    assert.equal(await page.getByRole('button',{name:'Book my demo',exact:true}).evaluate(el=>el===document.activeElement),true);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.activeElement).outlineStyle !== 'none'),true);
  });
});
test('query cleanup keeps fragment and existing history state',async()=>{
  await run({},async page=>{
    await page.addInitScript(()=>history.replaceState({studioQa:true},''));
    await page.goto(origin+'/studio/book?other=private&utm_source=regent_qa#calendar');
    await page.locator('#times input').first().waitFor();
    assert.equal(page.url(),origin+'/studio/book?utm_source=regent_qa#calendar');
    assert.deepEqual(await page.evaluate(()=>history.state),{studioQa:true});
  });
});
for(const mode of ['throws','no-op'])test('history cleanup '+mode+' fails closed without a vendor fallback',async()=>{
  await run({},async(page,posts)=>{
    await page.addInitScript(mode=>{history.replaceState=()=>{if(mode==='throws')throw new DOMException('Denied','SecurityError');};},mode);
    await page.goto(origin+'/studio/book?private=discard&utm_source=regent_qa');
    await page.getByText('Booking is unavailable in this browser.',{exact:false}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Book my demo',exact:true}).isDisabled(),true);
    assert.equal(await page.locator('iframe').count(),0);assert.equal(posts.length,0);
  });
});
test('JavaScript disabled offers support without another booking form or external calendar',async()=>{
  await run({context:{javaScriptEnabled:false,viewport:{width:390,height:844}}},async(page,posts)=>{
    await page.goto(origin+'/studio/book');
    assert.equal(await page.getByRole('button',{name:'Book my demo',exact:true}).isDisabled(),true);
    assert.equal(await page.locator('noscript p').isVisible(),true);
    assert.ok((await page.locator('noscript p').innerText()).includes('Enable JavaScript'));
    assert.equal(await page.locator('noscript a').isVisible(),true);
    assert.equal(await page.locator('noscript a').getAttribute('href'),'mailto:hello@bookwithregent.com');
    assert.equal(await page.locator('form').count(),1);assert.equal(await page.locator('iframe').count(),0);assert.equal(posts.length,0);
    assert.equal(await page.locator('a[href*="cal.com"]').count(),0);
  });
});
