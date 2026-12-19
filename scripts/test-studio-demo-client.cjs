// DOM-event fixtures for client state transitions. Complements, never replaces,
// the real-browser accessibility/layout suite. No sockets or external requests.
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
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
  focus(){this.focused=true;}
  querySelectorAll(){return this.children.flatMap(c=>c.children).filter(c=>c.type==='radio');}
}
function fixture(options={}) {
  const els=Object.fromEntries(['demo','submit','zone','days','times','status','selection','date-heading','calendar-status','dates','time-options','details','name','email','notes','name-error','email-error','notes-error'].map(id=>[id,new Element()]));
  const store=options.store || new Map(); const calls=[]; const timers=[];
  const location=new URL('https://www.bookwithregent.com/studio/book'+(options.search||''));
  const doc={activeElement:null,getElementById:id=>els[id],createElement:()=>new Element(),addEventListener(){}};
  const context={document:doc,location,URL,URLSearchParams,Intl,Date:class extends Date {static now(){return Date.now()+(options.clock?.offset || 0);}},AbortSignal,crypto:require('node:crypto'),
    setTimeout(fn){timers.push(fn);return timers.length;},clearTimeout(){},
    sessionStorage:{getItem:k=>{if(options.denyStorage)throw Error('denied');return store.get(k);},setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
    history:{state:{preserved:true},replaceState(state,title,url){location.href=new URL(url,location).href;}},
    fetch:async(url,init)=>{
      calls.push({url,init});
      if(init.method==='POST') {
        if(options.reply)return options.reply(url,init);
        const body=JSON.parse(init.body);
        return new Response(JSON.stringify({state:'accepted',start:body.start,end:END,timeZone:body.timeZone}),{headers:{'Content-Type':'application/json'}});
      }
      return new Response(JSON.stringify({requestKey:'12345678-1234-4123-8123-123456789abc',requestKeyExpiresAt:Date.now()+120000,...(options.availability || {slots:[START,NEXT]})}),{headers:{'Content-Type':'application/json'}});
    }};
  context.window=context;
  vm.createContext(context);
  for(const name of ['booking-utm.js','demo.js']) vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/js/studio',name),'utf8'),context);
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  async function fill(name='Ada Lovelace',email='ada@example.invalid') {els.name.value=name;els.email.value=email;await els.name.emit('input');await els.email.emit('input');}
  async function pick(){const input=els.times.querySelectorAll()[0];assert.ok(input);input.checked=true;await input.emit('change');}
  return {els,store,calls,location,doc,fill,pick,settle,refresh:async()=>{await timers.at(-1)();await settle();},posts:()=>calls.filter(c=>c.init.method==='POST')};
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

test('failed refresh clears time, preserves answers and supports a safe reload',async()=>{
  const availability={slots:[START,NEXT]};const f=fixture({availability});await f.settle();await f.fill();await f.pick();
  availability.slots=null;await f.refresh();
  assert.equal(f.els.submit.disabled,true);assert.equal(f.els.selection.textContent,'');assert.equal(f.els.name.value,'Ada Lovelace');
  assert.match(f.els['calendar-status'].textContent,/Refresh this page/);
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
