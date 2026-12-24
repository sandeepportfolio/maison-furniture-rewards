'use strict';
// Optional measurement boundary. No click data enters this module until consent.
const {randomUUID,createHash}=require('node:crypto');
const SOURCE='https://www.bookwithregent.com/studio/book';
const TTL=300000, LANDING_TTL=3600000, TIMEOUT=3000;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CLICK=/^[A-Za-z0-9_-]{1,500}$/;
const CAMPAIGNS=new Set(['studio_five_1220','studio_calendar']);
const MARKER=/(?:^|[^a-z0-9])(qa|test|testing|internal|smoke)(?:[^a-z0-9]|$)/i;
const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const EMAIL=/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const digest=value=>createHash('sha256').update(value).digest('hex');
const identity=(name,email)=>digest(JSON.stringify([name,email.toLowerCase()]));
const mailbox=email=>email.toLowerCase().replace(/\+[^@]*(?=@)/,'');
const object=value=>value!==null && typeof value==='object' && !Array.isArray(value);
const validEmail=value=>typeof value==='string' && value.length<=254 && value.split('@')[0].length<=64 && EMAIL.test(value.toLowerCase());
function exclusions(value,pattern) {
  if(typeof value!=='string' || value.length>8192)return [];
  const entries=value.split(',').map(s=>s.trim().toLowerCase());
  return entries.length && entries.every(s=>s.length<=254 && (!s.includes('@') || s.split('@')[0].length<=64) && pattern.test(s))?entries:[];
}
function createStudioMetaSchedule({db,now,env,metaFetch,currentBooking}) {
  const dataset=env.STUDIO_META_DATASET_ID,token=env.STUDIO_META_ACCESS_TOKEN;
  const domains=exclusions(env.STUDIO_META_INTERNAL_DOMAINS,/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);
  const emails=exclusions(env.STUDIO_META_EXCLUDED_EMAILS,EMAIL).map(mailbox);
  // Absent means the existing one-booker path. A present but invalid roster
  // disables measurement; domains classify configuration, never infer guests.
  const guestConfig=env.STUDIO_META_DEFAULT_GUEST_EMAILS;
  const defaultGuests=exclusions(guestConfig,EMAIL);
  const validGuests=guestConfig===undefined || (defaultGuests.length===3 && new Set(defaultGuests.map(mailbox)).size===3 && defaultGuests.every(internalEmail));
  const configured=env.STUDIO_META_SCHEDULE_ENABLED==='true' &&
    domains.includes('bookwithregent.com') && emails.length>0 && validGuests &&
    typeof dataset==='string' && /^[1-9][0-9]{0,29}$/.test(dataset) &&
    typeof token==='string' && /^[A-Za-z0-9_|-]{20,4096}$/.test(token);
  const pending=new Map(),checking=new Map();
  const blocked=req=>req.get('sec-gpc')==='1' || req.get('x-studio-gpc')==='1' || req.get('x-studio-opt-out')==='1' || req.body?.gpc===true;
  function prune() {for(const [key,value] of pending)if(value.expiresAt<=now()){clearTimeout(value.timer);pending.delete(key);}}
  function internalEmail(email) {
    const domain=email.toLowerCase().split('@')[1];
    return emails.includes(mailbox(email)) || domains.some(d=>domain===d || domain.endsWith('.'+d));
  }
  function excludedEmail(email) {
    const domain=email.toLowerCase().split('@')[1];
    return !domain || internalEmail(email) || /\.(invalid|test|localhost|local)$/.test(domain);
  }
  const marked=value=>MARKER.test(JSON.stringify(value));
  function sameGuests(value) {
    return Array.isArray(value) && value.length===defaultGuests.length && value.every(validEmail) &&
      new Set(value.map(email=>email.toLowerCase())).size===defaultGuests.length && value.every(email=>defaultGuests.includes(email.toLowerCase()));
  }
  function responseBooker(value,booker,required=false) {
    if(value===undefined)return !required;
    return object(value) && (value.name===undefined || value.name===booker.name) &&
      (!(required || value.email!==undefined) || (validEmail(value.email) && value.email.toLowerCase()===booker.email.toLowerCase())) &&
      (!(required || value.guests!==undefined) || sameGuests(value.guests));
  }
  function roster(d,c) {
    if(!Array.isArray(d.attendees) || d.attendees.length!==defaultGuests.length+1 || !d.attendees.every(a=>object(a) && validEmail(a.email) &&
      typeof a.name==='string' && (a.name.length>0 || defaultGuests.includes(a.email.toLowerCase())) && a.name.length<=100 && a.name===a.name.trim() && !/[<>\p{Cc}\p{Cf}]/u.test(a.name)))return false;
    const bookers=d.attendees.filter(a=>identity(a.name,a.email)===c.identity && !excludedEmail(a.email));
    if(bookers.length!==1)return false;
    const booker=bookers[0];
    return sameGuests(d.attendees.filter(a=>a!==booker).map(a=>a.email)) &&
      ((defaultGuests.length===0 && d.guests===undefined) || sameGuests(d.guests)) &&
      responseBooker(d.bookingFieldsResponses,booker,defaultGuests.length>0) && responseBooker(d.responses,booker);
  }
  // The original accepted request ledger binds this process-local offer. Tags
  // only select supported campaigns; they never establish ad attribution.
  function local(c) {
    try {
      const ledger=db.prepare('SELECT state,identity_hash,start,created_at FROM studio_demo_requests WHERE request_key=?').get(c.key);
      return c.acceptedAt<=now() && now()<c.expiresAt && ledger?.state==='accepted' && ledger.identity_hash===c.emailHash &&
        ledger.start===c.start && ledger.created_at===c.createdAt;
    } catch {return false;}
  }
  // Raw Cal.com v2 fields, not relay-normalized startTime/endTime. No fallback
  // to a periodic snapshot: its generatedAt does not prove a per-booking read.
  function exact(d,c) {
    return d && !Array.isArray(d) && d.uid===c.uid && d.status==='accepted' && d.eventTypeId===8236887 &&
      (!d.eventType || d.eventType.id===8236887) && ISO.test(d.start) && ISO.test(d.end) &&
      Date.parse(d.start)===Date.parse(c.start) && Date.parse(d.end)===Date.parse(c.end) &&
      !d.rescheduledFromUid && !d.rescheduledToUid && !d.fromReschedule && !d.rescheduled && !d.reschedulingReason &&
      !d.cancelledAt && !d.canceledAt && !d.cancelled && !d.canceled && !d.cancellationReason &&
      roster(d,c) &&
      !marked([d.title,d.description,d.attendees,d.bookingFieldsResponses,d.responses,d.metadata,d.tags]);
  }
  function offer(req,{key,booking,accepted}) {
    const tags=booking.attribution;
    if(!configured || blocked(req) || !['facebook','instagram','meta'].includes(tags?.utm_source) || tags?.utm_medium!=='paid_social' ||
      !CAMPAIGNS.has(tags?.utm_campaign) || excludedEmail(booking.email) || marked(booking))return;
    const ua=req.get('user-agent');
    if(typeof ua!=='string' || !ua.length || ua.length>512 || /[\p{Cc}\p{Cf}]/u.test(ua))return;
    const ledger=db.prepare('SELECT created_at FROM studio_demo_requests WHERE request_key=?').get(key);
    const c={key,uid:accepted.uid,start:new Date(accepted.start).toISOString(),end:accepted.end,identity:identity(booking.name,booking.email),emailHash:digest(booking.email.toLowerCase()),
      createdAt:ledger?.created_at,acceptedAt:now(),expiresAt:now()+TTL,ua};
    if(!local(c) || !exact(accepted,c))return;
    prune();if(pending.size+checking.size>=10000)return;
    const reference=randomUUID();
    c.timer=setTimeout(()=>pending.delete(reference),TTL);c.timer.unref();pending.set(reference,c);
    return {reference,expiresAt:c.expiresAt};
  }
  async function send(c,b) {
    const payload={data:[{event_name:'Schedule',event_time:Math.floor(c.acceptedAt/1000),event_id:randomUUID(),action_source:'website',event_source_url:SOURCE,
      user_data:{fbc:`fb.1.${b.landingAt}.${b.fbclid}`,client_user_agent:c.ua}}]};
    let timer;
    try {
      await Promise.race([(async()=>{
        const response=await metaFetch(`https://graph.facebook.com/v27.0/${dataset}/events`,{
          method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},
          body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(TIMEOUT)
        });
        if(!response.ok || response.redirected){void response.body?.cancel().catch(()=>{});throw Error('unavailable');}
        const reader=response.body?.getReader();if(!reader)throw Error('unavailable');
        const chunks=[];let size=0;
        try {while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192)throw Error('unavailable');chunks.push(Buffer.from(value));}}
        finally {void reader.cancel().catch(()=>{});}
        const result=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if(result?.events_received!==1 || result.error)throw Error('unavailable');
      })(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('unavailable')),TIMEOUT);})]);
      return true;
    } catch {return false;} finally {clearTimeout(timer);}
  }
  async function handle(req,res) {
    const b=req.body;
    if(req.originalUrl.includes('?') || !b || typeof b!=='object' || Array.isArray(b) || typeof b.reference!=='string' || !UUID.test(b.reference) ||
      !['share','decline','withdraw'].includes(b.decision) || (b.gpc!==undefined && typeof b.gpc!=='boolean') ||
      Object.keys(b).some(k=>!['reference','decision','gpc',...(b.decision==='share'?['fbclid','landingAt']:[])].includes(k)) ||
      (b.decision==='share' && (typeof b.fbclid!=='string' || !CLICK.test(b.fbclid) || !Number.isSafeInteger(b.landingAt) || b.landingAt>now() || b.landingAt<now()-LANDING_TTL)))return res.status(400).json({state:'invalid'});
    // A consumed Share cannot replay, but its owner may withdraw while the
    // provider read is pending, before any Meta request has been dispatched.
    const active=checking.get(b.reference);
    if(b.decision!=='share' && active?.key===req.get('idempotency-key')) {active.withdrawn=true;return res.json({state:'withdrawn'});}
    prune();const c=pending.get(b.reference);
    if(!c || c.key!==req.get('idempotency-key'))return res.status(409).json({state:'unavailable'});
    // Atomic consume before eligibility checks or any await: no replay or retries,
    // including unknown dispatch outcomes. Withdrawal cannot recall a sent event.
    clearTimeout(c.timer);pending.delete(b.reference);
    if(b.decision!=='share')return res.json({state:'withdrawn'});
    if(blocked(req) || b.landingAt>c.acceptedAt || !configured || !local(c))return res.status(403).json({state:'unavailable'});
    checking.set(b.reference,c);
    try {
      const result=await currentBooking(c.uid);
      const d=Array.isArray(result?.data)?(result.data.length===1?result.data[0]:null):result?.data;
      if(c.withdrawn || (result?.status!==undefined && result.status!=='success') || !exact(d,c) || !local(c))return res.status(403).json({state:'unavailable'});
    } catch {return res.status(503).json({state:'unavailable'});} finally {checking.delete(b.reference);}
    const ok=await send(c,b);
    return res.status(ok?200:503).json({state:ok?'shared':'unavailable'});
  }
  return {offer,handle,enabled:configured};
}
module.exports={createStudioMetaSchedule};
