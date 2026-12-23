// The structured areas: the things a family actually changes, as forms. Each field is bound to the model by id.
//
// Field ids used here (the model must answer for each):
//   couple.groom.name|family|te|roman        couple.bride.name|family|te|roman
//   place.city|region|country
//   events.<sangeet|haldi|wedding|reception>.name|visible|date|start|end|venue|address|map|dress|colours|mood|line
//   rituals.<0-3>.te|name|tag|text
//   settings.countdown|title|description|share
import { h, parseDay, longDay, plural, uid } from './dom.js';
import { icon } from './icons.js';
import { field, card, row } from './fields.js';

// Identity colours: [band from, band to, text on band, tile, mark on tile]
const IDENT = {
  hero: ['#20124f', '#7b35b9', '#fff6e6', '#6c3bd6', '#fff6e6'],
  invitation: ['#ffe2bd', '#ffc2d4', '#1b1140', '#ff5fa2', '#1b1140'],
  sangeet: ['#27105c', '#c0288a', '#fff6e6', '#c0288a', '#fff6e6'],
  haldi: ['#ffd95e', '#ffa82b', '#2b0a33', '#ffc531', '#1b1140'],
  wedding: ['#9c0f2c', '#e5402c', '#fff6e6', '#d1203f', '#fff6e6'],
  reception: ['#0a3436', '#12948a', '#fff6e6', '#12b5a6', '#1b1140'],
  glance: ['#1b1140', '#3a1c7a', '#fff6e6', '#1b1140', '#ffc531'],
  travel: ['#c9efd6', '#8fdcae', '#1b1140', '#2fa866', '#1b1140'],
  faq: ['#ffe3ec', '#ffc2d4', '#1b1140', '#ffc2d4', '#1b1140'],
  finale: ['#0b082c', '#3d1e80', '#fff6e6', '#3d1e80', '#ffe27a'],
  chrome: ['#ece3ff', '#cdbbff', '#1b1140', '#b79cff', '#1b1140'],
  couple: ['#3a1c7a', '#e0356a', '#fff6e6', '#ff5fa2', '#1b1140'],
  dates: ['#ffe27a', '#ffc531', '#1b1140', '#ffc531', '#1b1140'],
  rituals: ['#7d0b24', '#d1203f', '#fff6e6', '#ff9f1c', '#1b1140'],
  settings: ['#ece3ff', '#b79cff', '#1b1140', '#b79cff', '#1b1140'],
  publish: ['#1b1140', '#0b7a86', '#fff6e6', '#ff5fa2', '#1b1140'],
};
const ALIAS = { nav: 'chrome', rail: 'chrome', menu: 'chrome', page: 'chrome', questions: 'faq' };
export function identVars(id) {
  const c = IDENT[id] || IDENT[ALIAS[id]] || IDENT.chrome;
  return { '--id-a': c[0], '--id-b': c[1], '--id-fg': c[2], '--id-tile': c[3], '--id-mark': c[4] };
}
export const SECTION_ICONS = { hero: 'sparkle', invitation: 'pencil', glance: 'calendar', travel: 'map', faq: 'question', finale: 'lamp', nav: 'menu', rail: 'pin', menu: 'menu', page: 'text' };

export const EVENTS = [
  { id: 'sangeet', title: 'Sangeet' }, { id: 'haldi', title: 'Haldi' }, { id: 'wedding', title: 'The wedding' }, { id: 'reception', title: 'Reception' },
];
export const AREAS = [
  { id: 'couple', title: 'The couple', icon: 'rings', ident: 'couple', blurb: 'Their names, in English and in Telugu.', fields: ['couple.'] },
  { id: 'dates', title: 'Dates and city', icon: 'calendar', ident: 'dates', blurb: 'The four days, and where it all happens.', fields: ['place.'] },
  ...EVENTS.map((e) => ({ id: 'event:' + e.id, title: e.title, event: e.id, ident: e.id, blurb: 'Date, time, venue, what to wear.', fields: [`events.${e.id}.`] })),
  { id: 'rituals', title: 'Wedding rituals', icon: 'lamp', ident: 'rituals', blurb: 'The four moments guests are told to watch for.', fields: ['rituals.'] },
  { id: 'questions', title: 'Questions', icon: 'question', ident: 'faq', blurb: 'Add, remove and reorder the answers guests look for.' },
  { id: 'settings', title: 'Settings', icon: 'sliders', ident: 'settings', blurb: 'Countdown, page title and the share message.', fields: ['settings.'] },
];

