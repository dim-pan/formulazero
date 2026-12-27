import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Car, idleControls, type Controls } from '../car';
import { qConj, qRotate } from '../math';
import { car2026 } from '../params';
import { SUPERCLIP_KW, centrelinePath, deployNow, inZones, planEnergy } from '../strategy';
import { terrainFromBin, type TrackData } from './data';
import { TrackGround } from './ground';
import { startBefore } from './load';
import { collideWalls } from './walls';
import { RaceDriver } from './raceDriver';
import { racingLine } from './racingLine';

const dir = 'public/track/brianza-park';
const data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData;
const bin = readFileSync(`${dir}/terrain.bin`);
const terrain = terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
const ground = new TrackGround(data, terrain);
const ref = (JSON.parse(readFileSync(`${dir}/raceline.json`, 'utf8')) as { offsets: number[] }).offsets;
const runUp0 = startBefore('brianza-park'); // hotlap start, m before the line

describe('race driver', () => {
  it('laps the racing line near the QSS time, cleanly and inside track limits', { timeout: 120000 }, () => {
    const params = car2026();
    const line = racingLine(data, params, ref);
    const driver = new RaceDriver(ground, line, params);
    const car = new Car(params, ground);
    // Strategy zones as in the game: straight-mode zones, planned deployment and superclipping.
    const plan = planEnergy(params, centrelinePath(data.x, data.z), 'qualifying');
    let zone: Partial<Controls> = {};
    // Flying lap: start 600 m before the line at the planned speed, time from the line round to the line.
    const s0 = ground.length - 600;
    const p = ground.poseAt(s0);
    car.reset({ x: p.x, y: 0, z: p.z }, p.heading, driver.target(s0));
    const dt = 1 / 2000;
    let lastS = s0, travelled = 0, t = 0, start = -1, impacts = 0, worstOut = -Infinity, worstSlip = 0;
    for (let k = 0; t < 200 && travelled < 600 + ground.length; k++) {
      if (k % 50 === 0) {
        const here = ground.locate(car.state.pos.x, car.state.pos.z)!;
        const aero = inZones(plan.straightZones, here.s, plan.length);
        const harvestLeft = params.powertrain.rechargePerLap - car.state.lapRecharge;
        zone = {
          aeroZone: aero,
          deploy: deployNow(plan, here.s, car.state.soc, harvestLeft, false),
          superclipKw: inZones(plan.clipZones, here.s, plan.length) && car.forwardSpeed * 3.6 > plan.clipKmh ? SUPERCLIP_KW : 0,
        };
      }
      car.step(dt, { ...idleControls(), ...driver.drive(car), ...zone });
      if (collideWalls(car, ground) > 0) impacts++;
      t += dt;
      const tp = ground.locate(car.state.pos.x, car.state.pos.z)!;
      let ds = tp.s - lastS;
      if (ds < -ground.length / 2) ds += ground.length;
      if (ds > ground.length / 2) ds -= ground.length;
      travelled += ds;
      lastS = tp.s;
      if (start < 0 && travelled >= 600) start = t;
      if (start >= 0) {
        // Track limits: a wheel must stay on the white line, so the centre is at most a half track past it.
        worstOut = Math.max(worstOut, Math.abs(tp.d) - data.halfWidth[tp.j] - params.front.halfTrack);
        const vb = qRotate(qConj(car.state.rot), car.state.vel);
        if (Math.abs(vb.x) > 10) worstSlip = Math.max(worstSlip, Math.abs(Math.atan2(vb.z, Math.abs(vb.x))) * 180 / Math.PI);
      }
    }
    const lap = t - start;
    console.log(`race driver lap ${lap.toFixed(2)} s, worst ${worstOut.toFixed(2)} m past the limit, ` +
      `sideslip ${worstSlip.toFixed(1)} deg, impacts ${impacts}`);
    expect(travelled).toBeGreaterThanOrEqual(600 + ground.length);
    expect(impacts).toBe(0);
    expect(worstOut).toBeLessThan(0);
    expect(worstSlip).toBeLessThan(15); // a twitch of oversteer at most, never a spin
    // QSS lap 81.6 s, pole 81.8 s. The full car loses a few seconds to load transfer and a 3 % corner margin,
    // and the centreline's first chicane is tighter than the real one; well under the 106 s centreline autopilot.
    expect(lap).toBeGreaterThan(82);
    expect(lap).toBeLessThan(92);
  });

  it('starts the hotlap at rest before the line and crosses it with the charge the lap plan starts with', { timeout: 120000 }, () => {
    const params = car2026();
    const driver = new RaceDriver(ground, racingLine(data, params, ref), params);
    const plan = planEnergy(params, centrelinePath(data.x, data.z), 'qualifying');
    // Run-up from the hotlap start (Parabolica entry) to the line; the old rule targeted the lap-end reserve.
    const runUp = (outLap: boolean) => {
      const car = new Car(params, ground);
      const s0 = ground.length - runUp0, p = ground.poseAt(s0);
      car.reset({ x: p.x, y: 0, z: p.z }, p.heading);
      let lastS = s0, deploy = false, t = 0;
      for (let k = 0; t < 60; k++) {
        const here = ground.locate(car.state.pos.x, car.state.pos.z)!;
        if (here.s < lastS - ground.length / 2) return { soc: car.state.soc, kmh: car.forwardSpeed * 3.6 };
        lastS = here.s;
        if (k % 25 === 0) {
          const left = params.powertrain.rechargePerLap - car.state.lapRecharge;
          deploy = deployNow(plan, here.s, car.state.soc, left, outLap);
        }
        car.step(1 / 1000, { ...idleControls(), ...driver.drive(car), deploy });
        collideWalls(car, ground);
        t += 1 / 1000;
      }
      throw new Error('never reached the line');
    };
    const now = runUp(true), old = runUp(false);
    console.log(`run-up to the line: ${(now.soc / 1e6).toFixed(2)} MJ at ${now.kmh.toFixed(0)} km/h ` +
      `(old rule ${(old.soc / 1e6).toFixed(2)} MJ at ${old.kmh.toFixed(0)} km/h)`);
    expect(now.soc).toBeGreaterThan(plan.startSoc - 0.1e6);
    expect(old.soc).toBeLessThan(now.soc - 0.5e6);
    expect(now.kmh).toBeGreaterThan(250); // a flying start all the same
  });

  it('keeps tyre temperatures settled over consecutive push laps', { timeout: 180000 }, () => {
    const params = car2026();
    const driver = new RaceDriver(ground, racingLine(data, params, ref), params, { pace: 1.03 }); // overdriving
    const car = new Car(params, ground);
    const s0 = ground.length - runUp0, p = ground.poseAt(s0);
    car.reset({ x: p.x, y: 0, z: p.z }, p.heading);
    const dt = 1 / 1000;
    const bulk: number[][] = [];
    let lastS = s0, t = 0, onStraight = 0, straightDrop = 0;
    while (bulk.length < 4 && t < 450) {
      car.step(dt, { ...idleControls(), ...driver.drive(car) });
      collideWalls(car, ground);
      t += dt;
      const here = ground.locate(car.state.pos.x, car.state.pos.z)!;
      if (here.s < lastS - ground.length / 2) bulk.push(car.state.wheels.map((w) => w.tempBulk));
      lastS = here.s;
      // Rear-left tread surface along the pit straight on the second lap: hot off the Parabolica, cool by the line.
      const rl = car.state.wheels[2].tempSurface;
      if (bulk.length === 2 && here.s > 5250) onStraight = Math.max(onStraight, rl);
      if (bulk.length === 3 && here.s < 100) straightDrop = Math.max(straightDrop, onStraight - rl);
    }
    const gain = (k: number) => Math.max(...bulk[k + 1].map((b, i) => b - bulk[k][i]));
    console.log(`tyre bulk at the line: ${bulk.map((b) => b.map((x) => x.toFixed(0)).join('/')).join(' | ')}, ` +
      `rear-left surface drop on the straight ${straightDrop.toFixed(0)} C`);
    expect(bulk.length).toBe(4);
    // Bulk settles within a few C per lap instead of running away; Pirelli's window tops out around 115-120 C.
    expect(gain(2)).toBeLessThan(5);
    expect(Math.max(...bulk[3])).toBeLessThan(115);
    // Surface cools by tens of C on a long straight while the bulk barely moves (Pirelli: ~30 C at Baku).
    expect(straightDrop).toBeGreaterThan(15);
  });

  // Players: "the tyre is over heated ... i feel like driving on ice" at Pearl Marina: the core gained 5-6 C every lap without end.
  for (const id of ['dois-lagos', 'pearl-marina', 'goldstone', 'sandia-park']) {
    it(`${id}: tyres settle over a stint instead of running away`, { timeout: 180000 }, () => {
      const D = JSON.parse(readFileSync(`public/track/${id}/track.json`, 'utf8')) as TrackData, b = readFileSync(`public/track/${id}/terrain.bin`);
      const g = new TrackGround(D, terrainFromBin(D.terrain, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
      const r = (JSON.parse(readFileSync(`public/track/${id}/raceline.json`, 'utf8')) as { offsets: number[] }).offsets;
      const params = car2026(), driver = new RaceDriver(g, racingLine(D, params, r), params, { pace: 1 });
      const car = new Car(params, g), s0 = g.length - 400, p = g.poseAt(s0);
      car.reset({ x: p.x, y: 0, z: p.z }, p.heading);
      const hottest: number[] = [];
      let lastS = s0;
      for (let t = 0; hottest.length < 5 && t < 700; t += 1 / 1000) {
        car.step(1 / 1000, { ...idleControls(), ...driver.drive(car) });
        const s = g.locate(car.state.pos.x, car.state.pos.z)!.s;
        if (s < lastS - g.length / 2) hottest.push(Math.max(...car.state.wheels.map((w) => w.tempBulk)));
        lastS = s;
      }
      expect(hottest.length).toBe(5);
      expect(hottest[4] - hottest[3]).toBeLessThan(1);
      expect(hottest[4]).toBeLessThan(110); // Pirelli's window tops out around 115-120 C
    });
  }
});
