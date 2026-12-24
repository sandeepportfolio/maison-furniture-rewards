#!/usr/bin/env node
/**
 * Packs the pages for regentstudio.dev the way the regent-studio repository wants them (apps/site/README.md there):
 *
 *   site/public/index.html         https://regentstudio.dev/
 *   site/public/book/index.html    https://regentstudio.dev/book
 *   site/public/_site/**           everything those two load, each file with a fingerprint in its name
 *
 * It starts from the pages as they are written for the other address (bookwithregent.com/studio) and changes only
 * addresses: links begin with a slash, the canonical address and the share pictures are on https://regentstudio.dev,
 * the old address is named nowhere, and sign in is the door /sign-in. Nothing else is transformed.
 *
 *   node make-site.cjs            writes ./site/public
 *   node make-site.cjs --check    also runs the checks at the end and fails loudly
 */
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execFileSync } = require('child_process');
const HERE = __dirname, PUBLIC = path.resolve(__dirname, '../../public');
const OUT = path.resolve(HERE, '../public'), PARTS = path.join(OUT, '_site');
const SITE = 'https://regentstudio.dev';
fs.rmSync(OUT, { recursive: true, force: true });       // the finished pages are made afresh each time
fs.mkdirSync(PARTS, { recursive: true });

const made = new Map();                                    // an address on the other site -> its fingerprinted address here
function carry(address) {
  if (made.has(address)) return made.get(address);
  const from = path.join(PUBLIC, address);
  if (!fs.existsSync(from)) throw new Error('The page asks for a file that does not exist: ' + address);
  const bytes = fs.readFileSync(from), mark = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 10);
  const ext = path.extname(address), name = address.replace(/^\/(images|js)\/studio\//, '').slice(0, -ext.length).replace(/[^\w-]+/g, '-');
  const to = `/_site/${name}.${mark}${ext}`;
  fs.writeFileSync(path.join(OUT, to), bytes);
  made.set(address, to);
  return to;
}
const swap = (text, from, to, least = 1) => {
  const parts = text.split(from);
  if (parts.length - 1 < least) throw new Error(`Expected to find ${JSON.stringify(from).slice(0, 80)} at least ${least} time(s), found ${parts.length - 1}`);
  return parts.join(to);
};
/** Every file under /images/studio or /js/studio that the text names is carried over, and the text names the copy. */
const carryAll = text => text.replace(/\/(?:images|js)\/studio\/[\w./-]+\.(?:png|svg|webp|jpg|jpeg|woff2|js|css|txt)\b/g, address => carry(address));

/* ── the home page ── */
let home = fs.readFileSync(path.join(HERE, 'root/studio.html'), 'utf8');
// the small helper that carries campaign tags onto booking links is written into the page, so the page waits for no second request
const helper = fs.readFileSync(path.join(PUBLIC, 'js/studio/booking-utm.js'), 'utf8').split('\n// Which design the booking page wears')[0].trim();
home = swap(home, '<script src="/js/studio/booking-utm.js"></script>', `<script>\n${helper}\n</script>`);
home = swap(home, 'href="/studio/book"', 'href="/book"', 9);          // the links, and the selector that finds them
home = swap(home, `link.href = '/studio/book?' + bookingQuery`, `link.href = '/book?' + bookingQuery`);
home = swap(home, 'href="/studio/privacy"', 'href="/privacy"');
home = swap(home, 'href="/studio/assets"', 'href="/assets"');
home = swap(home, '<link rel="canonical" href="https://www.bookwithregent.com/studio">', `<link rel="canonical" href="${SITE}/">`);
home = swap(home, '<meta property="og:url" content="https://www.bookwithregent.com/studio">', `<meta property="og:url" content="${SITE}/">`);
home = home.replace(/https:\/\/www\.bookwithregent\.com(\/images\/studio\/share\/[\w.-]+)/g, (_, address) => SITE + carry(address));
// sign in is a door on this address; the portals live behind it
home = swap(home, 'href="https://app.regentstudio.dev/"', 'href="/sign-in" data-door', 2);
// our own mail address here, and the page says where it was sent from
home = swap(home, 'hello@bookwithregent.com', 'hello@regentstudio.dev', 3);
home = swap(home, 'Sent from bookwithregent.com/studio', 'Sent from regentstudio.dev');
home = swap(home, '<span>bookwithregent.com/studio</span>', '<span>regentstudio.dev</span>');
// the other Regent businesses live on the old address, which this site does not name
home = home.replace(/\s*<a href="https:\/\/www\.bookwithregent\.com\/[^"]*">[^<]*<\/a>/g, '');
// someone who is signed in to a portal is shown the way back in; the cookie says only "app" or "admin"
home = swap(home, '</body>', `<script>
/* The portals leave a small note on this address when someone is signed in: rs_in=app or rs_in=admin, and nothing about who.
   With it, "Log in" becomes the way back in. It opens nothing by itself: the portal still asks who is there. */
(() => {
  const note = document.cookie.match(/(?:^|;\\s*)rs_in=(app|admin)(?:;|$)/);
  if (!note) return;
  document.documentElement.dataset.in = note[1];
  for (const door of document.querySelectorAll('a[data-door]')) {
    door.textContent = note[1] === 'admin' ? 'Open admin' : 'Open my studio';
    if (note[1] === 'admin') door.setAttribute('href', '/admin');
  }
})();
</script>
</body>`);
home = carryAll(home);
fs.writeFileSync(path.join(OUT, 'index.html'), home);