// A small tile for the navigation and the bands: an icon, or the day number of an event.
export function tile(a, ws, big) {
  const num = a.event && ws && ws.values[`events.${a.event}.date`] ? parseDay(ws.values[`events.${a.event}.date`].value) : null;
  return h(`span.sta-tile${big ? '.sta-tile--big' : ''}`, { style: identVars(a.ident || a.id), 'aria-hidden': 'true' },
    a.event ? h('b.sta-tile__num', num ? String(num.d) : '·') : icon(a.icon || SECTION_ICONS[a.id] || 'text'));
}

export function band({ ident, eyebrow, title, text, art, lang }) {
  return h('header.sta-band', { style: identVars(ident) },
    h('div.sta-band__copy', eyebrow ? h('p.sta-band__eyebrow', eyebrow) : null, h('h2.sta-band__title', { tabindex: '-1', lang: lang || null }, title), text ? h('p.sta-band__text', text) : null),
    art ? h('div.sta-band__art', { 'aria-hidden': 'true' }, art) : null);
}
const bandIcon = (name) => h('span.sta-band__tile', h('i.sta-band__slab'), h('span.sta-band__glyph', icon(name)));
const dayArt = (n) => h('span.sta-band__tile', h('i.sta-band__slab'), h('b.sta-band__num', n));

function linkToTexts(ws, sectionId, label) {
  return h('button.sta-jump', { type: 'button', onclick: () => ws.setArea('text:' + sectionId) }, h('span', label), icon('right'));
}

// ---------------------------------------------------------------- the couple
function couple(ws) {
  const m = ws.mfield;
  const person = (who, title) => card(title, { icon: 'user' },
    row(m(`couple.${who}.name`, { label: 'First name' }), m(`couple.${who}.family`, { label: 'Family name' })),
    m(`couple.${who}.te`, { label: 'Name in Telugu, with the honorific', kind: 'te' }),
    m(`couple.${who}.roman`, { label: 'The Telugu name in English letters' }));
  return [
    band({ ident: 'couple', eyebrow: 'Structured', title: 'The couple', text: 'Change a name once and it changes everywhere it appears: the opening, the invitation, the closing and the calendar entries.', art: h('span.sta-band__mono', h('span', 'S'), h('span.sta-band__amp', '&'), h('span', 'T')) }),
    person('groom', 'The groom'), person('bride', 'The bride'),
    h('p.sta-note', icon('info'), h('span', 'Telugu is shown exactly as you type it. It is never spaced out or capitalised.')),
  ];
}

// ---------------------------------------------------------------- dates and city
function dates(ws) {
  const m = ws.mfield;
  const days = EVENTS.map((e) => h('div.sta-dayrow', { style: identVars(e.id) },
    tile({ event: e.id, ident: e.id }, ws),
    m(`events.${e.id}.date`, { label: e.title, kind: 'date' }),
    h('button.sta-iconbtn.sta-dayrow__go', { type: 'button', 'aria-label': `Open ${e.title}`, title: `Open ${e.title}`, onclick: () => ws.setArea('event:' + e.id) }, icon('right'))));
  return [
    band({ ident: 'dates', eyebrow: 'Structured', title: 'Dates and city', text: 'A date changes in every place it is shown: pills, the giant numerals, the menu, the calendar links and the 3D lettering.', art: bandIcon('calendar') }),
    card('The four days', { icon: 'calendar' }, h('div.sta-days', days)),
    card('The place', { icon: 'pin' },
      row(m('place.city', { label: 'City' }), m('place.region', { label: 'State or region' })),
      m('place.country', { label: 'Country' })),
  ];
}

