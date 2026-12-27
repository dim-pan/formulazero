// Per-circuit settings for the track pipeline. Pick one with TRACK=<id> (default brianza-park).
import { join } from 'node:path';

// Pearl Marina sections rebuilt in 2021 (lap m): the merge after the old chicane, hairpin, junction before the bridge, south-east sweep.
const PEARL_REBUILT = [[680, 860], [1290, 1500], [2720, 2860], [3530, 3960]];

const TRACKS = {
  'brianza-park': {
    name: 'Brianza Park',
    relation: 284565, // OSM circuit relation (GP layout)
    bbox: { w: 9.266, s: 45.600, e: 9.300, n: 45.640 },
    utm: { zone: 32, south: false },
    geoidUndulation: 47, // m, EGM2008 near Milan (estimate)
    terrain: 'lombardy-dtm5',
    imagery: 'skysat',
    imageryCell: 0.8, // m per ground texture pixel
    widthClamp: [9, 12.5], // m, the venue publishes 10-12 m
    // The two chicanes: room on the insides, and straight on to the escape road (estimates).
    wallOpen: [['R', 590, 665, 25], ['L', 606, 700, 38], ['L', 700, 726, 34], ['L', 1805, 1870, 25], ['R', 1832, 1935, 40]],
    // Round the escape roads, in front of the stands beside them (estimates, from the image).
    wallLine: [
      ['L', 614, 770, [[620, 33], [624, 37], [628, 46], [738, 38], [757, 30]]],
      ['R', 1842, 2000, [[1849, 44], [1853, 54.3], [1929, 57.4], [1939, 54.1], [1951, 43.7], [1963, 33.2], [1981, 27.7]]],
    ],
    grid: { slots: 22, first: 3, spacing: 7.95, firstSide: -1, offset: 3, width: 3.6 },
    attribution: [
      'Centreline, run-off areas, barriers and woodland: (c) OpenStreetMap contributors, ODbL 1.0',
      'Elevation: Regione Lombardia, DTM 5x5 ed. 2015, CC BY 4.0',
      'Ground imagery, track widths, kerbs and run-off surfaces: SkySat image (c) Planet Labs, Inc., CC BY-SA 4.0; derived imagery (ground.jpg) is CC BY-SA 4.0',
    ],
    imageryLicence: 'CC BY-SA 4.0',
    // OSM way ids; stand rows, first-row height base (m), roof, steel, depthCap (m) from photos (estimates).
    buildings: {
      standStyle: {
        193647796: { roof: 'truss', base: 5, rows: 26, steel: false }, // main stand opposite the pits (2024 design)
        193647795: { roof: 'flat', base: 2.5, rows: 18, steel: false }, // side stand left of the main stand
        34404645: { roof: 'flat', base: 2.5, rows: 18, steel: false, depthCap: 22 }, // side stand behind the pits' end
        179794158: { roof: 'flat', base: 1.5, rows: 16, steel: false }, // outer stand at the last corner
        231026019: { rows: 24, base: 1.2 }, // big stand outside the first chicane
        231026020: { rows: 20, base: 1.2 }, // stand inside the last corner exit
      },
      pit: '34404652', podium: '219396377', hospitality: '194458105',
    },
  },
  'dois-lagos': {
    name: 'Dois Lagos',
    relation: 6781071,
    bbox: { w: -46.7105, s: -23.7140, e: -46.6880, n: -23.6930 },
    utm: { zone: 23, south: true }, // SIRGAS 2000 / UTM 23S (EPSG:31983), as served by GeoSampa
    geoidUndulation: -6, // m, EGM2008 near Sao Paulo (estimate)
    terrain: 'geosampa-contours',
    imagery: 'geosampa-orto-2020',
    photoCell: 0.4, // m per pixel of the downloaded orthophoto, used for measuring
    imageryCell: 0.5, // m per ground texture pixel: keeps ground.jpg under 4096 px
    asphalt: { lo: 85, hi: 172, sat: 34 }, // lighter, slightly warm asphalt in the 2020 photos
    look: { kerb: ['#c81e1e', '#ecece4', '#1f8a3c', '#ecece4'], paint: '#3cb4a6' }, // default kerbs; teal-painted run-off (photo #60b6ae, saturated like Pearl Marina's)
    widthClamp: [10, 16], // m, wider than the European circuit (estimate from the aerial photo)
    grid: { slots: 22, first: 2, spacing: 8, firstSide: -1, offset: 3, width: 3.6 }, // pole left, 2 m back, 8 m apart (10 cm orthophoto); offset estimated; 22 boxes for a full 2026 field
    attribution: [
      'Centreline, run-off areas, barriers, buildings and woodland: (c) OpenStreetMap contributors, ODbL 1.0',
      'Elevation: Prefeitura de Sao Paulo, GeoSampa 1:1000 contour lines (MDC)',
      'Ground imagery, track widths, kerbs and run-off surfaces: Prefeitura de Sao Paulo, GeoSampa orthophotos 2020',
    ],
    imageryLicence: 'GeoSampa open data (Prefeitura de Sao Paulo)',
    buildings: { pit: '33779114' }, // the 279 m pit building along the start straight (OSM tags it a pavilion)
  },
  'pearl-marina': {
    name: 'Pearl Marina',
    relation: 11378665, // the pit lane way is a member too and is excluded below
    excludeWays: [176695254], // pit lane
    startNode: 1993597495, // on the start straight (the relation has no start member)
    startShift: 140, // m on to the painted start line, just before the gantry (SkySat image)
    bbox: { w: 54.5950, s: 24.4570, e: 54.6160, n: 24.4850 },
    utm: { zone: 40, south: false },
    geoidUndulation: -33, // m, EGM2008 near Abu Dhabi (estimate); Copernicus heights are already EGM2008
    terrain: 'copernicus-glo30',
    camberIntoCorner: true, // GLO-30's 30 m cells cannot show the crossfall of a 13 m road
    wallOpen: [['L', 2505, 2585, 20], ['R', 2580, 2650, 25]], // insides of the chicane after the first long straight (estimate)
    elevSmooth: 90, // m; GLO-30 has metre-level noise (estimate), so the lap profile is smoothed harder than the 5 m DTM
    imagery: 'skysat',
    skysatUrl: 'https://upload.wikimedia.org/wikipedia/commons/c/ce/Yas_Marina_Circuit%2C_October_12%2C_2018_SkySat.jpg',
    skysatDate: '12 Oct 2018',
    look: { kerb: ['#c81e1e', '#ecece4'], paint: '#5c9fd8' }, // red and white kerbs, blue-painted run-off (image)
    imageryCell: 0.8,
    widthClamp: [12, 16], // m (estimate from the aerial photo)
    imageStale: PEARL_REBUILT, // the 2018 image predates the rebuild: no widths, kerbs or centre shift measured there
    grid: { slots: 22, first: 3, spacing: 8, firstSide: -1, offset: 3, width: 3.6 },
    attribution: [
      'Centreline, run-off areas, barriers and buildings: (c) OpenStreetMap contributors, ODbL 1.0',
      'Elevation: Copernicus DEM GLO-30, produced using Copernicus WorldDEM-30 (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved',
      'Ground imagery, track widths, kerbs and run-off surfaces: SkySat image (c) Planet Labs, Inc., CC BY-SA 4.0; derived imagery (ground.jpg) is CC BY-SA 4.0',
    ],
    imageryLicence: 'CC BY-SA 4.0',
    buildings: { pit: '133907082' }, // the pit building along the start straight
  },
  goldstone: {
    name: 'Goldstone',
    relation: 51160, // lists most ways twice; centreline.mjs dedupes
    startNode: 13036050130, // tagged raceway=start/finish (the relation has no start member)
    bbox: { w: -1.036, s: 52.055, e: -0.997, n: 52.087 },
    utm: { zone: 30, south: false },
    geoidUndulation: 47, // m, EGM2008 in the English Midlands (estimate); EA heights are above Ordnance Datum Newlyn
    terrain: 'ea-lidar-dtm1',
    imagery: 'skysat',
    skysatUrl: 'https://upload.wikimedia.org/wikipedia/commons/d/da/Silverstone_Circuit%2C_July_2%2C_2018_SkySat.jpg',
    skysatDate: '2 Jul 2018',
    imageryCell: 0.8,
    widthClamp: [11, 18], // m (estimate; the circuit publishes about 15 m)
    kerbMaxRadius: 500, // m; red-tinted verges along the straights read as kerbs in this image
    grid: { slots: 22, first: 3, spacing: 8, firstSide: -1, offset: 3, width: 3.6 }, // estimate until measured on the image
    attribution: [
      'Centreline, run-off areas, barriers, buildings and woodland: (c) OpenStreetMap contributors, ODbL 1.0',
      'Elevation: Environment Agency LiDAR Composite DTM 1 m, contains public sector information licensed under the Open Government Licence v3.0',
      'Ground imagery, track widths, kerbs and run-off surfaces: SkySat image (c) Planet Labs, Inc., CC BY-SA 4.0; derived imagery (ground.jpg) is CC BY-SA 4.0',
    ],
    imageryLicence: 'CC BY-SA 4.0',
    buildings: { pit: '227332429' }, // the pit and paddock building along the start straight
  },
  'eau-bleue': {
    name: 'Eau Bleue',
    relation: 284560,
    bbox: { w: 5.947, s: 50.420, e: 5.990, n: 50.454 },
    utm: { zone: 31, south: false },
    geoidUndulation: 46, // m, EGM2008 in the Belgian Ardennes (estimate); SPW heights are above the Belgian datum (DNG)
    terrain: 'wallonia-profile',
    imagery: 'skysat',
    skysatUrl: 'https://upload.wikimedia.org/wikipedia/commons/c/c0/Circuit_de_Spa-Francorchamps%2C_April_22%2C_2018_SkySat.jpg',
    skysatDate: '22 Apr 2018',
    asphalt: { lo: 85, hi: 165, sat: 32 }, // light, slightly warm asphalt in this image (sampled on the pit straight)
    imageryCell: 0.8,
    widthClamp: [12.5, 16], // m (estimate): forest shade hides the edge lines, and the few found sit inside the road; the aligned photo shows 13-15 m
    grid: { slots: 22, first: 3, spacing: 8, firstSide: -1, offset: 3, width: 3.6 }, // estimate until measured on the image
    attribution: [
      'Centreline, run-off areas, barriers, buildings and woodland: (c) OpenStreetMap contributors, ODbL 1.0',
      'Elevation: Relief de la Wallonie, LiDAR terrain model 1 m, (c) Service public de Wallonie (SPW)',
      'Ground imagery, track widths, kerbs and run-off surfaces: SkySat image (c) Planet Labs, Inc., CC BY-SA 4.0; derived imagery (ground.jpg) is CC BY-SA 4.0',
    ],
    imageryLicence: 'CC BY-SA 4.0',
    buildings: { pit: '77352246' }, // the pit building along the start straight
  },
  'sandia-park': {
    name: 'Sandía Park',
    relation: 284540,
    bbox: { w: 2.241, s: 41.557, e: 2.275, n: 41.582 },
    utm: { zone: 31, south: false },
    geoidUndulation: 50, // m, EGM2008 near Barcelona (estimate); ICGC heights are orthometric (Alicante datum)
    terrain: 'icgc-met5',
    imageGravel: true, // OSM maps few gravel traps here: keep the ones seen in the image at the kerb
    imagery: 'skysat',
    skysatUrl: 'https://upload.wikimedia.org/wikipedia/commons/4/42/Circuit_de_Barcelona-Catalunya%2C_April_19%2C_2018_SkySat.jpg',
    skysatDate: '19 Apr 2018',
    imageryCell: 0.8,
    widthClamp: [11, 16], // m (estimate)
    kerbMaxRadius: 500, // m; red-tinted verges along the straights read as kerbs in this image
    grid: { slots: 22, first: 3, spacing: 8, firstSide: -1, offset: 3, width: 3.6 }, // estimate until measured on the image
    attribution: [
      'Centreline, run-off areas, barriers, buildings and woodland: (c) OpenStreetMap contributors, ODbL 1.0',
      'Elevation: Institut Cartogràfic i Geològic de Catalunya (ICGC), terrain model 5 m, CC BY 4.0',
      'Ground imagery, track widths, kerbs and run-off surfaces: SkySat image (c) Planet Labs, Inc., CC BY-SA 4.0; derived imagery (ground.jpg) is CC BY-SA 4.0',
    ],
    imageryLicence: 'CC BY-SA 4.0',
    buildings: { pit: '33742578' }, // the pit building along the start straight
  },
  bergspiel: {
    name: 'Bergspiel',
    relation: 5309181,
    excludeWays: [289111668, 823820476, 1077423714], // pit lane, the two-wheel long-lap loop and chicane
    bbox: { w: 14.743, s: 47.212, e: 14.782, n: 47.234 },
    utm: { zone: 33, south: false },
    geoidUndulation: 48, // m, EGM2008 in Styria (estimate); BEV heights are orthometric (GHA)
    terrain: 'bev-als-dtm1',
    elevSmooth: 45, // m; the steep uphill hairpin twists the road past the 8 % camber limit at the 25 m default
    imageGravel: true, // OSM maps few gravel traps here: keep the ones seen in the image at the kerb
    imagery: 'skysat',
    skysatUrl: 'https://upload.wikimedia.org/wikipedia/commons/a/a9/Red_Bull_Ring%2C_April_18%2C_2018_SkySat.jpg',
    skysatDate: '18 Apr 2018',
    imageryCell: 0.8,
    widthClamp: [10, 16], // m (estimate)
    grid: { slots: 22, first: 3, spacing: 8, firstSide: -1, offset: 3, width: 3.6 }, // estimate until measured on the image
    attribution: [
      'Centreline, run-off areas, barriers, buildings and woodland: (c) OpenStreetMap contributors, ODbL 1.0',
      'Elevation: BEV, ALS digital terrain model 1 m, CC BY 4.0',
      'Ground imagery, track widths, kerbs and run-off surfaces: SkySat image (c) Planet Labs, Inc., CC BY-SA 4.0; derived imagery (ground.jpg) is CC BY-SA 4.0',
    ],
    imageryLicence: 'CC BY-SA 4.0',
    buildings: { pit: '118364939' }, // the pit building along the start straight
  },
  'port-azur': {
    name: 'Port Azur',
    street: true, // built by street.mjs: walls at the road edge, a city from laser-scan heights
    relation: 148194,
    startNode: 4937755860,
    excludeWays: [1388331347], // pit exit
    dropSpans: [[630, 675]], // two streets mapped past each other
    hairpin: [1240, 1310], // m along the mapped lap
    tunnel: [1528, 1890], // m along the lap, OSM tunnel ways
    halfWidth: { base: 5, spans: [[1235, 1325, 7.1], [3150, 3336, 5.5], [0, 130, 5.5]] }, // m, estimates checked against the photo
    flat: [[0, 175, [1]], [2380, 2890, [-1, 1]], [3010, 3336, [1]]], // quays, lap m and side
    pools: [[[46.2, 25], [65, 22.8], [73.2, 72.4], [54, 74.8]]], // corners, off the photo
    pits: { from: 3165, to: 45, side: 1, gap: 11, depth: 11, h: 10.8 }, // m, estimates
    // Temporary stands: lap m, side, length, rows, first row height, gap behind the barrier. Places estimated from the photo.
    stands: [[2430, 1, 62, 12, 1.6, 3], [2492, 1, 34, 12, 1.6, 3], [100, 1, 44, 7, 1.2, 3], [2795, 1, 64, 14, 1.8, 3], [2778, -1, 40, 12, 1.6, 4], [2826, -1, 40, 12, 1.6, 4], [2222, 1, 40, 6, 1.2, 3]],
    roofs: ['161769674'], // landmarks with their scanned roof shape
    styles: { r8280869: 'belle', 161769674: 'ornate', 157719654: 'ornate', r2093796: 'tower', 94399684: 'tower', 94399535: 'concrete', 161880705: 'belle', 94399922: 'tower', 952067351: 'plain' },
    landmarks: [{ kind: 'palace', x: 547.5, z: -448.7, yaw: -0.907 }], // front line of the casino footprint
    palms: [[505, -492], [511, -491], [518, -486], [524, -485], [528, -475], [534, -475], [508, -473], [512, -466], [516, -457], [522, -462]], // on the square, seen in the scan
    seaPoint: [780, 150], // any point of open sea, world x and z
    bbox: { w: 7.4110, s: 43.7270, e: 7.4370, n: 43.7470 },
    utm: { zone: 32, south: false },
    geoidUndulation: 49, // m, on the Riviera (estimate); IGN69 heights
    terrain: 'ign-lidar-hd',
    imagery: 'ign-ortho',
    backdrop: { size: 12000, cell: 40, photo: 2048 }, // m, m, px
    photoCell: 0.25,
    imageryCell: 0.5,
    grid: { slots: 22, first: 3, spacing: 8, firstSide: -1, offset: 2.4, width: 3.2 }, // estimate
    look: { kerb: ['#c81e1e', '#ecece4'], paint: '#3f78c9', cleanEdges: true },
    attribution: [
      'Centreline, streets and buildings: (c) OpenStreetMap contributors, ODbL 1.0',
      'Elevation, building heights and ground imagery: (c) IGN, LiDAR HD and BD ORTHO, Licence Ouverte 2.0',
    ],
    imageryLicence: 'Licence Ouverte 2.0 (IGN)',
  },
};

export const ID = process.env.TRACK ?? 'brianza-park';
export const cfg = TRACKS[ID];
if (!cfg) throw new Error(`unknown TRACK ${ID}; one of ${Object.keys(TRACKS).join(', ')}`);
export const CACHE = join(import.meta.dirname, '..', '.cache', ID);
export const OUT = join(import.meta.dirname, '..', '..', 'public', 'track', ID);
/** Per-track generated data (georef, survey report). */
export const DATA = join(import.meta.dirname, 'data', ID === 'brianza-park' ? '' : ID);
const inRanges = (ranges) => (s) => (ranges ?? []).some(([a, b]) => s >= a && s <= b);
/** True where the lap (m from the start line) was rebuilt after the aerial image was taken. */
export const imageStale = inRanges(cfg.imageStale);
/** Central meridian of the UTM zone, degrees. */
export const centralMeridian = (cfg.utm.zone - 1) * 6 - 180 + 3;
