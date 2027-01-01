// Every circuit the game knows, in menu order; a new one also needs public/track/<id>/ and a rules.ts lap rule.
import type { Side } from '@fz/sim/track/barrierLine';
import { TRACK_ALIASES } from '@fz/sim/rules';

export type Country = 'it' | 'br' | 'ae' | 'gb' | 'be' | 'es' | 'at' | 'mc' | 'world';
/** Where trackside things stand, in lap metres from the start/finish line. registry.test.ts checks the ranges. */
export interface Dressing {
  /** Cap on grandstand rows: smaller, full stands (fewer people, less crowd work per frame). null keeps them as built. */
  standRows: number | null;
  /** Standing fans along the fences: rows of people between s0 and s1. */
  fenceZones: { s0: number; s1: number; rows: number }[];
  gantry: number;
  footbridges: number[];
  /** Where an old banking crosses over the lap, if anywhere. */
  bankingBridge: number | null;
  /** Braking boards (150/100/50 m) before slow corners, outside; 'auto' finds them from the centreline. */
  distanceBoards: [number, Side][] | 'auto';
  marshalEvery: number;
  /** Tall lamps along the start straight; `to` may run past the line (wraps round the lap). */
  lightPoles: { from: number; to: number; every: number } | null;
  cameraCranes: [number, Side][];
}
/** Local clock time (HH:MM) for each time-of-day preset on race day. */
export type Clock = Record<'Morning' | 'Midday' | 'Afternoon' | 'Golden hour' | 'Sunset', string>;

export interface TrackInfo {
  id: string;
  /** Shown in the game; never the venue's real name. */
  name: string;
  /** Work in progress: opens by its address only, never listed (VITE_TRACKS can list it). */
  preview?: true;
  /** Recently added: marked NEW and listed first wherever you pick a track. Take it off once it is not. */
  isNew?: true;
  country: Country;
  /** Licence credits for the circuit data, shown in the corner. */
  credits: string;
  /** Race day and its UTC offset, for the sun position. */
  raceDay: { date: string; utcOffset: number };
  clock: Clock;
  /** The real 2026 qualifying pole (FIA classification), shown as a reference row; null until known. */
  realPoleMs: number | null;
  dressing: Dressing;
}

