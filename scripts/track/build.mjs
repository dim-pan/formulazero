// Builds compact track data in public/track/<id>/ from the cached public data (see fetch.mjs).
// Output: track.json (centreline samples + per-sample cross-section) and terrain.bin (Int16 cm grid).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fromArrayBuffer } from 'geotiff';
import sharp from 'sharp';
import { ID, CACHE, circuit, area, startNode, E0, N0, local, ctrl, smooth, N, osmX, osmZ } from './centreline.mjs';
import { loadSurvey, measureWidths, measureKerbs, imageClass } from './survey.mjs';
import { cleanSurfaces, shortRunFraction, regulariseKerbs } from './clean-surfaces.mjs';
import { worldRaster } from './skysat.mjs';
import { OUT, DATA, cfg, centralMeridian, imageStale } from './config.mjs';

const RUNOFF_CELL = 2; // m per run-off classification cell
const RUNOFF_MAX = 60; // m scanned beyond the kerb
const TERRAIN_MARGIN = 450; // m of terrain kept around the circuit
const TERRAIN_CELL = 5; // m, the DTM's native resolution

const IMAGERY_CELL = cfg.imageryCell; // m per ground texture pixel
// Grid: slots alternate sides from a few metres behind the line, pole on the left (config.mjs).
const GRID = cfg.grid;
// Sections for the width report (sample ranges on the OSM sampling; generic names only).
const SECTIONS = ID !== 'brianza-park' ? [] : [
  ['start straight', 2700, 290], ['first chicane', 290, 380], ['long right-hander', 380, 760], ['second chicane', 880, 1000],
  ['paired rights', 1080, 1340], ['straight under the old banking', 1340, 1780], ['left-right-left chicane', 1780, 1990],
  ['back straight', 1990, 2380], ['long final right-hander', 2380, 2700],
];
const PAINT_CELLS = 1; // run-off cells of green paint behind a kerb (onboard frames: about 2 m)

// ---------- measurements from the aligned SkySat image ----------
const survey = await loadSurvey(E0, N0);
const widths = measureWidths(survey, osmX, osmZ, smooth);
// Move the OSM centreline onto the imaged road centre, then resample it evenly by arc length.
const shifted = Array.from({ length: N }, (_, i) => {
  const a = (i - 1 + N) % N, b = (i + 1) % N, dx = osmX[b] - osmX[a], dz = osmZ[b] - osmZ[a], l = Math.hypot(dx, dz);
  return [osmX[i] - (dz / l) * widths.offset[i], osmZ[i] + (dx / l) * widths.offset[i]];
});
const scum = [0];
for (let i = 1; i <= N; i++) scum.push(scum[i - 1] + Math.hypot(shifted[i % N][0] - shifted[i - 1][0], shifted[i % N][1] - shifted[i - 1][1]));
const length = scum[N];
const step = length / N;
let px = new Float64Array(N), pz = new Float64Array(N);
const widthAt = new Float64Array(N);
for (let i = 0, j = 0; i < N; i++) {
  const s = i * step;
  while (scum[j + 1] < s) j++;
  const t = (s - scum[j]) / (scum[j + 1] - scum[j]);
  const a = shifted[j], b = shifted[(j + 1) % N];
  px[i] = a[0] + (b[0] - a[0]) * t; pz[i] = a[1] + (b[1] - a[1]) * t;
  widthAt[i] = widths.width[j] + (widths.width[(j + 1) % N] - widths.width[j]) * t;
}

// Tangents, normals (right = (-tz, tx)) and signed curvature (+ = turning right).
const tx = new Float64Array(N), tz = new Float64Array(N), heading = new Float64Array(N);
for (let i = 0; i < N; i++) {
  const a = (i - 1 + N) % N, b = (i + 1) % N;
  const dx = px[b] - px[a], dz = pz[b] - pz[a], l = Math.hypot(dx, dz);
  tx[i] = dx / l; tz[i] = dz / l; heading[i] = Math.atan2(dz, dx);
}
const curvRaw = new Float64Array(N);
for (let i = 0; i < N; i++) {
  let dh = heading[(i + 1) % N] - heading[(i - 1 + N) % N];
  dh = Math.atan2(Math.sin(dh), Math.cos(dh));
  curvRaw[i] = dh / (2 * step);
}
const curv = smooth(curvRaw, 6);

