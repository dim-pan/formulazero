// The barrier lines either side of the lap: polylines through the wall offset at each sample.
// Both the drawn barriers and collideWalls use these, so what you see is what you hit. Pure TS.
import type { TrackGround } from './ground';

const REACH = 6, OPEN_REACH = 60, OPEN_PAD = 30; // samples (about 2 m each)

export type Side = -1 | 1; // -1 left, +1 right (driving direction)

/** Unit right normal at sample i from its neighbours (same as the track ribbon). */
export function rightNormal(ground: TrackGround, i: number): [number, number] {
  const D = ground.data, n = ground.n;
  const a = (i - 1 + n) % n, b = (i + 1) % n;
  const tx = D.x[b] - D.x[a], tz = D.z[b] - D.z[a], l = Math.hypot(tx, tz);
  return [-tz / l, tx / l];
}

export class BarrierLines {
  /** Interleaved x, z per sample. */
  readonly L: Float64Array;
  readonly R: Float64Array;
  /** Unit right normal per sample, interleaved x, z: the centreline's, or the barrier's own round opened run-off. */
  private NL: Float64Array;
  private NR: Float64Array;
  /** Samples either side of the nearest one to search for the closest barrier segment. */
  private reachL: Uint8Array;
  private reachR: Uint8Array;

  constructor(readonly ground: TrackGround) {
    const D = ground.data, n = ground.n;
    this.L = new Float64Array(n * 2);
    this.R = new Float64Array(n * 2);
    this.NL = new Float64Array(n * 2);
    for (let i = 0; i < n; i++) {
      const [nx, nz] = rightNormal(ground, i);
      this.NL[i * 2] = nx; this.NL[i * 2 + 1] = nz;
      this.L[i * 2] = D.x[i] - nx * D.wallL[i]; this.L[i * 2 + 1] = D.z[i] - nz * D.wallL[i];
      this.R[i * 2] = D.x[i] + nx * D.wallR[i]; this.R[i * 2 + 1] = D.z[i] + nz * D.wallR[i];
    }
    this.unfold(this.L);
    this.unfold(this.R);
    for (const b of D.barriers ?? []) b.pts.forEach((v, k) => { (b.side === 'L' ? this.L : this.R)[(b.i0 * 2 + k) % (n * 2)] = v; });
    this.NR = this.NL.slice();
    this.reachL = this.openSide('L', this.L, this.NL);
    this.reachR = this.openSide('R', this.R, this.NR);
  }

  // Behind an opened corner the barrier is far from the road and turns its own way: use its own normals, and search wider.
  private openSide(side: 'L' | 'R', P: Float64Array, N: Float64Array): Uint8Array {
    const n = this.ground.n, reach = new Uint8Array(n).fill(REACH), step = this.ground.data.step;
    for (const o of this.ground.data.open ?? []) {
      if (o.side !== side) continue;
      for (let i = Math.floor(o.s0 / step) - OPEN_PAD; i <= Math.ceil(o.s1 / step) + OPEN_PAD; i++) {
        const k = ((i % n) + n) % n;
        reach[k] = OPEN_REACH;
        // Mean of the two segments meeting here, over their neighbours when a segment has no length.
        let x = 0, z = 0;
        for (let w = 1; w <= 4 && !(x || z); w++) {
          const a = (k - w + n) % n, b = (k + w) % n;
          for (const [u, v] of [[a, k], [k, b]]) {
            const sx = P[v * 2] - P[u * 2], sz = P[v * 2 + 1] - P[u * 2 + 1], l = Math.hypot(sx, sz);
            if (l > 1e-3) { x -= sz / l; z += sx / l; }
          }
        }
        const l = Math.hypot(x, z);
        if (l > 1e-6) { N[k * 2] = x / l; N[k * 2 + 1] = z / l; }
      }
    }
    return reach;
  }

  // Inside tight chicanes the offset line can fold back on itself; straighten those spots.
  private unfold(P: Float64Array): void {
    const n = this.ground.n;
    for (let pass = 0; pass < 40; pass++) {
      let fixed = false;
      const w = 3 + (pass >> 1); // widen the straightened span until nothing folds
      for (let i = 0; i < n; i++) {
        const b = (i + 1) % n;
        const [nx, nz] = rightNormal(this.ground, i);
        const sx = P[b * 2] - P[i * 2], sz = P[b * 2 + 1] - P[i * 2 + 1];
        // Forward component along the centreline tangent (nz, -nx).
        if (sx * nz - sz * nx > 0.5 * Math.hypot(sx, sz)) continue;
        const a0 = (i - w + n) % n, a1 = (i + w + 1) % n;
        for (let k = 1; k < 2 * w + 1; k++) {
          const m = (a0 + k) % n, t = k / (2 * w + 1);
          P[m * 2] = P[a0 * 2] + (P[a1 * 2] - P[a0 * 2]) * t;
          P[m * 2 + 1] = P[a0 * 2 + 1] + (P[a1 * 2 + 1] - P[a0 * 2 + 1]) * t;
        }
        fixed = true;
      }
      if (!fixed) break;
    }
  }

  point(side: Side, i: number): [number, number] {
    const P = side < 0 ? this.L : this.R;
    const k = ((i % this.ground.n) + this.ground.n) % this.ground.n;
    return [P[k * 2], P[k * 2 + 1]];
  }

  /** Unit right normal of the barrier at sample i (the centreline's, except round opened run-off). */
  normal(side: Side, i: number): [number, number] {
    const N = side < 0 ? this.NL : this.NR, k = ((i % this.ground.n) + this.ground.n) % this.ground.n;
    return [N[k * 2], N[k * 2 + 1]];
  }

  /**
   * How far (px, pz) is past the barrier on `side`, searching segments around sample j.
   * Returns penetration (m, > 0 means through the barrier) and the unit outward normal there.
   */
  penetration(side: Side, j: number, px: number, pz: number, out: { pen: number; ox: number; oz: number }): void {
    const n = this.ground.n;
    const P = side < 0 ? this.L : this.R, N = side < 0 ? this.NL : this.NR;
    const reach = (side < 0 ? this.reachL : this.reachR)[j];
    let best = Infinity;
    out.pen = -Infinity;
    for (let k = j - reach; k <= j + reach; k++) {
      const a = ((k % n) + n) % n, b = (a + 1) % n;
      const ax = P[a * 2], az = P[a * 2 + 1];
      const sx = P[b * 2] - ax, sz = P[b * 2 + 1] - az;
      const l2 = sx * sx + sz * sz;
      if (l2 < 1e-9) continue;
      const t = Math.min(1, Math.max(0, ((px - ax) * sx + (pz - az) * sz) / l2));
      const qx = ax + sx * t, qz = az + sz * t;
      const d2 = (px - qx) ** 2 + (pz - qz) ** 2;
      if (d2 >= best) continue;
      best = d2;
      // Outward = away from the track, from the normals at its ends (robust where the line is tight).
      const nb = (a + 1) % n;
      let ox = (N[a * 2] * (1 - t) + N[nb * 2] * t) * side;
      let oz = (N[a * 2 + 1] * (1 - t) + N[nb * 2 + 1] * t) * side;
      const ol = Math.hypot(ox, oz);
      ox /= ol; oz /= ol;
      out.pen = (px - qx) * ox + (pz - qz) * oz;
      out.ox = ox; out.oz = oz;
    }
  }
}

const cache = new WeakMap<TrackGround, BarrierLines>();
export function barrierLines(ground: TrackGround): BarrierLines {
  let b = cache.get(ground);
  if (!b) cache.set(ground, (b = new BarrierLines(ground)));
  return b;
}
