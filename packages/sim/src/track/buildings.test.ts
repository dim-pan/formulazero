import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Car, idleControls } from '../car';
import { car2026 } from '../params';
import { v3 } from '../math';
import { terrainFromBin, type TrackData } from './data';
import { TrackGround } from './ground';
import { BuildingFootprints, type Footprint } from './buildings';
import { collideWalls } from './walls';
import { Autopilot } from './autopilot';

function load(id: string): { ground: TrackGround; footprints: Footprint[] } {
  const dir = `public/track/${id}`;
  const data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData;
  const bin = readFileSync(`${dir}/terrain.bin`);
  const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
  const footprints = (JSON.parse(readFileSync(`${dir}/buildings.json`, 'utf8')) as { buildings: Footprint[] }).buildings;
  ground.buildings = new BuildingFootprints(footprints);
  return { ground, footprints };
}

const centroid = (f: Footprint) => f.poly.reduce(([x, z], p) => [x + p[0] / f.poly.length, z + p[1] / f.poly.length], [0, 0]);
const inside = (f: Footprint, px: number, pz: number) => {
  let c = false;
  const P = f.poly;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [xi, zi] = P[i], [xj, zj] = P[j];
    if ((zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
};

/** Footprints with a corner inside the barrier lines, so a car on track can reach them. */
function reachable(ground: TrackGround, footprints: Footprint[]): Footprint[] {
  return footprints.filter((f) => f.poly.some(([x, z]) => {
    const tp = ground.locate(x, z);
    return !!tp && Math.abs(tp.d) < ground.wallAt(tp);
  }));
}

/** Full throttle from the centreline `back` m before a building, aimed at its centre. */
function ram(ground: TrackGround, f: Footprint, back = 60) {
  const [cx, cz] = centroid(f);
  const p = ground.poseAt(ground.locate(cx, cz)!.s - back);
  const car = new Car(car2026(), ground);
  car.reset(v3(p.x, 0, p.z), Math.atan2(-(cz - p.z), cx - p.x), 20);
  let entered = false, impact = 0, peak = 0, closest = Infinity;
  for (let t = 0; t < 6; t += 1 / 2000) {
    car.step(1 / 2000, { ...idleControls(), throttle: 1 });
    impact = Math.max(impact, collideWalls(car, ground));
    peak = Math.max(peak, Math.hypot(car.state.vel.x, car.state.vel.z));
    if (inside(f, car.state.pos.x, car.state.pos.z)) entered = true;
    closest = Math.min(closest, ...f.poly.map(([x, z]) => Math.hypot(x - car.state.pos.x, z - car.state.pos.z)));
  }
  return { entered, impact, peak, closest };
}

describe('building footprints', () => {
  it('push a point inside out through the nearest wall, for either winding', () => {
    const sq: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    for (const poly of [sq, [...sq].reverse()]) {
      const b = new BuildingFootprints([{ poly }]);
      const hit = { pen: 0, ox: 0, oz: 0 };
      b.penetration(9, 4, hit);
      expect(hit.pen).toBeCloseTo(1);
      expect(hit.ox).toBeCloseTo(1);
      expect(hit.oz).toBeCloseTo(0);
      b.penetration(3, 0.5, hit);
      expect(hit.pen).toBeCloseTo(0.5);
      expect(hit.oz).toBeCloseTo(-1);
      b.penetration(11, 4, hit);
      expect(hit.pen).toBe(0);
    }
  });

  it('stop a car driven flat out into every building it can reach', { timeout: 240_000 }, () => {
    for (const id of ['brianza-park', 'dois-lagos', 'pearl-marina', 'goldstone', 'eau-bleue', 'sandia-park', 'bergspiel', 'port-azur']) {
      const { ground, footprints } = load(id);
      const targets = reachable(ground, footprints);
      if (id === 'dois-lagos') expect(targets.length).toBeGreaterThanOrEqual(4); // pit building and run-off sheds
      for (const f of targets) {
        let r = ram(ground, f);
        if (!r.impact && !r.entered && r.closest > 5) r = ram(ground, f, 25); // spun off a sloping run-off on the way: aim from closer
        expect(r.peak).toBeGreaterThan(25); // it really drove at it
        expect(r.impact).toBeGreaterThan(5);
        expect(r.entered).toBe(false);
      }
      // Without footprints the same drive goes straight through, so the check above is meaningful.
      if (targets.length) {
        ground.buildings = null;
        expect(ram(ground, targets[0]).entered).toBe(true);
      }
    }
  });

  it('never stand on the road (bridges and footprints mapped across it are left out)', { timeout: 240_000 }, () => {
    for (const id of ['brianza-park', 'dois-lagos', 'pearl-marina', 'goldstone', 'eau-bleue', 'sandia-park', 'bergspiel', 'port-azur']) {
      const { ground, footprints } = load(id);
      for (const f of footprints) {
        const xs = f.poly.map((p) => p[0]), zs = f.poly.map((p) => p[1]);
        for (let x = Math.min(...xs); x <= Math.max(...xs); x += 2) for (let z = Math.min(...zs); z <= Math.max(...zs); z += 2) {
          if (!inside(f, x, z)) continue;
          const tp = ground.locate(x, z);
          if (!tp) continue; // far from the lap
          expect(Math.abs(tp.d) >= ground.data.halfWidth[Math.round(tp.s / ground.data.step) % ground.n], `${id}: building on the road at ${tp.s.toFixed(0)} m`).toBe(true);
        }
      }
    }
  });

  it('leave a normal lap untouched', { timeout: 240_000 }, () => {
    const { ground } = load('dois-lagos');
    const spawn = ground.poseAt(-150);
    const car = new Car(car2026(), ground);
    car.reset(v3(spawn.x, 0, spawn.z), spawn.heading);
    const pilot = new Autopilot(ground);
    let travelled = 0, lastS = ground.locate(spawn.x, spawn.z)!.s, impacts = 0;
    for (let t = 0; travelled < ground.length && t < 150; t += 1 / 2000) {
      car.step(1 / 2000, { ...idleControls(), ...pilot.drive(car) });
      if (collideWalls(car, ground) > 0) impacts++;
      const tp = ground.locate(car.state.pos.x, car.state.pos.z)!;
      let ds = tp.s - lastS;
      if (ds < -ground.length / 2) ds += ground.length;
      travelled += ds;
      lastS = tp.s;
    }
    expect(travelled).toBeGreaterThanOrEqual(ground.length);
    expect(impacts).toBe(0);
  });
});
