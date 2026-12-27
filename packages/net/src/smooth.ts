// Error-decay smoothing of corrections to a predicted car: when a new update moves the prediction, the drawn car
// stays where it was and the difference becomes an offset that fades away. It never trails a moving target: the
// car moves continuously and converges on the true path.
import { slerp, type Quat } from './quat';
import type { Vec3 } from './snapshot';

export interface Pose { pos: Vec3; vel: Vec3; rot: Quat; angVel: Vec3 }

/** How fast a correction fades: down to 1/e after this long, s. */
const DECAY_S = 0.15;
/** Corrections bigger than this snap at once (a respawn, a long freeze), m. */
const SNAP_M = 6;

const ZERO: Vec3 = { x: 0, y: 0, z: 0 };
const IDENTITY: Quat = { x: 0, y: 0, z: 0, w: 1 };

export class DecaySmoother {
  private offset = ZERO;
  private rotOffset = IDENTITY;
  private lastAt: number | null = null;
  /** Size of the last correction, m (for the network debug overlay and contact trust). */
  lastCorrection = 0;

  /**
   * `target`: the car predicted to now; `now`: local ms. `before`: only when a new update arrived, where the previous
   * update puts the car now through the same predictor, so the shift is purely the new information.
   */
  update(target: Pose, now: number, before?: Pose): Pose {
    if (before) {
      const jump = { x: before.pos.x - target.pos.x, y: before.pos.y - target.pos.y, z: before.pos.z - target.pos.z };
      this.lastCorrection = Math.hypot(jump.x, jump.z);
      this.offset = { x: this.offset.x + jump.x, y: this.offset.y + jump.y, z: this.offset.z + jump.z };
      this.rotOffset = qmul(qmul(this.rotOffset, before.rot), qinv(target.rot));
    }
    if (Math.hypot(this.offset.x, this.offset.z) > SNAP_M) { this.offset = ZERO; this.rotOffset = IDENTITY; }
    const k = this.lastAt === null ? 1 : Math.exp(-Math.max(0, now - this.lastAt) / 1000 / DECAY_S);
    this.lastAt = now;
    this.offset = { x: this.offset.x * k, y: this.offset.y * k, z: this.offset.z * k };
    this.rotOffset = slerp(IDENTITY, this.rotOffset, k);
    return {
      pos: { x: target.pos.x + this.offset.x, y: target.pos.y + this.offset.y, z: target.pos.z + this.offset.z },
      vel: target.vel, angVel: target.angVel,
      rot: qmul(this.rotOffset, target.rot),
    };
  }
}

const qmul = (a: Quat, b: Quat): Quat => ({
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
});
const qinv = (q: Quat): Quat => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });
