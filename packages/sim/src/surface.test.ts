import { describe, expect, it } from 'vitest';
import { Car, idleControls, type Controls, type Ground } from './car';
import { car2026 } from './params';
import { qConj, qRotate, v3 } from './math';
import { SURFACES, type SurfaceModel } from './surface';
import { magic, peakSlip, tyreForces } from './tyre';

const DT = 1 / 2000;
const G = 9.81;

/** Ground from a height and surface function, normal by finite differences. */
function ground(at: (x: number, z: number) => { h: number; s: SurfaceModel }): Ground {
  return {
    sample: (x, z) => {
      const e = 0.02;
      const hx = (at(x + e, z).h - at(x - e, z).h) / (2 * e);
      const hz = (at(x, z + e).h - at(x, z - e).h) / (2 * e);
      const l = Math.hypot(hx, 1, hz);
      return { height: at(x, z).h, normal: v3(-hx / l, 1 / l, -hz / l), surface: at(x, z).s };
    },
  };
}
const uniform = (s: SurfaceModel) => ground(() => ({ h: 0, s }));

function brakingDistance(g: Ground): number {
  const car = new Car(car2026(), g);
  car.reset(v3(), 0, 100 / 3.6);
  const x0 = car.state.pos.x;
  for (let i = 0; i < 20 / DT && car.forwardSpeed > 0.5; i++) car.step(DT, { ...idleControls(), brake: 1 });
  return car.state.pos.x - x0;
}

/** Heading change (rad, + left) and final yaw rate after t seconds with the left wheels on `left`. */
function splitRun(left: SurfaceModel, controls: Partial<Controls>, kmh = 150, t = 0.6) {
  const car = new Car(car2026(), ground((_, z) => ({ h: 0, s: z < 0 ? left : SURFACES.tarmac })));
  car.reset(v3(), 0, kmh / 3.6);
  for (let i = 0; i < t / DT; i++) car.step(DT, { ...idleControls(), ...controls });
  const fwd = qRotate(car.state.rot, v3(1, 0, 0));
  return { heading: Math.atan2(-fwd.z, fwd.x), lateral: car.state.pos.z };
}

const sideslipDeg = (car: Car) => {
  const vb = qRotate(qConj(car.state.rot), car.state.vel);
  return Math.abs(vb.x) > 3 ? Math.abs(Math.atan2(vb.z, Math.abs(vb.x))) * 57.3 : 0;
};

describe('surface tyre model', () => {
  it('defaults to tarmac when a ground gives no surface', () => {
    const plain: Ground = { sample: () => ({ height: 0, normal: v3(0, 1, 0) }) };
    expect(Math.abs(brakingDistance(plain) - brakingDistance(uniform(SURFACES.tarmac)))).toBeLessThan(0.01);
  });

  it('gives grass a lower, later and softer peak than tarmac (wet-like)', () => {
    const t = car2026().front.tyre;
    const curve = (s: SurfaceModel) => {
      let peak = 0, at = 0;
      for (let a = 0.005; a < 0.6; a += 0.005) {
        const fy = Math.abs(tyreForces(t, t.fz0, 0, a, s.grip, s.stiffness, s.slide).fy);
        if (fy > peak) { peak = fy; at = a; }
      }
      const slid = Math.abs(tyreForces(t, t.fz0, 0, 0.6, s.grip, s.stiffness, s.slide).fy);
      return { peak, at, drop: slid / peak };
    };
    const tar = curve(SURFACES.tarmac), grass = curve(SURFACES.grass);
    // Cenek: grass 0.21-0.38 vs 0.70 on chipseal, so roughly half of tarmac.
    expect(grass.peak / tar.peak).toBeGreaterThan(0.4);
    expect(grass.peak / tar.peak).toBeLessThan(0.6);
    expect(grass.at).toBeGreaterThan(1.3 * tar.at);
    expect(grass.drop).toBeLessThan(tar.drop);
    // Tarmac keeps the plain Magic Formula curve.
    const ap = peakSlip(t.By, t.Cy, t.Ey);
    expect(tar.at).toBeCloseTo(ap, 2);
    expect(magic(ap, t.By, t.Cy, t.Ey)).toBeCloseTo(1, 3);
  });

  it('brakes much longer on grass (sanity band)', () => {
    const tarmac = brakingDistance(uniform(SURFACES.tarmac));
    const grass = brakingDistance(uniform(SURFACES.grass));
    // About half the grip plus the sliding drop: 1.8x to 3x the tarmac distance at 100 km/h.
    expect(grass / tarmac).toBeGreaterThan(1.8);
    expect(grass / tarmac).toBeLessThan(3);
  });

  it('yaws toward two wheels on grass when coasting or on the throttle', () => {
    for (const c of [{}, { throttle: 0.3 }]) {
      const r = splitRun(SURFACES.grass, c);
      expect(r.heading).toBeGreaterThan(0.002); // left, toward the grass
    }
    // Gravel drags much harder than grass.
    expect(splitRun(SURFACES.gravel, {}).heading).toBeGreaterThan(1.5 * splitRun(SURFACES.grass, {}).heading);
  });

  it('yaws toward the grippier side under braking (split-mu)', () => {
    const r = splitRun(SURFACES.grass, { brake: 0.6 }, 150, 0.4);
    expect(r.heading).toBeLessThan(-0.002); // right, toward the tarmac
  });

  it('skims into gravel, then digs in and decelerates hard', () => {
    // Deceleration at fixed times after the front wheels reach the gravel, less the same run on tarmac
    // (engine braking, aero drag and brakes are there either way).
    const run = (brake: number, s: SurfaceModel) => {
      const car = new Car(car2026(), ground((x) => ({ h: 0, s: x > 10 ? s : SURFACES.tarmac })));
      car.reset(v3(), 0, 120 / 3.6);
      const speedAt: number[] = [];
      let tIn = -1;
      for (let i = 0; i < 6 / DT && car.forwardSpeed > 1; i++) {
        car.step(DT, { ...idleControls(), brake });
        if (tIn < 0 && car.state.pos.x > 10 + car.params.front.x) tIn = i * DT;
        if (tIn >= 0) speedAt.push(car.forwardSpeed);
      }
      const at = (t: number) => speedAt[Math.min(speedAt.length - 1, Math.round(t / DT))];
      return { early: (at(0) - at(0.15)) / 0.15 / G, later: (at(0.6) - at(1.6)) / 1.0 / G };
    };
    const extra = (brake: number) => {
      const g = run(brake, SURFACES.gravel), t = run(brake, SURFACES.tarmac);
      return { early: g.early - t.early, later: g.later - t.later, total: g.later };
    };
    const coast = extra(0);
    // Skim: the tyre rides on top at first, so the gravel adds little drag.
    expect(coast.early).toBeLessThan(0.1);
    // Dug in: Ambroz 2020 measured 0.2-0.3 g coasting into 16-32 mm gravel (arrester beds: Crr 0.25).
    expect(coast.later).toBeGreaterThan(0.15);
    expect(coast.later).toBeLessThan(0.4);
    // Braking: Ambroz measured up to 0.8 g average, 1.24 g peak; downforce adds a little here.
    const braking = run(1, SURFACES.gravel);
    expect(braking.later).toBeGreaterThan(0.7);
    expect(braking.later).toBeLessThan(1.3);
    // A skid with almost no grip before the tyre digs in: braking in the first 0.15 s is far below tarmac.
    expect(braking.early).toBeLessThan(0.5 * run(1, SURFACES.tarmac).early);
  });
});