// ---------- DTM ----------
// 5 m grid, north-up: a GeoTIFF (Lombardy) or raw Float32 rasterised from contours (fetch.mjs).
let ox, oy, DW, DH, dtm;
if (cfg.terrain === 'lombardy-dtm5') {
  const dtmBuf = readFileSync(join(CACHE, 'dtm5.tif'));
  const tiff = await fromArrayBuffer(dtmBuf.buffer.slice(dtmBuf.byteOffset, dtmBuf.byteOffset + dtmBuf.length));
  const img = await tiff.getImage();
  [ox, oy] = img.getOrigin();
  DW = img.getWidth(); DH = img.getHeight();
  dtm = (await img.readRasters())[0];
} else {
  const meta = JSON.parse(readFileSync(join(CACHE, 'dtm5.json'), 'utf8'));
  const raw = readFileSync(join(CACHE, 'dtm5.bin'));
  ox = meta.xmin; oy = meta.ymax; DW = meta.width; DH = meta.height;
  dtm = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
}
// Bilinear DTM height at local (x, z); pixel centres at origin + (c + 0.5) * 5.
function dtmAt(x, z) {
  const e = x + E0, n = -z + N0;
  const fx = Math.min(Math.max((e - ox) / 5 - 0.5, 0), DW - 1.001);
  const fy = Math.min(Math.max((oy - n) / 5 - 0.5, 0), DH - 1.001);
  const c = Math.floor(fx), r = Math.floor(fy), u = fx - c, v = fy - r;
  const at = (rr, cc) => dtm[rr * DW + cc];
  return (at(r, c) * (1 - u) + at(r, c + 1) * u) * (1 - v) + (at(r + 1, c) * (1 - u) + at(r + 1, c + 1) * u) * v;
}

// Elevation along the lap: DTM at the centreline, smoothed (25 m default, per track) to remove grid noise.
const hRaw = Float64Array.from({ length: N }, (_, i) => dtmAt(px[i], pz[i]));
const hAbs = smooth(hRaw, cfg.elevSmooth ?? 25);
const base = hAbs[0];
const hc = hAbs.map((h) => h - base);

// Crossfall from the DTM slope across the road, smoothed and limited to typical road crossfall.
const bankRaw = Float64Array.from({ length: N }, (_, i) => {
  const nx = -tz[i], nz = tx[i];
  return (dtmAt(px[i] + nx * 8, pz[i] + nz * 8) - dtmAt(px[i] - nx * 8, pz[i] - nz * 8)) / 16;
});
const bankDtm = smooth(bankRaw, 30).map((b) => Math.max(-0.025, Math.min(0.025, b)));
// On straights the 5 m DTM 8 m out samples verges and barriers, so its crossfall flips sign every 100-200 m and
// the car drifts side to side. Keep it only in corners (radius under ~400 m), level on straights, blended over ~50 m.
const curvWide = smooth(curvRaw, 40);
const cornerWeight = (k) => Math.min(1, Math.max(0, (Math.abs(k) - 1 / 1500) / (1 / 400 - 1 / 1500)));
// Config camberIntoCorner: the elevation grid is too coarse for crossfall, so a road tilted away from the corner is noise: level it.
const usable = (b, i) => !cfg.camberIntoCorner || b * curvWide[i] < 0;
const bankRoad = smooth(bankDtm.map((b, i) => (usable(b, i) ? b * cornerWeight(curvWide[i]) : 0)), 25);
// Sloping corners twist the road by grade x curvature per metre; crossfall changing at -grade x curvature cancels it.
const gradeC = Float64Array.from({ length: N }, (_, i) => (hc[(i + 1) % N] - hc[(i - 1 + N) % N]) / (2 * step));
const warpRaw = new Float64Array(N);
for (let i = 0, acc = 0; i < N; i++) { acc += -gradeC[i] * curv[i] * step; warpRaw[i] = acc; }
// The sum round the lap need not be zero: spread it evenly so the result joins up at the line.
const warpCentred = warpRaw.map((b, i) => b - (warpRaw[N - 1] * (i + 1)) / N);
// High-passed so camber returns to level: twist left over is grade x curvature smoothed over 150 m (bounded crossfall).
const warpLow = smooth(warpCentred, 150);
const bank = bankRoad.map((b, i) => Math.max(-0.08, Math.min(0.08, b + warpCentred[i] - warpLow[i])));
// Twist left under a car (3.6 m x 1.6 m wheelbase x track), mm: where the high-pass or the 8 % limit undoes the camber.
const twistMm = Float64Array.from({ length: N }, (_, i) =>
  Math.abs(gradeC[i] * curv[i] + (bank[(i + 1) % N] - bank[(i - 1 + N) % N]) / (2 * step)) * 3.6 * 1.6 * 1000);

// Half widths: measured between the outer edges of the painted edge lines.
const halfW = widthAt.map((w) => w / 2);

