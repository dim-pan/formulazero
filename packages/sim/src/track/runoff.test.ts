import { describe, expect, it } from 'vitest';
import { MAX_RUNS, runoffCodeAt, smoothRunoff } from './runoff';

const G = 71, T = 84, S = 83, P = 80;
const row = (s: string) => s.padEnd(30, 'G');

describe('run-off runs', () => {
  it('smooths a band edge along the lap into a line', () => {
    // A tarmac band whose edge steps 2 m every few samples: the smoothed edge changes by well under a cell per sample.
    const rows = Array.from({ length: 40 }, (_, i) => row('T'.repeat(3 + Math.floor(i / 8))));
    const r = smoothRunoff(rows, 2);
    for (let i = 6; i < 33; i++) expect(Math.abs(r.to[(i + 1) * r.runs] - r.to[i * r.runs])).toBeLessThan(1);
    expect(r.to[0]).toBeGreaterThanOrEqual(6);
  });

  it('does not average across a change in the run sequence', () => {
    const rows = [...Array(10).fill(row('TTTT')), ...Array(10).fill(row('SSSSSSSS'))];
    const r = smoothRunoff(rows, 2);
    expect(r.to[9 * r.runs]).toBeCloseTo(8); // last tarmac row keeps its own edge
    expect(r.to[10 * r.runs]).toBeCloseTo(16); // first gravel row too
  });

  it('folds runs past the limit into the last one', () => {
    const r = smoothRunoff([row('PGTGSGTGSG')], 2);
    expect(r.used[0]).toBe(MAX_RUNS);
  });

  it('looks surfaces up across the band, interpolating between samples, grass past the stored cells', () => {
    const r = smoothRunoff(Array(12).fill(row('PTTTT')), 2);
    expect(runoffCodeAt(r, 5, 6, 0.5, 1)).toBe(P);
    expect(runoffCodeAt(r, 5, 6, 0.5, 5)).toBe(T);
    expect(runoffCodeAt(r, 5, 6, 0.5, 20)).toBe(G);
    expect(runoffCodeAt(r, 5, 6, 0.5, 70)).toBe(G);
    const g = smoothRunoff(Array(12).fill('S'.repeat(30)), 2);
    expect(runoffCodeAt(g, 5, 6, 0.5, 59)).toBe(S);
    expect(runoffCodeAt(g, 5, 6, 0.5, 61)).toBe(G); // beyond the 60 m the cells cover
  });
});
