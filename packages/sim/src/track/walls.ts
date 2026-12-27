// Barrier contacts: impulses on the car body where its outline crosses a barrier line. Pure TS.
import type { Car } from '../car';
import { barrierLines } from './barrierLine';
import { add, qRotate, v3, type Vec3 } from '../math';
import { resolveContact } from '../contact';
import type { TrackGround } from './ground';

const RESTITUTION = 0.25; // estimate: barriers absorb most of the impact
const FRICTION = 0.4; // estimate: carbon sliding on concrete or steel

/** Body-frame outline points that can touch a wall: wing tips and outer tyre faces. */
function outline(car: Car): Vec3[] {
  const P = car.params;
  const fw = P.front.x + 0.9, rw = P.rear.x - 0.6;
  const fo = P.front.halfTrack + 0.2, ro = P.rear.halfTrack + 0.22;
  return [
    v3(fw, 0, -0.95), v3(fw, 0, 0.95), v3(rw, 0, -0.75), v3(rw, 0, 0.75),
    v3(P.front.x, 0, -fo), v3(P.front.x, 0, fo), v3(P.rear.x, 0, -ro), v3(P.rear.x, 0, ro),
  ];
}

/** Sidepod and nose points too: a building corner can poke in between the wing tips and tyres. */
function bodyOutline(car: Car): Vec3[] {
  const P = car.params;
  const mid = (P.front.x + P.rear.x) / 2;
  return outline(car).concat([v3(mid, 0, -0.8), v3(mid, 0, 0.8), v3(P.front.x + 0.9, 0, 0)]);
}

const contact = (car: Car, world: Vec3, n: Vec3, pen: number) => resolveContact(car, world, n, pen, { restitution: RESTITUTION, friction: FRICTION });

/** Resolve barrier and building penetration after a physics step. Returns the largest impact speed (m/s), 0 if none. */
export function collideWalls(car: Car, ground: TrackGround): number {
  const S = car.state;
  let impact = 0;
  const lines = barrierLines(ground);
  const hit = { pen: 0, ox: 0, oz: 0 };
  for (const local of outline(car)) {
    const world = add(S.pos, qRotate(S.rot, local));
    const tp = ground.locate(world.x, world.z);
    if (!tp) continue;
    // Against the same polyline the barrier meshes are built on.
    lines.penetration(tp.d < 0 ? -1 : 1, tp.j, world.x, world.z, hit);
    if (hit.pen <= 0) continue;
    // Horizontal normal pointing back toward the track.
    impact = Math.max(impact, contact(car, world, v3(-hit.ox, 0, -hit.oz), hit.pen));
  }
  const bld = ground.buildings;
  if (bld) {
    for (const local of bodyOutline(car)) {
      const world = add(S.pos, qRotate(S.rot, local));
      bld.penetration(world.x, world.z, hit);
      if (hit.pen <= 0) continue;
      impact = Math.max(impact, contact(car, world, v3(hit.ox, 0, hit.oz), hit.pen));
    }
  }
  return impact;
}
