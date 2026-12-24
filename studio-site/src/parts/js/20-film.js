/* ── The film ──────────────────────────────────────────────────────────────────────────────────────────────
 * Seven scenes share one sticky stage, and the visitor is taken from one to the next: one gesture, one scene.
 *
 * Places are counted in hundredths of the screen height from the top of the film. Scene number i is at rest at
 * i * 100. Between two rests, the change from one scene to the next is drawn from the scroll position, so a finger
 * can drag it and a wheel or a key can run it. When a scene comes to rest its picture plays by itself: that part
 * follows the clock, not the scroll. After the last scene the stage lets go and the page scrolls like any page. */
try {
  const reel = $('#reel'), stage = $('#stage'), curtain = $('#curtain'), barEl = $('#bar');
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
  const appw = $('#appw'), layers = ['.a-base', '.a-kpis', '.a-chart', '.a-list'].map(sel => $(sel, appw));
  const aPhone = $('.a-phone', appw), aToast = $('.a-toast', appw), chartPlot = $('#chartPlot'), chartArea = $('#chartArea'), chartDot = $('#chartDot');
  const kpis = [[$('#kpi1'), 12, ''], [$('#kpi2'), 4280, '$'], [$('#kpi3'), 7, '']], appTag = $('.tag', appw);
  const plates = $$('#stack .plate'), plabs = $$('#plabs li');
  const cue = $('#cue'), ring = $('#ring');

  /* Sizes, read once per layout and never inside a frame. */
  let vh = 1, top0 = 0, markH = 1, appW = 1;
  const unmeasured = new Set();
  function measure() {
    vh = stage.offsetHeight || innerHeight;
    // Counted from the layout alone. A box's place on screen plus the scroll offset is not safe here: while a page
    // opened on a link to a scene is still loading, the browser may scroll between those two readings.
    top0 = 0;
    for (let box = reel; box; box = box.offsetParent) top0 += box.offsetTop;
    markH = mark.offsetHeight || 1;
    for (const scene of scenes) unmeasured.add(scene.id);
  }
  /* A scene that is far away is not laid out, so its picture's own sizes are read the first time it is. */
  function measureScene(id) {
    unmeasured.delete(id);
    if (id === 'apps') {
      appW = appw.offsetWidth || 1;
      // each layer of the app turns about the middle of the whole window, not its own middle
      for (const el of layers) el.style.transformOrigin = `${fix(appW / 2 - el.offsetLeft)}px ${fix(appw.offsetHeight / 2 - el.offsetTop)}px`;
    }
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
  const rawNow = () => (scrollY - top0) / vh * 100;
  const placeOf = id => (sceneOf[id] ? sceneOf[id].rest : null);
  page.placeY = id => (page.filming && sceneOf[id] ? top0 + sceneOf[id].rest * vh / 100 : null);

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
  function apps(u) {
    // exploded and seen from a corner, then every layer comes down flat and faces the visitor
    const flat = across(span(u, .04, .56)), ax = 56 * (1 - flat), az = -32 * (1 - flat);
    layers.forEach((el, i) => {
      const lift = i * appW * .13 * (1 - flat);
      put(el, 'transform', flat >= 1 ? 'none' : `perspective(2200px) rotateX(${fix(ax)}deg) rotateZ(${fix(az)}deg) translate3d(0,0,${fix(lift, 1)}px)`);
    });
    put(appw, 'transform', `scale(${fix(.8 + .2 * flat, 3)})`);
    if (appTag) put(appTag, 'opacity', String(fix(span(flat, .86, 1), 3)));
    const phoneIn = ease(span(u, .5, .76));
    put(aPhone, 'opacity', String(fix(span(u, .5, .62), 3)));
    put(aPhone, 'transform', phoneIn >= 1 ? 'none' : `translate3d(${fix(46 * (1 - phoneIn))}%,${fix(8 * (1 - phoneIn))}%,0) perspective(1200px) rotateY(${fix(-22 * (1 - phoneIn))}deg)`);
    const toastIn = ease(span(u, .78, .9));
    put(aToast, 'opacity', String(fix(toastIn, 3)));
    put(aToast, 'transform', toastIn >= 1 ? 'none' : `translate3d(0,${fix(-14 * (1 - toastIn))}px,0) scale(${fix(.9 + .1 * toastIn, 3)})`);
    const drawnTo = across(span(u, .34, .8));
    put(chartPlot, '--drawn', String(fix(drawnTo, 4)));
    put(chartArea, 'opacity', String(fix(drawnTo, 3)));
    put(chartDot, 'opacity', drawnTo > .985 ? '1' : '0');
    const counted = across(span(u, .3, .74));
    for (const [el, to, unit] of kpis) write(el, unit + Math.round(to * counted).toLocaleString('en-US'));
  }
  function included(u) {
    const swing = -45 + 9 * across(u);
    plates.forEach((el, i) => {
      const top = i === 5, level = top ? 5.4 : i, from = top ? .58 : .04 + i * .1;
      const landed = ease(span(u, from, from + .16));
      put(el, 'opacity', String(fix(span(u, from, from + .07), 3)));
      put(el, 'transform', `perspective(2400px) rotateX(58deg) rotateZ(${fix(swing)}deg) translateZ(calc(var(--ps)*${fix(level * .156 - .3 + .7 * (1 - landed), 4)}))`);
      flag(plabs[i], 'in', u >= from + .08);
    });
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
  give('apps', timed(apps, 3.2));
  give('included', timed(included, 2.6));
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

  /* ── one frame of the film ── */
  function render(p) {
    page.at = p;
    const q = Math.min(p, LAST);                        // past the last rest the stage itself scrolls away, as it is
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
    if (!markAsked && p < 130 && document.readyState === 'complete') wakeMark();
  }

  /* ── following the scroll ── */
  let shown = 0, lastFrame = 0, fresh = true, lastDir = 1;
  watchers.push(now => {
    if (!page.filming) return;
    const raw = rawNow();
    if (raw !== shown) lastDir = raw > shown ? 1 : -1;
    // a slow machine gets a softer mark rather than a slow first screen
    if (glOn && !fresh && raw < HERO_OUT && Math.abs(raw - shown) > .03) { if (now - lastFrame > 42) { if (++slowFrames >= 10) { slowFrames = 0; soften(); } } else if (slowFrames) slowFrames--; }
    shown = raw; fresh = false; lastFrame = now;
    render(shown);
    snapping();
  });

  /* ── one gesture, one scene ──────────────────────────────────────────────────────────────────────────────
   * A rest is a scene at rest, or the top of what follows the film (number scenes.length). Three things bring the
   * page to a rest and never leave it between two:
   *   a finger: the browser's own scroll snapping, on while the visitor is inside the film (class "snaps");
   *   a wheel or a key: this script runs the journey itself, one rest per gesture;
   *   anything else that scrolls (a dragged scrollbar, a search in the page): when it ends, the page settles. */
  const coarse = matchMedia('(pointer:coarse)');
  const restY = index => top0 + index * STEP * vh / 100;
  const nearest = p => clamp(Math.round(p / STEP), 0, scenes.length);
  const menuOpen = () => !!document.querySelector('dialog[open]');
  let trip = null, landedAt = 0, touching = false;
  function snapping(on = true) {
    const want = on && page.filming && !trip && !held && coarse.matches && rawNow() < END - .5;
    if (root.classList.contains('snaps') !== want) root.classList.toggle('snaps', want);
  }
  function halt() { if (trip) { cancelAnimationFrame(trip.frame); trip = null; } }
  /** Take the page to a rest, eased, over about four fifths of a second. */
  function travel(index, ms = 820) {
    index = clamp(index, 0, scenes.length);
    halt();
    const from = scrollY, to = restY(index);
    if (Math.abs(to - from) < 1) { landedAt = performance.now(); return; }
    const started = performance.now();
    trip = { to: index, frame: 0 };
    snapping(false);
    const step = now => {
      const t = clamp((now - started) / ms), k = t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      scrollTo(0, from + (to - from) * k);
      if (t < 1) trip.frame = requestAnimationFrame(step);
      else { trip = null; landedAt = now; snapping(); }
    };
    trip.frame = requestAnimationFrame(step);
  }
  /* the wheel: a trackpad goes on sending for a second after the fingers have left, and that must stay one gesture */
  let wheelAt = 0, wheelLow = 0, wheelDir = 0, armed = true;
  addEventListener('wheel', event => {
    if (!page.filming || event.ctrlKey || menuOpen()) return;
    const dy = event.deltaY * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? vh : 1);
    if (!dy || Math.abs(event.deltaX) > Math.abs(dy)) return;           // sideways belongs to whatever is under the pointer
    const p = rawNow(), dir = Math.sign(dy), mag = Math.abs(dy), now = event.timeStamp;
    // past the film the page scrolls freely; only a push upward at its very top comes back into the film
    if (p > END + .5 || (p >= END - .5 && dir > 0)) return;
    event.preventDefault();
    const fresh = now - wheelAt > 200 || dir !== wheelDir;
    if (fresh) wheelLow = mag;
    if (fresh || mag > wheelLow * 2 + 12) armed = true;                                           // a new gesture, or a new push inside a dying one
    else if (!trip && performance.now() - landedAt > 350 && mag >= 50) armed = true;              // a wheel that is still being turned
    wheelLow = Math.min(wheelLow, mag); wheelAt = now; wheelDir = dir;
    if (trip || !armed) return;
    armed = false; wheelLow = mag;
    const here = p / STEP, at = Math.abs(here - Math.round(here)) < .03 ? Math.round(here) : null;
    travel(at != null ? at + dir : dir > 0 ? Math.ceil(here) : Math.floor(here));
  }, { passive: false });
  addEventListener('keydown', event => {
    if (!page.filming || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || menuOpen()) return;
    const el = event.target, key = event.key;
    if (el.closest?.('input,textarea,select,summary,[contenteditable]')) return;
    if (key === ' ' && el.closest?.('a,button')) return;                // Space on a button presses it
    const down = key === 'PageDown' || key === 'ArrowDown' || (key === ' ' && !event.shiftKey);
    const up = key === 'PageUp' || key === 'ArrowUp' || (key === ' ' && event.shiftKey);
    const p = rawNow(), here = p / STEP;
    if (down && p < END - .5) { event.preventDefault(); if (!trip) travel(Math.floor(here + .03) + 1); }
    else if (up && p > .5 && p <= END + .5) { event.preventDefault(); if (!trip) travel(Math.ceil(here - .03) - 1); }
  });
  addEventListener('touchstart', () => { touching = true; halt(); snapping(); }, { passive: true });
  addEventListener('touchend', () => { touching = false; }, { passive: true });
  addEventListener('touchcancel', () => { touching = false; }, { passive: true });
  /* whatever else moved the page: when it has stopped, go on to the rest it was heading for */
  let settleTimer = 0, held = false;
  function settle() {
    if (!page.filming || trip || touching || held || root.classList.contains('snaps') || typing()) return;
    const p = rawNow(), here = p / STEP;
    if (p <= 0 || p >= END - .5 || Math.abs(here - Math.round(here)) < .006) return;
    const part = here - Math.floor(here);
    travel(lastDir > 0 ? (part > .12 ? Math.ceil(here) : Math.floor(here)) : (part < .88 ? Math.floor(here) : Math.ceil(here)), 520);
  }
  addEventListener('scroll', () => { clearTimeout(settleTimer); settleTimer = setTimeout(settle, 170); }, { passive: true });
  addEventListener('scrollend', () => { clearTimeout(settleTimer); settleTimer = setTimeout(settle, 60); }, { passive: true });

  /* ── the film and the still page are the same markup; this moves between them ── */
  const able = !!window.studioFilm?.able;
  let forcedStill = new URLSearchParams(location.search).has('still');
  const fits = matchMedia(window.studioFilm?.fits || 'not all');
  const wanted = () => able && !forcedStill && !window.studioFilm?.gaveUp && !calm.matches && fits.matches;
  const typing = () => !!document.activeElement?.matches?.('input:not([type=checkbox]):not([type=radio]):not([type=range]),textarea');
  let stops = [], misfit = false, retryTimer = 0;
  const retry = () => { clearTimeout(retryTimer); retryTimer = setTimeout(() => { if (misfit && !page.filming) { misfit = false; forcedStill = false; decide(); } }, 220); };
  let widthAtRetry = innerWidth;
  addEventListener('resize', () => { if (innerWidth !== widthAtRetry) { widthAtRetry = innerWidth; retry(); } });      // not on every bar that slides away on a phone
  document.fonts?.ready.then(retry);
  function enter() {
    root.classList.add('film');
    reel.style.setProperty('--film', String(END));
    page.filming = true; fresh = true;
    measure();
    if (!wordsFit()) { forcedStill = true; misfit = true; throw new Error('the words do not fit this screen'); }
    // where a finger's scroll comes to rest: one marker a screen apart, for the browser's own snapping
    stops = scenes.map((scene, i) => { const stop = document.createElement('i'); stop.className = 'stop'; stop.style.setProperty('--i', String(i)); stop.setAttribute('aria-hidden', 'true'); return reel.appendChild(stop); });
    for (const scene of scenes) { scene.player?.reset(); scene.playing = false; scene.played = false; }
    shown = rawNow();
    render(shown);
    stage.classList.add('live');
    snapping();
    if (solid && !solid.lost) { glOn = true; drawn = ''; drawMark(); mark.classList.add('gl'); }
  }
  function leave() {
    page.filming = false; glOn = false;
    halt();
    root.classList.remove('film', 'snaps');
    stage.classList.remove('live');
    mark.classList.remove('gl');
    for (const scene of scenes) { try { scene.player?.stop(); scene.player?.seek(1e6); } catch { /* a picture that cannot rest is left as it is */ } scene.playing = false; scene.played = false; }
    takeBack();
    for (const el of layers) el.style.removeProperty('transform-origin');
    for (const stop of stops) stop.remove();
    stops = [];
    reel.style.removeProperty('--film');
    page.at = 0; page.heroShown = true; page.scene = null; page.book?.();
  }
  /* In the film the scenes lie on top of one another, so a link to one of them is a rest to go to. */
  function go(id) {
    const scene = sceneOf[id];
    if (!page.filming || !scene) return false;
    const away = Math.abs(rawNow() - scene.rest);
    if (away <= STEP * 1.5) travel(scene.i, away > STEP ? 1000 : 820);
    else { halt(); snapping(false); curtain.classList.add('on'); scrollTo(0, restY(scene.i)); landedAt = performance.now(); requestAnimationFrame(() => requestAnimationFrame(() => { curtain.classList.remove('on'); snapping(); })); }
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
  if ('ResizeObserver' in window) {
    let widthWas = innerWidth;
    new ResizeObserver(() => {
      if (!page.filming) return;
      const was = rawNow(), turned = innerWidth !== widthWas;
      widthWas = innerWidth;
      halt();
      measure();
      if (!wordsFit()) { forcedStill = true; misfit = true; decide(); return; }
      // A turned tablet or a resized window keeps the visitor's scene, not the same count of pixels.
      if (!typing()) {
        if (was >= 0 && was <= END) { const keep = was < END - .5 ? nearest(was) * STEP : was; if (Math.abs(rawNow() - keep) > .5) scrollTo(0, top0 + keep * vh / 100); }
        else if (was > END && turned) document.getElementById(page.chapter)?.scrollIntoView();
      }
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
    if (scene && Math.abs(rawNow() - scene.rest) > 2) { halt(); scrollTo(0, restY(scene.i)); }
  });

  document.addEventListener('selectionchange', () => {
    if (!page.filming || trip) return;
    const at = document.getSelection()?.anchorNode, scene = sceneOf[(at?.nodeType === 1 ? at : at?.parentElement)?.closest?.('.scene')?.id];
    if (scene && !document.getSelection().isCollapsed && Math.abs(rawNow() - scene.rest) > 2) { halt(); snapping(false); scrollTo(0, restY(scene.i)); }
  });

  try { if (root.classList.contains('film') && wanted()) enter(); else root.classList.remove('film'); } catch { leave(); }
  if (window.studioFilm) {
    window.studioFilm.ready = true;
    /* for checking the page: where it is, and a way to go to a place in the film */
    window.studioFilm.go = place => { halt(); snapping(false); scrollTo(0, top0 + place * vh / 100); };
    window.studioFilm.hold = on => { held = !!on; if (held) root.classList.remove('snaps'); };
    window.studioFilm.where = () => ({ filming: page.filming, at: +page.at.toFixed(2), scene: page.scene, rests: scenes.map(scene => scene.id), step: STEP, end: END, moving: !!trip, snaps: root.classList.contains('snaps'), solid: glOn });
  }
  /* A link straight to a scene. The browser also scrolls to the fragment by itself, sometimes after this script
   * has run, and a scene has no place of its own in the page for it to find. So the film takes the visitor
   * there now, and once more when loading ends, unless they have already moved. The curtain covers the wait. */
  const asked = location.hash.slice(1);
  if (page.filming && placeOf(asked) != null && asked !== 'top') {
    let moved = false;
    const stop = () => { moved = true; };
    for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown']) addEventListener(type, stop, { once: true, passive: true, capture: true });
    const arrive = () => { if (!moved && page.filming && location.hash.slice(1) === asked && Math.abs(rawNow() - placeOf(asked)) > 1) { snapping(false); scrollTo(0, top0 + placeOf(asked) * vh / 100); } };
    curtain.classList.add('on');
    snapping(false);
    scrollTo(0, top0 + placeOf(asked) * vh / 100);
    requestAnimationFrame(() => requestAnimationFrame(() => curtain.classList.remove('on')));
    if (document.readyState === 'complete') setTimeout(arrive, 60);
    else addEventListener('load', () => setTimeout(arrive, 60), { once: true });
  }
  addEventListener('load', () => { if (page.filming && page.at < 130) wakeMark(); }, { once: true });
  if (document.readyState === 'complete' && page.filming && page.at < 130) wakeMark();
  wake();
} catch (error) {
  root.classList.remove('film');
  console.error('Regent Studio film:', error);
}
