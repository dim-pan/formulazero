// Procedural grandstands, pit building, circuit buildings and a generic podium, at real dimensions,
// from the OSM footprints in buildings.json (scripts/track/buildings.mjs). All heights are estimates
// from reference photos unless OSM gives levels or a height.
import { dressingFor } from '../registry';
import * as THREE from 'three';
import type { TrackGround } from '@fz/sim/track/ground';
import { Builder, type Cell } from './builder';
import { facadeMaterial } from './facade';

export interface StandData {
  x: number; z: number; yaw: number; // centre and facing (toward the track), rad from +x
  len: number; depth: number; rows: number;
  base: number; // m, height of the first row above ground
  roof: 'truss' | 'flat' | null;
  steel: boolean; // temporary steel bleachers rather than a concrete terrace
  s: number; // nearest centreline sample
}
export interface BuildingData { kind: 'generic' | 'pit' | 'glass' | 'old'; h: number; poly: [number, number][] }
export interface PodiumData { x: number; z: number; len: number; wid: number; yaw: number; s: number }
export interface DressingData { stands: StandData[]; podium: PodiumData | null; buildings: BuildingData[]; attribution: string }

/** A spectator spot: feet position, facing (rad from +x, toward the track) and pose. */
export interface Seat { x: number; y: number; z: number; yaw: number; sit: boolean }

const FRONT_WALK = 1.5; // m of walkway in front of the first row
const AISLE_EVERY = 16; // m between aisles
const AISLE_WIDTH = 1.2; // m
const SEAT_PITCH = 0.55; // m per seat along a row
const CLEARANCE = 2.5; // m kept between a stand front and the wall line

const C = (hex: number) => new THREE.Color(hex);
const COL = {
  concrete: C(0xb9b5ad), concreteDark: C(0x8f8b84), steel: C(0x8c939a), plank: C(0xa6abb0),
  rail: C(0xd5d7d9), roofWhite: C(0xf4f4f2), roofGrey: C(0xa9aeb3), unit: C(0xb3b6b8), unitDark: C(0x7d8184),
};
// Seat colours seen in the photos: green, blue, yellow, red, grey.
const SEATS = [C(0x1f8a5b), C(0x2459a8), C(0xe0b21c), C(0xb52a2a), C(0x8a9097)];
// Fictional banner colourways (no brands): flag-like stripes.
const BANNERS: THREE.Color[][] = [
  [C(0x1e8c4e), C(0xf2f2f2), C(0xc8262e)], [C(0x1d4fa3), C(0xf3c623)], [C(0xc8262e), C(0xf2f2f2)],
  [C(0x222222), C(0xf3c623), C(0xc8262e)], [C(0x0f7a8a), C(0xf2f2f2)],
];

let seed = 1;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

function frame(x: number, y: number, z: number, yaw: number): THREE.Matrix4 {
  const fx = Math.cos(yaw), fz = Math.sin(yaw);
  return new THREE.Matrix4().makeBasis(new THREE.Vector3(fz, 0, -fx), new THREE.Vector3(0, 1, 0), new THREE.Vector3(fx, 0, fz))
    .setPosition(x, y, z);
}

/** Moves a stand back from the track until its front clears the wall line. */
function clearOfTrack(ground: TrackGround, s: StandData): void {
  const fx = Math.cos(s.yaw), fz = Math.sin(s.yaw);
  for (let iter = 0; iter < 4; iter++) {
    const m = frame(s.x, 0, s.z, s.yaw);
    let deficit = 0;
    for (let x = -s.len / 2; x <= s.len / 2 + 0.01; x += Math.max(2, s.len / 12)) {
      const p = new THREE.Vector3(x, 0, s.depth / 2).applyMatrix4(m);
      const tp = ground.locate(p.x, p.z);
      if (tp) deficit = Math.max(deficit, ground.wallAt(tp) + CLEARANCE - Math.abs(tp.d));
    }
    if (deficit <= 0.05) return;
    s.x -= fx * (deficit + 0.2); s.z -= fz * (deficit + 0.2);
  }
}

function groundMin(ground: TrackGround, pts: [number, number][]): number {
  let h = Infinity;
  for (const [x, z] of pts) h = Math.min(h, ground.height(x, z));
  return h;
}

/** A stand cut down to `rows` rows, keeping its front edge where it was (the stand faces the track along yaw). */
function smaller(s: StandData, rows: number): StandData {
  if (s.rows <= rows) return { ...s };
  const depth = Math.min(s.depth, FRONT_WALK + rows * 0.85), back = (s.depth - depth) / 2;
  return { ...s, rows, depth, x: s.x + Math.cos(s.yaw) * back, z: s.z + Math.sin(s.yaw) * back };
}