/* ── the booking page: its own design for this address, on the same booking script ──
 * book/page.html is the page; book/demo.js is the Studio's booking script with this address's words and time-zone
 * naming (everything that decides is unchanged). Both are written into the one file, so the page asks for nothing
 * but its font and its icons before it can show times. */
let book = fs.readFileSync(path.join(HERE, 'book/page.html'), 'utf8');
book = swap(book, '{{UTM}}', helper.split('href="/studio/book"').join('href="/book"').split("'/studio/book?'").join("'/book?'"));
book = swap(book, '{{DEMO}}', fs.readFileSync(path.join(HERE, 'book/demo.js'), 'utf8').trim());
book = swap(book, '{{SHARE}}', SITE + carry('/images/studio/share/book-a-demo.jpg'), 3);
book = carryAll(book);
fs.mkdirSync(path.join(OUT, 'book'), { recursive: true });
fs.writeFileSync(path.join(OUT, 'book/index.html'), book);
/* Times are in the visitor's own time zone. The booking script already reads the zone from the visitor's device and sends
 * it with the booking, so the calendar's emails use it too. Two things are made plainer in this copy of the script:
 * a device that reports no zone, or only plain UTC, is shown the studio's own time (Central) instead of UTC, and the
 * line under the times names the zone the way people say it ("Central Time"), not as a file path of the time zone database. */
function localTimes(script) {
  script = swap(script, `const localZone=Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';`,
    `const deviceZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  // A device that does not know where it is says UTC. Nobody books a call in UTC: show the studio's own time, and let the visitor choose.
  const localZone=!deviceZone || /^(?:UTC|UCT|GMT|Universal|Zulu|Etc\\/(?:UTC|UCT|GMT|Universal|Zulu|Greenwich|GMT[+-]?0))$/i.test(deviceZone) ? 'America/Chicago' : deviceZone;
  // "Central Time", "Eastern Time", "India Standard Time": the zone as people say it, in the visitor's language; the city if the browser has no such name.
  const zoneName=()=>{ try { const part=new Intl.DateTimeFormat(undefined,{timeZone:zone.value,timeZoneName:'longGeneric'}).formatToParts(new Date()).find(p=>p.type==='timeZoneName'); if(part && !/^(?:GMT|UTC)/.test(part.value)) return part.value; } catch {} return zone.value.replaceAll('_',' '); };`);
  script = swap(script, `'Times shown in '+zone.value.replaceAll('_',' ')+'.'`, `'Times shown in your time zone: '+zoneName()+'.'`);
  // the visitor's own zone reads as people say it in the list too: "Central Time"
  script = swap(script, `zone.value=localZone;`, `zone.value=localZone;\n  { const mine=[...zone.options].find(o=>o.value===localZone), plain=zoneName(); if(mine && plain!==mine.textContent) mine.textContent=plain; }`);
  // some browsers write the United Kingdom's winter time as "GMT+0"; people write "GMT"
  script = swap(script, `function format(start,options) { return new Intl.DateTimeFormat(undefined,{timeZone:zone.value,...options}).format(new Date(start)); }`, `function format(start,options) { return new Intl.DateTimeFormat(undefined,{timeZone:zone.value,...options}).format(new Date(start)).replace(/\\b(GMT|UTC)[+\\u2212-]0\\b/,'GMT'); }`);
  return script;
}
// scripts that were carried may name files or addresses themselves
for (const [from, to] of [...made]) {
  if (!/\.(js|css)$/.test(to)) continue;
  const at = path.join(OUT, to), before = fs.readFileSync(at, 'utf8');
  let after = carryAll(before).replace(/hello@bookwithregent\.com/g, 'hello@regentstudio.dev').replace(/(?<!@)(?:www\.)?bookwithregent\.com/g, 'the other address');
  if (after !== before) {
    // its content changed, so its fingerprint must change too
    const mark = crypto.createHash('sha256').update(after).digest('hex').slice(0, 10), renamed = to.replace(/\.[0-9a-f]{10}(\.\w+)$/, `.${mark}$1`);
    fs.rmSync(at); fs.writeFileSync(path.join(OUT, renamed), after); made.set(from, renamed);
    for (const page of ['index.html', 'book/index.html']) { const file = path.join(OUT, page); fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split(to).join(renamed)); }
  }
}

