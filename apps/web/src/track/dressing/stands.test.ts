import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { terrainFromBin, type TrackData } from '@fz/sim/track/data';
import { TrackGround } from '@fz/sim/track/ground';
import { fenceSpots } from './crowd';
import { buildStructures, type DressingData } from './stands';

const dir = 'public/track/brianza-park';
const data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData;
const bin = readFileSync(`${dir}/terrain.bin`);
const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
const dressing = JSON.parse(readFileSync(`${dir}/buildings.json`, 'utf8')) as DressingData;
const { mesh, seats } = buildStructures(ground, dressing, new THREE.Texture());

describe('grandstands and buildings', () => {
  it('has the main stands from OSM', () => {
    expect(dressing.stands.length).toBeGreaterThanOrEqual(30);
    expect(dressing.podium).not.toBeNull();
    expect(dressing.buildings.some((b) => b.kind === 'pit')).toBe(true);
  });

  it('keeps every structure out of the drivable area below 5 m', () => {
    const pos = mesh.geometry.getAttribute('position');
    let worst = Infinity;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const tp = ground.locate(x, z);
      if (!tp || y > ground.sectionHeight(tp.j, tp.t, tp.d) + 5) continue;
      worst = Math.min(worst, Math.abs(tp.d) - ground.wallAt(tp));
    }
    expect(worst).toBeGreaterThan(0);
  });

  it('seats thousands of spectators', () => {
    const fence = fenceSpots(ground, dressing.stands);
    expect(seats.length).toBeGreaterThan(20000);
    expect(fence.length).toBeGreaterThan(2000);
    console.log(`crowd: ${seats.length} seated + ${fence.length} along fences, ${mesh.geometry.getAttribute('position').count} structure vertices`);
  });
});
