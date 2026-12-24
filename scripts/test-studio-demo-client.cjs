// DOM-event fixtures for client state transitions. Complements, never replaces,
// the real-browser accessibility/layout suite. No sockets or external requests.
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const START=new Date(Date.now()+2*86400000).toISOString().replace(/T.*/,'T16:00:00.000Z');
const END=new Date(Date.parse(START)+1800000).toISOString();
const NEXT=new Date(Date.parse(START)+86400000).toISOString();
class Element {
  constructor() {this.children=[];this.dataset={};this.events={};this.value='';this.textContent='';this.checked=false;this.disabled=false;this.attrs={};}
  append(...children){this.children.push(...children);}
  replaceChildren(...children){this.children=[...children];}
  setAttribute(k,v){this.attrs[k]=v;}
  addEventListener(name,fn){(this.events[name] ||= []).push(fn);}
  async emit(name){for(const fn of this.events[name]||[]) await fn({preventDefault(){}});}
  setCustomValidity(value){this.validityMessage=value;}
  focus(){this.focused=true;this.ownerDocument.activeElement=this;}
  querySelectorAll(){return this.children.flatMap(c=>c.children).filter(c=>c.type==='radio');}
}
function fixture(options={}) {
  const els=Object.fromEntries(['demo','submit','zone','days','times','status','selection','date-heading','calendar-status','times-recovery','retry-times','dates','time-options','details','name','email','notes','name-error','email-error','notes-error','meta-consent','meta-options','meta-share','meta-decline','meta-withdraw','meta-status','meta-opt-out','meta-clear-opt-out','meta-privacy-status'].map(id=>[id,new Element()]));
  els['times-recovery'].hidden=true;
  els['meta-consent'].hidden=true;els['meta-withdraw'].hidden=true;
  els['studio-meta-availability']=new Element();els['studio-meta-availability'].content=options.metaEnabled===false?'disabled':'enabled';
  const store=options.store || new Map(); const calls=[]; const timers=[];
  const prefs=options.prefs||new Map();const navigator={globalPrivacyControl:!!options.gpc};
  const location=new URL('https://www.bookwithregent.com/studio/book'+(options.search||''));
  const doc=Object.assign(new Element(),{activeElement:null,hidden:false,getElementById:id=>els[id],createElement:()=>Object.assign(new Element(),{ownerDocument:doc})});
  for(const el of Object.values(els)) el.ownerDocument=doc;
  const context={document:doc,location,URL,URLSearchParams,Intl,navigator,Date:class extends Date {static now(){return Date.now()+(options.clock?.offset || 0);}},AbortSignal,crypto,
    addEventListener(){},
    localStorage:{getItem:k=>{if(options.denyPrefs)throw Error('denied');return prefs.get(k)||null;},setItem:(k,v)=>prefs.set(k,v),removeItem:k=>prefs.delete(k)},
    setTimeout(fn){timers.push(fn);return timers.length;},clearTimeout(){},
    sessionStorage:{getItem:k=>{if(options.denyStorage)throw Error('denied');return store.get(k);},setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
    history:{state:{preserved:true},replaceState(state,title,url){location.href=new URL(url,location).href;}},
    fetch:async(url,init)=>{
      calls.push({url,init});
      if(url==='/api/studio/demo/meta-consent')return options.metaReply?options.metaReply(url,init):new Response(JSON.stringify({state:options.metaFailure?'unavailable':JSON.parse(init.body).decision==='share'?'shared':'withdrawn'}),{status:options.metaFailure?503:200,headers:{'Content-Type':'application/json'}});
      if(init.method==='POST') {
        if(options.reply)return options.reply(url,init);
        const body=JSON.parse(init.body);
        return new Response(JSON.stringify({state:'accepted',start:body.start,end:END,timeZone:body.timeZone,...(options.offer?{metaConsent:{reference:crypto.randomUUID(),expiresAt:Date.now()+299000}}:{})}),{headers:{'Content-Type':'application/json'}});
      }
      if(options.getReply)return options.getReply(url,init);
      return slotReply(options.availability);
    }};
  context.window=context;
  vm.createContext(context);
  for(const name of ['booking-utm.js',...(options.meta?['meta-consent.js']:[]),'demo.js']) {
    if(name==='demo.js' && options.metaFault)context.studioMetaConsent[options.metaFault]=()=>{throw Error('optional module failure');};
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/js/studio',name),'utf8'),context);
  }
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  async function fill(name='Ada Lovelace',email='ada@example.invalid') {els.name.value=name;els.email.value=email;await els.name.emit('input');await els.email.emit('input');}
  async function pick(){const input=els.times.querySelectorAll()[0];assert.ok(input);input.checked=true;await input.emit('change');}
  return {els,store,prefs,navigator,calls,location,doc,fill,pick,settle,refresh:async()=>{await timers.at(-1)();await settle();},posts:()=>calls.filter(c=>c.init.method==='POST')};
}
test('client guards keyboard submission until valid details and slot, sends allowlisted fields once',async()=>{
  const f=fixture({search:'?email=private%40example.invalid&utm_source=regent_qa&token=secret'});await f.settle();
  assert.equal(f.els.submit.disabled,true);await f.els.demo.emit('submit');assert.equal(f.posts().length,0);
  await f.fill('Ada','bad');await f.pick();assert.equal(f.els.submit.disabled,true);
  await f.fill();assert.equal(f.els.submit.disabled,false);
  await f.els.demo.emit('submit');await f.els.demo.emit('submit');assert.equal(f.posts().length,1);
  const body=JSON.parse(f.posts()[0].init.body);assert.deepEqual(body.attribution,{utm_source:'regent_qa'});assert.equal(body.notes,'');
  assert.equal(f.location.search,'?utm_source=regent_qa');assert.match(f.els.status.textContent,/Your demo is booked\./);
  assert.equal(f.els.submit.disabled,true);assert.equal(f.store.size,1);
});
test('date and timezone switches clear selection; plain-text and email errors are exposed',async()=>{
  const f=fixture();await f.settle();await f.fill();await f.pick();
  await f.els.days.querySelectorAll().at(-1).emit('change');assert.equal(f.els.submit.disabled,true);
  await f.pick();f.els.zone.value='UTC';await f.els.zone.emit('change');await f.settle();assert.equal(f.els.submit.disabled,true);
  await f.pick();f.els.notes.value='<script>private</script>';await f.els.notes.emit('input');await f.els.notes.emit('blur');assert.equal(f.els.submit.disabled,true);assert.match(f.els['notes-error'].textContent,/plain text/);
  await f.els.demo.emit('submit');assert.equal(f.posts().length,0);
});
test('conflict preserves answers, clears selected time and unlocks only for another deliberate selection',async()=>{
  const f=fixture({reply:async()=>new Response(JSON.stringify({state:'conflict'}),{status:409,headers:{'Content-Type':'application/json'}})});await f.settle();await f.fill();await f.pick();
  await f.els.demo.emit('submit');assert.match(f.els.status.textContent,/no longer available/);assert.equal(f.els.name.value,'Ada Lovelace');assert.equal(f.store.size,0);
  assert.equal(f.els.submit.disabled,true);assert.ok(f.els.times.querySelectorAll().every(i=>!i.checked));
  await f.pick();assert.equal(f.els.submit.disabled,false);
});
for(const mode of ['timeout','pending','missing-time','wrong-time','wrong-zone','malformed'])test('uncertain '+mode+' locks button and reload without confirmation',async()=>{
  const f=fixture({reply:async()=>{
    if(mode==='timeout')throw Error('private upstream detail');
    const value=mode==='malformed'?null:{state:mode==='pending'?'pending':'accepted',start:mode==='wrong-time'?NEXT:START,end:mode==='missing-time'?undefined:END,timeZone:mode==='wrong-zone'?'invalid':Intl.DateTimeFormat().resolvedOptions().timeZone};
    return new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
  }});await f.settle();await f.fill();await f.pick();await f.els.demo.emit('submit');
  assert.match(f.els.status.textContent,/Check your email/);assert.doesNotMatch(f.els.status.textContent,/private upstream|Your demo is booked/);assert.equal(f.els.submit.disabled,true);
  assert.equal(f.posts().length,1);const reload=fixture({store:f.store});await reload.settle();assert.match(reload.els.status.textContent,/Check your email/);assert.equal(reload.calls.length,0);
});
test('denied storage and malformed availability fail closed without script crash',async()=>{
  const denied=fixture({denyStorage:true});await denied.settle();assert.equal(denied.els.submit.disabled,true);assert.equal(denied.calls.length,0);
  const invalid=fixture({availability:{slots:['not a date']}});await invalid.settle();assert.equal(invalid.els.submit.disabled,true);assert.match(invalid.els['calendar-status'].textContent,/could not load/);
});

test('minute refresh retains selected valid slot and details and removes stale choices',async()=>{
  const availability={slots:[START,NEXT]};const f=fixture({availability});await f.settle();await f.fill();await f.pick();
  availability.slots=[START];await f.refresh();
  assert.equal(f.els.submit.disabled,false);assert.equal(f.els.name.value,'Ada Lovelace');
  assert.equal(f.els.days.querySelectorAll().length,1);assert.equal(f.els.times.querySelectorAll()[0].checked,true);
  await f.els.demo.emit('submit');assert.equal(f.posts().length,1);assert.equal(JSON.parse(f.posts()[0].init.body).start,START);
});
test('accepted browser lock expires only after booked end; uncertain key stays locked',async()=>{
  const expired=fixture({store:new Map([['regent-studio-demo-attempt','accepted:'+String(Date.now()-1)]])});await expired.settle();assert.ok(expired.calls.length);
  const uncertain=fixture({store:new Map([['regent-studio-demo-attempt','opaque-uncertain-key']])});await uncertain.settle();assert.equal(uncertain.calls.length,0);
});

test('failed refresh clears time, preserves answers and exposes inline recovery',async()=>{
  const availability={slots:[START,NEXT]};const f=fixture({availability});await f.settle();await f.fill();await f.pick();
  availability.slots=null;await f.refresh();
  assert.equal(f.els.submit.disabled,true);assert.equal(f.els.selection.textContent,'');assert.equal(f.els.name.value,'Ada Lovelace');
  assert.equal(f.els['calendar-status'].textContent,'Available times could not load.');
  assert.equal(f.els['times-recovery'].hidden,false);
  assert.equal(f.els['retry-times'].disabled,false);
  await f.els.demo.emit('submit');assert.equal(f.posts().length,0);
});

test('timer lag cannot submit expired availability and refresh never steals typing focus',async()=>{
  const clock={offset:0};const f=fixture({clock});await f.settle();await f.fill();await f.pick();
  f.doc.activeElement=f.els.email;await f.refresh();assert.equal(f.doc.activeElement,f.els.email);assert.equal(f.els.email.focused,undefined);
  clock.offset=61000;await f.els.demo.emit('submit');assert.equal(f.posts().length,0);assert.equal(f.els.submit.disabled,true);
  assert.equal(f.els.status.focused,true);assert.match(f.els.status.textContent,/expired/);assert.equal(f.els.email.value,'ada@example.invalid');
});
test('locked ticket response cannot refresh into another booking chain',async()=>{
  const f=fixture({reply:async()=>new Response(JSON.stringify({state:'locked'}),{status:409,headers:{'Content-Type':'application/json'}})});
  await f.settle();await f.fill();await f.pick();const before=f.calls.length;await f.els.demo.emit('submit');await f.refresh();
  assert.equal(f.calls.length,before+1);assert.equal(f.els.submit.disabled,true);assert.equal(f.els.status.focused,true);assert.match(f.els.status.textContent,/Contact support/);
});

const UNSAFE='<img src=x onerror=alert(1)>PRIVATE_UPSTREAM_DETAIL';
function slotReply(overrides={},status=200) {
  return new Response(JSON.stringify({requestKey:crypto.randomUUID(),requestKeyExpiresAt:Date.now()+120000,slots:[START,NEXT],...overrides}),{status,headers:{'Content-Type':'application/json'}});
}
function assertTimesFailure(f) {
  assert.equal(f.els['calendar-status'].textContent,'Available times could not load.');
  assert.equal(f.els['times-recovery'].hidden,false);
  assert.equal(f.els['retry-times'].disabled,false);
  assert.equal(f.els.submit.disabled,true);
  assert.equal(f.els.days.querySelectorAll().length,0);
  assert.equal(f.els.times.querySelectorAll().length,0);
  assert.equal(f.els.selection.textContent,'');
  assert.ok(Object.values(f.els).every(el=>!el.textContent.includes('PRIVATE_UPSTREAM_DETAIL')));
  assert.equal(f.posts().length,0);
}
const failures=[
  ['network',()=>{throw Error(UNSAFE);}],
  ['timeout',()=>{throw new DOMException(UNSAFE,'TimeoutError');}],
  ['HTTP error with otherwise valid slots',()=>slotReply({error:UNSAFE,supportUrl:'https://example.invalid'},503)],
  ['wrong content type',()=>new Response(UNSAFE,{headers:{'Content-Type':'text/html'}})],
  ['invalid JSON',()=>new Response(UNSAFE,{headers:{'Content-Type':'application/json'}})],
  ...[null,false,UNSAFE,[],{}].map(value=>['invalid envelope '+JSON.stringify(value),()=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}})]),
  ['non-array slots',()=>slotReply({slots:{start:START,error:UNSAFE}})],
  ['mixed unsafe slots',()=>slotReply({slots:[START,UNSAFE]})],
  ['non-string slot',()=>slotReply({slots:[{start:START,label:UNSAFE}]})],
  ['invalid date',()=>slotReply({slots:['2026-99-99T99:99:99Z']})],
  ['oversized slots',()=>slotReply({slots:Array(2401).fill(START)})],
  ['unsafe request key',()=>slotReply({requestKey:UNSAFE})],
  ['coercible non-string request key',()=>slotReply({requestKey:[crypto.randomUUID()]})],
  ['expired request key',()=>slotReply({requestKeyExpiresAt:Date.now()-1})],
  ['non-numeric expiry',()=>slotReply({requestKeyExpiresAt:String(Date.now()+120000)})],
];
for(const [mode,reply] of failures)test('availability '+mode+' fails with fixed text and GET-only recovery',async()=>{
  const f=fixture({getReply:reply});await f.settle();await f.fill();
  assertTimesFailure(f);
  await f.els['retry-times'].emit('click');await f.settle();assertTimesFailure(f);
  await f.els.demo.emit('submit');assert.equal(f.calls.length,2);assert.equal(f.posts().length,0);
  for(const call of f.calls) {
    assert.match(call.url,/^\/api\/studio\/demo\/slots\?timeZone=/);
    assert.ok(!call.init.method || call.init.method==='GET');
    assert.equal(call.init.body,undefined);
    assert.equal(call.init.credentials,'same-origin');assert.equal(call.init.cache,'no-store');assert.equal(call.init.redirect,'error');
  }
});
test('repeated availability failures recover without stale choices, lost answers, changed tags or any POST',async()=>{
  let mode='ready';
  const f=fixture({search:'?utm_source=regent_qa&utm_campaign=retry#calendar',getReply:()=>mode==='ready'?slotReply():mode==='recovered'?slotReply({slots:[NEXT],label:UNSAFE,error:UNSAFE}):slotReply({error:UNSAFE},503)});
  await f.settle();await f.fill();f.els.notes.value='Keep this idea';await f.els.notes.emit('input');await f.pick();
  const url=f.location.href;mode='failed';await f.refresh();assertTimesFailure(f);
  f.els['retry-times'].focus();await f.els['retry-times'].emit('click');await f.settle();assertTimesFailure(f);
  assert.equal(f.doc.activeElement,f.els['retry-times']);
  mode='recovered';await f.els['retry-times'].emit('click');await f.settle();
  assert.equal(f.calls.length,4);assert.equal(f.posts().length,0);assert.equal(f.store.size,0);
  assert.equal(f.els['times-recovery'].hidden,true);assert.match(f.els['calendar-status'].textContent,/^Times shown in /);
  assert.equal(f.doc.activeElement,f.els['calendar-status']);
  assert.equal(f.els.name.value,'Ada Lovelace');assert.equal(f.els.email.value,'ada@example.invalid');assert.equal(f.els.notes.value,'Keep this idea');
  assert.equal(f.location.href,url);assert.equal(f.els.selection.textContent,'');assert.equal(f.els.submit.disabled,true);
  assert.deepEqual(f.els.times.querySelectorAll().map(input=>input.value),[NEXT]);
  assert.ok(f.els.times.querySelectorAll().every(input=>!input.checked));
  await f.pick();assert.equal(f.els.submit.disabled,false);assert.equal(f.posts().length,0);
  assert.ok(Object.values(f.els).every(el=>!el.textContent.includes('PRIVATE_UPSTREAM_DETAIL')));
});
test('availability retry and visibility events cannot overlap a pending GET or submit',async()=>{
  let resolve;
  const f=fixture({getReply:()=>{if(!resolve)return new Promise(done=>{resolve=done;});throw Error('overlap');}});
  await f.settle();assert.equal(f.els.zone.disabled,true);assert.equal(f.els.dates.disabled,true);assert.equal(f.els['time-options'].disabled,true);
  await f.doc.emit('visibilitychange');assert.equal(f.calls.length,1);
  resolve(slotReply({},503));await f.settle();assertTimesFailure(f);
  f.els['retry-times'].focus();
  let recover;
  f.calls.length=0;
  // Hold a subsequent fetch so duplicate clicks and visibility can race it.
  resolve=null;
  const pending=f.els['retry-times'].emit('click');recover=resolve;
  assert.equal(f.calls.length,1);assert.equal(f.els['retry-times'].disabled,true);
  assert.equal(f.els.zone.disabled,true);assert.equal(f.els.details.disabled,false);
  await f.els['retry-times'].emit('click');await f.doc.emit('visibilitychange');await f.els.zone.emit('change');
  await f.fill('Grace Hopper','grace@example.invalid');f.els.email.focus();await f.els.demo.emit('submit');
  assert.equal(f.calls.length,1);assert.equal(f.posts().length,0);
  recover(slotReply());await pending;await f.settle();
  assert.equal(f.els['times-recovery'].hidden,true);assert.equal(f.els['retry-times'].disabled,false);assert.equal(f.els.zone.disabled,false);
  assert.equal(f.doc.activeElement,f.els.email);assert.equal(f.els.name.value,'Grace Hopper');assert.equal(f.els.email.value,'grace@example.invalid');
  assert.equal(f.els.submit.disabled,true);assert.equal(f.posts().length,0);
});
test('a pending minute refresh disables stale choices and cannot overlap retry or visibility',async()=>{
  let resolve;let count=0;
  const f=fixture({getReply:()=>++count===1?slotReply():new Promise(done=>{resolve=done;})});
  await f.settle();await f.fill();await f.pick();
  const pending=f.refresh();assert.equal(f.els.submit.disabled,true);assert.equal(f.els['time-options'].disabled,true);
  await f.doc.emit('visibilitychange');await f.els['retry-times'].emit('click');await f.els.demo.emit('submit');
  assert.equal(f.calls.length,2);assert.equal(f.posts().length,0);
  resolve(slotReply({slots:[NEXT]}));await pending;
  assert.equal(f.els.selection.textContent,'');assert.equal(f.els.submit.disabled,true);assert.equal(f.posts().length,0);
});
test('empty availability stays an empty state, including after recovery',async()=>{
  let ready=false;
  const f=fixture({getReply:()=>ready?slotReply({slots:[]}):slotReply({},503)});await f.settle();
  assertTimesFailure(f);ready=true;await f.els['retry-times'].emit('click');await f.settle();
  assert.equal(f.els['calendar-status'].textContent,'No available times in the next seven days. Contact support for help.');
  assert.equal(f.els['times-recovery'].hidden,true);assert.equal(f.els.times.querySelectorAll().length,0);assert.equal(f.els.submit.disabled,true);assert.equal(f.posts().length,0);
  const empty=fixture({availability:{slots:[]}});await empty.settle();
  assert.equal(empty.els['calendar-status'].textContent,f.els['calendar-status'].textContent);assert.equal(empty.els['times-recovery'].hidden,true);
});