// ---------------------------------------------------------------- one event
function eventArea(ws, a) {
  const m = ws.mfield; const F = (x) => `events.${a.event}.${x}`;
  const pill = h('p.sta-band__eyebrow');
  const num = h('b.sta-band__num');
  const sync = () => {
    const v = ws.values[F('date')]; const p = v && parseDay(v.value);
    pill.textContent = p ? longDay(v.value) : 'No date yet'; num.textContent = p ? String(p.d) : '·';
  };
  sync(); ws.onRefresh(sync);
  const head = h('header.sta-band', { style: identVars(a.ident) },
    h('div.sta-band__copy', pill, h('h2.sta-band__title', { tabindex: '-1' }, a.title), h('p.sta-band__text', 'Everything guests need for this day. Empty fields simply do not appear on the site.')),
    h('div.sta-band__art', { 'aria-hidden': 'true' }, h('span.sta-band__tile', h('i.sta-band__slab'), num)));
  return [
    head,
    card('On the site', { icon: 'eye' },
      m(F('visible'), { label: 'Show this event', kind: 'toggle' }),
      m(F('name'), { label: 'Name of the event' })),
    card('When', { icon: 'clock', text: 'Leave the times empty until they are fixed. Until then the page says they will arrive with the invitation.' },
      m(F('date'), { label: 'Date', kind: 'date', lead: 'calendar' }),
      row(m(F('start'), { label: 'Starts', kind: 'time', emptyNote: 'Not announced yet' }), m(F('end'), { label: 'Ends', kind: 'time', emptyNote: 'Not announced yet' }))),
    card('Where', { icon: 'pin' },
      m(F('venue'), { label: 'Venue', placeholder: 'Name of the hall or hotel' }),
      m(F('address'), { label: 'Address', kind: 'area', placeholder: 'Street, area, city' }),
      m(F('map'), { label: 'Map link', kind: 'url', lead: 'link', placeholder: 'https://maps.app.goo.gl/…', note: 'Paste the Share link from Google Maps.' })),
    card('What to wear', { icon: 'shirt' },
      m(F('dress'), { label: 'Dress suggestion', kind: 'area' }),
      m(F('colours'), { label: 'Colour names', note: 'Four names, separated by commas. They label the swatches on the At a glance card.' })),
    card('Words', { icon: 'text' },
      m(F('mood'), { label: 'The line under the title', kind: 'area' }),
      m(F('line'), { label: 'The line on the At a glance card', kind: 'area' })),
    linkToTexts(ws, a.event, `Every text in the ${a.title} section`),
  ];
}

// ---------------------------------------------------------------- rituals
function rituals(ws) {
  const m = ws.mfield;
  return [
    band({ ident: 'rituals', eyebrow: 'Structured', title: 'Wedding rituals', text: 'The four moments the wedding section steps through, each with its Telugu name.', art: bandIcon('lamp') }),
    ...[0, 1, 2, 3].map((i) => card(`${i + 1} of 4`, { cls: 'sta-card--ritual' },
      m(`rituals.${i}.te`, { label: 'Name in Telugu', kind: 'te' }),
      row(m(`rituals.${i}.name`, { label: 'In English letters' }), m(`rituals.${i}.tag`, { label: 'Short tag' })),
      m(`rituals.${i}.text`, { label: 'What happens', kind: 'area' }))),
    linkToTexts(ws, 'wedding', 'Every text in the wedding section'),
  ];
}

// ---------------------------------------------------------------- settings
function settings(ws) {
  const m = ws.mfield;
  const pvTitle = h('b'); const pvText = h('span'); const pvHost = h('i');
  const sync = () => {
    pvTitle.textContent = (ws.values['settings.title'] || {}).value || ''; pvText.textContent = (ws.values['settings.description'] || {}).value || '';
    try { pvHost.textContent = new URL(ws.siteUrl, location.href).host; } catch (e) { pvHost.textContent = ''; }
  };
  sync(); ws.onRefresh(sync);
  const problems = ws.modelProblems();
  return [
    band({ ident: 'settings', eyebrow: 'Structured', title: 'Settings', text: 'The quiet details: what the countdown counts to, and how the link looks when it is shared.', art: bandIcon('sliders') }),
    card('Countdown', { icon: 'clock' }, m('settings.countdown', { label: 'Count down to', kind: 'datetime', note: 'India time. The countdown on the invitation ends at this moment.' })),
    card('When the link is shared', { icon: 'globe' },
      m('settings.title', { label: 'Page title' }),
      m('settings.description', { label: 'Description', kind: 'area' }),
      h('div.sta-linkcard', { 'aria-label': 'The page title and description' }, h('span.sta-linkcard__img', { 'aria-hidden': 'true' }, h('span', 'S'), h('span', '&'), h('span', 'T')), h('span.sta-linkcard__copy', pvTitle, pvText, pvHost)),
      h('p.sta-note', icon('info'), h('span', 'A change here shows in the browser tab straight away. WhatsApp and other chat apps read the wording written into the site’s own files, so the preview they show for a link does not change from here.'))),
    card('Share button', { icon: 'send' }, m('settings.share', { label: 'Message the WhatsApp button starts with', kind: 'area' })),
    card('Health check', { icon: 'shield' },
      problems.length
        ? h('ul.sta-problems', problems.map((p) => h('li', icon('alert'), h('span', h('b', p.field), ' ', p.message))))
        : h('p.sta-okline', icon('check'), h('span', `All ${Object.keys(ws.values).length} structured fields are connected to the page.`))),
  ];
}