// Kerbs: found in the image; width per kerb from the median extent of its painted band.
const kerbFound = measureKerbs(survey, px, pz, halfW);
const kerbRuns = [];
// Red-tinted verges on straights read as kerbs in some images: keep kerb samples within 40 m of a bend tighter than kerbMaxRadius.
const nearBend = Uint8Array.from({ length: N }, (_, i) => {
  if (!cfg.kerbMaxRadius) return 1;
  for (let d = -20; d <= 20; d++) if (Math.abs(curv[(i + d + N) % N]) >= 1 / cfg.kerbMaxRadius) return 1;
  return 0;
});
const kerbOf = (key) => {
  const on = kerbFound[key].map((v, i) => v && nearBend[i]), ext = kerbFound[key + 'ext'];
  const out = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    if (!on[i] || on[(i - 1 + N) % N]) continue;
    let g = 0; while (g < N && on[(i + g) % N]) g++;
    const e = Array.from({ length: g }, (_, k) => ext[(i + k) % N]).sort((a, b) => a - b);
    // The band includes the blurred edge line (about 0.5 m at 0.8 m/px).
    const width = Math.min(2, Math.max(1, e[Math.floor(g / 2)] - 0.5));
    for (let k = 0; k < g; k++) out[(i + k) % N] = width;
    kerbRuns.push({ side: key, start: i, length: g * step, width });
  }
  return out;
};
// Kerbs the image misses under tree shade, seen in the onboard frames: [side, from m, to m, width m].
// Extent judged from the frame and the corner geometry, width the image median (estimates).
const KERBS_FROM_ONBOARD = ID !== 'brianza-park' ? [] : [
  ['R', 2190, 2290, 1.5], // inside of the first paired right (onboard frame at about 39 s)
];
const kerbRawL = kerbOf('L'), kerbRawR = kerbOf('R');
for (const [side, a, b, width] of KERBS_FROM_ONBOARD) {
  const arr = side === 'L' ? kerbRawL : kerbRawR;
  for (let i = Math.round(a / step); i <= Math.round(b / step); i++) arr[i % N] = Math.max(arr[i % N], width);
  kerbRuns.push({ side, start: Math.round(a / step), length: b - a, width, source: 'onboard frame' });
}
// Sections rebuilt after the image: a 1.5 m kerb on the inside wherever the radius is under 150 m (estimate).
const kerbEst = { L: new Uint8Array(N), R: new Uint8Array(N) };
for (let i = 0; i < N; i++) {
  if (!imageStale(i * step) || Math.abs(curv[i]) < 1 / 150) continue;
  const side = curv[i] > 0 ? 'R' : 'L', arr = side === 'R' ? kerbRawR : kerbRawL;
  arr[i] = Math.max(arr[i], 1.5);
  kerbEst[side][i] = 1;
}
for (const side of ['L', 'R']) for (let i = 0; i < N; i++) {
  const on = kerbEst[side];
  if (!on[i] || on[(i - 1 + N) % N]) continue;
  let g = 0; while (g < N && on[(i + g) % N]) g++;
  kerbRuns.push({ side, start: i, length: g * step, width: 1.5, source: 'estimate (rebuilt since the image)' });
}
// Kerb ends ramp in over a few metres so the cross-section changes smoothly along the lap.
// One kerb per corner side: merge fragments, one width each, short ramps (no long tapers).
const kerbL = regulariseKerbs(kerbRawL, step), kerbR = regulariseKerbs(kerbRawR, step);

// ---------- run-off classification and walls ----------
const polysOf = (pred) => [...area.ways.values()]
  .filter((w) => pred(w.tags) && w.nds.length > 3 && w.nds[0] === w.nds[w.nds.length - 1])
  .map((w) => w.nds.filter((n) => area.nodes.has(n)).map((n) => local(area.nodes.get(n))));
const gravelPolys = polysOf((t) => t.natural === 'sand' || t.surface === 'gravel' && t.area === 'yes');
const tarmacPolys = polysOf((t) => (t.highway === 'raceway' && t.area === 'yes') || (t['area:highway'] && t.surface === 'asphalt'));
const forestPolys = polysOf((t) => t.landuse === 'forest' || t.natural === 'wood');
const barrierLines = [...area.ways.values()]
  .filter((w) => ['wall', 'guard_rail', 'fence', 'jersey_barrier'].includes(w.tags.barrier))
  .map((w) => w.nds.filter((n) => area.nodes.has(n)).map((n) => local(area.nodes.get(n))));

