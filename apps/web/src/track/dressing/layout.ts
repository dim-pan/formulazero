// Trackside layout: which barrier stands where, and where the overhead structures and props go.
// Pure TS (no three.js) so the barrier lines can be checked against collision in Vitest.
// Section choices follow the onboard reference frames (refs/monza/README.md), by lap distance s.
import { barrierLines, type Side } from '@fz/sim/track/barrierLine';
import type { TrackGround } from '@fz/sim/track/ground';

export type { Side };

export type BarrierKind = 'board' | 'banner' | 'concrete' | 'armco2' | 'armco3';

interface Section { s: number; L: BarrierKind; R: BarrierKind; fenceL: boolean; fenceR: boolean }

// Each section runs to the start of the next. Frame times in comments.
const SECTIONS: Section[] = [
  { s: 0, L: 'board', R: 'board', fenceL: true, fenceR: true }, // 004, 009: yellow boards
  { s: 600, L: 'banner', R: 'banner', fenceL: true, fenceR: true }, // 013, 017: first chicane
  { s: 820, L: 'banner', R: 'armco2', fenceL: true, fenceR: true }, // 021, 025: long right-hander
  { s: 1500, L: 'banner', R: 'banner', fenceL: true, fenceR: true }, // 029 to 045
  { s: 2700, L: 'armco2', R: 'armco2', fenceL: false, fenceR: false }, // 049: double Armco in the trees
  { s: 3100, L: 'banner', R: 'armco2', fenceL: false, fenceR: false }, // 053: under the old banking
  { s: 3300, L: 'armco2', R: 'armco2', fenceL: false, fenceR: false }, // 057
  { s: 3640, L: 'banner', R: 'banner', fenceL: true, fenceR: true }, // 061: chicane before the back straight
  { s: 3920, L: 'armco3', R: 'armco2', fenceL: false, fenceR: true }, // 065
  { s: 4300, L: 'concrete', R: 'banner', fenceL: true, fenceR: true }, // 069: white wall
  { s: 4650, L: 'armco2', R: 'armco2', fenceL: true, fenceR: true }, // 073: Armco with stands behind
  { s: 4880, L: 'banner', R: 'banner', fenceL: true, fenceR: true }, // 077: last corner
  { s: 5250, L: 'concrete', R: 'banner', fenceL: true, fenceR: true }, // 081
  { s: 5450, L: 'board', R: 'board', fenceL: true, fenceR: true }, // 085: back to the yellow boards
];

/** Tyre walls on the outside of the slow corners: [s0, s1, side]. */
export const TYRE_WALLS: [number, number, Side][] = [
  [640, 730, -1], [720, 790, 1], // first chicane
  [1850, 1930, 1], // second chicane
  [2200, 2330, -1], [2550, 2660, -1], // the two right-handers
  [3680, 3780, 1], [3780, 3870, -1], // third chicane
  [4880, 5020, -1], // last corner, outside
];
export const TYRE_DEPTH = 1.3; // m, two rows of 0.6 m stacks plus belt
const TYRE_RAMP = 10; // m over which the barrier steps back behind a tyre wall

// Barrier dimensions (m). Concrete and Armco heights from typical FIA Grade 1 circuit practice.
export const DIM = {
  wallH: { board: 1.05, banner: 1.05, concrete: 1.5 } as Record<string, number>,
  wallTop: 0.3, wallBase: 0.5, // section widths, track face at the barrier line
  railH: 0.31, railDepth: 0.085, // W-beam profile
  rails2: [0.55, 0.86], rails3: [0.55, 0.86, 1.17], // rail centre heights
  postEvery: 2, // m, matches the 2 m sample step
  fenceH: 4.0, fenceLean: 0.6, fenceEvery: 4, // catch fence above barrier base, top leans toward the track
  boardLen: 3.7, // ad board length; board height follows the wall
};

export const sectionAt = (s: number): Section => {
  let cur = SECTIONS[0];
  for (const sec of SECTIONS) if (s >= sec.s) cur = sec;
  return cur;
};
type Street = { tunnel: [number, number] } | undefined; // track.json street
const inTunnel = (s: number, t: NonNullable<Street>) => s > t.tunnel[0] && s < t.tunnel[1];
/** Street circuits: three-rail Armco with stretches of advertising, catch fence all round, a bare concrete wall in the tunnel. */
export const kindAt = (s: number, side: Side, street?: Street): BarrierKind => (street ? (inTunnel(s, street) ? 'concrete' : (Math.floor(s / 90) * 7 + side) % 5 < 2 ? 'banner' : 'armco3') : side < 0 ? sectionAt(s).L : sectionAt(s).R);
export const fenceAt = (s: number, side: Side, street?: Street): boolean => (street ? !inTunnel(s, street) : side < 0 ? sectionAt(s).fenceL : sectionAt(s).fenceR);
export const isWall = (k: BarrierKind) => k === 'board' || k === 'banner' || k === 'concrete';

/** 0..1, how far the tyre wall sits in front of the barrier at s on this side. */
export function tyreAt(s: number, side: Side, street?: Street): number {
  if (street) return 0;
  let w = 0;
  for (const [a, b, sd] of TYRE_WALLS) {
    if (sd !== side) continue;
    const v = Math.min((s - a + TYRE_RAMP) / TYRE_RAMP, (b + TYRE_RAMP - s) / TYRE_RAMP);
    w = Math.max(w, Math.min(1, Math.max(0, v)));
  }
  return w;
}

export interface LinePoint {
  x: number; z: number; y: number; // on the collision line, y = ground at the line
  ox: number; oz: number; // unit outward (away from the track)
  tx: number; tz: number; // unit forward
  s: number;
}

/**
 * The barrier line on one side at sample i (BarrierLines, which collideWalls uses).
 * Every barrier or tyre wall puts its track face exactly here.
 */
export function linePoint(ground: TrackGround, side: Side, i: number): LinePoint {
  const D = ground.data;
  const [nx, nz] = barrierLines(ground).normal(side, i);
  const d = side * (side < 0 ? D.wallL[i] : D.wallR[i]);
  const [x, z] = barrierLines(ground).point(side, i);
  const own = D.barriers?.some((b) => (b.side === 'L') === side < 0 && i >= b.i0 && i < b.i0 + b.pts.length / 2);
  return {
    x, z, y: own ? ground.height(x, z) : ground.sectionHeight(i, 0, d),
    ox: nx * side, oz: nz * side, tx: nz, tz: -nx, s: i * D.step,
  };
}

// Ad atlas: 2 columns x 8 rows of 1024x256 tiles (public/dressing/ads.webp, drawn by pack-atlas.py: @builtbydimi boards).
export const AD_ATLAS = { cols: 2, rows: 8 };
export const AD_SLOTS = {
  // One @builtbydimi board (0, 2, 4, 6, 15) in three; the rest are parodies.
  yellow: [0, 3, 5],
  banner: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 14, 15],
  distance: 12, // 150 / 100 / 50 / blank, four 256x256 squares
  chevron: 13,
};
