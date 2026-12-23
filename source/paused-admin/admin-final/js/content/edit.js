// Edit mode (?edit=1): the admin's preview frame. Loaded by boot.js, which has already indexed the page as served and
// applied the draft. This file adds the editing functions to window.__content (docs/ADMIN.md §3) and the affordances
// in the page: a dashed outline on hover, click to select, click again (or Enter) to type in place.
import { WEDDING_BEATS } from '../lib/beats.js';

const D = document, W = window, root = D.documentElement;
const HTML = 'http://www.w3.org/1999/xhtml';
const ATTRS = ['href', 'datetime', 'aria-label', 'title', 'alt', 'data-roll', 'data-num'];
const TITLES = {
  hero: 'Opening', invitation: 'The invitation', sangeet: 'Sangeet', haldi: 'Haldi', wedding: 'The wedding', reception: 'Reception',
  glance: 'At a glance', travel: 'Getting there', faq: 'Questions', finale: 'Closing', nav: 'Top bar', rail: 'Island map', menu: 'Menu', page: 'Footer and page',
};
const ATTR_LABELS = { href: 'Link address', datetime: 'Machine-readable date', 'aria-label': 'Screen-reader label', alt: 'Picture description', title: 'Tooltip', 'data-roll': 'Rolling number', 'data-num': 'Rolling number' };
// 3D lettering: [default, section, label, keeps its number of glyphs]. Strings the world asks for that are not here are added as they are seen.
const LABELS_3D = [
  ['12', 'sangeet', 'Giant numeral', true], ['FRI 12 FEB', 'sangeet', 'Ground lettering'], ['13', 'haldi', 'Giant numeral', true], ['SAT 13 FEB', 'haldi', 'Ground lettering'],
  ['14', 'wedding', 'Giant numeral', true], ['SUN 14 FEB', 'wedding', 'Ground lettering'], ['15', 'reception', 'Giant numeral', true], ['MON 15 FEB', 'reception', 'Ground lettering'],
  ['S', 'finale', 'Giant letter', true], ['&', 'finale', 'Giant letter', true], ['T', 'finale', 'Giant letter', true], ['VIJAYAWADA', 'finale', 'Ground lettering'],
];
// Words that scripts write after load, which the page as served does not contain: [scope, default, label].
const DYNAMIC = [
  ['invitation', 'Today is the wedding day', 'Countdown, on the wedding day'],
  ['invitation', 'Just married', 'Countdown, the day after'],
  ['invitation', 'Married on 14 February 2027', 'Countdown, from then on'],
  ['finale', 'Link copied', 'Button, after the link is copied'],
  ['finale', 'Copy from the address bar', 'Message when copying fails'],
];

