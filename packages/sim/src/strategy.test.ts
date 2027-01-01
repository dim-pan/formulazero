import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { maxLatAccel } from './calibration/qss';
import { car2026 } from './params';
import { centrelinePath, Deployer, deployNow, deployWhileSaving, energySurplus, inZones, planEnergy, plannedSpend, raceSpendAhead, segmentTrack } from './strategy';
import type { TrackData } from './track/data';
import { startBefore } from './track/load';
import { racingLine } from './track/racingLine';

const data = JSON.parse(readFileSync('public/track/brianza-park/track.json', 'utf8')) as { x: number[]; z: number[] };
const path = centrelinePath(data.x, data.z);

describe('lap strategy', () => {
  it('labels the lap into alternating straights and corners from the start line', () => {
    const segs = segmentTrack(path);
    expect(segs[0].label).toBe('S1');
    expect(segs[0].kind).toBe('straight');
    segs.forEach((s, i) => expect(s.kind).toBe(i % 2 === 0 ? 'straight' : 'corner'));
    expect(segs.filter((s) => s.kind === 'straight').length).toBeGreaterThanOrEqual(4);
  });

  const plan = planEnergy(car2026(), path);
  it('puts straight-mode zones on the long straights only, never through the slow corners', () => {
    expect(plan.straightZones.length).toBeGreaterThanOrEqual(3);
    expect(plan.straightZones.length).toBeLessThanOrEqual(6);
    // Turn-1 chicane apex area (about 600-700 m) must be corner mode.
    expect(inZones(plan.straightZones, 650, plan.length)).toBe(false);
    // The main straight before the line is a zone.
    expect(inZones(plan.straightZones, plan.length - 100, plan.length)).toBe(true);
  });

  it('qualifying spends most of the store plus the lap harvest, and beats deploying whenever charged', () => {
    const cap = car2026().powertrain.esCapacity;
    expect(plan.deployed).toBeGreaterThan(0.8 * cap);
    expect(plan.deployed).toBeLessThanOrEqual(plan.harvested + cap);
    expect(plan.lapTime).toBeLessThan(plan.greedyLapTime - 0.5);
  });

  it('race mode is energy-neutral and still beats deploying whenever charged', () => {
    const race = planEnergy(car2026(), path, 'race');
    expect(race.deployed).toBeLessThanOrEqual(race.harvested);
    expect(race.deployed).toBeGreaterThan(2e6);
    expect(race.lapTime).toBeLessThan(race.greedyLapTime - 0.3);
  });

  it('spends surplus energy beyond the plan using the harvest still expected this lap', () => {
    const cap = car2026().powertrain.esCapacity;
    // Late in the lap with a full store, nothing planned is left to pay for: deploy.
    expect(energySurplus(plan, plan.length - 100, cap, 5e6)).toBeGreaterThan(1e6);
    // Early in the lap with half a store, the planned deployment still ahead needs it all: stick to the plan.
    expect(energySurplus(plan, 300, cap / 2, 5e6)).toBeLessThan(0);
    // Expected harvest is capped by what is left of the lap allowance.
    expect(energySurplus(plan, 300, cap / 2, 0)).toBeLessThan(energySurplus(plan, 300, cap / 2, 5e6));
  });

  describe('in a race', () => {
    const cap = car2026().powertrain.esCapacity, race = planEnergy(car2026(), path, 'race'), [a, b] = race.deployZones[race.deployZones.length - 1];
    const len = (b - a + race.length) % race.length, held = -energySurplus(race, a, 0, 5e6); // J the plan has in the store there
    /** Drives the window from this charge: how long it deploys (m), the switches on the way, and J spent. */
    const drive = (soc0: number, last = false) => {
      const power = new Deployer(), on: boolean[] = [];
      let soc = soc0;
      for (let x = 0; x < len; x += 1) {
        on.push(power.now(race, a + x, soc, 5e6, false, last));
        if (on[on.length - 1]) soc -= plannedSpend(race, a + x, 1);
      }
      return { on, metres: on.filter(Boolean).length, switches: on.filter((v, i) => i > 0 && v !== on[i - 1]).length, spent: soc0 - soc };
    };

    it('a window is cut to what the store can pay for, from its far end, without flickering', () => {
      expect(drive(held).metres).toBeGreaterThan(0.95 * len);
      let before = len + 1;
      for (const behind of [0.3e6, 0.6e6, 0.9e6]) {
        const d = drive(held - behind);
        expect(d.on[0], 'power out of the corner').toBe(true);
        expect(d.switches).toBe(1);
        expect(d.metres).toBeLessThan(before);
        before = d.metres;
      }
      expect(drive(0.3e6).metres).toBe(0); // the last of it is kept for the boost
    });

    it('the last lap has nothing to save for', () => {
      expect(drive(held - 0.9e6, true).metres).toBeGreaterThan(drive(held - 0.9e6).metres + 0.2 * len);
    });

    it('what it will spend is known to others', () => {
      for (const soc of [held, held - 0.6e6, 0.3e6]) expect(Math.abs(raceSpendAhead(race, a, len, soc, 5e6) - drive(soc).spent)).toBeLessThan(0.1e6);
      expect(raceSpendAhead(race, b + 1, 20, held, 5e6)).toBe(0); // no window there
    });

    it('a qualifying lap spends on, however far behind', () => {
      const q = plan.deployZones[0][0] + 50;
      expect(energySurplus(plan, q, 0.01 * cap, 5e6)).toBeLessThan(-0.3 * cap);
      expect(new Deployer().now(plan, q, 0.01 * cap, 5e6, false)).toBe(true);
      expect(deployNow(plan, q, 0.01 * cap, 5e6, false)).toBe(true);
    });
  });

  it('while saving, spends only charge the rest of the lap puts back', () => {
    const cap = car2026().powertrain.esCapacity;
    expect(deployWhileSaving(plan, 300, cap, 5e6, cap)).toBe(true); // full, with braking still to come
    expect(deployWhileSaving(plan, 300, cap / 4, 5e6, cap)).toBe(false); // too low to fill up again
    expect(deployWhileSaving(plan, 300, cap, 0, cap)).toBe(false); // no harvest allowance left
    expect(deployWhileSaving(plan, plan.length - 1, cap, 5e6, cap)).toBe(false); // nothing left to harvest
  });

  it('on the run-up to the first crossing, aims to reach the line with the charge the lap plan starts with', () => {
    const cap = car2026().powertrain.esCapacity;
    const spawn = plan.length - startBefore('brianza-park'); // hotlap start
    expect(plan.startSoc).toBe(cap);
    // Full store before the line: the lap still needs all of it, so nothing is spent on the run-up.
    expect(energySurplus(plan, spawn, cap, 5e6, true)).toBeLessThanOrEqual(0);
    // Race mode plans from half a store: a full car may spend down to that before the line.
    const race = planEnergy(car2026(), path, 'race');
    expect(race.startSoc).toBe(cap / 2);
    expect(energySurplus(race, spawn, cap, 5e6, true)).toBeGreaterThan(0);
    expect(energySurplus(race, spawn, race.startSoc, 0, true)).toBeLessThanOrEqual(0);
  });
});

