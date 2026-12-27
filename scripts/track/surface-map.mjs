// Top-down map of the run-off codes (grass, tarmac, gravel, paint) out to the walls, 1 m per pixel.
// node scripts/track/surface-map.mjs public/track/<id> out.png [--photo]  (--photo: half-transparent over ground.jpg)
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
const [dir, out] = process.argv.slice(2);
const photo = process.argv.includes('--photo');
const d = JSON.parse(readFileSync(`${dir}/track.json`));
const N = d.x.length;
let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
for (let i = 0; i < N; i++) { x0 = Math.min(x0, d.x[i]); x1 = Math.max(x1, d.x[i]); z0 = Math.min(z0, d.z[i]); z1 = Math.max(z1, d.z[i]); }
x0 -= 80; z0 -= 80; x1 += 80; z1 += 80;
const W = Math.ceil(x1 - x0), H = Math.ceil(z1 - z0);
let px = Buffer.alloc(W * H * 3, 255);
if (photo) {
  // ground.jpg covers the terrain tile; cut out this map's window at 1 m per pixel.
  const im = d.imagery, meta = await sharp(`${dir}/ground.jpg`).metadata();
  const sx = meta.width / im.width, sz = meta.height / im.height;
  px = await sharp(`${dir}/ground.jpg`)
    .extract({ left: Math.round((x0 - im.x0) * sx), top: Math.round((z0 - im.z0) * sz), width: Math.round(W * sx), height: Math.round(H * sz) })
    .resize(W, H).removeAlpha().raw().toBuffer();
}
const col = { G: [70, 150, 60], T: [150, 150, 150], S: [215, 185, 120], P: [60, 110, 220], Q: [60, 110, 220], road: [40, 40, 40], kerb: [220, 40, 40], wall: [0, 0, 0] };
const alpha = photo ? 0.45 : 1;
const done = new Uint8Array(W * H);
const put = (x, z, c) => {
  const u = Math.floor(x - x0), v = Math.floor(z - z0);
  if (u < 0 || v < 0 || u >= W || v >= H || done[v * W + u]) return;
  done[v * W + u] = 1;
  const o = (v * W + u) * 3;
  for (let k = 0; k < 3; k++) px[o + k] = Math.round(px[o + k] * (1 - alpha) + c[k] * alpha);
};
for (let i = 0; i < N; i++) {
  const a = (i - 1 + N) % N, b = (i + 1) % N, tx = d.x[b] - d.x[a], tz = d.z[b] - d.z[a], l = Math.hypot(tx, tz), nx = -tz / l, nz = tx / l;
  for (let sub = 0; sub < 4; sub++) {
    const f = sub / 4, j = (i + 1) % N, cx = d.x[i] + (d.x[j] - d.x[i]) * f, cz = d.z[i] + (d.z[j] - d.z[i]) * f;
    for (const [sd, key] of [[-1, 'L'], [1, 'R']]) {
      const w = d.halfWidth[i], e = w + d['kerb' + key][i], wall = d['wall' + key][i], codes = d['runoff' + key][i];
      for (let s = 0; s <= wall + 0.01; s += 0.5) {
        const c = s <= w ? (photo ? null : col.road) : s <= e ? col.kerb : s >= wall - 0.5 ? col.wall : col[codes[Math.min(codes.length - 1, Math.floor((s - e) / d.runoffCell))]];
        if (c) put(cx + nx * sd * s, cz + nz * sd * s, c);
      }
    }
  }
}
await sharp(px, { raw: { width: W, height: H, channels: 3 } }).png().toFile(out);
console.log(out, W, H);
