/* ── The film ──────────────────────────────────────────────────────────────────────────────────────────────
 * Seven scenes share one stage that fills the screen, and the visitor is taken from one to the next: one gesture,
 * one scene.
 *
 * Places are counted in hundredths of a screen from the start of the film. Scene number i is at rest at i * 100.
 * Between two rests, the change from one scene to the next is drawn from the place, so a finger can drag it and a
 * wheel or a key can run it. When a scene comes to rest its picture plays by itself: that part follows the clock.
 * After the last scene, what follows the film rises over it as a sheet that scrolls inside itself. */
try {
  const reel = $('#reel'), stage = $('#stage'), curtain = $('#curtain'), barEl = $('#bar');
  const after = $('#after'), main = $('#main'), foot = $('footer.foot'), themeMeta = $('meta[name="theme-color"]'), themeWas = themeMeta?.getAttribute('content');
  const mark = $('#mark3d'), markSvg = $('svg', mark), markCanvas = $('#markCanvas');
  const STEP = 100;                                   // from one rest to the next
  const scenes = $$('.scene', stage).map((el, i) => ({ el, i, id: el.id, rest: i * STEP, box: $('.scene-in', el), copy: $('.copy', el), vis: $('.vis', el), player: null, playing: false, played: false }));
  const sceneOf = Object.fromEntries(scenes.map(scene => [scene.id, scene]));
  const LAST = (scenes.length - 1) * STEP;            // the last scene's rest: here the stage lets go
  const END = scenes.length * STEP;                   // the top of what follows the film
  const HERO_OUT = 88;                                // the first scene has left by here
  const glows = $$('.glow');

  /* Every change this script makes to the page goes through these, so it can all be taken back. */
  const memo = new Map();
  const mine = el => { let own = memo.get(el); if (!own) memo.set(el, own = { style: {}, flags: {}, was: {} }); return own; };
  function put(el, prop, value) { const own = mine(el); if (own.style[prop] !== value) { own.style[prop] = value; el.style.setProperty(prop, value); } }
  function flag(el, name, on) {
    const own = mine(el);
    if (!(name in own.was)) own.was[name] = el.classList.contains(name);
    if (own.flags[name] !== on) { own.flags[name] = on; el.classList.toggle(name, on); }
  }
  function write(el, value) {
    const own = mine(el);
    if (!('text' in own)) { own.first = el.textContent; own.text = own.first; }
    if (own.text !== value) { own.text = value; el.textContent = value; }
  }
  function takeBack() {
    for (const [el, own] of memo) {
      for (const prop of Object.keys(own.style)) el.style.removeProperty(prop);
      for (const [name, was] of Object.entries(own.was)) el.classList.toggle(name, was);
      if ('first' in own) el.textContent = own.first;
    }
    memo.clear();
  }
  const fix = (value, digits = 2) => +value.toFixed(digits);
  const ease = t => 1 - Math.pow(1 - t, 3);

  /* ── the pieces of each picture ── */
  const floats = [
    { el: $('.f-site'), turn: 'rotateY(-16deg) rotateX(6deg) rotateZ(2deg)', dx: 9, dy: -11, grow: .3, depth: -16 },
    { el: $('.f-app'), turn: 'rotateY(18deg) rotateX(4deg) rotateZ(-3deg)', dx: -13, dy: 5, grow: .36, depth: 22 },
    { el: $('.f-call'), turn: 'rotateY(-12deg) rotateX(8deg) rotateZ(-1deg)', dx: 10, dy: 11, grow: .34, depth: 30 },
  ];
  const wallCols = $$('.wcol');
  const cue = $('#cue'), ring = $('#ring');

  /* Sizes, read once per layout and never inside a frame. */
  let vh = 1, markH = 1;
  let pos = 0;                                        // where the film is (see "where the film is", further down)
  const unmeasured = new Set();
  function measure() {
    vh = stage.offsetHeight || innerHeight;
    markH = mark.offsetHeight || 1;
    for (const scene of scenes) unmeasured.add(scene.id);
  }
  /* A scene that is far away is not laid out, so its picture's own sizes are read the first time it is. */
  function measureScene(id) {
    unmeasured.delete(id);
  }
  /* A scene is one screen. If the words of any scene do not fit on it (a very small screen, very large text),
   * the film is the wrong shape for this visit, and the visitor gets the still page, where everything can be read. */
  function wordsFit() {
    for (const { box, copy, vis } of scenes) {
      if (wide.matches) { if (copy.offsetHeight > vh - barEl.offsetHeight - 28) return false; continue; }
      const css = getComputedStyle(box);
      const room = box.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
      const need = copy.offsetHeight + (copy.contains(vis) ? 0 : (parseFloat(css.rowGap) || 0) + (parseFloat(getComputedStyle(vis).minHeight) || 0));
      if (need > room + 10) return false;
    }
    return true;
  }
  const rawNow = () => pos;
  const placeOf = id => (sceneOf[id] ? sceneOf[id].rest : null);
  // where a part of the page is, counted the way a scrolling page would count it: scenes a screen apart, then the sheet
  page.placeY = id => {
    if (!page.filming) return null;
    if (sceneOf[id]) return sceneOf[id].rest * vh / 100;
    const el = document.getElementById(id);
    return el && after.contains(el) ? END * vh / 100 + el.getBoundingClientRect().top - after.getBoundingClientRect().top + after.scrollTop : null;
  };

  /* ── the solid mark ── */
  let solid = null, glOn = false, drawn = '';
  const lowPower = (navigator.deviceMemory && navigator.deviceMemory <= 4) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4);
  let sharp = lowPower ? 1.25 : 2;
  const pose = { yaw: 0, pitch: 0, floor: 1, calm: 1 };            // from the scroll
  const play = { yaw: 0, sweep: -1, start: 0 };                    // the one turn it makes when it arrives
  const lean = { x: 0, y: 0, toX: 0, toY: 0 };                     // toward a mouse pointer
  let playing = false, slowFrames = 0, lastPlay = 0;
  function drawMark() {
    if (!glOn || solid.lost) return;
    const yaw = pose.yaw + (play.yaw + lean.x) * pose.calm, pitch = pose.pitch + lean.y * pose.calm;
    const key = [yaw.toFixed(4), pitch.toFixed(4), pose.floor.toFixed(2), play.sweep.toFixed(3), markH, sharp].join();
    if (key === drawn) return;
    drawn = key;
    solid.draw({ box: { cx: markH * .7736 * .96, cy: markH * .74, height: markH }, pitch, yaw, depth: .16, floor: pose.floor, sweep: play.sweep, dpr: sharp });
  }
  /* A machine that cannot keep up gets a softer picture rather than a slow one: full sharpness, then one canvas
   * pixel per CSS pixel, then fewer, and at last the flat mark the page started with. */
  function soften() {
    if (!glOn) return;
    if (sharp > 1) sharp = 1;
    else if (sharp > .7) sharp = .7;
    else { glOn = false; mark.classList.remove('gl'); return; }
    drawn = ''; drawMark();
  }
  function playMark(now) {
    if (!page.filming) { playing = false; return; }
    let busy = false;
    const step = Math.min(64, now - lastPlay || 16); lastPlay = now;
    if (play.start) {
      const t = (now - play.start) / 1000;
      // Struck once: it swings out about 24 degrees, comes back and settles.
      play.yaw = -1.065 * Math.exp(-2.6 * t) * Math.sin(3.4 * t);
      play.sweep = mix(-.5, 1.6, span(t, .2, 1.2));
      if (t > 2.4) { play.start = 0; play.yaw = 0; play.sweep = -1; } else busy = true;
      if (step > 40 && ++slowFrames >= 12) { slowFrames = 0; soften(); }
    }
    const pull = 1 - Math.pow(.5, step / 110);
    lean.x += (lean.toX - lean.x) * pull; lean.y += (lean.toY - lean.y) * pull;
    if (Math.abs(lean.toX - lean.x) + Math.abs(lean.toY - lean.y) > .0004) busy = true;
    if (page.at < HERO_OUT) hero(page.at);
    if (busy) requestAnimationFrame(playMark); else playing = false;
  }
  const startPlaying = () => { if (!playing && page.filming) { playing = true; lastPlay = 0; requestAnimationFrame(playMark); } };
  addEventListener('pointermove', event => {
    if (!page.filming || event.pointerType !== 'mouse' || page.at > 50) return;
    lean.toX = (event.clientX / innerWidth - .5) * .16;
    lean.toY = (event.clientY / innerHeight - .5) * .1;
    startPlaying();
  }, { passive: true });
  root.addEventListener('mouseleave', () => { lean.toX = 0; lean.toY = 0; startPlaying(); });

  let markAsked = false;
  async function wakeMark() {
    if (markAsked || calm.matches || navigator.connection?.saveData) return;
    markAsked = true;
    const outline = $('clipPath path', markSvg)?.getAttribute('d');
    if (!outline) return;
    const made = await createMark(markCanvas, { pathData: outline, svg: markSvg });
    if (!made) return;
    solid = made;
    solid.on('lost', () => { glOn = false; mark.classList.remove('gl'); wake(); });
    solid.on('back', () => { if (page.filming) { glOn = true; drawn = ''; drawMark(); mark.classList.add('gl'); wake(); } });
    if (!page.filming) return;
    glOn = true; drawn = '';
    drawMark();
    mark.classList.add('gl');
    // The turn of arrival, unless the visitor has already moved on.
    if (page.at < 2 && document.visibilityState === 'visible') { play.start = performance.now(); startPlaying(); }
    wake();
  }

  /* ── each scene's own picture, as a function of its place ── */
  function hero(at) {
    const p = at * 104 / HERO_OUT;
    const away = across(span(p, 4, 92)), gone = span(p, 62, 100);
    for (const f of floats) {
      const x = `calc(${fix(f.dx * away)}cqmin + ${fix(-lean.x * f.depth * 6, 1)}px)`, y = `calc(${fix(f.dy * away)}cqmin + ${fix(-lean.y * f.depth * 6, 1)}px)`;
      put(f.el, 'transform', `translate3d(${x},${y},0) scale(${fix(1 + f.grow * away, 3)}) perspective(900px) ${f.turn}`);
      put(f.el, 'opacity', String(fix(1 - gone, 3)));
    }
    if (ring) { put(ring, 'opacity', String(fix(1 - span(p, 20, 70), 3))); put(ring, 'transform', `perspective(1200px) rotateX(74deg) translateZ(-34cqmin) scale(${fix(1 + .5 * away, 3)})`); }
    // the visitor flies on through the mark
    const through = across(span(p, 56, 104));
    put(mark, 'transform', through ? `scale(${fix(1 + 2.2 * through, 3)})` : 'none');
    put(mark, 'opacity', String(fix(1 - span(p, 80, 104), 3)));
    pose.yaw = -1.15 * across(span(p, 6, 104));
    pose.pitch = .1 * across(span(p, 6, 70));
    pose.floor = 1 - span(p, 2, 30);
    pose.calm = 1 - span(p, 10, 50);
    if (glOn) { put(markSvg, 'transform', 'none'); drawMark(); }
    else put(markSvg, 'transform', p > .5 ? `perspective(1200px) rotateY(${fix(-66 * across(span(p, 6, 104)))}deg)` : 'none');
  }
  function websites(seconds) {
    // three columns drifting past one another, slowly, for as long as the scene is on screen
    const sway = (period, shift) => (1 - Math.cos((seconds + shift) / period * 2 * Math.PI)) / 2;
    put(wallCols[0], 'transform', `translate3d(0,${fix(mix(3, -17, sway(26, 0)))}%,0)`);
    put(wallCols[1], 'transform', `translate3d(0,${fix(mix(-24, -4, sway(31, 4)))}%,0)`);
    put(wallCols[2], 'transform', `translate3d(0,${fix(mix(0, -22, sway(23, 9)))}%,0)`);
  }
  /* ── pictures are played, not scrubbed ──
   * `timed` runs a picture that is a function of 0..1 once, over some seconds. `looped` runs a picture that is a
   * function of seconds for as long as its scene is on screen. The newer pictures bring a player of their own
   * (make...(root) returns reset, play, stop and seek) and are simply handed over. */
  function timed(draw, seconds) {
    let at = 0, from = 0, frame = 0;
    const step = now => { at = clamp((now - from) / (seconds * 1000)); draw(at); frame = at < 1 ? requestAnimationFrame(step) : 0; };
    return {
      reset() { cancelAnimationFrame(frame); frame = 0; at = 0; draw(0); },
      play() { if (!frame && at < 1) { from = performance.now() - at * seconds * 1000; frame = requestAnimationFrame(step); } },
      stop() { cancelAnimationFrame(frame); frame = 0; },
      seek(time) { cancelAnimationFrame(frame); frame = 0; at = clamp(time / seconds); draw(at); },
    };
  }
  function looped(draw) {
    let at = 0, from = 0, frame = 0;
    const step = now => { at = (now - from) / 1000; draw(at); frame = requestAnimationFrame(step); };
    return {
      reset() { cancelAnimationFrame(frame); frame = 0; at = 0; draw(0); },
      play() { if (!frame) { from = performance.now() - at * 1000; frame = requestAnimationFrame(step); } },
      stop() { cancelAnimationFrame(frame); frame = 0; },
      seek(time) { cancelAnimationFrame(frame); frame = 0; at = time; draw(at); },
    };
  }
  const give = (id, player) => { if (sceneOf[id] && player) sceneOf[id].player = player; };
  give('websites', looped(websites));
  for (const [id, make] of Object.entries(page.pictures || {})) { const scene = sceneOf[id], at = scene && $('[data-picture]', scene.el); if (at) give(id, make(at)); }

  /* The room's light moves with the film: one arrangement of the four pools for each scene, and one for the rest of the page. Offsets in vmax. */
  const LIGHT = [
    [[-38, -34, 1], [36, -6, .85], [30, 44, .6], [-40, 48, .5]],
    [[-14, -32, 1], [42, 6, .8], [44, 52, .35], [-52, 52, .25]],
    [[-46, 8, .65], [18, -30, 1], [40, 30, .7], [-30, 56, .3]],
    [[-50, -42, .45], [-22, 30, .7], [28, -12, 1], [42, 50, .6]],
    [[42, -40, .45], [-42, -22, .55], [-30, 42, .8], [26, 28, 1]],
    [[-40, -30, .95], [2, -42, .85], [42, 8, .85], [8, 50, .95]],
    [[34, -38, .8], [-40, -10, .9], [-24, 46, .55], [40, 42, .6]],
    [[-40, -30, .8], [2, -42, .7], [42, 8, .7], [8, 50, .8]],
  ];
  function light(p) {
    const k = clamp(Math.floor(p / STEP), 0, LIGHT.length - 2), t = across(clamp(p / STEP - k));
    const a = LIGHT[Math.min(k, LIGHT.length - 1)], b = LIGHT[Math.min(k + 1, LIGHT.length - 1)];
    glows.forEach((el, i) => {
      put(el, 'transform', `translate3d(${fix(mix(a[i][0], b[i][0], t), 1)}vmax,${fix(mix(a[i][1], b[i][1], t), 1)}vmax,0)`);
      put(el, 'opacity', String(fix(mix(a[i][2], b[i][2], t), 3)));
    });
  }

  /* The top and the bottom of the screen take the colour of the scene's own light there. The bar and the dock are
   * painted with it, the page behind them too, and a phone's browser tints its status bar (and what is around a
   * Dynamic Island) and its own bar from those. One pair for each scene, and one for what follows the film. */
  const EDGE = [['#140e38', '#28141a'], ['#151468', '#15132c'], ['#31123d', '#1f1019'], ['#1d0e20', '#2b142b'], ['#100d23', '#3a1f1c'], ['#37145f', '#4e2841'], ['#130f38', '#2e161b'], ['#130e30', '#0b0a12']];
  let edgeAt = -1;
  function edges(p) {
    const n = clamp(Math.round(p / STEP), 0, EDGE.length - 1);
    if (n === edgeAt) return;
    edgeAt = n;
    root.style.setProperty('--edge-top', EDGE[n][0]);
    root.style.setProperty('--edge-bot', EDGE[n][1]);
    themeMeta?.setAttribute('content', EDGE[n][0]);
  }

  /* ── one frame of the film ── */
  function render(p) {
    page.at = p;
    const q = Math.min(p, LAST);                        // past the last rest the last scene stays as it is, and the sheet rises over it
    let current = scenes[0].id;
    for (const scene of scenes) {
      const { el, copy, vis, id, i } = scene;
      const d = q - scene.rest;                         // how far the film is past this scene's rest; negative while it is still coming
      const on = d > -64 && d < 64;
      flag(el, 'on', on);
      flag(el, 'off', d < -230 || d > 160);             // far away: its picture is not laid out, so its images are not fetched yet
      if (d >= -50) current = id;
      if (!on) {
        if (scene.playing) { scene.player.stop(); scene.playing = false; }
        if (scene.played && Math.abs(d) >= 99) { scene.player.reset(); scene.played = false; }      // next time it starts from the beginning
        if (id === 'top') { put(copy, 'opacity', '0'); put(vis, 'opacity', '0'); }
        continue;
      }
      if (unmeasured.has(id)) measureScene(id);
      const enter = i ? span(d, -62, -2) : 1, exit = i < scenes.length - 1 ? span(d, 4, 62) : 0;
      const come = ease(enter);
      if (id === 'top') {
        // the words leave first, then the visitor flies on through the mark
        const lift = span(q, 22, 52);
        put(copy, 'opacity', String(fix(1 - lift, 3)));
        put(copy, 'transform', lift ? `translate3d(0,${fix(-36 * lift)}px,0)` : 'none');
        flag(copy, 'gone', lift > .6);
        if (cue) put(cue, 'opacity', String(fix(1 - span(q, 1, 8), 3)));
        put(vis, 'opacity', '1');
        hero(q);
      } else {
        // words never cross: the old are gone before the new begin
        put(copy, 'opacity', String(fix(clamp((enter - .45) * 2.4) * (1 - clamp(exit * 3.2)), 3)));
        put(copy, 'transform', enter < 1 || exit > 0 ? `translate3d(0,${fix(44 * (1 - come) - 30 * exit)}px,0)` : 'none');
        // the picture comes up out of the depth, lying back, and leaves toward the visitor
        put(vis, 'opacity', String(fix(clamp(enter * 1.4) * (1 - clamp(exit * 1.5)), 3)));
        put(vis, 'transform', enter < 1 || exit > 0 ? `perspective(1600px) translate3d(0,${fix(10 * (1 - come))}%,0) rotateX(${fix(16 * (1 - come) - 9 * exit)}deg) scale(${fix(.86 + .14 * come + .32 * exit * exit, 3)})` : 'none');
      }
      // its picture plays when the scene has all but arrived, and keeps going until the scene has left
      if (scene.player && !scene.playing && enter > .8 && exit < .3) { scene.player.play(); scene.playing = true; scene.played = true; }
    }
    const heroShown = q < 38;
    if (page.heroShown !== heroShown) { page.heroShown = heroShown; page.book?.(); }
    page.scene = current;
    light(p);
    // what follows the film rises over the last scene
    const rise = span(p, LAST, END);
    put(after, 'transform', rise >= 1 ? 'none' : `translate3d(0,${fix((1 - rise) * 100, 3)}%,0)`);
    edges(p);
    if (!markAsked && p < 130 && document.readyState === 'complete') wakeMark();
  }

  /* ── where the film is ─────────────────────────────────────────────────────────────────────────────────────
   * Inside the film nothing scrolls. The page is one screen, and this script alone moves the film from rest to
   * rest. So no browser bar slides in or out, nothing rubber-bands at the ends, there is no browser snapping to
   * wait for, and the stage always fills the screen. What follows the film (questions, contact, the footer) is a
   * sheet that rises over the last scene and scrolls inside itself like any page. */
  let shown = -1, lastFrame = 0, fresh = true;
  function place(p) { p = clamp(p, 0, END); if (p !== pos) { pos = p; wake(); } }
  page.scrollPos = () => (page.filming ? pos * vh / 100 + after.scrollTop : scrollY);
  page.scrollMax = () => (page.filming ? END * vh / 100 + Math.max(0, after.scrollHeight - after.clientHeight) : Math.max(1, root.scrollHeight - innerHeight));
  after.addEventListener('scroll', wake, { passive: true });
  watchers.push(now => {
    if (!page.filming || (pos === shown && !fresh)) return;
    // a slow machine gets a softer mark rather than a slow first screen
    if (glOn && !fresh && pos < HERO_OUT && Math.abs(pos - shown) > .03) { if (now - lastFrame > 42) { if (++slowFrames >= 10) { slowFrames = 0; soften(); } } else if (slowFrames) slowFrames--; }
    shown = pos; fresh = false; lastFrame = now;
    render(pos);
  });

  /* ── one gesture, one scene ──────────────────────────────────────────────────────────────────────────────
   * A rest is a scene at rest, or the sheet that follows the film (number scenes.length). A wheel, a key and a
   * finger each take the film from one rest to the next, and it is never left between two. */
  const nearest = p => clamp(Math.round(p / STEP), 0, scenes.length);
  const menuOpen = () => !!document.querySelector('dialog[open]');
  const inFlow = () => pos >= END - .5;
  const flowTop = () => after.scrollTop <= 0;
  const inOut = t => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2), outOnly = t => 1 - Math.pow(1 - t, 3);
  let trip = null, landedAt = 0;
  function halt() { if (trip) { cancelAnimationFrame(trip.frame); trip = null; } }
  /** Take the film to a rest. A wheel or a key starts it from standing (slow, fast, slow); a finger has already set
   *  it moving (fast, then slow). A shorter way takes less time. */
  function travel(index, ms = 780, curve = inOut) {
    index = clamp(index, 0, scenes.length);
    halt();
    const from = pos, to = index * STEP, way = Math.abs(to - from);
    if (way < .05) { place(to); landedAt = performance.now(); return; }
    const time = ms * clamp(way / STEP, .3, 1.3), started = performance.now(), mine = { to: index, frame: 0 };
    trip = mine;
    const step = now => {
      if (trip !== mine) return;
      const t = clamp((now - started) / time);
      place(from + (to - from) * curve(t));
      if (t < 1) mine.frame = requestAnimationFrame(step);
      else { trip = null; landedAt = now; }
    };
    mine.frame = requestAnimationFrame(step);
  }
  /** Straight to a place, behind the curtain: for a far jump, where flying past every scene would only be noise. */
  function jump(p) {
    halt();
    curtain.classList.add('on');
    place(p); landedAt = performance.now();
    requestAnimationFrame(() => requestAnimationFrame(() => curtain.classList.remove('on')));
  }

  /* the wheel: a trackpad goes on sending for a second after the fingers have left, and that must stay one gesture */
  let wheelAt = 0, wheelLow = 0, wheelDir = 0, armed = true, quietAt = 0;
  addEventListener('wheel', event => {
    if (!page.filming || event.ctrlKey || menuOpen()) return;
    const dy = event.deltaY * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? vh : 1);
    if (!dy || Math.abs(event.deltaX) > Math.abs(dy)) return;           // sideways belongs to whatever is under the pointer
    const dir = Math.sign(dy), mag = Math.abs(dy), now = event.timeStamp;
    // The sheet scrolls inside itself. Only a new push upward at its very top (not the tail of the scroll that
    // brought it there) leads back into the film.
    if (inFlow() && !trip && (dir > 0 || !flowTop() || now - quietAt < 260)) {
      if (dir < 0 && flowTop()) event.preventDefault();
      quietAt = now; wheelAt = now; wheelDir = dir; wheelLow = mag; armed = false;
      return;
    }
    event.preventDefault();
    const fresh = now - wheelAt > 200 || dir !== wheelDir;
    if (fresh) wheelLow = mag;
    if (fresh || mag > wheelLow * 2 + 12) armed = true;                                           // a new gesture, or a new push inside a dying one
    else if (!trip && performance.now() - landedAt > 350 && mag >= 50) armed = true;              // a wheel that is still being turned
    wheelLow = Math.min(wheelLow, mag); wheelAt = now; wheelDir = dir;
    if (trip || !armed) return;
    armed = false; wheelLow = mag;
    const here = pos / STEP, at = Math.abs(here - Math.round(here)) < .03 ? Math.round(here) : null;
    travel(at != null ? at + dir : dir > 0 ? Math.ceil(here) : Math.floor(here));
  }, { passive: false });
  addEventListener('keydown', event => {
    if (!page.filming || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || menuOpen()) return;
    const el = event.target, key = event.key;
    if (el.closest?.('input,textarea,select,summary,[contenteditable]')) return;
    if (key === ' ' && el.closest?.('a,button')) return;                // Space on a button presses it
    const down = key === 'PageDown' || key === 'ArrowDown' || (key === ' ' && !event.shiftKey);
    const up = key === 'PageUp' || key === 'ArrowUp' || (key === ' ' && event.shiftKey);
    if (!down && !up) return;
    event.preventDefault();
    if (trip) return;
    if (inFlow()) {
      // the sheet is a page inside the page: the keys scroll it, and from its top they lead back into the film
      if (up && flowTop()) { travel(scenes.length - 1); return; }
      const far = key.startsWith('Arrow') ? 72 : after.clientHeight * .86;
      after.scrollBy({ top: down ? far : -far, behavior: calm.matches ? 'auto' : 'smooth' });
      return;
    }
    const here = pos / STEP;
    travel(down ? Math.floor(here + .03) + 1 : Math.ceil(here - .03) - 1);
  });

  /* A finger. The film follows it while it is down. On release it goes on to the next rest, or back to the one it
   * left if the finger neither went far nor was quick. The browser scrolls nothing here, so nothing can bounce.
   * On the sheet the browser does the scrolling; only a pull down from its very top is the film's again. */
  let drag = null, draggedAt = 0;
  const reach = from => [Math.max(0, Math.ceil(from / STEP - 1.001)), Math.min(scenes.length, Math.floor(from / STEP + 1.001))];
  function dragStart(event, onSheet) {
    drag = null;
    if (!page.filming || event.touches.length !== 1 || menuOpen()) return;
    if (onSheet && (trip || !inFlow() || !flowTop())) return;
    const touch = event.touches[0], held = !onSheet && !!trip, heading = held ? trip.to : null;
    if (held) halt();                                                   // a finger laid on a moving film takes hold of it
    // on a picture that is itself swiped sideways (the showcase), only a clearly upright stroke moves the film
    const picky = !onSheet && !!event.target.closest?.('.sh');
    drag = { x: touch.clientX, y: touch.clientY, y0: touch.clientY, from: pos, onSheet, picky, axis: held ? 'y' : '', moved: held, slid: false, heading, lastY: touch.clientY, lastT: event.timeStamp, speed: 0 };
  }
  function dragMove(event) {
    if (!drag) return;
    if (event.touches.length !== 1) { dragEnd(event); return; }
    const touch = event.touches[0];
    if (!drag.axis) {
      const dx = touch.clientX - drag.x, dy = touch.clientY - drag.y;
      const slop = drag.picky ? 16 : 7;
      if (Math.abs(dx) < slop && Math.abs(dy) < slop) return;
      if (Math.abs(dx) > Math.abs(dy) * (drag.picky ? .5 : 1.1) || (drag.onSheet && dy < 0)) { drag = null; return; }       // sideways is the picture's; up the sheet is the sheet's own scrolling
      drag.axis = 'y'; drag.y = touch.clientY; drag.lastY = touch.clientY; drag.lastT = event.timeStamp;   // counted from here, so the film does not start with a jerk
    }
    if (event.cancelable) event.preventDefault();
    drag.moved = true;
    if (Math.abs(touch.clientY - drag.y0) >= 7) drag.slid = true;
    const [low, high] = reach(drag.from), span = event.timeStamp - drag.lastT;
    if (span > 0) { drag.speed = drag.speed * .5 + (-(touch.clientY - drag.lastY) / vh * 100 / span) * .5; drag.lastY = touch.clientY; drag.lastT = event.timeStamp; }
    place(clamp(drag.from - (touch.clientY - drag.y) / vh * 100, low * STEP, high * STEP));
  }
  function dragEnd(event) {
    const was = drag;
    drag = null;
    if (!was || was.axis !== 'y') return;
    if (was.moved) draggedAt = performance.now();
    const here = pos / STEP, gone = pos - was.from, speed = event.timeStamp - was.lastT > 90 ? 0 : was.speed;      // a finger that stopped before it lifted is not a flick
    const [low, high] = reach(was.from);
    let to = was.heading != null && !was.slid ? was.heading : Math.round(was.from / STEP);       // only touched while it moved: it finishes its way
    if (was.slid || was.heading == null) {
      if (speed > .045 || (speed > -.045 && gone > 14)) to = Math.ceil(here - .02);
      else if (speed < -.045 || gone < -14) to = Math.floor(here + .02);
    }
    travel(clamp(to, low, high), 520, outOnly);
  }
  stage.addEventListener('touchstart', event => dragStart(event, false), { passive: true });
  after.addEventListener('touchstart', event => dragStart(event, true), { passive: true });
  for (const el of [stage, after]) {
    el.addEventListener('touchmove', dragMove, { passive: false });
    el.addEventListener('touchend', dragEnd, { passive: true });
    el.addEventListener('touchcancel', dragEnd, { passive: true });
  }
  // a finger that has just moved the film has not pressed what it happened to lift over
  addEventListener('click', event => { if (performance.now() - draggedAt < 320) { event.preventDefault(); event.stopPropagation(); } }, true);

  /* ── the film and the still page are the same markup; this moves between them ── */
  const able = !!window.studioFilm?.able;
  let forcedStill = new URLSearchParams(location.search).has('still');
  const fits = matchMedia(window.studioFilm?.fits || 'not all');
  const wanted = () => able && !forcedStill && !window.studioFilm?.gaveUp && !calm.matches && fits.matches;
  const typing = () => !!document.activeElement?.matches?.('input:not([type=checkbox]):not([type=radio]):not([type=range]),textarea');
  let misfit = false, retryTimer = 0;
  const retry = () => { clearTimeout(retryTimer); retryTimer = setTimeout(() => { if (misfit && !page.filming) { misfit = false; forcedStill = false; decide(); } }, 220); };
  let widthAtRetry = innerWidth;
  addEventListener('resize', () => { if (innerWidth !== widthAtRetry) { widthAtRetry = innerWidth; retry(); } });      // not on every bar that slides away on a phone
  document.fonts?.ready.then(retry);
  function enter() {
    root.classList.add('film');
    page.filming = true; fresh = true;
    if (foot && !after.contains(foot)) after.appendChild(foot);          // what follows the film is one sheet, and the footer is its last part
    scrollTo(0, 0);
    measure();
    if (!wordsFit()) { forcedStill = true; misfit = true; throw new Error('the words do not fit this screen'); }
    for (const scene of scenes) { scene.player?.reset(); scene.playing = false; scene.played = false; }
    pos = 0; shown = pos; edgeAt = -1;
    render(pos);
    stage.classList.add('live');
    if (solid && !solid.lost) { glOn = true; drawn = ''; drawMark(); mark.classList.add('gl'); }
  }
  function leave() {
    page.filming = false; glOn = false;
    halt();
    root.classList.remove('film');
    stage.classList.remove('live');
    if (foot && after.contains(foot)) main.insertAdjacentElement('afterend', foot);
    after.scrollTop = 0;
    root.style.removeProperty('--edge-top'); root.style.removeProperty('--edge-bot'); edgeAt = -1;
    if (themeMeta && themeWas) themeMeta.setAttribute('content', themeWas);
    mark.classList.remove('gl');
    for (const scene of scenes) { try { scene.player?.stop(); scene.player?.seek(1e6); } catch { /* a picture that cannot rest is left as it is */ } scene.playing = false; scene.played = false; }
    takeBack();
    pos = 0;
    page.at = 0; page.heroShown = true; page.scene = null; page.book?.();
  }
  /* In the film the scenes lie on top of one another, so a link to one of them is a rest to go to. A link to
   * something on the sheet brings the sheet up, already scrolled to it. */
  function go(id) {
    if (!page.filming || !id) return false;
    const scene = sceneOf[id];
    if (scene) {
      const away = Math.abs(pos - scene.rest);
      if (away <= STEP * 1.5) travel(scene.i, away > STEP ? 1000 : 820); else jump(scene.rest);
      return true;
    }
    const target = document.getElementById(id);
    if (!target || !after.contains(target)) return false;
    if (inFlow()) { halt(); target.scrollIntoView({ block: 'start', behavior: calm.matches ? 'auto' : 'smooth' }); return true; }
    target.scrollIntoView({ block: 'start', behavior: 'auto' });
    if (END - pos <= STEP * 1.5) travel(scenes.length, 820); else jump(END);
    return true;
  }
  page.go = go;
  function decide() {
    if (wanted() === page.filming || typing()) return;
    const here = page.chapter, was = page.filming;
    try { if (page.filming) leave(); else enter(); } catch { leave(); }
    if (page.filming === was) return;                     // it did not fit after all: nothing moved, so the visitor is left where they are
    page.layout?.();
    if (!go(here)) document.getElementById(here)?.scrollIntoView();
    wake();
  }
  listen(fits, decide); listen(calm, decide);
  document.addEventListener('focusout', () => setTimeout(decide, 250));
  /* A phone's keyboard can push the whole page up to show the field being typed in. When the typing is over, the page
   * goes back to where it belongs, so the film is never left sitting a little too high. */
  const home = () => { if (page.filming && !typing() && (scrollY || window.visualViewport?.offsetTop)) scrollTo(0, 0); };
  document.addEventListener('focusout', () => setTimeout(home, 320));
  window.visualViewport?.addEventListener('resize', () => setTimeout(home, 120));
  if ('ResizeObserver' in window) {
    let widthWas = innerWidth;
    new ResizeObserver(() => {
      if (!page.filming) return;
      widthWas = innerWidth;
      measure();
      if (!wordsFit()) { forcedStill = true; misfit = true; decide(); return; }
      // nothing to put back: the film is counted in screens, so a turned phone or a resized window keeps its scene
      page.layout?.();
      drawn = ''; fresh = true; wake();
    }).observe(stage);
  }
  addEventListener('pageshow', event => { if (event.persisted && page.filming) { measure(); fresh = true; wake(); } });
  document.addEventListener('visibilitychange', () => {
    // nothing plays in a tab nobody is looking at
    for (const scene of scenes) if (scene.playing) { if (document.hidden) scene.player.stop(); else scene.player.play(); }
  });

  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[href^="#"]');
    if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const id = link.hash.slice(1);
    if (!go(id)) return;
    event.preventDefault();
    if (location.hash !== link.hash) history.pushState(null, '', link.hash);
    const heading = $('h1,h2', document.getElementById(id));
    if (heading) { heading.setAttribute('tabindex', '-1'); heading.focus({ preventScroll: true }); }
  });
  addEventListener('hashchange', () => go(location.hash.slice(1)));
  addEventListener('popstate', () => go(location.hash.slice(1)));

  /* Keyboard: a link or a button in a scene that is not on screen brings its scene to rest when it takes focus. */
  stage.addEventListener('focusin', event => {
    if (!page.filming || event.target.matches?.('h1,h2') || !event.target.matches?.(':focus-visible')) return;
    const scene = sceneOf[event.target.closest('.scene')?.id];
    if (scene && Math.abs(pos - scene.rest) > 2) { halt(); place(scene.rest); }
  });
  // the same for what follows the film: focus that lands on the sheet brings the sheet up
  after.addEventListener('focusin', event => { if (page.filming && !inFlow() && event.target.matches?.(':focus-visible')) { halt(); place(END); } });

  document.addEventListener('selectionchange', () => {
    if (!page.filming || trip) return;
    const at = document.getSelection()?.anchorNode, el = at?.nodeType === 1 ? at : at?.parentElement, scene = sceneOf[el?.closest?.('.scene')?.id];
    if (document.getSelection().isCollapsed) return;
    if (scene && Math.abs(pos - scene.rest) > 2) { halt(); place(scene.rest); }
    else if (!scene && el && after.contains(el) && !inFlow()) { halt(); place(END); }
  });

  try { if (root.classList.contains('film') && wanted()) enter(); else root.classList.remove('film'); } catch { leave(); }
  if (window.studioFilm) {
    window.studioFilm.ready = true;
    /* for checking the page: where it is, and a way to go to a place in the film */
    window.studioFilm.go = to => { halt(); place(to); };
    window.studioFilm.where = () => ({ filming: page.filming, at: +pos.toFixed(2), scene: page.scene, rests: scenes.map(scene => scene.id), step: STEP, end: END, moving: !!trip, sheet: Math.round(after.scrollTop), solid: glOn });
  }
  /* A link straight to a scene, or to something on the sheet: the page opens there. */
  const asked = location.hash.slice(1);
  if (page.filming && asked && asked !== 'top') {
    const target = document.getElementById(asked);
    if (placeOf(asked) != null) { pos = placeOf(asked); fresh = true; }
    else if (target && after.contains(target)) { pos = END; fresh = true; render(pos); target.scrollIntoView({ block: 'start', behavior: 'auto' }); addEventListener('load', () => { if (inFlow() && location.hash.slice(1) === asked) target.scrollIntoView({ block: 'start', behavior: 'auto' }); }, { once: true }); }
  }
  addEventListener('load', () => { if (page.filming && page.at < 130) wakeMark(); }, { once: true });
  if (document.readyState === 'complete' && page.filming && page.at < 130) wakeMark();
  wake();
} catch (error) {
  root.classList.remove('film');
  console.error('Regent Studio film:', error);
}
