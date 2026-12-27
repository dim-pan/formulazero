// Contact impulses on the car body: against barriers and buildings (walls.ts) and against other cars. Pure TS.
// Car-to-car follows the sim-racing model: each client resolves only its own car, against the other cars as
// moving equal-mass bodies; the other client resolves the mirror contact, so both cars react.
import type { Car } from './car';
import type { RigidBody } from './vehicle';
import type { CarParams } from './params';
import { add, cross, dot, qConj, qRotate, scale, sub, v3, type Quat, type Vec3 } from './math';

export interface ContactOptions {
  restitution: number;
  friction: number;
  /** Velocity of the body we hit (a wall: zero). */
  partnerVel?: Vec3;
  /** 1 / mass of the body we hit at the contact (a wall: 0, an equal car: about 1 / car mass). */
  partnerInvMass?: number;
  /** Share of the penetration this car moves out (the other car's client moves the rest). */
  pushShare?: number;
  /** Largest change in this car's speed from one contact, m/s, so one laggy hit cannot launch a car. */
  maxDv?: number;
}

/**
 * Push the car out along horizontal normal n (pointing away from the obstacle) by its share of pen and apply the
 * contact impulse at `world`. Returns the closing speed, m/s (0 when the bodies are already separating).
 */
export function resolveContact(car: RigidBody, world: Vec3, n: Vec3, pen: number, o: ContactOptions): number {
  const S = car.state;
  const P = car.params;
  const I = P.inertia;
  S.pos = add(S.pos, scale(n, pen * (o.pushShare ?? 1)));
  const r = sub(world, S.pos);
  const vp = sub(add(S.vel, cross(S.angVel, r)), o.partnerVel ?? v3());
  const vn = dot(vp, n);
  if (vn >= 0) return 0;
  const invI = (w: Vec3): Vec3 => {
    const b = qRotate(qConj(S.rot), w);
    return qRotate(S.rot, v3(b.x / I.roll, b.y / I.yaw, b.z / I.pitch));
  };
  const kOf = (dir: Vec3) => 1 / P.mass + dot(dir, cross(invI(cross(r, dir)), r)) + (o.partnerInvMass ?? 0);
  const jn = (-(1 + o.restitution) * vn) / kOf(n);
  let impulse = scale(n, jn);
  // Coulomb friction along the contact surface.
  const vt = sub(vp, scale(n, vn));
  const vtLen = Math.hypot(vt.x, vt.y, vt.z);
  if (vtLen > 1e-3) {
    const tdir = scale(vt, -1 / vtLen);
    const jt = Math.min(o.friction * jn, vtLen / kOf(tdir));
    impulse = add(impulse, scale(tdir, jt));
  }
  if (o.maxDv !== undefined) {
    const dv = Math.hypot(impulse.x, impulse.y, impulse.z) / P.mass;
    if (dv > o.maxDv) impulse = scale(impulse, o.maxDv / dv);
  }
  S.vel = add(S.vel, scale(impulse, 1 / P.mass));
  S.angVel = add(S.angVel, invI(cross(r, impulse)));
  return -vn;
}

/** Another car as this client sees it: its reported pose and velocity (the same car model as ours). */
export interface OtherCar { pos: Vec3; rot: Quat; vel: Vec3 }

const CAR_RESTITUTION = 0.2; // estimate: carbon bodywork crushes, little bounce
const CAR_FRICTION = 0.35; // estimate: carbon on carbon, rubber on carbon
const MAX_DV = 12; // m/s per contact (estimate): a hard shunt, never a launch
/** Speed change other cars can give this car within BUDGET_S (estimate). A car that keeps pushing without
 * reacting (lag, or a replay) cannot shove us further than a real shunt would. */
const BUDGET_DV = 15;
const BUDGET_S = 0.25;
const budgets = new WeakMap<Car, { start: number; used: number }>();
const NEAR = 7.5; // m: centres further apart than this cannot touch (car about 5.6 m long)
const LEVEL = 1.2; // m: a car this far above or below (a bridge, a jump) is not in the same plane

/** The car's footprint in its own frame: nose to rear wing, outer tyre faces (2026 car about 5.6 x 1.9 m). */
export function footprint(P: CarParams) {
  return { front: P.front.x + 0.9, rear: P.rear.x - 0.6, half: Math.max(P.front.halfTrack + 0.2, P.rear.halfTrack + 0.22, 0.95) };
}

