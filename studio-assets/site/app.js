// Regent Studio Assets: the sentence, the wall and the editor.
// One sentence runs everything. Its words are the controls, in the
// opening and in the editor, and every change shows first and is saved afterwards.
(() => {
'use strict';
const P = self.RSAPrompt;
const BOOT = JSON.parse(document.getElementById('boot').textContent);
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const small = matchMedia('(max-width: 699px)');
/** A piece pressing its own button to show what it does. The tile around it must not take that for a visitor: Safari even calls the click
    that a label passes on to its field a trusted one. */
let showing = false;
const showPress = el => { showing = true; try { el.click(); } finally { showing = false; } };
const wide = matchMedia('(min-width: 1000px)'); // the desktop frame: a side bar, a search on top and a panel in the editor
const HEX = /^#[0-9a-f]{6}$/i;
document.documentElement.classList.add('js');

const ICON = {
  close: '<path d="M5 5l10 10M15 5L5 15"/>', prev: '<path d="M12.2 4.5L6.7 10l5.5 5.5"/>', next: '<path d="M7.8 4.5l5.5 5.5-5.5 5.5"/>',
  pause: '<path d="M7 4.5v11M13 4.5v11"/>', play: '<path class="fillable" d="M6.5 4.2v11.6L15.6 10z"/>',
  save: '<path class="fillable" d="M5.5 3.5h9v13L10 13l-4.5 3.5z"/>', link: '<path d="M8.4 11.6a3 3 0 0 0 4.3 0l2.4-2.4a3 3 0 0 0-4.3-4.3l-.9.9M11.6 8.4a3 3 0 0 0-4.3 0l-2.4 2.4a3 3 0 0 0 4.3 4.3l.9-.9"/>',
  send: '<path d="M16.5 3.5L3.6 8.2l5.3 2.9 2.9 5.3z"/><path d="M16.5 3.5L8.9 11.1"/>', out: '<path d="M6.5 13.5l7-7M7.6 6.5h5.9v5.9"/>'
};
const icon = name => `<svg viewBox="0 0 20 20" aria-hidden="true">${ICON[name]}</svg>`;

// ── State ──────────────────────────────────────────────────────────────────
const KEY = 'regent-studio-assets';
const blank = () => ({ edits: {}, grounds: {}, saved: [], tint: null, pace: null, pick: null, paused: null, format: 'prompt' });
function load() {
  const out = blank();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (raw && typeof raw === 'object') {
      if (raw.edits && typeof raw.edits === 'object') out.edits = raw.edits;
      if (raw.grounds && typeof raw.grounds === 'object') for (const [id, g] of Object.entries(raw.grounds)) if (HEX.test(g)) out.grounds[id] = g;
      if (Array.isArray(raw.saved)) out.saved = raw.saved.filter(id => typeof id === 'string');
      if (HEX.test(raw.tint)) out.tint = raw.tint;
      if (Number.isFinite(raw.pace) && raw.pace >= .25 && raw.pace <= 2.5) out.pace = raw.pace;
      if (typeof raw.pick === 'string') out.pick = raw.pick;
      if (typeof raw.paused === 'boolean') out.paused = raw.paused;
      if (['prompt', 'html', 'react'].includes(raw.format)) out.format = raw.format;
    }
  } catch { /* private window or damaged entry: start clean */ }
  return out;
}
let state = load();
let saveTimer = 0, warned = false;
function persist() {
  clearTimeout(saveTimer); saveTimer = 0;
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch { if (!warned) { warned = true; toast('Your browser is not saving changes. They will last until you close this tab.'); } }
}
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(persist, 180); };
addEventListener('pagehide', () => { if (saveTimer) persist(); });
addEventListener('storage', e => { if (e.key === KEY) { state = load(); applyAll(); renderDock(); syncSays(); if (bench.piece) renderPanel(); } });
addEventListener('pageshow', e => { if (e.persisted) { state = load(); applyAll(); renderDock(); syncSays(); } });

// ── Library data ───────────────────────────────────────────────────────────
const byId = new Map();
for (const piece of [BOOT.hero, BOOT.piece]) if (piece) byId.set(piece.id, piece);
const order = $$('.tile').map(t => t.dataset.id);
const tiles = new Map($$('.tile').map(t => [t.dataset.id, t]));
let styles = {}, ready = fetchCatalog();
async function fetchCatalog(tries = 0) {
  try {
    const res = await fetch(BOOT.catalog, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(res.status);
    const all = await res.json(); styles = all.styles || {};
    for (const piece of all.pieces) byId.set(piece.id, piece);
    return true;
  } catch (error) {
    if (tries < 2) { await new Promise(r => setTimeout(r, 500 * 3 ** tries)); return fetchCatalog(tries + 1); }
    throw error;
  }
}
function whenReady(then) {
  ready.then(then, () => toast('The library did not finish loading.', 'Try again', () => { ready = fetchCatalog(); whenReady(() => { near.forEach(mountTile); then(); }); }));
}

// ── Color and speed for the whole wall ─────────────────────────────────────
/** A second color that sits beside the visitor's: a short step round the wheel, and lighter. Only a pale color gets a deeper one, because a dark orange is brown. */
const partner = hex => { const [L, C, h] = P.toLch(hex); return P.toHex(L > .78 ? [L - .24, Math.max(C, .16), h - .85] : L > .6 ? [Math.min(.92, L + .2), Math.min(C, .11), h + .7] : [L + .28, Math.min(C, .16), h + .7]); };
function shared(piece, tint = state.tint) {
  const out = {}, speed = piece.controls.find(P.isSpeed);
  if (tint) {
    const main = P.mainOf(piece), accent = P.accentOf(piece), base = P.baseOf(piece), far = hex => P.gap(tint, hex) >= .2;
    if (main) out[main.var] = tint;
    if (accent && accent !== main) out[accent.var] = partner(tint);
    // Their color on a card of that same color would hide what is chosen, so the card takes the color that was there.
    if (base && !far(base.value)) out[base.var] = [...(piece.melt ? ['#f3f2ee', '#151518'] : []), main.value, accent && accent.value, '#17171c', '#ffffff'].find(hex => hex && far(hex));
  }
  if (state.pace && speed) out[speed.var] = state.pace;
  return P.clean(piece, out);
}
const valuesOf = piece => ({ ...shared(piece), ...P.clean(piece, state.edits[piece.id]) });
function groundOf(piece) {
  if (piece.melt) return P.valueOf(P.baseOf(piece), valuesOf(piece)).toLowerCase(); // a soft piece is one surface with the page behind it
  if (state.grounds[piece.id]) return state.grounds[piece.id];
  if (P.baseOf(piece)) return piece.ground.toLowerCase(); // a kit piece is a card, so its color never touches the ground
  // A brand color the same as the ground would hide the piece, so move the ground. Light stays
  // light and dark stays dark, because the words in a piece were chosen for one or the other.
  if (state.tint && !piece.fill && P.gap(state.tint, piece.ground) < .2) {
    const spare = P.toLch(piece.ground)[0] > .6 ? ['#e9e5dc', '#a9d3f7', '#ffdb72'] : ['#1c2148', '#0d3d2c', '#17171c'];
    return spare.find(g => P.gap(state.tint, g) >= .2) || spare[2];
  }
  return piece.ground.toLowerCase();
}
/** Any color a browser can name, as a hex. */
const toHex = (() => { let c; return color => { if (HEX.test(color)) return color.toLowerCase(); c ||= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true }); c.clearRect(0, 0, 1, 1); c.fillStyle = color; c.fillRect(0, 0, 1, 1); return '#' + [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)].map(v => v.toString(16).padStart(2, '0')).join(''); }; })();
/** The page's own color shows behind the Dynamic Island until Safari has looked at the edges, and wherever somebody pulls past an end. So it follows what is at the top, and at the very end it is white like the footer. */
let atEnd = false;
function wearEdge() {
  const lid = $('#barLid'), color = atEnd ? '#ffffff' : lid && lid.classList.contains('on') ? lid.style.getPropertyValue('--bg') : open.el.ground;
  if (color) document.documentElement.style.setProperty('--edge', color);
}
function tone(el, ground) {
  if (el.ground === ground) return; el.ground = ground;
  const { ink, soft, pill } = P.inkOf(ground);
  el.style.setProperty('--g', ground); el.style.setProperty('--i', ink); el.style.setProperty('--s', soft); el.style.setProperty('--p', pill);
}

// ── Live previews ──────────────────────────────────────────────────────────
// Each one lives in a shadow root, so 100+ sets of styles never meet. A preview
// starts just before it scrolls into view and stops when it leaves.
const paused = () => state.paused === true;
const quiet = () => paused() || (calm.matches && state.paused !== false);

