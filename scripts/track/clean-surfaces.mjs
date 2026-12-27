// Regularise the run-off surface map: image-classified cells are noisy, OSM cells and the kerb paint strip
// are authoritative (kerb paint and OSM gravel always stay; OSM tarmac stays as run-off).
// grid: per sample, cell codes outward from the kerb ('G' grass, 'T' tarmac, 'S' gravel, 'P' paint; the
// output adds 'Q', painted tarmac run-off). hard: same shape, '1' where the code is authoritative.

const ALONG = 12; // samples (~24 m) either side for the majority vote
const ACROSS = 1; // cells either side
const PASSES = 2;
const MIN_CELLS = { T: 60, S: 200, P: 60 }; // smallest image-derived region kept (~240 m2 tarmac or painted run-off, ~800 m2 gravel)

function toGrid(rows) {
  const n = rows.length, w = Math.max(...rows.map((r) => r.length));
  return { n, w, g: rows.map((r) => r.padEnd(w, 'G').split('')) };
}

/** Majority filter over image-derived cells, along the lap and across the run-off. */
function majority(g, hard, n, w) {
  const out = g.map((r) => r.slice());
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < w; c++) {
      if (hard[i][c] === '1') continue;
      const votes = { G: 0, T: 0, S: 0, P: 0 };
      for (let di = -ALONG; di <= ALONG; di++) {
        const row = g[(i + di + n) % n];
        for (let dc = -ACROSS; dc <= ACROSS; dc++) {
          const code = row[c + dc];
          // Painted run-off seen in the image votes; the kerb paint strip (authoritative) does not spread.
          if (code in votes && (code !== 'P' || hard[(i + di + n) % n][c + dc] !== '1')) votes[code] += di === 0 && dc === 0 ? 2 : 1;
        }
      }
      out[i][c] = Object.entries(votes).sort((a, b) => b[1] - a[1])[0][0];
    }
  }
  return out;
}

/** Turn small image-derived regions of tarmac, gravel or paint into grass. */
function dropSmallRegions(g, hard, n, w) {
  const seen = g.map((r) => r.map(() => false));
  for (let i0 = 0; i0 < n; i0++) {
    for (let c0 = 0; c0 < w; c0++) {
      const code = g[i0][c0];
      if (seen[i0][c0] || !(code in MIN_CELLS)) continue;
      const cells = [];
      let anyHard = false;
      const stack = [[i0, c0]];
      seen[i0][c0] = true;
      while (stack.length) {
        const [i, c] = stack.pop();
        cells.push([i, c]);
        if (hard[i][c] === '1') anyHard = true;
        for (const [di, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ni = (i + di + n) % n, nc = c + dc;
          if (nc < 0 || nc >= w || seen[ni][nc] || g[ni][nc] !== code) continue;
          seen[ni][nc] = true;
          stack.push([ni, nc]);
        }
      }
      // A region touching authoritative cells is a real feature that the image merely extends.
      if (!anyHard && cells.length < MIN_CELLS[code]) for (const [i, c] of cells) g[i][c] = 'G';
    }
  }
}

/** Fraction of along-lap runs shorter than `samples`: the fragmentation score the tests check. */
export function shortRunFraction(rows, samples = 5) {
  const { n, w, g } = toGrid(rows);
  let runs = 0, short = 0;
  for (let c = 0; c < w; c++) {
    let start = 0;
    for (let i = 1; i <= n; i++) {
      if (i === n || g[i][c] !== g[start][c]) { runs++; if (i - start < samples) short++; start = i; }
    }
  }
  return short / runs;
}

/**
 * Inside the barriers, run-off is attached to the track: tarmac must connect to the first cells
 * past the kerb (possibly through paint), and gravel must connect to an OSM-mapped trap. Detached
 * tarmac (service roads and paths, even when OSM maps them) belongs outside the barrier: grass.
 */
function keepAttached(g, hard, n, w, imageGravel, gravelRows) {
  const keep = g.map((r) => r.map(() => false));
  const flood = (seeds, ok) => {
    const stack = [...seeds];
    for (const [i, c] of stack) keep[i][c] = true;
    while (stack.length) {
      const [i, c] = stack.pop();
      for (const [di, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = (i + di + n) % n, nc = c + dc;
        if (nc < 0 || nc >= w || keep[ni][nc] || !ok(g[ni][nc])) continue;
        keep[ni][nc] = true;
        stack.push([ni, nc]);
      }
    }
  };
  const tarmacSeeds = [], gravelSeeds = [];
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < w; c++) {
      if ((g[i][c] === 'T' || g[i][c] === 'P') && c === 0) tarmacSeeds.push([i, c]); // run-off tarmac starts at the kerb
      if (g[i][c] === 'S' && (hard[i][c] === '1' || (imageGravel && c <= 1 && gravelRows[i]))) gravelSeeds.push([i, c]); // OSM trap, or image gravel at the kerb of a corner
    }
  }
  flood(tarmacSeeds, (code) => code === 'T' || code === 'P');
  flood(gravelSeeds, (code) => code === 'S');
  for (let i = 0; i < n; i++) for (let c = 0; c < w; c++) {
    if (keep[i][c]) continue;
    if (g[i][c] === 'T') g[i][c] = 'G'; // detached tarmac, image or OSM
    else if (g[i][c] === 'S' && hard[i][c] !== '1') g[i][c] = 'G'; // image gravel away from OSM traps
  }
}

