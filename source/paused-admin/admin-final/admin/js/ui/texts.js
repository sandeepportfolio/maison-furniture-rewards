// "All other words": one screen per section, every unit a labelled field. Also the search across all of them.
import { h, plural, hasTelugu, parseDay, uid } from './dom.js';
import { icon } from './icons.js';
import { card } from './fields.js';
import { band, identVars, tile, AREAS, FIELD_LABELS, SECTION_ICONS, listCard } from './areas.js';

const isFragment = (u) => (u.def.length <= 1 || !/[\p{L}\p{N}]/u.test(u.def));
const ATTR_GROUP = 'Links, machine dates and screen-reader labels';

// Units with the same words in one section are edited together while they still agree.
export function groupUnits(units, content) {
  const groups = []; const byDef = new Map();
  for (const u of units) {
    if (u.kind !== 'text' || u.item) { groups.push([u]); continue; }
    const id = u.label + '\u0001' + u.def;
    const g = byDef.get(id);
    const val = content.text[u.key];
    if (g && content.text[g[0].key] === val) g.push(u);
    else { const fresh = [u]; groups.push(fresh); if (!g) byDef.set(id, fresh); }
  }
  return groups;
}

/**
 * The texts of a section as a person reads them: a sentence that the page sets in several pieces is one entry with
 * parts. Entries with the same words are one entry while they still agree. → [{ label, parts: [[unit, …same words], …] }]
 */
function sentences(units, content) {
  const runs = []; let last = null;
  for (const u of units) { if (u.block && last && last.block === u.block) last.units.push(u); else runs.push(last = { block: u.block, units: [u] }); }
  const out = []; const seen = new Map();
  for (const { units: us } of runs) {
    const named = us.find((u) => !isFragment(u)) || us[0];
    const id = [named.label, ...us.map((u) => u.def)].join('\u0001'); const now = us.map((u) => content.text[u.key]).join('\u0001');
    const g = us.some((u) => u.item) ? null : seen.get(id);
    if (g && g.now === now) us.forEach((u, i) => g.parts[i].push(u));
    else { const e = { label: us.length > 1 ? us[0].blockLabel || named.label : named.label, now, parts: us.map((u) => [u]) }; out.push(e); if (!g) seen.set(id, e); }
  }
  return out;
}
const isSmall = (e) => e.parts.every((p) => isFragment(p[0]));

/** One entry as fields: a plain field, or the whole sentence with its parts side by side. */
function sentence(ws, e) {
  if (e.parts.length === 1) return ws.tfield(e.parts[0]);
  const id = uid('sen'); const n = e.parts.length;
  const whole = h('span.sta-parts__whole'); const read = () => e.parts.map((p) => ws.valueOf(p[0]).trim()).filter(Boolean).join(' ');
  const sync = () => { whole.textContent = read(); whole.lang = hasTelugu(whole.textContent) ? 'te' : ''; };
  sync(); ws.onRefresh(sync);
  return h('div.sta-parts', { role: 'group', 'aria-labelledby': id },
    h('p.sta-parts__head', { id }, h('b', e.label), whole),
    h('div.sta-parts__row', e.parts.map((p, i) => {
      const sign = isFragment(p[0]);
      const el = ws.tfield(p, { label: sign ? 'Sign' : `Part ${i + 1} of ${n}` });
      if (sign) { el.classList.add('is-sign'); return el; }
      el.style.flexGrow = String(Math.max(1, Math.min(12, p[0].def.length / 6))); el.style.flexBasis = `${Math.max(6.5, Math.min(22, p[0].def.length * 0.62 + 3)).toFixed(1)}rem`;
      return el;
    })));
}

