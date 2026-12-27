// Aligns the SkySat image to the OSM centreline: coarse similarity search on an asphalt map, then an
// affine fitted to the road centre found across the asphalt at every centreline sample.
// Writes scripts/track/data/skysat-georef.json. Run after `track:fetch`, before `track:build`.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadSkysat, classify, blur, sampleMap, toPixel, fitAffine, edgeLines, DATA } from './skysat.mjs';
import { CACHE, N, step, osmX, osmZ } from './centreline.mjs';
import { ID, cfg, imageStale } from './config.mjs';

const X = osmX, Z = osmZ;
const normal = (i) => {
  const a = (i - 1 + N) % N, b = (i + 1) % N, dx = X[b] - X[a], dz = Z[b] - Z[a], l = Math.hypot(dx, dz);
  return [-dz / l, dx / l];
};

const img = await loadSkysat();
const cls = classify(img);
const { w, h } = img;

// ---- coarse similarity search on a 4x downsampled, blurred asphalt map ----
const F = 4, cw = Math.floor(w / F), ch = Math.floor(h / F);
const coarse = new Float32Array(cw * ch);
for (let y = 0; y < ch * F; y++) for (let x = 0; x < cw * F; x++) coarse[Math.floor(y / F) * cw + Math.floor(x / F)] += cls.asphalt[y * w + x] / (F * F);
const cmap = blur(coarse, cw, ch, 2);
const pts = [];
for (let i = 0; i < N; i += 10) pts.push([X[i], Z[i]]);
const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
const sim = (s, th, u0, v0) => {
  const c = Math.cos(th), sn = Math.sin(th);
  return [u0 - s * (c * cx - sn * cz), s * c, -s * sn, v0 - s * (sn * cx + c * cz), s * sn, s * c];
};
const score = (A, map, mw, mh, f) => {
  let acc = 0;
  for (const [x, z] of pts) { const [u, v] = toPixel(A, x, z); acc += sampleMap(map, mw, mh, u / f, v / f); }
  return acc / pts.length;
};
// Image is roughly north-up at 0.6-1.1 m/px; search wide around that.
let best = { sc: -1 };
for (let s = 0.9; s <= 1.6; s += 0.02) for (let th = -0.08; th <= 0.08; th += 0.01) {
  for (let u0 = w * 0.3; u0 <= w * 0.7; u0 += 16) for (let v0 = h * 0.3; v0 <= h * 0.7; v0 += 16) {
    const A = sim(s, th, u0, v0);
    const sc = score(A, cmap, cw, ch, F);
    if (sc > best.sc) best = { sc, s, th, u0, v0 };
  }
}
console.log(`coarse: scale ${best.s.toFixed(3)} px/m, rotation ${(best.th * 180 / Math.PI).toFixed(2)} deg, score ${best.sc.toFixed(3)}`);
// Local refinement at full resolution on a lightly blurred map.
const fine = blur(cls.asphalt, w, h, 2);
for (const [ds, dth, dt] of [[0.01, 0.005, 8], [0.01, 0.005, 4], [0.003, 0.0015, 1], [0.001, 0.0005, 0.5]]) {
  for (let it = 0; it < 30; it++) {
    let moved = false;
    for (const [a, b, c, d] of [[ds, 0, 0, 0], [-ds, 0, 0, 0], [0, dth, 0, 0], [0, -dth, 0, 0], [0, 0, dt, 0], [0, 0, -dt, 0], [0, 0, 0, dt], [0, 0, 0, -dt]]) {
      const cand = { s: best.s + a, th: best.th + b, u0: best.u0 + c, v0: best.v0 + d };
      const sc = score(sim(cand.s, cand.th, cand.u0, cand.v0), fine, w, h, 1);
      if (sc > best.sc + 1e-6) { best = { ...cand, sc }; moved = true; }
    }
    if (!moved) break;
  }
}
let A = sim(best.s, best.th, best.u0, best.v0);
console.log(`refined similarity: scale ${best.s.toFixed(4)} px/m, rotation ${(best.th * 180 / Math.PI).toFixed(3)} deg, score ${best.sc.toFixed(3)}`);