const BAND_GAP = 3; // cells (~6 m) of grass inside the run-off band that are filled in
const LEAD_GAP = 3; // cells (~6 m) of grass verge between kerb and run-off that still count as attached
const DEPTH_MEDIAN = 7; // samples (~14 m) either side for the band's outer edge
const MIN_RUN = 10; // samples (~20 m): shorter bands, and shorter gaps between bands, are dropped

/** Run-off band of one row in cells: where it starts (after a grass verge) and ends, with grass gaps up to BAND_GAP. */
function band(row) {
  let lead = 0, depth = 0, gap = 0;
  for (let c = 0; c < row.length; c++) {
    if (row[c] === 'G') { if (++gap > (depth ? BAND_GAP : LEAD_GAP)) break; continue; }
    if (!depth) lead = c;
    depth = c + 1; gap = 0;
  }
  return { lead, depth };
}

/** Median over +-r samples along the lap (circular). */
function median(a, r) {
  const n = a.length;
  return Array.from(a, (_, i) => {
    const win = [];
    for (let k = -r; k <= r; k++) win.push(a[(i + k + n) % n]);
    return win.sort((p, q) => p - q)[r];
  });
}

/** Median filter along the lap, then fill short gaps between bands and drop short bands (circular). */
function smoothDepth(raw) {
  const n = raw.length;
  const d = median(raw, DEPTH_MEDIAN);
  const runs = (on) => {
    const out = [];
    const s0 = d.findIndex((v) => on(v) !== on(d[0]));
    if (s0 < 0) return out;
    for (let i = s0, len = 0, start = s0; len < n; len++, i = (i + 1) % n) {
      const j = (i + 1) % n;
      if (on(d[j]) !== on(d[i])) { if (on(d[i])) out.push([start, (i - start + n) % n + 1]); start = j; }
    }
    return out;
  };
  for (const [s, len] of runs((v) => v === 0)) {
    if (len >= MIN_RUN) continue;
    const fill = Math.min(d[(s - 1 + n) % n], d[(s + len) % n]);
    for (let k = 0; k < len; k++) d[(s + k) % n] = fill;
  }
  for (const [s, len] of runs((v) => v > 0)) if (len < MIN_RUN) for (let k = 0; k < len; k++) d[(s + k) % n] = 0;
  // Taper the ends: the edge moves at most one cell per sample (about 45 degrees).
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < 2 * n; i++) d[i % n] = Math.min(d[i % n], d[(i - 1 + n) % n] + 1);
    for (let i = 2 * n; i > 0; i--) d[i % n] = Math.min(d[i % n], d[(i + 1) % n] + 1);
  }
  return d;
}

const TYPE_WIN = 15; // samples (~30 m) either side for the band's surface vote
const TYPE_MIN_RUN = 30; // samples (~60 m): a shorter stretch of one surface joins its neighbour

