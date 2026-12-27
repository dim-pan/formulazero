// Near-camera ground detail: 3D grass tufts and loose stones on the ribbon's run-off, generated per chunk on
// demand and drawn only near the camera, shrinking into the flat surface textures with distance.
import * as THREE from 'three';
import type { DrapeOptions } from './surfaces';
import { surfaceInfo, surfaceTexture } from './surfaces';

/** The ribbon's vertex grid and per-quad materials (see mesh.ts ribbonLayout). */
export interface ScatterLayout {
  rows: number; cols: number;
  pos: Float32Array; // rows * cols * 3
  mat: Uint8Array; // (rows - 1) * (cols - 1)
  gravel: number; grass: number; // material indices in mat
  gravelRaise: number; // m the drawn gravel bed sits above the ground
}

// Lumpy gravel bed height (m) on top of the raise: raked waves, tyre-churned mounds and small hummocks.
function hash2(x: number, y: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
export function bedBump(x: number, z: number): number {
  return 0.045 * (vnoise(x / 2.6, z / 2.6) - 0.5) * 2 + 0.018 * (vnoise(x / 0.9 + 31, z / 0.9 - 7) - 0.5) * 2;
}

const CHUNK_ROWS = 4; // quad rows per chunk (~8 m along the lap)
const CHUNK_COLS = 4; // quad columns per chunk
const STONE_DENSITY = 45; // per m² inside gravel
const SPILL_DENSITY = 30; // per m² right at a gravel border, falling off over ~0.3 m
const TUFT_DENSITY = 48; // per m² of grass, thinned with distance
const STONE_FADE: [number, number] = [14, 30]; // m: full size inside, gone beyond
const TUFT_FADE: [number, number] = [18, 36];
const GEN_PER_FRAME = 6; // chunk builds per frame, so a fast pass never hitches
const CELL = 40; // m, spatial hash cell

interface Chunk { centre: THREE.Vector3; radius: number; stones: Float32Array | null; tufts: Float32Array | null; maybe: number }
interface Slot { mesh: THREE.Mesh; geo: THREE.InstancedBufferGeometry; attr: THREE.InstancedBufferAttribute; chunk: number; total: number }

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Flattened low-poly pebble, unit size. */
function stoneGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(0.5, 0);
  const p = g.getAttribute('position');
  const r = rng(5);
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * (0.85 + 0.3 * r()), p.getY(i), p.getZ(i) * (0.85 + 0.3 * r()));
  g.computeVertexNormals(); // the material shades flat: facets read as worn stone faces
  return g;
}

