// Shared helpers for a circuit's SkySat image (Planet Labs, CC BY-SA 4.0): loading, pixel classes, sampling.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

import { CACHE, DATA, cfg } from './config.mjs';

export { CACHE, DATA };
export const SKYSAT = join(CACHE, 'skysat-2018.jpg');

export async function loadSkysat() {
  if (!existsSync(SKYSAT)) throw new Error('run `npm run track:fetch` first (skysat-2018.jpg missing)');
  const { data, info } = await sharp(SKYSAT).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { rgb: data, w: info.width, h: info.height };
}

/** Per-pixel class scores (Float32, 0..1) for dark race asphalt, grass, kerb red and white paint. */
export function classify({ rgb, w, h }) {
  const A = cfg.asphalt ?? { lo: 40, hi: 140, sat: 26 };
  const n = w * h;
  const lum = new Float32Array(n), asphalt = new Float32Array(n), red = new Float32Array(n), white = new Float32Array(n), green = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx - mn;
    lum[i] = (r + g + b) / 3;
    // Race asphalt reads as neutral grey (band per image, config.mjs); trees in shade are darker and green-tinted.
    asphalt[i] = Math.max(0, 1 - sat / A.sat) * Math.max(0, Math.min(1, (lum[i] - A.lo) / 12, (A.hi - lum[i]) / 15)) * (g > Math.max(r, b) + 4 ? 0 : 1);
    red[i] = r > 120 && r > g + 45 && r > b + 35 ? 1 : 0;
    white[i] = lum[i] > 170 && sat < 30 ? 1 : 0;
    green[i] = g > r + 6 && g > b + 4 ? 1 : 0;
  }
  return { lum, asphalt, red, white, green, w, h };
}

/** Separable box blur with radius r (pixels), repeated `passes` times (approximates a Gaussian). */
export function blur(src, w, h, r, passes = 2) {
  let a = Float32Array.from(src);
  const tmp = new Float32Array(a.length);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      let acc = 0;
      const row = y * w;
      for (let x = -r; x <= r; x++) acc += a[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = acc / (2 * r + 1);
        acc += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = acc / (2 * r + 1);
        acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
  }
  return a;
}

/** Bilinear sample of a single-channel map at pixel coordinates (u, v), pixel centres at +0.5. */
export function sampleMap(map, w, h, u, v) {
  const fx = u - 0.5, fy = v - 0.5;
  if (fx < 0 || fy < 0 || fx >= w - 1 || fy >= h - 1) return 0;
  const c = Math.floor(fx), r = Math.floor(fy), a = fx - c, b = fy - r, i = r * w + c;
  return (map[i] * (1 - a) + map[i + 1] * a) * (1 - b) + (map[i + w] * (1 - a) + map[i + w + 1] * a) * b;
}

/** World (x, z) to image pixel (u, v) with an affine [a0, a1, a2, b0, b1, b2]. */
export const toPixel = (A, x, z) => [A[0] + A[1] * x + A[2] * z, A[3] + A[4] * x + A[5] * z];

/** Inverse of an affine: image pixel (u, v) to world (x, z). */
export function invertAffine(A) {
  const det = A[1] * A[5] - A[2] * A[4];
  const i1 = A[5] / det, i2 = -A[2] / det, i4 = -A[4] / det, i5 = A[1] / det;
  return [-(i1 * A[0] + i2 * A[3]), i1, i2, -(i4 * A[0] + i5 * A[3]), i4, i5];
}

/** Weighted least squares affine from world points to pixel points. */
export function fitAffine(pairs) {
  const solve3 = (M, y) => {
    // Gaussian elimination on a 3x3 system.
    const a = M.map((r, i) => [...r, y[i]]);
    for (let c = 0; c < 3; c++) {
      let p = c;
      for (let r = c + 1; r < 3; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
      [a[c], a[p]] = [a[p], a[c]];
      for (let r = 0; r < 3; r++) if (r !== c) { const f = a[r][c] / a[c][c]; for (let k = c; k < 4; k++) a[r][k] -= f * a[c][k]; }
    }
    return a.map((r, i) => r[3] / r[i]);
  };
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], yu = [0, 0, 0], yv = [0, 0, 0];
  for (const { x, z, u, v, w = 1 } of pairs) {
    const f = [1, x, z];
    for (let i = 0; i < 3; i++) { yu[i] += w * f[i] * u; yv[i] += w * f[i] * v; for (let j = 0; j < 3; j++) M[i][j] += w * f[i] * f[j]; }
  }
  return [...solve3(M, yu), ...solve3(M, yv)];
}

