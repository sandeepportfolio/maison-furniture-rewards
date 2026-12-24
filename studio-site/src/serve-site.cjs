#!/usr/bin/env node
/**
 * Serves the packed site (site/public) the way Firebase Hosting is set up for it: clean addresses, no trailing slash,
 * /book is book/index.html. Everything under /api/ is answered here by a harmless stand-in: nothing is sent, nothing is
 * booked, nothing leaves this machine.
 *   node serve-site.cjs --port 3511
 */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const arg = (name, fallback) => { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : fallback; };
const PORT = Number(arg('port', 3511)), ROOT = path.resolve(arg('root', path.resolve(__dirname, '../public')));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
const DAY = 86400000;
function slots() {
  // the next seven days, a few times each, from 10 in the morning Central
  const out = [], start = new Date(); start.setUTCHours(16, 0, 0, 0);
  for (let d = 1; d <= 7; d++) for (const [h, m] of [[0, 0], [0, 30], [1, 0], [3, 0], [4, 30], [6, 0]]) out.push(new Date(start.getTime() + d * DAY + h * 3600000 + m * 60000).toISOString());
  return out;
}
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x'), p = decodeURIComponent(url.pathname);
  if (p.startsWith('/api/')) {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      let body = null; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'); } catch { /* not JSON */ }
      if (p === '/api/studio/demo/slots' && req.method === 'GET') return json(res, 200, { requestKey: crypto.randomUUID(), requestKeyExpiresAt: Date.now() + 120000, slots: slots() });
      // an email that begins with one of these words hears that answer
      const no = { taken: [409, { state: 'conflict' }], already: [409, { state: 'already' }], away: [503, { state: 'unavailable' }], unsure: [503, { state: 'uncertain' }], many: [429, { state: 'limited' }], phone: [400, { state: 'invalid', field: 'phone' }] }[String(body && body.email || '').split('@')[0]];
      if (p === '/api/studio/demo/bookings' && no) return json(res, ...no);
      if (p === '/api/studio/demo/bookings' && req.method === 'POST') return json(res, 200, { state: 'accepted', start: body && body.start, end: body && new Date(Date.parse(body.start) + 1800000).toISOString(), timeZone: body && body.timeZone });
      // from the links in the emails: a name with "gone" in it finds no call, one with "off" a cancelled one, any other a call ahead
      const uid = String(body && body.uid || ''), start = slots()[8];
      if (p === '/api/studio/demo/booking') return uid.includes('gone') ? json(res, 410, { state: 'gone' }) : json(res, 200, { state: uid.includes('off') ? 'cancelled' : 'booked', start, end: new Date(Date.parse(start) + 1800000).toISOString(), timeZone: 'America/Chicago' });
      if (p === '/api/studio/demo/move') return json(res, 200, { state: 'accepted', start: body.start, end: new Date(Date.parse(body.start) + 1800000).toISOString() });
      if (p === '/api/studio/demo/cancel') return json(res, 200, { state: 'cancelled' });
      if (p === '/api/messages' && req.method === 'POST') {
        if (!body) return json(res, 400, { error: 'Invalid JSON' });
        if (/\[fail\]/i.test(String(body.message || ''))) return json(res, 500, { error: 'Rig forced failure' });
        return json(res, 200, { success: true });
      }
      return json(res, 404, { error: 'not here' });
    });
    return;
  }
  if (p === '/sign-in' || p === '/admin') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(`<!doctype html><title>${p}</title><h1>Stand-in for the door ${p}</h1>`); }
  let file = path.join(ROOT, p);
  if (p === '/') file = path.join(ROOT, 'index.html');
  else if (!path.extname(p)) file = path.join(ROOT, p, 'index.html');
  if (!path.resolve(file).startsWith(ROOT)) { res.writeHead(403); return res.end('no'); }
  fs.readFile(file, (err, body) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('Not found: ' + p); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN' });
    res.end(body);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`packed site on http://127.0.0.1:${PORT}/`));