export function renderSection(ws, section) {
  const schema = ws.schema; const content = ws.content;
  const units = schema.units.filter((u) => u.section === section.id);
  const all = sentences(units.filter((u) => u.kind === 'text'), content);
  const main = all.filter((e) => !isSmall(e));
  const small = all.filter(isSmall);
  const attrs = units.filter((u) => u.kind === 'attr');
  const labels = units.filter((u) => u.kind === 'label3d');
  const changedIn = (list) => list.filter((u) => ws.isChanged(u)).length;
  const areaForSection = AREAS.find((a) => a.event === section.id);
  const eventDate = areaForSection && ws.values[`events.${section.id}.date`];
  const eventDay = eventDate ? parseDay(eventDate.value) : null;

  const out = [
    band({ ident: section.id, eyebrow: 'All other words', title: section.title, text: `${plural(main.length + small.length, 'piece')} of text in this section, in the order they appear.`, art: h('span.sta-band__tile', h('i.sta-band__slab'), eventDay ? h('b.sta-band__num', String(eventDay.d)) : h('span.sta-band__glyph', icon(SECTION_ICONS[section.id] || 'text'))) }),
  ];
  const tools = h('div.sta-sectools');
  if (areaForSection) tools.append(h('button.sta-jump.sta-jump--inline', { type: 'button', onclick: () => ws.setArea(areaForSection.id, { user: true }) }, icon('left'), h('span', `Date, venue and dress for ${areaForSection.title}`)));
  const resetAll = h('button.sta-btn.sta-btn--quiet', { type: 'button', onclick: () => ws.resetSection(section) }, icon('reset'), h('span', 'Reset this section'));
  resetAll.hidden = !ws.sectionCount(section.id);
  ws.onRefresh(() => { resetAll.hidden = !ws.sectionCount(section.id); });
  tools.append(resetAll);
  out.push(tools);

  if (section.key) {
    const f = ws.hfield(section.key, { label: 'Show this section on the site' });
    out.push(card(null, { cls: 'sta-card--slim' }, f));
  }
  if (labels.length) {
    out.push(card('3D lettering', { icon: 'cube', text: 'Carved into the island. Capital letters, numbers, & and spaces only.' }, labels.map((u) => ws.lfield(u))));
  }
  if (main.length) out.push(card('Words', { icon: 'text' }, main.map((e) => sentence(ws, e))));
  else out.push(h('div.sta-empty', h('span.sta-empty__ic', icon('text')), h('p', h('b', 'No words in this section.'), ' There is nothing to edit here.')));

  const fold = (title, n, changed, build) => {
    const body = h('div.sta-fold__body');
    let built = false;
    const d = h('details.sta-fold', h('summary.sta-fold__sum', icon('right'), h('span', title), h('span.sta-chip.sta-chip--count', String(n)), changed ? h('span.sta-chip.sta-chip--changed', `${changed} changed`) : null), body);
    const open = () => { if (!built) { built = true; body.append(...build()); } };
    d.addEventListener('toggle', () => { if (d.open) open(); });
    d.addEventListener('toggle', () => { ws.foldState[section.id + '|' + title] = d.open; });
    if (changed || ws.foldState[section.id + '|' + title]) { d.open = true; open(); }
    d.reveal = () => { d.open = true; open(); };
    return d;
  };
  const lists = (schema.lists || []).filter((l) => (l.section || l.id) === section.id && l.items.length > 1);
  if (lists.length) {
    const isFaq = (l) => l.id === 'faq' || l.section === 'faq';
    out.push(fold(lists.length === 1 ? 'The list in this section: order, add, remove' : 'Lists in this section: order, add, remove', lists.length, 0, () => lists.map((l) => (isFaq(l)
      ? h('button.sta-jump', { type: 'button', onclick: () => ws.setArea('questions', { user: true }) }, h('span', 'Add, remove and reorder the questions'), icon('right'))
      : listCard(ws, l, lists.filter((x) => x.title === l.title).length > 1 ? `${l.title} (${lists.filter((x) => x.title === l.title).indexOf(l) + 1})` : l.title)))));
  }
  if (small.length) out.push(fold('Small symbols and single letters', small.length, changedIn(small.flatMap((e) => e.parts.flat())), () => small.map((e) => sentence(ws, e))));
  if (attrs.length) out.push(fold(ATTR_GROUP, attrs.length, changedIn(attrs), () => attrs.map((u) => ws.afield(u))));
  return out;
}

// ---------------------------------------------------------------- search
function mark(text, q) {
  const out = []; const low = text.toLowerCase(); const needle = q.toLowerCase(); let i = 0;
  for (;;) {
    const j = low.indexOf(needle, i);
    if (j < 0 || !needle) { out.push(text.slice(i)); break; }
    if (j > i) out.push(text.slice(i, j));
    out.push(h('mark', text.slice(j, j + needle.length)));
    i = j + needle.length;
  }
  return out;
}
function excerpt(text, q) {
  const j = text.toLowerCase().indexOf(q.toLowerCase());
  if (j > 60) return '…' + text.slice(j - 40);
  return text;
}