function stand(b: Builder, ground: TrackGround, s: StandData, seats: Seat[]): void {
  clearOfTrack(ground, s);
  const L = s.len, D = s.depth;
  const m0 = frame(s.x, 0, s.z, s.yaw);
  const corners = [[-L / 2, -D / 2], [L / 2, -D / 2], [L / 2, D / 2], [-L / 2, D / 2], [0, 0]]
    .map(([x, z]) => { const p = new THREE.Vector3(x, 0, z).applyMatrix4(m0); return [p.x, p.z] as [number, number]; });
  const y0 = groundMin(ground, corners);
  b.base = y0;
  const m = frame(s.x, y0, s.z, s.yaw);

  const rows = Math.max(2, Math.min(s.rows, Math.floor((D - FRONT_WALK) / 0.6)));
  const rd = Math.min(0.95, (D - FRONT_WALK) / rows); // tread depth
  const rise = s.steel ? rd * 0.5 : rd * 0.55;
  const zRow = (k: number) => D / 2 - FRONT_WALK - k * rd; // front edge of row k
  const yRow = (k: number) => s.base + k * rise; // tread top of row k
  const seatCol = s.roof === 'truss' ? SEATS[2] : SEATS[Math.floor(rand() * SEATS.length)];
  const small = dressingFor(ground.data.id).standRows !== null;
  const fill = small ? 0.95 : rows >= 14 ? 0.85 : 0.65; // small stands are packed

  // Aisle centres along x.
  const nAisle = Math.max(2, Math.round(L / AISLE_EVERY) + 1);
  const aisles = Array.from({ length: nAisle }, (_, i) => -L / 2 + 0.8 + (i * (L - 1.6)) / (nAisle - 1));
  const inAisle = (x: number) => aisles.some((a) => Math.abs(x - a) < AISLE_WIDTH / 2);

  // Front walkway slab and parapet with banners.
  b.box(m, 0, s.base / 2 - 0.5, D / 2 - FRONT_WALK / 2, L, s.base + 1, FRONT_WALK, s.steel ? COL.concreteDark : COL.concrete);
  b.box(m, 0, s.base + 0.5, D / 2 - 0.1, L, 1.0, 0.2, COL.concrete);
  const bw = 6;
  for (let x = -L / 2 + 0.5; x + bw <= L / 2 - 0.5; x += bw + 1 + Math.floor(rand() * 3) * bw) {
    const stripes = BANNERS[Math.floor(rand() * BANNERS.length)];
    const sw = bw / stripes.length;
    stripes.forEach((c, i) => b.box(m, x + sw * (i + 0.5), s.base + 0.35, D / 2 + 0.02, sw, 0.9, 0.04, c));
  }

  for (let k = 0; k < rows; k++) {
    const z1 = zRow(k), z0 = z1 - rd, y = yRow(k);
    if (s.steel) {
      // Plank tread and riser on a steel frame.
      b.box(m, 0, y - 0.04, (z0 + z1) / 2, L, 0.08, rd, COL.plank);
      b.box(m, 0, y - rise / 2, z1 - 0.02, L, rise, 0.04, COL.steel);
    } else {
      b.box(m, 0, (y - 1) / 2, (z0 + z1) / 2, L, y + 1, rd, COL.concrete);
    }
    // Seat rows between aisles, and half steps in the aisles.
    const sz = z0 + rd * 0.45;
    let x = -L / 2;
    for (const a of [...aisles, L / 2 + AISLE_WIDTH]) {
      const xa = a - AISLE_WIDTH / 2;
      if (xa - x > 0.6) b.box(m, (x + xa) / 2, y + 0.2, sz, xa - x, 0.4, rd * 0.45, seatCol);
      x = a + AISLE_WIDTH / 2;
      if (a < L / 2) b.box(m, a, y + rise / 4, z1 - rd / 4, AISLE_WIDTH, rise / 2, rd / 2, COL.concreteDark);
    }
    for (let xs = -L / 2 + 0.4; xs < L / 2 - 0.3; xs += SEAT_PITCH) {
      if (inAisle(xs) || rand() > fill) continue;
      const p = new THREE.Vector3(xs + (rand() - 0.5) * 0.12, y, sz + rd * 0.15).applyMatrix4(m);
      seats.push({ x: p.x, y: p.y, z: p.z, yaw: s.yaw, sit: true });
    }
  }
  const yTop = yRow(rows - 1) + rise;
  const zBack = zRow(rows - 1) - rd;

  // Back rail, and for steel stands a frame of posts and raking stringers underneath.
  b.box(m, 0, yTop + 0.55, zBack + 0.05, L, 0.06, 0.06, COL.rail);
  for (let x = -L / 2; x <= L / 2 + 0.01; x += 4) b.box(m, x, yTop + 0.3, zBack + 0.05, 0.06, 0.6, 0.06, COL.rail);
  if (s.steel) {
    const rake = Math.atan2(rise, rd);
    const run = Math.hypot(zRow(0) - zBack, yTop - s.base);
    for (let x = -L / 2 + 0.3; x <= L / 2; x += 3.5) {
      for (let k = 0; k < rows; k += 3) {
        const y = yRow(k) - 0.1;
        b.box(m, x, (y - 0.5) / 2, zRow(k) - rd / 2, 0.12, y + 0.5, 0.12, COL.steel);
      }
      const st = new THREE.Matrix4().makeRotationX(rake);
      const mm = m.clone().multiply(new THREE.Matrix4().makeTranslation(x, (s.base + yTop) / 2 - 0.2, (zRow(0) + zBack) / 2)).multiply(st);
      b.box(mm, 0, 0, 0, 0.1, 0.16, run, COL.steel);
    }
    // End stairs up the side.
    for (const sx of [-1, 1]) {
      for (let k = 0; k < rows; k += 1) b.box(m, sx * (L / 2 + 0.7), yRow(k) - rise / 2, zRow(k) - rd / 2, 1.2, 0.06, rd, COL.plank);
      b.box(m, sx * (L / 2 + 1.35), (s.base + yTop) / 2 + 0.6, (zRow(0) + zBack) / 2, 0.05, 0.05, Math.hypot(run, 0), COL.rail);
    }
  } else {
    // Solid back wall; the ends show the stepped terrace.
    b.box(m, 0, (yTop - 1) / 2, zBack - 0.15, L + 0.4, yTop + 1, 0.3, COL.concreteDark);
  }

  if (s.roof) roof(b, m, s, L, zBack, zRow(0), yTop);
}

