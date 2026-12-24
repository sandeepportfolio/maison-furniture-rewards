/* Regent Studio, main page. Everything here is progressive: the page is complete without it. */
const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));
const clamp = (value, low = 0, high = 1) => (value < low ? low : value > high ? high : value);
/** How far value has come from `from` to `to`, held between 0 and 1. */
const span = (value, from, to) => clamp((value - from) / (to - from));
const mix = (from, to, t) => from + (to - from) * t;
/** The curve inside every move that follows the scroll: slow, fast, slow. */
const across = t => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const root = document.documentElement;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const wide = matchMedia('(min-width:1024px)');
const fine = matchMedia('(hover:hover) and (pointer:fine)');
const listen = (query, fn) => (query.addEventListener ? query.addEventListener('change', fn) : query.addListener(fn));

/** What the parts of the page tell each other. */
const page = {
  filming: false,     // the film layout is on
  at: 0,              // where the picture is: hundredths of a screen from the top of the film
  heroShown: true,    // the first screen's own booking button can be seen
  chapter: 'top',     // the part of the page the visitor is in
  scene: null,        // the scene the film is showing
};

/* One frame at a time, and only while something moves. */
const watchers = [];
let framePending = false;
function wake() {
  if (framePending) return;
  framePending = true;
  requestAnimationFrame(now => { framePending = false; for (const run of watchers) run(now); });
}
addEventListener('scroll', wake, { passive: true });
addEventListener('resize', wake);