export const TRACKS: readonly TrackInfo[] = [
  {
    id: 'brianza-park',
    name: 'Brianza Park',
    country: 'it',
    credits: 'Map data © OpenStreetMap contributors · Elevation: Regione Lombardia, CC BY 4.0 · Imagery: © Planet Labs, Inc., CC BY-SA 4.0',
    raceDay: { date: '2026-09-06', utcOffset: 2 }, // CEST
    clock: { Morning: '08:40', Midday: '13:00', Afternoon: '15:30', 'Golden hour': '18:15', Sunset: '18:55' },
    realPoleMs: 81786,
    dressing: {
      standRows: null,
      // From the onboard frames and the spectator map.
      fenceZones: [
        { s0: 1000, s1: 1500, rows: 5 }, // long right-hander after the first chicane
        { s0: 2150, s1: 2480, rows: 6 }, // packed bank before the first fast right
        { s0: 2650, s1: 2900, rows: 4 }, // second fast right
        { s0: 3480, s1: 3700, rows: 4 }, // approach to the fast chicane on the back section
        { s0: 4880, s1: 5180, rows: 5 }, // fence along the long last corner
      ],
      gantry: 0,
      footbridges: [560, 1700, 4450], // frames 004, 029, 065, 069
      bankingBridge: 3300, // the DTM shows the embankment 2.8 m above the road
      distanceBoards: [[650, -1], [1850, 1], [2200, -1], [3650, 1], [4850, -1]],
      marshalEvery: 380,
      lightPoles: { from: 5300, to: 5796 + 450, every: 60 },
      cameraCranes: [[3760, -1], [4960, 1], [700, 1], [5600, -1]],
    },
  },
  {
    id: 'dois-lagos',
    name: 'Dois Lagos',
    country: 'br',
    credits: 'Map data © OpenStreetMap contributors · Elevation and imagery: Prefeitura de São Paulo, GeoSampa',
    raceDay: { date: '2026-11-08', utcOffset: -3 }, // BRT; sunrise ~05:15, sunset ~18:25 (estimates)
    clock: { Morning: '07:00', Midday: '12:00', Afternoon: '14:00', 'Golden hour': '16:55', Sunset: '17:45' },
    realPoleMs: null,
    dressing: {
      standRows: 8, // small, full grandstands; no fence crowds
      fenceZones: [], // grandstands only
      gantry: 0,
      footbridges: [],
      bankingBridge: null,
      distanceBoards: 'auto',
      marshalEvery: 380,
      lightPoles: { from: 3950, to: 4286 + 300, every: 60 },
      cameraCranes: [[400, 1], [1450, 1], [2750, -1], [3300, 1]],
    },
  },
  {
    id: 'pearl-marina',
    name: 'Pearl Marina',
    country: 'ae',
    credits: 'Map data © OpenStreetMap contributors · Elevation: Copernicus DEM GLO-30, © DLR e.V., © Airbus Defence and Space GmbH, provided under COPERNICUS by the EU and ESA · Imagery: © Planet Labs, Inc., CC BY-SA 4.0',
    raceDay: { date: '2026-12-06', utcOffset: 4 }, // GST; sunrise ~06:55, sunset ~17:35 (estimates)
    clock: { Morning: '08:30', Midday: '12:30', Afternoon: '15:00', 'Golden hour': '16:50', Sunset: '17:14' }, // Sunset: sun ~3 deg up, still bright
    realPoleMs: null,
    dressing: {
      standRows: null, // five big stands, as built
      fenceZones: [], // grandstands only
      gantry: 20, // just past the painted line (SkySat image)
      footbridges: [1010, 2790], // bridges over the lap seen in the image
      bankingBridge: null,
      distanceBoards: 'auto',
      marshalEvery: 380,
      lightPoles: { from: 4950, to: 5296 + 400, every: 60 },
      cameraCranes: [[450, 1], [1500, -1], [2650, 1], [4100, -1]],
    },
  },
  {
    id: 'goldstone',
    name: 'Goldstone',
    country: 'gb',
    credits: 'Map data © OpenStreetMap contributors · Elevation: Environment Agency LiDAR, Open Government Licence v3.0 · Imagery: © Planet Labs, Inc., CC BY-SA 4.0',
    raceDay: { date: '2026-07-05', utcOffset: 1 }, // BST; sunrise ~04:51, sunset ~21:27 (estimates)
    clock: { Morning: '08:30', Midday: '13:00', Afternoon: '15:30', 'Golden hour': '20:15', Sunset: '20:55' }, // Sunset: sun ~3 deg up
    realPoleMs: null,
    dressing: {
      standRows: null, // many stands round an old airfield, as built
      fenceZones: [], // grandstands only
      gantry: 0,
      footbridges: [1476, 4366], // bridges over the lap in OSM
      bankingBridge: null,
      distanceBoards: 'auto',
      marshalEvery: 380,
      lightPoles: { from: 5550, to: 5888 + 300, every: 60 },
      cameraCranes: [[900, 1], [2300, -1], [3500, 1], [4800, -1]],
    },
  },
  {
    id: 'eau-bleue',
    name: 'Eau Bleue',
    country: 'be',
    credits: 'Map data © OpenStreetMap contributors · Elevation: Relief de la Wallonie, © SPW · Imagery: © Planet Labs, Inc., CC BY-SA 4.0',
    raceDay: { date: '2026-07-19', utcOffset: 2 }, // CEST; sunrise ~05:47, sunset ~21:39 (estimates)
    clock: { Morning: '09:00', Midday: '13:30', Afternoon: '16:00', 'Golden hour': '20:30', Sunset: '21:11' }, // Sunset: sun ~3 deg up
    realPoleMs: null,
    dressing: {
      standRows: null,
      fenceZones: [], // grandstands only
      gantry: 0,
      footbridges: [721], // bridge over the lap in OSM
      bankingBridge: null,
      distanceBoards: 'auto',
      marshalEvery: 380,
      lightPoles: { from: 6700, to: 6990 + 300, every: 60 },
      cameraCranes: [[500, 1], [2000, -1], [4200, 1], [6000, -1]],
    },
  },
  {
    id: 'sandia-park',
    name: 'Sandía Park',
    country: 'es',
    credits: 'Map data © OpenStreetMap contributors · Elevation: ICGC, CC BY 4.0 · Imagery: © Planet Labs, Inc., CC BY-SA 4.0',
    raceDay: { date: '2026-06-14', utcOffset: 2 }, // CEST; sunrise ~06:17, sunset ~21:27 (estimates)
    clock: { Morning: '09:00', Midday: '13:45', Afternoon: '16:00', 'Golden hour': '20:30', Sunset: '21:03' }, // Sunset: sun ~3 deg up
    realPoleMs: null,
    dressing: {
      standRows: null,
      fenceZones: [], // grandstands only
      gantry: 0,
      footbridges: [1512, 2193], // bridges over the lap in OSM
      bankingBridge: null,
      distanceBoards: 'auto',
      marshalEvery: 380,
      lightPoles: { from: 4350, to: 4657 + 300, every: 60 },
      cameraCranes: [[400, 1], [1400, -1], [2600, 1], [3700, -1]],
    },
  },
  {
    id: 'bergspiel',
    name: 'Bergspiel',
    country: 'at',
    credits: 'Map data © OpenStreetMap contributors · Elevation: BEV, CC BY 4.0 · Imagery: © Planet Labs, Inc., CC BY-SA 4.0',
    raceDay: { date: '2026-06-28', utcOffset: 2 }, // CEST; sunrise ~05:08, sunset ~21:02 (estimates)
    clock: { Morning: '08:30', Midday: '13:00', Afternoon: '15:30', 'Golden hour': '20:00', Sunset: '20:34' }, // Sunset: sun ~3 deg up
    realPoleMs: null,
    dressing: {
      standRows: null,
      fenceZones: [], // grandstands only
      gantry: 0,
      footbridges: [],
      bankingBridge: null,
      distanceBoards: 'auto',
      marshalEvery: 380,
      lightPoles: { from: 4000, to: 4308 + 300, every: 60 },
      cameraCranes: [[350, 1], [1300, -1], [2400, 1], [3300, -1]],
    },
  },
  {
    id: 'port-azur',
    name: 'Port Azur',
    isNew: true,
    country: 'mc',
    credits: 'Map data © OpenStreetMap contributors · Elevation and imagery: © IGN, Licence Ouverte 2.0',
    raceDay: { date: '2026-06-07', utcOffset: 2 }, // CEST; sunrise ~05:48, sunset ~21:08 (estimates)
    clock: { Morning: '08:30', Midday: '13:00', Afternoon: '15:30', 'Golden hour': '19:50', Sunset: '20:35' },
    realPoleMs: null,
    dressing: {
      standRows: null,
      fenceZones: [], // no spectators at the fence yet
      gantry: 0,
      footbridges: [],
      bankingBridge: null,
      distanceBoards: [],
      marshalEvery: 300,
      lightPoles: null, // the city has its own lamp posts
      cameraCranes: [],
    },
  },
];

