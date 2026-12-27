import { describe, expect, it } from 'vitest';
import { ClockSync } from './clock';
import { fromF16, toF16 } from './f16';
import { MAX_EXTRAPOLATE_MS, MAX_PREDICT_MS, SnapshotBuffer } from './interp';
import { decodeBinary, encodeSnap, encodeState, parseClientMessage } from './messages';
import { packQuat, quatAngle, unpackQuat, type Quat } from './quat';
import { SNAPSHOT_BYTES, type CarSnapshot } from './snapshot';

// Deterministic pseudo-random numbers so the network tests are repeatable.
function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const yaw = (a: number): Quat => ({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) });

function snapshot(over: Partial<CarSnapshot> = {}): CarSnapshot {
  return {
    t: 123456, pos: { x: 1234.5, y: 12.25, z: -987.125 }, rot: yaw(0.7), vel: { x: 81.3, y: -0.4, z: -12.6 },
    steer: -0.12, throttle: 0.83, brake: 0, rpm: 11234, gear: 7, s: 4321.5, lap: 3,
    wheels: [0, 1, 2, 3].map((i) => ({ omega: 220 + i, compression: 0.012 + i * 0.001 })),
    aeroBlend: 1, flags: 5, acc: { x: -30, y: 0, z: 4 }, angVel: { x: 0, y: 0.35, z: 0 }, ...over,
  };
}

/** A car circling at constant speed: radius r m, speed v m/s. */
function onCircle(tMs: number, r = 200, v = 70): Pick<CarSnapshot, 'pos' | 'vel' | 'rot' | 'acc' | 'angVel'> {
  const w = v / r, a = (tMs / 1000) * w;
  return {
    pos: { x: r * Math.cos(a), y: 0, z: r * Math.sin(a) },
    vel: { x: -v * Math.sin(a), y: 0, z: v * Math.cos(a) },
    rot: yaw(-a - Math.PI / 2),
    acc: { x: -v * w * Math.cos(a), y: 0, z: -v * w * Math.sin(a) }, // centripetal
    angVel: { x: 0, y: -w, z: 0 },
  };
}

describe('half floats', () => {
  it('keep velocities and wheel speeds to about 3 significant digits', () => {
    for (const x of [0, 1, -1, 0.5, 81.3, -12.6, 220.7, 1e-3, 3000]) {
      expect(Math.abs(fromF16(toF16(x)) - x)).toBeLessThanOrEqual(Math.abs(x) * 1e-3 + 1e-6);
    }
    expect(fromF16(toF16(1e6))).toBe(Infinity);
  });
});

describe('quaternion packing', () => {
  it('round-trips any rotation within 0.25 degrees (under 2 cm across a 5 m car)', () => {
    const r = rng(1);
    let worst = 0;
    for (let i = 0; i < 2000; i++) {
      const q = { x: r() * 2 - 1, y: r() * 2 - 1, z: r() * 2 - 1, w: r() * 2 - 1 };
      const l = Math.hypot(q.x, q.y, q.z, q.w);
      const n = { x: q.x / l, y: q.y / l, z: q.z / l, w: q.w / l };
      worst = Math.max(worst, quatAngle(n, unpackQuat(packQuat(n))));
    }
    expect(worst * 180 / Math.PI).toBeLessThan(0.25);
  });
});

