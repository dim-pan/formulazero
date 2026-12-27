// Run-off as runs of one surface outward from the kerb, with each boundary smoothed along the lap: the stored 2 m
// cells become clean lines between surfaces, the same for the physics (ground.ts) and the drawn ribbon (mesh.ts).

/** Most runs kept per row; a row with more folds its outer runs into the last one. */
export const MAX_RUNS = 6;
/** Samples either side averaged for a boundary, within a stretch of rows that have the same runs (~10 m). */
const SMOOTH = 5;

export interface Runoff {
  /** Runs per row (MAX_RUNS); unused slots have code 0 and sit at the outer end. */
  runs: number;
  /** Surface code of run k at sample i: code[i * runs + k] ('G', 'T', 'S', 'P', 'Q' char codes; 0 unused). */
  code: Uint8Array;
  /** Outer boundary of run k, metres from the kerb edge; the last used run reaches Infinity. */
  to: Float32Array;
  /** Used runs per row. */
  used: Uint8Array;
  /** Rows with the same sequence of surfaces share an id: their boundaries line up. */
  sig: Int32Array;
  /** Metres covered by the stored cells; grass beyond. */
  extent: number;
}

export function smoothRunoff(rows: string[], cell: number): Runoff {
  const n = rows.length, R = MAX_RUNS;
  const code = new Uint8Array(n * R), to = new Float32Array(n * R).fill(Infinity), used = new Uint8Array(n);
  const sig: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = rows[i];
    let k = 0, s = '';
    for (let c = 0; c < r.length; c++) {
      if (c > 0 && r[c] === r[c - 1]) continue;
      if (k === R) break; // fold the rest into the last run
      if (k > 0) to[i * R + k - 1] = c * cell;
      code[i * R + k] = r.charCodeAt(c);
      s += r[c];
      k++;
    }
    used[i] = k;
    sig.push(s);
  }
  // Smooth each boundary along the lap, only among neighbouring rows with the same runs, so a band edge becomes a line.
  const out = to.slice();
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < used[i] - 1; k++) {
      let sum = 0, cnt = 0;
      for (let d = -SMOOTH; d <= SMOOTH; d++) {
        const j = (i + d + n) % n;
        if (sig[j] !== sig[i]) { if (d < 0) { sum = 0; cnt = 0; continue; } break; }
        sum += to[j * R + k]; cnt++;
      }
      out[i * R + k] = sum / cnt;
    }
    for (let k = 1; k < used[i] - 1; k++) out[i * R + k] = Math.max(out[i * R + k], out[i * R + k - 1] + 0.05);
  }
  const ids = new Map<string, number>();
  const sigId = Int32Array.from(sig, (s) => { if (!ids.has(s)) ids.set(s, ids.size); return ids.get(s)!; });
  return { runs: R, code, to: out, used, sig: sigId, extent: (rows[0]?.length ?? 0) * cell };
}

const GRASS = 71; // 'G'

/** Surface code at `d` metres past the kerb edge, boundaries interpolated between samples i and j by t. */
export function runoffCodeAt(r: Runoff, i: number, j: number, t: number, d: number): number {
  if (d >= r.extent) return GRASS;
  const same = r.sig[i] === r.sig[j]; // runs differ: row i decides the whole segment, as it does for the drawn quads (mesh.ts)
  const R = r.runs;
  for (let k = 0; k < r.used[i] - 1; k++) {
    const a = r.to[i * R + k];
    if (d < (same ? a + (r.to[j * R + k] - a) * t : a)) return r.code[i * R + k];
  }
  return r.code[i * R + r.used[i] - 1];
}
