import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { qFromAxisAngle, qMul, qRotate, v3 } from '@fz/sim/math';
import { car2026 } from '@fz/sim/params';
import { terrainFromBin, type TrackData } from '@fz/sim/track/data';
import { TrackGround } from '@fz/sim/track/ground';
import { FREE_HEAVE, settleGhost } from './ghostGround';

const p = car2026(), Z = v3(0, 0, 1), Y = v3(0, 1, 0);
const slope = (k: number, y = 0) => ({ height: (x: number) => y + k * x });

describe('settleGhost', () => {
  it('leaves a ghost on an unchanged road as recorded, suspension and lean included', () => {
    const pos = v3(3, 3 * 0.1 + p.cgHeight + 0.03, 7), rot = qFromAxisAngle(Z, Math.atan(0.1) + 0.02);
    const g = settleGhost(pos, rot, slope(0.1), p);
    expect(g.rot).toEqual(rot);
    expect(g.pos.y).toBeCloseTo(pos.y, 9);
  });

  it('brings a buried or floating ghost to the road, whatever way it faces', () => {
    for (const yaw of [0, 1, 2.5, -2]) for (const off of [-1.7, 1.1]) {
      const g = settleGhost(v3(0, p.cgHeight + off, 0), qFromAxisAngle(Y, yaw), slope(0), p);
      expect(g.pos.y).toBeCloseTo(p.cgHeight, 9);
    }
  });

  it('turns a ghost from a steeper road onto the new slope, keeping its heading', () => {
    for (const yaw of [0, Math.PI]) {
      const rot = qMul(qFromAxisAngle(Z, Math.atan(-0.24)), qFromAxisAngle(Y, yaw)), g = settleGhost(v3(0, 5, 0), rot, slope(-0.12), p);
      const up = qRotate(g.rot, Y), nose = qRotate(g.rot, v3(1, 0, 0));
      expect(up.x / up.y).toBeCloseTo(0.12, 6);
      expect(Math.sign(nose.x)).toBe(yaw ? -1 : 1);
      expect(nose.z).toBeCloseTo(0, 6);
    }
  });

  it('never pops as the road gap grows', () => {
    let last = 0;
    for (let off = 0; off < 0.5; off += 0.005) {
      const y = settleGhost(v3(0, p.cgHeight + off, 0), qFromAxisAngle(Y, 0), slope(0), p).pos.y - p.cgHeight;
      expect(Math.abs(y - last)).toBeLessThanOrEqual(0.005 + 1e-9);
      last = y;
    }
  });

  it('puts a flat ghost on the road anywhere on Port Azur', () => {
    const dir = 'public/track/port-azur', data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData, bin = readFileSync(`${dir}/terrain.bin`);
    const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
    for (let s = 0; s < ground.length; s += 10) {
      const q = ground.poseAt(s), flat = qFromAxisAngle(Y, q.heading), g = settleGhost(v3(q.x, q.y + 1.6, q.z), flat, ground, p);
      expect(Math.abs(g.pos.y - q.y - p.cgHeight), `${s} m`).toBeLessThan(FREE_HEAVE + 0.05);
      const again = settleGhost(g.pos, g.rot, ground, p);
      expect(again.pos.y).toBeCloseTo(g.pos.y, 2);
    }
  });
});
