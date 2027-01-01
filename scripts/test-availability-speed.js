/**
 * Reading 17 calendars quickly, without going over Guesty's limits and without
 * showing old answers as current.
 *
 *   node scripts/test-availability-speed.js
 *
 * global.fetch and the clock are stubbed. Nothing here reaches Guesty.
 */
const assert = require('assert');

process.env.GUESTY_ACCESS_TOKEN = 'test-token';
process.env.GUESTY_ACCESS_TOKEN_EXPIRY = String(Date.now() + 48 * 3600_000);

const MIN = 60_000;
const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;

const starts = [];
let inFlight = 0, most = 0, booked = false, down = false;
global.fetch = async (url) => {
  const from = /startDate=([\d-]+)/.exec(String(url))[1];
  starts.push(realNow());
  most = Math.max(most, ++inFlight);
  await new Promise(r => setTimeout(r, 250));
  inFlight--;
  if (down) return new Response('{}', { status: 500 });
  const days = [0, 1, 2].map(n => {
    const d = new Date(from + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
    return { date: d.toISOString().slice(0, 10), status: booked ? 'booked' : 'available', price: 100, minNights: 1 };
  });
  return new Response(JSON.stringify(days), { status: 200 });
};

const guesty = require('../guesty');
const ids = Object.values(guesty.LISTINGS).map(l => l.id);
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());
const readAll = () => Promise.all(ids.map(id => guesty.getCalendar(id, today, today)));
const quiet = () => new Promise(r => setTimeout(r, 2500));

(async () => {
  assert.strictEqual(guesty.peekCalendar(ids[0], today, today), null);

  const t = realNow();
  guesty.warmCalendars();
  await Promise.all([readAll(), readAll()]);
  const took = realNow() - t;
  assert.strictEqual(starts.length, ids.length, 'one call per home, however many ask');
  assert.ok(most <= 10, `at most 10 at once, saw ${most}`);
  const busiest = Math.max(...starts.map(s => starts.filter(x => x >= s && x < s + 1000).length));
  assert.ok(busiest <= 14, `at most 15 a second is allowed, saw ${busiest}`);
  assert.ok(took < 3000, `took ${took} ms`);
  console.log(`ok  ${ids.length} homes read in ${took} ms, ${most} at once, ${busiest} in the busiest second`);

  starts.length = 0;
  await readAll(); await guesty.getLowestPrices();
  assert.strictEqual(starts.length, 0);
  console.log('ok  fresh answers and the price scan cost no calls');

  booked = true; skew = 12 * MIN;
  assert.ok((await readAll()).every(([d]) => d.available), 'answers at once from the copy it has');
  await quiet();
  assert.strictEqual(starts.length, ids.length, 'and reads each home once behind it');
  assert.ok((await readAll()).every(([d]) => !d.available), 'the next guest gets the new answer');
  console.log('ok  ageing answers are replaced behind the scenes');

  booked = false; starts.length = 0; skew = 40 * MIN;
  assert.ok(guesty.peekCalendar(ids[0], today, today).ageMs > guesty.CALENDAR_CACHE_TTL, 'old copies are reported as old');
  assert.ok((await readAll()).every(([d]) => d.available), 'past the limit it waits for Guesty');
  assert.strictEqual(starts.length, ids.length);
  console.log('ok  past 20 minutes nothing is given out without asking Guesty');

  down = true; starts.length = 0; skew = 70 * MIN;
  guesty.warmCalendars(); await quiet(); guesty.warmCalendars(); guesty.warmCalendars();
  assert.ok(starts.length <= ids.length, 'a failing Guesty is not asked again on every page');
  console.log('ok  page views do not pile calls onto a failing Guesty');
  process.exit(0);
})().catch(err => { console.error(err); process.exit(1); });
