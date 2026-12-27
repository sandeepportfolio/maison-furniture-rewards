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
const { icon } = P;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const small = matchMedia('(max-width: 699px)');
const lying = matchMedia('(max-width: 999.98px) and (max-height: 480px)'); // a phone on its side
const wide = matchMedia('(min-width: 1000px)'); // the desktop frame: a side bar and a search on top
const beside = matchMedia('(min-width: 860px), (min-width: 600px) and (max-height: 560px)'); // room for the editor's panel beside the piece
/** A piece pressing its own button to show what it does. The tile around it must not take that for a visitor: Safari even calls the click
    that a label passes on to its field a trusted one. And Chrome moves the focus to a field whose label is pressed, which scrolls the
    whole page to it, so there the field is pressed and not its label. */
let showing = false;
const showPress = el => { const label = el.closest('button,a,input') ? null : el.closest('label'); showing = true; try { (label && label.control || el).click(); } finally { showing = false; } };
/** Safari enlarges the finished picture of a part, so there most pieces are drawn large with `zoom` instead (see .sharp in app.css). Until version 26 it then gives
    the places inside them in the pixels from before the zoom, counted from the top of the page. The scripts of the pieces, and ours, want the ones on the screen.
    Newer ones give those by themselves, so it is measured once, at the first piece that needs it. */
if (CSS.supports('font', '-apple-system-body')) {
  const before = Element.prototype.getBoundingClientRect; let small;
  const measure = () => {
    const bit = document.createElement('i'); bit.style.cssText = 'position:absolute;width:9px;zoom:2'; document.body.append(bit); small = before.call(bit).width < 12; bit.remove();
    if (!small) Element.prototype.getBoundingClientRect = before; return small;
  };
  Element.prototype.getBoundingClientRect = function () {
    const r = before.call(this), host = this.ownerSVGElement ? null : this.getRootNode().host || this; // inside a drawing the zoom is taken out again
    const by = host && host.classList.contains('sharp') && (small ?? measure()) ? parseFloat(getComputedStyle(host).zoom) || 1 : 1;
    return by === 1 ? r : new DOMRect((r.x + scrollX) * by - scrollX, (r.y + scrollY) * by - scrollY, r.width * by, r.height * by);
  };
}
const HEX = /^#[0-9a-f]{6}$/i;
const REM = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
/** People press twice. The second half must not land on what the first one brought up in the same place: the logo under the cross, a color under "Customize".
    So whatever opens, closes or turns something over says `swapped`, and for a moment another press there counts for nothing. A panel that a press beside it
    shuts all the same is opened again by `again`. */
let byHand = false, lastPress = null, swap = null, second = false;
const swapped = again => { if (byHand && lastPress && performance.now() - lastPress.at < 1500) swap = { ...lastPress, at: performance.now(), again }; };
for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick']) addEventListener(type, e => {
  if (!e.isTrusted || type === 'click' && !e.detail) return;
  if (type === 'pointerdown') second = false;
  second ||= !!swap && performance.now() - swap.at < 450 && Math.hypot(e.clientX - swap.x, e.clientY - swap.y) < 24;
  if (!second) { if (type === 'pointerdown') lastPress = { x: e.clientX, y: e.clientY, at: performance.now() }; return; }
  e.stopImmediatePropagation(); if (!type.startsWith('pointer')) e.preventDefault();
  if (type === 'click' && swap.again) swap.again();
}, true);
/** Was the last thing a press, and not a key? Then the focus moves along without a ring: Safari draws one round whatever a script chooses. */
for (const type of ['pointerdown', 'keydown']) addEventListener(type, e => { byHand = e.type === 'pointerdown'; }, true);
const handOver = el => { el.classList.toggle('unringed', byHand); if (byHand) el.addEventListener('blur', () => el.classList.remove('unringed'), { once: true }); el.focus({ preventScroll: true }); };
document.documentElement.classList.add('js');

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
/** Somebody's link shows their version of a piece this visitor has changed as well. Theirs is what you see, and the visitor's own { id, edits, ground } waits here
    until the editor closes. It is what gets written down all along. */
let guest = null;
const versionOf = id => ({ edits: state.edits[id], ground: state.grounds[id] });
function setVersion(all, id, { edits, ground }) { if (edits) all.edits[id] = edits; else delete all.edits[id]; if (ground) all.grounds[id] = ground; else delete all.grounds[id]; }
function kept() { if (!guest) return state; const all = { ...state, edits: { ...state.edits }, grounds: { ...state.grounds } }; setVersion(all, guest.id, guest); return all; }
/** Another tab changed something, or Safari brought the page back. */
function reload() { const seen = guest && versionOf(guest.id); state = load(); if (guest) { guest = { id: guest.id, ...versionOf(guest.id) }; setVersion(state, guest.id, seen); } }
let saveTimer = 0, warned = false;
function persist() {
  clearTimeout(saveTimer); saveTimer = 0;
  try { localStorage.setItem(KEY, JSON.stringify(kept())); }
  catch { if (!warned) { warned = true; toast('Your browser is not saving changes. They will last until you close this tab.'); } }
}
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(persist, 180); };
addEventListener('pagehide', () => { if (saveTimer) persist(); });
addEventListener('storage', e => { if (e.key === KEY) { reload(); applyAll(); renderDock(); syncSays(); if (bench.piece) renderPanel(); } });
addEventListener('pageshow', e => {
  if (!e.persisted) return; reload(); applyAll(); renderDock(); syncSays();
  // Safari brings the page back as it was, with its results, but empties the field that asked for them.
  if (asked) for (const ms of [0, 60]) setTimeout(() => { if (!find.value && asked) { find.value = asked; $('.find').classList.add('has'); } }, ms);
});

// ── Library data ───────────────────────────────────────────────────────────
const byId = new Map();
for (const piece of [BOOT.hero, BOOT.piece]) if (piece) byId.set(piece.id, piece);
const order = $$('.tile').map(t => t.dataset.id);
const tiles = new Map($$('.tile').map(t => [t.dataset.id, t]));
let styles = {}, loaded = false, ready = fetchCatalog();
async function fetchCatalog(tries = 0) {
  try {
    // A browser uses the preloaded file only for a request exactly like its own: no crossorigin on the <link>, these two words here. Safari loads it twice for any other pair.
    const res = await fetch(BOOT.catalog, { mode: 'no-cors', credentials: 'include' });
    if (!res.ok) throw new Error(res.status);
    const all = await res.json(); styles = all.styles || {};
    for (const piece of all.pieces) byId.set(piece.id, piece);
    return loaded = true;
  } catch (error) {
    if (tries < 2) { await new Promise(r => setTimeout(r, 500 * 3 ** tries)); return fetchCatalog(tries + 1); }
    throw error;
  }
}
function whenReady(then, failed) {
  ready.then(then, () => { if (failed) failed(); toast('The library did not finish loading.', 'Try again', () => { ready = fetchCatalog(); whenReady(() => { near.forEach(mountTile); then(); }); }); });
}
let asker = null;
/** A press that needs the library. Its button shows that it was heard, only the last one counts, and a piece that is here already does not wait for the others. */
const forget = () => { if (asker) asker.classList.remove('wait'); asker = null; };
function whenAsked(then, el, id) {
  forget(); if (loaded || id && byId.has(id)) return void then();
  asker = el; el.classList.add('wait');
  whenReady(() => { el.classList.remove('wait'); if (asker === el) { asker = null; then(); } }, () => el.classList.remove('wait'));
}

// ── Color and speed for the whole wall ─────────────────────────────────────
/** A second color that sits beside the visitor's: a short step round the wheel, and lighter. Only a pale color gets a deeper one, because a dark orange is brown.
    Where it would be lost on what lies under it, it goes on, lighter or deeper and stronger, until it is as clear there as `clear` says. */
const partners = new Map();
function partner(hex, under, clear = 0) {
  const key = [hex, under, clear.toFixed(2)].join(); if (partners.has(key)) return partners.get(key);
  const [L, C, h] = P.toLch(hex), [l, c, t] = L > .78 ? [L - .24, Math.max(C, .16), h - .85] : L > .6 ? [Math.min(.92, L + .2), Math.min(C, .11), h + .7] : [L + .28, Math.min(C, .16), h + .7];
  let out = P.toHex([l, c, t]);
  if (under && P.gap(out, under) < clear) for (let d = .02; d < .6; d += .02) {
    const next = [[l - d, Math.min(.18, Math.max(c, c + d))], [l + d, c]].filter(([x]) => x > .24 && x < .96).map(([x, y]) => P.toHex([x, y, t])).find(x => P.gap(x, under) >= clear && P.gap(x, hex) >= .13);
    if (next) { out = next; break; }
  }
  if (partners.size > 900) partners.clear();
  partners.set(key, out); return out;
}
function shared(piece, tint = state.tint) {
  const out = {}, speed = piece.controls.find(P.isSpeed);
  if (tint) {
    const main = P.mainOf(piece), accent = P.accentOf(piece), base = P.baseOf(piece), far = hex => P.gap(tint, hex) >= .2;
    if (main) out[main.var] = tint;
    // Their color on a card of that same color would hide what is chosen, so the card takes the color that was there.
    if (base && !far(base.value)) out[base.var] = [...(piece.melt ? ['#f3f2ee', '#151518'] : []), main.value, accent && accent.value, '#17171c', '#ffffff'].find(hex => hex && far(hex));
    if (accent && accent !== main) out[accent.var] = piece.fill ? partner(tint) : partner(tint, String(base ? out[base.var] || base.value : clearOf(piece, tint)).toLowerCase(), Math.min(.2, P.gap(accent.value, base ? base.value : piece.ground)));
  }
  if (state.pace && speed) out[speed.var] = state.pace;
  return P.clean(piece, out);
}
const valuesOf = piece => ({ ...shared(piece), ...P.clean(piece, state.edits[piece.id]) });
function groundOf(piece) {
  if (piece.melt) return P.valueOf(P.baseOf(piece), valuesOf(piece)).toLowerCase(); // a soft piece is one surface with the page behind it
  if (state.grounds[piece.id]) return state.grounds[piece.id];
  if (P.baseOf(piece)) return piece.ground.toLowerCase(); // a kit piece is a card, so its color never touches the ground
  return clearOf(piece, state.tint);
}
/** The ground a piece stands on while the whole wall wears one color. */
function clearOf(piece, tint) {
  const own = piece.ground.toLowerCase(); if (!tint) return own;
  // A background covers its ground. Only the strip with its name is left, and that takes the hue of the picture.
  if (piece.fill) { const [L, C] = P.toLch(own), [, c, h] = P.toLch(tint); return P.toHex([L, Math.min(C, c), h]); }
  // Words in both colors, right on the ground: it keeps its hue and gets as pale or as dark as they need.
  const main = P.mainOf(piece), accent = P.accentOf(piece), least = (g, a, b) => Math.min(P.contrast(a, g), P.contrast(b, g));
  if (piece.shelf === 'type' && main && accent && least(own, main.value, accent.value) >= 4.5) {
    const [L, C, h] = P.toLch(own), read = g => least(g, tint, partner(tint));
    return read(own) >= 2.6 ? own : [P.toHex([.95, Math.min(C, .05), h]), P.toHex([.27, Math.min(C, .11), h])].sort((a, b) => read(b) - read(a))[0];
  }
  // A brand color the same as the ground would hide the piece, so move the ground. Light stays
  // light and dark stays dark, because the words in a piece were chosen for one or the other.
  if (P.gap(tint, own) < .2) {
    const spare = P.toLch(own)[0] > .6 ? ['#e9e5dc', '#a9d3f7', '#ffdb72', '#8cb9f2'] : ['#1c2148', '#0d3d2c', '#17171c', '#3a4a8c'];
    return spare.find(g => P.gap(tint, g) >= .2) || spare.sort((a, b) => P.gap(tint, b) - P.gap(tint, a))[0];
  }
  return own;
}
/** Any color a browser can name, as a hex. */
const toHex = (() => { let c; return color => { if (HEX.test(color)) return color.toLowerCase(); c ||= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true }); c.clearRect(0, 0, 1, 1); c.fillStyle = color; c.fillRect(0, 0, 1, 1); return '#' + [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)].map(v => v.toString(16).padStart(2, '0')).join(''); }; })();
/** The page's own color shows behind the Dynamic Island until Safari has looked at the edges, and wherever somebody pulls past an end. So it follows what is at the top, and at the very end it is white like the footer. */
let atEnd = false, edge = '';
function wearEdge() {
  const lid = $('#barLid'), color = atEnd ? '#ffffff' : lid && lid.classList.contains('on') ? lid.style.getPropertyValue('--bg') : open.el.ground;
  if (color && color !== edge) document.body.style.setProperty('--page-edge', edge = color);
}
function tone(el, ground) {
  if (el.ground === ground) return; el.ground = ground;
  const { ink, soft, pill } = P.inkOf(ground);
  el.style.setProperty('--g', ground); el.style.setProperty('--i', ink); el.style.setProperty('--s', soft); el.style.setProperty('--p', pill);
}

// ── Live previews ──────────────────────────────────────────────────────────
// Each one lives in a shadow root, so 100+ sets of styles never meet. A preview
// starts just before it scrolls into view and stops when it leaves. It is the real
// thing wherever it stands: on the wall, in the opening and in the editor its parts work.
const paused = () => state.paused === true;
const quiet = () => paused() || (calm.matches && state.paused !== false);
const finger = matchMedia('(pointer: coarse)');

/** When a panel was closed last. A press beside it closes it before the press itself arrives, and that press shall do nothing else. */
const shutAt = new WeakMap(), justShut = (box, ms = 400) => performance.now() - (shutAt.get(box) ?? -1e9) < ms;
for (const box of $$('[popover]')) box.addEventListener('beforetoggle', e => { if (e.newState === 'closed') shutAt.set(box, performance.now()); });

/** The parts of a piece that answer to a press. */
const PARTS = 'a,button,input,select,textarea,summary,label,[contenteditable],[tabindex]:not([tabindex="-1"]),[role=button],[role=switch],[role=slider],[role=radio],[role=option],[role=tab],[role=checkbox],[role=menuitem],[role=spinbutton]';
/** Everything from the place that was pressed out to the edge of its piece. Nothing, if it was not in a piece. */
const inside = e => { const path = e.composedPath(), end = path.findIndex(n => n instanceof ShadowRoot); return path.slice(0, Math.max(0, end)); };
/** A part that is dragged or typed in, so the gesture belongs to the piece and not to what is around it. */
const dragOf = e => inside(e).find(n => n.matches('input,textarea,select') || /^(none|pan-x|pan-y)$/.test(getComputedStyle(n).touchAction));
const partOf = e => inside(e).find(n => n.matches(PARTS)) || dragOf(e);

// A piece may move the focus among its own parts. That must never scroll the page, and a piece that only plays by itself must not take the focus from anybody.
for (const { prototype } of [HTMLElement, SVGElement]) {
  const { focus } = prototype;
  prototype.focus = function (options) {
    const { host } = this.getRootNode(), view = host && host.view;
    if (!view) focus.call(this, options); else if (view.mayFocus()) focus.call(this, { ...options, preventScroll: true });
  };
}

/** Safari lets a selection begin even on a part with user-select: none, and then marks every word the mouse passes, all over the page. So a press that
    began on a piece, on the ground around it or on a control never marks anything. Words to read, the code and every field keep their selection. */
let gripped = false;
const unmarked = e => { if (gripped) e.preventDefault(); };
addEventListener('pointerdown', e => {
  const at = e.composedPath()[0];
  gripped = at.nodeType === 1 && !at.closest('input,textarea,[contenteditable]') && (at.getRootNode() !== document || !!at.closest('.stage,.open-stage,.bench-stage,.bench-top,.tray,.act,.w'));
}, true);
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => { gripped = false; }, true);
document.addEventListener('selectstart', unmarked, true);
// Held near the edge of the window, such a press also makes Safari scroll the whole page. Only a refused mousedown stops that, so one on bare ground is refused, and lets go of the focus as it always did.
addEventListener('mousedown', e => {
  if (!gripped || e.button || e.composedPath().some(n => n.nodeType === 1 && n.matches(PARTS))) return;
  e.preventDefault(); let el = document.activeElement; while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  if (el && el !== document.body) el.blur();
}, true);

