// Small geometry accumulator: boxes, beams and extruded profiles merged into one BufferGeometry.
import * as THREE from 'three';

export type V3 = [number, number, number];
export type RGB = [number, number, number];

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

export class Geo {
  pos: number[] = []; nor: number[] = []; col: number[] = []; uv: number[] = []; idx: number[] = [];

  get count() { return this.pos.length / 3; }

  vert(p: V3, n: V3, c: RGB, u = 0, v = 0): number {
    this.pos.push(p[0], p[1], p[2]); this.nor.push(n[0], n[1], n[2]); this.col.push(c[0], c[1], c[2]); this.uv.push(u, v);
    return this.count - 1;
  }

  /** Quad a-b-c-d; winding is fixed so the face points along n. */
  quad(a: number, b: number, c: number, d: number, n: V3): void {
    const P = (i: number): V3 => [this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]];
    const f = cross(sub(P(b), P(a)), sub(P(c), P(a)));
    if (dot(f, n) >= 0) this.idx.push(a, b, c, a, c, d); else this.idx.push(a, c, b, a, d, c);
  }

  /** Flat quad from four corners, one colour. */
  face(p: V3[], n: V3, c: RGB, uv: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]]): void {
    const i = p.map((q, k) => this.vert(q, n, c, uv[k][0], uv[k][1]));
    this.quad(i[0], i[1], i[2], i[3], n);
  }

  /** Box at centre c with unit axes a (any orthonormal frame) and half sizes h. */
  box(c: V3, a: [V3, V3, V3], h: V3, col: RGB): void {
    for (let k = 0; k < 3; k++) {
      const u = a[(k + 1) % 3], v = a[(k + 2) % 3];
      const hu = h[(k + 1) % 3], hv = h[(k + 2) % 3];
      for (const s of [-1, 1]) {
        const n: V3 = [a[k][0] * s, a[k][1] * s, a[k][2] * s];
        const o: V3 = [c[0] + n[0] * h[k], c[1] + n[1] * h[k], c[2] + n[2] * h[k]];
        const corner = (su: number, sv: number): V3 => [
          o[0] + u[0] * hu * su + v[0] * hv * sv, o[1] + u[1] * hu * su + v[1] * hv * sv, o[2] + u[2] * hu * su + v[2] * hv * sv,
        ];
        this.face([corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)], n, col);
      }
    }
  }

  /** Square-section beam from p0 to p1 (truss members, poles). */
  beam(p0: V3, p1: V3, w: number, col: RGB, d = w): void {
    const ax = norm(sub(p1, p0));
    const ref: V3 = Math.abs(ax[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const b = norm(cross(ax, ref)), c = cross(b, ax);
    const mid: V3 = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2];
    this.box(mid, [ax, c, b], [Math.hypot(...sub(p1, p0)) / 2, d / 2, w / 2], col);
  }

  build(withUv = false): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (withUv) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

/** A frame along a barrier: origin on the ground, unit outward o, forward t (both horizontal). */
export interface Frame { x: number; y: number; z: number; ox: number; oz: number; tx: number; tz: number }

/** World point at outward offset o and height y from a frame. */
export const at = (f: Frame, o: number, y: number, t = 0): V3 => [f.x + f.ox * o + f.tx * t, f.y + y, f.z + f.oz * o + f.tz * t];
/** Frame axes: forward, up, outward. Right-handed: forward x up = right, so flip on the left. */
export const axes = (f: Frame): [V3, V3, V3] => [[f.tx, 0, f.tz], [0, 1, 0], [f.ox, 0, f.oz]];

/**
 * Extrude a profile [(o, y)] along consecutive frames. Edges get flat normals (-dy, do) in the
 * (outward, up) plane, so list the points from the track-face bottom, over the top, down the back.
 */
export function extrude(g: Geo, frames: Frame[], profile: [number, number][], col: RGB | ((edge: number) => RGB), uvScale = 0): void {
  if (frames.length < 2) return;
  let along = 0;
  const arc = frames.map((f, k) => (k === 0 ? 0 : (along += Math.hypot(f.x - frames[k - 1].x, f.z - frames[k - 1].z))));
  for (let e = 0; e < profile.length - 1; e++) {
    const [o0, y0] = profile[e], [o1, y1] = profile[e + 1];
    const l = Math.hypot(o1 - o0, y1 - y0) || 1;
    const nO = -(y1 - y0) / l, nY = (o1 - o0) / l;
    const c = typeof col === 'function' ? col(e) : col;
    const base = g.count;
    for (let k = 0; k < frames.length; k++) {
      const f = frames[k];
      const n: V3 = [f.ox * nO, nY, f.oz * nO];
      g.vert(at(f, o0, y0), n, c, arc[k] * uvScale, 0);
      g.vert(at(f, o1, y1), n, c, arc[k] * uvScale, 1);
    }
    for (let k = 0; k < frames.length - 1; k++) {
      const a = base + k * 2;
      const f = frames[k];
      g.quad(a, a + 2, a + 3, a + 1, [f.ox * nO, nY, f.oz * nO]);
    }
  }
}
