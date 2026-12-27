// Where the tarmac is worn: a racing line, braking and traction zones, and run-off dirt dragged back on.
// Pure TS (no three.js), one RGBA texel per centreline sample, read by the road shader.
import type { TrackData } from './data';

export interface Wear {
  /** Racing-line offset as a fraction of the half width, -1 (left) to 1 (right). */
  line: Float32Array;
  /** Skid intensity, 0..1: braking lock-ups before corners, wheelspin after slow ones. */
  skid: Float32Array;
  /** Dirt dragged onto the road from the left and right run-off, 0..1. */
  dirtL: Float32Array;
  dirtR: Float32Array;
  /** How much of a corner this is, 0 (flat out) to 1 (hairpin), smoothed over the corner. */
  corner: Float32Array;
  /** Road half width, m. */
  halfWidth: Float32Array;
}

const wrap = (i: number, n: number) => ((i % n) + n) % n;

function smooth(a: Float32Array, radius: number, passes = 2): Float32Array {
  const n = a.length;
  let cur = a;
  for (let p = 0; p < passes; p++) {
    const out = new Float32Array(n);
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += cur[wrap(k, n)];
    for (let i = 0; i < n; i++) {
      out[i] = sum / (2 * radius + 1);
      sum += cur[wrap(i + radius + 1, n)] - cur[wrap(i - radius, n)];
    }
    cur = out;
  }
  return cur;
}

