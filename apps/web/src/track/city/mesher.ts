// Growable vertex arrays for the city: quads and triangles with normals, colours and texture coordinates.
import * as THREE from 'three';
import type { RGB, V3 } from '../dressing/geo';

export class Mesher {
  private pos: number[] = []; private nor: number[] = []; private uv: number[] = []; private col: number[] = []; private idx: number[] = [];
  get empty() { return this.idx.length === 0; }

  /** Quad a, b, c, d in order round its edge; the face is turned to point along n. */
  quad(p: [V3, V3, V3, V3], n: V3, uv: [number, number][], c: RGB): void {
    const k = this.pos.length / 3;
    for (let i = 0; i < 4; i++) { this.pos.push(...p[i]); this.nor.push(...n); this.uv.push(...uv[i]); this.col.push(...c); }
    if (facing(p[0], p[1], p[2], n)) this.idx.push(k, k + 1, k + 2, k, k + 2, k + 3); else this.idx.push(k, k + 2, k + 1, k, k + 3, k + 2);
  }

  tri(p: [V3, V3, V3], n: V3, uv: [number, number][], c: RGB): void {
    const k = this.pos.length / 3;
    for (let i = 0; i < 3; i++) { this.pos.push(...p[i]); this.nor.push(...n); this.uv.push(...uv[i]); this.col.push(...c); }
    if (facing(p[0], p[1], p[2], n)) this.idx.push(k, k + 1, k + 2); else this.idx.push(k, k + 2, k + 1);
  }

  /** Box between two heights over a horizontal rectangle: centre, unit axis u, half sizes. */
  box(x: number, z: number, ux: number, uz: number, hu: number, hv: number, y0: number, y1: number, c: RGB, bottom = false): void {
    const P = (a: number, b: number, y: number): V3 => [x + ux * a - uz * b, y, z + uz * a + ux * b];
    const U: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];
    this.quad([P(-hu, -hv, y0), P(hu, -hv, y0), P(hu, -hv, y1), P(-hu, -hv, y1)], [uz, 0, -ux], U, c);
    this.quad([P(-hu, hv, y0), P(hu, hv, y0), P(hu, hv, y1), P(-hu, hv, y1)], [-uz, 0, ux], U, c);
    this.quad([P(hu, -hv, y0), P(hu, hv, y0), P(hu, hv, y1), P(hu, -hv, y1)], [ux, 0, uz], U, c);
    this.quad([P(-hu, -hv, y0), P(-hu, hv, y0), P(-hu, hv, y1), P(-hu, -hv, y1)], [-ux, 0, -uz], U, c);
    this.quad([P(-hu, -hv, y1), P(hu, -hv, y1), P(hu, hv, y1), P(-hu, hv, y1)], [0, 1, 0], U, c);
    if (bottom) this.quad([P(-hu, -hv, y0), P(hu, -hv, y0), P(hu, hv, y0), P(-hu, hv, y0)], [0, -1, 0], U, c);
  }

  build(smooth = false): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    if (smooth) g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

function facing(a: V3, b: V3, c: V3, n: V3): boolean {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  return (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2] >= 0;
}

/** Stable 0..1 number for a pair of values. */
export function rand(a: number, b: number): number {
  let h = (Math.imul(Math.round(a * 10), 374761393) + Math.imul(Math.round(b * 10), 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}
