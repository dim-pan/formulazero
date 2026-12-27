// Measurements from the aligned SkySat image: road centre and width from the painted edge lines, kerbs
// from red paint just outside them, and run-off surface classes. Used by build.mjs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { classify, loadSkysat, edgeLines, sampleMap, toPixel, DATA } from './skysat.mjs';
import { CACHE, cfg, imageStale } from './config.mjs';

const WIDTH_MIN = 8, WIDTH_MAX = 16; // m, accepted line-to-line distance for one measurement
const WIDTH_CLAMP = cfg.widthClamp; // m, final band per circuit
const TEAL_RUNOFF = !!cfg.look?.paint || cfg.imagery !== 'skysat'; // painted run-off is teal or blue at the newer circuits
const LINE = 0.25; // m, painted edge line width (estimate); track limits are the lines' outer edges

const circMedian = (vals, N, r) => Float64Array.from({ length: N }, (_, i) => {
  const w = [];
  for (let k = -r; k <= r; k++) { const v = vals[(i + k + N) % N]; if (Number.isFinite(v)) w.push(v); }
  if (w.length < Math.max(3, r / 2)) return NaN;
  w.sort((a, b) => a - b);
  return w[Math.floor(w.length / 2)];
});

// Fill NaN gaps by linear interpolation around the loop.
function fillGaps(a) {
  const N = a.length, out = Float64Array.from(a);
  const known = [];
  for (let i = 0; i < N; i++) if (Number.isFinite(a[i])) known.push(i);
  if (!known.length) throw new Error('no measurements');
  for (let q = 0; q < known.length; q++) {
    const i0 = known[q], i1 = known[(q + 1) % known.length];
    const gap = (i1 - i0 + N) % N || N;
    for (let k = 1; k < gap; k++) out[(i0 + k) % N] = a[i0] + ((a[i1] - a[i0]) * k) / gap;
  }
  return out;
}

/** Sample index to lap metres along the closed polyline X, Z. */
function lapMetres(X, Z) {
  const N = X.length;
  const len = X.reduce((acc, _, i) => acc + Math.hypot(X[(i + 1) % N] - X[i], Z[(i + 1) % N] - Z[i]), 0);
  return (i) => (i * len) / N;
}

