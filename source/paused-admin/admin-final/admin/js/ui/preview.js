// The live preview: the real page in a frame (edit mode), shown in a phone or a desktop shell and scaled to fit.
import { h, isPhone, debounce } from './dom.js';
import { sitePage } from '../lib/sitepage.js';
import { icon } from './icons.js';

const SIZES = { phone: [390, 844], desktop: [1280, 800] };

export function previewPane(ws) {
  const frame = h('iframe.sta-pv__frame', { title: 'Live preview of the site', tabindex: '0' });
  const skeleton = h('div.sta-pv__skeleton', { 'aria-hidden': 'true' },
    h('i.sta-sk.sta-sk--pill'), h('i.sta-sk.sta-sk--title'), h('i.sta-sk.sta-sk--title.sta-sk--short'), h('i.sta-sk.sta-sk--line'), h('i.sta-sk.sta-sk--line.sta-sk--short'), h('i.sta-sk.sta-sk--block'));
  const retry = h('button.sta-btn.sta-btn--ghost', { type: 'button', onclick: () => load() }, icon('reset'), h('span', 'Try again'));
  const failed = h('div.sta-pv__failed', { hidden: true }, h('span.sta-pv__failed-ic', icon('alert')), h('p', h('b', 'The preview could not load.'), ' Your words are safe. Check the connection and try again.'), retry);
  const screen = h('div.sta-pv__screen', frame, skeleton, failed);
  const device = h('div.sta-pv__device', h('i.sta-pv__notch', { 'aria-hidden': 'true' }), screen);
  const state = h('span.sta-pv__state', 'Loading the page'); let shownState = false;
  // in one phrase: is this what guests see, or a version only this device has?
  const say = () => { if (shownState) state.textContent = ws.dirty ? 'Your version, not published yet' : ws.live === 'same' ? 'Same as the live site' : 'As last published'; };
  const collapse = h('button.sta-iconbtn.sta-pv__collapse', { type: 'button', 'aria-label': 'Hide the preview', title: 'Hide the preview', onclick: () => ws.setPreviewOpen(false) }, icon('panel'));
  const refresh = h('button.sta-iconbtn', { type: 'button', 'aria-label': 'Reload the preview', title: 'Reload the preview', onclick: () => load() }, icon('reset'));
  const stage = h('div.sta-pv__stage', device);
  const tip = h('p.sta-pv__tip', icon('pencil'), h('span', 'Click any words to edit them. Click again to type in place.'));
  const el = h('section.sta-pv', { 'aria-label': 'Live preview' },
    h('header.sta-pv__bar', h('p.sta-pv__label', h('i.sta-pv__dot', { 'aria-hidden': 'true' }), h('b', 'Preview'), state), refresh, collapse),
    stage, tip);

  let token = 0; let api = null;

  function fit() {
    if (isPhone()) { screen.style.cssText = ''; frame.style.cssText = ''; device.style.cssText = ''; return; }
    const [w, hgt] = SIZES[ws.device] || SIZES.phone;
    const pad = ws.device === 'phone' ? 26 : 22;
    const availW = stage.clientWidth - 48 - pad; const availH = stage.clientHeight - 40 - pad;
    if (availW <= 0 || availH <= 0) return;
    const s = Math.min(availW / w, availH / hgt, 1);
    screen.style.width = Math.round(w * s) + 'px'; screen.style.height = Math.round(hgt * s) + 'px';
    frame.style.width = w + 'px'; frame.style.height = hgt + 'px'; frame.style.transform = `scale(${s})`;
    zoom();
  }
  // the tag on selected words is drawn inside the scaled page: tell the page how much to enlarge it
  function zoom() { const m = /scale\(([\d.]+)\)/.exec(frame.style.transform); try { frame.contentDocument.documentElement.style.setProperty('--st-k', String(m ? 1 / Number(m[1]) : 1)); } catch (e) { /* not loaded */ } }
  const refit = debounce(fit, 60);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(refit).observe(stage);

  function url() {
    const here = new URLSearchParams(location.search);
    let q = ws.deps.content.query || 'edit=1';
    for (const flag of ['nowebgl', 'q', 'dpr']) if (here.has(flag)) q += `&${flag}${here.get(flag) ? '=' + encodeURIComponent(here.get(flag)) : ''}`;
    const page = sitePage(ws.siteUrl);
    return page + (page.includes('?') ? '&' : '?') + q;
  }

  // load({ soft }): soft keeps the page on screen while it reloads (after an edit only a reload can show)
  async function load(o = {}, again = 0) {
    const mine = ++token; api = null;
    const soft = !!(o && o.soft) && !el.classList.contains('is-failed');
    ws.onPreview(null);
    el.classList.toggle('is-loading', !soft); el.classList.toggle('is-refreshing', soft); el.classList.remove('is-failed'); failed.hidden = true; skeleton.hidden = soft;
    shownState = false; state.textContent = soft ? 'Refreshing the preview' : 'Loading the page';
    ws.deps.store.flush();
    const loaded = new Promise((resolve) => { frame.addEventListener('load', resolve, { once: true }); });
    frame.src = url();
    try {
      await loaded;
      const next = await ws.deps.content.attach(frame);
      if (mine !== token) return;
      if (!next || typeof next.schema !== 'function') throw new Error('no editing api');
      // the frame read the saved draft itself; the draft may have moved on while it loaded
      let inPlace = true;
      try { inPlace = next.load(ws.content) !== false; } catch (e) { inPlace = true; }
      if (!inPlace && again < 1) { load(o, again + 1); return; }
      api = next;
      api.onSelect((key) => ws.select(key, 'preview'));
      api.onInlineEdit(({ key, value }) => ws.inlineEdit(key, value));
      el.classList.remove('is-loading', 'is-refreshing'); skeleton.hidden = true;
      shownState = true; say(); zoom();
      ws.onPreview(api);
      if (ws.shown) { try { if (ws.shown[0] === '#') api.show(ws.shown.slice(1)); else if (soft) api.focus(ws.shown); } catch (e) { /* the place is gone */ } }
    } catch (e) {
      if (mine !== token) return;
      el.classList.remove('is-loading', 'is-refreshing'); el.classList.add('is-failed'); skeleton.hidden = true; failed.hidden = false;
      state.textContent = 'Not loaded';
    }
  }

  function setDevice(d) {
    device.dataset.device = d;
    fit();
  }
  setDevice(ws.device);

  // scroll the page inside the frame a little (used when a sheet covers its lower part)
  function nudge(dy) { try { frame.contentWindow.scrollBy(0, dy); } catch (e) { /* frame busy */ } }

  return { el, load, fit, say, setDevice, nudge, doc: () => frame.contentDocument, get api() { return api; } };
}
