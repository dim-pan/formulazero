// Per-car buffer of received snapshots, sampled at any server time: Hermite between snapshots, capped
// second-order dead reckoning past the newest one (velocity, acceleration, angular velocity).
import { slerp, type Quat } from './quat';
import type { CarSnapshot, Vec3 } from './snapshot';

/** Predicted this far past the newest snapshot with confidence; beyond it the car counts as stale. */
export const MAX_EXTRAPOLATE_MS = 300;
/**
 * A stale car keeps moving (constant speed and yaw rate) up to this far before it stops: freezing at speed puts it
 * tens of metres behind and then jumps it forward. By then it is a ghost (no contact), so a guess is harmless.
 */
export const MAX_PREDICT_MS = 1000;

export interface Sampled extends CarSnapshot {
  /** How far past the newest snapshot this was predicted, ms (0 when interpolated). */
  extrapolatedMs: number;
  /** No snapshot for longer than MAX_EXTRAPOLATE_MS. */
  stale: boolean;
}

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

/** Cubic Hermite on position using the velocities at both ends; dt in seconds. */
function hermite(p0: Vec3, v0: Vec3, p1: Vec3, v1: Vec3, dt: number, u: number): Vec3 {
  const u2 = u * u, u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
  return {
    x: h00 * p0.x + h10 * dt * v0.x + h01 * p1.x + h11 * dt * v1.x,
    y: h00 * p0.y + h10 * dt * v0.y + h01 * p1.y + h11 * dt * v1.y,
    z: h00 * p0.z + h10 * dt * v0.z + h01 * p1.z + h11 * dt * v1.z,
  };
}

export class SnapshotBuffer {
  private buf: CarSnapshot[] = [];

  constructor(private readonly keepMs = 1000) {}

  /** Adds a snapshot; drops duplicates and ones older than the newest (out of order). */
  push(s: CarSnapshot): void {
    const last = this.buf[this.buf.length - 1];
    if (last && s.t <= last.t) return;
    this.buf.push(s);
    while (this.buf.length > 2 && this.buf[0].t < s.t - this.keepMs) this.buf.shift();
  }

  get newest(): CarSnapshot | undefined { return this.buf[this.buf.length - 1]; }
  clear(): void { this.buf = []; }

  /** The car at server time t, or null before any snapshot arrived. */
  sample(t: number): Sampled | null {
    const b = this.buf;
    if (!b.length) return null;
    const last = b[b.length - 1];
    if (t <= b[0].t) return { ...b[0], t, extrapolatedMs: 0, stale: false };
    if (t >= last.t) return this.extrapolate(t);
    let i = b.length - 2;
    while (i > 0 && b[i].t > t) i--;
    const a = b[i], c = b[i + 1];
    const u = (t - a.t) / (c.t - a.t);
    return { ...blend(a, c, u), t, extrapolatedMs: 0, stale: false };
  }

  private extrapolate(t: number): Sampled {
    const b = this.buf;
    const last = b[b.length - 1];
    const ms = Math.min(t - last.t, MAX_PREDICT_MS);
    return { ...predict(last, ms / 1000), t, extrapolatedMs: ms, stale: t - last.t > MAX_EXTRAPOLATE_MS };
  }
}

/**
 * Where a car will be dt seconds after a snapshot: keeps braking or accelerating as it was (acceleration held
 * for at most 0.15 s, since drivers change pedals often) and keeps turning at its yaw rate. Pitch, roll and height
 * are not carried forward: they flicker with the suspension and kerbs, and predicting them tilts and lifts the car.
 */
export function predict(s: CarSnapshot, dt: number): CarSnapshot {
  const ta = Math.min(dt, 0.15);
  const a = s.acc, w = s.angVel;
  const pos = {
    x: s.pos.x + s.vel.x * dt + a.x * ta * (dt - ta / 2),
    y: s.pos.y,
    z: s.pos.z + s.vel.z * dt + a.z * ta * (dt - ta / 2),
  };
  const vel = { x: s.vel.x + a.x * ta, y: 0, z: s.vel.z + a.z * ta };
  return { ...s, pos, vel: turn(vel, w.y * dt), rot: rotate(s.rot, { x: 0, y: w.y, z: 0 }, dt) };
}

/** Rotates a horizontal velocity by yaw angle (rad, about +y): the car's path bends with its heading. */
function turn(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return { x: v.x * c + v.z * s, y: v.y, z: -v.x * s + v.z * c };
}

/** q advanced by world angular velocity w (rad/s) over dt seconds. */
export function rotate(q: Quat, w: Vec3, dt: number): Quat {
  const ang = Math.hypot(w.x, w.y, w.z) * dt;
  if (ang < 1e-9) return q;
  const k = Math.sin(ang / 2) / (ang / dt);
  const d = { x: w.x * k, y: w.y * k, z: w.z * k, w: Math.cos(ang / 2) };
  return {
    w: d.w * q.w - d.x * q.x - d.y * q.y - d.z * q.z,
    x: d.w * q.x + d.x * q.w + d.y * q.z - d.z * q.y,
    y: d.w * q.y - d.x * q.z + d.y * q.w + d.z * q.x,
    z: d.w * q.z + d.x * q.y - d.y * q.x + d.z * q.w,
  };
}

function blend(a: CarSnapshot, b: CarSnapshot, u: number): CarSnapshot {
  const near = u < 0.5 ? a : b;
  return {
    t: lerp(a.t, b.t, u),
    pos: hermite(a.pos, a.vel, b.pos, b.vel, (b.t - a.t) / 1000, u),
    rot: slerp(a.rot, b.rot, u),
    vel: { x: lerp(a.vel.x, b.vel.x, u), y: lerp(a.vel.y, b.vel.y, u), z: lerp(a.vel.z, b.vel.z, u) },
    steer: lerp(a.steer, b.steer, u),
    throttle: lerp(a.throttle, b.throttle, u),
    brake: lerp(a.brake, b.brake, u),
    rpm: lerp(a.rpm, b.rpm, u),
    gear: near.gear,
    s: near.s,
    lap: near.lap,
    wheels: a.wheels.map((w, i) => ({ omega: lerp(w.omega, b.wheels[i].omega, u), compression: lerp(w.compression, b.wheels[i].compression, u) })),
    aeroBlend: lerp(a.aeroBlend, b.aeroBlend, u),
    flags: near.flags,
    acc: { x: lerp(a.acc.x, b.acc.x, u), y: lerp(a.acc.y, b.acc.y, u), z: lerp(a.acc.z, b.acc.z, u) },
    angVel: { x: lerp(a.angVel.x, b.angVel.x, u), y: lerp(a.angVel.y, b.angVel.y, u), z: lerp(a.angVel.z, b.angVel.z, u) },
  };
}