class Preview {
  constructor(piece, host, editable, values) {
    this.piece = piece; this.host = host; this.editable = editable; this.values = values || (() => valuesOf(piece)); this.on = true;
    this.tasks = new Map(); this.seq = 0; this.frames = 0;
    const old = host.querySelector(':scope > template'); if (old) old.remove();
    // A piece that presses its own button must not press the page, and its links lead nowhere.
    host.addEventListener('click', e => { if (e.composedPath().some(n => n.tagName === 'A' && host.shadowRoot.contains(n))) e.preventDefault(); if (!e.isTrusted) e.stopPropagation(); });
    this.root = host.shadowRoot || host.attachShadow({ mode: 'open' });
    if (!this.root.firstChild) this.root.innerHTML = `<style>${BOOT.shadow}</style><style>${piece.css}</style>${piece.html}`;
    this.el = this.root.querySelector('.' + piece.id);
    if (piece.melt) host.addEventListener('ground', e => { e.stopPropagation(); this.melt(e.detail); });
    if (!editable) this.root.querySelectorAll('a,button,input,select,textarea,summary,[tabindex]').forEach(n => { n.tabIndex = -1; });
    this.apply();
    this.script();
    this.demo();
    this.sync();
  }
  apply() {
    if (!this.el) return;
    const values = this.values();
    for (const control of this.piece.controls) {
      const key = P.keyOf(control), has = key in values;
      if (control.type === 'text') {
        const text = String(has ? values[key] : control.value);
        this.root.querySelectorAll(`[data-edit="${key}"]`).forEach(n => { if (n.textContent !== text) n.textContent = text; });
      } else if (has) this.el.style.setProperty(key, P.cssValue(control, values[key]));
      else this.el.style.removeProperty(key);
    }
    // Turned to its other side, a soft piece makes that color from its surface: the ground follows a new surface.
    const turned = this.own && this.root.querySelector('.is-turned');
    if (turned) { const probe = turned.appendChild(document.createElement('i')); probe.style.background = 'var(--base)'; this.own = toHex(getComputedStyle(probe).backgroundColor); probe.remove(); }
    if (this.frames) { this.frames = 0; this.wake(); } // a still page redraws for a moment, so a change shows
  }
  /** A soft piece went from day to night by its own switch: the same circle runs over the ground it stands on. */
  melt({ color, x, y, ms = 0 }) {
    const skin = this.host.closest('.tile,.slot,.open-stage,.bench-stage'), hex = toHex(color), was = this.own; if (!skin) return;
    this.own = hex === groundOf(this.piece) ? null : hex; if (this.own === was) return;
    const done = () => { if (skin.matches('.bench-stage')) { if (bench.piece) syncBench(); } else if (skin.matches('.slot')) { if (strip) strip.dress(); syncSays(); } else if (skin.matches('.tile')) dressTile(this.piece.id); else syncSays(); };
    const old = skin.querySelector(':scope > .wipe'); if (old) old.remove();
    if (!ms || calm.matches || !skin.animate) return done();
    const r = skin.getBoundingClientRect(), k = r.width / skin.offsetWidth || 1, wipe = document.createElement('i'), far = Math.hypot(Math.max(x - r.left, r.right - x), Math.max(y - r.top, r.bottom - y)) / k + 90;
    wipe.className = 'wipe'; wipe.style.background = hex; skin.prepend(wipe);
    const b = wipe.getBoundingClientRect(), at = `${(x - b.left) / k}px ${(y - b.top) / k}px`;
    const run = wipe.animate({ clipPath: [`circle(0px at ${at})`, `circle(${far}px at ${at})`] }, { duration: ms, easing: 'cubic-bezier(.45,.05,.3,1)', fill: 'forwards' });
    // The words on the ground change half way, when the circle is under them.
    setTimeout(() => { if (!this.dead && wipe.isConnected) done(); }, ms * .5); run.finished.then(() => wipe.remove(), () => wipe.remove());
  }
  // Timers handed to a piece's script. They stop with the preview.
  later(kind, fn, ms) {
    const id = ++this.seq, task = { kind, fn, ms, native: 0, due: false };
    this.tasks.set(id, task); this.arm(id, task); return id;
  }
  arm(id, task) {
    const go = value => {
      if (this.dead || this.tasks.get(id) !== task) return;
      if (!this.live()) { task.due = true; task.native = 0; return; }
      if (task.kind !== 'every') this.tasks.delete(id);
      if (task.kind === 'frame') this.frames++;
      task.fn(value);
    };
    if (task.kind === 'frame') task.native = requestAnimationFrame(go);
    else if (task.kind === 'every') task.native = setInterval(() => { if (!this.live()) return; if (quiet()) this.frames += 6; task.fn(); }, Math.max(30, task.ms)); // a paused wall settles, whichever clock a piece uses
    else task.native = setTimeout(go, task.ms);
  }
  drop(id) {
    const task = this.tasks.get(id); if (!task) return;
    this.tasks.delete(id);
    if (task.kind === 'frame') cancelAnimationFrame(task.native); else if (task.kind === 'every') clearInterval(task.native); else clearTimeout(task.native);
  }
  live() { return this.on && !this.dead && (!quiet() || this.frames < 90 && !this.demoing); }
  script() {
    const run = self.RSA_PIECES && self.RSA_PIECES[this.piece.id];
    if (!run) return;
    const root = this.root;
    const doc = {
      querySelector: s => root.querySelector(s), querySelectorAll: s => root.querySelectorAll(s), getElementById: id => root.getElementById(id), elementFromPoint: (x, y) => root.elementFromPoint(x, y), get activeElement() { return root.activeElement; },
      createElement: (...a) => document.createElement(...a), createElementNS: (...a) => document.createElementNS(...a), createTextNode: t => document.createTextNode(t), createDocumentFragment: () => document.createDocumentFragment(),
      addEventListener() {}, removeEventListener() {}, documentElement: document.documentElement, body: document.body, get hidden() { return document.hidden; }
    };
    const drop = id => this.drop(id);
    try { run(doc, f => this.later('frame', f), drop, (f, ms = 0) => this.later('once', f, ms), drop, (f, ms = 0) => this.later('every', f, ms), drop); }
    catch (error) { console.warn('[assets]', this.piece.id, error); }
  }
  // Pieces that answer to a pointer play themselves on the wall, so nobody has
  // to hover 100 tiles to see what they do.
  demo() {
    const d = this.piece.demo; if (!d) return;
    const all = s => Array.from(this.root.querySelectorAll(s));
    const every = d.every || 2400;
    let step = 0;
    if (d.play) return this.stopOnUse(this.play(d.play, d.every || 1100));
    const tick = fn => this.ticker = setInterval(() => { if (this.on && !quiet() && !this.touched && !document.hidden) fn(step++); }, every);
    if (d.hover || d.cycle || d.type) this.ghost();
    if (d.hover) tick(n => all(d.hover).forEach(e => e.classList.toggle('is-demo', n % 2 === 0)));
    else if (d.cycle) tick(n => { const set = all(d.cycle); set.forEach((e, i) => e.classList.toggle('is-demo', i === n % set.length)); });
    else if (d.click) tick(n => { const set = all(d.click); const e = set[n % set.length]; if (e) showPress(e); });
    else if (d.toggle) tick(n => {
      const set = all(d.toggle); if (!set.length) return;
      const e = set[(n + (set[0].type === 'radio' ? 1 : 0)) % set.length];
      e.checked = e.type === 'radio' ? true : !e.checked;
      e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
    });
    else if (d.type) {
      const words = [].concat(d.text || 'hello');
      let at = 0, word = 0, hold = 0;
      this.ticker = setInterval(() => {
        const field = this.root.querySelector(d.type); if (!field || !this.on || quiet() || this.touched || document.hidden) return;
        const marks = [field, ...(d.within ? all(d.within) : [])];
        if (hold > 0) { if (--hold === 8) { field.value = ''; marks.forEach(m => m.classList.remove('is-demo')); field.dispatchEvent(new Event('input', { bubbles: true })); } return; }
        marks.forEach(m => m.classList.add('is-demo'));
        this.typed = true; field.value = words[word].slice(0, ++at); field.dispatchEvent(new Event('input', { bubbles: true }));
        if (at >= words[word].length) { at = 0; word = (word + 1) % words.length; hold = 24; }
      }, 110);
    }
    this.stopOnUse();
  }
  /** The first real touch hands the piece over. */
  stopOnUse() {
    const d = this.piece.demo;
    const stop = () => { if (this.touched) return; this.touched = true; if (this.finger) this.finger.lift();
      if (d.type && this.typed) { const field = this.root.querySelector(d.type); this.typed = false; if (field) { field.value = ''; field.dispatchEvent(new Event('input', { bubbles: true })); } } this.root.querySelectorAll('.is-demo').forEach(e => e.classList.remove('is-demo')); };
    this.host.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') stop(); });
    this.host.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !this.used) this.touched = false; });
    // In the editor the piece keeps playing until someone really uses it. The dialog's own first focus does not count.
    const use = () => { this.used = true; stop(); };
    if (this.editable) { this.host.addEventListener('pointerdown', e => { if (e.isTrusted) use(); }); this.host.addEventListener('focusin', () => { if (!bench.opening) use(); }); }
  }
  /** The kits are shown being used: a pointer presses, types, drags, slides or holds the piece's own
      controls, one step at a time. Everything it does is a real event on a real control. */
  play(steps, every) {
    this.ghost();
    const hand = document.createElement('i'), wait = ms => new Promise(r => setTimeout(r, ms)), go = () => this.on && !this.dead && !quiet() && !this.touched && !document.hidden;
    hand.style.cssText = 'position:absolute;left:0;top:0;width:26px;height:28px;margin:-2px 0 0 -4px;pointer-events:none;opacity:0;z-index:9;transition:opacity .2s,transform .46s cubic-bezier(.3,.9,.3,1)';
    hand.innerHTML = '<svg viewBox="0 0 26 28" width="26" height="28" style="display:block;overflow:visible;transform-origin:4px 2px;transition:transform .14s"><path d="M4 2v19.4l5-4.6 3.5 7.9 4-1.8-3.4-7.7h7z" fill="#121016" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>';
    this.root.append(hand);
    const tip = hand.firstChild;
    /** Screen place to the host's own pixels, which may be scaled. */
    const put = (x, y, quick) => { const h = this.host.getBoundingClientRect(), k = h.width / this.host.offsetWidth || 1; hand.style.transitionDuration = quick ? '.2s,0s' : ''; hand.style.transform = `translate(${(x - h.left) / k}px,${(y - h.top) / k}px)`; hand.style.opacity = 1; };
    const spot = (el, share) => { const r = el.getBoundingClientRect(); return share == null ? [r.left + r.width * (r.width > 90 ? .62 : .54), r.top + r.height * .58] : [r.left + r.height / 2 + share * (r.width - r.height), r.top + r.height * .55]; };
    const down = on => { tip.style.transform = on ? 'scale(.86)' : ''; };
    let held = null, n = 0;
    const lift = () => { down(false); this.root.querySelectorAll('.is-press').forEach(e => e.classList.remove('is-press')); if (held) { held(); held = null; } };
    this.finger = { lift: () => { lift(); hand.style.opacity = 0; } };
    const ease = p => p < .5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2;
    const over = async (ms, fn) => { const t0 = performance.now(); for (let p = 0; p < 1;) { await new Promise(r => requestAnimationFrame(r)); if (!go()) return false; p = Math.min(1, (performance.now() - t0) / ms); fn(ease(p)); } return true; };
    const poke = (el, type, x, y) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: false, isPrimary: true, pointerId: 1, pointerType: 'mouse', button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y }));
    const perform = async s => {
      const name = s.press || s.slide || s.hold || s.type || s.drag || s.on, el = name && this.root.querySelector(name); if (!el || el.disabled) return;
      if (s.key) { for (let i = 0; i < (s.times || 1); i++) { if (!go()) return; el.dispatchEvent(new KeyboardEvent('keydown', { key: s.key, bubbles: true, cancelable: true })); await wait(s.ms || 260); } return; }
      const range = s.slide ? v => (v - el.min) / (el.max - el.min || 1) : null;
      put(...spot(el, range && range(el.value))); await wait(500); if (!go()) return;
      down(true); el.classList.add('is-press');
      if (s.press) { await wait(120); if (!go()) return; showPress(el); }
      else if (s.type) {
        await wait(110); lift();
        for (let i = 1; i <= s.text.length; i++) { if (!go()) return; el.value = s.text.slice(0, i); el.dispatchEvent(new Event('input', { bubbles: true })); await wait((s.ms || 1100) / s.text.length); }
      } else if (s.hold) { const [x, y] = spot(el); held = () => poke(el, 'pointerup', x, y); poke(el, 'pointerdown', x, y); await wait(s.ms || 1300); }
      else if (s.drag) {
        const [x, y] = spot(el), to = s.onto && this.root.querySelector(s.onto), k = this.host.getBoundingClientRect().width / this.host.offsetWidth || 1;
        const [tx, ty] = to ? spot(to) : [x + (s.by || [0, 0])[0] * k, y + (s.by || [0, 0])[1] * k]; let cx = x, cy = y;
        held = () => poke(el, 'pointerup', cx, cy); poke(el, 'pointerdown', x, y); await wait(90);
        await over(s.ms || 800, p => { cx = x + (tx - x) * p; cy = y + (ty - y) * p; put(cx, cy, true); poke(el, 'pointermove', cx, cy); }); await wait(80);
      } else {
        const from = Number(el.value);
        if (await over(s.ms || 1000, p => { el.value = from + (s.to - from) * p; el.dispatchEvent(new Event('input', { bubbles: true })); put(...spot(el, range(el.value)), true); })) { await wait(120); el.dispatchEvent(new Event('change', { bubbles: true })); }
      }
    };
    (async () => {
      await wait(500 + Math.random() * 900);
      while (!this.dead) {
        if (!go()) { if (hand.style.opacity !== '0') this.finger.lift(); await wait(350); continue; }
        const s = steps[n++ % steps.length];
        if (!s.wait) try { await perform(s); } finally { lift(); }
        const rest = performance.now() + (s.wait || s.then || every); while (performance.now() < rest && go()) await wait(80);
      }
    })();
  }
  /** Copy every :hover and :focus rule onto .is-demo. Done here so copied code stays clean. */
  ghost() {
    const out = [];
    const walk = (rules, wrap) => { for (const r of rules) {
      if (r.selectorText) {
        if (/:(hover|focus)/.test(r.selectorText) && !/:active|:not\([^)]*:(hover|focus)/.test(r.selectorText))
          out.push(wrap(r.selectorText.replace(/:(hover|focus-visible|focus-within|focus)(?![\w-])/g, '.is-demo') + '{' + r.style.cssText + '}'));
        else if (this.piece.demo.play && /:active/.test(r.selectorText)) out.push(wrap(r.selectorText.replace(/:active(?![\w-])/g, '.is-press') + '{' + r.style.cssText + '}'));
      } else if (r.media) {
        const m = r.media.mediaText; if (/reduced-motion/.test(m)) continue;
        walk(r.cssRules, /hover|pointer/.test(m) ? wrap : s => wrap(`@media ${m}{${s}}`));
      }
    } };
    const styles = this.root.querySelectorAll('style');
    try { walk(styles[1].sheet.cssRules, s => s); } catch { return; }
    if (!out.length) return;
    const extra = document.createElement('style'); extra.textContent = out.join('\n'); styles[1].after(extra);
  }
  sync() {
    this.host.toggleAttribute('data-off', !this.on);
    const still = paused();
    if (still && !this.host.hasAttribute('data-still') && this.root.getAnimations) {
      // Paused before it ever ran: show a frame from the middle, not an empty first one.
      if (!this.ran) this.root.getAnimations().forEach(a => { try { a.currentTime = 2600; } catch { /* not seekable */ } });
    }
    if (!still) this.ran = true;
    this.host.toggleAttribute('data-still', still);
    this.wake();
  }
  wake() { if (this.live()) for (const [id, task] of this.tasks) if (task.due) { task.due = false; this.arm(id, task); } }
  show(on) { if (this.on !== on) { this.on = on; this.sync(); } }
  end() {
    this.dead = true; clearInterval(this.ticker);
    for (const id of [...this.tasks.keys()]) this.drop(id);
    // Browsers keep only about 16 WebGL contexts per page, so hand this one back.
    this.root.querySelectorAll('canvas').forEach(c => { try { const gl = c.getContext('webgl2') || c.getContext('webgl'); const x = gl && gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); } catch { /* 2D canvas */ } });
    this.root.textContent = '';
  }
}

const previews = new Map();
const near = new Set();
const queue = [];
let draining = 0;
function mountTile(id) {
  if (previews.has(id) || queue.includes(id)) return;
  queue.push(id);
  if (!draining) draining = requestAnimationFrame(drain);
}
function drain() {
  draining = 0;
  const until = performance.now() + 6;
  while (queue.length && performance.now() < until) {
    const id = queue.shift(), piece = byId.get(id);
    if (!piece || !near.has(id) || previews.has(id)) continue;
    const tile = tiles.get(id), view = new Preview(piece, $('.host', tile), false);
    view.show(!!tile.seen && !bench.open); previews.set(id, view); dressTile(id);
  }
  if (queue.length) draining = requestAnimationFrame(drain);
}
const mountWatch = new IntersectionObserver(entries => { for (const e of entries) {
  const id = e.target.dataset.id;
  if (e.isIntersecting) { near.add(id); if (byId.has(id)) mountTile(id); }
  else { near.delete(id); const view = previews.get(id); if (view && view.piece.webgl) { view.end(); previews.delete(id); } }
} }, { rootMargin: '700px 0px' });
const runWatch = new IntersectionObserver(entries => { for (const e of entries) {
  e.target.seen = e.isIntersecting; const view = previews.get(e.target.dataset.id); if (view) view.show(e.isIntersecting && !bench.open);
} }, { rootMargin: '80px 0px' });
tiles.forEach(t => { t.sheet = (t.closest('.shelf').style.getPropertyValue('--g') || '').toLowerCase(); mountWatch.observe(t); runWatch.observe(t); });
whenReady(() => near.forEach(mountTile));

