// The ghost's next braking point on the road: a red line across the track with a post at each edge.
import * as THREE from 'three';
import type { TrackGround } from '@fz/sim/track/ground';
import { nextBraking, type Braking } from './ghostInputs';

const AHEAD = 220, PAST = 4; // m of road over which a point is shown
const LINE = 0.8; // m along the track
const POST = { w: 0.35, h: 1.5, out: 0.9 }; // m, `out`: past the white line
const LIFT = 0.04; // m above the road
const ACROSS = 16; // strips, so the line follows the camber

export class GhostMarks {
  private mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private at: Braking | null = null;

  constructor(scene: THREE.Scene, private ground: TrackGround) {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({
      color: 0x8a0a14, emissive: 0xff2a3c, emissiveIntensity: 0.45, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    }));
    this.mesh.name = 'ghost-braking';
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** Marks the next of `brakings` ahead of lap distance `s`; null hides it. */
  update(brakings: readonly Braking[] | null, s: number | null) {
    const b = brakings && s !== null ? nextBraking(brakings, s, this.ground.length, AHEAD, PAST) : null;
    this.mesh.visible = !!b;
    if (b && b !== this.at) { this.mesh.geometry.dispose(); this.mesh.geometry = this.build(b.s0); this.at = b; }
  }

  private build(s0: number): THREE.BufferGeometry {
    const g = this.ground, D = g.data;
    const pos: number[] = [], index: number[] = [];
    const quad = (p: number[][]) => { const k = pos.length / 3; pos.push(...p.flat()); index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); };
    // World point `d` m right of the centreline at lap distance `s`, `up` m over the road.
    const point = (s: number, d: number, up: number) => {
      const c = g.poseAt(s), f = (((s % g.length) + g.length) % g.length) / D.step, j = Math.floor(f) % g.n;
      return [c.x + Math.sin(c.heading) * d, g.sectionHeight(j, f - Math.floor(f), d) + up, c.z + Math.cos(c.heading) * d];
    };
    const half = D.halfWidth[Math.floor((((s0 % g.length) + g.length) % g.length) / D.step) % g.n];
    for (let k = 0; k < ACROSS; k++) {
      const a = -half + (2 * half * k) / ACROSS, b = a + (2 * half) / ACROSS;
      quad([point(s0, a, LIFT), point(s0, b, LIFT), point(s0 + LINE, a, LIFT), point(s0 + LINE, b, LIFT)]);
    }
    for (const side of [-1, 1]) {
      const a = side * (half + POST.out), b = a + side * POST.w;
      quad([point(s0, a, 0), point(s0, b, 0), point(s0, a, POST.h), point(s0, b, POST.h)]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(index);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }
}
