// Unit quaternions packed into 32 bits ("smallest three"): 2-bit index of the largest component, 3 x 10 bits.

export interface Quat { x: number; y: number; z: number; w: number }

const R = Math.SQRT1_2; // the three smaller components lie in [-1/sqrt2, 1/sqrt2]
const MAX = 1023;

export function packQuat(q: Quat): number {
  const c = [q.x, q.y, q.z, q.w];
  let big = 0;
  for (let i = 1; i < 4; i++) if (Math.abs(c[i]) > Math.abs(c[big])) big = i;
  const s = c[big] < 0 ? -1 : 1; // q and -q are the same rotation; make the dropped one positive
  let out = big << 30;
  let shift = 20;
  for (let i = 0; i < 4; i++) {
    if (i === big) continue;
    const v = Math.round(((c[i] * s) / R + 1) * 0.5 * MAX);
    out |= Math.min(MAX, Math.max(0, v)) << shift;
    shift -= 10;
  }
  return out >>> 0;
}

export function unpackQuat(p: number): Quat {
  const big = p >>> 30;
  const c = [0, 0, 0, 0];
  let shift = 20, sum = 0;
  for (let i = 0; i < 4; i++) {
    if (i === big) continue;
    const v = (((p >>> shift) & MAX) / MAX * 2 - 1) * R;
    c[i] = v;
    sum += v * v;
    shift -= 10;
  }
  c[big] = Math.sqrt(Math.max(0, 1 - sum));
  return { x: c[0], y: c[1], z: c[2], w: c[3] };
}

/** Spherical interpolation; u outside 0..1 extrapolates along the same arc. */
export function slerp(a: Quat, b: Quat, u: number): Quat {
  let d = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  const s = d < 0 ? -1 : 1;
  d *= s;
  if (d > 0.9995) {
    const r = { x: a.x + (b.x * s - a.x) * u, y: a.y + (b.y * s - a.y) * u, z: a.z + (b.z * s - a.z) * u, w: a.w + (b.w * s - a.w) * u };
    const l = Math.hypot(r.x, r.y, r.z, r.w);
    return { x: r.x / l, y: r.y / l, z: r.z / l, w: r.w / l };
  }
  const th = Math.acos(Math.min(1, d));
  const sin = Math.sin(th);
  const ka = Math.sin((1 - u) * th) / sin, kb = (Math.sin(u * th) / sin) * s;
  return { x: a.x * ka + b.x * kb, y: a.y * ka + b.y * kb, z: a.z * ka + b.z * kb, w: a.w * ka + b.w * kb };
}

/** Angle between two rotations, rad. */
export const quatAngle = (a: Quat, b: Quat): number =>
  2 * Math.acos(Math.min(1, Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w)));
