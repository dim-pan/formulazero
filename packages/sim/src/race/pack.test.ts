import { describe, expect, it } from 'vitest';
import { random } from './botRace';
import { LEVEL, LEVELS, RIVAL_COUNTS } from './levels';
import { Pack } from './pack';

const DT = 0.05;
/** How a rival rides `gap` s ahead of the player, mid-race. */
const ride = (level: (typeof LEVELS)[number], gap: number, down = false) => new Pack(LEVEL[level], 4, random(1)).ride(0, gap, 30, 2, down, DT);

describe('pack', () => {
  it('puts rivals both ahead of the player and behind', () => {
    for (const n of RIVAL_COUNTS) {
      const { want } = new Pack(LEVEL.medium, n, random(1));
      expect(want).toHaveLength(n);
      expect(want.filter((w) => w > 0)).toHaveLength(n / 2);
    }
  });

  it('rides harder when behind its place and waits when far ahead', () => {
    for (const level of LEVELS.filter((l) => !LEVEL[l].own)) {
      expect(ride(level, -4).pace).toBeGreaterThan(ride(level, 4).pace);
      expect(ride(level, -4).cruise).toBe(1);
      expect(ride(level, 20).cruise).toBeLessThan(0.6);
      expect(ride(level, 60).cruise).toBeLessThan(0.3);
      for (const gap of [-60, 0, 60]) { const { pace } = ride(level, gap); expect(pace).toBeGreaterThanOrEqual(LEVEL[level].pace[0]); expect(pace).toBeLessThanOrEqual(LEVEL[level].pace[1]); }
    }
  });

  it('races for itself on hard: as quick wherever the player is', () => {
    for (const gap of [-4, 1.5, 20]) expect(ride('hard', gap, true)).toEqual(ride('hard', 0));
  });
  it('slows down for a player who has crashed, unless it is behind them', () => {
    for (const level of LEVELS.filter((l) => !LEVEL[l].own)) {
      expect(ride(level, 1.5, true).cruise).toBeLessThanOrEqual(0.6);
      expect(ride(level, -1.5, true).cruise).toBe(1);
    }
  });

  it('gets quicker, less patient and more careful with the level', () => {
    const [easy, medium, hard] = LEVELS.map((l) => LEVEL[l]);
    for (const [a, b] of [[easy, medium], [medium, hard]]) {
      expect(b.pace[1]).toBeGreaterThan(a.pace[1]);
      expect(b.wait[0]).toBeGreaterThan(a.wait[0]);
      expect(b.slips).toBeLessThan(a.slips);
      expect(b.finish).toBeGreaterThan(a.finish);
    }
  });
});