function bboxOf(poly) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of poly) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
  return { x0, z0, x1, z1, poly };
}
const gravelB = gravelPolys.map(bboxOf), tarmacB = tarmacPolys.map(bboxOf), forestB = forestPolys.map(bboxOf);
function inside(list, x, z) {
  for (const b of list) {
    if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) continue;
    let c = false;
    const p = b.poly;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      if ((p[i][1] > z) !== (p[j][1] > z) && x < ((p[j][0] - p[i][0]) * (z - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
    }
    if (c) return true;
  }
  return false;
}
// Segment intersection parameter along ray a->b with segment c->d, or null.
function hit(ax, az, bx, bz, cx, cz, dx, dz) {
  const rx = bx - ax, rz = bz - az, sx = dx - cx, sz = dz - cz;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((cx - ax) * sz - (cz - az) * sx) / den;
  const u = ((cx - ax) * rz - (cz - az) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}
const barrierSegs = barrierLines.flatMap((l) => l.slice(1).map((p, k) => [l[k][0], l[k][1], p[0], p[1]]));

// Distance from a point to the centreline, ignoring samples within `skip` metres of sample i.
function otherBranchDist(i, x, z, skip) {
  let best = Infinity;
  const sk = Math.round(skip / step);
  for (let j = 0; j < N; j++) {
    const di = Math.min(Math.abs(j - i), N - Math.abs(j - i));
    if (di < sk) continue;
    const d = Math.hypot(px[j] - x, pz[j] - z) - halfW[j];
    if (d < best) best = d;
  }
  return best;
}

const CELLS = RUNOFF_MAX / RUNOFF_CELL;
const sides = [-1, 1];
const runoff = { L: [], R: [] };
const runoffHard = { L: [], R: [] }; // '1' where a cell comes from OSM or the kerb paint rule
const wallRaw = { L: new Float64Array(N), R: new Float64Array(N) };
const limits = { L: new Float64Array(N), R: new Float64Array(N) };
// Pass 1: classify every run-off cell.
for (let i = 0; i < N; i++) {
  const nx = -tz[i], nz = tx[i];
  for (const sd of sides) {
    const key = sd < 0 ? 'L' : 'R';
    const edge = halfW[i] + (sd < 0 ? kerbL[i] : kerbR[i]);
    let codes = '';
    let hardCodes = '';
    let limit = edge + RUNOFF_MAX;
    // Inside a corner, stay short of the centre of curvature so (s, d) stays unique.
    // Check +-30 m: in a chicane the next bend's centre is closer than this sample's.
    for (let k = -15; k <= 15; k++) {
      const c = curvRaw[(i + k + N) % N]; // unsmoothed: the peak curvature sets the true centre
      if (c * sd > 0) limit = Math.min(limit, 0.75 / Math.abs(c) + Math.max(0, Math.abs(k) - 5) * step * 0.5);
    }
    limits[key][i] = limit;
    for (let k = 0; k < CELLS; k++) {
      const d = edge + (k + 0.5) * RUNOFF_CELL;
      const x = px[i] + nx * sd * d, z = pz[i] + nz * sd * d;
      // OSM gravel is newer than the 2018 image (gravel traps were added since), so it wins.
      const osm = inside(gravelB, x, z) ? 'S' : inside(tarmacB, x, z) ? 'T' : null;
      let code = osm ?? imageClass(survey, x, z);
      const painted = k < PAINT_CELLS && (sd < 0 ? kerbL[i] : kerbR[i]) >= 0.5 && osm !== 'S'; // image gravel is dropped later, OSM traps are not
      if (painted) code = 'P';
      codes += code;
      hardCodes += osm || painted ? '1' : '0';
    }
    runoff[key].push(codes);
    runoffHard[key].push(hardCodes);
  }
}
// Walls are placed from the raw codes: barriers, stands and trees are all laid out against them.
// The cleaned surfaces below only change what is drawn and driven on inside those walls.
const rawRunoff = { L: runoff.L.slice(), R: runoff.R.slice() };
// Gravel traps sit at corners: image gravel counts only within 60 m of a bend tighter than 400 m.
const nearCorner = Uint8Array.from({ length: N }, (_, i) => { for (let d = -30; d <= 30; d++) if (Math.abs(curv[(i + d + N) % N]) > 1 / 400) return 1; return 0; });
// Regularise image-classified surfaces so tarmac and gravel form contiguous areas attached to the track.
for (const key of ['L', 'R']) {
  const before = shortRunFraction(runoff[key]);
  runoff[key] = cleanSurfaces(runoff[key], runoffHard[key], { imageGravel: cfg.imageGravel, gravelRows: nearCorner });
  console.log(`surfaces ${key}: runs shorter than 10 m ${(100 * before).toFixed(0)}% -> ${(100 * shortRunFraction(runoff[key])).toFixed(0)}%`);
}
// Pass 2: walls just past the run-off, short of barriers and of other parts of the lap.
for (let i = 0; i < N; i++) {
  const nx = -tz[i], nz = tx[i];
  for (const sd of sides) {
    const key = sd < 0 ? 'L' : 'R';
    const edge = halfW[i] + (sd < 0 ? kerbL[i] : kerbR[i]);
    const limit = limits[key][i];
    const codes = rawRunoff[key][i];
    let lastSpecial = 0;
    for (let k = 0; k < codes.length; k++) {
      const d = edge + (k + 0.5) * RUNOFF_CELL;
      if (codes[k] !== 'G' && d < limit && k * RUNOFF_CELL < lastSpecial + 6) lastSpecial = (k + 1) * RUNOFF_CELL;
    }
    let wall = edge + Math.max(12, lastSpecial + 4);
    const fx = px[i] + nx * sd * (edge + RUNOFF_MAX), fz = pz[i] + nz * sd * (edge + RUNOFF_MAX);
    for (const [cx, cz, dx, dz] of barrierSegs) {
      const t = hit(px[i], pz[i], fx, fz, cx, cz, dx, dz);
      if (t !== null) { const d = t * (edge + RUNOFF_MAX); if (d > edge + 3) wall = Math.min(wall, d - 0.5); }
    }
    for (let d = edge + 2; d < wall; d += 2) {
      const ob = otherBranchDist(i, px[i] + nx * sd * d, pz[i] + nz * sd * d, 150);
      if (ob < d - halfW[i]) { wall = Math.min(wall, edge + (d - edge) / 2); break; }
    }
    wallRaw[key][i] = Math.max(edge + 3, Math.min(wall, limit));
  }
}
// Config wallOpen ([side, from m, to m, offset m]): barriers held tight only by the corner's shape, moved back. Track limits
// police the cut there instead.
for (const [side, a, b, off] of cfg.wallOpen ?? []) for (let i = Math.round(a / step); i <= Math.round(b / step); i++) wallRaw[side][i] = Math.max(wallRaw[side][i], off);
// Walls follow a smooth line: local minimum over ±10 m, then smoothed.
const minFilter = (a, r) => Float64Array.from(a, (_, i) => { let m = Infinity; for (let k = -r; k <= r; k++) m = Math.min(m, a[(i + k + N) % N]); return m; });
const wall = {
  L: smooth(minFilter(wallRaw.L, 5), 6).map((w, i) => Math.max(w, halfW[i] + kerbL[i] + 3)),
  R: smooth(minFilter(wallRaw.R, 5), 6).map((w, i) => Math.max(w, halfW[i] + kerbR[i] + 3)),
};
// Config wallLine ([side, from m, to m, [[m, offset m], ...]]): where the road turns away from an escape road, offsets
// would put the barrier across it, so the barrier runs through these points instead, spread over the samples in between.
const barriers = [];
for (const [side, a, b, via] of cfg.wallLine ?? []) {
  const sd = side === 'L' ? -1 : 1, i0 = Math.round(a / step), i1 = Math.round(b / step);
  if (!(i0 >= 0 && i1 < N && i1 > i0)) throw new Error(`wallLine ${side} ${a}-${b}: must lie within the lap`);
  const at = (i, d) => [px[i] - tz[i] * sd * d, pz[i] + tx[i] * sd * d];
  const P = [at(i0, wall[side][i0]), ...via.map(([s, d]) => at(Math.round(s / step), d)), at(i1, wall[side][i1])];
  const arc = [0];
  for (let k = 1; k < P.length; k++) arc.push(arc[k - 1] + Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]));
  let line = Array.from({ length: i1 - i0 + 1 }, (_, k) => {
    const u = (k / (i1 - i0)) * arc.at(-1);
    let j = 0;
    while (j < P.length - 2 && arc[j + 1] < u) j++;
    const t = (u - arc[j]) / (arc[j + 1] - arc[j]);
    return [0, 1].map((c) => P[j][c] + (P[j + 1][c] - P[j][c]) * t);
  });
  for (let pass = 0; pass < 12; pass++) line = line.map((p, k) => (k && k < line.length - 1 ? [0, 1].map((c) => (line[k - 1][c] + 2 * p[c] + line[k + 1][c]) / 4) : p)); // round the corners
  barriers.push({ side, i0, pts: line.flat().map((v) => Math.round(v * 100) / 100) });
  // The drawn ground reaches the barrier: each sample's offset is where its normal meets the line.
  for (let i = i0 + 1; i < i1; i++) {
    const [fx, fz] = at(i, halfW[i] + RUNOFF_MAX);
    let far = Infinity;
    for (let k = 1; k < line.length; k++) {
      const t = hit(px[i], pz[i], fx, fz, ...line[k - 1], ...line[k]);
      if (t !== null) far = Math.min(far, t * (halfW[i] + RUNOFF_MAX));
    }
    wall[side][i] = Math.max(wall[side][i], far < Infinity ? far + 1 : 0);
  }
}
// Ground height at each wall from the DTM, limited to a 5 % slope from the road edge.
const hWall = {};
for (const [key, sd] of [['L', -1], ['R', 1]]) {
  const raw = Float64Array.from({ length: N }, (_, i) => {
    const nx = -tz[i], nz = tx[i], d = wall[key][i];
    return dtmAt(px[i] + nx * sd * d, pz[i] + nz * sd * d) - base;
  });
  const sm = smooth(raw, 20);
  hWall[key] = sm.map((h, i) => {
    const edge = halfW[i] + (sd < 0 ? kerbL[i] : kerbR[i]);
    const hEdge = hc[i] + bank[i] * sd * edge;
    const maxDh = 0.05 * (wall[key][i] - edge);
    return hEdge + Math.max(-maxDh, Math.min(maxDh, h - hEdge));
  });
}

