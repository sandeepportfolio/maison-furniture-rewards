// What a set of edits means to a person: one row for one thing they changed. This is the only definition of "a change":
// the save chip, the Publish button, the badges, the confirmation and the history all count these rows.
//
// A detail (a venue, a date, a name) is written into many places at once. It is one row, and the places it was carried
// into are one line under it. Everything else is a row of its own: a sentence, a link, a question added or removed.
import { h, plural, longDay, clock, hasTelugu } from './dom.js';
import { icon } from './icons.js';
import { diff, blank } from './ops.js';
import { AREAS, fieldMeta } from './areas.js';

const PLACES = { glance: 'At a glance', invitation: 'the invitation', nav: 'the menu', rail: 'the menu', menu: 'the menu', hero: 'the opening', finale: 'the closing', travel: 'Getting there', faq: 'the questions', page: 'the footer' };
const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const words = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0] || '');

/** Two texts cut to `max` letters around the place where they differ. */
export function cut(from, to, max = 72) {
  const a = one(from); const b = one(to);
  if (a.length <= max && b.length <= max) return [a, b];
  let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let at = p > 26 ? p - 18 : 0;
  if (at) { const sp = a.indexOf(' ', at); at = sp > 0 && sp <= p ? sp + 1 : p; }
  const clip = (s) => { const t = s.slice(at); return (at ? '… ' : '') + (t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t); };
  return [clip(a), clip(b)];
}

function say(id, v) {
  if (/\.visible$/.test(id)) return v ? 'Shown' : 'Hidden';
  if (/\.date$/.test(id)) return longDay(v);
  if (id === 'settings.countdown') return v ? `${longDay(v)}, ${clock(String(v).slice(11, 16))}` : '';
  if (/\.(start|end)$/.test(id)) return v ? clock(v) : 'Not announced yet';
  if (/\.(venue|address)$/.test(id)) return one(v) || 'Not announced yet';
  return one(v);
}

