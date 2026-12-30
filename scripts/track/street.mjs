// Street circuits: the lap between close barriers, and the city around it from laser-scan heights, OSM footprints and the
// aerial photo. Writes track.json, terrain.bin, ground.jpg, trees.bin, buildings.json (stands and pits), and city.json + sea.png,
// which apps/web/src/track/city draws. Usage: TRACK=<id> node scripts/track/street.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { ID, CACHE, OUT, cfg } from './config.mjs';
import { E0, N0, area, circuit, local, osmX, osmZ, smooth, startNode } from './centreline.mjs';

const MIN_R = 10.5, MIN_R_HAIRPIN = 8.6; // m, tightest centreline bends kept (estimates)
const WALL_GAP = 1.0; // m from the road or kerb edge to the barrier (estimate from photos)
const MIN_GAP = 0.35; // m, the same where space is short
const LEG_GAP = 0.4; // m from a barrier to where another part of the lap is nearer
const KERB = 0.9; // m wide on the inside of bends
const CELL = 4, MARGIN = 320; // m, terrain grid and how far it reaches past the lap
const CITY_REACH = 900; // m from the lap for buildings
const ROAD_CLEAR = 6.2; // m under the tunnel roof (estimate)

const r1 = (v) => Math.round(v * 10) / 10, r2 = (v) => Math.round(v * 100) / 100, r3 = (v) => Math.round(v * 1000) / 1000;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hash = (a, b) => { let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) >>> 0; h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32; };

// ---------- lap ----------
let N = osmX.length, px = Float64Array.from(osmX), pz = Float64Array.from(osmZ);
const radius = (i, k = 2) => {
  const a = (i - k + N) % N, b = (i + k) % N;
  const ax = px[i] - px[a], az = pz[i] - pz[a], bx = px[b] - px[i], bz = pz[b] - pz[i];
  return ((Math.hypot(ax, az) + Math.hypot(bx, bz)) / 2) / Math.atan2(ax * bz - az * bx, ax * bx + az * bz); // + right-hander
};
function resample() {
  const cum = [0];
  for (let i = 0; i < N; i++) cum.push(cum[i] + Math.hypot(px[(i + 1) % N] - px[i], pz[(i + 1) % N] - pz[i]));
  const L = cum[N], n = Math.round(L / 2), x = new Float64Array(n), z = new Float64Array(n);
  for (let i = 0, j = 0; i < n; i++) {
    const s = (i * L) / n; while (cum[j + 1] < s) j++;
    const t = (s - cum[j]) / (cum[j + 1] - cum[j]), k = (j + 1) % N;
    x[i] = px[j] + (px[k] - px[j]) * t; z[i] = pz[j] + (pz[k] - pz[j]) * t;
  }
  px = x; pz = z; N = n; return L;
}
// The map draws bends as a few straight pieces: ease them within the mapping's own accuracy.
const EASE = 1.6; // m a point may move sideways off the mapped line (estimate)
{
  const ox = px.slice(), oz = pz.slice(), o = new Float64Array(N), K = 3;
  const mx = new Float64Array(N), mz = new Float64Array(N), lim = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const a = (i - 3 + N) % N, b = (i + 3) % N, tx = ox[b] - ox[a], tz = oz[b] - oz[a], l = Math.hypot(tx, tz);
    mx[i] = -tz / l; mz[i] = tx / l;
    const s = i * 2, away = Math.max(cfg.hairpin[0] - s, s - cfg.hairpin[1], 0); lim[i] = EASE * Math.min(1, away / 40); // the hairpin keeps its mapped line
  }
  for (let pass = 0; pass < 3000; pass++) {
    const lx = new Float64Array(N), lz = new Float64Array(N);
    for (let i = 0; i < N; i++) { const a = (i - K + N) % N, b = (i + K) % N; lx[i] = px[a] + px[b] - 2 * px[i]; lz[i] = pz[a] + pz[b] - 2 * pz[i]; }
    for (let i = 0; i < N; i++) {
      const a = (i - K + N) % N, b = (i + K) % N;
      o[i] = clamp(o[i] - 0.05 * ((lx[a] + lx[b] - 2 * lx[i]) * mx[i] + (lz[a] + lz[b] - 2 * lz[i]) * mz[i]), -lim[i], lim[i]);
    }
    for (let i = 0; i < N; i++) { px[i] = ox[i] + mx[i] * o[i]; pz[i] = oz[i] + mz[i] * o[i]; }
  }
}
// Round off bends sharper than a car can take, a little at a time and only where they are.
for (let pass = 0; pass < 6000; pass++) {
  const bad = new Uint8Array(N); let any = false;
  for (let i = 0; i < N; i++) {
    const s = i * 2, lim = s > cfg.hairpin[0] && s < cfg.hairpin[1] ? MIN_R_HAIRPIN : MIN_R;
    if (Math.abs(radius(i)) < lim) { any = true; for (let k = -5; k <= 5; k++) bad[(i + k + N) % N] = 1; }
  }
  if (!any) break;
  const x = px.slice(), z = pz.slice();
  for (let i = 0; i < N; i++) if (bad[i]) {
    const a = (i - 1 + N) % N, b = (i + 1) % N;
    px[i] = x[i] * 0.5 + (x[a] + x[b]) * 0.25; pz[i] = z[i] * 0.5 + (z[a] + z[b]) * 0.25;
  }
}
const length = resample(), step = length / N;
// Lap distances in config.mjs are along the mapped lap; rounding the bends shortens it a little.
const lapAt = (s0) => { const k = Math.round(s0 / 2) % osmX.length; let b = Infinity, bi = 0; for (let i = 0; i < N; i++) { const d = (px[i] - osmX[k]) ** 2 + (pz[i] - osmZ[k]) ** 2; if (d < b) { b = d; bi = i; } } return bi * step; };
const nx = new Float64Array(N), nz = new Float64Array(N);
for (let i = 0; i < N; i++) {
  const a = (i - 1 + N) % N, b = (i + 1) % N, tx = px[b] - px[a], tz = pz[b] - pz[a], l = Math.hypot(tx, tz);
  nx[i] = -tz / l; nz[i] = tx / l;
}
const R = Array.from({ length: N }, (_, i) => radius(i));
const inSpan = (s, a, b) => s >= a && s <= b;
const [tun0, tun1] = cfg.tunnel.map(lapAt), widths = cfg.halfWidth.spans.map(([a, b, w]) => [lapAt(a), b >= osmX.length * 2 - 4 ? length : lapAt(b), w]);

