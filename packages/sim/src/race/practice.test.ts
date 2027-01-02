// What the computer rivals have learnt in practice (scripts/track/practice.ts) holds: a clean lap, and a quick one, on the battery plan of a race.
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { Car, idleControls } from '../car';
import { v3 } from '../math';
import { car2026 } from '../params';
import { centrelinePath, Deployer, inZones, planEnergy } from '../strategy';
import { terrainFromBin, type TrackData } from '../track/data';
import { TrackGround } from '../track/ground';
import { tyresOff } from '../track/limits';
import { PRACTICE_STEP, RaceDriver } from '../track/raceDriver';
import { racingLine } from '../track/racingLine';
import { collideWalls } from '../track/walls';
import { LEVEL } from './levels';

const DT = 1 / 1000, MOST: Record<string, number> = { bergspiel: 70.5, 'port-azur': 71 }; // s: about the quickest tenth of our players' laps
const load = (id: string) => {
  const dir = `public/track/${id}`, data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData, bin = readFileSync(`${dir}/terrain.bin`);
  return { data, ground: new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength))), line: JSON.parse(readFileSync(`${dir}/raceline.json`, 'utf8')) as { offsets: number[]; practice?: number[] } };
};

it('every built-in circuit has been practised on, all the way round', () => {
  for (const id of readdirSync('public/track')) {
    const { ground, line } = load(id);
    expect(Math.abs(line.practice!.length * PRACTICE_STEP - ground.length), id).toBeLessThanOrEqual(PRACTICE_STEP);
  }
});

it.each(Object.keys(MOST))('a hard rival with %s to itself is quick, and keeps to the track', { timeout: 60_000 }, (id) => {
  const { data, ground, line } = load(id), P = car2026(), plan = planEnergy(P, centrelinePath(data.x, data.z), 'race');
  const driver = new RaceDriver(ground, racingLine(data, P, line.offsets), P, { practice: line.practice }), car = new Car(car2026(), ground), p = ground.poseAt(5), power = new Deployer();
  driver.pacing = (s) => driver.targetAt(s, LEVEL.hard.pace[1]);
  car.params.assists.autoShift = true;
  car.reset(v3(p.x, 0, p.z), p.heading, 50);
  let s = 5, laps = 0, t = 0, off = 0, wall = 0;
  while (laps < 2 && t < 200) {
    car.step(DT, { ...idleControls(), ...driver.drive(car), shiftUp: false, shiftDown: false, deploy: power.now(plan, s, car.state.soc, P.powertrain.rechargePerLap - car.state.lapRecharge, false), aeroZone: inZones(plan.straightZones, s, ground.length) });
    wall = Math.max(wall, collideWalls(car, ground));
    const at = ground.locate(car.state.pos.x, car.state.pos.z)!.s;
    if (at < s - ground.length / 2) { laps++; car.newLap(); }
    s = at;
    if (laps === 1) { t += DT; if (tyresOff(car.state, car.params, ground)) off += DT; }
  }
  expect(wall).toBe(0);
  expect(off).toBe(0);
  expect(t).toBeLessThan(MOST[id]);
});
