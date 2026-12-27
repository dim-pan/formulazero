// Merged static geometry: boxes and quads with vertex colours and atlas UVs, one draw call per material.
import * as THREE from 'three';

/** Atlas cells (see facadeAtlas): plain, window, garage door, glass curtain wall. */
export type Cell = 0 | 1 | 2 | 3;
const CELL_UV: Record<Cell, [number, number]> = { 0: [0, 0.5], 1: [0.5, 0.5], 2: [0, 0], 3: [0.5, 0] };

const v = new THREE.Vector3();
const n = new THREE.Vector3();

export class Builder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  idx: number[] = [];
  lift: number[] = [];
  /** Ground height under what is being built; vertices record their height above it (NaN: far above). */
  base = NaN;
  private pushLift(y: number) { this.lift.push(Number.isNaN(this.base) ? 50 : y - this.base); }

  /** Quad from four world-space corners (counter-clockwise seen from the front), UVs over one cell. */
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, color: THREE.Color, cell: Cell = 0) {
    const base = this.pos.length / 3;
    n.subVectors(b, a).cross(v.subVectors(d, a)).normalize();
    const [u0, v0] = CELL_UV[cell];
    const plain = cell === 0;
    const uvs = plain ? [0.25, 0.75, 0.25, 0.75, 0.25, 0.75, 0.25, 0.75] : [u0, v0, u0 + 0.5, v0, u0 + 0.5, v0 + 0.5, u0, v0 + 0.5];
    for (const p of [a, b, c, d]) {
      this.pos.push(p.x, p.y, p.z);
      this.pushLift(p.y);
      this.nor.push(n.x, n.y, n.z);
      this.col.push(color.r, color.g, color.b);
    }
    this.uv.push(...uvs);
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Flat polygon (world-space vertices) triangulated in x/z, facing up. */
  cap(pts: THREE.Vector3[], color: THREE.Color) {
    const tris = THREE.ShapeUtils.triangulateShape(pts.map((p) => new THREE.Vector2(p.x, -p.z)), []);
    const base = this.pos.length / 3;
    for (const p of pts) {
      this.pos.push(p.x, p.y, p.z);
      this.pushLift(p.y);
      this.nor.push(0, 1, 0);
      this.col.push(color.r, color.g, color.b);
      this.uv.push(0.25, 0.75);
    }
    for (const [a, b, c] of tris) {
      // Wind counter-clockwise seen from above (+y).
      const A = pts[a], B = pts[b], C = pts[c];
      const up = (B.z - A.z) * (C.x - A.x) - (B.x - A.x) * (C.z - A.z);
      if (up >= 0) this.idx.push(base + a, base + b, base + c); else this.idx.push(base + a, base + c, base + b);
    }
  }

  /** Axis-aligned box in the local frame of m (centre and size), all six faces. */
  box(m: THREE.Matrix4, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: THREE.Color, skipBottom = true) {
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const P = (x: number, y: number, z: number) => new THREE.Vector3(cx + x, cy + y, cz + z).applyMatrix4(m);
    const c = [P(-hx, -hy, -hz), P(hx, -hy, -hz), P(hx, hy, -hz), P(-hx, hy, -hz), P(-hx, -hy, hz), P(hx, -hy, hz), P(hx, hy, hz), P(-hx, hy, hz)];
    this.quad(c[4], c[5], c[6], c[7], color); // +z
    this.quad(c[1], c[0], c[3], c[2], color); // -z
    this.quad(c[5], c[1], c[2], c[6], color); // +x
    this.quad(c[0], c[4], c[7], c[3], color); // -x
    this.quad(c[7], c[6], c[2], c[3], color); // top
    if (!skipBottom) this.quad(c[0], c[1], c[5], c[4], color);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aLift', new THREE.Float32BufferAttribute(this.lift, 1));
    g.setIndex(this.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}
