#!/usr/bin/env node
/* Packs the site as a stand-alone preview for the owner: the same two pages, with relative paths, sample times
 * in place of the calendar, and nothing sent anywhere.
 *
 *   node make-site.cjs       first: packs v3/site/public (the pages as they will be on regentstudio.dev)
 *   node make-preview.cjs    then: writes v3/out/preview and v3/out/preview/files.json (the list to publish)
 *
 * What differs from the real pages, and only here:
 *   - "Get in touch" opens the booking page over the home page (a preview cannot move between its own pages reliably)
 *   - the booking page asks nobody for times: it shows sample times, in the visitor's own time zone, and books nothing
 *   - the contact form sends nothing and says so (the page already does that when <html data-preview>)
 *   - links that leave (log in, privacy) go to the live address
 *   - the folder of pictures is called assets/ here: the preview's host keeps names that begin with _ for itself
 */
const fs = require('fs'), path = require('path');
const HERE = __dirname, SITE = path.resolve(HERE, '../public'), OUT = path.join(HERE, 'out/preview');
const LIVE = 'https://regentstudio.dev';
const read = file => fs.readFileSync(path.join(SITE, file), 'utf8');
const once = (text, from, to, what) => { const n = text.split(from).length - 1; if (n !== 1) throw new Error(`${what || from}: found ${n} times, expected 1`); return text.replace(from, () => to); };
// the first one is the real tag; the same letters can appear again later inside a comment or a script
const first = (text, from, to, what) => { const at = text.indexOf(from); if (at < 0) throw new Error(`${what || from}: not found`); return text.slice(0, at) + to + text.slice(at + from.length); };
const written = [];
function write(file, data) { const to = path.join(OUT, file); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, data); written.push(file); }

