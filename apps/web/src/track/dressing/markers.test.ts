import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TrackData } from '@fz/sim/track/data';
import { findBrakingZones } from './markers';

const data = JSON.parse(readFileSync('public/track/brianza-park/track.json', 'utf8')) as TrackData;

describe('braking zones', () => {
  const zones = findBrakingZones(data);
  it('finds the main braking zones of the lap', () => {
    // Real layout: two chicanes, two Lesmos, Ascari (two stops), Parabolica.
    expect(zones.length).toBeGreaterThanOrEqual(6);
    expect(zones.length).toBeLessThanOrEqual(9);
    for (const z of zones) expect(z.boards).toEqual(expect.arrayContaining([150, 100, 50]));
  });
  it('puts boards on the outside of each approach', () => {
    // Turn 1 and Ascari open with a right and a left; the Lesmos and Parabolica are right-handers.
    const sides = zones.map((z) => z.side);
    expect(sides[0]).toBe(-1); // turn 1, right first: boards on the left
    expect(sides[sides.length - 1]).toBe(-1); // Parabolica
  });
  it('gives the turn-1 stop from top speed the long board set', () => {
    const t1 = zones.reduce((a, b) => (b.approachKmh - b.cornerKmh > a.approachKmh - a.cornerKmh ? b : a));
    expect(t1.boards[0]).toBeGreaterThanOrEqual(250);
    expect(t1.cornerKmh).toBeLessThan(140);
  });
});
