// How rivals treat the player when it comes to touching. They keep out of the way by how they drive (rider.ts), and one about to run into
// them eases off and leans away a little while that still helps (`shies`): when it does not, they hit, and the knock is the same for everyone,
// the player included (bump.ts). Only a car squashed into another against a wall (`squashed`) turns see-through and cannot be touched until there
// is room again, as a racer does who has just been put back on the road.
import type { CarState } from '../car';
import type { footprint } from '../contact';

export const ROOM_AGAIN = 0.8; // m between the two before it can be touched again

type Foot = ReturnType<typeof footprint>;

/** Metres between two machines seen from above (negative: into each other), and the m/s at which that shrinks. `x`, `z`: the way from a to b
 *  across the gap. */
export function between(a: CarState, b: CarState, f: Foot): { gap: number; closing: number; x: number; z: number } {
  const long = (f.front - f.rear) / 2, mid = (f.front + f.rear) / 2;
  const box = (c: CarState) => {
    const { x, y, z, w } = c.rot, cos = 1 - 2 * (y * y + z * z), sin = 2 * (w * y - x * z), l = Math.hypot(cos, sin) || 1; // nose direction (cos, -sin)
    const fx = cos / l, fz = -sin / l;
    return { x: c.pos.x + fx * mid, z: c.pos.z + fz * mid, fx, fz };
  };
  const A = box(a), B = box(b), dx = B.x - A.x, dz = B.z - A.z, vx = b.vel.x - a.vel.x, vz = b.vel.z - a.vel.z;
  let gap = -Infinity, closing = 0, x = 1, z = 0;
  for (const [ux, uz] of [[A.fx, A.fz], [-A.fz, A.fx], [B.fx, B.fz], [-B.fz, B.fx]]) {
    const reach = (o: typeof A) => long * Math.abs(o.fx * ux + o.fz * uz) + f.half * Math.abs(-o.fz * ux + o.fx * uz), d = dx * ux + dz * uz;
    const g = Math.abs(d) - reach(A) - reach(B);
    if (g > gap) { gap = g; closing = -Math.sign(d) * (vx * ux + vz * uz); x = Math.sign(d) * ux; z = Math.sign(d) * uz; }
  }
  return { gap, closing, x, z };
}

const SQUASHED = 0.7; // m into each other (a car's corners are round: bump.ts)

/** Whether one car is squashed into another with nowhere to go, against a wall. Every other hit is a hit, however hard. */
export function squashed(a: CarState, b: CarState, f: Foot): boolean {
  if (Math.abs(a.pos.x - b.pos.x) > 7 || Math.abs(a.pos.z - b.pos.z) > 7 || Math.abs(a.pos.y - b.pos.y) > 1.2) return false;
  return between(a, b, f).gap < -SQUASHED;
}

const SPARE = { ahead: 0.5, beside: 0.4 }; // m a rival means to keep in front of it and next to it
const FROM = { brake: 14, steer: 1.5 }; // m/s^2 it takes to stay clear from which it does something about it: less is ordinary driving
const CAN = { brake: 32, steer: 9 }; // m/s^2 it takes at which it does the most it will
const HOPELESS = 2.5; // times that much, and the hit cannot be helped: it drives on as it was, and does not flinch
const LIFTS = 0.6, AHEAD = 0.4; // how much it eases off next to them for as much leaning away, and the share of a car's length ahead from which it does not
const SEES = 1.2; // s ahead it looks

/** How much rival `r` eases off (`brake`) and leans away (`steer`, + to the left) so as not to run into the player, 0 to 1. Null: it drives on. */
export function shies(r: CarState, player: CarState, f: Foot): { brake: number; steer: number } | null {
  const dx = player.pos.x - r.pos.x, dz = player.pos.z - r.pos.z;
  if (Math.abs(dx) > 40 || Math.abs(dz) > 40 || Math.abs(player.pos.y - r.pos.y) > 3) return null;
  const nose = (c: CarState) => { const { x, y, z, w } = c.rot, cos = 1 - 2 * (y * y + z * z), sin = 2 * (w * y - x * z), l = Math.hypot(cos, sin) || 1; return { x: cos / l, z: -sin / l }; };
  const n = nose(r), m = nose(player), cos = Math.abs(n.x * m.x + n.z * m.z), sin = Math.abs(n.x * m.z - n.z * m.x), long = f.front - f.rear, wide = 2 * f.half;
  const vx = player.vel.x - r.vel.x, vz = player.vel.z - r.vel.z;
  const on = dx * n.x + dz * n.z, right = -dx * n.z + dz * n.x, von = vx * n.x + vz * n.z, vright = -vx * n.z + vz * n.x; // the player, as the rival sees them
  const side = Math.sign(right) || 1;
  const ahead = { gap: Math.abs(on) - (long + long * cos + wide * sin) / 2 - SPARE.ahead, closing: -Math.sign(on) * von };
  const beside = { gap: Math.abs(right) - (wide + wide * cos + long * sin) / 2 - SPARE.beside, closing: -side * vright };
  const meets = (a: typeof ahead) => (a.gap <= 0 ? 0 : a.closing > 0 ? a.gap / a.closing : Infinity), leaves = (a: typeof ahead) => (a.gap < 0 && a.closing < 0 ? a.gap / a.closing : Infinity);
  const soon = Math.max(meets(ahead), meets(beside));
  if (soon > SEES || soon > Math.min(leaves(ahead), leaves(beside))) return null; // they will miss each other
  /** 0 to 1: m/s^2 it takes to be going no nearer by the time the room is used up. */
  const much = (a: typeof ahead, from: number, most: number) => { const takes = a.closing > 0 ? (a.closing * a.closing) / (2 * Math.max(a.gap, 0.15)) : 0; return takes < from || takes > HOPELESS * most ? 0 : Math.min(1, (takes - from) / (most - from)); };
  const brake = on > 0 && ahead.gap > -0.5 * long ? much(ahead, FROM.brake, CAN.brake) : 0, steer = ahead.gap <= 0 || ahead.gap < 0.25 * Math.max(0, ahead.closing) ? side * much(beside, FROM.steer, CAN.steer) : 0;
  // Next to them in a corner the tyres may have nothing left to steer with: unless it is ahead already it lifts, and drops in behind.
  return brake || steer ? { brake: Math.max(brake, on > -AHEAD * long ? LIFTS * Math.abs(steer) : 0), steer } : null;
}
