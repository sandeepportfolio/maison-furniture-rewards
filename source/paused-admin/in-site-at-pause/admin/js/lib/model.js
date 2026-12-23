// The structured model: friendly fields ("the Haldi's time", "the groom's first name") turned into the concrete
// patches that change every place on the page where that fact is shown.
//
// Nothing about the page's markup is assumed beyond the selectors in this file. Nodes are located in the preview
// document (api.find for texts, document.querySelector + api.keyOf for elements), so the keys always come from the
// runtime. check() reports every place this file expects and cannot find, and every place whose default words are
// no longer what this file would write: a redesign is caught by a test, not by a guest.
//
//   ctx = { api, schema, content, doc? }
//     api      the preview frame's window.__content (find, keyOf; schema() made `schema`)
//     schema   api.schema()               content   the draft overlay
//     doc      the preview document. Optional: found through the iframe whose __content is `api`.
//
//   read(ctx)  -> { [fieldId]: { value, def, places } }     places = how many places on the page the field feeds
//   write(ctx, fieldId, value) -> patches[]                  as in content.js / ui/ops.js; [] when the value is not usable
//   check(ctx) -> [{ field, message, kind: 'missing'|'drift', selector?, expected?, found? }]
//   targets(ctx, fieldId) -> [key]                           the text units a field writes (to highlight in the preview)
//   fieldOf(ctx, key) -> fieldId | null                      the field that owns a text unit (to select from the preview)
//   validate(fieldId, value) -> { ok, message? }
//   createModel(api, { doc }) -> { read(schema, content), write(fieldId, value, content?), check(schema), targets, fieldOf }
//        the same with the frame bound once; write() uses the content of the last read() unless given one.
//
//   mentions(ctx, fieldId) -> [{ key, section, text }]       words elsewhere that speak of the same fact but are not written by it
//   momentText(date, time) -> "2:01 am, in the night of Sunday 14 February (the early hours of Monday)"
//
// Fields (docs/CONTENT.md is the source of the facts)
//   couple.groom.name|family|te|roman|father|mother|town|father_te|mother_te        couple.bride.… the same
//   place.venue|road|area|city|region|country|venue_te|map        one venue for every event
//   events.<stop>.name|visible|date|mood|dress|tip                stops: sangeet, haldi, wedding, reception (technical names;
//   events.<stop>.line|colours (not reception)                    guests read Meet & Greet, Haldi Mehendi & Sangeeth, …)
//   events.haldi.tip2, events.reception.short
//   events.<stop>.<event>.time|name|note                          the seven printed events, see PROGRAMME. The reception's
//   events.wedding.kalyanam.short, events.wedding.muhurtham.te    name is its stop's name.
//   rituals.<0-3>.te|name|tag|text
//   settings.countdown|title|description|share
// Where a field's value lives: most fields simply mirror a text (or a machine date) on the page, so they are read back
// from the overlay. The address, region and country have no node of their own; they are kept in
// content.settings under "m.<fieldId>" (the public page ignores settings it does not know).
// An empty value means "as the site was built". Dates are calendar days; times are India time.
// A time before NIGHT_ENDS belongs to the night of its day: 2:01 am on the wedding day is the early hours of the next one.
// Whole texts are written by T() in render(); a fact inside a sentence is swapped in place by C() ("carriers").
import * as dt from './dates.js';
import { isSafeHref } from './content.js';

export const EVENTS = ['sangeet', 'haldi', 'wedding', 'reception'];
/** The seven printed events in order, each with the stop it is shown at. */
export const PROGRAMME = [
  { id: 'meet', stop: 'sangeet' }, { id: 'haldi', stop: 'haldi' }, { id: 'mehendi', stop: 'haldi' }, { id: 'sangeeth', stop: 'haldi' },
  { id: 'kalyanam', stop: 'wedding' }, { id: 'reception', stop: 'reception' }, { id: 'muhurtham', stop: 'wedding' },
];
export const NIGHT_ENDS = 5;   // o'clock
const STORED = /^place\.(road|area|region|country)$/;
const GLYPHS = /^[A-Z0-9& ]{1,32}$/;
const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const stop = (s) => (/[.!?…]$/.test(s) ? s : `${s}.`);
/** "The Wedding" → "The wedding": how it is written in menus and lists. Other names stay as they were typed. */
const listName = (n) => (/^The /.test(squash(n)) ? squash(n).split(' ').map((w, i) => (i > 0 && /^[A-Z][a-z]+$/.test(w) ? w.toLowerCase() : w)).join(' ') : squash(n));
/** A printed note in the middle of a sentence: "Dinner follows" → "dinner follows". Names keep their capital. */
const inSentence = (s) => (/^(Dinner|Lunch|Breakfast|Tea|Coffee|Snacks|Food|Drinks|At|With|The|A|An|In|On|From|For|After|Before|Please|Bring|Served|Followed|Music|Come|Everyone|All)\b/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const firstChar = (s) => { const c = [...squash(s)][0] || ''; return c.toUpperCase(); };
const isWordChar = (c) => !!c && /[\p{L}\p{N}\p{M}]/u.test(c);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Replace whole phrases (never parts of longer words). pairs: [[from, to], …]; longer phrases win. A space also matches a no-break space. */
export function swapPhrases(text, pairs) {
  const map = new Map();
  for (const [a, b] of pairs) if (a && typeof b === 'string' && a !== b && !map.has(a)) map.set(a, b);
  if (!map.size || !text) return text;
  const re = new RegExp([...map.keys()].sort((x, y) => y.length - x.length).map((s) => esc(s).replace(/ /g, '[ \\u00a0]')).join('|'), 'gu');
  return text.replace(re, (m, at, whole) => {
    const chars = [...m]; const cut = (isWordChar(chars[0]) && isWordChar([...whole.slice(0, at)].pop())) || (isWordChar(chars[chars.length - 1]) && isWordChar([...whole.slice(at + m.length)][0]));
    return cut ? m : map.get(m.replace(/\u00a0/g, ' ')) ?? m;
  });
}
const has = (text, phrase) => typeof text === 'string' && swapPhrases(text, [[phrase, '\u0000']]) !== text;

const decode = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };
function hrefParams(href) {
  const out = {};
  const q = String(href || '').indexOf('?');
  if (q < 0) return out;
  for (const p of href.slice(q + 1).split('&')) { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i)] = decode(p.slice(i + 1)); }
  return out;
}
/** The default link with some parameters replaced. Unchanged parameters keep their exact spelling and place. */
function rebuildHref(def, changes) {
  const q = String(def || '').indexOf('?');
  if (q < 0) return null;
  return def.slice(0, q + 1) + def.slice(q + 1).split('&').map((raw) => {
    const i = raw.indexOf('='); const val = i > 0 ? changes[raw.slice(0, i)] : undefined;
    return typeof val !== 'string' || decode(raw.slice(i + 1)) === val ? raw : `${raw.slice(0, i)}=${raw.startsWith('dates=') ? val : encodeURIComponent(val)}`;
  }).join('&');
}

// ------------------------------------------------------------------ binding to one preview
function docOf(ctx) {
  const given = ctx.doc || ctx.document || (ctx.frame && ctx.frame.contentDocument) || (ctx.win && ctx.win.document) || (ctx.api && (ctx.api.document || ctx.api.doc));
  if (given) return given;
  const host = globalThis.document;
  if (!host || !host.querySelectorAll) return null;
  let other = null;
  for (const f of host.querySelectorAll('iframe')) {
    try {
      const w = f.contentWindow;
      if (w && w.__content === ctx.api) return f.contentDocument;
      if (w && w.__content && !other) other = f.contentDocument;
    } catch (e) { /* another origin */ }
  }
  if (globalThis.__content && globalThis.__content === ctx.api) return host;
  return other;
}