// Nearest lap sample, with a coarse grid.
const NG = 20, near = new Map();
for (let i = 0; i < N; i++) { const k = `${Math.floor(px[i] / NG)},${Math.floor(pz[i] / NG)}`; (near.get(k) ?? near.set(k, []).get(k)).push(i); }
function nearest(x, z, reach = 60) {
  let best = Infinity, bi = -1; const r = Math.ceil(reach / NG), cx = Math.floor(x / NG), cz = Math.floor(z / NG);
  for (let b = cz - r; b <= cz + r; b++) for (let a = cx - r; a <= cx + r; a++) for (const i of near.get(`${a},${b}`) ?? []) {
    const d = (px[i] - x) ** 2 + (pz[i] - z) ** 2; if (d < best) { best = d; bi = i; }
  }
  return { i: bi, d: Math.sqrt(best) };
}

// ---------- laser scan ----------
const L = JSON.parse(readFileSync(join(CACHE, 'lidar.json')));
const f32 = (f) => { const b = readFileSync(join(CACHE, f)); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
const ground1 = f32('ground1.bin'), above1 = f32('above1.bin');
const LW = L.width, LH = L.height;
const col = (x) => Math.floor(x + E0 - L.xmin), row = (z) => Math.floor(L.ymax - (N0 - z));
const X = (c) => c + 0.5 + L.xmin - E0, Z = (r) => N0 - L.ymax + r + 0.5;
const cellOf = (x, z) => clamp(row(z), 0, LH - 1) * LW + clamp(col(x), 0, LW - 1);
const aboveAt = (x, z) => { const v = above1[cellOf(x, z)]; return v > 0 && v < 300 ? v : 0; };

// ---------- sea: flood from open water up to the mapped coastline ----------
const sea = new Uint8Array(LW * LH); // 1 sea, 2 coastline
for (const w of area.ways.values()) if (w.tags.natural === 'coastline') {
  const p = w.nds.map((n) => area.nodes.get(n)).map((ll) => ll && local(ll));
  for (let k = 0; k < p.length - 1; k++) {
    if (!p[k] || !p[k + 1]) continue;
    const m = Math.ceil(Math.hypot(p[k + 1][0] - p[k][0], p[k + 1][1] - p[k][1]) * 3) || 1;
    for (let q = 0; q <= m; q++) {
      const c = col(p[k][0] + ((p[k + 1][0] - p[k][0]) * q) / m), r = row(p[k][1] + ((p[k + 1][1] - p[k][1]) * q) / m);
      if (c >= 0 && r >= 0 && c < LW && r < LH) sea[r * LW + c] = 2;
    }
  }
}
const stack = [cellOf(...cfg.seaPoint)];
while (stack.length) {
  const k = stack.pop(); if (sea[k]) continue; sea[k] = 1;
  const c = k % LW; if (c > 0) stack.push(k - 1); if (c < LW - 1) stack.push(k + 1); if (k >= LW) stack.push(k - LW); if (k < LW * (LH - 1)) stack.push(k + LW);
}
for (let k = 0; k < sea.length; k++) if (sea[k] === 2) sea[k] = 0;
// Bare ground, with the sea filled in from the nearest shore so the quay keeps its level up to the edge.
const land = new Float32Array(LW * LH).fill(NaN);
for (let k = 0; k < land.length; k++) if (!sea[k] && ground1[k] > -5 && ground1[k] < 2000) land[k] = ground1[k];
{
  let front = []; for (let k = 0; k < land.length; k++) if (!Number.isNaN(land[k])) front.push(k);
  while (front.length) {
    const next = [];
    for (const k of front) { const c = k % LW; for (const j of [c > 0 ? k - 1 : -1, c < LW - 1 ? k + 1 : -1, k - LW, k + LW]) if (j >= 0 && j < land.length && Number.isNaN(land[j])) { land[j] = land[k]; next.push(j); } }
    front = next;
  }
}
const landAt = (x, z) => land[cellOf(x, z)];
const median = (a) => a.sort((p, q) => p - q)[a.length >> 1];
const pct = (a, p) => { a.sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(a.length * p))]; };