describe('snapshot codec', () => {
  it('round-trips a car state within quantisation limits', () => {
    const s = snapshot();
    const m = decodeBinary(encodeState(s));
    expect(m?.type).toBe('state');
    const d = (m as { snap: CarSnapshot }).snap;
    expect(d.t).toBe(s.t);
    expect(d.pos).toEqual({ x: 1234.5, y: 12.25, z: -987.125 }); // exact in f32
    expect(quatAngle(d.rot, s.rot)).toBeLessThan(0.004);
    expect(d.vel.x).toBeCloseTo(81.3, 1);
    expect(d.steer).toBeCloseTo(-0.12, 2);
    expect(d.throttle).toBeCloseTo(0.83, 2);
    expect([d.rpm, d.gear, d.lap, d.flags]).toEqual([11234, 7, 3, 5]);
    expect(d.s).toBeCloseTo(4321.5, 3);
    expect(d.wheels[3].omega).toBeCloseTo(223, 0);
    expect(d.wheels[3].compression).toBeCloseTo(0.015, 3);
  });

  it('batches several cars into one snap and relays raw bytes unchanged', () => {
    const a = new Uint8Array(encodeState(snapshot({ gear: 3 }))).subarray(1);
    const b = new Uint8Array(encodeState(snapshot({ gear: -1, lap: 0 }))).subarray(1);
    const buf = encodeSnap(987654, [{ slot: 2, bytes: a }, { slot: 11, bytes: b }]);
    expect(buf.byteLength).toBe(6 + 2 * (1 + SNAPSHOT_BYTES));
    const m = decodeBinary(buf);
    expect(m?.type === 'snap' && m.t).toBe(987654);
    expect(m?.type === 'snap' && m.cars.map((c) => [c.slot, c.snap.gear])).toEqual([[2, 3], [11, -1]]);
  });

  it('rejects truncated or unknown frames', () => {
    expect(decodeBinary(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(decodeBinary(new Uint8Array([9]))).toBeNull();
    expect(decodeBinary(new Uint8Array(encodeSnap(1, [])).subarray(0, 5))).toBeNull();
  });

  it('parses only well-formed control messages', () => {
    expect(parseClientMessage('{"type":"ping","t0":12.5}')).toEqual({ type: 'ping', t0: 12.5 });
    expect(parseClientMessage('{"type":"limits","x":1}')).toEqual({ type: 'limits' });
    expect(parseClientMessage('{"type":"limits","cancel":true}')).toEqual({ type: 'limits', cancel: true });
    expect(parseClientMessage('{"type":"limits","cut":true}')).toEqual({ type: 'limits', cut: true });
    expect(parseClientMessage('{"type":"hello","jwt":"x","room":"ABCDEF","track":"t"}')).toBeNull(); // no versions
    expect(parseClientMessage('not json')).toBeNull();
    expect(parseClientMessage('{"type":"admin"}')).toBeNull();
  });
});

describe('clock sync', () => {
  it('converges within a few ms of the server clock under jittery, asymmetric delay', () => {
    const r = rng(7);
    const trueOffset = 5_000_123; // server clock minus local clock
    const clock = new ClockSync();
    let local = 1000;
    for (let i = 0; i < 20; i++) {
      const up = 25 + r() * 60, down = 25 + r() * 60 + (r() < 0.2 ? 150 : 0); // occasional queueing spike
      const tServer = local + up + trueOffset;
      clock.add(local, tServer, local + up + down);
      local += 2000;
    }
    expect(Math.abs(clock.offset - trueOffset)).toBeLessThan(25);
    expect(clock.rtt).toBeGreaterThan(50);
  });

  it('ignores a one-off slow ping, but follows a connection that stays slow', () => {
    const clock = new ClockSync();
    for (let i = 0; i < 8; i++) clock.add(i * 100, i * 100 + 1000 + 20, i * 100 + 40);
    clock.add(900, 900 + 1000 + 200, 900 + 400); // a stall: 400 ms once
    expect(clock.rtt).toBeLessThan(60);
    for (let i = 10; i < 30; i++) clock.add(i * 100, i * 100 + 1000 + 150, i * 100 + 300); // now 300 ms for good
    expect(clock.rtt).toBeGreaterThan(250);
  });

  it('recovers from a slow first ping within its warm-up instead of slewing for minutes', () => {
    const clock = new ClockSync();
    const trueOffset = 1000;
    clock.add(0, 0 + 80 + trueOffset, 100); // first ping: 80 ms up, 20 down (estimate 30 ms off)
    expect(clock.warm).toBe(false);
    for (let i = 1; i < 16; i++) clock.add(i * 250, i * 250 + 20 + trueOffset, i * 250 + 40);
    expect(clock.warm).toBe(true);
    expect(Math.abs(clock.offset - trueOffset)).toBeLessThan(1);
  });

  it('snaps to a large clock jump instead of slewing for minutes', () => {
    const clock = new ClockSync(4);
    for (let i = 0; i < 4; i++) clock.add(i * 100, i * 100 + 10, i * 100 + 20);
    for (let i = 4; i < 12; i++) clock.add(i * 100, i * 100 + 60_000, i * 100 + 20);
    expect(Math.abs(clock.offset - 59_990)).toBeLessThan(1);
  });
});

describe('remote car interpolation', () => {
  // 30 Hz snapshots over a lossy, jittery link, sampled 100 ms behind.
  const DELAY_MS = 100;
  function run(loss: number, jitterMs: number) {
    const r = rng(42);
    const buf = new SnapshotBuffer();
    const arrivals: { at: number; s: CarSnapshot }[] = [];
    for (let t = 0; t < 5000; t += 1000 / 30) {
      if (r() < loss) continue;
      arrivals.push({ at: t + 40 + r() * jitterMs, s: snapshot({ t: Math.round(t), ...onCircle(Math.round(t)) }) });
    }
    arrivals.sort((a, b) => a.at - b.at);
    let worst = 0, k = 0;
    for (let now = 500; now < 5000; now += 16.7) {
      while (k < arrivals.length && arrivals[k].at <= now) buf.push(arrivals[k++].s);
      const t = now - DELAY_MS;
      const got = buf.sample(t)!;
      const want = onCircle(t);
      worst = Math.max(worst, Math.hypot(got.pos.x - want.pos.x, got.pos.z - want.pos.z));
    }
    return worst;
  }

  it('tracks a 70 m/s car on a 200 m radius to within 15 cm with jitter', () => {
    expect(run(0, 30)).toBeLessThan(0.15);
  });

  it('stays within 40 cm with 5 % packet loss', () => {
    expect(run(0.05, 30)).toBeLessThan(0.4);
  });

  it('dead-reckons along the arc past the newest snapshot, then marks the car stale', () => {
    const buf = new SnapshotBuffer();
    for (const t of [0, 33, 67, 100]) buf.push(snapshot({ t, ...onCircle(t) }));
    const ahead = buf.sample(200)!;
    const want = onCircle(200);
    expect(ahead.extrapolatedMs).toBe(100);
    expect(Math.hypot(ahead.pos.x - want.pos.x, ahead.pos.z - want.pos.z)).toBeLessThan(1.5); // straight-line guess on a curve
    expect(quatAngle(ahead.rot, want.rot)).toBeLessThan(0.02); // keeps yawing
    const late = buf.sample(100 + MAX_EXTRAPOLATE_MS + 50)!;
    expect(late.stale).toBe(true);
    expect(late.extrapolatedMs).toBe(MAX_EXTRAPOLATE_MS + 50); // stale, but still moving rather than frozen
    expect(buf.sample(100 + MAX_PREDICT_MS + 500)!.extrapolatedMs).toBe(MAX_PREDICT_MS); // then it stops
  });

  it('ignores duplicate and out-of-order snapshots', () => {
    const buf = new SnapshotBuffer();
    buf.push(snapshot({ t: 100 }));
    buf.push(snapshot({ t: 50 }));
    buf.push(snapshot({ t: 100 }));
    expect(buf.newest?.t).toBe(100);
  });
});
