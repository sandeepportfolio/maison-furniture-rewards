// Static guard complements browser QA; no network or production server.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const crypto=require('node:crypto');
const html=fs.readFileSync(require('node:path').join(__dirname,'../public/studio-book.html'),'utf8');
test('single form and no provider embed, external scripts or booking escape hatch',()=>{
  assert.equal((html.match(/<form\b/g)||[]).length,1);
  assert.doesNotMatch(html,/<iframe|app\.cal\.com|https:\/\/cal\.com|fonts\.googleapis|<script(?![^>]*src=)/);
  assert.match(html,/Book my demo/);
  assert.doesNotMatch(html,/Design preview|December 2026|Every day from 10/);
});

test('errors remain outside labels and no-JS form cannot leak a native GET',()=>{
  for(const id of ['name','email','notes']) {
    assert.match(html,new RegExp('aria-describedby="'+id+'-error"'));
    assert.match(html,new RegExp('</label><span id="'+id+'-error"'));
  }
  assert.match(html,/form-action 'none'/);assert.match(html,/<form[^>]*method="post"/);
  assert.match(html,/<fieldset[^>]*id="details" disabled/);
  assert.match(html,/<noscript>.*mailto:hello@bookwithregent.com.*<\/noscript>/);
});

test('availability recovery is beside the live error, keyboard native, and outside disabled details',()=>{
  const calendar=html.slice(html.indexOf('<div class="book"'),html.indexOf('<fieldset class="details"'));
  assert.match(calendar,/<div class="calendar-feedback">\s*<p id="calendar-status"[^>]*role="status"[^>]*>/);
  assert.match(calendar,/<div id="times-recovery" class="times-recovery" hidden>/);
  assert.match(calendar,/<button id="retry-times" type="button" aria-describedby="calendar-status">Retry times<\/button>/);
  assert.match(calendar,/<a href="mailto:hello@bookwithregent\.com">Contact support<\/a>/);
});

