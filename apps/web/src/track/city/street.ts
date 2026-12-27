// The ground of a street circuit: photo-draped land cut off at the quays, pavements and stone retaining walls behind the
// barriers, the tunnel, quay walls, lamp posts and the mountains behind.
import * as THREE from 'three';
import { barrierLines, type Side } from '@fz/sim/track/barrierLine';
import type { TrackGround } from '@fz/sim/track/ground';
import { rgb } from '../dressing/barriers';
import type { RGB, V3 } from '../dressing/geo';
import type { CityData } from './data';
import { Mesher } from './mesher';

const SINK = 6; // m past a barrier within which the land drops under the pavement
const REACH = 10; // m of pavement or terrace drawn behind each barrier
const FOOT = 1.6; // m behind the barrier where a retaining wall stands
const ONE: RGB = [1, 1, 1];
export const TUNNEL_H = 5.6; // m, road to ceiling (estimate)

export function landGeometry(ground: TrackGround): THREE.BufferGeometry {
  const T = ground.terrain, im = ground.data.imagery, pos = new Float32Array(T.nx * T.nz * 3), uv = new Float32Array(T.nx * T.nz * 2);
  // Under every stretch of road nearby, not just the nearest: legs of a hairpin run side by side at different heights.
  const D = ground.data, cap = new Float32Array(T.nx * T.nz).fill(Infinity);
  for (let i = 0; i < ground.n; i++) {
    const reach = Math.max(D.wallL[i], D.wallR[i]) + SINK, low = Math.min(ground.sectionHeight(i, 0, -D.wallL[i]), ground.sectionHeight(i, 0, D.wallR[i])) - 0.7;
    for (let r = Math.max(0, Math.ceil((D.z[i] - reach - T.z0) / T.cell)); r < T.nz && T.z0 + r * T.cell <= D.z[i] + reach; r++)
      for (let c = Math.max(0, Math.ceil((D.x[i] - reach - T.x0) / T.cell)); c < T.nx && T.x0 + c * T.cell <= D.x[i] + reach; c++)
        if (Math.hypot(T.x0 + c * T.cell - D.x[i], T.z0 + r * T.cell - D.z[i]) < reach) cap[r * T.nx + c] = Math.min(cap[r * T.nx + c], low);
  }
  for (let r = 0; r < T.nz; r++) for (let c = 0; c < T.nx; c++) {
    const k = r * T.nx + c, x = T.x0 + c * T.cell, z = T.z0 + r * T.cell, y = Math.min(T.heights[k], cap[k]);
    pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
    uv[k * 2] = (x - im.x0) / im.width; uv[k * 2 + 1] = (z - im.z0) / im.height;
  }
  const idx = new Uint32Array((T.nx - 1) * (T.nz - 1) * 6);
  let q = 0;
  for (let r = 0; r < T.nz - 1; r++) for (let c = 0; c < T.nx - 1; c++) { const a = r * T.nx + c; idx.set([a, a + T.nx, a + 1, a + 1, a + T.nx, a + T.nx + 1], q); q += 6; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  return g;
}

export interface StreetMeshes { paving: Mesher; verge: Mesher; stone: Mesher; tunnel: Mesher; plain: Mesher; lamps: Mesher; glow: Mesher; posts: [number, number, number][]; pool: Mesher }

export function buildStreet(ground: TrackGround, data: CityData): StreetMeshes {
  const m: StreetMeshes = { paving: new Mesher(), verge: new Mesher(), stone: new Mesher(), tunnel: new Mesher(), plain: new Mesher(), lamps: new Mesher(), glow: new Mesher(), posts: [], pool: new Mesher() };
  const n = ground.n, step = ground.data.step, L = barrierLines(ground), [t0, t1] = ground.data.street!.tunnel;
  const im = ground.data.imagery;
  const inTunnel = (i: number) => i * step >= t0 && i * step <= t1;

  for (const side of [-1, 1] as Side[]) {
    // How far behind the barrier is free before another part of the lap.
    const rows = Array.from({ length: n }, (_, i) => {
      const [x, z] = L.point(side, i), [nx, nz] = L.normal(side, i), ox = nx * side, oz = nz * side;
      let reach = 0;
      for (let o = 0.5; o <= REACH; o += 0.5) {
        const tp = ground.locate(x + ox * o, z + oz * o);
        if (tp && Math.abs(tp.d) < ground.wallAt(tp) + 0.35) break;
        reach = o;
      }
      const w = side < 0 ? ground.data.wallL[i] : ground.data.wallR[i], y = ground.sectionHeight(i, 0, side * w);
      return { x, z, ox, oz, y, reach, out: ground.terrainHeight(x + ox * Math.max(reach, 1), z + oz * Math.max(reach, 1)) };
    });
    // Even out the reach along the lap, so the pavement edge does not jump.
    const reach = rows.map((_, i) => Math.min(...[-2, -1, 0, 1, 2].map((k) => rows[(i + k + n) % n].reach)));
    const out = rows.map((_, i) => { let a = 0; for (let k = -3; k <= 3; k++) a += rows[(i + k + n) % n].out; return a / 7; });
    let u = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, A = rows[i], B = rows[j], ul = u + step;
      u = ul;
      if (inTunnel(i) && inTunnel(j)) continue;
      if (reach[i] < 0.5 || reach[j] < 0.5) continue;
      const P = (R: typeof A, o: number, y: number): V3 => [R.x + R.ox * o, y, R.z + R.oz * o];
      const face: V3 = [-A.ox, 0, -A.oz], up: V3 = [0, 1, 0];
      const flat = (oa: number, ob: number, oc: number, od: number, y: [number, number, number, number]) => {
        const p: [V3, V3, V3, V3] = [P(A, oa, y[0]), P(B, ob, y[1]), P(B, oc, y[2]), P(A, od, y[3])];
        m.paving.quad(p, up, p.map((q) => [q[0] / 4, q[2] / 4]), ONE);
      };
      // Past the pavement the aerial photo carries on.
      const verge = (oa: number, ob: number, y: [number, number, number, number]) => {
        const p: [V3, V3, V3, V3] = [P(A, oa, y[0]), P(B, ob, y[1]), P(B, reach[j], y[2]), P(A, reach[i], y[3])];
        m.verge.quad(p, up, p.map((q) => [(q[0] - im.x0) / im.width, (q[2] - im.z0) / im.height]), ONE);
      };
      const fa = Math.min(FOOT, reach[i] * 0.6), fb = Math.min(FOOT, reach[j] * 0.6), ya = A.y + 0.1, yb = B.y + 0.1, ta = out[i], tb = out[j];
      flat(0.1, 0.1, fb, fa, [ya, yb, yb, ya]);
      if (ta > A.y + 0.9 || tb > B.y + 0.9) {
        const ha = Math.max(ta, ya) + 0.5, hb = Math.max(tb, yb) + 0.5;
        m.stone.quad([P(A, fa, A.y - 0.6), P(B, fb, B.y - 0.6), P(B, fb, hb), P(A, fa, ha)], face, [[(ul - step) / 5, (A.y - 0.6) / 5], [ul / 5, (B.y - 0.6) / 5], [ul / 5, hb / 5], [(ul - step) / 5, ha / 5]], ONE);
        // Coping and the level ground behind it.
        flat(fa, fb, fb + 0.4, fa + 0.4, [ha, hb, hb, ha]);
        verge(fa + 0.4, fb + 0.4, [ha - 0.5, hb - 0.5, tb, ta]);
      } else {
        const wa = Math.min(3.6, reach[i]), wb = Math.min(3.6, reach[j]);
        flat(fa, fb, wb, wa, [ya, yb, yb, ya]);
        verge(wa, wb, [ya, yb, Math.max(tb, yb - 0.5), Math.max(ta, ya - 0.5)]);
      }
    }
    // Lamp posts every 26 m, sides alternating.
    for (let s = side < 0 ? 0 : 13; s < ground.length; s += 26) {
      const i = Math.round(s / step) % n; if (inTunnel(i)) continue;
      const R = rows[i], o = Math.min(0.9, reach[i] * 0.5);
      if (reach[i] > 0.6) m.posts.push([R.x + R.ox * o, R.y, R.z + R.oz * o]);
    }
  }

  tunnel(ground, m, t0, t1);

  // Quay walls down to the water, with a pale stone edge.
  for (const line of data.shore) for (let i = 0; i + 3 < line.length; i += 2) {
    const [ax, az, bx, bz] = line.slice(i, i + 4), l = Math.hypot(bx - ax, bz - az); if (l < 0.1) continue;
    const ya = ground.terrainHeight(ax, az) + 0.02, yb = ground.terrainHeight(bx, bz) + 0.02, nor: V3 = [-(bz - az) / l, 0, (bx - ax) / l], low = data.seaLevel - 1.5;
    m.stone.quad([[ax, low, az], [bx, low, bz], [bx, yb, bz], [ax, ya, az]], nor, [[0, low / 5], [l / 5, low / 5], [l / 5, yb / 5], [0, ya / 5]], ONE);
    m.plain.quad([[ax, ya + 0.03, az], [bx, yb + 0.03, bz], [bx - nor[0] * 0.6, yb + 0.03, bz - nor[2] * 0.6], [ax - nor[0] * 0.6, ya + 0.03, az - nor[2] * 0.6]], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], rgb(0xb9b2a4));
  }
  // Swimming pools: water a hand below a pale coping, with lane lines on the bottom.
  for (const p of data.pools ?? []) {
    const c = [0, 2, 4, 6].map((k) => [p[k], p[k + 1]]), y = Math.max(...c.map(([x, z]) => ground.terrainHeight(x, z))) + 0.45;
    const at = (u: number, v: number, h: number): V3 => [0, 1].map((k) => (c[0][k] * (1 - u) + c[1][k] * u) * (1 - v) + (c[3][k] * (1 - u) + c[2][k] * u) * v).reduce((o, q, k) => { o[k * 2] = q; return o; }, [0, h, 0] as V3);
    const U: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];
    m.pool.quad([at(0, 0, y - 0.12), at(1, 0, y - 0.12), at(1, 1, y - 0.12), at(0, 1, y - 0.12)], [0, 1, 0], U, ONE);
    for (let k = 0; k < 4; k++) {
      const a = c[k], b = c[(k + 1) % 4], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      m.plain.box((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (b[0] - a[0]) / l, (b[1] - a[1]) / l, l / 2 + 1.2, 1.2, y - 1.2, y, rgb(0xcfc8b8));
    }
  }
  for (const p of data.piers) {
    const y = data.seaLevel + 0.9, top: THREE.Vector2[] = []; for (let i = 0; i < p.length; i += 2) top.push(new THREE.Vector2(p[i], p[i + 1]));
    for (const t of THREE.ShapeUtils.triangulateShape(top, [])) m.plain.tri(t.map((k) => [top[k].x, y, top[k].y]) as [V3, V3, V3], [0, 1, 0], [[0, 0], [1, 0], [1, 1]], rgb(0xa39a8a));
    top.forEach((a, i) => { const b = top[(i + 1) % top.length], l = Math.hypot(b.x - a.x, b.y - a.y) || 1; m.plain.quad([[a.x, y - 1.6, a.y], [b.x, y - 1.6, b.y], [b.x, y, b.y], [a.x, y, a.y]], [(b.y - a.y) / l, 0, -(b.x - a.x) / l], [[0, 0], [1, 0], [1, 1], [0, 1]], rgb(0x6f6a60)); });
  }
  return m;
}

