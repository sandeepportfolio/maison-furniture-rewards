// Calendar arithmetic and the date formats the page uses. Pure, and independent of the device's time zone:
// a date is a calendar day ("2027-02-12"), a time is a wall-clock time in India ("18:30").

const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad = (n) => String(n).padStart(2, '0');

export const ZONE = 'Asia/Kolkata';
export const OFFSET = '+05:30';

/** "2027-02-12" → its parts and every spelling the page uses; null when it is not a real calendar day. */
export function parseDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? '').trim());
  if (!m) return null;
  const y = +m[1]; const mo = +m[2]; const d = +m[3];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (y < 1900 || y > 2200 || t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  const dow = DOW[t.getUTCDay()]; const month = MONTH[mo - 1];
  return {
    iso: `${m[1]}-${m[2]}-${m[3]}`, y, m: mo, d,
    dow, dow3: dow.slice(0, 3), DOW3: dow.slice(0, 3).toUpperCase(),
    month, mon3: month.slice(0, 3), MON3: month.slice(0, 3).toUpperCase(),
    day: String(d), dd: pad(d), mm: pad(mo), year: String(y), compact: `${m[1]}${m[2]}${m[3]}`,
  };
}
export const isDate = (iso) => !!parseDate(iso);

export function addDays(iso, n) {
  const p = parseDate(iso);
  if (!p) return null;
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** "18:30" → { h, min, hhmm: "1830" }; null when it is not a time of day. */
export function parseTime(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? '').trim());
  if (!m) return null;
  const h = +m[1]; const min = +m[2];
  if (h > 23 || min > 59) return null;
  return { h, min, hhmm: `${pad(h)}${pad(min)}`, minutes: h * 60 + min };
}
export const isTime = (hhmm) => !!parseTime(hhmm);

/** "18:30" → "6:30 pm", "10:00" → "10 am". Empty for anything that is not a time. */
export function clock(hhmm) {
  const t = parseTime(hhmm);
  if (!t) return '';
  const h12 = t.h % 12 === 0 ? 12 : t.h % 12;
  return `${h12}${t.min ? ':' + pad(t.min) : ''} ${t.h < 12 ? 'am' : 'pm'}`;
}

/** 1 → "1st", 12 → "12th", 22 → "22nd". */
export function ordinal(n) {
  const v = Math.abs(Number(n)) % 100;
  const s = v >= 11 && v <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][v % 10] || 'th';
  return `${n}${s}`;
}

const sorted = (dates) => dates.map(parseDate).filter(Boolean).sort((a, b) => (a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0));

/** "12 to 15 February 2027", "30 January to 2 February 2027", "30 December 2026 to 2 January 2027", "14 February 2027". */
export function range(dates) {
  const s = sorted(dates);
  if (!s.length) return '';
  const a = s[0]; const b = s[s.length - 1];
  if (a.iso === b.iso) return `${a.day} ${a.month} ${a.year}`;
  if (a.y !== b.y) return `${a.day} ${a.month} ${a.year} to ${b.day} ${b.month} ${b.year}`;
  if (a.m !== b.m) return `${a.day} ${a.month} to ${b.day} ${b.month} ${b.year}`;
  return `${a.day} to ${b.day} ${b.month} ${b.year}`;
}

/** The same range with weekdays: "Friday 12 to Monday 15 February 2027". */
export function rangeLong(dates) {
  const s = sorted(dates);
  if (!s.length) return '';
  const a = s[0]; const b = s[s.length - 1];
  if (a.iso === b.iso) return `${a.dow} ${a.day} ${a.month} ${a.year}`;
  if (a.y !== b.y) return `${a.dow} ${a.day} ${a.month} ${a.year} to ${b.dow} ${b.day} ${b.month} ${b.year}`;
  if (a.m !== b.m) return `${a.dow} ${a.day} ${a.month} to ${b.dow} ${b.day} ${b.month} ${b.year}`;
  return `${a.dow} ${a.day} to ${b.dow} ${b.day} ${b.month} ${b.year}`;
}

/** "February 2027", "January and February 2027", "December 2026 and January 2027". */
export function monthYear(dates) {
  const s = sorted(dates);
  if (!s.length) return '';
  const a = s[0]; const b = s[s.length - 1];
  if (a.y !== b.y) return `${a.month} ${a.year} and ${b.month} ${b.year}`;
  if (a.m !== b.m) return `${a.month} and ${b.month} ${b.year}`;
  return `${b.month} ${b.year}`;
}

export function firstAndLast(dates) {
  const s = sorted(dates);
  return s.length ? { first: s[0], last: s[s.length - 1] } : null;
}

/**
 * The `dates` parameter of a Google Calendar link.
 *   no start time     an all-day entry: 20270212/20270213 (the end day is exclusive)
 *   start (and end)   local times, to be read in Asia/Kolkata: 20270212T183000/20270212T220000
 * Without an end the entry lasts `defaultMinutes`. An end at or before the start is on the next day.
 * Returns { dates, timed }.
 */
export function calendarDates(iso, start, end, defaultMinutes = 120) {
  const p = parseDate(iso);
  if (!p) return null;
  const s = parseTime(start);
  if (!s) return { dates: `${p.compact}/${parseDate(addDays(p.iso, 1)).compact}`, timed: false };
  const e = parseTime(end);
  let endMin = e ? e.minutes : s.minutes + defaultMinutes;
  if (e && endMin <= s.minutes) endMin += 24 * 60;
  const endDay = parseDate(addDays(p.iso, Math.floor(endMin / (24 * 60))));
  const em = endMin % (24 * 60);
  return { dates: `${p.compact}T${s.hhmm}00/${endDay.compact}T${pad(Math.floor(em / 60))}${pad(em % 60)}00`, timed: true };
}

/** A whole span of days, all-day: first day to the day after the last. */
export function calendarSpan(dates) {
  const fl = firstAndLast(dates);
  return fl ? `${fl.first.compact}/${parseDate(addDays(fl.last.iso, 1)).compact}` : null;
}

/** "2027-02-14T00:00" (India time, as a datetime-local input gives it) → "2027-02-14T00:00:00+05:30". */
export function localToIso(local) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(local ?? '').trim());
  if (!m || !parseDate(m[1]) || !parseTime(`${m[2]}:${m[3]}`)) return null;
  return `${m[1]}T${m[2]}:${m[3]}:${m[4] || '00'}${OFFSET}`;
}

/** Any ISO instant → the India wall-clock time "YYYY-MM-DDTHH:MM"; null when it is not a date. */
export function isoToLocal(iso) {
  const t = Date.parse(String(iso ?? ''));
  if (!Number.isFinite(t)) return null;
  const d = new Date(t + 330 * 60000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
