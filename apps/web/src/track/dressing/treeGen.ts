// Procedural park trees: tapered branch tubes plus alpha-tested leaf cluster cards inside a species
// crown envelope. Pure geometry; materials and LOD live in trees.ts.
import * as THREE from 'three';

export interface Species {
  name: string;
  height: number; // m, mature height (estimate from typical park specimens)
  bole: number; // fraction of height that is clear trunk
  crownR: number; // m, widest crown radius
  /** Crown radius as a fraction of crownR at t = 0 (crown base) .. 1 (top). */
  shape: (t: number) => number;
  trunkR: number; // m at the base
  branches: number; // main scaffold branches
  angle: number; // deg from vertical, mid crown
  twigs: number; // sub-branches per main branch
  leaves: number; // leaf cluster cards
  card: number; // m, leaf card edge
  leafCell: number; // column in the leaf atlas
  barkCell: number; // column in the bark atlas
  tint: [number, number, number]; // leaf colour multiplier
}

const ell = (t: number) => Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2));

// Heights and crown sizes: typical mature park trees in Lombardy (estimates).
export const SPECIES: Species[] = [
  { name: 'oak', height: 24, bole: 0.2, crownR: 8.5, shape: (t) => ell(t * 0.85 + 0.15) * (1 - 0.15 * t), trunkR: 0.5, branches: 11, angle: 58, twigs: 6, leaves: 588, card: 2.4, leafCell: 0, barkCell: 0, tint: [0.92, 1, 0.9] },
  { name: 'hornbeam', height: 19, bole: 0.2, crownR: 6, shape: (t) => ell(t * 0.8 + 0.2) ** 0.8, trunkR: 0.32, branches: 12, angle: 42, twigs: 6, leaves: 532, card: 2.0, leafCell: 1, barkCell: 1, tint: [1, 1.05, 0.95] },
  { name: 'plane', height: 28, bole: 0.22, crownR: 9, shape: (t) => ell(t * 0.8 + 0.2), trunkR: 0.6, branches: 12, angle: 48, twigs: 6, leaves: 644, card: 2.6, leafCell: 2, barkCell: 2, tint: [1, 1, 0.92] },
  { name: 'poplar', height: 29, bole: 0.07, crownR: 2.8, shape: (t) => Math.min(1, t * 5) ** 0.5 * (1 - t ** 1.6) ** 0.8, trunkR: 0.42, branches: 22, angle: 18, twigs: 3, leaves: 420, card: 1.8, leafCell: 3, barkCell: 3, tint: [1.02, 1.05, 0.9] },
  { name: 'robinia', height: 20, bole: 0.28, crownR: 6.5, shape: (t) => ell(t * 0.75 + 0.25) ** 1.2, trunkR: 0.34, branches: 8, angle: 50, twigs: 5, leaves: 336, card: 2.0, leafCell: 4, barkCell: 4, tint: [1.08, 1.08, 0.85] },
  // Understory along woodland edges: hazel, young hornbeam and elder, 4-11 m.
  { name: 'shrub', height: 8, bole: 0.03, crownR: 3.8, shape: (t) => ell(t * 0.7 + 0.3) ** 0.7, trunkR: 0.1, branches: 9, angle: 55, twigs: 4, leaves: 140, card: 2.1, leafCell: 1, barkCell: 1, tint: [0.85, 0.95, 0.8] },
];

export const LEAF_CELLS = 5;
export const BARK_CELLS = 5;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

interface Builder { pos: number[]; nrm: number[]; uv: number[]; col: number[]; idx: number[] }
const builder = (): Builder => ({ pos: [], nrm: [], uv: [], col: [], idx: [] });

function toGeometry(b: Builder): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
  g.setIndex(b.idx);
  g.computeBoundingSphere();
  return g;
}

/** Tapered tube along a polyline; u wraps the bark atlas cell, v runs along the length. */
function tube(b: Builder, pts: THREE.Vector3[], radii: number[], sides: number, cell: number, ao: (p: THREE.Vector3) => number) {
  const base = b.pos.length / 3;
  const t = new THREE.Vector3(), n = new THREE.Vector3(), bn = new THREE.Vector3();
  let prevN = new THREE.Vector3(1, 0, 0);
  let v = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(i - 1, 0)], c = pts[Math.min(i + 1, pts.length - 1)];
    t.subVectors(c, a).normalize();
    // Parallel transport keeps the rings from twisting.
    n.copy(prevN).addScaledVector(t, -prevN.dot(t));
    if (n.lengthSq() < 1e-6) n.set(0, 0, 1).cross(t);
    n.normalize();
    prevN = n.clone();
    bn.crossVectors(t, n);
    if (i > 0) v += pts[i].distanceTo(pts[i - 1]) / (2 * Math.PI * Math.max(radii[i], 0.08) * 1.5);
    for (let k = 0; k <= sides; k++) {
      const ang = (k / sides) * Math.PI * 2;
      const dx = Math.cos(ang), dy = Math.sin(ang);
      const nx = n.x * dx + bn.x * dy, ny = n.y * dx + bn.y * dy, nz = n.z * dx + bn.z * dy;
      b.pos.push(pts[i].x + nx * radii[i], pts[i].y + ny * radii[i], pts[i].z + nz * radii[i]);
      b.nrm.push(nx, ny, nz);
      b.uv.push((cell + 0.02 + 0.96 * (k / sides)) / BARK_CELLS, v);
      const o = ao(pts[i]);
      b.col.push(o, o, o);
    }
  }
  for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < sides; k++) {
    const a = base + i * (sides + 1) + k, c = a + sides + 1;
    b.idx.push(a, c, a + 1, a + 1, c, c + 1);
  }
}

