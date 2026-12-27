// Ground for the sim built from centreline track data: height, normal and surface at any (x, z).
// Pure TS (no three.js) so it runs in Vitest at physics rate.
import { runoffCodeAt, smoothRunoff, type Runoff } from './runoff';
import type { Ground, GroundSample } from '../car';
import { smooth01, type Vec3 } from '../math';
import { SURFACES, type SurfaceName } from '../surface';
import type { Terrain, TrackData } from './data';
import type { BuildingFootprints } from './buildings';

export { SURFACES };
export type Surface = SurfaceName;

const KERB_HEIGHT = 0.04; // m, raised flat kerb top above the road (estimate)
export const KERB_RAMP = 0.25; // m over which the kerb rises from the road and drops to the run-off (estimate)
const TERRAIN_BLEND = 12; // m beyond a wall over which the run-off meets the terrain
const OPEN_BLEND = 4; // m off the road edge over which opened run-off reaches its shared plane
const OPEN_REACH = 60; // m along the lap past the opened stretch over which that plane fades out
const GRID_CELL = 10; // m, coarse nearest-sample lookup
const GRID_REACH = 90; // m from the centreline covered by the lookup

/** Where a point sits relative to the lap: segment j..j+1 at fraction t, distance s, signed offset d (+ right). */
export interface TrackPoint {
  j: number; t: number; s: number; d: number;
  nx: number; nz: number; // unit right normal of the centreline here
}

/** Kerb height fraction at u metres onto a kerb k metres wide: smooth ramp up, flat top, ramp down. */
export const kerbProfile = (u: number, k: number) => {
  const r = Math.min(KERB_RAMP, k / 3);
  return smooth01(u / r) * smooth01((k - u) / r);
};

export class TrackGround implements Ground {
  readonly n: number;
  readonly length: number;
  private grid: Int32Array;
  private gx0: number; private gz0: number; private gnx: number; private gnz: number;
  private hint = 0;
  // Unit right normal at each sample: the mean of its two segments' normals.
  private vnx: Float64Array; private vnz: Float64Array;
  /** Run-off surfaces per side with smoothed boundaries (runoff.ts). */
  readonly runoff: { L: Runoff; R: Runoff };
  /** Opened run-off per side: weight per sample and the plane it lies in. */
  private open: Record<'L' | 'R', { w: Float32Array; plane: [number, number, number] }[]> = { L: [], R: [] };
  /** Solid building footprints the car collides with; null on tracks without building data. */
  buildings: BuildingFootprints | null = null;

