import { describe, expect, it } from 'vitest';
import { Car, idleControls } from '../car';
import { car2026 } from '../params';
import { Wake } from './wake';

const DT = 0.001, FRAME = 16;
const start = (kmh: number) => {
  const car = new Car(car2026());
  car.params.assists = { ...car.params.assists, autoShift: true };
  car.reset({ x: 0, y: 0, z: 0 }, 0, kmh / 3.6);
  return car;
};
/** Flat out for `s` seconds with someone `gap` m (centre to centre) ahead; `gone(frame)`: no news of them in that frame. */
function chase(s: number, gap: number | null, gone: (frame: number) => boolean = () => false) {
  const car = start(250), wake = new Wake(car), shares: number[] = [];
  for (let i = 0; i < s / DT; i++) {
    if (i % FRAME === 0) {
      const S = car.state, v = Math.hypot(S.vel.x, S.vel.z), k = gap === null ? 0 : gap / v;
      wake.look(gap === null || gone(i / FRAME) ? [] : [{ pos: { x: S.pos.x + S.vel.x * k, y: 0, z: S.pos.z + S.vel.z * k }, vel: { ...S.vel } }]);
      shares.push(wake.share);
    }
    car.step(DT, { ...idleControls(), throttle: 1 });
    wake.step(DT);
  }
  return { car, wake, shares, kmh: car.forwardSpeed * 3.6 };
}

describe('slipstream online', () => {
  it('gains on a straight behind someone as in races against the computer, and the meter tells the truth', () => {
    const clear = chase(7, null), tow = chase(7, 25);
    expect(clear.wake.gain).toBe(0);
    expect(tow.kmh - clear.kmh).toBeGreaterThan(12);
    expect(tow.kmh - clear.kmh).toBeLessThan(30);
    expect(Math.abs(tow.wake.gain * 3.6 - (tow.kmh - clear.kmh))).toBeLessThan(3);
    expect(tow.wake.fighting).toBe(true);
  });

  it('stays below the speed the server allows, even bumper to bumper for longer than any straight', () => {
    expect(chase(25, 7).car.forwardSpeed).toBeLessThan(115); // the server's limit is 120 m/s (checks.ts)
  });

  it('a few lost frames hardly show, and it fades once they are gone', () => {
    const { shares } = chase(3, 15, (f) => f > 120 && f % 20 < 3), late = shares.slice(125);
    expect(Math.min(...late)).toBeGreaterThan(0.7 * Math.max(...late));
    const after = chase(4, 15, (f) => f > 120);
    expect(after.wake.share).toBeLessThan(0.01);
  });

  it('gives nothing to whoever is ahead or alongside, and a hit takes the speed won', () => {
    const car = start(250), wake = new Wake(car), S = car.state;
    wake.look([{ pos: { x: S.pos.x - 15, y: 0, z: 0 }, vel: { ...S.vel } }, { pos: { x: S.pos.x, y: 0, z: 2.5 }, vel: { ...S.vel } }]);
    wake.step(DT);
    expect(wake.share).toBe(0);
    const { car: hit, wake: won } = chase(6, 15), before = won.gain;
    hit.state.vel.x *= 0.95;
    won.look([]);
    won.step(DT);
    expect(won.gain).toBeLessThan(before - 2);
  });
});
