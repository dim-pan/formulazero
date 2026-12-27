import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { terrainFromBin, type TrackData } from '@fz/sim/track/data';
import { TrackGround } from '@fz/sim/track/ground';
import { barrierLines } from '@fz/sim/track/barrierLine';
import { SPECIES, buildTree } from './treeGen';
import { parseTreesBin } from './trees';

const dir = 'public/track/brianza-park';
const data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData;
const bin = readFileSync(`${dir}/terrain.bin`);
const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
const tb = readFileSync(`${dir}/trees.bin`);
const trees = parseTreesBin(tb.buffer.slice(tb.byteOffset, tb.byteOffset + tb.byteLength));
const tris = (g: { index: { count: number } | null }) => g.index!.count / 3;

describe('park trees', () => {
  it('builds every species at a mature park height and within the triangle budget', () => {
    for (const sp of SPECIES) {
      const full = buildTree(sp, 1), lite = buildTree(sp, 1, true);
      full.leaves.computeBoundingBox();
      const top = full.leaves.boundingBox!.max.y;
      // Mature trees 15-30 m (understory 4-11 m), measured to the top of the foliage.
      if (sp.name === 'shrub') expect(top).toBeGreaterThan(4); else expect(top).toBeGreaterThan(15);
      expect(top).toBeLessThan(32);
      expect(tris(full.bark) + tris(full.leaves)).toBeLessThan(4000);
      expect(tris(lite.bark) + tris(lite.leaves)).toBeLessThan(1600);
    }
  });

  it('covers the park with tens of thousands of trees, all known species', () => {
    expect(trees.x.length).toBeGreaterThan(30000);
    expect(trees.x.length).toBeLessThan(60000);
    expect(Math.max(...trees.sp)).toBeLessThan(SPECIES.length);
  });

  it('keeps every trunk more than 3 m outside the barrier lines (so off the kerbs and run-off)', () => {
    const bl = barrierLines(ground);
    const out = { pen: 0, ox: 0, oz: 0 };
    let worstBarrier = Infinity, worstKerb = Infinity, checked = 0;
    for (let i = 0; i < trees.x.length; i++) {
      const p = ground.locate(trees.x[i], trees.z[i]);
      if (!p) continue;
      checked++;
      // pen > 0 is outside the barrier, away from the track.
      bl.penetration(p.d < 0 ? -1 : 1, p.j, trees.x[i], trees.z[i], out);
      worstBarrier = Math.min(worstBarrier, out.pen);
      const edge = data.halfWidth[p.j] + (p.d < 0 ? data.kerbL[p.j] : data.kerbR[p.j]);
      worstKerb = Math.min(worstKerb, Math.abs(p.d) - edge);
    }
    expect(checked).toBeGreaterThan(5000);
    expect(worstBarrier).toBeGreaterThan(3);
    expect(worstKerb).toBeGreaterThan(3);
  });

  it('keeps trunks out of buildings', () => {
    const dress = JSON.parse(readFileSync(`${dir}/buildings.json`, 'utf8')) as { buildings: { poly: [number, number][] }[] };
    const inside = (poly: [number, number][], x: number, z: number) => {
      let c = false;
      for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) {
        const [xa, za] = poly[a], [xb, zb] = poly[b];
        if ((za > z) !== (zb > z) && x < ((xb - xa) * (z - za)) / (zb - za) + xa) c = !c;
      }
      return c;
    };
    let hits = 0;
    for (const b of dress.buildings) for (let i = 0; i < trees.x.length; i++) if (inside(b.poly, trees.x[i], trees.z[i])) hits++;
    expect(hits).toBe(0);
  });
});
