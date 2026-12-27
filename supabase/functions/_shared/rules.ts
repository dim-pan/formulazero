// Leaderboard rules shared by the game client and the submit-lap function. Plain TS, no imports.

/** Each version has its own board (a season). Never bump this unless explicitly instructed: physics changes keep the existing leaderboard. */
export const SIM_VERSION = 2;

/** Leaderboard seasons, newest first: Season 1 started with track limits; Season 0 stays viewable on the home screen. */
export const SEASONS: { version: number; name: string }[] = [{ version: 2, name: 'Season 1' }, { version: 1, name: 'Season 0' }];

/** Driver rating (public multiplayer races): every driver starts here, and it shows (and ranks) after this many rated races. The SQL
 *  in supabase/migrations/*mp_ratings*.sql uses the same two numbers. */
export const START_RATING = 1500;
export const PLACEMENT_RACES = 1;
/** Guests who raced more than this many rated public races are nudged (never made) to sign in. */
export const GUEST_NUDGE_RACES = 2;
/** Supabase user ids; local test bots have none and are never saved or rated. */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Per track: fastest believable lap (the centreline lap model gives 88.3 s, the racing line a few seconds less),
 * how many painted grid boxes it has (track.json grid.slots; caps a multiplayer room) and its lap length in m
 * (track.json length; the race server counts laps from it). */
export const TRACKS: Record<string, { minLapMs: number; gridSlots: number; lengthM: number; preview?: true /* not offered or voted for yet */ }> = {
  'brianza-park': { minLapMs: 78_000, gridSlots: 22, lengthM: 5792.17 },
  'dois-lagos': { minLapMs: 64_000, gridSlots: 22, lengthM: 4285.9 }, // shorter lap; real pole is around 70 s
  'pearl-marina': { minLapMs: 76_000, gridSlots: 22, lengthM: 5295.74 }, // real pole is around 82 s (estimate)
  goldstone: { minLapMs: 78_000, gridSlots: 22, lengthM: 5887.54 }, // real pole is around 84 s (estimate)
  'eau-bleue': { minLapMs: 94_000, gridSlots: 22, lengthM: 6990.42 }, // real pole is around 100 s (estimate)
  'sandia-park': { minLapMs: 66_000, gridSlots: 22, lengthM: 4656.71 }, // real pole is around 72 s (estimate)
  bergspiel: { minLapMs: 58_000, gridSlots: 22, lengthM: 4308.28 }, // real pole is around 64 s (estimate)
  'port-azur': { minLapMs: 64_000, gridSlots: 22, lengthM: 3287.84 }, // real pole is around 70 s (estimate)
};

/** Old track ids still sent by cached clients, mapped to the current id. */
export const TRACK_ALIASES: Record<string, string> = { 'interlago': 'dois-lagos' };

export const MAX_REPLAY_BYTES = 500_000; // the largest real one is 0.2 MB
export const SUBMITS_PER_MINUTE = 5;
export const SUBMITS_PER_DAY = 200; // the busiest real day is 31
export const NAME_RE = /^[A-Za-z0-9_. -]{3,16}$/;

/** Basic sanity checks on a submitted lap; returns a reason when it is rejected. */
export function checkLap(track: string, simVersion: number, timeMs: number, sectorsMs: number[], custom?: { minLapMs: number }): string | null {
  const t = custom ?? TRACKS[track], minSector = custom ? 4_000 : 10_000; // player-made laps can be short
  if (!t) return 'unknown track';
  if (simVersion !== SIM_VERSION) return 'outdated game version, reload the page';
  if (!Number.isInteger(timeMs) || timeMs < t.minLapMs || timeMs > 600_000) return 'implausible lap time';
  if (sectorsMs.length !== 3 || sectorsMs.some((s) => !Number.isInteger(s) || s < minSector)) return 'bad sector times';
  if (Math.abs(sectorsMs.reduce((a, b) => a + b, 0) - timeMs) > 3) return 'sectors do not add up';
  return null;
}

/** Daily challenge: one track and time of day per UTC day, the same for everyone. Times match the game's presets. */
export const DAILY_TIMES = ['Morning', 'Midday', 'Afternoon', 'Golden hour', 'Sunset'] as const;
/** Track pools by start day, oldest first. Never edit a pool once its day has come (that would change past challenges): add a new one. */
export const DAILY_POOLS: { from: string; tracks: string[] }[] = [
  { from: '2026-11-26', tracks: ['brianza-park', 'dois-lagos', 'pearl-marina', 'goldstone', 'eau-bleue', 'sandia-park', 'bergspiel'] },
  { from: '2026-12-31', tracks: ['brianza-park', 'port-azur', 'pearl-marina', 'goldstone', 'eau-bleue', 'sandia-park', 'bergspiel', 'dois-lagos'] },
];
/** Hand-picked days, over the rotation. */
export const DAILY_OVERRIDES: Record<string, { track: string; time: string }> = {};
/** A lap started before midnight still counts for that day if it is posted within this long after. */
export const DAILY_GRACE_MS = 10 * 60_000;
export const DAY_MS = 86_400_000;
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface DailyChallenge { day: string; track: string; time: string }

/** The UTC day of a moment, as YYYY-MM-DD. */
export const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const dayNumber = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
/** When a day's challenge closes (ms). */
export const dailyEndsAt = (day: string): number => (dayNumber(day) + 1) * DAY_MS;

/** A small seeded generator (mulberry32), so every client and the server draw the same. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const shuffled = (tracks: string[], seed: number): string[] => {
  const r = seeded(seed), out = [...tracks];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
};

/** The challenge for a day (null before the first pool): every track once per cycle, never the same track two days running. */
export function dailyChallenge(day: string): DailyChallenge | null {
  if (!DAY_RE.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) return null;
  const pick = DAILY_OVERRIDES[day];
  if (pick) return { day, ...pick };
  const pool = [...DAILY_POOLS].reverse().find((p) => p.from <= day);
  if (!pool) return null;
  const n = dayNumber(day) - dayNumber(pool.from), len = pool.tracks.length, cycle = Math.floor(n / len);
  const order = (c: number) => {
    const o = shuffled(pool.tracks, 0x9e3779b9 ^ c);
    if (c > 0 && len > 2 && o[0] === shuffled(pool.tracks, 0x9e3779b9 ^ (c - 1))[len - 1]) [o[0], o[1]] = [o[1], o[0]];
    return o;
  };
  return { day, track: order(cycle)[n % len], time: DAILY_TIMES[Math.floor(seeded(dayNumber(day) * 2654435761)() * DAILY_TIMES.length)] };
}

/** A day's result is final once its laps stop counting (the server's daily_final_before() matches). */
export const dailyFinal = (day: string, now: number): boolean => now >= dailyEndsAt(day) + DAILY_GRACE_MS;

/** Whether laps still count for a day's challenge at `now`: that day, or just after it within the grace. */
export const dailyOpen = (day: string, now: number): boolean => day === utcDay(now) || day === utcDay(now - DAILY_GRACE_MS);
