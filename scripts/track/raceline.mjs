// Racing line for the guide, the rubber and the race driver: the minimum-curvature line on our own road, stored as a
// signed lateral offset per centreline sample (m, + right). Output: public/track/<id>/raceline.json.
// Usage: TRACK=<id> node scripts/track/raceline.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { OUT } from './config.mjs';
import { minCurvature } from '../../packages/sim/src/track/minCurvature.js';

const MARGIN = 1.2; // m from the car's centre to the white line (estimate: just over half a car)
const D = JSON.parse(readFileSync(join(OUT, 'track.json'), 'utf8'));
const line = minCurvature(D.x, D.z, D.halfWidth.map((h) => Math.max(0, h - MARGIN)));
writeFileSync(join(OUT, 'raceline.json'), JSON.stringify({
  source: 'Minimum-curvature line solved on this centreline and road width',
  offsets: Array.from(line, (v) => Math.round(v * 100) / 100),
}));
console.log(`raceline.json: ${line.length} offsets`);
