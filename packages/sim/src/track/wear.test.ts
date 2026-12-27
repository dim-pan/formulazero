import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TrackData } from './data';
import { computeWear } from './wear';

const data = JSON.parse(readFileSync('public/track/brianza-park/track.json', 'utf8')) as TrackData;
const ref = (JSON.parse(readFileSync('public/track/brianza-park/raceline.json', 'utf8')) as { offsets: number[] }).offsets;
const w = computeWear(data, ref);
const at = (a: Float32Array, s: number) => a[Math.round(s / data.step) % a.length];

describe('track wear', () => {
  it('keeps the racing line on the road', () => {
    for (const v of w.line) expect(Math.abs(v)).toBeLessThan(1);
  });

  it('puts skid marks before the first chicane, not mid-straight', () => {
    let peak = 0;
    for (let s = 500; s < 760; s += 2) peak = Math.max(peak, at(w.skid, s));
    expect(peak).toBeGreaterThan(0.4);
    expect(at(w.skid, 200)).toBeLessThan(0.05);
  });

  it('drags dirt onto the road next to gravel traps only', () => {
    expect(at(w.dirtL, 1300)).toBeGreaterThan(0.5); // left gravel along the long right-hander
    expect(at(w.dirtR, 200)).toBeLessThan(0.3);
  });

  it('apexes the first chicane on the inside: right kerb, then left, then out wide', () => {
    const off = (s: number) => at(w.line, s) * data.halfWidth[Math.round(s / data.step)];
    expect(off(632)).toBeGreaterThan(3); // right-hand apex
    expect(off(664)).toBeLessThan(-3); // left-hand apex
    expect(off(712)).toBeGreaterThan(3); // exit on the outside under power
  });

  it('keeps the line on the inside at most bends', () => {
    const n = data.x.length, wrap = (i: number) => ((i % n) + n) % n;
    let inside = 0, bends = 0;
    for (let i = 0; i < n; i++) {
      const a = wrap(i - 10), b = wrap(i + 10), p = wrap(i - 1), q = wrap(i + 1);
      const tx = data.x[q] - data.x[p], tz = data.z[q] - data.z[p], l = Math.hypot(tx, tz);
      const bend = ((data.x[a] + data.x[b] - 2 * data.x[i]) * -tz + (data.z[a] + data.z[b] - 2 * data.z[i]) * tx) / l;
      if (Math.abs(bend) > 0.6) { bends++; if (Math.sign(bend) === Math.sign(w.line[i])) inside++; }
    }
    expect(inside / bends).toBeGreaterThan(0.85);
  });

  it('keeps both wheel tracks on the tarmac', () => {
    for (let i = 0; i < w.line.length; i++) {
      expect(Math.abs(w.line[i] * data.halfWidth[i]) + 0.8 + 0.2).toBeLessThanOrEqual(data.halfWidth[i] + 1e-3);
    }
  });
});
