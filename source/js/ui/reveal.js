// Shared reveal helpers + the default treatment for any [data-reveal] element that a section module
// has not animated itself.
//   data-reveal            fade up
//   data-reveal="lines"    masked line-by-line rise (Latin text only)
//   data-reveal="fade"     opacity only (use for Telugu and anything that must not move)
//   data-reveal-delay="0.2"
// A module that animates an element itself should give it data-reveal-owned.
import { gsap, ScrollTrigger, SplitText } from '../lib/gsap.js';

export const EASE = 'expo.out';

/** Split an element into masked lines. Returns the SplitText instance (use .lines). Never use on Telugu. */
export function splitLines(el) {
  return new SplitText(el, { type: 'lines', mask: 'lines', linesClass: 'line', autoSplit: false, aria: 'none' });
}

/** Rise masked lines into place. */
export function riseLines(el, vars = {}) {
  const split = splitLines(el);
  gsap.set(el, { visibility: 'visible', autoAlpha: 1 });
  const tween = gsap.from(split.lines, { yPercent: 108, duration: 1.25, ease: EASE, stagger: 0.085, ...vars });
  // The page no longer waits for its webfonts. If one is still on its way, these lines were measured in the fallback
  // face: when it lands, put the text back in one piece so it wraps as the real face needs.
  const fonts = document.fonts;
  if (fonts && fonts.status === 'loading' && fonts.ready) fonts.ready.then(() => { tween.progress(1); split.revert(); });
  return tween;
}

export function fadeUp(targets, vars = {}) {
  const { y = 22, ...rest } = vars;
  return gsap.fromTo(targets, { autoAlpha: 0, y }, { autoAlpha: 1, duration: 1.1, ease: EASE, stagger: 0.08, ...rest, y: 0 });
}

export function initReveals(app) {
  const els = Array.from(document.querySelectorAll('[data-reveal]:not([data-reveal-owned])'));
  if (app.reduced) { gsap.set(els, { autoAlpha: 1, visibility: 'visible', clearProps: 'transform' }); return; }
  els.forEach((el) => {
    const kind = el.dataset.reveal;
    const delay = Number(el.dataset.revealDelay || 0);
    const st = { trigger: el, start: 'top 86%', once: true };
    if (kind === 'lines' && el.lang !== 'te' && !el.closest('[lang="te"]')) {
      ScrollTrigger.create({ ...st, onEnter: () => riseLines(el, { delay }) });
    } else if (kind === 'fade') {
      gsap.fromTo(el, { autoAlpha: 0 }, { autoAlpha: 1, duration: 1.4, ease: 'power2.out', delay, scrollTrigger: st });
    } else {
      gsap.fromTo(el, { autoAlpha: 0, y: 26 }, { autoAlpha: 1, y: 0, duration: 1.2, ease: EASE, delay, scrollTrigger: st });
    }
  });
}
