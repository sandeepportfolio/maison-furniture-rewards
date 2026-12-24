'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fixture,NOW,START,END,booking,accepted,env}=require('./studio-meta-fixture.cjs');
// Synthetic contacts only. The same raw Cal v2 roster is used at both boundaries.
const DEFAULT_GUESTS=['calendar-one@example.org','calendar-two@example.org','calendar-three@example.org'];
const rosterEnv={...env,STUDIO_META_EXCLUDED_EMAILS:[env.STUDIO_META_EXCLUDED_EMAILS,...DEFAULT_GUESTS].join(','),STUDIO_META_DEFAULT_GUEST_EMAILS:DEFAULT_GUESTS.join(',')};
function rosterRecord() {
  const record=structuredClone(accepted);
  record.data.attendees.push(...DEFAULT_GUESTS.map((email,i)=>({name:'Calendar '+(i+1),email,timeZone:'UTC',displayEmail:email,absent:false})));
  record.data.guests=[...DEFAULT_GUESTS];
  record.data.bookingFieldsResponses.guests=[...DEFAULT_GUESTS];
  return record;
}
function rosterFixture(options={}) {
  const f=fixture({env:rosterEnv,accepted:rosterRecord(),...options});
  f.current.value=rosterRecord();return f;
}
test('integrated: explicit default guest roster accepts all three empty names in raw POST and fresh GET with the same minimal event',async()=>{
  const initial=rosterRecord();
  initial.data.attendees.slice(1).forEach(attendee=>{attendee.name='';});
  // Booker is neither the first nor last attendee; nothing infers identity by order.
  initial.data.attendees=[initial.data.attendees[2],initial.data.attendees[0],initial.data.attendees[3],initial.data.attendees[1]];
  const f=fixture({env:rosterEnv,accepted:initial});
  try {
    f.current.value=structuredClone(initial);f.current.value.data.attendees.reverse();f.current.value.data.guests.reverse();
    const r=await f.book();assert.equal(r.body.state,'accepted');
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM studio_bookings').get().n,0);
    assert.equal(f.db.prepare('SELECT state FROM studio_demo_requests WHERE request_key=?').get(r.key).state,'accepted');
    assert.ok(r.body.metaConsent,'matching four-attendee accepted POST must offer consent');
    assert.equal(f.provider.length,3);assert.equal(f.capi.length,0);
    const results=await Promise.all([f.share(r),f.share(r)]);
    assert.equal(results.filter(result=>result.body.state==='shared').length,1);assert.equal(f.capi.length,1);
    const reads=f.provider.filter(call=>new URL(call.url).pathname.startsWith('/v2/bookings/'));
    assert.equal(reads.length,1);assert.equal(reads[0].init.method,'GET');assert.equal(reads[0].init.cache,'no-store');
    assert.equal(reads[0].init.headers.Authorization,undefined);assert.equal(reads[0].init.headers.authorization,undefined);
    const event=JSON.parse(f.capi[0].init.body).data[0];assert.match(event.event_id,/^[0-9a-f-]{36}$/);
    assert.deepEqual(JSON.parse(f.capi[0].init.body),{data:[{event_name:'Schedule',event_time:NOW/1000,event_id:event.event_id,action_source:'website',event_source_url:'https://www.bookwithregent.com/studio/book',user_data:{fbc:'fb.1.'+(NOW-60000)+'.AbC_123-click',client_user_agent:'Fixture Browser/1.0'}}]});
    assert.doesNotMatch(f.capi[0].init.body,/PRIVATE|Customer|Calendar|example|attendees|guests|email|phone|client_ip|external_id|custom_data|private-provider|2026-12-22/);
    assert.equal((await f.share(r)).status,409);assert.equal(f.capi.length,1);
    const page=await f.request('/studio/book',{method:'GET'});
    assert.doesNotMatch(page.text,/calendar-one|calendar-two|calendar-three|STUDIO_META_DEFAULT_GUEST_EMAILS/);
    const post=f.provider.find(call=>call.init.method==='POST');
    assert.deepEqual(JSON.parse(post.init.body),{start:START,eventTypeId:8236887,attendee:{name:booking.name,email:booking.email,timeZone:'UTC'},metadata:booking.attribution,bookingFieldsResponses:{notes:booking.notes}});
  } finally {f.db.close();}
});
test('default guest configuration is optional but any present bad roster disables offers without changing booking acceptance',async t=>{
  const invalid=[['empty',''],['null',null],['boolean',true],['number',3],['array',DEFAULT_GUESTS],['object',{}],
    ['one',DEFAULT_GUESTS[0]],['two',DEFAULT_GUESTS.slice(0,2).join(',')],['four',[...DEFAULT_GUESTS,'operator@example.org'].join(',')],
    ['duplicate',[DEFAULT_GUESTS[0],DEFAULT_GUESTS[0],DEFAULT_GUESTS[2]].join(',')],
    ['case duplicate',[DEFAULT_GUESTS[0],DEFAULT_GUESTS[0].toUpperCase(),DEFAULT_GUESTS[2]].join(',')],
    ['same mailbox aliases',[DEFAULT_GUESTS[0],DEFAULT_GUESTS[0].replace('@','+alias@'),DEFAULT_GUESTS[2]].join(',')],
    ...['not-an-email','other@example.net','person@example.invalid','Calendar <calendar-one@example.org>','calendar-one@example.org\r\nInjected: yes','<script>@example.org',
      '.calendar@example.org','calendar..one@example.org','a'.repeat(65)+'@example.org','a@'+('b'.repeat(63)+'.').repeat(4)+'org'].map(value=>['invalid entry '+JSON.stringify(value),[value,...DEFAULT_GUESTS.slice(1)].join(',')]),
    ['trailing comma',DEFAULT_GUESTS.join(',')+','],['leading comma',','+DEFAULT_GUESTS.join(',')],['empty entry',DEFAULT_GUESTS.join(',,')],['oversized','x'.repeat(8193)]];
  for(const [label,value] of invalid)await t.test(label,async()=>{
    for(const record of [accepted,rosterRecord()]) {
      const f=fixture({env:{...rosterEnv,STUDIO_META_DEFAULT_GUEST_EMAILS:value},accepted:record});
      try {
        const r=await f.book();assert.equal(r.body.state,'accepted');assert.equal(r.body.metaConsent,undefined);
        const page=await f.request('/studio/book',{method:'GET'});assert.match(page.text,/id="studio-meta-availability" content="disabled"/);
        assert.equal(f.capi.length,0);assert.equal(f.provider.filter(c=>c.init.method==='POST').length,1);
        assert.equal(f.provider.filter(c=>new URL(c.url).pathname.startsWith('/v2/bookings/')).length,0);
      } finally {f.db.close();}
    }
  });
});
test('configured guests require explicit addresses even within an internal domain; mailbox case and list order do not establish identity',async()=>{
  const config={...env,STUDIO_META_INTERNAL_DOMAINS:env.STUDIO_META_INTERNAL_DOMAINS+',example.org',STUDIO_META_DEFAULT_GUEST_EMAILS:' '+DEFAULT_GUESTS.map(email=>email.toUpperCase()).reverse().join(' , ')+' '};
  const f=rosterFixture({env:config});
  try {
    const data=f.current.value.data;
    data.attendees.forEach(attendee=>{attendee.email=attendee.email.toUpperCase();});
    data.guests=data.guests.map(email=>email.toUpperCase());data.bookingFieldsResponses.guests.reverse();
    data.bookingFieldsResponses.email=booking.email.toUpperCase();f.current.value={status:'success',data:[data]};
    const r=await f.book();assert.ok(r.body.metaConsent);assert.equal((await f.share(r)).body.state,'shared');assert.equal(f.capi.length,1);
  } finally {f.db.close();}
  const unknown=rosterRecord();unknown.data.attendees[1].email='calendar-four@example.org';
  unknown.data.guests[0]='calendar-four@example.org';unknown.data.bookingFieldsResponses.guests[0]='calendar-four@example.org';
  for(const phase of ['POST','GET']) {
    const f=rosterFixture({env:config,...(phase==='POST'?{accepted:unknown}:{})});
    try {const r=await f.book();assert.equal(r.body.state,'accepted');if(phase==='POST')assert.equal(r.body.metaConsent,undefined);else {f.current.value=unknown;assert.notEqual((await f.share(r)).body.state,'shared');}assert.equal(f.capi.length,0);}finally{f.db.close();}
  }
});
test('initial POST and fresh GET reject incomplete, duplicate, unknown, contradictory, malformed or marked roster evidence',async t=>{
  const cases=[
    ['missing attendees',d=>delete d.attendees],['empty attendees',d=>{d.attendees=[];},'uncertain'],
    ['attendees object',d=>{d.attendees={};},'uncertain'],['attendee null',d=>{d.attendees[1]=null;},'uncertain'],
    ['one-booker fallback',d=>{d.attendees=d.attendees.slice(0,1);d.guests=[];d.bookingFieldsResponses.guests=[];}],
    ['missing guest attendee',d=>d.attendees.pop()],['extra guest attendee',d=>d.attendees.push({name:'Other Person',email:'other@example.net'})],
    ['duplicate guest attendee',d=>{d.attendees[2]=d.attendees[1];}],['duplicate booker',d=>{d.attendees[1]=d.attendees[0];},'uncertain'],
    ['unknown excluded attendee',d=>{d.attendees[1].email='operator@example.org';}],['unknown external attendee',d=>{d.attendees[1].email='other@example.net';}],
    ['coordinated unknown excluded guest',d=>{d.attendees[1].email='operator@example.org';d.guests[0]='operator@example.org';d.bookingFieldsResponses.guests[0]='operator@example.org';}],
    ['guest plus alias',d=>{d.attendees[1].email=DEFAULT_GUESTS[0].replace('@','+alias@');}],
    ['different booker email',d=>{d.attendees[0].email='other@example.com';},'uncertain'],['different booker name',d=>{d.attendees[0].name='Different Person';},'uncertain'],
    ['malformed attendee email',d=>{d.attendees[1].email='not-an-email';}],['attendee email object',d=>{d.attendees[1].email={value:DEFAULT_GUESTS[0]};},'uncertain'],
    ['injected attendee email',d=>{d.attendees[1].email=DEFAULT_GUESTS[0]+'\r\nInjected: yes';}],
    ['injected guest name',d=>{d.attendees[1].name='<script>value</script>';}],['control guest name',d=>{d.attendees[1].name='Calendar\u0000One';}],
    ['empty booker name',d=>{d.attendees[0].name='';},'uncertain'],['oversized guest name',d=>{d.attendees[1].name='a'.repeat(101);}],
    ['whitespace guest name',d=>{d.attendees[1].name=' ';}],['missing guest name',d=>delete d.attendees[1].name,'uncertain'],
    ['null guest name',d=>{d.attendees[1].name=null;},'uncertain'],
    ['empty unconfigured internal guest name',d=>{d.attendees[1].name='';d.attendees[1].email='operator@example.org';}],
    ['empty guest plus alias name',d=>{d.attendees[1].name='';d.attendees[1].email=DEFAULT_GUESTS[0].replace('@','+alias@');}],
    ['QA guest name',d=>{d.attendees[1].name='QA Visitor';}],['QA title',d=>{d.title='Test appointment';}],
    ['QA response',d=>{d.bookingFieldsResponses.notes={value:'smoke session'};}],['QA metadata',d=>{d.metadata={tags:['internal']};}],
    ['response email absent',d=>delete d.bookingFieldsResponses.email],['response email conflict',d=>{d.bookingFieldsResponses.email='other@example.com';}],
    ['response email guest',d=>{d.bookingFieldsResponses.email=DEFAULT_GUESTS[0];}],['response email malformed',d=>{d.bookingFieldsResponses.email='not-an-email';}],
    ['response email object',d=>{d.bookingFieldsResponses.email={value:booking.email};}],['response email null',d=>{d.bookingFieldsResponses.email=null;}],
    ['response name conflict',d=>{d.bookingFieldsResponses.name='Different Person';}],['booking fields absent',d=>delete d.bookingFieldsResponses],
    ['booking fields array',d=>{d.bookingFieldsResponses=[];}],['booking fields null',d=>{d.bookingFieldsResponses=null;}],
    ['alternate response booker conflict',d=>{d.responses={email:'other@example.com'};}],['alternate response guests conflict',d=>{d.responses={guests:[]};}],
    ['alternate response malformed',d=>{d.responses='unknown';}],['cancelled',d=>{d.status='cancelled';},'uncertain'],
    ['rescheduled',d=>{d.rescheduledToUid='new-booking';}],['conflicting event',d=>{d.eventType={id:1};}]
  ];
  for(const field of ['guests','bookingFieldsResponses.guests'])for(const [label,value] of [
    ['absent',undefined],['empty',[]],['missing',DEFAULT_GUESTS.slice(1)],['extra',[...DEFAULT_GUESTS,'other@example.net']],
    ['duplicate',[DEFAULT_GUESTS[0],DEFAULT_GUESTS[0],DEFAULT_GUESTS[2]]],['case duplicate',[DEFAULT_GUESTS[0],DEFAULT_GUESTS[0].toUpperCase(),DEFAULT_GUESTS[2]]],
    ['unknown excluded',['operator@example.org',...DEFAULT_GUESTS.slice(1)]],['unknown external',['other@example.net',...DEFAULT_GUESTS.slice(1)]],
    ['booker in guests',[booking.email,...DEFAULT_GUESTS.slice(1)]],['plus alias',[DEFAULT_GUESTS[0].replace('@','+alias@'),...DEFAULT_GUESTS.slice(1)]],
    ['object entry',[{email:DEFAULT_GUESTS[0]},...DEFAULT_GUESTS.slice(1)]],['null',null],['string',DEFAULT_GUESTS.join(',')],
    ['oversized entry',['a'.repeat(255)+'@example.org',...DEFAULT_GUESTS.slice(1)]],['injected entry',[DEFAULT_GUESTS[0]+'\nInjected',...DEFAULT_GUESTS.slice(1)]]
  ])cases.push([field+' '+label,d=>{const target=field.includes('.')?d.bookingFieldsResponses:d;if(value===undefined)delete target.guests;else target.guests=structuredClone(value);}]);
  for(const [label,change,postState='accepted'] of cases)for(const phase of ['POST','GET'])await t.test(phase+' '+label,async()=>{
    const record=rosterRecord();change(record.data);
    const f=rosterFixture(phase==='POST'?{accepted:record}:{});
    try {
      const r=await f.book();assert.equal(r.body.state,phase==='POST'?postState:'accepted');
      if(phase==='POST')assert.equal(r.body.metaConsent,undefined);
      else {assert.ok(r.body.metaConsent);f.current.value=record;assert.notEqual((await f.share(r)).body.state,'shared');assert.equal((await f.share(r)).status,409);}
      assert.equal(f.capi.length,0);assert.equal(f.provider.filter(c=>c.init.method==='POST').length,1);
    } finally {f.db.close();}
  });
});
test('absent roster preserves safe one-booker evidence but never permits guests or contradictory response bookers',async()=>{
  const minimal=structuredClone(accepted);delete minimal.data.guests;delete minimal.data.bookingFieldsResponses;
  const f=fixture({accepted:minimal});
  try {f.current.value=minimal;const r=await f.book();assert.ok(r.body.metaConsent);assert.equal((await f.share(r)).body.state,'shared');}finally{f.db.close();}
  for(const [config,record] of [[env,rosterRecord()],[rosterEnv,accepted]]) {
    const f=fixture({env:config,accepted:record});try{const r=await f.book();assert.equal(r.body.state,'accepted');assert.equal(r.body.metaConsent,undefined);assert.equal(f.capi.length,0);}finally{f.db.close();}
  }
  for(const change of [d=>{d.bookingFieldsResponses.email='other@example.com';},d=>{d.bookingFieldsResponses.guests=[DEFAULT_GUESTS[0]];},d=>{d.responses={email:'other@example.com'};}])for(const phase of ['POST','GET']) {
    const record=structuredClone(accepted);change(record.data);const f=fixture(phase==='POST'?{accepted:record}:{});
    try{const r=await f.book();assert.equal(r.body.state,'accepted');if(phase==='POST')assert.equal(r.body.metaConsent,undefined);else{f.current.value=record;assert.notEqual((await f.share(r)).body.state,'shared');}assert.equal(f.capi.length,0);}finally{f.db.close();}
  }
});
test('operator or QA original bookers remain excluded when the three default guests match',async()=>{
  for(const email of ['operator@example.org','operator+alias@example.org',DEFAULT_GUESTS[0],'person@bookwithregent.com','qa@example.com']) {
    const record=rosterRecord();record.data.attendees[0].email=email;record.data.bookingFieldsResponses.email=email;
    const f=rosterFixture({accepted:record});try{const r=await f.book({body:{...booking,email}});assert.equal(r.body.state,email===DEFAULT_GUESTS[0]?'uncertain':'accepted');assert.equal(r.body.metaConsent,undefined);assert.equal(f.capi.length,0);}finally{f.db.close();}
  }
});
test('roster never bypasses stale, malformed, oversized or failed provider evidence and cannot retry it',async()=>{
  const raw=JSON.stringify(rosterRecord());
  const oversized=rosterRecord();oversized.data.metadata={padding:'x'.repeat(262145)};
  const initial=rosterFixture({accepted:oversized});try{const r=await initial.book();assert.equal(r.body.state,'uncertain');assert.equal(r.body.metaConsent,undefined);assert.equal(initial.capi.length,0);}finally{initial.db.close();}
  for(const currentFetch of [async()=>new Response('{'),async()=>new Response(JSON.stringify(oversized)),async()=>new Response(raw,{status:500}),
    ...[{age:'1'},{date:new Date(NOW-30001).toUTCString()},{date:new Date(NOW+11000).toUTCString()},{warning:'110 fixture "Response is stale"'},{warning:'111 fixture "Revalidation failed"'}].map(headers=>async()=>new Response(raw,{headers}))]) {
    const f=rosterFixture({currentFetch,snapshot:{}});try{const r=await f.book();assert.ok(r.body.metaConsent);assert.notEqual((await f.share(r)).body.state,'shared');assert.equal((await f.share(r)).status,409);assert.equal(f.capi.length,0);assert.equal(f.provider.filter(c=>new URL(c.url).pathname.startsWith('/v2/bookings/')).length,1);}finally{f.db.close();}
  }
});
test('roster does not override consent, request schema, expiry or original ledger binding',async()=>{
  for(const overrides of [{headers:{'sec-gpc':'1'}},{headers:{'x-studio-opt-out':'1'}},{body:{decision:'decline'}},{body:{decision:'withdraw'}},{body:{gpc:true}}]) {
    const f=rosterFixture();try{const r=await f.book();await f.share(r,overrides);assert.equal((await f.share(r)).status,409);assert.equal(f.capi.length,0);assert.equal(f.provider.length,3);}finally{f.db.close();}
  }
  const initial=rosterFixture();try{assert.equal((await initial.book({headers:{'sec-gpc':'1'}})).body.metaConsent,undefined);assert.equal(initial.capi.length,0);}finally{initial.db.close();}
  for(const body of [{guests:DEFAULT_GUESTS},{STUDIO_META_DEFAULT_GUEST_EMAILS:DEFAULT_GUESTS.join(',')},{email:booking.email},{fbclid:'x\nInjected'}]) {
    const f=rosterFixture();try{const r=await f.book();assert.equal((await f.share(r,{body})).status,400);assert.equal(f.capi.length,0);assert.equal(f.provider.length,3);}finally{f.db.close();}
  }
  for(const change of [f=>{f.clock.value+=300000;},f=>f.db.prepare("UPDATE studio_demo_requests SET identity_hash='changed'").run(),f=>f.db.prepare("UPDATE studio_demo_requests SET state='completed'").run()]) {
    const f=rosterFixture();try{const r=await f.book();change(f);assert.notEqual((await f.share(r)).body.state,'shared');assert.equal(f.capi.length,0);assert.equal((await f.share(r)).status,409);}finally{f.db.close();}
  }
  for(const action of ['withdraw','expire','revoke ledger']) {
    let resolve,enter;const entered=new Promise(done=>{enter=done;});
    const f=rosterFixture({currentFetch:()=>new Promise(done=>{resolve=done;enter();})});
    try {
      const r=await f.book(),sharing=f.share(r);await entered;
      if(action==='withdraw')assert.equal((await f.share(r,{body:{decision:'withdraw'}})).body.state,'withdrawn');
      if(action==='expire')f.clock.value+=300000;
      if(action==='revoke ledger')f.db.prepare("UPDATE studio_demo_requests SET state='completed'").run();
      resolve(new Response(JSON.stringify(rosterRecord())));assert.notEqual((await sharing).body.state,'shared');assert.equal(f.capi.length,0);assert.equal((await f.share(r)).status,409);
    } finally {f.db.close();}
  }
});
test('default off, invalid credentials or missing/malformed required server exclusions never offer sharing',async()=>{
  for(const options of [{env:{}},{env:{...env,STUDIO_META_SCHEDULE_ENABLED:'false'}},{env:{...env,STUDIO_META_DATASET_ID:'../bad'}},{env:{...env,STUDIO_META_ACCESS_TOKEN:'bad\nheader'}},
    ...['',undefined,'bad/domain','example.org'].map(value=>({env:{...env,STUDIO_META_INTERNAL_DOMAINS:value}})),
    ...['',undefined,'not-an-email','.operator@example.org','operator..alias@example.org','operator@example.org,'].map(value=>({env:{...env,STUDIO_META_EXCLUDED_EMAILS:value}}))]) {
    const f=fixture(options),r=await f.book();assert.equal(r.body.state,'accepted');assert.equal(r.body.metaConsent,undefined);assert.equal(f.capi.length,0);f.db.close();
  }
});
// The switch is the literal string "true". An absent flag, another case, another truthy
// spelling or surrounding spaces leaves sharing off even when every other setting is valid.
test('sharing is on only for STUDIO_META_SCHEDULE_ENABLED exactly "true" with the four other required settings valid',async t=>{
  const {STUDIO_META_SCHEDULE_ENABLED:flag,...others}=env;
  assert.equal(flag,'true');assert.equal('STUDIO_META_SCHEDULE_ENABLED' in others,false);
  assert.deepEqual(Object.keys(others).sort(),['STUDIO_META_ACCESS_TOKEN','STUDIO_META_DATASET_ID','STUDIO_META_EXCLUDED_EMAILS','STUDIO_META_INTERNAL_DOMAINS']);
  const reads=f=>f.provider.filter(c=>new URL(c.url).pathname.startsWith('/v2/bookings/')).length;
  async function off(config) {
    const f=fixture({env:config});
    try {
      const page=await f.request('/studio/book',{method:'GET'});assert.equal(page.status,200);
      assert.match(page.text,/id="studio-meta-availability" content="disabled"/);assert.doesNotMatch(page.text,/id="studio-meta-availability" content="enabled"/);
      const r=await f.book();assert.equal(r.body.state,'accepted');assert.equal(r.body.metaConsent,undefined);
      // No offer means no reference: a well-formed but unissued one has nothing to act on.
      const attempt=await f.share({key:r.key,body:{metaConsent:{reference:require('node:crypto').randomUUID()}}});
      assert.equal(attempt.status,409);assert.equal(attempt.body.state,'unavailable');
      assert.equal(f.capi.length,0);assert.equal(reads(f),0);assert.equal(f.provider.filter(c=>c.init.method==='POST').length,1);
    } finally {f.db.close();}
  }
  await t.test('off: flag absent, other four present',()=>off(others));
  for(const value of ['TRUE','1','yes',' true ','True'])await t.test('off: flag '+JSON.stringify(value)+', other four present',()=>off({...others,STUDIO_META_SCHEDULE_ENABLED:value}));
  for(const name of Object.keys(others))await t.test('off: flag "true" but '+name+' absent',()=>{const config={...env};delete config[name];return off(config);});
  await t.test('on: flag "true", other four present',async()=>{
    const f=fixture({env:{...others,STUDIO_META_SCHEDULE_ENABLED:'true'}});
    try {
      const page=await f.request('/studio/book',{method:'GET'});assert.equal(page.status,200);
      assert.match(page.text,/id="studio-meta-availability" content="enabled"/);assert.doesNotMatch(page.text,/id="studio-meta-availability" content="disabled"/);
      const r=await f.book();assert.equal(r.body.state,'accepted');assert.match(r.body.metaConsent.reference,/^[0-9a-f-]{36}$/);assert.equal(f.capi.length,0);
      assert.equal((await f.share(r)).body.state,'shared');assert.equal(f.capi.length,1);assert.equal(reads(f),1);
    } finally {f.db.close();}
  });
});
test('booking HTML exposes only a default-off availability bit and never configuration',async()=>{
  for(const [config,availability] of [[{},'disabled'],[env,'enabled']]) {
    const f=fixture({env:config}),r=await f.request('/studio/book',{method:'GET'});
    assert.equal(r.status,200);assert.ok(r.text.includes('id="studio-meta-availability" content="'+availability+'"'));
    assert.doesNotMatch(r.text,/fixture-token|123456789|Bearer|STUDIO_META_ACCESS_TOKEN|operator@example.org|STUDIO_META_EXCLUDED_EMAILS/);assert.equal(r.headers['cache-control'],'no-store');assert.equal(f.capi.length,0);assert.equal(f.provider.length,0);f.db.close();
  }
});
test('integrated: real accepted Cal shape and original ledger offer without a snapshot; only Share re-reads exact UID and sends once',async()=>{
  const f=fixture();const r=await f.book();assert.equal(r.body.state,'accepted');
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM studio_bookings').get().n,0);
  assert.equal(f.db.prepare('SELECT state FROM studio_demo_requests WHERE request_key=?').get(r.key).state,'accepted');
  assert.equal(f.provider.length,3);assert.equal(f.provider.filter(c=>new URL(c.url).pathname.startsWith('/v2/bookings/')).length,0);
  assert.match(r.body.metaConsent.reference,/^[0-9a-f-]{36}$/);assert.equal(r.body.metaConsent.expiresAt,NOW+300000);assert.equal(f.capi.length,0);
  const results=await Promise.all([f.share(r),f.share(r)]);assert.equal(results.filter(x=>x.body.state==='shared').length,1);assert.equal(f.capi.length,1);
  const reads=f.provider.filter(c=>new URL(c.url).pathname.startsWith('/v2/bookings/'));assert.equal(reads.length,1);
  assert.equal(reads[0].url,'https://api.cal.com/v2/bookings/private-provider-uid');assert.equal(reads[0].init.method,'GET');
  assert.equal(reads[0].init.headers['cal-api-version'],'2024-08-13');assert.equal(reads[0].init.cache,'no-store');
  assert.equal(reads[0].init.redirect,'error');assert.ok(reads[0].init.signal instanceof AbortSignal);
  assert.equal(reads[0].init.headers.Authorization,undefined);assert.equal(reads[0].init.headers.authorization,undefined);
  const {url,init}=f.capi[0];assert.equal(url,'https://graph.facebook.com/v27.0/123456789/events');assert.equal(init.method,'POST');assert.equal(init.redirect,'error');assert.ok(init.signal instanceof AbortSignal);
  assert.deepEqual(init.headers,{'Content-Type':'application/json',Authorization:'Bearer fixture-token-not-a-credential'});
  const payload=JSON.parse(init.body);const event=payload.data[0];assert.match(event.event_id,/^[0-9a-f-]{36}$/);
  assert.deepEqual(payload,{data:[{event_name:'Schedule',event_time:NOW/1000,event_id:event.event_id,action_source:'website',event_source_url:'https://www.bookwithregent.com/studio/book',user_data:{fbc:'fb.1.'+(NOW-60000)+'.AbC_123-click',client_user_agent:'Fixture Browser/1.0'}}]});
  assert.doesNotMatch(init.body,/PRIVATE|Customer|example|private-provider|2026-12-22|email|phone|client_ip|external_id|custom_data|access_token/);f.db.close();
});
test('origin, methods, schema, body size, URL identifiers, authorization and session binding fail closed',async()=>{
  const f=fixture(),r=await f.book();
  for(const headers of [{origin:'https://evil.invalid'},{host:'evil.invalid'},{'sec-fetch-site':'cross-site'},{authorization:'Bearer injected'},{'idempotency-key':'other-session'}])assert.ok((await f.share(r,{headers})).status>=400);
  for(const body of [{...booking},{reference:r.body.metaConsent.reference,decision:'share',fbclid:'bad.id',landingAt:NOW},{reference:r.body.metaConsent.reference,decision:'share',fbclid:'valid',landingAt:NOW+1},{reference:r.body.metaConsent.reference,decision:'share',fbclid:'valid',landingAt:NOW-3600001},{reference:r.body.metaConsent.reference,decision:'share',fbclid:'valid',landingAt:NOW,email:'injected'}])assert.equal((await f.request('/api/studio/demo/meta-consent',{body,headers:{'idempotency-key':r.key}})).status,400);
  assert.equal((await f.share(r,{raw:'x'.repeat(5000)})).status,413);
  assert.equal((await f.request('/api/studio/demo/meta-consent?reference=not-allowed')).status,400);
  assert.equal((await f.request('/api/studio/demo/meta-consent',{method:'GET'})).status,405);
  assert.equal(f.capi.length,0);f.db.close();
});
test('GPC, browser opt-out, decline and withdrawal consume permission permanently',async()=>{
  for(const overrides of [{headers:{'sec-gpc':'1'}},{headers:{'x-studio-gpc':'1'}},{headers:{'x-studio-opt-out':'1'}},{body:{decision:'decline'}},{body:{decision:'withdraw'}},{body:{gpc:true}}]) {
    const f=fixture(),r=await f.book();await f.share(r,overrides);assert.notEqual((await f.share(r)).body.state,'shared');assert.equal(f.capi.length,0);
    assert.equal(f.provider.filter(c=>new URL(c.url).pathname.startsWith('/v2/bookings/')).length,0);f.db.close();
  }
  const f=fixture();assert.equal((await f.book({headers:{'sec-gpc':'1'}})).body.metaConsent,undefined);assert.equal((await f.book()).body.state,'locked');f.db.close();
});
test('withdrawal during the fresh provider read stops a send before dispatch; another session cannot withdraw it',async()=>{
  for(const wrongSession of [false,true]) {
    let resolve,enter;const entered=new Promise(done=>{enter=done;});
    const f=fixture({currentFetch:()=>new Promise(done=>{resolve=done;enter();})}),r=await f.book();const sharing=f.share(r);await entered;
    const withdrawal=await f.share(r,{body:{decision:'withdraw'},...(wrongSession?{headers:{'idempotency-key':'other-session'}}:{})});
    assert.equal(withdrawal.body.state,wrongSession?'unavailable':'withdrawn');resolve(new Response(JSON.stringify(accepted)));
    assert.equal((await sharing).body.state,wrongSession?'shared':'unavailable');assert.equal(f.capi.length,wrongSession?1:0);f.db.close();
  }
});
test('fresh read requires exact UID/time/event/single attendee/accepted status and no cancellation or reschedule',async()=>{
  for(const change of [{status:'cancelled'},{status:'canceled'},{status:'pending'},{uid:'mismatch'},{eventTypeId:1},{start:'2026-12-23T16:00:00.000Z'},{end:START},
    {start:undefined,startTime:START},{end:undefined,endTime:END},{attendees:undefined},{attendees:[]},{attendees:[...accepted.data.attendees,...accepted.data.attendees]},
    {attendees:[{name:booking.name,email:'other@example.com'}]},{attendees:[{name:'Someone Else',email:booking.email}]},
    {rescheduledFromUid:'old'},{rescheduledToUid:'new'},{fromReschedule:'old'},{rescheduled:true},{cancelledAt:new Date(NOW).toISOString()},{cancellationReason:'changed'},{guests:['guest@example.com']}]) {
    const f=fixture(),r=await f.book();assert.ok(r.body.metaConsent);Object.assign(f.current.value.data,change);
    assert.notEqual((await f.share(r)).body.state,'shared',JSON.stringify(change));assert.equal(f.capi.length,0);assert.notEqual((await f.share(r)).body.state,'shared');f.db.close();
  }
  for(const data of [{...accepted.data,status:'pending'},{...accepted.data,attendees:undefined},{...accepted.data,uid:'bad/uid'},{...accepted.data,end:START},{...accepted.data,rescheduledFromUid:'old'},{...accepted.data,fromReschedule:'old'},{...accepted.data,rescheduled:true}]) {
    const f=fixture({accepted:{status:'success',data}}),r=await f.book();assert.equal(r.body.metaConsent,undefined);assert.equal(f.capi.length,0);f.db.close();
  }
});
test('only supported campaign labels offer sharing; tags never override authoritative rejection',async()=>{
  for(const campaign of ['studio_five_1220','studio_calendar']) {
    const f=fixture(),r=await f.book({body:{...booking,attribution:{...booking.attribution,utm_campaign:campaign}}});assert.ok(r.body.metaConsent);
    assert.equal((await f.share(r)).body.state,'shared');assert.equal(f.capi.length,1);assert.doesNotMatch(f.capi[0].init.body,/campaign|utm_|paid|attribution/);f.db.close();
  }
  for(const attribution of [undefined,{}, {...booking.attribution,utm_campaign:'other'}, {...booking.attribution,utm_source:'other'}, {...booking.attribution,utm_medium:'other'}, {...booking.attribution,utm_content:'regent_qa'}]) {
    const f=fixture(),r=await f.book({body:{...booking,attribution}});assert.equal(r.body.state,'accepted');assert.equal(r.body.metaConsent,undefined);assert.equal(f.capi.length,0);f.db.close();
  }
  const f=fixture(),r=await f.book();f.current.value={status:'error',data:accepted.data};assert.notEqual((await f.share(r)).body.state,'shared');assert.equal(f.capi.length,0);f.db.close();
});
test('QA in original name, email, notes or tags and configured internal/operator identities never offer or count',async()=>{
  for(const change of [{name:'QA Visitor'},{name:'Test Visitor'},{notes:'smoke test appointment'},{notes:'internal review'},
    {email:'qa@example.com'},{email:'customer@example.invalid'},{email:'person@bookwithregent.com'},{email:'person@sub.bookwithregent.com'},
    {email:'OPERATOR@example.org'},{email:'operator+calendar@example.org'},{attribution:{...booking.attribution,utm_term:'test_visit'}}]) {
    const data={...accepted.data,attendees:[{name:change.name||booking.name,email:change.email||booking.email}]};
    const f=fixture({accepted:{status:'success',data}}),r=await f.book({body:{...booking,...change}});
    assert.equal(r.body.state,'accepted');assert.equal(r.body.metaConsent,undefined,JSON.stringify(change));assert.equal(f.capi.length,0);f.db.close();
  }
});
test('QA or internal markers in initial and fresh provider fields suppress sharing, including nested notes and metadata tags',async()=>{
  for(const change of [{bookingFieldsResponses:{notes:'QA session'}},{bookingFieldsResponses:{notes:{value:'Test booking'}}},{responses:{notes:{value:'internal review'}}},
    {metadata:{utm_campaign:'qa_booking'}},{metadata:{tags:['testing']}},{tags:['test']},{description:'QA call'},{title:'Internal demo'},
    {attendees:[{name:booking.name,email:'operator@example.org'}]}]) {
    const initial=fixture({accepted:{status:'success',data:{...accepted.data,...change}}}),r1=await initial.book();
    assert.equal(r1.body.metaConsent,undefined,JSON.stringify(change));assert.equal(initial.capi.length,0);initial.db.close();
    const f=fixture(),r=await f.book();Object.assign(f.current.value.data,change);assert.notEqual((await f.share(r)).body.state,'shared',JSON.stringify(change));assert.equal(f.capi.length,0);f.db.close();
  }
});
test('public GET accepts actual object or singleton data envelopes, never ambiguous lists',async()=>{
  for(const value of [{data:accepted.data},{status:'success',data:[accepted.data]}]) {
    const f=fixture(),r=await f.book();f.current.value=value;assert.equal((await f.share(r)).body.state,'shared');f.db.close();
  }
  for(const value of [{data:[]},{data:[accepted.data,accepted.data]},{data:null},accepted.data]) {
    const f=fixture(),r=await f.book();f.current.value=value;assert.notEqual((await f.share(r)).body.state,'shared');assert.equal(f.capi.length,0);f.db.close();
  }
});
test('fresh provider failure, stale response, redirect, malformed/oversized body never fall back to a snapshot or retry',async()=>{
  for(const currentFetch of [async()=>{throw Error('SECRET RAW ERROR');},async()=>new Response('private',{status:404}),async()=>new Response('',{status:302,headers:{location:'https://evil.invalid'}}),
    async()=>({ok:true,redirected:true,body:{cancel:async()=>{}}}),async()=>new Response('{'),async()=>new Response('x'.repeat(262145)),
    async()=>new Response(JSON.stringify(accepted),{headers:{age:'60'}}),async()=>new Response(JSON.stringify(accepted),{headers:{date:new Date(NOW-300001).toUTCString()}})]) {
    const f=fixture({currentFetch,snapshot:{}}),r=await f.book();assert.equal(r.body.state,'accepted');assert.ok(r.body.metaConsent);
    const result=await f.share(r);assert.notEqual(result.body.state,'shared');assert.doesNotMatch(JSON.stringify(result),/SECRET|RAW|private/);await f.share(r);
    assert.equal(f.capi.length,0);assert.equal(f.provider.filter(c=>new URL(c.url).pathname.startsWith('/v2/bookings/')).length,1);f.db.close();
  }
});
test('reference expiry and ledger identity/time/creation mutations fail closed, including during provider await',async()=>{
  for(const change of [f=>f.clock.value+=300000,f=>f.db.prepare("UPDATE studio_demo_requests SET identity_hash='changed'").run(),f=>f.db.prepare("UPDATE studio_demo_requests SET start=?").run(END),f=>f.db.prepare('UPDATE studio_demo_requests SET created_at=created_at+1').run()]) {
    const f=fixture(),r=await f.book();change(f);assert.notEqual((await f.share(r)).body.state,'shared');assert.equal(f.capi.length,0);f.db.close();
  }
  for(const change of [f=>f.clock.value+=300000,f=>f.db.prepare("UPDATE studio_demo_requests SET state='completed'").run()]) {
    let resolve,enter;const entered=new Promise(done=>{enter=done;});
    const f=fixture({currentFetch:()=>new Promise(done=>{resolve=done;enter();})}),r=await f.book();const sharing=f.share(r);
    await entered;change(f);resolve(new Response(JSON.stringify(accepted)));assert.notEqual((await sharing).body.state,'shared');assert.equal(f.capi.length,0);f.db.close();
  }
});
test('fresh read deadline covers headers and body, fails closed and cannot be retried',async()=>{
  await Promise.all([()=>new Promise(()=>{}),async()=>new Response(new ReadableStream({start(){}}))].map(async currentFetch=>{
    const f=fixture({currentFetch}),r=await f.book();assert.notEqual((await f.share(r)).body.state,'shared');
    const reads=f.provider.filter(c=>new URL(c.url).pathname.startsWith('/v2/bookings/'));assert.equal(reads.length,1);assert.equal(reads[0].init.signal.aborted,true);
    await f.share(r);assert.equal(f.capi.length,0);assert.equal(f.provider.filter(c=>new URL(c.url).pathname.startsWith('/v2/bookings/')).length,1);f.db.close();
  }));
});
test('the event describes the original confirmation occurrence, rather than the later share time',async()=>{
  const f=fixture(),r=await f.book();f.clock.value+=60000;assert.equal((await f.share(r)).body.state,'shared');
  assert.equal(JSON.parse(f.capi[0].init.body).data[0].event_time,NOW/1000);f.db.close();
});
test('provider failures and redirects never retry or affect an already accepted booking',async()=>{
  for(const metaFetch of [async()=>{throw Error('SECRET RAW ERROR');},async()=>new Response('private',{status:500}),async()=>new Response('',{status:302,headers:{location:'https://evil.invalid'}}),async()=>({ok:true,redirected:true,body:{cancel:async()=>{}}}),async()=>new Response('x'.repeat(8193)),async()=>new Response('{'),async()=>new Response('{"events_received":0}'),async()=>new Response('{"events_received":1,"error":{"message":"private"}}')]) {
    const f=fixture({metaFetch}),r=await f.book();assert.equal(r.body.state,'accepted');const result=await f.share(r);assert.equal(result.body.state,'unavailable');assert.doesNotMatch(JSON.stringify(result),/SECRET|RAW|private/);await f.share(r);assert.equal(f.capi.length,1);assert.equal(f.provider.filter(c=>c.init.method==='POST').length,1);f.db.close();
  }
});
test('timeout covers headers and body and never retries an unknown dispatch outcome',async()=>{
  for(const metaFetch of [()=>new Promise(()=>{}),async()=>new Response(new ReadableStream({start(){}}))]) {
    const f=fixture({metaFetch}),r=await f.book();assert.equal((await f.share(r)).body.state,'unavailable');assert.equal(f.capi[0].init.signal.aborted,true);await f.share(r);assert.equal(f.capi.length,1);f.db.close();
  }
});
test('a lost reference, changed ledger or wrong process cannot recover consent',async()=>{
  const f=fixture(),r=await f.book(),other=fixture();
  assert.notEqual((await other.share(r)).body.state,'shared');assert.equal(other.capi.length,0);
  f.db.prepare("UPDATE studio_demo_requests SET state='completed'").run();assert.notEqual((await f.share(r)).body.state,'shared');assert.equal(f.capi.length,0);f.db.close();other.db.close();
});
test('consent shares the existing bounded per-socket throttle',async()=>{
  const f=fixture();for(let i=0;i<60;i++)await f.request('/api/studio/demo/meta-consent');assert.equal((await f.request('/api/studio/demo/meta-consent')).status,429);assert.equal(f.capi.length,0);f.db.close();
});
