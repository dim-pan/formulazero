import { describe, expect, it } from 'vitest';
import { Car, idleControls } from './car';
import { car2026, effectiveTyreTemp, thermalGrip } from './params';
import { v3 } from './math';

const DT = 1 / 2000;

function stop(fromKmh: number): { m: number; peakG: number } {
  const car = new Car(car2026());
  car.reset(v3(), 0, fromKmh / 3.6);
  const x0 = car.state.pos.x;
  let peakG = 0;
  while (car.forwardSpeed > 82 / 3.6) {
    car.step(DT, { ...idleControls(), brake: 1 });
    peakG = Math.max(peakG, -car.state.gForce.x);
  }
  return { m: car.state.pos.x - x0, peakG };
}

/** Full throttle from v0 to 200 km/h: time and the worst rear slip ratio (all, and above 150 km/h). */
function exit(tc: number, v0Kmh: number) {
  const p = car2026();
  p.assists.tc = tc;
  const car = new Car(p);
  car.reset(v3(), 0, v0Kmh / 3.6);
  let slip = 0, slipFast = 0;
  while (car.forwardSpeed < 200 / 3.6 && car.state.time < 15) {
    car.step(DT, { ...idleControls(), throttle: 1 });
    const k = Math.max(car.state.wheels[2].kappa, car.state.wheels[3].kappa);
    if (car.state.time > 0.3) slip = Math.max(slip, k);
    if (car.forwardSpeed > 150 / 3.6) slipFast = Math.max(slipFast, k);
  }
  return { t: car.state.time, slip, slipFast };
}

describe('brakes', () => {
  it('stops like the 2026 pole lap into turn 1, and distance grows with speed', () => {
    // OpenF1 pole lap: 305 -> 82 km/h in about 127 m; Brembo 2026 simulation: 153 m, 3.8 g peak.
    const t1 = stop(305);
    expect(t1.m).toBeGreaterThan(95);
    expect(t1.m).toBeLessThan(140);
    const mid = stop(200);
    expect(mid.m).toBeLessThan(0.55 * t1.m);
    expect(mid.m).toBeGreaterThan(30);
  });
});

describe('traction control levels', () => {
  it('stops launch wheelspin at every level, but not when off', () => {
    for (const tc of [1, 3, 5]) expect(exit(tc, 0).slip).toBeLessThan(0.25);
    expect(exit(0, 0).slip).toBeGreaterThan(1); // wheelspin up the gears with TC off
  });

  it('holds slip near its target out of a slow corner, tighter at higher levels and speeds', () => {
    // Real slip control: ~12-15 % best slip at low speed, under ~5 % at high speed (Silicon Chip 1996).
    const l1 = exit(1, 82), l3 = exit(3, 82), l5 = exit(5, 82);
    expect(l3.slip).toBeLessThan(0.18);
    expect(l3.slipFast).toBeLessThan(0.1);
    expect(l5.slip).toBeLessThan(l3.slip);
    expect(l3.slip).toBeLessThan(l1.slip);
    // More intervention costs time.
    expect(l5.t).toBeGreaterThan(l3.t);
  });
});

describe('tyre temperature', () => {
  const T = car2026().thermal;

  it('grips best in the working window and loses grip cold or hot', () => {
    // Pirelli: the working range is within ~3 % of peak grip; estimates 0.92 at 20 C cold, 0.80 at 40 C cold.
    expect(thermalGrip(T.optimum, T)).toBe(1);
    expect(thermalGrip(T.optimum - 10, T)).toBeGreaterThan(0.96);
    expect(thermalGrip(T.optimum - 20, T)).toBeCloseTo(0.915, 2);
    expect(thermalGrip(T.optimum - 40, T)).toBeCloseTo(0.805, 2);
    expect(thermalGrip(T.optimum + 30, T)).toBeLessThan(thermalGrip(T.optimum - 30, T)); // overheating hurts more
  });

  it('heats the rears with wheelspin and cools while cruising', () => {
    const p = car2026();
    p.assists.tc = 0;
    const car = new Car(p);
    car.reset(v3(), 0, 0);
    for (let i = 0; i < 3 / DT; i++) car.step(DT, { ...idleControls(), throttle: 1 });
    const [fl, , rl] = car.state.wheels;
    expect(rl.tempSurface).toBeGreaterThan(fl.tempSurface + 10);
    expect(rl.tempSurface).toBeGreaterThan(T.start + 10);

    const cruise = new Car(car2026());
    cruise.reset(v3(), 0, 200 / 3.6);
    for (let i = 0; i < 20 / DT; i++) cruise.step(DT, { ...idleControls(), throttle: 0.35 });
    expect(cruise.state.wheels[0].tempSurface).toBeLessThan(T.start);
  });

  it('a long power slide overheats the rears but they stay drivable and recover within seconds', () => {
    // Tread surface flash temperatures in lockups and slides reach roughly 130-150 C (estimate from IR footage).
    const p = car2026();
    p.assists.tc = 0;
    const car = new Car(p);
    car.reset(v3(), 0, 25);
    for (let i = 0; i < 5 / DT; i++) car.step(DT, { ...idleControls(), throttle: 1, steer: 0.6 });
    const hot = car.state.wheels.map((w) => ({ tempSurface: w.tempSurface, tempBulk: w.tempBulk }));
    const rears = (ws: { tempSurface: number; tempBulk: number }[]) => [ws[2], ws[3]];
    const worstGrip = (ws: { tempSurface: number; tempBulk: number }[]) =>
      Math.min(...rears(ws).map((w) => thermalGrip(effectiveTyreTemp(w), p.thermal)));
    // Both rears really overheat (uncapped, they reached ~350 C) yet level off under the ceiling.
    for (const w of rears(hot)) {
      expect(w.tempSurface).toBeGreaterThan(p.thermal.surfaceMax - p.thermal.surfaceFade);
      expect(w.tempSurface).toBeLessThanOrEqual(p.thermal.surfaceMax);
    }
    expect(worstGrip(hot)).toBeGreaterThan(0.85);
    expect(worstGrip(hot)).toBeLessThan(0.95);
    car.reset(v3(), 0, 50);
    car.state.wheels.forEach((w, i) => Object.assign(w, hot[i]));
    for (let i = 0; i < 3 / DT; i++) car.step(DT, { ...idleControls(), throttle: 0.3 });
    expect(worstGrip(car.state.wheels)).toBeGreaterThan(0.96);
  });

  it('a stone-cold tyre grips worst', () => {
    // Out-laps on cold slicks are the classic way to crash; overheating mostly costs wear (estimate).
    expect(thermalGrip(T.ambient, T)).toBeLessThan(thermalGrip(T.surfaceMax, T));
  });
});
