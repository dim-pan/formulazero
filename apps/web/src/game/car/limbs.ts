// Suit limbs as one continuous swept tube (no separate cones and joint balls): an anatomical elliptical
// cross-section along a smooth path, UVs round (0..1) and along (in tiles), and compression folds on the inside of a bend.
// The vertex buffer is reused, so arms can be re-posed every frame without allocating.
import * as THREE from 'three';

export interface LimbProfile {
  /** Half-widths (m) at t in 0..1 along the limb: side-to-side and front-to-back. */
  radius(t: number): [number, number];
  /** Where the joint sits (t) and how strongly the fabric bunches there. */
  joint?: { t: number; width: number; depth: number; count: number };
}

const UP = new THREE.Vector3(0, 1, 0);

export class SuitLimb {
  readonly geometry = new THREE.BufferGeometry();
  private pos: Float32Array;
  private uv: Float32Array;
  private uv1: Float32Array; // design UVs: round 0..1, along 0..1 from root to tip
  private curve = new THREE.CatmullRomCurve3([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)], false, 'centripetal');
  private P = new THREE.Vector3(); private T = new THREE.Vector3(); private S = new THREE.Vector3(); private N = new THREE.Vector3();
  private bend = new THREE.Vector3();

  /** segs along, radial around; tile = metres per texture repeat. */
  constructor(private profile: LimbProfile, private segs = 72, private radial = 40, private tile = 0.06) {
    const n = (segs + 1) * (radial + 1) + 2; // rings + one centre vertex per end cap
    this.pos = new Float32Array(n * 3);
    this.uv = new Float32Array(n * 2);
    this.uv1 = new Float32Array(n * 2);
    const idx: number[] = [];
    const W = radial + 1;
    for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
      const a = i * W + j, b = a + 1, c = a + W, d = c + 1;
      idx.push(a, b, c, b, d, c); // counter-clockwise from outside, so faces point outward
    }
    // End caps, so a limb end never shows an open hole.
    const c0 = (segs + 1) * W, c1 = c0 + 1, last = segs * W;
    for (let j = 0; j < radial; j++) {
      idx.push(c0, j + 1, j);
      idx.push(c1, last + j, last + j + 1);
    }
    this.geometry.setIndex(idx);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2));
    this.geometry.setAttribute('uv1', new THREE.BufferAttribute(this.uv1, 2));
  }

  /**
   * Re-pose along the given points (shoulder, elbow, wrist or hip, knee, ankle). `out` picks which way the
   * u = 0 seam (the sleeve's outer stripe) faces.
   */
  update(points: THREE.Vector3[], out: THREE.Vector3) {
    const c = this.curve;
    c.points = points;
    c.updateArcLengths();
    const len = c.getLength();
    // Bend direction at the joint: toward the inside of the elbow or knee, where the fabric bunches.
    const j = this.profile.joint;
    if (j && points.length >= 3) {
      const L = points.length, a = points[L - 3], m = points[L - 2], b = points[L - 1]; // the joint is the second-last point
      this.bend.copy(a).add(b).multiplyScalar(0.5).sub(m);
      if (this.bend.lengthSq() > 1e-8) this.bend.normalize();
    }
    const { P, T, S, N } = this;
    const W = this.radial + 1;
    for (let i = 0; i <= this.segs; i++) {
      const t = i / this.segs;
      c.getPointAt(t, P);
      c.getTangentAt(t, T);
      // Frame: N toward `out` (projected off the tangent), S completes it.
      N.copy(out).addScaledVector(T, -out.dot(T));
      if (N.lengthSq() < 1e-8) N.copy(UP).addScaledVector(T, -UP.dot(T));
      N.normalize();
      S.crossVectors(T, N);
      const [rx, ry] = this.profile.radius(t);
      const fold = j ? Math.exp(-(((t - j.t) / j.width) ** 2)) : 0;
      for (let k = 0; k <= this.radial; k++) {
        const ang = (k / this.radial) * Math.PI * 2;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        // Folds: rings that bunch on the inside of the bend; a soft drape everywhere else.
        let r = 1 + 0.012 * Math.sin(ang * 3 + t * 9) * Math.sin(t * Math.PI);
        if (fold > 0.01 && j) {
          const dx = N.x * ca + S.x * sa, dy = N.y * ca + S.y * sa, dz = N.z * ca + S.z * sa;
          const inside = Math.max(0, dx * this.bend.x + dy * this.bend.y + dz * this.bend.z);
          r += j.depth * fold * (0.35 + inside) * Math.sin((t - j.t) * Math.PI * 2 * j.count / (j.width * 2));
        }
        const o = (i * W + k) * 3;
        const u = ca * rx * r, v = sa * ry * r;
        this.pos[o] = P.x + N.x * u + S.x * v;
        this.pos[o + 1] = P.y + N.y * u + S.y * v;
        this.pos[o + 2] = P.z + N.z * u + S.z * v;
        const q = (i * W + k) * 2;
        this.uv[q] = k / this.radial; // around, 0..1 (u = 0 is the outer seam); fabric maps repeat ~5x round
        this.uv[q + 1] = (t * len) / this.tile; // along, in tiles
        this.uv1[q] = k / this.radial;
        this.uv1[q + 1] = t;
      }
    }
    // Cap centres at the first and last ring centres.
    const cap = (ring: number, slot: number) => {
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < this.radial; k++) { const o = (ring * W + k) * 3; x += this.pos[o]; y += this.pos[o + 1]; z += this.pos[o + 2]; }
      const o = ((this.segs + 1) * W + slot) * 3;
      this.pos[o] = x / this.radial; this.pos[o + 1] = y / this.radial; this.pos[o + 2] = z / this.radial;
    };
    cap(0, 0);
    cap(this.segs, 1);
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.uv.needsUpdate = true;
    this.geometry.attributes.uv1.needsUpdate = true;
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingSphere();
  }
}

/** Piecewise-linear radius profile from [t, rx, ry] keys, smoothed. */
export function radii(keys: [number, number, number][]): (t: number) => [number, number] {
  return (t) => {
    let i = 0;
    while (i < keys.length - 2 && t > keys[i + 1][0]) i++;
    const [t0, x0, y0] = keys[i], [t1, x1, y1] = keys[i + 1];
    const f = Math.max(0, Math.min(1, (t - t0) / (t1 - t0)));
    const s = f * f * (3 - 2 * f);
    return [x0 + (x1 - x0) * s, y0 + (y1 - y0) * s];
  };
}