// Opened run-off behind a tight corner is reached from two parts of the lap, whose own cross-sections do not meet there:
// one plane per area, fitted to the road edges round it, which both blend into (ground.ts).
const openAreas = [];
for (const [side, a, b] of cfg.wallOpen ?? []) {
  const last = openAreas.at(-1);
  if (last?.side === side && a <= last.s1) last.s1 = b; else openAreas.push({ side, s0: a, s1: b });
}
for (const o of openAreas) {
  const sd = o.side === 'L' ? -1 : 1, pts = [];
  for (let i = Math.round(o.s0 / step); i <= Math.round(o.s1 / step); i++) {
    const e = sd * (halfW[i] + (sd < 0 ? kerbL[i] : kerbR[i]));
    pts.push([px[i] - tz[i] * e, pz[i] + tx[i] * e, hc[i] + bank[i] * e]);
  }
  const [cx, cz, ch] = [0, 1, 2].map((k) => pts.reduce((t, q) => t + q[k], 0) / pts.length);
  let xx = 0, xz = 0, zz = 0, xh = 0, zh = 0;
  for (const [x, z, h] of pts) { xx += (x - cx) ** 2; xz += (x - cx) * (z - cz); zz += (z - cz) ** 2; xh += (x - cx) * (h - ch); zh += (z - cz) * (h - ch); }
  const det = xx * zz - xz * xz, gx = (xh * zz - zh * xz) / det, gz = (zh * xx - xh * xz) / det;
  o.plane = [ch - gx * cx - gz * cz, gx, gz].map((v) => Math.round(v * 1e6) / 1e6);
  console.log(`open run-off ${o.side} ${o.s0}-${o.s1} m: slope ${(Math.hypot(gx, gz) * 100).toFixed(1)} %`);
}

