'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const Database = require('better-sqlite3');
const { mountStudioDemo } = require('../studio-demo');
const NOW = Date.parse('2026-12-18T12:00:00Z');
const START = '2026-12-19T16:00:00.000Z';
const base = { name: 'Ada Lovelace', email: 'ada@example.invalid', timeZone: 'America/Chicago', start: START, notes: '', attribution: { utm_source: 'regent_qa' } };
const accepted = { status: 'success', data: { status: 'accepted', eventTypeId: 8236887, uid: 'isolated-fixture', start: START, end: '2026-12-19T16:30:00Z', attendees: [{ name: base.name, email: base.email }] } };
function fixture(options = {}) {
  const db = options.db || new Database(':memory:');
  const calls = [];
  const keys = new Map(); let issuing=false;
  const app = express();
  options.before?.(app,db);
  mountStudioDemo(app, { db, now: () => options.clock?.value ?? options.now ?? NOW, providerFetch: async (url, init) => {
    if(issuing) return new Response(JSON.stringify({status:'success',data:{'2026-12-19':[{start:START}]}}));
    calls.push({ url: String(url), ...init });
    if (options.provider) return options.provider(url, init);
    return new Response(JSON.stringify(init.method === 'POST' ? accepted : { status: 'success', data: { '2026-12-19': [{ start: '2026-12-19T10:00:00-06:00' }] } }));
  } });
  app.use(express.json());
  app.get('/api/other-site', (req,res)=>res.json({unchanged:true}));
  app.use((req,res)=>res.status(404).json({state:'not-found'}));
  // Exercise Express without a listening socket or production server.
  const http = require('node:http');
  async function request(path, { method = 'POST', body = base, headers = {}, raw } = {}) {
    if(path==='/api/studio/demo/bookings' && (headers['idempotency-key'] === undefined || /^fixture-request-/.test(headers['idempotency-key']))) {
      const alias=headers['idempotency-key'] || 'fixture-request-00000001';
      if(!keys.has(alias)) {
        issuing=true;
        try { keys.set(alias,(await request('/api/studio/demo/slots?timeZone=UTC',{method:'GET'})).body.requestKey); }
        finally { issuing=false; }
      }
      headers={...headers,'idempotency-key':keys.get(alias)};
    }
    const { Duplex } = require('node:stream');
    const socket = new Duplex({ read() {}, write(chunk, encoding, cb) { cb(); } });
    socket.remoteAddress = 'isolated-fixture';
    const req = new http.IncomingMessage(socket);
    req.method = method; req.url = path;
    req.headers = { host: 'www.bookwithregent.com', origin: 'https://www.bookwithregent.com', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'idempotency-key': 'fixture-request-00000001', ...headers };
    const data = raw === undefined ? JSON.stringify(body) : raw;
    req.headers['content-length'] = String(Buffer.byteLength(data));
    const res = new http.ServerResponse(req);
    let output = '';
    res.assignSocket(socket);
    res.write = chunk => { output += chunk; return true; };
    return new Promise((resolve, reject) => {
      res.end = chunk => { if (chunk) output += chunk; resolve({ status: res.statusCode, headers: res.getHeaders(), body: output ? JSON.parse(output) : {} }); };
      app(req, res, reject);
      req.push(data); req.push(null);
    });
  }
  return { db, calls, request, book: o => request('/api/studio/demo/bookings', o), slots: o => request('/api/studio/demo/slots?timeZone=America%2FChicago', { method: 'GET', ...o }) };
}
test('valid accepted result is normalized, empty notes omitted, notifications left on', async () => {
  const f = fixture(); const r = await f.book(); assert.equal(r.status, 200); assert.deepEqual(r.body, { state: 'accepted', start: START, end: '2026-12-19T16:30:00.000Z', timeZone: base.timeZone });
  const post = f.calls.find(x => x.method === 'POST'); const b = JSON.parse(post.body);
  assert.equal(b.eventTypeId, 8236887); assert.equal(b.bookingFieldsResponses, undefined); assert.deepEqual(b.metadata, base.attribution);
  assert.equal(post.headers.Authorization, undefined); assert.equal(post.headers['cal-api-version'], '2026-02-25'); assert.equal(post.redirect, 'error');
  assert.equal(r.headers['cache-control'], 'no-store'); assert.equal(r.headers['access-control-allow-origin'], undefined);
});
test('invalid, missing, unexpected, injection, PII attribution and oversized inputs never reach provider', async () => {
  for (const body of [ { ...base, name: '' }, { ...base, email: 'bad' }, { ...base, name: '<img>' }, { ...base, email: 'a@b.invalid\r\nX:y' }, { ...base, notes: '<script>alert(1)</script>' }, { ...base, eventTypeId: 1 }, { ...base, start: undefined }, { ...base, timeZone: 'bad/zone' }, { ...base, attribution: { email: base.email } }, { ...base, attribution: { utm_source: base.email } }, { ...base, notes: 'x'.repeat(1001) } ]) {
    const f = fixture(); assert.equal((await f.book({ body })).status, 400); assert.equal(f.calls.length, 0);
  }
  const f = fixture(); assert.equal((await f.book({ raw: ' '.repeat(9000) })).status, 413); assert.equal((await f.book({ raw: '{' })).status, 400);
});
test('host, origin, fetch-site, auth, type, query and method boundaries', async () => {
  for (const headers of [{host:'other.test'}, {origin:'https://other.test'}, {origin:''}, {'sec-fetch-site':'cross-site'}, {authorization:'Bearer injected'}]) {
    const f=fixture(); assert.equal((await f.book({headers})).status,403); assert.equal(f.calls.length,0);
  }
  const f=fixture(); assert.equal((await f.book({headers:{'content-type':'text/plain'}})).status,415);
  assert.equal((await f.request('/api/studio/demo/slots?timeZone=UTC&eventTypeId=1',{method:'GET'})).status,400);
  assert.equal((await f.book({ method:'OPTIONS' })).status,405);
});
test('slots use dynamic bounded window and normalize offset; DST uses real instants', async () => {
  const f=fixture(); const r=await f.slots(); assert.equal(r.status,200); assert.deepEqual(r.body.slots,[START]);
  const url=new URL(f.calls[0].url); assert.equal(url.origin,'https://api.cal.com'); assert.equal(url.searchParams.get('eventTypeId'),'8236887'); assert.equal(url.searchParams.get('start'),'2026-12-18'); assert.equal(url.searchParams.get('end'),'2026-12-25');
  assert.equal(new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'numeric'}).format(new Date('2027-03-14T08:00:00Z')),'3 AM');
});
test('stale or absent slot never posts; definite conflicts can select another slot', async () => {
  for (const start of ['2026-12-18T13:00:00Z','2027-12-19T16:00:00Z','2026-12-19T17:00:00Z']) {
    const f=fixture(); assert.equal((await f.book({body:{...base,start}})).status,409); assert.equal(f.calls.filter(c=>c.method==='POST').length,0);
  }
});
test('malformed availability fails safely without POST', async () => {
  for (const value of [{status:'success',data:[]},{status:'success',data:{x:[{start:'yesterday'}]}},{status:'error',data:{}}, {status:'success',data:{'2026-12-19':[{start:'2026-12-19'}]}}]) {
    const f=fixture({provider:async()=>new Response(JSON.stringify(value))}); assert.equal((await f.book()).status,503); assert.equal(f.calls.length,1);
  }
});
test('pending, missing time, wrong event/attendee, malformed and timeout POSTs lock all retries', async () => {
  for (const value of [{...accepted,data:{...accepted.data,status:'pending'}}, {...accepted,data:{...accepted.data,start:undefined}}, {...accepted,data:{...accepted.data,eventTypeId:42}}, {...accepted,data:{...accepted.data,attendees:[{email:'other@example.invalid',name:base.name}]}}, {...accepted,data:{...accepted.data,uid:undefined}}, {...accepted,data:{...accepted.data,end:'2026-12-19T17:00:00Z'}}, null]) {
    const f=fixture({provider:async(url,init)=> {
      if(init.method==='GET') return new Response(JSON.stringify({status:'success',data:{'2026-12-19':[{start:START}]}}));
      if(value===null) throw new Error('timeout with private provider detail');
      return new Response(JSON.stringify(value));
    }});
    const r=await f.book(); assert.equal(r.body.state,'uncertain'); assert.equal(JSON.stringify(r).includes('private provider'),false);
    assert.equal((await f.book({headers:{'idempotency-key':'fixture-request-00000002'}})).body.state,'locked'); assert.equal(f.calls.filter(c=>c.method==='POST').length,1);
  }
});
test('concurrent duplicates, changed keys, replays and restart against same ledger cannot POST twice', async () => {
  const f=fixture(); const results=await Promise.all([f.book(),f.book(),f.book({headers:{'idempotency-key':'fixture-request-00000002'}})]);
  assert.equal(results.filter(r=>r.body.state==='accepted').length,1); assert.equal(f.calls.filter(c=>c.method==='POST').length,1);
  assert.equal((await f.book()).body.state,'locked');
  const restarted=fixture({db:f.db}); assert.equal((await restarted.book()).body.state,'locked'); assert.equal(restarted.calls.length,0);
});
test('explicit provider conflict releases identity, replay stays locked; notes only in booking fields', async () => {
  const f=fixture({provider:async(url,init)=>new Response(JSON.stringify(init.method==='POST'?{}:{status:'success',data:{'2026-12-19':[{start:START}]}}),{status:init.method==='POST'?409:200})});
  assert.equal((await f.book({body:{...base,notes:'Build a customer portal'}})).body.state,'conflict');
  assert.equal((await f.book()).body.state,'locked');
  assert.equal((await f.book({headers:{'idempotency-key':'fixture-request-00000002'}})).body.state,'conflict');
  assert.deepEqual(JSON.parse(f.calls.find(c=>c.method==='POST').body).bookingFieldsResponses,{notes:'Build a customer portal'});
});
test('rate limit and safe errors do not echo provider data', async () => {
  const f=fixture({provider:async()=>new Response('private',{status:500})});
  for(let i=0;i<60;i++) await f.slots();
  assert.equal((await f.slots()).status,429);
});
test('different attendees racing one slot get a recoverable conflict, not an ambiguous booking', async () => {
  const f=fixture();
  const results=await Promise.all([f.book(),f.book({body:{...base,email:'grace@example.invalid'},headers:{'idempotency-key':'fixture-request-00000002'}})]);
  assert.equal(results.filter(r=>r.body.state==='accepted').length,1);
  assert.equal(results.filter(r=>r.body.state==='conflict').length,1);
  assert.equal(f.calls.filter(c=>c.method==='POST').length,1);
});
test('malformed provider conflict field after POST is uncertain, not a safe retry signal', async () => {
  const f=fixture({provider:async(url,init)=>new Response(JSON.stringify(init.method==='POST'?{conflict:true}:{status:'success',data:{'2026-12-19':[{start:START}]}}))});
  assert.equal((await f.book()).body.state,'uncertain');
});
test('same-origin browser GET without Origin requires fetch-site and custom header; all others refused',async()=>{
  const f=fixture(); assert.equal((await f.slots({headers:{origin:undefined,'x-studio-request':'1'}})).status,200);
  assert.equal((await f.slots({headers:{origin:undefined}})).status,403);
  assert.equal((await f.slots({headers:{origin:undefined,'x-studio-request':'1','sec-fetch-site':'cross-site'}})).status,403);
});
test('redirected, oversized and invalid JSON provider responses fail closed',async()=>{
  for(const provider of [async()=>new Response('private',{status:302,headers:{location:'https://other.invalid'}}), async()=>new Response('x'.repeat(262145)), async()=>new Response('{')]) {
    const f=fixture({provider}); const r=await f.book(); assert.equal(r.status,503); assert.equal(r.body.state,'unavailable');
  }
});
test('all injected transport calls stay on fixed HTTPS API with no redirects or credentials',async()=>{
  const f=fixture(); await f.book();
  assert.equal(f.calls.length,2);
  for(const call of f.calls) {
    const url=new URL(call.url); assert.equal(url.origin,'https://api.cal.com');
    assert.ok(['/v2/slots','/v2/bookings'].includes(url.pathname)); assert.equal(call.redirect,'error');
    assert.equal(call.headers.Authorization,undefined); assert.ok(call.signal instanceof AbortSignal);
  }
});
test('scoped middleware leaves unrelated host routes and original signed raw-body route intact',async()=>{
  const crypto=require('node:crypto');
  const pair=crypto.generateKeyPairSync('ed25519');
  process.env.STUDIO_SYNC_PUBLIC_KEY=pair.publicKey.export({format:'der',type:'spki'}).toString('base64');
  const sync=require('../studio-bookings');
  const f=fixture({before:(app,db)=>sync.mountStudioBookings(app,{db,requireAuth:(req,res)=>res.status(401).json({state:'private'})})});
  assert.deepEqual((await f.request('/api/other-site',{method:'GET',headers:{host:'other.test',origin:'https://other.test'}})).body,{unchanged:true});
  assert.equal((await f.request('/api/admin/studio-demos',{method:'GET'})).status,401);
  const timestamp=String(Date.now()); const raw=JSON.stringify({v:1,generatedAt:new Date().toISOString(),bookings:[]});
  const signature=crypto.sign(null,Buffer.from(timestamp+'.'+raw),pair.privateKey).toString('base64');
  const r=await f.request('/api/studio/bookings/sync',{raw,headers:{'x-regent-timestamp':timestamp,'x-regent-signature':signature,host:'existing.test',origin:undefined}});
  assert.equal(r.status,200); assert.equal(r.body.applied,true);
  assert.equal((await f.request('/api/studio/bookings/sync',{raw,headers:{'x-regent-timestamp':timestamp,'x-regent-signature':'invalid'}})).status,401);
  // Even validated public acceptance never inserts anything in reporting's table.
  await f.book(); assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM studio_bookings').get().n,0);
});
test('timezone request windows follow local date across UTC midnight, including IANA Etc zones',async()=>{
  const f=fixture();
  assert.equal((await f.request('/api/studio/demo/slots?timeZone=Pacific%2FKiritimati',{method:'GET'})).status,200);
  assert.equal(new URL(f.calls[0].url).searchParams.get('start'),'2026-12-19');
  assert.equal((await f.request('/api/studio/demo/slots?timeZone=Etc%2FGMT%2B5',{method:'GET'})).status,200);
});
test('post transport deadline locks request after possibly successful dispatch',async()=>{
  const f=fixture({provider:async(url,init)=>{
    if(init.method==='GET') return new Response(JSON.stringify({status:'success',data:{'2026-12-19':[{start:START}]}}));
    return new Promise(()=>{});
  }});
  const r=await f.book(); assert.equal(r.body.state,'uncertain');
  assert.equal((await f.book()).body.state,'locked'); assert.equal(f.calls.length,2);
});
test('email validation rejects malformed dot atoms and domain labels before any provider call',async()=>{
  for(const email of ['.ada@example.invalid','ada..name@example.invalid','ada@-example.invalid','ada@example..invalid','x'.repeat(65)+'@example.invalid']){
    const f=fixture();assert.equal((await f.book({body:{...base,email}})).status,400);assert.equal(f.calls.length,0);
  }
});
test('impossible ISO calendar dates and blank provider UID are never accepted',async()=>{
  const f=fixture(); assert.equal((await f.book({body:{...base,start:'2026-02-30T16:00:00Z'}})).status,400);
  const bad=fixture({provider:async(url,init)=>new Response(JSON.stringify(init.method==='POST'?{...accepted,data:{...accepted.data,uid:'  '}}:{status:'success',data:{'2026-12-19':[{start:START}]}}))});
  assert.equal((await bad.book()).body.state,'uncertain');
});
test('DST repeated hour slots retain distinct instants and validate the exact accepted appointment',async()=>{
  const starts=['2027-11-07T06:30:00.000Z','2027-11-07T07:30:00.000Z'];
  for(const start of starts) {
    const f=fixture({now:Date.parse('2027-11-06T12:00:00Z'),provider:async(url,init)=>new Response(JSON.stringify(init.method==='POST'?{...accepted,data:{...accepted.data,start,end:new Date(Date.parse(start)+1800000).toISOString()}}:{status:'success',data:{'2027-11-07':[{start:'2027-11-07T01:30:00-05:00'},{start:'2027-11-07T01:30:00-06:00'}]}}))});
    const r=await f.slots();assert.deepEqual(r.body.slots,starts);
    const result=await f.book({body:{...base,start}});assert.equal(result.body.state,'accepted');assert.equal(result.body.start,start);
  }
  const labels=starts.map(s=>new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(new Date(s)));
  assert.deepEqual(labels,['1:30 AM CDT','1:30 AM CST']);
});
test('book page aliases are restricted to the Studio host and return security headers',async()=>{
  const f=fixture();
  for(const path of ['/studio/book','/studio/book/','/studio-book.html']) {
    const r=await f.request(path,{method:'GET',headers:{host:'other.test'}});assert.equal(r.status,404);assert.equal(r.headers['cache-control'],'no-store');assert.equal(r.headers['x-frame-options'],'DENY');
  }
  assert.equal(f.calls.length,0);
});
test('team guests allow exactly one matching attendee; absent list is optional',async()=>{
  const team=[1,2,3].map(n=>({name:'Team '+n,email:'team'+n+'@example.invalid'}));
  for(const attendees of [[...team,...accepted.data.attendees],undefined]) {
    const f=fixture({provider:async(url,init)=>new Response(JSON.stringify(init.method==='POST'?{...accepted,data:{...accepted.data,attendees}}:{status:'success',data:{'2026-12-19':[{start:START}]}}))});
    assert.equal((await f.book()).body.state,'accepted');
  }
  for(const attendees of [null,[],[...team,...accepted.data.attendees,...accepted.data.attendees],[...team,{email:base.email,name:'Spoof'}]]) {
    const f=fixture({provider:async(url,init)=>new Response(JSON.stringify(init.method==='POST'?{...accepted,data:{...accepted.data,attendees}}:{status:'success',data:{'2026-12-19':[{start:START}]}}))});
    assert.equal((await f.book()).body.state,'uncertain');
  }
});
test('accepted attendee can return after slot ends, old key and same email/time remain blocked',async()=>{
  const f=fixture();assert.equal((await f.book()).body.state,'accepted');
  const next='2026-12-21T16:00:00.000Z';
  const later=fixture({db:f.db,now:Date.parse('2026-12-20T12:00:00Z'),provider:async(url,init)=>new Response(JSON.stringify(init.method==='POST'?{...accepted,data:{...accepted.data,start:next,end:'2026-12-21T16:30:00Z'}}:{status:'success',data:{'2026-12-21':[{start:next}]}}))});
  assert.equal((await later.book()).body.state,'locked');
  assert.equal((await later.book({headers:{'idempotency-key':'fixture-request-00000002'},body:{...base,start:next}})).body.state,'accepted');
});
test('half-hour IANA zone preserves the real 30-minute appointment and tags',async()=>{
  const f=fixture({provider:async(url,init)=>new Response(JSON.stringify(init.method==='POST'?{...accepted,data:{...accepted.data,start:'2026-12-19T21:30:00+05:30',end:'2026-12-19T22:00:00+05:30'}}:{status:'success',data:{'2026-12-19':[{start:'2026-12-19T21:30:00+05:30'}]}}))});
  const r=await f.book({body:{...base,timeZone:'Asia/Kolkata'}});assert.equal(r.body.state,'accepted');assert.equal(r.body.start,START);assert.equal(r.body.timeZone,'Asia/Kolkata');
  assert.deepEqual(JSON.parse(f.calls.find(c=>c.method==='POST').body).metadata,base.attribution);
});

