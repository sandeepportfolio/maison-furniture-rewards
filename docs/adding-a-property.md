# Adding a property

The procedure used for Regent Texan, Regent Edition and Regent Fairyland. A slug
has to be registered in **23 places across 6 files**. Miss one and the property
half-exists — which is exactly how it fails: no error, just a gap on one page.

Work from a script with assertions rather than by hand. Every edit below was
applied by a Python script that asserted each anchor matched exactly once.

## 1. Gather the facts from Guesty

```
mcp__guesty__propertiesList      { "query": { "q": "<name>" } }
mcp__guesty__propertiesHouseRulesGet   { "path": { "unitTypeId": "<id>" } }
mcp__guesty__propertiesAmenitiesGet    { "path": { "propertyId": "<id>" } }
```

Take: `_id`, `nickname` (our brand name) vs `title` (the channel's), full
`address` + `lat`/`lng`, `prices.basePrice` / `cleaningFee`, `terms.minNights`,
`accommodates`, `bedrooms`, `bathrooms`, `propertyType`, `defaultCheckInTime` /
`defaultCheckOutTime`, `listingRooms` (bed layout), the Airbnb `externalUrl` and
its numeric id (that is the `hostingId`), and the `amenities` array.

**Never copy `doorCode`, `lockCode`, `wifiPassword` or the house manual's access
instructions onto the website.** They are in the listing payload; they are not
public content.

## 2. Photos

Pull them from the Airbnb listing so you get room grouping, then verify.

```bash
curl -s -L -A "<a desktop browser UA>" -o abnb.html "https://www.airbnb.com/rooms/<id>"
```

Parse `<script id="data-deferred-state-0">`, then walk the JSON for objects with
`__typename == "ImageEntity"` whose `uri` contains `Hosting-<hostingId>`. Each
carries `tags` (`MediaTag` names like `Living_room`, `Half_bathroom`,
`Unassigned`) and sometimes a caption.

Two things learned the hard way:

- The `PHOTO_TOUR_SCROLLABLE_MODAL` section is **lazy-loaded and arrives empty**.
  Don't rely on it — walk the whole payload for `ImageEntity` instead.
- **The tags are noisy.** They are multi-valued and include `Other`,
  `Unassigned` and contradictions (`Living_room/Bedroom`). Build a contact sheet
  and label the photos **by eye**. For Fairyland the tags would have mislabelled
  a hallway as `Exterior`.

Build a contact sheet (download at `?im_w=480`, tile with PIL, caption each with
its index and tags), look at it, assign a label per photo, then order the array
by room group. Keep the listing's own hero first if it is the signature shot.

Store **bare filenames** (`<uuid>.png`) and set `hostingId`; `photoUrl()` in
`server.js` adds the muscache prefix. Full `https://` URLs are also accepted
(Guesty/Cloudinary), and a leading `/` means a locally hosted file under
`public/images/`.

**Verify every URL decodes before shipping** — not just HTTP 200:

```bash
node scripts/validate-photos.js      # or decode each in the browser
```

In the browser: `Promise.all(PROP.photos.map(f => new Image(...)))` and assert
every `onload` fired. 43/43 for Fairyland.

## 3. Amenities

`fullAmenities` is a categorised snapshot of Guesty's flat `amenities` array.
Partition it with a script that **asserts nothing is dropped, invented or
duplicated**:

```python
missing  = [a for a in GUESTY if a not in flat]
invented = [a for a in flat if a not in GUESTY]
dupes    = [a for a in set(flat) if flat.count(a) > 1]
assert not missing and not invented and not dupes
assert len(flat) == len(GUESTY)
```

Categories in use: `Bathroom`, `Bedroom & Laundry`, `Heating & Cooling`,
`Entertainment`, `Kitchen & Dining`, `Work & Tech`, `Outdoor`,
`Parking & Facilities`, `Family`, `Safety`, `Cleaning`, `Home Highlights`,
`Nearby & Activities`.

Note these strings recur across properties, so **scope any later edit to the
property's own entry** — a global find/replace will silently alter another home.

## 4. The `beds` trap

In `PROPERTY_DATA` and the homepage `PROPERTIES` array, **`beds` is the BEDROOM
count, not a bed count.** `public/glance.html` prints it as
`PROP.beds + ' BEDROOM'` and derives the real bed total separately via
`countTotalBeds()`, which parses the `bedrooms` map:

- anything containing `bunk` counts **× 2** (a queen bunk = 2 mattresses)
- otherwise the leading number
- a `couch` / `sofa` / `mattress` with no number counts 1

Fairyland: `beds: 3` (bedrooms) and the ticker correctly reads
`3 BEDROOMS ✦ 7 BEDS ✦ 2 BATHS ✦ 12 GUESTS`. Setting it to Guesty's `beds: 4`
printed "4 BEDROOMS" — wrong, and only caught by looking at the page.

`bedConfig` is separate again and drives the homepage card pills.

## 5. House vs suite

`category: 'villa'` + `isVilla: true` for a whole house; `category: 'suite'`
otherwise. `isVilla` changes the parking line in `buildRules()`:

- villa → `VILLA_PARKING[slug]`, defaulting to `ON-SITE PARKING`
- suite → `FREE COVERED PARKING`, with `PARKING_DETAIL[slug]` as the alt

Both of these are per-property on purpose: the strings are facts about one home,
not about villas in general.

Also optional: `AIR_MATTRESS_PILL` in `server.js` is a hardcoded slug list —
only add the slug if the property actually has one.

## 6. The 23 registration points

| File | Count | What |
|---|---|---|
| `guesty.js` | 1 | `LISTINGS` — id, name, basePrice, cleaningFee, minNights, accommodates, bedrooms, bathrooms, city, state |
| `server.js` | 4 | `PROPERTY_DATA` entry (the big one), `GUESTY_MAP`, plus any slug lists it belongs in |
| `public/index.html` | 4 | `<option>` in the property select, `GUESTY_IDS`, the `PROPERTIES` entry (same shape as `PROPERTY_DATA`) |
| `public/glance.html` | 8 | `HERO_CAPTIONS`, `GLANCE_TAGS`, `taglines`, `bedrooms`, `FEATURED_AMENITIES`, `PETS_ALLOWED`, `VILLA_PARKING` (villas) or `PARKING_DETAIL` (suites), `NEIGHBOURHOODS`; `CHECKIN_TIME` only if not 3:00 PM |
| `public/availability.html` | 2 | `AMENITIES_MAP`, `PROP_NAMES` |
| `public/admin.html` | 4 | three `<select>` option lists + the slug→name map |

Encoding trap: `availability.html` stores middots as the literal escape `\xb7`,
while `glance.html` uses a real `·`. Match the file you are editing.

**Automatic, no edit needed:** `sitemap.xml` (from `Object.keys(PROPERTY_DATA)`),
the map pin and cluster and the city filter (from the `PROPERTIES` entry's
`lat`/`lng`/`city` via `propertyMetro()`, `AUSTIN_METRO` and `HOUSTON_METRO`), the availability
API, and `/api/guesty/listings` (which returns only slugs declared in
`LISTINGS` — a Guesty listing with no local slug is invisible to it).

## 7. Pets and parking

See [policies.md](policies.md). Set `PETS_ALLOWED[slug]` from **Guesty's**
`petsAllowed`, and if it disagrees with what the owner says, say so rather than
silently picking one — advertising pets the booking flow refuses is a real
failure that has happened here (Regent Crown).

## Booking website

A listing is not on Guesty's booking website just because it exists in Guesty.
Check that `https://regent.guestybookings.com/en/properties/<listing id>` answers
200. If it is 404, someone has to add the listing to the booking website in
Guesty (the MCP is read-only). Until then, list the slug in
`awaitingBookingSite` in `server.js`: Book buttons go to the home's Airbnb page
and switch to direct booking by themselves once the page exists. Regent Oakmont
launched this way; once it is direct, remove its slug there and its `bookUrl`
line in `public/index.html`.

## 8. Verify before deploying

Boot the preview server and check, in a browser:

- `/glance/<slug>` — photo count and "Show all N photos", every photo decodes,
  the stat ticker, bed layout, check-in/out, pets and parking lines, the full
  amenity list, neighbourhood tags
- `/property/<slug>` — 200, grid + lightbox reaches the last photo
- `/` — the card exists, counter reads `1 / N`, `propertyMetro()` puts it in the
  right city cluster, 0 broken images
- `/availability` — it appears, and `/api/availability/check` returns it
- `/sitemap.xml` — contains the slug
- **375px and desktop**, and **zero console errors** on each

Then commit and `./scripts/deploy.sh` once, and re-run the same checks live.

## Worked examples

Regent Texan (`7c4f7b2`-era pattern), Regent Edition, Regent Fairyland
(`7c4f7b2`) — Fairyland is the most complete: 43 photos, 78 amenities, a house
with a non-obvious bed layout.
