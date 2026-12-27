// A client's own car on the wire: the snapshot it sends and the steady send rate.
import { SEND_HZ } from './messages';
import type { Quat } from './quat';
import { CarFlag, type CarSnapshot, type Vec3 } from './snapshot';

/** The fields of the sim's CarState that go on the wire (structural, so this package needs no sim import). */
export interface OwnCar {
  pos: Vec3; rot: Quat; vel: Vec3; angVel: Vec3; steer: number; throttleApplied: number; brakeApplied: number; rpm: number; gear: number;
  wheels: readonly { omega: number; compression: number }[]; aeroBlend: number;
  /** Body-frame g-meter, including gravity. */
  gForce: Vec3;
}

export function snapshotOf(c: OwnCar, s: number, lap: number, t: number, respawned: boolean, ghost: boolean): CarSnapshot {
  return {
    t, pos: c.pos, rot: c.rot, vel: c.vel, steer: c.steer, acc: worldAccel(c), angVel: c.angVel, throttle: c.throttleApplied, brake: c.brakeApplied,
    rpm: c.rpm, gear: c.gear, s, lap: Math.max(0, lap),
    wheels: c.wheels.map((w) => ({ omega: w.omega, compression: w.compression })),
    aeroBlend: c.aeroBlend,
    flags: (c.brakeApplied > 0.05 ? CarFlag.Brake : 0) | (respawned ? CarFlag.Respawning : 0) | (c.gear < 0 ? CarFlag.Reverse : 0)
      | (ghost ? CarFlag.Ghost : 0),
  };
}

/** World acceleration from the car's g-meter (which includes gravity), m/s^2. */
export function worldAccel(c: OwnCar): Vec3 {
  const g = 9.81, q = c.rot, v = { x: c.gForce.x * g, y: c.gForce.y * g, z: c.gForce.z * g };
  // Rotate the body-frame vector into the world frame (q * v * q^-1), then take gravity back out.
  const ix = q.w * v.x + q.y * v.z - q.z * v.y, iy = q.w * v.y + q.z * v.x - q.x * v.z;
  const iz = q.w * v.z + q.x * v.y - q.y * v.x, iw = -q.x * v.x - q.y * v.y - q.z * v.z;
  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z - g,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  };
}

/** A steady SEND_HZ: the next send is due a fixed interval after the last one was due, not after it went out. */
export class SendPacer {
  private next = 0;

  /** True when a send is due at local ms `now` (and books the next one). */
  due(now: number): boolean {
    if (now < this.next) return false;
    this.next = now - this.next > 100 ? now + 1000 / SEND_HZ : this.next + 1000 / SEND_HZ;
    return true;
  }
}
