// Racing line for the guide, the rubber and the race driver: the minimum-curvature line on our own road, stored as a
// signed lateral offset per centreline sample (m, + right). Output: public/track/<id>/raceline.json.
// Usage: TRACK=<id> node scripts/track/raceline.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { OUT } from './config.mjs';
import { minCurvature } from '../../packages/sim/src/track/minCurvature.js';

const MARGIN = 1.2; // m from the car's centre to the white line (estimate: just over half a car)
const TOO_TIGHT = 8; // m, bends below this are solved again (racingLine.test.ts has the same limit)
const TURN_R = 12; // m, a bend the car can steer round (full lock gives about 11 m)
const SIGMA = 5; // m, the game smooths the line this much (racingLine.ts)
const REACH = 72, KNOT = 12; // m either side of a tight bend to solve again, and between the points moved

const D = JSON.parse(readFileSync(join(OUT, 'track.json'), 'utf8')), n = D.x.length, w = (i) => ((i % n) + n) % n;
const lim = D.halfWidth.map((h) => Math.max(0, h - MARGIN));
const normal = D.x.map((_, i) => {
  const tx = D.x[w(i + 1)] - D.x[w(i - 1)], tz = D.z[w(i + 1)] - D.z[w(i - 1)], l = Math.hypot(tx, tz);
  return [-tz / l, tx / l];
});
const point = (o, i) => { const j = w(i); return [D.x[j] + normal[j][0] * o[j], D.z[j] + normal[j][1] * o[j]]; };
/** Curvature (1/m) at b between points a and c, and the distance it covers. */
const bend = (a, b, c) => {
  const ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - b[0], vz = c[1] - b[1], l = (Math.hypot(ux, uz) + Math.hypot(vx, vz)) / 2;
  return [Math.abs(Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz)) / l, l];
};
/** Radius (m) at every sample of the line as the game draws it. */
function radii(o) {
  const r = Math.ceil((3 * SIGMA) / D.step), p = o.map((_, i) => {
    let x = 0, z = 0, sum = 0;
    for (let k = -r; k <= r; k++) { const g = Math.exp(-0.5 * ((k * D.step) / SIGMA) ** 2), q = point(o, i + k); x += g * q[0]; z += g * q[1]; sum += g; }
    return [x / sum, z / sum];
  });
  return p.map((b, i) => 1 / Math.max(1e-9, bend(p[w(i - 3)], b, p[w(i + 3)])[0]));
}

/** The solver's straight-line steps get stuck on the inside of a hairpin: search the real curvature round sample `mid`. */
function widen(line, mid) {
  const gap = Math.round(KNOT / D.step), half = Math.round(REACH / D.step / gap), K = 2 * half + 1, i0 = mid - half * gap;
  const held = (i, v) => Math.max(-lim[w(i)], Math.min(lim[w(i)], v));
  const build = (q) => { // smooth curve through the knots, joined to the line at both ends
    const o = line.slice(), at = (k) => (k < 0 || k >= K ? line[w(i0 + k * gap)] : q[k]);
    for (let i = i0; i <= i0 + (K - 1) * gap; i++) {
      const k = Math.floor((i - i0) / gap), t = (i - i0) / gap - k, a = at(k - 1), b = at(k), c = at(k + 1), d = at(k + 2);
      o[w(i)] = held(i, b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))));
    }
    return o;
  };
  const cost = (q) => {
    const o = build(q); let sum = 0;
    for (let i = i0 - 20; i <= i0 + (K - 1) * gap + 20; i++) {
      const [k, l] = bend(point(o, i - 3), point(o, i), point(o, i + 3));
      sum += (k * k + 60 * Math.max(0, k - 1 / TURN_R) ** 2) * l;
    }
    return sum;
  };
  let q = Array.from({ length: K }, (_, k) => line[w(i0 + k * gap)]), best = cost(q);
  for (let h = 1; h > 0.01;) { // move one knot, or three together, while it helps
    let better = false;
    for (const wide of [1, 3]) for (let k = 0; k + wide <= K; k++) for (const s of [h, -h]) {
      const p = q.map((v, m) => (m >= k && m < k + wide ? held(i0 + m * gap, v + s) : v)), c = cost(p);
      if (c < best - 1e-9) { best = c; q = p; better = true; }
    }
    if (!better) h /= 2;
  }
  return build(q);
}

let line = Array.from(minCurvature(D.x, D.z, lim));
for (let round = 0; round < 10; round++) {
  const r = radii(line), at = r.indexOf(Math.min(...r));
  if (r[at] > TOO_TIGHT) break;
  line = widen(line, at);
  console.log(`bend at ${Math.round(at * D.step)} m: ${r[at].toFixed(1)} m radius, now ${radii(line)[at].toFixed(1)} m`);
}
writeFileSync(join(OUT, 'raceline.json'), JSON.stringify({
  source: 'Minimum-curvature line solved on this centreline and road width',
  offsets: line.map((v) => Math.round(v * 100) / 100),
}));
console.log(`raceline.json: ${line.length} offsets`);