// ---------------------------------------------------------------- lists (the questions, and every other list on the page)
const isNumber = (u) => /^\d{1,2}$/.test(u.def);
const partOf = (u) => (isNumber(u) ? 'n' : (u.label === 'Question' || /summary|qa__t|question/i.test(u.context.tag + ' ' + u.context.cls)) ? 'q' : 'a');

// Reorder, remove and add for one list of the page. `what` names an item ("question", "item").
export function listOps(ws, list, what = 'item') {
  const state = () => {
    const s = ws.content.lists[list.id] || {};
    return { order: s.order && s.order.length ? [...s.order] : list.items.map((i) => i.id), removed: [...(s.removed || [])], added: [...(s.added || [])] };
  };
  const visible = list.items.filter((it) => !it.removed && !state().removed.includes(it.id));
  const live = h('p.sta-sr', { role: 'status', 'aria-live': 'polite' });
  const sel = (id, act) => `[data-list="${CSS.escape(list.id)}"] [data-item="${CSS.escape(id)}"] [data-act="${act}"]`;
  const after = (id, act) => requestAnimationFrame(() => { const b = ws.editorEl.querySelector(sel(id, act)); if (b) b.focus(); });
  const cap = what.charAt(0).toUpperCase() + what.slice(1);

  function move(id, delta, focusAct) {
    const ids = visible.map((i) => i.id); const from = ids.indexOf(id); const to = Math.max(0, Math.min(ids.length - 1, from + delta));
    if (from === to) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    const s = state(); s.order = [...ids, ...s.order.filter((x) => !ids.includes(x))];
    ws.editList(list.id, s, { then: () => after(id, focusAct || (delta < 0 ? (to === 0 ? 'down' : 'up') : (to === ids.length - 1 ? 'up' : 'down'))) });
    live.textContent = `Moved to position ${to + 1} of ${ids.length}.`;
  }
  function remove(id) {
    const s = state();
    const wasAdded = s.added.some((a) => a.id === id);
    if (wasAdded) s.added = s.added.filter((a) => a.id !== id); else s.removed.push(id);
    s.order = s.order.filter((x) => x !== id);
    ws.editList(list.id, s, { dropPrefix: wasAdded ? `${list.id}/${id}/` : null });
    ws.toast.show(`${cap} removed.`, { action: { label: 'Undo', run: () => ws.undo() } });
  }
  function addOne(fill) {
    const s = state(); const id = 'n' + Date.now().toString(36).slice(-5) + Math.floor(Math.random() * 36).toString(36);
    const last = visible[visible.length - 1] || list.items[0];
    s.added.push({ id, cloneOf: last ? last.id : undefined }); s.order.push(id);
    ws.editList(list.id, s, {
      item: id, fill,
      then: () => requestAnimationFrame(() => { const i = ws.editorEl.querySelector(`[data-list="${CSS.escape(list.id)}"] [data-item="${CSS.escape(id)}"] :is(textarea, input)`) || ws.editorEl.querySelector(sel(id, 'up')); if (i) { i.focus(); if (i.select) i.select(); i.scrollIntoView({ block: 'center' }); } }),
    });
  }
  // drag with the handle (pointer); the arrows do the same from the keyboard
  function startDrag(e, id, cardEl) {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    const cards = Array.from(cardEl.parentElement.children); const startY = e.clientY; const from = cards.indexOf(cardEl);
    const gap = cards.length > 1 ? cards[1].getBoundingClientRect().top - cards[0].getBoundingClientRect().bottom : 0;
    const mids = cards.map((c) => { const r = c.getBoundingClientRect(); return r.top + r.height / 2; });
    cardEl.classList.add('is-drag'); let to = from;
    const onMove = (ev) => {
      const dy = ev.clientY - startY; cardEl.style.transform = `translateY(${dy}px)`;
      const y = mids[from] + dy; to = from;
      for (let i = 0; i < mids.length; i++) { if (i < from && y < mids[i]) { to = i; break; } if (i > from && y > mids[i]) to = i; }
      cards.forEach((c, i) => { if (c !== cardEl) c.style.transform = (from < to && i > from && i <= to) ? `translateY(${-cardEl.offsetHeight - gap}px)` : (from > to && i >= to && i < from) ? `translateY(${cardEl.offsetHeight + gap}px)` : ''; });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp);
      cards.forEach((c) => { c.style.transform = ''; }); cardEl.classList.remove('is-drag');
      if (to !== from) move(id, to - from, 'grip');
    };
    window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp); window.addEventListener('pointercancel', onUp);
  }
  function grip(it, index, cardEl) {
    const g = h('button.sta-q__grip', { type: 'button', 'aria-label': `Reorder ${what} ${index + 1}. Use the up and down arrow keys, or drag.`, 'data-act': 'grip' }, icon('grip'));
    g.addEventListener('pointerdown', (e) => startDrag(e, it.id, cardEl()));
    g.addEventListener('keydown', (e) => { if (e.key === 'ArrowUp') { e.preventDefault(); move(it.id, -1, 'grip'); } else if (e.key === 'ArrowDown') { e.preventDefault(); move(it.id, 1, 'grip'); } });
    return g;
  }
  function tools(it, index) {
    return h('div.sta-q__tools',
      h('button.sta-iconbtn', { type: 'button', 'data-act': 'up', disabled: index === 0, 'aria-label': `Move ${what} ${index + 1} up`, title: 'Move up', onclick: () => move(it.id, -1) }, icon('arrowUp')),
      h('button.sta-iconbtn', { type: 'button', 'data-act': 'down', disabled: index === visible.length - 1, 'aria-label': `Move ${what} ${index + 1} down`, title: 'Move down', onclick: () => move(it.id, 1) }, icon('arrowDown')),
      h('button.sta-iconbtn.sta-iconbtn--danger', { type: 'button', 'data-act': 'remove', 'aria-label': `Remove ${what} ${index + 1}`, title: 'Remove', onclick: () => remove(it.id) }, icon('trash')));
  }
  return { visible, live, move, remove, addOne, grip, tools };
}

