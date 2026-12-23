// model.js against the real page, in a real browser.   node admin/js/lib/model.browser.mjs [baseUrl] [--stand-in]
//
// The page is opened as the admin's preview frame would open it (?edit=1). Keys come from the real runtime
// (window.__content.keyOf). When the runtime's own editing API is loaded (schema and find from js/content/edit.js)
// it is used as it is; until then a small stand-in supplies schema() and find() as docs/ADMIN.md describes them.
// The first line of the output says which of the two was tested. Patches are applied by the real runtime
// (window.__content.apply), and the assertions read the resulting page.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2);
const standIn = args.includes('--stand-in');     // test against the stand-in even when the runtime's editing API is there
const base = (args.find((a) => !a.startsWith('--')) || 'http://127.0.0.1:4200/').replace(/\/?$/, '/');

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
let failed = 0; let passed = 0;

/** Runs before any page script: remembers the page as served, for the stand-in schema() and find(). */
function installShim() {
  document.addEventListener('DOMContentLoaded', () => {
    const api = window.__content;
    if (!api) return;
    const units = []; const attrs = []; const byNode = new WeakMap();
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const key = api.keyOf(n);
      if (!key) continue;
      units.push({ key, kind: 'text', scope: key.split('/')[0], def: n.nodeValue.trim().replace(/[ \t\n\r\f]+/g, ' ') });
      byNode.set(n, key);
    }
    for (const el of document.querySelectorAll('body *')) {
      const key = api.keyOf(el);
      if (!key) continue;
      for (const name of ['href', 'datetime', 'aria-label', 'title', 'alt', 'data-roll', 'data-num']) if (el.hasAttribute(name)) attrs.push({ key, kind: 'attr', attr: name, scope: key.split('/')[0], def: el.getAttribute(name) });
    }
    window.__shim = {
      keyOf: (node) => api.keyOf(node),
      schema: () => ({ sections: [], units: [...units.map((u) => ({ ...u })), ...attrs.map((u) => ({ ...u }))], lists: [] }),
      find(selector) {
        const out = [];
        for (const el of document.querySelectorAll(selector)) {
          const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let t = tw.nextNode(); t; t = tw.nextNode()) { const k = byNode.get(t); if (k && !out.includes(k)) out.push(k); }
        }
        return out;
      },
    };
  }, { once: true });
}

/** Helpers that live in the page for the whole test. */
async function installHelpers(page) {
  return page.evaluate(async (forceStandIn) => {
    const model = await import('/admin/js/lib/model.js');
    const lib = await import('/admin/js/lib/content.js');
    const real = window.__content;
    const useReal = !forceStandIn && typeof real.find === 'function' && typeof real.schema === 'function';
    const api = useReal ? real : window.__shim;
    const T = { model, lib, api, schema: api.schema(), content: lib.blank(), useReal };
    T.ctx = () => ({ api, schema: T.schema, content: T.content, doc: document });
    T.show = () => { if (real.apply(T.content) === false) throw new Error('the runtime refused to apply the content'); };
    T.reset = () => { T.content = lib.blank(); T.show(); };
    T.write = (field, value) => { const p = model.write(T.ctx(), field, value); T.content = lib.applyPatches(T.content, p); T.show(); return p; };
    T.value = (field) => model.read(T.ctx())[field].value;
    const flat = (s) => String(s).replace(/\s+/g, ' ').trim();
    T.text = (sel) => Array.from(document.querySelectorAll(sel), (el) => flat(el.textContent));
    T.attr = (sel, name) => Array.from(document.querySelectorAll(sel), (el) => el.getAttribute(name));
    T.hidden = (sel) => Array.from(document.querySelectorAll(sel), (el) => !!el.hidden);
    const where = (el) => { const sec = el.closest('section[id],header[id],footer,nav[id],#menu,#opener'); return `${sec ? (sec.id || sec.className.split(' ')[0]) : 'page'} ${el.localName}${el.classList[0] ? '.' + el.classList[0] : ''}`; };
    const decode = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };
    /** Every visible or spoken string of the page that matches `re`: text nodes, labels, links, dates. */
    T.sweep = (source, flags) => {
      const re = new RegExp(source, flags || '');
      const hits = [];
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const p = n.parentElement;
        if (!p || p.closest('script,style,noscript,[data-unit],.roll')) continue;
        if (re.test(n.nodeValue)) hits.push(`${where(p)} | ${flat(n.nodeValue)}`);
      }
      for (const el of document.querySelectorAll('body *')) {
        for (const name of ['aria-label', 'href', 'datetime', 'title', 'alt', 'data-roll', 'data-num']) {
          const v = el.getAttribute(name);
          if (v !== null && re.test(decode(v))) hits.push(`${where(el)} @${name} | ${decode(v).slice(0, 160)}`);
        }
      }
      if (re.test(document.title)) hits.push(`title | ${document.title}`);
      const desc = document.querySelector('meta[name="description"]');
      if (desc && re.test(desc.content)) hits.push(`meta description | ${desc.content}`);
      return hits;
    };
    T.params = (sel) => Array.from(document.querySelectorAll(sel), (a) => { const u = new URL(a.href); return Object.fromEntries(u.searchParams); });
    window.T = T;
    return { useReal, units: T.schema.units.length };
  }, standIn);
}

async function open() {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(installShim);
  await page.goto(`${base}?edit=1&nowebgl&skipintro`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready === true || window.__error, null, { timeout: 60000 });
  const info = await installHelpers(page);
  return { page, errors, info };
}