describe('straight-mode zones', () => {
  it('superclipping runs on to the end of the straight after the wings shut', { timeout: 60_000 }, () => {
    const plan = planEnergy(car2026(), path);
    expect(plan.clipZones.length).toBe(plan.straightZones.length);
    plan.clipZones.forEach(([a, b], i) => {
      const [sa, sb] = plan.straightZones[i];
      expect(a).toBe(sa);
      expect((b - sb + plan.length) % plan.length).toBeGreaterThan(40);
      expect(plan.segments.some((s) => s.kind === 'straight' && Math.abs(s.s1 - b) < 1e-6)).toBe(true);
    });
  });

  // Players: "silverstone t1 is little understeer because the sm closed too late". It needed twice the low-drag grip.
  for (const id of ['brianza-park', 'dois-lagos', 'pearl-marina', 'goldstone', 'eau-bleue', 'sandia-park', 'bergspiel', 'port-azur']) {
    it(`${id}: the wings are shut before the racing line needs the grip`, { timeout: 60000 }, () => {
      const p = car2026(), D = JSON.parse(readFileSync(`public/track/${id}/track.json`, 'utf8')) as TrackData;
      const ref = (JSON.parse(readFileSync(`public/track/${id}/raceline.json`, 'utf8')) as { offsets: number[] }).offsets;
      const L = racingLine(D, p, ref), n = D.x.length, w = (i: number) => ((i % n) + n) % n;
      const P = D.x.map((x, i) => {
        const tx = D.x[w(i + 1)] - D.x[w(i - 1)], tz = D.z[w(i + 1)] - D.z[w(i - 1)], l = Math.hypot(tx, tz);
        return [x - (tz / l) * L.offset[i], D.z[i] + (tx / l) * L.offset[i]];
      });
      const zones = planEnergy(p, centrelinePath(D.x, D.z)).straightZones;
      for (const [, end] of zones) for (let i = Math.round((end - 60) / D.step); ; i++) {
        const v = L.speed[w(i)], shut = end + v * p.aero.switchTime;
        if (i * D.step > shut) break;
        if (L.brake[w(i)] > 0) break; // braking shuts the wings
        const [a, b, c] = [P[w(i - 5)], P[w(i)], P[w(i + 5)]];
        const k = (2 * Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]))) /
          (Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1]) * Math.hypot(c[0] - a[0], c[1] - a[1]));
        expect((v * v * k) / maxLatAccel(p, p.aero.straight, v, 1), `${id} at ${(i * D.step).toFixed(0)} m`).toBeLessThan(0.85);
      }
    });
  }
});