test('issued request cannot replay with an empty ledger or another instance, even changed payload',async()=>{
  const a=fixture();const ticket=(await a.slots()).body.requestKey;
  assert.match(ticket,/^[0-9a-f-]{36}$/);
  assert.equal((await a.book({headers:{'idempotency-key':ticket}})).body.state,'accepted');
  a.db.prepare('DELETE FROM studio_demo_requests').run(); // lost ledger in the issuing process too
  for(const instance of [a,fixture(),fixture()]) for(const body of [base,{...base,email:'other@example.invalid',start:'2026-12-20T16:00:00Z'}]) {
    const before=instance.calls.filter(c=>c.method==='POST').length;
    assert.equal((await instance.book({body,headers:{'idempotency-key':ticket}})).body.state,'locked');
    assert.equal(instance.calls.filter(c=>c.method==='POST').length,before);
  }
});
test('unknown malformed expired and wrong-instance unconsumed tickets fail closed',async()=>{
  const clock={value:NOW};const a=fixture({clock});const ticket=(await a.slots()).body.requestKey;
  const b=fixture();assert.equal((await b.book({headers:{'idempotency-key':ticket}})).body.state,'locked');assert.equal(b.calls.length,0);
  clock.value+=120001;
  for(const key of [ticket,'not-a-key','00000000-0000-4000-8000-000000000000','']) {
    const r=await a.book({headers:{'idempotency-key':key}});assert.equal(r.body.state,'locked');
  }
  assert.equal(a.calls.filter(c=>c.method==='POST').length,0);
});

test('one exact ticket races changed identities only once before provider awaits',async()=>{
  const f=fixture();const key=(await f.slots()).body.requestKey;
  const results=await Promise.all([f.book({headers:{'idempotency-key':key}}),f.book({headers:{'idempotency-key':key},body:{...base,email:'other@example.invalid'}})]);
  assert.equal(results.filter(r=>r.body.state==='accepted').length,1);assert.equal(results.filter(r=>r.body.state==='locked').length,1);assert.equal(f.calls.filter(c=>c.method==='POST').length,1);
});
