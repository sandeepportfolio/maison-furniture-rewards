# Srinivas & Thapaswini — creative and technical brief (v2: the isometric toy-box)

Read this whole file before touching anything. It replaces every earlier direction.

## 0. What this is

A wedding website for **Srinivas Kotha & Thapaswini Kapalavai**: a Telugu wedding in **Vijayawada, Andhra Pradesh**.

**The facts (names, dates, times, the venue, spellings) are in [CONTENT.md](CONTENT.md), transcribed from the printed
invitation. That file wins over anything below that still describes the first, guessed programme.** In short: three days
at Samrajya Resorts, Nunna, Vijayawada. Friday 12 February 2027: Meet & Greet. Saturday 13: Haldi, Mehendi, Sangeeth.
Sunday 14 (Valentine's Day): Sri Venkateswara Swamy Kalyanothsavam, Reception & Dinner from 6 pm, and the Sumuhurtham at
2:01 am in the night (the early hours of Monday). The four event stops keep their ids (`sangeet`, `haldi`, `wedding`,
`reception`) and island art; `sangeet` is now the Meet & Greet and `reception` is Sunday evening.

**The owner's words:** "the most gorgeous motion-graphic website with 3D visuals", "a 3D **isometric scrolling** design style", "much more **modern** and gorgeous", "you need to have **motion graphics**", "be much more creative". He rejected the first version for looking traditional (serif type, a realistic dusk scene). He likes the Telugu and wants it kept. "Absolutely no design errors." Guests open it on phones from a WhatsApp link; many are elders.

**Never to be invented:** anything not in CONTENT.md: end times, hotel or room details, distances, the couple's story,
photos, phone numbers, a hashtag.

## 1. Concept — an isometric toy-box Vijayawada

One continuous **isometric 3D world** sits behind the page: six little islands on a zig-zag along the Krishna river, built like a set of beautifully made wooden toys (a nod to the painted **Kondapalli toys** carved just outside Vijayawada). As the page scrolls, the camera glides diagonally from island to island, a small boat carries a lamp down the river ahead of it, and **each island assembles itself like a motion-graphics piece**: slabs pop, pillars rise, numerals drop and bounce, garlands unroll, figurines hop in. Then it lives: dancers bob to a beat, flames flicker, lights twinkle, petals fall.

| Stop | Island | Ground colours | The scene |
|---|---|---|---|
| 0 `hero` | Vijayawada on the Krishna | violet `#20124f → #7b35b9` | the temple hill (Indrakeeladri) with a many-coloured gopuram, a lotus pond with the lamp, the couple, palms, the Prakasam Barrage across the river |
| 1 `sangeet` | Sangeet · giant **12** | magenta night `#27105c → #c0288a` | a round dance floor, a ring of dancing figures, mirror ball, speakers, string lights |
| 2 `haldi` | Haldi / Pasupu · giant **13** | turmeric `#ffd95e → #ffa82b` | a brass urli of marigolds in a spiral, banana plants, a toranam, turmeric and kumkum bowls, family around the couple |
| 3 `wedding` | The Wedding · giant **14** | kumkum to coral `#9c0f2c → #ff5a36` | the mandapam, the sacred fire, bride and groom with the **tera** (curtain) between them, talambralu, seven lamps for the seven steps |
| 4 `reception` | Reception · giant **15** | peacock teal `#0a3436 → #12948a` | a blossom arch over a little stage, a sofa for the newlyweds, a queue of guests, a photographer's flash |
| 5 `finale` | Arundhati · giant **S&T** | night `#0b082c → #3d1e80` | the couple under the stars, the twin star, **two lamps side by side** where the film began with one |

The date numerals are architecture: chunky extruded figures in the page's display typeface, as tall as the buildings.

Between and around the world, the page itself is **bold, colour-blocked and kinetic**: huge friendly grotesque type, pills, chunky rounded cards, marquee bands, numerals that tick, things that pop in with a little overshoot. Nothing here should look like a traditional wedding card, a SaaS template, or a default anything.

### Page order

`opener` → **hero** (world) → `invitation` (cream page) → **sangeet** → **haldi** → **wedding** → **reception** (world) → `glance` (indigo page) → `travel` (cream page) → `faq` (cream page) → **finale** (world) → footer.

## 2. Cultural rules (non-negotiable)

- A **Telugu** wedding. Use Telugu terms: pasupu, muhurtham, mandapam, tera, talambralu, akshintalu, jeelakarra bellam, mangalasutram, toranam, kalasham, muggu. Never North-Indian defaults (no "pheras", baraat, sehra, doli, "shaadi", Devanagari, Bollywood clichés). Never spell it "Telegu".
- **Saptapadi is seven steps, not circuits of the fire.** Nothing orbits the fire.
- **No flame ever dims, shrinks away or goes out.** Lamps only brighten or multiply.
- **Haldi is turmeric paste applied by family, not thrown powder.** No powder bursts (that is Holi).
- Never neutral black or grey as a ground: darks are indigo, wine, violet or teal.
- No deity images, no swastika, no hearts or cupids (Valentine's Day is a wink in the copy), no alcohol.
- Temple towers are Dravidian gopurams (stacked tapering tiers, barrel-vault crown with finials).
- Figurines are faceless wooden-toy people, drawn with respect: bride in a red-and-gold sari with flowers in her hair, groom in cream and gold, guests in jewel tones. No caricature.
- Telugu script is used **only** for the verified strings in §6. Never letter-space, uppercase, italicise, faux-bold or split Telugu per character. Always `lang="te"` and the `.te` class.

## 3. Design system (in `css/tokens.css` and `css/base.css` — read both; do not edit them)

- **Type**: `Bricolage Grotesque` ExtraBold (800) for display, tight (−0.045em), line-height ~0.9; `Figtree` for text, labels and buttons; `Anek Telugu` (600) for Telugu. Classes: `.names`, `.chapter__title`, `.h2`, `.h3`, `.lead`, `.body`, `.small`, `.label`, `.te`, `.nums`, `.pill` (`--ghost`, `--pop`), `.card`, `.btn` (`--solid`, `--ghost`), `.link`, `.amp` (the pink ampersand).
- **Sizes**: body ≥ 17px; nothing informational below 15px; labels ≥ 13px. Tap targets ≥ 44px.
- **Colour**: palette tokens `--indigo --grape --violet --lilac --pink --rani --blush --coral --kumkum --marigold --turmeric --lemon --teal --peacock --deep-teal --leaf --jasmine`. Semantic `--bg --fg --fg-muted --accent --pop --card --hair --scrim`. Section themes via `data-theme="dusk|sangeet|haldi|wedding|reception|dawn|paper|indigo"`. Be bold: whole sections and cards may take a saturated ground (pink, turmeric, teal, coral, violet) with ink or cream text. Check contrast: body text ≥ 4.5:1. On turmeric and cream, text is indigo `#1b1140`.
- **Shape**: generous radii (`--radius` 1.5rem cards, pills), soft deep shadows (`--shadow`) like the 3D world's, and now and then a hard offset "sticker" shadow (`--lift`). No hairline-and-serif elegance, no glassmorphism, no emoji.
- **Motion = motion graphics**: springy and choreographed. Things pop with overshoot (`back.out(1.7)`, `--ease-spring`), slide on rails, stack, flip, count, wipe. Kinetic type (words and lines arrive in rhythm; Telugu by whole line only), marquee bands, numerals that roll. Scroll-scrubbed moments where scroll is the playhead. Idle loops that breathe (a slow wiggle, a float). Fast enough to feel alive, never chaotic, never blocking reading. Everything respects reduced motion.
- **Isometric in the page too**: where it helps, use CSS 3D to echo the world: stacks of rounded tiles seen at the isometric angle (`transform: rotateX(54.7deg) rotateZ(45deg)` on a preserved-3d parent), cards that lift off a stack as you scroll, numerals on tiles. It should feel like the same toy-box.
- **Words**: warm, plain, specific, a little playful. Sentence case. No em-dash asides, no clichés.

## 4. How the page is built

No framework, no bundler. Plain ES modules.

```
src/index.html              shell with <!-- @include sections/x.html --> lines
src/sections/*.html         one partial per section (edit these, never ./index.html)
css/tokens.css, base.css    design system (shared)
css/sections/<name>.css     one stylesheet per section
js/main.js                  boot (shared)
js/engine/*                 renderer, journey, film (shared)
js/lib/*                    three / gsap / lenis re-exports, util, beats (shared)
js/world/world.js           the continuous world: camera route, river, boat, lights, themes (shared)
js/world/toolkit.js         the toy-box kit: primitives, 3D text, figurines, lamps, garlands, Choreo (shared)
js/world/islands/<id>.js    one island per stop  ← 3D work happens here (see js/world/README.md)
js/chapters/<id>.js         two-line glue files (do not edit)
js/ui/<name>.js             one behaviour module per page section: export function init(app) {}
js/ui/reveal.js             shared reveal helpers
dev/chapter.html            isolated viewer for one stop of the world
tools/shot.cjs              screenshots in a real headless browser
tools/serve.mjs             dev server — ALREADY RUNNING at http://127.0.0.1:4173 (never start, stop or restart it)
```

The dev server assembles `src/index.html` + partials on every request to `/`.

**Ownership is strict.** Edit only the files listed for your task. If you need a change in a shared file, describe it under `requests` in your report instead.

### `app` (passed to every `init(app)`)

`app.gsap`, `app.ScrollTrigger`, `app.SplitText` (GSAP 3.15; `CustomEase`, `DrawSVGPlugin` importable from `js/lib/gsap.js`), `app.lenis` (may be null), `app.film` (null without WebGL), `app.journey`, `app.quality` (`.tier` 0–2, `.coarse`), `app.reduced`, `app.root`, `app.progress` (0–1 page scroll), `app.paused`, `app.setPaused(bool)` + event `paused`, `app.on(event, fn)` with events `frame` (every tick; payload `{id, index, progress, hold, veil}` for the world stop on screen), `chapter`, `open` (the opener starts to leave; `{deep}`), `opened`, `navigate`, `redraw`. `app.scrollTo(yOrEl)`, `app.anchorY(el)`, `app.project([x,y,z]) → {x,y,visible}`.

### Rules that keep it unbreakable

- HTML + CSS alone must show a complete, good-looking page. JS enhances.
- Hidden-before-reveal start states only via `gsap.set()` inside `init()` or under `html.anim …` in CSS. Never unconditionally in CSS.
- `html.no-webgl`: the world is absent; world sections get a painted CSS ground and must still look designed.
- `app.reduced` / `html.reduced`: no scrubbed or ambient motion; everything simply visible.
- Animate only `transform` and `opacity`. No `backdrop-filter` or `mix-blend-mode` over the 3D canvas. No layout reads in `frame` handlers.

### World sections in the DOM

```html
<section class="chapter event event--sangeet" id="sangeet" data-chapter="sangeet" data-theme="sangeet"
         data-subject="right" data-subject-mobile="top" style="--len: 280" aria-labelledby="sangeet-title">
  <div class="chapter__pin"> … copy … </div>   <!-- sticky, 100svh -->
</section>
```

`--len` = section height in svh (phones get 0.86×). `data-subject` (`left|center|right`) says where the island sits on landscape screens (its centre is shifted ±40% of the half-width); `data-subject-mobile` (`top|center|bottom`) where it sits on portrait (±30% of the half-height). **Copy goes in the other part of the frame**: on landscape about 40% of the width beside the island; on phones a compact block in the remaining third. The island is big and colourful, so copy sits on a soft scrim or, better, on a solid chunky card. `sample.hold` (0–1) is the playhead across the pinned part. For the wedding, `js/lib/beats.js` (`WEDDING_BEATS`, `beatAmount`) times the four ritual captions and the 3D beats together.

## 5. Page sections

- **Opener**: a muggu (the line pattern drawn at a Telugu threshold) that draws itself, then the screen wipes away to the world. Modern: flat colour, bold shapes, quick.
- **Hero** (copy left, island right; phones: copy top, island below): Telugu blessing, the names huge, family names, date and place pills, one line, scroll cue.
- **Invitation** (cream): the invitation paragraph set big and confident, the Telugu heading and the couple's Telugu names, the Valentine line, a countdown that ticks, and **the four days** as a row of giant date tiles that link to their islands.
- **Event copy** over the world (Sangeet, Haldi, Wedding, Reception): compact and bold: date pill, giant title, one mood line, what to wear, the "arrives with your invitation" line, add-to-calendar. The wedding then steps through four ritual captions (Telugu name large).
- **At a glance** (indigo): four chunky day cards with dress colour swatches and calendar links; "save all four days".
- **Getting there** (cream): Vijayawada by air / rail / from abroad, weather, six places, practical notes. Every fact and number in the partial was verified: keep them exactly.
- **Questions** (cream): eight native `<details>`.
- **Finale** copy over the night island, then the footer.
- **Chrome**: nav bar (S & T mark, date, Menu), full-screen menu, progress.

## 6. Verified content — use exactly

| Telugu | Romanised | Use |
|---|---|---|
| శ్రీరస్తు · శుభమస్తు · అవిఘ్నమస్తు | Srirastu · Subhamastu · Avighnamastu | the traditional card header |
| వివాహ మహోత్సవ ఆహ్వానము | Vivaha Mahotsava Ahvanamu | "Invitation to the wedding celebration" |
| చి. శ్రీనివాస్ | Chi. Srinivas | groom, with honorific |
| చి.ల.సౌ. తపస్విని | Chi.La.Sow. Thapaswini | bride, with honorific |
| జీలకర్ర బెల్లం | Jeelakarra Bellam | cumin and jaggery at the muhurtham |
| మాంగల్యధారణ | Mangalya Dharana | tying the mangalasutram, three knots |
| తలంబ్రాలు | Talambralu | showering turmeric rice |
| సప్తపది | Saptapadi | seven steps |
| అరుంధతి నక్షత్రం | Arundhati Nakshatram | the twin star |

Surnames stay in Latin script. The copy in the partials is approved: you may tighten wording and restructure markup, but add no facts. Calendar `href`s must stay exactly as they are.

## 7. Checking your work

You have a real browser. **Look at your work, repeatedly**, at 1440×900, 1920×1080, 1024×768, 820×1180, 390×844 and 360×740 (`--mobile --dpr 2`), and 844×390 (`--mobile`).

```bash
cd /home/user/srinivas-weds-thapaswini
node tools/shot.cjs "http://127.0.0.1:4173/?skipintro&q=2&dpr=1&t=6" /abs/out.png --w 1440 --h 900 --sel "#glance" --wait 1200
node tools/shot.cjs "http://127.0.0.1:4173/?skipintro&q=1&dpr=2&t=6" /abs/out.png --w 390 --h 844 --mobile --dpr 2 --chapter wedding --p 0.5 --wait 1500
#   --chapter <id> --p <0..1>  jump into a world stop       --sel "<css>" [--offset px]  bring an element to the top
#   --y <px> | --scroll <0..1>  raw scroll                   --full  full-page capture (page sections only)
#   --reduce  prefers-reduced-motion                        --nojs  scripting off          add &nowebgl to the URL for the no-WebGL fallback
```

Open each PNG with the Read tool and judge it like a hard-to-please art director. Software WebGL is slow here: wait 1200 ms or more; several builders share 4 CPU cores.

Done means: gorgeous and unmistakably modern at every size; nothing clipped, overlapping, orphaned, cramped or misaligned; no horizontal scroll; easy to read; no console errors; correct with `--reduce`, `--nojs` and `&nowebgl`; keyboard accessible with visible focus.

Do **not** run git, start servers, install packages, edit files you do not own, or touch `/home/user/maison-furniture-rewards` (an unrelated project; its CLAUDE.md does not apply here).