export function renderSearch(ws, query) {
  const q = query.trim(); const schema = ws.schema; const content = ws.content;
  const low = q.toLowerCase();
  const fieldHits = FIELD_LABELS.filter((f) => {
    const v = ws.values[f.id];
    return f.label.toLowerCase().includes(low) || (v && String(v.value).toLowerCase().includes(low));
  }).slice(0, 8);
  const bySection = new Map(); let total = 0;
  for (const s of schema.sections) {
    const hits = [];
    for (const g of groupUnits(schema.units.filter((u) => u.section === s.id && u.kind === 'text'), content)) {
      const u = g[0]; const val = ws.valueOf(u);
      if (val.toLowerCase().includes(low) || u.def.toLowerCase().includes(low)) hits.push({ u, g, val });
    }
    if (hits.length) { bySection.set(s, hits); total += hits.length; }
  }
  const head = h('header.sta-searchhead',
    h('h2.sta-searchhead__title', { tabindex: '-1' }, total + fieldHits.length ? `${plural(total + fieldHits.length, 'match', 'matches')} for “${q}”` : `Nothing matches “${q}”`),
    h('button.sta-btn.sta-btn--quiet', { type: 'button', onclick: () => ws.clearSearch() }, icon('close'), h('span', 'Clear search')));
  if (!total && !fieldHits.length) {
    return [head, h('div.sta-empty.sta-empty--big', h('span.sta-empty__ic', icon('search')), h('p', 'Try a shorter word, or check the spelling. Or go straight to a day:'),
      h('div.sta-days4', AREAS.filter((a) => a.event).map((a) => h('button.sta-btn.sta-btn--ghost', { type: 'button', onclick: () => ws.setArea(a.id, { user: true }) }, tile(a, ws), h('span', a.title)))))];
  }
  const out = [head];
  if (fieldHits.length) {
    out.push(h('section.sta-results', h('h3.sta-results__title', h('span.sta-tile', { style: identVars('settings'), 'aria-hidden': 'true' }, icon('sliders')), 'Details', h('span.sta-chip.sta-chip--count', String(fieldHits.length))),
      h('ul.sta-results__list', fieldHits.map((f) => {
        const a = AREAS.find((x) => x.id === f.area); const v = ws.values[f.id];
        return h('li', h('button.sta-result', { type: 'button', onclick: () => ws.setArea(f.area, { field: f.id }) },
          h('span.sta-result__label', mark(f.label, q)), h('span.sta-result__text', v && v.value !== '' && v.value !== true && v.value !== false ? mark(String(v.value), q) : h('i', 'Empty')), h('span.sta-result__go', a ? a.title : '', icon('right'))));
      }))));
  }
  let shown = 0; const LIMIT = 120;
  for (const [s, hits] of bySection) {
    if (shown >= LIMIT) break;
    const list = hits.slice(0, LIMIT - shown); shown += list.length;
    out.push(h('section.sta-results', h('h3.sta-results__title', tile({ id: s.id, ident: s.id, event: AREAS.some((a) => a.event === s.id) ? s.id : null }, ws), s.title, h('span.sta-chip.sta-chip--count', String(hits.length))),
      h('ul.sta-results__list', list.map(({ u, g, val }) => h('li', h('button.sta-result', { type: 'button', onclick: () => ws.setArea('text:' + s.id, { key: u.key }) },
        h('span.sta-result__label', u.label, g.length > 1 ? ` × ${g.length}` : '', ws.isChanged(u) ? h('span.sta-chip.sta-chip--changed', 'Changed') : null),
        h('span.sta-result__text', { lang: hasTelugu(val) ? 'te' : null }, mark(excerpt(val, q), q),
          val.toLowerCase().includes(low) ? null : h('small.sta-result__was', 'Original: ', mark(excerpt(u.def, q), q))),
        h('span.sta-result__go', 'Edit', icon('right'))))))));
  }
  if (total > shown) out.push(h('p.sta-note', icon('info'), h('span', `Showing the first ${shown} of ${total}. Type a longer word to narrow it down.`)));
  return out;
}
