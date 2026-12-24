// Boundary map: booking query -> exact five-tag allowlist -> privacy fragment
// -> same-origin /studio/book query. Only explicitly marked navigation links
// may change. Privacy query, other links, forms, booking/consent/confirmation,
// event APIs, storage, cookies, credentials and network are outside this module.
// Synthetic VM tests only; no server, browser, dependencies or real records.
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.join(__dirname,'../public');
const script='/js/studio/privacy-return.js';
const origin='https://studio.example.invalid';
const contents=['crew_noon_book','salon_afterhours_book','bakery_pickup_book'];
const terms=['facebook_feed','instagram_feed','fb_feed','ig_feed'];
const tuple=(content=contents[0],term=terms[0])=>new URLSearchParams({
  utm_source:'meta',utm_medium:'paid_social',utm_campaign:'studio_calendar',
  utm_content:content,utm_term:term
}).toString();
const denied=()=>{throw Error('Out-of-bound API access');};

function page(route,suffix='',options={}) {
  const html=fs.readFileSync(path.join(root,route==='/studio/book'?'studio-book.html':'studio-privacy.html'),'utf8');
  const links=[...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map(([,attrs,text])=>{
    const values=Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)].map(([,k,v])=>[k,v]));
    if(/\bdata-studio-privacy-return(?:\s|$|=)/.test(attrs)) values['data-studio-privacy-return']='';
    return {text:text.trim(),attrs:values,getAttribute:k=>values[k]??null,setAttribute(k,v){
      assert.equal(k,'href');assert.ok('data-studio-privacy-return' in values);
      values[k]=v;
    }};
  });
  const before=links.map(a=>({...a.attrs}));
  const url=new URL(route+suffix,origin);
  const document={querySelectorAll(selector){
    assert.equal(selector,'a[data-studio-privacy-return]');
    return links.filter(a=>'data-studio-privacy-return' in a.attrs);
  }};
  Object.defineProperty(document,'cookie',{get:denied,set:denied});
  const context={document,location:Object.freeze({pathname:options.pathname||url.pathname,search:url.search,hash:url.hash}),URL,URLSearchParams,
    fetch:denied,XMLHttpRequest:denied,WebSocket:denied,Image:denied,navigator:new Proxy({},{get:denied}),
    history:new Proxy({},{get:denied}),addEventListener:denied,setTimeout:denied};
  for(const key of ['localStorage','sessionStorage']) Object.defineProperty(context,key,{get:denied});
  context.window=context;
  vm.createContext(context);
  const sources=[...html.matchAll(/<script\b[^>]*src="([^"]+)"[^>]*><\/script>/g)].map(m=>m[1]);
  if(sources.includes(script)) vm.runInContext(fs.readFileSync(path.join(root,script),'utf8'),context,{timeout:100});
  // Every unrelated attribute and anchor must remain exactly as supplied.
  links.forEach((a,i)=>assert.deepEqual(a.attrs,'data-studio-privacy-return' in before[i]?{...before[i],href:a.attrs.href}:before[i]));
  const link=links.find(a=>a.text===(route==='/studio/book'?'Privacy':'Book a demo'));
  assert.ok(link);
  return {href:link.attrs.href,html,sources,links};
}

test('regression: all 12 approved tuples survive booking -> Privacy -> Book a demo',()=>{
  for(const content of contents) for(const term of terms) {
    const tags=tuple(content,term);
    const outbound=page('/studio/book','?'+tags);
    assert.equal(outbound.href,'/studio/privacy#'+tags);
    const privacy=new URL(outbound.href,origin);
    assert.equal(privacy.origin,origin);assert.equal(privacy.search,'');
    const returned=page('/studio/privacy',privacy.hash);
    assert.equal(returned.href,'/studio/book?'+tags);
    assert.equal(new URL(returned.href,origin).origin,origin);
  }
});

test('Liquid Glass and FIVE keep campaign labels, never fbclid or cross-family data',()=>{
  const start='utm_source=meta&utm_medium=paid_social&utm_campaign=';
  const five=start+'studio_five_1220&utm_content=';
  const calendar=start+'studio_calendar&utm_content=';
  const valid=['seats','store','evergrove','booking','watch'].map(x=>five+x);
  for (const term of ['facebook_feed','instagram_feed']) valid.push(calendar+'liquid_glass_book&utm_term='+term);
  for(const tags of valid){
    const link=page('/studio/book','?'+tags+'&fbclid=synthetic&email=drop').href;
    assert.equal(link,'/studio/privacy#'+tags);
    assert.equal(page('/studio/privacy','#'+tags).href,'/studio/book?'+tags);
  }
  for(const raw of [five+'liquid_glass_book',five+'booking&utm_term=facebook_feed',calendar+'watch&utm_term=facebook_feed',five+'watch&utm_content=watch',five+'seats&x='+'x'.repeat(2100),five+'store%2F..',five+'watch%00']){
    assert.equal(page('/studio/book','?'+raw).href,'/studio/privacy');
    assert.equal(page('/studio/privacy','#'+raw).href,'/studio/book');
  }
});

