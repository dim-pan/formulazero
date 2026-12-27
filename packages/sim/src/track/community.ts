// Builds a whole circuit (road, ground, scenery spots) from a community track description, in the same shape as the
// measured ones in public/track, so everything that reads a track works unchanged. Pure TS, no three.js.
import type { Theme, TrackLayout, TrackSpec } from '../trackSpec';
import { BuildingFootprints } from './buildings';
import type { Terrain, TrackData } from './data';
import { TrackGround } from './ground';
import { minCurvature } from './minCurvature.js';

export interface CommunityStand { x: number; z: number; yaw: number; len: number; depth: number; rows: number; base: number; roof: 'truss' | 'flat' | null; steel: boolean; s: number }
export interface CommunityBuilding { kind: 'pit'; h: number; poly: [number, number][] }
export interface CommunityScenery {
  /** Racing line offsets, m (+ right). */
  line: number[];
  stands: CommunityStand[];
  buildings: CommunityBuilding[];
  /** Tree spots: species index, then size, rotation and tint bytes, as in trees.bin. */
  trees: { x: number[]; z: number[]; sp: number[]; size: number[]; rot: number[]; tint: number[] };
  /** Metres before the line a hotlap starts. */
  startBefore: number;
}
export interface CommunityTrack { data: TrackData; ground: TrackGround; scenery: CommunityScenery }

interface Look {
  hills: number; // m, height of the land away from the road
  trees: number; // chance a tree spot is used
  species: number[]; // treeGen.ts SPECIES
  kerb: string[];
  geo: { lat: number; lon: number; height: number };
}
const LOOKS: Record<Theme, Look> = {
  meadow: { hills: 9, trees: 0.16, species: [0, 1, 2, 5, 5], kerb: ['#c81e1e', '#ecece4'], geo: { lat: 47, lon: 8, height: 400 } },
  forest: { hills: 14, trees: 0.8, species: [0, 0, 1, 2, 5], kerb: ['#c81e1e', '#ecece4'], geo: { lat: 50, lon: 6, height: 400 } },
  alpine: { hills: 60, trees: 0.42, species: [1, 3, 3, 0, 5], kerb: ['#1f57b8', '#ecece4'], geo: { lat: 46.8, lon: 11, height: 900 } },
  desert: { hills: 7, trees: 0.02, species: [5], kerb: ['#d97a1c', '#ecece4'], geo: { lat: 25, lon: 51, height: 20 } },
};
const CELL = 8, MARGIN = 320, RUNOFF_CELL = 2, RUNOFF_CELLS = 30;
const PITCH = 11; // m between possible tree spots

