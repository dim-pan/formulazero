// Writes public/track/<id>/outline.json: a small SVG path of the centreline and the lap length, for menu thumbnails.
// Usage: node scripts/track/outline.mjs [id ...] (default: every track folder)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const ROOT = new URL('../../public/track/', import.meta.url);
const ids = process.argv.slice(2).length ? process.argv.slice(2)
  : readdirSync(ROOT, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const SIZE = 100, PAD = 4, POINTS = 160;

for (const id of ids) {
  const t = JSON.parse(readFileSync(new URL(`${id}/track.json`, ROOT), 'utf8'));
  const n = t.x.length, step = Math.max(1, Math.floor(n / POINTS));
  // x east, z south: draw with north up (z down the page as is).
  const xs = t.x, zs = t.z;
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const k = (SIZE - 2 * PAD) / Math.max(maxX - minX, maxZ - minZ);
  const ox = (SIZE - (maxX - minX) * k) / 2, oz = (SIZE - (maxZ - minZ) * k) / 2;
  const pts = [];
  for (let i = 0; i < n; i += step) pts.push(`${((xs[i] - minX) * k + ox).toFixed(1)} ${((zs[i] - minZ) * k + oz).toFixed(1)}`);
  const d = `M${pts.join('L')}Z`;
  const start = [((xs[0] - minX) * k + ox).toFixed(1), ((zs[0] - minZ) * k + oz).toFixed(1)].map(Number);
  writeFileSync(new URL(`${id}/outline.json`, ROOT), `${JSON.stringify({ length: Math.round(t.length), viewBox: `0 0 ${SIZE} ${SIZE}`, d, start })}\n`);
  console.log(`${id}: ${pts.length} points, ${(t.length / 1000).toFixed(3)} km`);
}