function roof(b: Builder, m: THREE.Matrix4, s: StandData, L: number, zBack: number, zFront: number, yTop: number): void {
  const truss = s.roof === 'truss';
  const hBack = yTop + (truss ? 5 : 3.2);
  const hFront = hBack + (truss ? 2.5 : 0.8); // roof lifts toward the track
  const zEdge = zFront + 1.2;
  const span = zEdge - zBack;
  const pitch = Math.atan2(hFront - hBack, span);
  const col = truss ? COL.roofWhite : COL.roofGrey;
  // Columns at the back, roof sheet and rafters cantilevered over the seats.
  for (let x = -L / 2 + 0.5; x <= L / 2; x += 8) {
    b.box(m, x, hBack / 2 - 0.5, zBack - 0.3, 0.5, hBack + 1, 0.5, col);
    const mm = m.clone().multiply(new THREE.Matrix4().makeTranslation(x, (hBack + hFront) / 2 - (truss ? 0.9 : 0.35), (zBack + zEdge) / 2))
      .multiply(new THREE.Matrix4().makeRotationX(-pitch));
    b.box(mm, 0, 0, 0, 0.3, truss ? 1.6 : 0.5, Math.hypot(span, hFront - hBack), col, false);
    if (truss) {
      // Truss diagonals between the chords.
      for (let k = 0; k < 6; k++) {
        const zz = -span / 2 + (k + 0.5) * (span / 6);
        const d = new THREE.Matrix4().makeTranslation(0, 0, zz).multiply(new THREE.Matrix4().makeRotationX((k % 2 ? 1 : -1) * 0.6));
        b.box(mm.clone().multiply(d), 0, 0, 0, 0.12, 1.8, 0.12, col);
      }
    }
  }
  const mr = m.clone().multiply(new THREE.Matrix4().makeTranslation(0, (hBack + hFront) / 2 + 0.05, (zBack + zEdge) / 2))
    .multiply(new THREE.Matrix4().makeRotationX(-pitch));
  b.box(mr, 0, 0, 0, L + 1, 0.2, Math.hypot(span, hFront - hBack) + 0.4, col, false);
  // Back cladding under the roof.
  b.box(m, 0, (yTop + hBack) / 2 + 0.3, zBack - 0.35, L, hBack - yTop, 0.1, truss ? COL.roofWhite : COL.concreteDark);
}

