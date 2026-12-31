#!/usr/bin/env node
/* Validates every property photo URL in server.js PROPERTY_DATA actually loads
   (HTTP 200 + non-zero image bytes + image/* content-type). */
const fs = require('fs');
const https = require('https');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

// PROPERTY_DATA is the one list of homes. Read the literal without booting the server.
const start = src.indexOf('const PROPERTY_DATA = {');
const end = src.indexOf('\n};', start);
if (start === -1 || end === -1) { console.error('FATAL: could not locate PROPERTY_DATA'); process.exit(2); }
let PROPERTIES;
try { PROPERTIES = Object.values(eval('(' + src.slice(start + 'const PROPERTY_DATA = '.length, end + 2) + ')')); }
catch (e) { console.error('FATAL: eval failed', e); process.exit(2); }

// Same rules as photoUrl() in server.js. Files under public/images are checked on disk by the browser tests.
const imgUrl = (hid, f) => /^https?:/.test(f) ? f : `https://a0.muscache.com/im/pictures/hosting/Hosting-${hid}/original/${f}?im_w=720`;

function check(url) {
  return new Promise((resolve) => {
    const req = https.get(url, (res) => {
      const { statusCode, headers } = res;
      let bytes = 0;
      res.on('data', (c) => { bytes += c.length; });
      res.on('end', () => resolve({ url, statusCode, ctype: headers['content-type'] || '', bytes }));
    });
    req.on('error', (e) => resolve({ url, statusCode: 0, ctype: '', bytes: 0, err: e.message }));
    req.setTimeout(20000, () => { req.destroy(); resolve({ url, statusCode: 0, ctype: '', bytes: 0, err: 'timeout' }); });
  });
}

(async () => {
  const tasks = [];
  let total = 0;
  for (const p of PROPERTIES) {
    for (const ph of p.photos.filter(f => !f.startsWith('/'))) { tasks.push({ name: p.name, url: imgUrl(p.hostingId, ph) }); total++; }
  }
  console.log(`Validating ${total} photo URLs across ${PROPERTIES.length} listings...\n`);

  const results = [];
  const CONCURRENCY = 12;
  let i = 0;
  async function worker() {
    while (i < tasks.length) {
      const t = tasks[i++];
      const r = await check(t.url);
      r.name = t.name;
      const ok = r.statusCode === 200 && r.bytes > 1000 && /image\//.test(r.ctype);
      r.ok = ok;
      results.push(r);
      if (!ok) console.log(`  FAIL [${r.statusCode}] ${r.bytes}b ${r.ctype} ${r.name} ${r.url}`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const failures = results.filter(r => !r.ok);
  const byListing = {};
  for (const p of PROPERTIES) byListing[p.name] = results.filter(r => r.name === p.name && r.ok).length;
  console.log('\n--- Per-listing OK counts ---');
  for (const [n, c] of Object.entries(byListing)) console.log(`  ${c}/${results.filter(r => r.name === n).length}  ${n}`);
  console.log(`\n=== ${results.length - failures.length}/${total} photos OK, ${failures.length} failed ===`);
  process.exit(failures.length ? 1 : 0);
})();
