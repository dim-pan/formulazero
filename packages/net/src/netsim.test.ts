import { describe, expect, it } from 'vitest';
import { MAX_EXTRAPOLATE_MS, SnapshotBuffer } from './interp';
import { LagLine, parseNetSim, type NetSim } from './netsim';
import type { CarSnapshot } from './snapshot';

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** A fake clock and timer queue so delays run instantly and in order. */
function fakeTime() {
  let t = 0;
  const q: { at: number; fn: () => void }[] = [];
  return {
    now: () => t,
    schedule: (fn: () => void, ms: number) => { q.push({ at: t + ms, fn }); },
    advance(to: number) {
      q.sort((a, b) => a.at - b.at);
      while (q.length && q[0].at <= to) { const e = q.shift()!; t = e.at; e.fn(); }
      t = to;
    },
  };
}

describe('lag simulator settings', () => {
  it('reads latency, loss % and optional jitter from the URL value', () => {
    expect(parseNetSim('150,5')).toEqual({ latencyMs: 150, jitterMs: 37.5, loss: 0.05 });
    expect(parseNetSim('80,0,10')).toEqual({ latencyMs: 80, jitterMs: 10, loss: 0 });
    expect(parseNetSim('200')).toEqual({ latencyMs: 200, jitterMs: 50, loss: 0 });
    expect(parseNetSim('')).toBeNull();
    expect(parseNetSim('fast')).toBeNull();
  });
});

describe('lag line', () => {
  it('delays messages by latency +- jitter and drops about the set share of car states', () => {
    const time = fakeTime();
    const line = new LagLine({ latencyMs: 100, jitterMs: 40, loss: 0.1 }, time.now, time.schedule, rng(3));
    const delays: number[] = [];
    for (let i = 0; i < 2000; i++) {
      const sent = i;
      time.advance(i);
      line.send(() => delays.push(time.now() - sent), false);
    }
    time.advance(5000);
    expect(delays.length / 2000).toBeGreaterThan(0.87);
    expect(delays.length / 2000).toBeLessThan(0.93);
    expect(Math.min(...delays)).toBeGreaterThanOrEqual(80);
    expect(Math.max(...delays)).toBeLessThanOrEqual(120);
  });

  it('never drops or reorders reliable messages', () => {
    const time = fakeTime();
    const line = new LagLine({ latencyMs: 100, jitterMs: 80, loss: 0.5 }, time.now, time.schedule, rng(9));
    const got: number[] = [];
    for (let i = 0; i < 300; i++) { time.advance(i * 5); line.send(() => got.push(i), true); }
    time.advance(10_000);
    expect(got).toEqual([...Array(300).keys()]);
  });
});

// How far off a remote car is when predicted to the present (contact rooms) over a lagged link. These are the
// numbers the ghosting threshold and contact feel depend on; a change that makes them worse should fail here.
describe('present-time prediction over a lagged link', () => {
  /** A car on a 200 m radius at 70 m/s (a fast sweeper), sending at 30 Hz. */
  const onCircle = (tMs: number) => {
    const r = 200, v = 70, a = (tMs / 1000) * (v / r);
    return { pos: { x: r * Math.cos(a), y: 0, z: r * Math.sin(a) }, vel: { x: -v * Math.sin(a), y: 0, z: v * Math.cos(a) } };
  };
  const snap = (t: number): CarSnapshot => ({
    t, ...onCircle(t), rot: { x: 0, y: 0, z: 0, w: 1 }, steer: 0, throttle: 1, brake: 0, rpm: 0, gear: 7, s: 0, lap: 0,
    wheels: [], aeroBlend: 0, flags: 0, acc: { x: 0, y: 0, z: 0 }, angVel: { x: 0, y: 0, z: 0 },
  });

  function worstError(sim: NetSim): { p95: number; worst: number; staleShare: number } {
    const time = fakeTime();
    const line = new LagLine(sim, time.now, time.schedule, rng(11));
    const buf = new SnapshotBuffer();
    const errs: number[] = [];
    let stale = 0, samples = 0;
    let nextSend = 0;
    for (let now = 0; now < 8000; now += 4) {
      time.advance(now);
      if (now >= nextSend) {
        const ts = Math.round(nextSend);
        line.send(() => buf.push(snap(ts)), false);
        nextSend += 1000 / 30;
      }
      if (now < 1000 || now % 16 !== 0) continue;
      const got = buf.sample(now);
      samples++;
      if (got?.stale) stale++;
      if (!got || got.stale) continue;
      const want = onCircle(now);
      errs.push(Math.hypot(got.pos.x - want.pos.x, got.pos.z - want.pos.z));
    }
    errs.sort((a, b) => a - b);
    const p95 = errs[Math.floor(errs.length * 0.95)] ?? 0, worst = errs[errs.length - 1] ?? 0;
    console.log(`netsim ${sim.latencyMs} ms each way, ${sim.loss * 100} % loss: prediction error p95 ${p95.toFixed(2)} m, worst ${worst.toFixed(2)} m, stale ${Math.round((stale / samples) * 100)} %`);
    return { p95, worst, staleShare: stale / samples };
  }

  // Measured: 0.05 m, 0.24 m and 0.73 m p95 (a steady sweeper; braking and kerbs make real errors larger).
  it('is a few centimetres at a good connection (30 ms each way)', () => {
    expect(worstError({ latencyMs: 30, jitterMs: 10, loss: 0 }).p95).toBeLessThan(0.15);
  });

  it('stays well under a metre at 90 ms each way with 5 % loss (the ghosting limit is 180 ms ping)', () => {
    const e = worstError({ latencyMs: 90, jitterMs: 30, loss: 0.05 });
    expect(e.p95).toBeLessThan(0.6);
  });

  it('flags a long gap as stale (no contact) rather than trusting the guess', () => {
    expect(MAX_EXTRAPOLATE_MS).toBeLessThanOrEqual(300);
    const e = worstError({ latencyMs: 400, jitterMs: 60, loss: 0.1 });
    expect(e.staleShare).toBeGreaterThan(0.9); // data 400 ms old is past the cap: flagged stale
  });
});