function questions(ws) {
  const lists = ws.schema.lists || [];
  const list = lists.find((l) => l.id === 'faq' || l.section === 'faq') || lists.find((l) => /faq|question/i.test(l.id + ' ' + l.title));
  const head = band({ ident: 'faq', eyebrow: 'Structured', title: 'Questions', text: 'Add, remove and reorder. Use the arrows, or drag the handle.', art: bandIcon('question') });
  if (!list) return [head, h('div.sta-empty', h('span.sta-empty__ic', icon('question')), h('p', h('b', 'No list of questions was found on the page.'), ' You can still edit its words under Every text on the page.'))];
  const ops = listOps(ws, list, 'question');

  const items = ops.visible.map((it, index) => {
    const units = ws.itemUnits(list.id, it.id).filter((u) => u.kind === 'text' && !(u.context && u.context.sr));
    const q = units.find((u) => partOf(u) === 'q'); const answers = units.filter((u) => partOf(u) === 'a' && u !== q);
    const cardEl = h('li.sta-q', { 'data-item': it.id },
      h('div.sta-q__rail', ops.grip(it, index, () => cardEl), h('b.sta-q__n', String(index + 1).padStart(2, '0'))),
      h('div.sta-q__body',
        q ? ws.tfield([q], { label: 'Question', kind: 'area' }) : h('p.sta-q__title', it.title),
        answers.map((u, i) => ws.tfield([u], { label: answers.length > 1 ? `Answer, part ${i + 1}` : 'Answer', kind: 'area' })),
        !units.length ? h('p.sta-field__hint', 'Open “Every text on the page”, Questions, to edit the words of this one.') : null),
      ops.tools(it, index));
    return cardEl;
  });
  const fill = (units) => units.filter((u) => u.kind === 'text' && !isNumber(u)).map((u) => ({ op: 'text', key: u.key, def: u.def, value: partOf(u) === 'q' ? 'New question' : 'Write the answer here.' })).filter((p) => p.value !== p.def);

  return [
    head, ops.live,
    items.length ? h('ol.sta-qs', { 'data-list': list.id }, items) : h('div.sta-empty', h('span.sta-empty__ic', icon('question')), h('p', h('b', 'No questions yet.'), ' Add the first one guests are likely to ask.')),
    h('button.sta-btn.sta-btn--add', { type: 'button', onclick: () => ops.addOne(fill) }, icon('plus'), h('span', 'Add a question')),
    h('p.sta-note', icon('info'), h('span', `${plural(items.length, 'question')} on the page. The numbers update by themselves.`)),
    linkToTexts(ws, list.section || 'faq', 'Every text in the Questions section'),
  ];
}

