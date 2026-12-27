// Writes packages/sim/src/calibration/monzaTrack.ts from our own solved racing line. Run: node scripts/monza-line.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const DIR = 'public/track/brianza-park', STEP = 5, SIGMA = 5; // m; same smoothing as racingLine.ts
const D = JSON.parse(readFileSync(`${DIR}/track.json`, 'utf8'));
const { offsets } = JSON.parse(readFileSync(`${DIR}/raceline.json`, 'utf8'));
const n = D.x.length, w = (i) => ((i % n) + n) % n;
const r = Math.ceil((3 * SIGMA) / D.step);
const kernel = Array.from({ length: 2 * r + 1 }, (_, j) => Math.exp(-(((j - r) * D.step) ** 2) / (2 * SIGMA ** 2)));
const sum = kernel.reduce((a, b) => a + b, 0);

const raw = D.x.map((_, i) => {
  const a = w(i - 1), b = w(i + 1), tx = D.x[b] - D.x[a], tz = D.z[b] - D.z[a], l = Math.hypot(tx, tz);
  return [D.x[i] - (tz / l) * offsets[i], D.z[i] + (tx / l) * offsets[i]];
});
const pts = raw.map((_, i) => [0, 1].map((c) => kernel.reduce((a, k, j) => a + k * raw[w(i + j - r)][c], 0) / sum));

const cum = [0];
for (let i = 1; i <= n; i++) cum.push(cum[i - 1] + Math.hypot(pts[i % n][0] - pts[i - 1][0], pts[i % n][1] - pts[i - 1][1]));
const m = Math.round(cum[n] / STEP);
const out = [];
for (let k = 0, i = 0; k < m; k++) {
  const s = (k / m) * cum[n];
  while (cum[i + 1] < s) i++;
  const f = (s - cum[i]) / (cum[i + 1] - cum[i]), a = pts[i], b = pts[(i + 1) % n];
  out.push(`  [${(a[0] + f * (b[0] - a[0])).toFixed(2)}, ${(a[1] + f * (b[1] - a[1])).toFixed(2)}],`);
}
writeFileSync('packages/sim/src/calibration/monzaTrack.ts', `// Monza racing line, [x m, z m] at ~${STEP} m spacing from the start line, written by scripts/monza-line.mjs.
// Derived from brianza-park (map data (c) OpenStreetMap contributors, ODbL). Calibration only.
export const MONZA_RACELINE: readonly [number, number][] = [
${out.join('\n')}
];
`);
console.log(`${m} points, ${cum[n].toFixed(0)} m`);
