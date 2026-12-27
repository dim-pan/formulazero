import { describe, expect, it } from 'vitest';
import { Car, idleControls } from './car';
import { car2026, floorFactor } from './params';
import { v3 } from './math';

const DT = 1 / 2000;

/** Hold a speed in corner mode and return the settled ride height and total tyre load. */
function cruise(kmh: number, tweak?: (p: ReturnType<typeof car2026>) => void) {
  const p = car2026();
  tweak?.(p);
  const car = new Car(p);
  car.reset(v3(), 0, kmh / 3.6);
  for (let i = 0; i < 3000; i++) {
    const err = kmh - car.forwardSpeed * 3.6;
    car.step(DT, { ...idleControls(), aeroMode: 'corner', throttle: Math.max(0, Math.min(1, 0.5 + err * 0.2)) });
  }
  const load = car.state.wheels.reduce((a, w) => a + w.load, 0);
  return { ride: car.state.rideHeight, factor: car.state.floorFactor, load };
}

describe('ground effect', () => {
  const ge = car2026().aero.groundEffect;

  it('gains floor downforce closer to the ground, then stalls', () => {
    expect(floorFactor(ge.refHeight, ge)).toBeCloseTo(1, 9);
    expect(floorFactor(ge.staticHeight, ge)).toBeLessThan(1);
    const peak = floorFactor(ge.peakHeight, ge);
    expect(peak).toBeGreaterThan(floorFactor(ge.refHeight, ge));
    expect(floorFactor(ge.peakHeight - 0.002, ge)).toBeLessThan(peak);
    expect(floorFactor(ge.stallHeight, ge)).toBe(ge.stallFraction);
    expect(floorFactor(0, ge)).toBe(ge.stallFraction);
    expect(floorFactor(1, ge)).toBeGreaterThan(0);
  });

  it('runs lower as speed rises and stays out of the stall on flat ground', () => {
    const slow = cruise(120);
    const fast = cruise(300);
    expect(slow.ride).toBeLessThan(ge.staticHeight);
    expect(fast.ride).toBeLessThan(slow.ride);
    expect(fast.ride).toBeGreaterThan(ge.peakHeight);
    expect(fast.factor).toBeGreaterThan(1);
  });

  it('loses downforce when the floor is forced into the stall', () => {
    const normal = cruise(250);
    const low = cruise(250, (p) => { p.aero.groundEffect.staticHeight = 0.02; });
    expect(low.ride).toBeLessThan(ge.peakHeight);
    expect(low.load).toBeLessThan(normal.load);
  });
});