// ---------- road heights ----------
const raw = new Float64Array(N);
for (let i = 0; i < N; i++) { const v = []; for (let d = -3; d <= 3; d++) v.push(landAt(px[i] + nx[i] * d, pz[i] + nz[i] * d)); raw[i] = median(v); }
const bridge = (s0, s1) => { // straight line between two points: the scan shows the deck above, not the road
  const a = Math.round(s0 / step), b = Math.round(s1 / step);
  for (let i = a; i <= b; i++) raw[i] = raw[a - 1] + ((raw[b + 1] - raw[a - 1]) * (i - a + 1)) / (b - a + 2);
};
bridge(tun0 - 22, tun1 + 45);
// Settle the road between three pulls: the scan, crests that unload the car at speed, and slopes that twist the road in bends.
const FAR_OFF = 1.2, UNLOAD = 0.2, TWIST = 0.017; // m, share of the car's weight, m under a car: worth equal effort (estimates)
let h = smooth(raw, 6);
{
  const tight = Float64Array.from({ length: N }, (_, i) => { let r = Infinity; for (let k = -3; k <= 3; k++) r = Math.min(r, Math.abs(R[(i + k + N) % N])); return r; });
  const v2 = tight.map((r) => Math.min(16 * r, 75 ** 2)); // rough racing speed squared: bends, then braking and pulling away
  for (let i = 0; i < 2 * N; i++) v2[(i + 1) % N] = Math.min(v2[(i + 1) % N], v2[i % N] + 2 * 9 * step);
  for (let i = 2 * N; i > 0; i--) v2[(i - 1) % N] = Math.min(v2[(i - 1) % N], v2[i % N] + 2 * 35 * step);
  const h0 = h.slice(), at = (i) => (i + N) % N, K = 2;
  const cr = v2.map((v) => v / 9.81 / (K * step) ** 2 / UNLOAD), tw = tight.map((r) => (3.6 * 1.6) / r / (2 * step) / TWIST);
  const wc = new Float64Array(N).fill(1), wt = new Float64Array(N).fill(1);
  const bend = (y, i) => cr[i] * (y[at(i + K)] - 2 * y[i] + y[at(i - K)]), lean = (y, i) => tw[i] * (y[at(i + 1)] - y[at(i - 1)]);
  const mul = (y) => {
    const o = y.map((v) => v / FAR_OFF ** 2);
    for (let i = 0; i < N; i++) {
      const c = wc[i] * cr[i] * bend(y, i), t = wt[i] * tw[i] * lean(y, i);
      o[at(i + K)] += c; o[i] -= 2 * c; o[at(i - K)] += c; o[at(i + 1)] += t; o[at(i - 1)] -= t;
    }
    return o;
  };
  const dot = (a, b) => { let s = 0; for (let i = 0; i < N; i++) s += a[i] * b[i]; return s; };
  for (let round = 0; round < 12; round++) { // each round pulls harder where a limit is still passed
    const b = h0.map((v) => v / FAR_OFF ** 2), r = mul(h).map((v, i) => b[i] - v); let p = r.slice(), rr = dot(r, r);
    for (let it = 0; it < 6000 && rr > 1e-10; it++) {
      const q = mul(p), al = rr / dot(p, q);
      for (let i = 0; i < N; i++) { h[i] += al * p[i]; r[i] -= al * q[i]; }
      const next = dot(r, r), be = next / rr; rr = next; for (let i = 0; i < N; i++) p[i] = r[i] + be * p[i];
    }
    for (let i = 0; i < N; i++) { wc[i] = clamp(wc[i] * Math.abs(bend(h, i)), 1, 400); wt[i] = clamp(wt[i] * Math.abs(lean(h, i)), 1, 400); }
  }
  h = smooth(h, 3);
  const worst = (f) => { let m = 0, k = 0; for (let i = 0; i < N; i++) if (Math.abs(f(i)) > Math.abs(m)) { m = f(i); k = i; } return [m, Math.round(k * step)]; };
  const [u, ua] = worst((i) => bend(h, i) * UNLOAD), [d, da] = worst((i) => h[i] - h0[i]);
  console.log(`road heights: load change ${u.toFixed(2)} g at ${ua} m, off the scan ${d.toFixed(1)} m at ${da} m`);
}
const base = h[0];
// Quays are flat: marquees and stands in the scan's ground would stand there as mounds.
if (cfg.flat) for (let r = 0; r < LH; r++) for (let c = 0; c < LW; c++) {
  const x = X(c), z = Z(r), k = r * LW + c, n = nearest(x, z, 60); if (n.i < 0 || n.d > 60) continue;
  const sd = (x - px[n.i]) * nx[n.i] + (z - pz[n.i]) * nz[n.i] < 0 ? -1 : 1;
  if (land[k] > h[n.i] + 0.3 && cfg.flat.some(([a, b, sides]) => inSpan(n.i * step, a, b) && sides.includes(sd))) land[k] = h[n.i] + 0.1;
}
const bankRaw = Float64Array.from({ length: N }, (_, i) => {
  if (inSpan(i * step, tun0 - 30, tun1 + 50)) return 0;
  const at = (d) => median([-1, 0, 1].map((k) => landAt(px[(i + k + N) % N] + nx[i] * d, pz[(i + k + N) % N] + nz[i] * d)));
  return clamp((at(3.5) - at(-3.5)) / 7, -0.04, 0.04);
});
const bank = smooth(bankRaw, 40).map((v) => v * 0.6);

