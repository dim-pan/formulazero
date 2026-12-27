import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Car, idleControls } from './car';
import { InputShaper } from './input';
import { qFromAxisAngle, qMul, qRotate, v3 } from './math';
import { car2026 } from './params';
import { BuildingFootprints } from './track/buildings';
import { terrainFromBin, type TrackData } from './track/data';
import { TrackGround } from './track/ground';
import { startBefore } from './track/load';
import { collideWalls } from './track/walls';

const DT = 1 / 2000;
const UP = v3(0, 1, 0);

/** A car at rest on flat ground, turned by `roll` about its length, dropped from `y` m at `vy` m/s. */
function dropped(roll: number, y: number, vy: number) {
  const car = new Car(car2026());
  car.reset(v3(0, 0, 0), 0);
  car.state.rot = qMul(car.state.rot, qFromAxisAngle(v3(1, 0, 0), roll));
  car.state.pos = v3(0, y, 0);
  car.state.vel = v3(0, vy, 0);
  let lowest = Infinity, fastestUp = 0;
  for (let k = 0; k < 3 / DT; k++) {
    car.step(DT, idleControls());
    lowest = Math.min(lowest, car.state.pos.y);
    fastestUp = Math.max(fastestUp, car.state.vel.y);
  }
  return { car, lowest, fastestUp };
}

describe('body on the ground', () => {
  it('an upright car driving flat out never touches with its body', () => {
    const car = new Car(car2026());
    car.reset(v3(0, 0, 0), 0);
    for (let k = 0; k < 15 / DT; k++) car.step(DT, { ...idleControls(), throttle: 1 });
    for (let k = 0; k < 4 / DT; k++) car.step(DT, { ...idleControls(), brake: 1 });
    expect(car.bodyHits).toBe(0);
  });

  it('a car on its roof rests on the halo instead of sinking (about 0.7 m up)', () => {
    const { car, lowest } = dropped(Math.PI, 1.5, -5);
    expect(lowest).toBeGreaterThan(0.6);
    expect(qRotate(car.state.rot, UP).y).toBeLessThan(-0.5); // still upside down
    expect(Math.hypot(car.state.vel.x, car.state.vel.y, car.state.vel.z)).toBeLessThan(1);
  });

  it('a car landing on its side never sinks below ride height, and rolling back onto its tyres is no launch', () => {
    const { lowest, fastestUp } = dropped(Math.PI / 2, 1.5, -8);
    expect(lowest).toBeGreaterThan(0.15); // static ride height is about 0.25 m
    expect(fastestUp).toBeLessThan(5);
  });
});

describe('a crash into the barrier at Dois Lagos turn 1', () => {
  const dir = 'public/track/dois-lagos';
  /** Flat out with no steering from the start: straight off at turn 1 and into the barrier. */
  const crash = (pinTarmac: boolean) => {
    const data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData;
    if (pinTarmac) {
      data.runoffL = data.runoffL.map((r) => 'T'.repeat(r.length));
      data.runoffR = data.runoffR.map((r) => 'T'.repeat(r.length));
    }
    const bin = readFileSync(`${dir}/${data.terrain.file}`);
    const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
    ground.buildings = new BuildingFootprints(JSON.parse(readFileSync(`${dir}/buildings.json`, 'utf8')).buildings);
    const car = new Car(car2026(), ground);
    const spawn = ground.poseAt(-startBefore('dois-lagos'));
    car.reset(v3(spawn.x, 0, spawn.z), spawn.heading);
    const shaper = new InputShaper();
    let highest = 0, fastest = 0;
    for (let k = 0; k < 30 / DT; k++) {
      const cmd = shaper.update({ steer: 0, throttle: 1, brake: 0, analog: true }, car.forwardSpeed, DT, car);
      car.step(DT, { ...idleControls(), ...cmd });
      collideWalls(car, ground);
      const s = car.state;
      highest = Math.max(highest, s.pos.y - ground.sample(s.pos.x, s.pos.z).height);
      fastest = Math.max(fastest, Math.hypot(s.vel.x, s.vel.y, s.vel.z) * 3.6);
    }
    return { bodyHits: car.bodyHits, highest, fastest };
  };
  it('stays on the ground (it used to sink through and fire the car hundreds of metres up)', () => {
    // Tarmac run-off throughout, so a rebuild of the surface map doesn't change how the car arrives at the barrier.
    const r = crash(true);
    expect(r.bodyHits).toBeGreaterThan(0); // it did crash and tumble
    expect(r.highest).toBeLessThan(3);
    expect(r.fastest).toBeLessThan(360);
  }, 60_000);
  it('stays on the ground on the surfaces that ship', () => {
    const r = crash(false);
    expect(r.highest).toBeLessThan(3);
    expect(r.fastest).toBeLessThan(360);
  }, 60_000);
});
