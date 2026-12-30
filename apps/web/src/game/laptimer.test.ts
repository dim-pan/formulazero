import { describe, expect, it } from 'vitest';
import { formatLap, LapTimer } from './laptimer';

const L = 3000;

/** Drive at constant speed v from s0 for `seconds`, sampling at dt. */
function drive(timer: LapTimer, s0: number, v: number, seconds: number, dt = 1 / 60, t0 = 0) {
  let t = t0;
  for (let i = 0; i <= Math.round(seconds / dt); i++) {
    t = t0 + i * dt;
    timer.update((((s0 + v * (t - t0)) % L) + L) % L, t);
  }
  return t;
}

describe('LapTimer', () => {
  it('times a lap and its sectors exactly despite coarse frames', () => {
    const timer = new LapTimer(L);
    // Start 150 m before the line at 50 m/s: line at t = 3 s, lap = 60 s.
    drive(timer, L - 150, 50, 70);
    expect(timer.lap).toBe(2);
    expect(timer.lastLap).toBeCloseTo(60, 6);
    timer.sessionBest!.sectors.forEach((s) => expect(s).toBeCloseTo(20, 6));
  });

  it('treats the run to the first line crossing as an out lap', () => {
    const timer = new LapTimer(L);
    drive(timer, L - 150, 50, 2);
    expect(timer.lap).toBe(0);
    expect(timer.current(2)).toBeNull();
  });

  it('reports a live delta against the best lap', () => {
    const timer = new LapTimer(L);
    const t = drive(timer, L - 150, 50, 64); // one 60 s lap done, 1 s into the next
    expect(timer.delta(50, t)).toBeCloseTo(0, 1);
    // A slower second lap shows a positive delta.
    const t2 = drive(timer, (50 * (t - 3)) % L, 40, 10, 1 / 60, t);
    expect(timer.delta(((50 * (t - 3)) % L) + 400, t2)).toBeGreaterThan(1);
  });

  it('marks faster sectors as personal bests and slower ones as slower', () => {
    const timer = new LapTimer(L);
    let t = drive(timer, L - 150, 50, 63.5); // first lap at 50 m/s
    t = drive(timer, (50 * (t - 3)) % L, 40, 60, 1 / 60, t); // slower next lap, still inside it
    expect(timer.sectorStatus.filter((x) => x === 'slower').length).toBeGreaterThan(0);
  });

  it('counts laps finished after a reset, when sim time starts again from 0', () => {
    const timer = new LapTimer(L);
    drive(timer, L - 150, 50, 130); // two 60 s laps
    expect(timer.lapsDone).toBe(2);
    timer.reset();
    drive(timer, L - 150, 60, 55); // one faster 50 s lap, finishing at a lower sim time than before
    expect(timer.lapsDone).toBe(3);
    expect(timer.allTimeBest!.time).toBeCloseTo(50, 6);
  });

  it('ignores reversing over the line', () => {
    const timer = new LapTimer(L);
    drive(timer, 100, -20, 10);
    expect(timer.lap).toBe(0);
  });

  it('formats lap times', () => {
    expect(formatLap(81.786)).toBe('1:21.786');
    expect(formatLap(null)).toBe('-:--.---');
  });
});

describe('LapTimer rewind', () => {
  it('restores the lap state and invalidates the lap so it cannot set a best', () => {
    const timer = new LapTimer(L);
    let t = drive(timer, L - 150, 50, 63.5); // first valid lap: 60 s best
    const snap = timer.snapshot();
    t = drive(timer, (50 * (t - 3)) % L, 50, 5, 1 / 60, t);
    timer.restore(snap);
    timer.invalidate();
    // Finish the lap much faster than possible; an invalid lap must not become the best.
    drive(timer, (timer.prevS ?? 0), 200, 20, 1 / 60, timer.prevT);
    expect(timer.allTimeBest!.time).toBeCloseTo(60, 3);
  });
});

describe('LapTimer track limits', () => {
  it('deletes the lap, and the next one too when the cut launched it', () => {
    const timer = new LapTimer(L);
    let t = drive(timer, L - 150, 50, 10); // on lap 1
    timer.invalidate('limits');
    expect(timer.why).toBe('limits');
    timer.nextInvalid = true; // cut the last corner
    t = drive(timer, (50 * (t - 3)) % L, 50, 55, 1 / 60, t); // finish lap 1
    expect(timer.lastLapValid).toBe(false);
    expect(timer.lastLapWhy).toBe('limits');
    expect(timer.valid).toBe(false); // lap 2 starts deleted
    drive(timer, (50 * (t - 3)) % L, 50, 61, 1 / 60, t); // finish lap 2, lap 3 is clean
    expect(timer.lastLapValid).toBe(false);
    expect(timer.valid).toBe(true);
    expect(timer.allTimeBest).toBeNull();
  });

  it('a lap deleted for track limits stays so until the next clean one starts, and the out lap never is', () => {
    const timer = new LapTimer(L);
    let t = drive(timer, L - 150, 50, 2);
    timer.invalidate('limits');
    expect(timer.deletedByLimits).toBe(false); // out lap
    t = drive(timer, L - 50, 50, 5, 1 / 60, t);
    expect(timer.deletedByLimits).toBe(false);
    timer.invalidate('limits');
    expect(timer.deletedByLimits).toBe(true);
    drive(timer, 200, 50, 58, 1 / 60, t); // over the line
    expect(timer.lap).toBe(2);
    expect(timer.deletedByLimits).toBe(false);
  });

  it('a rewound lap does not count as deleted for track limits, but a lap launched by a cut does', () => {
    const timer = new LapTimer(L);
    let t = drive(timer, L - 150, 50, 10); // on lap 1
    timer.invalidate('limits');
    timer.invalidate('rewind');
    expect(timer.valid).toBe(false);
    expect(timer.deletedByLimits).toBe(false);
    timer.nextInvalid = true;
    t = drive(timer, 350, 50, 55, 1 / 60, t);
    expect(timer.lap).toBe(2);
    expect(timer.deletedByLimits).toBe(true);
  });

  it('a barrier hit deletes the lap like track limits, and names itself on the lap it launched too', () => {
    const timer = new LapTimer(L);
    const t = drive(timer, L - 150, 50, 10); // on lap 1
    timer.invalidate('barrier');
    timer.nextInvalid = true;
    timer.nextWhy = 'barrier';
    expect(timer.deletedByLimits).toBe(true);
    drive(timer, 350, 50, 55, 1 / 60, t);
    expect(timer.lastLapWhy).toBe('barrier');
    expect(timer.why).toBe('barrier');
    expect(timer.deletedByLimits).toBe(true);
  });

  it('a rewind is the reason shown over track limits, and the out lap is never deleted', () => {
    const timer = new LapTimer(L);
    drive(timer, L - 150, 50, 2);
    timer.invalidate('limits');
    expect(timer.valid).toBe(true);
    drive(timer, L - 50, 50, 5, 1 / 60, 2);
    timer.invalidate('limits');
    timer.invalidate('rewind');
    timer.invalidate('limits');
    expect(timer.why).toBe('rewind');
  });
});