// ---------- footprints ----------
const inside = (poly, x, z) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, zi] = poly[i], [xj, zj] = poly[j]; if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c; } return c; };
const polyArea = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; };
function rings(ids) { // join multipolygon member ways into closed rings
  const left = ids.map((id) => area.ways.get(id)?.nds).filter(Boolean).map((n) => [...n]), out = [];
  while (left.length) {
    const r = left.pop();
    for (let grew = true; grew && r[0] !== r.at(-1);) { grew = false; for (let k = 0; k < left.length; k++) { const w = left[k]; if (w[0] === r.at(-1)) r.push(...w.slice(1)); else if (w.at(-1) === r.at(-1)) r.push(...w.reverse().slice(1)); else continue; left.splice(k, 1); grew = true; break; } }
    if (r[0] === r.at(-1)) out.push(r);
  }
  return out;
}
const toPoly = (nds) => nds.slice(0, -1).map((n) => area.nodes.get(n)).filter(Boolean).map(local);
const shapes = [], usedWays = new Set();
for (const r of area.rels.values()) if (r.tags.building) {
  const outer = r.members.filter((m) => m.type === 'way' && m.role === 'outer').map((m) => m.ref), inner = r.members.filter((m) => m.type === 'way' && m.role === 'inner').map((m) => m.ref);
  const holes = rings(inner).map(toPoly);
  for (const id of outer) usedWays.add(id);
  for (const p of rings(outer)) { const poly = toPoly(p); shapes.push({ id: `r${r.id}`, tags: r.tags, poly, holes: holes.filter((q) => q.length > 2 && inside(poly, ...q[0])) }); }
}
for (const w of area.ways.values()) if (w.tags.building && !usedWays.has(w.id) && w.nds[0] === w.nds.at(-1)) shapes.push({ id: w.id, tags: w.tags, poly: toPoly(w.nds), holes: [] });

// ---------- widths, kerbs, barriers ----------
const half = smooth(Float64Array.from({ length: N }, (_, i) => widths.find(([a, b]) => inSpan(i * step, a, b))?.[2] ?? cfg.halfWidth.base), 6);
const kerb = { L: new Float64Array(N), R: new Float64Array(N) };
for (let i = 0; i < N; i++) if (Math.abs(R[i]) < 45 && !inSpan(i * step, tun0 - 20, tun1 + 20)) kerb[R[i] > 0 ? 'R' : 'L'][i] = KERB;
for (const k of ['L', 'R']) kerb[k] = smooth(kerb[k], 3).map((v) => (v < 0.08 ? 0 : v));
// The game places a car on the nearest part of the lap, so barriers stop short of the middle between two legs.
const room = { L: new Float64Array(N).fill(Infinity), R: new Float64Array(N).fill(Infinity) };
for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
  if (Math.min((i - j + N) % N, (j - i + N) % N) * step < 45) continue;
  const vx = px[j] - px[i], vz = pz[j] - pz[i], l2 = vx * vx + vz * vz; if (l2 > 3600) continue;
  const across = vx * nx[i] + vz * nz[i], k = across < 0 ? 'L' : 'R';
  if (Math.abs(across) > 1e-6) room[k][i] = Math.min(room[k][i], l2 / (2 * Math.abs(across)) - LEG_GAP);
}
for (let i = 0; i < N; i++) half[i] = Math.min(half[i], room.L[i] - kerb.L[i] - MIN_GAP, room.R[i] - kerb.R[i] - MIN_GAP);
const wall = { L: new Float64Array(N), R: new Float64Array(N) };
for (let i = 0; i < N; i++) for (const [k, sd] of [['L', -1], ['R', 1]]) {
  const outsideBend = Math.sign(-R[i]) === sd && Math.abs(R[i]) < 40 ? 1.6 : 0; // room on the outside of tight bends
  wall[k][i] = half[i] + kerb[k][i] + WALL_GAP + outsideBend;
}
for (const k of ['L', 'R']) wall[k] = smooth(wall[k], 5).map((v, i) => Math.min(v, room[k][i]));
// Never through a building: pull the barrier in where one stands closer.
let pulled = 0;
for (const s of shapes) for (let e = 0; e < s.poly.length; e++) {
  const [ax, az] = s.poly[e], [bx, bz] = s.poly[(e + 1) % s.poly.length], m = Math.ceil(Math.hypot(bx - ax, bz - az)) || 1;
  for (let q = 0; q < m; q++) {
    const x = ax + ((bx - ax) * q) / m, z = az + ((bz - az) * q) / m, n = nearest(x, z, 20);
    if (n.i < 0 || n.d > 14 || inSpan(n.i * step, tun0 - 30, tun1 + 30)) continue;
    const k = (x - px[n.i]) * nx[n.i] + (z - pz[n.i]) * nz[n.i] < 0 ? 'L' : 'R', gap = n.d - 0.8, least = half[n.i] + kerb[k][n.i] + MIN_GAP;
    if (gap < wall[k][n.i] && gap > least) { for (let j = -2; j <= 2; j++) { const w = (n.i + j + N) % N; if (wall[k][w] > gap) wall[k][w] = Math.max(gap, half[w] + kerb[k][w] + MIN_GAP); } pulled++; }
  }
}
const hWall = { L: h.map((v, i) => v - base - bank[i] * wall.L[i]), R: h.map((v, i) => v - base + bank[i] * wall.R[i]) };
const runoff = Array.from({ length: N }, () => 'TTTT');

