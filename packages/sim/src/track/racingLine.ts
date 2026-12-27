// Racing line guide: where to drive and where to brake, from the car's own quasi-steady-state lap.
// Pure TS (no three.js), one value per centreline sample.
import { qssLap } from '../calibration/qss';
import type { CarParams } from '../params';
import { SUPERCLIP_KW, centrelinePath } from '../strategy';
import type { TrackData } from './data';
import { computeWear } from './wear';

export interface RacingLine {
  /** Lateral offset from the centreline, m (+ right). */
  offset: Float32Array;
  /** 1 under braking, 0 elsewhere, with soft ends. */
  brake: Float32Array;
  /** Rises to 1 over the WARN metres before a braking zone. */
  warn: Float32Array;
  /** Planned speed, m/s. */
  speed: Float32Array;
}

const WARN = 70; // m of amber before each braking point
const SMOOTH_SIGMA = 5; // m, Gaussian smoothing of the line's points (the fitted line has metre-scale kinks)
const EDGE_MARGIN = 0.6; // m, keeps the car's centre on the tarmac, as scripts/track/raceline.mjs does
const wrap = (i: number, n: number) => ((i % n) + n) % n;

/** ref: measured racing line offsets (m), else the wear model's estimate. */
export function racingLine(D: TrackData, p: CarParams, ref?: ArrayLike<number>): RacingLine {
  const n = D.x.length;
  const wear = computeWear(D, ref);
  const offset = smoothLine(D, Float32Array.from(wear.line, (v, i) => v * D.halfWidth[i]));

  // Points on the line, and distance along it, so the 5 m solver path maps back to track samples.
  const lx: number[] = [], lz: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = wrap(i - 1, n), b = wrap(i + 1, n);
    const tx = D.x[b] - D.x[a], tz = D.z[b] - D.z[a], l = Math.hypot(tx, tz);
    lx.push(D.x[i] - (tz / l) * offset[i]);
    lz.push(D.z[i] + (tx / l) * offset[i]);
  }
  const cum = new Float64Array(n + 1);
  for (let i = 1; i <= n; i++) cum[i] = cum[i - 1] + Math.hypot(lx[i % n] - lx[i - 1], lz[i % n] - lz[i - 1]);
  const path = centrelinePath(lx, lz);
  const r = qssLap(p, path, {
    rechargePerLap: p.powertrain.rechargePerLap, startSoc: p.powertrain.esCapacity, overtake: false,
    straightModeMaxLatG: 1.5, tyreScale: 1, superclipKw: SUPERCLIP_KW,
  });
  const m = r.v.length;
  const at = (i: number) => Math.round((cum[i] / cum[n]) * m) % m;

  const speed = new Float32Array(n), raw = new Float32Array(n);
  for (let i = 0; i < n; i++) { const k = at(i); speed[i] = r.v[k]; raw[i] = r.mode[k] === 'brake' ? 1 : 0; }
  // Short blips (a few metres of trail braking mid-corner) are noise for a guide.
  const minRun = Math.round(15 / D.step);
  const brake = Float32Array.from(raw);
  for (let i = 0; i < n; i++) {
    if (!raw[i] || raw[wrap(i - 1, n)]) continue;
    let len = 0;
    while (len < n && raw[wrap(i + len, n)]) len++;
    if (len < minRun) for (let k = 0; k < len; k++) brake[wrap(i + k, n)] = 0;
  }
  const warn = new Float32Array(n);
  const ahead = Math.round(WARN / D.step);
  for (let i = 0; i < n; i++) {
    if (!brake[i] || brake[wrap(i - 1, n)]) continue;
    for (let k = 1; k <= ahead; k++) { const j = wrap(i - k, n); warn[j] = Math.max(warn[j], 1 - k / ahead); }
  }
  return { offset, brake: soften(brake, Math.round(3 / D.step)), warn, speed };
}

function soften(a: Float32Array, radius: number): Float32Array {
  const n = a.length;
  return Float32Array.from(a, (_, i) => {
    let s = 0;
    for (let k = -radius; k <= radius; k++) s += a[wrap(i + k, n)];
    return s / (2 * radius + 1);
  });
}

/** Gaussian-smooths the line's points in world space, then maps them back to offsets on the road. */
function smoothLine(D: TrackData, off: Float32Array): Float32Array {
  const n = off.length;
  const nx = new Float64Array(n), nz = new Float64Array(n), px = new Float64Array(n), pz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = wrap(i - 1, n), b = wrap(i + 1, n);
    const tx = D.x[b] - D.x[a], tz = D.z[b] - D.z[a], l = Math.hypot(tx, tz);
    nx[i] = -tz / l; nz[i] = tx / l;
    px[i] = D.x[i] + nx[i] * off[i]; pz[i] = D.z[i] + nz[i] * off[i];
  }
  const sig = SMOOTH_SIGMA / D.step, r = Math.ceil(3 * sig);
  const w = Array.from({ length: 2 * r + 1 }, (_, k) => Math.exp(-0.5 * ((k - r) / sig) ** 2));
  const wsum = w.reduce((a, b) => a + b, 0);
  return Float32Array.from(off, (_, i) => {
    let sx = 0, sz = 0;
    for (let k = -r; k <= r; k++) { const j = wrap(i + k, n); sx += w[k + r] * px[j]; sz += w[k + r] * pz[j]; }
    const o = (sx / wsum - D.x[i]) * nx[i] + (sz / wsum - D.z[i]) * nz[i];
    const lim = Math.max(0, D.halfWidth[i] - EDGE_MARGIN);
    return Math.max(-lim, Math.min(lim, o));
  });
}
