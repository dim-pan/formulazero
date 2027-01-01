import { describe, expect, it } from 'vitest';
import { Grab } from './grab';

describe('taking the steering back from the slipstream hold', () => {
  it('happens the moment a steering key is pressed', () => {
    for (const key of [1, -1]) {
      const g = new Grab(0);
      expect(g.taken(0)).toBe(false);
      expect(g.taken(key)).toBe(true);
    }
  });

  it('can start in a bend: a key held already counts once it has been let go of', () => {
    const g = new Grab(1);
    expect(g.taken(1)).toBe(false);
    expect(g.taken(0)).toBe(false);
    expect(g.taken(1)).toBe(true);
    expect(new Grab(1).taken(-1)).toBe(true);
  });

  it('is not set off by a stick at rest or a phone in the hand', () => {
    const g = new Grab(0.05);
    for (const steer of [0.08, -0.04, 0.12, 0]) expect(g.taken(steer)).toBe(false);
    expect(g.taken(-0.3, true)).toBe(false);
    expect(g.taken(-0.3)).toBe(true);
    expect(g.taken(-0.5, true)).toBe(true);
  });
});
