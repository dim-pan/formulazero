// Driver rating: pairwise Elo on finishing order (1 ahead, 0 behind each rival), moved by K times the average surprise.
import { PLACEMENT_RACES, START_RATING } from '@fz/sim/rules';
import type { RaceResult } from './race';

export { PLACEMENT_RACES, START_RATING };
const K = 32;
const K_PLACEMENT = 64;
/** Fewest drivers who left the grid for a race to be rated. */
export const MIN_RATED = 2;

export interface Rating { rating: number; races: number }
export interface RatingChange { userId: string; before: number; after: number; races: number; win: boolean }

/** Who a race rates: drivers with an account who left the grid, in finishing order (DNFs, quitters included, last). */
export function ratedRows(r: RaceResult, isAccount: (userId: string) => boolean): RaceResult['rows'] {
  const rows = r.rows.filter((x) => x.started && isAccount(x.userId));
  return rows.length >= MIN_RATED ? rows : [];
}

/** New ratings for one race (`rows` in finishing order); beating a placing driver pays races/PLACEMENT_RACES of the points. */
export function rateRace(rows: { userId: string; status?: 'finished' | 'dnf' }[], ratingOf: (userId: string) => Rating | null): RatingChange[] {
  const n = rows.length;
  if (n < MIN_RATED) return [];
  const cur = rows.map((x) => ratingOf(x.userId) ?? { rating: START_RATING, races: 0 });
  return rows.map((x, i) => {
    const me = cur[i];
    let sum = 0;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const expected = 1 / (1 + 10 ** ((cur[j].rating - me.rating) / 400));
      let d = (i < j ? 1 : 0) - expected;
      if (d > 0 && me.races >= PLACEMENT_RACES) d *= Math.min(1, cur[j].races / PLACEMENT_RACES);
      sum += d;
    }
    const k = me.races < PLACEMENT_RACES ? K_PLACEMENT : K;
    return { userId: x.userId, before: me.rating, after: Math.round(me.rating + (k * sum) / (n - 1)), races: me.races + 1, win: i === 0 && x.status !== 'dnf' }; // a race called with nobody home has no winner
  });
}
