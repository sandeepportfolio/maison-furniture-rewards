// The photo tour on each home's card (homepage and /availability).
//
// Every entry is [index into PROPERTY_DATA[slug].photos, what the photo shows].
// The words were checked against the pictures by eye, so they can differ from
// photoLabels: a few of those labels name the wrong room.
//
// A home with no entry here still works. tourFor() picks photos from its
// gallery and uses photoLabels, so this file is optional when adding a home.
const TOURS = {
  'regent-villa': [[0, 'Living room'], [65, 'Private hot tub'], [67, 'Game room'], [2, 'Piano'], [25, 'Mini golf'], [4, 'Bar seating'], [18, 'Main bedroom']],
  'regent-skyline': [[0, 'Living room'], [7, 'Downtown view'], [44, 'Pool'], [47, 'Cinema room'], [53, 'Skee ball lounge'], [9, 'Kitchen'], [26, 'Bedroom']],
  'cozy-designer': [[0, 'Living room'], [27, 'Pool'], [2, 'Kitchen'], [28, 'Gym'], [26, 'Bedroom'], [21, 'Bathroom']],
  'designer-game': [[0, 'Living room'], [30, 'Pool'], [6, 'Putting green'], [1, 'Bedroom'], [10, 'Kitchen'], [8, 'Residents lounge']],
  'lake-view': [[24, 'Pool on the lake'], [0, 'Living room'], [1, 'Sunset from the kitchen'], [7, 'Kitchen'], [12, 'Bedroom']],
  'executive': [[0, 'Star ceiling'], [29, 'Pool'], [30, 'Sky lounge'], [10, 'Kitchen'], [5, 'Fireplace'], [26, 'Patio']],
  'stunning-lake': [[0, 'Balcony over the lake'], [23, 'Pool'], [22, 'Lake view'], [12, 'Bedroom'], [5, 'Kitchen']],
  'regent-crown': [[0, 'Hot tub and garden'], [2, 'Living room'], [24, 'Kitchen and dining'], [16, 'Game table'], [8, 'Bedroom'], [1, 'House guitar']],
  'regent-sol': [[15, 'Kitchen'], [48, 'Skyline from the balcony'], [0, 'Living room'], [23, 'Bedroom'], [53, 'Reading corner']],
  'regent-soco': [[0, 'Living room'], [42, 'Game room'], [38, 'Private backyard'], [9, 'Kitchen'], [16, 'Bedroom'], [41, 'Outside']],
  'regent-texan': [[26, 'Pool'], [0, 'Living room'], [11, 'Texas bedroom'], [28, 'Arcade basketball'], [7, 'Kitchen'], [32, 'Patio']],
  'regent-highland': [[0, 'Pool and hot tub'], [21, 'Pool table'], [7, 'Living room'], [13, 'Kitchen and dining'], [27, 'Main bedroom']],
  'regent-edition': [[1, 'Living room'], [25, 'Arcade basketball'], [12, 'Bedroom'], [8, 'Kitchen']],
  'regent-fairyland': [[0, 'Garden gazebo'], [4, 'Living room'], [8, 'Kitchen at night'], [16, 'Bunk room'], [40, 'Garden path']],
  'regent-oakmont': [[0, 'Living room'], [2, 'Kitchen'], [6, 'Main bedroom'], [21, 'Patio'], [23, 'Outside']],
  'regent-metropolitan': [[0, 'Outside'], [1, 'Living room'], [7, 'Kitchen'], [16, 'Dining'], [18, 'Bedroom']],
  'regent-bloom': [[1, 'Living room'], [36, 'Jungle bedroom'], [6, 'Pool table'], [15, 'Hot tub and grill'], [25, 'Kitchen'], [72, 'Balcony']],
};

const MAX_AUTO = 6;

// Six different rooms when the gallery is captioned, six evenly spaced photos
// when it is not.
function autoTour(prop) {
  const photos = prop.photos || [];
  const labels = prop.photoLabels || [];
  const picked = [];
  const seen = new Set();
  if (labels.some(Boolean)) {
    for (let i = 0; i < photos.length && picked.length < MAX_AUTO; i++) {
      const label = String(labels[i] || '').replace(/\s*[—–|].*$/, '').replace(/\s+\d+$/, '').trim();
      const key = label.toLowerCase();
      if (!label || seen.has(key)) continue;
      seen.add(key);
      picked.push([i, label]);
    }
  }
  if (picked.length < 3) {
    picked.length = 0;
    const n = Math.min(MAX_AUTO, photos.length);
    for (let i = 0; i < n; i++) picked.push([Math.floor(i * photos.length / n), '']);
  }
  return picked;
}

// `photos` is the hand written array, never a live gallery: a live gallery can
// be reordered in Guesty at any time, which would put the wrong words on the
// wrong picture (and its originals cannot be resized, so cards would be slow).
function tourFor(slug, prop) {
  const list = (TOURS[slug] || []).filter(([i]) => prop.photos && prop.photos[i]);
  return list.length >= 3 ? list : autoTour(prop);
}

module.exports = { tourFor, TOURS };
