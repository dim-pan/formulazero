import { describe, expect, it } from 'vitest';
import { SnapshotBuffer, predict } from './interp';
import { LagLine } from './netsim';
import { DecaySmoother } from './smooth';
import type { CarSnapshot, Vec3 } from './snapshot';

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const base = (over: Partial<CarSnapshot>): CarSnapshot => ({
  t: 0, pos: { x: 0, y: 0, z: 0 }, rot: { x: 0, y: 0, z: 0, w: 1 }, vel: { x: 0, y: 0, z: 0 }, steer: 0, throttle: 0, brake: 0,
  rpm: 0, gear: 5, s: 0, lap: 0, wheels: [], aeroBlend: 0, flags: 0, acc: { x: 0, y: 0, z: 0 }, angVel: { x: 0, y: 0, z: 0 }, ...over,
});

/** A lap-like path: 2 s at 80 m/s, then braking at 4 g, then a 120 m radius corner at the slower speed. */
function truth(tMs: number): { pos: Vec3; vel: Vec3; acc: Vec3; yawRate: number } {
  const t = tMs / 1000, v0 = 80, a = 40, tb = 0.9, v1 = v0 - a * tb;
  if (t < 2) return { pos: { x: v0 * t, y: 0, z: 0 }, vel: { x: v0, y: 0, z: 0 }, acc: { x: 0, y: 0, z: 0 }, yawRate: 0 };
  const x2 = v0 * 2;
  if (t < 2 + tb) {
    const u = t - 2;
    return { pos: { x: x2 + v0 * u - (a * u * u) / 2, y: 0, z: 0 }, vel: { x: v0 - a * u, y: 0, z: 0 }, acc: { x: -a, y: 0, z: 0 }, yawRate: 0 };
  }
  const x3 = x2 + v0 * tb - (a * tb * tb) / 2, r = 120, w = v1 / r, ang = (t - 2 - tb) * w;
  // Turning toward +z (a left-hand bend seen from above with z south): centre at (x3, r).
  return {
    pos: { x: x3 + r * Math.sin(ang), y: 0, z: r - r * Math.cos(ang) },
    vel: { x: v1 * Math.cos(ang), y: 0, z: v1 * Math.sin(ang) },
    acc: { x: -v1 * w * Math.sin(ang), y: 0, z: v1 * w * Math.cos(ang) },
    yawRate: -w, // yaw about +y turns x toward -z, so a bend toward +z is negative
  };
}

const snapAt = (tMs: number, withMotion = true): CarSnapshot => {
  const g = truth(tMs);
  return base({ t: tMs, pos: g.pos, vel: g.vel, acc: withMotion ? g.acc : { x: 0, y: 0, z: 0 }, angVel: { x: 0, y: withMotion ? g.yawRate : 0, z: 0 } });
};

const dist = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);

describe('prediction with acceleration and turn rate', () => {
  it('follows a car under heavy braking far better than holding its speed', () => {
    const s = snapAt(2300);
    const want = truth(2400).pos;
    const withAcc = dist(predict(s, 0.1).pos, want);
    const without = dist(predict(snapAt(2300, false), 0.1).pos, want);
    expect(without).toBeGreaterThan(0.15);
    expect(withAcc).toBeLessThan(0.02);
  });

  it('follows a car through a corner far better than a straight line', () => {
    const s = snapAt(4000);
    const want = truth(4150).pos;
    const withTurn = dist(predict(s, 0.15).pos, want);
    const straight = dist(predict(snapAt(4000, false), 0.15).pos, want);
    expect(straight).toBeGreaterThan(0.15); // v^2 / r t^2 / 2 at 44 m/s, 120 m, 0.15 s
    expect(withTurn).toBeLessThan(0.05);
  });
});