/** One surface per row of the band (tarmac, gravel or paint), voted along the lap; short runs join a neighbour. */
function bandTypes(g, hard, depth, lead) {
  const n = g.length;
  const counts = g.map((row, i) => {
    const k = { T: 0, S: 0, P: 0 };
    for (let c = lead[i]; c < depth[i]; c++) if (row[c] in k && hard[i][c] !== '1') k[row[c]]++;
    return k;
  });
  const type = counts.map((_, i) => {
    const v = { T: 0, S: 0, P: 0 };
    for (let d = -TYPE_WIN; d <= TYPE_WIN; d++) for (const c of 'TSP') v[c] += counts[(i + d + n) % n][c];
    return v.S > v.T && v.S > v.P ? 'S' : v.P > 1.5 * v.T ? 'P' : 'T'; // paint only where it clearly dominates
  });
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < n; i++) {
      if (type[i] === type[(i - 1 + n) % n]) continue;
      let len = 1;
      while (len < n && type[(i + len) % n] === type[i]) len++;
      if (len < TYPE_MIN_RUN) for (let k = 0; k < len; k++) type[(i + k) % n] = type[(i - 1 + n) % n];
    }
  }
  return type;
}

/** One run-off band per side: kerb (or a grass verge) to a smooth edge, one surface per stretch, grass beyond. */
function oneBand(g, hard, n, w) {
  const bands = g.map(band);
  const depth = smoothDepth(bands.map((b) => b.depth));
  const lead = median(bands.map((b) => b.lead), DEPTH_MEDIAN);
  for (let i = 0; i < n; i++) {
    if (lead[i] >= depth[i] - 1) depth[i] = 0; // a lone strip cut off from the kerb by grass
    while (depth[i] < w && hard[i][depth[i]] === '1' && g[i][depth[i]] === 'T') depth[i]++; // OSM tarmac stays run-off
  }
  const type = bandTypes(g, hard, depth, lead);
  return g.map((row, i) => row.map((code, c) => {
    if (hard[i][c] === '1' && (code === 'P' || code === 'S')) return code; // kerb paint, OSM gravel
    if (c >= depth[i] || c < lead[i]) return 'G';
    return type[i] === 'P' ? 'Q' : type[i]; // painted run-off drives like tarmac run-off
  }));
}

/** imageGravel: keep image gravel that starts at the kerb where gravelRows[i] (near a corner), for circuits whose traps OSM does not map. */
export function cleanSurfaces(rows, hardRows, { imageGravel = false, gravelRows = null } = {}) {
  const { n, w, g } = toGrid(rows);
  const hard = hardRows.map((r) => r.padEnd(w, '0').split(''));
  let grid = g;
  for (let p = 0; p < PASSES; p++) grid = majority(grid, hard, n, w);
  dropSmallRegions(grid, hard, n, w);
  keepAttached(grid, hard, n, w, imageGravel, gravelRows ?? new Uint8Array(n).fill(1));
  grid = oneBand(grid, hard, n, w);
  return grid.map((r, i) => r.join('').slice(0, rows[i].length));
}

const KERB_MERGE_GAP = 25; // m: fragments closer than this are one kerb
const KERB_MIN_LENGTH = 12; // m
const KERB_RAMP = 2; // m over which a kerb ramps in and out

/** One kerb per corner side: merge fragments, one width per kerb (the widest), short ramps. */
export function regulariseKerbs(raw, step) {
  const n = raw.length;
  const on = Array.from(raw, (v) => v > 0);
  const gap = Math.round(KERB_MERGE_GAP / step);
  // Fill short gaps between fragments (circular).
  const filled = on.slice();
  for (let i = 0; i < n; i++) {
    if (!on[i] || on[(i + 1) % n]) continue;
    let g = 1;
    while (g <= gap && !on[(i + 1 + g) % n]) g++;
    if (g <= gap) for (let k = 1; k <= g; k++) filled[(i + k) % n] = true;
  }
  const out = new Float64Array(n);
  const start = filled.indexOf(false);
  if (start < 0) return Float64Array.from(raw);
  for (let a = 0; a < n; a++) {
    const i = (start + a) % n;
    if (!filled[i] || filled[(i - 1 + n) % n]) continue;
    let len = 0; while (len < n && filled[(i + len) % n]) len++;
    if (len * step < KERB_MIN_LENGTH) continue;
    let width = 0;
    for (let k = 0; k < len; k++) width = Math.max(width, raw[(i + k) % n]);
    const ramp = Math.max(1, Math.round(KERB_RAMP / step));
    for (let k = 0; k < len; k++) {
      const edge = Math.min(k, len - 1 - k);
      out[(i + k) % n] = width * Math.min(1, (edge + 1) / ramp);
    }
  }
  return out;
}