/* ── what was made, and the checks the release will also run ── */
const all = [];
(function walk(dir) { for (const name of fs.readdirSync(dir)) { const at = path.join(dir, name); fs.statSync(at).isDirectory() ? walk(at) : all.push(at); } })(OUT);
const size = all.reduce((sum, f) => sum + fs.statSync(f).size, 0);
console.log(`${all.length} files, ${(size / 1024).toFixed(0)} KB in ${OUT}`);
const problems = [];
for (const file of all.filter(f => /\.(html|css|m?js|svg|json|xml|txt|webmanifest)$/.test(f))) {
  const text = fs.readFileSync(file, 'utf8'), short = path.relative(OUT, file);
  if (/(?<!@)(?:www\.)?bookwithregent\.com/.test(text)) problems.push(`${short} still names the old address: ${(text.match(/.{0,50}(?<!@)(?:www\.)?bookwithregent\.com.{0,30}/) || [''])[0]}`);
  if (/bookwithregent/.test(text)) problems.push(`${short} still says bookwithregent: ${(text.match(/.{0,50}bookwithregent.{0,30}/) || [''])[0]}`);
  const old = text.match(/["'(=]\/studio(?:\/[\w-]*)?["')?#]/g); if (old && /\.html$/.test(file)) problems.push(`${short} still has an address of the other site: ${[...new Set(old)].join(' ')}`);
  for (const [, address] of text.matchAll(/["'(=](\/_site\/[\w./-]+)/g)) if (!fs.existsSync(path.join(OUT, address))) problems.push(`${short} asks for ${address}, which was not carried`);
  if (/\/(images|js)\/studio\//.test(text)) problems.push(`${short} still names a file on the other site: ${(text.match(/.{0,40}\/(images|js)\/studio\/.{0,40}/) || [''])[0]}`);
}
for (const file of all.filter(f => f.includes('/_site/'))) if (!/[.-][0-9a-f]{8,}\.\w+$/.test(file)) problems.push(`${path.relative(OUT, file)} has no fingerprint in its name`);
for (const pageFile of ['index.html', 'book/index.html']) {
  const text = fs.readFileSync(path.join(OUT, pageFile), 'utf8');
  [...text.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)].filter(m => !/\ssrc=/.test(m[1]) && !/ld\+json/.test(m[1])).forEach((m, i) => {
    const tmp = path.join(HERE, `.check-${i}.${/type="module"/.test(m[1]) ? 'mjs' : 'cjs'}`);
    fs.writeFileSync(tmp, m[2]);
    try { execFileSync('node', ['--check', tmp], { stdio: 'pipe' }); } catch (error) { problems.push(`${pageFile}: inline script ${i} does not parse: ${String(error.stderr).slice(0, 200)}`); }
  });
  if (!text.includes(`<link rel="canonical" href="${SITE}/${pageFile === 'index.html' ? '' : 'book'}">`)) problems.push(`${pageFile}: the canonical address is not ${SITE}/${pageFile === 'index.html' ? '' : 'book'}`);
}
console.log(problems.length ? 'PROBLEMS\n' + problems.join('\n') : 'checks pass: no old address, every file carried and fingerprinted, scripts parse, canonical addresses right');
if (problems.length && process.argv.includes('--check')) process.exit(1);
