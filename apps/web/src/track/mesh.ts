// three.js meshes for the circuit, built at load time from the same data the physics samples,
// so the drawn surface matches the ground the tyres touch. Surfaces use scanned PBR materials
// (src/track/surfaces.ts); off-track ones blend into the aligned aerial image with distance.
import * as THREE from 'three';
import { RetryTextureLoader } from '../game/assets';
import { KERB_RAMP, type TrackGround } from '@fz/sim/track/ground';
import { gridBoxes } from '@fz/sim/track/grid';
import { runoffCodeAt, type Runoff } from '@fz/sim/track/runoff';
import { LAND, landTexture, racelineOf, sceneryOf } from './community';
import { surfaceMaterial, type DrapeOptions } from './surfaces';
import { computeWear, wearTexels } from '@fz/sim/track/wear';
import { bedBump, GroundScatter } from './scatter';

const TERRAIN_STEP = 10; // m between terrain mesh vertices
export const GRAVEL_RAISE = 0.06; // m the loose gravel bed sits above the surrounding ground (estimate, drawn only)
const GRAVEL_LIP = 0.35; // m the bed spills over onto its neighbours
const GRAVEL_CELL = 0.6; // m between gravel bed vertices up close
const GRAVEL_CELL_FAR = 2.5; // m between them beyond GRAVEL_LOD_DIST
const GRAVEL_LOD_DIST = 70; // m from a chunk's edge where the coarse bed takes over
const GRAVEL_POM_RANGE = 18; // m within which gravel gets parallax relief
const GRAVEL_CHUNK_ROWS = 16; // ribbon rows (~32 m) per gravel chunk


const DETAIL_NEAR = 40; // m from the camera inside which procedural detail is fully blended in
const DETAIL_FAR = 260; // m beyond which only the aerial image shows
// Grade for the hazy aerial image so its grass sits near the procedural grass after AgX (tuned by eye).
const IMAGE_GAIN = [1.35, 1.6, 1.1];
const IMAGE_SATURATION = 1.15;

type Mat = 'road' | 'kerb' | 'grass' | 'gravel' | 'runoff' | 'paint';
const MATS: Mat[] = ['road', 'kerb', 'grass', 'gravel', 'runoff', 'paint'];

function canvasTexture(size: number, draw: (g: CanvasRenderingContext2D, img: ImageData) => void, renderer: THREE.WebGLRenderer) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  draw(g, img);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

/** Racing line, skid and dirt texels along the lap, sampled linearly and wrapping at the line. The measured
 * racing line (raceline.json) replaces the estimate once it loads. */
function wearTexture(ground: TrackGround): THREE.DataTexture {
  const t = new THREE.DataTexture(wearTexels(computeWear(ground.data)), ground.n, 2, THREE.RGBAFormat);
  t.wrapS = THREE.RepeatWrapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  racelineOf(ground.data.id)
    .then((j) => {
      if (!j || j.offsets.length !== ground.n) return;
      (t.image.data as Uint8Array).set(wearTexels(computeWear(ground.data, j.offsets)));
      t.needsUpdate = true;
    })
    .catch(() => { /* keep the estimate */ });
  return t;
}

