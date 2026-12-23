// Small DOM helpers for the admin interface. No innerHTML with user text anywhere: text always goes in as text nodes.

const SVG_NS = 'http://www.w3.org/2000/svg';

// h('button.sta-btn', { type: 'button', onclick }, 'Label', child)
export function h(spec, attrs, ...kids) {
  const [tag, ...cls] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (attrs && (attrs instanceof Node || typeof attrs !== 'object' || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  if (attrs) set(el, attrs);
  add(el, kids);
  return el;
}

export function set(el, attrs) {
  for (const k in attrs) {
    const v = attrs[k];
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className += (el.className ? ' ' : '') + v;
    else if (k === 'style' && typeof v === 'object') { for (const n in v) { if (n.startsWith('--')) el.style.setProperty(n, v[n]); else el.style[n] = v[n]; } }
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list' && k !== 'form' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  return el;
}

export function add(el, kids) {
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
export function swap(el, ...kids) { clear(el); return add(el, kids); }

// Builds an SVG element from a trusted constant string (icons and artwork only, never user text).
export function svg(markup, attrs) {
  const t = document.createElementNS(SVG_NS, 'svg');
  t.innerHTML = markup;
  if (attrs) for (const k in attrs) t.setAttribute(k, attrs[k]);
  t.setAttribute('aria-hidden', 'true');
  t.setAttribute('focusable', 'false');
  return t;
}

export function debounce(fn, ms) {
  let t = 0;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.flush = (...a) => { clearTimeout(t); fn(...a); };
  d.cancel = () => clearTimeout(t);
  return d;
}

let n = 0;
export const uid = (p = 'sta') => `${p}-${(++n).toString(36)}`;

export function emitter() {
  const map = new Map();
  return {
    on(type, fn) { if (!map.has(type)) map.set(type, new Set()); map.get(type).add(fn); return () => map.get(type).delete(fn); },
    emit(type, payload) { const s = map.get(type); if (s) for (const fn of [...s]) fn(payload); },
  };
}

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const isPhone = () => matchMedia('(max-width: 859px)').matches;
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- dates and times (calendar dates are handled as plain YYYY-MM-DD, never through a time zone) ----
const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function parseDay(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCMonth() !== +m[2] - 1) return null;
  return { y: +m[1], m: +m[2], d: +m[3], dow: DOW[d.getUTCDay()], month: MON[+m[2] - 1] };
}
export function longDay(iso) { const p = parseDay(iso); return p ? `${p.dow} ${p.d} ${p.month} ${p.y}` : ''; }
export function shortDay(iso) { const p = parseDay(iso); return p ? `${p.dow.slice(0, 3)} ${p.d} ${p.month.slice(0, 3)}` : ''; }
export function clock(hhmm) {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || '');
  if (!m) return '';
  const hr = +m[1]; const ap = hr < 12 ? 'am' : 'pm'; const h12 = hr % 12 || 12;
  return m[2] === '00' ? `${h12} ${ap}` : `${h12}:${m[2]} ${ap}`;
}
export function stamp(ts) {
  if (!ts) return '';
  const d = new Date(ts); if (isNaN(d)) return '';
  const today = new Date(); const same = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return same ? `today at ${time}` : `${d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}, ${time}`;
}
export const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;
export const hasTelugu = (s) => /[\u0C00-\u0C7F]/.test(s || '');
