/**
 * Check in times and guest counts come from Guesty, with one exception.
 *
 *   node scripts/test-stay-times.js
 *
 * global.fetch is stubbed, so nothing here reaches Guesty or spends a token.
 */
const assert = require('assert');

process.env.GUESTY_ACCESS_TOKEN = 'test-token';
process.env.GUESTY_ACCESS_TOKEN_EXPIRY = String(Date.now() + 3600_000);

let mode = 'hang';
let release;
const listing = (id, extra) => ({ _id: id, accommodates: 12, prices: {}, terms: {}, address: {}, ...extra });
global.fetch = async (url) => {
  assert.ok(String(url).includes('/listings?'), `unexpected request: ${url}`);
  if (mode === 'hang') await new Promise(r => { release = r; });
  const body = { results: [
    listing(guesty.LISTINGS['regent-highland'].id, { defaultCheckInTime: '16:00', defaultCheckOutTime: '11:00' }),
    listing(guesty.LISTINGS['regent-crown'].id, { defaultCheckInTime: '17:00', defaultCheckOutTime: '10:00', accommodates: 11 }),
    listing(guesty.LISTINGS['regent-bloom'].id, { defaultCheckInTime: '' }),
  ] };
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
const guesty = require('../guesty');

(async () => {
  const none = { checkIn: null, checkOut: null };

  const started = Date.now();
  assert.deepStrictEqual(await guesty.getStayTimes('regent-crown', 60), none);
  assert.ok(Date.now() - started < 1000, 'a slow Guesty must not hold the page');
  console.log('ok  slow Guesty: the page goes out without a time');

  mode = 'live'; release();
  await guesty.getListings();
  assert.deepStrictEqual(await guesty.getStayTimes('regent-crown'), { checkIn: '17:00', checkOut: '10:00' });
  assert.deepStrictEqual(await guesty.getStayTimes('regent-highland'), { checkIn: '16:00', checkOut: '11:00' });
  console.log('ok  each home gets its own times from Guesty');

  assert.deepStrictEqual(await guesty.getStayTimes('regent-bloom'), none);
  assert.deepStrictEqual(await guesty.getStayTimes('regent-villa'), none);
  console.log('ok  a home with no time in Guesty gets none, never a default');

  const bySlug = Object.fromEntries((await guesty.getListings()).map(l => [l.slug, l]));
  assert.strictEqual(bySlug['regent-highland'].accommodates, 16);
  assert.strictEqual(bySlug['regent-crown'].accommodates, 11);
  assert.strictEqual(guesty.siteGuestCount(guesty.LISTINGS['regent-highland'].id, 12), 16);
  assert.strictEqual(guesty.siteGuestCount('unknown', 9), 9);
  console.log('ok  Regent Highland stays at 16 guests, the rest follow Guesty');
  process.exit(0);
})().catch(err => { console.error(err); process.exit(1); });
