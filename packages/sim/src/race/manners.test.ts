import { describe, expect, it } from 'vitest';
import type { CarState } from '../car';
import { footprint } from '../contact';
import { car2026 } from '../params';
import { between, shies, squashed } from './manners';

const F = footprint(car2026()), LONG = F.front - F.rear, WIDE = 2 * F.half;
/** A car at x (m ahead) and z (m to the right), nose along x turned `yaw` to the left, going vx and vz. */
const at = (x: number, z: number, vx = 50, vz = 0, yaw = 0) => ({ pos: { x, y: 0, z }, vel: { x: vx, y: 0, z: vz }, rot: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) } }) as unknown as CarState;

describe('manners towards the player', () => {
  it('knows how far apart two cars are, and how fast that shrinks', () => {
    const behind = between(at(0, 0, 60), at(LONG + 3, 0, 50), F);
    expect(behind.gap).toBeCloseTo(3, 5);
    expect(behind.closing).toBeCloseTo(10, 5);
    const beside = between(at(0, 0, 50, 1), at(1, WIDE + 0.5), F);
    expect(beside.gap).toBeCloseTo(0.5, 5);
    expect(beside.closing).toBeCloseTo(1, 5);
    expect(between(at(0, 0), at(1, WIDE - 0.2), F).gap).toBeCloseTo(-0.2, 5);
    expect(between(at(0, 0), at(0, WIDE + 1.5, 50, 0, Math.PI / 2), F).gap).toBeLessThan(0.5); // sideways it reaches further
  });

  it('has a rival\'s car ease off or lean away while that helps, and drive on when there is no need, or no use', () => {
    const rival = (x: number, z: number, vx: number, vz = 0) => shies(at(x, z, vx, vz), at(0, 0), F);
    expect(rival(-LONG - 3, 0, 61)?.brake).toBeGreaterThan(0.5); // into their back
    expect(rival(-LONG - 15, 0, 58)).toBeNull(); // time enough
    expect(rival(-LONG - 3, WIDE + 1, 62)).toBeNull(); // it is on its way past
    expect(rival(-LONG - 1, 0, 70)?.brake ?? 0).toBe(0); // too late: they hit
    expect(rival(0, WIDE + 1, 50, -2.5)?.steer).toBeLessThan(0); // on their right and coming over: away to the right
    expect(rival(0, -WIDE - 1, 50, 2.5)?.steer).toBeGreaterThan(0);
    expect(rival(0, WIDE + 0.5, 50, -6)).toBeNull(); // too late again
    expect(rival(0.6 * LONG, WIDE + 1, 50, -2.5)?.brake).toBe(0); // ahead of them it does not lift
    expect(rival(0, WIDE + 1, 50)).toBeNull(); // side by side is racing
    expect(rival(LONG + 2, 0, 35)).toBeNull(); // they run into it: it does not brake or swerve
  });

  it('only lets a car through that is squashed against a wall', () => {
    const over = (x: number, z: number) => squashed(at(0, 0), at(x, z), F);
    expect(over(LONG + 0.1, 0)).toBe(false);
    expect(over(0, WIDE - 0.3)).toBe(false);
    expect(over(0, WIDE - 0.9)).toBe(true);
  });
});
