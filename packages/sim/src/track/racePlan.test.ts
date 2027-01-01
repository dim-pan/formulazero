// The race plan has to last: laps on it must not run the battery flat, nor flicker, and the last one uses what is left.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Car, idleControls } from '../car';
import { v3 } from '../math';
import { car2026 } from '../params';
import { SUPERCLIP_KW, centrelinePath, Deployer, inZones, planEnergy } from '../strategy';
import { terrainFromBin, type TrackData } from './data';
import { TrackGround } from './ground';
import { RaceDriver } from './raceDriver';
import { racingLine } from './racingLine';

const DT = 1 / 1000, LAPS = 5, LAST = LAPS - 1;

describe('race energy plan', () => {
  for (const id of ['goldstone', 'bergspiel', 'dois-lagos', 'eau-bleue']) {
    it(`${id}: lasts ${LAPS} laps, and spends what is left on the last`, { timeout: 180_000 }, () => {
      const dir = `public/track/${id}`, data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData, bin = readFileSync(`${dir}/terrain.bin`);
      const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
      const { offsets } = JSON.parse(readFileSync(`${dir}/raceline.json`, 'utf8')) as { offsets: number[] };
      const params = car2026(), car = new Car(params, ground), driver = new RaceDriver(ground, racingLine(data, params, offsets), params);
      const plan = planEnergy(params, centrelinePath(data.x, data.z), 'race'), start = ground.poseAt(20), atLine: number[] = [], low: number[] = [], switches: number[] = [], power = new Deployer();
      car.reset(v3(start.x, 0, start.z), start.heading, 60);
      let s = 20, deploy = false, flat = true;
      for (let i = 0; atLine.length < LAPS && i < 600 / DT; i++) {
        const S = car.state, here = i % 16 === 0 ? ground.locate(S.pos.x, S.pos.z) : null;
        if (here) {
          if (s > 0.8 * plan.length && here.s < 0.2 * plan.length) { atLine.push(S.soc); car.newLap(); }
          s = here.s;
        }
        const lap = atLine.length, cmd = driver.drive(car), was: boolean = deploy;
        if (here) deploy = power.now(plan, s, S.soc, params.powertrain.rechargePerLap - S.lapRecharge, lap === 0, lap === LAST);
        if (deploy !== was && cmd.throttle > 0.9 && flat) switches[lap] = (switches[lap] ?? 0) + 1;
        flat = cmd.throttle > 0.9;
        low[lap] = Math.min(low[lap] ?? Infinity, S.soc);
        car.step(DT, {
          ...idleControls(), ...cmd, aeroZone: inZones(plan.straightZones, s, plan.length),
          deploy,
          superclipKw: inZones(plan.clipZones, s, plan.length) && car.forwardSpeed * 3.6 > plan.clipKmh ? SUPERCLIP_KW : 0,
        });
      }
      expect(atLine).toHaveLength(LAPS);
      expect(atLine[LAST - 1]).toBeGreaterThan(0.3 * params.powertrain.esCapacity);
      expect(Math.abs(atLine[LAST - 1] - atLine[LAST - 2])).toBeLessThan(0.15e6); // settled, not still falling
      expect(Math.min(...low)).toBeGreaterThan(0.1e6); // never flat on the way round
      expect(Math.max(...switches)).toBeLessThanOrEqual(3 * plan.deployZones.length); // on and off once a window, and some for spare charge
      expect(atLine[LAST]).toBeLessThan(0.15 * params.powertrain.esCapacity);
    });
  }
});
