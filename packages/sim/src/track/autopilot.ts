// A simple test driver: pure-pursuit steering on the centreline and a speed plan from curvature.
// Used by tests and scripted browser drives to prove the circuit is drivable end to end.
import type { Car } from '../car';
import { qConj, qRotate, v3 } from '../math';
import type { TrackGround } from './ground';

export class Autopilot {
  private vmax: Float64Array;

  /** latG and brakeG are deliberately conservative so the driver stays on the road. */
  constructor(private ground: TrackGround, latG = 1.8, brakeG = 2.5) {
    const D = ground.data, n = ground.n;
    const corner = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      // Curvature from the heading change over ±6 m.
      const k = Math.round(6 / D.step);
      const a = (i - k + n) % n, b = (i + k) % n;
      const h1 = Math.atan2(D.z[i] - D.z[a], D.x[i] - D.x[a]);
      const h2 = Math.atan2(D.z[b] - D.z[i], D.x[b] - D.x[i]);
      const dh = Math.abs(Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1)));
      const curv = dh / (k * D.step);
      corner[i] = Math.min(95, Math.sqrt((latG * 9.81) / Math.max(curv, 1e-4)));
    }
    // Hold each corner speed over ±15 m so chicanes are taken as one slow section.
    const w = Math.round(15 / D.step);
    const held = Float64Array.from(corner, (_, i) => {
      let m = Infinity;
      for (let k = -w; k <= w; k++) m = Math.min(m, corner[(i + k + n) % n]);
      return m;
    });
    corner.set(held);
    // Backward pass (twice round the loop) so braking starts early enough.
    this.vmax = Float64Array.from(corner);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = n - 1; i >= 0; i--) {
        const next = this.vmax[(i + 1) % n];
        this.vmax[i] = Math.min(this.vmax[i], Math.sqrt(next * next + 2 * brakeG * 9.81 * D.step));
      }
    }
  }

  /** Commands for the car now: steer is the road-wheel angle (rad, + left). */
  drive(car: Car): { steer: number; throttle: number; brake: number } {
    const S = car.state;
    const tp = this.ground.locate(S.pos.x, S.pos.z);
    if (!tp) return { steer: 0, throttle: 0, brake: 1 };
    const v = car.forwardSpeed;
    const look = 6 + 0.35 * Math.max(v, 0);
    const target = this.ground.poseAt(tp.s + look);
    const rel = qRotate(qConj(S.rot), v3(target.x - S.pos.x, 0, target.z - S.pos.z));
    const alpha = Math.atan2(-rel.z, rel.x);
    const wheelbase = car.params.front.x - car.params.rear.x;
    const steer = Math.atan((2 * wheelbase * Math.sin(alpha)) / Math.hypot(rel.x, rel.z));
    const i = Math.floor(tp.s / this.ground.data.step) % this.ground.n;
    const want = this.vmax[(i + 3) % this.ground.n];
    const err = want - v;
    return {
      steer: Math.max(-0.3, Math.min(0.3, steer)),
      throttle: err > 0 ? Math.min(1, err / 3) : 0,
      brake: err < -1 ? Math.min(1, -err / 6) : 0,
    };
  }
}