/** Outer cards first: they hide most inner ones from any side, so early-z skips the inner cards. */
function sortCardsOutsideIn(b: Builder, c: THREE.Vector3) {
  const n = b.idx.length / 6;
  const d = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const v = b.idx[k * 6];
    d[k] = Math.hypot(b.pos[v * 3] - c.x, (b.pos[v * 3 + 1] - c.y) * 0.7, b.pos[v * 3 + 2] - c.z);
  }
  const order = Array.from({ length: n }, (_, k) => k).sort((a, z) => d[z] - d[a]);
  const idx = b.idx.slice();
  order.forEach((k, j) => { for (let e = 0; e < 6; e++) b.idx[j * 6 + e] = idx[k * 6 + e]; });
}

export interface TreeGeometry { bark: THREE.BufferGeometry; leaves: THREE.BufferGeometry; height: number; radius: number }

/** One variant of a species, in metres, base at the origin. `lite`: no twigs, half the leaf cards at 1.4x size. */
export function buildTree(sp: Species, seed: number, lite = false): TreeGeometry {
  const r = rng(seed * 7919 + sp.leafCell * 104729 + 1);
  const bark = builder(), leaf = builder();
  const H = sp.height;
  const crown0 = H * sp.bole, crownH = H - crown0;
  const envR = (y: number) => {
    const t = (y - crown0) / crownH;
    return t < 0 || t > 1 ? 0 : sp.crownR * sp.shape(t);
  };
  const inside = (p: THREE.Vector3, s = 1) => Math.hypot(p.x, p.z) < envR(p.y) * s;
  // Ambient occlusion from the crown: darker towards the inside and the underside of the canopy.
  const ao = (p: THREE.Vector3) => {
    const t = Math.min(Math.max((p.y - crown0) / crownH, 0), 1);
    const e = envR(p.y);
    const radial = e > 0 ? Math.min(Math.hypot(p.x, p.z) / e, 1) : 0;
    return Math.min(1, 0.32 + 0.38 * radial + 0.4 * t ** 0.7);
  };
  const barkAo = (p: THREE.Vector3) => (p.y < crown0 ? 0.7 : ao(p) * 0.85);

  // Trunk: wobbling leader to about 90 % of the height.
  const trunk: THREE.Vector3[] = [];
  const trunkR: number[] = [];
  const segs = 8;
  const lean = new THREE.Vector3((r() - 0.5) * 0.06, 1, (r() - 0.5) * 0.06);
  for (let i = 0; i <= segs; i++) {
    const f = i / segs;
    const y = f * H * 0.9;
    trunk.push(new THREE.Vector3(lean.x * y + (r() - 0.5) * 0.25 * f, y, lean.z * y + (r() - 0.5) * 0.25 * f));
    trunkR.push(sp.trunkR * (1 - f * 0.88) * (i === 0 ? 1.35 : 1));
  }
  tube(bark, trunk, trunkR, 7, sp.barkCell, barkAo);
  const trunkAt = (y: number) => {
    const f = Math.min(Math.max(y / (H * 0.9), 0), 1) * segs;
    const i = Math.min(Math.floor(f), segs - 1);
    return { p: trunk[i].clone().lerp(trunk[i + 1], f - i), rad: trunkR[i] + (trunkR[i + 1] - trunkR[i]) * (f - i) };
  };

  const tips: THREE.Vector3[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  let az = r() * 6.28;
  for (let k = 0; k < sp.branches; k++) {
    const f = (k + r() * 0.8) / sp.branches;
    const y0 = crown0 + crownH * f * 0.82;
    const root = trunkAt(y0);
    az += golden + (r() - 0.5) * 0.6;
    // Lower branches spread wider, upper ones point up.
    const ang = THREE.MathUtils.degToRad(sp.angle * (1.25 - 0.6 * f) + (r() - 0.5) * 16);
    const dir = new THREE.Vector3(Math.sin(ang) * Math.cos(az), Math.cos(ang), Math.sin(ang) * Math.sin(az));
    // March to just inside the envelope.
    const p = root.p.clone();
    let len = 0;
    const step = 0.5;
    while (len < 30 && inside(p.clone().addScaledVector(dir, step), 0.88)) { p.addScaledVector(dir, step); len += step; }
    if (len < 1.2) continue;
    const pts: THREE.Vector3[] = [], rad: number[] = [];
    const r0 = Math.min(root.rad * 0.7, sp.trunkR * 0.45 * (1 - f * 0.5));
    const n = 4;
    for (let i = 0; i <= n; i++) {
      const s = i / n;
      const q = root.p.clone().addScaledVector(dir, len * s);
      q.y += Math.sin(s * Math.PI) * len * 0.08 * (r() - 0.3); // gentle arch
      pts.push(q); rad.push(r0 * (1 - s * 0.85));
    }
    tube(bark, pts, rad, lite ? 3 : 5, sp.barkCell, barkAo);
    tips.push(pts[n]);
    // Sub-branches from the outer two thirds.
    for (let j = 0; j < sp.twigs; j++) {
      const s = 0.35 + r() * 0.6;
      const a = pts[0].clone().lerp(pts[n], s);
      const d = dir.clone().add(new THREE.Vector3(r() - 0.5, r() - 0.3, r() - 0.5).multiplyScalar(1.4)).normalize();
      const q = a.clone();
      let l = 0;
      while (l < len * 0.6 && inside(q.clone().addScaledVector(d, 0.4), 0.98)) { q.addScaledVector(d, 0.4); l += 0.4; }
      if (l < 0.6) continue;
      const rr = r0 * (1 - s * 0.85) * 0.6;
      if (!lite) tube(bark, [a, a.clone().lerp(q, 0.5), q], [rr, rr * 0.6, rr * 0.25], 3, sp.barkCell, barkAo);
      tips.push(q);
    }
  }
  tips.push(trunk[segs]);

  // Leaf clusters: around branch tips and in the outer shell of the crown.
  const centre = new THREE.Vector3(0, crown0 + crownH * 0.5, 0);
  const p = new THREE.Vector3(), nrm = new THREE.Vector3(), ax = new THREE.Vector3(), ay = new THREE.Vector3();
  const count = lite ? Math.round(sp.leaves * 0.5) : sp.leaves;
  const cardScale = lite ? 1.4 : 1;
  let placed = 0, tries = 0;
  while (placed < count && tries++ < count * 40) {
    if (r() < 0.55) {
      const tp = tips[Math.floor(r() * tips.length)];
      p.set(tp.x + (r() - 0.5) * 3, tp.y + (r() - 0.4) * 2.4, tp.z + (r() - 0.5) * 3);
    } else {
      const y = crown0 + crownH * (0.05 + r() * 0.95);
      const a = r() * Math.PI * 2, rad = envR(y) * (0.55 + 0.45 * Math.sqrt(r()));
      p.set(Math.cos(a) * rad, y, Math.sin(a) * rad);
    }
    if (!inside(p, 1.02) || Math.hypot(p.x, p.z) < envR(p.y) * 0.3) continue;
    const size = sp.card * cardScale * (0.75 + r() * 0.5);
    // Random card orientation, biased towards facing up and out.
    const out = p.clone().sub(centre).normalize();
    ax.set(r() - 0.5, (r() - 0.5) * 0.6, r() - 0.5).normalize();
    nrm.copy(out).multiplyScalar(0.6).add(new THREE.Vector3(r() - 0.5, r(), r() - 0.5)).normalize();
    ax.addScaledVector(nrm, -ax.dot(nrm)).normalize();
    ay.crossVectors(nrm, ax);
    // Normals blend the card with the crown direction, so the crown shades as one volume.
    const sn = out.clone().multiplyScalar(0.75).addScaledVector(nrm, 0.25).normalize();
    const base = leaf.pos.length / 3;
    const h = size / 2;
    const flip = r() < 0.5;
    const o = ao(p) * (0.85 + r() * 0.15);
    for (const [cu, cv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      leaf.pos.push(p.x + (ax.x * cu + ay.x * cv) * h, p.y + (ax.y * cu + ay.y * cv) * h, p.z + (ax.z * cu + ay.z * cv) * h);
      leaf.nrm.push(sn.x, sn.y, sn.z);
      leaf.col.push(o, o, o);
      const u = flip ? 1 - (cu + 1) / 2 : (cu + 1) / 2;
      leaf.uv.push((sp.leafCell + u) / LEAF_CELLS, (cv + 1) / 2);
    }
    leaf.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    placed++;
  }
  sortCardsOutsideIn(leaf, centre);
  return { bark: toGeometry(bark), leaves: toGeometry(leaf), height: H, radius: sp.crownR };
}
