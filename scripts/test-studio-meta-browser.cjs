'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const crypto=require('node:crypto');
const fs=require('node:fs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
let browser;
before(async()=>{browser=await chromium.launch({...(process.env.STUDIO_BROWSER_EXECUTABLE?{executablePath:process.env.STUDIO_BROWSER_EXECUTABLE}:{channel:'chrome'}),args:['--host-resolver-rules=MAP * ~NOTFOUND'],timeout:10000});});
after(async()=>{await browser?.close();});
const origin='https://www.bookwithregent.com';
const paid='?utm_source=facebook&utm_medium=paid_social&utm_campaign=studio_five_1220&fbclid=AbC_123-click';
async function fixture(options={},fn) {
  const context=await browser.newContext({viewport:{width:options.width||375,height:900},serviceWorkers:'block'});context.setDefaultTimeout(2000);
  const calls=[],external=[],errors=[];const start=new Date(Date.now()+2*86400000).toISOString(),reference=crypto.randomUUID();
  await context.addInitScript(({gpc,optout,deny})=>{
    Object.defineProperty(navigator,'globalPrivacyControl',{get:()=>gpc});
    if(optout)localStorage.setItem('regent-studio-meta-opt-out','1');
    if(deny)Object.defineProperty(window,'localStorage',{get(){throw Error('denied');}});
  },{gpc:options.gpc||false,optout:options.optout||false,deny:options.deny||false});
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origin){external.push(req.url());return route.abort();}
    if(url.pathname==='/api/studio/demo/slots')return route.fulfill({json:{slots:[start],requestKey:crypto.randomUUID(),requestKeyExpiresAt:Date.now()+120000}});
    if(url.pathname==='/api/studio/demo/bookings') {
      calls.push({path:url.pathname,body:req.postDataJSON(),headers:req.headers()});
      if(options.bookingFailure)return route.fulfill({status:503,json:{state:'uncertain'}});
      return route.fulfill({json:{state:'accepted',start,end:new Date(Date.parse(start)+1800000).toISOString(),timeZone:req.postDataJSON().timeZone,...(options.ineligible?{}:{metaConsent:{reference,expiresAt:Date.now()+300000}})}});
    }
    if(url.pathname==='/api/studio/demo/meta-consent') {
      calls.push({path:url.pathname,body:req.postDataJSON(),headers:req.headers()});
      if(options.measurementFailure)return route.fulfill({status:503,json:{state:'unavailable'}});
      return route.fulfill({json:{state:req.postDataJSON().decision==='share'?'shared':'withdrawn'}});
    }
    const file=url.pathname==='/studio/book'?'studio-book.html':url.pathname==='/studio/privacy'?'studio-privacy.html':url.pathname.startsWith('/js/studio/')?url.pathname.slice(1):null;
    if(file==='studio-book.html')return route.fulfill({body:fs.readFileSync(path.join(__dirname,'../public',file),'utf8').replace('id="studio-meta-availability" content="disabled"','id="studio-meta-availability" content="'+(options.disabled?'disabled':'enabled')+'"'),contentType:'text/html'});
    if(file)return route.fulfill({path:path.join(__dirname,'../public',file),contentType:file.endsWith('.html')?'text/html':'application/javascript'});
    external.push(req.url());return route.abort();
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  async function book() {await page.locator('#name').fill('Customer Fixture');await page.locator('#email').fill('customer@example.com');await page.locator('#times input').first().check();await page.locator('#submit').click();await page.waitForFunction(()=>document.getElementById('status').textContent.includes('Your demo is booked'));}
  try {await fn({page,book,calls,context});assert.deepEqual(external,[]);assert.deepEqual(errors,[]);} finally {await context.close();}
}
for(const width of [320,375,1440])test('no tracking before explicit post-confirmation action; keyboard consent at '+width,async()=>{
  await fixture({width},async({page,book,calls,context})=>{
    await page.goto(origin+'/studio/book'+paid);assert.equal(await page.locator('#meta-consent').isVisible(),false);assert.equal(calls.length,0);
    await book();assert.equal(calls.length,1);assert.equal(JSON.stringify(calls).includes('fbclid'),false);assert.equal(await page.locator('#meta-consent').isVisible(),true);
    assert.match(await page.locator('#meta-consent').innerText(),/optional|Optional/);assert.equal(await page.locator('#meta-share').getAttribute('type'),'button');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.locator('#meta-share').focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>document.getElementById('meta-status').textContent.includes('Shared once'));
    await page.locator('#meta-share').dispatchEvent('click');assert.equal(calls.length,2);
    const consent=calls[1];assert.equal(consent.body.decision,'share');assert.equal(consent.body.fbclid,'AbC_123-click');assert.ok(Number.isSafeInteger(consent.body.landingAt));
    assert.doesNotMatch(JSON.stringify(consent.body),/Customer|example|notes|start|https/);assert.ok(consent.headers['idempotency-key']);assert.equal(await page.evaluate(()=>location.search.includes('fbclid')),false);
    assert.deepEqual(await context.cookies(),[]);assert.doesNotMatch(await page.evaluate(()=>JSON.stringify({...localStorage,...sessionStorage})),/AbC_123-click/);
    await page.locator('#meta-withdraw').click();assert.equal(await page.evaluate(()=>localStorage.getItem('regent-studio-meta-opt-out')),'1');assert.match(await page.locator('#meta-status').innerText(),/cannot recall/);
    await page.screenshot({path:path.join('/private/tmp','studio-meta-'+width+'.png'),fullPage:true});
  });
});
for(const options of [{disabled:true},{gpc:true},{optout:true},{deny:true},{ineligible:true},{search:'?utm_source=regent_qa&fbclid=valid'},{search:'?utm_source=facebook&utm_medium=paid_social&fbclid=bad.id'},{search:paid+'&fbclid=duplicate'},{search:paid.replace('studio_five_1220','unsupported')},{search:''}])test('booking stays independent and consent hidden '+JSON.stringify(options),async()=>{
  await fixture(options,async({page,book,calls})=>{await page.goto(origin+'/studio/book'+(options.search??paid));await book();assert.equal(await page.locator('#meta-consent').isVisible(),false);assert.equal(calls.length,1);});
});
test('decline clears click and persists opt-out without sending click data',async()=>{
  await fixture({},async({page,book,calls})=>{await page.goto(origin+'/studio/book'+paid);await book();await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/studio/demo/meta-consent')),page.locator('#meta-decline').click()]);assert.equal(calls.length,2);assert.equal(calls[1].body.decision,'decline');assert.equal(calls[1].body.fbclid,undefined);assert.equal(await page.evaluate(()=>location.search.includes('fbclid')),false);assert.equal(await page.locator('#meta-consent').isVisible(),false);});
});
test('optional failure cannot undo or retry booking; no offer for uncertain booking',async()=>{
  await fixture({measurementFailure:true},async({page,book,calls})=>{await page.goto(origin+'/studio/book'+paid);await book();await page.locator('#meta-share').click();await page.waitForFunction(()=>document.getElementById('meta-status').textContent.includes('could not confirm'));assert.match(await page.locator('#status').innerText(),/Your demo is booked/);await page.locator('#meta-share').dispatchEvent('click');assert.equal(calls.length,2);assert.equal(await page.locator('#submit').isDisabled(),true);});
  await fixture({bookingFailure:true},async({page,calls})=>{await page.goto(origin+'/studio/book'+paid);await page.locator('#name').fill('Customer');await page.locator('#email').fill('customer@example.com');await page.locator('#times input').first().check();await page.locator('#submit').click();await page.waitForFunction(()=>document.getElementById('status').textContent.includes('Check your email'));assert.equal(await page.locator('#meta-consent').isVisible(),false);assert.equal(calls.length,1);});
});
test('privacy controls opt out locally; clearing opt-out never grants consent',async()=>{
  await fixture({},async({page,calls})=>{await page.goto(origin+'/studio/privacy');await page.locator('#meta-opt-out').click();assert.equal(await page.evaluate(()=>localStorage.getItem('regent-studio-meta-opt-out')),'1');await page.locator('#meta-clear-opt-out').click();assert.equal(await page.evaluate(()=>localStorage.getItem('regent-studio-meta-opt-out')),null);assert.equal(calls.length,0);assert.match(await page.locator('body').innerText(),/Global Privacy Control/);});
});