// Any other list of the page, compact: order, remove, add a copy. Its words are edited in the fields of the section.
export function listCard(ws, list, title) {
  const ops = listOps(ws, list, 'item');
  const rows = ops.visible.map((it, index) => {
    const row = h('li.sta-li', { 'data-item': it.id }, ops.grip(it, index, () => row), h('span.sta-li__n', String(index + 1)), h('span.sta-li__t', { lang: /[\u0C00-\u0C7F]/.test(it.title) ? 'te' : null }, it.title || 'Item'), ops.tools(it, index));
    return row;
  });
  return h('div.sta-lists__one', ops.live,
    h('p.sta-lists__title', title || list.title, h('span.sta-chip.sta-chip--count', String(rows.length))),
    rows.length ? h('ol.sta-lis', { 'data-list': list.id }, rows) : h('p.sta-field__hint', 'Everything in this list has been removed.'),
    h('button.sta-btn.sta-btn--quiet', { type: 'button', onclick: () => ops.addOne(null) }, icon('plus'), h('span', 'Add a copy of the last one')));
}

const RENDER = { couple, dates, rituals, settings, questions };
export function renderArea(ws, a) {
  if (a.event) return eventArea(ws, a);
  return RENDER[a.id](ws, a);
}

// Structured fields that match a search, as { area, id, label }.
export const FIELD_LABELS = (() => {
  const out = [];
  const add = (area, id, label) => out.push({ area, id, label });
  for (const [who, name] of [['groom', 'Groom'], ['bride', 'Bride']]) { add('couple', `couple.${who}.name`, `${name}: first name`); add('couple', `couple.${who}.family`, `${name}: family name`); add('couple', `couple.${who}.te`, `${name}: name in Telugu`); add('couple', `couple.${who}.roman`, `${name}: Telugu name in English letters`); }
  add('dates', 'place.city', 'City'); add('dates', 'place.region', 'State or region'); add('dates', 'place.country', 'Country');
  for (const e of EVENTS) for (const [f, label] of [['name', 'Name'], ['date', 'Date'], ['start', 'Start time'], ['end', 'End time'], ['venue', 'Venue'], ['address', 'Address'], ['map', 'Map link'], ['dress', 'Dress suggestion'], ['colours', 'Colour names'], ['mood', 'Line under the title'], ['line', 'At a glance line']]) add('event:' + e.id, `events.${e.id}.${f}`, `${e.title}: ${label}`);
  for (let i = 0; i < 4; i++) for (const [f, label] of [['te', 'Telugu name'], ['name', 'Name in English letters'], ['tag', 'Short tag'], ['text', 'What happens']]) add('rituals', `rituals.${i}.${f}`, `Ritual ${i + 1}: ${label}`);
  add('settings', 'settings.countdown', 'Countdown target'); add('settings', 'settings.title', 'Page title'); add('settings', 'settings.description', 'Page description'); add('settings', 'settings.share', 'Share message');
  return out;
})();
export function fieldMeta(id) {
  const known = FIELD_LABELS.find((f) => f.id === id);
  const kind = /\.date$/.test(id) ? 'date' : /\.(start|end)$/.test(id) ? 'time' : /\.visible$/.test(id) ? 'toggle' : /\.map$/.test(id) ? 'url' : id === 'settings.countdown' ? 'datetime' : /\.te$/.test(id) ? 'te' : 'area';
  const area = AREAS.find((a) => a.fields && a.fields.some((p) => id.startsWith(p)));
  return { label: known ? known.label : id, kind, area: area ? area.id : null };
}
export { uid };