const hash = (x: number, z: number, k: number) => {
  let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(k, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const smooth = (t: number) => t * t * (3 - 2 * t);
/** Rolling value noise, -1..1, with features about `size` m across. */
export function landNoise(x: number, z: number, size: number, k: number): number {
  const fx = x / size, fz = z / size, i = Math.floor(fx), j = Math.floor(fz), u = smooth(fx - i), v = smooth(fz - j);
  const a = hash(i, j, k), b = hash(i + 1, j, k), c = hash(i, j + 1, k), d = hash(i + 1, j + 1, k);
  return ((a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v) * 2 - 1;
}

function terrainFor(L: TrackLayout, hills: number): Terrain {
  const x0 = Math.floor((Math.min(...L.x) - MARGIN) / CELL) * CELL, z0 = Math.floor((Math.min(...L.z) - MARGIN) / CELL) * CELL;
  const nx = Math.ceil((Math.max(...L.x) + MARGIN - x0) / CELL) + 1, nz = Math.ceil((Math.max(...L.z) + MARGIN - z0) / CELL) + 1;
  // Near the road the land follows it (weighted by closeness, so it blends between two parts of the lap); hills beyond.
  const heights = new Float32Array(nx * nz), every = Math.max(1, Math.round(12 / L.step));
  for (let r = 0; r < nz; r++) for (let c = 0; c < nx; c++) {
    const px = x0 + c * CELL, pz = z0 + r * CELL;
    let sum = 0, w = 0, near = Infinity;
    for (let i = 0; i < L.n; i += every) {
      const d2 = (L.x[i] - px) ** 2 + (L.z[i] - pz) ** 2, q = 1 / (d2 + 30) ** 2;
      sum += L.h[i] * q; w += q;
      if (d2 < near) near = d2;
    }
    const away = smooth(Math.min(1, Math.max(0, (Math.sqrt(near) - 45) / 220)));
    const land = landNoise(px, pz, 260, 1) * 0.7 + landNoise(px, pz, 90, 2) * 0.3 + 0.35;
    heights[r * nx + c] = sum / w - 0.25 + away * hills * land;
  }
  return { x0, z0, cell: CELL, nx, nz, heights };
}

const VERGE = 2; // cells (4 m) between the road and any loose stones or sand

/** Run-off codes outwards from the road. Gravel starts past a verge, and so does the desert's sand, which gets tarmac. */
const codes = (depth: number, kind: string, theme: Theme) => {
  const n = Math.min(RUNOFF_CELLS, Math.round(depth / RUNOFF_CELL)), verge = (theme === 'desert' ? 'T' : 'G').repeat(VERGE);
  const beyond = Math.max(0, n - VERGE);
  const run = kind === 'gravel' ? verge + (beyond >= 2 ? 'S'.repeat(beyond) : '') : n > VERGE ? 'T'.repeat(n) : theme === 'desert' ? verge : 'T'.repeat(n);
  return run.padEnd(RUNOFF_CELLS, 'G');
};

export function buildCommunityTrack(id: string, spec: TrackSpec, L: TrackLayout): CommunityTrack {
  const look = LOOKS[spec.theme], terrain = terrainFor(L, look.hills);
  const edge = (side: -1 | 1) => L.h.map((h, i) => h + L.bank[i] * side * (L.halfWidth[i] + (side < 0 ? L.kerbL[i] : L.kerbR[i])));
  const ring = <T>(k: number, f: (i: number) => T) => f(((k % L.n) + L.n) % L.n);
  // Barriers follow the ground, eased between the road edge and the land around.
  const wallH = (side: -1 | 1) => {
    const e = edge(side), wall = side < 0 ? L.wallL : L.wallR, half = 5;
    const raw = e.map((h, i) => { const over = Math.max(0, wall[i] - L.halfWidth[i] - 6); return h - Math.min(0.5, over * 0.03); });
    return raw.map((_, i) => { let s = 0; for (let k = -half; k <= half; k++) s += ring(i + k, (j) => raw[j]); return Math.round((s / (2 * half + 1)) * 1000) / 1000; });
  };
  const behind = L.startAt - 14, slots = Math.max(2, Math.min(16, Math.floor(behind / 8)));
  const data: TrackData = {
    id, name: spec.name, version: 1, attribution: ['Track made by a FormulaZero player'], length: L.length, step: L.step, baseElevation: look.geo.height, utmOrigin: [0, 0],
    runoffCell: RUNOFF_CELL, x: L.x, z: L.z, h: L.h, bank: L.bank, halfWidth: L.halfWidth, kerbL: L.kerbL, kerbR: L.kerbR, wallL: L.wallL, wallR: L.wallR,
    hWallL: wallH(-1), hWallR: wallH(1), runoffL: L.runL.map((d, i) => codes(d, L.kindL[i], spec.theme)), runoffR: L.runR.map((d, i) => codes(d, L.kindR[i], spec.theme)),
    terrain: { file: '', x0: terrain.x0, z0: terrain.z0, cell: CELL, nx: terrain.nx, nz: terrain.nz, scale: 1 },
    trees: [], startLine: 0, grid: { slots, first: 3, spacing: 8, firstSide: -1, offset: Math.min(3, L.halfWidth[0] / 2), width: 3.2 }, geo: look.geo,
    imagery: { file: '', x0: terrain.x0, z0: terrain.z0, width: (terrain.nx - 1) * CELL, height: (terrain.nz - 1) * CELL, licence: '' },
    look: { kerb: look.kerb, paint: null, cleanEdges: true },
  };
  const ground = new TrackGround(data, terrain);
  const scenery = dress(spec.theme, look, L, ground);
  data.trees = scenery.trees.x.flatMap((x, i) => [x, scenery.trees.z[i]]);
  ground.buildings = new BuildingFootprints(scenery.buildings);
  return { data, ground, scenery };
}

/** Whether a box (centre, half sizes, facing) stays `gap` m behind the barriers everywhere. */
function clears(ground: TrackGround, x: number, z: number, fx: number, fz: number, halfLen: number, halfDepth: number, gap: number): boolean {
  for (let a = -1; a <= 1; a += 0.125) for (let b = -1; b <= 1; b += 0.25) {
    const p = ground.locate(x + fz * a * halfLen + fx * b * halfDepth, z - fx * a * halfLen + fz * b * halfDepth);
    if (p && Math.abs(p.d) < ground.wallAt(p) + gap) return false;
  }
  return true;
}

function dress(theme: Theme, look: Look, L: TrackLayout, ground: TrackGround): CommunityScenery {
  const stands: CommunityStand[] = [], buildings: CommunityBuilding[] = [];
  const boxes: { x: number; z: number; r: number }[] = [];
  const infield: -1 | 1 = L.curv.reduce((a, b) => a + b, 0) > 0 ? 1 : -1;
  const spot = (s: number, side: -1 | 1, off: number) => {
    const p = ground.poseAt(s), tp = ground.locate(p.x, p.z)!, d = side * (ground.wallAt({ ...tp, d: side }) + off);
    return { x: p.x + tp.nx * d, z: p.z + tp.nz * d, fx: -side * tp.nx, fz: -side * tp.nz };
  };
  const addStand = (s: number, side: -1 | 1, len: number, rows: number, roof: CommunityStand['roof']) => {
    const depth = 1.5 + rows * 0.85;
    // Step back from the barrier until the whole stand is behind it.
    let at = spot(s, side, 4 + depth / 2), back = 0;
    while (back < 24 && !clears(ground, at.x, at.z, at.fx, at.fz, len / 2, depth / 2, 3)) at = spot(s, side, 4 + depth / 2 + (back += 4));
    if (back >= 24 || boxes.some((b) => Math.hypot(b.x - at.x, b.z - at.z) < b.r + len / 2)) return;
    stands.push({ x: at.x, z: at.z, yaw: Math.atan2(at.fz, at.fx), len, depth, rows, base: 0.8, roof, steel: roof === null, s: ((s % L.length) + L.length) % L.length });
    boxes.push({ x: at.x, z: at.z, r: len / 2 + 4 });
  };
  // Pit building on the infield side of the grid, the main stand facing it, then stands at the slowest corners.
  const pit = spot(-45, infield, 14);
  if (clears(ground, pit.x, pit.z, pit.fx, pit.fz, 38, 7, 3)) {
    const c = (a: number, b: number): [number, number] => [pit.x + pit.fz * a * 38 + pit.fx * b * 7, pit.z - pit.fx * a * 38 + pit.fz * b * 7];
    buildings.push({ kind: 'pit', h: 9, poly: [c(-1, -1), c(1, -1), c(1, 1), c(-1, 1)] });
    boxes.push({ x: pit.x, z: pit.z, r: 42 });
  }
  addStand(-50, -infield as -1 | 1, 90, 16, 'flat');
  addStand(55, -infield as -1 | 1, 70, 12, null);
  for (const c of [...L.corners].filter((c) => c.angle > 0.6).sort((a, b) => a.radius - b.radius).slice(0, 5)) addStand(c.s1 + 45, -c.dir as -1 | 1, 48, 10, null);

  // Trees in clumps, clear of the barriers and stands; thinner with distance.
  const trees: CommunityScenery['trees'] = { x: [], z: [], sp: [], size: [], rot: [], tint: [] };
  const T = ground.terrain, nx = Math.floor(((T.nx - 1) * T.cell) / PITCH), nz = Math.floor(((T.nz - 1) * T.cell) / PITCH);
  for (let r = 1; r < nz; r++) for (let c = 1; c < nx; c++) {
    const h = (k: number) => hash(c, r, k), x = T.x0 + (c + h(3) * 0.8) * PITCH, z = T.z0 + (r + h(4) * 0.8) * PITCH;
    const clump = theme === 'forest' ? 1 : 0.25 + 1.5 * Math.max(0, landNoise(x, z, 120, 5));
    if (h(6) > look.trees * clump) continue;
    const p = ground.locate(x, z);
    if (p ? Math.abs(p.d) < ground.wallAt(p) + 7 : h(7) > 0.6) continue;
    if (boxes.some((b) => Math.hypot(b.x - x, b.z - z) < b.r + 8)) continue;
    trees.x.push(Math.round(x * 10) / 10); trees.z.push(Math.round(z * 10) / 10);
    trees.sp.push(look.species[Math.floor(h(8) * look.species.length)]);
    trees.size.push(Math.floor(h(9) * 256)); trees.rot.push(Math.floor(h(10) * 256)); trees.tint.push(Math.floor(h(11) * 256));
  }
  const line = Array.from(minCurvature(L.x, L.z, L.halfWidth.map((w) => Math.max(0, w - 1.2))), (v) => Math.round(v * 100) / 100);
  // A hotlap starts before the last corner, so the timed lap begins at speed.
  const last = L.corners.reduce((a, c) => Math.max(a, c.s1), 0), into = [...L.corners].reverse().find((c) => c.s1 === last);
  const startBefore = Math.round(Math.min(L.length * 0.3, Math.max(350, Math.min(900, L.length - (into?.s0 ?? L.length) + 90))));
  return { line, stands, buildings, trees, startBefore };
}