// ---------- terrain grid ----------
let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
for (let i = 0; i < N; i++) { minX = Math.min(minX, px[i]); maxX = Math.max(maxX, px[i]); minZ = Math.min(minZ, pz[i]); maxZ = Math.max(maxZ, pz[i]); }
const tx0 = Math.floor((minX - TERRAIN_MARGIN) / TERRAIN_CELL) * TERRAIN_CELL;
const tz0 = Math.floor((minZ - TERRAIN_MARGIN) / TERRAIN_CELL) * TERRAIN_CELL;
const tnx = Math.ceil((maxX - minX + 2 * TERRAIN_MARGIN) / TERRAIN_CELL) + 1;
const tnz = Math.ceil((maxZ - minZ + 2 * TERRAIN_MARGIN) / TERRAIN_CELL) + 1;
const terrain = new Int16Array(tnx * tnz);
// Ground texture over the terrain tile, north-up in world axes.
const imgW = Math.round(((tnx - 1) * TERRAIN_CELL) / IMAGERY_CELL), imgH = Math.round(((tnz - 1) * TERRAIN_CELL) / IMAGERY_CELL);
for (let r = 0; r < tnz; r++) for (let c = 0; c < tnx; c++) {
  terrain[r * tnx + c] = Math.round((dtmAt(tx0 + c * TERRAIN_CELL, tz0 + r * TERRAIN_CELL) - base) * 100);
}

// ---------- trees in mapped woodland, clear of the circuit ----------
let seed = 12345;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const trees = [];
const tracePts = [];
for (let i = 0; i < N; i += 5) tracePts.push([px[i], pz[i], Math.max(wall.L[i], wall.R[i])]);
for (let z = tz0; z < tz0 + tnz * TERRAIN_CELL; z += 9) for (let x = tx0; x < tx0 + tnx * TERRAIN_CELL; x += 9) {
  const jx = x + (rand() - 0.5) * 8, jz = z + (rand() - 0.5) * 8;
  if (!inside(forestB, jx, jz)) continue;
  if (tracePts.some(([cx, cz, w]) => Math.hypot(cx - jx, cz - jz) < w + 10)) continue;
  trees.push(Math.round(jx * 10) / 10, Math.round(jz * 10) / 10);
}