function materials(renderer: THREE.WebGLRenderer, ground: TrackGround, image: THREE.Texture, rect: THREE.Vector4): Record<Mat | 'wall' | 'terrain', THREE.Material> {
  // Road edge lines: alpha mask, u spans the full width, v runs 8 m per repeat.
  const lines = canvasTexture(512, (g) => {
    g.clearRect(0, 0, 512, 512);
    g.fillStyle = '#ffffff';
    g.fillRect(4, 0, 9, 512);
    g.fillRect(512 - 13, 0, 9, 512);
  }, renderer);
  // Kerb blocks of 1 m along the lap; tricolour (red, white, green, white) unless the track sets its own.
  const look = ground.data.look;
  const blocks = look?.kerb ?? ['#c81e1e', '#ecece4', '#1f8a3c', '#ecece4'];
  const kerb = canvasTexture(64, (g) => {
    blocks.forEach((c, k) => { g.fillStyle = c; g.fillRect(0, (k * 64) / blocks.length, 64, 64 / blocks.length); });
  }, renderer);
  kerb.repeat.set(1, 8 / blocks.length);
  const paintTint = look?.paint ? canvasTexture(4, (g) => { g.fillStyle = look.paint!; g.fillRect(0, 0, 4, 4); }, renderer) : null;
  const wall = canvasTexture(64, (g) => {
    g.fillStyle = '#b9bbbd'; g.fillRect(0, 0, 64, 64);
    g.fillStyle = '#8d9093'; g.fillRect(0, 48, 64, 16);
  }, renderer);
  const drape: DrapeOptions = {
    image, rect, gain: IMAGE_GAIN as [number, number, number], saturation: IMAGE_SATURATION, near: DETAIL_NEAR, far: DETAIL_FAR,
    scan: LAND[sceneryOf(ground.data.id)?.theme ?? 'meadow'].scan,
  };
  const grassRelief = { pomDepth: 0, pomRange: 0, cavity: 0.3 };
  return {
    road: surfaceMaterial('asphalt', renderer, { mask: { texture: lines, mode: 'lines' }, wear: { texture: wearTexture(ground), length: ground.n * ground.data.step } }),
    kerb: surfaceMaterial('kerb', renderer, { mask: { texture: kerb, mode: 'tint' }, normalStrength: 0.7 }),
    grass: surfaceMaterial('grass', renderer, { drape, relief: grassRelief, edges: true }),
    terrain: surfaceMaterial('grass', renderer, { drape, relief: grassRelief }),
    // Only grass blends into the aerial image: at ~1 m/px it blurs tarmac and gravel up close.
    gravel: surfaceMaterial('gravel', renderer, { normalStrength: 1.4, relief: { pomDepth: 0.035, pomRange: GRAVEL_POM_RANGE, cavity: 0.9 }, edges: true }),
    runoff: surfaceMaterial('runoff', renderer, { edges: true }),
    // A track's own paint colour tints the neutral tarmac run-off (the paint texture is green).
    paint: paintTint ? surfaceMaterial('runoff', renderer, { edges: true, mask: { texture: paintTint, mode: 'tint' } }) : surfaceMaterial('paint', renderer, { edges: true }),
    wall: new THREE.MeshStandardMaterial({ map: wall, roughness: 0.85, side: THREE.DoubleSide }),
  };
}

/** On or near a stretch of opened run-off (track.json open). */
function isOpen(ground: TrackGround, i: number, side: -1 | 1): boolean {
  const s = i * ground.data.step;
  return (ground.data.open ?? []).some((o) => (o.side === 'L') === side < 0 && s > o.s0 - 60 && s < o.s1 + 60);
}

/** Lateral stations (signed offsets, left negative) for sample i. */
function stations(ground: TrackGround, i: number): number[] {
  const D = ground.data;
  const w = D.halfWidth[i];
  const eL = w + Math.max(D.kerbL[i], 0.01), eR = w + Math.max(D.kerbR[i], 0.01);
  // Kerb stations trace the raised profile: foot and top of each ramp.
  const kerbPts = (e: number) => {
    const r = Math.min(KERB_RAMP, (e - w) / 3);
    return [w + r * 0.5, w + r, e - r, e - r * 0.5];
  };
  const kl = kerbPts(eL), kr = kerbPts(eR);
  // Run-off stations sit on the smoothed surface boundaries (runoff.ts), two quads per run, so surfaces meet in lines.
  const side = (r: Runoff, e: number, wall: number, open: boolean) => {
    const pts: number[] = [];
    const R = r.runs, used = r.used[i];
    let a = Math.min(wall, e);
    for (let k = 0; k < R; k++) {
      let b = k < used - 1 ? e + r.to[i * R + k] : wall;
      // Opened run-off is wide: where a neighbouring row still has a boundary here, end on it, not as a spike out to the barrier.
      if (open && k === used - 1) for (const j of [(i - 1 + ground.n) % ground.n, (i + 1) % ground.n]) if (r.used[j] > used) b = Math.min(b, e + r.to[j * R + k]);
      b = Math.max(a, Math.min(wall, b));
      pts.push(a + (b - a) / 2, b);
      a = b;
    }
    return pts;
  };
  const sl = side(ground.runoff.L, eL, D.wallL[i], isOpen(ground, i, -1)), sr = side(ground.runoff.R, eR, D.wallR[i], isOpen(ground, i, 1));
  const out: number[] = [];
  for (let k = sl.length - 1; k >= 0; k--) out.push(-sl[k]);
  out.push(-eL, ...kl.reverse().map((d) => -d), -w, -w / 2, 0, w / 2, w, ...kr, eR);
  out.push(...sr);
  return out;
}