/** A clump of thin single-triangle blades, unit height. aBlade = (height fraction, blade index / count). */
function tuftGeometry(): THREE.BufferGeometry {
  const pos: number[] = [], blade: number[] = [], nrm: number[] = [];
  const r = rng(9);
  const N = 9;
  for (let b = 0; b < N; b++) {
    const a = r() * Math.PI * 2;
    const off = 0.35 * Math.sqrt(r()); // base spread around the clump centre, in heights
    const bx = Math.cos(a) * off, bz = Math.sin(a) * off;
    const face = a + Math.PI / 2 + (r() - 0.5);
    const fx = Math.cos(face), fz = Math.sin(face); // across the blade
    const lean = 0.15 + 0.4 * r(); // outward lean at the tip, in heights
    const h = 0.55 + 0.45 * r();
    const w = 0.035 + 0.02 * r();
    for (const [t, side] of [[0, 1], [0, -1], [1, 0]] as const) {
      pos.push(bx + Math.cos(a) * lean * t + fx * w * side, h * t, bz + Math.sin(a) * lean * t + fz * w * side);
      blade.push(t, b / N);
      nrm.push(-fz, 0.3, fx);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('aBlade', new THREE.Float32BufferAttribute(blade, 2));
  return g;
}

const HASH = /* glsl */ `
  float scHash(float n) { return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }
  float scHash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float scNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(scHash2(i), scHash2(i + vec2(1, 0)), u.x), mix(scHash2(i + vec2(0, 1)), scHash2(i + vec2(1, 1)), u.x), u.y);
  }
  mat3 scRotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
`;

function stoneMaterial(renderer: THREE.WebGLRenderer): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0, flatShading: true });
  const info = surfaceInfo('gravel');
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.scAlbedo = { value: surfaceTexture('gravel', 'albedo', renderer) };
    sh.uniforms.scFade = { value: new THREE.Vector2(...STONE_FADE) };
    sh.uniforms.scTile = { value: info.tile };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aInst;
        uniform sampler2D scAlbedo;
        uniform vec2 scFade;
        uniform float scTile;
        varying vec3 vScCol;
        varying float vScY;
        ${HASH}`)
      .replace('#include <beginnormal_vertex>', `
        float h1 = scHash(aInst.w), h2 = scHash(aInst.w + 1.7), h3 = scHash(aInst.w + 3.1), h4 = scHash(aInst.w + 5.3);
        float size = mix(0.016, 0.045, pow(h1, 2.0)) * (h4 > 0.93 ? 1.9 : 1.0);
        float dist = distance(aInst.xyz, cameraPosition);
        float keep = 1.0 - smoothstep(scFade.x, scFade.y, dist);
        // Small stones drop out first with distance; the biggest last.
        float grow = keep * step(1.0 - keep, 0.15 + h1 * 0.85 + 0.2 * keep);
        vec3 scl = vec3(1.0, 0.45 + 0.3 * h3, 0.65 + 0.35 * h2) * size * grow;
        mat3 R = scRotY(h2 * 6.2832);
        float tilt = (h3 - 0.5) * 0.5;
        mat3 T = mat3(1.0, 0.0, 0.0, 0.0, cos(tilt), sin(tilt), 0.0, -sin(tilt), cos(tilt));
        mat3 M = R * T;
        vec3 objectNormal = normalize(M * (normal / max(scl, vec3(1e-5))));`)
      .replace('#include <begin_vertex>', `
        vec3 transformed = M * (position * scl) + aInst.xyz - vec3(0.0, 0.15 * scl.y, 0.0);
        vScY = position.y;
        // A stone's colour from a random spot of the gravel scan, lifted a touch: the top layer catches the light.
        vScCol = textureLod(scAlbedo, vec2(h1 * 7.3 + h2, h3 * 5.1 + h4), 3.0).rgb * mix(0.95, 1.25, h4);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vScCol;\nvarying float vScY;')
      .replace('#include <map_fragment>', `
        diffuseColor.rgb *= vScCol * mix(0.45, 1.0, smoothstep(-0.5, 0.25, vScY)); // contact shadow at the base`);
  };
  mat.customProgramCacheKey = () => 'scatter-stone';
  return mat;
}

function tuftMaterial(renderer: THREE.WebGLRenderer, drape: DrapeOptions, time: { value: number }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0, side: THREE.DoubleSide });
  const info = surfaceInfo('grass');
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      scAlbedo: { value: surfaceTexture('grass', 'albedo', renderer) },
      scFade: { value: new THREE.Vector2(...TUFT_FADE) },
      scTile: { value: info.tile },
      scMeanLum: { value: info.meanLum },
      scImage: { value: drape.image },
      scRect: { value: drape.rect },
      scGain: { value: new THREE.Vector3(...drape.gain) },
      scSat: { value: drape.saturation },
      scTime: time,
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aInst;
        attribute vec2 aBlade;
        uniform sampler2D scAlbedo, scImage;
        uniform vec2 scFade;
        uniform float scTile, scMeanLum, scSat, scTime;
        uniform vec4 scRect;
        uniform vec3 scGain;
        varying vec3 vScCol;
        ${HASH}
        // Same local colour the draped grass material gives the ground here (surfaces.ts), up close.
        vec3 groundColour(vec2 w) {
          vec3 scan = textureLod(scAlbedo, w / scTile, 4.0).rgb * mix(0.86, 1.12, scNoise(w * 0.021));
          vec3 aerial = texture(scImage, (w - scRect.xy) / scRect.zw).rgb;
          float aLum = dot(aerial, vec3(0.2126, 0.7152, 0.0722));
          aerial = max(mix(vec3(aLum), aerial, scSat), 0.0) * scGain;
          float detail = dot(scan, vec3(0.2126, 0.7152, 0.0722)) / max(scMeanLum, 1e-3);
          return mix(aerial * mix(1.0, detail, 0.85), scan, 0.5);
        }`)
      .replace('#include <beginnormal_vertex>', `
        float h1 = scHash(aInst.w), h2 = scHash(aInst.w + 1.7), h3 = scHash(aInst.w + 3.1);
        float dist = distance(aInst.xyz, cameraPosition);
        float keep = 1.0 - smoothstep(scFade.x, scFade.y, dist);
        float thin = step(h3, 0.35 + 0.65 * keep); // fewer clumps further out
        float H = mix(0.06, 0.14, h1 * h1) * mix(0.25, 1.0, keep) * keep * thin;
        mat3 R = scRotY(h2 * 6.2832);
        vec3 objectNormal = normalize(R * normal);`)
      .replace('#include <begin_vertex>', `
        vec3 transformed = R * (position * vec3(H, H, H));
        float t = aBlade.x;
        // Wind: a slow travelling sway plus a quick flutter, growing toward the tip.
        vec2 wdir = normalize(vec2(0.8, 0.6));
        float gust = 0.6 + 0.4 * sin(dot(aInst.xz, wdir) * 0.25 - scTime * 1.3);
        transformed.xz += wdir * (t * t * H * 0.35 * gust * (0.7 + 0.3 * sin(scTime * 3.1 + h2 * 20.0 + aBlade.y * 6.0)));
        transformed += aInst.xyz;
        vec3 g = groundColour(aInst.xz);
        float dry = smoothstep(0.85, 1.0, scHash(aInst.w + aBlade.y * 9.0));
        vec3 tipCol = mix(g * vec3(0.95, 1.2, 0.8), g * vec3(1.3, 1.25, 0.75), dry * 0.6);
        vScCol = mix(g * vec3(0.5, 0.6, 0.45), tipCol, t) * mix(0.85, 1.15, h2);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vScCol;')
      .replace('#include <map_fragment>', 'diffuseColor.rgb *= vScCol;')
      .replace('#include <normal_fragment_maps>', `
        // Light blades mostly like the lawn they stand in, and the same on both faces.
        vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        if (dot(normal, upV) < 0.0) normal = -normal;
        normal = normalize(mix(normal, upV, 0.55));`);
  };
  mat.customProgramCacheKey = () => 'scatter-tuft';
  return mat;
}

