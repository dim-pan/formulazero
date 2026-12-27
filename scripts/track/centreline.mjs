// OSM circuit parsing and the resampled centreline, shared by build.mjs and georef.mjs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { toUtm } from './geo.mjs';
import { ID, CACHE, cfg } from './config.mjs';

export { ID, CACHE };
const STEP = 2; // m between centreline samples

// ---------- OSM ----------
function parseOsm(xml) {
  const nodes = new Map();
  const ways = new Map();
  const rels = new Map();
  for (const m of xml.matchAll(/<node id="(\d+)"[^>]*?lat="([-\d.]+)" lon="([-\d.]+)"/g)) nodes.set(m[1], [+m[2], +m[3]]);
  const tagsOf = (body) => Object.fromEntries([...body.matchAll(/<tag k="([^"]*)" v="([^"]*)"/g)].map((t) => [t[1], t[2]]));
  for (const m of xml.matchAll(/<way id="(\d+)"[^>]*>([\s\S]*?)<\/way>/g)) {
    ways.set(m[1], { id: m[1], nds: [...m[2].matchAll(/<nd ref="(\d+)"/g)].map((n) => n[1]), tags: tagsOf(m[2]) });
  }
  for (const m of xml.matchAll(/<relation id="(\d+)"[^>]*>([\s\S]*?)<\/relation>/g)) {
    const members = [...m[2].matchAll(/<member type="(\w+)" ref="(\d+)" role="([^"]*)"/g)].map((x) => ({ type: x[1], ref: x[2], role: x[3] }));
    rels.set(m[1], { id: m[1], members, tags: tagsOf(m[2]) });
  }
  return { nodes, ways, rels };
}

export const circuit = parseOsm(readFileSync(join(CACHE, 'circuit.osm'), 'utf8'));
export const area = parseOsm(readFileSync(join(CACHE, 'area.osm'), 'utf8'));
const rel = circuit.rels.get(String(cfg.relation));
const startOsm = cfg.startNode ? String(cfg.startNode) : rel.members.find((m) => m.role === 'start').ref;
const skip = new Set((cfg.excludeWays ?? []).map(String));
const lapIds = [...new Set(rel.members.filter((m) => m.type === 'way' && m.role === '' && !skip.has(m.ref)).map((m) => m.ref))]; // some relations list ways twice
const lapWays = lapIds.map((id) => circuit.ways.get(id));

// Chain the one-way member ways into a loop, starting at the start/finish node.
const byFirst = new Map(lapWays.map((w) => [w.nds[0], w]));
let first = lapWays.find((w) => w.nds.includes(startOsm));
let loop = first.nds.slice(first.nds.indexOf(startOsm));
const wayOf = loop.map(() => first.tags.name ?? '');
const used = new Set([first.id]);
for (;;) {
  const end = loop[loop.length - 1];
  let next = byFirst.get(end);
  // City streets are mapped in their everyday direction: take a two-way member backwards when only its far end meets the lap.
  if (!next || used.has(next.id)) {
    const back = lapWays.find((w) => !used.has(w.id) && w.nds[w.nds.length - 1] === end);
    if (back) next = { ...back, nds: [...back.nds].reverse() };
    else if (cfg.street) {
      // Mapping gaps of a few metres where two streets meet: join the nearest loose end.
      const gap = (n) => { const [a, b] = [end, n].map((k) => toUtm(...circuit.nodes.get(k))); return Math.hypot(a[0] - b[0], a[1] - b[1]); };
      const near = lapWays.filter((w) => !used.has(w.id)).flatMap((w) => [[gap(w.nds[0]), w, false], [gap(w.nds.at(-1)), w, true]]).sort((p, q) => p[0] - q[0])[0];
      if (near && near[0] < 25) next = { ...near[1], nds: [end, ...(near[2] ? [...near[1].nds].reverse() : near[1].nds)] };
    }
  }
  if (!next || used.has(next.id)) break;
  used.add(next.id);
  for (const n of next.nds.slice(1)) { loop.push(n); wayOf.push(next.tags.name ?? ''); }
}
const head = first.nds.slice(1, first.nds.indexOf(startOsm) + 1);
for (const n of head) { loop.push(n); wayOf.push(first.tags.name ?? ''); }
if (used.size !== lapWays.length) throw new Error(`chained ${used.size} of ${lapWays.length} ways`);
if (loop[0] !== loop[loop.length - 1]) throw new Error('lap does not close');
loop.pop(); wayOf.pop();