function quadMaterial(ground: TrackGround, i: number, dMid: number): Mat {
  const D = ground.data;
  const ad = Math.abs(dMid);
  const w = D.halfWidth[i];
  if (ad <= w) return 'road';
  const left = dMid < 0;
  const edge = w + (left ? D.kerbL[i] : D.kerbR[i]);
  if (ad <= edge) return 'kerb';
  const c = String.fromCharCode(runoffCodeAt(left ? ground.runoff.L : ground.runoff.R, i, i, 0, ad - edge));
  return c === 'S' ? 'gravel' : c === 'T' ? 'runoff' : c === 'P' || c === 'Q' ? 'paint' : 'grass';
}

// Vertex normal of the centreline at sample i (right-pointing, unit).
function rightNormal(ground: TrackGround, i: number): [number, number] {
  const D = ground.data, n = ground.n;
  const a = (i - 1 + n) % n, b = (i + 1) % n;
  const tx = D.x[b] - D.x[a], tz = D.z[b] - D.z[a], l = Math.hypot(tx, tz);
  return [-tz / l, tx / l];
}

const FOLD_OVERLAP = 0.15; // m the two sides of an opened corner overlap where they meet, so no gap shows

/** Farthest offset still closer to sample i than to the rest of the corner; opened run-off would fold over itself past it. */
function foldLimit(ground: TrackGround, i: number, side: -1 | 1): number {
  const D = ground.data, n = ground.n;
  if (!isOpen(ground, i, side)) return Infinity;
  const [nx, nz] = rightNormal(ground, i);
  let lim = Infinity;
  for (let k = -90; k <= 90; k++) {
    if (Math.abs(k) < 3) continue;
    const j = (((i + k) % n) + n) % n, dx = D.x[j] - D.x[i], dz = D.z[j] - D.z[i];
    const along = (dx * nx + dz * nz) * side;
    if (along > 0.01) lim = Math.min(lim, (dx * dx + dz * dz) / (2 * along)); // equally far from both samples
  }
  return lim + FOLD_OVERLAP;
}

/** The ribbon's vertex grid and per-quad materials, shared by the mesh and the near-ground scatter. */
export interface RibbonLayout {
  rows: number; // vertex rows (n + 1: the last repeats sample 0)
  cols: number; // vertex columns
  pos: Float32Array; // rows * cols * 3, ground height (gravel not raised)
  st: Float32Array; // rows * cols signed offsets
  mat: Uint8Array; // (rows - 1) * (cols - 1) indices into MATS
  gravel: number; grass: number; // MATS indices
  gravelRaise: number;
}

export function ribbonLayout(ground: TrackGround): RibbonLayout {
  const D = ground.data, n = ground.n;
  const cols = stations(ground, 0).length;
  const rows = n + 1;
  const pos = new Float32Array(rows * cols * 3);
  const st = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const i = r % n;
    const [nx, nz] = rightNormal(ground, i);
    const s = stations(ground, i);
    const edgeL = D.halfWidth[i] + D.kerbL[i], edgeR = D.halfWidth[i] + D.kerbR[i];
    const min = -Math.max(edgeL, foldLimit(ground, i, -1)), max = Math.max(edgeR, foldLimit(ground, i, 1));
    for (let c = 0; c < cols; c++) {
      const d = Math.max(min, Math.min(max, s[c])), k = r * cols + c;
      st[k] = d;
      pos[k * 3] = D.x[i] + nx * d;
      pos[k * 3 + 1] = ground.sectionHeight(i, 0, d);
      pos[k * 3 + 2] = D.z[i] + nz * d;
    }
  }
  const mat = new Uint8Array((rows - 1) * (cols - 1));
  for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
    const k = r * cols + c;
    mat[r * (cols - 1) + c] = MATS.indexOf(quadMaterial(ground, r % n, (st[k] + st[k + 1]) / 2));
  }
  return { rows, cols, pos, st, mat, gravel: MATS.indexOf('gravel'), grass: MATS.indexOf('grass'), gravelRaise: GRAVEL_RAISE };
}

