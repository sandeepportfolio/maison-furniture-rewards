// Form fields: one component for every kind of value. Each shows its label, a changed marker, a per-field reset and
// the original as a hint. Text always travels as text.
import { h, uid, hasTelugu, longDay, clock } from './dom.js';
import { icon } from './icons.js';

/** "maps.app.goo.gl/abc" → "https://maps.app.goo.gl/abc": an address pasted without its beginning is still an address. */
export const fullLink = (v) => { const s = String(v ?? '').trim(); return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(:\d+)?([/?#]\S*)?$/i.test(s) ? 'https://' + s : s; };
export const isLink = (v) => /^(https?:\/\/[^/\s]|mailto:\S|tel:\S|#|\/(?!\/)|\.\.?\/)/i.test(v) && !/[\s\\]/.test(v);

function autosize(ta) {
  if (CSS.supports('field-sizing', 'content')) return;
  ta.style.height = 'auto';
  ta.style.height = Math.max(ta.scrollHeight + 2, 46) + 'px';
}

// field({ id, label, kind, value, def, note, places, repeat, tag, lang, placeholder, fresh, onInput(value), onReset(), onFocus() })
//   places  how many places on the site this value feeds, repeat  how often the same words stand in this section: both are
//           said in a line under the field while it is used or changed, not on every field at rest
//   fresh   the thing this field belongs to was added in the editor: there is no original to compare with or go back to
// kind: text | area | te | date | time | datetime | url | toggle | label3d
export function field(o) {
  const id = uid('f');
  const kind = o.kind || 'text';
  const telugu = kind === 'te' || o.lang === 'te' || hasTelugu(o.def) || hasTelugu(o.value);
  let def = o.def === undefined || o.def === null ? '' : o.def;
  let value = o.value === undefined || o.value === null ? def : o.value;
  let input; let error = '';
  const fire = (v) => { value = v; sync(); if (o.onInput) o.onInput(kind === 'url' ? fullLink(v) : v); };

  if (kind === 'toggle') {
    input = h('button.sta-switch', { type: 'button', id, role: 'switch', 'aria-checked': String(!!value), onclick: () => fire(!value) }, h('span.sta-switch__knob'));
  } else if (kind === 'area' || kind === 'te') {
    input = h('textarea.sta-input.sta-input--area', { id, rows: o.rows || 1, spellcheck: telugu ? 'false' : 'true', placeholder: o.placeholder || (def ? String(def) : '') });
    input.value = value;
    input.addEventListener('input', () => { autosize(input); fire(input.value.replace(/\n/g, ' ')); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !o.multiline) e.preventDefault(); });
  } else {
    const type = kind === 'date' ? 'date' : kind === 'time' ? 'time' : kind === 'datetime' ? 'datetime-local' : kind === 'url' ? 'url' : 'text';
    input = h('input.sta-input', { id, type, placeholder: o.placeholder || (def && type === 'text' ? String(def) : ''), autocomplete: 'off', autocapitalize: kind === 'label3d' ? 'characters' : null, inputmode: kind === 'url' ? 'url' : null, spellcheck: kind === 'url' || kind === 'label3d' ? 'false' : null, maxlength: o.maxLength || null });
    input.value = value;
    input.addEventListener('input', () => {
      if (kind === 'label3d') { const clean = input.value.toUpperCase().replace(/[^A-Z0-9& ]/g, ''); if (clean !== input.value) { const p = input.selectionStart; input.value = clean; try { input.setSelectionRange(p - 1, p - 1); } catch (e) { /* not a text field */ } } }
      fire(input.value);
    });
    if (kind === 'url') input.addEventListener('blur', () => { const v = fullLink(input.value); if (v !== input.value) { input.value = v; value = v; sync(); } });
  }
  if (telugu && input.classList.contains('sta-input')) { input.classList.add('sta-input--te'); input.lang = 'te'; }
  if (o.describe) input.setAttribute('aria-describedby', id + '-h');
  // the line about other places stays once it is shown: if it went away on blur, the button being pressed would move
  let used = false;
  input.addEventListener('focus', () => { el.classList.add('is-focus'); if (!used) { used = true; sync(); } if (o.onFocus) o.onFocus(); });
  input.addEventListener('blur', () => el.classList.remove('is-focus'));

  const changedChip = h('span.sta-chip.sta-chip--changed', 'Changed');
  const reset = h('button.sta-reset', { type: 'button', 'aria-label': `Reset “${o.label}” to the original`, title: 'Reset to the original', onclick: () => { set(def); input.focus({ preventScroll: true }); if (o.onReset) o.onReset(); else if (o.onInput) o.onInput(def); } }, icon('reset'), h('span', 'Reset'));
  const hint = h('p.sta-field__hint', { id: id + '-h' });
  const side = h('span.sta-field__side',
    o.tag ? h('span.sta-chip.sta-chip--tag', o.tag) : null,

    changedChip, reset);
  const lab = kind === 'toggle' ? h('label.sta-field__label', { for: id }, o.label) : h('label.sta-field__label', { for: id }, o.label);
  const reach = o.places > 1 ? `Updates ${o.places} places on the site.` : o.repeat > 1 ? `These words appear ${o.repeat} times here and change together.` : '';
  const el = h(`div.sta-field.sta-field--${kind}`, { 'data-field': o.id || '' },
    h('div.sta-field__head', lab, side),
    kind === 'toggle' ? h('div.sta-field__toggle', input, h('span.sta-field__state')) : h('div.sta-field__control', o.lead ? h('span.sta-field__lead', icon(o.lead)) : null, input, o.trail || null),
    hint);
  if (o.lead) el.classList.add('has-lead');

  function describe() {
    if (kind === 'date') return value ? longDay(value) : '';
    if (kind === 'time') return value ? clock(value) : (o.emptyNote || '');
    if (kind === 'url') { if (!value || value === def) return o.note || ''; const v = fullLink(value); return !isLink(v) ? 'Links start with https://' : v !== String(value).trim() ? `Saved as ${v}` : (o.note || ''); }
    if (kind === 'label3d') return o.note || 'Carved in 3D: capital letters, numbers, & and spaces only.';
    return o.note || '';
  }
  function sync() {
    const changed = o.fresh ? false : kind === 'toggle' ? !!value !== !!def : String(value) !== String(def);
    el.classList.toggle('is-changed', changed);
    changedChip.hidden = !changed; reset.hidden = !changed;
    if (kind === 'toggle') { input.setAttribute('aria-checked', String(!!value)); el.querySelector('.sta-field__state').textContent = value ? (o.on || 'Shown on the site') : (o.off || 'Hidden from the site'); }
    const note = error || describe();
    const bad = !!error || (kind === 'url' && note === 'Links start with https://');
    el.classList.toggle('is-invalid', bad);
    hint.textContent = '';
    if (note) hint.append(h('span.sta-field__note', note));
    if (reach && !bad && (changed || used)) hint.append(h('span.sta-field__reach', reach));
    if (changed && def !== '' && kind !== 'toggle' && !o.quietOriginal) hint.append(h('span.sta-field__orig', h('b', 'Original: '), h('span', { lang: hasTelugu(def) ? 'te' : null }, kind === 'date' ? longDay(def) : kind === 'time' ? clock(def) : String(def))));
    hint.hidden = !hint.firstChild;
  }
  function set(v, d) {
    if (d !== undefined) def = d === null ? '' : d;
    value = v === undefined || v === null ? def : v;
    if (kind !== 'toggle' && input.value !== String(value)) { input.value = value; if (input.tagName === 'TEXTAREA') autosize(input); }
    sync();
  }
  sync();
  if (input.tagName === 'TEXTAREA') requestAnimationFrame(() => autosize(input));
  return { el, input, set, get: () => value, invalid: () => !!error, focus: () => input.focus(), select(on) { el.classList.toggle('is-selected', !!on); }, setError(m) { error = m || ''; if (error) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid'); sync(); } };
}

// A titled group of fields.
export function card(title, opts, ...kids) {
  if (opts instanceof Node || Array.isArray(opts) || typeof opts !== 'object' || opts === null) { kids.unshift(opts); opts = {}; }
  return h(`section.sta-card${opts.cls ? '.' + opts.cls : ''}`,
    title ? h('header.sta-card__head', opts.icon ? h('span.sta-card__ic', icon(opts.icon)) : null, h('h3.sta-card__title', title), opts.aside || null) : null,
    opts.text ? h('p.sta-card__text', opts.text) : null,
    h('div.sta-card__body', kids));
}

export const row = (...kids) => h('div.sta-row', kids);