// ---------- write ----------
const r2 = (a) => Array.from(a, (v) => Math.round(v * 100) / 100);
const r3 = (a) => Array.from(a, (v) => Math.round(v * 1000) / 1000);
const out = {
  id: ID,
  name: cfg.name, // working name, see docs/data-sources.md
  version: 2,
  attribution: cfg.attribution,
  length: Math.round(length * 100) / 100,
  step,
  baseElevation: Math.round(base * 100) / 100,
  utmOrigin: [Math.round(E0 * 100) / 100, Math.round(N0 * 100) / 100],
  runoffCell: RUNOFF_CELL,
  x: r2(px), z: r2(pz), h: r3(hc), bank: r3(bank), halfWidth: r2(halfW),
  kerbL: r2(kerbL), kerbR: r2(kerbR), wallL: r2(wall.L), wallR: r2(wall.R),
  hWallL: r3(hWall.L), hWallR: r3(hWall.R), runoffL: runoff.L, runoffR: runoff.R,
  ...(openAreas.length ? { open: openAreas } : {}),
  ...(barriers.length ? { barriers } : {}),
  terrain: { file: 'terrain.bin', x0: tx0, z0: tz0, cell: TERRAIN_CELL, nx: tnx, nz: tnz, scale: 0.01 },
  trees,
  startLine: 0, // lap distance of the painted start/finish line (m), measured in the image
  grid: GRID,
  look: cfg.look, // omitted when the track keeps the default colours
  geo: { lat: circuit.nodes.get(startNode)[0], lon: circuit.nodes.get(startNode)[1], height: Math.round(base + cfg.geoidUndulation) },
  imagery: { file: 'ground.jpg', x0: tx0, z0: tz0, width: Math.round(imgW * IMAGERY_CELL * 100) / 100, height: Math.round(imgH * IMAGERY_CELL * 100) / 100, licence: cfg.imageryLicence },
};
// Grass blends into the aerial image with distance: tint paved, painted or bare pixels under grass cells to the image's grass.
function grassOverImage(raster) {
  const mark = new Uint8Array(imgW * imgH); // 1 grass cell, 2 any other surface (wins where branches overlap)
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N, nx = -tz[i], nz = tx[i];
    for (const [key, sd] of [['L', -1], ['R', 1]]) {
      const edge = halfW[i] + (sd < 0 ? kerbL[i] : kerbR[i]), codes = runoff[key][i];
      for (let d = 0; d < wall[key][i]; d += IMAGERY_CELL / 2) {
        const v = d < edge ? 2 : codes[Math.min(codes.length - 1, Math.floor((d - edge) / RUNOFF_CELL))] === 'G' ? 1 : 2;
        const subs = Math.ceil((step * (1 + d / 10)) / (IMAGERY_CELL / 2)); // denser on the outside of bends
        for (let f = 0; f < subs; f++) {
          const x = px[i] + ((px[j] - px[i]) * f) / subs + nx * sd * d, z = pz[i] + ((pz[j] - pz[i]) * f) / subs + nz * sd * d;
          const c = Math.floor((x - tx0) / IMAGERY_CELL), r = Math.floor((z - tz0) / IMAGERY_CELL);
          if (c >= 0 && r >= 0 && c < imgW && r < imgH) mark[r * imgW + c] = Math.max(mark[r * imgW + c], v);
        }
      }
    }
  }
  const lum = (o) => (raster[o] + raster[o + 1] + raster[o + 2]) / 3;
  // Paved, painted or bare: grey (asphalt, concrete), blue-green paint, or pale sand. Dry grass and shadows stay.
  const paved = (o) => {
    const r = raster[o], g = raster[o + 1], b = raster[o + 2];
    return (Math.max(r, g, b) - Math.min(r, g, b) < 24 && lum(o) > 60) || (b > r + 25 && g > r + 10) || lum(o) > 165;
  };
  // Reference: median colour of the grass cells that look like vegetation.
  const ref = [[], [], []];
  for (let p = 0; p < mark.length; p++) if (mark[p] === 1 && !paved(p * 3)) for (let ch = 0; ch < 3; ch++) ref[ch].push(raster[p * 3 + ch]);
  if (!ref[0].length) return;
  const g = ref.map((a) => a.sort((p, q) => p - q)[a.length >> 1]);
  const gl = (g[0] + g[1] + g[2]) / 3;
  let tinted = 0;
  for (let p = 0; p < mark.length; p++) {
    const o = p * 3;
    if (mark[p] !== 1 || !paved(o)) continue;
    const shade = Math.max(0.6, Math.min(1.4, 1 + 0.5 * (lum(o) / gl - 1)));
    for (let ch = 0; ch < 3; ch++) raster[o + ch] = Math.min(255, g[ch] * shade);
    tinted++;
  }
  console.log(`ground.jpg: ${tinted} paved or bare pixels under grass run-off tinted to rgb(${g.join(', ')})`);
}

