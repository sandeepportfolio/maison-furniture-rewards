export const meta = {
  name: 'wedding-admin-realign',
  description: 'Bring the admin portal\'s structured editor (names, parents, venue, the seven events) in line with the rewritten wedding programme, then test every field round-trip in a browser and fix',
  phases: [
    { title: 'Realign', detail: 'model, areas, labels and tests follow the new markup; every printed fact gets a structured field' },
    { title: 'Verify', detail: 'adversarial round-trip of every structured field in a real browser, plus a design look' },
    { title: 'Fix', detail: 'repair what the verifier found' },
  ],
}

const ROOT = '/home/user/srinivas-weds-thapaswini'
const SP = '/tmp/claude-0/s/903989358250/scratchpad'

const COMMON = `
You are working on the ADMIN PORTAL of a wedding website (static site, plain ES modules, no framework) at ${ROOT}.
The portal (admin/, js/content/) lets the family edit every text of the site: a generic "every text on the page" editor keyed by text, and STRUCTURED areas ("The details": the couple, dates and city, one area per event stop, rituals, questions, settings) driven by admin/js/lib/model.js, which maps each fact to every place on the page that shows it.

WHAT CHANGED: one hour ago the whole site was rewritten from the PRINTED INVITATION. The facts are in ${ROOT}/docs/CONTENT.md (read it in full first: it is the single source of truth). The page markup of the event stops, the invitation, the programme page (glance), travel, questions and the menu changed with it. The admin's structured model still describes the OLD page (four events, one per day, "venue and timings will arrive"), so most of its selectors are missing or would write the wrong thing: node admin/js/lib/model.browser.mjs reported 5 passed, 17 failed. The proof-reader's notes on the admin, verbatim:
- MISSING selectors: #glance .gday--reception .gday__name, .gday__line, .gday__dow, .gday__month b, .gday__month .nums, .gday__date time, .gday__date time .sr-only, .gday__num and .fabric span; #glance .gsave__tiles i:nth-child(4); #nav .nav__strip b. DRIFTED (found, but the admin would write something else): #sangeet, #haldi, #wedding and #reception places.
- admin/js/ui/areas.js:40, 44, 93, 118 and js/content/edit.js:10: labels still say "Sangeet", "Haldi", "The four days", and "Leave the times empty until they are fixed. Until then the page says they will arrive with the invitation."
- From the invitation section's author: editing the city writes "in <city>." into #invitation .inv-say__keep, which now holds only "Vijayawada."; editing the countdown writes "Counted to <time> on 15 February, India time." (for a time after midnight it must speak of the night of 14 February; the default note is now "Counted in India time."); the new schedule rows (.day__plan, .day__hour) and the venue card (.inv-venue) are not tied to any admin field.

READ: docs/CONTENT.md, docs/ADMIN.md (architecture and rules of the portal), admin/js/lib/model.js with its tests, admin/js/ui/areas.js, js/content/boot.js, edit.js, attach.js, keys.js, and the current section partials in src/sections/ with their scripts in js/ui/ (especially how calendar links and the calendar file are produced: js/ui/glance.js, js/ui/events.js).

THE OWNER'S REQUIREMENT, verbatim: "Create an admin site as well, where users can update the site. ... Every single part of the website should be edited, including all details and events. Ensure a gorgeous admin portal experience".

RULES
- The dev server http://127.0.0.1:4173/ serves the project (the admin at /admin/ and at /#admin; flags ?nowebgl ?skipintro ?reduce). The sign-in is user "admin"; the password is in the environment for tests as ST_ADMIN_PASS=<the password>. NEVER write the password into any file.
- A separate person is, right now, fixing failure handling and polish in a COPY of the admin at ${SP}/admin-tree/admin (auth, github, store, vault, dialog, fields, ops, preview, publish, texts, toast, summary.js, admin.css, index.html, and some of areas.js and model.js). Their work will be merged with yours afterwards. To keep that merge possible: do not reformat, reorder or rename code you do not need to change; keep your changes to the model and the areas well contained; avoid touching the other admin files unless a finding requires it; and list every file you changed with a one-line why.
- Keep admin/js/lib/sitepage.js and its four uses (it makes links and the preview work on hosts that serve exact file paths only).
- Others may still be finishing small fixes in section files (src/sections/wedding.html, glance.html, travel.html, css/sections/events.css, js/ui/invitation.js, js/world/islands/haldi.js, js/world/world.js) and in js/main.js, tools/build.mjs, src/index.html. Do not edit those last three. You MAY add data attributes or classes to section partials when a robust mapping needs a hook, but never change what a visitor reads, and re-read a file immediately before editing it.
- No git commands that change state. No publishing. Do not start servers on ports 4173-4210 (use the dev server on 4173).
- Look at what you build (Read the screenshots). Save them under ${SP}/admin-realign/<stage>/.
`

