import { describe, expect, it } from 'vitest';
import { PLACEMENT_RACES, rateRace, ratedRows, START_RATING, type Rating } from './rating';
import type { RaceResult } from './race';

const est = (rating: number): Rating => ({ rating, races: 20 });
const table = (m: Record<string, Rating>) => (id: string) => m[id] ?? null;
const after = (ch: ReturnType<typeof rateRace>) => Object.fromEntries(ch.map((c) => [c.userId, c.after]));

describe('rateRace', () => {
  it('moves equal established drivers by K/2 in a two-car race, zero-sum', () => {
    const ch = rateRace([{ userId: 'a' }, { userId: 'b' }], table({ a: est(1500), b: est(1500) }));
    expect(after(ch)).toEqual({ a: 1516, b: 1484 });
    expect(ch[0].win).toBe(true);
    expect(ch[1].races).toBe(21);
  });

  it('pays more for beating a stronger driver than a weaker one', () => {
    const up = rateRace([{ userId: 'a' }, { userId: 'b' }], table({ a: est(1400), b: est(1600) }))[0];
    const down = rateRace([{ userId: 'a' }, { userId: 'b' }], table({ a: est(1600), b: est(1400) }))[0];
    expect(up.after - up.before).toBeGreaterThan(down.after - down.before);
  });

  it('scores the middle of a field against everyone (2nd of 3, all equal: no change)', () => {
    const ch = rateRace([{ userId: 'a' }, { userId: 'b' }, { userId: 'c' }], table({ a: est(1500), b: est(1500), c: est(1500) }));
    expect(after(ch)).toEqual({ a: 1516, b: 1500, c: 1484 });
  });

  it('starts new drivers at 1500 with double K during placement', () => {
    const ch = rateRace([{ userId: 'new' }, { userId: 'old' }], table({ old: est(1500) }));
    expect(ch[0]).toMatchObject({ before: START_RATING, after: 1532, races: 1 });
  });

  it('gives an established driver nothing for beating a brand-new account (no farming)', () => {
    const ch = rateRace([{ userId: 'main' }, { userId: 'alt' }], table({ main: est(1500) }));
    expect(ch[0].after).toBe(1500);
    expect(ch[1].after).toBeLessThan(START_RATING); // the alt still loses
  });

  it('pays the full amount once the opponent has raced placement (one race)', () => {
    expect(PLACEMENT_RACES).toBe(1);
    const full = rateRace([{ userId: 'a' }, { userId: 'b' }], table({ a: est(1500), b: { rating: 1500, races: PLACEMENT_RACES } }))[0];
    expect(full.after).toBe(1516);
  });

  it('rates nothing with fewer than two drivers', () => {
    expect(rateRace([{ userId: 'a' }], table({}))).toEqual([]);
  });
});

describe('ratedRows', () => {
  const row = (userId: string, started = true) =>
    ({ userId, slot: 0, grid: 0, position: null, status: 'dnf', totalMs: null, lapsDone: 0, lapTimesMs: [], started }) as RaceResult['rows'][number];
  const race = (rows: RaceResult['rows']): RaceResult => ({ laps: 3, startedAt: 0, finishedAt: 1, rows });

  it('drops drivers who never left the grid, and bots without accounts', () => {
    const rows = ratedRows(race([row('a'), row('b', false), row('bot'), row('c')]), (id) => id !== 'bot');
    expect(rows.map((r) => r.userId)).toEqual(['a', 'c']);
  });

  it('rates nobody when fewer than two are left', () => {
    expect(ratedRows(race([row('a'), row('b', false)]), () => true)).toEqual([]);
  });
});

describe('room rating', async () => {
  const { Room } = await import('./room');
  const A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b';
  const peer = () => ({ sent: [] as unknown[], send(m: unknown) { this.sent.push(m); }, sendBinary() {}, close() {} });
  const result = (): RaceResult => ({ laps: 3, startedAt: 0, finishedAt: 1, rows: [
    { userId: B, slot: 1, grid: 1, position: 1, status: 'finished', totalMs: 1, lapsDone: 3, lapTimesMs: [], started: true },
    { userId: A, slot: 0, grid: 0, position: null, status: 'dnf', totalMs: null, lapsDone: 1, lapTimesMs: [], started: true },
  ] });
  type Store = (ids: string[]) => Promise<Map<string, Rating>>;
  const room = (pub: boolean, store?: Store, joinA: { rating?: Rating | null } = { rating: { rating: 1500, races: 10 } }) => {
    const r = new Room('ABCDEF', 'brianza-park', () => 0, { public: pub, lengthM: 4000, minLapMs: 60_000, freshRatings: store });
    const pa = peer(), pb = peer();
    r.join(A, 'a', pa, { ...joinA, guest: false });
    r.join(B, 'b', pb, { rating: null, guest: true });
    return { r, pb, rate: (x: RaceResult) => (r as unknown as { rate(x: RaceResult): Promise<import('./rating').RatingChange[]> }).rate(x) };
  };

  it('rates a public race, including a driver who quit before the end, and tells the room by user', async () => {
    const { r, pb, rate } = room(true);
    r.leave(A);
    const ch = await rate(result());
    expect(ch.map((c) => c.userId)).toEqual([B, A]);
    expect(ch[1].after).toBeLessThan(1500);
    expect(pb.sent).toContainEqual({ type: 'ratings', race: 0, skipped: [], changes: [
      { userId: B, slot: 1, before: 1500, after: ch[0].after }, { userId: A, slot: 0, before: 1500, after: ch[1].after }] });
    const b = r.roster().find((p) => p.userId === B)!;
    expect(b).toMatchObject({ rating: ch[0].after, guest: true }); // rated from the first race: no placement left
    expect(b.placement).toBeUndefined();
  });

  it('rates from the stored ratings when it can read them, not the ones seen at join', async () => {
    const { rate } = room(true, async () => new Map([[A, { rating: 1700, races: 30 }]]));
    const ch = await rate(result());
    expect(ch.find((c) => c.userId === A)!.before).toBe(1700);
  });

  it('leaves out a driver whose rating could not be looked up, instead of rating them from 1500', async () => {
    const { rate } = room(true, async () => { throw new Error('down'); }, {}); // A's lookup failed at join
    expect(await rate(result())).toEqual([]); // only B is known: too few to rate
  });

  it('keeps rating a guest however many races they have raced (sign-in is a nudge, never a gate)', async () => {
    const { pb, rate } = room(true, async (ids) => new Map(ids.map((id) => [id, { rating: 1500, races: id === B ? 40 : 10 }])));
    expect((await rate(result())).map((c) => c.userId).sort()).toEqual([A, B].sort());
    expect(pb.sent).toContainEqual(expect.objectContaining({ type: 'ratings', skipped: [] }));
  });

  it('rates from our own newer rating when the last race has not been saved yet', async () => {
    const { rate } = room(true, async () => new Map([[A, { rating: 1600, races: 9 }]]), { rating: { rating: 1620, races: 10 } });
    const ch = await rate(result());
    expect(ch.find((c) => c.userId === A)!.before).toBe(1620);
  });

  it('never rates private rooms', async () => {
    expect(await room(false).rate(result())).toEqual([]);
  });
});

describe('winner', () => {
  it('needs a finish: a race called with everyone out has no winner', () => {
    const ch = rateRace([{ userId: 'a', status: 'dnf' }, { userId: 'b', status: 'dnf' }], table({ a: est(1500), b: est(1500) }));
    expect(ch.some((c) => c.win)).toBe(false);
  });
});