export class GroundScatter {
  readonly group = new THREE.Group();
  private chunks: Chunk[] = [];
  private grid = new Map<string, number[]>();
  private qr: number; private qc: number; private ccols: number;
  private kinds: { base: THREE.BufferGeometry; mat: THREE.Material; slots: Slot[]; key: 'stones' | 'tufts'; reach: number }[];
  private lastPos = new THREE.Vector3(1e9, 0, 0);
  private pending = false;
  private time = { value: 0 };

  constructor(private L: ScatterLayout, renderer: THREE.WebGLRenderer, drape: DrapeOptions) {
    this.group.name = 'ground-scatter';
    this.qr = L.rows - 1; this.qc = L.cols - 1;
    this.ccols = Math.ceil(this.qc / CHUNK_COLS);
    const rowsC = Math.ceil(this.qr / CHUNK_ROWS);
    const box = new THREE.Box3(), v = new THREE.Vector3(), sph = new THREE.Sphere();
    for (let cr = 0; cr < rowsC; cr++) for (let cc = 0; cc < this.ccols; cc++) {
      box.makeEmpty();
      let maybe = 0;
      for (let r = cr * CHUNK_ROWS; r < Math.min(this.qr, (cr + 1) * CHUNK_ROWS); r++) {
        for (let c = cc * CHUNK_COLS; c < Math.min(this.qc, (cc + 1) * CHUNK_COLS); c++) {
          const m = L.mat[r * this.qc + c];
          if (m === L.gravel || m === L.grass || this.bordersGravel(r, c)) maybe++;
          for (const [dr, dc] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
            const k = ((r + dr) * L.cols + c + dc) * 3;
            box.expandByPoint(v.set(L.pos[k], L.pos[k + 1], L.pos[k + 2]));
          }
        }
      }
      box.getBoundingSphere(sph);
      const id = this.chunks.length;
      this.chunks.push({ centre: sph.center.clone(), radius: sph.radius + 0.5, stones: null, tufts: null, maybe });
      if (!maybe) continue;
      const key = `${Math.floor(sph.center.x / CELL)},${Math.floor(sph.center.z / CELL)}`;
      const list = this.grid.get(key);
      if (list) list.push(id); else this.grid.set(key, [id]);
    }
    this.kinds = [
      { base: stoneGeometry(), mat: stoneMaterial(renderer), slots: [], key: 'stones', reach: STONE_FADE[1] },
      { base: tuftGeometry(), mat: tuftMaterial(renderer, drape, this.time), slots: [], key: 'tufts', reach: TUFT_FADE[1] },
    ];
  }