// ---------- pits and stands, placed along the lap ----------
const iAt = (s) => Math.round((((s % length) + length) % length) / step) % N;
const off = (i, d) => [px[i] + nx[i] * d, pz[i] + nz[i] * d];
const stands = (cfg.stands ?? []).map(([s, sd, len, rows, foot, gap]) => {
  const i = iAt(s), depth = 1.5 + rows * 0.85; let room = 0; // clear the barrier along the whole front, not only at its middle
  const [cx, cz] = off(i, 0), tx = nz[i], tz = -nx[i];
  for (let k = -Math.ceil(len / 2 / step); k <= Math.ceil(len / 2 / step); k++) { const j = (i + k + N) % N, [wx, wz] = off(j, sd * (sd < 0 ? wall.L : wall.R)[j]); if (Math.abs((wx - cx) * tx + (wz - cz) * tz) <= len / 2 + 1) room = Math.max(room, ((wx - cx) * nx[i] + (wz - cz) * nz[i]) * sd); }
  const [x, z] = off(i, sd * (room + gap + depth / 2));
  return { x: r1(x), z: r1(z), yaw: r3(Math.atan2(-nz[i] * sd, -nx[i] * sd)), len, depth: r1(depth), rows, base: foot, roof: null, steel: true, s: i };
});
const pits = [];
if (cfg.pits) {
  const { from, to, side: sd, gap, depth, h: tall } = cfg.pits, span = (to - from + length) % length, parts = Math.round(span / 36);
  const face = (i) => sd * ((sd < 0 ? wall.L : wall.R)[i] + gap);
  for (let k = 0; k < parts; k++) {
    const a = iAt(from + (span * k) / parts), b = iAt(from + (span * (k + 1)) / parts);
    pits.push({ kind: 'pit', h: tall, poly: [off(a, face(a)), off(b, face(b)), off(b, face(b) + sd * depth), off(a, face(a) + sd * depth)].map((p) => p.map(r1)) });
  }
}
const taken = (x, z) => pits.some((p) => inside(p.poly, x, z)) || stands.some((t) => { const c = Math.cos(t.yaw), s = Math.sin(t.yaw), a = (x - t.x) * c + (z - t.z) * s, b = -(x - t.x) * s + (z - t.z) * c; return Math.abs(a) < t.depth / 2 + 3 && Math.abs(b) < t.len / 2 + 2; });

// ---------- terrain ----------
let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
for (let i = 0; i < N; i++) { x0 = Math.min(x0, px[i]); x1 = Math.max(x1, px[i]); z0 = Math.min(z0, pz[i]); z1 = Math.max(z1, pz[i]); }
x0 = Math.floor((x0 - MARGIN) / 10) * 10; z0 = Math.floor((z0 - MARGIN) / 10) * 10;
const tnx = Math.ceil((x1 + MARGIN - x0) / 10) * (10 / CELL) + 1 | 0, tnz = Math.ceil((z1 + MARGIN - z0) / 10) * (10 / CELL) + 1 | 0;
const terrain = new Int16Array(tnx * tnz);
for (let r = 0; r < tnz; r++) for (let c = 0; c < tnx; c++) {
  let a = 0; const x = x0 + c * CELL, z = z0 + r * CELL;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) a += landAt(x + i, z + j);
  let y = a / 9 - base;
  // Seaward of the tunnel the scan shows the terraces above; the shore below them is at road level.
  const n = nearest(x, z, 80);
  if (n.i >= 0 && inSpan(n.i * step, tun0, tun1) && n.d < 75 && (x - px[n.i]) * nx[n.i] + (z - pz[n.i]) * nz[n.i] < 0) y = Math.min(y, h[n.i] - base - 0.6);
  terrain[r * tnx + c] = Math.round(y * 100);
}
const W = (tnx - 1) * CELL, H = (tnz - 1) * CELL;

// ---------- photo ----------
const O = JSON.parse(readFileSync(join(CACHE, 'orto.json')));
const crop = { left: Math.round((x0 + E0 - O.xmin) / O.cell), top: Math.round((O.ymax - (N0 - z0)) / O.cell), width: Math.round(W / O.cell), height: Math.round(H / O.cell) };
const photo = await sharp(join(CACHE, 'orto.jpg'), { limitInputPixels: false }).extract(crop).toBuffer();
const small = await sharp(photo, { limitInputPixels: false }).resize(W, H).removeAlpha().raw().toBuffer(); // 1 m per pixel
const rgbAt = (x, z) => { const k = (clamp(Math.floor(z - z0), 0, H - 1) * W + clamp(Math.floor(x - x0), 0, W - 1)) * 3; return [small[k], small[k + 1], small[k + 2]]; };

