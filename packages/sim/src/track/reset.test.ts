import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Car, idleControls } from '../car';
import { car2026 } from '../params';
import { terrainFromBin, type TrackData } from './data';
import { TrackGround } from './ground';

// Players: "bounce of reset in sloping ground". Placed level on a hill, the car was thrown up to 1.5 m into the air.
describe('reset on a slope', () => {
  for (const id of ['dois-lagos', 'eau-bleue', 'sandia-park', 'bergspiel', 'port-azur']) {
    it(`${id}: settles without a hop, at rest and rolling`, { timeout: 60000 }, () => {
      const data = JSON.parse(readFileSync(`public/track/${id}/track.json`, 'utf8')) as TrackData, bin = readFileSync(`public/track/${id}/terrain.bin`);
      const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
      const p = car2026();
      for (const speed of [0, 60 / 3.6]) for (let s = 0; s < ground.length; s += 80) {
        const car = new Car(p, ground), q = ground.poseAt(s);
        car.reset({ x: q.x, y: 0, z: q.z }, q.heading, speed);
        let rise = 0;
        for (let k = 0; k < 800; k++) {
          car.step(1 / 1000, idleControls());
          const P = car.state.pos;
          rise = Math.max(rise, P.y - ground.sample(P.x, P.z).height - p.cgHeight);
        }
        expect(rise, `${id} ${s} m at ${speed.toFixed(0)} m/s`).toBeLessThan(0.05);
      }
    });
  }
});
