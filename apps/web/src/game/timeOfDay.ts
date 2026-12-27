// Time-of-day presets: camera exposure, flare and bloom; the clock time per circuit lives in registry.ts.
import type { TrackInfo } from '../track/registry';

export interface TimeOfDay {
  exposure: number; // renderer tone-mapping exposure
  flare: number; // lens flare intensity multiplier
  bloom: number; // bloom intensity
  haze: number; // low mist and light shafts, relative to haze.ts defaults (estimate, by eye)
}

export const TIMES_OF_DAY: Record<string, TimeOfDay> = {
  Morning: { exposure: 8, flare: 1.1, bloom: 0.5, haze: 0.9 }, // low eastern sun, morning mist
  Midday: { exposure: 6.2, flare: 0.8, bloom: 0.45, haze: 0.25 },
  Afternoon: { exposure: 6.5, flare: 0.9, bloom: 0.45, haze: 0.35 }, // race start
  'Golden hour': { exposure: 8.5, flare: 0.9, bloom: 0.4, haze: 1 },
  Sunset: { exposure: 11, flare: 1.2, bloom: 0.5, haze: 1.1 }, // sun ~8-9 deg up: warm light, sane shadow lengths
};

/** The moment a preset stands for at this circuit: its local clock time on race day (registry.ts). */
export function timeOfDayDate(name: string, track: TrackInfo): Date {
  const [h, m] = track.clock[name as keyof TrackInfo['clock']].split(':').map(Number);
  return new Date(Date.parse(`${track.raceDay.date}T00:00:00Z`) + ((h - track.raceDay.utcOffset) * 60 + m) * 60_000);
}

export const DEFAULT_TIME = 'Afternoon'; // daylight, race-start hour
const KEY = 'fs.timeOfDay.v2'; // v2: default changed from Sunset to daylight

/** Presets that were removed, and the one their players get instead. */
const RETIRED: Record<string, string> = { Dusk: 'Sunset' };

export function loadTimeOfDay(): string {
  try {
    const v = localStorage.getItem(KEY);
    if (v && v in RETIRED) { saveTimeOfDay(RETIRED[v]); return RETIRED[v]; }
    if (v && v in TIMES_OF_DAY) return v;
  } catch { /* storage unavailable */ }
  return DEFAULT_TIME;
}

export function saveTimeOfDay(name: string): void {
  try { localStorage.setItem(KEY, name); } catch { /* storage unavailable */ }
}
