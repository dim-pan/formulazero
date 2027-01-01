// The race plan has to last: laps on it must not run the battery flat, on the tracks where the lap model is furthest off.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Car, idleControls } from '../car';
import { v3 } from '../math';
import { car2026 } from '../params';
import { SUPERCLIP_KW, centrelinePath, deployNow, inZones, planEnergy } from '../strategy';
import { terrainFromBin, type TrackData } from './data';
import { TrackGround } from './ground';
import { RaceDriver } from './raceDriver';
import { racingLine } from './racingLine';

const DT = 1 / 1000, LAPS = 5;

describe('race energy plan', () => {
  for (const id of ['goldstone', 'bergspiel']) {
    it(`${id}: still has charge for the boost after ${LAPS} laps`, { timeout: 180_000 }, () => {
      const dir = `public/track/${id}`, data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData, bin = readFileSync(`${dir}/terrain.bin`);
      const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
      const { offsets } = JSON.parse(readFileSync(`${dir}/raceline.json`, 'utf8')) as { offsets: number[] };
      const params = car2026(), car = new Car(params, ground), driver = new RaceDriver(ground, racingLine(data, params, offsets), params);
      const plan = planEnergy(params, centrelinePath(data.x, data.z), 'race'), start = ground.poseAt(20), atLine: number[] = [];
      car.reset(v3(start.x, 0, start.z), start.heading, 60);
      let s = 20;
      for (let i = 0; atLine.length < LAPS && i < 600 / DT; i++) {
        const S = car.state, here = i % 16 === 0 ? ground.locate(S.pos.x, S.pos.z) : null;
        if (here) {
          if (s > 0.8 * plan.length && here.s < 0.2 * plan.length) { atLine.push(S.soc); car.newLap(); }
          s = here.s;
        }
        car.step(DT, {
          ...idleControls(), ...driver.drive(car), aeroZone: inZones(plan.straightZones, s, plan.length),
          deploy: deployNow(plan, s, S.soc, params.powertrain.rechargePerLap - S.lapRecharge, atLine.length === 0),
          superclipKw: inZones(plan.clipZones, s, plan.length) && car.forwardSpeed * 3.6 > plan.clipKmh ? SUPERCLIP_KW : 0,
        });
      }
      console.log(`${id}: charge at the line ${atLine.map((e) => (e / 1e6).toFixed(2)).join(', ')} MJ`);
      expect(atLine).toHaveLength(LAPS);
      expect(atLine[LAPS - 1]).toBeGreaterThan(0.2 * params.powertrain.esCapacity);
      expect(Math.abs(atLine[LAPS - 1] - atLine[LAPS - 2])).toBeLessThan(0.1e6); // settled, not still falling
    });
  }
});