  private isGravel(r: number, c: number): boolean {
    if (c < 0 || c >= this.qc) return false;
    return this.L.mat[(((r % this.qr) + this.qr) % this.qr) * this.qc + c] === this.L.gravel;
  }
  private bordersGravel(r: number, c: number): boolean {
    return !this.isGravel(r, c) && (this.isGravel(r, c - 1) || this.isGravel(r, c + 1) || this.isGravel(r - 1, c) || this.isGravel(r + 1, c));
  }

  /** Instances for one chunk: [x, y, z, seed] per stone and per tuft. */
  private build(id: number): void {
    const L = this.L, ch = this.chunks[id];
    const cr = Math.floor(id / this.ccols), cc = id % this.ccols;
    const rand = rng(id * 7919 + 17);
    const stones: number[] = [], tufts: number[] = [];
    const P = L.pos;
    const corner = (r: number, c: number) => (r * L.cols + c) * 3;
    for (let r = cr * CHUNK_ROWS; r < Math.min(this.qr, (cr + 1) * CHUNK_ROWS); r++) {
      for (let c = cc * CHUNK_COLS; c < Math.min(this.qc, (cc + 1) * CHUNK_COLS); c++) {
        const m = L.mat[r * this.qc + c];
        const g = m === L.gravel;
        const a = corner(r, c), b = corner(r, c + 1), d = corner(r + 1, c), e = corner(r + 1, c + 1);
        const wA = Math.hypot(P[b] - P[a], P[b + 2] - P[a + 2]), wB = Math.hypot(P[e] - P[d], P[e + 2] - P[d + 2]);
        const lA = Math.hypot(P[d] - P[a], P[d + 2] - P[a + 2]), lB = Math.hypot(P[e] - P[b], P[e + 2] - P[b + 2]);
        const W = (wA + wB) / 2, Ln = (lA + lB) / 2, area = W * Ln;
        // Sides bordering the other class, as in the ribbon's aEdge.
        const left = c > 0 && this.isGravel(r, c - 1) !== g, right = c < this.qc - 1 && this.isGravel(r, c + 1) !== g;
        const back = this.isGravel(r - 1, c) !== g, front = this.isGravel(r + 1, c) !== g;
        const edgeDist = (u: number, v: number) => Math.min(
          left ? u * W : 99, right ? (1 - u) * W : 99, back ? v * Ln : 99, front ? (1 - v) * Ln : 99);
        const at = (u: number, v: number, out: number[], lift: number) => {
          for (let k = 0; k < 3; k++) {
            out.push((P[a + k] * (1 - u) + P[b + k] * u) * (1 - v) + (P[d + k] * (1 - u) + P[e + k] * u) * v + (k === 1 ? lift : 0));
          }
          out.push(rand() * 1000);
        };
        if (g) {
          const n = Math.floor(area * STONE_DENSITY + rand());
          for (let i = 0; i < n; i++) {
            const u = rand(), v = rand();
            at(u, v, stones, L.gravelRaise);
            // Sit on the lumpy bed (mesh.ts), which settles flat toward the bed's edges.
            const t = Math.min(1, edgeDist(u, v) / 0.7), x = stones[stones.length - 4], z = stones[stones.length - 2];
            stones[stones.length - 3] += bedBump(x, z) * t * t * (3 - 2 * t);
          }
        } else if (left || right || back || front) {
          // Stones thrown out of the bed onto the neighbour, thinning with distance from it.
          const n = Math.floor(area * SPILL_DENSITY * 0.5 + rand());
          for (let i = 0; i < n; i++) {
            const u = rand(), v = rand(), dd = edgeDist(u, v);
            if (dd < 2 && rand() < Math.exp(-dd / 0.3)) at(u, v, stones, 0.004);
          }
        }
        if (m === L.grass) {
          const n = Math.floor(area * TUFT_DENSITY + rand());
          for (let i = 0; i < n; i++) {
            const u = rand(), v = rand();
            if (edgeDist(u, v) > 0.35) at(u, v, tufts, 0);
          }
        }
      }
    }
    ch.stones = new Float32Array(stones);
    ch.tufts = new Float32Array(tufts);
  }

