// The corners worth a pass: where racers brake for them, their slowest point and which way they go. Read from the speed plan.
import type { RaceDriver } from '../track/raceDriver';

export interface Corner {
  brake: number; // m, lap distance where the speed starts to come down
  apex: number; // m, the slowest point
  inside: 1 | -1; // 1: the inside is to the right
}

const STEP = 5, DROP = 0.82; // m between looks; a corner takes at least this much of the speed off
const BRAKES = 0.94; // share of the straight's top speed: below it they are on the brakes
const PACE = 0.9;

export function cornersOf(driver: RaceDriver, length: number): Corner[] {
  const n = Math.floor(length / STEP), v = Array.from({ length: n }, (_, i) => driver.targetAt(i * STEP, PACE));
  const from = v.indexOf(Math.max(...v)), out: Corner[] = [];
  let top = from, low = from, falling = false;
  for (let k = 1; k <= n; k++) {
    const i = from + k, at = v[i % n];
    if (!falling) {
      if (at >= v[top % n]) top = i;
      else if (at < DROP * v[top % n]) { falling = true; low = i; }
    } else if (at <= v[low % n]) low = i;
    else if (at > v[low % n] / DROP || k === n) {
      const apex = (low % n) * STEP;
      let brake = low;
      while (brake > top && v[brake % n] < BRAKES * v[top % n]) brake--; // long straights fade before anyone brakes: the battery runs out
      out.push({ brake: (brake % n) * STEP, apex, inside: driver.bendAt(apex) > 0 ? -1 : 1 });
      falling = false;
      top = i;
    }
  }
  return out;
}

/** The next corner whose apex is still ahead of s, with the metres to its braking point (negative: braking for it) and apex. */
export function nextCorner(corners: readonly Corner[], s: number, length: number): { corner: Corner; toBrake: number; toApex: number } | null {
  let best: Corner | null = null, least = Infinity;
  for (const c of corners) { const d = (((c.apex - s) % length) + length) % length; if (d < least) { least = d; best = c; } }
  if (!best) return null;
  const zone = (((best.apex - best.brake) % length) + length) % length;
  return { corner: best, toBrake: least - zone, toApex: least };
}