// Start line measured off the image, `startShift` m along the lap from the OSM node: a synthetic node there.
export let startNode = startOsm;
if (cfg.startShift) {
  let k = 0, acc = 0, seg = 0;
  for (; ; k++) {
    if (k === loop.length) throw new Error(`startShift ${cfg.startShift} m is not within the ${acc.toFixed(0)} m lap`);
    const [ae, an] = toUtm(...circuit.nodes.get(loop[k])), [be, bn] = toUtm(...circuit.nodes.get(loop[(k + 1) % loop.length]));
    seg = Math.hypot(be - ae, bn - an);
    if (acc + seg >= cfg.startShift) break;
    acc += seg;
  }
  const t = (cfg.startShift - acc) / seg, a = circuit.nodes.get(loop[k]), b = circuit.nodes.get(loop[(k + 1) % loop.length]);
  startNode = 'start';
  circuit.nodes.set(startNode, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  loop = [startNode, ...loop.slice(k + 1), ...loop.slice(0, k + 1)];
  wayOf.splice(0, wayOf.length, wayOf[k], ...wayOf.slice(k + 1), ...wayOf.slice(0, k + 1));
}

// Local frame: origin at the start/finish node, x east, z south, y up (three.js and sim world).
export const [E0, N0] = toUtm(...circuit.nodes.get(startNode));
export const local = (latlon) => { const [e, n] = toUtm(...latlon); return [e - E0, -(n - N0)]; };
export let ctrl = loop.map((id) => local(circuit.nodes.get(id)));
// Drop near-duplicate nodes.
const keep = [0];
for (let i = 1; i < ctrl.length; i++) {
  const p = ctrl[keep[keep.length - 1]];
  if (Math.hypot(ctrl[i][0] - p[0], ctrl[i][1] - p[1]) > 1.5) keep.push(i);
}
ctrl = keep.map((i) => ctrl[i]);
let ctrlWay = keep.map((i) => wayOf[i]);
// Leave out the mapped nodes in these stretches (m along the lap), where streets are drawn past each other: the curve bridges them.
if (cfg.dropSpans) {
  let acc = 0;
  const at = ctrl.map((p, i) => (i ? (acc += Math.hypot(p[0] - ctrl[i - 1][0], p[1] - ctrl[i - 1][1])) : 0));
  const ok = at.map((s) => !cfg.dropSpans.some(([a, b]) => s > a && s < b));
  ctrl = ctrl.filter((_, i) => ok[i]); ctrlWay = ctrlWay.filter((_, i) => ok[i]);
}

// ---------- centreline: centripetal Catmull-Rom, resampled every STEP metres ----------
function catmull(p0, p1, p2, p3, t) {
  const d = (a, b) => Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]) ** 0.5, 1e-6);
  const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
  const u = t1 + (t2 - t1) * t;
  const L = (a, b, ta, tb) => [0, 1].map((k) => ((tb - u) * a[k] + (u - ta) * b[k]) / (tb - ta));
  const A1 = L(p0, p1, t0, t1), A2 = L(p1, p2, t1, t2), A3 = L(p2, p3, t2, t3);
  const B1 = L(A1, A2, t0, t2), B2 = L(A2, A3, t1, t3);
  return L(B1, B2, t1, t2);
}
const dense = [];
const denseWay = [];
const M = ctrl.length;
for (let i = 0; i < M; i++) {
  const p0 = ctrl[(i - 1 + M) % M], p1 = ctrl[i], p2 = ctrl[(i + 1) % M], p3 = ctrl[(i + 2) % M];
  const n = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 0.25));
  for (let k = 0; k < n; k++) { dense.push(catmull(p0, p1, p2, p3, k / n)); denseWay.push(ctrlWay[i]); }
}
const cum = [0];
for (let i = 1; i <= dense.length; i++) {
  const a = dense[i - 1], b = dense[i % dense.length];
  cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
}
export const length = cum[dense.length];
export const N = Math.round(length / STEP);
export const step = length / N;
let px = new Float64Array(N), pz = new Float64Array(N);
export const sampleWay = [];
for (let i = 0, j = 0; i < N; i++) {
  const s = i * step;
  while (cum[j + 1] < s) j++;
  const t = (s - cum[j]) / (cum[j + 1] - cum[j]);
  const a = dense[j], b = dense[(j + 1) % dense.length];
  px[i] = a[0] + (b[0] - a[0]) * t; pz[i] = a[1] + (b[1] - a[1]) * t;
  sampleWay.push(denseWay[j]);
}

// Circular Gaussian smoothing over samples (sigma in metres).
export function smooth(arr, sigmaM) {
  const sg = sigmaM / step;
  const r = Math.ceil(sg * 3);
  const w = []; let ws = 0;
  for (let k = -r; k <= r; k++) { const v = Math.exp(-(k * k) / (2 * sg * sg)); w.push(v); ws += v; }
  const out = new Float64Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += arr[(i + k + arr.length) % arr.length] * w[k + r];
    out[i] = acc / ws;
  }
  return out;
}
// Light smoothing irons out polyline kinks from coarse OSM nodes without rounding off chicanes.
px = smooth(px, 2.5); pz = smooth(pz, 2.5);
/** Raw OSM centreline, uniformly resampled (before any imagery correction). */
export const osmX = px, osmZ = pz;