/**
 * Painted edge lines across the road at a centreline point: samples luminance and asphalt score along the
 * right normal, finds narrow bright peaks, and returns the pair of lines (dl < dr) that best brackets
 * asphalt near d = 0, or null. Offsets are line centres in metres.
 */
export function edgeLines(cls, A, x, z, nx, nz, { reach = 24, step = 0.25, minW = 7, maxW = 20 } = {}) {
  const K = Math.round(reach / step);
  const L = new Float32Array(2 * K + 1), S = new Float32Array(2 * K + 1);
  for (let k = -K; k <= K; k++) {
    const [u, v] = toPixel(A, x + nx * k * step, z + nz * k * step);
    L[k + K] = sampleMap(cls.lum, cls.w, cls.h, u, v);
    S[k + K] = sampleMap(cls.asphalt, cls.w, cls.h, u, v);
  }
  const near = Math.round(1.0 / step), far = Math.round(2.2 / step);
  const peaks = [];
  for (let k = far; k < L.length - far; k++) {
    if (L[k] < L[k - 1] || L[k] < L[k + 1]) continue;
    let a = 0, b = 0;
    for (let q = near; q <= far; q++) { a += L[k - q]; b += L[k + q]; }
    a /= far - near + 1; b /= far - near + 1;
    // A line is brighter than the asphalt on its inner side; the outer side may be grass, kerb or paint.
    const prom = L[k] - Math.min(a, b);
    if (prom > 16 && L[k] > 95) peaks.push({ d: (k - K) * step, prom, k });
  }
  let best = null;
  for (let p = 0; p < peaks.length; p++) for (let q = p + 1; q < peaks.length; q++) {
    const a = peaks[p], b = peaks[q], wd = b.d - a.d;
    if (wd < minW || wd > maxW || a.d > 3 || b.d < -3) continue;
    let asph = 0, cnt = 0, inner = 0;
    for (let k = a.k + 3; k <= b.k - 3; k++) { asph += S[k]; cnt++; }
    for (const c of peaks) if (c.d > a.d + 1 && c.d < b.d - 1 && c.prom > 30) inner++;
    asph /= Math.max(1, cnt);
    const score = asph - 0.15 * inner - 0.02 * Math.abs((a.d + b.d) / 2) + 0.002 * (a.prom + b.prom);
    if (asph > 0.45 && (!best || score > best.score)) best = { dl: a.d, dr: b.d, score, asph };
  }
  return best;
}

/**
 * Resamples the image onto a world-aligned grid (row = z, col = x) starting at (x0, z0) with `cell`
 * metres per pixel. Pixels outside the photo get `fill`. Returns an RGB buffer.
 */
export function worldRaster({ rgb, w, h }, A, x0, z0, nx, nz, cell, fill = [78, 98, 60]) {
  const out = Buffer.alloc(nx * nz * 3);
  for (let r = 0; r < nz; r++) for (let c = 0; c < nx; c++) {
    const [u, v] = toPixel(A, x0 + (c + 0.5) * cell, z0 + (r + 0.5) * cell);
    const fx = u - 0.5, fy = v - 0.5, o = (r * nx + c) * 3;
    if (fx < 0 || fy < 0 || fx >= w - 1 || fy >= h - 1) { out[o] = fill[0]; out[o + 1] = fill[1]; out[o + 2] = fill[2]; continue; }
    const ci = Math.floor(fx), ri = Math.floor(fy), a = fx - ci, b = fy - ri, k = (ri * w + ci) * 3;
    for (let ch = 0; ch < 3; ch++) {
      out[o + ch] = (rgb[k + ch] * (1 - a) + rgb[k + 3 + ch] * a) * (1 - b) + (rgb[k + w * 3 + ch] * (1 - a) + rgb[k + w * 3 + 3 + ch] * a) * b;
    }
  }
  return out;
}