// ---------- buildings ----------
const city = [], built = new Uint8Array(LW * LH), over = [];
for (const s of shapes) {
  const { poly, tags: t } = s;
  if (poly.length < 3 || Math.abs(polyArea(poly)) < 12) continue;
  const cx = poly.reduce((a, p) => a + p[0], 0) / poly.length, cz = poly.reduce((a, p) => a + p[1], 0) / poly.length;
  let far = Infinity; for (let i = 0; i < N; i += 8) far = Math.min(far, Math.hypot(px[i] - cx, pz[i] - cz));
  if (far > CITY_REACH) continue;
  const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1]), roofs = [], tall = [], grounds = [];
  let red = 0, seen = 0, road = 0, tunnelRoad = 0;
  for (let x = Math.min(...xs) + 0.5; x < Math.max(...xs); x++) for (let z = Math.min(...zs) + 0.5; z < Math.max(...zs); z++) {
    if (!inside(poly, x, z) || s.holes.some((q) => inside(q, x, z))) continue;
    const k = cellOf(x, z); built[k] = 1; const a = aboveAt(x, z); tall.push(a); roofs.push(landAt(x, z) + a);
    if (far < 400) { const [r, g, b] = rgbAt(x, z); seen++; if (r > g * 1.25 && r > b * 1.35 && r > 70) red++; }
    if (far < 200) { const n = nearest(x, z, 20); if (n.i >= 0 && n.d < half[n.i] + 0.6) { if (inSpan(n.i * step, tun0 - 12, tun1 + 12)) tunnelRoad++; else road++; } }
  }
  if (roofs.length < 8) continue;
  for (const [x, z] of poly) grounds.push(landAt(x, z));
  let foot = pct(grounds, 0.1);
  let top = pct(roofs, 0.7);
  const tagged = t.height ? parseFloat(t.height) : t['building:levels'] ? parseFloat(t['building:levels']) * 3.2 : 0;
  if (pct(tall, 0.7) < 2.5) { if (tagged < 4) continue; top = foot + tagged; } // built since the scan
  const roadAt = h[nearest(cx, cz, 120).i] ?? 0;
  if (tunnelRoad <= 6 && road > Math.max(6, roofs.length * 0.06) && t.building !== 'roof') { console.log(`on the road, left out: ${s.id} ${t.name ?? ''} ${road} m2 near ${Math.round(nearest(cx, cz, 120).i * step)} m`); continue; }
  if (t.building === 'roof' && road) continue;
  if (tunnelRoad > 6) { foot = Math.max(foot, roadAt + ROAD_CLEAR + 0.8); over.push(s.id); if (top < foot + 2) continue; }
  const tall0 = top - foot;
  const style = cfg.styles?.[s.id] ?? (tall0 < 3.4 ? 'plain' : seen && red / seen > 0.35 ? (hash(cx, cz) < 0.55 ? 'ochre' : 'rose')
    : tall0 > 34 ? ['tower', 'concrete', 'tower', 'glass'][Math.floor(hash(cx, cz) * 4)] : tall0 > 15 ? ['belle', 'tower', 'rose', 'belle', 'concrete', 'ochre'][Math.floor(hash(cx, cz) * 6)] : ['belle', 'ochre', 'rose'][Math.floor(hash(cx, cz) * 3)]);
  // Corners mapped a little over the kerb line step back behind the barrier.
  if (far < 200 && tunnelRoad <= 6) for (const p of poly) {
    const n = nearest(...p, 20); if (n.i < 0) continue;
    const d = (p[0] - px[n.i]) * nx[n.i] + (p[1] - pz[n.i]) * nz[n.i], room = (d < 0 ? wall.L : wall.R)[n.i] + 0.7;
    if (n.d < room) { const m = (room - Math.abs(d)) * Math.sign(d); p[0] += nx[n.i] * m; p[1] += nz[n.i] * m; }
  }
  // Landmarks keep their real roof shape: laser heights on a 1 m grid, in dm over the eaves.
  let roof;
  if (cfg.roofs?.includes(s.id)) {
    const rx = Math.floor(Math.min(...xs)), rz = Math.floor(Math.min(...zs)), rw = Math.ceil(Math.max(...xs)) - rx + 1, rh = Math.ceil(Math.max(...zs)) - rz + 1, v = [];
    top = pct([...roofs], 0.42);
    for (let r = 0; r < rh; r++) for (let c = 0; c < rw; c++) {
      const x = rx + c, z = rz + r;
      if (!inside(poly, x, z) || s.holes.some((q) => inside(q, x, z))) { v.push(-1); continue; }
      const a = []; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (inside(poly, x + i, z + j)) a.push(landAt(x + i, z + j) + aboveAt(x + i, z + j));
      v.push(Math.max(0, Math.round((median(a) - top) * 10)));
    }
    roof = { x: rx, z: rz, w: rw, v };
  }
  const wind = (p) => (polyArea(p) > 0 ? p : [...p].reverse());
  city.push({ id: s.id, s: style, b: r1(foot - base), t: r1(top - base), d: Math.round(far), ...(tunnelRoad > 6 ? { o: 1 } : {}), p: wind(poly).flatMap((p) => p.map(r1)), ...(s.holes.length ? { h: s.holes.map((q) => wind(q).reverse().flatMap((p) => p.map(r1))) } : {}), ...(roof ? { roof } : {}) });
}

// ---------- trees: canopy tops in the scan that are green in the photo ----------
const trees = [], palms = [];
for (let z = z0 + 4; z < z0 + H - 4; z += 1) for (let x = x0 + 4; x < x0 + W - 4; x += 1) {
  const k = cellOf(x, z), a = above1[k];
  if (!(a > 3 && a < 24) || built[k] || sea[k]) continue;
  const [r, g, b] = rgbAt(x, z); if (!(g >= r * 0.9 && g > b * 0.93 && r + g + b < 430)) continue; // shaded leaves lean blue
  let top = true; const rad = a > 8 ? 3 : 2;
  for (let j = -rad; j <= rad && top; j++) for (let i = -rad; i <= rad; i++) { const q = k + j * LW + i; if ((i || j) && (above1[q] > a || (above1[q] === a && q < k))) { top = false; break; } }
  if (!top) continue;
  const n = nearest(x, z, 40);
  if (n.i >= 0 && n.d < 34) { const sd = (x - px[n.i]) * nx[n.i] + (z - pz[n.i]) * nz[n.i] < 0 ? 'L' : 'R'; if (n.d < wall[sd][n.i] + 1.6) continue; if (inSpan(n.i * step, tun0, tun1) && n.d < 10) continue; }
  if (taken(x, z)) continue;
  trees.push([x, z, a, n.d]);
}
for (const [x, z] of cfg.palms ?? []) palms.push(x, z, 9);
const bin = [];
for (const [x, z, a, d] of trees) {
  if (cfg.palms?.some((p) => Math.hypot(p[0] - x, p[1] - z) < 7)) continue;
  if (d < 60 && a > 5 && hash(x * 3, z * 7) < 0.3) { palms.push(r1(x), r1(z), r1(a)); continue; }
  const u = hash(x, z), b = Buffer.alloc(8);
  b.writeInt16LE(Math.round(x * 10), 0); b.writeInt16LE(Math.round(z * 10), 2);
  b[4] = u < 0.5 ? 1 : u < 0.8 ? 0 : 2; b[5] = clamp(Math.round((a / [24, 19, 28][b[4]]) * 200), 30, 255); // share of the species height, 200 = full
  b[6] = Math.floor(hash(z, x) * 256); b[7] = Math.floor(hash(x + 9, z) * 256);
  bin.push(b);
}