describe('kerbs', () => {
  // Left-hand corner exit at 75 km/h: the outside wheels run over a 1.25 m kerb with a 3 cm crown and
  // onto grass behind it, at part throttle. A real car runs wide and scrubs; it does not spin.
  const R = 40;
  function exitGround(): Ground {
    const k0 = R + 0.5, k1 = k0 + 1.25;
    return ground((x, z) => {
      const r = Math.hypot(x, z + R);
      const h = r > k0 && r < k1 ? 0.03 * Math.sin((Math.PI * (r - k0)) / 1.25) : r >= k1 ? -0.025 * Math.min(1, (r - k1) / 0.3) : 0;
      return { h, s: r < k0 ? SURFACES.tarmac : r < k1 ? SURFACES.kerb : SURFACES.grass };
    });
  }

  /** Worst sideslip (deg) for one strike: drift `wide` metres out over the kerb at `throttle`. */
  function strike(tc: number, throttle: number, wide: number): { worst: number; onKerb: number; onGrass: number } {
    const P = car2026();
    P.assists.tc = tc;
    const car = new Car(P, exitGround());
    car.reset(v3(), 0, 75 / 3.6);
    let worst = 0, onKerb = 0, onGrass = 0;
    for (let i = 0; i < 3 / DT; i++) {
      const t = i * DT, S = car.state;
      const ang = Math.atan2(S.pos.x, S.pos.z + R), r = Math.hypot(S.pos.x, S.pos.z + R);
      const fwd = qRotate(S.rot, v3(1, 0, 0));
      const tx = Math.cos(ang), tz = -Math.sin(ang);
      const headErr = Math.atan2(fwd.x * tz - fwd.z * tx, fwd.x * tx + fwd.z * tz);
      const want = t < 0.6 ? R : R + wide;
      const steer = Math.atan(3.4 / R) + 0.15 * (r - want) - headErr;
      const thr = t < 0.6 ? Math.max(0, Math.min(1, (75 / 3.6 - car.forwardSpeed) * 0.5 + 0.1)) : throttle;
      car.step(DT, { ...idleControls(), steer: Math.max(-0.3, Math.min(0.3, steer)), throttle: thr });
      worst = Math.max(worst, sideslipDeg(car));
      if (S.wheels[3].surface === 'kerb') onKerb++;
      if (S.wheels[3].surface === 'grass') onGrass++;
    }
    return { worst, onKerb, onGrass };
  }

  for (const tc of [3, 0]) {
    it(`part-throttle kerb strikes onto grass do not spin the car (TC ${tc ? tc : 'off'})`, () => {
      // A sweep of light-throttle strikes (one scripted line at the grip limit is chaotic). Before the
      // surface model one such strike reached 41 deg with TC off. Heavier throttle (35 %) with two wheels
      // on grass here can still spin, with or without TC, as a real car would.
      const runs = [0.15, 0.25].flatMap((thr) => [1.1, 1.3, 1.5].map((wide) => strike(tc, thr, wide)));
      for (const r of runs) { expect(r.onKerb).toBeGreaterThan(0); expect(r.onGrass).toBeGreaterThan(0); }
      const worst = runs.map((r) => r.worst).sort((a, b) => a - b);
      console.log(`kerb strikes TC ${tc}: ${worst.map((w) => w.toFixed(1)).join(', ')} deg`);
      expect(worst[worst.length - 1]).toBeLessThan(10);
    });
  }
});