/** Points on the car's edge, body frame: corners, wing tips, wheel faces, sidepods, nose and gearbox. */
function edgePoints(P: CarParams): Vec3[] {
  const f = footprint(P), mid = (P.front.x + P.rear.x) / 2;
  return [
    v3(f.front, 0, -0.95), v3(f.front, 0, 0.95), v3(f.front, 0, 0), v3(f.rear, 0, -0.75), v3(f.rear, 0, 0.75), v3(f.rear, 0, 0),
    v3(P.front.x, 0, -f.half), v3(P.front.x, 0, f.half), v3(P.rear.x, 0, -f.half), v3(P.rear.x, 0, f.half),
    v3(mid, 0, -0.8), v3(mid, 0, 0.8),
  ];
}

/** How far body-frame point p is inside the footprint, and the body-frame exit normal; null when outside. */
function inside(p: Vec3, f: ReturnType<typeof footprint>): { pen: number; n: Vec3 } | null {
  if (Math.abs(p.y) > LEVEL || p.x > f.front || p.x < f.rear || Math.abs(p.z) > f.half) return null;
  const exits = [
    { pen: f.front - p.x, n: v3(1, 0, 0) },
    { pen: p.x - f.rear, n: v3(-1, 0, 0) },
    { pen: f.half - p.z, n: v3(0, 0, 1) },
    { pen: p.z + f.half, n: v3(0, 0, -1) },
  ];
  return exits.reduce((a, b) => (b.pen < a.pen ? b : a));
}

const flat = (v: Vec3): Vec3 => {
  const l = Math.hypot(v.x, v.z);
  return l > 1e-9 ? v3(v.x / l, 0, v.z / l) : v3(1, 0, 0);
};

/**
 * Resolves this car against the other cars after a physics step. Our edge points inside another car push us out
 * along that car's nearest face; its edge points inside us push us the opposite way. Returns the largest
 * closing speed, m/s (0 when nothing touched).
 */
export function collideCars(car: Car, others: readonly OtherCar[]): number {
  const S = car.state, P = car.params, f = footprint(P);
  const ours = edgePoints(P);
  const opts: ContactOptions = { restitution: CAR_RESTITUTION, friction: CAR_FRICTION, partnerInvMass: 1 / P.mass, pushShare: 0.5, maxDv: MAX_DV };
  let impact = 0;
  for (const o of others) {
    const d = sub(o.pos, S.pos);
    if (Math.hypot(d.x, d.z) > NEAR || Math.abs(d.y) > LEVEL * 2) continue;
    const toOther = qConj(o.rot), toUs = qConj(S.rot);
    const hits: { world: Vec3; n: Vec3; pen: number }[] = [];
    for (const local of ours) {
      const world = add(S.pos, qRotate(S.rot, local));
      const hit = inside(qRotate(toOther, sub(world, o.pos)), f);
      if (hit) hits.push({ world, n: flat(qRotate(o.rot, hit.n)), pen: hit.pen });
    }
    for (const local of ours) {
      const world = add(o.pos, qRotate(o.rot, local));
      const hit = inside(qRotate(toUs, sub(world, S.pos)), f);
      if (hit) hits.push({ world, n: scale(flat(qRotate(S.rot, hit.n)), -1), pen: hit.pen });
    }
    if (!hits.length) continue;
    // The deepest point carries the contact; several points at once would multiply the impulse.
    const h = hits.reduce((a, b) => (b.pen > a.pen ? b : a));
    let b = budgets.get(car);
    if (!b || S.time - b.start > BUDGET_S || S.time < b.start) budgets.set(car, (b = { start: S.time, used: 0 }));
    const left = BUDGET_DV - b.used;
    const v0 = S.vel;
    impact = Math.max(impact, resolveContact(car, h.world, h.n, h.pen, { ...opts, partnerVel: o.vel, maxDv: Math.max(0, Math.min(MAX_DV, left)) }));
    b.used += Math.hypot(S.vel.x - v0.x, S.vel.y - v0.y, S.vel.z - v0.z);
  }
  return impact;
}