function building(b: Builder, ground: TrackGround, bd: BuildingData): void {
  const poly = bd.poly;
  const y0 = groundMin(ground, poly) - 0.5;
  b.base = y0 + 0.5;
  const yRoof = y0 + 0.5 + bd.h;
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
    area += ax * bz - bx * az;
  }
  const wallCol = bd.kind === 'old' ? C(0xe2b56b) : bd.kind === 'pit' || bd.kind === 'glass' ? C(0xf2f2f0)
    : [C(0xe9e3d6), C(0xdcd2bf), C(0xf0ece4), C(0xc9c3b8)][Math.floor(rand() * 4)];
  const storey = bd.kind === 'pit' ? 3.6 : 3.2;
  const floors = Math.max(1, Math.round(bd.h / storey));
  const fh = (yRoof - y0 - 0.5) / floors;
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[area > 0 ? (i + 1) % poly.length : i];
    const [bx, bz] = poly[area > 0 ? i : (i + 1) % poly.length];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.3) continue;
    // Edges facing the track get garages on the pit building's ground floor.
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    const tp = ground.locate(mx, mz);
    const ox = -(bz - az) / len, oz = (bx - ax) / len; // outward for this winding
    const facesTrack = !!tp && (tp.nx * Math.sign(-tp.d)) * ox + (tp.nz * Math.sign(-tp.d)) * oz > 0.6;
    const tiles = Math.max(1, Math.round(len / (bd.kind === 'pit' && facesTrack ? 5 : 4)));
    for (let f = 0; f < floors; f++) {
      const ya = f === 0 ? y0 : y0 + 0.5 + f * fh, yb = y0 + 0.5 + (f + 1) * fh;
      const cell: Cell = bd.kind === 'glass' ? 3 : bd.kind === 'pit' && f === 0 && facesTrack ? 2 : len < 2.5 ? 0 : 1;
      for (let t = 0; t < tiles; t++) {
        const u0 = t / tiles, u1 = (t + 1) / tiles;
        const p0 = new THREE.Vector3(ax + (bx - ax) * u0, ya, az + (bz - az) * u0);
        const p1 = new THREE.Vector3(ax + (bx - ax) * u1, ya, az + (bz - az) * u1);
        b.quad(p0, p1, p1.clone().setY(yb), p0.clone().setY(yb), wallCol, cell);
      }
    }
  }
  const roofCol = bd.kind === 'old' ? C(0x9c5a3c) : bd.kind === 'pit' ? COL.roofWhite : C(0x6f6f6f);
  b.cap(poly.map(([x, z]) => new THREE.Vector3(x, yRoof, z)), roofCol);
  if (bd.kind !== 'pit') {
    parapet(b, poly, area > 0, yRoof, wallCol.clone().multiplyScalar(0.92));
    roofUnits(b, poly, yRoof);
  }
  if (bd.kind === 'pit') {
    // Roof terrace canopy on slim columns, as on the current pit building.
    const cx = poly.reduce((a, p) => a + p[0], 0) / poly.length, cz = poly.reduce((a, p) => a + p[1], 0) / poly.length;
    const inset = poly.map(([x, z]) => new THREE.Vector3(cx + (x - cx) * 0.96, yRoof + 4, cz + (z - cz) * 0.96));
    b.cap(inset, COL.roofWhite);
    const I = new THREE.Matrix4();
    for (let i = 0; i < inset.length; i++) {
      const p = inset[i];
      b.box(I, p.x, yRoof + 2, p.z, 0.3, 4, 0.3, COL.roofWhite);
    }
  }
}

const up = new THREE.Vector3(0, 1, 0);
/** Quad whose winding is flipped if needed so it faces dir. */
function facing(b: Builder, a: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, e: THREE.Vector3, col: THREE.Color, dir: THREE.Vector3) {
  const n = c.clone().sub(a).cross(e.clone().sub(a));
  if (n.dot(dir) >= 0) b.quad(a, c, d, e, col); else b.quad(a, e, d, c, col);
}

/** Low parapet and coping round a flat roof. */
function parapet(b: Builder, poly: [number, number][], ccw: boolean, y: number, col: THREE.Color): void {
  const H = 0.55, T = 0.25;
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.3) continue;
    // Outward normal for this winding (matches the wall loop above).
    const s = ccw ? -1 : 1;
    const out = new THREE.Vector3((-(bz - az) / len) * s, 0, ((bx - ax) / len) * s);
    const A = new THREE.Vector3(ax, y, az), B = new THREE.Vector3(bx, y, bz);
    const Ai = A.clone().addScaledVector(out, -T), Bi = B.clone().addScaledVector(out, -T);
    const top = (v: THREE.Vector3) => v.clone().setY(y + H);
    facing(b, A, B, top(B), top(A), col, out);
    facing(b, top(A), top(B), top(Bi), top(Ai), col, up);
    facing(b, Ai, Bi, top(Bi), top(Ai), col, out.clone().negate());
  }
}

