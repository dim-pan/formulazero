// Grandstands and circuit buildings from the cached OSM area (fetch.mjs) and the built centreline.
// Writes public/track/<id>/buildings.json. Run after build.mjs (`npm run track:build` runs both).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { toUtm } from './geo.mjs';
import { ID, CACHE, OUT, cfg } from './config.mjs';
const STAND_REACH = 200; // m from the centreline for grandstands
const BUILDING_REACH = 220; // m from the centreline for other buildings
const STOREY = 3.2; // m per OSM building level (estimate)

// Per-stand and per-building overrides by OSM way id live in config.mjs (cfg.buildings).
const { standStyle: STAND_STYLE = {}, pit: PIT_BUILDING = null, podium: PODIUM = null, hospitality: HOSPITALITY = null } = cfg.buildings ?? {};

function parseOsm(xml) {
  const nodes = new Map();
  const ways = new Map();
  for (const m of xml.matchAll(/<node id="(\d+)"[^>]*?lat="([-\d.]+)" lon="([-\d.]+)"/g)) nodes.set(m[1], [+m[2], +m[3]]);
  const tagsOf = (body) => Object.fromEntries([...body.matchAll(/<tag k="([^"]*)" v="([^"]*)"/g)].map((t) => [t[1], t[2]]));
  for (const m of xml.matchAll(/<way id="(\d+)"[^>]*>([\s\S]*?)<\/way>/g)) {
    ways.set(m[1], { id: m[1], nds: [...m[2].matchAll(/<nd ref="(\d+)"/g)].map((n) => n[1]), tags: tagsOf(m[2]) });
  }
  return { nodes, ways };
}

const track = JSON.parse(readFileSync(join(OUT, 'track.json'), 'utf8'));
const area = parseOsm(readFileSync(join(CACHE, 'area.osm'), 'utf8'));
const [E0, N0] = track.utmOrigin;
const local = (ll) => { const [e, n] = toUtm(...ll); return [e - E0, -(n - N0)]; };
const r1 = (v) => Math.round(v * 10) / 10;

function nearest(x, z) {
  let best = Infinity, bi = 0;
  for (let i = 0; i < track.x.length; i++) {
    const d = (track.x[i] - x) ** 2 + (track.z[i] - z) ** 2;
    if (d < best) { best = d; bi = i; }
  }
  return { i: bi, d: Math.sqrt(best) };
}

/** True if any point of the footprint (2 m grid) is on the road, between the edge lines. */
function onRoad(poly) {
  const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1]);
  const inside = (px, pz) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, zi] = poly[i], [xj, zj] = poly[j];
      if ((zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) c = !c;
    }
    return c;
  };
  for (let x = Math.min(...xs); x <= Math.max(...xs); x += 2) for (let z = Math.min(...zs); z <= Math.max(...zs); z += 2) {
    if (!inside(x, z)) continue;
    const n = nearest(x, z);
    if (n.d < track.halfWidth[n.i]) return true;
  }
  return false;
}

function hull(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

// Minimum-area enclosing rectangle: centre, unit axis u, extents along u and its normal.
function minRect(pts) {
  const h = hull(pts);
  let best = null;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-6) continue;
    const ux = (b[0] - a[0]) / l, uz = (b[1] - a[1]) / l;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, z] of h) {
      const u = x * ux + z * uz, v = -x * uz + z * ux;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) {
      const uc = (u0 + u1) / 2, vc = (v0 + v1) / 2;
      best = { area, ux, uz, lu: u1 - u0, lv: v1 - v0, cx: uc * ux - vc * uz, cz: uc * uz + vc * ux };
    }
  }
  return best;
}

const stands = [];
const buildings = [];
let podium = null;
for (const w of area.ways.values()) {
  const t = w.tags;
  if (!t.building || w.nds[0] !== w.nds[w.nds.length - 1]) continue;
  const poly = w.nds.slice(0, -1).filter((n) => area.nodes.has(n)).map((n) => local(area.nodes.get(n)));
  if (poly.length < 3) continue;
  const cx = poly.reduce((a, p) => a + p[0], 0) / poly.length;
  const cz = poly.reduce((a, p) => a + p[1], 0) / poly.length;
  const near = nearest(cx, cz);

  if (w.id === PODIUM) {
    const r = minRect(poly);
    podium = { x: r1(r.cx), z: r1(r.cz), len: r1(r.lu), wid: r1(r.lv), yaw: Math.round(Math.atan2(r.uz, r.ux) * 1000) / 1000, s: near.i };
    continue;
  }
  if (t.building === 'grandstand') {
    if (near.d > STAND_REACH) continue;
    const r = minRect(poly);
    // Seats run along the long side and face the track across the short side.
    let ux = r.ux, uz = r.uz, len = r.lu, depth = r.lv;
    if (r.lv > r.lu) { ux = -r.uz; uz = r.ux; len = r.lv; depth = r.lu; }
    const tx = track.x[near.i] - r.cx, tz = track.z[near.i] - r.cz;
    const side = (tx * -uz + tz * ux) >= 0 ? 1 : -1;
    const fx = -uz * side, fz = ux * side;
    const style = STAND_STYLE[w.id] ?? {};
    depth = Math.min(depth, style.depthCap ?? 30);
    const rowDepth = 0.8; // m, typical bleacher tread
    const rows = style.rows ?? Math.max(3, Math.min(30, Math.round(depth / rowDepth)));
    stands.push({
      x: r1(r.cx), z: r1(r.cz), yaw: Math.round(Math.atan2(fz, fx) * 1000) / 1000,
      len: r1(len), depth: r1(depth), rows, base: style.base ?? 0.8,
      roof: style.roof ?? null, steel: style.steel ?? true, s: near.i,
    });
    continue;
  }
  if (near.d > BUILDING_REACH) continue;
  // Bridges over the lap, and footprints mapped across the road, would stand on the track: leave them out.
  if (t.building === 'bridge' || t.bridge === 'yes' || onRoad(poly)) continue;
  let kind = 'generic';
  let height = t.height ? parseFloat(t.height) : t['building:levels'] ? parseFloat(t['building:levels']) * STOREY : null;
  if (w.id === PIT_BUILDING) { kind = 'pit'; height = 11; } // two floors over the garages, from photos
  else if (w.id === HOSPITALITY) { kind = 'glass'; height ??= 10; }
  else if (['roof', 'kiosk', 'shed', 'garage', 'garages'].includes(t.building)) height ??= 3.5;
  else if (['farm', 'villa', 'church'].includes(t.building)) { kind = 'old'; height ??= 9; }
  height ??= 6.5; // two-storey default (estimate)
  buildings.push({ kind, h: r1(height), poly: poly.map(([x, z]) => [r1(x), r1(z)]) });
}

stands.sort((a, b) => a.s - b.s);
const out = {
  version: 1,
  attribution: 'Building and grandstand footprints: (c) OpenStreetMap contributors, ODbL 1.0',
  stands, podium, buildings,
};
writeFileSync(join(OUT, 'buildings.json'), JSON.stringify(out));
const seats = stands.reduce((a, s) => a + s.rows * Math.floor(s.len / 0.5), 0);
console.log(`stands ${stands.length} (${seats} seats at 0.5 m), buildings ${buildings.length}, podium ${podium ? 'yes' : 'no'}`);
for (const s of stands) console.log(`  s=${s.s * track.step | 0} len ${s.len} depth ${s.depth} rows ${s.rows}${s.roof ? ' roof ' + s.roof : ''}`);