const PAID='?utm_source=facebook&utm_medium=paid_social&utm_campaign=studio_five_1220&fbclid=AbC_123-click';
async function confirmedMeta(options={}) {
  const f=fixture({meta:true,offer:true,search:PAID,...options});await f.settle();
  assert.equal(f.els['meta-consent'].hidden,true);await f.fill();await f.pick();await f.els.demo.emit('submit');return f;
}
test('optional Meta choice extracts no click before acceptance/opt-in and sends once, with no booking dependence',async()=>{
  const f=await confirmedMeta();assert.equal(f.els['meta-consent'].hidden,false);assert.equal(f.posts().length,1);
  assert.doesNotMatch(JSON.stringify(f.calls),/fbclid|AbC_123-click/);assert.doesNotMatch(JSON.stringify([...f.store,...f.prefs]),/AbC_123-click/);
  await f.els['meta-share'].emit('click');await f.els['meta-share'].emit('click');assert.equal(f.posts().length,2);
  const post=f.posts()[1];const b=JSON.parse(post.init.body);assert.deepEqual(Object.keys(b).sort(),['decision','fbclid','gpc','landingAt','reference']);assert.equal(b.fbclid,'AbC_123-click');assert.equal(b.decision,'share');
  assert.equal(post.init.headers['Idempotency-Key'],f.posts()[0].init.headers['Idempotency-Key']);assert.equal(post.init.referrerPolicy,'no-referrer');
  assert.equal(f.location.search.includes('fbclid'),false);assert.match(f.els['meta-status'].textContent,/Shared once/);assert.match(f.els.status.textContent,/Your demo is booked/);assert.equal(f.els.submit.disabled,true);
  await f.els['meta-withdraw'].emit('click');assert.equal(f.prefs.get('regent-studio-meta-opt-out'),'1');assert.match(f.els['meta-status'].textContent,/cannot recall/);
});
test('decline sends no click, clears URL and prevents future sharing choices',async()=>{
  const f=await confirmedMeta();await f.els['meta-decline'].emit('click');await f.settle();assert.equal(f.posts().length,2);const b=JSON.parse(f.posts()[1].init.body);assert.equal(b.decision,'decline');assert.equal(b.fbclid,undefined);assert.equal(b.landingAt,undefined);assert.equal(f.els['meta-consent'].hidden,true);assert.equal(f.location.search.includes('fbclid'),false);assert.equal(f.prefs.get('regent-studio-meta-opt-out'),'1');
});
for(const options of [{metaEnabled:false},{gpc:true},{prefs:new Map([['regent-studio-meta-opt-out','1']])},{denyPrefs:true},{offer:false},{search:''},{search:PAID+'&fbclid=duplicate'},{search:PAID+'&%66bclid=encoded'},{search:PAID.replace('AbC_123-click','bad.id')},{search:PAID.replace('studio_five_1220','internal-demo')},{search:PAID.replace('studio_five_1220','other')}])test('optional sharing fails closed without blocking booking '+JSON.stringify(options),async()=>{
  const f=await confirmedMeta(options);assert.equal(f.posts().length,1);assert.equal(f.els['meta-consent'].hidden,true);assert.match(f.els.status.textContent,/Your demo is booked/);assert.equal(f.location.search.includes('fbclid'),false);
});
test('both supported campaign labels can offer matching without claiming attribution',async()=>{
  const f=await confirmedMeta({search:PAID.replace('studio_five_1220','studio_calendar')});assert.equal(f.els['meta-consent'].hidden,false);assert.equal(f.posts().length,1);
});
test('new GPC, opt-out and expiry after offer prevent sending a click; optional failure never retries',async()=>{
  for(const mode of ['gpc','opt-out','expired']) {
    const clock={offset:0};const f=await confirmedMeta({clock});
    if(mode==='gpc')f.navigator.globalPrivacyControl=true;else if(mode==='opt-out')f.prefs.set('regent-studio-meta-opt-out','1');else clock.offset=300001;
    await f.els['meta-share'].emit('click');await f.settle();assert.equal(f.posts().filter(c=>JSON.parse(c.init.body).fbclid).length,0);assert.match(f.els.status.textContent,/Your demo is booked/);
  }
  const f=await confirmedMeta({metaFailure:true});await f.els['meta-share'].emit('click');await f.els['meta-share'].emit('click');assert.equal(f.posts().length,2);assert.match(f.els['meta-status'].textContent,/could not confirm/);assert.match(f.els.status.textContent,/Your demo is booked/);
});
test('withdrawal while a sharing request is pending cannot be overwritten by its late response',async()=>{
  let resolve;
  const f=await confirmedMeta({metaReply:(url,init)=>JSON.parse(init.body).decision==='share'?new Promise(done=>{resolve=done;}):new Response('{"state":"withdrawn"}')});
  const pending=f.els['meta-share'].emit('click');await f.els['meta-opt-out'].emit('click');
  resolve(new Response('{"state":"shared"}'));await pending;
  assert.match(f.els['meta-status'].textContent,/cannot recall/);assert.doesNotMatch(f.els['meta-status'].textContent,/Shared once/);assert.match(f.els.status.textContent,/Your demo is booked/);
});
test('optional module exceptions at every booking seam cannot break booking',async()=>{
  for(const metaFault of ['keepLandingUrl','headers','confirm']) {
    const f=await confirmedMeta({metaFault});assert.equal(f.posts().length,1);assert.match(f.els.status.textContent,/Your demo is booked/);assert.equal(f.els.submit.disabled,true);
  }
});
