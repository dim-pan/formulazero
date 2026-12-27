import { describe, expect, it } from 'vitest';
import { ClockShift, SHIFT_GLIDE } from './shift';

let seed = 5;
const r = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
/** One way 40 ms plus 0-10 ms jitter. */
const trip = () => 40 + r() * 10;

/** Feeds 60 Hz updates from a sender whose clock is `skew` ms off ours; returns mapped - true event time per update. */
function run(c: ClockShift, from: number, to: number, skew: (event: number) => number, rtt = true): number[] {
  const errs: number[] = [];
  for (let event = from; event < to; event += 1000 / 60) {
    if (rtt && Math.floor(event / 2000) !== Math.floor((event - 1000 / 60) / 2000)) c.observeRtt(event, trip() + trip());
    errs.push(c.map(event + skew(event), event + trip()) - event);
  }
  return errs;
}

describe('clock shift', () => {
  it('maps a sender 300 ms off onto our clock, steady despite noisy round-trip readings', () => {
    const c = new ClockShift();
    const late = run(c, 0, 60_000, () => 300).slice(60 * 10);
    expect(Math.max(...late.map(Math.abs))).toBeLessThan(6); // within a few ms of the true moment
    expect(Math.max(...late) - Math.min(...late)).toBeLessThan(3); // and it barely moves (no surge)
  });

  it('takes the first round trip at once, even after its warm-up', () => {
    const c = new ClockShift();
    const before = run(c, 0, 10_000, () => 0, false);
    expect(before[before.length - 1]).toBeGreaterThan(35); // no round trip yet: a whole one-way trip off
    c.observeRtt(10_000, 80);
    expect(Math.abs(c.map(10_020, 10_020 + trip()) - 10_020)).toBeLessThan(2);
  });

  it('slides at most SHIFT_GLIDE after warm-up when the sender clock steps', () => {
    const c = new ClockShift();
    run(c, 0, 20_000, () => 0);
    const after = run(c, 20_000, 21_000, () => 50); // the sender's clock jumps 50 ms
    expect(after[after.length - 1] - after[0]).toBeLessThan(1000 * SHIFT_GLIDE + 1);
  });

  it('starts over when the sender reloads (its clock restarts near zero)', () => {
    const c = new ClockShift();
    for (let i = 0; i < 300; i++) c.map(600_000 + i * 16, 1_000_000 + i * 16 + 40); // an old page, 10 minutes in
    const at = 1_000_000 + 300 * 16 + 2000; // reloaded 2 s later: stamps start again from ~1 s
    const mapped = c.map(1000, at + 40);
    expect(Math.abs(mapped - at)).toBeLessThan(60); // its update is placed now, not 10 minutes ago
  });
});