/** Inland a closed wall, seaward a parapet with columns and daylight between them, beams and two rows of lamps overhead. */
function tunnel(ground: TrackGround, m: StreetMeshes, t0: number, t1: number): void {
  const n = ground.n, step = ground.data.step, i0 = Math.ceil(t0 / step), i1 = Math.floor(t1 / step), L = barrierLines(ground);
  const row = (i: number, side: Side) => {
    const k = ((i % n) + n) % n, [x, z] = L.point(side, k), [nx, nz] = L.normal(side, k), w = side < 0 ? ground.data.wallL[k] : ground.data.wallR[k];
    return { x, z, ox: nx * side, oz: nz * side, y: ground.sectionHeight(k, 0, side * w) };
  };
  type Row = ReturnType<typeof row>;
  const P = (R: Row, o: number, h: number): V3 => [R.x + R.ox * o, R.y + h, R.z + R.oz * o];
  const concrete = rgb(0x8f8a80), dark = rgb(0x5d5952), lamp: RGB = [1, 0.93, 0.8];
  for (let i = i0; i < i1; i++) {
    const a = row(i, 1), b = row(i + 1, 1), c = row(i, -1), d = row(i + 1, -1), u0 = (i * step) / 8, u1 = ((i + 1) * step) / 8;
    m.tunnel.quad([P(a, 0.5, 0), P(b, 0.5, 0), P(b, 0.5, TUNNEL_H), P(a, 0.5, TUNNEL_H)], [-a.ox, 0, -a.oz], [[u0, 0], [u1, 0], [u1, 1], [u0, 1]], ONE);
    m.plain.quad([P(a, 0.6, TUNNEL_H), P(b, 0.6, TUNNEL_H), P(d, 2.6, TUNNEL_H), P(c, 2.6, TUNNEL_H)], [0, -1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], dark);
    m.plain.quad([P(a, 3, TUNNEL_H + 0.9), P(b, 3, TUNNEL_H + 0.9), P(d, 3, TUNNEL_H + 0.9), P(c, 3, TUNNEL_H + 0.9)], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], concrete);
    m.plain.quad([P(c, 2.6, TUNNEL_H - 0.7), P(d, 2.6, TUNNEL_H - 0.7), P(d, 2.6, TUNNEL_H + 0.9), P(c, 2.6, TUNNEL_H + 0.9)], [c.ox, 0, c.oz], [[0, 0], [1, 0], [1, 1], [0, 1]], concrete);
    m.plain.quad([P(c, 2.2, TUNNEL_H - 0.7), P(d, 2.2, TUNNEL_H - 0.7), P(d, 2.2, TUNNEL_H), P(c, 2.2, TUNNEL_H)], [-c.ox, 0, -c.oz], [[0, 0], [1, 0], [1, 1], [0, 1]], concrete);
    m.paving.quad([P(c, 0.1, 0.1), P(d, 0.1, 0.1), P(d, 3, 0.1), P(c, 3, 0.1)], [0, 1, 0], [[u0 * 2, 0], [u1 * 2, 0], [u1 * 2, 0.7], [u0 * 2, 0.7]], ONE);
    const tx = -c.oz * -1, tz = -c.ox; // along the lap on the left side
    if (i % 3 === 0) m.plain.box(...xz(P(c, 2.35, 0)), tx, tz, 0.35, 0.3, c.y, c.y + TUNNEL_H, concrete);
    if (i % 3 === 0) { // ceiling beam across
      const p = P(a, 0.6, 0), q = P(c, 2.4, 0), l = Math.hypot(q[0] - p[0], q[2] - p[2]);
      m.plain.box((p[0] + q[0]) / 2, (p[2] + q[2]) / 2, (q[0] - p[0]) / l, (q[2] - p[2]) / l, l / 2, 0.25, a.y + TUNNEL_H - 0.4, a.y + TUNNEL_H, concrete, true);
    }
    if (i % 2 === 0) for (const f of [0.3, 0.7]) {
      const at = (R: Row, S: Row): V3 => { const p = P(R, 0, TUNNEL_H - 0.12), q = P(S, 0, TUNNEL_H - 0.12); return [p[0] + (q[0] - p[0]) * f, p[1], p[2] + (q[2] - p[2]) * f]; };
      const p = at(a, c), q = at(b, d), l = Math.hypot(q[0] - p[0], q[2] - p[2]);
      const g = at(a, c), k = at(b, d), w = 2.6, along: V3 = [(k[0] - g[0]) / l, 0, (k[2] - g[2]) / l], y = ground.height(g[0], g[2]) + 0.03;
      const spot = (u: number, v: number): V3 => [g[0] + along[0] * u - along[2] * v, y, g[2] + along[2] * u + along[0] * v];
      m.lamps.quad([spot(-3.4, -w), spot(5.4, -w), spot(5.4, w), spot(-3.4, w)], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], ONE);
      m.glow.box((p[0] + q[0]) / 2, (p[2] + q[2]) / 2, (q[0] - p[0]) / l, (q[2] - p[2]) / l, l * 0.42, 0.14, p[1] - 0.05, p[1] + 0.05, lamp, true);
    }
  }
  // Portals: a concrete frame over each mouth.
  for (const i of [i0, i1]) {
    const a = row(i, 1), c = row(i, -1), p = P(a, 3.2, 0), q = P(c, 3.2, 0), l = Math.hypot(q[0] - p[0], q[2] - p[2]);
    m.plain.box((p[0] + q[0]) / 2, (p[2] + q[2]) / 2, (q[0] - p[0]) / l, (q[2] - p[2]) / l, l / 2, 0.4, a.y + TUNNEL_H - 0.5, a.y + TUNNEL_H + 1.8, rgb(0xd6cfc0), true);
  }
}
const xz = (p: V3): [number, number] => [p[0], p[2]];

/** Mountains to the horizon, open sea left out; the detailed tile covers the middle. */
export function hillGeometry(H: NonNullable<CityData['hills']>, heights: Int16Array, tile: { x0: number; z0: number; w: number; h: number }): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [], n = H.n;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const x = H.x0 + (c + 0.5) * H.cell, z = H.z0 + (r + 0.5) * H.cell;
    const inside = x > tile.x0 + 30 && x < tile.x0 + tile.w - 30 && z > tile.z0 + 30 && z < tile.z0 + tile.h - 30;
    pos.push(x, heights[r * n + c] / 10 - (inside ? 60 : 0), z); uv.push((c + 0.5) / n, (r + 0.5) / n);
  }
  for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) {
    const a = r * n + c; if (heights[a] <= -300 && heights[a + 1] <= -300 && heights[a + n] <= -300 && heights[a + n + 1] <= -300) continue;
    idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