function inside(poly: [number, number][], x: number, z: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

/** A few plant units and vents on bigger roofs. */
function roofUnits(b: Builder, poly: [number, number][], y: number): void {
  const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  if ((x1 - x0) * (z1 - z0) < 120) return;
  const I = new THREE.Matrix4();
  const n = 1 + Math.floor(rand() * 3);
  for (let k = 0; k < n * 4 && k < 12; k++) {
    const x = x0 + (0.2 + rand() * 0.6) * (x1 - x0), z = z0 + (0.2 + rand() * 0.6) * (z1 - z0);
    const sx = 1.2 + rand() * 1.8, sz = 1 + rand() * 1.4, sy = 0.8 + rand() * 0.9;
    if (![[x - sx, z - sz], [x + sx, z - sz], [x + sx, z + sz], [x - sx, z + sz]].every(([px, pz]) => inside(poly, px, pz))) continue;
    b.box(I, x, y + sy / 2, z, sx, sy, sz, COL.unit);
    if (rand() < 0.5) b.box(I, x + sx * 0.25, y + sy + 0.15, z, sx * 0.4, 0.3, sz * 0.5, COL.unitDark);
  }
}

/** Generic podium: a balcony on a single column, deck high above the pit wall. */
function podium(b: Builder, ground: TrackGround, p: PodiumData): void {
  const ux = Math.cos(p.yaw), uz = Math.sin(p.yaw);
  // Column at whichever end of the footprint is further from the track.
  let best = { x: p.x, z: p.z, d: -Infinity };
  for (const sgn of [-1, 1]) {
    const x = p.x + ux * sgn * (p.len / 2 - 1.5), z = p.z + uz * sgn * (p.len / 2 - 1.5);
    const tp = ground.locate(x, z);
    const d = tp ? Math.abs(tp.d) - ground.wallAt(tp) : 99;
    if (d > best.d) best = { x, z, d };
  }
  if (best.d < 1.5) {
    const tp = ground.locate(best.x, best.z)!;
    const sgn = Math.sign(tp.d);
    best.x += tp.nx * sgn * (1.5 - best.d); best.z += tp.nz * sgn * (1.5 - best.d);
  }
  const y0 = ground.height(best.x, best.z);
  b.base = y0;
  const deck = y0 + 9;
  const m = frame(p.x, 0, p.z, p.yaw);
  const I = new THREE.Matrix4();
  b.box(I, best.x, (y0 + deck) / 2 - 0.5, best.z, 2.6, deck - y0 + 1, 2.6, COL.roofWhite);
  b.box(m, 0, deck - 0.4, 0, p.wid, 0.8, p.len, COL.roofWhite); // yaw frame: local z runs along the footprint
  b.box(m, 0, deck + 0.55, p.len / 2 - 0.1, p.wid, 1.1, 0.08, C(0x9fb6c4));
  b.box(m, 0, deck + 0.55, -p.len / 2 + 0.1, p.wid, 1.1, 0.08, C(0x9fb6c4));
  // Winners' steps.
  b.box(m, 0, deck + 0.3, 0, 1.6, 0.6, 1.4, C(0x2a2a2a));
  b.box(m, 0, deck + 0.2, 1.6, 1.6, 0.4, 1.4, C(0x2a2a2a));
  b.box(m, 0, deck + 0.15, -1.6, 1.6, 0.3, 1.4, C(0x2a2a2a));
}

export function buildStructures(ground: TrackGround, data: DressingData, atlas: THREE.Texture):
  { mesh: THREE.Mesh; seats: Seat[] } {
  seed = 7;
  const b = new Builder();
  const seats: Seat[] = [];
  const cap = dressingFor(ground.data.id).standRows;
  for (const s of data.stands) stand(b, ground, cap === null ? { ...s } : smaller(s, cap), seats);
  for (const bd of data.buildings) building(b, ground, bd);
  if (data.podium) podium(b, ground, data.podium);
  const mat = facadeMaterial(atlas);
  const mesh = new THREE.Mesh(b.build(), mat);
  mesh.receiveShadow = true;
  mesh.name = 'structures';
  return { mesh, seats };
}
