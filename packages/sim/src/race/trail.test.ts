import { describe, expect, it } from 'vitest';
import { Trail } from './trail';

const DT = 0.01, place = (progress: number, d = 0) => ({ s: progress, d, progress });
/** Drives on at 50 m/s from `from` for `s` seconds. */
const go = (t: Trail, from: number, s: number, fine: boolean) => { let p = from; for (let k = 0; k < Math.round(s / DT); k++) { p += 50 * DT; t.note(place(p, fine ? 1 : 9), fine, DT); } return p; };

describe('where the reset key puts the player', () => {
  it('is where they lost it, not where they slid to', () => {
    const t = new Trail();
    t.clear(place(0));
    const lost = go(t, 0, 5, true), end = go(t, lost, 1.5, false);
    expect(end).toBeGreaterThan(lost + 70);
    expect(t.back(place(end, 9)).progress).toBeCloseTo(lost, 0);
    expect(t.back(place(end, 9)).d).toBe(1);
  });

  it('stays the accident while they gather themselves up, and is over after some driving', () => {
    const t = new Trail();
    t.clear(place(0));
    const lost = go(t, 0, 5, true), wobble = go(t, go(t, lost, 1, false), 0.5, true);
    expect(t.back(place(wobble)).progress).toBeCloseTo(lost, 0);
    const on = go(t, wobble, 4, true);
    expect(t.back(place(on)).progress).toBe(on);
  });

  it('is never further on than they are', () => {
    const t = new Trail();
    t.clear(place(0));
    const lost = go(t, 0, 5, true);
    t.note(place(lost - 30, 9), false, DT); // knocked back by the wall
    expect(t.back(place(lost - 30, 9)).progress).toBe(lost - 30);
  });
});
