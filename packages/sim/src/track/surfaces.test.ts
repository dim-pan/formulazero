// Run-off surfaces on every circuit: one band from the kerb, no stripes or islands (scripts/track/clean-surfaces.mjs).
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TrackData } from './data';

const ids = readdirSync('public/track').filter((id) => !id.startsWith('.'));
const load = (id: string) => JSON.parse(readFileSync(`public/track/${id}/track.json`, 'utf8')) as TrackData;

/** Rows where run-off starts again after more than `gap` cells of grass (OSM gravel traps excepted). */
function restarts(rows: string[], gap = 3): number {
  return rows.filter((r) => new RegExp(`[TSPQ]G{${gap + 1},}[TPQ]`).test(r)).length;
}

/** Fraction of along-lap runs, in the first `cells` columns, shorter than `samples`. */
function shortRuns(rows: string[], cells = 8, samples = 5): number {
  const n = rows.length;
  let runs = 0, short = 0;
  for (let c = 0; c < cells; c++) {
    const start = rows.findIndex((r, i) => r[c] !== rows[(i - 1 + n) % n][c]);
    if (start < 0) continue;
    let len = 0;
    for (let k = 0; k < n; k++) {
      const i = (start + k) % n;
      len++;
      if (rows[(i + 1) % n][c] !== rows[i][c]) { runs++; if (len < samples) short++; len = 0; }
    }
  }
  return runs ? short / runs : 0;
}

describe.each(ids)('run-off surfaces at %s', (id) => {
  const data = load(id);
  it('never goes back to tarmac or paint after a strip of grass', () => {
    for (const rows of [data.runoffL, data.runoffR]) expect(restarts(rows)).toBe(0);
  });
  it('changes surface in long runs along the lap, not in patches', () => {
    for (const rows of [data.runoffL, data.runoffR]) expect(shortRuns(rows)).toBeLessThan(0.2);
  });
  it('uses one surface across the band, no paint blotches in tarmac', () => {
    // Kerb paint ('P') is the authoritative strip by the kerb; an OSM gravel trap may sit inside a band as one run.
    const mixed = (r: string) => {
      const band = r.replace(/^P+/, '').replace(/G/g, '');
      return new Set(band.replace(/S/g, '')).size > 1 || /S[^S]+S/.test(band) || band.includes('P');
    };
    for (const rows of [data.runoffL, data.runoffR]) expect(rows.filter(mixed).length).toBe(0);
  });
});
