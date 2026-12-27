// The drawn barrier faces must sit on the line collideWalls uses, all the way round the lap.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { terrainFromBin, type TrackData } from '@fz/sim/track/data';
import { TrackGround } from '@fz/sim/track/ground';
import { barrierLines } from '@fz/sim/track/barrierLine';
import { kindAt, linePoint, tyreAt, type Side } from './layout';

const dir = 'public/track/brianza-park';
const data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData;
const bin = readFileSync(`${dir}/terrain.bin`);
const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));

describe('barrier line vs collision', () => {
  for (const side of [-1, 1] as Side[]) {
    it(`${side < 0 ? 'left' : 'right'} barrier face is where collideWalls pushes back`, () => {
      const lines = barrierLines(ground);
      const hit = { pen: 0, ox: 0, oz: 0 };
      let wrong = 0;
      for (let i = 0; i < ground.n; i++) {
        const a = linePoint(ground, side, i), b = linePoint(ground, side, (i + 1) % ground.n);
        // Sample points and segment midpoints, 30 cm either side of the drawn face (the tightest
        // straightened inside line at the first chicane is the limiting case).
        for (const [x, z] of [[a.x, a.z], [(a.x + b.x) / 2, (a.z + b.z) / 2]]) {
          for (const off of [-0.3, 0.3]) {
            const px = x + a.ox * off, pz = z + a.oz * off;
            const tp = ground.locate(px, pz)!;
            expect(tp).not.toBeNull();
            if (Math.sign(tp.d) !== side) { wrong++; continue; } // collideWalls would test the other line
            lines.penetration(side, tp.j, px, pz, hit);
            if ((hit.pen > 0) !== (off > 0)) wrong++;
          }
        }
      }
      expect(wrong).toBe(0);
    });
  }

  it('every sample has a barrier type and tyre walls stay in front of it', () => {
    for (let i = 0; i < ground.n; i++) {
      for (const side of [-1, 1] as Side[]) {
        expect(kindAt(i * data.step, side)).toBeTruthy();
        const t = tyreAt(i * data.step, side);
        expect(t).toBeGreaterThanOrEqual(0);
        expect(t).toBeLessThanOrEqual(1);
      }
    }
  });
});
