import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_CARS } from '@fz/net/messages';
import { LIVERIES, liveryForSlot } from './liveries';

describe('liveries', () => {
  it('gives every slot of a full room its own livery and race colour', () => {
    const grid = Array.from({ length: MAX_CARS }, (_, slot) => liveryForSlot(slot));
    expect(new Set(grid.map((l) => l.art)).size).toBe(MAX_CARS);
    expect(new Set(grid.map((l) => l.glow)).size).toBe(MAX_CARS);
  });

  it('has artwork for every livery', () => {
    for (const l of LIVERIES) expect(existsSync(`public/textures/car/${l.art}.webp`), l.art).toBe(true);
  });
});