function build(ws, from, to) {
  const { schema, api } = ws; const groups = new Map(); const own = new Set();
  const group = (area, title) => { if (!groups.has(area)) groups.set(area, { area, title, lines: [], also: [] }); return groups.get(area); };
  const push = (area, title, line) => {
    const g = group(area, title);
    if (!g.lines.some((l) => l.label === line.label && l.from === line.from && l.to === line.to && l.note === line.note)) g.lines.push(line);
  };
  const ctx = { api, schema, content: to };
  let ex = null; try { ex = ws.deps.model.explain(ctx, from); } catch (e) { ex = null; }

  const text = new Map(); const attr = new Map(); const label = new Map(); const blocks = new Map();
  const secs = new Map(schema.sections.map((s) => [s.id, s.title]));
  for (const u of schema.units) {
    if (u.kind === 'text') { text.set(u.key, u); if (u.block) { if (!blocks.has(u.block)) blocks.set(u.block, []); blocks.get(u.block).push(u); } } else if (u.kind === 'attr') attr.set(`${u.key}@${u.attr}`, u); else label.set(u.def, u);
  }

  // the details
  const areaTitle = (id) => (AREAS.find((a) => a.id === id) || {}).title || 'Details';
  if (ex) for (const id of ex.changed) {
    const m = fieldMeta(id); const name = m.label.replace(/^(Sangeet|Haldi|The wedding|Reception): /, '');
    if (/\.map$/.test(id)) push(m.area, areaTitle(m.area), { id, label: name, to: !ex.now[id] ? 'Removed' : ex.was[id] ? 'Updated' : 'Added' });
    else { const [a, b] = cut(say(id, ex.was[id]), say(id, ex.now[id])); push(m.area, areaTitle(m.area), { id, label: name, from: a, to: b }); }
  }

  // lists: what was added, what was removed, and whether the rest changed places
  const listOf = new Map(schema.lists.map((l) => [l.id, l]));
  const areaOfList = (l) => (l && (l.id === 'faq' || l.section === 'faq') ? ['questions', 'Questions'] : ['text:' + (l ? l.section : 'page'), (l && secs.get(l.section)) || 'Lists']);
  const fresh = new Set(); const gone = new Set();
  const titleOf = (l, id, c) => {
    const u = l && schema.units.find((x) => x.kind === 'text' && x.list === l.id && x.item === id && /\p{L}/u.test(x.def));
    if (u) return one(u.key in c.text ? c.text[u.key] : u.def) || 'Without words yet';
    const k = Object.keys(c.text).find((x) => x.startsWith(`${l ? l.id : ''}/${id}/`) && /\p{L}/u.test(c.text[x])); return k ? c.text[k] : 'One of the list';
  };
  const changes = diff(from, to);
  for (const d of changes) {
    if (d.type !== 'list') continue;
    const l = listOf.get(d.key); const [area, title] = areaOfList(l); const a = d.from || {}; const b = d.to || {};
    const ids = (x) => (x.added || []).map((y) => y.id); const base = l ? l.own || [] : [];
    const seq = (x) => { const all = [...base, ...ids(x)]; return [...new Set([...(x.order || []).filter((i) => all.includes(i)), ...all])].filter((i) => !(x.removed || []).includes(i)); };
    const s0 = seq(a); const s1 = seq(b);
    for (const i of s1) if (!s0.includes(i)) {
      fresh.add(`${d.key}/${i}`);
      const its = schema.units.filter((u) => u.kind === 'text' && u.list === d.key && u.item === i && !/^\d{1,3}$/.test(u.def) && one(to.text[u.key] ?? u.def)).map((u) => one(to.text[u.key] ?? u.def));
      push(area, title, { label: base.includes(i) ? 'Back again' : 'Added', to: titleOf(l, i, to), note: its.length > 1 ? cut(its.slice(1).join(' '), '', 90)[0] : '' });
    }
    for (const i of s0) if (!s1.includes(i)) { gone.add(`${d.key}/${i}`); push(area, title, { label: 'Removed', from: titleOf(l, i, from) }); }
    if (s0.filter((i) => s1.includes(i)).join() !== s1.filter((i) => s0.includes(i)).join()) push(area, title, { label: 'Order', to: 'Changed' });
  }

  // everything else: carried along by a detail, or edited directly
  const also = new Map();
  const doneBlocks = new Set();
  const dropped = (d) => [...gone, ...fresh].some((p) => d.key.startsWith(p + '/'));
  for (const d of changes) {
    if (d.type === 'list') continue;
    const u = d.type === 'text' ? text.get(d.key) : d.type === 'attr' ? attr.get(`${d.key}@${d.name}`) : d.type === 'label' ? label.get(d.key) : null;
    const f = ex ? ex.owner(d) : null;
    if (f) {
      const area = fieldMeta(f).area; if (!also.has(area)) also.set(area, new Set());
      const near = u ? u.section : ''; const set = also.get(area);
      if (d.type === 'label') set.add('the 3D lettering');
      else if (d.type === 'attr' && d.name === 'href') set.add(/calendar/.test(u ? u.def : '') ? 'the calendar links' : 'the share button');
      else if (d.type === 'setting') { if (!d.key.startsWith('m.') && !f.startsWith('settings.')) set.add(d.key === 'countdown' ? 'the countdown' : d.key === 'share' ? 'the share message' : d.key === 'title' ? 'the page title' : 'the search description'); }
      else if (d.type === 'text' && PLACES[near] && !f.startsWith('settings.')) set.add(PLACES[near]);
      continue;
    }
    if (u && u.item && (fresh.has(`${u.list}/${u.item}`) || gone.has(`${u.list}/${u.item}`))) continue;
    if (dropped(d)) continue;
    own.add(`${d.type}|${d.key}|${d.name || ''}`);
    if (d.type === 'setting') { push('settings', 'Settings', { label: d.key, from: one(d.from), to: one(d.to) }); continue; }
    if (d.type === 'hide') { const s = schema.sections.find((x) => x.key === d.key); push(s ? 'text:' + s.id : 'gone', s ? s.title : 'On the page', { label: s ? 'The whole section' : 'One part', from: d.from ? 'Hidden' : 'Shown', to: d.to ? 'Hidden' : 'Shown' }); continue; }
    if (d.type === 'label') { push(u ? 'text:' + u.section : 'gone', (u && secs.get(u.section)) || '3D lettering', { label: '3D lettering', from: d.from || d.key, to: d.to || d.key }); continue; }
    if (!u) { push('gone', 'No longer on the page', { label: 'Left-over edit', from: d.type === 'text' ? cut(d.from, d.to)[0] : '', to: d.type === 'text' ? cut(d.from, d.to)[1] : 'A link or label' }); continue; }
    const inFaq = u.item && u.list && areaOfList(listOf.get(u.list))[0] === 'questions';
    const [area, title] = inFaq ? ['questions', 'Questions'] : ['text:' + u.section, secs.get(u.section) || u.section];
    if (d.type === 'attr') {
      if (d.name === 'href') push(area, title, { id: d.key, label: /calendar\.google/.test(u.def) ? 'Calendar link' : 'Link', to: 'Updated', note: one(u.context.near) });
      else { const [a, b] = cut(d.from ?? u.def, d.to ?? u.def); push(area, title, { id: d.key, label: u.label, from: a, to: b }); }
      continue;
    }
    const mates = u.block && blocks.get(u.block);   // a sentence in several pieces reads as one
    if (mates && doneBlocks.has(u.block)) continue;
    if (mates) doneBlocks.add(u.block);
    const read = (c) => (mates || [u]).map((x) => (x.key in c.text ? c.text[x.key] : x.def)).filter((x) => one(x)).join(' ');
    const [a, b] = cut(read(from), read(to));
    push(area, title, { id: u.key, label: inFaq ? (u.label === 'Question' ? 'Question' : 'Answer') : (mates && u.blockLabel) || u.label, from: a, to: b });
  }
  for (const [area, set] of also) {
    const g = groups.get(area); if (!g) continue;
    const ev = /^event:(.*)$/.exec(area); g.also = [...set].filter((x) => !(ev && x === PLACES[ev[1]]));
  }

  const order = [...AREAS.map((a) => a.id), ...schema.sections.map((s) => 'text:' + s.id), 'gone'];
  const list = [...groups.values()].filter((g) => g.lines.length).sort((x, y) => order.indexOf(x.area) - order.indexOf(y.area));
  let total = list.reduce((n, g) => n + g.lines.length, 0);
  // differences without words of their own (a detail typed and taken back) still have to be publishable
  if (!total && changes.length) { list.push({ area: 'gone', title: 'Details', lines: [{ label: 'Saved details', to: 'Updated' }], also: [] }); total = 1; }
  return { total, groups: list, own };
}

