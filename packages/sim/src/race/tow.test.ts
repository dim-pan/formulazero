import { describe, expect, it } from 'vitest';
import { Car, idleControls } from '../car';
import { car2026 } from '../params';
import { shelter, towed } from './tow';

describe('slipstream', () => {
  it('is strongest close behind, fades with distance and to the side, and needs speed', () => {
    const at = (behind: number, across = 0, v = 80) => shelter(behind, across, v);
    expect(at(4)).toBeGreaterThan(0.4); // the figure usually given for cars is 20 to 30 per cent less drag close behind: about twice that, on purpose
    expect(at(4)).toBeLessThanOrEqual(0.6);
    expect(at(20)).toBeLessThan(0.85 * at(4));
    expect(at(60)).toBeLessThan(0.4 * at(4));
    expect(at(130)).toBe(0);
    expect(at(8, 3)).toBeLessThan(0.3 * at(8));
    expect(at(8, -3)).toBe(at(8, 3));
    expect(at(8, 0, 20)).toBe(0);
    expect(at(-1)).toBe(0); // alongside
  });

  // Flat out from the same speed for a long straight's worth, in the tow and in clear air.
  const run = (share: number, kmh: number, s: number) => {
    const car = new Car(car2026());
    car.params.assists = { ...car.params.assists, autoShift: true };
    car.reset({ x: 0, y: 0, z: 0 }, 0, kmh / 3.6);
    let gain = 0;
    for (let t = 0; t < s; t += 0.001) { car.step(0.001, { ...idleControls(), throttle: 1 }); gain = towed(car, share, gain, 0.001); }
    return { v: car.forwardSpeed * 3.6, gain: gain * 3.6 };
  };
  it('gains 15 to 30 km/h down a long straight 20 m behind someone (really about 10 to 15), and the meter tells the truth', () => {
    const clear = run(0, 250, 7), tow = run(shelter(20, 0, 70), 250, 7), won = tow.v - clear.v;
    expect(clear.gain).toBe(0);
    expect(won).toBeGreaterThan(15);
    expect(won).toBeLessThan(30);
    expect(Math.abs(tow.gain - won)).toBeLessThan(3);
  });
});
