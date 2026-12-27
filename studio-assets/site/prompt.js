// What a visitor copies: the plain-English prompt, the HTML and the React version.
// The server (index.js) and the page (app.js) both use this file, so the text at
// /studio/assets/<id>.txt and the text on the clipboard cannot drift apart.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RSAPrompt = factory();
})(typeof self === 'undefined' ? this : self, function () {
  'use strict';
  const HOME = 'bookwithregent.com/studio/assets';
  const escapeText = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const HEX = /^#[0-9a-f]{6}$/i;

  /** Keep only values a control allows. Share links come from outside, so this is the gate. */
  function clean(piece, values) {
    const out = {};
    for (const control of piece.controls) {
      const key = control.var || control.key;
      if (!values || !Object.prototype.hasOwnProperty.call(values, key)) continue;
      const value = values[key];
      if (control.type === 'color') { if (HEX.test(value)) out[key] = String(value).toLowerCase(); }
      else if (control.type === 'range') {
        const n = Number(value);
        if (Number.isFinite(n)) out[key] = Math.min(control.max, Math.max(control.min, Math.round(n * 1000) / 1000));
      } else if (control.type === 'select') { if (control.options.some(o => o.value === value)) out[key] = value; }
      else if (control.type === 'text') out[key] = String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, control.max || 60);
    }
    return out;
  }
  const keyOf = control => control.var || control.key;
  const valueOf = (control, values) => values && keyOf(control) in values ? values[keyOf(control)] : control.value;
  const cssValue = (control, value) => control.type === 'range' ? value + (control.unit || '') : String(value);
  function show(control, value) {
    if (control.type === 'range') return value + (control.unit || (/speed/i.test(control.label) ? '×' : ''));
    if (control.type === 'text') return '“' + value + '”';
    // In the text the editor shows, what was changed stands between two marks (see MARK_IN in app.js). They stay round the word it is said with.
    if (control.type === 'select') { const raw = bare(value), hit = control.options.find(o => o.value === raw), said = hit ? hit.label.toLowerCase() : raw; return raw === value ? said : String(value).replace(raw, () => said); }
    return String(value).toUpperCase();
  }

  // ── Color ────────────────────────────────────────────────────────────────
  const lin = c => (c /= 255) <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  const gam = c => c <= .0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - .055;
  const parts = hex => { const n = parseInt(hex.slice(1), 16); return [lin(n >> 16), lin(n >> 8 & 255), lin(n & 255)]; };
  const light = ([r, g, b]) => .2126 * r + .7152 * g + .0722 * b;
  function toLch(hex) {
    const [r, g, b] = parts(hex);
    const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b), m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b), s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
    const L = .2104542553 * l + .793617785 * m - .0040720468 * s, A = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, B = .0259040371 * l + .7827717662 * m - .808675766 * s;
    return [L, Math.hypot(A, B), Math.atan2(B, A)];
  }
  function toRgb([L, C, h]) {
    const a = C * Math.cos(h), b = C * Math.sin(h);
    const l = (L + .3963377774 * a + .2158037573 * b) ** 3, m = (L - .1055613458 * a - .0638541728 * b) ** 3, s = (L - .0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.707614701 * s];
  }
  /** Out of range colors lose chroma, never hue. */
  function toHex([L, C, h]) {
    let c = C, rgb = toRgb([L, c, h]);
    while (c > 0 && rgb.some(v => v < -.001 || v > 1.001)) rgb = toRgb([L, c = Math.max(0, c - .004), h]);
    return '#' + rgb.map(v => Math.round(255 * gam(Math.min(1, Math.max(0, v)))).toString(16).padStart(2, '0')).join('');
  }
  const gap = (a, b) => { const x = toLch(a), y = toLch(b); return Math.hypot(x[0] - y[0], x[1] * Math.cos(x[2]) - y[1] * Math.cos(y[2]), x[1] * Math.sin(x[2]) - y[1] * Math.sin(y[2])); };
  const contrast = (a, b) => { const x = light(parts(a)), y = light(parts(b)); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const inks = new Map();
  /** Text for a colored ground: a very dark or very pale version of that same color. */
  function inkOf(ground) {
    if (inks.has(ground)) return inks.get(ground);
    const [L, C, h] = toLch(ground);
    const walk = (dark, from, chroma, want) => {
      let best = null;
      for (let l = from; dark ? l >= .12 : l <= 1; l += dark ? -.02 : .02) { best = toHex([l, dark ? Math.min(Math.max(C * chroma, Math.min(C * 1.7, .09)), .14) : Math.min(C * chroma, .09), h]); if (contrast(best, ground) >= want) return best; }
      return best;
    };
    const dark = L > .62;
    let ink = walk(dark, dark ? .34 : .92, dark ? .8 : .35, dark ? 7 : 5.8);
    if (contrast(ink, ground) < 4.6) ink = walk(!dark, dark ? .9 : .34, .4, 4.6);
    // Half way between dark and light only pure black or white can be read.
    if (contrast(ink, ground) < 4.6) ink = contrast('#000000', ground) > contrast('#ffffff', ground) ? '#000000' : '#ffffff';
    const under = light(parts(ink)) < light(parts(ground)), blend = (a, b, t) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * t + parseInt(b.slice(i, i + 2), 16) * (1 - t)).toString(16).padStart(2, '0')).join('');
    let soft = walk(under, under ? .56 : .7, .8, 4.7); if (contrast(soft, ground) < 4.6) soft = ink;
    let pill = blend(ink, ground, .1); if (contrast(ink, pill) < 4.6) pill = blend(under ? '#ffffff' : '#000000', ground, .18);
    const out = { ink, soft, pill };
    if (inks.size > 600) inks.clear();
    inks.set(ground, out); return out;
  }

  // Names people say. The exact hex always travels with the word, further down.
  const NAMES = 'coral ff5a36,tangerine ff8a1f,orange f0701a,honey f2b01e,amber e0a11b,mustard c99a1c,lemon ffd93b,butter ffdf8e,cream fff4dc,ivory fffaf0,lime a8cf2a,leaf green 4fa83d,grass green 3f9a4d,pale green c5e495,sage a9bc97,olive 7d8433,pine 1b7a55,forest green 0f3324,emerald 12a06a,mint 93e5c0,teal 12908e,dark teal 12493a,turquoise 35c4c0,pool blue 3fa7cf,sky blue a9d3f7,light blue bfd9ee,ice blue dcecf8,bright blue 3f9bf0,denim 2f5f9c,cobalt 2034cb,royal blue 3b55f0,navy 1b2350,midnight 14163a,periwinkle 9aa6ff,lilac cbc2ff,lavender b3a1f2,violet 6a45d8,purple 7b2fb0,plum 8a2f5c,dark plum 4e1437,magenta d02f94,pink ff8fb5,pale pink ffc4bc,blush f3cfc6,rose e8457a,raspberry b52e5c,cherry d2243c,red e0352b,brick b0432b,burgundy 6e1a2c,salmon ff9c84,peach ffc49a,apricot f8b06a,sand eac79a,tan d2ab7c,clay d08a5a,caramel b5713a,rust b4501f,chocolate 6a3014,dark brown 3a1f12,black 0d0d0f,ink 1a1b24,charcoal 34353c,slate 5d6776,grey 8d8f94,silver c4c8ce,fog c6cfda,pale gray e4e5e6,stone cfc8bb,bone ece7de,off-white f6f5f1,white ffffff'
    .split(',').map(row => { const at = row.lastIndexOf(' '); return [row.slice(0, at), '#' + row.slice(at + 1)]; });
  const named = new Map();
  function nameOf(hex) {
    hex = bare(hex).toLowerCase();
    if (!HEX.test(hex)) return hex;
    if (!named.has(hex)) { if (named.size > 2000) named.clear(); let best = NAMES[0], d = 9; for (const row of NAMES) { const g = gap(hex, row[1]); if (g < d) { d = g; best = row; } } named.set(hex, best[0]); }
    return named.get(hex);
  }

  // ── The sentence ─────────────────────────────────────────────────────────
  // Every word a visitor can change is one part with a key. The page draws those
  // parts as the controls; the clipboard gets the same parts joined up.
  const bare = value => String(value).replace(/[\u0001\u0002]/g, '');
  const SCALES = [
    [/frost|fog|blur|soft|haze/i, ['clear', 'light', 'soft', 'heavy', 'thick']],
    [/corner|rounding/i, ['square', 'slightly round', 'rounded', 'round', 'fully round']],
    [/^fill$/i, ['very light', 'light', 'half', 'strong', 'solid']],
    [/^line$/i, ['very thin', 'thin', 'medium', 'thick', 'very thick']],
    [/size|scale|width|length|spacing|height|weight|thickness|ripple|drop|lift|line|cord|rim|rise|shape/i, ['very small', 'small', 'medium', 'large', 'very large']],
    [/wind|rain|sun|bright|gloss|bend|sway|swing|grain|thump|shudder|swell|comb|tight|magnify/i, ['very gentle', 'gentle', 'medium', 'strong', 'very strong']],
    [/./, ['very low', 'low', 'medium', 'high', 'very high']]
  ];
  const PACES = [[.4, 'very slowly'], [.65, 'slowly'], [1, 'steadily'], [1.5, 'quickly'], [2.2, 'very quickly']];
  const paceWord = n => n < .5 ? PACES[0][1] : n < .85 ? PACES[1][1] : n < 1.25 ? PACES[2][1] : n < 1.85 ? PACES[3][1] : PACES[4][1];
  function wordFor(control, raw) {
    const value = bare(raw);
    if (control.type === 'color') return nameOf(value);
    if (control.type === 'text') return '“' + value + '”';
    if (control.type === 'select') return show(control, value);
    const n = Number(value);
    if (isSpeed(control)) return paceWord(n);
    if (/^deg/.test(control.unit || '')) return Math.round(n) + ' degrees';
    if (!control.unit && control.step >= 1 && control.max <= 30) return String(n);
    if (n === 0 && control.min === 0 && !/frost|fog|blur|soft|corner/i.test(control.label)) return 'off';
    const at = (n - control.min) / (control.max - control.min || 1);
    return SCALES.find(row => row[0].test(control.label))[1][Math.min(4, Math.floor(at * 5))];
  }
  const isSpeed = control => control.type === 'range' && control.var === '--speed';
  const mainOf = piece => piece.controls.find(c => c.type === 'color' && c.role === 'main') || piece.controls.find(c => c.type === 'color');
  /** A kit piece is a solid card, so the card's color is the one people see first. */
  const baseOf = piece => piece.controls.find(c => c.type === 'color' && c.role === 'surface');
  const accentOf = piece => piece.controls.find(c => c.type === 'color' && c.role === 'accent');

  // "Hold to confirm" needs a noun after it; "Oven dial" already is one.
  const NOUNS = /(?:^|[ -])(stack|switch|box|clock|lock|tower|map|belt|slab|shop|core|tray|bar|toast|planner|dock|pane|panel|card|key|pill|window|button|sign|doorbell|field|dial|lamp|counter|slider|list|rating|menu|printer|fan|mixtape|note|ticket|form|picker|tile|chart|graph|gauge|meter|ring|calendar|ticker|headline|title|marquee|badge|gallery|bell|cube|drum|toggle|checkbox|stepper|table|timeline|wheel|loader|background)$/i;
  function callOf(piece) {
    if (piece.say) return piece.say;
    const name = piece.name.charAt(0).toLowerCase() + piece.name.slice(1), noun = piece.noun || '';
    const whole = noun && !new RegExp('\\b' + noun + '$', 'i').test(name) && (piece.nounAlways || !NOUNS.test(name) && !/ (at|for|in|on) /.test(name)) ? name + ' ' + noun : name;
    return (/^[aeiou]/i.test(whole) ? 'an ' : 'a ') + whole;
  }
  const ALIAS = { on: 'on side', 'when on': 'pressed color', off: 'off side', magnify: 'zoom', 'hold for': 'hold', 'raised by': 'height', 'count from': 'count', first: 'first word', second: 'second word', third: 'third word', 'fabric one': 'first fabric', 'fabric two': 'second fabric', 'fabric three': 'third fabric', 'fabric four': 'fourth fabric' };
  const labelOf = control => { const l = control.label.toLowerCase().replace(/ says$/, ''); return ALIAS[l] || l; };
  const list = (items, last) => items.flatMap((item, i) => i === 0 ? item : [{ text: i === items.length - 1 ? last : ', ' }, ...item]);
  const word = (control, values, ground) => {
    const raw = valueOf(control, values), color = control.type === 'color' ? bare(raw) : null;
    // A color almost the same as the ground behind the sentence gets a line round it.
    return { text: wordFor(control, raw), key: keyOf(control), kind: isSpeed(control) ? 'speed' : control.type, color, near: !!color && !!ground && gap(color.toLowerCase(), ground.toLowerCase()) < .09 };
  };

  const onGround = (piece, ground) => ({ text: nameOf(ground || piece.ground), key: '@ground', kind: 'ground', color: ground || piece.ground });
  /** The opening sentence: which piece, what color, on what, how fast. */
  function lead(piece, values, ground) {
    const main = mainOf(piece), base = baseOf(piece), speed = piece.controls.find(isSpeed), out = [{ text: 'Add ' }, { text: callOf(piece), key: '@piece', kind: 'piece' }, { text: ' to my site' }];
    const behind = ground || piece.ground;
    if (main) out.push({ text: ', in ' }, word(main, values, behind));
    if (base) out.push({ text: ' on ' }, word(base, values, behind));
    else if (!piece.fill) out.push({ text: ' on ' }, onGround(piece, ground));
    if (speed) out.push({ text: ', moving ' }, word(speed, values));
    out.push({ text: '.' });
    return out;
  }
  /** Everything else a piece lets you set, as one or two more sentences. */
  function rest(piece, values, ground) { // a soft piece is one with its page, so the page is not a second choice
    const main = mainOf(piece), base = baseOf(piece), out = [];
    const looks = piece.controls.filter(c => c !== main && c !== base && !isSpeed(c) && c.type !== 'text');
    const texts = piece.controls.filter(c => c.type === 'text');
    if (looks.length) out.push({ text: ' Make ' }, ...list(looks.map(c => [{ text: 'the ' + labelOf(c) + ' ' }, word(c, values, ground || piece.ground)]), ' and '), { text: '.' });
    if (texts.length) out.push({ text: ' Use ' }, ...list(texts.map(c => {
      const label = labelOf(c);
      return [word(c, values), { text: /^(once|while|when|after|before) /.test(label) ? ' ' + label : ' as the ' + label }];
    }), ' and '), { text: '.' });
    if (base && !piece.melt) out.push({ text: ' The page behind it is ' }, onGround(piece, ground), { text: '.' });
    return out;
  }
  const sentence = (piece, values, ground) => lead(piece, values, ground).concat(rest(piece, values, ground));
  const plain = list => list.map(p => p.text).join('');
  const safe = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const HINT = { piece: 'Change the piece', color: 'Change this color', ground: 'Change the background', speed: 'Change the speed', range: 'Change this setting', select: 'Change this setting', text: 'Change these words' };
  function wordHtml(p, live, href) {
    const paint = p.kind === 'color' ? ` style="--c:${p.color};--ci:${inkOf(p.color.toLowerCase()).ink}"` : '', body = safe(p.text) + (p.kind === 'speed' ? '<i></i>' : ''), kind = p.kind + (p.near ? ' near' : '');
    if (!live) return `<span class="w ${kind}"${paint}>${body}</span>`;
    const does = ` data-w="${safe(p.key)}" aria-description="${HINT[p.kind]}"`;
    return p.kind === 'piece' ? `<a class="w piece" href="${href}" draggable="false"${does}>${body}</a>` : `<button type="button" class="w ${kind}"${does}${paint}>${body}</button>`;
  }
  /** The sentence as HTML. A comma or a full stop never leaves the word before it. */
  function say(parts, live, href) {
    let out = '', eaten = 0;
    parts.forEach((p, i) => {
      const prev = parts[i - 1], next = parts[i + 1];
      if (!p.key) { let text = p.text.slice(eaten); eaten = 0; if (next && next.key) text = text.replace(/[“(]$/, ''); out += safe(text); return; }
      const before = prev && !prev.key ? (prev.text.match(/[“(]$/) || [''])[0] : '', after = next && !next.key ? (next.text.match(/^[.,”)]+/) || [''])[0] : '';
      eaten = after.length; const word = wordHtml(p, live, href);
      out += before || after ? `<span class="nb">${safe(before)}${word}${safe(after)}</span>` : word;
    });
    return out;
  }
  const exact = (piece, values) => piece.controls.map(c => c.label + ' ' + show(c, valueOf(c, values))).join(', ') + '.';

  /** Write the chosen values into the defaults on the outer class. */
  const cssFor = (piece, values) => cssOf(piece, values).replace(/\[data-edit/g, '[data-part');
  function cssOf(piece, values) {
    const at = piece.css.search(new RegExp('\\.' + piece.id + '\\s*\\{'));
    if (at < 0) return piece.css;
    const end = piece.css.indexOf('}', at);
    let head = piece.css.slice(at, end);
    for (const control of piece.controls) {
      if (!control.var || !values || !(control.var in values)) continue;
      head = head.replace(new RegExp('(' + control.var + '\\s*:\\s*)[^;]+;'), (_, name) => name + cssValue(control, values[control.var]) + ';');
    }
    return piece.css.slice(0, at) + head + piece.css.slice(end);
  }
  /** The same CSS for a preview. When a page is zoomed, Safari compares the px in @container with zoomed pixels, and rem as it should, and counts the zoom twice
      in a font size that is given in cqw or cqh. So a preview says the first in rem and the second as a number times 1px. The code a visitor copies stays as it was written. */
  const shownCss = (piece, rem = 16) => piece.css
    .replace(/@container[^{]+/g, rule => rule.replace(/([\d.]+)px/g, (_, n) => n / rem + 'rem'))
    .replace(/font-size:([^;}]*\dcq[whib][^;}]*)/g, (_, size) => `--one:1px;${[...new Set(size.match(/cq[whib]/g))].map(unit => `--${unit}:1${unit};`).join('')}font-size:${size.replace(/([\d.]+)(cq[whib])/g, (_, n, unit) => `calc(${n}*tan(atan2(var(--${unit}),var(--one)))*1px)`)}`);
  /** After Back, or a reload, a browser puts old ticks and values into boxes and sliders, and the piece knows nothing of them. */
  const forgets = html => html.replace(/<input\b(?![^>]*\bautocomplete=)(?=[^>]*\btype="(?:checkbox|radio|range|number)")|<select\b(?![^>]*\bautocomplete=)/g, '$& autocomplete="off"');
  function htmlFor(piece, values) {
    let html = forgets(piece.html);
    for (const control of piece.controls) {
      if (control.type !== 'text') continue;
      const value = escapeText(valueOf(control, values));
      html = html.replace(new RegExp('(data-edit="' + control.key + '"[^>]*>)[^<]*(<)', 'g'), (_, open, close) => open + value + close);
    }
    // The marks go, unless the piece's own CSS is hung on them. Then they get a plain name.
    return piece.css.includes('[data-edit') ? html.replace(/(\s)data-edit=/g, '$1data-part=') : html.replace(/\s+data-edit="[^"]*"/g, '');
  }
  function credit(piece) {
    const from = piece.name + ', from Regent Studio (' + HOME + '/' + piece.id + ').';
    if (!piece.credit) return from + ' Free to use on any site.';
    const c = piece.credit;
    return from + ' Based on work by ' + c.by + ' (' + c.url + '), ' + (c.license || 'MIT') + ' License' + (c.copyright ? ', ' + c.copyright : '') + '.';
  }
  // Open licenses ask for their notice in every copy, so borrowed pieces carry it at the end of the code.
  const NOTICE = {
    MIT: 'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
    ISC: 'Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies. THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.'
  };
  /** The license a borrowed piece keeps, with its copyright line first, or nothing. */
  function notice(piece) {
    const c = piece.credit, text = c && NOTICE[c.license || 'MIT'];
    return text ? (c.license || 'MIT') + ' License. ' + (c.copyright || 'Copyright (c) ' + c.by) + '. ' + text : '';
  }
  /** An iPhone shows the pressed look (:active) only where the page listens for touches, so a piece that has one brings an empty listener. React listens anyway. */
  const pressed = piece => piece.css.includes(':active');
  const forTouch = (piece, html) => pressed(piece) ? html.replace(/^(\s*<[\w-]+)/, '$1 ontouchstart=""') : html;
  /** What a piece needs: its full width, the least width its design is made for, and its height there. A drawn piece has one size in px, a piece that gives way
      names its least width in the head of its file. The narrowest phone leaves 288px between two margins, so what needs less than that is fine as it is. */
  function sizeOf(piece) {
    if (piece.least) return [piece.frame[0], piece.least, (piece.frame[0] > piece.least ? piece.phone : piece.frame)[1]];
    const at = piece.css.search(new RegExp('\\.' + piece.id + '\\s*\\{')), head = at < 0 ? '' : piece.css.slice(at, piece.css.indexOf('}', at));
    const [w, h] = ['width', 'height'].map(side => Number((head.match(new RegExp('[\\s;{]' + side + ':\\s*([\\d.]+)px')) || [])[1]));
    return w > 288 && h ? [w, w, h] : null;
  }
  /** Such a piece brings two boxes that are as wide as their place, and gets smaller with them. The outer one is a grid with one column, minmax(0, 600px). So a place
      that takes its width from what is in it (a card in a centered row, a column of 1fr) sees something that needs nothing and would like 600px. One box alone can
      only ask for the same width both times, and a grid that is its own container has no width at all in Firefox. Whatever sticks out of the inner box, a shadow or
      a part that flies off, never makes the page wider: contain: layout. */
  function fitCss(piece) {
    const size = sizeOf(piece), box = '.' + piece.id + '-fit';
    if (!size) return '';
    const [w, least, h] = size, gives = w > least, share = 'tan(atan2(var(--fit-room), var(--fit-full)))', less = value => gives ? `min(0px, ${value})` : `calc(${value})`;
    // Both lengths are registered: Safari reads atan2() of a relative length wrong, and counts the zoom of a page into a registered one.
    return `\n\n/* ${gives ? `It needs ${least}px` : `${w}px wide`}. Where there is less room, the two boxes around it make the whole piece smaller. */\n` +
      ['room', 'full'].map(name => `@property --fit-${name} { syntax: "<length>"; inherits: false; initial-value: 1px; }\n`).join('') +
      `${box} { display: grid; grid-template-columns: minmax(0, ${w}px); max-width: ${w}px; }\n${box} > div { container-type: inline-size; contain: layout; }\n` +
      `${box} > div > .${piece.id} { --fit-room: 100cqw; --fit-full: ${least}px; ${piece.least ? `width: ${gives ? `max(100%, ${least}px)` : `${least}px`}; ` : ''}scale: ${gives ? `min(1, ${share})` : share}; transform-origin: top; margin: 0 ${less(`50cqw - ${least / 2}px`)} ${less(`${+(h / least * 100).toFixed(3)}cqw - ${h}px`)}; }`;
  }
  const fitHtml = (piece, html) => sizeOf(piece) ? `<div class="${piece.id}-fit"><div>\n${html.trim()}\n</div></div>` : html;
  function code(piece, values) {
    return '<!-- ' + credit(piece) + ' -->\n<style>\n' + cssFor(piece, values) + fitCss(piece) + '\n</style>\n\n' + fitHtml(piece, forTouch(piece, htmlFor(piece, values))) +
      (piece.js ? '\n\n<script>\n' + jsFor(piece) + '\n</script>' : '') + (notice(piece) ? '\n\n<!-- ' + notice(piece) + ' -->' : '');
  }
  /** Each copy on a page is set up once, however often the script runs: two copies pasted in, or React running effects twice. */
  const jsFor = piece => piece.js.replace(/^(document\.querySelectorAll\('\.[\w-]+)('\)\.forEach\()(?:(\w+)|\((\w+), (\w+)\)) => \{/, (_, a, b, one, root = one, copy) => `${a}:not([data-ready])${b}${root} => {\n  ${root}.dataset.ready = '';` +
    // Fields and labels are tied by name, and radio buttons with one name are one group in the whole page. Each copy gets names of its own.
    (copy ? `\n  const ${copy} = Math.random().toString(36).slice(2, 8);` : '') + (/type="radio"/.test(piece.html) ? `\n  (own => ${root}.querySelectorAll('[type=radio]').forEach(el => { el.name += own; el.checked = el.defaultChecked; }))(Math.random().toString(36).slice(2, 8));` : ''));
  /** The kits are drawn in typefaces anyone can load for free. */
  const TYPE = { 'Mona Sans': 'Mona+Sans:wdth,wght@75..125,200..900', 'Google Sans Flex': 'Google+Sans+Flex:wdth,wght,ROND@25..151,1..1000,0..100', 'Schibsted Grotesk': 'Schibsted+Grotesk:wght@400..900' };
  /** Google's copy of Inter leaves out the round “a”, so this one comes from the people who draw it. */
  const INTER = '- The type is Inter with its round “a” (font-feature-settings: "cv11"), free from its makers. Load it if my site does not have it: <link rel="stylesheet" href="https://rsms.me/inter/inter.css">';
  const typeNote = css => css.includes('"cv11"') ? [INTER] : Object.keys(TYPE).filter(name => css.includes(name)).slice(0, 1).map(name => `- The type is ${name}, free from Google Fonts. Load it if my site does not have it: <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${TYPE[name]}&display=swap">`);
  /** What an AI needs to build the rest of a site in one of the kits. */
  function style(kit, home) {
    return [`Build my site in the ${kit.title} style, a free UI kit from Regent Studio.`, '', kit.rules, '', '## Ready-made pieces', '',
      `Use these before you draw your own. Each link is one piece as markdown, with its code as HTML and as React. Settings go in the address, for example ?c1=0f62fe.`, '',
      ...kit.pieces.map(p => `- [${p.name}](${home}/${p.id}.md): ${p.about}`), '',
      `See them move: ${home}${kit.at}${kit.spot}`].join('\n');
  }
  function prompt(piece, values, ground) {
    const size = sizeOf(piece), outer = kind => size ? '.' + piece.id : 'the outer ' + kind;
    return [
      plain(sentence(piece, values, ground)),
      '',
      'Exact settings: ' + exact(piece, values),
      'What it is: ' + piece.about,
      'How it moves: ' + piece.motion,
      '',
      'How to build it:',
      '- Use the code below as the source of truth. Keep its proportions, colors, layering and timing.',
      '- If my project uses a framework, turn it into one component there and keep the class names.',
      `- The settings are CSS variables on ${outer('class')}. Leave them there so I can change them later.`,
    ].concat(typeNote(piece.css), pressed(piece) ? [`- Keep the empty ontouchstart on ${outer('element')}. Without it an iPhone does not show the pressed look. React needs none.`] : [], piece.notes.map(note => '- ' + note), piece.fill ? [] : piece.melt ? ['- Give the page behind it the same color as the card, ' + String(valueOf(baseOf(piece), values)).toUpperCase() + '. The light and the shadow only look soft when the two are one surface.'] : ['- It is shown on ' + nameOf(ground || piece.ground) + ' (' + bare(ground || piece.ground).toUpperCase() + '). Match its contrast if my background is different.'], [
      '- Do not add any libraries, and keep the prefers-reduced-motion rules.',
      ...(size ? [`- It ${size[0] > size[1] ? 'needs' : 'is'} ${size[1]}px${size[0] > size[1] ? '' : ' wide'}. The two boxes around it, .${piece.id}-fit and the div in it, make the whole piece smaller where there is less room, as on a ${size[1] > 358 ? '' : 'small '}phone. Keep both.`] : []),
      '- Place it where it fits my page, then check it at phone width.',
      '',
      '```html',
      code(piece, values),
      '```'
    ]).join('\n');
  }

  // ── React ────────────────────────────────────────────────────────────────
  const ATTR = { class: 'className', for: 'htmlFor', tabindex: 'tabIndex', maxlength: 'maxLength', minlength: 'minLength', readonly: 'readOnly', autocomplete: 'autoComplete', inputmode: 'inputMode', viewbox: 'viewBox', novalidate: 'noValidate', spellcheck: 'spellCheck', datetime: 'dateTime', enterkeyhint: 'enterKeyHint', autocapitalize: 'autoCapitalize', autocorrect: 'autoCorrect', autofocus: 'autoFocus', srcset: 'srcSet', colspan: 'colSpan', rowspan: 'rowSpan', checked: 'defaultChecked', value: 'defaultValue', 'xlink:href': 'xlinkHref' };
  const VOID = /^(area|br|col|hr|img|input|wbr)$/;
  /** Only these may stand without a value: React reads a bare name as true, and data-x or d want an empty text. */
  const BARE = /^(defaultChecked|hidden|disabled|required|multiple|inert|noValidate|readOnly|autoFocus|open|selected)$/;
  const camel = name => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', bull: '•', middot: '·', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…', times: '×', deg: '°', ndash: '–', mdash: '—', rarr: '→', larr: '←', euro: '€', pound: '£', copy: '©' };
  const decode = text => text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : ENTITY[name] ?? all);
  /** The pieces are small, well-formed markup, so a small reader is enough. It runs on the server too, where there is no DOM. */
  function parse(html) {
    const top = { kids: [] }, open = [top];
    const token = /<!--[\s\S]*?-->|<\/([\w:-]+)\s*>|<([\w:-]+)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>|[^<]+/g;
    for (let m; (m = token.exec(html));) {
      const into = open[open.length - 1];
      if (m[1]) { while (open.length > 1 && open.pop().tag.toLowerCase() !== m[1].toLowerCase()); }
      else if (m[2]) {
        const svg = m[2] === 'svg' || !!into.svg && into.tag !== 'foreignObject', node = { tag: svg ? m[2] : m[2].toLowerCase(), svg, kids: [], attrs: [] };
        for (const [, name, , a, b, c] of m[3].matchAll(/([^\s=>/]+)(\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) node.attrs.push([svg ? name : name.toLowerCase(), decode(a ?? b ?? c ?? '')]);
        into.kids.push(node); if (!m[4] && !VOID.test(node.tag)) open.push(node);
      } else if (!m[0].startsWith('<!--')) into.kids.push({ text: decode(m[0]), svg: into.svg });
    }
    return top.kids;
  }
  const INLINE = /^(a|b|button|code|data|em|i|img|input|kbd|label|mark|small|span|strong|sub|sup|svg|time|u)$/;
  function jsx(node, depth, own, before, after) {
    const pad = '  '.repeat(depth);
    if (node.text !== undefined) {
      // JSX drops the spaces at both ends of a line. One between a word and a tag has to stay (“9 of <b>25</b>”), and in one text with the word:
      // on its own behind a tag, a flex row leaves it out.
      const inline = n => !!n && INLINE.test(n.tag), text = node.text.replace(/[ \t\r\n\f]+/g, ' ').replace(/^ /, inline(before) ? ' ' : '').replace(/ $/, inline(after) ? ' ' : '');
      if (!text.trim() && (node.svg || !inline(before) || !inline(after) || /\n/.test(node.text))) return '';
      return pad + (/^ | $|[{}<>]|&#?\w+;/.test(text) ? '{' + JSON.stringify(text).replace(/\u00a0/g, '\\u00a0') + '}' : text.replace(/\u00a0/g, '&nbsp;')) + '\n';
    }
    const { tag } = node;
    if (tag === 'textarea' && node.kids.length) node = { ...node, kids: [], attrs: [...node.attrs, ['value', node.kids.map(k => k.text || '').join('')]] };
    const attrs = node.attrs.map(([key, value]) => {
      if (key === 'style') {
        const style = value.split(';').filter(s => s.includes(':')).map(s => {
          const i = s.indexOf(':'), k = s.slice(0, i).trim(), v = s.slice(i + 1).trim();
          return JSON.stringify(k.startsWith('--') ? k : camel(k)).replace(/^"([a-zA-Z]+)"$/, '$1') + ': ' + JSON.stringify(v);
        });
        return ' style={{ ' + style.join(', ') + ' }}';
      }
      let name = key;
      if (name === 'value' && !/^(input|textarea|select)$/.test(tag)) name = 'value';
      else if (ATTR[name]) name = ATTR[name];
      else if (/^(aria|data)-/.test(name)) name = key;
      else if (node.svg || name.includes('-')) name = camel(name);
      if (own.has(value) && /^(id|name|for|aria-\w+)$/.test(key)) return ' ' + name + '={id + "-' + value + '"}';
      if (name === 'inert') return ' inert="inert"'; // React 18 leaves a bare `inert` out, React 19 an empty one, and it complains about "true"
      return value === '' && BARE.test(name) ? ' ' + name : ' ' + name + '=' + (/["{}\\]|&#?\w+;/.test(value) ? '{' + JSON.stringify(value) + '}' : '"' + value + '"');
    }).join('');
    const inner = node.kids.map((child, i) => jsx(child, depth + 1, own, node.kids[i - 1], node.kids[i + 1])).join('');
    if (!inner || VOID.test(tag)) return pad + '<' + tag + attrs + ' />\n';
    const only = node.kids.length === 1 && node.kids[0].text !== undefined;
    return only ? pad + '<' + tag + attrs + '>' + inner.trim() + '</' + tag + '>\n' : pad + '<' + tag + attrs + '>\n' + inner + pad + '</' + tag + '>\n';
  }
  const nameFor = piece => piece.id.split('-').map(w => w[0].toUpperCase() + w.slice(1)).join('').replace(/^\d/, 'N$&');
  function react(piece, values) {
    // What ties a label to its field, or radio buttons to each other, gets a name of its own in every copy.
    const html = fitHtml(piece, htmlFor(piece, values)), code = piece.css + (piece.js || ''), own = new Set([...html.matchAll(/ (?:for|aria-controls|aria-labelledby|aria-describedby)="([\w-]+)"/g), ...(piece.js ? [] : html.matchAll(/type="radio"[^>]*? name="([\w-]+)"|name="([\w-]+)"[^>]*? type="radio"/g))].map(m => m[1] || m[2]).filter(id => !code.includes('#' + id) && !code.includes('"' + id) && !code.includes("'" + id)));
    const roots = parse(html).map(n => jsx(n, 3, own)).join(''), uses = [piece.js && 'useEffect', own.size && 'useId'].filter(Boolean);
    const tick = s => s.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
    // Plain DOM code in a typed project: the two marks keep the checkers from stopping a build over it.
    return '/* eslint-disable */\n// @ts-nocheck\n// ' + credit(piece) + '\n' + (piece.js ? '"use client";\n\n' : '') + (uses.length ? 'import { ' + uses.join(', ') + ' } from "react";\n\n' : '\n') +
      'const css = `\n' + tick(cssFor(piece, values) + fitCss(piece)) + '\n`;\n\nexport default function ' + nameFor(piece) + '() {\n' + (own.size ? '  const id = useId();\n' : '') +
      (piece.js ? '  useEffect(() => {\n' + jsFor(piece).split('\n').map(l => l ? '    ' + l : l).join('\n') + '\n  }, []);\n\n' : '') +
      // <style>{css}</style> reaches a page that React 18 renders on a server with &quot; and &gt; in it, and React then throws the whole page away.
      '  return (\n    <>\n      <style dangerouslySetInnerHTML={{ __html: css }} />\n' + roots + '    </>\n  );\n}\n' + (notice(piece) ? '\n// ' + notice(piece) + '\n' : '');
  }
  // ── The editor's frame ───────────────────────────────────────────────────
  // The server draws it on a piece's own page and app.js draws the same one everywhere else, so nothing moves when the scripts arrive.
  const ICON = {
    close: '<path d="M5 5l10 10M15 5L5 15"/>', prev: '<path d="M12.2 4.5L6.7 10l5.5 5.5"/>', next: '<path d="M7.8 4.5l5.5 5.5-5.5 5.5"/>',
    pause: '<path d="M7 4.5v11M13 4.5v11"/>', play: '<path class="fillable" d="M6.5 4.2v11.6L15.6 10z"/>',
    save: '<path class="fillable" d="M5.5 3.5h9v13L10 13l-4.5 3.5z"/>', link: '<path d="M8.4 11.6a3 3 0 0 0 4.3 0l2.4-2.4a3 3 0 0 0-4.3-4.3l-.9.9M11.6 8.4a3 3 0 0 0-4.3 0l-2.4 2.4a3 3 0 0 0 4.3 4.3l.9-.9"/>',
    send: '<path d="M16.5 3.5L3.6 8.2l5.3 2.9 2.9 5.3z"/><path d="M16.5 3.5L8.9 11.1"/>', out: '<path d="M6.5 13.5l7-7M7.6 6.5h5.9v5.9"/>',
    tune: '<path d="M3.5 6.6h6.1M14.4 6.6h2.1M3.5 13.4h2.1M10.4 13.4h6.1"/><circle cx="12" cy="6.6" r="2.3"/><circle cx="8" cy="13.4" r="2.3"/>',
    undo: '<path d="M4.6 4.4v4h4"/><path d="M5 8.2a5.9 5.9 0 1 1-.6 4"/>'
  };
  const icon = name => `<svg viewBox="0 0 20 20" aria-hidden="true">${ICON[name]}</svg>`;
  const FORMATS = [['prompt', 'Prompt'], ['html', 'HTML'], ['react', 'React']];
  const COPIES = { prompt: 'Copy the prompt', html: 'Copy the HTML', react: 'Copy the React code' };
  /** How a piece stands in the editor: to the edges, never much larger than life, or as large as there is room. */
  const kindOf = piece => piece.fill ? ' full' : piece.phone ? ' real' : '';
  /** Everything handed in is HTML already. A phone stacks these parts, a wider screen sets the panel beside the piece. */
  function frame({ host = '', kind = '', name = '', title = '', about = '', motion = '', say = '', text = '', more = '', format = 'prompt' } = {}) {
    const round = (does, label, inner, kind = '') => `<button class="round${kind}" type="button" data-do="${does}" aria-label="${label}" title="${label}">${inner}</button>`;
    return '<i class="lid" aria-hidden="true"></i><i class="lid low" aria-hidden="true"></i>' +
      `<div class="bench-top">${round('prev', 'Previous piece', icon('prev'))}${round('next', 'Next piece', icon('next'))}<h2 class="bench-at" tabindex="-1">${name}</h2>` +
      `${round('share', 'Copy a link to your version', icon('link'))}<button class="round words" type="button" data-do="look" aria-expanded="false" aria-controls="benchCode">Code</button>${round('close', 'Back to the pieces', icon('close'))}</div>` +
      `<div class="bench-stage${kind}">${host}</div><div class="bench-panel"><div class="bench-in" id="benchCode">` +
      `<div class="bench-head"><p class="bench-title">${title}</p><p class="bench-sub">${about}</p></div><p class="cue">Your prompt</p><h1 class="bench-name" tabindex="-1">${say}</h1>` +
      `<div class="as"><div class="seg" role="radiogroup" aria-label="Copy it as">${FORMATS.map(([v, n]) => `<label><input type="radio" name="format" value="${v}"${format === v ? ' checked' : ''}><span>${n}</span></label>`).join('')}</div><button class="text-btn" type="button" data-do="look" aria-expanded="false" aria-controls="benchCode">See the code</button></div>` +
      `<p class="bench-about">${about} ${motion}</p><div class="code"><div><pre class="wrapped" tabindex="0" aria-label="Everything you copy">${text}</pre></div></div><p class="fine"></p>${more}</div>` +
      `<div class="tray"><div class="ctl-head"><span>Change it</span><button class="text-btn" type="button" data-do="reset" disabled>Start over</button></div>` +
      `<div class="tabs"><div class="tabs-in" id="tabs" role="tablist" aria-label="What to change"></div><button class="again" type="button" data-do="reset" aria-label="Start over" title="Start over" disabled>${icon('undo')}</button></div><div id="trayBody"></div></div>` +
      `<div class="act"><button class="go main" type="button" data-do="copy"><span class="txt">${COPIES[format]}</span></button><button class="side" type="button" data-do="save" aria-label="Save this piece" title="Save">${icon('save')}</button><button class="side" type="button" data-do="send" aria-label="Send it to your AI tool" title="Send it to your AI tool" aria-haspopup="menu" aria-controls="send">${icon('send')}</button></div></div>`;
  }

  // How the wall is laid out. Here because the browser needs it too: search results are packed again.
  /** The box a piece is shown in, and the narrower one it is shown in on a phone. */
  const frameCss = p => p.frame ? `--w0:${p.frame[0]};--h0:${p.frame[1]}` + (p.phone ? `;--w1:${p.phone[0]};--h1:${p.phone[1]}` : '') : '';
  /** Where each piece of a line stands, center to center, in its own pixels. The line has no ends, and k may fall between two. */
  const SPACE = 36;
  /** On the line an icon gets a card of its own to stand on. */
  const lineBox = (p, phone) => /^(soft-)?icon-/.test(p.id) ? [270, 270] : phone && p.phone || p.frame || [360, 300];
  /** A line 600 high makes a low piece tiny next to a tall one. It is drawn larger, as far as the line has room for it. */
  const bigger = (p, phone) => { const [w, h] = lineBox(p, phone); return /^(soft-)?icon-/.test(p.id) ? phone ? 1.3 : 1.15 : Math.round(Math.max(1, Math.min(450 / h, (phone ? 880 : 680) / w, phone ? 2.2 : 1.6)) * 100) / 100; };
  const slotCss = p => { const [w, h] = lineBox(p), [w1, h1] = lineBox(p, true); return `--w0:${w};--h0:${h};--b0:${bigger(p)};--w1:${w1};--h1:${h1};--b1:${bigger(p, true)}`; };
  function along(line, phone) {
    // Soft pieces cast light and shadow on the page, so they stand further apart.
    const wide = p => lineBox(p, phone)[0] * bigger(p, phone) + (p.melt ? phone ? 8 : 44 : 0), n = line.length, stops = [0];
    for (let i = 0; i < n; i++) stops.push(stops[i] + (wide(line[i]) + wide(line[(i + 1) % n])) / 2 + SPACE);
    const whole = k => Math.floor(k / n) * stops[n] + stops[((k % n) + n) % n];
    const at = k => { const a = Math.floor(k), f = k - a; return f ? whole(a) + (whole(a + 1) - whole(a)) * f : whole(a); };
    /** The other way round: which place is x pixels along. */
    at.back = x => { const turn = Math.floor(x / stops[n]); let rest = x - turn * stops[n], i = 0; while (i < n - 1 && stops[i + 1] <= rest) i++; return turn * n + i + (rest - stops[i]) / (stops[i + 1] - stops[i]); };
    return at;
  }

  // Dense grid packing leaves holes when the sizes do not add up. Simulate it for
  // each column count and widen the smallest pieces until every row is full.
  const SPAN = { s: [1, 1], w: [2, 1], t: [1, 2], l: [2, 2] };
  function holes(sizes, cols) {
    const rows = [];
    const free = (r, c) => !(rows[r] && rows[r][c]);
    for (const size of sizes) {
      const w = Math.min(SPAN[size][0], cols), h = SPAN[size][1];
      place: for (let r = 0; ; r++) for (let c = 0; c + w <= cols; c++) {
        let ok = true;
        for (let y = 0; y < h && ok; y++) for (let x = 0; x < w && ok; x++) ok = free(r + y, c + x);
        if (!ok) continue;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) (rows[r + y] ||= [])[c + x] = true;
        break place;
      }
    }
    return rows.reduce((n, row) => n + (cols - Array.from({ length: cols }, (_, c) => row[c]).filter(Boolean).length), 0);
  }
  function fitSizes(sizes, cols) {
    const out = sizes.slice();
    let left = holes(out, cols);
    // Widening from the end keeps the opening of each shelf as it was designed.
    for (let i = out.length - 1; left > 0 && i >= 0; i--) {
      if (out[i] !== 's') continue;
      out[i] = 'w';
      const next = holes(out, cols);
      if (next < left) left = next; else out[i] = 's';
    }
    for (let i = out.length - 1; left > 0 && i >= 0; i--) {
      if (out[i] !== 'w' && out[i] !== 't') continue;
      const was = out[i]; out[i] = 's';
      const next = holes(out, cols);
      if (next < left) left = next; else out[i] = was;
    }
    // Still a hole: change any two pieces, as near the end of the shelf as possible.
    const turn = { s: ['w', 't'], w: ['s', 'l'], t: ['s', 'l'], l: ['w', 't'] };
    search: for (let i = out.length - 1; left > 0 && i >= 0; i--) for (const a of turn[out[i]]) {
      const was = out[i]; out[i] = a;
      if (!holes(out, cols)) { left = 0; break search; }
      for (let j = i - 1; j >= Math.max(0, i - 9); j--) for (const b of turn[out[j]]) {
        const old = out[j]; out[j] = b;
        if (!holes(out, cols)) { left = 0; break search; }
        out[j] = old;
      }
      out[i] = was;
    }
    return out;
  }

  /** Does a text have this search word? Short ones count only at the start of a word, so that “ai” does not find “daily”. */
  const says = (text, word) => word.length > 3 ? text.includes(word) : (' ' + text.replace(/[^\p{L}\p{N}]+/gu, ' ')).includes(' ' + word);

  return { icon, frame, kindOf, COPIES, says, holes, fitSizes, frameCss, slotCss, along, style, clean, say, sentence, lead, rest, plain, callOf, wordFor, nameOf, mainOf, baseOf, accentOf, isSpeed, PACES, inkOf, toLch, toHex, gap, contrast, sizeOf, cssFor, shownCss, htmlFor, jsFor, nameFor, credit, notice, NOTICE, code, prompt, react, keyOf, valueOf, cssValue, show };
});
