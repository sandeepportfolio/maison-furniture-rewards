function makeShowcase(root) {
  // One design at a time on the stage, the rest in the strip. It moves on by itself every few seconds until the
  // visitor takes over (a button, a thumbnail, a swipe, an arrow key); then it waits for them.
  const frame = root.querySelector('.sh-frame'), stage = root.querySelector('.sh-stage');
  const cards = [root.querySelector('.sh-now'), root.querySelector('.sh-next')];
  const imgs = cards.map(card => card.querySelector('.sh-img')), names = cards.map(card => card.querySelector('.sh-bar b'));
  const rail = root.querySelector('.sh-rail'), strip = root.querySelector('.sh-strip'), thumbs = Array.prototype.slice.call(root.querySelectorAll('.sh-thumb'));
  const label = root.querySelector('.sh-label'), count = root.querySelector('.sh-count');
  const items = thumbs.map(thumb => ({ large: thumb.dataset.large, label: thumb.dataset.label })), n = items.length;
  const HOLD = 3.6, TURN = .7;                       // seconds a design stays, and seconds the change takes
  const ease = t => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const wrap = i => ((i % n) + n) % n;
  let front = 0;                                     // which of the two cards is in front
  let shown = 0, to = 0, turnAt = 0, dir = 1;        // the design on stage, the one coming, when its change began (clock seconds)
  let clock = 0, base = 0, frameId = 0, auto = false, lastAuto = 0, marked = -1;
  const gap = parseFloat(getComputedStyle(strip).columnGap) || 0;

  /* A card never shows the picture it held before under a new name: when its picture changes, the image is hidden
   * until the new one has arrived and can be drawn. */
  function fill(card, index) {
    const item = items[index], img = imgs[card];
    if (img.getAttribute('src') !== item.large) {
      const show = () => { if (img.getAttribute('src') === item.large) img.style.opacity = '1'; };
      img.style.opacity = '0';
      img.setAttribute('src', item.large);
      if (img.decode) img.decode().then(show, show); else if (img.complete) show(); else img.addEventListener('load', show, { once: true });
    }
    if (names[card].textContent !== item.label) names[card].textContent = item.label;
  }
  /* The neighbours of the design on stage are fetched ahead, so the next and the previous one are there at once. */
  const kept = {};
  function warm(index) { const src = items[wrap(index)].large; if (!kept[src]) { const img = new Image(); img.decoding = 'async'; img.src = src; kept[src] = img; } }
  /** Resolves when a card's picture can be drawn (or after a moment, if the network is slow: then the card comes in dark). */
  function ready(card) {
    const img = imgs[card];
    const arrived = img.decode ? img.decode() : new Promise(done => { if (img.complete) done(); else { img.addEventListener('load', done, { once: true }); img.addEventListener('error', done, { once: true }); } });
    return Promise.race([arrived.then(() => {}, () => {}), new Promise(done => setTimeout(done, 1500))]);
  }
  function mark(index) {
    if (marked === index) return;
    marked = index;
    thumbs.forEach((thumb, i) => { if (i === index) thumb.setAttribute('aria-current', 'true'); else thumb.removeAttribute('aria-current'); });
    label.textContent = items[index].label; count.textContent = (index + 1) + ' of ' + n;
  }
  /** Everything on screen, from: the design shown, the design coming, and how far the change has come (0 to 1). */
  function draw(from, next, part) {
    const k = ease(Math.min(1, Math.max(0, part))), back = 1 - front;
    if (part <= 0 || from === next) {
      fill(front, from);
      cards[front].style.opacity = '1'; cards[front].style.transform = 'none';
      cards[back].style.opacity = '0'; cards[back].style.transform = 'none';
    } else {
      fill(front, from); fill(back, next);
      // the old one swings back and away, the new one comes forward from the other side
      cards[front].style.opacity = String(+(1 - Math.min(1, k * 1.25)).toFixed(3));
      cards[front].style.transform = 'translate3d(' + (-dir * 9 * k).toFixed(2) + '%,0,0) rotateY(' + (dir * 16 * k).toFixed(2) + 'deg) scale(' + (1 - .1 * k).toFixed(3) + ')';
      cards[back].style.opacity = String(+Math.min(1, k * 1.6).toFixed(3));
      cards[back].style.transform = 'translate3d(' + (dir * 10 * (1 - k)).toFixed(2) + '%,0,0) rotateY(' + (-dir * 18 * (1 - k)).toFixed(2) + 'deg) scale(' + (.9 + .1 * k).toFixed(3) + ')';
    }
    // the strip slides to keep the current thumbnail in the middle, and stops at either end
    const wide = thumbs[0].offsetWidth, unit = wide + gap, room = rail.clientWidth, most = Math.max(0, n * unit - gap - room);
    const at = from + (next - from) * (from === next ? 0 : k);
    const x = Math.min(most, Math.max(0, at * unit + wide / 2 - room / 2));
    strip.style.transform = 'translate3d(' + (-x).toFixed(1) + 'px,0,0)';
    const left = x < 1 ? '1' : '0', right = x > most - 1 ? '1' : '0';
    if (rail.dataset.l !== left) { rail.dataset.l = left; rail.style.setProperty('--sh-l', left); }
    if (rail.dataset.r !== right) { rail.dataset.r = right; rail.style.setProperty('--sh-r', right); }
    mark(k > .5 ? next : from);
  }
  function settle() { if (to !== shown) { shown = to; front = 1 - front; } draw(shown, shown, 0); warm(shown + 1); warm(shown - 1); }
  /* A change starts only when the incoming picture is ready to be drawn, so nothing half-loaded ever swings in. */
  let wanted = -1, asking = 0;
  function begin(index, direction) {
    index = wrap(index);
    if (index === wanted) return;                    // already getting this one ready
    if (to !== shown) settle();
    if (index === shown) { wanted = -1; asking++; return; }
    wanted = index;
    const ticket = ++asking, back = 1 - front;
    fill(back, index);
    ready(back).then(() => {
      if (ticket !== asking) return;                 // the visitor has asked for another one since, or the picture was stopped
      wanted = -1;
      if (to !== shown) settle();
      if (index === shown) return;
      to = index; dir = direction || (index > shown ? 1 : -1); turnAt = clock;
    });
  }
  function tick(now) {
    clock = (now - base) / 1000;
    if (to !== shown) {
      const part = (clock - turnAt) / TURN;
      if (part >= 1) { settle(); lastAuto = clock; } else draw(shown, to, part);
    } else if (auto && clock - lastAuto >= HOLD - TURN) begin(shown + 1, 1);
    else if (auto && wanted < 0 && clock - lastAuto >= HOLD - TURN - 1.6) fill(1 - front, wrap(shown + 1));      // have the next picture ready
    frameId = requestAnimationFrame(tick);
  }
  const run = () => { if (!frameId) { base = performance.now() - clock * 1000; frameId = requestAnimationFrame(tick); } };
  const halt = () => { cancelAnimationFrame(frameId); frameId = 0; };
  /** The visitor chose: go there, and stop moving on by itself. */
  function take(index, direction) { auto = false; begin(index, direction); run(); }

  let swipedAt = 0;
  const here = () => (wanted >= 0 ? wanted : to !== shown ? to : shown);
  const pressed = () => performance.now() - swipedAt > 400;       // a swipe that ended over a button has not pressed it
  root.querySelector('.sh-prev').addEventListener('click', () => { if (pressed()) take(here() - 1, -1); });
  root.querySelector('.sh-fwd').addEventListener('click', () => { if (pressed()) take(here() + 1, 1); });
  thumbs.forEach((thumb, i) => thumb.addEventListener('click', () => { if (pressed()) take(i); }));
  root.addEventListener('keydown', event => {
    if (event.key === 'ArrowRight') { event.preventDefault(); take(here() + 1, 1); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); take(here() - 1, -1); }
  });
  // a sideways swipe anywhere on the picture (the design, its name, the strip); up and down still belongs to the page
  let downX = 0, downY = 0, held = false;
  root.addEventListener('pointerdown', event => { held = true; downX = event.clientX; downY = event.clientY; });
  root.addEventListener('pointerup', event => {
    if (!held) return; held = false;
    const dx = event.clientX - downX, dy = event.clientY - downY;
    if (Math.abs(dx) > 30 && Math.abs(dx) > Math.abs(dy) * 1.2) { swipedAt = performance.now(); take(here() + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1); }
  });
  root.addEventListener('pointercancel', () => { held = false; });

  return {
    reset() { halt(); auto = false; wanted = -1; asking++; clock = 0; lastAuto = 0; front = 0; shown = 0; to = 0; cards[1].removeAttribute('aria-hidden'); cards[1].setAttribute('aria-hidden', 'true'); draw(0, 0, 0); warm(1); },
    play() { auto = true; lastAuto = clock; run(); },
    stop() { halt(); wanted = -1; asking++; },
    seek(time) {
      // what play() would be showing this many seconds in
      halt(); auto = false; wanted = -1; asking++;
      const step = Math.floor(time / HOLD), into = time - step * HOLD, part = (into - (HOLD - TURN)) / TURN;
      front = 0; shown = wrap(step); to = shown; clock = time; lastAuto = time; dir = 1;
      if (part > 0) draw(shown, wrap(step + 1), part); else draw(shown, shown, 0);
    },
  };
}
