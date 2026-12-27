import { readFileSync } from 'node:fs';
import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { terrainFromBin, type TrackData } from '@fz/sim/track/data';
import { TrackGround } from '@fz/sim/track/ground';
import type { CityData } from './data';
import { buildStreet, landGeometry } from './street';

const dir = 'public/track/port-azur';
const data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData;
const bin = readFileSync(`${dir}/terrain.bin`);
const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
const city = JSON.parse(readFileSync(`${dir}/city.json`, 'utf8')) as CityData;

/** Lap distances where a surface rises above the road between the white lines. */
function onRoad(g: THREE.BufferGeometry): number[] {
  const p = g.getAttribute('position'), ix = g.index, bad = new Set<number>(), n = ix ? ix.count : p.count;
  const v = (k: number) => { const i = ix ? ix.getX(k) : k; return [p.getX(i), p.getY(i), p.getZ(i)]; };
  for (let k = 0; k < n; k += 3) {
    const t = [v(k), v(k + 1), v(k + 2)];
    for (let a = 0; a <= 4; a++) for (let b = 0; a + b <= 4; b++) {
      const q = [0, 1, 2].map((c) => (t[0][c] * a + t[1][c] * b + t[2][c] * (4 - a - b)) / 4), at = ground.locate(q[0], q[2]);
      if (!at || Math.abs(at.d) > data.halfWidth[at.j]) continue;
      const over = q[1] - ground.height(q[0], q[2]);
      if (over > 0.02 && over < 4.5) bad.add(Math.round(at.s / 10) * 10);
    }
  }
  return [...bad].sort((a, b) => a - b);
}

describe('street scenery', () => {
  const S = buildStreet(ground, city);
  it('keeps the land under the road, between the legs of the hairpin too', () => { expect(onRoad(landGeometry(ground))).toEqual([]); });
  for (const k of ['paving', 'verge', 'stone'] as const) it(`keeps the ${k} off the road`, () => { expect(onRoad(S[k].build())).toEqual([]); });
});
