import { describe, expect, it } from 'vitest';
import type { Car } from '../car';
import { car2026 } from '../params';
import { Battery, type Job } from './battery';
import { LEVEL, LEVELS, type Level } from './levels';
import type { EnergyPlan } from '../strategy';

const DT = 0.01, FULL = car2026().powertrain.esCapacity, SPENDS = 350e3 / 0.95, BRAKES = 0.013; // W out while deploying; share a second in from the brakes, on average
/** A rival's battery in a car that only charges and discharges: `soc`: share of a full one. */
function rig(level: Level, soc: number) {
  const state = { soc: soc * FULL, mgukPower: 0 }, car = { state, params: car2026(), forwardSpeed: 70 } as unknown as Car, b = new Battery(LEVEL[level].battery, car);
  /** Rides on for `s` seconds; returns how long it deployed, had the extra power, and charged with its foot down. */
  const run = (job: Job, s: number, o: { brakes?: number; alone?: boolean; left?: number; theirs?: number; toBrake?: number; near?: boolean } = {}) => {
    const n = { deploy: 0, boost: 0, clip: 0 };
    for (let t = 0; t < s; t += DT) {
      const c = b.use(job, { s: 0, throttle: 1, toBrake: o.toBrake ?? 8, alone: o.alone ?? false, near: o.near ?? false, longest: 10, left: o.left ?? 3, theirs: o.theirs ?? 1 }, DT), on = c.deploy || c.boost;
      state.mgukPower = on ? 350e3 : 0;
      state.soc = Math.max(0, Math.min(FULL, state.soc - (on ? SPENDS * DT : 0) + (o.brakes ?? 0) * FULL * DT + (c.superclipKw ?? 0) * 1000 * DT));
      if (on) n.deploy += DT;
      if (c.boost) n.boost += DT;
      if (c.superclipKw) n.clip += DT;
    }
    return n;
  };
  return { b, run };
}