/** The aerial image and its world-to-pixel affine: fitted for SkySat (georef.mjs), exact for a map-projected orthophoto. */
export async function loadSurvey(E0, N0) {
  if (cfg.imagery === 'skysat') {
    const geo = JSON.parse(readFileSync(join(DATA, 'skysat-georef.json'), 'utf8'));
    const img = await loadSkysat();
    return { geo, A: geo.affine, cls: classify(img), img };
  }
  const meta = JSON.parse(readFileSync(join(CACHE, 'orto.json'), 'utf8'));
  const { data, info } = await sharp(join(CACHE, 'orto.jpg')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const img = { rgb: data, w: info.width, h: info.height };
  // Local x = E - E0, z = N0 - N; pixel u = (E - xmin) / cell, v = (ymax - N) / cell.
  const c = meta.cell, A = [(E0 - meta.xmin) / c, 1 / c, 0, (meta.ymax - N0) / c, 0, 1 / c];
  return { geo: meta, A, cls: classify(img), img };
}

/**
 * Width and centre offset per sample from the edge lines, smoothed along the lap.
 * Returns raw measurements too, so the build can report coverage.
 */
export function measureWidths({ A, cls }, X, Z, smooth) {
  const N = X.length;
  const rawW = new Float64Array(N).fill(NaN), rawC = new Float64Array(N).fill(NaN);
  const lapS = lapMetres(X, Z);
  for (let i = 0; i < N; i++) {
    // Rebuilt since the photo: width and centre shift are interpolated from the measured ends.
    if (imageStale(lapS(i))) continue;
    const a = (i - 1 + N) % N, b = (i + 1) % N, dx = X[b] - X[a], dz = Z[b] - Z[a], l = Math.hypot(dx, dz);
    const e = edgeLines(cls, A, X[i], Z[i], -dz / l, dx / l, { minW: WIDTH_MIN, maxW: WIDTH_MAX });
    if (!e) continue;
    rawW[i] = e.dr - e.dl + LINE;
    rawC[i] = (e.dl + e.dr) / 2;
  }
  // Reject runs that disagree with the +-100 m median by over 1.5 m (structures over the road, shadows).
  const longW = circMedian(rawW, N, 50);
  for (let i = 0; i < N; i++) if (Math.abs(rawW[i] - longW[i]) > 1.5) { rawW[i] = NaN; rawC[i] = NaN; }
  // Median over +-30 m rejects the odd wrong line pair; gaps (tree shadow, bridges) are interpolated.
  const width = smooth(fillGaps(circMedian(rawW, N, 15)), 8).map((v) => Math.min(WIDTH_CLAMP[1], Math.max(WIDTH_CLAMP[0], v)));
  const offset = smooth(fillGaps(circMedian(rawC, N, 15)), 12);
  const measured = rawW.reduce((n, v) => n + (Number.isFinite(v) ? 1 : 0), 0);
  return { width, offset, rawW, rawC, measured };
}

/** Bilinear RGB of the image at world (x, z). */
function rgbAt({ A, img }, x, z) {
  const [u, v] = toPixel(A, x, z);
  const fx = u - 0.5, fy = v - 0.5;
  if (fx < 0 || fy < 0 || fx >= img.w - 1 || fy >= img.h - 1) return null;
  const c = Math.floor(fx), q = Math.floor(fy), a = fx - c, b = fy - q;
  const out = [0, 0, 0];
  for (const [dc, dq, wt] of [[0, 0, (1 - a) * (1 - b)], [1, 0, a * (1 - b)], [0, 1, (1 - a) * b], [1, 1, a * b]]) {
    const k = ((q + dq) * img.w + c + dc) * 3;
    for (let ch = 0; ch < 3; ch++) out[ch] += img.rgb[k + ch] * wt;
  }
  return out;
}

/**
 * Kerbs: at 0.8 m/px the red and white stripes blur into a bright or red-tinted band 1-2 m wide just
 * outside the edge line (a painted line alone is narrower). Returns 0/1 per sample per side, plus the
 * measured band extent in metres.
 */
export function measureKerbs(sv, X, Z, halfW) {
  const N = X.length, STEP = 0.25;
  const ext = { L: new Float64Array(N), R: new Float64Array(N) };
  const lapS = lapMetres(X, Z);
  for (let i = 0; i < N; i++) {
    if (imageStale(lapS(i))) continue;
    const a = (i - 1 + N) % N, b = (i + 1) % N, dx = X[b] - X[a], dz = Z[b] - Z[a], l = Math.hypot(dx, dz);
    const nx = -dz / l, nz = dx / l;
    for (const [key, sd] of [['L', -1], ['R', 1]]) {
      let n = 0;
      for (let d = halfW[i] - 0.2; d <= halfW[i] + 2.6; d += STEP) {
        const c = rgbAt(sv, X[i] + nx * sd * d, Z[i] + nz * sd * d);
        if (!c) continue;
        const [r, g, bb] = c, lum = (r + g + bb) / 3, sat = Math.max(r, g, bb) - Math.min(r, g, bb);
        if ((lum > 150 && sat < 24) || (r > g + 18 && r > bb + 25 && lum > 80)) n++;
      }
      ext[key][i] = n * STEP;
    }
  }
  const out = {};
  for (const key of ['L', 'R']) {
    const e = ext[key];
    const kerb = new Float64Array(N);
    // A kerb band is wider than about 1.2 m on most samples within +-6 m.
    for (let i = 0; i < N; i++) {
      let c = 0;
      for (let k = -3; k <= 3; k++) if (e[(i + k + N) % N] >= 1.2) c++;
      kerb[i] = c >= 4 ? 1 : 0;
    }
    // Close gaps under 10 m and drop runs shorter than 10 m.
    for (let i = 0; i < N; i++) {
      if (kerb[i] || !kerb[(i - 1 + N) % N]) continue;
      let g = 0; while (g < 6 && !kerb[(i + g) % N]) g++;
      if (g < 5) for (let k = 0; k < g; k++) kerb[(i + k) % N] = 1;
    }
    for (let i = 0; i < N; i++) {
      if (!kerb[i] || kerb[(i - 1 + N) % N]) continue;
      let g = 0; while (g < N && kerb[(i + g) % N]) g++;
      if (g < 5) for (let k = 0; k < g; k++) kerb[(i + k) % N] = 0;
    }
    out[key] = kerb;
    out[key + 'ext'] = e;
  }
  return out;
}

/** Ground class at world (x, z) from the image, averaged over a 2 m cell: 'S' gravel, 'T' tarmac, 'G' grass. */
export function imageClass({ A, img }, x, z) {
  let r = 0, g = 0, b = 0, n = 0;
  for (const ox of [-0.6, 0, 0.6]) for (const oz of [-0.6, 0, 0.6]) {
    const [u, v] = toPixel(A, x + ox, z + oz);
    const c = Math.floor(u), q = Math.floor(v);
    if (c < 0 || q < 0 || c >= img.w || q >= img.h) continue;
    const k = (q * img.w + c) * 3;
    r += img.rgb[k]; g += img.rgb[k + 1]; b += img.rgb[k + 2]; n++;
  }
  if (!n) return 'G';
  r /= n; g /= n; b /= n;
  const lum = (r + g + b) / 3, sat = Math.max(r, g, b) - Math.min(r, g, b);
  if (TEAL_RUNOFF && b > r + 25 && g > r + 25) return 'P'; // teal-painted tarmac run-off
  if (g > r + 4 && g > b) return 'G'; // vegetation, including tree crowns over the verge
  if (lum > 135 && r > b + 22 && r >= g) return 'S'; // tan gravel
  if (sat < 30 && lum > 45) return 'T'; // asphalt or concrete
  return 'G';
}
