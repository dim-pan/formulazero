import * as THREE from 'three';
import type { CarState, WheelState } from '@fz/sim/car';
import type { CarParams } from '@fz/sim/params';
import type { SurfaceName } from '@fz/sim/surface';

// Material thrown up by the tyres off the track: stones and dust on gravel, clippings and earth on grass.
// Two lit instanced meshes (chunks and dust puffs), so they take the scene's physical lighting.

interface Spray {
  chunkRate: (speed: number, slide: number) => number; // per second per wheel
  dustRate: (speed: number, slide: number) => number;
  chunk: [number, number, number][]; // colours (linear RGB)
  dust: [number, number, number];
  chunkSize: [number, number]; // m
  lift: number; // m/s upward throw
  flat: number; // chunk y scale (clippings are thin)
}

const SPRAY: Partial<Record<SurfaceName, Spray>> = {
  gravel: {
    chunkRate: (v, s) => (v > 1.5 ? 25 + 4 * v + 12 * s : 0),
    dustRate: (v, s) => (v > 2 ? 4 + 0.6 * v + 2 * s : 0),
    chunk: [[0.32, 0.29, 0.25], [0.45, 0.41, 0.35], [0.22, 0.2, 0.18]],
    dust: [0.42, 0.37, 0.3],
    chunkSize: [0.02, 0.05],
    lift: 3.5,
    flat: 0.8,
  },
  grass: {
    chunkRate: (v, s) => (v > 3 ? 4 + 1.2 * v + 10 * s : 0),
    dustRate: (_v, s) => (s > 3 ? 3 * s : 0),
    chunk: [[0.07, 0.16, 0.04], [0.11, 0.21, 0.05], [0.16, 0.11, 0.06]],
    dust: [0.22, 0.17, 0.11],
    chunkSize: [0.02, 0.045],
    lift: 2.5,
    flat: 0.25,
  },
};

const MAX_CHUNKS = 900;
const MAX_DUST = 160;

interface P { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; life: number; size: number; floor: number }

class Pool {
  readonly mesh: THREE.InstancedMesh;
  private ps: P[] = [];
  private next = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private s = new THREE.Vector3();
  private p = new THREE.Vector3();

  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, private max: number, private dust: boolean) {
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.setColorAt(0, new THREE.Color());
    for (let i = 0; i < max; i++) this.ps.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 1, life: 0, size: 0, floor: 0 });
  }

  clear() {
    for (const p of this.ps) p.age = p.life = 0;
    this.mesh.count = 0;
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, rgb: [number, number, number]) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    Object.assign(this.ps[i], { x, y, z, vx, vy, vz, age: 0, life, size, floor: y - 0.02 });
    this.mesh.setColorAt(i, new THREE.Color(rgb[0], rgb[1], rgb[2]));
    this.mesh.instanceColor!.needsUpdate = true;
  }

  update(dt: number, flat: number) {
    let n = 0;
    for (let i = 0; i < this.max; i++) {
      const p = this.ps[i];
      if (p.age >= p.life) { this.hide(i); continue; }
      p.age += dt;
      if (this.dust) {
        // Dust drifts, slows quickly and rises a little.
        const k = Math.exp(-2.5 * dt);
        p.vx *= k; p.vz *= k; p.vy = p.vy * k + 0.3 * dt;
      } else {
        p.vy -= 9.81 * dt;
        const k = Math.exp(-0.4 * dt);
        p.vx *= k; p.vz *= k;
      }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (!this.dust && p.y < p.floor) { p.age = p.life; this.hide(i); continue; }
      const t = p.age / p.life;
      const size = this.dust ? p.size * (0.3 + 1.7 * t) * (t > 0.7 ? (1 - t) / 0.3 : 1) : p.size;
      this.e.set(p.age * 7 + i, p.age * 5, i * 0.7);
      this.q.setFromEuler(this.e);
      this.s.set(size, this.dust ? size : size * flat, size);
      this.m.compose(this.p.set(p.x, p.y, p.z), this.q, this.s);
      this.mesh.setMatrixAt(i, this.m);
      n = i + 1;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  private hide(i: number) {
    this.m.makeScale(0, 0, 0);
    this.mesh.setMatrixAt(i, this.m);
  }
}

export class SurfaceSpray {
  readonly group = new THREE.Group();
  private chunks: Pool;
  private dust: Pool;
  private debt = new Float64Array(8); // fractional particles owed per wheel: chunks, dust
  private flat = 0.6;

  constructor(private params: CarParams) {
    const chunkMat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
    const dustMat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, transparent: true, opacity: 0.22, depthWrite: false });
    this.chunks = new Pool(new THREE.IcosahedronGeometry(1, 0), chunkMat, MAX_CHUNKS, false);
    this.dust = new Pool(new THREE.IcosahedronGeometry(1, 1), dustMat, MAX_DUST, true);
    this.group.add(this.chunks.mesh, this.dust.mesh);
  }

  /** Drop everything in flight (car reset or rewind). */
  clear() {
    this.chunks.clear();
    this.dust.clear();
    this.debt.fill(0);
  }

  update(s: CarState, dt: number) {
    const P = this.params;
    const q = new THREE.Quaternion(s.rot.x, s.rot.y, s.rot.z, s.rot.w);
    const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const right = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    s.wheels.forEach((w: WheelState, i) => {
      const spray = SPRAY[w.surface];
      if (!spray || !w.contact) return;
      const ax = i < 2 ? P.front : P.rear;
      const side = i % 2 === 0 ? -1 : 1;
      const c = new THREE.Vector3(ax.x, -P.cgHeight + 0.03, side * ax.halfTrack).applyQuaternion(q).add(s.pos as THREE.Vector3Like);
      const speed = Math.abs(w.vx);
      this.flat = spray.flat;
      const wheelSurface = w.omega * ax.tyre.radius; // tread speed throws material backwards
      for (const [k, pool, rate] of [[0, this.chunks, spray.chunkRate], [1, this.dust, spray.dustRate]] as const) {
        this.debt[i * 2 + k] += rate(speed, w.slide) * dt;
        while (this.debt[i * 2 + k] >= 1) {
          this.debt[i * 2 + k] -= 1;
          const r = Math.random;
          const back = k === 0 ? 0.25 + 0.35 * r() : 0.6 + 0.3 * r(); // fraction of tread speed kept, relative to the car
          const vx = s.vel.x - fwd.x * wheelSurface * back + right.x * side * (0.5 + 1.5 * r()) + (r() - 0.5);
          const vz = s.vel.z - fwd.z * wheelSurface * back + right.z * side * (0.5 + 1.5 * r()) + (r() - 0.5);
          const behind = ax.tyre.radius * (0.6 + 0.4 * r());
          const x = c.x - fwd.x * behind, z = c.z - fwd.z * behind;
          if (k === 0) {
            const col = spray.chunk[Math.floor(r() * spray.chunk.length)];
            const size = spray.chunkSize[0] + (spray.chunkSize[1] - spray.chunkSize[0]) * r();
            pool.emit(x, c.y, z, vx, spray.lift * (0.4 + r()) + 0.1 * w.slide, vz, 1.2, size, col);
          } else {
            pool.emit(x, c.y + 0.1, z, vx, 0.6 + r(), vz, 1.2 + 1.3 * r(), 0.25 + 0.35 * r(), spray.dust);
          }
        }
      }
    });
    this.chunks.update(dt, this.flat);
    this.dust.update(dt, 1);
  }
}