const GRAVEL = MATS.indexOf('gravel');

/**
 * Every quad gets its own vertices so it can carry aEdge: metres to each of its four sides, where that side
 * borders the other class (gravel vs not), else far. Gravel quads are raised, and a sloping lip spills each
 * gravel border onto the neighbour so the bed reads as a loose layer with an edge.
 */
function buildRibbon(ground: TrackGround, L: RibbonLayout, mats: Record<Mat, THREE.Material>): THREE.Group {
  const D = ground.data;
  const { rows, cols, pos: P, st } = L;
  const qr = rows - 1, qc = cols - 1;
  // Smooth vertex normals from the shared grid.
  const nrm = new Float32Array(rows * cols * 3);
  {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    const idx: number[] = [];
    for (let r = 0; r < qr; r++) for (let c = 0; c < qc; c++) {
      const a = r * cols + c;
      idx.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols);
    }
    g.setIndex(idx);
    g.computeVertexNormals();
    nrm.set(g.getAttribute('normal').array as Float32Array);
    g.dispose();
  }
  const uvOf = (r: number, c: number): [number, number] => {
    const d = st[r * cols + c], w = D.halfWidth[r % ground.n];
    return [Math.abs(d) <= w + 1e-6 ? (d + w) / (2 * w) : d / 6, (r * D.step) / 8];
  };
  const matAt = (r: number, c: number) => (c < 0 || c >= qc ? -1 : L.mat[(((r % qr) + qr) % qr) * qc + c]);
  const isGravel = (r: number, c: number) => matAt(r, c) === GRAVEL;
  const FAR = 99;

  const main = new Buf();
  const groups: number[][] = MATS.map(() => []);
  // Gravel goes in chunks along the lap, each a fine (near) and a coarse (far) LOD, so only beds in view and
  // near the camera pay for the tessellation.
  const chunks = new Map<number, { fine: Buf; coarse: Buf }>();
  const chunkOf = (r: number) => {
    const id = Math.floor(r / GRAVEL_CHUNK_ROWS);
    let ch = chunks.get(id);
    if (!ch) chunks.set(id, (ch = { fine: new Buf(), coarse: new Buf() }));
    return ch;
  };
  const vtx = (B: Buf, r: number, c: number, raise: number, e: number[], lipV = 0) => {
    const k = r * cols + c;
    return B.push([P[k * 3], P[k * 3 + 1] + raise, P[k * 3 + 2]], [nrm[k * 3], nrm[k * 3 + 1], nrm[k * 3 + 2]], uvOf(r, c), e, lipV);
  };
  const dist = (r0: number, c0: number, r1: number, c1: number) => {
    const a = (r0 * cols + c0) * 3, b = (r1 * cols + c1) * 3;
    return Math.hypot(P[a] - P[b], P[a + 2] - P[b + 2]);
  };
  for (let r = 0; r < qr; r++) for (let c = 0; c < qc; c++) {
    const m = L.mat[r * qc + c];
    const g = m === GRAVEL;
    // Which sides border the other class: left (c), right (c+1), back (r), front (r+1). Walls and the lap seam never do.
    const left = c > 0 && isGravel(r, c - 1) !== g;
    const right = c < qc - 1 && isGravel(r, c + 1) !== g;
    const back = isGravel(r - 1, c) !== g;
    const front = isGravel(r + 1, c) !== g;
    const wA = dist(r, c, r, c + 1), wB = dist(r + 1, c, r + 1, c + 1);
    const lA = dist(r, c, r + 1, c), lB = dist(r, c + 1, r + 1, c + 1);
    const W = (wA + wB) / 2, Ln = (lA + lB) / 2;
    const edgeAt = (u: number, v: number) => [left ? u * W : FAR, right ? (1 - u) * W : FAR, back ? v * Ln : FAR, front ? (1 - v) * Ln : FAR];
    if (!g) {
      const a = vtx(main, r, c, 0, edgeAt(0, 0)), b = vtx(main, r, c + 1, 0, edgeAt(1, 0));
      const cc = vtx(main, r + 1, c, 0, edgeAt(0, 1)), d = vtx(main, r + 1, c + 1, 0, edgeAt(1, 1));
      groups[m].push(a, b, cc, b, d, cc);
      continue;
    }
    // Gravel bed: a tessellated, lumpy layer that sits proud of its surroundings and settles to a
    // clean edge at its borders, so it shades and silhouettes as loose gravel.
    const k = [r * cols + c, r * cols + c + 1, (r + 1) * cols + c, (r + 1) * cols + c + 1];
    const [uA, vA] = uvOf(r, c), [uB] = uvOf(r, c + 1), [, vC] = uvOf(r + 1, c);
    const ch = chunkOf(r);
    for (const [B, cell] of [[ch.fine, GRAVEL_CELL], [ch.coarse, GRAVEL_CELL_FAR]] as const) {
      const nu = Math.max(1, Math.ceil(W / cell)), nv = Math.max(1, Math.ceil(Ln / cell));
      const base = B.count;
      for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
        const u = i / nu, v = j / nv;
        const wt = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
        let x = 0, y = 0, z = 0, nx = 0, ny = 0, nz = 0;
        for (let q = 0; q < 4; q++) {
          x += P[k[q] * 3] * wt[q]; y += P[k[q] * 3 + 1] * wt[q]; z += P[k[q] * 3 + 2] * wt[q];
          nx += nrm[k[q] * 3] * wt[q]; ny += nrm[k[q] * 3 + 1] * wt[q]; nz += nrm[k[q] * 3 + 2] * wt[q];
        }
        const e = edgeAt(u, v);
        const taper = Math.min(1, Math.min(...e) / 0.7);
        const amp = taper * taper * (3 - 2 * taper);
        const gx = (bedBump(x + 0.05, z) - bedBump(x - 0.05, z)) / 0.1 * amp;
        const gz = (bedBump(x, z + 0.05) - bedBump(x, z - 0.05)) / 0.1 * amp;
        const nl = Math.hypot(nx - gx, ny, nz - gz);
        B.push([x, y + GRAVEL_RAISE + bedBump(x, z) * amp, z], [(nx - gx) / nl, ny / nl, (nz - gz) / nl], [uA + (uB - uA) * u, vA + (vC - vA) * v], e, 0);
      }
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
        const a = base + j * (nu + 1) + i, b = a + 1, cc = a + nu + 1, d = cc + 1;
        B.idx.push(a, b, cc, b, d, cc);
      }
    }
    // Lip: each bordering side spills outward over the neighbour quad (its far corners give the direction).
    const sides: [number, number, number, number, number, number][] = [];
    if (left) sides.push([r, c, r + 1, c, -1, 0]);
    if (right) sides.push([r, c + 1, r + 1, c + 1, 1, 0]);
    if (back && r > 0) sides.push([r, c, r, c + 1, 0, -1]);
    if (front && r < qr - 1) sides.push([r + 1, c, r + 1, c + 1, 0, 1]);
    for (const [r0, c0, r1, c1, dc, dr] of sides) for (const B of [ch.fine, ch.coarse]) {
      const ids: number[] = [];
      for (const [rr, cc] of [[r0, c0], [r1, c1]]) {
        const kk = rr * cols + cc;
        const kn = (rr + dr) * cols + (cc + dc); // the neighbour's far corner along this row/column
        const len = Math.hypot(P[kn * 3] - P[kk * 3], P[kn * 3 + 2] - P[kk * 3 + 2]);
        const t = Math.min(GRAVEL_LIP / Math.max(len, 1e-3), 0.45);
        ids.push(vtx(B, rr, cc, GRAVEL_RAISE, [FAR, FAR, FAR, FAR], 1));
        ids.push(B.push(
          [P[kk * 3] + (P[kn * 3] - P[kk * 3]) * t, P[kk * 3 + 1] + (P[kn * 3 + 1] - P[kk * 3 + 1]) * t + 0.004, P[kk * 3 + 2] + (P[kn * 3 + 2] - P[kk * 3 + 2]) * t],
          [nrm[kk * 3], nrm[kk * 3 + 1], nrm[kk * 3 + 2]], uvOf(rr, cc), [FAR, FAR, FAR, FAR], 2));
      }
      const [i0, o0, i1, o1] = ids;
      const p = B.pos;
      const ax = p[o0 * 3] - p[i0 * 3], az = p[o0 * 3 + 2] - p[i0 * 3 + 2];
      const bx = p[i1 * 3] - p[i0 * 3], bz = p[i1 * 3 + 2] - p[i0 * 3 + 2];
      if (az * bx - ax * bz > 0) B.idx.push(i0, o0, i1, o0, o1, i1); // wind so the face points up
      else B.idx.push(i0, i1, o0, o0, i1, o1);
    }
  }
  const mesh = new THREE.Mesh(main.geometry(groups), MATS.map((m) => mats[m]));
  mesh.receiveShadow = true;
  const out = new THREE.Group();
  out.add(mesh);
  for (const { fine, coarse } of chunks.values()) {
    const lod = new THREE.LOD();
    const near = new THREE.Mesh(fine.geometry(), mats.gravel), far = new THREE.Mesh(coarse.geometry(), mats.gravel);
    near.receiveShadow = far.receiveShadow = true;
    // LOD levels measure from the object origin, so put it at the chunk centre.
    const c = near.geometry.boundingSphere!.center.clone();
    for (const m of [near, far]) { m.geometry.translate(-c.x, -c.y, -c.z); m.geometry.computeBoundingSphere(); }
    lod.position.copy(c);
    lod.addLevel(near, 0);
    lod.addLevel(far, GRAVEL_LOD_DIST + near.geometry.boundingSphere!.radius);
    out.add(lod);
  }
  return out;
}

