import { describe, expect, it } from 'vitest';
import { CLOCKS } from './community';

/** Sun height in degrees on 20 June (declination 23.4), the equation of time left out. */
const height = (lat: number, lon: number, utc: number, clock: string) => {
  const [h, m] = clock.split(':').map(Number), rad = Math.PI / 180, turn = (h + m / 60 - utc + lon / 15 - 12) * 15 * rad;
  return Math.asin(Math.sin(lat * rad) * Math.sin(23.4 * rad) + Math.cos(lat * rad) * Math.cos(23.4 * rad) * Math.cos(turn)) / rad;
};

describe('player track clocks', () => {
  it.each([['meadow', 47, 8, 2, CLOCKS.green], ['forest', 50, 6, 2, CLOCKS.green], ['alpine', 46.8, 11, 2, CLOCKS.green], ['desert', 25, 51, 3, CLOCKS.desert]] as const)('keeps the sun up on %s tracks', (_, lat, lon, utc, clock) => {
    const at = (k: keyof typeof clock) => height(lat, lon, utc, clock[k]);
    expect(at('Sunset')).toBeGreaterThan(3);
    expect(at('Sunset')).toBeLessThan(14);
    expect(at('Golden hour')).toBeGreaterThan(at('Sunset'));
    expect(at('Golden hour')).toBeLessThan(25);
    expect(at('Morning')).toBeGreaterThan(15);
    expect(at('Midday')).toBeGreaterThan(55);
  });
});