export function init(core) {
  const { api, on } = core;
  const ix = core.index();
  const data = () => core.data();
  const dyn = new Map();        // key → { scope, def, label, nodes: Map(node → [lead, trail]) }
  let selectCb = null, inlineCb = null;
  let selected = null, hovered = null, live = null;   // targets: { key, unit?, el?, label }
  let awake = false;   // hover, select and type-in-place start with the first call from the admin; until then only links are held

  DYNAMIC.forEach(([scope, def, label]) => dyn.set(`${scope}/dyn/t:${core.hash(core.norm(def))}`, { scope, def, label, nodes: new Map() }));
  core.tap = (node, key, scope, def) => {
    if (node.parentElement.closest('.st-inline')) return;
    let d = dyn.get(key);
    if (!d) dyn.set(key, d = { scope, def, label: 'Written by the page', nodes: new Map() });
    const raw = node.nodeValue, at = raw.indexOf(def);
    d.nodes.set(node, [raw.slice(0, at), raw.slice(at + def.length)]);
  };
  core.watch();
  core.fixAll(D.body);   // anything a script wrote before this file arrived

  /* ------------------------------------------------------------------ schema */

  /** Does el, or one of its nearest ancestors, carry one of these words as a whole part of a class name ("hero__pill", not "is-staged")? */
  function named(el, words, levels = 4) {
    const re = new RegExp('(?:^|[\\s_-])(?:' + words + ')(?:$|[\\s_-])');
    for (let i = 0; el && el !== D.body && i < levels; i++, el = el.parentElement) if (re.test(String(el.getAttribute('class') || ''))) return true;
    return false;
  }
  /** How a piece of text is named in the editor, guessed from where it sits. */
  function labelFor(el) {
    if (el.closest('svg')) return 'Words in the drawing';
    if (el.closest('.sr-only')) return 'Read aloud to blind guests';
    const block = el.closest('h1,h2,h3,h4,summary,button,a,time,figcaption,dt,dd,li,p,blockquote,label');
    const tag = (block || el).localName;
    const pill = named(el, 'pill|tag|chip');
    if (/^h[1-4]$/.test(tag)) return 'Heading';
    if (tag === 'summary') return 'Question';
    if (tag === 'button') return 'Button';
    if (tag === 'a') return named(block, 'btn|cal', 1) ? 'Button' : 'Link';
    if (tag === 'time') return pill ? 'Date pill' : 'Date';
    if (pill) return 'Small tag';
    if (tag === 'figcaption') return 'Caption';
    if (tag === 'dt') return 'Small caption';
    if (tag === 'dd') return 'Card text';
    if (tag === 'li') return 'List item';
    if (named(el, 'label|kicker')) return 'Small caption';
    return 'Paragraph';
  }
  /** The heading, paragraph or button a piece of text is a part of: styling often splits one sentence into several pieces. */
  const blockOf = (el) => (el.closest('svg,.sr-only') ? null : el.closest('h1,h2,h3,h4,p,summary,button,a,time,figcaption,dt,dd,li,blockquote,label'));
  const context = (el) => ({ tag: el.localName, role: el.getAttribute('role') || '', cls: String(el.getAttribute('class') || ''), sr: !!el.closest('.sr-only'), decor: !!el.closest('[aria-hidden="true"]') });

  /** Every list item in the page now: element → { list, item }. */
  function itemMap() {
    const map = new Map();
    for (const l of ix.lists) {
      core.itemsOf(l).forEach((it) => map.set(it.el, { list: l.id, item: it.id }));
      const st = on.lists.get(l);
      if (st) st.made.forEach((c) => map.set(c.el, { list: l.id, item: c.id }));
    }
    return map;
  }
  const within = (el, items) => { for (; el && el !== D.body; el = el.parentElement) { const hit = items.get(el); if (hit) return hit; } return null; };
  const sectionOf = (scope) => { const at = scope.indexOf('/'); if (at < 0) return scope; const l = ix.listBy.get(scope.slice(0, at)); return l ? l.scope : scope.slice(0, at); };

  function textUnit(u, items) {
    const d = data();
    return {
      key: u.key, kind: 'text', scope: u.scope, section: sectionOf(u.scope), label: labelFor(u.parent), context: context(u.parent),
      def: u.def, value: typeof d.text[u.key] === 'string' ? d.text[u.key] : u.def, live: u.node.isConnected, ...(within(u.parent, items) || {}),
    };
  }

  function schema() {
    const d = data(), items = itemMap(), units = [], at = new Map(), blocks = new Map();
    (function walk(parent) {
      for (let n = parent.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3) { const u = ix.byNode.get(n); if (u) { const unit = textUnit(u, items), b = blockOf(u.parent), mates = b && blocks.get(b); at.set(u, units.length); units.push(unit); if (mates) mates.push(unit); else if (b) blocks.set(b, [unit]); } continue; }
        if (n.nodeType !== 1 || n.hasAttribute('data-content-skip') || /^(script|style|noscript|template)$/.test(n.localName)) continue;
        const defs = on.attr.get(n) || {};
        const key = n.namespaceURI === HTML && ATTRS.some((name) => n.hasAttribute(name) || defs[name]) ? core.keyOfEl(n) : null;
        if (key) {
          for (const name of ATTRS) {
            const value = n.getAttribute(name), def = name in defs ? defs[name] : value;
            if (!def) continue;
            const scope = key.slice(0, key.lastIndexOf('/e:'));
            units.push({
              key, kind: 'attr', attr: name, scope, section: sectionOf(scope), label: ATTR_LABELS[name], context: { ...context(n), near: core.norm(n.textContent).slice(0, 60) },
              def, value: value == null ? def : value, ...(within(n, items) || {}),
            });
          }
        }
        walk(n);
      }
    })(D.body);
    // pieces of one sentence name each other: block = the key of the first piece
    blocks.forEach((mates, b) => { if (mates.length > 1 && mates.length <= 8) mates.forEach((unit) => { unit.block = mates[0].key; unit.blockLabel = labelFor(b); }); });
    // texts that are not in the page right now (their list item is removed, or a script rebuilt them): after their neighbour
    const gone = [];
    let last = -1;
    ix.texts.forEach((u) => { if (at.has(u)) last = at.get(u); else gone.push([last, textUnit(u, items)]); });
    gone.reverse().forEach(([after, unit]) => units.splice(after + 1, 0, unit));
    // words written by scripts
    dyn.forEach((x, key) => units.push({
      key, kind: 'text', dynamic: true, scope: x.scope, section: x.scope, label: x.label, context: { tag: 'script', role: '', cls: '', sr: false, decor: false },
      def: x.def, value: typeof d.text[key] === 'string' ? d.text[key] : x.def, live: x.nodes.size > 0,
    }));
    // 3D lettering
    const known = new Set(LABELS_3D.map((l) => l[0]));
    const labels = LABELS_3D.concat(Array.from(core.seen).filter((s) => !known.has(s)).map((s) => [s, 'world', '3D lettering']));
    labels.forEach(([def, section, label, same]) => units.push({
      key: `${section}/3d:${def}`, kind: 'label3d', scope: section, section, label, context: { tag: '3d', role: '', cls: '', sr: false, decor: true },
      def, value: core.fitLabel(def, d.world.labels[def], same), same: !!same,
    }));

    // sections: the page's own first, then the chrome around it
    const ids = [];
    units.forEach((u) => { if (!ids.includes(u.section)) ids.push(u.section); });
    const main = (id) => { const el = D.getElementById(id); return !!(el && el.closest('main')); };
    const sections = [...ids.filter(main), ...ids.filter((id) => !main(id) && id !== 'page'), ...ids.filter((id) => id === 'page')].map((id) => {
      const el = id === 'page' ? null : D.getElementById(id), key = el && core.keyOfEl(el);
      return { id, title: TITLES[id] || id.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase()), ...(key ? { key, hidden: d.hide[key] === true } : {}) };
    });

    const lists = ix.lists.map((l) => {
      const st = d.lists[l.id] || { order: [], removed: [], added: [] }, made = (on.lists.get(l) || { made: [] }).made;
      const title = (it) => { const u = it.units.find((x) => x && /\p{L}/u.test(x.def)) || it.units.find(Boolean); return u ? (typeof d.text[u.key] === 'string' ? d.text[u.key] : u.def).slice(0, 80) : ''; };
      const all = new Map(core.itemsOf(l).map((r) => [r.id, { id: r.id, el: r.el, units: ix.texts.slice(r.t0, r.t1) }]));
      made.forEach((c) => all.set(c.id, { id: c.id, el: c.el, units: c.units, added: true, cloneOf: (st.added.find((a) => a.id === c.id) || {}).cloneOf }));
      const order = [...new Set([...st.order.filter((i) => all.has(i)), ...all.keys()])];
      const item = (i, removed) => { const it = all.get(i); return { id: i, title: title(it), ...(it.added ? { added: true, cloneOf: it.cloneOf } : {}), ...(removed ? { removed: true } : {}) }; };
      const name = l.el.classList[0] || l.el.localName;
      return {
        id: l.id, section: l.scope, title: l.id === l.scope ? (TITLES[l.scope] || l.scope) : `${TITLES[l.scope] || l.scope}: ${name.replace(/^.*__/, '').replace(/[-_]+/g, ' ')}`,
        own: core.itemsOf(l).map((r) => r.id),   // the page's own items in their own order
        items: [...order.filter((i) => !st.removed.includes(i)).map((i) => item(i, false)), ...order.filter((i) => st.removed.includes(i)).map((i) => item(i, true))],
      };
    });
    return { sections, units, lists };
  }

  /* ------------------------------------------------------------------ changing the page */

  const want = (v, def) => (v === undefined || v === null || v === def ? null : String(v));
  const drop = (obj, key) => { delete obj[key]; };

  /** Rewrite the script-made strings that are in the page now. */
  function redyn(only) {
    const d = data();
    dyn.forEach((x, key) => {
      if (only && key !== only) return;
      x.nodes.forEach(([lead, trail], node) => {
        if (!node.isConnected) { x.nodes.delete(node); return; }
        const s = lead + (typeof d.text[key] === 'string' ? d.text[key] : x.def) + trail;
        core.done.set(node, s);
        if (node.nodeValue !== s) node.nodeValue = s;
      });
    });
  }

  /** Is this node out of the page only because its list item is removed (it comes back with the item)? */
  function shelved(node) {
    let top = node;
    while (top.parentNode) top = top.parentNode;
    return ix.lists.some((l) => l.items.some((r) => r.el === top) || ((on.lists.get(l) || {}).made || []).some((c) => c.el === top));
  }
  // What the page's scripts read once, when the sections start (main.js then sets `sealed`): the countdown's target
  // and, where the 3D world runs, its lettering.
  const lettering = (d) => JSON.stringify(Object.keys(d.world.labels).sort().map((k) => [k, d.world.labels[k]]));
  const snap = () => ({ countdown: data().settings.countdown || '', labels: lettering(data()) });
  let start = snap(), sealed = !!api.sealed;
  Object.defineProperty(api, 'sealed', { configurable: true, enumerable: true, get: () => sealed, set(v) { if (v && !sealed) start = snap(); sealed = !!v; } });
  /** False when the overlay differs from the start in something only a reload of the frame can show. */
  function inPlace(d) {
    if ((d.settings.countdown || '') !== start.countdown) return false;
    return !(W.__site && W.__site.film) || lettering(d) === start.labels;
  }

  function set(key, value) {
    const d = data(), u = ix.byKey.get(key), x = u ? null : dyn.get(key);
    if (!u && !x) { const m = /^[^/]+\/3d:(.+)$/.exec(String(key)); return m ? setLabel(m[1], value) : false; }
    const v = want(value, (u || x).def);
    if (v == null) { drop(d.text, key); on.text.delete(key); } else { d.text[key] = v; if (u) on.text.add(key); }
    if (x) { redyn(key); return true; }
    if (live && live.unit === u) return true;        // being typed in the page itself
    core.put(u, v);
    return u.node.isConnected || shelved(u.node);    // false: a script replaced the node, the frame must be reloaded
  }

  function setAttr(key, name, value) {
    const d = data(), el = core.elOf(key);
    if (!el) return false;
    const defs = on.attr.get(el), def = defs && name in defs ? defs[name] : el.getAttribute(name);
    const v = want(value, def);
    if (v != null && core.cleanAttr(name, v, el.matches('meta[name="description"]')) == null) return false;   // refused: nothing is stored
    const cur = { ...(d.attr[key] || {}) };
    if (v == null) drop(cur, name); else cur[name] = v;
    if (Object.keys(cur).length) d.attr[key] = cur; else drop(d.attr, key);
    core.setAttrs(d.attr); core.watch();
    return el.isConnected;
  }

  function setHidden(key, hidden) {
    const d = data(), el = core.elOf(key);
    if (!el) return false;
    if (hidden) d.hide[key] = true; else drop(d.hide, key);
    core.setHides(d.hide);
    return true;
  }

  function setList(id, state) {
    const d = data();
    if (!ix.listBy.has(id)) return false;
    const st = core.clean({ lists: { [id]: state || {} } }).lists[id];
    if (st.order.length || st.removed.length || st.added.length) d.lists[id] = st; else drop(d.lists, id);
    end(true);
    core.use(d); redyn();
    return true;
  }

  function setLabel(def, value) {
    const d = data(), entry = LABELS_3D.find((l) => l[0] === def);
    const v = core.fitLabel(def, value == null ? undefined : String(value), entry && entry[3]);
    if (v === def) drop(d.world.labels, def); else d.world.labels[def] = v;
    return !(W.__site && W.__site.film);            // lettering is built once: with the 3D world running, reload the frame
  }

  function load(content) {
    end(true);
    core.use(core.clean(JSON.parse(JSON.stringify(content || {}))));
    redyn();
    return inPlace(data());   // false: the countdown's target or the 3D lettering changed, the frame must be reloaded
  }

  function find(selector, text) {
    let els;
    try { els = Array.from(D.querySelectorAll(selector)); } catch (e) { return []; }
    const isRe = Object.prototype.toString.call(text) === '[object RegExp]', needle = isRe || text == null ? '' : core.norm(text);
    const ok = (u) => (isRe ? (text.lastIndex = 0, text.test(u.def)) : !needle || core.norm(u.def).includes(needle));
    const out = [];
    const add = (u) => { if (u && ok(u) && !out.includes(u.key)) out.push(u.key); };
    for (const el of els) { const w = D.createTreeWalker(el, 4); for (let n = w.nextNode(); n; n = w.nextNode()) add(ix.byNode.get(n)); }
    ix.texts.forEach((u) => { if (!u.node.isConnected && els.some((el) => el.contains(u.parent))) add(u); });
    return out;
  }
  function findEl(selector) {
    try { return Array.from(new Set(Array.from(D.querySelectorAll(selector), (el) => core.keyOfEl(el)).filter(Boolean))); } catch (e) { return []; }
  }

  /* ------------------------------------------------------------------ the page as an editing surface */

  const style = D.createElement('style');
  style.setAttribute('data-content-skip', '');
  style.textContent = `
#st-edit{position:fixed;inset:0;z-index:2147483600;pointer-events:none;overflow:hidden;contain:strict}
#st-edit i{position:absolute;left:0;top:0;display:none;box-sizing:border-box;border-radius:7px;will-change:transform}
#st-edit .st-hover{border:2px dashed #ff5fa2;outline:1px solid rgba(255,246,230,.8);box-shadow:inset 0 0 0 1px rgba(27,17,64,.45)}
#st-edit .st-sel{border:2px solid #ff5fa2;outline:1.5px solid #fff6e6;box-shadow:inset 0 0 0 1.5px #1b1140,0 0 0 6px rgba(255,95,162,.25)}
#st-edit .st-sel.is-quiet b{display:none}
#st-edit .st-sel b{position:absolute;right:-2px;bottom:100%;margin-bottom:5px;padding:.15em .7em .25em;border-radius:999px;background:#ff5fa2;color:#1b1140;box-shadow:0 0 0 1.5px #1b1140;font:700 calc(11.5px * var(--st-k,1))/1.3 Figtree,ui-sans-serif,system-ui,sans-serif;letter-spacing:.02em;white-space:nowrap}
#st-edit .st-sel.is-low b{bottom:auto;top:100%;margin:5px 0 0}
#st-edit .st-flash{border:3px solid #ffc531;animation:st-flash .7s cubic-bezier(.34,1.56,.64,1) both}
@keyframes st-flash{from{opacity:1;transform:var(--at) scale(1.12)}60%{opacity:1}to{opacity:0;transform:var(--at) scale(1)}}
@media (prefers-reduced-motion:reduce){#st-edit .st-flash{animation:st-fade .7s linear both}@keyframes st-fade{from{opacity:1}to{opacity:0}}}
html.st-over,html.st-over *{cursor:pointer!important}
.st-inline{outline:2px solid #ff5fa2;outline-offset:3px;border-radius:4px;background:rgba(255,95,162,.14);padding:0 1px;white-space:pre-wrap;cursor:text!important;-webkit-user-select:text;user-select:text;-webkit-box-decoration-break:clone;box-decoration-break:clone}
.st-inline:empty::before{content:"\\200b"}`;
  D.head.append(style);

  const layer = D.createElement('div');
  layer.id = 'st-edit';
  layer.setAttribute('data-content-skip', ''); layer.setAttribute('aria-hidden', 'true');
  const hoverBox = D.createElement('i'), selBox = D.createElement('i'), flashBox = D.createElement('i'), tag = D.createElement('b');
  hoverBox.className = 'st-hover'; selBox.className = 'st-sel'; flashBox.className = 'st-flash';
  selBox.append(tag); layer.append(hoverBox, selBox, flashBox);
  D.body.append(layer);

  /** Where a target is on screen, or null when it is not drawn. */
  function rectOf(t) {
    let r = null;
    if (t.unit) { if (!t.unit.node.isConnected) return null; const range = D.createRange(); range.selectNodeContents(t.unit.node); r = range.getBoundingClientRect(); }
    else if (t.el && t.el.isConnected) r = t.el.getBoundingClientRect();
    return r && (r.width > 0.5 || r.height > 0.5) ? r : null;
  }
  function place(box, t) {
    const r = t && rectOf(t);
    if (!r) { box.style.display = 'none'; return false; }
    const pad = 5, at = `translate(${Math.round(r.left - pad)}px,${Math.round(r.top - pad)}px)`;
    const was = box.st || '', now = `${at}|${Math.round(r.width)}|${Math.round(r.height)}`;
    if (was !== now || box.style.display !== 'block') {
      box.st = now;
      box.style.display = 'block';
      box.style.width = `${Math.round(r.width + pad * 2)}px`; box.style.height = `${Math.round(r.height + pad * 2)}px`;
      box.style.setProperty('--at', at); box.style.transform = at;
      if (box === selBox) box.classList.toggle('is-low', r.top < 34);
    }
    return true;
  }
  let raf = 0;
  function draw() {
    raf = 0;
    place(hoverBox, hovered && !(selected && hovered.key === selected.key) && !live ? hovered : null);
    place(selBox, live ? null : selected);
    if (hovered || selected) raf = requestAnimationFrame(draw);   // follows scrolling, sticky scenes and reflow
  }
  const redraw = () => { if (!raf) raf = requestAnimationFrame(draw); };

  const targetOf = (u) => ({ key: u.key, unit: u, label: labelFor(u.parent) });
  /** The text under a point, if it is one of ours. */
  function unitAt(x, y, el) {
    let node = null;
    if (D.caretPositionFromPoint) { const p = D.caretPositionFromPoint(x, y); node = p && p.offsetNode; }
    else if (D.caretRangeFromPoint) { const r = D.caretRangeFromPoint(x, y); node = r && r.startContainer; }
    const near = (n) => {
      const u = n && n.nodeType === 3 && ix.byNode.get(n);
      if (!u) return null;
      const range = D.createRange(); range.selectNodeContents(n);
      return Array.from(range.getClientRects()).some((r) => x >= r.left - 6 && x <= r.right + 6 && y >= r.top - 6 && y <= r.bottom + 6) ? u : null;
    };
    let u = near(node);
    for (let c = el && el.firstChild; !u && c; c = c.nextSibling) u = near(c);   // a button's own label when the caret lands elsewhere
    return u;
  }

  function select(t, tell) {
    selected = t;
    selBox.classList.toggle('is-quiet', !tell);   // chosen in the editor: the field there already says what it is
    tag.textContent = t ? t.label : '';
    redraw();
    if (t && tell && selectCb) { try { selectCb(t.key, { key: t.key, kind: 'text', label: t.label }); } catch (e) { console.error(e); } }
  }

  /* ---- typing in place: the text node moves into a plain-text editable span and back ---- */
  function begin(u) {
    if (live || !u.node.isConnected || u.node.parentNode.namespaceURI !== HTML) return false;
    const span = D.createElement('span'), d = data();
    span.className = 'st-inline';
    span.setAttribute('data-content-skip', ''); span.setAttribute('spellcheck', 'false');
    span.setAttribute('contenteditable', 'plaintext-only');
    if (span.contentEditable !== 'plaintext-only') span.setAttribute('contenteditable', 'true');
    const before = typeof d.text[u.key] === 'string' ? d.text[u.key] : u.def;
    const lead = D.createTextNode(u.lead), trail = D.createTextNode(u.trail);
    u.node.replaceWith(lead, span, trail);
    u.node.nodeValue = before;
    span.append(u.node);
    live = { unit: u, span, lead, trail, before };
    span.focus({ preventScroll: true });
    const sel = W.getSelection(), range = D.createRange();
    range.selectNodeContents(span); sel.removeAllRanges(); sel.addRange(range);
    redraw();
    return true;
  }
  function end(commit) {
    if (!live) return;
    const { unit: u, span, lead, trail, before } = live, d = data();
    const typed = span.textContent.replace(/[\n\r\t]+/g, ' ').replace(/^ +| +$/g, '');
    const value = commit && typed ? typed : before;   // emptied by accident: keep what was there (a field can still clear it)
    live = null;
    lead.remove(); trail.remove();
    span.replaceWith(u.node);
    const v = want(value, u.def);
    if (v == null) { drop(d.text, u.key); on.text.delete(u.key); } else { d.text[u.key] = v; on.text.add(u.key); }
    core.put(u, v);
    redraw();
    if (commit && value !== before && inlineCb) { try { inlineCb({ key: u.key, value }); } catch (e) { console.error(e); } }
  }

  W.addEventListener('pointermove', (e) => {
    if (!awake || e.pointerType === 'touch' || live) return;
    const u = unitAt(e.clientX, e.clientY, e.target);
    if ((u && u.key) === (hovered && hovered.key)) return;
    hovered = u ? targetOf(u) : null;
    root.classList.toggle('st-over', !!u);
    redraw();
  }, { passive: true });
  root.addEventListener('pointerleave', () => { hovered = null; root.classList.remove('st-over'); redraw(); });

  // Links never navigate here. A click on words selects them; a second click on the same words types in place.
  W.addEventListener('click', (e) => {
    if (live && live.span.contains(e.target)) { e.stopPropagation(); e.preventDefault(); return; }
    const link = e.target.closest && e.target.closest('a[href]');
    const u = e.detail === 0 || !awake ? null : unitAt(e.clientX, e.clientY, e.target);   // detail 0: a keyboard "click"
    if (link) e.preventDefault();
    if (live) end(true);
    if (!u) { if (link && awake) e.stopPropagation(); return; }
    e.preventDefault(); e.stopPropagation();
    if (selected && selected.key === u.key && selected.unit === u) begin(u); else select(targetOf(u), true);
  }, true);
  W.addEventListener('auxclick', (e) => { if (e.target.closest && e.target.closest('a[href]')) e.preventDefault(); }, true);
  W.addEventListener('submit', (e) => e.preventDefault(), true);

  W.addEventListener('keydown', (e) => {
    if (live) {
      if (!live.span.contains(e.target)) return;
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); end(true); } else if (e.key === 'Escape') { e.preventDefault(); end(false); }
      else if (e.key === ' ' && live.span.closest('button,summary,a')) { e.preventDefault(); D.execCommand('insertText', false, ' '); }   // a space would press the button
    } else if (!awake) {
      return;
    } else if (e.key === 'Enter' && selected && selected.unit && !/^(input|textarea|select)$/i.test(e.target.localName || '') && !e.target.isContentEditable) {
      if (begin(selected.unit)) e.preventDefault();
    } else if (e.key === 'Escape' && selected) select(null, false);
  }, true);
  for (const type of ['keyup', 'keypress', 'beforeinput', 'paste']) {
    W.addEventListener(type, (e) => {
      if (!live || !live.span.contains(e.target)) return;
      e.stopPropagation();
      if (type === 'keyup' && e.key === ' ') e.preventDefault();
      if (type === 'beforeinput' && /^(format|insertParagraph|insertLineBreak)/.test(e.inputType || '')) e.preventDefault();
      if (type === 'paste') { e.preventDefault(); D.execCommand('insertText', false, ((e.clipboardData && e.clipboardData.getData('text/plain')) || '').replace(/\s+/g, ' ')); }
    }, true);
  }
  W.addEventListener('focusout', (e) => { if (live && e.target === live.span) end(true); }, true);

  /** Bring something on stage: open the menu or the question it sits in, scroll to its section or its ritual. */
  function bring(el) {
    const menu = D.getElementById('menu'), inMenu = !!(menu && menu.contains(el)), isOpen = root.classList.contains('menu-open');
    if (menu && inMenu !== isOpen) { const b = D.getElementById(inMenu ? 'menu-toggle' : 'menu-close'); if (b) b.click(); }
    for (let d = el.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) d.open = true;
    const site = W.__site, sec = el.closest('[data-chapter]');
    const c = sec && site && site.journey && !root.classList.contains('no-webgl') ? site.journey.chapters.find((x) => x.el === sec) : null;
    if (c) {
      const beat = el.closest('[data-beat]'), span = beat && sec.id === 'wedding' ? WEDDING_BEATS[beat.dataset.beat] : null;
      const y = c.start + (c.end - c.start) * (span ? (span[0] + span[1]) / 2 : 0.3);
      if (site.jump) site.jump(y); else W.scrollTo(0, y);
    } else if (!inMenu || el.scrollIntoView) el.scrollIntoView({ block: 'center', inline: 'nearest' });
  }

  function focus(key) {
    key = String(key);
    const u = ix.byKey.get(key), d = u ? null : dyn.get(key);
    let t = null;
    if (u) t = targetOf(u);
    else if (d) { const node = Array.from(d.nodes.keys()).find((n) => n.isConnected); t = node ? { key, el: node.parentElement, label: d.label } : { key, el: D.getElementById(d.scope), label: d.label }; }
    else if (/\/3d:/.test(key)) t = { key, el: D.getElementById(key.slice(0, key.indexOf('/'))), label: '3D lettering' };
    else { const el = core.elOf(key); if (el) t = { key, el, label: el.localName === 'a' ? 'Link' : el.localName === 'section' ? 'Section' : labelFor(el) }; }
    const el = t && (t.unit ? (t.unit.node.isConnected ? t.unit.node.parentElement : t.unit.parent) : t.el);
    if (!el || !el.isConnected) return false;
    if (live) end(true);
    bring(el);
    select(t, false);
    let tries = 0;
    const flash = () => {
      if (place(flashBox, t)) { flashBox.style.animation = 'none'; void flashBox.offsetWidth; flashBox.style.animation = ''; setTimeout(() => { flashBox.style.display = 'none'; }, 750); }
      else if (++tries < 20) setTimeout(flash, 60);   // the menu is still opening, or the scene has not swapped yet
    };
    requestAnimationFrame(() => requestAnimationFrame(flash));
    return true;
  }

  /** Show a whole section, with nothing selected: the top of a page section, a little way into a pinned scene. */
  function show(id) {
    const el = id === 'page' ? D.querySelector('footer') : D.getElementById(id), site = W.__site;
    if (live) end(true);
    select(null, false);
    if (!el) return false;
    const menu = D.getElementById('menu'), isMenu = el === menu;
    if (menu && isMenu !== root.classList.contains('menu-open')) { const b = D.getElementById(isMenu ? 'menu-toggle' : 'menu-close'); if (b) b.click(); }
    if (isMenu || /^(nav|rail)$/.test(id)) return true;   // always on screen
    if (el.closest('[data-chapter]') && site && site.anchorY && !root.classList.contains('no-webgl')) site.jump(site.anchorY(el));
    else W.scrollTo(0, el.getBoundingClientRect().top + W.scrollY);
    return true;
  }

  const surface = {
    schema, set, setAttr, setHidden, setList, setLabel, load, find, findEl, focus, show,
    /** The overlay as it stands (a copy). */
    get: () => JSON.parse(JSON.stringify(data())),
    /** Is this key (a text, an element, a script-written string, 3D lettering) part of the page? */
    has: (key) => { key = String(key); return ix.byKey.has(key) || dyn.has(key) || /\/3d:/.test(key) || !!core.elOf(key); },
    /** cb(key) when words are selected in the page. */
    onSelect(cb) { selectCb = typeof cb === 'function' ? cb : null; },
    /** cb({ key, value }) when words typed in the page are committed (Enter or leaving the field; Escape cancels). */
    onInlineEdit(cb) { inlineCb = typeof cb === 'function' ? cb : null; },
    /** Start typing in place in a text unit, as a click on selected words does. */
    editInline(key) { const u = ix.byKey.get(String(key)); if (!u) return false; select(targetOf(u), false); return begin(u); },
  };
  for (const name in surface) api[name] = (...args) => { awake = true; return surface[name](...args); };
  api.document = D;   // the page being edited, for callers that hold only this object
  root.classList.add('st-editing');
}
