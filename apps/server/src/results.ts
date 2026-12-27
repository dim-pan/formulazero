// Saves a finished multiplayer race to Supabase (mp_races, mp_race_results, mp_race_laps, ratings) with the service key.
import { randomUUID } from 'node:crypto';
import { SEASONS, SIM_VERSION, UUID_RE } from '@fz/sim/rules';
import type { RaceResult } from './race';
import type { Rating, RatingChange } from './rating';
import type { Room } from './room';

/** Tries after the first, waiting RETRY_MS, then twice that, and so on (about 15 s in all). */
const RETRIES = 4, RETRY_MS = 1000;

export function resultSaver(supabaseUrl: string, serviceKey: string, now: () => number) {
  // New-style secret keys (sb_secret_...) go in apikey only; a legacy service_role JWT also goes in Authorization.
  const headers: Record<string, string> = { apikey: serviceKey, 'content-type': 'application/json' };
  if (!serviceKey.startsWith('sb_')) headers.authorization = `Bearer ${serviceKey}`;
  const post = async (table: string, rows: unknown, prefer = 'return=minimal') => {
    const res = await fetch(`${supabaseUrl}/rest/v1/${table}`, {
      method: 'POST', headers: { ...headers, prefer }, body: JSON.stringify(rows), signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`${table}: ${res.status} ${await res.text()}`);
  };
  // Safe to repeat: every row is keyed by our race id (duplicates are ignored) and a race's ratings apply once.
  const retry = async (what: () => Promise<void>) => {
    for (let attempt = 0; ; attempt++) {
      try { return await what(); } catch (e) {
        if (attempt >= RETRIES) throw e;
        await new Promise((ok) => setTimeout(ok, RETRY_MS * 2 ** attempt));
      }
    }
  };
  // Server times are monotonic ms; turn them into wall-clock dates.
  const wall = (t: number) => new Date(Date.now() - (now() - t)).toISOString();

  return async (r: RaceResult, room: Room, ratings: RatingChange[] = []): Promise<void> => {
    const rows = r.rows.filter((x) => UUID_RE.test(x.userId)); // local test bots have no account
    if (!rows.length) return;
    const race = { id: randomUUID() };
    try {
      // Ratings first: players already saw them, so they must land.
      try {
        await retry(() => post('mp_races', {
          id: race.id, room: room.code, track: room.track, sim_version: SIM_VERSION, laps: r.laps, contact: room.contact, public: room.public,
          rated: ratings.length > 0, started_at: wall(r.startedAt), finished_at: wall(r.finishedAt),
        }, 'return=minimal,resolution=ignore-duplicates'));
        if (ratings.length) {
          const body = { p_race: race.id, p_season: SEASONS[0].version, p_changes: ratings.map((c) => ({ user_id: c.userId, delta: c.after - c.before, win: c.win })) };
          await retry(() => post('rpc/apply_mp_ratings', body));
        }
      } catch (e) {
        if (ratings.length) console.error(`RATINGS LOST for race ${race.id} (${room.code}): ${JSON.stringify(ratings)}`, e);
        throw e;
      }
      const once = 'return=minimal,resolution=ignore-duplicates';
      await retry(() => post('mp_race_results', rows.map((x) => ({
        race_id: race.id, user_id: x.userId, grid: x.grid, position: x.position, status: x.status, total_ms: x.totalMs,
        best_lap_ms: x.lapTimesMs.length ? Math.min(...x.lapTimesMs) : null, laps_done: x.lapsDone,
      })), once));
      const laps = rows.flatMap((x) => x.lapTimesMs.map((ms, k) => ({ race_id: race.id, user_id: x.userId, lap: k + 1, time_ms: ms })));
      if (laps.length) await retry(() => post('mp_race_laps', laps, once));
      console.log(`saved race ${race.id} (${room.code}, ${rows.length} drivers)`);
    } catch (e) {
      console.error('saving race failed', e);
    }
  };
}

/** Stored driver ratings this season for these players, read from the public table (absent: none yet). */
export function ratingStore(supabaseUrl: string, publishableKey: string) {
  return async (userIds: string[]): Promise<Map<string, Rating>> => {
    const ids = userIds.filter((id) => UUID_RE.test(id));
    if (!ids.length) return new Map();
    const res = await fetch(`${supabaseUrl}/rest/v1/mp_ratings?season=eq.${SEASONS[0].version}&user_id=in.(${ids.join(',')})&select=user_id,rating,races`, {
      headers: { apikey: publishableKey }, signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) throw new Error(`mp_ratings: ${res.status}`);
    return new Map(((await res.json()) as (Rating & { user_id: string })[]).map((r) => [r.user_id, { rating: r.rating, races: r.races }]));
  };
}