// Optional real-browser checks use an already installed module/executable only.
// All navigation and fetches are fulfilled from local files/fixtures; no sockets.
const browserTest=process.env.PLAYWRIGHT_MODULE?test:test.skip;
let browser;
if(process.env.PLAYWRIGHT_MODULE) {
  const {chromium}=require(process.env.PLAYWRIGHT_MODULE);
  before(async()=>{
    browser=await chromium.launch({...(process.env.STUDIO_BROWSER_EXECUTABLE?{executablePath:process.env.STUDIO_BROWSER_EXECUTABLE}:{channel:'chrome'}),timeout:10000,args:['--host-resolver-rules=MAP * ~NOTFOUND']});
  });
  after(async()=>{await browser?.close();});
}
const origin='https://www.bookwithregent.com';
const start=new Date(Date.now()+2*86400000).toISOString().replace(/T.*/,'T16:00:00.000Z');
const next=new Date(Date.parse(start)+86400000).toISOString();
const unsafe='<img src=x onerror="window.unsafeRendered=true">PRIVATE_UPSTREAM_DETAIL';
function available(slots=[start,next]) {
  return {requestKey:crypto.randomUUID(),requestKeyExpiresAt:Date.now()+120000,slots,error:unsafe,supportUrl:'https://example.invalid'};
}
async function offlinePage(width,reply,fn) {
  const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
  context.setDefaultTimeout(3000);
  const gets=[],posts=[],unexpected=[],errors=[];
  const files=new Map([['/studio/book','studio-book.html'],['/js/studio/booking-utm.js','js/studio/booking-utm.js'],['/js/studio/privacy-return.js','js/studio/privacy-return.js'],['/js/studio/meta-consent.js','js/studio/meta-consent.js'],['/js/studio/demo.js','js/studio/demo.js']]);
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin===origin && files.has(url.pathname))return route.fulfill({path:require('node:path').join(__dirname,'../public',files.get(url.pathname)),contentType:url.pathname==='/studio/book'?'text/html':'application/javascript'});
    if(url.origin===origin && url.pathname==='/api/studio/demo/slots' && request.method()==='GET') {
      gets.push(url);return reply(route,gets.length);
    }
    if(request.method()==='POST')posts.push(request.url());else unexpected.push(request.url());
    return route.abort();
  });
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  try {
    await fn(page,gets,posts);
    assert.deepEqual(posts,[],'recovery must never POST');assert.deepEqual(unexpected,[],'no unfulfilled or external requests');assert.deepEqual(errors,[]);
  } finally {await context.close();}
}
async function failureShown(page) {
  await page.waitForFunction(()=>document.getElementById('calendar-status').textContent==='Available times could not load.');
  assert.equal(await page.locator('#times-recovery').isVisible(),true);
  assert.equal(await page.locator('#retry-times').isEnabled(),true);
  assert.equal(await page.locator('#submit').isDisabled(),true);
  assert.equal(await page.locator('#times input,#days input').count(),0);
  assert.equal(await page.locator('body').innerText().then(text=>text.includes('PRIVATE_UPSTREAM_DETAIL')),false);
  assert.equal(await page.locator('#calendar img,#calendar script').count(),0);
  assert.equal(await page.evaluate(()=>window.unsafeRendered),undefined);
  assert.equal(await page.locator('#times-recovery a').getAttribute('href'),'mailto:hello@bookwithregent.com');
}
for(const width of [320,375,1440])browserTest('offline recovery stays inline and visible with keyboard access at '+width,async()=>{
  await offlinePage(width,route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:unsafe,supportUrl:'https://example.invalid'})}),async page=>{
    await page.goto(origin+'/studio/book');await failureShown(page);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    for(const selector of ['#calendar-status','#retry-times','#times-recovery a'])assert.equal(await page.locator(selector).isVisible(),true);
    const status=await page.locator('#calendar-status').boundingBox(),retry=await page.locator('#retry-times').boundingBox(),support=await page.locator('#times-recovery a').boundingBox();
    assert.ok(status && retry && support,'error and recovery controls must have visible bounds');
    let previous=status;
    for(const box of [retry,support]) {
      assert.ok(box.height>=44);assert.ok(box.x>=0 && box.x+box.width<=width);assert.ok(box.y>=0 && box.y+box.height<=900);
      const verticalOverlap=Math.min(previous.y+previous.height,box.y+box.height)-Math.max(previous.y,box.y);
      const horizontalGap=box.x-(previous.x+previous.width),rowGap=box.y-(previous.y+previous.height);
      const inline=verticalOverlap>0 && horizontalGap>=0 && horizontalGap<=24;
      const wrapped=rowGap>=0 && rowGap<=24 && Math.abs(box.x-status.x)<=1;
      assert.ok(inline || wrapped,'recovery controls must share the previous row or sit directly below it');
      previous=box;
    }
    await page.locator('#retry-times').focus();
    assert.notEqual(await page.locator('#retry-times').evaluate(el=>getComputedStyle(el).outlineStyle),'none');
    await page.keyboard.press('Tab');assert.equal(await page.locator('#times-recovery a').evaluate(el=>el===document.activeElement),true);
    if(width===320)await page.screenshot({path:'/private/tmp/studio-times-recovery-320.png',fullPage:true});
  });
});
browserTest('offline keyboard retries repeat failures, preserve inputs/tags and recover to newly chosen slots without POST',async()=>{
  await offlinePage(320,(route,count)=>count===1 || count===4?route.fulfill({contentType:'application/json',body:JSON.stringify(available(count===4?[next]:[start,next]))}):route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:unsafe})}),async(page,gets)=>{
    await page.goto(origin+'/studio/book?utm_source=regent_qa&utm_campaign=retry#calendar');
    await page.locator('#times input').first().waitFor();
    await page.getByLabel('Name',{exact:true}).fill('Ada Lovelace');await page.getByLabel('Email',{exact:true}).fill('ada@example.invalid');await page.locator('#notes').fill('Keep this idea');
    await page.locator('#times input').first().check();assert.equal(await page.locator('#submit').isEnabled(),true);
    const url=page.url(),zone=page.locator('#zone'),currentZone=await zone.inputValue();
    const alternativeZone=await zone.locator('option').evaluateAll((options,current)=>options.find(option=>!option.disabled && option.value && option.value!==current)?.value,currentZone);
    assert.ok(alternativeZone,'rendered time zones must offer a different option');
    await zone.selectOption(alternativeZone);await failureShown(page);
    assert.equal(await zone.inputValue(),alternativeZone);
    await page.locator('#retry-times').focus();await page.keyboard.press('Enter');
    await page.waitForFunction(()=>!document.getElementById('retry-times').disabled);assert.equal(gets.length,3);await failureShown(page);
    assert.equal(await page.locator('#retry-times').evaluate(el=>el===document.activeElement),true);
    await page.keyboard.press('Space');await page.locator('#times input').first().waitFor();
    assert.equal(gets.length,4);assert.equal(await page.locator('#times-recovery').isVisible(),false);
    assert.equal(await page.locator('#calendar-status').evaluate(el=>el===document.activeElement),true);
    assert.equal(page.url(),url);assert.equal(await page.locator('#name').inputValue(),'Ada Lovelace');assert.equal(await page.locator('#email').inputValue(),'ada@example.invalid');assert.equal(await page.locator('#notes').inputValue(),'Keep this idea');
    assert.ok(gets.slice(1).every(url=>url.search==='?'+new URLSearchParams({timeZone:alternativeZone})));
    assert.equal(await page.locator('#selection').innerText(),'');assert.equal(await page.locator('#times input:checked').count(),0);assert.equal(await page.locator('#submit').isDisabled(),true);
    assert.deepEqual(await page.locator('#times input').evaluateAll(inputs=>inputs.map(input=>input.value)),[next]);
    await page.locator('#times input').first().check();assert.equal(await page.locator('#submit').isEnabled(),true);
    assert.equal(await page.locator('body').innerText().then(text=>text.includes('PRIVATE_UPSTREAM_DETAIL')),false);
  });
});
browserTest('offline pending retry blocks overlap and keeps typing focus on successful recovery',async()=>{
  let release;
  await offlinePage(375,async(route,count)=>{
    if(count===1)return route.fulfill({contentType:'application/json',body:'null'});
    await new Promise(resolve=>{release=resolve;});return route.fulfill({contentType:'application/json',body:JSON.stringify(available())});
  },async(page,gets)=>{
    await page.goto(origin+'/studio/book');await failureShown(page);
    await page.locator('#retry-times').click();await page.waitForFunction(()=>document.getElementById('retry-times').disabled);
    assert.equal(gets.length,2);assert.equal(await page.locator('#zone').isDisabled(),true);
    await page.evaluate(()=>{document.dispatchEvent(new Event('visibilitychange'));document.getElementById('retry-times').click();});
    await page.locator('#name').fill('Grace Hopper');await page.locator('#email').fill('grace@example.invalid');await page.locator('#email').press('Enter');
    assert.equal(gets.length,2);assert.equal(await page.locator('#submit').isDisabled(),true);
    release();await page.locator('#times input').first().waitFor();
    assert.equal(await page.locator('#times-recovery').isVisible(),false);assert.equal(await page.locator('#email').evaluate(el=>el===document.activeElement),true);
    assert.equal(await page.locator('#name').inputValue(),'Grace Hopper');assert.equal(await page.locator('#email').inputValue(),'grace@example.invalid');
  });
});