// One binding per preview frame, rebuilt when the page's units change (a question was added) or the frame reloads.
const binds = new WeakMap();
const signature = (schema, doc) => { const u = (schema && schema.units) || []; return `${u.length}|${u.length ? u[0].key : ''}|${u.length ? u[u.length - 1].key : ''}|${doc && doc.defaultView ? 'd' : ''}`; };
const NO_API = { find: () => [], keyOf: () => null };
function bind(ctx) {
  const anchor = ctx.api && typeof ctx.api === 'object' ? ctx.api : NO_API;   // no preview yet: every place is "not found"
  let b = binds.get(anchor);
  if (b && (b.schema === ctx.schema || b.sig === signature(ctx.schema, b.doc)) && (!b.doc || b.doc.defaultView)) return b;
  const api = anchor; const schema = ctx.schema || { units: [], sections: [], lists: [] };
  const defs = new Map(); const attrDefs = new Map();
  for (const u of schema.units || []) {
    if (u.kind === 'text') defs.set(u.key, u.def); else if (u.kind === 'attr') attrDefs.set(`${u.key}\n${u.attr}`, u.def);
  }
  const doc = docOf(ctx);
  const found = new Map(); const nodes = new Map(); const live = new Map();
  const find = (sel) => {
    if (!found.has(sel)) { let k = []; try { k = [...(api.find(sel) || [])]; } catch (e) { k = []; } found.set(sel, k); }
    return found.get(sel);
  };
  /** The text units that are direct children of the matching elements (not inside their child elements). */
  const own = (sel) => { const inner = new Set(find(`${sel} > *`)); return find(sel).filter((k) => !inner.has(k)); };
  /** Element keys. `closest` climbs from each match to an ancestor first. */
  const els = (sel, closest) => {
    const id = `el:${sel}|${closest || ''}`;
    if (found.has(id)) return found.get(id);
    let keys = [];
    if (doc) {
      try {
        for (const n of doc.querySelectorAll(sel)) {
          const el = closest ? n.closest(closest) : n;
          const k = el && api.keyOf ? api.keyOf(el) : null;
          if (k && !keys.includes(k)) { keys.push(k); nodes.set(k, el); }
        }
      } catch (e) { keys = []; }
    }
    if (!keys.length && !closest && typeof api.findEl === 'function') { try { keys = [...(api.findEl(sel) || [])]; } catch (e) { keys = []; } }
    found.set(id, keys);
    return keys;
  };
  /** The default of an attribute: from the schema, else from the live element while the draft has not changed it. */
  const attrDef = (content, key, name) => {
    const id = `${key}\n${name}`;
    if (attrDefs.has(id)) return attrDefs.get(id);
    if (live.has(id)) return live.get(id);
    const el = nodes.get(key);
    if (el && !(content && content.attr && content.attr[key] && name in content.attr[key])) {
      // settings.share rewrites the WhatsApp link, so its live value is only the default while that setting is unset
      if (name === 'href' && content && content.settings && typeof content.settings.share === 'string' && /^https:\/\/wa\.me\//.test(el.getAttribute('href') || '')) return null;
      const v = el.getAttribute(name);
      if (v !== null) { live.set(id, v); return v; }
    }
    return null;
  };
  b = { api, schema, doc, sig: signature(schema, doc), defs, find, own, els, attrDef, nodes, head: (b && b.doc === doc && b.head) || {} };
  binds.set(anchor, b);
  return b;
}

// ------------------------------------------------------------------ the page's defaults, as field values
const S = {
  heroName: '#hero .hero__name', families: '#hero .hero__families',
  city: '#glance .glance__w--city', map: '#travel .venue__map', heroPlace: '#hero .hero__pill--ghost', finalePlace: '#finale .finale__pill--place',
  allDays: '#glance .glance__all', share: '#share-whatsapp', countdown: '#countdown',
  ev: (id) => `#${id}`, card: (id) => `#glance .gday--${id}`, day: (id) => `#invitation .day--${id}`,
  menu: (id) => `#menu .menu__link[href="#${id}"]`, stop: (id) => `#rail [data-stop="${id}"]`,
  row: (id) => `#glance [data-ev="${id}"]`, slot: (id) => `#${id === 'reception' || id === 'muhurtham' || id === 'kalyanam' ? 'wedding' : 'haldi'} [data-ev="${id}"]`,
  title: (id) => (id === 'reception' ? '#glance [data-ev="reception"] .gev__name' : `#glance .gday--${id} .gday__name`),
  ritual: (i) => `#wedding li.ritual:nth-child(${i + 1})`,
};
const DIRECT = {
  'couple.groom.te': '#invitation .inv-couple__half--groom .inv-couple__te', 'couple.groom.roman': '#invitation .inv-couple__half--groom .inv-couple__roman',
  'couple.bride.te': '#invitation .inv-couple__half--bride .inv-couple__te', 'couple.bride.roman': '#invitation .inv-couple__half--bride .inv-couple__roman',
};
const own = (sel, pick = 0) => ({ sel, pick, own: true });
for (const id of EVENTS) {
  DIRECT[`events.${id}.mood`] = `#${id} .event__mood`;
  DIRECT[`events.${id}.dress`] = `#${id} .event__card--wear dd`;
  if (id !== 'reception') DIRECT[`events.${id}.line`] = `${S.card(id)} .gday__line`;
}
Object.assign(DIRECT, {
  'events.sangeet.tip': own(`${S.card('sangeet')} .gday__tip`), 'events.haldi.tip': own(`${S.card('haldi')} .gday__tip`), 'events.haldi.tip2': own(`${S.card('haldi')} .gday__tip`, 1),
  'events.wedding.tip': own(`${S.card('wedding')} .gday__tip`), 'events.reception.tip': own(`${S.card('wedding')} .gday__tip`, 1),
  'events.reception.short': `${S.menu('reception')} .menu__name`, 'events.wedding.kalyanam.short': '#wedding [data-ev="kalyanam"] .event__item', 'events.wedding.muhurtham.te': `${S.row('muhurtham')} .gev__flag .te`,
  'place.venue': '#travel .venue__name', 'place.venue_te': '#travel .venue__addr-te',
});
const F = (e, part) => `events.${e.stop}.${e.id}.${part}`;
for (const e of PROGRAMME) {
  if (e.id !== 'reception') DIRECT[F(e, 'name')] = `${S.row(e.id)} .gev__name`;
  DIRECT[F(e, 'note')] = `${S.row(e.id)} .gev__note`;
}
const at = (p) => (typeof p === 'string' ? { sel: p, pick: 0, own: false } : p);
const keyAt = (b, p) => { const a = at(p); return (a.own ? b.own(a.sel) : b.find(a.sel))[a.pick]; };
/** The parents' lines: how a field sits in its text. The mother's line also carries the family's town. */
const PARENTS = [
  ['father', 'elders', 0, (p) => p.father, (s) => ({ father: s })],
  ['mother', 'elders', 1, (p) => `& ${p.mother}${p.town ? `, of ${p.town}` : ''}`, (s) => { const m = /^&?\s*(.*?)(?:,\s*of\s+(.+))?$/.exec(s) || []; return { mother: m[1] || '', town: m[2] || '' }; }],
  ['father_te', 'elders-te', 0, (p) => `${p.father_te},`, (s) => ({ father_te: s.replace(/\s*,$/, '') })],
  ['mother_te', 'elders-te', 1, (p) => p.mother_te, (s) => ({ mother_te: s })],
];
const parentSel = (who, cls) => `#invitation .inv-couple__half--${who} .inv-couple__${cls}`;
for (let i = 0; i < 4; i++) for (const part of ['te', 'name', 'tag', 'text']) DIRECT[`rituals.${i}.${part}`] = `${S.ritual(i)} .ritual__${part}`;

const unescapeHtml = (s) => s.replace(/&(amp|lt|gt|quot|#39|#x27|apos);/g, (m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': '\'', '#x27': '\'', apos: '\'' })[e]);
/** The page as served, read once in the background, for the two defaults that live in <head>. */
function fetchHead(b) {
  if (b.head.asked || !b.doc || !b.doc.defaultView || !b.doc.defaultView.fetch) return;
  b.head.asked = true;
  const win = b.doc.defaultView;
  win.fetch(win.location.href.split('#')[0], { cache: 'force-cache' }).then((r) => (r.ok ? r.text() : '')).then((html) => {
    const t = /<title>([^<]*)<\/title>/i.exec(html); const m = /<meta\s+name="description"\s+content="([^"]*)"/i.exec(html);
    if (t && !('title' in b.head)) b.head.title = unescapeHtml(t[1]);
    if (m && !('description' in b.head)) b.head.description = unescapeHtml(m[1]);
  }).catch(() => { /* the fields stay without an "original" until the draft stops overriding them */ });
}

function headDefault(b, content, name) {
  // title and description live in <head>; the runtime rewrites them from settings, so the live value is the default
  // only while the draft does not set them. A default seen once is remembered for this preview.
  if (name in b.head) return b.head[name];
  if (!b.doc) return null;
  if (content.settings && typeof content.settings[name] === 'string' && content.settings[name].trim()) { fetchHead(b); return null; }
  let v = null;
  if (name === 'title') v = b.doc.title || null;
  else { const m = b.doc.querySelector('meta[name="description"]'); v = m ? m.getAttribute('content') : null; }
  if (v !== null) b.head[name] = v;
  return v;
}

const timeIn = (s) => (/T(\d\d:\d\d)/.exec(s || '') || [])[1] || '';
function defaults(ctx) {
  const b = bind(ctx); const c = ctx.content || {};
  const d = {};
  const def = (k) => (k === undefined ? undefined : b.defs.get(k));
  const names = b.find(S.heroName); const fam = b.own(S.families);
  d['couple.groom.name'] = def(names[0]) ?? ''; d['couple.bride.name'] = def(names[1]) ?? '';
  d['couple.groom.family'] = def(fam[0]) ?? ''; d['couple.bride.family'] = def(fam[1]) ?? '';
  for (const f in DIRECT) d[f] = (def(keyAt(b, DIRECT[f])) ?? '').replace(/\u00a0/g, ' ');
  d['place.city'] = def(b.find(S.city)[0]) ?? '';
  // "Vijayawada, India" on the pill; "Vijayawada, Andhra Pradesh, India" in the calendar links
  const pill = def(b.find(S.heroPlace)[0]) || '';
  d['place.country'] = d['place.city'] && pill.startsWith(`${d['place.city']},`) ? squash(pill.slice(d['place.city'].length + 1)) : '';
  const allKey = b.els(S.allDays)[0];
  const allHref = allKey ? b.attrDef(c, allKey, 'href') : null;
  const loc = (hrefParams(allHref).location || '').split(',').map(squash).filter(Boolean);
  const at0 = loc.indexOf(d['place.city']);   // "Samrajya Resorts, Near Vikas Road, Nunna, Vijayawada, Andhra Pradesh, India"
  d['place.region'] = at0 >= 0 && loc[loc.length - 1] === d['place.country'] ? loc.slice(at0 + 1, -1).join(', ') : '';
  d['place.road'] = at0 > 2 ? loc.slice(1, at0 - 1).join(', ') : ''; d['place.area'] = at0 > 1 ? loc[at0 - 1] : '';
  const mapKey = b.els(S.map)[0]; d['place.map'] = (mapKey && b.attrDef(c, mapKey, 'href')) || '';
  for (const who of ['groom', 'bride']) for (const [, cls, pick, , parse] of PARENTS) { const got = parse(def(b.find(parentSel(who, cls))[pick]) ?? ''); for (const p in got) d[`couple.${who}.${p}`] = got[p]; }
  for (const id of EVENTS) {
    const F = (x) => `events.${id}.${x}`;
    d[F('name')] = squash(def(b.find(S.title(id))[0]) ?? '');
    const timeKey = b.els(`${S.ev(id)} time.event__date`)[0];
    d[F('date')] = (timeKey && b.attrDef(c, timeKey, 'datetime')) || '';
    d[F('visible')] = true;
    if (id !== 'reception') d[F('colours')] = b.find(`${S.card(id)} .fabric span`).map((k) => def(k)).join(', ');
  }
  for (const e of PROGRAMME) { const k = b.els(`${S.row(e.id)} .gev__time time`)[0]; d[F(e, 'time')] = timeIn(k && b.attrDef(c, k, 'datetime')); }
  let target = null;
  if (b.doc) { const el = b.doc.querySelector(S.countdown); target = el ? dt.isoToLocal(el.getAttribute('data-target')) : null; }
  d['settings.countdown'] = target || (d['events.wedding.date'] ? `${d['events.wedding.date']}T00:00` : '');
  d['settings.title'] = headDefault(b, c, 'title') ?? '';
  d['settings.description'] = headDefault(b, c, 'description') ?? '';
  const shareKey = b.els(S.share)[0];
  const shareHref = shareKey ? b.attrDef(c, shareKey, 'href') : null;
  d['settings.share'] = hrefParams(shareHref).text || '';
  return d;
}

/** Field values: the defaults, overlaid with what the draft says. */
function values(ctx, d = defaults(ctx)) {
  const b = bind(ctx); const c = ctx.content || {};
  const text = c.text || {}; const set = c.settings || {};
  const v = { ...d };
  const cur = (k) => (k !== undefined && typeof text[k] === 'string' ? text[k] : undefined);
  const mirror = (field, key) => { const t = cur(key); if (t !== undefined && squash(t) !== '') v[field] = t; };
  const names = b.find(S.heroName); const fam = b.own(S.families);
  mirror('couple.groom.name', names[0]); mirror('couple.bride.name', names[1]);
  mirror('couple.groom.family', fam[0]); mirror('couple.bride.family', fam[1]);
  for (const f in DIRECT) mirror(f, keyAt(b, DIRECT[f]));
  mirror('place.city', b.find(S.city)[0]);
  const mapKey = b.els(S.map)[0]; const map = mapKey && c.attr && c.attr[mapKey] && c.attr[mapKey].href;
  if (typeof map === 'string' && map) v['place.map'] = map;
  for (const who of ['groom', 'bride']) for (const [, cls, pick, , parse] of PARENTS) { const s = cur(b.find(parentSel(who, cls))[pick]); if (s !== undefined && squash(s) !== '') { const got = parse(s); for (const p in got) v[`couple.${who}.${p}`] = got[p]; } }
  for (const id of EVENTS) {
    const F = (x) => `events.${id}.${x}`;
    mirror(F('name'), b.find(S.title(id))[0]);
    const timeKey = b.els(`${S.ev(id)} time.event__date`)[0];
    const iso = timeKey && c.attr && c.attr[timeKey] && c.attr[timeKey].datetime;
    if (dt.isDate(iso)) v[F('date')] = iso;
    const secKey = sectionKey(b, id);
    v[F('visible')] = !(secKey && c.hide && c.hide[secKey] === true);
    // the swatch names: what the four chips say now (hidden chips are not part of the list)
    const chips = b.find(`${S.card(id)} .fabric span`); const chipEls = b.els(`${S.card(id)} .fabric`);
    if (id !== 'reception' && (chips.some((k) => cur(k) !== undefined) || chipEls.some((k) => c.hide && c.hide[k]))) {
      v[F('colours')] = chips.map((k, i) => (c.hide && chipEls[i] && c.hide[chipEls[i]] ? null : (cur(k) ?? b.defs.get(k)))).filter((x) => x !== null && squash(x) !== '').join(', ');
    }
  }
  for (const e of PROGRAMME) { const k = b.els(`${S.row(e.id)} .gev__time time`)[0]; const t = timeIn(k && c.attr && c.attr[k] && c.attr[k].datetime); if (dt.isTime(t)) v[F(e, 'time')] = t; }
  if (typeof set.countdown === 'string' && dt.isoToLocal(set.countdown)) v['settings.countdown'] = dt.isoToLocal(set.countdown);
  for (const name of ['title', 'description', 'share']) if (typeof set[name] === 'string' && set[name].trim()) v[`settings.${name}`] = set[name];
  for (const f in d) {
    if (!STORED.test(f)) continue;
    const s = set[`m.${f}`];
    if (typeof s === 'string' && s !== '') v[f] = s;
  }
  return v;
}

function sectionKey(b, id) {
  const k = b.els(S.ev(id))[0];
  if (k) return k;
  const s = (b.schema.sections || []).find((x) => x.id === id);
  return (s && s.key) || null;
}

// ------------------------------------------------------------------ what one event says
function eventOf(v, d, id) {
  const F = (x) => `events.${id}.${x}`;
  const date = dt.parseDate(v[F('date')]) || dt.parseDate(d[F('date')]);
  const map = squash(v[F('map')]);
  return {
    id, wedding: id === 'wedding', date,
    name: squash(v[F('name')]) || squash(d[F('name')]),
    start: dt.isTime(v[F('start')]) ? squash(v[F('start')]) : '', end: dt.isTime(v[F('start')]) && dt.isTime(v[F('end')]) ? squash(v[F('end')]) : '',
    venue: squash(v[F('venue')]), address: squash(v[F('address')]),
    map: /^https?:\/\//i.test(map) && isSafeHref(map) ? map : '',
    visible: v[F('visible')] !== false,
  };
}
function whenOf(e) {
  if (!e.start) return '';
  if (e.end) return `${dt.clock(e.start)} to ${dt.clock(e.end)}`;
  return e.wedding ? `muhurtham at ${dt.clock(e.start)}` : dt.clock(e.start);
}
/** The "Where and when" card: [the part wide screens add in front, the part every screen shows]. Null = as built. */
function whereOf(e) {
  const when = whenOf(e); const place = [e.venue, e.address].filter(Boolean).join(', ');
  if ((!when && !place) || !e.date) return null;
  const day = `${e.date.dow} ${e.date.day} ${e.date.month}`;
  const kind = e.wedding ? 'wedding' : 'other';
  if (when && place) return { long: `${day},`, short: stop(e.wedding || !e.venue ? `${when}, ${place}` : `${when} at ${place}`) };
  if (when) return { long: `${day},`, short: `${stop(when)} ${PENDING.venue[kind]}` };
  return { long: `${day} at`, short: `${stop(place)} ${PENDING.time[kind]}` };
}
/** What is added to the at-a-glance line once a time or a venue is known. */
function glanceSuffix(e) {
  const when = whenOf(e);
  if (when && e.venue) return cap(stop(e.wedding ? `${when}, ${e.venue}` : `${when} at ${e.venue}`));
  if (when) return cap(stop(when));
  if (e.venue) return stop(`At ${e.venue}`);
  return '';
}

// ------------------------------------------------------------------ rendering: every place, for one set of values
/**
 * Everything the fields write, for the values `v`. Each entry:
 *   { op, key, name?, value, def, fields, what, sel }      value null = the page's default
 * Places that cannot be found are collected in `missing`.
 */
function render(ctx, v, d) {
  const b = bind(ctx); const c = ctx.content || {};
  const out = []; const missing = [];
  const miss = (fields, sel, what) => missing.push({ field: fields[0], selector: sel, what });
  const same = (value, def) => (value === null || value === undefined || (typeof def === 'string' && squash(value) === squash(def)) ? null : value);
  /** Text units. `keys` may be a selector (all units inside) or a list of keys. */
  const T = (fields, sel, value, what, { pick, own, optional } = {}) => {
    let keys = Array.isArray(sel) ? sel : own ? b.own(sel) : b.find(sel);
    if (pick !== undefined && !Array.isArray(sel)) keys = keys[pick] === undefined ? [] : [keys[pick]];
    if (!keys.length) { if (!optional) miss(fields, Array.isArray(sel) ? '' : sel, what); return; }
    for (const key of keys) { const def = b.defs.get(key); out.push({ op: 'text', key, value: same(value, def), def, fields, what, sel: Array.isArray(sel) ? '' : sel }); }
  };
  /** Attributes of elements. */
  const A = (fields, sel, name, value, what, { closest, optional } = {}) => {
    const keys = b.els(sel, closest);
    if (!keys.length) { if (!optional) miss(fields, sel, what); return; }
    for (const key of keys) { const def = b.attrDef(c, key, name); out.push({ op: 'attr', key, name, value: value === null || value === def ? null : value, def, fields, what, sel }); }
  };
  const H = (fields, sel, hidden, what, { closest, optional, keys } = {}) => {
    const ks = keys || b.els(sel, closest);
    if (!ks.length) { if (!optional) miss(fields, sel, what); return; }
    for (const key of ks) out.push({ op: 'hide', key, hidden: !!hidden, fields, what, sel });
  };
  const L = (fields, def, value, what) => { if (def) out.push({ op: 'label', def, value: typeof value === 'string' && GLYPHS.test(value) && value !== def ? value : null, fields, what }); };
  const SET = (fields, name, value, def, what) => out.push({ op: 'setting', name, value: value === '' || value === def ? null : value, def, fields, what });

  const g = squash(v['couple.groom.name']) || d['couple.groom.name']; const br = squash(v['couple.bride.name']) || d['couple.bride.name'];
  const gf = squash(v['couple.groom.family']) || d['couple.groom.family']; const bf = squash(v['couple.bride.family']) || d['couple.bride.family'];
  const city = squash(v['place.city']) || d['place.city'];
  const country = squash(v['place.country']); const region = squash(v['place.region']);
  const placeLine = [city, region, country].filter(Boolean).join(', ');
  const placeLine0 = [d['place.city'], d['place.region'], d['place.country']].filter(Boolean).join(', ');
  const ev = Object.fromEntries(EVENTS.map((id) => [id, eventOf(v, d, id)]));
  const ev0 = Object.fromEntries(EVENTS.map((id) => [id, eventOf(d, d, id)]));
  const w = ev.wedding.date; const w0 = ev0.wedding.date;
  const NAMES = ['couple.groom.name', 'couple.bride.name'];
  const DATES = EVENTS.map((id) => `events.${id}.date`); const SHOWN = EVENTS.map((id) => `events.${id}.visible`);
  const shown = EVENTS.filter((id) => ev[id].visible && ev[id].date);
  const spanDates = (shown.length ? shown : EVENTS).map((id) => ev[id].date && ev[id].date.iso).filter(Boolean);
  const spanDates0 = EVENTS.map((id) => ev0[id].date && ev0[id].date.iso).filter(Boolean);

  // ---- the couple
  T(['couple.groom.name'], S.heroName, g, 'the groom\'s name in the opening', { pick: 0 });
  T(['couple.bride.name'], S.heroName, br, 'the bride\'s name in the opening', { pick: 1 });
  A(NAMES, '#hero', 'aria-label', `${g} and ${br} are getting married`, 'the opening\'s spoken label');
  A(NAMES, '#hero .hero__names', 'aria-label', `${g} and ${br}`, 'the names\' spoken label');
  T(['couple.groom.family'], S.families, gf, 'the groom\'s family name in the opening', { own: true, pick: 0 });
  T(['couple.bride.family'], S.families, bf, 'the bride\'s family name in the opening', { own: true, pick: 1 });
  T(['couple.groom.name', 'couple.groom.family'], '#invitation .inv-chip--a', `${g} ${gf}`, 'the groom\'s full name in the invitation');
  T(['couple.bride.name', 'couple.bride.family'], '#invitation .inv-chip--b', `${br} ${bf}`, 'the bride\'s full name in the invitation');
  for (const f in DIRECT) T([f], DIRECT[f], v[f] === '' ? null : v[f], 'its text', { pick: 0 });
  T(NAMES, '#finale .finale__names .sr-only', `${g} and ${br}`, 'the closing names (spoken)');
  T(['couple.groom.name'], '#finale .finale__name', g, 'the groom\'s name in the closing', { pick: 0 });
  T(['couple.bride.name'], '#finale .finale__name', br, 'the bride\'s name in the closing', { pick: 1 });
  A(NAMES, '#nav .nav__mark', 'aria-label', `${g} and ${br}, back to the top`, 'the top bar monogram\'s label');
  A(NAMES, '#menu .nav__mark', 'aria-label', `${g} and ${br}, back to the top`, 'the menu monogram\'s label');
  const gi = firstChar(g); const bi = firstChar(br);
  for (const [sel, what, optional] of [['#opener .opener__letters', 'the opening monogram', true], ['#nav .nav__mark', 'the top bar monogram'], ['#menu .nav__mark', 'the menu monogram'], ['#finale .finale__mono', 'the closing monogram'], ['.foot .foot__mark', 'the footer monogram']]) {
    T(['couple.groom.name'], sel, gi, what, { pick: 0, optional });
    T(['couple.bride.name'], sel, bi, what, { pick: 2, optional });
  }
  L(['couple.groom.name'], firstChar(d['couple.groom.name']), gi, 'the groom\'s 3D initial');
  L(['couple.bride.name'], firstChar(d['couple.bride.name']), bi, 'the bride\'s 3D initial');

  // ---- the place
  T(['place.city'], S.city, city, 'the city in the at-a-glance heading');
  T(['place.city', 'place.country'], S.heroPlace, [city, country].filter(Boolean).join(', '), 'the place pill in the opening');
  T(['place.city', 'place.country'], S.finalePlace, [city, country].filter(Boolean).join(', '), 'the place pill in the closing');
  T(['place.city'], '#invitation .inv-say__keep', `in ${city}.`, 'the city in the invitation');
  T(['place.city'], '#invitation .inv-marquee__band--a .inv-marquee__group b:nth-of-type(5)', city, 'the city on the marquee');
  T(['place.city'], '#menu .menu__tick', city, 'the city in the menu', { own: true, pick: 0 });
  T(['place.city'], `${S.stop('hero')} .rail__tip b`, city, 'the city on the island map');
  L(['place.city'], (d['place.city'] || '').toUpperCase(), city.toUpperCase(), 'the city painted on the ground in 3D');

  // ---- the wedding day, where it stands for the whole celebration
  const WD = ['events.wedding.date'];
  if (w) {
    A(WD, '#hero time.hero__pill', 'datetime', w.iso, 'the date pill in the opening');
    T(WD, '#hero time.hero__pill', `${w.dow3} ${w.day} ${w.mon3} ${w.year}`, 'the date pill in the opening');
    T([...WD, 'place.city'], '#hero .hero__sticker-text', `SAVE THE DATE · ${w.day} ${w.MON3} ${w.year} · ${city.toUpperCase()} ·`, 'the save-the-date sticker');
    T(WD, '#hero .hero__sticker-num', w.day, 'the number on the sticker');
    A(WD, '#invitation .inv-say__text time', 'datetime', w.iso, 'the date in the invitation');
    T(WD, '#invitation .inv-say__mark', `${w.dow},`, 'the weekday in the invitation', { pick: 0 });
    T(WD, '#invitation .inv-say__mark', `${w.day} ${w.month} ${w.year},`, 'the date in the invitation', { pick: 1 });
    T(WD, '#invitation .inv-note__date', `${w.day} ${w.mon3}`, 'the date on the note');
    A(WD, '#countdown .countdown__pill time', 'datetime', w.iso, 'the countdown\'s date pill');
    T(WD, '#countdown .countdown__pill time', `${w.dow} ${w.day} ${w.month} ${w.year}`, 'the countdown\'s date pill');
    T(WD, '#countdown .countdown__keep', `${w.dow}, ${w.day} ${w.month} ${w.year}.`, 'the countdown\'s plain sentence');
    A(WD, '#finale time.finale__pill--date', 'datetime', w.iso, 'the date pill in the closing');
    T(WD, '#finale time.finale__pill--date', w.dow3, 'the weekday in the closing', { own: true, pick: 0 });
    T(WD, '#finale .finale__roll', w.day, 'the day in the closing');
    A(WD, '#finale .finale__roll', 'data-roll', w.day, 'the rolling day in the closing');
    T(WD, '#finale time.finale__pill--date', `${w.mon3} ${w.year}`, 'the month in the closing', { own: true, pick: 1 });
    T(WD, '#finale .finale__word', w.month, 'the month in "Until February"', { pick: 1 });
  }

  // ---- the top bar's date, an odometer: one shared first digit, four last digits
  if (w) {
    const days = EVENTS.map((id) => ev[id].date || w);
    const shared = days.every((x) => x.dd[0] === days[0].dd[0] && x.m === w.m && x.y === w.y);
    T(DATES, '#nav .nav__day', shared ? days[0].dd[0] : w.dd[0], 'the top bar date (first digit)', { own: true, pick: 0 });
    EVENTS.forEach((id, i) => T([`events.${id}.date`, ...(shared ? [] : WD)], '#nav .nav__strip b', shared ? days[i].dd[1] : w.dd[1], 'the top bar date (last digit)', { pick: i }));
    T(WD, '#nav .nav__date', w.mm, 'the top bar date (month)', { own: true, pick: 0 });
    T(WD, '#nav .nav__date', w.year, 'the top bar date (year)', { own: true, pick: 1 });
  }

  // ---- the span of the celebration
  const R = [...DATES, ...SHOWN];
  T(R, '#menu .menu__tick', dt.range(spanDates), 'the dates in the menu', { own: true, pick: 1 });
  T(R, '#invitation .inv-marquee__band--a .inv-marquee__group b:nth-of-type(6)', dt.range(spanDates), 'the dates on the marquee');
  T(R, '#glance .glance__when', dt.range(spanDates), 'the dates in the at-a-glance heading');
  T(R, '#invitation .inv-days__month', dt.monthYear(spanDates), 'the month above the four days');
  // sentences elsewhere that spell the span out ("from Friday 12 to Monday 15 February 2027")
  const long0 = `from ${dt.rangeLong(spanDates0)}`; const long1 = `from ${dt.rangeLong(spanDates)}`;
  const carriers = [...b.defs].filter(([, def]) => typeof def === 'string' && def.includes(long0)).map(([k]) => k);
  for (const key of carriers) { const def = b.defs.get(key); out.push({ op: 'text', key, value: same(def.split(long0).join(long1), def), def, fields: R, what: 'the dates in a sentence', phrase: [long0, long1] }); }
  if (!carriers.length && spanDates0.length) miss(R, '', 'the sentence that spells out the dates ("from Friday 12 to Monday 15 February 2027")');

  // ---- each event
  EVENTS.forEach((id, i) => {
    const e = ev[id]; const e0 = ev0[id]; const F = (x) => `events.${id}.${x}`; const p = e.date;
    const N = [F('name')]; const DT = [F('date')];
    const listName = sentenceCase(e.name);
    // name
    if (b.find(`${S.ev(id)} .event__the`).length) {
      const m = /^(The)\s+(.+)$/i.exec(e.name);
      T(N, `${S.ev(id)} .event__the`, m ? m[1] : '', 'the title of its section');
      T(N, `${S.ev(id)} .event__word`, m ? m[2] : e.name, 'the title of its section');
    } else T(N, `${S.ev(id)} .event__word`, e.name, 'the title of its section');
    T(N, `${S.stop(id)} .rail__tip b`, listName, 'its name on the island map');
    T(N, `${S.menu(id)} .menu__name`, listName, 'its name in the menu');
    T(N, `#invitation .inv-marquee__band--a .inv-marquee__group b:nth-of-type(${i + 1})`, listName, 'its name on the marquee');
    T(N, `${S.day(id)} .day__name`, listName, 'its name under the four days', { own: true, pick: 0 });
    T(N, `${S.card(id)} .gday__name`, e.name, 'its name on the at-a-glance card', { own: true, pick: 0 });
    if (!p) return;
    // date
    T(DT, `${S.ev(id)} .event__toy b`, p.day, 'the big numeral of its section');
    A(DT, `${S.ev(id)} time.event__date`, 'datetime', p.iso, 'the date pill of its section');
    T(DT, `${S.ev(id)} time.event__date`, p.dow3, 'the weekday on its date pill', { own: true, pick: 0 });
    T(DT, `${S.ev(id)} time.event__date .event__roll`, p.day, 'the day on its date pill');
    A(DT, `${S.ev(id)} time.event__date .event__roll`, 'data-roll', p.day, 'the rolling day on its date pill');
    T(DT, `${S.ev(id)} time.event__date`, `${p.mon3} ${p.year}`, 'the month on its date pill', { own: true, pick: 1 });
    T([...N, ...DT], `${S.ev(id)} .event__cal .sr-only`, `: ${e.name}, ${p.dow} ${p.day} ${p.month} ${p.year} (opens in a new tab)`, 'the spoken label of its calendar button');
    T(DT, `${S.stop(id)} .rail__tip`, `${p.dow3} ${p.day} ${p.mon3}`, 'its date on the island map', { own: true, pick: 0 });
    A(DT, `${S.menu(id)} time.menu__date`, 'datetime', p.iso, 'its date in the menu');
    T(DT, `${S.menu(id)} .menu__dow`, p.dow3, 'its weekday in the menu');
    if (b.find(`${S.menu(id)} .menu__dd`).length) {   // day and month in elements of their own, and the day again as a big numeral
      T(DT, `${S.menu(id)} .menu__dd`, p.day, 'its date in the menu'); T(DT, `${S.menu(id)} .menu__mon`, p.mon3, 'its month in the menu');
      T(DT, `${S.menu(id)} .menu__toy--num`, p.day, 'its numeral in the menu', { optional: true });
    } else T(DT, `${S.menu(id)} time.menu__date`, `${p.day} ${p.mon3}`, 'its date in the menu', { own: true, pick: 0 });
    T([...DT, ...N], `#invitation .inv-marquee__band--b .inv-marquee__group b:nth-of-type(4n+${i + 1})`, `${p.dow3} ${p.day} ${listName}`, 'its line on the marquee');
    T(DT, `${S.day(id)} .day__num`, p.day, 'its numeral under the four days');
    T(DT, `${S.day(id)} .sr-only`, `${p.day} ${p.month} ${p.year},`, 'its spoken date under the four days');
    T(DT, `${S.day(id)} .day__dow`, p.dow, 'its weekday under the four days');
    T(DT, `${S.card(id)} .gday__dow`, p.dow, 'its weekday on the at-a-glance card');
    T(DT, `${S.card(id)} .gday__month b`, p.mon3, 'its month on the at-a-glance card');
    T(DT, `${S.card(id)} .gday__month .nums`, p.year, 'its year on the at-a-glance card');
    A(DT, `${S.card(id)} .gday__date time`, 'datetime', p.iso, 'its date on the at-a-glance card');
    T(DT, `${S.card(id)} .gday__date time .sr-only`, `${p.dow}, ${p.day} ${p.month} ${p.year}`, 'its spoken date on the at-a-glance card');
    T(DT, `${S.card(id)} .gday__num`, p.day, 'its numeral on the at-a-glance card');
    A(DT, `${S.card(id)} .gday__num`, 'data-num', p.day, 'its rolling numeral on the at-a-glance card');
    T([...N, ...DT], `${S.card(id)} .gday__cal .sr-only`, `: ${inlineName(e.name)}, ${p.day} ${p.month} (opens in a new tab)`, 'the spoken label of its at-a-glance calendar link');
    T(DT, `#glance .gsave__tiles i:nth-child(${i + 1})`, p.day, 'its tile beside "Save all four days"');
    if (e0.date) {
      L(DT, e0.date.day, p.day, 'its giant 3D numeral');
      L(DT, `${e0.date.DOW3} ${e0.date.day} ${e0.date.MON3}`, `${p.DOW3} ${p.day} ${p.MON3}`, 'its date painted on the ground in 3D');
    }
    // where and when
    const W = [F('start'), F('end'), F('venue'), F('address')];
    const where = whereOf(e);
    T([...W, ...DT], `${S.ev(id)} .event__card--where .event__long`, where ? where.long : null, 'its "Where and when" card');
    T([...W, ...DT], `${S.ev(id)} .event__card--where dd`, where ? where.short : null, 'its "Where and when" card', { own: true, pick: 0 });
    const lineKey = b.find(`${S.card(id)} .gday__line`)[0];
    const line = squash(v[F('line')]) || d[F('line')]; const suffix = glanceSuffix(e);
    T([F('line'), F('start'), F('end'), F('venue')], `${S.card(id)} .gday__line`, suffix ? `${stop(line)} ${suffix}` : (line === (lineKey && b.defs.get(lineKey)) ? null : line), 'its line on the at-a-glance card', { pick: 0 });
    // the calendar entry
    const span = dt.calendarDates(p.iso, e.start, e.end);
    for (const [sel, what] of [[`${S.ev(id)} .event__cal`, 'its "Add to calendar" button'], [`${S.card(id)} .gday__cal`, 'its at-a-glance calendar link']]) {
      const key = b.els(sel)[0]; const def = key ? b.attrDef(c, key, 'href') : null;
      const CAL = [...N, ...DT, ...W, F('map'), ...NAMES, 'place.city', 'place.region', 'place.country'];
      if (!key || !def) { miss(CAL, sel, what); continue; }
      const q = hrefParams(def);
      const details = where ? `${where.long} ${where.short}${e.map ? ` Map: ${e.map}` : ''}` : `${q.details || ''}${e.map ? ` Map: ${e.map}` : ''}`;
      const loc = e.venue ? [e.venue, e.address || placeLine].join(', ') : e.address || swapPhrases(q.location || '', [[placeLine0, placeLine]]);
      const href = rebuildHref(def, {
        text: swapPhrases(q.text || '', [[e0.name, e.name], [`${d['couple.groom.name']} & ${d['couple.bride.name']}`, `${g} & ${br}`]]),
        dates: span.dates, ctz: span.timed ? dt.ZONE : '', details: squash(details), location: loc === (q.location || '') ? q.location : loc,
      });
      out.push({ op: 'attr', key, name: 'href', value: href === def ? null : href, def, fields: CAL, what, sel });
    }
    // what to wear: the four swatch names and the list's spoken label
    const chips = b.find(`${S.card(id)} .fabric span`);
    const names = squash(v[F('colours')]) ? String(v[F('colours')]).split(',').map(squash).filter(Boolean) : chips.map((k) => b.defs.get(k));
    chips.forEach((key, n) => { const def = b.defs.get(key); out.push({ op: 'text', key, value: same(names[n] ?? null, def), def, fields: [F('colours')], what: 'a colour swatch on its at-a-glance card' }); });
    if (!chips.length) miss([F('colours')], `${S.card(id)} .fabric span`, 'the colour swatches on its at-a-glance card');
    const chipEls = b.els(`${S.card(id)} .fabric`);
    chipEls.forEach((key, n) => out.push({ op: 'hide', key, hidden: n >= names.length, fields: [F('colours')], what: 'a colour swatch' }));
    const shownNames = names.slice(0, chips.length);
    const fab = b.els(`${S.card(id)} .fabrics`)[0];
    if (fab) {
      const def = b.attrDef(c, fab, 'aria-label'); const colon = def ? def.indexOf(':') : -1;
      const label = `${colon > 0 ? def.slice(0, colon) : 'Suggested colours'}: ${shownNames.map((s) => s.toLowerCase()).join(', ')}`;
      out.push({ op: 'attr', key: fab, name: 'aria-label', value: label === def ? null : label, def, fields: [F('colours')], what: 'the spoken list of colours' });
    }
    // show or hide: the section and every door that leads to it
    const V = [F('visible')];
    const sec = sectionKey(b, id);
    if (sec) out.push({ op: 'hide', key: sec, hidden: !e.visible, fields: V, what: 'its section' }); else miss(V, S.ev(id), 'its section');
    H(V, S.menu(id), !e.visible, 'its line in the menu', { closest: 'li', optional: true });
    H(V, S.stop(id), !e.visible, 'its stop on the island map', { closest: 'li', optional: true });
    H(V, S.day(id), !e.visible, 'its tile under the four days', { optional: true });
    H(V, S.card(id), !e.visible, 'its at-a-glance card', { optional: true });
    H(V, `#glance .gsave__tiles i:nth-child(${i + 1})`, !e.visible, 'its tile beside "Save all four days"', { optional: true });
  });

  // ---- "Save all four days"
  {
    const key = b.els(S.allDays)[0]; const def = key ? b.attrDef(c, key, 'href') : null;
    const ALL = [...DATES, ...SHOWN, ...EVENTS.map((id) => `events.${id}.name`), ...NAMES, 'place.city', 'place.region', 'place.country'];
    if (!key || !def) miss(ALL, S.allDays, 'the "Save all four days" link');
    else {
      const q = hrefParams(def);
      const say = (e, e00) => `${e.name === e00.name ? inlineDefault(e00, q.details || '') : inlineName(e.name)} on the ${dt.ordinal(e.date.d)}`;
      const list0 = EVENTS.filter((id) => ev0[id].date).map((id) => say(ev0[id], ev0[id])).join(', ');
      const list1 = (shown.length ? shown : EVENTS).filter((id) => ev[id].date).map((id) => say(ev[id], ev0[id])).join(', ');
      const details = (q.details || '').includes(list0) ? (q.details || '').split(list0).join(list1) : q.details;
      const href = rebuildHref(def, {
        text: swapPhrases(q.text || '', [[`${d['couple.groom.name']} & ${d['couple.bride.name']}`, `${g} & ${br}`]]),
        dates: dt.calendarSpan(spanDates) || q.dates, details, location: swapPhrases(q.location || '', [[placeLine0, placeLine]]),
      });
      out.push({ op: 'attr', key, name: 'href', value: href === def ? null : href, def, fields: ALL, what: 'the "Save all four days" link', sel: S.allDays, expectList: list0 });
    }
  }

  // ---- settings
  const cd = dt.localToIso(v['settings.countdown']); const cd0 = dt.localToIso(d['settings.countdown']);
  SET(['settings.countdown'], 'countdown', cd || null, cd0, 'the moment the countdown counts to');
  const cdp = dt.parseDate(String(v['settings.countdown'] || '').slice(0, 10));
  if (cdp) {
    const at = String(v['settings.countdown']).slice(11, 16);
    T(['settings.countdown'], '#countdown .countdown__how', `Counted to ${at === '00:00' ? 'midnight' : dt.clock(at)} on ${cdp.day} ${cdp.month}, India time.`, 'the note under the countdown');
  }
  for (const name of ['title', 'description', 'share']) SET([`settings.${name}`], name, squash(v[`settings.${name}`]) ? v[`settings.${name}`] : null, d[`settings.${name}`] || undefined, `the ${name === 'share' ? 'share message' : `page ${name}`}`);
  return { out, missing };
}

/** How the page's own "Save all four days" text spells an event it has not been renamed ("the wedding", "reception"). */
function inlineDefault(e0, details) {
  const plain = inlineName(e0.name);
  for (const form of [plain, plain.toLowerCase(), e0.name]) if (details.includes(`${form} on the ${dt.ordinal(e0.date.d)}`)) return form;
  return plain;
}

// ------------------------------------------------------------------ dependent fields
/** Fields that follow another field unless they were given words of their own. Returns the adjusted values. */
function cascade(field, v0, v1, d) {
  const v = { ...v1 };
  const pairs = [];
  const wd = (x) => dt.parseDate(x['events.wedding.date']) || dt.parseDate(d['events.wedding.date']);
  const span = (x) => EVENTS.filter((id) => x[`events.${id}.visible`] !== false).map((id) => x[`events.${id}.date`]).filter(dt.isDate);
  if (/^couple\..*\.(name|family)$/.test(field) || field === 'place.city') pairs.push([squash(v0[field]) || d[field], squash(v1[field]) || d[field]]);
  if (/^events\.[a-z]+\.(date|visible)$/.test(field)) {
    const a = wd(v0); const z = wd(v1);
    if (a && z && a.iso !== z.iso) {
      pairs.push([`${a.dow}, ${a.day} ${a.month} ${a.year}`, `${z.dow}, ${z.day} ${z.month} ${z.year}`], [`${a.dow} ${a.day} ${a.month} ${a.year}`, `${z.dow} ${z.day} ${z.month} ${z.year}`], [`${a.day} ${a.month} ${a.year}`, `${z.day} ${z.month} ${z.year}`]);
      // the countdown follows the wedding day while it still points at midnight of the old one
      if (v0['settings.countdown'] === `${a.iso}T00:00`) v['settings.countdown'] = `${z.iso}T00:00`;
    }
    const r0 = dt.range(span(v0)); const r1 = dt.range(span(v1));
    if (r0 && r1 && r0 !== r1) pairs.push([r0, r1]);
  }
  if (pairs.length) {
    for (const f of ['settings.title', 'settings.description', 'settings.share']) if (f !== field && v[f]) v[f] = swapPhrases(v[f], pairs);
    if (/^couple\.(groom|bride)\.name$/.test(field)) { const who = field.split('.')[1]; const f = `couple.${who}.roman`; if (v[f]) v[f] = swapPhrases(v[f], pairs); }
  }
  return v;
}

// ------------------------------------------------------------------ the public functions
const idOf = (o) => `${o.op}|${o.key || o.def || o.name}|${o.op === 'attr' ? o.name : ''}`;
const valueOf = (o) => (o.op === 'hide' ? o.hidden : o.value);

export function validate(field, value) {
  const no = (message) => ({ ok: false, message });
  if (/\.date$/.test(field)) return dt.isDate(value) ? { ok: true } : no('Choose a date.');
  if (/\.(start|end)$/.test(field)) return value === '' || value === null || value === undefined || dt.isTime(value) ? { ok: true } : no('Write the time as hours and minutes, like 18:30.');
  if (/\.map$/.test(field)) return !value || (/^https?:\/\//i.test(String(value).trim()) && isSafeHref(String(value).trim())) ? { ok: true } : no('A map link starts with https://');
  if (field === 'settings.countdown') return !value || dt.localToIso(value) ? { ok: true } : no('Choose a date and a time.');
  if (/\.visible$/.test(field)) return typeof value === 'boolean' ? { ok: true } : no('Choose shown or hidden.');
  if (typeof value !== 'string') return no('This needs to be text.');
  if (value.length > 4000) return no('This is too long.');
  return { ok: true };
}

export function read(ctx) {
  const d = defaults(ctx); const v = values(ctx, d);
  const { out } = render(ctx, v, d);
  const places = {};
  for (const o of out) for (const f of new Set(o.fields)) places[f] = (places[f] || 0) + 1;
  const res = {};
  for (const f in d) res[f] = { value: v[f], def: d[f], places: places[f] || 0 };
  return res;
}

export function write(ctx, field, value) {
  const d = defaults(ctx);
  if (!(field in d) || !validate(field, value).ok) return [];
  const v0 = values(ctx, d);
  const next = value === '' || value === null || value === undefined ? d[field] : value;
  if (v0[field] === next) return [];
  const v1 = cascade(field, v0, { ...v0, [field]: next }, d);
  const a = new Map(render(ctx, v0, d).out.map((o) => [idOf(o), o]));
  const c = ctx.content || {};
  const patches = [];
  if (STORED.test(field)) patches.push({ op: 'setting', name: `m.${field}`, value: next === d[field] ? null : next, def: null });
  for (const o of render(ctx, v1, d).out) {
    const before = a.get(idOf(o));
    if (before && valueOf(before) === valueOf(o)) continue;
    if (o.op === 'text') {
      // a sentence that only carries a phrase of ours: if someone rewrote it, change the phrase and leave their words
      if (o.phrase) {
        const mine = c.text && typeof c.text[o.key] === 'string' ? c.text[o.key] : null;
        const was = before ? (before.value ?? before.def) : o.def;
        if (mine !== null && mine !== was) {
          const from = before && before.phrase ? before.phrase[1] : o.phrase[0];
          if (!mine.includes(from)) continue;
          patches.push({ op: 'text', key: o.key, value: mine.split(from).join(o.phrase[1]), def: o.def });
          continue;
        }
      }
      patches.push({ op: 'text', key: o.key, value: o.value ?? o.def, def: o.def });
    } else if (o.op === 'attr') patches.push({ op: 'attr', key: o.key, name: o.name, value: o.value ?? o.def, def: o.def });
    else if (o.op === 'hide') patches.push({ op: 'hide', key: o.key, hidden: o.hidden });
    else if (o.op === 'label') patches.push({ op: 'label', def: o.def, value: o.value ?? o.def });
    else if (o.op === 'setting') patches.push({ op: 'setting', name: o.name, value: o.value, def: o.def });
  }
  return patches;
}

export function check(ctx) {
  const d = defaults(ctx);
  const { out, missing } = render(ctx, d, d);
  const problems = missing.map((m) => ({ field: m.field, kind: 'missing', selector: m.selector, message: `Could not find ${m.what} on the page. It may have been redesigned.` }));
  const set = (ctx.content && ctx.content.settings) || {};
  for (const f in d) {
    if (d[f] !== '' || /\.(start|end|venue|address|map)$/.test(f) || f === 'place.region' || f === 'place.country') continue;
    // title and description cannot be read from the frame while the draft replaces them (they are fetched instead)
    if (/^settings\.(title|description)$/.test(f) && typeof set[f.slice(9)] === 'string') continue;
    problems.push({ field: f, kind: 'missing', message: 'This field has nothing on the page to read its original from.' });
  }
  for (const o of out) {
    // with the page's own values every place must already say what this file would write
    const differs = o.op === 'hide' ? o.hidden : o.value !== null && o.value !== undefined;
    if (!differs || (o.op !== 'hide' && (o.def === null || o.def === undefined))) continue;
    problems.push({ field: o.fields[0], kind: 'drift', selector: o.sel || '', expected: o.op === 'hide' ? 'shown' : o.value, found: o.def, message: `The page says “${String(o.def).slice(0, 80)}” where the admin would write “${String(o.value).slice(0, 80)}” (${o.what}).` });
  }
  return problems;
}

export function targets(ctx, field) {
  const d = defaults(ctx);
  const { out } = render(ctx, values(ctx, d), d);
  const mine = out.filter((o) => o.op === 'text' && o.fields.includes(field));
  // the places the field owns outright first, then the ones it shares with other fields
  return [...new Set([...mine.filter((o) => o.fields[0] === field), ...mine].map((o) => o.key))];
}

export function fieldOf(ctx, key) {
  const d = defaults(ctx);
  const { out } = render(ctx, values(ctx, d), d);
  const o = out.find((x) => (x.op === 'text' || x.op === 'attr' || x.op === 'hide') && x.key === key);
  return o ? o.fields[0] : null;
}

/** The contract's shape: bind the preview once, then read(schema, content), write(field, value), check(schema). */
export function createModel(api, opts = {}) {
  let last = { schema: null, content: {} };
  const ctx = (schema, content) => ({ api, doc: opts.doc, schema: schema || last.schema || (api.schema ? api.schema() : null), content: content || last.content || {} });
  return {
    read(schema, content) { last = { schema, content: content || {} }; return read(ctx(schema, content)); },
    write(field, value, content) { return write(ctx(last.schema, content), field, value); },
    check(schema) { return check(ctx(schema, {})); },
    targets: (field) => targets(ctx(), field),
    fieldOf: (key) => fieldOf(ctx(), key),
  };
}