const REPORT = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'What the structured editor now offers and how each fact reaches the page' },
    files_changed: { type: 'array', items: { type: 'object', properties: { file: { type: 'string' }, why: { type: 'string' } }, required: ['file', 'why'] } },
    tests: { type: 'array', items: { type: 'string' }, description: 'Each test command and its result' },
    not_done: { type: 'array', items: { type: 'string' } },
  },
  required: ['summary', 'files_changed', 'tests', 'not_done'],
}

phase('Realign')
const realign = await agent(`${COMMON}
YOUR FILES: admin/js/lib/model.js, model.test.mjs, model.browser.mjs (and other admin/js/lib files only if the model needs it), admin/js/ui/areas.js (and other admin/js/ui files only if needed), admin/admin.css (additions only, at the end, clearly marked), js/content/edit.js (labels), tools/admin-test.cjs, docs/ADMIN.md; hooks in section partials as described in the rules; js/ui/glance.js and js/ui/events.js ONLY if the calendar file or links cannot otherwise follow an edited fact.

YOUR JOB: make the structured editor true to the new site, and complete.
1. Nothing stale: every selector in the model resolves on the current page, and no field can write old or wrong wording. Remove the "will arrive with the invitation" behaviour and help text.
2. Every printed fact has ONE structured field, and editing it changes EVERY place that shows it, and nothing else:
   - The couple: display first names and family names (as today), the printed formal forms in English and Telugu (Chi. Sai Srinivas / చి. సాయి శ్రీనివాస్, Chi.La.Sow. Thapaswini / చి.ల.సౌ. తపస్విని), and both sets of parents in English and Telugu.
   - The venue, once: name, address line, the Telugu line, the map link. It appears on every event stop, the invitation venue card, the programme page, the travel ticket, the questions, the share text, and inside every calendar link's location and the downloadable calendar file.
   - The seven events (docs/CONTENT.md programme table), each with name, day/date, time and the printed note ("Dinner follows"...), grouped under the four stops as the site groups them: Friday (Meet & Greet), Saturday (Haldi, Mehendi, Sangeeth), Sunday (Kalyanothsavam, Sumuhurtham), Sunday evening (Reception & Dinner). Each appears in several places (its stop's schedule, the invitation day tiles, the programme page, question 1, the menu, the rail, the calendar links and file). The Sumuhurtham's time also drives the countdown target and its note, and must keep the "night of Sunday / early hours of Monday" wording right when the time is after midnight.
   - Per stop: title, mood line, what to wear. The date range line ("12 to 14 February 2027"), "three days", the city.
   - 3D lettering that shows dates (world.labels: FRI 12 FEB, SAT 13 FEB, SUN 14 FEB, SUN 6 PM, and the big numerals 12, 13, 14, 14) follows the dates as far as the existing world.labels mechanism allows; say exactly what it covers.
   If a place cannot be driven by a field (free prose that merely mentions a fact), list it in the field's help as "also mentioned in: …" with a jump to that text in the generic editor, rather than silently leaving it.
3. Labels and help text in the portal use the new names ("Meet & Greet", "Haldi, Mehendi & Sangeeth", "The wedding", "Reception & Dinner", "The three days").
4. The event areas must still feel designed: a stop with three events shows three compact rows (time, name, note), not three copies of a long form. Use the existing field components and the portal's look.
5. Tests: update admin/js/lib/model.test.mjs and model.browser.mjs so they describe the new page; update tools/admin-test.cjs where it names old content. Then ALL of these must pass:
   ST_ADMIN_PASS=<the password> node --test admin/js/lib/*.test.mjs ; node js/content/keys.test.mjs ; ST_ADMIN_PASS=<the password> node admin/js/lib/model.browser.mjs http://127.0.0.1:4173/ ; ST_ADMIN_PASS=<the password> node tools/admin-test.cjs http://127.0.0.1:4173/ ; node tools/smoke.cjs
6. Screenshots of every structured area at 1440x900 and at 390x844, signed in, with the preview loaded. Look at them.
7. Update docs/ADMIN.md where it describes the structured model.
Return the report.`, { label: 'realign', phase: 'Realign', schema: REPORT, model: 'opus' })