/** ref: optional measured racing line, lateral offset per sample (m, + right); else a minimum-curvature estimate. */
export function computeWear(D: TrackData, ref?: ArrayLike<number>): Wear {
  const n = D.x.length, step = D.step;
  const nx = new Float32Array(n), nz = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = wrap(i - 1, n), b = wrap(i + 1, n);
    const tx = D.x[b] - D.x[a], tz = D.z[b] - D.z[a], l = Math.hypot(tx, tz);
    nx[i] = -tz / l; nz[i] = tx / l; // right
  }
  // Racing line: the measured one if given, else an elastic band pulled straight inside the road.
  const d = new Float32Array(n);
  // Measured lines run the car's centre to the kerb; keep both wheel tracks (0.8 m out, 0.4 m wide) on the tarmac.
  const WHEEL_TRACK = 0.8, TYRE_HALF = 0.2;
  if (ref && ref.length === n) {
    for (let i = 0; i < n; i++) {
      const lim = Math.max(0, D.halfWidth[i] - WHEEL_TRACK - TYRE_HALF - 0.05);
      d[i] = Math.max(-lim, Math.min(lim, ref[i]));
    }
  }
  else {
    const k = Math.max(2, Math.round(12 / step));
    for (let it = 0; it < 400; it++) {
      for (let i = 0; i < n; i++) {
        const a = wrap(i - k, n), b = wrap(i + k, n);
        const mx = (D.x[a] + nx[a] * d[a] + D.x[b] + nx[b] * d[b]) / 2;
        const mz = (D.z[a] + nz[a] * d[a] + D.z[b] + nz[b] * d[b]) / 2;
        const px = D.x[i] + nx[i] * d[i], pz = D.z[i] + nz[i] * d[i];
        const lim = Math.max(0, D.halfWidth[i] - 1.2); // car centre stays a half-track inside
        d[i] = Math.max(-lim, Math.min(lim, d[i] + 0.5 * ((mx - px) * nx[i] + (mz - pz) * nz[i])));
      }
    }
  }
  const line = Float32Array.from(d, (v, i) => v / D.halfWidth[i]);

  // Speed plan along the line: corner limit from curvature, then braking and traction limits.
  const latG = 3.5 * 9.81, brake = 4.5 * 9.81, accel = 1.2 * 9.81, vTop = 95;
  const px = (i: number) => D.x[i] + nx[i] * d[i], pz = (i: number) => D.z[i] + nz[i] * d[i];
  const vCorner = new Float32Array(n);
  const kc = Math.max(2, Math.round(8 / step));
  for (let i = 0; i < n; i++) {
    const a = wrap(i - kc, n), b = wrap(i + kc, n);
    const h1 = Math.atan2(pz(i) - pz(a), px(i) - px(a)), h2 = Math.atan2(pz(b) - pz(i), px(b) - px(i));
    const curv = Math.abs(Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1))) / (kc * step);
    vCorner[i] = Math.min(vTop, Math.sqrt(latG / Math.max(curv, 1e-5)));
  }
  const v = Float32Array.from(vCorner);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[wrap(i + 1, n)] ** 2 + 2 * brake * step));
    for (let i = 0; i < n; i++) v[i] = Math.min(v[i], Math.sqrt(v[wrap(i - 1, n)] ** 2 + 2 * accel * step));
  }
  // Braking marks pile up toward the end of a zone (lock-ups); wheelspin marks just after slow apexes.
  const skid = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const dv = v[wrap(i + 1, n)] - v[i];
    const slow = 1 - Math.min(1, v[i] / vTop);
    if (dv < -0.05) skid[i] = slow * 1.2;
    else if (dv > 0.05 && v[i] < 45) skid[i] = slow * 0.6;
  }
  const skidS = smooth(skid, Math.round(6 / step));
  let peak = 0;
  for (const s of skidS) peak = Math.max(peak, s);

  // Dirt: gravel (or grass) next to the kerb sheds onto the road, mostly downstream where cars rejoin. Cars run into
  // the gravel at corners, so a trap beside a straight (no bend under 400 m within 80 m) sheds little.
  const bendAt = Uint8Array.from({ length: n }, (_, i) => {
    const a = wrap(i - 4, n), b = wrap(i + 4, n), c = wrap(i + 5, n), e = wrap(i - 3, n);
    let t = Math.atan2(D.z[c] - D.z[e], D.x[c] - D.x[e]) - Math.atan2(D.z[b] - D.z[a], D.x[b] - D.x[a]);
    t = Math.atan2(Math.sin(t), Math.cos(t));
    return Math.abs(t) / step > 1 / 400 ? 1 : 0;
  });
  const near = Math.round(80 / step);
  const corner80 = Uint8Array.from({ length: n }, (_, i) => { for (let k = -near; k <= near; k++) if (bendAt[wrap(i + k, n)]) return 1; return 0; });
  const dirt = (codes: string[]) => {
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const c = codes[i].slice(0, 3);
      raw[i] = c.includes('S') && !D.look?.cleanEdges ? (corner80[i] ? 1 : 0.25) : c.includes('G') ? 0.15 : 0;
    }
    const out = new Float32Array(n);
    const ahead = Math.round(60 / step);
    for (let i = 0; i < n; i++) {
      let m = 0;
      for (let j = 0; j <= ahead; j++) m = Math.max(m, raw[wrap(i - j, n)] * (1 - j / ahead));
      out[i] = m;
    }
    return smooth(out, Math.round(5 / step));
  };
  const corner = smooth(Float32Array.from(vCorner, (c) => Math.min(1, (1 - c / vTop) * 1.6)), Math.round(15 / step));
  return {
    line, skid: skidS.map((s) => (peak > 0 ? s / peak : 0)), dirtL: dirt(D.runoffL), dirtR: dirt(D.runoffR),
    corner, halfWidth: Float32Array.from(D.halfWidth),
  };
}

/** Two rows of RGBA bytes. Row 0: line (0..255 for -1..1), skid, dirt left, dirt right. Row 1: corner, half width / 8 m. */
export function wearTexels(w: Wear): Uint8Array {
  const n = w.line.length, out = new Uint8Array(n * 8);
  const b = (x: number) => Math.round(Math.max(0, Math.min(1, x)) * 255);
  for (let i = 0; i < n; i++) {
    out[i * 4] = b((w.line[i] + 1) / 2); out[i * 4 + 1] = b(w.skid[i]); out[i * 4 + 2] = b(w.dirtL[i]); out[i * 4 + 3] = b(w.dirtR[i]);
    const j = (n + i) * 4;
    out[j] = b(w.corner[i]); out[j + 1] = b(w.halfWidth[i] / 8); out[j + 3] = 255;
  }
  return out;
}
