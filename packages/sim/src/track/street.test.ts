import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Car, GRAVITY, idleControls } from '../car';
import { car2026 } from '../params';
import { terrainFromBin, type TrackData } from './data';
import { barrierLines } from './barrierLine';
import { TrackGround } from './ground';
import { BarrierTouch, LIMITS_WARNINGS } from './limits';
import { RaceDriver } from './raceDriver';
import { racingLine } from './racingLine';
import { collideWalls } from './walls';

const dir = 'public/track/port-azur';
const data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData;
const bin = readFileSync(`${dir}/terrain.bin`);
const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
const ref = (JSON.parse(readFileSync(`${dir}/raceline.json`, 'utf8')) as { offsets: number[] }).offsets;

describe('street circuit', () => {
  // The ground lookup ignores height: a point nearer another leg gets that leg's road and barrier.
  it('keeps everything inside the barriers nearest its own part of the lap', () => {
    const n = data.x.length, lines = barrierLines(ground), wrong: string[] = [];
    for (let i = 0; i < n; i++) for (const side of [-1, 1] as const) {
      const [x, z] = lines.point(side, i), l = Math.hypot(x - data.x[i], z - data.z[i]), over = 1 + 0.2 / l; // 0.2 m into the barrier
      const at = ground.locate(data.x[i] + (x - data.x[i]) * over, data.z[i] + (z - data.z[i]) * over)!;
      const apart = Math.abs(at.s - i * data.step), gap = Math.min(apart, ground.length - apart);
      if (gap > 45) wrong.push(`${(i * data.step).toFixed(0)} m -> ${at.s.toFixed(0)} m`);
    }
    expect(wrong).toEqual([]);
  });

  it('scraping the left barrier below the hairpin keeps the car on its own road', () => {
    const car = new Car(car2026(), ground), p = ground.poseAt(1285), i = Math.round(1285 / data.step), d = data.wallL[i] - 1.4;
    car.reset({ x: p.x - Math.sin(p.heading) * d, y: p.y, z: p.z - Math.cos(p.heading) * d }, p.heading, 12);
    let hit = 0, high = 0, s = 1285;
    for (let t = 0; t < 4 && s < 1335; t += 1 / 2000) {
      car.step(1 / 2000, { ...idleControls(), steer: 0.03, throttle: 0.2 });
      hit = Math.max(hit, collideWalls(car, ground));
      const at = ground.locate(car.state.pos.x, car.state.pos.z)!;
      s = at.s; high = Math.max(high, car.state.pos.y - ground.poseAt(s).y);
      expect(s, 'on the lower leg').toBeGreaterThan(1280);
    }
    expect(hit).toBeGreaterThan(0);
    expect(high).toBeLessThan(1);
  });

  /** One lap by the race driver from the line. */
  function lap(pace: number) {
    const params = car2026(), car = new Car(params, ground), touch = new BarrierTouch();
    const driver = new RaceDriver(ground, racingLine(data, params, ref), params, { pace });
    const p = ground.poseAt(0);
    car.reset({ x: p.x, y: p.y, z: p.z }, p.heading, driver.target(0) * 0.8);
    const hits: number[] = [], deleted: number[] = [], kept: number[] = [];
    let last = 0, gone = 0, t = 0, light = Infinity, lightAt = 0;
    for (; t < 200 && gone < ground.length; t += 1 / 2000) {
      car.step(1 / 2000, { ...idleControls(), ...driver.drive(car) });
      const at = ground.locate(car.state.pos.x, car.state.pos.z)!, hit = collideWalls(car, ground);
      if (hit > 0) hits.push(Math.round(at.s));
      const e = touch.update(hit, Math.hypot(car.state.vel.x, car.state.vel.z), 1 / 2000);
      if (e === 'leaned') deleted.push(Math.round(at.s)); else if (e === 'kept') kept.push(Math.round(at.s));
      let ds = at.s - last;
      if (ds < -ground.length / 2) ds += ground.length; else if (ds > ground.length / 2) ds -= ground.length;
      gone += ds; last = at.s;
      const load = car.state.wheels.reduce((a, w) => a + w.load, 0) / (params.mass * GRAVITY);
      if (t > 1 && load < light) { light = load; lightAt = at.s; }
    }
    return { t, gone, hits, deleted, kept, light, lightAt };
  }

  it('can be lapped without touching a barrier, with the car pressed to the road all the way', { timeout: 120000 }, () => {
    const r = lap(0.75);
    console.log(`street lap ${r.t.toFixed(1)} s, lightest ${(r.light * 100).toFixed(0)} % of the car's weight at ${r.lightAt.toFixed(0)} m`);
    expect(r.gone).toBeGreaterThanOrEqual(ground.length);
    expect(r.hits).toEqual([]);
    expect(r.t).toBeLessThan(110); // real qualifying laps here are about 70 s; this driver holds back 25 %
    expect(r.light, 'share of the weight on the tyres').toBeGreaterThan(0.3); // the hill once threw the car clear of the road
  });

  it('deletes a lap that leans on the barriers instead of braking, and counts it in a race', { timeout: 120000 }, () => {
    const r = lap(1.6);
    expect(r.deleted.length).toBeGreaterThan(0);
    expect(r.kept.length, 'leans that kept their speed').toBeGreaterThan(LIMITS_WARNINGS - 1);
  });
});
