import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { car2026 } from '../params';
import { TRACKS } from '../rules';
import { terrainFromBin, type TrackData } from './data';
import { TrackGround } from './ground';
import { gridBoxes, gridPose } from './grid';

function load(id: string) {
  const dir = `public/track/${id}`;
  const data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData;
  const bin = readFileSync(`${dir}/terrain.bin`);
  return new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
}

const noseX = car2026().front.x + 0.9; // walls.ts outline: front wing tip

describe.each(Object.keys(TRACKS))('starting grid at %s', (id) => {
  const ground = load(id);
  const boxes = gridBoxes(ground);
  const poses = boxes.map((b) => gridPose(ground, b.slot, noseX));

  it('has as many boxes as the leaderboard rules say (the server sizes rooms from it)', () => {
    expect(boxes.length).toBe(TRACKS[id].gridSlots);
    expect(boxes.length).toBe(22); // a full 2026 field
    expect(TRACKS[id].lengthM).toBeCloseTo(ground.length, 1); // the race server counts laps with it
    expect(ground.data.startLine).toBe(0); // and assumes the line is at lap distance 0
  });

  it('puts pole closest to the line, then staggers left and right', () => {
    const behind = boxes.map((b) => ground.data.startLine - b.s);
    expect(behind[0]).toBeGreaterThan(0);
    for (let k = 1; k < boxes.length; k++) {
      expect(behind[k]).toBeGreaterThan(behind[k - 1]);
      expect(Math.sign(boxes[k].d)).toBe(-Math.sign(boxes[k - 1].d));
    }
  });

  it('places every car inside its box, on the track, facing the lap direction', () => {
    poses.forEach((p, k) => {
      const at = ground.locate(p.x, p.z)!;
      expect(Math.abs(at.d - boxes[k].d)).toBeLessThan(0.05); // centred in the box
      expect(Math.abs(at.d) + 1).toBeLessThan(ground.data.halfWidth[at.j]); // car half width stays on the asphalt
      const lane = ground.poseAt(at.s).heading;
      expect(Math.abs(Math.atan2(Math.sin(p.heading - lane), Math.cos(p.heading - lane)))).toBeLessThan(0.05);
    });
  });

  it('keeps cars clear of each other', () => {
    for (let a = 0; a < poses.length; a++) {
      for (let b = a + 1; b < poses.length; b++) {
        expect(Math.hypot(poses[a].x - poses[b].x, poses[a].z - poses[b].z)).toBeGreaterThan(5); // a car is ~5.6 m long, 2 m wide
      }
    }
  });
});
