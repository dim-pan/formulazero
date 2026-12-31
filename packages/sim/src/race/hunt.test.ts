import { describe, expect, it } from 'vitest';
import { random } from './botRace';
import { Hunts } from './hunt';
import { LEVEL, LEVELS } from './levels';
import { Pack } from './pack';

const DT = 0.1;
/** Minutes of four rivals that close up behind the player when they hunt; `works`: a strike gets by. */
const watch = (level: (typeof LEVELS)[number], works: boolean, seed: number, seconds = 300) => {
  const h = new Hunts(LEVEL[level].hunt, 4, random(seed)), gap = [-0.5, -0.7, -0.9, -1.1], strikes = [0, 0, 0, 0];
  let passes = 0, most = 0;
  for (let t = 0; t < seconds; t += DT) {
    for (let i = 0; i < 4; i++) {
      const was = h.now[i], aim = h.update(i, t, gap[i], h.now[i] !== null && gap[i] < 0, false, DT, () => passes++);
      if (h.now[i] === 'strike' && was !== 'strike') strikes[i]++;
      const to = aim === null ? -0.5 - 0.2 * i : !works ? Math.min(aim, -0.2) : aim;
      gap[i] += Math.max(-0.02, Math.min(0.02, to - gap[i]));
    }
    most = Math.max(most, h.now.filter(Boolean).length);
  }
  return { strikes, passes, most };
};

