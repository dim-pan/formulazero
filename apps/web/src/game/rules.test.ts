import { describe, expect, it } from 'vitest';
import { DAILY_GRACE_MS, DAILY_POOLS, DAILY_TIMES, DAY_MS, NAME_RE, SIM_VERSION, TRACKS, checkLap, dailyChallenge, dailyEndsAt, dailyFinal, dailyOpen, utcDay } from '@fz/sim/rules';

describe('leaderboard lap checks', () => {
  const ok = [28_100, 27_400, 29_000];
  const total = ok.reduce((a, b) => a + b, 0);
  it('accepts a plausible lap', () => expect(checkLap('brianza-park', SIM_VERSION, total, ok)).toBeNull());
  it('rejects impossible, mismatched or stale laps', () => {
    expect(checkLap('brianza-park', SIM_VERSION, 42_000, [14_000, 14_000, 14_000])).toMatch(/implausible/);
    expect(checkLap('brianza-park', SIM_VERSION, total + 50, ok)).toMatch(/add up/);
    expect(checkLap('brianza-park', SIM_VERSION - 1, total, ok)).toMatch(/version/);
    expect(checkLap('elsewhere', SIM_VERSION, total, ok)).toMatch(/track/);
  });
  it('validates display names', () => {
    expect(NAME_RE.test('Dimi_88')).toBe(true);
    expect(NAME_RE.test('ab')).toBe(false);
    expect(NAME_RE.test('<script>')).toBe(false);
  });
});

describe('daily challenge', () => {
  const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => utcDay(Date.parse(`${from}T00:00:00Z`) + i * DAY_MS));
  const pool = DAILY_POOLS[0];

  it('is the same pick for everyone, from a known track and time of day', () => {
    const a = dailyChallenge('2026-12-03')!, b = dailyChallenge('2026-12-03')!;
    expect(a).toEqual(b);
    expect(pool.tracks).toContain(a.track);
    expect(DAILY_TIMES).toContain(a.time);
    for (const p of DAILY_POOLS) for (const t of p.tracks) expect(TRACKS[t] && !TRACKS[t].preview, t).toBe(true); // has lap rules and is listed
  });

  it('runs every track once per cycle and never the same track two days running', () => {
    const all = days(pool.from, 730).map((d) => dailyChallenge(d)!.track);
    for (let i = 1; i < all.length; i++) expect(all[i], `day ${i}`).not.toBe(all[i - 1]); // across a change of pool too
    DAILY_POOLS.forEach((p, k) => {
      const next = DAILY_POOLS[k + 1], n = p.tracks.length;
      const len = next ? (Date.parse(next.from) - Date.parse(p.from)) / DAY_MS : 365;
      const own = days(p.from, len).map((d) => dailyChallenge(d)!.track);
      for (let c = 0; c + n <= own.length; c += n) expect(new Set(own.slice(c, c + n)).size).toBe(n);
    });
  });

  it('has no challenge before the first pool or for a bad day', () => {
    expect(dailyChallenge(utcDay(Date.parse(`${pool.from}T00:00:00Z`) - DAY_MS))).toBeNull();
    expect(dailyChallenge('nope')).toBeNull();
    expect(dailyChallenge('2026-13-45')).toBeNull();
  });

  it('counts laps for the day itself and a short grace after midnight', () => {
    const end = dailyEndsAt('2026-12-03');
    expect(end).toBe(Date.parse('2026-12-04T00:00:00Z'));
    expect(dailyOpen('2026-12-03', end - 1)).toBe(true);
    expect(dailyOpen('2026-12-03', end + DAILY_GRACE_MS - 1)).toBe(true);
    expect(dailyOpen('2026-12-03', end + DAILY_GRACE_MS)).toBe(false);
    expect(dailyOpen('2026-12-04', end - 1)).toBe(false); // not open early
  });

  it('is final only once its laps stop counting', () => {
    const end = dailyEndsAt('2026-12-03');
    expect(dailyFinal('2026-12-03', end + DAILY_GRACE_MS - 1)).toBe(false);
    expect(dailyFinal('2026-12-03', end + DAILY_GRACE_MS)).toBe(true);
  });
});
