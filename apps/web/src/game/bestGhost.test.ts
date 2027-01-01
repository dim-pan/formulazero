import { describe, expect, it } from 'vitest';
import { BestGhost, compareOn, isBest, type GhostStore } from './bestGhost';
import { GhostRecorder, type Ghost } from './ghostTrace';

/** A 100 m lap of `lapS` seconds, as the game records it. */
function lap(lapS: number, track = 'a'): Ghost {
  const rec = new GhostRecorder();
  for (let t = 0; t <= lapS + 0.2; t += 0.05) {
    const s = (t / lapS) * 100;
    rec.push({ time: t, pos: { x: s, y: 0, z: 0 }, rot: { x: 0, y: 0, z: 0, w: 1 }, vel: { x: 100 / lapS, y: 0, z: 0 }, steer: 0, throttleApplied: 1, brakeApplied: 0, mgukPower: 0, aeroBlend: 0 }, s % 100);
  }
  return rec.cut(0, lapS, 100, { track, simVersion: 2, lapMs: Math.round(lapS * 1000) })!;
}
const memory = (kept: Record<string, unknown> = {}) => {
  const store: GhostStore & { kept: Record<string, unknown> } = { kept, get: async (k) => structuredClone(kept[k]), put: async (k, g) => { kept[k] = structuredClone(g); } };
  return store;
};
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('Compare', () => {
  it('is on from the first visit until it is switched off, and gives way to a picked rival', () => {
    expect(compareOn(null, null)).toBe(true);
    expect(compareOn('1', null)).toBe(true);
    expect(compareOn('0', null)).toBe(false);
    expect(compareOn(null, 'rival')).toBe(false);
  });
});

describe('best lap for Compare', () => {
  it('is called the best only when no faster time is known', () => {
    expect(isBest(lap(5), null)).toBe(true);
    expect(isBest(lap(5), 5)).toBe(true);
    expect(isBest(lap(5), 4.2)).toBe(false);
  });

  it('keeps the fastest lap, and finds it again on the next visit', async () => {
    const store = memory();
    const best = new BestGhost('k', 'a', store);
    await best.ready;
    expect(best.lap).toBeNull();
    expect(best.offer(lap(5))).toBe(true);
    expect(best.offer(lap(6))).toBe(false);
    expect(best.offer(lap(4))).toBe(true);
    await settle();
    const again = new BestGhost('k', 'a', store);
    await again.ready;
    expect(again.lap?.header.lapMs).toBe(4000);
    expect(again.lap?.rows).toEqual(best.lap!.rows);
    expect(again.lap?.inputs).toEqual(best.lap!.inputs);
  });

  it('a lap finished before the saved one was read does not replace a faster one', async () => {
    const store = memory({ k: lap(4) });
    const best = new BestGhost('k', 'a', store);
    best.offer(lap(5));
    await best.ready;
    await settle();
    expect(best.lap?.header.lapMs).toBe(4000);
    expect((store.kept.k as Ghost).header.lapMs).toBe(4000);
  });

  it('keeps tracks apart, and ignores what is not a whole lap of this track', async () => {
    const broken = lap(3);
    const store = memory({ other: lap(4, 'b'), broken: { ...broken, rows: broken.rows.slice(13) }, junk: 'x' });
    for (const key of ['none', 'other', 'broken', 'junk']) {
      const best = new BestGhost(key, 'a', store);
      await best.ready;
      expect(best.lap).toBeNull();
    }
  });

  it('still works for the visit when the browser keeps nothing', async () => {
    const best = new BestGhost('k', 'a', { get: () => Promise.reject(new Error('blocked')), put: () => Promise.reject(new Error('blocked')) });
    await best.ready;
    expect(best.offer(lap(5))).toBe(true);
    await settle();
    expect(best.lap?.header.lapMs).toBe(5000);
  });
});
