# Standing decisions

Choices the owner has made that are not derivable from the code. Treat these as
current unless the owner says otherwise; when one conflicts with what Guesty
says, raise it rather than quietly picking a side.

## Pets

Pets are welcome at every property **except Regent Edition**, which is
deliberately `false`.

`PETS_ALLOWED` in `public/glance.html` is the switch. `true` renders
**“Pets · WELCOME · ADDITIONAL FEE”** and adds `PET-FRIENDLY` to the stat
ticker; `false` renders **“NOT PERMITTED”**.

The fee is real and already wired: an account-level **“Pet fee”, $100, type
`PET`, multiplier `PER_PET_PER_STAY`**, automated and enabled on the Guesty
Booking Engine, Airbnb and the other channels. Turning pets on for a listing
starts charging it with no extra setup.

**The site and Guesty must agree.** Showing “pets welcome” while Guesty has
`petsAllowed: false` means a guest can book with a pet and then be refused.
That happened with **Regent Crown**, whose free-text house rules still read
“🐾 No pets, please.” while the structured flag said pets were allowed. Both the
flag *and* the “Pets allowed” amenity *and* the free text have to line up —
channels read them separately.

### Known open mismatches

- **Regent Fairyland** — the owner has confirmed pets are allowed and that there
  is **no garage** (street parking only, as the house manual always said). The
  website is updated (`aa8b1be`). **Guesty is not**, and the MCP cannot change
  it. Outstanding, by hand, on listing `6b135df42f9c560014d13b7e`:
  - House Rules: `petsAllowed` **On**, charge type “Pet stay charge”, max pets 1
  - Amenities: **add** “Pets allowed”
  - Amenities: **remove** “Garage”
  - Amenities: **remove** “Free parking on premises” (“Free parking on street”
    is already set, so nothing to add)

  Until that is done the site leads the source of truth, which is the reverse of
  the Crown problem but still a mismatch.

## Guest counts

**Regent Highland sleeps 16 on the website and 12 in Guesty, on purpose** (owner,
31 December 2026). `SITE_GUEST_COUNT` in `guesty.js` holds it, so live Guesty data
never puts 12 back on a page. Do not change Guesty to match.

## Check in and check out times

They are read from each Guesty listing (`defaultCheckInTime`,
`defaultCheckOutTime`) and written nowhere else. When Guesty has no time, or
cannot be reached, the page shows no time rather than a guess. The terms point to
the property's page and the confirmation instead of naming one check in time.

## Parking

Per-property, never generic. `VILLA_PARKING` (houses) and `PARKING_DETAIL`
(suites) in `public/glance.html`:

| | |
|---|---|
| Regent Crown | TWO-CAR GARAGE + DRIVE |
| Regent Sol, Regent SoCo | PRIVATE GARAGE ON SITE |
| Regent Highland, Regent Texan, Regent Edition | FREE PARKING GARAGE |
| Regent Fairyland | FREE STREET PARKING |
| Regent Skyline | COMPLIMENTARY 24/7 VALET |

Where the house manual and the Guesty amenity list disagree, **the house manual
wins** — it is what the guest is actually told on arrival.

## Pricing — Regent Inbox (`/regent-inbox#pricing`)

Names and prices are fixed: **Base $45** per property per month, **Premium
+$10**, and at **eleven properties or more both drop by $5** — on every
property, not only those past the threshold. So Base becomes $40 and Base +
Premium $50.

### Premium list — current copy

The voice agent and voice-to-reply are **two different features**; keep both.

- The CEO’s direct line for immediate support
- Voice agent that answers and acts — no screen needed
- Voice-to-reply for answering guests out loud
- Cleaner scheduling across every property
- Cleaner links with payment processing
- Cleaning photos and air-cover claims together
- Notes: documents, checklists and version history
- Tone and style settings for every reply

“Chat interface that performs any action or setting” was **removed** and
replaced by the voice agent line. Do not reintroduce it.

## Design language — which page you are on

`public/regent-ai.html` (served at **`/regent-inbox`**) is **dark**:
`--bg:#0D110E`, gold `--accent:#C99845`, Manrope + JetBrains Mono, with a `.rv`
reveal convention and `--ease-out` / `--spring` curves.

`public/regent-ai-playground.html` (served at **`/regent-ai`**) is the **light,
typographic, scroll-driven** explainer.

They are different pages with different languages. A request to “match the new
light design” applies to the playground; building light cards inside the dark
page reads as a break mid-page.

## Motion

Respect `prefers-reduced-motion` everywhere — but prefer degrading to a static
equivalent over removing the cue entirely (e.g. the Search button's pulse
becomes a steady ring, not nothing). Animate transform and opacity only.
`public/admin.html` has a global reduced-motion rule that flattens every
transition duration, so page-level animations there are already covered.

## Hosts

Per-property host/co-host overrides live in `server.js` (`SANDEEP_HOST_SLUGS`
and `HOST_AVATARS`). Watch the two lake names: **`stunning-lake` is Regent
Lakefront** and **`lake-view` is Regent Waterfront**. They have been mixed up
before.