mkdirSync(OUT, { recursive: true });
// Geodetic origin of the world frame for sky and sun placement. x/z are UTM 32N grid axes, which sit
// rotated from true east/south by the grid convergence; y = 0 is baseElevation above sea level.
const [lat0, lon0] = circuit.nodes.get(startNode);
const convergence = Math.atan(Math.tan(((lon0 - centralMeridian) * Math.PI) / 180) * Math.sin((lat0 * Math.PI) / 180));
const GEOID_UNDULATION = cfg.geoidUndulation;
writeFileSync(join(OUT, 'meta.json'), JSON.stringify({
  originLat: lat0, originLon: lon0,
  originHeightMsl: Math.round(base * 100) / 100,
  originHeight: Math.round((base + GEOID_UNDULATION) * 100) / 100,
  geoidUndulation: GEOID_UNDULATION,
  gridConvergenceDeg: Math.round(((convergence * 180) / Math.PI) * 1e4) / 1e4,
  trueNorthWorld: [-Math.sin(convergence), 0, -Math.cos(convergence)].map((v) => Math.round(v * 1e6) / 1e6),
  frame: `x east (UTM ${cfg.utm.zone}${cfg.utm.south ? 'S' : 'N'} grid), y up, z south, metres; origin = start/finish line on the centreline at y = 0`,
}, null, 2) + '\n');
writeFileSync(join(OUT, 'track.json'), JSON.stringify(out));
writeFileSync(join(OUT, 'terrain.bin'), Buffer.from(terrain.buffer));
const raster = worldRaster(survey.img, survey.A, tx0, tz0, imgW, imgH, IMAGERY_CELL);
grassOverImage(raster);
await sharp(raster, { raw: { width: imgW, height: imgH, channels: 3 } }).jpeg({ quality: 82, mozjpeg: true }).toFile(join(OUT, 'ground.jpg'));
mkdirSync(DATA, { recursive: true });
writeFileSync(join(DATA, 'survey-report.json'), JSON.stringify({
  note: 'Generated by build.mjs from the aligned aerial image. Widths are between the outer edges of the edge lines.',
  widthsMeasuredSamples: widths.measured, samples: N,
  widthBySection: SECTIONS.map(([name, a, b]) => {
    const ws = []; for (let i = a; i !== b; i = (i + 1) % N) ws.push(halfW[i] * 2);
    ws.sort((p, q) => p - q);
    return { name, from: Math.round(a * step), to: Math.round(b * step), min: +ws[0].toFixed(1), median: +ws[ws.length >> 1].toFixed(1), max: +ws[ws.length - 1].toFixed(1) };
  }),
  kerbs: kerbRuns.map((k) => ({ ...k, from: Math.round(k.start * step), length: Math.round(k.length), width: +k.width.toFixed(2) })),
  runoffShare: Object.fromEntries(['G', 'T', 'S', 'P', 'Q'].map((c) => [c, +(([...runoff.L, ...runoff.R].map((r) => r.slice(0, 8)).join('').split(c).length - 1) / (2 * N * 8)).toFixed(3)])),
}, null, 1) + '\n');

const hMin = Math.min(...hc), hMax = Math.max(...hc);
console.log(`lap ${length.toFixed(1)} m, ${N} samples, ${ctrl.length} OSM nodes`);
console.log(`elevation ${(base + hMin).toFixed(1)}..${(base + hMax).toFixed(1)} m (range ${(hMax - hMin).toFixed(1)} m), start ${base.toFixed(1)} m`);
const twistWorst = twistMm.reduce((w, v, i) => (v > twistMm[w] ? i : w), 0), twistP99 = [...twistMm].sort((a, b) => a - b)[Math.floor(N * 0.99)];
const clipped = bank.filter((b) => Math.abs(b) >= 0.08).length;
console.log(`road twist p99 ${twistP99.toFixed(1)} mm, worst ${twistMm[twistWorst].toFixed(1)} mm at ${(twistWorst * step).toFixed(0)} m; camber clipped at 8 % on ${clipped} samples`);
if (twistP99 > 6 || twistMm[twistWorst] > 20) console.warn('WARNING: road twist over the registry test limits (p99 6 mm, worst 20 mm)');
console.log(`gravel ${gravelPolys.length}, tarmac ${tarmacPolys.length}, forest ${forestPolys.length}, barriers ${barrierLines.length}, trees ${trees.length / 2}`);
console.log(`terrain ${tnx}x${tnz} @ ${TERRAIN_CELL} m, ground.jpg ${imgW}x${imgH} @ ${IMAGERY_CELL} m`);
console.log(`widths measured at ${widths.measured}/${N} samples, ${halfW.reduce((a, b) => Math.min(a, b), 99) * 2}..${halfW.reduce((a, b) => Math.max(a, b), 0) * 2} m; ${kerbRuns.length} kerbs`);