/** The player-made track this page is on (community.ts); never listed with the built-in ones. */
let guest: TrackInfo | null = null;
let guestMap: string | null = null; // the ?map= it was opened with
export const setCommunityTrack = (t: TrackInfo | null, map: string | null = null): void => { guest = t; guestMap = map; };

export const trackInfo = (id: string | null | undefined): TrackInfo | null => (guest && guest.id === id ? guest : TRACKS.find((t) => t.id === id) ?? null);

/** Tracks players can load: the VITE_TRACKS ids if set, else all of them. */
const listed = (import.meta.env?.VITE_TRACKS as string | undefined)?.split(',').map((s) => s.trim()).filter(Boolean);
export const ACTIVE_TRACKS: readonly TrackInfo[] = (() => {
  const on = listed ? TRACKS.filter((t) => listed.includes(t.id)) : TRACKS.filter((t) => !t.preview);
  return on.length ? on : TRACKS.slice(0, 1);
})();
/** The same, as track pickers list them: new ones first. */
export const MENU_TRACKS: readonly TrackInfo[] = [...ACTIVE_TRACKS.filter((t) => t.isNew), ...ACTIVE_TRACKS.filter((t) => !t.isNew)];
export const DEFAULT_TRACK = ACTIVE_TRACKS[0];
/** An active track by id or old id, or null (a disabled or unknown id). */
export const activeTrack = (id: string | null | undefined): TrackInfo | null => {
  const key = id ? TRACK_ALIASES[id] ?? id : id;
  return guest && (guest.id === key || guestMap === key) ? guest : ACTIVE_TRACKS.find((t) => t.id === key) ?? TRACKS.find((t) => t.preview && t.id === key) ?? null;
};

/** Nothing trackside: for the test pad or an unregistered track. */
const BARE: Dressing = { standRows: null, fenceZones: [], gantry: 0, footbridges: [], bankingBridge: null, distanceBoards: [], marshalEvery: 380, lightPoles: null, cameraCranes: [] };
export const dressingFor = (id: string): Dressing => trackInfo(id)?.dressing ?? BARE;
