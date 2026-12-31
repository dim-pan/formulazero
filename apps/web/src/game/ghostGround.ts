// Sets a ghost on today's road: its lap may have been recorded before the road's heights changed.
import { clamp, cross, dot, normalize, qFromAxisAngle, qMul, qNormalize, qRotate, v3, type Quat, type Vec3 } from '@fz/sim/math';
import type { CarParams } from '@fz/sim/params';

/** Recorded suspension travel and body lean kept as they are, m and rad (estimates); past them the road has moved. */
export const FREE_HEAVE = 0.1, FREE_TILT = 0.045;

/** Up to `free` as recorded, then fading to none at twice that, so nothing pops. */
const keep = (v: number, free: number) => Math.sign(v) * Math.max(0, Math.min(Math.abs(v), 2 * free - Math.abs(v)));

export function settleGhost(pos: Vec3, rot: Quat, ground: { height(x: number, z: number): number }, p: CarParams): { pos: Vec3; rot: Quat } {
  // The road plane under the four wheels, so one wheel on a kerb hardly tilts it.
  const wheel = (x: number, z: number) => { const o = qRotate(rot, v3(x, 0, z)), X = pos.x + o.x, Z = pos.z + o.z; return v3(X, ground.height(X, Z), Z); };
  const f = p.front, r = p.rear, fl = wheel(f.x, -f.halfTrack), fr = wheel(f.x, f.halfTrack), rl = wheel(r.x, -r.halfTrack), rr = wheel(r.x, r.halfTrack);
  const ahead = v3(fl.x + fr.x - rl.x - rr.x, fl.y + fr.y - rl.y - rr.y, fl.z + fr.z - rl.z - rr.z);
  const right = v3(fr.x + rr.x - fl.x - rl.x, fr.y + rr.y - fl.y - rl.y, fr.z + rr.z - fl.z - rl.z);
  const n = normalize(cross(right, ahead)), up = qRotate(rot, v3(0, 1, 0));
  if (n.y < 0.5 || up.y < 0.5) return { pos, rot }; // rolled over: as recorded

  const tilt = Math.acos(clamp(dot(up, n), -1, 1));
  if (tilt > FREE_TILT) rot = qNormalize(qMul(qFromAxisAngle(cross(up, n), tilt - keep(tilt, FREE_TILT)), rot));
  const share = -r.x / (f.x - r.x); // the centre of mass sits this far from the rear axle to the front
  const road = ((fl.y + fr.y) * share + (rl.y + rr.y) * (1 - share)) / 2, rest = road + n.y * p.cgHeight;
  return { pos: v3(pos.x, rest + keep(pos.y - rest, FREE_HEAVE), pos.z), rot };
}
