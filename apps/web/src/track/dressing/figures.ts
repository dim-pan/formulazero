// Near level of detail for the crowd: low-poly 3D spectators (Meshy 7.1, packed by scripts/crowd-figures.py)
// for everyone within NEAR metres of the camera, where flat sprites would show. One instanced draw call
// per model, refilled every frame from a coarse grid; the sprite shader skips the same people.
import * as THREE from 'three';
import type { Seat } from './stands';

export const NEAR = 38; // m from the camera drawn in 3D
const CAP = 3000; // max 3D figures per model (about 600 triangles each)
const CELL = 20; // m, grid cell for the lookup

export interface FigureMeta { name: string; kind: 'stand' | 'sit'; verts: number; pos: number; col: number }

export class NearCrowd {
  readonly group = new THREE.Group();
  private meshes: THREE.InstancedMesh[] = [];
  private model: Uint8Array; // model index per spectator
  private matrices: Float32Array; // 16 floats per spectator
  private grid = new Map<number, number[]>();
  private uniforms = { uTime: { value: 0 } };
  private phase: Float32Array;
  private tint = new THREE.Color();
  count = 0;

  constructor(private all: Seat[], phase: Float32Array, figures: FigureMeta[], bin: ArrayBuffer) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, metalness: 0 });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.uniforms);
      sh.vertexShader = `uniform float uTime;\n${sh.vertexShader}`.replace('#include <begin_vertex>', `
        vec3 transformed = position;
        vec3 wp = instanceMatrix[3].xyz;
        float ph = fract(wp.x * 0.137 + wp.z * 0.311) * 6.2832;
        float near = smoothstep(${NEAR}.0, 12.0, distance(cameraPosition.xz, wp.xz));
        transformed.y += near * max(0.0, sin(uTime * 8.0 + ph * 3.0)) * 0.22;
        transformed.x += sin(uTime * 1.4 + ph) * 0.03 * position.y;`);
    };
    figures.forEach((f) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bin, f.pos, f.verts * 3), 3));
      // Colours are stored as sRGB bytes; lighting wants linear.
      const srgb = new Uint8Array(bin, f.col, f.verts * 3);
      const lin = Float32Array.from(srgb, (c) => srgbToLinear(c / 255));
      geo.setAttribute('color', new THREE.BufferAttribute(lin, 3));
      geo.computeVertexNormals();
      const m = new THREE.InstancedMesh(geo, mat, CAP);
      m.count = 0;
      m.frustumCulled = false; // instances move every frame; the group is small and near the camera
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.setColorAt(0, new THREE.Color(1, 1, 1));
      m.instanceColor!.setUsage(THREE.DynamicDrawUsage);
      m.name = `figures-${f.name}`;
      this.meshes.push(m);
      this.group.add(m);
    });
    const byKind = { sit: [] as number[], stand: [] as number[] };
    figures.forEach((f, i) => byKind[f.kind].push(i));

    this.model = new Uint8Array(all.length);
    this.matrices = new Float32Array(all.length * 16);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    all.forEach((p, i) => {
      const opts = p.sit ? byKind.sit : byKind.stand;
      this.model[i] = opts[Math.floor(phase[i] * 977) % opts.length];
      // Models face +z; turn +z to the spectator's facing.
      q.setFromAxisAngle(up, Math.atan2(Math.cos(p.yaw), Math.sin(p.yaw)) + (phase[i] - 0.5) * 0.5);
      const s = 0.93 + phase[i] * 0.12;
      m4.compose(v.set(p.x, p.y, p.z), q, new THREE.Vector3(s, s, s)).toArray(this.matrices, i * 16);
      const key = this.key(Math.floor(p.x / CELL), Math.floor(p.z / CELL));
      (this.grid.get(key) ?? this.grid.set(key, []).get(key)!).push(i);
    });

    this.phase = phase;
  }

  /**
   * Refills the near set for this camera. Call from scene.onBeforeRender: three.js uploads instance data while
   * it builds the render list, so a refill inside a mesh's own onBeforeRender draws the new count with last
   * frame's matrices, and unused slots (identity) flash a spectator at the world origin on the start line.
   */
  update(camera: THREE.Camera) {
    const phase = this.phase;
    const tint = this.tint;
    this.uniforms.uTime.value = performance.now() / 1000;
    const e = camera.matrixWorld.elements;
    const cx = e[12], cy = e[13], cz = e[14];
    for (const mesh of this.meshes) mesh.count = 0;
    const r = Math.ceil(NEAR / CELL);
    const gx = Math.floor(cx / CELL), gz = Math.floor(cz / CELL);
    for (let a = gx - r; a <= gx + r; a++) for (let b = gz - r; b <= gz + r; b++) {
      const list = this.grid.get(this.key(a, b));
      if (!list) continue;
      for (const i of list) {
        const p = this.all[i];
        if ((p.x - cx) ** 2 + (p.y - cy) ** 2 + (p.z - cz) ** 2 >= NEAR * NEAR) continue;
        const mesh = this.meshes[this.model[i]];
        if (mesh.count >= CAP) continue;
        (mesh.instanceMatrix.array as Float32Array).set(this.matrices.subarray(i * 16, i * 16 + 16), mesh.count * 16);
        const h = phase[i];
        mesh.setColorAt(mesh.count, tint.setRGB(0.85 + 0.25 * h, 0.85 + 0.25 * fract(h * 3.7), 0.85 + 0.25 * fract(h * 7.3)));
        mesh.count++;
      }
    }
    this.count = 0;
    for (const mesh of this.meshes) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
      this.count += mesh.count;
    }
  }

  private key(a: number, b: number): number { return a * 100003 + b; }
}

const fract = (x: number) => x - Math.floor(x);
const srgbToLinear = (c: number) => (c < 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