/** Growable vertex arrays for ribbon pieces. */
class Buf {
  pos: number[] = []; normal: number[] = []; uv: number[] = []; edge: number[] = []; lip: number[] = []; idx: number[] = [];
  get count() { return this.pos.length / 3; }
  push(p: number[], n: number[], uv: number[], e: number[], lip: number): number {
    this.pos.push(...p); this.normal.push(...n); this.uv.push(...uv); this.edge.push(...e); this.lip.push(lip);
    return this.count - 1;
  }
  geometry(groups?: number[][]): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    if (groups) {
      let index: number[] = [];
      groups.forEach((g, mi) => { geo.addGroup(index.length, g.length, mi); index = index.concat(g); });
      geo.setIndex(index);
    } else geo.setIndex(this.idx);
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('aEdge', new THREE.Float32BufferAttribute(this.edge, 4));
    geo.setAttribute('aLip', new THREE.Float32BufferAttribute(this.lip, 1));
    geo.computeBoundingSphere();
    return geo;
  }
}

function buildTerrain(ground: TrackGround, grassMat: THREE.MeshStandardMaterial): THREE.Mesh {
  const T = ground.terrain;
  const w = (T.nx - 1) * T.cell, h = (T.nz - 1) * T.cell;
  const nx = Math.floor(w / TERRAIN_STEP) + 1, nz = Math.floor(h / TERRAIN_STEP) + 1;
  const pos = new Float32Array(nx * nz * 3);
  const uv = new Float32Array(nx * nz * 2);
  for (let r = 0; r < nz; r++) for (let c = 0; c < nx; c++) {
    const x = T.x0 + c * TERRAIN_STEP, z = T.z0 + r * TERRAIN_STEP;
    const tp = ground.locate(x, z);
    // Sink the terrain under the ribbon so it never pokes through the run-off.
    const insideWalls = tp && Math.abs(tp.d) < ground.wallAt(tp) + TERRAIN_STEP;
    const y = ground.height(x, z) - (insideWalls ? 0.6 : 0);
    const k = r * nx + c;
    pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
    uv[k * 2] = x / 8; uv[k * 2 + 1] = z / 8;
  }
  const index: number[] = [];
  for (let r = 0; r < nz - 1; r++) for (let c = 0; c < nx - 1; c++) {
    const a = r * nx + c;
    index.push(a, a + nx, a + 1, a + 1, a + nx, a + nx + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setIndex(index);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  // Same draped material as the grass run-off, so the two meet without a seam.
  const mesh = new THREE.Mesh(geo, grassMat);
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Flat quads painted on the track: each is [s0, s1, d0, d1] in lap distance and signed offset.
 * Far away the grid bars are far thinner than a pixel (a 24 cm bar at 100 m is ~0.07 px), and the GPU only
 * shades pixels whose centre lands inside a triangle, so a thin bar lights 0, 1 or 2 rows depending on its
 * sub-pixel position and blinks as the car moves. Here each quad is padded by PAD_PX on every side so all
 * touched pixels are shaded, and each pixel takes exactly the share of it the real (unpadded) paint covers.
 * That conserves the paint's light at any position. MSAA or TAA cost several ms per frame and still lose these.
 */
const PAD_PX = 1.5;
function buildMarkings(ground: TrackGround, quads: [number, number, number, number][], color: number): THREE.Mesh {
  const pos: number[] = [];
  const edge: number[] = []; // corner position in the quad's own metres: (0 or length, 0 or width)
  const size: number[] = []; // quad length and width, m
  const axisA: number[] = []; // unit vector along the quad (lap direction)
  const axisC: number[] = []; // unit vector across it
  const index: number[] = [];
  const at = (s: number, d: number) => {
    const p = ground.poseAt(s);
    const tp = ground.locate(p.x, p.z)!;
    const x = p.x + tp.nx * d, z = p.z + tp.nz * d;
    return new THREE.Vector3(x, ground.sectionHeight(tp.j, tp.t, tp.d + d) + 0.012, z);
  };
  for (const [s0, s1, d0, d1] of quads) {
    const b = pos.length / 3;
    const L = Math.abs(s1 - s0), Wd = Math.abs(d1 - d0);
    const c00 = at(s0, d0), c01 = at(s0, d1), c10 = at(s1, d0), c11 = at(s1, d1);
    const A = c10.clone().sub(c00).normalize(), C = c01.clone().sub(c00).normalize();
    for (const [c, u, v] of [[c00, 0, 0], [c01, 0, Wd], [c10, L, 0], [c11, L, Wd]] as const) {
      pos.push(c.x, c.y, c.z); edge.push(u, v); size.push(L, Wd); axisA.push(A.x, A.y, A.z); axisC.push(C.x, C.y, C.z);
    }
    index.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aEdge', new THREE.Float32BufferAttribute(edge, 2));
  geo.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 2));
  geo.setAttribute('aAxisA', new THREE.Float32BufferAttribute(axisA, 3));
  geo.setAttribute('aAxisC', new THREE.Float32BufferAttribute(axisC, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  geo.boundingSphere!.radius += 20; // padding grows distant quads
  const uRes = { value: new THREE.Vector2(1, 1) };
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.75, side: THREE.DoubleSide, transparent: true, depthWrite: false });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uRes = uRes;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec2 aEdge; attribute vec2 aSize; attribute vec3 aAxisA; attribute vec3 aAxisC;
        uniform vec2 uRes;
        varying vec2 vEdge; varying vec2 vSize;
        // Pixels per metre along a world direction at this point.
        float pxPerMetre(vec3 p, vec3 dir) {
          vec4 a = projectionMatrix * modelViewMatrix * vec4(p, 1.0), b = projectionMatrix * modelViewMatrix * vec4(p + dir, 1.0);
          if (a.w <= 0.0 || b.w <= 0.0) return 1e6;
          return length((b.xy / b.w - a.xy / a.w) * 0.5 * uRes);
        }`)
      .replace('#include <project_vertex>', `
        vec2 side = step(0.5 * aSize, aEdge) * 2.0 - 1.0; // -1 at the first corner, +1 at the far one
        vec2 pad = ${PAD_PX.toFixed(1)} / max(vec2(pxPerMetre(transformed, aAxisA), pxPerMetre(transformed, aAxisC)), vec2(1e-6));
        transformed += aAxisA * side.x * pad.x + aAxisC * side.y * pad.y;
        vEdge = aEdge + side * pad; // still measured from the real quad's first corner
        vSize = aSize;
        #include <project_vertex>`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vEdge;\nvarying vec2 vSize;')
      .replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
        vec2 fw = max(fwidth(vEdge), vec2(1e-6)); // metres per pixel along and across
        vec2 p = vEdge / fw, len = vSize / fw;   // in pixels
        // Exact share of this pixel's span [p - 0.5, p + 0.5] that lies on the paint [0, len], per axis.
        vec2 cov = clamp(min(p + 0.5, len) - max(p - 0.5, vec2(0.0)), 0.0, 1.0);
        diffuseColor.a *= cov.x * cov.y;`);
  };
  mat.customProgramCacheKey = () => 'track-markings-aa';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  const buf = new THREE.Vector2();
  mesh.onBeforeRender = (renderer) => { uRes.value.copy(renderer.getDrawingBufferSize(buf)); };
  return mesh;
}

/** Start/finish line and grid slots, positions measured in the aerial image. */
function buildStartAndGrid(ground: TrackGround): THREE.Mesh {
  const D = ground.data;
  const w = D.halfWidth[0];
  const quads: [number, number, number, number][] = [[D.startLine - 0.3, D.startLine + 0.3, -w, w]];
  for (const { s, d: c, width } of gridBoxes(ground)) {
    const h = width / 2;
    quads.push([s - 0.12, s + 0.12, c - h, c + h]); // front bar of the slot
    quads.push([s - 1.2, s, c - h, c - h + 0.12], [s - 1.2, s, c + h - 0.12, c + h]); // short side lines
  }
  return buildMarkings(ground, quads, 0xf2f2ea);
}

export function createTrackMesh(ground: TrackGround, renderer: THREE.WebGLRenderer): THREE.Group {
  const im = ground.data.imagery, own = sceneryOf(ground.data.id);
  const image = own ? landTexture(own) : new RetryTextureLoader().load(`${import.meta.env.BASE_URL}track/${ground.data.id}/${im.file}`);
  image.colorSpace = THREE.SRGBColorSpace;
  image.flipY = false; // row 0 is the north edge (z0)
  image.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const rect = new THREE.Vector4(im.x0, im.z0, im.width, im.height);
  const mats = materials(renderer, ground, image, rect);
  const layout = ribbonLayout(ground);
  const g = new THREE.Group();
  g.name = 'track';
  // 3D grass and stones near the camera; the game calls scatter.update(camera) every frame.
  const scatter = new GroundScatter(layout, renderer, {
    image, rect, gain: IMAGE_GAIN as [number, number, number], saturation: IMAGE_SATURATION, near: DETAIL_NEAR, far: DETAIL_FAR,
  });
  g.userData.scatter = scatter;
  // Graphics toggle: near-ground 3D detail (grass, stones, gravel parallax). The raised gravel bed stays.
  g.userData.setGroundDetail = (on: boolean) => {
    scatter.group.visible = on && own?.theme !== 'desert'; // no lawn in the desert
    (mats.gravel.userData.relief as THREE.Vector3).y = on ? GRAVEL_POM_RANGE : 0;
  };
  const addTerrain = () => { g.add(buildTerrain(ground, mats.terrain as THREE.MeshStandardMaterial)); };
  if (ground.data.street) g.userData.addTerrain = addTerrain; // the city draws its own ground; this stands in if it fails to load
  else addTerrain();
  g.add(
    buildRibbon(ground, layout, mats),
    buildStartAndGrid(ground),
    scatter.group,
  );
  if (ground.data.street) return g;
  // Flat ground to the horizon beyond the terrain tile.
  const far = new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000), new THREE.MeshStandardMaterial({ color: own ? LAND[own.theme].far : 0x48573a, roughness: 1 }));
  far.rotation.x = -Math.PI / 2;
  far.position.y = ground.terrain.heights.reduce((a, b) => Math.min(a, b), Infinity) - 3;
  g.add(far);
  return g;
}