function dressTile(id) { const piece = byId.get(id), tile = tiles.get(id), view = previews.get(id); if (!piece || !tile) return; const ground = view && view.own || groundOf(piece); tone(tile, ground); if (piece.melt) tile.classList.toggle('solid', ground !== tile.sheet); }
function applyPiece(id) {
  const view = previews.get(id); if (view) view.apply(); dressTile(id);
  if (open.view && open.piece.id === id) open.view.apply();
  if (bench.view && bench.piece.id === id) bench.view.apply();
}
function applyAll() {
  previews.forEach((view, id) => { view.apply(); view.sync(); dressTile(id); });
  for (const view of [open.view, bench.view]) if (view) { view.apply(); view.sync(); }
  document.body.classList.toggle('still', quiet());
}
let wallFrame = 0;
/** A drag can ask for this many times a frame. The wall answers once. */
const soonWall = () => { if (!wallFrame) wallFrame = requestAnimationFrame(() => { wallFrame = 0; previews.forEach((v, id) => { v.apply(); dressTile(id); }); }); };
calm.addEventListener('change', () => { applyAll(); renderDock(); });

// ── The sentence ───────────────────────────────────────────────────────────
/** Change the words in place, so a word keeps its focus and the finger that is on it. */
function sayInto(box, parts, piece, values, ground) {
  const shape = parts.map(p => p.key || p.text).join('|');
  if (box.shape !== shape) {
    const had = box.contains(document.activeElement) && document.activeElement.dataset.w;
    box.innerHTML = P.say(parts, true, `${BOOT.base}/${piece.id}`); box.shape = shape;
    if (had) { const el = $(`[data-w="${CSS.escape(had)}"]`, box); if (el) el.focus({ preventScroll: true }); }
  }
  const list = $$('.w', box), keyed = parts.filter(p => p.key);
  keyed.forEach((p, i) => {
    const el = list[i], text = el.firstChild;
    if (text.nodeValue !== p.text) text.nodeValue = p.text;
    if (p.kind === 'piece') el.setAttribute('href', `${BOOT.base}/${piece.id}`);
    if (p.kind === 'color') el.classList.toggle('near', P.gap(p.color.toLowerCase(), ground) < .09);
    if (p.kind === 'color' && el.paint !== p.color) { el.paint = p.color; el.style.setProperty('--c', p.color); el.style.setProperty('--ci', P.inkOf(p.color).ink); }
    if (p.kind === 'speed') el.style.setProperty('--rate', P.valueOf(piece.controls.find(P.isSpeed), values));
  });
}

// ── The strip ──────────────────────────────────────────────────────────────
/** The flat and the soft room open on a line of pieces, each at its own size. Swiping it changes the piece in
    the sentence, and changing the piece in the sentence moves the line. It has no ends. */
