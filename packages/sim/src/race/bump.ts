// Two cars touching in a race against the computer. The same for everyone, the player included: two equal masses that share the knock and
// are moved apart, half each. Tuned to be a knock and not an accident: a car that is touched moves over and loses or wins some speed, and
// its driver keeps it. (Online races use contact.ts, where each client works out only its own car.)
// Seen from above; the corners of a car are round here, so that two of them slide past each other instead of catching.
import type { Car } from '../car';
import { footprint } from '../contact';
import { clamp } from '../math';

const ROUND = 0.45; // m, radius of those corners (estimate: a front wheel or a wing end, not a sharp edge)
const BOUNCE = 0.1, GRIP = 0.3; // restitution and friction of bodywork on bodywork (estimates: they drag on each other, and still slide along)
const STEADY = 2, TURNS_MOST = 0.8; // game choices: a knock turns a car as if it were this many times harder to turn, and never quicker than this, rad/s
const LEVEL = 1.2; // m: one this far above the other (a bridge, a jump) is not touched
const FLUSH = 0.1; // m: parts this much less deep in still count for where they touch, so that two cars side by side touch along their length

interface Box { x: number; z: number; fx: number; fz: number; long: number; wide: number }

/** The car from above, without the round edge: its middle, the way its nose points, and half its length and width. */
function boxOf(car: Car): Box {
  const { pos, rot: { x, y, z, w } } = car.state, f = footprint(car.params), mid = (f.front + f.rear) / 2;
  const cos = 1 - 2 * (y * y + z * z), sin = 2 * (w * y - x * z), l = Math.hypot(cos, sin) || 1, fx = cos / l, fz = -sin / l;
  return { x: pos.x + fx * mid, z: pos.z + fz * mid, fx, fz, long: (f.front - f.rear) / 2 - ROUND, wide: f.half - ROUND };
}

export interface Touch {
  /** Unit vector from b to a, m they are into each other, and where. */
  nx: number; nz: number; deep: number; x: number; z: number;
}

/** Where two cars touch; null when they do not. */
export function touching(a: Car, b: Car): Touch | null {
  const P = a.state.pos, Q = b.state.pos;
  if (Math.abs(P.x - Q.x) > 7 || Math.abs(P.z - Q.z) > 7 || Math.abs(P.y - Q.y) > LEVEL) return null;
  const A = boxOf(a), B = boxOf(b), at: Touch[] = [];
  for (const [o, r, sign] of [[A, B, 1], [B, A, -1]] as const) for (const i of [-1, 1]) for (const j of [-1, 1]) {
    // A corner of one against the box of the other, in that one's own frame.
    const cx = o.x + i * o.long * o.fx - j * o.wide * o.fz, cz = o.z + i * o.long * o.fz + j * o.wide * o.fx, dx = cx - r.x, dz = cz - r.z;
    const u = dx * r.fx + dz * r.fz, v = -dx * r.fz + dz * r.fx, pu = clamp(u, -r.long, r.long), pv = clamp(v, -r.wide, r.wide);
    let du = u - pu, dv = v - pv, dist = Math.hypot(du, dv);
    if (dist < 1e-9) { // right inside: out by the nearest side
      const out = r.long - Math.abs(u) < r.wide - Math.abs(v);
      du = out ? Math.sign(u) || 1 : 0; dv = out ? 0 : Math.sign(v) || 1;
      dist = -(out ? r.long - Math.abs(u) : r.wide - Math.abs(v));
    } else { du /= dist; dv /= dist; }
    const deep = 2 * ROUND - dist;
    if (deep <= 0) continue;
    const nx = du * r.fx - dv * r.fz, nz = du * r.fz + dv * r.fx;
    at.push({ nx: sign * nx, nz: sign * nz, deep, x: cx - (nx * dist) / 2, z: cz - (nz * dist) / 2 });
  }
  if (!at.length) return null;
  const most = at.reduce((p, q) => (q.deep > p.deep ? q : p));
  let x = 0, z = 0, all = 0;
  for (const t of at) { const k = Math.max(0, t.deep - most.deep + FLUSH); x += k * t.x; z += k * t.z; all += k; }
  return { ...most, x: x / all, z: z / all };
}

/** Works out the knock between two cars, if they touch. Returns how hard, m/s. */
export function bump(a: Car, b: Car): number {
  const t = touching(a, b);
  if (!t) return 0;
  const { nx, nz, deep } = t, cars = [{ S: a.state, P: a.params, k: 1 }, { S: b.state, P: b.params, k: -1 }].map((c) => ({
    ...c, im: 1 / c.P.mass, ii: 1 / (c.P.inertia.yaw * STEADY), rx: t.x - c.S.pos.x, rz: t.z - c.S.pos.z,
  }));
  for (const c of cars) { const by = (c.k * deep) / 2; c.S.pos = { x: c.S.pos.x + nx * by, y: c.S.pos.y, z: c.S.pos.z + nz * by }; }
  let vx = 0, vz = 0;
  for (const c of cars) { vx += c.k * (c.S.vel.x + c.S.angVel.y * c.rz); vz += c.k * (c.S.vel.z - c.S.angVel.y * c.rx); }
  const closing = -(vx * nx + vz * nz);
  if (closing <= 0) return 0;
  /** 1 / the mass that resists being pushed along (x, z) there. */
  const light = (x: number, z: number) => cars.reduce((sum, c) => sum + c.im + c.ii * (c.rz * x - c.rx * z) ** 2, 0);
  const push = ((1 + BOUNCE) * closing) / light(nx, nz), along = -vx * nz + vz * nx, rub = -Math.sign(along) * Math.min(GRIP * push, Math.abs(along) / light(-nz, nx));
  const jx = push * nx - rub * nz, jz = push * nz + rub * nx;
  for (const c of cars) {
    const { S, k } = c, was = S.angVel.y, turn = was + k * c.ii * (c.rz * jx - c.rx * jz), most = Math.max(Math.abs(was), TURNS_MOST);
    S.vel = { x: S.vel.x + k * c.im * jx, y: S.vel.y, z: S.vel.z + k * c.im * jz };
    S.angVel = { x: S.angVel.x, y: clamp(turn, -most, most), z: S.angVel.z };
  }
  return closing;
}