describe('hunting the player', () => {
  it('is for every rival: none has a fixed part', () => {
    for (const level of LEVELS) {
      const sum = [1, 2, 3, 4, 5].map((seed) => watch(level, true, seed).strikes).reduce((a, b) => a.map((x, i) => x + b[i]));
      expect(Math.min(...sum), level).toBeGreaterThan(0.4 * Math.max(...sum));
    }
  });

  it('comes from the slipstream, half of them at a time at most, and more often with the level', () => {
    const tries = LEVELS.map((l) => [1, 2, 3].reduce((a, seed) => a + watch(l, true, seed).strikes.reduce((x, y) => x + y), 0));
    expect(tries[1]).toBeGreaterThan(tries[0]);
    expect(tries[2]).toBeGreaterThan(0.97 * tries[1]); // from medium on there is always somebody at it, and no more than half of them may be
    for (const k of [0, 1] as const) { const rest = LEVELS.map((l) => LEVEL[l].hunt.rest[k]); expect(rest[1]).toBeLessThan(rest[0]); expect(rest[2]).toBeLessThan(rest[1]); }
    expect(watch('hard', true, 1).most).toBeLessThanOrEqual(2);
    const h = new Hunts(LEVEL.hard.hunt, 4, random(1));
    h.update(0, 20, -0.3, true, false, DT, () => {});
    expect(h.now[0]).toBe('stalk'); // closes up first
    for (let t = 20; t < 21; t += DT) h.update(0, t, -0.3, true, false, DT, () => {});
    expect(h.now[0]).toBe('strike');
  });

  it('ends with the pass, or gives up and leaves it to the next one', () => {
    expect(watch('medium', true, 2).passes).toBeGreaterThan(3);
    const none = watch('medium', false, 2);
    expect(none.passes).toBe(0);
    expect(Math.min(...none.strikes)).toBeGreaterThan(0);
  });

  it('goes at once with more left in the battery than the player and a straight to use it on, and waits for one without', () => {
    const go = (edge: number, able: boolean) => {
      const h = new Hunts(LEVEL.medium.hunt, 4, random(1));
      h.update(0, 20, -0.6, false, false, DT, () => {}, { fit: true, edge, able, dry: false });
      return h.now[0];
    };
    expect(go(0.3, true)).toBe('strike');
    expect(go(0.3, false)).toBe('stalk');
    expect(go(-0.1, true)).toBe('stalk');
  });

  it('comes out from behind the player when it has caught them, on whatever battery, but gives it a rest after a try', () => {
    const h = new Hunts(LEVEL.easy.hunt, 4, random(1)), means = { fit: false, edge: -0.5, able: false, dry: false };
    h.update(0, 20, -0.4, false, false, DT, () => {}, { ...means, run: 0.5 });
    expect(h.now[0]).not.toBe('strike');
    h.update(0, 20.1, -0.4, false, false, DT, () => {}, { ...means, run: Infinity });
    expect(h.now[0]).toBe('strike');
    h.update(0, 20.2, -0.4, false, true, DT, () => {});
    h.update(0, 25, -0.4, false, false, DT, () => {}, { ...means, run: Infinity });
    expect(h.now[0]).not.toBe('strike');
  });

  it('goes for it at the start of a straight it is right behind the player on, once per straight', () => {
    const go = (straight: number | null, gap = -0.4) => {
      const h = new Hunts(LEVEL.hard.hunt, 4, random(1)), means = { fit: false, edge: -0.5, able: false, dry: false };
      h.update(0, 20, gap, false, false, DT, () => {}, { ...means, straight });
      return h;
    };
    expect(go(1200).now[0]).toBe('strike'); // on whatever battery, with no time in the slipstream first
    expect(go(null).now[0]).toBeNull(); // no straight to use
    expect(go(1200, -1.3).now[0]).not.toBe('strike'); // not close enough
    // It makes up its mind once: somebody who does not dare now does not a moment later either.
    const tries = (straights: (k: number) => number) => {
      let n = 0;
      for (let seed = 1; seed <= 40; seed++) {
        const h = new Hunts({ ...LEVEL.easy.hunt, dares: 0.3 }, 4, random(seed));
        for (let k = 0; k < 20 && h.now[0] !== 'strike'; k++) h.update(0, 20 + k * DT, -0.4, false, false, DT, () => {}, { fit: false, edge: -0.5, able: false, dry: false, straight: straights(k) });
        if (h.now[0] === 'strike') n++;
      }
      return n / 40;
    };
    expect(tries(() => 1200)).toBeLessThan(0.5);
    expect(tries((k) => 1200 + k)).toBeGreaterThan(0.9);
  });

  it('lets go once it has nothing left and is still behind', () => {
    const h = new Hunts(LEVEL.medium.hunt, 4, random(1)), means = { fit: true, edge: 0.3, able: true, dry: false };
    h.update(0, 20, -0.4, false, false, DT, () => {}, means);
    let t = 20;
    for (; h.now[0] === 'strike' && t < 40; t += DT) h.update(0, t, -0.4, false, false, DT, () => {}, { ...means, edge: -0.3, dry: true });
    expect(t - 20).toBeLessThan(5);
  });

  it('leaves a player who is down alone, and does not start from far back', () => {
    const h = new Hunts(LEVEL.hard.hunt, 4, random(1));
    for (let t = 0; t < 30; t += DT) h.update(0, t, -0.3, true, true, DT, () => {});
    expect(h.now[0]).toBeNull();
    for (let t = 30; t < 60; t += DT) h.update(0, t, -4, false, false, DT, () => {});
    expect(h.now[0]).toBeNull();
  });

  it('gives a rival that got by the place just ahead, without changing how many are ahead', () => {
    const p = new Pack(LEVEL.medium, 4, random(3)), places = [...p.want].sort();
    p.take(2);
    expect(p.want[2]).toBe(Math.min(...p.want.filter((w) => w > 0)));
    expect([...p.want].sort()).toEqual(places);
  });

  it('and defending both get better with the level', () => {
    const d = LEVELS.map((l) => LEVEL[l].defence), h = LEVELS.map((l) => LEVEL[l].hunt);
    for (const k of ['often', 'full', 'sight', 'push'] as const) { expect(d[1][k]).toBeGreaterThan(d[0][k]); expect(d[2][k]).toBeGreaterThan(d[1][k]); }
    expect(h[2].dares).toBeGreaterThan(h[1].dares);
    expect(h[1].dares).toBeGreaterThan(h[0].dares);
    const n = LEVELS.map((l) => LEVEL[l].nerve);
    for (const k of ['commits', 'late'] as const) { expect(n[1][k]).toBeGreaterThan(n[0][k]); expect(n[2][k]).toBeGreaterThan(n[1][k]); }
    expect(n[2].commits).toBeLessThan(1); // even the best backs off now and then
  });
});