/** Rows between two overlays. Kept while the overlays and the page stay the same, and while the preview reloads. */
export function summarize(ws, from, to, slot = 'x') {
  const memo = ws.sums || (ws.sums = {}); const m = memo[slot];
  if (m && m.from === from && m.to === to && (m.schema === ws.schema || !ws.api)) return m.sum;
  if (!ws.api || !ws.schema) {
    if (m) return m.sum;
    const n = diff(from, to).length; return { total: n ? 1 : 0, groups: n ? [{ area: 'gone', title: 'Your changes', lines: [{ label: 'Edits', to: 'Not published yet' }], also: [] }] : [], own: new Set() };
  }
  const sum = build(ws, from, to);
  memo[slot] = { from, to, schema: ws.schema, sum };
  return sum;
}
/** What publishing would change. */
export const changeSummary = (ws) => summarize(ws, ws.published, ws.content, 'pending');
const NOTHING = blank();
/** Every edit against the site as it was built. */
export const editSummary = (ws) => summarize(ws, NOTHING, ws.content, 'edits');

export function summaryList(sum, limit = 8) {
  let left = limit; const out = [];
  const te = (s) => (hasTelugu(s) ? 'te' : null);
  for (const g of sum.groups) {
    if (left <= 0) break;
    const lines = g.lines.slice(0, left); left -= lines.length;
    out.push(h('div.sta-sum__group', h('p.sta-sum__title', g.title),
      h('ul.sta-sum__lines', lines.map((l) => h('li.sta-sum__line',
        h('span.sta-sum__label', l.label),
        h('span.sta-sum__change',
          l.from ? h('s', { lang: te(l.from) }, l.from) : null, l.from && l.to !== undefined ? icon('right') : null,
          l.to || !l.from ? h('b', { lang: te(l.to) }, l.to || 'Empty') : (l.to === '' ? h('b', 'Empty') : null),
          l.note ? h('small', { lang: te(l.note) }, l.note) : null)))),
      g.also && g.also.length ? h('p.sta-sum__also', icon('check'), h('span', `Also updated: ${words(g.also)}.`)) : null));
  }
  const rest = sum.total - (limit - left);
  if (rest > 0) out.push(h('p.sta-sum__more', `and ${plural(rest, 'more change')}`));
  return h('div.sta-sum', out);
}