  private slot(kind: GroundScatter['kinds'][number]): Slot {
    const free = kind.slots.find((s) => s.chunk < 0);
    if (free) return free;
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = kind.base.index;
    for (const [name, attr] of Object.entries(kind.base.attributes)) geo.setAttribute(name, attr);
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(4 * 512), 4);
    attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aInst', attr);
    geo.boundingSphere = new THREE.Sphere();
    const mesh = new THREE.Mesh(geo, kind.mat);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    const s: Slot = { mesh, geo, attr, chunk: -1, total: 0 };
    kind.slots.push(s);
    return s;
  }

  /** Call once per frame with the main camera, before rendering. */
  update(camera: THREE.Camera, seconds: number): void {
    this.time.value = seconds;
    if (!this.group.visible) return;
    const cam = camera.position;
    // Distance LOD per chunk: instances are stored in random order, so drawing a prefix is a uniform thinning.
    for (const kind of this.kinds) {
      const [near, far] = kind.key === 'stones' ? STONE_FADE : TUFT_FADE;
      for (const s of kind.slots) {
        if (s.chunk < 0) continue;
        const ch = this.chunks[s.chunk];
        const dist = Math.max(0, ch.centre.distanceTo(cam) - ch.radius);
        const f = Math.min(1, Math.max(0.25, 1 - (dist - near * 0.5) / (far - near * 0.5)));
        s.geo.instanceCount = Math.ceil(s.total * f);
      }
    }
    if (!this.pending && cam.distanceToSquared(this.lastPos) < 1) return;
    this.lastPos.copy(cam);
    // Chunks whose bounds come within reach of the camera.
    const reach = Math.max(STONE_FADE[1], TUFT_FADE[1]);
    const want: { id: number; dist: number }[] = [];
    const span = Math.ceil((reach + 60) / CELL);
    const gx = Math.floor(cam.x / CELL), gz = Math.floor(cam.z / CELL);
    for (let i = -span; i <= span; i++) for (let j = -span; j <= span; j++) {
      for (const id of this.grid.get(`${gx + i},${gz + j}`) ?? []) {
        const ch = this.chunks[id];
        const dist = Math.max(0, ch.centre.distanceTo(cam) - ch.radius);
        if (dist < reach) want.push({ id, dist });
      }
    }
    want.sort((p, q) => p.dist - q.dist);
    let built = 0;
    this.pending = false;
    for (const kind of this.kinds) {
      const inReach = new Set(want.filter((w) => w.dist < kind.reach).map((w) => w.id));
      for (const s of kind.slots) if (s.chunk >= 0 && !inReach.has(s.chunk)) { s.chunk = -1; s.mesh.visible = false; }
      const shown = new Set(kind.slots.map((s) => s.chunk));
      for (const { id } of want) {
        if (!inReach.has(id) || shown.has(id)) continue;
        const ch = this.chunks[id];
        if (!ch.stones) {
          if (built >= GEN_PER_FRAME) { this.pending = true; continue; }
          this.build(id);
          built++;
        }
        const data = ch[kind.key]!;
        if (data.length === 0) continue;
        const s = this.slot(kind);
        if (s.attr.array.length < data.length) {
          s.attr = new THREE.InstancedBufferAttribute(new Float32Array(Math.ceil(data.length / 2048) * 2048), 4);
          s.attr.setUsage(THREE.DynamicDrawUsage);
          s.geo.setAttribute('aInst', s.attr);
        }
        (s.attr.array as Float32Array).set(data);
        s.attr.clearUpdateRanges();
        s.attr.addUpdateRange(0, data.length);
        s.attr.needsUpdate = true;
        s.geo.instanceCount = data.length / 4;
        s.total = data.length / 4;
        s.geo.boundingSphere!.set(ch.centre, ch.radius + 0.2);
        s.chunk = id;
        s.mesh.visible = true;
        shown.add(id);
      }
    }
  }

  /** Builds every chunk in reach of the camera at once (loading screen), so nothing pops in at the start. */
  prime(camera: THREE.Camera): void {
    camera.updateMatrixWorld();
    for (let k = 0; k < 200; k++) {
      this.pending = true;
      this.update(camera, 0);
      if (!this.pending) break;
    }
  }

  /** Instances currently drawn, for the perf readout. */
  stats(): { stones: number; tufts: number } {
    const count = (k: number) => this.kinds[k].slots.reduce((n, s) => n + (s.chunk >= 0 && s.mesh.visible ? s.geo.instanceCount : 0), 0);
    return { stones: count(0), tufts: count(1) };
  }
}
