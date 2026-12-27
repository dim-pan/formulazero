import { describe, expect, it } from 'vitest';
import { Car, idleControls, type Ground } from './car';
import { SURFACES } from './surface';
import { car2026 } from './params';
import { InputShaper } from './input';
import { qRotate, v3 } from './math';

const DT = 1 / 2000;

interface Run { slipDeg: number; spin: boolean; maxFrontAlphaDeg: number; maxEbJump: number; downshifts: number }

/** A held keyboard steer key (or full stick) through InputShaper: worst sideslip, and the biggest one-step rise in wheel engine braking. */
function keyTurn(v0: number, on: boolean, throttle: (t: number) => number, opts: { brake?: (t: number) => number; tc?: number; time?: number; pad?: boolean; ground?: Ground } = {}): Run {
  const p = car2026();
  p.assists.tc = opts.tc ?? 1;
  p.assists.smoothEngineBrake = on;
  p.assists.coastStability = on;
  const sh = new InputShaper();
  sh.p.keyAssist = on;
  sh.p.padAssist = on;
  const car = new Car(p, opts.ground);
  car.reset(v3(), 0, v0 / 3.6);
  let slip = 0, aF = 0, jump = 0, eb = 0, gear = car.state.gear, sinceShift = Infinity, downshifts = 0;
  while (car.state.time < (opts.time ?? 4) && car.forwardSpeed > 5) {
    const t = car.state.time;
    const cmd = sh.update({ steer: 1, throttle: throttle(t), brake: opts.brake?.(t) ?? 0, analog: !!opts.pad }, car.forwardSpeed, DT, car);
    car.step(DT, { ...idleControls(), ...cmd });
    const S = car.state, f = qRotate(S.rot, v3(1, 0, 0));
    slip = Math.max(slip, Math.abs(Math.atan2(f.x * S.vel.z - f.z * S.vel.x, f.x * S.vel.x + f.z * S.vel.z)));
    aF = Math.max(aF, Math.abs(S.wheels[0].alpha), Math.abs(S.wheels[1].alpha));
    if (S.gear < gear) { sinceShift = 0; downshifts++; }
    gear = S.gear;
    // Rise in wheel engine braking within 20 ms of a downshift.
    if (sinceShift < 0.02) jump = Math.max(jump, S.engineBrake - eb);
    sinceShift += DT;
    eb = S.engineBrake;
  }
  const deg = 180 / Math.PI;
  return { slipDeg: slip * deg, spin: slip > Math.PI / 2, maxFrontAlphaDeg: aF * deg, maxEbJump: jump, downshifts };
}

describe('car feel assists (keyboard)', () => {
  it('holds a coasting hard turn at 140 km/h; off brings back the old four-wheel slide', () => {
    const on = keyTurn(140, true, () => 0);
    const off = keyTurn(140, false, () => 0);
    expect(on.slipDeg).toBeLessThan(7);
    expect(off.slipDeg).toBeGreaterThan(15); // today's behaviour, measured 18.7 deg
  });

  it('catches a lift mid-corner at TC 1 and TC 3', () => {
    for (const tc of [1, 3]) {
      const on = keyTurn(140, true, (t) => (t < 1 ? 1 : 0), { tc });
      expect(on.spin).toBe(false);
      expect(on.slipDeg).toBeLessThan(7); // was 8.3 deg
    }
  });

  it('keeps the front near its peak slip angle when braking into a turn with a key held', () => {
    // Peak front slip angle is 8.7 deg; without the cap a held key winds lock on past it as speed falls.
    const brake = (t: number) => (t < 1.5 ? 1 : 0);
    const on = keyTurn(200, true, () => 0, { brake });
    const off = keyTurn(200, false, () => 0, { brake });
    expect(on.maxFrontAlphaDeg).toBeLessThan(8);
    expect(off.maxFrontAlphaDeg).toBeGreaterThan(on.maxFrontAlphaDeg + 1);
  });

  it('builds engine braking up gradually after a downshift instead of stepping', () => {
    const on = keyTurn(140, true, () => 0);
    const off = keyTurn(140, false, () => 0);
    expect(off.downshifts).toBeGreaterThanOrEqual(2); // 3rd to 1st while coasting
    expect(off.maxEbJump).toBeGreaterThan(50); // N m at the wheels in one 0.5 ms step, at the shift
    expect(on.maxEbJump).toBeLessThan(0.1 * off.maxEbJump);
  });

  it('gamepad: full stick braking into a turn stays near peak front slip with the pad assist', () => {
    const brake = (t: number) => (t < 1.5 ? 1 : 0);
    const on = keyTurn(200, true, () => 0, { brake, pad: true });
    const off = keyTurn(200, false, () => 0, { brake, pad: true });
    expect(on.maxFrontAlphaDeg).toBeLessThan(8);
    expect(off.maxFrontAlphaDeg).toBeGreaterThan(on.maxFrontAlphaDeg + 1);
    expect(keyTurn(140, true, () => 0, { pad: true }).slipDeg).toBeLessThan(7); // coasting full stick
  });

  it('widens the steering cap off-track, where the tyre peaks at a larger slip angle', () => {
    const grass: Ground = { sample: () => ({ height: 0, normal: v3(0, 1, 0), surface: SURFACES.grass }) };
    const width = (g?: Ground) => {
      const car = new Car(car2026(), g);
      car.reset(v3(), 0, 60 / 3.6);
      for (let i = 0; i < 200; i++) car.step(DT, idleControls());
      const w = car.steerWindow(1)!;
      return w[1] - w[0];
    };
    expect(width(grass) / width()).toBeGreaterThan(1.4); // grass grip / stiffness = 1.56
    // Turning on grass at 60 km/h with a key held: the cap leaves the front its full grass grip.
    const on = keyTurn(60, true, () => 0, { ground: grass, time: 2 });
    const off = keyTurn(60, false, () => 0, { ground: grass, time: 2 });
    expect(on.maxFrontAlphaDeg).toBeGreaterThan(10); // 0.85 x the grass peak (13.6 deg); a tarmac cap would hold 7.4 deg
    expect(on.maxFrontAlphaDeg).toBeLessThan(off.maxFrontAlphaDeg); // still no wind-up past the peak
  });

  it('opens the cap when slow off-track, so a stopped car can turn back onto the track', () => {
    const grass: Ground = { sample: () => ({ height: 0, normal: v3(0, 1, 0), surface: SURFACES.grass }) };
    const width = (kmh: number, g?: Ground) => {
      const car = new Car(car2026(), g);
      car.reset(v3(), 0, kmh / 3.6);
      for (let i = 0; i < 100; i++) car.step(DT, idleControls());
      const w = car.steerWindow(1);
      return w ? w[1] - w[0] : Infinity;
    };
    expect(width(25, grass)).toBeGreaterThan(2.5 * width(60, grass)); // opening up as speed falls
    expect(width(25, grass)).toBeGreaterThan(0.6); // rad, wider than any lock the shaper gives
    expect(width(25)).toBeLessThan(0.4); // on tarmac the cap stays as it was
  });
});