async function test(name, fn) {
  try { await fn(); passed++; console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${String(e && e.message || e).split('\n').join('\n     ')}`); }
}

const { page, errors, info } = await open();
console.log(`# schema and find from ${info.useReal ? 'the real runtime (js/content/edit.js)' : (standIn ? 'the stand-in in this file (asked for with --stand-in)' : 'the stand-in in this file (js/content/edit.js is not loaded)')}; keys and apply from the real js/content/boot.js; ${info.units} units`);
const run = (fn, arg) => page.evaluate(fn, arg);

await test('every mapping finds its place, and the page\'s own words are what the model would write', async () => {
  const problems = await run(() => T.model.check(T.ctx()));
  assert.deepEqual(problems, []);
});

await test('read: every field has its value from the page as built', async () => {
  const r = await run(() => T.model.read(T.ctx()));
  const v = Object.fromEntries(Object.entries(r).map(([k, x]) => [k, x.value]));
  assert.equal(Object.keys(v).length, 8 + 3 + 4 * 12 + 16 + 4);
  assert.deepEqual([v['couple.groom.name'], v['couple.groom.family'], v['couple.bride.name'], v['couple.bride.family']], ['Srinivas', 'Kotha', 'Thapaswini', 'Kapalavai']);
  assert.deepEqual([v['couple.groom.te'], v['couple.groom.roman'], v['couple.bride.te'], v['couple.bride.roman']], ['చి. శ్రీనివాస్', 'Chi. Srinivas', 'చి.ల.సౌ. తపస్విని', 'Chi.La.Sow. Thapaswini']);
  assert.deepEqual([v['place.city'], v['place.region'], v['place.country']], ['Vijayawada', 'Andhra Pradesh', 'India']);
  assert.deepEqual(['sangeet', 'haldi', 'wedding', 'reception'].map((id) => [v[`events.${id}.name`], v[`events.${id}.date`], v[`events.${id}.visible`], v[`events.${id}.start`], v[`events.${id}.venue`]]),
    [['Sangeet', '2027-02-12', true, '', ''], ['Haldi', '2027-02-13', true, '', ''], ['The Wedding', '2027-02-14', true, '', ''], ['Reception', '2027-02-15', true, '', '']]);
  assert.equal(v['events.sangeet.colours'], 'Peacock blue, Emerald, Magenta, Gold shimmer');
  assert.match(v['events.haldi.dress'], /^Light cottons/);
  assert.match(v['events.wedding.mood'], /muhurtham/);
  assert.deepEqual([v['rituals.0.te'], v['rituals.1.name'], v['rituals.2.tag'], v['rituals.3.name']], ['జీలకర్ర బెల్లం', 'Mangalya Dharana', 'The joyful one', 'Saptapadi']);
  assert.equal(v['settings.countdown'], '2027-02-14T00:00');
  assert.equal(v['settings.title'], 'Srinivas & Thapaswini');
  assert.match(v['settings.description'], /^Srinivas Kotha and Thapaswini Kapalavai are getting married on Sunday, 14 February 2027, in Vijayawada\./);
  assert.equal(v['settings.share'], 'Srinivas and Thapaswini are getting married on Sunday, 14 February 2027, in Vijayawada.');
  for (const [k, x] of Object.entries(r)) { assert.deepEqual(x.value, x.def, k); assert.ok(x.places >= 1, `${k} feeds no place`); }
  assert.ok(r['events.wedding.date'].places > r['events.sangeet.date'].places, 'the wedding day is shown in more places');
});

await test('one date: the Sangeet moves to Thursday 11 February, everywhere', async () => {
  const r = await run(() => {
    T.reset();
    const patches = T.write('events.sangeet.date', '2027-02-11');
    return {
      patches: patches.length, kinds: [...new Set(patches.map((p) => p.op))].sort(),
      pill: T.text('#sangeet time.event__date'), pillAttr: T.attr('#sangeet time.event__date', 'datetime'), roll: T.attr('#sangeet .event__roll', 'data-roll'), toy: T.text('#sangeet .event__toy b'),
      day: T.text('#sangeet .event__day'),
      sr: T.text('#sangeet .event__cal .sr-only'), cal: T.params('#sangeet .event__cal'), href: T.attr('#sangeet .event__cal', 'href'),
      rail: T.text('#rail [data-stop="sangeet"] .rail__tip'), menu: T.text('#menu .menu__link[href="#sangeet"] time'), menuAttr: T.attr('#menu .menu__link[href="#sangeet"] time', 'datetime'),
      strip: T.text('#nav .nav__strip b'), navDay: T.text('#nav .nav__date'),
      marquee: [...new Set(T.text('#invitation .inv-marquee__band--b b'))], range: [...new Set([...T.text('#invitation .inv-marquee__band--a b:nth-of-type(6)'), ...T.text('#glance .glance__when'), ...T.text('#menu .menu__tick')])],
      picker: T.text('#invitation .day--sangeet .day__text'), pickerNum: T.text('#invitation .day--sangeet .day__num'),
      card: T.text('#glance .gday--sangeet .gday__top'), cardSr: T.text('#glance .gday--sangeet time .sr-only'), cardTime: T.attr('#glance .gday--sangeet time', 'datetime'), cardNum: T.attr('#glance .gday--sangeet .gday__num', 'data-num'), cardNumText: T.text('#glance .gday--sangeet .gday__num'),
      cardCal: T.params('#glance .gday--sangeet .gday__cal'), cardCalSr: T.text('#glance .gday--sangeet .gday__cal .sr-only'), tiles: T.text('#glance .gsave__tiles i'),
      all: T.params('#glance .glance__all'), faq: T.text('#faq .faq__item:first-child .qa__a'),
      labels: ['12', 'FRI 12 FEB', '13', 'SAT 13 FEB'].map((s) => window.__content.label(s)),
      others: [T.text('#haldi time.event__date'), T.text('#hero time.hero__pill'), T.attr('#haldi .event__cal', 'href')],
      value: T.value('events.sangeet.date'),
      overlay: { labels: T.content.world.labels, settings: T.content.settings },
    };
  });
  assert.deepEqual(r.pill, ['Thu 11 Feb 2027']);
  assert.deepEqual([r.pillAttr, r.roll, r.toy], [['2027-02-11'], ['11'], ['11']]);
  assert.match(r.day[0], /^Day 1 of 4/, '"Day 1 of 4" stays');
  assert.deepEqual(r.sr, [': Sangeet, Thursday 11 February 2027 (opens in a new tab)']);
  assert.equal(r.cal[0].dates, '20270211/20270212', 'an all-day entry ends on the next day');
  assert.equal(r.cal[0].ctz, undefined, 'no time zone on an all-day entry');
  assert.equal(r.href[0], 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=Sangeet%20%C2%B7%20Srinivas%20%26%20Thapaswini&dates=20270211/20270212&details=Venue%20and%20timings%20will%20arrive%20with%20your%20invitation.&location=Vijayawada%2C%20Andhra%20Pradesh%2C%20India');
  assert.deepEqual(r.rail, ['Sangeet Thu 11 Feb']);
  assert.deepEqual([r.menu, r.menuAttr], [['Thu 11 Feb'], ['2027-02-11']]);
  assert.deepEqual(r.strip, ['1', '3', '4', '5']);
  assert.match(r.navDay[0].replace(/\s/g, ''), /^11345·02·2027$/);
  assert.deepEqual(r.marquee, ['Thu 11 Sangeet', 'Sat 13 Haldi', 'Sun 14 The wedding', 'Mon 15 Reception']);
  assert.deepEqual(r.range, ['11 to 15 February 2027', 'Vijayawada · 11 to 15 February 2027']);
  assert.deepEqual([r.picker, r.pickerNum], [['11 February 2027, Thursday Sangeet'], ['11']]);
  assert.deepEqual([r.card, r.cardSr, r.cardTime, r.cardNum, r.cardNumText], [['Thursday Feb 2027'], ['Thursday, 11 February 2027'], ['2027-02-11'], ['11'], ['11']]);
  assert.equal(r.cardCal[0].dates, '20270211/20270212');
  assert.deepEqual(r.cardCalSr, [': Sangeet, 11 February (opens in a new tab)']);
  assert.deepEqual(r.tiles, ['11', '13', '14', '15']);
  assert.equal(r.all[0].dates, '20270211/20270216');
  assert.match(r.all[0].details, /^Sangeet on the 11th, Haldi on the 13th, the wedding on the 14th, reception on the 15th\. Venues and timings/);
  assert.match(r.faq[0], /from Thursday 11 to Monday 15 February 2027\./);
  assert.deepEqual(r.labels, ['11', 'THU 11 FEB', '13', 'SAT 13 FEB'], 'the 3D numeral and the ground lettering follow; the other days do not');
  assert.deepEqual(r.overlay.labels, { 12: '11', 'FRI 12 FEB': 'THU 11 FEB' });
  assert.deepEqual(r.others[0], ['Sat 13 Feb 2027']);
  assert.deepEqual(r.others[1], ['Sun 14 Feb 2027']);
  assert.match(r.others[2][0], /dates=20270213\/20270214/);
  assert.equal(r.value, '2027-02-11');
  assert.deepEqual(r.kinds, ['attr', 'label', 'text']);
  assert.deepEqual(r.overlay.settings, {}, 'a date is read back from the page itself: nothing extra is stored');
});

await test('all four dates move to March: no trace of the old dates is left anywhere on the page', async () => {
  const r = await run(() => {
    T.reset();
    T.write('events.sangeet.date', '2027-03-04'); T.write('events.haldi.date', '2027-03-05'); T.write('events.wedding.date', '2027-03-06'); T.write('events.reception.date', '2027-03-07');
    return {
      left: T.sweep('Feb|(?<![\\d.:])(12|13|14|15)(?![\\d.:])|Monday|\\bMon\\b', 'i'),
      hero: T.text('#hero time.hero__pill'), sticker: T.text('#hero .hero__sticker-text'), stickerNum: T.text('#hero .hero__sticker-num'),
      say: T.text('#invitation .inv-say__text time'), note: T.text('#invitation .inv-note__date'),
      countdown: [T.text('#countdown .countdown__pill'), T.text('#countdown .countdown__keep'), T.text('#countdown .countdown__how')],
      finale: [T.text('#finale .finale__title'), T.text('#finale time.finale__pill--date'), T.attr('#finale .finale__roll', 'data-roll')],
      nav: T.text('#nav .nav__date'), month: T.text('#invitation .inv-days__month'), range: T.text('#glance .glance__when'),
      datetimes: [...new Set(T.attr('time[datetime]', 'datetime'))].sort(),
      labels: ['12', '13', '14', '15', 'FRI 12 FEB', 'SAT 13 FEB', 'SUN 14 FEB', 'MON 15 FEB'].map((s) => window.__content.label(s)), numerals: ['12', '13', '14', '15'].map((s) => window.__content.label(s, true)),
      settings: T.content.settings, title: document.title, desc: document.querySelector('meta[name="description"]').content,
      share: T.params('#share-whatsapp')[0].text, countdownValue: T.value('settings.countdown'),
      weddingCal: T.params('#wedding .event__cal')[0], all: T.params('#glance .glance__all')[0],
    };
  });
  // the two places that are about February itself, not about the wedding's dates
  assert.deepEqual(r.left.sort(), ['invitation span.inv-note__setup | 14 February was already about love.', 'travel span.tv-chip | Mid-February'].sort());
  assert.deepEqual([r.hero, r.sticker, r.stickerNum], [['Sat 6 Mar 2027'], ['SAVE THE DATE · 6 MAR 2027 · VIJAYAWADA ·'], ['6']]);
  assert.deepEqual([r.say, r.note], [['Saturday, 6 March 2027,'], ['6 Mar']]);
  assert.deepEqual(r.countdown, [['Saturday 6 March 2027'], ['Saturday, 6 March 2027.'], ['Counted to midnight on 6 March, India time.']]);
  assert.deepEqual(r.finale, [['Until March'], ['Sat 6 Mar 2027'], ['6']]);
  assert.match(r.nav[0].replace(/\s/g, ''), /^04567·03·2027$/, 'days 04 to 07 share their first digit');
  assert.deepEqual([r.month, r.range], [['March 2027'], ['4 to 7 March 2027']]);
  assert.deepEqual(r.datetimes, ['2027-03-04', '2027-03-05', '2027-03-06', '2027-03-07']);
  assert.deepEqual(r.labels, ['4', '5', '6', '7', 'THU 4 MAR', 'FRI 5 MAR', 'SAT 6 MAR', 'SUN 7 MAR']);
  assert.deepEqual(r.numerals, ['04', '05', '06', '07'], 'the islands ask for two glyphs: the runtime pads a one-digit day');
  assert.equal(r.settings.countdown, '2027-03-06T00:00:00+05:30', 'the countdown follows the wedding day');
  assert.equal(r.countdownValue, '2027-03-06T00:00');
  assert.match(r.settings.description, /on Saturday, 6 March 2027, in Vijayawada\./);
  assert.equal(r.desc, r.settings.description);
  assert.equal(r.share, 'Srinivas and Thapaswini are getting married on Saturday, 6 March 2027, in Vijayawada.');
  assert.equal(r.weddingCal.dates, '20270306/20270307');
  assert.equal(r.all.dates, '20270304/20270308');
  assert.match(r.all.details, /^Sangeet on the 4th, Haldi on the 5th, the wedding on the 6th, reception on the 7th\./);
});

await test('dates across two months and without a shared first digit', async () => {
  const r = await run(() => {
    T.reset();
    T.write('events.sangeet.date', '2027-01-30'); T.write('events.haldi.date', '2027-01-31'); T.write('events.wedding.date', '2027-02-01'); T.write('events.reception.date', '2027-02-02');
    return { nav: T.text('#nav .nav__date'), range: T.text('#glance .glance__when'), month: T.text('#invitation .inv-days__month'), faq: T.text('#faq .faq__item:first-child .qa__a'), all: T.params('#glance .glance__all')[0], pill: T.text('#sangeet time.event__date') };
  });
  assert.match(r.nav[0].replace(/\s/g, ''), /^01111·02·2027$/, 'the top bar falls back to the wedding day on every stop');
  assert.deepEqual([r.range, r.month], [['30 January to 2 February 2027'], ['January and February 2027']]);
  assert.match(r.faq[0], /from Saturday 30 January to Tuesday 2 February 2027\./);
  assert.equal(r.all.dates, '20270130/20270203');
  assert.match(r.all.details, /^Sangeet on the 30th, Haldi on the 31st, the wedding on the 1st, reception on the 2nd\./);
  assert.deepEqual(r.pill, ['Sat 30 Jan 2027']);
});

await test('times and a venue: the "Where and when" card, the at-a-glance card and the calendar entry (Asia/Kolkata)', async () => {
  const r = await run(() => {
    T.reset();
    const out = {};
    T.write('events.sangeet.start', '18:30');
    out.startOnly = { where: T.text('#sangeet .event__card--where dd'), cal: T.params('#sangeet .event__cal')[0], href: T.attr('#sangeet .event__cal', 'href')[0], glance: T.text('#glance .gday--sangeet .gday__line') };
    T.write('events.sangeet.end', '22:00');
    T.write('events.sangeet.venue', 'Sri Convention Hall');
    T.write('events.sangeet.address', 'MG Road, Labbipet, Vijayawada 520010');
    T.write('events.sangeet.map', 'https://maps.app.goo.gl/AbCdEf123');
    out.full = {
      where: T.text('#sangeet .event__card--where dd'), long: T.text('#sangeet .event__long'), cal: T.params('#sangeet .event__cal')[0], href: T.attr('#sangeet .event__cal', 'href')[0],
      glance: T.text('#glance .gday--sangeet .gday__line'), glanceCal: T.params('#glance .gday--sangeet .gday__cal')[0],
      haldi: T.attr('#haldi .event__cal', 'href')[0], settings: T.content.settings,
      read: ['start', 'end', 'venue', 'address', 'map', 'line'].map((f) => T.value(`events.sangeet.${f}`)),
    };
    T.write('events.sangeet.end', '01:00');
    out.pastMidnight = T.params('#sangeet .event__cal')[0].dates;
    T.write('events.wedding.start', '09:42');
    out.wedding = { where: T.text('#wedding .event__card--where dd'), cal: T.params('#wedding .event__cal')[0], glance: T.text('#glance .gday--wedding .gday__line') };
    T.write('events.wedding.venue', 'A Convention Centre');
    out.weddingVenue = T.text('#wedding .event__card--where dd');
    T.write('events.reception.venue', 'The Gateway Hotel');
    out.venueOnly = { where: T.text('#reception .event__card--where dd'), cal: T.params('#reception .event__cal')[0], glance: T.text('#glance .gday--reception .gday__line') };
    T.write('events.sangeet.map', 'javascript:alert(1)');
    out.badMap = T.value('events.sangeet.map');
    return out;
  });
  assert.deepEqual(r.startOnly.where, ['Friday 12 February, 6:30 pm. The venue will arrive with your invitation.']);
  assert.equal(r.startOnly.cal.dates, '20270212T183000/20270212T203000', 'without an end the entry lasts two hours');
  assert.equal(r.startOnly.cal.ctz, 'Asia/Kolkata');
  assert.match(r.startOnly.href, /&dates=20270212T183000\/20270212T203000&ctz=Asia\/Kolkata&details=/);
  assert.deepEqual(r.startOnly.glance, ['Music, dancing and performances the families have rehearsed for weeks. 6:30 pm.']);
  assert.deepEqual(r.full.where, ['Friday 12 February, 6:30 pm to 10 pm at Sri Convention Hall, MG Road, Labbipet, Vijayawada 520010.']);
  assert.deepEqual(r.full.long, ['Friday 12 February,'], 'phones hide this part: the time and place stay in the part every screen shows');
  assert.deepEqual(r.full.cal, { action: 'TEMPLATE', text: 'Sangeet · Srinivas & Thapaswini', dates: '20270212T183000/20270212T220000', ctz: 'Asia/Kolkata', details: 'Friday 12 February, 6:30 pm to 10 pm at Sri Convention Hall, MG Road, Labbipet, Vijayawada 520010. Map: https://maps.app.goo.gl/AbCdEf123', location: 'Sri Convention Hall, MG Road, Labbipet, Vijayawada 520010' });
  assert.deepEqual(r.full.glanceCal, r.full.cal, 'both calendar links of the event say the same');
  assert.deepEqual(r.full.glance, ['Music, dancing and performances the families have rehearsed for weeks. 6:30 pm to 10 pm at Sri Convention Hall.']);
  assert.match(r.full.haldi, /dates=20270213\/20270214&details=Venue%20and%20timings/, 'the other events are untouched');
  assert.deepEqual(r.full.settings, { 'm.events.sangeet.start': '18:30', 'm.events.sangeet.end': '22:00', 'm.events.sangeet.venue': 'Sri Convention Hall', 'm.events.sangeet.address': 'MG Road, Labbipet, Vijayawada 520010', 'm.events.sangeet.map': 'https://maps.app.goo.gl/AbCdEf123' });
  assert.deepEqual(r.full.read, ['18:30', '22:00', 'Sri Convention Hall', 'MG Road, Labbipet, Vijayawada 520010', 'https://maps.app.goo.gl/AbCdEf123', 'Music, dancing and performances the families have rehearsed for weeks.']);
  assert.equal(r.pastMidnight, '20270212T183000/20270213T010000', 'an end before the start is on the next day');
  assert.deepEqual(r.wedding.where, ['Sunday 14 February, muhurtham at 9:42 am. The venue will be shared with your invitation.']);
  assert.equal(r.wedding.cal.dates, '20270214T094200/20270214T114200');
  assert.deepEqual(r.wedding.glance, ['Sacred fire, old verses and a shower of talambralu, at the chosen muhurtham. Muhurtham at 9:42 am.']);
  assert.deepEqual(r.weddingVenue, ['Sunday 14 February, muhurtham at 9:42 am, A Convention Centre.']);
  assert.deepEqual(r.venueOnly.where, ['Monday 15 February at The Gateway Hotel. Timings will arrive with your invitation.']);
  assert.equal(r.venueOnly.cal.dates, '20270215/20270216', 'no time yet: still an all-day entry');
  assert.equal(r.venueOnly.cal.location, 'The Gateway Hotel, Vijayawada, Andhra Pradesh, India');
  assert.deepEqual(r.venueOnly.glance, ['A gathering to greet the newlyweds and share a meal. At The Gateway Hotel.']);
  assert.equal(r.badMap, 'https://maps.app.goo.gl/AbCdEf123', 'a link that is not a web address is not accepted');
});

await test('names: a new couple, everywhere (page, labels, calendar, title, share text, 3D initials)', async () => {
  const r = await run(() => {
    T.reset();
    T.write('couple.groom.name', 'Arjun'); T.write('couple.groom.family', 'Rao'); T.write('couple.bride.name', 'Meera'); T.write('couple.bride.family', 'Iyer');
    return {
      left: T.sweep('Srinivas|Thapaswini|Kotha|Kapalavai', 'i'),
      hero: T.text('#hero .hero__name'), heroLabel: T.attr('#hero', 'aria-label'), families: T.text('#hero .hero__families'),
      chips: T.text('#invitation .inv-chip'), roman: T.text('#invitation .inv-couple__roman'), te: T.text('#invitation .inv-couple__te'),
      finale: T.text('#finale .finale__names'), marks: [T.text('#nav .nav__mark'), T.text('#menu .nav__mark'), T.text('#finale .finale__mono'), T.text('.foot__mark')],
      labels: ['S', 'T', '&'].map((s) => window.__content.label(s)), title: document.title,
      cal: T.params('#haldi .event__cal')[0].text, all: T.params('#glance .glance__all')[0].text, share: T.params('#share-whatsapp')[0].text,
      desc: document.querySelector('meta[name="description"]').content, values: ['couple.groom.name', 'couple.groom.roman', 'settings.title'].map((f) => T.value(f)),
    };
  });
  assert.deepEqual(r.left, [], 'the old names are gone from every text, label and link');
  assert.deepEqual([r.hero, r.heroLabel, r.families], [['Arjun', 'Meera'], ['Arjun and Meera are getting married'], ['Rao · Iyer']]);
  assert.deepEqual(r.chips, ['Arjun Rao', 'Meera Iyer']);
  assert.deepEqual(r.roman, ['Chi. Arjun', 'Chi.La.Sow. Meera'], 'the romanised line keeps its honorific');
  assert.deepEqual(r.te, ['చి. శ్రీనివాస్', 'చి.ల.సౌ. తపస్విని'], 'Telugu is never guessed: it has its own field');
  assert.deepEqual(r.finale, ['Arjun and MeeraArjun & Meera'], 'the spoken copy and the drawn copy');
  assert.deepEqual(r.marks.map((m) => m[0].replace(/\s/g, '')), ['A&M', 'A&M', 'A&M', 'A&M']);
  assert.deepEqual(r.labels, ['A', 'M', '&']);
  assert.equal(r.title, 'Arjun & Meera');
  assert.equal(r.cal, 'Haldi · Arjun & Meera');
  assert.equal(r.all, 'Arjun & Meera · Wedding celebrations');
  assert.equal(r.share, 'Arjun and Meera are getting married on Sunday, 14 February 2027, in Vijayawada.');
  assert.match(r.desc, /^Arjun Rao and Meera Iyer are getting married/);
  assert.deepEqual(r.values, ['Arjun', 'Chi. Arjun', 'Arjun & Meera']);
});

await test('Telugu names and the romanised lines are their own fields', async () => {
  const r = await run(() => {
    T.reset();
    T.write('couple.groom.te', 'చి. అర్జున్'); T.write('couple.bride.roman', 'Chi.La.Sow. Tapaswini');
    return { te: T.text('#invitation .inv-couple__te'), roman: T.text('#invitation .inv-couple__roman'), n: Object.keys(T.content.text).length, hero: T.text('#hero .hero__name'), lang: T.attr('#invitation .inv-couple__te', 'lang') };
  });
  assert.deepEqual(r.te, ['చి. అర్జున్', 'చి.ల.సౌ. తపస్విని']);
  assert.deepEqual(r.roman, ['Chi. Srinivas', 'Chi.La.Sow. Tapaswini']);
  assert.equal(r.n, 2);
  assert.deepEqual(r.hero, ['Srinivas', 'Thapaswini']);
  assert.deepEqual(r.lang, ['te', 'te']);
});

await test('the city and the country', async () => {
  const r = await run(() => {
    T.reset();
    T.write('place.city', 'Guntur'); T.write('place.region', 'AP'); T.write('place.country', 'Bharat');
    const left = T.sweep('Vijayawada|Andhra Pradesh', 'i');
    return {
      outside: left.filter((h) => !/^(travel|faq) /.test(h)), inside: left.length,
      pills: [T.text('#hero .hero__pill--ghost'), T.text('#finale .finale__pill--place')], say: T.text('#invitation .inv-say__keep'), title: T.text('#glance .glance__title'),
      sticker: T.text('#hero .hero__sticker-text'), menu: T.text('#menu .menu__tick'), rail: T.text('#rail [data-stop="hero"] .rail__tip'),
      label: window.__content.label('VIJAYAWADA'), locs: [...new Set(T.params('a[href*="calendar.google.com"]').map((p) => p.location))], desc: document.querySelector('meta[name="description"]').content,
      values: ['place.city', 'place.region', 'place.country'].map((f) => T.value(f)),
    };
  });
  assert.deepEqual(r.outside, [], 'outside the travel notes and the questions (which are about this city) nothing says the old name');
  assert.ok(r.inside > 3, 'the travel notes and questions are left for their own editors');
  assert.deepEqual(r.pills, [['Guntur, Bharat'], ['Guntur, Bharat']]);
  assert.deepEqual([r.say, r.title], [['in Guntur.'], ['Four days in Guntur']]);
  assert.deepEqual(r.sticker, ['SAVE THE DATE · 14 FEB 2027 · GUNTUR ·']);
  assert.deepEqual([r.menu, r.rail], [['Guntur · 12 to 15 February 2027'], ['Guntur on the Krishna']]);
  assert.equal(r.label, 'GUNTUR');
  assert.deepEqual(r.locs, ['Guntur, AP, Bharat']);
  assert.match(r.desc, /in Guntur\./);
  assert.deepEqual(r.values, ['Guntur', 'AP', 'Bharat']);
});

await test('an event\'s name, in each of the ways the page writes it', async () => {
  const r = await run(() => {
    T.reset();
    T.write('events.sangeet.name', 'Sangeet Night'); T.write('events.wedding.name', 'Pelli');
    return {
      title: [T.text('#sangeet .event__title'), T.text('#wedding .event__title'), T.text('#wedding .event__the')],
      rail: [T.text('#rail [data-stop="sangeet"] .rail__tip b'), T.text('#rail [data-stop="wedding"] .rail__tip b')], menu: [T.text('#menu .menu__link[href="#sangeet"] .menu__name'), T.text('#menu .menu__link[href="#wedding"] .menu__name')],
      marquee: [...new Set(T.text('#invitation .inv-marquee__band--a b'))].slice(0, 4), marqueeB: [...new Set(T.text('#invitation .inv-marquee__band--b b'))],
      picker: [T.text('#invitation .day--sangeet .day__name'), T.text('#invitation .day--wedding .day__name')], card: [T.text('#glance .gday--sangeet .gday__name'), T.text('#glance .gday--wedding .gday__name')],
      sr: [T.text('#sangeet .event__cal .sr-only'), T.text('#glance .gday--wedding .gday__cal .sr-only')], cal: [T.params('#sangeet .event__cal')[0].text, T.params('#wedding .event__cal')[0].text],
      all: T.params('#glance .glance__all')[0].details, haldi: T.text('#haldi .event__title'), value: T.value('events.wedding.name'),
    };
  });
  assert.deepEqual(r.title, [['Sangeet Night'], ['Pelli'], ['']]);
  assert.deepEqual(r.rail, [['Sangeet night'], ['Pelli']]);
  assert.deepEqual(r.menu, [['Sangeet night'], ['Pelli']]);
  assert.deepEqual(r.marquee, ['Sangeet night', 'Haldi', 'Pelli', 'Reception']);
  assert.deepEqual(r.marqueeB, ['Fri 12 Sangeet night', 'Sat 13 Haldi', 'Sun 14 Pelli', 'Mon 15 Reception']);
  assert.deepEqual(r.picker, [['Sangeet night'], ['Pelli']]);
  assert.deepEqual(r.card, [['Sangeet Night'], ['Pelli']]);
  assert.deepEqual(r.sr, [[': Sangeet Night, Friday 12 February 2027 (opens in a new tab)'], [': Pelli, 14 February (opens in a new tab)']]);
  assert.deepEqual(r.cal, ['Sangeet Night · Srinivas & Thapaswini', 'Pelli · Srinivas & Thapaswini']);
  assert.match(r.all, /^Sangeet night on the 12th, Haldi on the 13th, Pelli on the 14th, reception on the 15th\./);
  assert.match(r.haldi[0], /^Haldi/);
  assert.equal(r.value, 'Pelli');
});

await test('hiding an event hides its section and every door to it, and the dates close up', async () => {
  const r = await run(() => {
    T.reset();
    const patches = T.write('events.sangeet.visible', false);
    const out = {
      ops: [...new Set(patches.map((p) => p.op))].sort(), hides: patches.filter((p) => p.op === 'hide').length,
      hidden: [T.hidden('#sangeet'), T.hidden('#menu .menu__list li:has(a[href="#sangeet"])'), T.hidden('#rail li:has([data-stop="sangeet"])'), T.hidden('#invitation .day--sangeet'), T.hidden('#glance .gday--sangeet'), T.hidden('#glance .gsave__tiles i:first-child')],
      others: [T.hidden('#haldi'), T.hidden('#glance .gday--haldi')],
      range: T.text('#glance .glance__when'), all: T.params('#glance .glance__all')[0], day: T.text('#haldi .event__day'), value: T.value('events.sangeet.visible'),
    };
    T.write('events.sangeet.visible', true);
    out.back = { hidden: T.hidden('#sangeet'), edits: T.lib.editCount(T.content) };
    return out;
  });
  assert.deepEqual(r.hidden, [[true], [true], [true], [true], [true], [true]]);
  assert.deepEqual(r.others, [[false], [false]]);
  assert.deepEqual(r.range, ['13 to 15 February 2027']);
  assert.equal(r.all.dates, '20270213/20270216');
  assert.match(r.all.details, /^Haldi on the 13th, the wedding on the 14th, reception on the 15th\./);
  assert.match(r.day[0], /^Day 2 of 4/, '"Day 2 of 4" stays as written');
  assert.equal(r.value, false);
  assert.deepEqual(r.back, { hidden: [false], edits: 0 });
});

await test('what to wear: the dress line, and the swatch names with their spoken list', async () => {
  const r = await run(() => {
    T.reset();
    T.write('events.haldi.dress', 'Yellow, and nothing you would mind staining.');
    T.write('events.haldi.colours', 'Sunflower, Butter , Cream');
    const out = { dress: T.text('#haldi .event__card--wear dd'), chips: T.text('#glance .gday--haldi .fabric'), hidden: T.hidden('#glance .gday--haldi .fabric'), label: T.attr('#glance .gday--haldi .fabrics', 'aria-label'), value: T.value('events.haldi.colours'), other: T.text('#glance .gday--sangeet .fabric') };
    T.write('events.haldi.colours', 'One, Two, Three, Four, Five');
    out.five = { chips: T.text('#glance .gday--haldi .fabric'), hidden: T.hidden('#glance .gday--haldi .fabric'), label: T.attr('#glance .gday--haldi .fabrics', 'aria-label') };
    T.write('events.haldi.colours', '');
    out.cleared = { chips: T.text('#glance .gday--haldi .fabric'), value: T.value('events.haldi.colours') };
    return out;
  });
  assert.deepEqual(r.dress, ['Yellow, and nothing you would mind staining.']);
  assert.deepEqual(r.chips.slice(0, 3), ['Sunflower', 'Butter', 'Cream']);
  assert.deepEqual(r.hidden, [false, false, false, true], 'a swatch without a name is hidden');
  assert.deepEqual(r.label, ['Suggested colours: sunflower, butter, cream']);
  assert.equal(r.value, 'Sunflower, Butter, Cream');
  assert.deepEqual(r.other, ['Peacock blue', 'Emerald', 'Magenta', 'Gold shimmer']);
  assert.deepEqual(r.five, { chips: ['One', 'Two', 'Three', 'Four'], hidden: [false, false, false, false], label: ['Suggested colours: one, two, three, four'] });
  assert.deepEqual(r.cleared, { chips: ['Marigold', 'Mustard', 'Ivory', 'Leaf green'], value: 'Marigold, Mustard, Ivory, Leaf green' });
});

await test('rituals, mood lines, and the settings', async () => {
  const r = await run(() => {
    T.reset();
    T.write('rituals.2.te', 'తలంబ్రాలు వేడుక'); T.write('rituals.2.name', 'Talambralu Veduka'); T.write('rituals.2.tag', 'Everyone\'s favourite'); T.write('rituals.2.text', 'Rice, laughter, and a contest nobody loses.');
    T.write('events.reception.mood', 'Come hungry.'); T.write('events.reception.line', 'Dinner and photographs.');
    T.write('settings.countdown', '2027-02-14T09:42'); T.write('settings.title', 'S & T, Feb 2027'); T.write('settings.description', 'Four days in Vijayawada.'); T.write('settings.share', 'Join us in Vijayawada!');
    return {
      ritual: T.text('#wedding li.ritual:nth-child(3) .ritual__names, #wedding li.ritual:nth-child(3) .ritual__tag, #wedding li.ritual:nth-child(3) .ritual__text'),
      other: T.text('#wedding li.ritual:nth-child(2) .ritual__name'), mood: T.text('#reception .event__mood'), line: T.text('#glance .gday--reception .gday__line'),
      settings: T.content.settings, title: document.title, desc: document.querySelector('meta[name="description"]').content, how: T.text('#countdown .countdown__how'),
      share: T.params('#share-whatsapp')[0].text, countdown: window.__content.data.settings.countdown, values: ['settings.countdown', 'settings.title', 'settings.share'].map((f) => T.value(f)),
    };
  });
  assert.deepEqual(r.ritual, ['Everyone\'s favourite', 'తలంబ్రాలు వేడుక Talambralu Veduka', 'Rice, laughter, and a contest nobody loses.']);
  assert.deepEqual(r.other, ['Mangalya Dharana']);
  assert.deepEqual([r.mood, r.line], [['Come hungry.'], ['Dinner and photographs.']]);
  assert.deepEqual(r.settings, { 'm.events.reception.line': 'Dinner and photographs.', countdown: '2027-02-14T09:42:00+05:30', title: 'S & T, Feb 2027', description: 'Four days in Vijayawada.', share: 'Join us in Vijayawada!' });
  assert.deepEqual([r.title, r.desc, r.share, r.countdown], ['S & T, Feb 2027', 'Four days in Vijayawada.', 'Join us in Vijayawada!', '2027-02-14T09:42:00+05:30']);
  assert.deepEqual(r.how, ['Counted to 9:42 am on 14 February, India time.']);
  assert.deepEqual(r.values, ['2027-02-14T09:42', 'S & T, Feb 2027', 'Join us in Vijayawada!']);
});

await test('writing the original values back leaves an empty overlay; a write that changes nothing is no patch', async () => {
  const r = await run(() => {
    T.reset();
    const first = T.model.read(T.ctx());
    const changes = {
      'couple.groom.name': 'Arjun', 'couple.bride.family': 'Iyer', 'couple.groom.te': 'చి. అర్జున్', 'place.city': 'Guntur', 'place.country': 'Bharat', 'place.region': 'AP',
      'events.sangeet.date': '2027-03-04', 'events.wedding.date': '2027-03-06', 'events.haldi.name': 'Pasupu', 'events.sangeet.start': '18:30', 'events.sangeet.end': '22:00',
      'events.sangeet.venue': 'Hall', 'events.sangeet.address': 'Road', 'events.sangeet.map': 'https://maps.app.goo.gl/x', 'events.reception.visible': false,
      'events.wedding.colours': 'A, B', 'events.wedding.dress': 'Silk.', 'events.haldi.mood': 'Yellow.', 'events.haldi.line': 'Turmeric.', 'rituals.0.tag': 'First', 'settings.title': 'X', 'settings.share': 'Y',
    };
    for (const f in changes) T.write(f, changes[f]);
    const mid = T.lib.editCount(T.content);
    const order = Object.keys(changes).reverse();
    for (const f of order) T.write(f, first[f].def);
    const left = T.lib.diff(T.lib.blank(), T.content);
    const again = T.model.write(T.ctx(), 'couple.groom.name', 'Srinivas').length + T.model.write(T.ctx(), 'events.sangeet.date', '2027-02-12').length;
    return { mid, left, again, problems: T.model.check(T.ctx()), body: T.sweep('Arjun|Guntur|, Bharat|Sat 13 Pasupu|6:30 pm|\\bMar\\b|\\bHall\\b', '') };
  });
  assert.ok(r.mid > 150, `the changes touched ${r.mid} places`);
  assert.deepEqual(r.left, [], 'nothing is left behind');
  assert.equal(r.again, 0);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.body, [], 'and the page shows none of the changes');
});

await test('edits made by hand elsewhere: fields read them back, and unrelated ones survive a structured change', async () => {
  const r = await run(() => {
    T.reset();
    const key = T.api.find('#hero .hero__name')[0];
    const line = T.api.find('#sangeet .event__mood')[0];
    const faq = T.schema.units.find((u) => u.kind === 'text' && u.def.includes('from Friday 12 to Monday 15 February 2027'));
    T.content = T.lib.applyPatches(T.content, [
      { op: 'text', key, value: 'Srini' }, { op: 'text', key: line, value: 'A hand-written line.' },
      { op: 'text', key: faq.key, value: 'Everything happens in Vijayawada from Friday 12 to Monday 15 February 2027, rain or shine.' },
    ]);
    T.show();
    const out = { name: T.value('couple.groom.name'), mood: T.value('events.sangeet.mood') };
    T.write('events.reception.date', '2027-02-16');
    out.after = { hero: T.text('#hero .hero__name'), mood: T.text('#sangeet .event__mood'), faq: T.content.text[faq.key] };
    T.write('couple.groom.name', 'Srinu');
    out.renamed = { hero: T.text('#hero .hero__name'), finale: T.text('#finale .finale__name'), chip: T.text('#invitation .inv-chip--a') };
    return out;
  });
  assert.deepEqual([r.name, r.mood], ['Srini', 'A hand-written line.']);
  assert.deepEqual([r.after.hero, r.after.mood], [['Srini', 'Thapaswini'], ['A hand-written line.']]);
  assert.equal(r.after.faq, 'Everything happens in Vijayawada from Friday 12 to Tuesday 16 February 2027, rain or shine.', 'a rewritten sentence keeps its words and gets the new dates');
  assert.deepEqual(r.renamed, { hero: ['Srinu', 'Thapaswini'], finale: ['Srinu', 'Thapaswini'], chip: ['Srinu Kotha'] });
});

await test('values that cannot be used are refused without touching the page', async () => {
  const r = await run(() => {
    T.reset();
    const bad = [['events.sangeet.date', '2027-02-30'], ['events.sangeet.date', 'next friday'], ['events.sangeet.start', '25:00'], ['events.sangeet.start', '6pm'], ['events.sangeet.map', 'maps.google.com/x'], ['settings.countdown', '2027-13-01T00:00'], ['events.sangeet.visible', 'no'], ['no.such.field', 'x'], ['couple.groom.name', 42]];
    return { patches: bad.map(([f, v]) => T.model.write(T.ctx(), f, v).length), valid: bad.map(([f, v]) => T.model.validate(f, v).ok), messages: bad.slice(0, 7).map(([f, v]) => T.model.validate(f, v).message) };
  });
  assert.deepEqual(r.patches, [0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(r.valid.slice(0, 7), [false, false, false, false, false, false, false]);
  for (const m of r.messages) assert.ok(m && m.length > 8);
});

await test('targets and fieldOf connect a field to its places in the preview, both ways', async () => {
  const r = await run(() => {
    T.reset();
    const t = T.model.targets(T.ctx(), 'events.haldi.date');
    const shared = T.model.targets(T.ctx(), 'place.country');
    const pill = T.api.find('#haldi time.event__date .event__roll')[0];
    const name = T.api.find('#finale .finale__name')[1];
    return { n: t.length, has: t.includes(pill), shared: shared.length, a: T.model.fieldOf(T.ctx(), pill), b: T.model.fieldOf(T.ctx(), name), c: T.model.fieldOf(T.ctx(), T.api.find('#travel .tv-lead')[0]), d: T.model.fieldOf(T.ctx(), T.api.find('#wedding li.ritual:nth-child(4) .ritual__te')[0]) };
  });
  assert.ok(r.n >= 20 && r.has);
  assert.equal(r.shared, 2, 'a field that shares its places (the two place pills) still points at them');
  assert.deepEqual([r.a, r.b, r.c, r.d], ['events.haldi.date', 'couple.bride.name', null, 'rituals.3.te']);
});

await test('createModel(api): the contract\'s read(schema, content), write(field, value), check(schema)', async () => {
  const r = await run(() => {
    T.reset();
    const m = T.model.createModel(T.api, { doc: document });
    const problems = m.check(T.schema);
    const before = m.read(T.schema, T.content)['events.haldi.date'].value;
    const patches = m.write('events.haldi.date', '2027-02-10');
    const content = T.lib.applyPatches(T.content, patches);
    return { problems: problems.length, before, after: m.read(T.schema, content)['events.haldi.date'].value, n: patches.length, field: m.fieldOf(T.api.find('#haldi .event__toy b')[0]) };
  });
  assert.deepEqual([r.problems, r.before, r.after, r.field], [0, '2027-02-13', '2027-02-10', 'events.haldi.date']);
  assert.ok(r.n > 30);
});

await test('check() notices a redesign: a place that vanished, and words that changed', async () => {
  const r = await run(() => {
    T.reset();
    // a copy of the schema as it would be if the Sangeet's rail tip said something else, and the picker's weekday were gone
    const tip = T.api.find('#rail [data-stop="sangeet"] .rail__tip').slice(-1)[0];
    const gone = new Set(T.api.find('#invitation .day--sangeet .day__dow'));
    const schema = { ...T.schema, units: T.schema.units.map((u) => (u.key === tip ? { ...u, def: 'Friday the 12th' } : u)) };
    const api = { ...T.api, keyOf: T.api.keyOf, find: (sel) => T.api.find(sel).filter((k) => !gone.has(k)) };
    return T.model.check({ api, schema, content: T.lib.blank(), doc: document }).map((p) => [p.kind, p.field, p.message]);
  });
  assert.equal(r.length, 2);
  assert.deepEqual(r.map((p) => [p[0], p[1]]).sort(), [['drift', 'events.sangeet.date'], ['missing', 'events.sangeet.date']]);
  assert.ok(r.some((p) => /Friday the 12th/.test(p[2]) && /Fri 12 Feb/.test(p[2])));
  assert.ok(r.some((p) => /Could not find its weekday under the four days/.test(p[2])));
});

await test('title and description keep their originals even when the draft already replaces them', async () => {
  const fresh = await open();
  try {
    const r = await fresh.page.evaluate(async () => {
      // the first time the model sees this frame, the draft already has its own title and description
      T.content = T.lib.applyPatches(T.lib.blank(), [{ op: 'setting', name: 'title', value: 'Our wedding' }, { op: 'setting', name: 'description', value: 'Come.' }]);
      T.show();
      const first = T.model.read(T.ctx());
      const problems = T.model.check(T.ctx());
      for (let i = 0; i < 100 && !T.model.read(T.ctx())['settings.title'].def; i++) await new Promise((res) => setTimeout(res, 50));
      const later = T.model.read(T.ctx());
      const patches = T.model.write(T.ctx(), 'settings.title', later['settings.title'].def);
      return { first: [first['settings.title'].value, first['settings.title'].def], problems, later: [later['settings.title'], later['settings.description'].def.slice(0, 26)], patches };
    });
    assert.deepEqual(r.first, ['Our wedding', '']);
    assert.deepEqual(r.problems, []);
    assert.equal(r.later[0].value, 'Our wedding');
    assert.equal(r.later[0].def, 'Srinivas & Thapaswini', 'the original, read from the page as served');
    assert.equal(r.later[1], 'Srinivas Kotha and Thapasw');
    assert.deepEqual(r.patches, [{ op: 'setting', name: 'title', value: null, def: 'Srinivas & Thapaswini' }], 'typing the original back removes the override');
  } finally { await fresh.page.close(); }
});

await test('fast enough to run on every keystroke', async () => {
  const r = await run(() => {
    T.reset();
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) T.model.read({ api: T.api, schema: T.api.schema(), content: T.content, doc: document });
    const t1 = performance.now();
    for (let i = 0; i < 20; i++) T.model.write(T.ctx(), 'events.wedding.date', i % 2 ? '2027-02-20' : '2027-02-21');
    return { read: (t1 - t0) / 20, write: (performance.now() - t1) / 20 };
  });
  console.log(`#    read ${r.read.toFixed(1)} ms (with a fresh schema() each time), write ${r.write.toFixed(1)} ms`);
  assert.ok(r.read < 60 && r.write < 60, `read ${r.read} ms, write ${r.write} ms`);
});

const pageErrors = errors.filter((e) => !/edit\.js/.test(e));
await test('no script error on the page during the tests', async () => { assert.deepEqual(pageErrors, []); });

await browser.close();
console.log(`# ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