describe("a rival's battery", () => {
  it('is saved while nothing is going on, and spent on an attack', () => {
    for (const level of LEVELS) {
      const { b, run } = rig(level, 1);
      expect(run(null, 60).boost).toBe(0);
      const saved = b.charge;
      expect(saved).toBeGreaterThan(0.45);
      expect(saved).toBeLessThan(0.65);
      expect(b.ready).toBe(true);
      expect(run('attack', 10).boost, level).toBeGreaterThan(3); // s of extra power
      expect(b.charge).toBeCloseTo(LEVEL[level].battery.least, 1);
      expect(b.ready).toBe(false); // it has to charge before the next one
      expect(b.spent).toBe(true);
    }
  });

  it('leaves it short of power for a while, though not without any, and sooner over it on a higher level', () => {
    const after = LEVELS.map((level) => {
      const { b, run } = rig(level, 0.55);
      run('attack', 10);
      const weak = run(null, 10, { brakes: BRAKES }).deploy;
      expect(weak, level).toBeLessThan(0.1 * 10);
      let t = 10;
      for (; b.spent && t < 120; t++) run(null, 1, { brakes: BRAKES });
      return t;
    });
    expect(after[0]).toBeGreaterThan(after[1]);
    expect(after[1]).toBeGreaterThan(after[2]);
    expect(after[2]).toBeGreaterThan(3);
    expect(after[0]).toBeLessThan(60);
  });

  it('charges with its foot down only when it is spent and nobody is close behind', () => {
    const { run } = rig('medium', 0.55);
    expect(run(null, 5, { alone: true }).clip).toBe(0);
    run('attack', 10);
    expect(run('defend', 3).clip).toBe(0);
    expect(run(null, 3, { alone: true }).clip).toBeGreaterThan(2);
  });

  it('spends some to get back in touch, but keeps enough to attack', () => {
    const { b, run } = rig('medium', 0.55);
    run('close', 20);
    expect(b.charge).toBeLessThan(0.42);
    expect(b.ready).toBe(true);
  });

  it('does not sit on what it has when it has dropped back on a straight', () => {
    const { b, run } = rig('medium', 0.4);
    expect(run('close', 2, { theirs: 0.2 }).deploy).toBeGreaterThan(1);
    expect(b.charge).toBeLessThan(0.36);
  });

  it('deploys down every straight worth it behind the player, whatever they have left, and with the extra power close behind', () => {
    for (const level of LEVELS) for (const theirs of [0.1, 0.9]) {
      const { b, run } = rig(level, 0.7), n = run('follow', 4, { theirs, near: true });
      expect(n.deploy, level).toBeCloseTo(4, 1); // from the start of it to the end
      expect(n.boost, level).toBeCloseTo(4, 1);
      expect(run('follow', 10, { theirs }).boost).toBe(0); // the rules want them within a second
      expect(Math.abs(b.charge - Math.min(0.28, Math.max(theirs, LEVEL[level].battery.least)))).toBeLessThan(0.03); // some is left for the fight itself
    }
  });

  it('saves on a short straight for the next long one, unless it has more than the player', () => {
    const { b, run } = rig('hard', 0.6);
    expect(run('follow', 3, { theirs: 0.9, toBrake: 3 }).deploy).toBe(0); // the track's longest is 10 s
    expect(run('follow', 20, { theirs: 0.3, toBrake: 3 }).deploy).toBeGreaterThan(2);
    expect(b.charge).toBeCloseTo(0.3, 1);
    const on = rig('hard', 0.6);
    on.run('follow', 1, { toBrake: 6 });
    expect(on.run('follow', 1, { toBrake: 1.5 }).deploy).toBeCloseTo(1, 1); // once it is at it, to the end of the straight
  });

  it('burns nothing in a fight where the tyres are the limit', () => {
    const { b } = rig('medium', 0.7);
    expect(b.use('attack', { s: 0, throttle: 0.7, toBrake: 6, alone: false, near: true, longest: 10, left: 3, theirs: 0.5 }, DT).deploy).toBe(false);
  });

  it('spends nothing more just before the brakes', () => {
    const { run } = rig('medium', 0.6);
    expect(run('attack', 1, { toBrake: 0.3 }).deploy).toBe(0);
    expect(run('attack', 1, { toBrake: 3 }).deploy).toBeCloseTo(1, 1);
  });

  it("follows the track's own plan while it rides along, and is back on it some time after an attack", () => {
    // A lap of 3 km that spends on the first 500 m, has its brakes after 1 km, and charges with the foot down just before them.
    const n = 300, cap = FULL, ahead = (f: (s: number) => number) => Float32Array.from({ length: n }, (_, i) => f(i * 10) * cap);
    const plan = { step: 10, length: 3000, deployZones: [[0, 500]], clipZones: [[900, 1000]], clipKmh: 200, endSoc: 0.5 * cap, startSoc: 0.5 * cap,
      deployAhead: ahead((s) => Math.max(0, 0.3 * (1 - s / 500))), harvestAhead: ahead((s) => (s < 1000 ? 0.3 : 0)) } as unknown as EnergyPlan;
    const at = (s: number, soc: number) => { const { b } = rig('medium', soc); b.plan = plan; return b.use(null, { s, throttle: 1, toBrake: 5, alone: false, near: false, longest: 10, left: 3, theirs: 1 }, DT); };
    expect(at(100, 0.45).deploy).toBe(true);
    expect(at(700, 0.2).deploy).toBe(false); // as much as it should have there: nothing to spend
    expect(at(700, 0.4).deploy).toBe(true); // more than it needs: it would only fill up
    expect(at(950, 0.2).superclipKw).toBeGreaterThan(0);
    expect(at(700, 0.2).superclipKw).toBe(0);
  });

  it('is used up by the flag', () => {
    const { b, run } = rig('hard', 0.55);
    run(null, 20, { left: 0.02 });
    expect(b.charge).toBeLessThan(0.05);
  });

  it('runs emptier on an easier level', () => {
    const [easy, medium, hard] = LEVELS.map((l) => LEVEL[l].battery);
    expect(easy.least).toBeLessThan(medium.least);
    expect(medium.least).toBeLessThan(hard.least);
    expect(easy.recovers).toBeLessThan(medium.recovers);
    expect(medium.recovers).toBeLessThan(hard.recovers);
  });
});
