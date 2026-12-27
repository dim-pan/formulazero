import { describe, expect, it } from 'vitest';
import { CrowdField } from './crowdAudio';

describe('CrowdField', () => {
  // 1500 spectators in a block centred 25 m to the +x side of the origin.
  const stand = Array.from({ length: 1500 }, (_, i) => ({ x: 20 + (i % 10), z: -15 + Math.floor(i / 10) * 0.2 }));
  const field = new CrowdField(stand);

  it('is about full level beside a full stand and fades with distance', () => {
    const near = field.sample(0, 0, 1, 0).level;
    expect(near).toBeGreaterThan(0.7);
    expect(near).toBeLessThan(1.4);
    expect(field.sample(-300, 0, 1, 0).level).toBeLessThan(0.1 * near);
    expect(field.sample(-1000, 0, 1, 0).level).toBe(0);
  });

  it('pans toward the stand', () => {
    expect(field.sample(0, 0, 1, 0).pan).toBeGreaterThan(0.8); // right vector points at the stand
    expect(field.sample(0, 0, -1, 0).pan).toBeLessThan(-0.8);
  });
});