/* ── the home page ── */
const OVERLAY = `<script>
/* Preview only: "Get in touch" opens the booking page over this one. On the real site it is an ordinary link to /book. */
(() => {
  const layer = document.createElement('dialog');
  layer.setAttribute('aria-label', 'Book a free demo (preview)');
  layer.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;height:100dvh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:#07070B;overflow:hidden';
  layer.innerHTML = '<iframe title="Book a free demo (preview)" style="display:block;width:100%;height:100%;border:0;background:#07070B"></iframe>';
  const frame = layer.firstChild;
  const shut = () => { if (layer.open) layer.close(); };
  layer.addEventListener('close', () => { frame.removeAttribute('src'); document.documentElement.style.overflow = ''; });
  document.addEventListener('click', event => {
    const link = event.target.closest && event.target.closest('a[href^="book/"]');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    if (!layer.isConnected) document.body.append(layer);
    frame.setAttribute('src', 'book/index.html');
    document.documentElement.style.overflow = 'hidden';
    try { layer.showModal(); } catch { layer.setAttribute('open', ''); }
  }, true);
  addEventListener('message', event => { if (event.source === frame.contentWindow && event.data && event.data.regentPreview === 'close') shut(); });
})();
</script>`;
let home = read('index.html');
home = once(home, '<html lang="en">', '<html lang="en" data-preview>', 'home <html>');
home = once(home, '</title>', '</title>\n<meta name="claude:search" content="A preview of the Regent Studio home page and its booking page. Scroll or swipe through seven full-screen scenes: custom apps, websites, AI automation, what is included, why prices are low, and example website designs, then questions and a contact form. Dark glass look with coloured light, a 3D logo and a full-screen menu. The contact form and the booking page here send nothing.">', 'home </title>');
home = home
  .replace(/(["'(=])\/_site\//g, '$1assets/')
  .replace(/href="\/book(["?#])/g, 'href="book/index.html$1')
  .replace(/href="\/(sign-in|admin|privacy|assets)"/g, `href="${LIVE}/$1"`)
  .replace(/(['"])\/(sign-in|admin)\1/g, `$1${LIVE}/$2$1`);
{ const at = home.lastIndexOf('</body>'); if (at < 0) throw new Error('home </body>: not found'); home = home.slice(0, at) + OVERLAY + '\n' + home.slice(at); }
const leftHome = [...home.matchAll(/(?:href|src|data-large)="(\/[^"/][^"]*)"/g)].map(m => m[1]);
if (leftHome.length) throw new Error('home page still has paths from the root: ' + [...new Set(leftHome)].join(', '));
write('index.html', home);

/* ── the booking page ── */
const MOCK = `<script>
/* Preview only: no calendar is asked and nothing is booked. The times are samples (10:00 to 4:00 Central on the next
 * seven days) and the page shows them, as the real page does, in the time zone of the device it is opened on. */
(() => {
  const real = window.fetch ? window.fetch.bind(window) : null;
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => (Math.random() * 16 | 0).toString(16)));
  const reply = body => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  // ten in the morning in Chicago on a given day, whatever the season: try both offsets and keep the one that reads 10
  const tenCentral = day => { for (const hour of [15, 16]) { const at = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour)); if (new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hour12: false }).format(at) === '10') return at.getTime(); } return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 16); };
  const slots = () => { const out = [], now = Date.now(); for (let d = 0; d <= 7; d++) { const ten = tenCentral(new Date(now + d * 86400000)); for (const minutes of [0, 30, 60, 180, 270, 360]) out.push(new Date(ten + minutes * 60000).toISOString()); } return out; };
  window.fetch = (input, options) => {
    const url = String(typeof input === 'string' ? input : input && input.url || '');
    if (url.includes('/api/studio/demo/slots')) return reply({ requestKey: uuid(), requestKeyExpiresAt: Date.now() + 120000, slots: slots() });
    if (url.includes('/api/studio/demo/bookings')) { let sent = {}; try { sent = JSON.parse(options && options.body || '{}'); } catch {} return new Promise(done => setTimeout(done, 900)).then(() => reply({ state: 'accepted', start: sent.start, end: new Date(Date.parse(sent.start) + 1800000).toISOString(), timeZone: sent.timeZone })); }
    return real ? real(input, options) : Promise.reject(new Error('offline'));
  };
  // a preview starts fresh each time: an earlier pretend booking does not lock the form
  try { sessionStorage.removeItem('regent-studio-demo-attempt'); } catch {}
  // "Back to Studio" closes the preview's booking layer
  document.addEventListener('click', event => {
    const link = event.target.closest && event.target.closest('a[href="../index.html"]');
    if (link && window.parent !== window) { event.preventDefault(); window.parent.postMessage({ regentPreview: 'close' }, '*'); }
  }, true);
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && window.parent !== window && !event.defaultPrevented) window.parent.postMessage({ regentPreview: 'close' }, '*'); });
})();
</script>
<style>
/* Preview only */
html{overscroll-behavior:contain}
html.glass .preview-note,.preview-note{position:relative;z-index:5;display:block;box-sizing:border-box;width:100%;max-width:none;margin:0;padding:7px 12px;background:rgba(255,255,255,.1);border-bottom:1px solid rgba(255,255,255,.16);font:500 13px/18px system-ui,sans-serif;letter-spacing:0;color:#F5F5F7;text-align:center}
</style>`;
let book = read('book/index.html');
book = first(book, '<head>', '<head>' + MOCK, 'booking <head>');
book = first(book, '<body>', '<body><p class="preview-note">Preview: sample times. Nothing is booked from here.</p>', 'booking <body>');
book = book
  .replace(/(["'(=])\/_site\//g, '$1../assets/')
  .replace(/href="\/"/g, 'href="../index.html"')
  .replace(/href="\/(privacy|sign-in|admin|assets)"/g, `href="${LIVE}/$1"`);
const leftBook = [...book.matchAll(/(?:href|src)="(\/[^"/][^"]*)"/g)].map(m => m[1]);
if (leftBook.length) throw new Error('booking page still has paths from the root: ' + [...new Set(leftBook)].join(', '));
book = once(book, `message('Your call is booked. '+label(result.start)+'. Your invitation with the Google Meet link is on its way to your inbox.',false,true)`, `message('Preview only: nothing was booked. '+label(result.start)+'. On the real page this reads: Your call is booked. Your invitation with the Google Meet link is on its way to your inbox.',false,true)`, 'the booked message');
write('book/index.html', book);

/* ── the files beside them ── */
for (const name of fs.readdirSync(path.join(SITE, '_site')).sort()) {
  const from = path.join(SITE, '_site', name);
  if (/^share-/.test(name)) continue;                                  // link-preview cards: a preview has no use for them
  if (/\.js$/.test(name)) {
    let script = fs.readFileSync(from, 'utf8').replace(/(["'(=])\/_site\//g, '$1../assets/');      // only the booking page loads these, from book/
    write('assets/' + name, script);
  } else write('assets/' + name, fs.readFileSync(from));
}
fs.writeFileSync(path.join(OUT, 'files.json'), JSON.stringify(written.map(file => ({ as: file, path: path.join(OUT, file) })), null, 1));
const total = written.reduce((sum, file) => sum + fs.statSync(path.join(OUT, file)).size, 0);
console.log(`${written.length} files, ${Math.round(total / 1024)} KB in ${OUT}`);
