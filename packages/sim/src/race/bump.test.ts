import { describe, expect, it } from 'vitest';
import { Car, idleControls } from '../car';
import { footprint } from '../contact';
import { car2026 } from '../params';
import { v3 } from '../math';
import { bump, touching } from './bump';

const P = car2026(), F = footprint(P), LONG = F.front - F.rear, WIDE = 2 * F.half, DT = 1 / 1000;
/** A car x m ahead and z m to the right, nose along x, going vx and vz. */
function car(x: number, z: number, vx: number, vz = 0): Car {
  const c = new Car(structuredClone(P));
  c.reset(v3(x, 0, z), 0, vx);
  c.state.vel = v3(vx, 0, vz);
  return c;
}
/** Rolls both on for a while with nobody steering. Returns the most either turned (rad/s) and slid (rad). */
function roll(a: Car, b: Car, seconds: number) {
  let turned = 0, slid = 0, hit = 0;
  for (let t = 0; t < seconds; t += DT) {
    for (const c of [a, b]) c.step(DT, { ...idleControls(), throttle: 0.3 });
    hit = Math.max(hit, bump(a, b));
    for (const { state: { vel, rot, angVel } } of [a, b]) {
      const way = Math.atan2(-vel.z, vel.x) - 2 * Math.atan2(rot.y, rot.w);
      turned = Math.max(turned, Math.abs(angVel.y));
      slid = Math.max(slid, Math.abs(Math.atan2(Math.sin(way), Math.cos(way))));
    }
  }
  return { turned, slid, hit };
}

describe('two cars touching in a race against the computer', () => {
  it('shares the knock evenly, whichever of them is the player', () => {
    for (const swap of [false, true]) {
      const a = car(0, 0, 60), b = car(LONG - 0.01, 0.4, 50), [p, q] = swap ? [b, a] : [a, b];
      expect(bump(p, q)).toBeCloseTo(10, 1);
      expect(a.state.vel.x + b.state.vel.x).toBeCloseTo(110, 6); // nothing is won or lost between them
      expect(60 - a.state.vel.x).toBeGreaterThan(4.5);
      expect(60 - a.state.vel.x).toBeLessThan(6);
      expect(b.state.vel.x).toBeGreaterThanOrEqual(a.state.vel.x);
    }
  });

  it('is felt by neither when they are apart, on another level, or drawing away', () => {
    expect(touching(car(0, 0, 50), car(0, WIDE + 0.02, 50))).toBeNull();
    const over = car(0, 0, 50);
    over.state.pos.y += 5;
    expect(touching(over, car(1, 0, 50))).toBeNull();
    const a = car(0, 0, 50), b = car(LONG - 0.01, 0, 60);
    expect(bump(a, b)).toBe(0);
    expect(a.state.vel.x).toBe(50);
  });

  it('sends nobody into a spin: leaning, swiping, a wheel in the rear, a clipped corner, a shunt', () => {
    for (const v of [28, 72]) for (const [ahead, right, vx, vz] of [[0, WIDE + 0.05, 0, -2], [0, WIDE + 0.05, 0, -5], [-0.62 * LONG, WIDE + 0.05, 1, -4], [0.62 * LONG, WIDE + 0.05, -1, -4], [-LONG - 0.05, 1.75, 10, 0], [-LONG - 0.05, 1.2, 14, 0], [LONG + 0.05, 1.2, -14, 0]]) {
      const { turned, slid, hit } = roll(car(0, 0, v), car(ahead, right, v + vx, vz), 1.5);
      expect(hit).toBeGreaterThan(1.2);
      expect(turned).toBeLessThan(0.9);
      expect(slid).toBeLessThan(0.25);
    }
  });

  it('lets a clipped corner slide past instead of catching', () => {
    const square = bump(car(0, 0, 60), car(LONG - 0.01, 0.2, 50)), clipped = car(0, 0, 60), other = car(LONG - 0.25, WIDE - 0.35, 50);
    bump(clipped, other);
    expect(square).toBeGreaterThan(9);
    expect(60 - clipped.state.vel.x).toBeLessThan(4.5);
    expect(other.state.vel.z).toBeGreaterThan(1); // out of the way
  });
});
