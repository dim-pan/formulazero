import { describe, expect, it } from 'vitest';
import { ARRIVAL_WINDOW_MS, Arrivals, MIN_HISTORY_MS } from './arrivals';

describe('arrivals', () => {
  it('has no estimate until the history is long enough', () => {
    let t = 0;
    const a = new Arrivals(() => t);
    a.add('u1');
    t = MIN_HISTORY_MS - 1;
    expect(a.waitS()).toBeNull();
  });

  it('averages the gap between distinct drivers over the window, counting a returning driver once', () => {
    let t = 0;
    const a = new Arrivals(() => t);
    for (let i = 0; i < 6; i++) { t = i * 5 * 60_000; a.add(`u${i}`); a.add(`u${i}`); }
    t = 30 * 60_000;
    expect(a.waitS()).toBe(300); // 6 drivers in 30 min
    t = ARRIVAL_WINDOW_MS + 12 * 60_000; // the first three have aged out
    expect(a.waitS()).toBe(1200);
  });

  it('with nobody arriving, says at least twice the span', () => {
    let t = 0;
    const a = new Arrivals(() => t);
    t = 20 * 60_000;
    expect(a.waitS()).toBe(2400);
  });
});