// ── Can a color be seen? ──
const FACE = ['color', 'backgroundColor', 'backgroundImage', 'boxShadow', 'borderColor', 'filter', 'textShadow'], DRAWN = ['fill', 'stroke', 'color', 'filter', 'stopColor'];
const SHAPES = 'path,circle,rect,ellipse,line,polyline,polygon,text,tspan,use';
const COLORS = /(rgba?|color|(?:ok)?lab|(?:ok)?lch)\(([^()]*)\)/g;
/** How far apart two looks are in their colors. 255 is as far as red and blue, and a mix with a tenth of them is a tenth of that. */
function apart(a, b) {
  const read = text => [...text.matchAll(COLORS)].map(([, kind, body]) => {
    const n = (body.replace(/none/g, '0').match(/-?[\d.]+(?:e-?\d+)?/g) || []).map(Number), k = kind.startsWith('ok') ? 475 : /^l/.test(kind) ? 2.6 : kind === 'color' ? 255 : 1;
    if (kind.endsWith('lch')) { const turn = n[2] * Math.PI / 180; n[2] = n[1] * Math.sin(turn); n[1] *= Math.cos(turn); }
    return [n[0] * k, n[1] * k, n[2] * k, n[3] ?? 1];
  });
  const x = read(a), y = read(b); return Math.max(0, ...x.map((c, i) => y[i] ? Math.hypot(c[0] - y[i][0], c[1] - y[i][1], c[2] - y[i][2]) * Math.min(c[3], y[i][3]) : 255));
}
/** What its own clip-path leaves of a box of this size: left, top, right and bottom, as parts of it. A drawn shape counts as the whole box. */
function cut(css, w, h) {
  const inset = /^inset\(([^()]*?)(?: round [^()]*)?\)$/.exec(css.clipPath), poly = /^polygon\((?:\w+, )?([^()]*)\)$/.exec(css.clipPath), part = (v, of) => /%$/.test(v) ? parseFloat(v) / 100 : parseFloat(v) / (of || 1);
  if (inset) { const [t, r = t, b = t, l = r] = inset[1].trim().split(/\s+/); return [part(l, w), part(t, h), 1 - part(r, w), 1 - part(b, h)]; }
  if (poly) { const at = poly[1].split(',').map(p => p.trim().split(/\s+/)), x = at.map(p => part(p[0], w)), y = at.map(p => part(p[1], h)); return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]; }
  return /^circle\(0(px|%)?[ )]/.test(css.clipPath) ? [0, 0, 0, 0] : [0, 0, 1, 1];
}
/** One look at a piece asks the same things about the same parts many times, so it writes the answers down. */
const solid = new Map(), frames = new Map(); let points = 0;
/** What the things it stands in leave of a part: how see-through they are, and the window they cut out for it. */
function frameOf(n) {
  if (!n || n.nodeType !== 1) return { see: 1, left: 0, top: 0, right: innerWidth, bottom: innerHeight, drawn: false };
  if (!frames.has(n)) {
    const s = getComputedStyle(n), up = frameOf(n.parentElement), own = { ...up, see: up.see * s.opacity, drawn: up.drawn || /url\(|path\(/.test(s.clipPath) || s.backfaceVisibility === 'hidden' };
    const within = (r, [a, b, c, d]) => { own.left = Math.max(own.left, r.left + r.width * a); own.top = Math.max(own.top, r.top + r.height * b); own.right = Math.min(own.right, r.left + r.width * c); own.bottom = Math.min(own.bottom, r.top + r.height * d); };
    if (!n.ownerSVGElement && (s.overflowX !== 'visible' || s.clipPath !== 'none')) { const r = n.getBoundingClientRect(); if (s.overflowX !== 'visible') within(r, [0, 0, 1, 1]); if (s.clipPath !== 'none') within(r, cut(s, n.offsetWidth, n.offsetHeight)); }
    frames.set(n, own);
  }
  return frames.get(n);
}
/** Does this part hide what lies under it? */
function hides(n) {
  if (!solid.has(n)) {
    const s = getComputedStyle(n); let yes = /^(rgb|(ok)?l(ab|ch)|color)\([^/]*\)$/.test(!n.ownerSVGElement ? s.backgroundColor : n.matches(SHAPES) && s.fillOpacity > .8 ? s.fill : '');
    for (let k = n; yes && k && k.nodeType === 1; k = k.parentElement) { const t = getComputedStyle(k); yes = t.opacity > .8 && /^(none)?$/.test(t.maskImage || t.webkitMaskImage || ''); }
    solid.set(n, yes);
  }
  return solid.get(n);
}
/** Could a finger touch it, with nothing solid in between? Only the browser itself knows that about a drawn clip, a card that shows its back, or one sheet over another.
    Each answer takes Safari a third of a millisecond, so there is only a number of them: a few for every part first, then more for the large ones. */
const NINE = [4, 0, 8, 2, 6, 1, 7, 3, 5].map(n => [(n % 3 + .5) / 3, ((n / 3 | 0) + .5) / 3]), MORE = Array.from({ length: 36 }, (_, i) => i * 7 % 36).map(n => [(n % 6 + .3) / 6, ((n / 6 | 0) + .7) / 6]);
function touched(boxes) {
  for (const places of [NINE, MORE]) for (const box of boxes) {
    const { el, left, top, w, h } = box, root = el.getRootNode(), big = w * h > 3600; if (places === MORE && !big) continue;
    if (!root.elementsFromPoint || w < 3 || h < 3 || el.matches('line,polyline')) return true;
    for (const [x, y] of places) {
      if (--points < 0) return false;
      const pile = root.elementsFromPoint(left + w * x, top + h * y), at = pile.indexOf(el);
      if (at >= 0 && !pile.slice(0, at).some(hides) && (box.hits = (box.hits || 0) + 1) >= (big ? 2 : 3)) return true;
    }
  }
  return false;
}
/** Painted over by a layer of its own, like a card that takes its second color by fading it in. */
const covered = el => ['::before', '::after'].some(part => { const s = getComputedStyle(el, part); return !/^(none|normal)$/.test(s.content) && s.position === 'absolute' && !(s.zIndex < 0) && s.opacity > .95 && s.visibility === 'visible' && s.transform === 'none' && (!/^rgba|\/|^transparent/.test(s.backgroundColor) || /gradient\(/.test(s.backgroundImage) && !/rgba|transparent|\//.test(s.backgroundImage)) && parseFloat(s.width) >= el.clientWidth - 1 && parseFloat(s.height) >= el.clientHeight - 1; });
/** What there is to see of this part: the window it shows itself in. Nothing, if it is see-through, folded to nothing or cut off by what it stands in. */
function onShow(el, pseudo, css) {
  if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true })) return null;
  if (pseudo) {
    const m = /^matrix\(([^)]*)/.exec(css.transform), n = m && m[1].split(',').map(Number), size = [parseFloat(css.width), parseFloat(css.height)], away = css.translate && css.translate !== 'none' ? css.translate.split(' ').map((v, i) => /%$/.test(v) ? parseFloat(v) / 100 : parseFloat(v) / size[i]) : [0];
    if (css.display === 'none' || css.visibility !== 'visible' || css.opacity < .12 || n && Math.abs(n[0] * n[3] - n[1] * n[2]) < .01 || /(^| )0( |$)/.test(css.scale || '') || size[0] < 1 || size[1] < 1) return null;
    const [a, b, c, d] = cut(css, ...size); if (c - a < .03 || d - b < .03) return null;
    if (getComputedStyle(el).overflowX !== 'visible' && (away.some(v => Math.abs(v) > .95) || n && (Math.abs(n[4]) > size[0] * .95 || Math.abs(n[5]) > size[1] * .95))) return null;
  }
  const f = frameOf(el); if (f.see < .12) return null;
  const r = el.getBoundingClientRect(), left = Math.max(f.left, r.left), top = Math.max(f.top, r.top), w = Math.min(f.right, r.right) - left, h = Math.min(f.bottom, r.bottom) - top;
  if (w < 0 || h < 0 || Math.max(w, 1) * Math.max(h, 1) < 30) return null;
  // A bare line is hard to hit, so its drawing is asked instead.
  return { el: !f.drawn && el.ownerSVGElement && getComputedStyle(el).fill === 'none' ? el.ownerSVGElement : el, left, top, w, h };
}
/** Does a part of the piece wear this property for all to see? Every element has a text color and a fill, whether it has text or a shape or not. */
function wears(el, pseudo, name, css) {
  if (name === 'color') return pseudo ? !/^(none|normal|"\s*")$/.test(css.content) : [...el.childNodes].some(n => n.nodeType === 3 && n.nodeValue.trim()) || el.matches('input,textarea,use');
  if (name === 'fill') return !pseudo && el.matches(SHAPES) && css.fillOpacity > .1;
  if (name === 'stroke') { const [dash, gap = dash] = css.strokeDasharray.split(/[\s,]+/).map(parseFloat), off = Math.abs(parseFloat(css.strokeDashoffset)); return !pseudo && el.matches(SHAPES) && parseFloat(css.strokeWidth) > 0 && css.strokeOpacity > .1 && !(dash >= 0 && (dash < .02 * gap || off >= dash * .97 && off < dash + gap * .97)); }
  if (name === 'filter') return [el, ...el.querySelectorAll('*')].some(n => { const s = getComputedStyle(n); return (n.ownerSVGElement ? /^(?!none|rgba\(0, 0, 0, 0\))/.test(s.fill) && wears(n, '', 'fill', s) || s.stroke !== 'none' && wears(n, '', 'stroke', s) : wears(n, '', 'color', s) || !/^rgba\(0, 0, 0, 0\)$/.test(s.backgroundColor) || s.backgroundImage !== 'none') && onShow(n, '', s); });
  if (!pseudo && /^background/.test(name)) return !covered(el);
  return name !== 'borderColor' || ['Top', 'Right', 'Bottom', 'Left'].some(side => parseFloat(css[`border${side}Width`]) > 0);
}
/** A step of a gradient is seen where the gradient is used. */
function painted(stop, root) {
  const { id } = stop.parentNode;
  for (const n of root.querySelectorAll(SHAPES)) { const s = getComputedStyle(n), box = ['fill', 'stroke'].some(name => s[name].includes(`#${id}"`) && wears(n, '', name, s)) && onShow(n, '', s); if (box) return box; }
  return null;
}

/** Moves a running piece to another place without starting it again. Safari has no moveBefore(), so there every motion is set
    back to where it was, and every list to where it was scrolled. */
function carry(host, into, before = null) {
  if (into.moveBefore && host.isConnected && into.isConnected) { try { return void into.moveBefore(host, before); } catch { /* then by hand */ } }
  const root = host.shadowRoot, clocks = new Map(), rolls = [], name = a => (a.effect.pseudoElement || '') + a.animationName;
  const all = () => root && root.getAnimations ? root.getAnimations().filter(a => a.animationName && a.effect && a.effect.target) : [];
  for (const a of all()) { const { target } = a.effect; if (!clocks.has(target)) clocks.set(target, {}); clocks.get(target)[name(a)] = a.currentTime; }
  if (root) for (const el of root.querySelectorAll('*')) if (el.scrollTop || el.scrollLeft) rolls.push([el, el.scrollLeft, el.scrollTop]);
  into.insertBefore(host, before);
  for (const a of all()) { const was = (clocks.get(a.effect.target) || {})[name(a)]; try { if (was == null) a.finish(); else a.currentTime = was; } catch { /* one without an end */ } }
  for (const [el, left, top] of rolls) el.scrollTo({ left, top, behavior: 'instant' });
}

class Preview {
  constructor(piece, host, { values, held = false } = {}) {
    this.piece = piece; this.host = host; this.values = values || (() => valuesOf(piece)); this.on = true; this.held = held;
    this.tasks = new Map(); this.seq = 0; this.frames = 0; this.turns = 0; this.last = -1e9; host.view = this;
    this.gone = new AbortController();
    const old = host.querySelector(':scope > template'); if (old) old.remove();
    // A piece that presses its own button must not press the page, and its links lead nowhere.
    this.hear('click', e => { if (inside(e).some(n => n.tagName === 'A')) e.preventDefault(); if (!e.isTrusted) e.stopPropagation(); });
    this.root = host.shadowRoot || host.attachShadow({ mode: 'open' });
    if (!this.root.firstChild) this.root.innerHTML = `<style>${BOOT.shadow}</style><style>${P.shownCss(piece, REM)}</style>${piece.html}`;
    this.el = this.root.querySelector('.' + piece.id);
    this.root.addEventListener('selectstart', unmarked, { signal: this.gone.signal });
    if (piece.melt) this.hear('ground', e => { e.stopPropagation(); this.melt(e.detail); });
    this.reach(held);
    this.apply();
    this.hands();
    this.script();
    this.demo();
    this.sync();
  }
  hear(type, fn, capture = false) { this.host.addEventListener(type, fn, { capture, signal: this.gone.signal }); }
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
  /** Back to the side its surface is on: whoever picks a color wants to see that color, not its opposite. */
  straight() { if (!this.own) return; this.own = null; this.root.querySelectorAll('.is-turned').forEach(el => el.classList.remove('is-turned')); }
  /** A soft piece went from day to night by its own switch: the same circle runs over the ground it stands on. */
  melt({ color, x, y, ms = 0 }) {
    const skin = this.held ? bench.el : this.host.closest('.tile,.slot,.open-stage'), hex = toHex(color), was = this.own; if (!skin) return;
    this.own = hex === groundOf(this.piece) ? null : hex; if (this.own === was) return;
    const done = () => { if (this.held) syncBench(); else if (this.host.closest('.slot')) { if (strip) strip.dress(); syncSays(); } else if (this.host.closest('.tile')) dressTile(this.piece.id); else syncSays(); };
    const old = skin.querySelector(':scope > .wipe'); if (old) old.remove();
    if (!ms || calm.matches || !skin.animate) return done();
    const r = skin.getBoundingClientRect(), k = r.width / skin.offsetWidth || 1, wipe = document.createElement('i'), far = Math.hypot(Math.max(x - r.left, r.right - x), Math.max(y - r.top, r.bottom - y)) / k + 90;
    wipe.className = 'wipe'; wipe.style.background = hex; skin.prepend(wipe);
    const b = wipe.getBoundingClientRect(), at = `${(x - b.left) / k}px ${(y - b.top) / k}px`;
    const run = wipe.animate({ clipPath: [`circle(0px at ${at})`, `circle(${far}px at ${at})`] }, { duration: ms, easing: 'cubic-bezier(.45,.05,.3,1)', fill: 'forwards' });
    // The words on the ground change half way, when the circle is under them.
    setTimeout(() => { if (!this.dead) done(); }, ms * .5); run.finished.then(() => wipe.remove(), () => wipe.remove());
  }
  // Timers handed to a piece's script. They stop with the preview.
  later(kind, fn, ms) {
    const id = ++this.seq, task = { kind, fn, ms, native: 0, due: false };
    this.tasks.set(id, task); this.arm(id, task); return id;
  }
  arm(id, task) {
    const go = value => {
      if (this.dead || this.tasks.get(id) !== task) return;
      if (!this.live() || this.posing && task.kind === 'once' && task.ms > 300) { task.due = true; task.native = 0; return; }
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
  /** With the motion paused a piece still answers whoever uses it, until the motion is paused again. */
  live() { return this.on && !this.dead && (!quiet() || this.awake || this.frames < 90); }
  script() {
    const run = self.RSA_PIECES && self.RSA_PIECES[this.piece.id];
    if (!run) return;
    const root = this.root;
    const doc = {
      querySelector: s => root.querySelector(s), querySelectorAll: s => root.querySelectorAll(s), getElementById: id => root.getElementById(id), elementFromPoint: (x, y) => root.elementFromPoint(x, y), get activeElement() { return root.activeElement; },
      createElement: (...a) => document.createElement(...a), createElementNS: (...a) => document.createElementNS(...a), createTextNode: t => document.createTextNode(t), createDocumentFragment: () => document.createDocumentFragment(),
      addEventListener() {}, removeEventListener() {}, documentElement: document.documentElement, body: document.body, fonts: document.fonts, get hidden() { return document.hidden; }
    };
    const timer = kind => (f, ms = 0, ...more) => this.later(kind, more.length ? () => f(...more) : f, ms);
    const drop = id => this.drop(id);
    try { run(doc, f => this.later('frame', f), drop, timer('once'), drop, timer('every'), drop); }
    catch (error) { console.warn('[assets]', this.piece.id, error); }
  }

  // ── Whose turn it is ──
  /** One of a hundred, its parts are not on the way of the Tab key or a screen reader. In the editor, and while somebody uses it, they are. */
  reach(yes) { if (yes) { this.host.removeAttribute('aria-hidden'); this.host.removeAttribute('tabindex'); } else { this.host.setAttribute('aria-hidden', 'true'); this.host.tabIndex = -1; } }
  /** Real hands always win. A mouse over it or a finger on it stops the show at once, and whoever uses a part keeps the piece. */
  hands() {
    const use = () => { this.used = this.awake = true; this.turns = 0; this.last = performance.now(); this.sync(); };
    this.hear('pointerenter', e => { if (e.pointerType === 'mouse') { this.over = true; this.rest(); } });
    this.hear('pointerleave', e => { if (e.pointerType === 'mouse') this.over = false; });
    this.hear('pointerdown', e => {
      if (!e.isTrusted) return;
      const own = partOf(e) || this.piece.phone && inside(e).length; this.down = true; this.turns = 0; this.last = performance.now(); this.reach(true); const part = partOf(e), type = (this.piece.demo || {}).type; this.rest(!!type && !!part && !part.matches(type));
      const end = ev => {
        if (ev.pointerId !== e.pointerId) return;
        removeEventListener('pointerup', end, true); removeEventListener('pointercancel', end, true); this.down = false; this.last = performance.now();
        // Taken away by the browser, the finger was only scrolling the page.
        if (own && ev.type === 'pointerup') use(); else if (!this.used && !this.held) this.reach(false);
      };
      addEventListener('pointerup', end, true); addEventListener('pointercancel', end, true);
    }, true);
    for (const type of ['keydown', 'input', 'change']) this.hear(type, e => { if (e.isTrusted && !showing) { this.rest(); use(); } }, true);
  }
  mayFocus() { const now = document.activeElement; return !this.turns && !this.want && (this.down || performance.now() - this.last < 1500 || !!this.used && (!now || now === document.body || now === this.host)); }
  /** On the wall a piece plays until somebody uses it. In the editor it waits for you, and plays only when it is asked to. */
  plays() { return this.on && !this.dead && !quiet() && !document.hidden && !this.over && !this.down && !this.aside && !this.want && (this.turns > 0 || !this.used && !this.held && !this.settled); }
  /** A few turns by itself, so that a new speed can be seen. */
  tour(turns = 3) { if (this.piece.demo) this.turns = turns; }
  /** Something was changed, and that is what they want to see now. A show that is still on would cover it up again. */
  stay() { if (this.turns) { this.turns = 0; this.rest(); } }
  /** Somebody chose something about this one: from now on it stays the way it looks, and does not turn to its night side a moment later. */
  settle() { if (!this.settled) { this.settled = true; this.rest(); } }
  /** Can this color be seen in the piece the way it stands now? For a moment it is red and then blue, and every part on show is asked what it looks like. */
  tells(key) {
    const { root, el } = this; if (!el || root.querySelector('canvas')) return true;
    const still = root.appendChild(document.createElement('style')); still.textContent = '*,*::before,*::after{transition-duration:0s!important;transition-delay:0s!important;pointer-events:all!important}'; // without `none`, a motion that is under way goes on
    const asleep = [...root.querySelectorAll('[inert]')]; asleep.forEach(n => { n.inert = false; }); // a layer that is only there for the eye is not found at any place
    solid.clear(); frames.clear(); points = 150;
    const was = el.style.getPropertyValue(key), parts = []; el.style.setProperty(key, '#ff0000');
    for (const n of [el, ...el.querySelectorAll('*')]) for (const pseudo of ['', '::before', '::after']) { const css = getComputedStyle(n, pseudo || null); if (!pseudo || !/^(none|normal)$/.test(css.content)) { const names = n.ownerSVGElement ? DRAWN : FACE; parts.push([n, pseudo, css, names, names.map(name => css[name])]); } }
    el.style.setProperty(key, '#0000ff');
    const other = parts.map(([n, pseudo, css, names, red]) => [n, pseudo, css, names.filter((name, i) => css[name] !== red[i] && apart(red[i], css[name]) * (name === 'stroke' ? Math.min(1, parseFloat(css.strokeWidth) / 2.5) * css.strokeOpacity : name === 'fill' ? css.fillOpacity : 1) >= (name === 'stroke' ? 120 : 60))]).filter(p => p[3].length); // a line with a breath of the color is not the color
    if (was) el.style.setProperty(key, was); else el.style.removeProperty(key);
    void getComputedStyle(el).color;
    const seen = touched(other.map(([n, pseudo, css, names]) => n.tagName === 'stop' ? names.includes('stopColor') && painted(n, root) : names.some(name => name !== 'stopColor' && wears(n, pseudo, name, css)) && onShow(n, pseudo, css))
      .filter(Boolean).sort((a, b) => b.w * b.h - a.w * a.h));
    asleep.forEach(n => { n.inert = true; }); void getComputedStyle(el).color; still.remove(); return seen;
  }
  /** A color nobody can see would look like a button that does nothing. So the piece is used, one step of its own show after the other, until the color is in sight. There it stays. */
  async reveal(key) {
    if (this.want) { this.want = key; return; }
    const start = performance.now(), told = () => { this.told = key; this.toldAt = performance.now(); };
    if (!this.turn || !this.on || this.told === key && start - this.toldAt < 700) return;
    if (this.tells(key)) { if (this.posing) this.pose(2600); return told(); }
    const wait = ms => new Promise(r => setTimeout(r, ms)), on = () => this.want && this.on && !this.dead && !this.over && !this.down;
    this.want = key; this.awake = true; this.rest(); this.sync();
    try {
      for (let n = 0; n < this.round && on() && performance.now() - start < 14000; n++) {
        const long = await this.turn(n) || 2400, from = performance.now();
        for (let ms = 20, past = 0; past < long; ms = ms < 160 ? 160 : ms < 320 ? 320 : 480) {
          await wait(ms); if (!on()) return;
          if (this.tells(this.want)) {
            // Only passing by, like the last message before the answer comes? Then the piece waits a moment. The light of a busy button goes all the same, and the search goes on.
            this.pose(2800); await wait(600); if (!on() || this.tells(this.want)) return; this.pose(0);
          }
          past = performance.now() - from; if (past > 170 && !this.busy(past)) break;
        }
      }
    } finally { key = this.want || key; this.want = null; told(); }
  }
  /** Is something still going on in it: a clock that has not rung yet, or a motion with an end? */
  busy(past) {
    const tasks = [...this.tasks.values()]; if (tasks.some(t => t.kind === 'once' && t.ms < 8000) || past < 1500 && tasks.length) return true;
    return !!this.root.getAnimations && this.root.getAnimations().some(a => a.playState === 'running' && a.effect && a.effect.getComputedTiming().endTime < 8000);
  }
  /** Hold still, so that what has just come into sight can be looked at: what would come next waits, a motion that has begun goes on. */
  pose(ms) { clearTimeout(this.posing); this.posing = ms ? setTimeout(() => this.pose(0), ms) : 0; if (!ms) this.wake(); }
  /** Whatever it was doing by itself stops and leaves no trace. Only the word it typed stays when somebody presses what that word has found (`keep`). */
  rest(keep) {
    if (this.posing) this.pose(0);
    const d = this.piece.demo; if (!d) return;
    if (this.finger) this.finger.lift();
    if (d.type && this.typed) { const field = this.root.querySelector(d.type); this.typed = false; if (field && !keep) { field.value = ''; field.dispatchEvent(new Event('input', { bubbles: true })); } }
    this.root.querySelectorAll('.is-demo').forEach(e => e.classList.remove('is-demo'));
  }
  hold(yes) { this.held = yes; this.over = this.down = false; this.turns = 0; this.rest(); this.reach(yes || !!this.used); if (yes) this.show(true); }

  // Pieces that answer to a pointer play themselves on the wall, so nobody has
  // to hover 100 tiles to see what they do.
  demo() {
    const d = this.piece.demo; if (!d) return;
    const all = s => Array.from(this.root.querySelectorAll(s));
    const every = d.every || 2400;
    let step = 0;
    if (d.play) return this.play(d.play, d.every || 1100);
    const spent = () => { if (this.turns) this.turns--; };
    const tick = (fn, round = 2) => { this.turn = fn; this.round = round; this.ticker = setInterval(() => { if (!this.plays()) return; if (this.turns === 1) this.rest(); else fn(step++); spent(); }, every); };
    if (d.hover || d.cycle || d.type) this.ghost();
    if (d.hover) tick(n => all(d.hover).forEach(e => e.classList.toggle('is-demo', n % 2 === 0)), 1);
    else if (d.cycle) tick(n => { const set = all(d.cycle); set.forEach((e, i) => e.classList.toggle('is-demo', i === n % set.length)); }, all(d.cycle).length);
    else if (d.click) tick(n => { const set = all(d.click); const e = set[n % set.length]; if (e) showPress(e); }, Math.max(2, all(d.click).length));
    else if (d.toggle) tick(n => {
      const set = all(d.toggle); if (!set.length) return;
      const e = set[(n + (set[0].type === 'radio' ? 1 : 0)) % set.length];
      e.checked = e.type === 'radio' ? true : !e.checked;
      e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
    }, Math.max(2, all(d.toggle).length));
    else if (d.type) {
      const words = [].concat(d.text || 'hello');
      let at = 0, word = 0, hold = 0;
      // Every word, and then half of it: a finished one can hide what an unfinished one shows.
      this.round = 2 * words.length; this.turn = n => { const field = this.root.querySelector(d.type), text = words[n >> 1]; if (!field) return; [field, ...(d.within ? all(d.within) : [])].forEach(m => m.classList.add('is-demo')); this.typed = true; field.value = n % 2 ? text.slice(0, Math.ceil(text.length / 2)) : text; field.dispatchEvent(new Event('input', { bubbles: true })); };
      this.ticker = setInterval(() => {
        const field = this.root.querySelector(d.type); if (!field || !this.plays()) { at = hold = 0; return; }
        const marks = [field, ...(d.within ? all(d.within) : [])];
        if (hold > 0) { if (--hold === 8) { field.value = ''; this.typed = false; marks.forEach(m => m.classList.remove('is-demo')); field.dispatchEvent(new Event('input', { bubbles: true })); spent(); } return; }
        marks.forEach(m => m.classList.add('is-demo'));
        this.typed = true; field.value = words[word].slice(0, ++at); field.dispatchEvent(new Event('input', { bubbles: true }));
        if (at >= words[word].length) { at = 0; word = (word + 1) % words.length; hold = 24; }
      }, 110);
    }
  }
  /** The kits are shown being used: a pointer presses, types, drags, slides or holds the piece's own
      controls, one step at a time. Everything it does is a real event on a real control. */
  play(steps, every) {
    this.ghost();
    const hand = document.createElement('i'), wait = ms => new Promise(r => setTimeout(r, ms)), go = () => this.plays(), set = () => this.want && this.on && !this.dead && !this.over && !this.down;
    hand.style.cssText = 'position:absolute;left:0;top:0;width:26px;height:28px;margin:-2px 0 0 -4px;pointer-events:none;opacity:0;z-index:9;transition:opacity .2s,transform .46s cubic-bezier(.3,.9,.3,1)';
    // Where people use a finger, a mark of a touch shows the way. Elsewhere an arrow does.
    hand.innerHTML = finger.matches ? '<b style="display:block;width:38px;height:38px;margin:-17px 0 0 -15px;border-radius:50%;background:rgba(28,26,34,.13);box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.8),0 0 0 1px rgba(28,26,34,.18);transition:transform .14s"></b>'
      : '<svg viewBox="0 0 26 28" width="26" height="28" style="display:block;overflow:visible;transform-origin:4px 2px;transition:transform .14s"><path d="M4 2v19.4l5-4.6 3.5 7.9 4-1.8-3.4-7.7h7z" fill="#121016" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>';
    this.root.append(hand);
    const tip = hand.firstChild;
    /** Screen place to the host's own pixels, which may be scaled. */
    const move = (x, y, quick) => { const h = this.host.getBoundingClientRect(), k = h.width / this.host.offsetWidth || 1; hand.style.transitionDuration = quick ? '.2s,0s' : ''; hand.style.transform = `translate(${(x - h.left) / k}px,${(y - h.top) / k}px)`; hand.style.opacity = 1; };
    const spot = (el, share) => { const r = el.getBoundingClientRect(); return share == null ? [r.left + r.width * (r.width > 90 ? .62 : .54), r.top + r.height * .58] : [r.left + r.height / 2 + share * (r.width - r.height), r.top + r.height * .55]; };
    const down = on => { tip.style.transform = on ? 'scale(.86)' : ''; };
    let held = null, n = 0;
    const lift = () => { down(false); this.root.querySelectorAll('.is-press').forEach(e => e.classList.remove('is-press')); if (held) { held(); held = null; } };
    this.finger = { lift: () => { lift(); hand.style.opacity = 0; } };
    const ease = p => p < .5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2;
    const over = async (ms, fn, go) => { const t0 = performance.now(); for (let p = 0; p < 1;) { await new Promise(r => requestAnimationFrame(r)); if (!go()) return false; p = Math.min(1, (performance.now() - t0) / ms); fn(ease(p)); } return true; };
    // Its number is one no real pointer has. With 1, the number of every mouse, a piece that takes hold of the pointer took it out of the visitor's hand.
    const poke = (el, type, x, y) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: false, isPrimary: true, pointerId: 2e9, pointerType: 'mouse', button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y }));
    /** One step. Done `quick`, to get to a state and not to show the way there, it has no pointer and takes no time. */
    const perform = async (s, quick, go = quick ? set : this.plays.bind(this)) => {
      const name = s.press || s.slide || s.hold || s.type || s.drag || s.on, el = name && this.root.querySelector(name); if (!el || el.disabled) return;
      if (s.key) { for (let i = 0; i < (s.times || 1); i++) { if (!go()) return; el.dispatchEvent(new KeyboardEvent('keydown', { key: s.key, bubbles: true, cancelable: true })); await wait(quick ? 60 : s.ms || 260); } return; }
      const range = s.slide ? v => (v - el.min) / (el.max - el.min || 1) : null, put = quick ? () => {} : move;
      if (!quick) { put(...spot(el, range && range(el.value))); await wait(500); if (!go()) return; down(true); el.classList.add('is-press'); }
      if (s.press) { if (!quick) await wait(120); if (!go()) return; showPress(el); }
      else if (s.type) {
        if (!quick) await wait(110); lift(); const was = el.value; let now = was;
        for (let i = quick ? s.text.length : 1; i <= s.text.length; i++) {
          // Whoever takes over finds the field as it was, and not half a word in it.
          if (!go()) { if (now !== was && el.value.startsWith(now)) { el.value = was + el.value.slice(now.length); el.dispatchEvent(new Event('input', { bubbles: true })); } return; }
          el.value = now = s.text.slice(0, i); el.dispatchEvent(new Event('input', { bubbles: true })); await wait(quick ? 0 : (s.ms || 1100) / s.text.length);
        }
      } else if (s.hold) { const [x, y] = spot(el); held = () => poke(el, 'pointerup', x, y); poke(el, 'pointerdown', x, y); await wait(s.ms || 1300); }
      else if (s.drag) {
        const [x, y] = spot(el), to = s.onto && this.root.querySelector(s.onto), k = this.host.getBoundingClientRect().width / this.host.offsetWidth || 1;
        const [tx, ty] = to ? spot(to) : [x + (s.by || [0, 0])[0] * k, y + (s.by || [0, 0])[1] * k]; let cx = x, cy = y;
        held = () => poke(el, 'pointerup', cx, cy); poke(el, 'pointerdown', x, y); await wait(90);
        await over(quick ? 260 : s.ms || 800, p => { cx = x + (tx - x) * p; cy = y + (ty - y) * p; put(cx, cy, true); poke(el, 'pointermove', cx, cy); }, go); await wait(80);
      } else {
        const from = Number(el.value);
        if (await over(quick ? 260 : s.ms || 1000, p => { el.value = from + (s.to - from) * p; el.dispatchEvent(new Event('input', { bubbles: true })); put(...spot(el, range(el.value)), true); }, go)) { await wait(120); el.dispatchEvent(new Event('change', { bubbles: true })); }
      }
    };
    this.round = steps.length; this.turn = async n => { const s = steps[n]; if (!s.wait) try { await perform(s, true); } finally { lift(); } return Math.max(1000, s.wait || s.then || every); };
    (async () => {
      await wait(500 + Math.random() * 900);
      while (!this.dead) {
        if (!go()) { if (hand.style.opacity !== '0') this.finger.lift(); await wait(this.on ? 300 : 900); continue; }
        const s = steps[n++ % steps.length];
        if (!s.wait) try { await perform(s); } finally { lift(); }
        const rest = performance.now() + (s.wait || s.then || every); while (performance.now() < rest && go()) await wait(80);
        if (this.turns) this.turns--;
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
    // Safari keeps the first width it measures for a text, and in a hidden piece that is nothing. So a piece is laid out once before it is hidden.
    if (!this.on && !this.laid && this.el) { this.laid = true; void this.el.offsetHeight; }
    this.host.toggleAttribute('data-off', !this.on);
    const still = paused() && !this.awake;
    if (still && !this.host.hasAttribute('data-still') && this.root.getAnimations) {
      // Paused before it ever ran: show a frame from the middle, not an empty first one.
      if (!this.ran) this.root.getAnimations().forEach(a => { try { a.currentTime = 2600; } catch { /* not seekable */ } });
    }
    if (!still) this.ran = true;
    this.ease(calm.matches && state.paused === false);
    this.host.toggleAttribute('data-still', still);
    this.wake();
  }
  /** The system asks for less motion, and this visitor has pressed Play all the same: then a piece's own rules for less motion rest too. */
  ease(off) {
    if (!off === !this.eased) return;
    this.eased ||= [...this.root.querySelectorAll('style')].flatMap(s => [...(s.sheet ? s.sheet.cssRules : [])]).filter(r => r.media && /prefers-reduced-motion/.test(r.media.mediaText)).map(r => [r, r.media.mediaText]);
    for (const [rule, text] of this.eased) rule.media.mediaText = off ? 'not all' : text; if (!off) this.eased = null;
  }
  wake() { if (this.live()) for (const [id, task] of this.tasks) if (task.due) { task.due = false; this.arm(id, task); } }
  show(on) { if (this.held) on = true; if (this.on !== on) { this.on = on; this.sync(); } }
  end() {
    this.dead = true; clearInterval(this.ticker); this.gone.abort();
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
    const tile = tiles.get(id), view = new Preview(piece, $('.host', tile));
    view.show(!!tile.seen && !bench.open); previews.set(id, view); dressTile(id);
  }
  if (queue.length) draining = requestAnimationFrame(drain);
}
const mountWatch = new IntersectionObserver(entries => { for (const e of entries) {
  const id = e.target.dataset.id;
  if (e.isIntersecting) { near.add(id); if (byId.has(id)) mountTile(id); }
  else { near.delete(id); const view = previews.get(id); if (view && view.piece.webgl && !view.held) { view.end(); previews.delete(id); } }
} }, { rootMargin: '700px 0px' });
const runWatch = new IntersectionObserver(entries => { for (const e of entries) {
  e.target.seen = e.isIntersecting; const view = previews.get(e.target.dataset.id); if (view) view.show(e.isIntersecting && !bench.open);
} }, { rootMargin: '80px 0px' });
tiles.forEach(t => { const shelf = t.closest('.shelf'); t.sheet = (shelf.style.getPropertyValue('--g') || '').toLowerCase(); t.kit = shelf.classList.contains('kit'); mountWatch.observe(t); runWatch.observe(t); });
whenReady(() => near.forEach(mountTile));

function dressTile(id) { const piece = byId.get(id), tile = tiles.get(id), view = previews.get(id); if (!piece || !tile) return; const ground = view && view.own || groundOf(piece); tone(tile, ground); if (piece.melt) tile.classList.toggle('solid', ground !== tile.sheet); else tile.classList.toggle('other', ground !== piece.ground.toLowerCase()); }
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

/** How tall a sentence would be with other words in it, tried on a copy nobody sees. */
function heights(box, tries) {
  const copy = box.cloneNode(true); copy.removeAttribute('id'); copy.setAttribute('aria-hidden', 'true');
  copy.style.cssText = `position:absolute;visibility:hidden;min-height:0;width:${box.getBoundingClientRect().width}px`;
  box.after(copy); const out = tries.map(change => { change(copy); return copy.offsetHeight; }); copy.remove(); return out;
}
/** While a word runs through its choices, the sentence keeps the most lines it had. */
const stretch = box => { if (box.offsetHeight > (parseFloat(box.style.minHeight) || 0)) box.style.minHeight = box.offsetHeight + 'px'; };

// ── The strip ──────────────────────────────────────────────────────────────
/** The flat and the soft room open on a line of pieces, each at its own size. Swiping it changes the piece in
    the sentence, and changing the piece in the sentence moves the line. It has no ends. */
const strip = $('#strip') && (() => {
  const box = $('#strip'), line = [...new Set([...(BOOT.line || []), ...order])], n = line.length, slots = new Map(), most = (n - 1) >> 1;
  let at = 0, goal = 0, speed = 0, frame = 0, last = 0, X = null, size = 1, on = true, used = false, timer = 0, chosen = '';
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
      if (!slot.view && self.RSA_PIECES) { slot.view = new Preview(byId.get(id(k)), $('.host', slot.el)); slot.view.show(on); }
      // Only the one in the middle can be used and plays. The others wait at the side.
      slot.el.classList.toggle('mid', k === mid); if (slot.view) slot.view.aside = k !== mid;
    }
    box.style.setProperty('--shift', X(at).toFixed(2));
    const now = id(mid); if (now === chosen) chosen = '';
    if (!chosen && now !== open.piece.id) { open.piece = byId.get(now); state.pick = now; syncSays(); save(); }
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
  let swiped = 0;
  box.parentElement.addEventListener('pointerdown', e => {
    if (e.button || !X) return; const closing = !!pop.word || justShut(pop); rest(); hidePop();
    if (dragOf(e)) return; // a dial turns under the finger and a field is typed in: the line stays where it is
    const x0 = e.clientX, y0 = e.clientY, from = at; let moved = false, px = x0, pt = e.timeStamp, v = 0; halt(); chosen = '';
    const move = ev => {
      if (ev.pointerId !== e.pointerId) return; const dx = ev.clientX - x0;
      if (!moved) { if (Math.abs(dx) < 6) return; if (Math.abs(ev.clientY - y0) > Math.abs(dx)) return void end({ pointerId: e.pointerId, type: 'pointercancel' }); moved = true; try { box.setPointerCapture(e.pointerId); } catch { /* lifted */ } }
      const dt = Math.max(1, ev.timeStamp - pt); v = .7 * (ev.clientX - px) / dt + .3 * v; px = ev.clientX; pt = ev.timeStamp;
      at = by(from, -dx); draw();
    };
    const end = ev => {
      if (ev.pointerId !== e.pointerId) return;
      removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      if (moved) { swiped = performance.now(); speed = -v * 1000 / step(); return go(Math.round(by(at, -v * 190))); }
      if (ev.type !== 'pointerup' || closing) return go(Math.round(at));
      // One at the side comes to the middle. The one in the middle answers for itself, or opens under a finger: here its buttons are too small for that.
      const hit = document.elementsFromPoint(ev.clientX, ev.clientY).find(el => el.classList.contains('slot')), off = ([, s]) => { const r = s.el.getBoundingClientRect(); return Math.max(r.left - ev.clientX, ev.clientX - r.right); };
      const k = hit ? [...slots].find(([, s]) => s.el === hit) : [...slots].sort((a, b) => off(a) - off(b))[0]; // between two of them, the nearer one
      if (hit && k[0] === Math.round(at) && finger.matches) openFront(ev, hit); else go(k ? k[0] : Math.round(at));
    };
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  });
  // A swipe that began on a button moved the line. It did not press the button.
  box.parentElement.addEventListener('click', e => { if (performance.now() - swiped < 80) { e.preventDefault(); e.stopPropagation(); } }, true);
  let wheel = 0;
  box.parentElement.addEventListener('wheel', e => { if (!X || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return; e.preventDefault(); rest(); halt(); chosen = ''; speed = 0; at = by(at, e.deltaX); draw(); clearTimeout(wheel); wheel = setTimeout(() => go(Math.round(at)), 90); }, { passive: false });
  // It moves on by itself until someone takes over.
  timer = setInterval(() => { if (used || !on || !X || quiet() || document.hidden || pop.word || bench.open || open.el.contains(document.activeElement) || !finger.matches && open.el.matches(':hover')) return; go(Math.round(goal) + 1); }, 4800);
  const all = fn => slots.forEach(s => s.view && fn(s.view));
  return {
    lay() { measure(); draw(); }, rest,
    to(want) {
      if (!X) return; const now = Math.round(at); if (id(now) === want && !frame) return draw(); if (id(Math.round(goal)) === want) return;
      let d = ((line.indexOf(want) - now) % n + n) % n; if (d > n / 2) d -= n; chosen = want; // the ones on the way are passed, not chosen
      // Far away: take the short way in, not a ride past fifty pieces.
      if (Math.abs(d) > 3) { const near = line.indexOf(want); slots.forEach(s => { if (s.view) s.view.end(); s.el.remove(); }); slots.clear(); at = near - Math.sign(d) * .8; speed = 0; draw(); return go(near); }
      go(now + d);
    },
    mid() { const s = slots.get(Math.round(goal)) || slots.get(Math.round(at)); return s && s.el; },
    view() { const s = slots.get(Math.round(goal)) || slots.get(Math.round(at)); return s && s.view; },
    dress, own() { const s = slots.get(Math.round(at)); return s && s.view && s.view.own; },
    apply() { all(v => v.apply()); dress(); }, sync() { all(v => v.sync()); }, end() {}, calm() { all(v => { v.awake = false; }); },
    show(yes) { on = yes; all(v => v.show(yes)); }
  };
})();

/** The strip of pieces measures itself. A single piece is placed by the stylesheet. */
function fitOpen() { if (strip) strip.lay(); }

// The opening holds one sentence, about one piece.
const open = { el: $('#open'), say: $('#say'), stage: $('#openStage'), piece: BOOT.hero, view: null, seen: true, show: null };
if (strip) open.view = strip;
const openValues = () => ({ ...valuesOf(open.piece), ...(open.show || {}) });
/** Other browsers hold on to what is on the screen when something above it changes its height. Safari does not, so the pieces under the reader would move
    with every line the sentence gains or loses far above them. */
const anchors = CSS.supports('overflow-anchor', 'auto');
function steady(change) {
  const wall = $('#wall'), top = !anchors && scrollY > 0 && open.say.getBoundingClientRect().bottom < 0 ? wall.getBoundingClientRect().top : null; change();
  const by = top === null ? 0 : wall.getBoundingClientRect().top - top; if (Math.abs(by) > .5) scrollBy({ top: by, behavior: 'instant' });
}
const syncSays = () => steady(() => {
  const piece = open.piece, values = openValues(), ground = open.view && (strip ? strip.own() : open.view.own) || groundOf(piece), parts = P.lead(piece, values, ground);
  sayInto(open.say, parts, piece, values, ground);
  if (!bench.open) fitOpen();
  tone(open.el, ground); if (strip) strip.dress(); wearEdge(); if (!bench.open) $('meta[name=theme-color]').content = ground;
  if (bench.open) syncBench();
});
function fillOpen(again) {
  if (strip) return strip.to(open.piece.id);
  if (!open.seen || bench.open) { open.stale = true; return; }
  open.stale = false;
  if (open.view) open.view.end();
  let host = $('.host', open.stage); open.stage.classList.toggle('own', !!open.piece.hands);
  if (again) { host.remove(); host = hostFor(open.piece); open.stage.append(host); open.stage.classList.remove('in'); void open.stage.offsetWidth; open.stage.classList.add('in'); }
  open.view = new Preview(open.piece, host, { values: openValues });
}
function hostFor(piece) {
  const host = document.createElement('div');
  host.className = 'host' + (piece.fill ? ' fill' : '') + (piece.sharp ? ' sharp' : ''); host.setAttribute('aria-hidden', 'true');
  host.style.cssText = P.frameCss(piece);
  return host;
}
/** Put a piece in the sentence. */
function setPick(id) {
  const piece = byId.get(id); if (!piece) return;
  state.pick = id;
  steady(() => {
    if (open.piece.id !== id) { open.piece = piece; open.show = null; if (!strip) open.el.style.setProperty('--len', P.plain(P.lead(piece, openValues(), groundOf(piece))).length); fillOpen(true); }
    syncSays();
  });
  save();
}
/** The piece in the opening is live as well. It opens by its own button. One without parts of its own opens by a press on it, too. */
const openFront = (e, from) => whenAsked(() => openBench(open.piece.id, { push: true, from, view: strip ? strip.view() : open.view }), $('#openEdit'), open.piece.id);
$('#openEdit').addEventListener('click', e => openFront(e, strip ? strip.mid() : open.stage));
if (!strip) open.stage.addEventListener('click', e => { if (!showing && !justShut(pop) && !open.piece.hands) openFront(e, open.stage); });
new IntersectionObserver(([e]) => { open.seen = e.isIntersecting; if (!open.seen) stopShow(); if (open.seen && open.stale) fillOpen(true); if (open.view) open.view.show(open.seen && !bench.open); }).observe(open.stage);

/** The one way a word changes, wherever it was touched. On the wall, color and speed
    belong to every piece. In the editor they belong to the piece in front of you. */
function change(scope, key, value) {
  if (strip) strip.rest();
  const wall = scope === 'wall', piece = wall ? open.piece : bench.piece, id = piece.id;
  stopShow();
  if (key === '@piece') { if (wall) setPick(value); else goTo(value); return true; }
  if (!wall) adopt(id);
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
  } else {
    const view = wall ? shownIn() : bench.view; state.edits[id] = next;
    if (view && control === P.baseOf(piece)) view.straight();
    applyPiece(id);
  }
  const view = wall ? shownIn() : bench.view;
  if (view) { if (wall) view.settle(); if (P.isSpeed(control)) view.tour(); else { view.stay(); if (control.type === 'color') view.reveal(key); } }
  syncSays(); save(); return true;
}
/** The live piece in the opening. */
const shownIn = () => strip ? strip.view() : open.view;
const currentOf = (scope, key) => {
  const piece = scope === 'wall' ? open.piece : bench.piece;
  if (key === '@piece') return piece.id; if (key === '@ground') return groundOf(piece); if (key === '@look') return lookOn(piece);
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
  if (c.type === 'color') {
    // A color too close to its sheet turns the sheet over, and in the soft room the whole page with it. Passing by, that would be a flash.
    const base = P.baseOf(piece), sheet = base && c !== base && (scope === 'wall' ? base.value : P.valueOf(base, valuesOf(piece))), list = sheet ? RING.filter(hex => P.gap(hex, sheet) >= .2) : RING;
    return { list, at: nearest(list, now), px: 24, wrap: true };
  }
  if (P.isSpeed(c)) { const list = P.PACES.map(p => p[0]); return { list, at: list.reduce((b, v, i) => Math.abs(v - now) < Math.abs(list[b] - now) ? i : b, 0), px: 38 }; }
  if (c.type === 'range') { const n = Math.min(24, Math.round((c.max - c.min) / c.step)), list = Array.from({ length: n + 1 }, (_, i) => snap(c, c.min + (c.max - c.min) * i / n)); return { list, at: Math.round((now - c.min) / (c.max - c.min) * n), px: 200 / n }; }
  if (c.type === 'select') { const list = c.options.map(o => o.value); return { list, at: list.indexOf(now), px: 40, wrap: true }; }
  return null;
}
const rung = (l, by) => l.wrap ? l.list[((l.at + by) % l.list.length + l.list.length) % l.list.length] : l.list[Math.min(l.list.length - 1, Math.max(0, l.at + by))];
const wordAt = key => $(`[data-w="${CSS.escape(key)}"]`, open.say);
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
      hidePop(); stretch(box);
    }
    const by = Math.round(dx / steps.px); if (by === last) return; last = by;
    change(scope, key, rung(steps, by)); stretch(box);
    $$('.held', box).forEach(w => w.classList.remove('held')); const el = find(); if (el) el.classList.add('held');
    if (scope === 'bench' && bench.key !== key) selectWord(key, false, true);
  };
  const end = ev => {
    if (ev.pointerId !== e.pointerId) return;
    removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
    $$('.held', box).forEach(w => w.classList.remove('held'));
    if (steps) { slid = performance.now(); $('#status').textContent = (find() || word).textContent; box.style.minHeight = ''; if (scope === 'bench') keepName(); }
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
  const key = word.dataset.w; whenAsked(() => scope === 'bench' ? selectWord(key, e.detail === 0) : openPop(word.isConnected ? word : wordAt(key)), word, key !== '@piece' && open.piece.id);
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
  // Round to coral, one name at a time. Only names that leave the sentence as tall as it is: the page under it must not jump.
  const word = `[data-w="${CSS.escape(main.var)}"]`, names = [0, 1, 2, 3, 4, 5, 6, 7].map(k => k ? P.nameOf(RING[(at + k) % n]) : P.nameOf(main.value));
  const tall = heights(open.say, names.map(name => copy => { $(word, copy).firstChild.nodeValue = name; })), path = [1, 2, 3, 4, 5, 6, 7].filter(k => tall[k] === tall[0]);
  if (path.length < 3) return;
  path.forEach((k, i) => showTimers.push(setTimeout(() => put(RING[(at + k) % n]), 1300 + i * 95)));
  showTimers.push(setTimeout(() => { const el = $('.held', open.say); if (el) el.classList.remove('held'); }, 2150));
  path.slice(0, -1).reverse().forEach((k, i) => showTimers.push(setTimeout(() => put(RING[(at + k) % n]), 3900 + i * 80)));
  showTimers.push(setTimeout(stopShow, 4400));
}
for (const type of ['wheel', 'touchmove', 'keydown', 'scroll']) addEventListener(type, stopShow, { passive: true, once: true });

// ── Controls for one word ──────────────────────────────────────────────────
const PAINTS = ['#ff5a36', '#f2b01e', '#a8cf2a', '#1b7a55', '#35c4c0', '#3f9bf0', '#2034cb', '#8a2f5c', '#e8457a', '#17171c', '#ffffff'];
/** Colors for a sheet or a card: quiet ones, by day and by night. */
const SHADES = ['#ffffff', '#f3f2ee', '#ede3d4', '#f3e3e1', '#e1e8dd', '#e8edf3', '#e8e4f3', '#2b2b31', '#151518', '#131b2b', '#13211b', '#26151a'];
function lookHtml(piece, now) {
  const main = P.mainOf(piece), accent = P.accentOf(piece), base = P.baseOf(piece);
  return `<div class="ctl" data-key="@look"><div class="looks${accent && accent !== main ? ' two' : ''}" role="radiogroup" aria-label="Looks" style="--b:${groundOf(piece)}">${looksOf(piece).map(([name, set], i) => `<button class="look" type="button" role="radio" data-look="${i}" aria-checked="${i === now}" tabindex="${i === Math.max(0, now) ? 0 : -1}" style="--a:${set[main.var]}${accent ? `;--a2:${set[accent.var]}` : ''}${base ? `;--b:${set[base.var]}` : ''}"><i></i><span>${name}</span></button>`).join('')}</div></div>`;
}
const hueOf = hex => { const [, C, h] = P.toLch(hex); return C < .01 ? 0 : (h * 180 / Math.PI + 360) % 360; };
/** The colors offered for one word, its own first. */
const dotsOf = (piece, key) => { const c = piece.controls.find(x => P.keyOf(x) === key); return [...new Set([String(c ? c.value : piece.ground).toLowerCase(), ...(!c ? byHue : c === P.baseOf(piece) ? SHADES : PAINTS)])]; };
const picker = (scope, key) => {
  const piece = scope === 'wall' ? open.piece : bench.piece, value = currentOf(scope, key);
  if (key === '@piece') return pieceHtml(piece);
  if (key === '@look') return lookHtml(piece, value);
  if (key === '@ground') return colorHtml({ key, label: 'Background' }, value, dotsOf(piece, key));
  const c = piece.controls.find(x => P.keyOf(x) === key);
  if (c.type === 'color') return colorHtml({ key, label: c.label }, value, dotsOf(piece, key));
  if (c.type === 'range') return rangeHtml(c, value);
  if (c.type === 'select') return `<div class="ctl" data-key="${esc(key)}"><div class="seg" role="radiogroup" aria-label="${esc(c.label)}">${c.options.map(o => `<label><input type="radio" name="opt" value="${esc(o.value)}"${o.value === value ? ' checked' : ''}><span>${esc(o.label)}</span></label>`).join('')}</div></div>`;
  return `<div class="ctl" data-key="${esc(key)}"><div class="txt"><input class="txt-in" type="text" value="${esc(value)}" maxlength="${c.max || 60}" autocomplete="off" enterkeyhint="done" aria-label="${esc(c.label)}"><i aria-hidden="true">${c.max || 60} of ${c.max || 60}</i></div></div>`;
};
/** A field that takes no more letters says so, or it seems broken. */
for (const type of ['beforeinput', 'input']) addEventListener(type, e => {
  const t = e.target; if (!t.matches || !t.matches('.txt-in')) return;
  const full = t.value.length >= t.maxLength && (type === 'input' || t.selectionStart === t.selectionEnd && !!e.data), box = t.parentNode;
  if (type === 'input' || full) { if (full && !box.classList.contains('full')) $('#status').textContent = `No more than ${t.maxLength} letters`; box.classList.toggle('full', full); }
}, true);
function colorHtml(c, value, paints) {
  const hue = hueOf(value), label = esc(c.label);
  return `<div class="ctl" data-key="${esc(c.key)}"><div class="slide hue" style="--c:${value};--p:${hue / 360}"><input type="range" min="0" max="360" step="1" value="${Math.round(hue)}" aria-label="${label}, hue" aria-valuetext="${esc(P.nameOf(value))}"></div>` +
    `<div class="row"><div class="paints${paints.length > 14 ? ' many' : ''}" role="radiogroup" aria-label="${label}">${paints.map((p, i) => { const on = p === value.toLowerCase(); return `<button class="paint" type="button" role="radio" data-paint="${p}" aria-checked="${on}" aria-label="${esc(P.nameOf(p))}" title="${esc(P.nameOf(p))}" style="--c:${p}" tabindex="${on || !i ? 0 : -1}"><i></i></button>`; }).join('')}</div>` +
    `<div class="mix"><span class="chip" style="--c:${value}"><input type="color" value="${value}" aria-label="${label}, pick any color"></span><input class="hex" type="text" value="${value}" maxlength="40" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="${label}, color code"></div></div></div>`;
}
const share = (c, v) => (v - c.min) / (c.max - c.min || 1);
function rangeHtml(c, value) {
  const steps = P.isSpeed(c) ? P.PACES.map(p => p[0]).filter(v => v >= c.min && v <= c.max) : [0, .3, .5, .7, 1].map(f => snap(c, c.min + f * (c.max - c.min)));
  const said = steps.map(v => P.wordFor(c, v)), wordy = !/\d/.test(said.join('')) && new Set(said).size === said.length, now = P.wordFor(c, value);
  const longest = Math.max(...[c.min, snap(c, c.min + c.step), snap(c, c.max - c.step), c.max].map(v => P.show(c, v).length));
  return `<div class="ctl" data-key="${esc(P.keyOf(c))}"><div class="dial"><div class="slide" style="--p:${share(c, value)}"><input type="range" min="${c.min}" max="${c.max}" step="${c.step}" value="${value}" aria-label="${esc(c.label)}" aria-valuetext="${esc(now)}"></div><output style="--n:${longest}">${esc(P.show(c, value))}</output></div>` +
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
  if (key === '@piece') {
    const picked = $('[data-pick][aria-checked=true]', row), there = $(`[data-pick="${CSS.escape(value)}"]`, row);
    if (there) { if (there !== picked) $$('[data-pick]', row).forEach(b => { b.setAttribute('aria-checked', String(b === there)); b.tabIndex = b === there ? 0 : -1; }); return; }
    { const box = document.createElement('div'); box.innerHTML = picker(scope, key); $('.names', row).innerHTML = $('.names', box).innerHTML; $('.kinds', row).innerHTML = $('.kinds', box).innerHTML; } return; }
  if (key === '@look') { $('.looks', row).style.setProperty('--b', groundOf(bench.piece)); return $$('.look', row).forEach((b, i) => { b.setAttribute('aria-checked', String(i === value)); b.tabIndex = i === Math.max(0, value) ? 0 : -1; }); }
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
    slide.style.setProperty('--p', share(c, value)); $('output', row).textContent = P.show(c, Number(value)); input.setAttribute('aria-valuetext', now);
    $$('[data-step]', row).forEach(b => { const on = b.textContent === now; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
  } else { const text = $('.txt-in', row); if (text && from !== text && text.value !== value) { text.value = value; text.parentNode.classList.remove('full'); } }
}
function onField(e, scope) {
  const t = e.target, row = t.closest('.ctl'); if (!row) return;
  const key = row.dataset.key;
  if (t.classList.contains('hex')) {
    // A code counts as soon as it is whole. What is pasted counts at once, and anything else with Enter or when the field is left.
    const pasted = /^insert(From|Replacement)/.test(e.inputType || ''), done = e.type === 'change', color = colorIn(t.value); t.fresh = false; t.removeAttribute('aria-invalid');
    if (!color || !done && !pasted && !/^\s*#?[0-9a-f]{6}\s*$/i.test(t.value)) { if (done && !color) t.setAttribute('aria-invalid', 'true'); return; }
    change(scope, key, color); if (done || pasted) t.value = color;
  } else if (t.closest('.hue')) {
    const [L, C] = P.toLch(currentOf(scope, key)), pale = key === '@ground', base = P.baseOf(scope === 'wall' ? open.piece : bench.piece), turn = t.value * Math.PI / 180;
    // A sheet stays as light or as dark as it is and only takes a breath of the color.
    change(scope, key, P.toHex(base && key === base.var ? [Math.min(.93, Math.max(.22, L)), Math.max(C, .035), turn] : [C < .03 ? (pale ? .86 : .62) : L, C < .03 ? (pale ? .08 : .17) : Math.max(C, pale ? .06 : .12), turn]));
  } else change(scope, key, t.value);
  syncField(row, scope, t);
}
function onFieldClick(e, scope) {
  const b = e.target.closest('[data-paint],[data-step],[data-pick],[data-kind],[data-look]'); if (!b) return false;
  const row = b.closest('.ctl');
  if (b.dataset.look) { bench.view.stay(); bench.view.straight(); wear(bench.piece, looksOf(bench.piece)[b.dataset.look][1]); bench.view.reveal(P.mainOf(bench.piece).var); syncField(row, scope, null); return true; }
  if (b.dataset.kind) { kind = b.dataset.kind; const box = document.createElement('div'); box.innerHTML = picker(scope, '@piece'); $('.names', row).innerHTML = $('.names', box).innerHTML; $('.names', row).scrollTop = 0; $$('[data-kind]', row).forEach(k => k.setAttribute('aria-pressed', String(k === b))); return true; }
  change(scope, row.dataset.key, b.dataset.paint || b.dataset.step || b.dataset.pick);
  if (row.isConnected) syncField(row, scope, null);
  // In the editor another piece brings other controls, so the list is gone. The word it hung on is still there.
  else if (!e.detail && b.dataset.pick) { const word = $('.bench-name .w.piece', bench.el); if (word) word.focus({ preventScroll: true }); }
  return true;
}
/** What somebody typed or pasted as a color: a code with or without its #, short or long, or anything else a style sheet can read. */
function colorIn(text) {
  const said = text.trim().replace(/;$/, ''), code = (/^#?([0-9a-f]{3,8})$/i.exec(said) || [])[1];
  if (code && code.length !== 5 && code.length !== 7) return '#' + (code.length < 5 ? [...code.slice(0, 3)].map(x => x + x).join('') : code.slice(0, 6)).toLowerCase();
  return /^([a-z]+|(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(.*\))$/i.test(said) && !/^(inherit|initial|unset|revert|currentcolor|transparent)$/i.test(said) && CSS.supports('color', said) ? toHex(said) : null;
}
// The code is marked whole when the field is entered, so a new one takes its place. It is never left with anything but the color that shows.
const isHex = t => !!t.matches && t.matches('.ctl .hex');
addEventListener('focusin', e => { if (isHex(e.target)) e.target.fresh = true; });
addEventListener('click', e => { const t = e.target; if (isHex(t) && t.fresh) { t.fresh = false; t.select(); } });
addEventListener('change', e => { if (isHex(e.target)) onField(e, e.target.closest('#pop') ? 'wall' : 'bench'); });
addEventListener('focusout', e => { const t = e.target; if (isHex(t)) { t.value = $('input[type=color]', t.closest('.ctl')).value; t.removeAttribute('aria-invalid'); } });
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
  if (mouse) { e.preventDefault(); on = true; try { row.setPointerCapture(e.pointerId); } catch { /* lifted */ } put(x); input.focus({ preventScroll: true, focusVisible: false }); }
  addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
});

// ── The panel for a word in the opening ────────────────────────────────────
const pop = $('#pop');
function hidePop() { if (pop.word) { try { pop.hidePopover(); } catch { /* already gone */ } } }
function openPop(word, still = false) {
  const key = word.dataset.w, piece = open.piece, again = pop.word === word;
  if (again || pop.closed && pop.closed.word === word && performance.now() - pop.closed.at < 400) { pop.closed = null; return hidePop(); }
  kind = null;
  const main = P.mainOf(piece), base = P.baseOf(piece), own = key === '@ground' || base && key === base.var;
  const head = key === '@piece' ? '' : `<div class="ctl-head"><span>${key === '@ground' ? 'Background' : own ? esc(base.label) : main && key === main.var ? 'Your color' : 'Speed'}${own ? '' : ' <small>on every piece</small>'}</span>${own || !main || key !== main.var ? '' : '<button class="text-btn" type="button" data-own>Own colors</button>'}</div>`;
  if (pop.contains(toastBox)) document.body.append(toastBox);
  pop.innerHTML = head + picker('wall', key) + '<button class="go" type="button" data-copy><span class="txt">Copy the prompt</span></button>';
  pop.classList.toggle('wide', key === '@piece');
  pop.style.cssText = ''; pop.classList.remove('whole'); pop.classList.toggle('still', still);
  if (pop.showPopover) pop.showPopover(); else pop.setAttribute('open', '');
  placePop(word);
  pop.word = word; word.setAttribute('aria-expanded', 'true');
  showPicked(pop, 60);
  const first = $('[role=radio][aria-checked=true],input:not([type=color])', pop); if (first) first.focus({ preventScroll: true });
  swapped(() => { if (!pop.showPopover || pop.matches(':popover-open')) return; pop.word = pop.closed = null; openPop(word.isConnected ? word : wordAt(key), true); });
}
/** The panel keeps clear of the sentence, of the buttons that come next and of the piece that shows the change. On a desktop it goes under the card with the prompt,
    or over it where there is more room. Anywhere else it lies along the bottom edge (app.css) and has the next button in it. */
function placePop(word) {
  const names = $('.names', pop);
  if (wide.matches) {
    const card = { top: $('.open .cue').getBoundingClientRect().top, bottom: $('.open-do').getBoundingClientRect().bottom, left: $('.open .cue').getBoundingClientRect().left };
    const h = pop.offsetHeight, under = innerHeight - card.bottom - 16, over = card.top - $('.astryx-app-shell-header').getBoundingClientRect().bottom - 16, most = Math.max(under, over), rest = names ? h - names.offsetHeight : h;
    const left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, card.left)); let top;
    if (h <= under) top = card.bottom + 8;
    // Four rows of names at least, and the last one cut in the middle: that is how a list says that it goes on.
    else if (h <= over || names && most - rest >= 168) { if (names) { const row = $('button', names).offsetHeight || 43; names.style.maxHeight = Math.min(names.offsetHeight, (Math.floor((most - rest) / row - .5) + .5) * row) + 'px'; } top = h > over && most === under ? card.bottom + 8 : card.top - 8 - pop.offsetHeight; }
    else { pop.classList.add('whole'); top = Math.max(8, Math.min(innerHeight - pop.offsetHeight - 8, open.say.getBoundingClientRect().bottom + 10)); }
    pop.style.cssText = `left:${left}px;top:${top}px`; return;
  }
  // The whole sentence stays in sight, or with the long list of pieces at least the word itself.
  const edge = innerHeight - parseFloat(getComputedStyle(pop).bottom) - pop.offsetHeight, low = (names ? word : open.say).getBoundingClientRect().bottom + 14 - edge;
  if (low > 0 && !lying.matches) { pop.back = { from: pop.back ? pop.back.from : scrollY, to: scrollY + low }; scrollBy({ top: low, behavior: calm.matches ? 'auto' : 'smooth' }); }
}
/** The chosen piece and its kind, both in sight. */
function showPicked(box, above) {
  const on = $('.names [aria-checked=true]', box), kind = $('.kinds [aria-pressed=true]', box);
  if (on) $('.names', box).scrollTop = on.offsetTop - $('.names', box).offsetTop - above;
  if (kind) $('.kinds', box).scrollLeft = kind.offsetLeft - 60;
}
pop.addEventListener('toggle', e => {
  if (e.newState !== 'closed' || !pop.word || pop.matches(':popover-open')) return;
  pop.word.removeAttribute('aria-expanded'); pop.closed = { word: pop.word, at: performance.now() }; pop.word = null;
  // The page goes back to where it was, unless the next word is opened or somebody has scrolled since.
  setTimeout(() => { const { back } = pop; if (!back || pop.word) return; pop.back = null; if (Math.abs(scrollY - back.to) < 3) scrollTo({ top: back.from, behavior: calm.matches ? 'auto' : 'smooth' }); }, 220);
});
pop.addEventListener('input', e => onField(e, 'wall'));
pop.addEventListener('click', e => { const b = e.target.closest('[data-copy]'); if (b) return void copyOpen(b);
  if (e.target.closest('[data-own]')) { const was = state.tint, paint = hex => { paintAll(hex); if (pop.word) $$('.ctl', pop).forEach(row => syncField(row, 'wall')); }; paint(null); return void toast('Every piece has its own colors again.', 'Undo', () => paint(was)); }
  if (onFieldClick(e, 'wall') && pop.word && !pop.word.isConnected) { const el = $(`.w[data-w="@piece"]`, open.say); if (el) { pop.word = el; el.setAttribute('aria-expanded', 'true'); } } });
pop.addEventListener('keydown', arrows);
// Behind its last part, or before its first, Tab goes on from the word the panel belongs to. The panel itself stands at the end of the page.
pop.addEventListener('keydown', e => {
  if (e.key !== 'Tab' || !pop.word) return; const parts = $$('button,input', pop).filter(el => el.tabIndex >= 0 && el.offsetWidth), { word } = pop;
  if (e.target === parts[e.shiftKey ? 0 : parts.length - 1]) { hidePop(); word.focus({ preventScroll: true }); }
});
// A wheel turned over the panel moves the list in it, and never the page under it: that would close the panel.
pop.addEventListener('wheel', e => { if (Math.abs(e.deltaY) >= Math.abs(e.deltaX) && ![e.target.closest('.names'), pop].some(box => box && box.scrollHeight > box.clientHeight + 1)) e.preventDefault(); }, { passive: false });
addEventListener('scroll', () => { if (pop.word && wide.matches) hidePop(); }, { passive: true });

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
/** The button says for a moment that it copied. It keeps its width meanwhile, or whatever stands beside it would jump, so the words are the longest that fit. */
function flash(button, on, words = []) {
  const text = $('.txt', button), was = button.classList.contains('done'); clearTimeout(button.timer);
  if (text && !labels.has(button)) labels.set(button, text.textContent);
  if (on && !was) Object.assign(button.style, { width: getComputedStyle(button).width, flex: 'none', paddingInline: '0' });
  button.classList.toggle('done', on);
  if (text) for (const word of on ? [...words, 'Copied'] : [labels.get(button)]) { text.textContent = word; if (text.offsetWidth <= button.clientWidth - 8) break; }
  if (on) button.timer = setTimeout(() => flash(button, false), 1700); else Object.assign(button.style, { width: '', flex: '', paddingInline: '' });
}
function copy(text, button, said, words) {
  flash(button, true, words); // shown at once; taken back if the browser refuses
  $('#status').textContent = said;
  return writeClipboard(text).then(() => true, () => { flash(button, false); $('#status').textContent = ''; toast('Your browser blocked copying. Open the piece and select the text by hand.'); return false; });
}
const promptText = piece => P.prompt(piece, valuesOf(piece), groundOf(piece));
const PASTE = ['Copied. Now paste it.', 'Copied. Paste it.'];
const copyOpen = button => { const piece = open.piece; return copy(P.prompt(piece, openValues(), groundOf(piece)), button, 'Prompt copied', PASTE); };
$('#openCopy').addEventListener('click', e => copyOpen(e.currentTarget));

let toastTimer = 0;
const toastBox = $('#toast');
pop.addEventListener('beforetoggle', e => { if (e.newState === 'closed' && pop.contains(toastBox)) document.body.append(toastBox); });
function toast(text, action, run) {
  const box = toastBox, from = document.activeElement; clearTimeout(toastTimer);
  (bench.open ? bench.el : pop.word ? pop : document.body).append(box); // a modal dialog covers everything outside it, and so does an open panel
  box.textContent = ''; delete box.dataset.about; box.append(Object.assign(document.createElement('span'), { textContent: text }));
  if (action) { const b = Object.assign(document.createElement('button'), { type: 'button', textContent: action }); b.onclick = e => { swapped(); box.hidden = true; run(); if (!e.detail && from.isConnected) from.focus({ preventScroll: true }); }; box.append(b); }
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
// An iPhone shows the pressed look (:active) only on a page that listens for touches.
document.addEventListener('touchstart', () => {}, { passive: true });
let pressed = null;
$('#wall').addEventListener('pointerdown', e => { pressed = { x: e.clientX, y: e.clientY }; }, { passive: true, capture: true });
$('#wall').addEventListener('click', e => {
  if (showing) return;
  const kit = e.target.closest('[data-style]'); // a whole kit, as rules an AI can build from
  if (kit) return void copy(ready.then(() => styles[kit.dataset.style]), kit, 'Style copied');
  const tile = e.target.closest('.tile'); if (!tile) return;
  const id = tile.dataset.id, button = e.target.closest('.copy');
  if (button) {
    const piece = byId.get(id), undo = piece && sayOnTile(tile, piece);
    copy(piece ? promptText(piece) : ready.then(() => promptText(byId.get(id))), button, 'Prompt copied').then(ok => { if (!ok && undo) undo(); else if (ok) setPick(id); });
    return;
  }
  // A piece on the wall is the real thing: pressing a part of it uses that part, and a press that just misses the part must not throw anybody into the
  // editor. So its name and "Customize" open it. Only a piece that has nothing to press, like a loader or a background, opens by a press on it as well.
  const asked = e.target.closest('.edit,h3'), dragged = pressed && e.detail && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > 8;
  if (!asked && (tile.kit || tile.classList.contains('own') || dragged || justShut(pop))) return;
  if (e.metaKey || e.ctrlKey || e.shiftKey) { if (!e.target.closest('a')) window.open(`${BOOT.base}/${id}`, '_blank', 'noopener'); return; }
  e.preventDefault();
  whenAsked(() => openBench(id, { push: true, from: e.detail ? tile : null }), asked || tile, id);
});

// Shelves: the bar follows the scroll and wears the color of the shelf under it.
const catLinks = new Map($$('.cats a').map(a => [a.dataset.shelf, a]));
const sideLinks = new Map($$('[data-side]').map(a => [a.dataset.side, a]));
const cats = $('.cats'), bar = $('#bar');
const barLid = $('#barLid');
new IntersectionObserver(([e]) => { barLid.classList.toggle('on', !e.isIntersecting && e.boundingClientRect.bottom < 1); wearEdge(); }, { rootMargin: '-1px 0px 0px 0px' }).observe($('.open'));
new IntersectionObserver(([e]) => { atEnd = e.isIntersecting; wearEdge(); }).observe($('.foot'));
let currentShelf;
function markShelf(id) {
  if (id === currentShelf) return; currentShelf = id;
  catLinks.forEach((a, key) => { a.classList.toggle('on', key === id); if (key === id) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
  sideLinks.forEach((a, key) => { if (key === id) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
  const a = catLinks.get(id) || $('.cats a'), { ink, soft } = P.inkOf(a.dataset.g.toLowerCase());
  bar.style.setProperty('--bg', a.dataset.g); barLid.style.setProperty('--bg', a.dataset.g); bar.style.setProperty('--bi', ink); bar.style.setProperty('--bs', soft); wearEdge();
  const mine = $('.mine', cats); // stays at the left edge, over whatever slides by
  cats.scrollTo({ left: id ? a.offsetLeft - cats.offsetLeft - 16 - (mine ? mine.offsetWidth + 14 : 0) : 0, behavior: calm.matches ? 'auto' : 'smooth' });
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
  e.preventDefault(); if (query || onlySaved) { find.value = ''; onlySaved = false; filter('shelf'); }
  const id = a.dataset.shelf || a.dataset.side, shelf = document.getElementById(id);
  history.replaceState((history.state || {}).find ? null : history.state, '', `${BOOT.home}#${id}`);
  shelf.scrollIntoView({ behavior: calm.matches || !e.detail ? 'auto' : 'smooth' });
};
cats.addEventListener('click', toShelf);
// While somebody looks for something the part about AI tools steps back. Its link brings it out again.
addEventListener('click', e => { if (looking() && e.target.closest && e.target.closest('a[href="#ai"]') && !e.metaKey && !e.ctrlKey) { find.value = ''; onlySaved = false; filter('shelf'); } });
cats.addEventListener('focusin', e => { if (!byHand) e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
$('.astryx-side-nav').addEventListener('click', toShelf);

// Search and saved.
// A phone and a desktop each have their own search box. They always say the same.
const boxes = [$('#q'), $('#qw')];
const find = { get el() { return boxes[wide.matches ? 1 : 0]; }, get value() { return this.el.value; }, set value(v) { boxes.forEach(b => { b.value = v; }); }, focus() { this.el.focus({ preventScroll: true }); }, blur() { this.el.blur(); } };
let query = '', asked = '', onlySaved = false;
/** What a piece is called and does, with the name of its shelf, and apart from that the other words people use for the whole shelf. Those only count when nothing else is found:
    a shelf with one player on it would otherwise answer to "player" with everything that stands there. */
const hay = new Map();
function wordsFor(id) {
  if (hay.has(id)) return hay.get(id);
  const piece = byId.get(id), { title, find } = tiles.get(id).closest('.shelf').dataset; if (!piece) return [`${$('h3', tiles.get(id)).textContent} ${title}`.toLowerCase(), find.toLowerCase()];
  const own = [[piece.name, P.callOf(piece), piece.about, ...piece.tags, title].join(' ').toLowerCase(), find.toLowerCase()]; hay.set(id, own); return own;
}
const says = ([own, more], terms, loose) => { const text = loose ? own + ' ' + more : own; return terms.every(t => P.says(text, t)); };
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
const getWords = () => { wordsOf ||= fetch(BOOT.words).then(r => r.json()).then(all => { wordsOf = all; if (looking()) { filter(); keepSeen(); } }, () => { wordsOf = null; $('#empty').classList.remove('unsure'); }); };
function lookOver(terms, shown) {
  overs.forEach(o => { o.hidden = true; });
  if (!overs.length || !(terms.length || onlySaved)) return;
  // "We have not made that one" is only said when the other rooms have been asked as well.
  getWords(); $('#empty').classList.toggle('unsure', !!wordsOf.then); if (wordsOf.then) return;
  const roomOf = over => BOOT.others.find(o => o.key === over.dataset.room), count = (room, loose) => wordsOf[room.key].filter(([id, ...text]) => says(text, terms, loose) && (!onlySaved || state.saved.includes(id))).length;
  const loose = !shown && !overs.some(over => count(roomOf(over)));
  for (const over of overs) {
    const next = roomOf(over), n = count(next, loose);
    if (!n) continue;
    $('.w', over).textContent = shown ? `${n} more` : `${n} ${n === 1 ? 'piece' : 'pieces'}`;
    $('.say > :last-child', over).textContent = `in ${next.name}.`;
    $('b', over).textContent = n === 1 ? 'Show it' : 'Show them';
    over.href = next.path + '?' + new URLSearchParams({ ...(terms.length ? { q: find.value.trim() } : {}), ...(onlySaved ? { saved: 1 } : {}) });
    over.style.cssText = next.tone; over.hidden = false;
    if (!shown) $('#empty').hidden = true;
  }
  const on = overOn(); on.forEach(o => o.classList.toggle('sole', on.length === 1));
}
/** A shorter page can leave the results above the screen. */
const toFirst = () => $('#wall').scrollIntoView({ behavior: 'instant' });
const keepSeen = () => { if (query && (overOn().pop() || $('#wall')).getBoundingClientRect().bottom < innerHeight / 2) toFirst(); };
/** With every word typed the results begin again, so their beginning is what is shown: not somewhere above the screen, and not far down either. */
const showFirst = () => { const { top } = $('#wall').getBoundingClientRect(), edge = wide.matches ? 0 : bar.offsetHeight; if (query && (top < edge - 2 || top > (wide.matches ? 160 : edge + 2))) toFirst(); };
/** One step further in the history. The place that is left is ours to give back: after Back a browser puts its own number in again, and that one can be old. */
function stepTo(state, url, y = scrollY) { history.scrollRestoration = 'manual'; history.replaceState({ ...history.state, y }, ''); history.pushState(state, '', url); }
const settle = () => setTimeout(() => { leaving = false; if (!bench.open) history.scrollRestoration = 'auto'; }, 400);
/** Looking for something, or at what was saved, is a step of its own. Back, the cross in the field and "Show everything" all lead to the place it began at. */
let begun = null, leaving = false, lost = false;
const looking = () => document.body.classList.contains('looking');
function comeBack() {
  const { y } = history.state || {}, at = begun || y != null && { y, w: innerWidth }; begun = null;
  if (!at && leaving) return void (lost = true); // reloaded in the search: the place is in the entry that is on its way
  if (at && at.w === innerWidth) scrollTo({ top: at.y, behavior: 'instant' }); else if (wide.matches) scrollTo({ top: 0, behavior: 'instant' }); else return toFirst();
  if (!wide.matches && document.activeElement === find.el && $('#wall').getBoundingClientRect().top > bar.offsetHeight) toFirst(); // the field stays clear of the keyboard
}
/** The address says what is shown, so that a reload, Back and Forward bring the same thing back. */
function sayWhere(begins) {
  if (leaving || bench.open || location.pathname !== BOOT.home) return;
  const url = new URL(location.href), put = (key, value) => { if (value) url.searchParams.set(key, value); else url.searchParams.delete(key); };
  put('q', query && asked); put('saved', onlySaved && '1'); if (looking()) url.hash = '';
  if (url.href === location.href) return;
  if (begins) { stepTo({ find: true }, url, begun ? begun.y : scrollY); history.scrollRestoration = 'auto'; } else history.replaceState(history.state, '', url);
}
/** And the other way round, after Back or Forward. */
function follow() {
  const says = new URLSearchParams(location.search), q = (says.get('q') || '').trim().slice(0, 60), saved = says.has('saved') && !!state.saved.length;
  if (q === asked && saved === onlySaved) return false;
  find.value = q; onlySaved = saved; whenReady(() => { filter('history'); if (looking()) toFirst(); }); return true;
}
function filter(by = 'hand') {
  if (!state.saved.length) onlySaved = false;
  const was = looking(), began = { y: scrollY, w: innerWidth };
  asked = find.value.trim(); query = asked.toLowerCase(); $('.find').classList.toggle('has', !!find.value);
  const terms = query.split(/\s+/).filter(Boolean), pick = loose => new Set(order.filter(id => (!onlySaved || state.saved.includes(id)) && says(wordsFor(id), terms, loose)));
  let hits = pick(false); if (!hits.size && terms.length) hits = pick(true); const shown = hits.size;
  for (const [id, tile] of tiles) tile.hidden = !hits.has(id);
  const narrowed = terms.length > 0 || onlySaved; if (narrowed && !was) begun = by === 'start' ? null : began;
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
  const out = was && !narrowed && !bench.open;
  if (out && by === 'hand' && (history.state || {}).find) { leaving = true; history.back(); setTimeout(() => { leaving = false; }, 1500); } else sayWhere(narrowed && !was && by === 'hand');
  renderDock(); if (out && by !== 'shelf') comeBack();
}
/** What somebody has saved, in all the rooms: this one shows its own and says how many are in the others. */
function showSaved() {
  if (!onlySaved && !state.saved.length) return toast('Nothing saved yet. Open a piece and press the bookmark.');
  swapped(); onlySaved = !onlySaved; whenReady(() => { filter(); if (looking()) toFirst(); cats.scrollTo({ left: 0 }); });
}
let findTimer = 0;
boxes.forEach(box => box.addEventListener('input', () => { forget(); find.value = box.value; clearTimeout(findTimer); findTimer = setTimeout(() => whenReady(() => {
  filter(); showFirst(); }), 60); }));
boxes.forEach(box => box.addEventListener('focus', () => { if (overs.length) getWords(); }));
/** From the field a key leads straight to what was found. On a phone the keyboard goes, and that is all. */
const toHits = () => { clearTimeout(findTimer); whenReady(() => {
  if (find.value.trim() !== asked) filter(); toFirst(); const hit = $('.tile:not([hidden]) h3 a', $('#wall')); if (wide.matches && hit) hit.focus({ preventScroll: true }); else find.blur(); }); };
for (const form of ['.find', '.find-wide']) $(form).addEventListener('submit', e => { e.preventDefault(); toHits(); });
$('.find').addEventListener('click', () => find.focus());
for (const id of ['#clear', '#foundClear']) $(id).addEventListener('click', e => { swapped(); find.value = ''; onlySaved = false; filter(); if (!e.detail) find.focus(); }); // by a key: the button goes away
addEventListener('keydown', e => {
  if (e.defaultPrevented || e.altKey) return;
  const path = e.composedPath(), typing = /^(INPUT|TEXTAREA|SELECT)$/.test((path[0] || {}).tagName || '');
  if (e.metaKey || e.ctrlKey) {
    // "Select all" in the code means the code, not the whole editor.
    const pre = bench.open && !typing && e.key.toLowerCase() === 'a' && $('.code pre', bench.el), sel = pre && getSelection();
    if (pre && (pre.contains(document.activeElement) || pre.contains(sel.anchorNode))) { e.preventDefault(); sel.selectAllChildren(pre); }
    return;
  }
  if (bench.open) {
    // The arrow keys go to the next piece, unless a part of this one or a row of choices has them.
    if (!typing && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !path.some(n => n instanceof ShadowRoot) && !(e.target.closest && e.target.closest('[role=radiogroup],[role=tablist],pre'))) { e.preventDefault(); step(e.key === 'ArrowRight' ? 1 : -1); }
  } else if (e.key === '/' && !typing) { e.preventDefault(); hidePop(); find.focus(); }
  else if (e.key === 'ArrowDown' && wide.matches && path[0] === find.el && find.value) { e.preventDefault(); toHits(); }
  else if (e.key === 'Escape' && document.activeElement === find.el && find.value) { find.value = ''; filter(); }
});

// ── The whole wall ─────────────────────────────────────────────────────────
const dockWall = $('#dockWall');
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
function markDots() { pop.classList.toggle('tinted', !!state.tint); const now = state.tint || 'orig', dots = $$('.dot', dockWall), any = dots.some(d => d.dataset.k === now); dots.forEach((d, i) => { const on = d.dataset.k === now; d.setAttribute('aria-checked', String(on)); d.tabIndex = on || !any && !i ? 0 : -1; }); }
const flipMotion = () => { swapped(); state.paused = !quiet(); if (state.paused) { previews.forEach(v => { v.awake = false; }); if (strip) strip.calm(); else if (open.view) open.view.awake = false; } applyAll(); save(); renderDock(); };
$('#openStill').addEventListener('click', flipMotion);
dockWall.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const k = b.dataset.k;
  if (k === 'pause') return flipMotion();
  if (k === 'saved') return showSaved();
  paintAll(k === 'orig' ? null : k);
});
/** One color for all of it, the piece in the sentence included. */
function paintAll(color) {
  const piece = open.piece, mine = piece && state.edits[piece.id];
  if (mine) { paintKeys(piece).forEach(k => { delete mine[k]; }); if (!Object.keys(mine).length) delete state.edits[piece.id]; }
  stopShow(); state.tint = color; markDots(); if (open.view) open.view.apply(); previews.forEach((v, id) => { v.apply(); dressTile(id); }); syncSays(); save();
}
/** What you saved is a shelf of its own on a phone, once there is something in it. A desktop has it at the side. */
function renderMine() {
  const n = state.saved.length; let b = $('.mine', cats);
  if (!n && !onlySaved) { if (b) b.remove(); return; }
  if (!b) { b = Object.assign(document.createElement('button'), { type: 'button', className: 'mine' }); b.dataset.k = 'saved'; cats.prepend(b); b.addEventListener('click', showSaved); }
  b.textContent = onlySaved ? 'Show all' : `Saved ${n}`; b.setAttribute('aria-pressed', String(onlySaved)); b.classList.toggle('on', onlySaved);
}
function arrows(e) {
  const role = /^Arrow/.test(e.key) && e.target.getAttribute('role'); if (role !== 'radio' && role !== 'tab') return;
  const set = $$(`[role=${role}]`, e.target.closest('[role=radiogroup],[role=tablist]')), next = set[(set.indexOf(e.target) + (/Right|Down/.test(e.key) ? 1 : -1) + set.length) % set.length];
  e.preventDefault(); e.stopPropagation(); next.focus(); next.click();
}
dockWall.addEventListener('keydown', arrows);
$('#sideTools').append(dockWall);
wide.addEventListener('change', () => { hidePop(); find.value = boxes[wide.matches ? 0 : 1].value; watchShelves(); fitOpen(); });

// ── The colors of one piece ────────────────────────────────────────────────
const paintKeys = piece => [P.mainOf(piece), P.accentOf(piece), P.baseOf(piece)].filter(Boolean).map(c => c.var);
/** One set of colors on one piece. What the wall gives it anyway is not written down. */
function wear(piece, set) {
  adopt(piece.id); const edit = { ...(state.edits[piece.id] || {}) }, given = shared(piece), keys = paintKeys(piece);
  for (const c of piece.controls) if (keys.includes(c.var)) {
    const plain = String(given[c.var] ?? c.value).toLowerCase(), now = String(set[c.var] ?? plain).toLowerCase();
    if (now === plain) delete edit[c.var]; else edit[c.var] = now;
  }
  if (Object.keys(edit).length) state.edits[piece.id] = edit; else delete state.edits[piece.id];
  applyPiece(piece.id); if (bench.open || open.piece.id === piece.id) syncSays(); save();
}
const ownPaint = piece => { const keys = paintKeys(piece); return Object.fromEntries(piece.controls.filter(c => keys.includes(c.var)).map(c => [c.var, String(c.value).toLowerCase()])); };
/** Whole sets of colors for a soft piece: the sheet it is pressed out of and its one light. */
const SHEETS = [['Paper', '#f3f2ee', '#f96149'], ['Violet', '#f3f2ee', '#7c6bff'], ['Mist', '#e8edf3', '#2f6fed'], ['Sand', '#ede3d4', '#c4581c'], ['Sage', '#e1e8dd', '#2e7d54'], ['Blush', '#f3e3e1', '#d63d6b'], ['Lilac', '#e8e4f3', '#6c4bdc'],
  ['Night', '#151518', '#f96149'], ['Midnight', '#151518', '#7c6bff'], ['Harbor', '#131b2b', '#58a8ff'], ['Forest', '#13211b', '#5fd08f'], ['Wine', '#26151a', '#ff8a9f']];
/** A piece in other colors, one press each. The first is how it was drawn. */
function looksOf(piece) {
  const main = P.mainOf(piece), base = P.baseOf(piece); if (!main) return [];
  const own = ownPaint(piece), ground = piece.ground.toLowerCase(), list = [['Its own', own]];
  const more = piece.melt ? SHEETS.map(([name, sheet, light]) => [name, { ...own, [base.var]: sheet, [main.var]: light }])
    : TINTS.filter(([, c]) => P.gap(c, ground) >= .2 && P.gap(c, own[main.var]) >= .1).map(([name, c]) => { const set = shared(piece, c); return [name, Object.fromEntries(Object.keys(own).map(k => [k, String(set[k] ?? own[k]).toLowerCase()]))]; });
  for (const look of more) if (!list.some(([, set]) => Object.keys(own).every(k => set[k] === look[1][k]))) list.push(look);
  return list;
}
/** Which of them it wears now. None, once a single color was changed by hand. */
const lookOn = (piece, values = valuesOf(piece)) => looksOf(piece).findIndex(([, set]) => Object.entries(set).every(([k, v]) => String(values[k] ?? piece.controls.find(c => c.var === k).value).toLowerCase() === v));
// ── Editor ─────────────────────────────────────────────────────────────────
const bench = { el: $('#bench'), open: false, piece: null, view: null, gap: null, key: null, left: -1e9 };
const baseTitle = BOOT.title;

let running = null;
/** Pairs are [name, element now, function that finds it afterwards]. On its way back (`shut`) a tile passes under the bar at the top. */
function morph(pairs, change, ground, shut = false) {
  if (running) running.skipTransition(); document.documentElement.classList.toggle('shutting', shut);
  if (!document.startViewTransition || calm.matches || !pairs) return void change();
  const ends = [], top = [bar, $('.astryx-app-shell-header')].map(el => el ? el.getBoundingClientRect() : {}).find(r => r.height && r.top <= 0 && r.bottom > 0);
  pairs.forEach(([name, el]) => { el.style.viewTransitionName = name; });
  const run = running = document.startViewTransition(() => { pairs.forEach(([, el]) => { el.style.viewTransitionName = ''; }); change(); pairs.forEach(([name, , to]) => { const el = to(); if (el) { el.style.viewTransitionName = name; ends.push(el); } }); });
  // What belongs to this one movement is put on its own parts. As a variable on <html> it cost Safari more time than the movement takes.
  const looks = [], look = (part, css) => { try { looks.push(document.documentElement.animate([css, css], { duration: 1, fill: 'both', pseudoElement: '::view-transition' + part })); } catch { /* it moves without */ } };
  run.ready.then(() => { if (pairs.some(([name]) => name === 'bench')) look('-group(bench)', { backgroundColor: ground }); if (shut && top) look('', { clipPath: `inset(${top.bottom}px 0 0 0)` }); }, () => {});
  run.finished.finally(() => { looks.forEach(a => a.cancel()); ends.forEach(el => { el.style.viewTransitionName = ''; }); if (running === run) running = null; });
  run.updateCallbackDone.catch(() => {});
}
/** What a browser moves like this cannot be pressed meanwhile. So a press ends the movement, and what lies under it then gets the press. */
let early = null;
const under = (x, y) => { let el = document.elementFromPoint(x, y); for (let next; el && el.shadowRoot && (next = el.shadowRoot.elementFromPoint(x, y)) && next !== el;) el = next; return el; };
addEventListener('pointerdown', e => { if (!e.isTrusted) return; early = running && !e.button ? { x: e.clientX, y: e.clientY } : null; if (early) running.skipTransition(); }, true);
addEventListener('click', e => {
  const at = early; early = null; if (!at || !e.isTrusted) return;
  const hit = under(at.x, at.y), part = hit && hit.closest(PARTS); if (!part || e.composedPath().includes(part)) return;
  e.preventDefault(); e.stopPropagation(); part.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view: self, detail: 1, clientX: at.x, clientY: at.y }));
}, true);
/** The editor shows the very piece that was on the page, not a copy: what you did to it stays done, and nothing starts again.
    Its place on the page stays open until it comes back. */
function take(piece, view = previews.get(piece.id)) {
  const stage = $('.bench-stage', bench.el), drawn = $('.host', stage), home = $('.host', tiles.get(piece.id)), host = drawn || (view ? view.host : home);
  if (drawn) bench.gap = home; // the server drew it right here, and its tile has an empty place for it
  else { bench.gap = host.cloneNode(false); host.before(bench.gap); carry(host, stage); }
  if (!view) { view = new Preview(piece, host, { held: true }); previews.set(piece.id, view); }
  view.hold(true); return view;
}
function giveBack() {
  const { view, gap } = bench; if (!view) return;
  bench.view = bench.gap = null; view.hold(false); view.show(false);
  if (gap.isConnected) { carry(view.host, gap.parentNode, gap); gap.remove(); }
  else { if (previews.get(view.piece.id) === view) previews.delete(view.piece.id); view.end(); view.host.remove(); }
  dressTile(view.piece.id); if (strip) strip.dress();
  if (guest) { const mine = guest; guest = null; setVersion(state, mine.id, mine); applyPiece(mine.id); if (toastBox.dataset.about === 'guest') toastBox.hidden = true; }
}
function openBench(id, { push = false, from = null, view } = {}) {
  const piece = byId.get(id); if (!piece) return;
  swapped(); hidePop(); stopShow(); const live = view || previews.get(id), ground = live && live.own || groundOf(piece);
  if (push && (history.state || {}).piece !== id) {
    stepTo({ piece: id, wall: true }, `${BOOT.base}/${id}`);
  }
  const host = from && $('.host', from), there = () => $('.bench-stage .host', bench.el); bench.top = !!from && open.stage.contains(from);
  morph(host && (from.matches('.tile') ? [['bench', from, () => bench.el], ['piece', host, there]] : [['piece', host, there]]), () => {
    if (!bench.open) {
      if (!bench.el.firstChild) bench.el.innerHTML = P.frame({ format: state.format });
      bench.el.removeAttribute('open'); bench.el.showModal(); bench.open = true; bench.key = null;
      document.body.classList.add('benched');
      // The wall keeps moving until the editor has covered it.
      const covered = () => { if (bench.open) { previews.forEach(v => v.show(false)); if (open.view) open.view.show(false); } };
      if (running) running.finished.then(covered, covered); else setTimeout(covered, 340);
      bench.el.append($('#status')); $(`[name=format][value=${state.format}]`, bench.el).checked = true;
    }
    swapped(); fillBench(piece, view); $(beside.matches ? '.bench-name' : '.bench-at', bench.el).focus({ preventScroll: true });
  }, ground);
}
function closeBench(fromHistory, still) {
  if (!bench.open) return; swapped();
  if (!fromHistory) {
    // Back takes a moment. Asked for twice, it would leave the library.
    if (history.state && history.state.wall) { if (performance.now() - bench.left > 1000) { bench.left = performance.now(); history.back(); } return; }
    history.replaceState(null, '', BOOT.home + (query ? '?q=' + encodeURIComponent(find.value.trim()) : ''));
  }
  const ground = bench.view.own || groundOf(bench.piece);
  bench.left = -1e9; if (onlySaved && !state.saved.includes(bench.piece.id)) filter();
  const tile = tiles.get(bench.piece.id), shown = tile && !tile.hidden, top = bench.top && open.seen;
  if (shown && !top) { const r = tile.getBoundingClientRect(); if (r.bottom < 100 || r.top > innerHeight - 180) tile.scrollIntoView({ block: 'center' }); }
  const host = $('.bench-stage .host', bench.el);
  morph(!still && (top ? [['piece', host, () => $('.host', strip ? strip.mid() : open.stage)]] : shown && [['bench', bench.el, () => tile], ['piece', host, () => $('.host', tile)]]), () => {
    const id = bench.piece.id;
    swapped(); giveBack(); bench.piece = null; bench.open = false;
    $('#wall').prepend($('#status')); document.body.append(toastBox);
    bench.el.close(); bench.el.textContent = ''; bench.el.classList.remove('reading', 'typing'); bench.el.style.padding = ''; document.body.classList.remove('benched'); document.title = baseTitle;
    tiles.forEach((t, key) => { const v = previews.get(key); if (v) v.show(!!t.seen); });
    if (open.view) open.view.show(open.seen); setPick(id); if (open.stale && open.seen) fillOpen(true);
    if (top) handOver($('#openEdit')); else if (shown) handOver($('h3 a', tile));
    if (fromHistory) follow(); sayWhere(); settle();
  }, ground, true);
}
function step(by) {
  const list = order.filter(id => !tiles.get(id).hidden), at = list.indexOf(bench.piece.id);
  const id = list[(at + by + list.length) % list.length]; if (id) whenAsked(() => { goTo(id); $('#status').textContent = P.callOf(byId.get(id)); }, $(`[data-do=${by > 0 ? 'next' : 'prev'}]`, bench.el), id);
}
function goTo(id) {
  if (!byId.has(id) || id === bench.piece.id) return;
  history.replaceState({ ...(history.state || {}), piece: id }, '', `${BOOT.base}/${id}`); fillBench(byId.get(id));
  const stage = $('.bench-stage', bench.el); stage.classList.remove('in'); void stage.offsetWidth; stage.classList.add('in');
  for (const box of ['.bench-in', '.bench-panel']) $(box, bench.el).scrollTop = 0;
}
/** The frame is drawn once per visit, so going to the next piece keeps your place, your tab and your focus. */
function fillBench(piece, view) {
  giveBack();
  bench.piece = piece; document.title = `${piece.name}: animated component by Regent Studio`;
  $('.bench-stage', bench.el).className = 'bench-stage' + P.kindOf(piece); bench.view = take(piece, view);
  $('.bench-at', bench.el).textContent = $('h3 a', tiles.get(piece.id)).textContent;
  $('.bench-about', bench.el).textContent = piece.about + ' ' + piece.motion;
  $('.bench-title', bench.el).textContent = piece.name; $('.bench-sub', bench.el).textContent = piece.about;
  $('.fine', bench.el).innerHTML = `${piece.credit ? `Based on work by <a href="${esc(piece.credit.url)}" target="_blank" rel="noopener">${esc(piece.credit.by)}</a>, ${esc(piece.credit.license || 'MIT')} License. The credit stays in the code you copy.` : 'Drawn by Regent Studio. Free to use on any site.'} The code comes along with the sentence, so it works in Claude, ChatGPT, Cursor, Lovable and v0.`;
  renderPanel(); syncBench(); keepName();
  const alone = order.filter(id => !tiles.get(id).hidden).length < 2; $$('[data-do=prev],[data-do=next]', bench.el).forEach(b => { b.disabled = alone; });
}
/** Beside the piece the sentence stands over the controls. With a longer or shorter name it would gain or lose a line, and the row somebody is choosing in would jump.
    So it has room for the longest names from the start. */
const nameWatch = new ResizeObserver(([e]) => {
  const name = e.target, w = e.contentRect.width; if (!name.isConnected || !beside.matches) return; name.wide ??= w;
  if (Math.abs(w - name.wide) > .5) requestAnimationFrame(keepName); else stretch(name);
});
function keepName() {
  const name = $('.bench-name', bench.el); nameWatch.disconnect(); if (!name) return; name.style.minHeight = ''; if (!beside.matches) return;
  const words = $$('.w.color,.w.ground', name).map(w => [`[data-w="${CSS.escape(w.dataset.w)}"]`, w.firstChild.nodeValue, dotsOf(bench.piece, w.dataset.w).map(P.nameOf).reduce((a, b) => b.length > a.length ? b : a)]);
  const tall = heights(name, [() => {}, ...words.map(([word, , long], i) => copy => { if (i) $(words[i - 1][0], copy).firstChild.nodeValue = words[i - 1][1]; $(word, copy).firstChild.nodeValue = long; })]);
  name.style.minHeight = Math.max(...tall) + 'px'; name.wide = null; nameWatch.observe(name);
}
const changedKeys = piece => { const v = valuesOf(piece); return Object.keys(v).filter(k => { const c = piece.controls.find(x => P.keyOf(x) === k); return c && String(v[k]).toLowerCase() !== String(c.value).toLowerCase(); }); };
/** Everything about a piece that can be changed, in the order it is offered. */
function keysOf(piece) {
  const main = P.mainOf(piece);
  return [...(looksOf(piece).length > 1 ? ['@look'] : []), ...(main ? [main.var] : []), ...piece.controls.map(P.keyOf).filter(k => !main || k !== main.var), ...(piece.fill || piece.melt ? [] : ['@ground'])];
}
const labelOf = (piece, key) => ({ '@look': 'Looks', '@ground': 'Background', '@piece': 'Pick another piece' })[key] || piece.controls.find(c => P.keyOf(c) === key).label;
/** The same piece in other settings, all of them at once. */
function wearVersion(id, version) {
  setVersion(state, id, version); const here = bench.piece && bench.piece.id === id; if (here) bench.view.straight();
  applyPiece(id); syncSays(); if (here) $$('#trayBody>.ctl').forEach(row => syncField(row, 'bench')); save();
}
const plainAddress = () => { if (location.search) history.replaceState(history.state, '', location.pathname); };
/** The first change to a version from a link makes it the visitor's own. The one they had is a press away for a moment. */
function adopt(id) {
  if (!guest || guest.id !== id) return; const mine = guest; guest = null; plainAddress();
  toast('This version is yours now.', 'Back to my old one', () => wearVersion(id, mine));
}
const rowOf = key => $(`#trayBody>.ctl[data-key="${CSS.escape(key)}"]`);
/** A row of its own for every control. The panel beside the piece shows all of them. On a phone the tabs above choose one, so it never covers the piece. */
function renderPanel() {
  const { piece } = bench, keys = keysOf(piece), saved = state.saved.includes(piece.id);
  if (!keys.includes(bench.key)) bench.key = keys[0];
  $('[data-do=save]', bench.el).setAttribute('aria-pressed', String(saved));
  $('#tabs').innerHTML = keys.map(k => `<button type="button" role="tab" data-tab="${esc(k)}" aria-controls="trayBody">${esc(labelOf(piece, k))}</button>`).join('');
  $('#trayBody').innerHTML = keys.map(k => picker('bench', k)).join(''); $('.tray', bench.el).classList.add('full');
  keys.forEach(k => rowOf(k).insertAdjacentHTML('afterbegin', `<p class="ctl-name">${esc(labelOf(piece, k))}</p>`));
  showTray();
}
function showTray() {
  const { key } = bench, tabs = $('#tabs');
  $$('#trayBody>.ctl').forEach(row => { const on = row.dataset.key === key; row.hidden = !beside.matches && !on; row.classList.toggle('on', on); });
  $$('[role=tab]', tabs).forEach(tab => { const on = tab.dataset.tab === key; tab.setAttribute('aria-selected', String(on)); tab.tabIndex = on ? 0 : -1; if (on) tabs.scrollTo({ left: tab.offsetLeft - tabs.offsetLeft - (tabs.clientWidth - tab.offsetWidth) / 2, behavior: calm.matches ? 'auto' : 'smooth' }); });
  $$('.bench-name .w', bench.el).forEach(w => w.classList.toggle('on', w.dataset.w === key));
  const row = rowOf(key); if (row) showPicked(row, 50);
}
/** Chosen by its word in the sentence or by its tab. While a word is pulled the panel stays where it is, or the word would slip away under the hand. */
function selectWord(key, byKey, still) {
  const old = rowOf('@piece'); if (old && key !== '@piece') old.remove();
  bench.key = key;
  if (key === '@piece' && !old) { kind = null; $('#trayBody').insertAdjacentHTML('afterbegin', picker('bench', key)); rowOf(key).insertAdjacentHTML('afterbegin', `<p class="ctl-name">${labelOf(bench.piece, key)}</p>`); }
  showTray(); const row = rowOf(key); syncField(row, 'bench'); if (!beside.matches || still) return;
  row.scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' });
  const text = $('.txt-in', row), first = byKey && $('[role=radio][aria-checked=true],input:not([type=color])', row);
  if (text) { text.focus({ preventScroll: true }); text.select(); } else if (first) first.focus({ preventScroll: true });
}
/** The code: a page of its own on a phone, the end of the panel beside the piece. */
function read(on) {
  const panel = $('.bench-panel', bench.el), code = $('.code', bench.el), smooth = calm.matches ? 'auto' : 'smooth'; bench.el.classList.toggle('reading', on);
  $$('[data-do=look]', bench.el).forEach(b => { b.setAttribute('aria-expanded', String(on)); b.textContent = b.classList.contains('round') ? on ? 'Customize' : 'Code' : on ? 'Hide the code' : 'See the code'; });
  if (on && !beside.matches && bench.view) bench.view.stay(); // its show would go on unseen behind the code, and take the page to its night side
  if (beside.matches) { const as = $('.as', bench.el), over = as.compareDocumentPosition(code) && getComputedStyle(as).top !== 'auto' ? as.offsetHeight : 0; panel.scrollTo({ top: on ? code.offsetTop - over : 0, behavior: smooth }); } else $('.bench-in', bench.el).scrollTop = 0;
}
const MARK_IN = '\u0001', MARK_OUT = '\u0002';
function currentText(values) {
  const piece = bench.piece;
  return state.format === 'html' ? P.code(piece, values) : state.format === 'react' ? P.react(piece, values) : P.prompt(piece, values, groundOf(piece));
}
let codeFrame = 0;
/** The piece and the sentence answer in the same moment. The long text can wait one frame. */
function syncBench() {
  if (!bench.piece || !bench.open) return;
  const { piece } = bench, values = valuesOf(piece), ground = bench.view && bench.view.own || groundOf(piece), name = $('.bench-name', bench.el); if (!name) return;
  tone(bench.el, ground); $('meta[name=theme-color]').content = ground;
  sayInto(name, P.sentence(piece, values, ground), piece, values, beside.matches ? '#f1f1f3' : ground); // beside the piece it stands on the panel
  $$('.w', name).forEach(w => w.classList.toggle('on', w.dataset.w === bench.key));
  $$('#trayBody>.ctl:not([hidden])').forEach(row => { if (!row.contains(document.activeElement)) syncField(row, 'bench'); });
  const own = !Object.keys(state.edits[piece.id] || {}).length && !state.grounds[piece.id]; $$('[data-do=reset]', bench.el).forEach(b => { b.disabled = own; });
  if (!codeFrame) codeFrame = requestAnimationFrame(renderCode);
}
function renderCode() {
  codeFrame = 0; if (!bench.piece) return;
  const piece = bench.piece, values = valuesOf(piece), marked = { ...values }, pre = $('.code pre', bench.el), main = $('.act .main', bench.el);
  changedKeys(piece).forEach(k => { marked[k] = MARK_IN + values[k] + MARK_OUT; });
  pre.innerHTML = esc(currentText(marked)).replace(/\u0001|\\u0001/g, '<mark>').replace(/\u0002|\\u0002/g, '</mark>'); // in a line of React the two signs are written out
  pre.classList.toggle('wrapped', state.format === 'prompt');
  const label = P.COPIES[state.format];
  if (!main.classList.contains('done')) $('.txt', main).textContent = label;
  labels.set(main, label);
}
/** While somebody types with a phone's keyboard, the editor keeps to the part of the screen that is left: the piece and the field, nothing else. */
function fitKeys() {
  const left = self.visualViewport; if (!left || !bench.open) return;
  const field = document.activeElement, on = !beside.matches && left.scale < 1.05 && innerHeight - left.height > 120 && !!field && field.matches('.tray input[type=text]');
  bench.el.classList.toggle('typing', on); bench.el.style.padding = on ? `${left.offsetTop}px 0 ${Math.max(0, bench.el.offsetHeight - left.offsetTop - left.height)}px` : '';
}
if (self.visualViewport) for (const type of ['resize', 'scroll']) visualViewport.addEventListener(type, fitKeys);
bench.el.addEventListener('focusout', () => setTimeout(fitKeys, 60));

/** This piece with your changes: the page (''), its markdown ('.md') or its install file ('r/', '.json'). */
function addressOf(piece, end = '', from = '', origin = location.origin) {
  const url = new URL(`${BOOT.base}/${from}${piece.id}${end}`, origin), values = valuesOf(piece);
  changedKeys(piece).forEach(k => url.searchParams.set(k.replace(/^--/, ''), String(values[k]).replace(/^#/, '')));
  if (!from && !piece.fill && !piece.melt && groundOf(piece) !== piece.ground.toLowerCase()) url.searchParams.set('ground', groundOf(piece).slice(1));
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
const send = $('#send'), hideSend = () => { if (send.showPopover && send.matches(':popover-open')) send.hidePopover(); };
function openSend(button, still = false) {
  if (!still && justShut(send)) return;
  const piece = bench.piece, item = addressOf(piece, '.json', 'r/', BOOT.origin), whole = encodeURIComponent(promptText(piece));
  const short = encodeURIComponent(`${P.plain(P.sentence(piece, valuesOf(piece), groundOf(piece)))}\n\nThe exact code, with my settings in it, is at ${addressOf(piece, '.md', '', BOOT.origin)}\nUse that code as the source of truth and keep its proportions, colors and timing. If you cannot open the link, ask me to paste the code. It is on my clipboard.`);
  const line = (text, said, label) => `<button role="menuitem" type="button" data-copy="${esc(text)}" data-said="${said}"><span class="txt">${label}</span></button>`;
  send.innerHTML = SEND_TO.map(([name, to, end, room]) => `<a role="menuitem" href="${esc(to + (whole.length < room ? whole : short) + end)}" target="_blank" rel="noopener">Open in ${name}${icon('out')}</a>`).join('') + line(addressOf(piece), 'Link copied', 'Copy a link to your version') + line(`npx shadcn@latest add "${item}"`, 'Install command copied', 'Copy the install command');
  bench.el.append(send); send.classList.toggle('still', still); // a dialog hides everything outside itself
  if (!send.showPopover) return void send.toggleAttribute('open');
  send.showPopover();
  const b = button.getBoundingClientRect(), w = send.offsetWidth, h = send.offsetHeight;
  send.style.left = Math.max(8, Math.min(innerWidth - w - 8, b.right - w)) + 'px'; send.style.top = Math.max(8, b.top - h - 10) + 'px';
  $('a', send).focus({ preventScroll: true });
  swapped(() => { if (!send.matches(':popover-open')) openSend(button, true); });
}
send.addEventListener('keydown', e => {
  const items = $$('[role=menuitem]', send), i = items.indexOf(document.activeElement), to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
  if (to === undefined) return; e.preventDefault(); items[(to + items.length) % items.length].focus();
});
send.addEventListener('click', e => {
  const b = e.target.closest('[data-copy]');
  if (b) copy(b.dataset.copy, b, b.dataset.said).then(ok => ok && setTimeout(hideSend, 900));
  else if (e.target.closest('a')) {
    // The tool may open with an empty box, so the whole prompt is on the clipboard as well.
    if (navigator.clipboard) navigator.clipboard.writeText(promptText(bench.piece)).then(() => toast('Copied too, in case the box opens empty.'), () => {});
    if (send.hidePopover) send.hidePopover();
  }
});
$('#ai').addEventListener('click', e => { const b = e.target.closest('[data-line]'); if (b) copy($(`[data-for="${$('#ai input:checked').value}"] code`).textContent, b, 'Copied'); });

bench.el.addEventListener('input', e => {
  if (e.target.name === 'format') { state.format = e.target.value; flash($('.act .main', bench.el), false); renderCode(); $('.code pre', bench.el).scrollTop = 0; if (bench.el.classList.contains('reading')) read(true); return save(); }
  onField(e, 'bench');
});
bench.el.addEventListener('keydown', arrows);
bench.el.addEventListener('cancel', e => {
  if (e.target !== bench.el) return; e.preventDefault();
  // Safari asks the editor as well when Escape closes a menu that lies on it. Then only the menu goes.
  if (send.showPopover && send.matches(':popover-open')) return void send.hidePopover();
  if (!justShut(send, 250)) closeBench();
});
bench.el.addEventListener('click', e => {
  if (onFieldClick(e, 'bench')) return;
  const tab = e.target.closest('[data-tab]'); if (tab) return selectWord(tab.dataset.tab);
  const b = e.target.closest('[data-do]'); if (!b) return;
  const piece = bench.piece;
  switch (b.dataset.do) {
    case 'close': return closeBench();
    case 'prev': return step(-1);
    case 'next': return step(1);
    case 'look': swapped(); return read(!bench.el.classList.contains('reading'));
    case 'copy': return void copy(currentText(valuesOf(piece)), b, { prompt: 'Prompt copied', html: 'HTML copied', react: 'React component copied' }[state.format], state.format === 'prompt' ? PASTE : []);
    case 'save': {
      swapped(); const has = state.saved.includes(piece.id); state.saved = has ? state.saved.filter(id => id !== piece.id) : [...state.saved, piece.id];
      b.setAttribute('aria-pressed', String(!has)); renderDock(); save(); return void ($('#status').textContent = has ? 'Removed from saved' : 'Saved'); }
    case 'share': {
      return void copy(addressOf(piece), b, 'Link copied').then(ok => ok && toast('Link copied. It opens your version.')); }
    case 'send': return void openSend(b);
    case 'reset': {
      const id = piece.id, before = versionOf(id), theirs = !!guest; wearVersion(id, {});
      toast('Back to the original.', 'Undo', () => { if (!theirs || guest) wearVersion(id, before); });
      if (!e.detail) $('button', toastBox).focus(); // by a key: the button that was pressed is switched off now
      return; }
  }
});
// Edge swipes, the Back button and the Forward button land here.
addEventListener('popstate', e => {
  const id = location.pathname.startsWith(BOOT.base + '/') ? location.pathname.slice(BOOT.base.length + 1) : '';
  if (tiles.has(id)) return void whenReady(() => { if (!location.pathname.endsWith('/' + id)) return; if (!bench.open) openBench(id); else if (bench.piece.id !== id) fillBench(byId.get(id)); });
  if (bench.open) return void closeBench(true, e.hasUAVisualTransition);
  settle();
  if (!leaving) { const { y } = history.state || {}; if (!follow() && y != null && history.scrollRestoration === 'manual') scrollTo({ top: y, behavior: 'instant' }); return; }
  leaving = false;
  if (looking()) { sayWhere(true); setTimeout(showFirst, 60); } // the next word was typed before the old search was left
  else if (lost) comeBack();
  lost = false;
});
beside.addEventListener('change', () => {
  if (!bench.piece) return; const reading = bench.el.classList.contains('reading'); read(false); fitKeys(); renderPanel(); syncBench(); keepName();
  if (reading) requestAnimationFrame(() => { if (bench.piece) read(true); }); // whoever turns the phone for longer lines goes on reading
});

const size = { w: innerWidth, h: innerHeight };
addEventListener('resize', () => {
  const turned = innerWidth !== size.w, lower = innerHeight !== size.h; size.w = innerWidth; size.h = innerHeight;
  // What hangs on a word or a button would be left where that was. A phone's own bars come and go all the time, so there only the width counts.
  if (turned || wide.matches && lower) { hidePop(); hideSend(); }
  if (!bench.open) fitOpen();
  // Safari can keep the layout from before a phone was turned, although it knows the new width. A hair of padding makes it lay the page out again.
  if (turned) requestAnimationFrame(() => { const { body } = document; body.style.paddingBottom = '.02px'; void body.offsetHeight; body.style.paddingBottom = ''; if (!bench.open) fitOpen(); });
});
/** Turning an iPad lays the whole wall out again. Safari keeps the number of pixels and not the place, so the piece that was in the middle comes back there. */
const midst = { tile: null, at: 0, width: innerWidth }; let midstTimer = 0;
const middleOf = tile => { const r = tile.getBoundingClientRect(); return r.top + r.height / 2 - innerHeight / 2; };
function noteMidst() {
  if (bench.open || innerWidth !== midst.width) return; midst.tile = null; if (scrollY < innerHeight / 2) return;
  for (const id of near) { const tile = tiles.get(id), at = tile.hidden ? 1e9 : middleOf(tile); if (at < 1e9 && (!midst.tile || Math.abs(at) < Math.abs(midst.at))) { midst.tile = tile; midst.at = at; } }
}
if (!anchors) {
  addEventListener('scroll', () => { clearTimeout(midstTimer); midstTimer = setTimeout(noteMidst, 140); }, { passive: true });
  addEventListener('resize', () => { if (innerWidth === midst.width) return; midst.width = innerWidth; if (midst.tile && !midst.tile.hidden && !bench.open) scrollBy({ top: middleOf(midst.tile) - midst.at, behavior: 'instant' }); });
}
if (document.fonts) document.fonts.ready.then(() => { if (!bench.open) fitOpen(); });

// ── Start ──────────────────────────────────────────────────────────────────
markShelf(null); renderDock(); document.body.classList.toggle('still', quiet());
if (strip) { strip.lay(); whenReady(() => { let most = 0; for (const p of byId.values()) most = Math.max(most, P.plain(P.lead(p, valuesOf(p), groundOf(p))).length); open.el.style.setProperty('--len', most); strip.lay(); }); } else if (!BOOT.piece) fillOpen(); else open.stale = true;
syncSays();
const params = new URLSearchParams(location.search);
if (BOOT.piece) {
  const piece = BOOT.piece, { id } = piece, asked = {}, behind = '#' + (params.get('ground') || '').replace(/^#/, '');
  piece.controls.forEach(c => { const name = P.keyOf(c).replace(/^--/, ''); if (params.has(name)) asked[P.keyOf(c)] = c.type === 'color' ? '#' + params.get(name).replace(/^#/, '') : params.get(name); });
  const edits = P.clean(piece, asked), mine = versionOf(id); let ground = HEX.test(behind) && !piece.fill && !piece.melt ? behind.toLowerCase() : undefined;
  if (Object.keys(edits).length || ground) {
    // The one color for the whole wall is this visitor's. It is no part of what somebody sent them.
    for (const key of Object.keys(shared(piece))) edits[key] ??= P.valueOf(piece.controls.find(c => P.keyOf(c) === key));
    if (state.tint && !piece.fill && !piece.melt) ground ??= piece.ground.toLowerCase();
    const look = () => JSON.stringify([piece.controls.map(c => P.valueOf(c, valuesOf(piece))), groundOf(piece)]).toLowerCase(), had = look();
    setVersion(state, id, { edits, ground });
    if (look() === had) { setVersion(state, id, mine); plainAddress(); }
    else if (mine.ground || Object.keys(mine.edits || {}).length) guest = { id, ...mine };
    else { save(); plainAddress(); }
  }
  document.body.classList.add('benched'); openBench(id);
  if (guest) toast('You see the version from the link. Yours is kept.', 'Show mine', () => { if (guest) { const own = guest; guest = null; plainAddress(); wearVersion(id, own); } }), toastBox.dataset.about = 'guest';
  // Somebody who comes straight to a piece has not seen it move yet: one round, then it waits for them.
  if (piece.demo) bench.view.tour(piece.demo.play ? piece.demo.play.length : 5);
} else {
  // Left for another page out of the editor, the wall still counts on us for its place.
  if (history.scrollRestoration === 'manual') { const { y } = history.state || {}; if (y) scrollTo({ top: y, behavior: 'instant' }); history.scrollRestoration = 'auto'; }
  // A word can be in the field already: typed before all this was here, or kept by the browser.
  if (params.get('q') || params.has('saved') || find.value.trim()) { find.value = (params.get('q') || find.value).slice(0, 60); onlySaved = params.has('saved');
    const [how] = performance.getEntriesByType('navigation'), typed = !params.get('q') && !onlySaved; whenReady(() => { filter(typed ? 'hand' : 'start'); if (typed) showFirst(); else if (looking() && (!how || how.type === 'navigate')) toFirst(); }); }
  if (BOOT.missing) { history.replaceState(null, '', BOOT.home); toast('That piece is not here any more. This is the whole library.'); }
  // Coming back part way down the wall, the sentence still holds the piece you had.
  ready.then(() => { if (state.pick && scrollY > innerHeight / 2) setPick(state.pick); }, () => {});
  playShow();
}
// The last press from before all this was here (early.js). A browser copies only while a button is being pressed, so for that one it takes another press.
const kept1 = self.RSAKept && self.RSAKept(), late = kept1 && (kept1.el.isConnected ? kept1.el : wordAt(kept1.el.dataset.w || ''));
if (late) {
  stopShow();
  if (late.matches('#openCopy,.copy,[data-do=copy],[data-do=share],[data-line]')) toast('Ready now. Press it once more to copy.');
  else late.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view: self, detail: 1, clientX: kept1.x, clientY: kept1.y }));
}
})();