phase('Verify')
const FINDINGS = {
  type: 'object',
  properties: {
    verdict: { type: 'string' },
    findings: { type: 'array', items: { type: 'object', properties: {
      severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
      field: { type: 'string', description: 'Area and field, or screen' },
      what: { type: 'string', description: 'What happened, with the exact steps and what the page showed' },
      fix: { type: 'string' },
    }, required: ['severity', 'field', 'what', 'fix'] } },
    coverage: { type: 'array', items: { type: 'string' }, description: 'Every field tried and its result in one line' },
  },
  required: ['verdict', 'findings', 'coverage'],
}
const verify = await agent(`${COMMON}
YOU CHANGE NO PROJECT FILES. Someone has just realigned the structured editor to the new programme. Their report: ${JSON.stringify(realign)}
Your job is to try to break it, as the bride's cousin would by actually using it the night before the invitations go out. Write your own Playwright scripts under ${SP}/admin-realign/verify/ (the page exposes the editing API in the preview frame; tools/admin-test.cjs shows how to sign in and reach it).
1. For EVERY structured field (list them all from the model; none skipped): set a unique sentinel value, then (a) read the whole preview page text + attributes (hrefs, datetime, data-target) before and after and diff them; (b) compare the changed places with the places that fact appears on the page according to docs/CONTENT.md and a text search of the unedited page: report places that should have changed and did not, and places that changed and should not; (c) undo and confirm the page returns to the original, byte for byte in the text dump.
2. Facts that feed machines: change an event's date and time and decode the affected Google Calendar links and the downloaded calendar file; change the Sumuhurtham time to before and after midnight and check the countdown target, its note and the "night of Sunday / early hours of Monday" wording; change the venue and check every calendar location and the map link.
3. Publish path with the pretend GitHub that tools/admin-test.cjs uses (never the real one): publish a draft that changes one event time, the venue and a parent's name, then load the public page fresh (no draft, no sign-in) and confirm the published words are what a guest sees, with JavaScript on and with ?nowebgl, and that the calendar links follow.
4. Stale wording anywhere in the portal: search every screen's text for Sangeet without the h, "four days", "15 Feb", "will arrive", "Mon".
5. Design, at 1440x900 and 390x844: screenshot every structured area and the event areas with all rows filled; judge them as an art director would against the rest of the portal (hierarchy, alignment, cramped rows, truncation, orphaned labels, keyboard focus order, the phone tab bar with the keyboard up). The owner asked for "a gorgeous admin portal experience".
6. Run the whole test list from the realign report yourself and report the real results.
Report every problem with exact steps and the fix you would make.`, { label: 'verify:roundtrip', phase: 'Verify', schema: FINDINGS, model: 'opus' })
const n = (verify && verify.findings && verify.findings.length) || 0
log(`verify: ${n} findings`)

phase('Fix')
let fixed = null
if (n) {
  fixed = await agent(`${COMMON}
YOUR FILES: the same as the realign stage (admin/js/lib/model*.{js,mjs}, admin/js/ui/areas.js and other admin files only where a finding requires it, admin/admin.css additions, js/content/edit.js labels, tools/admin-test.cjs, docs/ADMIN.md, hooks in section partials, js/ui/glance.js and js/ui/events.js only for calendar data).
The realign report: ${JSON.stringify(realign)}
A tester then tried to break it. Fix every blocker and major, and every minor that is quick. Reproduce each before changing anything; if one is not real, say why. FINDINGS: ${JSON.stringify(verify)}
Then run the full test list again (all must pass), re-run the tester's scripts under ${SP}/admin-realign/verify/ for the findings you fixed, and look at fresh screenshots of every area you touched at 1440x900 and 390x844.
Return the report, with one line per finding in "tests" (fixed / not real / deferred and why).`, { label: 'fix', phase: 'Fix', schema: REPORT, model: 'opus' })
}
return { realign, verify, fixed }