describe('correction smoothing over a lagged link', () => {
  // 30 Hz snapshots over 90 ms each way with jitter and 5 % loss; drawn at 60 fps, predicted to the present.
  // Each snapshot's timestamp is off by up to +-12 ms (the sender's clock estimate), the main real source of jitter.
  function drive(smooth: boolean) {
    const r = rng(5);
    let clock = 0;
    const q: { at: number; fn: () => void }[] = [];
    const line = new LagLine({ latencyMs: 90, jitterMs: 60, loss: 0.05 }, () => clock, (fn, ms) => q.push({ at: clock + ms, fn }), r);
    const buf = new SnapshotBuffer();
    const sm = new DecaySmoother();
    let lastNewest: CarSnapshot | null = null;
    const drawn: Vec3[] = [];
    const errs: number[] = [];
    let nextSend = 0;
    for (let now = 0; now < 6000; now += 1000 / 60) {
      clock = now;
      while (nextSend <= now) {
        const ts = nextSend, stamped = Math.round(ts + (r() - 0.5) * 24);
        line.send(() => buf.push({ ...snapAt(ts), t: stamped }), false);
        nextSend += 1000 / 30;
      }
      q.sort((a, b) => a.at - b.at);
      while (q.length && q[0].at <= now) q.shift()!.fn();
      const s = buf.sample(now);
      if (!s || now < 500) continue;
      const before = lastNewest && lastNewest !== buf.newest ? predict(lastNewest, Math.min(1, (now - lastNewest.t) / 1000)) : undefined;
      lastNewest = buf.newest!;
      const pose = smooth ? sm.update(s, now, before) : s;
      drawn.push(pose.pos);
      errs.push(dist(pose.pos, truth(now).pos));
    }
    // Wobble: how far each frame's movement strays from a steady path (second difference of position).
    const wob: number[] = [];
    for (let i = 2; i < drawn.length; i++) {
      wob.push(Math.hypot(drawn[i].x - 2 * drawn[i - 1].x + drawn[i - 2].x, drawn[i].z - 2 * drawn[i - 1].z + drawn[i - 2].z));
    }
    wob.sort((a, b) => a - b);
    errs.sort((a, b) => a - b);
    return { wobble: wob[Math.floor(wob.length * 0.99)], p95: errs[Math.floor(errs.length * 0.95)] };
  }

  it('removes the frame-to-frame wobble of raw corrections and stays on the true path', () => {
    const raw = drive(false), smoothed = drive(true);
    console.log(`wobble raw ${raw.wobble.toFixed(3)} m, smoothed ${smoothed.wobble.toFixed(3)} m; error p95 raw ${raw.p95.toFixed(2)} m, smoothed ${smoothed.p95.toFixed(2)} m`);
    expect(smoothed.wobble).toBeLessThan(raw.wobble * 0.5);
    expect(smoothed.p95).toBeLessThan(raw.p95);
  });
});

describe('present-time smoothing on a direct link (60 Hz, ~20 ms each way)', () => {
  function drive(kind: 'raw' | 'decay') {
    const r = rng(9);
    let clock = 0;
    const q: { at: number; fn: () => void }[] = [];
    const line = new LagLine({ latencyMs: 20, jitterMs: 20, loss: 0.02 }, () => clock, (fn, ms) => q.push({ at: clock + ms, fn }), r);
    const buf = new SnapshotBuffer();
    const decay = new DecaySmoother();
    let lastNewest: CarSnapshot | null = null;
    const drawn: Vec3[] = [], errs: number[] = [];
    let nextSend = 0;
    for (let now = 0; now < 6000; now += 1000 / 60) {
      clock = now;
      while (nextSend <= now) {
        const ts = nextSend, stamped = Math.round(ts + (r() - 0.5) * 6); // stamps good to +-3 ms
        line.send(() => buf.push({ ...snapAt(ts), t: stamped }), false);
        nextSend += 1000 / 60;
      }
      q.sort((a, b) => a.at - b.at);
      while (q.length && q[0].at <= now) q.shift()!.fn();
      const s = buf.sample(now); // drawn where the car is now
      if (!s || now < 500) continue;
      const before = lastNewest && lastNewest !== buf.newest ? predict(lastNewest, Math.min(0.15, (now - lastNewest.t) / 1000)) : undefined;
      lastNewest = buf.newest!;
      const pose = kind === 'raw' ? s : decay.update(s, now, before);
      drawn.push(pose.pos);
      errs.push(dist(pose.pos, truth(now).pos));
    }
    const wob: number[] = [];
    for (let i = 2; i < drawn.length; i++) wob.push(Math.hypot(drawn[i].x - 2 * drawn[i - 1].x + drawn[i - 2].x, drawn[i].z - 2 * drawn[i - 1].z + drawn[i - 2].z));
    wob.sort((a, b) => a - b);
    errs.sort((a, b) => a - b);
    return { wobble: wob[Math.floor(wob.length * 0.99)], p95: errs[Math.floor(errs.length * 0.95)] };
  }

  it('error decay removes the wobble and stays close to the true position', () => {
    const raw = drive('raw'), decay = drive('decay');
    for (const [k, v] of Object.entries({ raw, decay })) console.log(`${k}: wobble p99 ${(v.wobble * 100).toFixed(1)} cm/frame^2, error p95 ${(v.p95 * 100).toFixed(1)} cm`);
    expect(decay.wobble).toBeLessThan(raw.wobble * 0.5);
    expect(decay.p95).toBeLessThan(raw.p95);
  });
});