  constructor(readonly data: TrackData, readonly terrain: Terrain) {
    this.n = data.x.length;
    this.length = data.length;
    const t = terrain;
    this.gx0 = t.x0; this.gz0 = t.z0;
    this.gnx = Math.ceil(((t.nx - 1) * t.cell) / GRID_CELL) + 1;
    this.gnz = Math.ceil(((t.nz - 1) * t.cell) / GRID_CELL) + 1;
    this.grid = this.buildGrid();
    this.vnx = new Float64Array(this.n); this.vnz = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) {
      const a = (i - 1 + this.n) % this.n, b = (i + 1) % this.n;
      const sx = data.x[b] - data.x[a], sz = data.z[b] - data.z[a], l = Math.hypot(sx, sz);
      this.vnx[i] = -sz / l; this.vnz[i] = sx / l;
    }
    for (const o of data.open ?? []) {
      const w = new Float32Array(this.n);
      for (let i = 0; i < this.n; i++) {
        const s = i * data.step;
        w[i] = smooth01(1 - Math.max(o.s0 - s, s - o.s1, 0) / OPEN_REACH);
      }
      this.open[o.side].push({ w, plane: o.plane });
    }
    this.runoff = { L: smoothRunoff(data.runoffL, data.runoffCell), R: smoothRunoff(data.runoffR, data.runoffCell) };
  }

  // Nearest centreline sample for each coarse cell near the lap, -1 elsewhere.
  private buildGrid(): Int32Array {
    const { x, z } = this.data;
    const grid = new Int32Array(this.gnx * this.gnz).fill(-1);
    const best = new Float32Array(grid.length).fill(Infinity);
    const r = Math.ceil(GRID_REACH / GRID_CELL);
    for (let i = 0; i < this.n; i++) {
      const ci = Math.round((x[i] - this.gx0) / GRID_CELL), cj = Math.round((z[i] - this.gz0) / GRID_CELL);
      for (let b = cj - r; b <= cj + r; b++) for (let a = ci - r; a <= ci + r; a++) {
        if (a < 0 || b < 0 || a >= this.gnx || b >= this.gnz) continue;
        const d = Math.hypot(this.gx0 + a * GRID_CELL - x[i], this.gz0 + b * GRID_CELL - z[i]);
        const k = b * this.gnx + a;
        if (d <= GRID_REACH && d < best[k]) { best[k] = d; grid[k] = i; }
      }
    }
    return grid;
  }

  private dist2(i: number, px: number, pz: number): number {
    const dx = this.data.x[i] - px, dz = this.data.z[i] - pz;
    return dx * dx + dz * dz;
  }

  // Walk along the samples from i to the local minimum of distance.
  private descend(i: number, px: number, pz: number): number {
    const n = this.n;
    let d = this.dist2(i, px, pz);
    for (let iter = 0; iter < n; iter++) {
      const a = (i + 1) % n, b = (i - 1 + n) % n;
      const da = this.dist2(a, px, pz), db = this.dist2(b, px, pz);
      if (da < d && da <= db) { i = a; d = da; } else if (db < d) { i = b; d = db; } else break;
    }
    return i;
  }

  /** Project (x, z) onto the lap, or null when far from it. */
  locate(px: number, pz: number): TrackPoint | null {
    const a = Math.round((px - this.gx0) / GRID_CELL), b = Math.round((pz - this.gz0) / GRID_CELL);
    if (a < 0 || b < 0 || a >= this.gnx || b >= this.gnz) return null;
    const start = this.grid[b * this.gnx + a];
    if (start < 0) return null;
    let i = this.descend(start, px, pz);
    const h = this.descend(this.hint, px, pz);
    if (this.dist2(h, px, pz) < this.dist2(i, px, pz)) i = h;
    this.hint = i;
    return this.project(i, px, pz);
  }

  // Projection along a fan of normals blended between samples, so s and d stay smooth round bends (i: nearest sample).
  private project(i: number, px: number, pz: number): TrackPoint {
    const n = this.n, D = this.data, tol = 1e-6;
    // The fans of segments i-1 and i meet along sample i's normal: its tangent side picks the segment.
    let j = (px - D.x[i]) * this.vnz[i] - (pz - D.z[i]) * this.vnx[i] >= 0 ? i : (i - 1 + n) % n;
    let t = this.fanT(j, px, pz);
    // Past either end of this fan: try the neighbouring one before falling back.
    if (t > 1 + tol) { j = (j + 1) % n; t = this.fanT(j, px, pz); } else if (t < -tol) { j = (j - 1 + n) % n; t = this.fanT(j, px, pz); }
    if (!(t >= -tol && t <= 1 + tol)) return this.closest(i, px, pz);
    t = Math.min(1, Math.max(0, t));
    const k = (j + 1) % n;
    const sx = D.x[k] - D.x[j], sz = D.z[k] - D.z[j], rx = px - D.x[j], rz = pz - D.z[j];
    let nx = this.vnx[j] + (this.vnx[k] - this.vnx[j]) * t, nz = this.vnz[j] + (this.vnz[k] - this.vnz[j]) * t;
    const nl = Math.hypot(nx, nz); nx /= nl; nz /= nl;
    return { j, t, s: (j + t) * D.step, d: (rx - sx * t) * nx + (rz - sz * t) * nz, nx, nz };
  }

  // Fan parameter of (x, z) on segment j (unclamped), NaN when no fan normal passes through it.
  private fanT(j: number, px: number, pz: number): number {
    const D = this.data, k = (j + 1) % this.n;
    const sx = D.x[k] - D.x[j], sz = D.z[k] - D.z[j], rx = px - D.x[j], rz = pz - D.z[j];
    const n0x = this.vnx[j], n0z = this.vnz[j], dnx = this.vnx[k] - n0x, dnz = this.vnz[k] - n0z;
    // (r - s t) parallel to (n0 + dn t): A t^2 + B t + C = 0; A is tiny on gentle bends.
    const A = -(sx * dnz - sz * dnx), B = rx * dnz - rz * dnx - (sx * n0z - sz * n0x), C = rx * n0z - rz * n0x;
    const disc = B * B - 4 * A * C;
    // Root form that stays accurate as A goes to 0.
    return disc < 0 ? NaN : (-2 * C) / (B + Math.sign(B || 1) * Math.sqrt(disc));
  }

  // Closest point on the two segments meeting at sample i (fallback beyond where the normal fans cross).
  private closest(i: number, px: number, pz: number): TrackPoint {
    const n = this.n;
    let best: TrackPoint | null = null;
    let bestD2 = Infinity;
    for (const j of [(i - 1 + n) % n, i]) {
      const k = (j + 1) % n;
      const ax = this.data.x[j], az = this.data.z[j];
      const sx = this.data.x[k] - ax, sz = this.data.z[k] - az;
      const l2 = sx * sx + sz * sz;
      const t = Math.min(1, Math.max(0, ((px - ax) * sx + (pz - az) * sz) / l2));
      const qx = ax + sx * t, qz = az + sz * t;
      const d2 = (px - qx) ** 2 + (pz - qz) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        const l = Math.sqrt(l2);
        const nx = -sz / l, nz = sx / l;
        const side = (px - qx) * nx + (pz - qz) * nz >= 0 ? 1 : -1;
        best = { j, t, s: (j + t) * this.data.step, d: side * Math.sqrt(d2), nx, nz };
      }
    }
    return best!;
  }

  private lerpAt(arr: number[], j: number, t: number): number {
    return arr[j] + (arr[(j + 1) % this.n] - arr[j]) * t;
  }

  /** Half-width of the tarmac (to the white line) at p. */
  halfWidthAt(p: TrackPoint): number {
    return this.lerpAt(this.data.halfWidth, p.j, p.t);
  }

  /** Wall offset from the centreline on the side of d (always positive). */
  wallAt(p: TrackPoint): number {
    return this.lerpAt(p.d < 0 ? this.data.wallL : this.data.wallR, p.j, p.t);
  }

  terrainHeight(px: number, pz: number): number {
    const T = this.terrain;
    const fx = Math.min(Math.max((px - T.x0) / T.cell, 0), T.nx - 1.0001);
    const fz = Math.min(Math.max((pz - T.z0) / T.cell, 0), T.nz - 1.0001);
    const c = Math.floor(fx), r = Math.floor(fz), u = fx - c, v = fz - r;
    const H = T.heights, i = r * T.nx + c;
    return (H[i] * (1 - u) + H[i + 1] * u) * (1 - v) + (H[i + T.nx] * (1 - u) + H[i + T.nx + 1] * u) * v;
  }

  /** Height of the track cross-section at (j, t) and offset d, without the terrain blend. */
  sectionHeight(j: number, t: number, d: number): number {
    const D = this.data;
    const left = d < 0;
    const ad = Math.abs(d);
    const hc = this.lerpAt(D.h, j, t);
    const bank = this.lerpAt(D.bank, j, t);
    const w = this.lerpAt(D.halfWidth, j, t);
    const k = this.lerpAt(left ? D.kerbL : D.kerbR, j, t);
    const edge = w + k;
    if (ad <= edge) {
      let h = hc + bank * d;
      // Flat raised top with short ramps at both edges; narrow kerb ends scale down so they stay smooth.
      if (ad > w && k > 0.05) h += KERB_HEIGHT * Math.min(1, k) * kerbProfile(ad - w, k);
      return h;
    }
    const hEdge = hc + bank * (left ? -edge : edge);
    const wall = this.lerpAt(left ? D.wallL : D.wallR, j, t);
    const hWall = this.lerpAt(left ? D.hWallL : D.hWallR, j, t);
    let h = hEdge + (hWall - hEdge) * smooth01((ad - edge) / (wall - edge));
    for (const { w, plane } of left ? this.open.L : this.open.R) {
      const f = (w[j] + (w[(j + 1) % this.n] - w[j]) * t) * smooth01((ad - edge) / OPEN_BLEND);
      if (f <= 0) continue;
      const k = (j + 1) % this.n;
      const nx = this.vnx[j] + (this.vnx[k] - this.vnx[j]) * t, nz = this.vnz[j] + (this.vnz[k] - this.vnz[j]) * t, l = Math.hypot(nx, nz);
      const x = this.lerpAt(D.x, j, t) + (nx / l) * d, z = this.lerpAt(D.z, j, t) + (nz / l) * d;
      h += (plane[0] + plane[1] * x + plane[2] * z - h) * f;
    }
    return h;
  }

  height(px: number, pz: number): number {
    return this.heightOf(this.locate(px, pz), px, pz);
  }

  // Height at (x, z) already projected onto the lap as p (null when far from it).
  private heightOf(p: TrackPoint | null, px: number, pz: number): number {
    if (!p) return this.terrainHeight(px, pz);
    const wall = this.wallAt(p);
    const ad = Math.abs(p.d);
    if (ad <= wall) return this.sectionHeight(p.j, p.t, p.d);
    if (ad >= wall + TERRAIN_BLEND) return this.terrainHeight(px, pz);
    const hw = this.sectionHeight(p.j, p.t, Math.sign(p.d) * wall);
    return hw + (this.terrainHeight(px, pz) - hw) * smooth01((ad - wall) / TERRAIN_BLEND);
  }

  surfaceAt(px: number, pz: number): Surface {
    const p = this.locate(px, pz);
    return p ? this.surfaceOf(p) : 'grass';
  }

  surfaceOf(p: TrackPoint): Surface {
    const D = this.data;
    const left = p.d < 0;
    const ad = Math.abs(p.d);
    const w = this.halfWidthAt(p);
    if (ad <= w) return 'tarmac';
    const edge = w + this.lerpAt(left ? D.kerbL : D.kerbR, p.j, p.t);
    if (ad <= edge) return 'kerb';
    const c = runoffCodeAt(left ? this.runoff.L : this.runoff.R, p.j, (p.j + 1) % this.n, p.t, ad - edge);
    return c === 83 ? 'gravel' : c === 84 || c === 81 ? 'runoffTarmac' : c === 80 ? 'paint' : 'grass'; // 'S', 'T' or 'Q' (painted run-off), 'P'
  }

  // Height at (x, z) projected from nearest sample i (-1: off the lap).
  private heightNear(i: number, px: number, pz: number): number {
    return this.heightOf(i < 0 ? null : this.project(i, px, pz), px, pz);
  }

  sample(px: number, pz: number): GroundSample {
    const e = 0.05;
    const p = this.locate(px, pz);
    // The finite differences reuse p's nearest sample instead of searching the lap again.
    const i = p ? (p.t < 0.5 ? p.j : (p.j + 1) % this.n) : -1;
    const hx = (this.heightNear(i, px + e, pz) - this.heightNear(i, px - e, pz)) / (2 * e);
    const hz = (this.heightNear(i, px, pz + e) - this.heightNear(i, px, pz - e)) / (2 * e);
    const l = Math.hypot(hx, 1, hz);
    const normal: Vec3 = { x: -hx / l, y: 1 / l, z: -hz / l };
    let height = this.heightOf(p, px, pz);
    const surface = SURFACES[p ? this.surfaceOf(p) : 'grass'];
    if (surface.bump > 0) {
      // Short random-looking bumps off the racing surface: two crossed sines per axis.
      const k = (2 * Math.PI) / surface.bumpLength, a = surface.bump / 2;
      const sx = Math.sin(k * px), sz = Math.sin(k * 1.37 * pz + 1.1);
      height += a * (sx + sz);
      normal.x -= a * k * Math.cos(k * px) * normal.y;
      normal.z -= a * k * 1.37 * Math.cos(k * 1.37 * pz + 1.1) * normal.y;
      const l = Math.hypot(normal.x, normal.y, normal.z);
      normal.x /= l; normal.y /= l; normal.z /= l;
    }
    return { height, normal, surface };
  }

  /** Position and heading (rad about y, sim convention) on the centreline at lap distance s. */
  poseAt(s: number): { x: number; y: number; z: number; heading: number } {
    const D = this.data;
    const f = ((((s % this.length) + this.length) % this.length) / D.step);
    const j = Math.floor(f) % this.n, t = f - Math.floor(f), k = (j + 1) % this.n;
    const tx = D.x[k] - D.x[j], tz = D.z[k] - D.z[j];
    return {
      x: D.x[j] + tx * t, z: D.z[j] + tz * t, y: this.lerpAt(D.h, j, t),
      heading: Math.atan2(-tz, tx),
    };
  }
}
