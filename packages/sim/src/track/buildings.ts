// Building footprints as solid obstacles: the same OSM polygons the dressing draws (buildings.json). Pure TS.

export interface Footprint { poly: [number, number][] }

const CELL = 20; // m, spatial hash cell

export class BuildingFootprints {
  /** Interleaved x, z per polygon, wound counter-clockwise in (x, z) so the right-hand edge normal points out. */
  private polys: Float64Array[] = [];
  private grid = new Map<number, number[]>();

  constructor(footprints: readonly Footprint[]) {
    for (const f of footprints) {
      const P = f.poly;
      if (P.length < 3) continue;
      let area = 0;
      for (let i = 0; i < P.length; i++) {
        const [ax, az] = P[i], [bx, bz] = P[(i + 1) % P.length];
        area += ax * bz - bx * az;
      }
      if (Math.abs(area) < 1e-6) continue;
      const pts = area > 0 ? P : [...P].reverse();
      const flat = new Float64Array(pts.length * 2);
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      pts.forEach(([x, z], i) => {
        flat[i * 2] = x; flat[i * 2 + 1] = z;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
      });
      const id = this.polys.push(flat) - 1;
      for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
        for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
          const key = cx * 100003 + cz;
          const list = this.grid.get(key);
          if (list) list.push(id); else this.grid.set(key, [id]);
        }
      }
    }
  }

  get count(): number { return this.polys.length; }

  /**
   * If (px, pz) is inside a footprint: depth to its nearest wall (m, > 0) and that wall's unit outward normal.
   * Otherwise pen is 0.
   */
  penetration(px: number, pz: number, out: { pen: number; ox: number; oz: number }): void {
    out.pen = 0;
    const ids = this.grid.get(Math.floor(px / CELL) * 100003 + Math.floor(pz / CELL));
    if (!ids) return;
    for (const id of ids) {
      const P = this.polys[id], n = P.length / 2;
      let inside = false;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const xi = P[i * 2], zi = P[i * 2 + 1], xj = P[j * 2], zj = P[j * 2 + 1];
        if ((zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) inside = !inside;
      }
      if (!inside) continue;
      let best = Infinity;
      for (let i = 0; i < n; i++) {
        const ax = P[i * 2], az = P[i * 2 + 1];
        const b = (i + 1) % n;
        const sx = P[b * 2] - ax, sz = P[b * 2 + 1] - az;
        const l2 = sx * sx + sz * sz;
        if (l2 < 1e-8) continue;
        const t = Math.min(1, Math.max(0, ((px - ax) * sx + (pz - az) * sz) / l2));
        const d = Math.hypot(px - ax - sx * t, pz - az - sz * t);
        if (d < best) {
          best = d;
          const l = Math.sqrt(l2);
          out.ox = sz / l; out.oz = -sx / l; // CCW in (x, z): outward is the right-hand normal
        }
      }
      if (best < Infinity) out.pen = best;
      return;
    }
  }
}