// ---------- pontoons ----------
const piers = [];
for (const w of area.ways.values()) if (w.tags.man_made === 'pier' && w.nds[0] === w.nds.at(-1)) {
  const p = toPoly(w.nds); if (p.length < 3 || p[0][0] < x0 || p[0][0] > x0 + W || p[0][1] < z0 || p[0][1] > z0 + H) continue;
  if (sea[cellOf(p.reduce((a, q) => a + q[0], 0) / p.length, p.reduce((a, q) => a + q[1], 0) / p.length)]) piers.push((polyArea(p) > 0 ? p : p.reverse()).flatMap((q) => q.map(r1)));
}

const inFlat = (p, x, z) => { let c = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if ((p[i + 1] > z) !== (p[j + 1] > z) && x < ((p[j] - p[i]) * (z - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) c = !c; return c; };

// ---------- boats: bright shapes on the water ----------
const boats = [];
{
  const S = 2, bw = W * S, bh = H * S, g2 = await sharp(photo, { limitInputPixels: false }).resize(bw, bh).greyscale().raw().toBuffer();
  const on = new Uint8Array(bw * bh);
  for (let r = 0; r < bh; r++) for (let c = 0; c < bw; c++) { const x = x0 + (c + 0.5) / S, z = z0 + (r + 0.5) / S; if (g2[r * bw + c] > 105 && sea[cellOf(x, z)]) on[r * bw + c] = 1; }
  const er = on.slice(); // one pixel off each edge separates boats moored side by side
  for (let r = 1; r < bh - 1; r++) for (let c = 1; c < bw - 1; c++) { const k = r * bw + c; if (on[k] && !(on[k - 1] && on[k + 1] && on[k - bw] && on[k + bw])) er[k] = 0; }
  for (let k0 = 0; k0 < er.length; k0++) if (er[k0]) {
    const st = [k0], pts = []; er[k0] = 0;
    while (st.length) { const k = st.pop(); pts.push([(k % bw) / S + x0, Math.floor(k / bw) / S + z0]); for (const j of [k - 1, k + 1, k - bw, k + bw, k - bw - 1, k - bw + 1, k + bw - 1, k + bw + 1]) if (j >= 0 && j < er.length && er[j]) { er[j] = 0; st.push(j); } }
    if (pts.length < 14) continue;
    const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length, mz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    let xx = 0, zz = 0, xz = 0; for (const [x, z] of pts) { xx += (x - mx) ** 2; zz += (z - mz) ** 2; xz += (x - mx) * (z - mz); }
    const yaw = 0.5 * Math.atan2(2 * xz, xx - zz), ux = Math.cos(yaw), uz = Math.sin(yaw);
    let a0 = 0, a1 = 0, b0 = 0, b1 = 0; for (const [x, z] of pts) { const a = (x - mx) * ux + (z - mz) * uz, b = -(x - mx) * uz + (z - mz) * ux; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
    const len = a1 - a0 + 1.5, wid = b1 - b0 + 1.5, asp = len / wid;
    if (len < 6 || len > 110 || asp < 2.2 || asp > 8 || pts.length / S / S / (len * wid) < 0.35) continue;
    // Moored stern to the quay: the bow is the end with more open water ahead.
    const open = (sg) => { let k = 0; for (let a = 2; a <= 14; a += 2) { const x = mx + ux * sg * (len / 2 + a), z = mz + uz * sg * (len / 2 + a); if (sea[cellOf(x, z)] && !piers.some((q) => inFlat(q, x, z))) k++; } return k; };
    const flip = open(1) < open(-1) ? Math.PI : 0;
    boats.push(r1(mx + ux * (a0 + a1) / 2 - uz * (b0 + b1) / 2), r1(mz + uz * (a0 + a1) / 2 + ux * (b0 + b1) / 2), r3(yaw + flip), r1(len), r1(Math.min(wid, len / 3)));
  }
}

// ---------- shoreline: edges of the sea mask as simplified rings ----------
const shore = [];
{
  const at = (c, r) => (c >= 0 && r >= 0 && c < W && r < H ? sea[cellOf(x0 + c + 0.5, z0 + r + 0.5)] : 0), next = new Map();
  const add = (a, b, c, d) => { const k = `${a},${b}`; (next.get(k) ?? next.set(k, []).get(k)).push([c, d]); };
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) if (at(c, r)) { // sea on the right of each directed edge
    if (!at(c, r - 1) && r > 0) add(c, r, c + 1, r); if (!at(c + 1, r) && c < W - 1) add(c + 1, r, c + 1, r + 1);
    if (!at(c, r + 1) && r < H - 1) add(c + 1, r + 1, c, r + 1); if (!at(c - 1, r) && c > 0) add(c, r + 1, c, r);
  }
  const simplify = (p, tol) => { // Douglas-Peucker
    if (p.length < 3) return p; const [ax, az] = p[0], [bx, bz] = p.at(-1), l = Math.hypot(bx - ax, bz - az); let w = 0, wi = 0;
    for (let i = 1; i < p.length - 1; i++) { const d = l < 1e-6 ? Math.hypot(p[i][0] - ax, p[i][1] - az) : Math.abs((p[i][0] - ax) * (bz - az) - (p[i][1] - az) * (bx - ax)) / l; if (d > w) { w = d; wi = i; } }
    return w <= tol ? [p[0], p.at(-1)] : [...simplify(p.slice(0, wi + 1), tol).slice(0, -1), ...simplify(p.slice(wi), tol)];
  };
  while (next.size) {
    let k = next.keys().next().value; const p = [k.split(',').map(Number)];
    for (;;) { const o = next.get(k); if (!o) break; const q = o.pop(); if (!o.length) next.delete(k); p.push(q); k = `${q[0]},${q[1]}`; }
    if (p.length > 12) shore.push(simplify(p, 0.9).flatMap(([c, r]) => [x0 + c, z0 + r]));
  }
}
const mask = Buffer.alloc(W * H); for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) mask[r * W + c] = sea[cellOf(x0 + c + 0.5, z0 + r + 0.5)] ? 255 : 0;

// ---------- write ----------
mkdirSync(OUT, { recursive: true });
const ll = circuit.nodes.get(startNode), arr = (a, f) => Array.from(a, f);
writeFileSync(join(OUT, 'track.json'), JSON.stringify({
  id: ID, name: cfg.name, version: 2, attribution: cfg.attribution, length: r2(length), step, baseElevation: r2(base), utmOrigin: [r2(E0), r2(N0)], runoffCell: 2,
  x: arr(px, r3), z: arr(pz, r3), h: arr(h, (v) => r3(v - base)), bank: arr(bank, (v) => Math.round(v * 1e4) / 1e4), halfWidth: arr(half, r2),
  kerbL: arr(kerb.L, r2), kerbR: arr(kerb.R, r2), wallL: arr(wall.L, r2), wallR: arr(wall.R, r2), hWallL: arr(hWall.L, r3), hWallR: arr(hWall.R, r3), runoffL: runoff, runoffR: runoff,
  terrain: { file: 'terrain.bin', x0, z0, cell: CELL, nx: tnx, nz: tnz, scale: 0.01 }, trees: [], startLine: 0, grid: cfg.grid, look: cfg.look,
  street: { tunnel: [tun0, tun1] }, geo: { lat: ll[0], lon: ll[1], height: Math.round(base + cfg.geoidUndulation) },
  imagery: { file: 'ground.jpg', x0, z0, width: W, height: H, licence: cfg.imageryLicence },
}));
writeFileSync(join(OUT, 'terrain.bin'), Buffer.from(terrain.buffer));
await sharp(photo, { limitInputPixels: false }).resize(Math.round(W / cfg.imageryCell), Math.round(H / cfg.imageryCell)).jpeg({ quality: 78, mozjpeg: true }).toFile(join(OUT, 'ground.jpg'));
await sharp(mask, { raw: { width: W, height: H, channels: 1 } }).png({ palette: false, compressionLevel: 9 }).toFile(join(OUT, 'sea.png'));
writeFileSync(join(OUT, 'trees.bin'), Buffer.concat(bin));
writeFileSync(join(OUT, 'buildings.json'), JSON.stringify({ version: 1, attribution: 'Building footprints: (c) OpenStreetMap contributors, ODbL 1.0', stands, podium: null, buildings: pits }));
writeFileSync(join(OUT, 'city.json'), JSON.stringify({ version: 1, seaLevel: r2(-base), buildings: city, shore, piers, boats, palms, landmarks: cfg.landmarks ?? [], pools: (cfg.pools ?? []).map((p) => p.flat()) }));
if (existsSync(join(CACHE, 'hills.json'))) { // coarse mountains to the horizon
  const M = JSON.parse(readFileSync(join(CACHE, 'hills.json'))), g = f32('hills.bil');
  writeFileSync(join(OUT, 'hills.bin'), Buffer.from(Int16Array.from(g, (v) => (v > -20 ? Math.round((v - base) * 10) : -300)).buffer));
  await sharp(join(CACHE, 'hills.jpg')).jpeg({ quality: 74, mozjpeg: true }).toFile(join(OUT, 'hills.jpg'));
  const C = JSON.parse(readFileSync(join(OUT, 'city.json'))); C.hills = { x0: r1(M.xmin - E0), z0: r1(N0 - M.ymax), size: M.size, cell: M.cell, n: M.n }; writeFileSync(join(OUT, 'city.json'), JSON.stringify(C));
}
let tight = Infinity; for (let i = 0; i < N; i++) tight = Math.min(tight, Math.abs(R[i]));
const twist = arr(h, (v, i) => Math.abs((h[(i + 1) % N] - v) / step / R[i]) * 5760);
console.log(`lap ${length.toFixed(1)} m, ${N} samples, tightest ${tight.toFixed(1)} m, heights ${Math.min(...h).toFixed(1)}..${Math.max(...h).toFixed(1)} m, barrier pulled in at ${pulled} points, twist worst ${Math.max(...twist).toFixed(1)} mm at ${twist.indexOf(Math.max(...twist)) * 2} m`);
console.log(`buildings ${city.length} (over the tunnel: ${over.join(', ')}), trees ${bin.length}, palms ${palms.length / 3}, boats ${boats.length / 5}, shore ${shore.length} lines ${shore.reduce((a, p) => a + p.length / 2, 0)} points`);
console.log(`terrain ${tnx}x${tnz} @ ${CELL} m, photo ${W}x${H} m`);
