'use strict';
const express=require('express');
const Database=require('better-sqlite3');
const crypto=require('node:crypto');
const http=require('node:http');
const {Duplex}=require('node:stream');
const {mountStudioDemo}=require('../studio-demo');
const NOW=Date.parse('2026-12-21T12:00:00Z');
const START='2026-12-22T16:00:00.000Z';
const END='2026-12-22T16:30:00.000Z';
const tags={utm_source:'facebook',utm_medium:'paid_social',utm_campaign:'studio_five_1220'};
const booking={name:'Customer Fixture',email:'customer@example.com',notes:'PRIVATE ANSWER',start:START,timeZone:'UTC',attribution:tags};
// Cal.com v2 accepted POST and public GET shapes. No eligibility attestation.
const accepted={status:'success',data:{id:123,uid:'private-provider-uid',status:'accepted',eventTypeId:8236887,eventType:{id:8236887,slug:'demo'},start:START,end:END,duration:30,
  createdAt:new Date(NOW).toISOString(),updatedAt:new Date(NOW).toISOString(),
  attendees:[{name:booking.name,email:booking.email,timeZone:'UTC',displayEmail:booking.email,absent:false}],guests:[],bookingFieldsResponses:{name:booking.name,email:booking.email,notes:booking.notes}}};
const env={STUDIO_META_SCHEDULE_ENABLED:'true',STUDIO_META_DATASET_ID:'123456789',STUDIO_META_ACCESS_TOKEN:'fixture-token-not-a-credential',
  STUDIO_META_INTERNAL_DOMAINS:'bookwithregent.com',STUDIO_META_EXCLUDED_EMAILS:'operator@example.org'};
function fixture(options={}) {
  const db=new Database(':memory:');const clock={value:NOW};const capi=[],provider=[];
  db.exec('CREATE TABLE studio_bookings (uid TEXT PRIMARY KEY,start_time TEXT,status TEXT,data TEXT); CREATE TABLE studio_sync_meta (key TEXT PRIMARY KEY,value TEXT)');
  const current={value:structuredClone(accepted)};
  function snapshot(overrides={}) {
    db.prepare('INSERT OR REPLACE INTO studio_sync_meta VALUES (?,?)').run('last_generated_at',new Date(clock.value).toISOString());
    const data={uid:accepted.data.uid,startTime:START,endTime:END,status:'accepted',attendees:accepted.data.attendees,eventType:{id:8236887},responses:{notes:booking.notes},fromReschedule:null,...overrides};
    db.prepare('INSERT OR REPLACE INTO studio_bookings VALUES (?,?,?,?)').run(data.uid,data.startTime,data.status,JSON.stringify(data));
  }
  // A fresh snapshot does not exist when a newly created booking responds.
  if(options.snapshot)snapshot(options.snapshot);
  const app=express();
  mountStudioDemo(app,{db,now:()=>clock.value,metaEnv:options.env||env,metaFetch:async(url,init)=>{capi.push({url,init});return options.metaFetch?options.metaFetch(url,init):new Response('{"events_received":1}');},providerFetch:async(url,init)=>{
    provider.push({url,init});
    if(new URL(url).pathname.startsWith('/v2/bookings/'))return options.currentFetch?options.currentFetch(url,init):new Response(JSON.stringify(current.value));
    return new Response(JSON.stringify(init.method==='POST'?(options.accepted||accepted):{status:'success',data:{'2026-12-22':[{start:START}]}}));
  }});
  app.use((req,res)=>res.status(404).json({state:'missing'}));
  async function request(url,{method='POST',body={},headers={},raw}={}) {
    const socket=new Duplex({read(){},write(chunk,encoding,cb){cb();}});socket.remoteAddress='isolated-meta-fixture';
    const req=new http.IncomingMessage(socket);req.method=method;req.url=url;
    req.headers={host:'www.bookwithregent.com',origin:'https://www.bookwithregent.com','sec-fetch-site':'same-origin','content-type':'application/json','user-agent':'Fixture Browser/1.0',...headers};
    const data=raw===undefined?JSON.stringify(body):raw;req.headers['content-length']=String(Buffer.byteLength(data));
    const res=new http.ServerResponse(req);res.assignSocket(socket);let output='';res.write=chunk=>{output+=chunk;return true;};
    return new Promise((resolve,reject)=>{res.end=chunk=>{if(chunk)output+=chunk;let parsed={};try{parsed=output?JSON.parse(output):{};}catch{parsed=output;}resolve({status:res.statusCode,headers:res.getHeaders(),body:parsed,text:output});};app(req,res,reject);req.push(data);req.push(null);});
  }
  async function book(overrides={}) {
    const slots=await request('/api/studio/demo/slots?timeZone=UTC',{method:'GET'});const key=slots.body.requestKey;
    const result=await request('/api/studio/demo/bookings',{body:booking,...overrides,headers:{'idempotency-key':key,...overrides.headers}});
    return {...result,key};
  }
  function share(confirmed,overrides={}) {
    const decision=overrides.body?.decision||'share';
    return request('/api/studio/demo/meta-consent',{...overrides,body:{reference:confirmed.body.metaConsent?.reference,decision,...(decision==='share'?{fbclid:'AbC_123-click',landingAt:NOW-60000}:{}),...overrides.body},headers:{'idempotency-key':confirmed.key,...overrides.headers}});
  }
  return {db,clock,capi,provider,request,book,share,snapshot,current};
}
module.exports={fixture,NOW,START,END,booking,accepted,env,tags,crypto};