// ---- dense road-centre matches (midpoint of the painted edge lines) and robust affine fit ----
function matches(A) {
  const out = [];
  for (let i = 0; i < N; i++) {
    const [nx, nz] = normal(i);
    const b = imageStale(i * step) ? null : edgeLines(cls, A, X[i], Z[i], nx, nz);
    if (!b) { out.push(null); continue; }
    const width = b.dr - b.dl;
    const c = (b.dl + b.dr) / 2;
    out.push({ i, c, width, nx, nz });
  }
  return out;
}
let m;
for (let it = 0; it < 8; it++) {
  m = matches(A);
  const pairs = [];
  for (const q of m) {
    if (!q) continue;
    const k = Math.abs(q.c);
    const wgt = k < 1.5 ? 1 : 1.5 / k; // Huber
    const [u, v] = toPixel(A, X[q.i] + q.nx * q.c, Z[q.i] + q.nz * q.c);
    pairs.push({ x: X[q.i], z: Z[q.i], u, v, w: wgt });
  }
  A = fitAffine(pairs);
}
m = matches(A);
const good = m.filter(Boolean);
const res = good.map((q) => Math.abs(q.c)).sort((a, b) => a - b);
const rms = Math.sqrt(good.reduce((a, q) => a + q.c * q.c, 0) / good.length);
const pct = (p) => res[Math.min(res.length - 1, Math.floor(p * res.length))];

// Named control points: the corners and straights the image is checked against (median over +-20 m).
const CONTROL = ID !== 'brianza-park' ? [] : [
  ['start/finish line', 0], ['first chicane', 320], ['long right after the first chicane', 600], ['second chicane', 930],
  ['first of the paired rights', 1128], ['second of the paired rights', 1290], ['straight under the old banking', 1470],
  ['left-right-left chicane', 1880], ['back straight', 2150], ['long final right-hander', 2414], ['start straight, south end', 2700],
]; // generic names only, see docs/data-sources.md
const control = CONTROL.map(([name, i0]) => {
  const near = good.filter((q) => Math.min(Math.abs(q.i - i0), N - Math.abs(q.i - i0)) <= 10).map((q) => q.c).sort((a, b) => a - b);
  const med = near.length ? near[Math.floor(near.length / 2)] : null;
  return { name, sample: i0, s: Math.round(i0 * step), x: X[i0], z: Z[i0], pixel: toPixel(A, X[i0], Z[i0]).map((v) => Math.round(v * 10) / 10), offset: med === null ? null : Math.round(med * 100) / 100, n: near.length };
});
const sx = Math.hypot(A[1], A[4]), sz = Math.hypot(A[2], A[5]);
const out = {
  image: `SkySat, Planet Labs, Inc., ${cfg.skysatDate ?? '22 Apr 2018'}, CC BY-SA 4.0 (Wikimedia Commons)`,
  size: [w, h],
  affine: A.map((v) => +v.toPrecision(10)),
  note: 'pixel u = a0 + a1*x + a2*z, v = a3 + a4*x + a5*z; world x east, z south, metres; pixel centres at +0.5',
  metresPerPixel: [+(1 / sx).toFixed(4), +(1 / sz).toFixed(4)],
  rotationDeg: +((Math.atan2(A[4], A[1]) * 180) / Math.PI).toFixed(3),
  shearDeg: +((Math.acos((A[1] * A[2] + A[4] * A[5]) / (sx * sz)) * 180) / Math.PI - 90).toFixed(3),
  residual: {
    what: 'cross-track offset (m) of the imaged road centre from the aligned OSM centreline',
    samples: good.length, of: N, rms: +rms.toFixed(2), median: +pct(0.5).toFixed(2), p90: +pct(0.9).toFixed(2), p95: +pct(0.95).toFixed(2),
  },
  control,
};
mkdirSync(DATA, { recursive: true });
writeFileSync(join(DATA, 'skysat-georef.json'), JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify({ ...out, control: undefined }, null, 1));
for (const c of control) console.log(`${c.name.padEnd(32)} ${String(c.offset).padStart(6)} m  (${c.n} samples)`);

// Debug: raw bands per sample for overlays (gitignored cache).
writeFileSync(join(CACHE, 'georef-bands.json'), JSON.stringify(Array.from({ length: N }, (_, i) => {
  const [nx, nz] = normal(i);
  const b = edgeLines(cls, A, X[i], Z[i], nx, nz);
  return b && [b.dl, b.dr];
})));