const strip = $('#strip') && (() => {
  const box = $('#strip'), line = [...new Set([...(BOOT.line || []), ...order])], n = line.length, slots = new Map(), most = (n - 1) >> 1;
  let at = 0, goal = 0, speed = 0, frame = 0, last = 0, X = null, size = 1, on = true, used = false, timer = 0;
  const id = k => line[((k % n) + n) % n];
  $$('.slot', box).forEach(el => slots.set(Number(el.dataset.at), { el, view: null }));
  /** Places are counted in each piece's own pixels, so one number moves the whole line. */
  function measure() {
    size = box.offsetHeight / 600 || 1;
    if (!line.every(k => byId.has(k))) return;
    X = P.along(line.map(k => byId.get(k)), small.matches);
    for (const [k, slot] of slots) place(slot.el, k);
  }
  const place = (el, k) => { el.style.setProperty('--x', X(k)); el.style.setProperty('--px', X(k)); };
  const shows = k => Math.abs(X(k) - X(at)) * size < innerWidth / 2 + 420 * size;
  function make(k) {
    const piece = byId.get(id(k)), el = document.createElement('div');
    el.className = 'slot' + (/^(soft-)?icon-/.test(piece.id) ? ' icon' : ''); el.dataset.id = piece.id; el.style.cssText = P.slotCss(piece); el.append(hostFor(piece)); place(el, k); box.append(el);
    const slot = { el, view: null }; slots.set(k, slot); return slot;
  }
  function draw() {
    if (!X) return;
    const mid = Math.round(at);
    for (const [k, slot] of slots) if (k !== mid && !shows(k) || Math.abs(k - mid) > most) { if (slot.view) slot.view.end(); slot.el.remove(); slots.delete(k); }
    for (const way of [1, -1]) for (let k = way > 0 ? mid : mid - 1; Math.abs(k - mid) <= most && (k === mid || shows(k)); k += way) {
      const slot = slots.get(k) || make(k);
      if (!slot.view && self.RSA_PIECES) { slot.view = new Preview(byId.get(id(k)), $('.host', slot.el), false); slot.view.show(on); }
    }
    box.style.setProperty('--shift', X(at).toFixed(2));
    const now = id(mid); if (now !== open.piece.id) { open.piece = byId.get(now); state.pick = now; syncSays(); save(); }
    dress();
  }
  /** A soft piece melts into the page. One of another color than the page now has brings its own piece of ground along. */
  function dress() { for (const [k, slot] of slots) { const piece = byId.get(id(k)); if (!piece || !piece.melt) return; const own = slot.view && slot.view.own || groundOf(piece); slot.el.style.setProperty('--sg', own); slot.el.classList.toggle('solid', own !== open.el.ground); } }
  /** A critically damped spring: it can be caught and thrown again at any moment. */
  function run(t) {
    const dt = Math.min(.032, (t - last) / 1000 || .016); last = t;
    if (calm.matches) { at = goal; speed = 0; } else { const w = 11; speed += (-(at - goal) * w * w - 2 * w * speed) * dt; at += speed * dt; }
    if (Math.abs(at - goal) < .001 && Math.abs(speed) < .01) { at = goal; speed = 0; frame = 0; return draw(); }
    draw(); frame = requestAnimationFrame(run);
  }
  const go = k => { goal = k; if (!frame) { last = performance.now(); frame = requestAnimationFrame(run); } };
  const halt = () => { cancelAnimationFrame(frame); frame = 0; };
  const by = (from, px) => X.back(X(from) + px / size), step = () => (X(Math.floor(at) + 1) - X(Math.floor(at))) * size;
  function rest() { used = true; clearInterval(timer); }
  box.parentElement.addEventListener('pointerdown', e => {
    if (e.button || !X) return; rest(); hidePop();
    const x0 = e.clientX, y0 = e.clientY, from = at; let moved = false, px = x0, pt = e.timeStamp, v = 0; halt();
    const move = ev => {
      if (ev.pointerId !== e.pointerId) return; const dx = ev.clientX - x0;
      if (!moved) { if (Math.abs(dx) < 6) return; if (Math.abs(ev.clientY - y0) > Math.abs(dx)) return void end({ pointerId: e.pointerId, type: 'pointercancel' }); moved = true; try { box.setPointerCapture(e.pointerId); } catch { /* lifted */ } }
      const dt = Math.max(1, ev.timeStamp - pt); v = .7 * (ev.clientX - px) / dt + .3 * v; px = ev.clientX; pt = ev.timeStamp;
      at = by(from, -dx); draw();
    };
    const end = ev => {
      if (ev.pointerId !== e.pointerId) return;
      removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      if (moved) { speed = -v * 1000 / step(); return go(Math.round(by(at, -v * 190))); }
      if (ev.type !== 'pointerup') return go(Math.round(at));
      const hit = document.elementsFromPoint(ev.clientX, ev.clientY).find(el => el.classList.contains('slot')), k = hit && [...slots].find(([, s]) => s.el === hit);
      if (!k) return go(Math.round(at));
      if (k[0] !== Math.round(at)) return go(k[0]);
      go(k[0]); whenReady(() => openBench(open.piece.id, { push: true, from: hit }));
    };
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  });
  let wheel = 0;
  box.parentElement.addEventListener('wheel', e => { if (!X || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return; e.preventDefault(); rest(); halt(); speed = 0; at = by(at, e.deltaX); draw(); clearTimeout(wheel); wheel = setTimeout(() => go(Math.round(at)), 90); }, { passive: false });
  // It moves on by itself until someone takes over.
  timer = setInterval(() => { if (used || !on || !X || quiet() || document.hidden || pop.word || bench.open || open.say.contains(document.activeElement)) return; go(Math.round(goal) + 1); }, 4800);
  const all = fn => slots.forEach(s => s.view && fn(s.view));
  return {
    lay() { measure(); draw(); }, rest,
    to(want) {
      if (!X) return; const now = Math.round(at); if (id(now) === want && !frame) return draw(); if (id(Math.round(goal)) === want) return;
      let d = ((line.indexOf(want) - now) % n + n) % n; if (d > n / 2) d -= n;
      // Far away: take the short way in, not a ride past fifty pieces.
      if (Math.abs(d) > 3) { const near = line.indexOf(want); slots.forEach(s => { if (s.view) s.view.end(); s.el.remove(); }); slots.clear(); at = near - Math.sign(d) * .8; speed = 0; draw(); return go(near); }
      go(now + d);
    },
    mid() { const s = slots.get(Math.round(goal)) || slots.get(Math.round(at)); return s && s.el; },
    dress, own() { const s = slots.get(Math.round(at)); return s && s.view && s.view.own; },
    apply() { all(v => v.apply()); dress(); }, sync() { all(v => v.sync()); }, end() {},
    show(yes) { on = yes; all(v => v.show(yes)); }
  };
})();

/** The strip of pieces measures itself. A single piece is placed by the stylesheet. */
function fitOpen() { if (strip) strip.lay(); }

// The opening holds one sentence, about one piece.
const open = { el: $('#open'), say: $('#say'), stage: $('#openStage'), piece: BOOT.hero, view: null, seen: true, show: null };
if (strip) open.view = strip;
const openValues = () => ({ ...valuesOf(open.piece), ...(open.show || {}) });
function syncSays() {
  const piece = open.piece, values = openValues(), ground = open.view && (strip ? strip.own() : open.view.own) || groundOf(piece), parts = P.lead(piece, values, ground);
  sayInto(open.say, parts, piece, values, ground);
  if (!bench.open) fitOpen();
  tone(open.el, ground); if (strip) strip.dress(); wearEdge(); if (!bench.open) $('meta[name=theme-color]').content = ground;
  if (bench.open) syncBench();
  wearDock();
}
function fillOpen(again) {
  if (strip) return strip.to(open.piece.id);
  if (!open.seen || bench.open) { open.stale = true; return; }
  open.stale = false;
  if (open.view) open.view.end();
  let host = $('.host', open.stage);
  if (again) { host.remove(); host = hostFor(open.piece); open.stage.append(host); open.stage.classList.remove('in'); void open.stage.offsetWidth; open.stage.classList.add('in'); }
  open.view = new Preview(open.piece, host, false, openValues);
}
function hostFor(piece) {
  const host = document.createElement('div');
  host.className = 'host' + (piece.fill ? ' fill' : ''); host.setAttribute('aria-hidden', 'true');
  host.style.cssText = P.frameCss(piece);
  return host;
}
/** Put a piece in the sentence. */
function setPick(id) {
  const piece = byId.get(id); if (!piece) return;
  state.pick = id;
  if (open.piece.id !== id) { open.piece = piece; open.show = null; if (!strip) open.el.style.setProperty('--len', P.plain(P.lead(piece, openValues(), groundOf(piece))).length); fillOpen(true); }
  syncSays(); save();
}
if (!strip) open.stage.addEventListener('click', () => whenReady(() => openBench(open.piece.id, { push: true, from: open.stage })));
new IntersectionObserver(([e]) => { open.seen = e.isIntersecting; if (!open.seen) stopShow(); if (open.seen && open.stale) fillOpen(true); if (open.view) open.view.show(open.seen && !bench.open); }).observe(open.stage);

/** The one way a word changes, wherever it was touched. On the wall, color and speed
    belong to every piece. In the editor they belong to the piece in front of you. */
function change(scope, key, value) {
  if (strip) strip.rest();
  const wall = scope === 'wall', piece = wall ? open.piece : bench.piece, id = piece.id;
  stopShow();
  if (key === '@piece') { if (wall) setPick(value); else goTo(value); return true; }
  if (key === '@ground') {
    if (!HEX.test(value)) return false; value = value.toLowerCase();
    if (value === piece.ground.toLowerCase()) delete state.grounds[id]; else state.grounds[id] = value;
    dressTile(id); syncSays(); save(); return true;
  }
  const control = piece.controls.find(c => P.keyOf(c) === key), next = P.clean(piece, { ...(state.edits[id] || {}), [key]: value });
  if (!control || !(key in next)) return false;
  if (wall && (control === P.mainOf(piece) || P.isSpeed(control))) {
    if (state.edits[id]) { delete state.edits[id][key]; if (!Object.keys(state.edits[id]).length) delete state.edits[id]; }
    if (P.isSpeed(control)) state.pace = next[key] === 1 ? null : next[key]; else { state.tint = next[key]; markDots(); }
    if (open.view) open.view.apply(); soonWall();
  } else { state.edits[id] = next; applyPiece(id); }
  syncSays(); save(); return true;
}
const currentOf = (scope, key) => {
  const piece = scope === 'wall' ? open.piece : bench.piece;
  if (key === '@piece') return piece.id; if (key === '@ground') return groundOf(piece);
  return P.valueOf(piece.controls.find(c => P.keyOf(c) === key), scope === 'wall' ? openValues() : valuesOf(piece));
};

// ── Slide a word ───────────────────────────────────────────────────────────
const RING = ['#ff5a36', '#ff8a1f', '#f2b01e', '#ffd93b', '#a8cf2a', '#4fa83d', '#1b7a55', '#12908e', '#35c4c0', '#3f9bf0', '#2034cb', '#6a45d8', '#cbc2ff', '#8a2f5c', '#e8457a', '#ff8fb5', '#d2243c'];
const byHue = [...BOOT.grounds].sort((a, b) => { const x = P.toLch(a), y = P.toLch(b); return (x[1] < .03) - (y[1] < .03) || x[2] - y[2]; });
const nearest = (list, hex) => list.reduce((best, c, i) => P.gap(c, hex) < P.gap(list[best], hex) ? i : best, 0);
const snap = (c, v) => Math.min(c.max, Math.max(c.min, Math.round((Math.round((v - c.min) / c.step) * c.step + c.min) * 1000) / 1000));
/** Every value a word can step through, and where it is now. */
function ladder(scope, key) {
  const now = currentOf(scope, key), piece = scope === 'wall' ? open.piece : bench.piece;
  if (key === '@piece') { const list = order.filter(id => byId.has(id) && !tiles.get(id).hidden); return { list, at: Math.max(0, list.indexOf(now)), px: 46, wrap: true }; }
  if (key === '@ground') return { list: byHue, at: nearest(byHue, now), px: 26, wrap: true };
  const c = piece.controls.find(x => P.keyOf(x) === key);
  if (c.type === 'color') return { list: RING, at: nearest(RING, now), px: 24, wrap: true };
  if (P.isSpeed(c)) { const list = P.PACES.map(p => p[0]); return { list, at: list.reduce((b, v, i) => Math.abs(v - now) < Math.abs(list[b] - now) ? i : b, 0), px: 38 }; }
  if (c.type === 'range') { const n = Math.min(24, Math.round((c.max - c.min) / c.step)), list = Array.from({ length: n + 1 }, (_, i) => snap(c, c.min + (c.max - c.min) * i / n)); return { list, at: Math.round((now - c.min) / (c.max - c.min) * n), px: 200 / n }; }
  if (c.type === 'select') { const list = c.options.map(o => o.value); return { list, at: list.indexOf(now), px: 40, wrap: true }; }
  return null;
}
const rung = (l, by) => l.wrap ? l.list[((l.at + by) % l.list.length + l.list.length) % l.list.length] : l.list[Math.min(l.list.length - 1, Math.max(0, l.at + by))];
const scopeOf = el => el.closest('#say') ? 'wall' : el.closest('.bench-name') && bench.open ? 'bench' : null;
let slid = 0;
addEventListener('pointerdown', e => {
  const word = e.target.closest && e.target.closest('.w[data-w]'), scope = word && scopeOf(word);
  if (!scope || e.button) return;
  stopShow();
  const box = word.closest('.say,.bench-name'), key = word.dataset.w, x = e.clientX, y = e.clientY; let steps = null, last = 0, off = false;
  const find = () => $(`[data-w="${CSS.escape(key)}"]`, box);
  const move = ev => {
    if (ev.pointerId !== e.pointerId || off) return;
    const dx = ev.clientX - x;
    if (!steps) {
      if (Math.abs(ev.clientY - y) > 12 && Math.abs(dx) < 8) { off = true; return; }
      if (Math.abs(dx) < 7) return;
      steps = ladder(scope, key); if (!steps) { off = true; return; }
      // The sentence holds the finger, because the word itself may be redrawn.
      try { box.setPointerCapture(e.pointerId); } catch { /* already lifted */ }
      hidePop();
    }
    const by = Math.round(dx / steps.px); if (by === last) return; last = by;
    change(scope, key, rung(steps, by));
    $$('.held', box).forEach(w => w.classList.remove('held')); const el = find(); if (el) el.classList.add('held');
    if (scope === 'bench' && bench.key !== key) selectWord(key);
  };
  const end = ev => {
    if (ev.pointerId !== e.pointerId) return;
    removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
    $$('.held', box).forEach(w => w.classList.remove('held'));
    if (steps) { slid = performance.now(); $('#status').textContent = (find() || word).textContent; }
  };
  addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
});
addEventListener('dragstart', e => { if (e.target.closest && e.target.closest('.w')) e.preventDefault(); });
addEventListener('click', e => {
  const word = e.target.closest && e.target.closest('.w[data-w]'), scope = word && scopeOf(word);
  // The sentence held the pointer, so the click lands on it, not on a word.
  if (performance.now() - slid < 60) { e.preventDefault(); e.stopPropagation(); return; }
  if (!scope || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  whenReady(() => scope === 'bench' ? selectWord(word.dataset.w, e.detail === 0) : openPop(word));
}, true);
addEventListener('keydown', e => {
  if (!/^Arrow(Up|Down)$/.test(e.key) || !e.target.closest) return;
  const word = e.target.closest('.w[data-w]'), scope = word && scopeOf(word); if (!scope) return;
  const steps = ladder(scope, word.dataset.w); if (!steps) return;
  e.preventDefault(); change(scope, word.dataset.w, rung(steps, e.key === 'ArrowUp' ? 1 : -1)); $('#status').textContent = word.textContent;
});

// Once, before anyone touches anything, a word slides by itself and the piece answers.
let showTimers = [];
function stopShow() { if (!showTimers.length) return; showTimers.forEach(clearTimeout); showTimers = []; $$('.held', open.say).forEach(w => w.classList.remove('held')); if (open.show) { open.show = null; if (open.view) open.view.apply(); syncSays(); } }
function playShow() {
  const main = P.mainOf(open.piece);
  if (strip || quiet() || bench.open || query || location.search || state.tint || state.edits[open.piece.id] || !open.seen || !main) return;
  const at = nearest(RING, main.value), n = RING.length, put = hex => {
    open.show = hex ? shared(open.piece, hex) : null; if (open.view) open.view.apply(); syncSays();
    const el = $(`[data-w="${CSS.escape(main.var)}"]`, open.say); if (el) el.classList.toggle('held', !!hex);
  };
  const path = [1, 2, 3, 4, 5, 6, 7]; // round to coral, one name at a time
  path.forEach((k, i) => showTimers.push(setTimeout(() => put(RING[(at + k) % n]), 1300 + i * 95)));
  showTimers.push(setTimeout(() => { const el = $('.held', open.say); if (el) el.classList.remove('held'); }, 2150));
  path.slice(0, -1).reverse().forEach((k, i) => showTimers.push(setTimeout(() => put(RING[(at + k) % n]), 3900 + i * 80)));
  showTimers.push(setTimeout(stopShow, 4400));
}
for (const type of ['wheel', 'touchmove', 'keydown', 'scroll']) addEventListener(type, stopShow, { passive: true, once: true });

// ── Controls for one word ──────────────────────────────────────────────────
const PAINTS = ['#ff5a36', '#f2b01e', '#a8cf2a', '#1b7a55', '#35c4c0', '#3f9bf0', '#2034cb', '#8a2f5c', '#e8457a', '#17171c', '#ffffff'];
const hueOf = hex => { const [, C, h] = P.toLch(hex); return C < .01 ? 0 : (h * 180 / Math.PI + 360) % 360; };
const picker = (scope, key) => {
  const piece = scope === 'wall' ? open.piece : bench.piece, value = currentOf(scope, key);
  if (key === '@piece') return pieceHtml(piece);
  if (key === '@ground') return colorHtml({ key, label: 'Background' }, value, [...new Set([piece.ground.toLowerCase(), ...byHue])]);
  const c = piece.controls.find(x => P.keyOf(x) === key);
  if (c.type === 'color') return colorHtml({ key, label: c.label }, value, [...new Set([String(c.value).toLowerCase(), ...PAINTS])]);
  if (c.type === 'range') return rangeHtml(c, value);
  if (c.type === 'select') return `<div class="ctl" data-key="${esc(key)}"><div class="seg" role="radiogroup" aria-label="${esc(c.label)}">${c.options.map(o => `<label><input type="radio" name="opt" value="${esc(o.value)}"${o.value === value ? ' checked' : ''}><span>${esc(o.label)}</span></label>`).join('')}</div></div>`;
  return `<div class="ctl" data-key="${esc(key)}"><input class="txt-in" type="text" value="${esc(value)}" maxlength="${c.max || 60}" autocomplete="off" enterkeyhint="done" aria-label="${esc(c.label)}"></div>`;
};
function colorHtml(c, value, paints) {
  const hue = hueOf(value), label = esc(c.label);
  return `<div class="ctl" data-key="${esc(c.key)}"><div class="slide hue" style="--c:${value};--p:${hue / 360}"><input type="range" min="0" max="360" step="1" value="${Math.round(hue)}" aria-label="${label}, hue" aria-valuetext="${esc(P.nameOf(value))}"></div>` +
    `<div class="row"><div class="paints" role="radiogroup" aria-label="${label}">${paints.map((p, i) => { const on = p === value.toLowerCase(); return `<button class="paint" type="button" role="radio" data-paint="${p}" aria-checked="${on}" aria-label="${esc(P.nameOf(p))}" title="${esc(P.nameOf(p))}" style="--c:${p}" tabindex="${on || !i ? 0 : -1}"><i></i></button>`; }).join('')}</div>` +
    `<div class="mix"><span class="chip" style="--c:${value}"><input type="color" value="${value}" aria-label="${label}, pick any color"></span><input class="hex" type="text" value="${value}" maxlength="7" spellcheck="false" autocomplete="off" aria-label="${label}, color code"></div></div></div>`;
}
const share = (c, v) => (v - c.min) / (c.max - c.min || 1);
function rangeHtml(c, value) {
  const steps = P.isSpeed(c) ? P.PACES.map(p => p[0]).filter(v => v >= c.min && v <= c.max) : [0, .3, .5, .7, 1].map(f => snap(c, c.min + f * (c.max - c.min)));
  const said = steps.map(v => P.wordFor(c, v)), wordy = !/\d/.test(said.join('')) && new Set(said).size === said.length, now = P.wordFor(c, value);
  return `<div class="ctl" data-key="${esc(P.keyOf(c))}"><div class="slide" style="--p:${share(c, value)}"><input type="range" min="${c.min}" max="${c.max}" step="${c.step}" value="${value}" aria-label="${esc(c.label)}" aria-valuetext="${esc(now)}"><output>${esc(P.show(c, value))}</output></div>` +
    (wordy ? `<div class="steps" role="radiogroup" aria-label="${esc(c.label)}">${steps.map((v, i) => `<button type="button" role="radio" data-step="${v}" aria-checked="${said[i] === now}" tabindex="${said[i] === now ? 0 : -1}">${esc(said[i])}</button>`).join('')}</div>` : '') + '</div>';
}
let kind = null;
function pieceHtml(piece) {
  const shelves = $$('.shelf'), at = kind && document.getElementById(kind) ? kind : piece.shelf;
  return `<div class="ctl" data-key="@piece"><div class="kinds" role="group" aria-label="Kinds of piece">${shelves.map(s => `<button type="button" data-kind="${s.id}" aria-pressed="${s.id === at}">${esc(catLinks.get(s.id).textContent)}</button>`).join('')}</div>` +
    `<div class="names" role="radiogroup" aria-label="Pieces">${$$('.tile', document.getElementById(at)).map(t => byId.get(t.dataset.id)).filter(Boolean).map(p => `<button type="button" role="radio" data-pick="${p.id}" aria-checked="${p.id === piece.id}" tabindex="${p.id === piece.id ? 0 : -1}">${esc(P.callOf(p))}</button>`).join('')}</div></div>`;
}
/** Bring a control up to date with its value, leaving alone the part being used. */
function syncField(row, scope, from) {
  const key = row.dataset.key, value = currentOf(scope, key);
  if (key === '@piece') { const picked = $('[data-pick][aria-checked=true]', row); if (!picked || picked.dataset.pick !== value) { const box = document.createElement('div'); box.innerHTML = picker(scope, key); $('.names', row).innerHTML = $('.names', box).innerHTML; $('.kinds', row).innerHTML = $('.kinds', box).innerHTML; } return; }
  const slide = $('.slide', row), input = slide && $('input', slide);
  if (slide && slide.classList.contains('hue')) {
    slide.style.setProperty('--c', value);
    if (from !== input) { const h = hueOf(value); input.value = Math.round(h); slide.style.setProperty('--p', h / 360); } else slide.style.setProperty('--p', input.value / 360);
    input.setAttribute('aria-valuetext', P.nameOf(value));
    const hex = $('.hex', row); if (from !== hex) { hex.value = value; hex.removeAttribute('aria-invalid'); }
    $('.chip', row).style.setProperty('--c', value); const pick = $('input[type=color]', row); if (from !== pick) pick.value = value;
    $$('.paint', row).forEach(b => b.setAttribute('aria-checked', String(b.dataset.paint === value.toLowerCase())));
  } else if (slide) {
    const piece = scope === 'wall' ? open.piece : bench.piece, c = piece.controls.find(x => P.keyOf(x) === key), now = P.wordFor(c, value);
    if (from !== input) input.value = value;
    slide.style.setProperty('--p', share(c, value)); $('output', slide).textContent = P.show(c, Number(value)); input.setAttribute('aria-valuetext', now);
    $$('[data-step]', row).forEach(b => { const on = b.textContent === now; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
  } else { const text = $('.txt-in', row); if (text && from !== text && text.value !== value) text.value = value; }
}
function onField(e, scope) {
  const t = e.target, row = t.closest('.ctl'); if (!row) return;
  const key = row.dataset.key;
  if (t.classList.contains('hex')) {
    let v = t.value.trim().replace(/^#?/, '#'); if (/^#[0-9a-f]{3}$/i.test(v)) v = '#' + [...v.slice(1)].map(x => x + x).join('');
    if (!HEX.test(v)) return void t.setAttribute('aria-invalid', 'true');
    t.removeAttribute('aria-invalid'); change(scope, key, v.toLowerCase());
  } else if (t.closest('.hue')) {
    const [L, C] = P.toLch(currentOf(scope, key)), pale = key === '@ground';
    change(scope, key, P.toHex([C < .03 ? (pale ? .86 : .62) : L, C < .03 ? (pale ? .08 : .17) : Math.max(C, pale ? .06 : .12), t.value * Math.PI / 180]));
  } else change(scope, key, t.value);
  syncField(row, scope, t);
}
function onFieldClick(e, scope) {
  const b = e.target.closest('[data-paint],[data-step],[data-pick],[data-kind]'); if (!b) return false;
  const row = b.closest('.ctl');
  if (b.dataset.kind) { kind = b.dataset.kind; const box = document.createElement('div'); box.innerHTML = picker(scope, '@piece'); $('.names', row).innerHTML = $('.names', box).innerHTML; $('.names', row).scrollTop = 0; $$('[data-kind]', row).forEach(k => k.setAttribute('aria-pressed', String(k === b))); return true; }
  change(scope, row.dataset.key, b.dataset.paint || b.dataset.step || b.dataset.pick);
  if (row.isConnected) syncField(row, scope, null);
  if (b.dataset.pick) $$('[data-pick]', row).forEach(x => { x.setAttribute('aria-checked', String(x.dataset.pick === b.dataset.pick)); x.tabIndex = x.dataset.pick === b.dataset.pick ? 0 : -1; });
  return true;
}
addEventListener('focusout', e => { const t = e.target; if (t.classList && t.classList.contains('hex') && t.getAttribute('aria-invalid')) { t.value = $('input[type=color]', t.closest('.ctl')).value; t.removeAttribute('aria-invalid'); } });
// The whole row slides, from wherever the finger lands. The real input stays for keys and screen readers.
addEventListener('pointerdown', e => {
  const row = e.target.closest && e.target.closest('.slide'); if (!row || e.button) return;
  const input = $('input', row), box = row.getBoundingClientRect(), x = e.clientX, mouse = e.pointerType === 'mouse'; let on = false;
  const put = at => {
    const p = Math.min(1, Math.max(0, (at - box.left - 10) / (box.width - 20))), v = String(+input.min + p * (input.max - input.min)), was = input.value;
    input.value = v; if (input.value !== was) input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const move = ev => { if (ev.pointerId !== e.pointerId || !on && Math.abs(ev.clientX - x) < 4) return; if (!on) { on = true; try { row.setPointerCapture(e.pointerId); } catch { /* lifted */ } } put(ev.clientX); };
  const end = ev => { if (ev.pointerId !== e.pointerId) return; if (!on && ev.type === 'pointerup') put(ev.clientX); removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); };
  if (mouse) { e.preventDefault(); on = true; try { row.setPointerCapture(e.pointerId); } catch { /* lifted */ } put(x); input.focus({ preventScroll: true }); }
  addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
});

// ── The panel for a word in the opening ────────────────────────────────────
const pop = $('#pop');
function hidePop() { if (pop.word) { try { pop.hidePopover(); } catch { /* already gone */ } } }
function openPop(word) {
  const key = word.dataset.w, piece = open.piece, again = pop.word === word;
  if (again || pop.closed && pop.closed.word === word && performance.now() - pop.closed.at < 400) { pop.closed = null; return hidePop(); }
  kind = null;
  const main = P.mainOf(piece), base = P.baseOf(piece), own = key === '@ground' || base && key === base.var;
  const head = key === '@piece' ? '' : `<div class="ctl-head"><span>${key === '@ground' ? 'Background' : own ? esc(base.label) : main && key === main.var ? 'Your color' : 'Speed'}</span>${own ? '' : '<span style="color:var(--s)">Every piece follows</span>'}</div>`;
  pop.innerHTML = head + picker('wall', key) + '<button class="go" type="button" data-copy><span class="txt">Copy the prompt</span></button>';
  pop.classList.toggle('wide', key === '@piece');
  const r = word.getClientRects()[0] || word.getBoundingClientRect(), text = word.closest('.say').getBoundingClientRect();
  pop.style.cssText = small.matches ? 'left:8px;right:8px;bottom:calc(8px + env(safe-area-inset-bottom));width:auto' : 'left:0;top:0';
  if (pop.showPopover) pop.showPopover(); else pop.setAttribute('open', '');
  if (!small.matches) {
    // It opens clear of the sentence and then stays put, so the words can change in plain sight.
    const w = pop.offsetWidth, h = pop.offsetHeight;
    const top = Math.max(8, Math.min(innerHeight - h - 8, text.bottom + 10)), beside = $('.open-intro').getBoundingClientRect();
    const from = !wide.matches && top + h > $('#openCopy').getBoundingClientRect().top - 8 ? beside.right + 20 : 8;
    pop.style.cssText = `left:${Math.min(innerWidth - w - 8, Math.max(from, r.left - 14))}px;top:${top}px`;
  }
  else { const low = word.getBoundingClientRect().bottom - (innerHeight - pop.offsetHeight - 20); if (low > 0) scrollBy({ top: low, behavior: calm.matches ? 'auto' : 'smooth' }); }
  pop.word = word; word.setAttribute('aria-expanded', 'true');
  showPicked(pop, 60);
  const first = $('[role=radio][aria-checked=true],input:not([type=color])', pop); if (first) first.focus({ preventScroll: true });
}
/** The chosen piece and its kind, both in sight. */
function showPicked(box, above) {
  const on = $('.names [aria-checked=true]', box), kind = $('.kinds [aria-pressed=true]', box);
  if (on) $('.names', box).scrollTop = on.offsetTop - $('.names', box).offsetTop - above;
  if (kind) $('.kinds', box).scrollLeft = kind.offsetLeft - 60;
}
pop.addEventListener('toggle', e => {
  if (e.newState !== 'closed' || !pop.word) return;
  pop.word.removeAttribute('aria-expanded'); pop.closed = { word: pop.word, at: performance.now() }; pop.word = null;
});
pop.addEventListener('input', e => onField(e, 'wall'));
pop.addEventListener('click', e => { const b = e.target.closest('[data-copy]'); if (b) return void copyOpen(b); if (onFieldClick(e, 'wall') && pop.word && !pop.word.isConnected) { const el = $(`.w[data-w="@piece"]`, open.say); if (el) { pop.word = el; el.setAttribute('aria-expanded', 'true'); } } });
pop.addEventListener('keydown', arrows);
addEventListener('scroll', () => { if (pop.word && !small.matches) hidePop(); }, { passive: true });

// ── Copying ────────────────────────────────────────────────────────────────
function fallbackCopy(text) {
  const box = document.createElement('textarea');
  box.value = text; box.readOnly = true; box.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px';
  const back = document.activeElement;
  (bench.open ? bench.el : document.body).append(box);
  box.select(); box.setSelectionRange(0, text.length);
  const ok = document.execCommand('copy'); box.remove(); if (back) back.focus({ preventScroll: true });
  if (!ok) throw new Error('copy blocked');
}
async function writeClipboard(text) {
  if (navigator.clipboard && isSecureContext) {
    try {
      if (typeof text === 'string') return await navigator.clipboard.writeText(text);
      // Safari only allows a late write if the promise was handed over during the tap.
      return await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(t => new Blob([t], { type: 'text/plain' })) })]);
    } catch { /* try the older way */ }
  }
  fallbackCopy(await text);
}
const labels = new WeakMap();
function flash(button, on, word = 'Copied') {
  const text = $('.txt', button); clearTimeout(button.timer);
  if (text && !labels.has(button)) labels.set(button, text.textContent);
  if (on) button.style.minWidth = button.offsetWidth + 'px';
  button.classList.toggle('done', on); if (text) text.textContent = on ? word : labels.get(button);
  if (on) button.timer = setTimeout(() => flash(button, false), 1700); else button.style.minWidth = '';
}
function copy(text, button, said, word) {
  flash(button, true, word); // shown at once; taken back if the browser refuses
  $('#status').textContent = said;
  return writeClipboard(text).then(() => true, () => { flash(button, false); $('#status').textContent = ''; toast('Your browser blocked copying. Open the piece and select the text by hand.'); return false; });
}
const promptText = piece => P.prompt(piece, valuesOf(piece), groundOf(piece));
const copyOpen = button => { const piece = open.piece; return copy(P.prompt(piece, openValues(), groundOf(piece)), button, 'Prompt copied', 'Copied. Now paste it.'); };
$('#openCopy').addEventListener('click', e => copyOpen(e.currentTarget));

let toastTimer = 0;
function toast(text, action, run) {
  const box = $('#toast'); clearTimeout(toastTimer);
  (bench.open ? bench.el : document.body).append(box); // a modal dialog covers everything outside it
  box.textContent = ''; box.append(Object.assign(document.createElement('span'), { textContent: text }));
  if (action) { const b = Object.assign(document.createElement('button'), { type: 'button', textContent: action }); b.onclick = () => { box.hidden = true; run(); }; box.append(b); }
  box.hidden = false; toastTimer = setTimeout(() => { box.hidden = true; }, action ? 7000 : 4200);
}

// ── Wall events ────────────────────────────────────────────────────────────
/** What was copied, in words, where the piece was. */
function sayOnTile(tile, piece) {
  const old = $('.said', tile); if (old) old.remove();
  const box = document.createElement('div'); box.className = 'said'; box.setAttribute('aria-hidden', 'true');
  box.innerHTML = `<p class="say">${P.say(P.lead(piece, valuesOf(piece), groundOf(piece)))}</p>`;
  tile.append(box);
  const gone = () => { box.classList.add('bye'); setTimeout(() => box.remove(), 200); };
  const timer = setTimeout(gone, 1700); return () => { clearTimeout(timer); box.remove(); };
}
$('#wall').addEventListener('click', e => {
  if (showing) return;
  const kit = e.target.closest('[data-style]'); // a whole kit, as rules an AI can build from
  if (kit) return void copy(ready.then(() => styles[kit.dataset.style]), kit, 'Style copied', 'Copied');
  const tile = e.target.closest('.tile'); if (!tile) return;
  const id = tile.dataset.id, button = e.target.closest('.copy');
  if (button) {
    const piece = byId.get(id), undo = piece && sayOnTile(tile, piece);
    copy(piece ? promptText(piece) : ready.then(() => promptText(byId.get(id))), button, 'Prompt copied').then(ok => { if (!ok && undo) undo(); else if (ok) setPick(id); });
    return;
  }
  if (e.metaKey || e.ctrlKey || e.shiftKey) { if (!e.target.closest('a')) window.open(`${BOOT.base}/${id}`, '_blank', 'noopener'); return; }
  e.preventDefault();
  whenReady(() => openBench(id, { push: true, from: e.detail ? tile : null }));
});

// Shelves: the bar follows the scroll and wears the color of the shelf under it.
const catLinks = new Map($$('.cats a').map(a => [a.dataset.shelf, a]));
const sideLinks = new Map($$('[data-side]').map(a => [a.dataset.side, a]));
const cats = $('.cats'), bar = $('#bar');
const barLid = $('#barLid');
new IntersectionObserver(([e]) => { barLid.classList.toggle('on', !e.isIntersecting && e.boundingClientRect.bottom < 1); wearEdge(); }, { rootMargin: '-1px 0px 0px 0px' }).observe($('.open'));
new IntersectionObserver(([e]) => { atEnd = e.isIntersecting; wearEdge(); }).observe($('.foot'));
/** Where results begin: under the bar on a phone, at the top of the pieces on a desktop. */
const topOf = () => wide.matches ? $('#wall') : bar;
let currentShelf;
function markShelf(id) {
  if (id === currentShelf) return; currentShelf = id;
  catLinks.forEach((a, key) => { a.classList.toggle('on', key === id); if (key === id) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
  sideLinks.forEach((a, key) => { if (key === id) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
  const a = catLinks.get(id) || $('.cats a'), { ink, soft } = P.inkOf(a.dataset.g.toLowerCase());
  bar.style.setProperty('--bg', a.dataset.g); barLid.style.setProperty('--bg', a.dataset.g); bar.style.setProperty('--bi', ink); bar.style.setProperty('--bs', soft); wearEdge();
  cats.scrollTo({ left: id ? a.offsetLeft - cats.offsetLeft - 16 : 0, behavior: calm.matches ? 'auto' : 'smooth' });
}
const shelfSeen = new Set();
let shelfWatch;
/** The shelf at the top of the screen. Search results on a desktop belong to no one shelf. */
const markNow = () => { const first = wide.matches && (query || onlySaved) ? null : $$('.shelf').find(s => shelfSeen.has(s.id)); markShelf(first ? first.id : null); };
function watchShelves() {
  if (shelfWatch) shelfWatch.disconnect(); shelfSeen.clear();
  shelfWatch = new IntersectionObserver(entries => {
    for (const e of entries) e.isIntersecting ? shelfSeen.add(e.target.id) : shelfSeen.delete(e.target.id);
    markNow();
  }, { rootMargin: wide.matches ? '-100px 0px -72% 0px' : '-8% 0px -88% 0px' });
  $$('.shelf').forEach(s => shelfWatch.observe(s));
}
watchShelves();
const toShelf = e => {
  const a = e.target.closest('[data-shelf],[data-side]'); if (!a || e.metaKey || e.ctrlKey) return;
  e.preventDefault(); if (query || onlySaved) { find.value = ''; onlySaved = false; filter(); }
  const id = a.dataset.shelf || a.dataset.side, shelf = document.getElementById(id);
  history.replaceState(history.state, '', `${BOOT.home}#${id}`);
  shelf.scrollIntoView({ behavior: calm.matches || !e.detail ? 'auto' : 'smooth' });
};
cats.addEventListener('click', toShelf);
$('.astryx-side-nav').addEventListener('click', toShelf);

// Search and saved.
// A phone and a desktop each have their own search box. They always say the same.
const boxes = [$('#q'), $('#qw')];
const find = { get el() { return boxes[wide.matches ? 1 : 0]; }, get value() { return this.el.value; }, set value(v) { boxes.forEach(b => { b.value = v; }); }, focus() { this.el.focus(); }, blur() { this.el.blur(); } };
let query = '', onlySaved = false;
const hay = new Map();
const says = (text, terms) => terms.every(t => P.says(text, t));
/** Results keep full rows too: the pieces that are left are sized again for each column count. */
function pack(shelf, some) {
  if (!shelf.classList.contains('quilt')) return;
  const list = some || $$('.tile', shelf);
  for (const [key, cols] of [['c4', 4], ['c3', 3], ['c2', 2]]) {
    const sizes = some && some.length > 1 ? P.fitSizes(some.map(t => byId.get(t.dataset.id).size), cols) : null;
    list.forEach((t, i) => {
      const was = t.dataset['o' + key] || t.dataset[key], now = sizes ? sizes[i] : was;
      if (now === t.dataset[key]) return;
      t.dataset['o' + key] = was; t.dataset[key] = now;
    });
  }
}
// The other rooms may have what this one lacks. Their words are fetched the first time someone searches.
let wordsOf = null;
const overs = $$('.over'), overOn = () => overs.filter(o => !o.hidden);
function lookOver(terms, shown) {
  overs.forEach(o => { o.hidden = true; });
  if (!overs.length || !(terms.length || onlySaved)) return;
  if (!wordsOf) { wordsOf = fetch(BOOT.words).then(r => r.json()).then(all => { wordsOf = all; filter(); keepSeen(); }, () => { wordsOf = null; }); return; }
  if (wordsOf.then) return;
  for (const over of overs) {
    const next = BOOT.others.find(o => o.key === over.dataset.room), n = wordsOf[next.key].filter(([id, text]) => says(text, terms) && (!onlySaved || state.saved.includes(id))).length;
    if (!n) continue;
    $('.w', over).textContent = shown ? `${n} more` : `${n} ${n === 1 ? 'piece' : 'pieces'}`;
    $('.say > :last-child', over).textContent = `in ${next.name}.`;
    $('b', over).textContent = n === 1 ? 'Show it' : 'Show them';
    over.href = next.path + '?' + new URLSearchParams({ ...(terms.length ? { q: find.value.trim() } : {}), ...(onlySaved ? { saved: 1 } : {}) });
    over.style.cssText = next.tone; over.hidden = false;
    if (!shown) $('#empty').hidden = true;
  }
}
/** A shorter page can leave the results above the screen. */
const keepSeen = () => { if (query && (overOn().pop() || $('#wall')).getBoundingClientRect().bottom < innerHeight / 2) topOf().scrollIntoView(); };
function filter() {
  query = find.value.trim().toLowerCase(); $('.find').classList.toggle('has', !!find.value);
  const terms = query.split(/\s+/).filter(Boolean); let shown = 0;
  for (const [id, tile] of tiles) {
    const piece = byId.get(id);
    if (!hay.has(id) && piece) hay.set(id, [piece.name, P.callOf(piece), piece.about, ...piece.tags, tile.closest('.shelf').dataset.find].join(' ').toLowerCase());
    const text = hay.get(id) || $('h3', tile).textContent.toLowerCase();
    const ok = says(text, terms) && (!onlySaved || state.saved.includes(id));
    tile.hidden = !ok; if (ok) shown++;
  }
  const narrowed = terms.length > 0 || onlySaved;
  $('#wall').classList.toggle('narrowed', narrowed); $('#wall').classList.toggle('none', !shown); $('#wall').classList.toggle('solo', narrowed && shown === 1);
  $$('.shelf').forEach(s => {
    const on = $$('.tile:not([hidden])', s); s.hidden = !on.length; s.classList.toggle('lone', narrowed && on.length === 1);
    pack(s, narrowed ? on : null);
  });
  $('#empty').hidden = shown > 0; $('#emptyq').textContent = find.value.trim() ? '“' + find.value.trim() + '”' : 'something saved';
  lookOver(terms, shown);
  document.body.classList.toggle('looking', narrowed); $('#found').hidden = !narrowed || !shown; markNow();
  $('#foundSay').textContent = `${shown} ${shown === 1 ? 'piece' : 'pieces'} ${terms.length ? 'for “' + find.value.trim() + '”' : 'saved'}`;
  $('#status').textContent = narrowed ? `${shown} ${shown === 1 ? 'piece' : 'pieces'}${overOn().map(o => ', ' + $('.say', o).textContent.replace(/\.$/, '')).join('')}` : '';
  const url = new URL(location.href); if (query) url.searchParams.set('q', find.value.trim()); else url.searchParams.delete('q');
  if (!bench.open && url.href !== location.href) history.replaceState(history.state, '', url);
  renderDock(); front.next = undefined; lookFront();
}
let findTimer = 0;
boxes.forEach(box => box.addEventListener('input', () => { find.value = box.value; clearTimeout(findTimer); findTimer = setTimeout(() => whenReady(() => {
  const was = query; filter(); if (query && !was && $('#wall').getBoundingClientRect().top > 160) topOf().scrollIntoView(); else keepSeen(); }), 60); }));
for (const form of ['.find', '.find-wide']) $(form).addEventListener('submit', e => { e.preventDefault(); find.blur(); $('#wall').scrollIntoView(); });
$('.find').addEventListener('click', () => find.focus());
for (const id of ['#clear', '#foundClear']) $(id).addEventListener('click', () => { find.value = ''; onlySaved = false; filter(); if (wide.matches) scrollTo(0, 0); });
addEventListener('keydown', e => {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.composedPath()[0] || {}).tagName || '');
  if (bench.open) {
    if (!typing && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !(e.target.closest && e.target.closest('[role=radiogroup]'))) { e.preventDefault(); step(e.key === 'ArrowRight' ? 1 : -1); }
  } else if (e.key === '/' && !typing) { e.preventDefault(); find.focus(); }
  else if (e.key === 'Escape' && document.activeElement === find.el && find.value) { find.value = ''; filter(); }
});

// ── The whole wall ─────────────────────────────────────────────────────────
const dock = $('#dock'), dockWall = $('#dockWall');
const TINTS = [['Cobalt', '#2034cb'], ['Coral', '#ff5a36'], ['Pine', '#1b7a55'], ['Plum', '#8a2f5c'], ['Honey', '#f2b01e']];
function renderDock() {
  const had = dockWall.contains(document.activeElement) ? document.activeElement.dataset.k : null;
  dockWall.innerHTML = `<div role="radiogroup" aria-label="One color for every piece">` +
    [['Every piece in its own colors', 'orig'], ...TINTS].map(([n, c]) => `<button class="dot${c === 'orig' ? ' orig' : ''}" type="button" role="radio" data-k="${c}" aria-label="${n}" title="${n}"${c === 'orig' ? '' : ` style="--c:${c}"`}><i></i></button>`).join('') + '</div>' +
    `<button class="tool" type="button" data-k="pause" aria-label="${quiet() ? 'Play motion' : 'Pause motion'}" title="${quiet() ? 'Play motion' : 'Pause motion'}">${icon(quiet() ? 'play' : 'pause')}<span>${quiet() ? 'Play motion' : 'Pause motion'}</span></button>` +
    `<button class="tool" type="button" data-k="saved" aria-pressed="${onlySaved}" aria-label="Show saved pieces (${state.saved.length})" title="Saved pieces">${icon('save')}<span>Saved pieces</span><b>${state.saved.length || ''}</b></button>`;
  markDots(); renderMine();
  const still = $('#openStill'); still.innerHTML = icon(quiet() ? 'play' : 'pause'); still.setAttribute('aria-label', quiet() ? 'Play motion' : 'Pause motion'); still.title = quiet() ? 'Play motion' : 'Pause motion';
  if (had) { const el = dockWall.querySelector(`[data-k="${had}"]`); if (el) el.focus({ preventScroll: true }); }
}
function markDots() { const now = state.tint || 'orig', dots = $$('.dot', dockWall), any = dots.some(d => d.dataset.k === now); dots.forEach((d, i) => { const on = d.dataset.k === now; d.setAttribute('aria-checked', String(on)); d.tabIndex = on || !any && !i ? 0 : -1; }); }
const flipMotion = () => { state.paused = !quiet(); applyAll(); save(); renderDock(); };
$('#openStill').addEventListener('click', flipMotion);
dockWall.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const k = b.dataset.k;
  if (k === 'pause') return flipMotion();
  if (k === 'saved') {
    if (!onlySaved && !state.saved.some(id => tiles.has(id))) return toast('Nothing saved yet. Open a piece and press the bookmark.');
    onlySaved = !onlySaved; return whenReady(() => { filter(); if (onlySaved) $('#wall').scrollIntoView(); });
  }
  paintAll(k === 'orig' ? null : k);
});
/** One color for all of it, the piece in the sentence and the one in front of you included. */
function paintAll(color) {
  for (const piece of new Set([open.piece, byId.get(front.id)])) {
    const mine = piece && state.edits[piece.id]; if (!mine) continue;
    paintKeys(piece).forEach(k => { delete mine[k]; }); if (!Object.keys(mine).length) delete state.edits[piece.id];
  }
  stopShow(); state.tint = color; markDots(); if (open.view) open.view.apply(); previews.forEach((v, id) => { v.apply(); dressTile(id); }); syncSays(); save();
}
/** What you saved is a shelf of its own on a phone, once there is something in it. A desktop has it at the side. */
function renderMine() {
  const n = state.saved.filter(id => tiles.has(id)).length; let b = $('.mine', cats);
  if (!n && !onlySaved) { if (b) b.remove(); return; }
  if (!b) { b = Object.assign(document.createElement('button'), { type: 'button', className: 'mine' }); b.dataset.k = 'saved'; cats.prepend(b); b.addEventListener('click', () => { onlySaved = !onlySaved; whenReady(() => { filter(); topOf().scrollIntoView(); cats.scrollTo({ left: 0 }); }); }); }
  b.textContent = onlySaved ? 'Show all' : `Saved ${n}`; b.setAttribute('aria-pressed', String(onlySaved)); b.classList.toggle('on', onlySaved);
}
function arrows(e) {
  if (!/^Arrow/.test(e.key) || e.target.getAttribute('role') !== 'radio') return;
  const set = $$('[role=radio]', e.target.closest('[role=radiogroup]')), next = set[(set.indexOf(e.target) + (/Right|Down/.test(e.key) ? 1 : -1) + set.length) % set.length];
  e.preventDefault(); e.stopPropagation(); next.focus(); next.click();
}
dockWall.addEventListener('keydown', arrows);
$('#sideTools').append(dockWall);
wide.addEventListener('change', () => { hidePop(); find.value = boxes[wide.matches ? 0 : 1].value; watchShelves(); fitOpen(); lookFront(); if (bench.piece) { bench.fitted = null; renderPanel(); } });

// ── The piece in front of you ──────────────────────────────────────────────
/** On a phone the dock belongs to the piece you are looking at. It wears that piece's colors, says its name, and
    can do what the tile cannot: try another color on it right there, keep it, or open it. */
const front = { id: null, next: null, timer: 0, x: 0, frame: 0, dir: 1, y: scrollY };
const dockDots = $('.dock-dots', dock), away = new Set();
function findFront() {
  const line = innerHeight * .46; let best = null, least = innerHeight * .3;
  for (const [id, tile] of tiles) {
    if (!tile.seen || tile.hidden) continue;
    const r = tile.getBoundingClientRect(), miss = Math.max(0, r.top - line, line - r.bottom);
    // Two pieces side by side: the one nearer the thumb that is scrolling.
    const far = miss + Math.abs((r.top + r.bottom) / 2 - line) * .2 + Math.abs((r.left + r.right) / 2 - (front.x || innerWidth / 4)) * .1;
    if (far < least) { least = far; best = id; }
  }
  return best;
}
function lookFront() {
  if (front.frame || wide.matches) return;
  front.frame = requestAnimationFrame(() => {
    front.frame = 0; if (bench.open) return;
    if (scrollY !== front.y) { front.dir = scrollY > front.y ? 1 : -1; front.y = scrollY; }
    const id = away.size ? null : findFront();
    if (id === front.next) return; front.next = id; clearTimeout(front.timer);
    // A piece that only flies past does not get a word in.
    front.timer = setTimeout(() => setFront(front.next), front.id && id ? 90 : 0);
  });
}
function setFront(id) {
  const piece = byId.get(id);
  if (front.id !== id) { const was = tiles.get(front.id); if (was) was.classList.remove('now'); openColors(false); }
  if (!piece) { front.id = null; dock.classList.add('away'); return; }
  const fresh = front.id !== id; front.id = id; tiles.get(id).classList.add('now');
  dock.hidden = false; if (fresh) sayFront(piece); wearDock(); void dock.offsetWidth; dock.classList.remove('away');
}
function sayFront(piece) {
  const shelf = tiles.get(piece.id).closest('.shelf'), list = $$('.tile:not([hidden])', shelf), roll = $('.roll', dock), old = $$('.roll>span', dock);
  const now = document.createElement('span'); now.innerHTML = `<b>${esc(piece.name)}</b><small>${list.indexOf(tiles.get(piece.id)) + 1} of ${list.length} in ${esc(catLinks.get(shelf.id).textContent)}</small>`;
  roll.style.setProperty('--d', front.dir); old.forEach(el => { el.className = 'bye'; setTimeout(() => el.remove(), 260); });
  if (old.length) { now.className = 'come'; } roll.append(now); if (old.length) { void now.offsetWidth; now.className = ''; }
  $('.dock-name', dock).setAttribute('aria-label', `Open ${piece.name}`); $('.dock-piece .go', dock).setAttribute('aria-label', `Edit ${piece.name}`);
}
const paintKeys = piece => [P.mainOf(piece), P.accentOf(piece), P.baseOf(piece)].filter(Boolean).map(c => c.var);
/** The dock in the colors of the piece, whatever changed them. */
function wearDock() {
  const piece = byId.get(front.id); if (!piece) return;
  const main = P.mainOf(piece), ground = groundOf(piece), kept = state.saved.includes(piece.id), saver = $('[data-do=save]', dock), paint = $('#dockPaint');
  tone(dock, ground); paint.hidden = !main;
  if (saver.kept !== kept) { saver.kept = kept; saver.innerHTML = icon('save'); saver.setAttribute('aria-pressed', String(kept)); }
  saver.setAttribute('aria-label', `Save ${piece.name}`);
  if (!main) return;
  const now = P.valueOf(main, valuesOf(piece)).toLowerCase(), own = main.value.toLowerCase();
  paint.style.setProperty('--c', now); paint.setAttribute('aria-label', `Try a color on ${piece.name}`);
  const list = [own, ...TINTS.map(t => t[1]).filter(c => P.gap(c, ground) >= .2 && P.gap(c, own) >= .1)], key = list.join();
  if (dockDots.key !== key) { dockDots.key = key; dockDots.innerHTML = list.map((c, i) => `<button class="dot" type="button" role="radio" data-k="${c}" style="--c:${c}" aria-label="${i ? TINTS.find(t => t[1] === c)[0] : 'Its own color'}"><i></i></button>`).join(''); }
  const dots = $$('.dot', dockDots), any = list.includes(now); dots.forEach((d, i) => { const on = d.dataset.k === now; d.setAttribute('aria-checked', String(on)); d.tabIndex = on || !any && !i ? 0 : -1; });
  const all = $('[data-do=all]', dock), whole = !!state.tint && now === state.tint.toLowerCase();
  $('.txt', all).textContent = whole ? 'Undo all' : 'Use on all'; all.whole = whole; all.color = now; all.disabled = !whole && now === own && !state.tint;
}
function openColors(on) {
  if (dock.classList.contains('painting') === on) return;
  dock.classList.toggle('painting', on); $('#dockPaint').setAttribute('aria-expanded', String(on));
  $('.dock-piece', dock).inert = on; $('.dock-colors', dock).inert = !on;
}
/** One color on this one piece, with the second color that suits it. */
function paintFront(color) {
  const piece = byId.get(front.id), main = P.mainOf(piece), edit = { ...(state.edits[piece.id] || {}) }, keys = paintKeys(piece);
  keys.forEach(k => { delete edit[k]; });
  const plain = (shared(piece)[main.var] || main.value).toLowerCase();
  if (color !== plain) { const set = color === main.value.toLowerCase() ? Object.fromEntries(piece.controls.filter(c => keys.includes(c.var)).map(c => [c.var, c.value])) : shared(piece, color); keys.forEach(k => { if (k in set) edit[k] = set[k]; }); }
  if (Object.keys(edit).length) state.edits[piece.id] = edit; else delete state.edits[piece.id];
  applyPiece(piece.id); if (open.piece.id === piece.id) syncSays(); else wearDock(); save();
}
dock.addEventListener('click', e => {
  const b = e.target.closest('button'), piece = byId.get(front.id); if (!b || !piece) return;
  if (b.id === 'dockPaint') return openColors(!dock.classList.contains('painting'));
  if (b.classList.contains('dot')) return paintFront(b.dataset.k);
  switch (b.dataset.do) {
    case 'open': return whenReady(() => openBench(piece.id, { push: true, from: e.detail ? tiles.get(piece.id) : null }));
    case 'save': {
      const has = state.saved.includes(piece.id); state.saved = has ? state.saved.filter(id => id !== piece.id) : [...state.saved, piece.id];
      renderDock(); wearDock(); save(); $('#status').textContent = has ? 'Removed from saved' : 'Saved'; return; }
    case 'all': paintAll(b.whole ? null : b.color); $('#status').textContent = b.whole ? 'Every piece wears this color' : 'Every piece is in its own colors again';
  }
});
dock.addEventListener('keydown', e => { if (e.key === 'Escape' && dock.classList.contains('painting')) { e.preventDefault(); openColors(false); $('#dockPaint').focus(); } else arrows(e); });
$('#wall').addEventListener('pointerdown', e => { front.x = e.clientX; }, { passive: true });
addEventListener('scroll', lookFront, { passive: true }); addEventListener('resize', lookFront);
whenReady(lookFront);
// It comes when the big copy button leaves, and steps aside for the last page.
const dockWatch = (el, margin) => el && new IntersectionObserver(([e]) => { e.isIntersecting ? away.add(el) : away.delete(el); lookFront(); }, { rootMargin: margin }).observe(el);
dockWatch($('#openCopy'), '0px'); dockWatch($('.close'), '0px 0px -12% 0px'); dockWatch($('.foot'), '0px');

// ── Editor ─────────────────────────────────────────────────────────────────
const bench = { el: $('#bench'), open: false, piece: null, view: null, key: null };
const baseTitle = BOOT.title;

let running = null;
/** Pairs are [name, element now, function that finds it afterwards]. */
function morph(pairs, change) {
  if (running) running.skipTransition();
  if (!document.startViewTransition || calm.matches || !pairs) return void change();
  const ends = [];
  pairs.forEach(([name, el]) => { el.style.viewTransitionName = name; });
  const run = running = document.startViewTransition(() => { pairs.forEach(([, el]) => { el.style.viewTransitionName = ''; }); change(); pairs.forEach(([name, , to]) => { const el = to(); if (el) { el.style.viewTransitionName = name; ends.push(el); } }); });
  run.finished.finally(() => { ends.forEach(el => { el.style.viewTransitionName = ''; }); if (running === run) running = null; });
  run.ready.catch(() => {}); run.updateCallbackDone.catch(() => {});
}
function openBench(id, { push = false, from = null } = {}) {
  const piece = byId.get(id); if (!piece) return;
  hidePop(); stopShow(); document.documentElement.style.setProperty('--vt', groundOf(piece));
  if (push) history.pushState({ piece: id, wall: true }, '', `${BOOT.base}/${id}`);
  const inner = from && $('.stage', from); bench.top = !!from && open.stage.contains(from);
  morph(from && (inner ? [['bench', from, () => bench.el], ['piece', inner, () => $('.bench-stage', bench.el)]] : [['piece', from, () => $('.bench-stage', bench.el)]]), () => {
    if (!bench.open) buildBench();
    fillBench(piece);
    if (!bench.open) {
      bench.el.removeAttribute('open'); bench.opening = true; bench.el.showModal(); bench.opening = false; bench.open = true;
      document.body.classList.add('benched');
      // The wall keeps moving until the editor has covered it.
      setTimeout(() => { if (bench.open) { previews.forEach(v => v.show(false)); if (open.view) open.view.show(false); } }, 340);
      bench.el.append($('#status'));
    }
    syncBench(); $('.bench-name', bench.el).focus({ preventScroll: true });
  });
}
function closeBench(fromHistory, still) {
  if (!bench.open) return;
  if (!fromHistory) {
    if (history.state && history.state.wall) return void history.back();
    history.replaceState(null, '', BOOT.home + (query ? '?q=' + encodeURIComponent(find.value.trim()) : ''));
  }
  document.documentElement.style.setProperty('--vt', groundOf(bench.piece));
  const tile = tiles.get(bench.piece.id), shown = tile && !tile.hidden, top = bench.top && open.seen;
  if (shown && !top) { const r = tile.getBoundingClientRect(); if (r.bottom < 100 || r.top > innerHeight - 180) tile.scrollIntoView({ block: 'center' }); }
  morph(!still && (top ? [['piece', $('.bench-stage', bench.el), () => strip ? strip.mid() : open.stage]] : shown && [['bench', bench.el, () => tile], ['piece', $('.bench-stage', bench.el), () => $('.stage', tile)]]), () => {
    const id = bench.piece.id;
    bench.view.end(); bench.view = null; bench.piece = null; bench.open = false;
    $('#wall').prepend($('#status')); document.body.append($('#toast'));
    bench.el.close(); bench.el.textContent = ''; document.body.classList.remove('benched'); document.title = baseTitle;
    tiles.forEach((t, key) => { const v = previews.get(key); if (v) v.show(!!t.seen); });
    if (open.view) open.view.show(open.seen); setPick(id); if (open.stale && open.seen) fillOpen(true); front.next = undefined; lookFront(); wearDock();
    if (top) $('.w', open.say).focus({ preventScroll: true }); else if (shown) $('h3 a', tile).focus({ preventScroll: true });
  });
}
function step(by) {
  const list = order.filter(id => !tiles.get(id).hidden), at = list.indexOf(bench.piece.id);
  const id = list[(at + by + list.length) % list.length]; if (id) whenReady(() => { bench.key = null; goTo(id); $('#status').textContent = P.callOf(byId.get(id)); });
}
function goTo(id) {
  if (!byId.has(id) || id === bench.piece.id) return;
  history.replaceState({ ...(history.state || {}), piece: id }, '', `${BOOT.base}/${id}`); fillBench(byId.get(id)); syncBench(); $('.bench-in', bench.el).scrollTop = bench.el.scrollTop = 0;
}
/** The frame is drawn once per visit, so going to the next piece keeps your place and focus. */
function buildBench() {
  bench.key = null;
  bench.el.innerHTML = `<i class="lid" aria-hidden="true"></i><i class="lid low" aria-hidden="true"></i><div class="bench-stage"></div><div class="bench-panel"><div class="bench-in"><div class="bench-head"><p class="bench-title"></p><p class="bench-sub"></p></div><p class="cue">Your prompt</p><h1 class="bench-name" tabindex="-1"></h1><p class="bench-about"></p>` +
    `<div class="code"><div><pre tabindex="0" aria-label="Everything you copy"></pre></div></div><p class="fine"></p></div>` +
    `<div class="tray"><div class="ctl-head"><span id="trayName"></span><button class="text-btn" type="button" data-do="reset">Start over</button></div><div id="trayBody"></div></div>` +
    `<div class="as"><div class="seg" role="radiogroup" aria-label="Copy it as">${[['prompt', 'Prompt'], ['html', 'HTML'], ['react', 'React']].map(([v, n]) => `<label><input type="radio" name="format" value="${v}"${state.format === v ? ' checked' : ''}><span>${n}</span></label>`).join('')}</div><button class="text-btn" type="button" data-do="look" aria-expanded="false">Read it first</button></div>` +
    `<div class="act"><button class="go main" type="button" data-do="copy"><span class="txt"></span></button><button class="side" type="button" data-do="save">${icon('save')}</button><button class="side" type="button" data-do="send" aria-label="Send it to your AI tool" title="Send it to your AI tool" aria-haspopup="menu" aria-controls="send">${icon('send')}</button></div></div>` +
    `<div class="bench-top"><button class="round" type="button" data-do="prev" aria-label="Previous piece">${icon('prev')}</button><button class="round" type="button" data-do="next" aria-label="Next piece">${icon('next')}</button><button class="round" type="button" data-do="share" aria-label="Copy a link to your version" title="Copy a link to your version">${icon('link')}</button><button class="round" type="button" data-do="close" aria-label="Back to the wall">${icon('close')}</button></div>`;
}
function fillBench(piece) {
  if (bench.view) bench.view.end();
  bench.piece = piece; document.title = `${piece.name}: animated component by Regent Studio`;
  const stage = $('.bench-stage', bench.el), host = hostFor(piece); host.removeAttribute('aria-hidden');
  bench.el.classList.toggle('real', !!piece.phone); bench.el.style.setProperty('--tall', piece.phone ? piece.phone[1] : 0);
  stage.textContent = ''; stage.append(host);
  if (bench.open) { stage.classList.remove('in'); void stage.offsetWidth; stage.classList.add('in'); }
  bench.view = new Preview(piece, host, true);
  renderPanel();
}
const changedKeys = piece => { const v = valuesOf(piece); return Object.keys(v).filter(k => { const c = piece.controls.find(x => P.keyOf(x) === k); return c && String(v[k]).toLowerCase() !== String(c.value).toLowerCase(); }); };
function renderPanel() {
  const piece = bench.piece;
  const main = P.mainOf(piece), known = k => k === '@piece' || k === '@ground' && !piece.fill && !piece.melt || piece.controls.some(c => P.keyOf(c) === k);
  if (!bench.key || !known(bench.key)) bench.key = main ? main.var : '@piece';
  const name = $('.bench-name', bench.el); name.style.setProperty('--len', P.plain(P.sentence(piece, valuesOf(piece), groundOf(piece))).length);
  $('.bench-about', bench.el).textContent = piece.about + ' ' + piece.motion;
  $('.bench-title', bench.el).textContent = piece.name; $('.bench-sub', bench.el).textContent = piece.about;
  $('.fine', bench.el).innerHTML = `${piece.credit ? `Based on work by <a href="${esc(piece.credit.url)}" target="_blank" rel="noopener">${esc(piece.credit.by)}</a>, ${esc(piece.credit.license || 'MIT')} License. The credit stays in the code you copy.` : 'Drawn by Regent Studio. Free to use on any site.'} The code comes along with the sentence, so it works in Claude, ChatGPT, Cursor, Lovable and v0.`;
  const saved = state.saved.includes(piece.id), side = $('[data-do=save]', bench.el); side.setAttribute('aria-pressed', String(saved)); side.setAttribute('aria-label', 'Save this piece'); side.title = 'Save';
  // Only the control for the word you chose is on show.
  const keys = [...(main ? [main.var] : []), ...piece.controls.map(P.keyOf).filter(k => !main || k !== main.var), ...(piece.fill || piece.melt ? [] : ['@ground'])];
  $('#trayBody').innerHTML = keys.map(k => picker('bench', k)).join('') + (bench.key === '@piece' ? picker('bench', '@piece') : '');
  showTray(); syncBench();
}
function showTray() {
  const piece = bench.piece, key = bench.key, c = piece.controls.find(x => P.keyOf(x) === key);
  // A desktop has room for all of them, each under its own name. A phone shows the one for the word you chose.
  $$('#trayBody>.ctl').forEach(row => {
    const k = row.dataset.key, own = piece.controls.find(x => P.keyOf(x) === k);
    row.hidden = wide.matches ? false : k !== key; row.classList.toggle('on', k === key);
    if (!$('.ctl-name', row)) row.insertAdjacentHTML('afterbegin', `<p class="ctl-name">${k === '@piece' ? 'Pick another piece' : k === '@ground' ? 'Background' : esc(own.label)}</p>`);
  });
  $('#trayName').textContent = key === '@piece' ? 'Pick another piece' : key === '@ground' ? 'Background' : c.label;
  $$('.bench-name .w', bench.el).forEach(w => w.classList.toggle('on', w.dataset.w === key));
  const row = rowOf(key); if (row) showPicked(row, 50);
}
const rowOf = key => $(`#trayBody>.ctl[data-key="${CSS.escape(key)}"]`);
function selectWord(key, byKey) {
  bench.key = key;
  if (key === '@piece') { kind = null; const old = $('#trayBody [data-key="@piece"]'); if (old) old.remove(); $('#trayBody').insertAdjacentHTML('beforeend', picker('bench', '@piece')); }
  showTray(); const row = rowOf(key); syncField(row, 'bench');
  if (wide.matches) row.scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' });
  const text = $('.txt-in', row); if (text) { text.focus({ preventScroll: true }); text.select(); }
  else if (byKey) { const first = $('[role=radio][aria-checked=true],input:not([type=color])', row); if (first) first.focus({ preventScroll: true }); }
}
const MARK_IN = '\u0001', MARK_OUT = '\u0002';
function currentText(values) {
  const piece = bench.piece;
  return state.format === 'html' ? P.code(piece, values) : state.format === 'react' ? P.react(piece, values) : P.prompt(piece, values, groundOf(piece));
}
let codeFrame = 0;
/** The sentence answers in the same moment. The long text under it can wait one frame. */
/** The whole sentence stays in view. The stylesheet guesses a size; this measures it and steps down if it has to. */
function fitSentence(again) {
  const box = $('.bench-in', bench.el), name = $('.bench-name', bench.el), free = box.clientHeight - 54; if (wide.matches) { name.style.fontSize = ''; return; } if (free < 60) return;
  if (again || bench.fitted !== bench.piece.id) name.style.fontSize = '';
  bench.fitted = bench.piece.id;
  const floor = innerWidth < 700 ? 21 : 24;
  for (let i = 0, px = parseFloat(getComputedStyle(name).fontSize); i < 7 && px > floor && name.offsetHeight > free; i++) {
    px = Math.max(floor, Math.floor(px * Math.min(.97, Math.sqrt(free / name.offsetHeight)))); name.style.fontSize = px + 'px';
  }
}
function syncBench() {
  if (!bench.piece) return;
  const piece = bench.piece, values = valuesOf(piece), ground = bench.view && bench.view.own || groundOf(piece), name = $('.bench-name', bench.el); if (!name) return;
  tone(bench.el, ground); $('meta[name=theme-color]').content = ground;
  sayInto(name, P.sentence(piece, values, ground), piece, values, ground); fitSentence();
  $$('.w', name).forEach(w => w.classList.toggle('on', w.dataset.w === bench.key));
  $$('#trayBody>.ctl:not([hidden])').forEach(row => { if (!row.contains(document.activeElement)) syncField(row, 'bench'); });
  $('[data-do=reset]', bench.el).disabled = !Object.keys(state.edits[piece.id] || {}).length && !state.grounds[piece.id];
  if (!codeFrame) codeFrame = requestAnimationFrame(renderCode);
}
function renderCode() {
  codeFrame = 0; if (!bench.piece) return;
  const piece = bench.piece, values = valuesOf(piece), marked = { ...values }, pre = $('.code pre', bench.el), main = $('.act .main', bench.el);
  changedKeys(piece).forEach(k => { marked[k] = MARK_IN + values[k] + MARK_OUT; });
  pre.innerHTML = esc(currentText(marked)).replaceAll(MARK_IN, '<mark>').replaceAll(MARK_OUT, '</mark>');
  pre.classList.toggle('wrapped', state.format === 'prompt');
  const label = { prompt: 'Copy the prompt', html: 'Copy the HTML', react: 'Copy the React code' }[state.format];
  if (!main.classList.contains('done')) $('.txt', main).textContent = label;
  labels.set(main, label);
}
/** This piece with your changes: the page (''), its markdown ('.md') or its install file ('r/', '.json'). */
function addressOf(piece, end = '', from = '', origin = location.origin) {
  const url = new URL(`${BOOT.base}/${from}${piece.id}${end}`, origin), values = valuesOf(piece);
  changedKeys(piece).forEach(k => url.searchParams.set(k.replace(/^--/, ''), String(values[k]).replace(/^#/, '')));
  return url.href;
}
/** Where a sentence can be sent: the address, what may follow it, and how long the whole text may be once encoded
    (0: always send the short version, which links to the code). Only some of these are documented, so check them now and then. */
const SEND_TO = [
  ['Claude', 'https://claude.ai/new?q=', '', 0],
  ['ChatGPT', 'https://chatgpt.com/?q=', '&disable_auto_send', 30000],
  ['Lovable', 'https://lovable.dev/#prompt=', '', 50000],
  ['v0', 'https://v0.app/?q=', '', 30000],
  ['Bolt', 'https://bolt.new/?prompt=', '', 30000],
  ['Cursor', 'https://cursor.com/link/prompt?text=', '', 0]
];
const send = $('#send');
function openSend(button) {
  const piece = bench.piece, item = addressOf(piece, '.json', 'r/', BOOT.origin), whole = encodeURIComponent(promptText(piece));
  const short = encodeURIComponent(`${P.plain(P.sentence(piece, valuesOf(piece), groundOf(piece)))}\n\nThe exact code, with my settings in it, is at ${addressOf(piece, '.md', '', BOOT.origin)}\nUse that code as the source of truth and keep its proportions, colors and timing. If you cannot open the link, ask me to paste the code. It is on my clipboard.`);
  send.innerHTML = SEND_TO.map(([name, to, end, room]) => `<a role="menuitem" href="${esc(to + (whole.length < room ? whole : short) + end)}" target="_blank" rel="noopener">Open in ${name}${icon('out')}</a>`).join('') + `<button role="menuitem" type="button" data-copy="${esc(`npx shadcn@latest add "${item}"`)}"><span class="txt">Copy the install command</span></button>`;
  bench.el.append(send); // a dialog hides everything outside itself
  if (!send.showPopover) return void send.toggleAttribute('open');
  send.showPopover();
  const b = button.getBoundingClientRect(), w = send.offsetWidth, h = send.offsetHeight;
  send.style.left = Math.max(8, Math.min(innerWidth - w - 8, b.right - w)) + 'px'; send.style.top = Math.max(8, b.top - h - 10) + 'px';
  $('a', send).focus({ preventScroll: true });
}
send.addEventListener('keydown', e => {
  const items = $$('[role=menuitem]', send), i = items.indexOf(document.activeElement), to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
  if (to === undefined) return; e.preventDefault(); items[(to + items.length) % items.length].focus();
});
send.addEventListener('click', e => {
  const b = e.target.closest('[data-copy]');
  if (b) copy(b.dataset.copy, b, 'Install command copied').then(ok => ok && setTimeout(() => { if (send.hidePopover && send.matches(':popover-open')) send.hidePopover(); }, 900));
  else if (e.target.closest('a')) {
    // The tool may open with an empty box, so the whole prompt is on the clipboard as well.
    if (navigator.clipboard) navigator.clipboard.writeText(promptText(bench.piece)).then(() => toast('Copied too, in case the box opens empty.'), () => {});
    if (send.hidePopover) send.hidePopover();
  }
});
$('#ai').addEventListener('click', e => { const b = e.target.closest('[data-line]'); if (b) copy($(`[data-for="${$('#ai input:checked').value}"] code`).textContent, b, 'Copied'); });

bench.el.addEventListener('input', e => {
  if (e.target.name === 'format') { state.format = e.target.value; flash($('.act .main', bench.el), false); renderCode(); $('.code pre', bench.el).scrollTop = 0; return save(); }
  onField(e, 'bench');
});
bench.el.addEventListener('keydown', arrows);
bench.el.addEventListener('cancel', e => { e.preventDefault(); closeBench(); });
bench.el.addEventListener('click', e => {
  if (onFieldClick(e, 'bench')) return;
  const b = e.target.closest('[data-do]'); if (!b) return;
  const piece = bench.piece;
  switch (b.dataset.do) {
    case 'close': return closeBench();
    case 'prev': return step(-1);
    case 'next': return step(1);
    case 'look': { const on = $('.code', bench.el).classList.toggle('open'); b.setAttribute('aria-expanded', String(on)); b.textContent = on ? 'Hide it' : 'Read it first'; const box = $('.code', bench.el), pane = $('.bench-in', bench.el); pane.scrollTo({ top: on ? box.offsetTop - pane.offsetTop - 12 : 0, behavior: calm.matches || !e.detail ? 'auto' : 'smooth' }); return; }
    case 'copy': return void copy(currentText(valuesOf(piece)), b, { prompt: 'Prompt copied', html: 'HTML copied', react: 'React component copied' }[state.format], state.format === 'prompt' ? 'Copied. Now paste it.' : 'Copied');
    case 'save': {
      const has = state.saved.includes(piece.id); state.saved = has ? state.saved.filter(id => id !== piece.id) : [...state.saved, piece.id];
      b.setAttribute('aria-pressed', String(!has)); renderDock(); save(); return void ($('#status').textContent = has ? 'Removed from saved' : 'Saved'); }
    case 'share': {
      return void copy(addressOf(piece), b, 'Link copied').then(ok => ok && toast('Link copied. It opens your version.')); }
    case 'send': return void openSend(b);
    case 'reset': {
      const id = piece.id, before = { edits: state.edits[id], ground: state.grounds[id] };
      delete state.edits[id]; delete state.grounds[id]; applyPiece(id); syncSays(); $$('#trayBody>.ctl').forEach(r => syncField(r, 'bench')); save();
      return toast('Back to the original.', 'Undo', () => { if (before.edits) state.edits[id] = before.edits; if (before.ground) state.grounds[id] = before.ground; applyPiece(id); syncSays(); if (bench.piece && bench.piece.id === id) $$('#trayBody>.ctl').forEach(r => syncField(r, 'bench')); save(); }); }
  }
});
// Edge swipes and the Back button both land here.
addEventListener('popstate', e => {
  const id = (location.pathname.match(/\/studio\/assets\/([a-z0-9-]+)$/) || [])[1];
  if (id && byId.has(id)) { if (!bench.open) openBench(id); else if (bench.piece.id !== id) { fillBench(byId.get(id)); syncBench(); } } else closeBench(true, e.hasUAVisualTransition);
});

addEventListener('resize', () => { if (bench.open) fitSentence(true); else fitOpen(); });
if (document.fonts) document.fonts.ready.then(() => { if (!bench.open) fitOpen(); });

// ── Start ──────────────────────────────────────────────────────────────────
markShelf(null); renderDock(); document.body.classList.toggle('still', quiet());
if (strip) { strip.lay(); whenReady(() => { let most = 0; for (const p of byId.values()) most = Math.max(most, P.plain(P.lead(p, valuesOf(p), groundOf(p))).length); open.el.style.setProperty('--len', most); strip.lay(); }); } else if (!BOOT.piece) fillOpen(); else open.stale = true;
syncSays();
const params = new URLSearchParams(location.search);
if (BOOT.piece) {
  const piece = BOOT.piece, given = {};
  piece.controls.forEach(c => { const name = P.keyOf(c).replace(/^--/, ''); if (params.has(name)) given[P.keyOf(c)] = c.type === 'color' ? '#' + params.get(name) : params.get(name); });
  const from = P.clean(piece, given);
  if (Object.keys(from).length) { state.edits[piece.id] = from; save(); history.replaceState(history.state, '', location.pathname); }
  document.body.classList.add('benched'); openBench(piece.id);
} else {
  if (params.get('q') || params.has('saved')) { find.value = (params.get('q') || '').slice(0, 60); onlySaved = params.has('saved'); whenReady(filter); }
  if (BOOT.missing) { history.replaceState(null, '', BOOT.home); toast('That piece is not here any more. This is the whole library.'); }
  // Coming back part way down the wall, the sentence still holds the piece you had.
  ready.then(() => { if (state.pick && scrollY > innerHeight / 2) setPick(state.pick); }, () => {});
  playShow();
}
})();
