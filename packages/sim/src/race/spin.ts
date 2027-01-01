// A rival whose driver has lost it: the rear comes round and it spins to a stop with the brakes locked. It drives the car in place of its driver
// while it lasts.
import { idleControls, type Car } from '../car';
import { clamp, v3 } from '../math';
import type { TrackGround } from '../track/ground';
import { collideWalls } from '../track/walls';

const KICK = 3.2, SPIN_FOR = 0.35; // rad/s and s: how the rear comes round (estimates)
const SITS = 0.9, SPIN_MOST = 6; // s stopped before it drives on, and at most in all

export class Spin {
  /** Seconds since it began. */
  t = 0;
  private stopped = 0;

  /** `side`: 1 the nose swings to the right, -1 to the left. */
  constructor(private car: Car, private ground: TrackGround, private side: 1 | -1) {}

  /** One physics step. True once it is over: put the racer back on the road then. */
  step(dt: number): boolean {
    const S = this.car.state;
    this.t += dt;
    if (this.t < SPIN_FOR) S.angVel = v3(S.angVel.x, S.angVel.y - (this.side * KICK * dt) / SPIN_FOR, S.angVel.z);
    this.car.step(dt, { ...idleControls(), brake: this.t < SPIN_FOR ? 0 : Math.hypot(S.vel.x, S.vel.z) > 1 ? 0.7 : 0.05, deploy: false });
    collideWalls(this.car, this.ground);
    if (Math.hypot(S.vel.x, S.vel.z) < 1.5) this.stopped += dt;
    return this.stopped > SITS || this.t > SPIN_MOST;
  }
}

/** Where across the road (m, + right) a racer at x, z is put back on it: where it is, or just inside the edge. */
export function roadSide(ground: TrackGround, x: number, z: number): number {
  const p = ground.locate(x, z), w = Math.max(0, (p ? ground.halfWidthAt(p) : 5) - 1.5);
  return clamp(p?.d ?? 0, -w, w);
}
