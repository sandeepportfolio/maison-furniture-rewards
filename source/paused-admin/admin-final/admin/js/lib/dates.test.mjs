import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDate, isDate, addDays, parseTime, clock, ordinal, range, rangeLong, monthYear, calendarDates, calendarSpan, localToIso, isoToLocal, ZONE } from './dates.js';

test('parseDate: weekday, month and every spelling, for the four days of the wedding', () => {
  const rows = ['2027-02-12', '2027-02-13', '2027-02-14', '2027-02-15'].map(parseDate);
  assert.deepEqual(rows.map((p) => [p.dow, p.dow3, p.DOW3, p.day, p.dd, p.month, p.mon3, p.MON3, p.mm, p.year, p.compact]), [
    ['Friday', 'Fri', 'FRI', '12', '12', 'February', 'Feb', 'FEB', '02', '2027', '20270212'],
    ['Saturday', 'Sat', 'SAT', '13', '13', 'February', 'Feb', 'FEB', '02', '2027', '20270213'],
    ['Sunday', 'Sun', 'SUN', '14', '14', 'February', 'Feb', 'FEB', '02', '2027', '20270214'],
    ['Monday', 'Mon', 'MON', '15', '15', 'February', 'Feb', 'FEB', '02', '2027', '20270215'],
  ]);
  const p = parseDate('2027-03-04');
  assert.deepEqual([p.dow, p.day, p.dd, p.mon3], ['Thursday', '4', '04', 'Mar']);
  assert.equal(parseDate('2028-02-29').dow, 'Tuesday', 'a leap day');
});

test('parseDate refuses days that do not exist and anything that is not a date', () => {
  for (const bad of ['2027-02-30', '2027-02-29', '2027-13-01', '2027-00-10', '2027-2-3', '14/02/2027', 'tomorrow', '', null, undefined, 20270214, '2027-02-14T00:00']) assert.equal(isDate(bad), false, String(bad));
});

test('the answers do not depend on the time zone of the machine', () => {
  const before = process.env.TZ;
  for (const tz of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Kolkata', 'America/Los_Angeles']) {
    process.env.TZ = tz;
    assert.equal(parseDate('2027-02-14').dow, 'Sunday', tz);
    assert.equal(addDays('2027-02-28', 1), '2027-03-01', tz);
    assert.equal(isoToLocal('2027-02-13T18:30:00Z'), '2027-02-14T00:00', tz);
  }
  if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
});

test('addDays crosses months and years', () => {
  assert.equal(addDays('2027-02-15', 1), '2027-02-16');
  assert.equal(addDays('2027-12-31', 1), '2028-01-01');
  assert.equal(addDays('2027-03-01', -1), '2027-02-28');
  assert.equal(addDays('nope', 1), null);
});

test('times of day', () => {
  assert.deepEqual(['18:30', '10:00', '00:00', '12:00', '12:05', '9:42', '23:59'].map(clock), ['6:30 pm', '10 am', '12 am', '12 pm', '12:05 pm', '9:42 am', '11:59 pm']);
  for (const bad of ['24:00', '18:60', '6pm', '18.30', '', null, '1830']) { assert.equal(parseTime(bad), null, String(bad)); assert.equal(clock(bad), ''); }
});

test('ordinals', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 14, 15, 21, 22, 23, 30, 31].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '14th', '15th', '21st', '22nd', '23rd', '30th', '31st']);
});

test('ranges: one month, two months, two years, one day, any order', () => {
  const feb = ['2027-02-12', '2027-02-13', '2027-02-14', '2027-02-15'];
  assert.equal(range(feb), '12 to 15 February 2027');
  assert.equal(range([...feb].reverse()), '12 to 15 February 2027');
  assert.equal(rangeLong(feb), 'Friday 12 to Monday 15 February 2027');
  assert.equal(monthYear(feb), 'February 2027');
  const two = ['2027-01-30', '2027-02-02'];
  assert.deepEqual([range(two), rangeLong(two), monthYear(two)], ['30 January to 2 February 2027', 'Saturday 30 January to Tuesday 2 February 2027', 'January and February 2027']);
  const years = ['2026-12-30', '2027-01-02'];
  assert.deepEqual([range(years), monthYear(years)], ['30 December 2026 to 2 January 2027', 'December 2026 and January 2027']);
  assert.deepEqual([range(['2027-02-14']), rangeLong(['2027-02-14']), monthYear(['2027-02-14'])], ['14 February 2027', 'Sunday 14 February 2027', 'February 2027']);
  assert.deepEqual([range([]), range(['x']), monthYear([])], ['', '', '']);
});

test('Google Calendar dates: all-day without a time, India wall-clock times with one', () => {
  assert.deepEqual(calendarDates('2027-02-12', '', ''), { dates: '20270212/20270213', timed: false });
  assert.deepEqual(calendarDates('2027-02-28', null, '22:00'), { dates: '20270228/20270301', timed: false }, 'an end without a start is not a time');
  assert.deepEqual(calendarDates('2027-02-12', '18:30', '22:00'), { dates: '20270212T183000/20270212T220000', timed: true });
  assert.deepEqual(calendarDates('2027-02-12', '18:30', ''), { dates: '20270212T183000/20270212T203000', timed: true }, 'two hours when no end is given');
  assert.deepEqual(calendarDates('2027-02-12', '23:30', ''), { dates: '20270212T233000/20270213T013000', timed: true });
  assert.deepEqual(calendarDates('2027-02-28', '19:00', '01:00'), { dates: '20270228T190000/20270301T010000', timed: true }, 'past midnight, across a month');
  assert.equal(calendarDates('2027-02-30', '18:30', ''), null);
  assert.equal(calendarSpan(['2027-02-15', '2027-02-12']), '20270212/20270216');
  assert.equal(calendarSpan([]), null);
  assert.equal(ZONE, 'Asia/Kolkata');
});

test('the countdown target: India time in a form field and as an ISO instant', () => {
  assert.equal(localToIso('2027-02-14T00:00'), '2027-02-14T00:00:00+05:30');
  assert.equal(localToIso('2027-02-14T09:42'), '2027-02-14T09:42:00+05:30');
  assert.equal(isoToLocal('2027-02-14T00:00:00+05:30'), '2027-02-14T00:00');
  assert.equal(isoToLocal('2027-02-13T18:30:00.000Z'), '2027-02-14T00:00');
  assert.equal(isoToLocal(localToIso('2027-12-31T23:59')), '2027-12-31T23:59');
  for (const bad of ['2027-02-30T00:00', '2027-02-14', '2027-02-14T25:00', '', null]) assert.equal(localToIso(bad), null);
  assert.equal(isoToLocal('soon'), null);
  assert.equal(Date.parse(localToIso('2027-02-14T00:00')), Date.UTC(2027, 1, 13, 18, 30));
});
