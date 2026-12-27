import { describe, expect, it } from 'vitest';
import { wingLoft } from './geometry';

describe('wingLoft', () => {
  it('positive twist lifts the trailing edge', () => {
    const geo = wingLoft({ span: 1, chord: () => 0.3, twist: () => 0.45, thickness: 0.05, camber: 0.06 }, 4, 12);
    const p = geo.attributes.position;
    let te = { x: Infinity, y: 0 };
    for (let i = 0; i < p.count; i++) if (p.getX(i) < te.x) te = { x: p.getX(i), y: p.getY(i) };
    expect(te.x).toBeLessThan(-0.2); // trailing edge is behind the leading edge (toward -x)
    expect(te.y).toBeGreaterThan(0.1); // and above it: 0.3 * sin(0.45) is about 0.13 m
  });
});