test('both directions drop synthetic PII, tokens, click IDs, redirect and other extras',()=>{
  const extras='&name=Synthetic&email=fixture%40example.invalid&phone=5550100&notes=synthetic&token=fixture-only&fbclid=fixture-click&gclid=fixture-click&redirect=https%3A%2F%2Fredirect.example.invalid&return_to=%2Fother&unknown=drop';
  assert.equal(page('/studio/book','?'+tuple()+extras).href,'/studio/privacy#'+tuple());
  assert.equal(page('/studio/privacy','#'+tuple()+extras).href,'/studio/book?'+tuple());
});

test('missing or nonallowlisted tuple fails closed to a pure path in both directions',()=>{
  const bad=['','utm_source=meta','utm_source=regent_qa',...['utm_source','utm_medium','utm_campaign','utm_content','utm_term'].flatMap(key=>{
    const missing=new URLSearchParams(tuple());missing.delete(key);
    return [missing.toString(),...['','arbitrary_slug','fixture@example.invalid','https://redirect.example.invalid','meta%00','META','meta extra'].map(value=>{
      const params=new URLSearchParams(tuple());params.set(key,value);return params.toString();
    })];
  })];
  for(const raw of bad) {
    assert.equal(page('/studio/book','?'+raw).href,'/studio/privacy',raw);
    assert.equal(page('/studio/privacy','#'+raw).href,'/studio/book',raw);
  }
});

test('duplicate keys (including encoded aliases and unknown keys) fail closed',()=>{
  for(const extra of ['utm_source=meta','%75tm_source=meta','utm_content=salon_afterhours_book','utm_term=ig_feed','email=a&email=b','redirect=a&redirect=b']) {
    for(const [route,prefix,target] of [['/studio/book','?','/studio/privacy'],['/studio/privacy','#','/studio/book']])
      assert.equal(page(route,prefix+tuple()+'&'+extra).href,target,extra);
  }
});

test('malformed encoding, keys and separators fail closed in both directions',()=>{
  for(const extra of ['%=x','%GG=x','%E0%A4%A=x','=empty','utm_source[]=meta','utm%00_source=meta','UTM_SOURCE=meta','__proto__=x','novalue','&','bad=%GG','bad=%FF']) {
    assert.equal(page('/studio/book','?'+tuple()+'&'+extra).href,'/studio/privacy',extra);
    assert.equal(page('/studio/privacy','#'+tuple()+'&'+extra).href,'/studio/book',extra);
  }
});

test('valid encoding and reordered keys serialize only canonical safe tags',()=>{
  const encoded=tuple().replace('utm_source=meta','%75tm_source=%6deta').split('&').reverse().join('&');
  assert.equal(page('/studio/book','?'+encoded).href,'/studio/privacy#'+tuple());
  assert.equal(page('/studio/privacy','#'+encoded).href,'/studio/book?'+tuple());
});

test('privacy reads only its fragment; booking reads only its query',()=>{
  assert.equal(page('/studio/privacy','?'+tuple()).href,'/studio/book');
  assert.equal(page('/studio/book','#'+tuple()).href,'/studio/privacy');
  assert.equal(page('/studio/privacy','?utm_source=other#'+tuple()).href,'/studio/book?'+tuple());
  assert.equal(page('/studio/book','?'+tuple()+'#optional-meta').href,'/studio/privacy#'+tuple());
  assert.equal(page('/studio/privacy','#optional-meta').href,'/studio/book');
});

test('HTML loads one same-origin external module before booking URL cleanup; fallback links stay plain',()=>{
  for(const route of ['/studio/book','/studio/privacy']) {
    const {html,sources}=page(route);
    assert.equal(sources.filter(src=>src===script).length,1);
    assert.ok(sources.every(src=>src.startsWith('/js/studio/')));
    assert.ok([...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].every(m=>/\bsrc="/.test(m[1])&&!m[2].trim()));
    assert.equal((html.match(/\bdata-studio-privacy-return/g)||[]).length,1);
    if(route==='/studio/book') assert.ok(sources.indexOf(script)<sources.indexOf('/js/studio/demo.js'));
  }
});

test('only exact page routes are handled; optional consent privacy anchor stays unchanged',()=>{
  assert.equal(page('/studio/book','?'+tuple(),{pathname:'/unrelated'}).href,'/studio/privacy');
  const {links}=page('/studio/book','?'+tuple());
  assert.equal(links.find(a=>a.text==='Privacy and withdrawal details').attrs.href,'/studio/privacy#optional-meta');
});
