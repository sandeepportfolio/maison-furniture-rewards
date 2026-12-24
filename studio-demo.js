'use strict';
// Public adapter only. The signed private sync/reporting pipeline is independent.
const express = require('express');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const ORIGIN = 'https://www.bookwithregent.com';
const API = 'https://api.cal.com/v2/';
const EVENT = 8236887;
const CONFLICT = Symbol('provider-conflict');
const DAY = 86400000;
const TAGS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
function zone(value) {
  if (typeof value !== 'string' || value.length > 80 || !/^[A-Za-z0-9_+\-/]+$/.test(value)) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; }
}
function instant(value) {
  if (typeof value !== 'string' || !ISO.test(value) || !Number.isFinite(Date.parse(value))) return false;
  // Date.parse normalizes impossible dates such as February 30; reject them.
  const [year, month, day] = value.slice(0,10).split('-').map(Number);
  const last = new Date(`${String(year).padStart(4,'0')}-${String(month).padStart(2,'0')}-01T00:00:00Z`);
  if (!Number.isFinite(last.getTime())) return false;
  last.setUTCMonth(last.getUTCMonth()+1); last.setUTCDate(0);
  return day >= 1 && day <= last.getUTCDate() && Number(value.slice(11,13)) < 24;
}
function object(value) { return value && typeof value === 'object' && !Array.isArray(value); }
function validInput(b) {
  if (!object(b) || Object.keys(b).some(k => !['name', 'email', 'notes', 'timeZone', 'start', 'attribution'].includes(k))) return false;
  if (typeof b.name !== 'string' || b.name !== b.name.trim() || b.name.length < 1 || b.name.length > 100 || /[<>\p{Cc}\p{Cf}]/u.test(b.name)) return false;
  if (typeof b.email !== 'string' || b.email.length > 254 || b.email.split('@')[0].length > 64 || !/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/.test(b.email)) return false;
  if (b.notes !== undefined && (typeof b.notes !== 'string' || b.notes.length > 1000 || /[<>\p{Cc}\p{Cf}]/u.test(b.notes.replace(/\n/g,'')))) return false;
  if (!zone(b.timeZone) || !instant(b.start)) return false;
  if (b.attribution !== undefined && (!object(b.attribution) || Object.entries(b.attribution).some(([k,v]) => !TAGS.includes(k) || typeof v !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(v)))) return false;
  return true;
}
const SECURITY = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; object-src 'none'",
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
};
function mountStudioDemo(app, { db, now = Date.now, providerFetch = globalThis.fetch, metaFetch = globalThis.fetch, metaEnv = process.env } = {}) {
  const meta=require('./studio-meta-schedule').createStudioMetaSchedule({db,now,env:metaEnv,metaFetch,
    // Same public fixed-origin UID read already used by the relay. No credential.
    currentBooking:uid=>provider('bookings/'+encodeURIComponent(uid),{method:'GET',cache:'no-store',headers:{'cal-api-version':'2024-08-13','Cache-Control':'no-cache, no-store'}})});
  db.exec(`CREATE TABLE IF NOT EXISTS studio_demo_requests (
    request_key TEXT PRIMARY KEY, identity_hash TEXT NOT NULL, start TEXT NOT NULL,
    state TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS studio_demo_identity_lock ON studio_demo_requests(identity_hash)
    WHERE state IN ('working', 'uncertain', 'accepted');
  CREATE UNIQUE INDEX IF NOT EXISTS studio_demo_identity_time_lock ON studio_demo_requests(identity_hash,start)
    WHERE state IN ('working', 'uncertain', 'accepted', 'completed');
  CREATE UNIQUE INDEX IF NOT EXISTS studio_demo_slot_lock ON studio_demo_requests(start)
    WHERE state = 'working';`);
  const reserve = db.prepare('INSERT INTO studio_demo_requests VALUES (?, ?, ?, ?, ?)');
  const finish = db.prepare('UPDATE studio_demo_requests SET state = ? WHERE request_key = ?');
  // Bounded in memory and per socket, intentionally ignoring untrusted X-Forwarded-For.
  const rates = new Map();
  // One-use request tickets are process-local, not access credentials. Losing this
  // map (restart/other instance) refuses the old chain even if SQLite was lost.
  const tickets = new Map();
  const ticketTTL = 120000;
  function pruneTickets() {
    for (const [key, expires] of tickets) if (expires <= now()) tickets.delete(key);
  }
  function rate(req, res, next) {
    const t = now();
    for (const [k,v] of rates) if (t - v.since >= 60000) rates.delete(k);
    const ip = req.socket.remoteAddress || 'unknown';
    if (!rates.has(ip)) {
      if (rates.size >= 10000) return res.status(429).json({ state:'limited' });
      rates.set(ip, { since:t, count:0 });
    }
    if (++rates.get(ip).count > 60) return res.status(429).set('Retry-After','60').json({ state:'limited' });
    next();
  }
  function host(req) { return req.get('host') === 'www.bookwithregent.com'; }
  // Catch direct static alias as well, before express.static.
  app.get(['/studio/book', '/studio/book/', '/studio-book.html'], (req,res) => {
    res.set(SECURITY);
    if (!host(req)) return res.status(404).end();
    const file=path.join(__dirname,'public/studio-book.html');
    // Public availability bit only; configuration values never enter the page.
    // Static/off pages discard click parameters immediately, as before.
    fs.readFile(file,'utf8',(err,html)=>{
      if(err)return res.sendFile(file);
      return res.type('html').send(meta.enabled?html.replace('id="studio-meta-availability" content="disabled"','id="studio-meta-availability" content="enabled"'):html);
    });
  });
  app.use('/api/studio/demo', (req,res,next) => {
    res.set(SECURITY);
    const site = req.get('sec-fetch-site');
    if (!host(req) || (req.get('origin') !== ORIGIN && !(req.method === 'GET' && !req.get('origin') && site === 'same-origin' && req.get('x-studio-request') === '1')) || (site && site !== 'same-origin') || req.get('authorization')) return res.status(403).json({ state:'forbidden' });
    if ((req.path !== '/slots' || req.method !== 'GET') && (!['/bookings','/meta-consent'].includes(req.path) || req.method !== 'POST')) return res.status(405).set('Allow',req.path === '/slots' ? 'GET' : 'POST').json({state:'invalid'});
    next();
  }, rate);
  async function provider(resource, init) {
    const signal = AbortSignal.timeout(8000);
    // Deadline covers response headers AND body, including deliberately injected fixtures.
    let timer;
    try {
      return await Promise.race([(async () => {
        const response = await providerFetch(API + resource, { ...init, signal, redirect:'error' });
        if (response.status === 409 && init.method === 'POST') { await response.body?.cancel(); return CONFLICT; }
        if (!response.ok || response.redirected) { await response.body?.cancel(); throw new Error('unavailable'); }
        if (init.cache === 'no-store') {
          const age=response.headers.get('age'), date=response.headers.get('date');
          if ((age!==null && !/^0+$/.test(age)) || (date!==null && (!Number.isFinite(Date.parse(date)) || Date.parse(date)<now()-30000 || Date.parse(date)>now()+10000)) ||
            /(?:^|,)\s*11[01]\b/.test(response.headers.get('warning')||'')) {
            await response.body?.cancel(); throw new Error('stale');
          }
        }
        const reader = response.body?.getReader();
        if (!reader) throw new Error('invalid');
        const chunks = []; let size = 0;
        try {
          while (true) {
            const { done, value } = await reader.read(); if (done) break;
            size += value.byteLength;
            if (size > 262144) throw new Error('invalid');
            chunks.push(Buffer.from(value));
          }
        } finally { await reader.cancel().catch(() => {}); }
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
      })(), new Promise((_,reject) => { timer=setTimeout(() => reject(new Error('unavailable')),8000); })]);
    } finally { clearTimeout(timer); }
  }
  function inWindow(start) { const t=Date.parse(start); return t >= now()+120*60000 && t < now()+7*DAY; }
  async function availability(timeZone) {
    const localDate = t => {
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(new Date(t)).map(v => [v.type,v.value]));
      return `${p.year}-${p.month}-${p.day}`;
    };
    const start = localDate(now());
    const end = localDate(now()+7*DAY);
    const params = new URLSearchParams({ eventTypeId:String(EVENT), start, end, timeZone });
    const result = await provider('slots?' + params, { method:'GET', headers:{ 'cal-api-version':'2024-09-04' } });
    if (result?.status !== 'success' || !object(result.data)) throw new Error('invalid');
    const slots = new Set();
    for (const [date,values] of Object.entries(result.data)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Array.isArray(values) || values.length > 300) throw new Error('invalid');
      for (const value of values) {
        if (!instant(value?.start)) throw new Error('invalid');
        if (inWindow(value.start)) slots.add(new Date(value.start).toISOString());
      }
    }
    return [...slots].sort();
  }
  app.get('/api/studio/demo/slots', async (req,res) => {
    if (Object.keys(req.query).length !== 1 || !zone(req.query.timeZone)) return res.status(400).json({ state:'invalid' });
    try {
      const slots = await availability(req.query.timeZone);
      pruneTickets();
      if (tickets.size >= 10000) return res.status(503).json({state:'unavailable'});
      const requestKey = crypto.randomUUID();
      const requestKeyExpiresAt = now() + ticketTTL;
      tickets.set(requestKey, requestKeyExpiresAt);
      return res.json({ slots, requestKey, requestKeyExpiresAt });
    }
    catch { return res.status(503).json({ state:'unavailable' }); }
  });
  const parser = express.json({ limit:4096, strict:true, inflate:false });
  function parse(req,res,next) {
    if (!req.is('application/json')) return res.status(415).json({ state:'invalid' });
    parser(req,res,err => {
      if (err) return res.status(err.status === 413 ? 413 : 400).json({ state:'invalid' });
      next();
    });
  }
  app.post('/api/studio/demo/meta-consent',parse,meta.handle);
  app.post('/api/studio/demo/bookings',parse, async (req,res) => {
    const b=req.body; const key=req.get('idempotency-key');
    if (Object.keys(req.query).length || !validInput(b)) return res.status(400).json({ state:'invalid' });
    // Synchronous consume BEFORE SQLite, provider dispatch, or any await. Never
    // recover a missing ticket from the ledger or accept client-minted keys.
    pruneTickets();
    if (typeof key !== 'string' || !tickets.delete(key)) return res.status(409).json({state:'locked'});
    const start=new Date(b.start).toISOString();
    // Immutable request keys plus identity lock survive process restarts with the same DB.
    try {
      db.prepare("UPDATE studio_demo_requests SET state = 'completed' WHERE state = 'accepted' AND julianday(start) + 30.0/1440 <= julianday(?)").run(new Date(now()).toISOString());
      reserve.run(key,hash(b.email.toLowerCase()),start,'working',now());
    }
    catch (e) {
      if (e.code?.startsWith('SQLITE_CONSTRAINT')) {
        try {
          const existing = db.prepare("SELECT 1 FROM studio_demo_requests WHERE request_key = ? OR (identity_hash = ? AND (state IN ('working','uncertain','accepted') OR start = ?))").get(key,hash(b.email.toLowerCase()),start);
          return res.status(409).json({ state:existing?'locked':'conflict' });
        } catch { return res.status(503).json({ state:'unavailable' }); }
      }
      return res.status(503).json({ state:'unavailable' });
    }
    let posting=false;
    try {
      if (!inWindow(start) || !(await availability(b.timeZone)).includes(start)) {
        finish.run('conflict',key); return res.status(409).json({ state:'conflict' });
      }
      const payload = { start, eventTypeId:EVENT, attendee:{name:b.name,email:b.email,timeZone:b.timeZone}, metadata:b.attribution || {} };
      if (b.notes?.trim()) payload.bookingFieldsResponses={notes:b.notes.trim()};
      posting=true;
      const result=await provider('bookings',{method:'POST',headers:{'Content-Type':'application/json','cal-api-version':'2026-02-25'},body:JSON.stringify(payload)});
      if (result === CONFLICT) { finish.run('conflict',key); return res.status(409).json({state:'conflict'}); }
      const d=result?.data;
      const matches = result?.status === 'success' && d?.status === 'accepted' && d.eventTypeId === EVENT &&
        typeof d.uid === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(d.uid) && instant(d.start) && instant(d.end) &&
        Date.parse(d.start) === Date.parse(start) && Date.parse(d.end) === Date.parse(start)+30*60000 &&
        (d.attendees === undefined || (Array.isArray(d.attendees) && d.attendees.every(a => object(a) && typeof a.email === 'string' && typeof a.name === 'string') &&
          d.attendees.filter(a => a.email.toLowerCase() === b.email.toLowerCase()).length === 1 &&
          d.attendees.find(a => a.email.toLowerCase() === b.email.toLowerCase())?.name === b.name));
      if (!matches) throw new Error('unconfirmed');
      finish.run('accepted',key);
      let metaConsent;
      // Optional measurement must never change booking success, even on DB/config errors.
      try {metaConsent=meta.offer(req,{key,booking:b,accepted:d});} catch { /* fail closed */ }
      return res.json({state:'accepted',start,end:new Date(d.end).toISOString(),timeZone:b.timeZone,...(metaConsent?{metaConsent}:{})});
    } catch {
      // A failure after dispatch may be an accepted booking. Keep identity locked forever
      // until separately authorized reconciliation; never expire or retry uncertain posts.
      try { finish.run(posting?'uncertain':'unavailable',key); } catch { /* working remains locked */ }
      return res.status(503).json({state:posting?'uncertain':'unavailable'});
    }
  });
}
module.exports={mountStudioDemo};
