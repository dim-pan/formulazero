// City buildings: photo-textured fronts in whole bays and storeys, roofs from the aerial photo, and modelled cornices,
// balconies and shopfronts near the lap.
import * as THREE from 'three';
import type { TrackGround } from '@fz/sim/track/ground';
import { rgb } from '../dressing/barriers';
import type { RGB, V3 } from '../dressing/geo';
import type { CityData, Style } from './data';
import { palaceFront } from './landmarks';
import { Mesher, rand } from './mesher';

/** Metres per window bay and storey, and how many of each the texture holds. */
export const FRONTS: Record<Style, { bay: number; storey: number; bays: number; rows: number; tints: number[] }> = {
  belle: { bay: 3.2, storey: 3.5, bays: 4, rows: 4, tints: [0xfff6e6, 0xffffff, 0xf6e0b0, 0xf0d0b4, 0xf9efd8, 0xf2d7a0, 0xe9d9cf] },
  ochre: { bay: 3.1, storey: 3.3, bays: 4, rows: 4, tints: [0xffffff, 0xfff0d0, 0xffd8c0, 0xf7e6b8, 0xffffff, 0xf0c8b0] },
  rose: { bay: 2.8, storey: 3.3, bays: 6, rows: 4, tints: [0xffffff, 0xfff4e4, 0xf5ead8] },
  tower: { bay: 4, storey: 3.05, bays: 4, rows: 4, tints: [0xffffff, 0xf0e6d6, 0xe2ddd6, 0xf6e4cc] },
  concrete: { bay: 3.6, storey: 3.05, bays: 4, rows: 5, tints: [0xffffff, 0xffe8cc, 0xe6e2da, 0xd8dcdc] },
  glass: { bay: 3, storey: 3.3, bays: 4, rows: 5, tints: [0xb4c4ca, 0xc2ccca, 0xa3b4bd] },
  ornate: { bay: 4.2, storey: 5.6, bays: 4, rows: 2, tints: [0xfff4e0] },
  plain: { bay: 4, storey: 4, bays: 1, rows: 1, tints: [0xd9d2c4, 0xc9c4ba] },
};
const SHOP = { h: 4.4, bay: 4, bays: 4 };
const NEAR = 75; // m from the lap for modelled detail
const TRIM: RGB = rgb(0xe9e1d0), WHITE: RGB = rgb(0xeeeeea), RAIL: RGB = [1, 1, 1], COPPER: RGB = rgb(0x567d6e), PLANT: RGB = rgb(0x9a9c9c), ONE: RGB = [1, 1, 1];

export type Layer = Style | 'shops' | 'roof' | 'trim' | 'rail';

export function buildCity(ground: TrackGround, data: CityData): Map<Layer, Mesher> {
  const out = new Map<Layer, Mesher>();
  const layer = (n: Layer) => out.get(n) ?? out.set(n, new Mesher()).get(n)!;
  const im = ground.data.imagery;
  const roofUV = (x: number, z: number): [number, number] => [(x - im.x0) / im.width, (z - im.z0) / im.height];

  for (const B of data.buildings) {
    const F = FRONTS[B.s], r = rand(B.p[0], B.p[1]), tint = rgb(F.tints[Math.floor(r * F.tints.length)]);
    const near = B.d < 260, H = B.t - B.b;
    const shop = near && H > 9 && B.s !== 'glass' && B.s !== 'plain' ? SHOP.h : 0;
    const storeys = Math.max(1, Math.round((H - shop) / F.storey)), v1 = storeys / F.rows;
    for (const ring of [B.p, ...(B.h ?? [])]) {
      const n = ring.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1];
        const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz);
        if (l < 0.15) continue;
        const ux = dx / l, uz = dz / l, nor: V3 = [uz, 0, -ux];
        const wall = (y0: number, y1: number, L: Layer, u1: number, va: number, vb: number, c: RGB, u0 = 0) =>
          layer(L).quad([[ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az]], nor, [[u0, va], [u1, va], [u1, vb], [u0, vb]], c);
        const bays = Math.max(1, Math.round(l / F.bay)), start = Math.floor(rand(ax, az) * F.bays);
        // A short return wall shows blank masonry, not a squeezed window.
        const blank = l < F.bay * 0.6;
        const y0 = B.b + shop;
        if (blank && B.s !== 'glass' && B.s !== 'tower') wall(B.b, B.t, B.s, l / (F.bay * F.bays), 0, H / F.storey / F.rows, tint); // a slice of pier
        else {
          wall(y0, B.t, B.s, (start + bays) / F.bays, 0, v1, tint, start / F.bays);
          if (shop) { const sb = Math.max(1, Math.round(l / SHOP.bay)); wall(B.b, y0, 'shops', sb / SHOP.bays, 0, 1, tint); }
          if (!B.o) wall(B.b - 6, B.b, 'plain', 1, 0, 1, scale(tint, 0.5));
        }
        if (B.d > 160 || blank) continue;
        // Cornice along the roof edge and a string course over the shops.
        const mx = (ax + bx) / 2, mz = (az + bz) / 2, tr = layer('trim');
        const old = B.s === 'belle' || B.s === 'ochre' || B.s === 'rose' || B.s === 'ornate';
        const band = (y: number, h: number, o: number, c: RGB) => tr.box(mx + nor[0] * o / 2, mz + nor[2] * o / 2, ux, uz, l / 2 + o * 0.5, o / 2, y, y + h, c, true);
        band(B.t - 0.35, old ? 0.55 : 0.9, old ? 0.6 : 0.2, old ? TRIM : WHITE);
        if (shop) band(y0 - 0.15, 0.3, old ? 0.35 : 0.15, old ? TRIM : WHITE);
        // Balconies on walls that face the lap.
        const tp = ground.locate(mx, mz);
        if (!tp || Math.abs(tp.d) > NEAR || tp.d * (nor[0] * tp.nx + nor[2] * tp.nz) > 0 || l < 5) continue;
        if (Math.abs(tp.d) < ground.wallAt(tp) + 2.2 || B.s === 'glass' || B.s === 'plain' || B.s === 'ornate') continue;
        const fh = (B.t - y0) / storeys, rail = layer('rail');
        const balcony = (u0: number, u1: number, y: number, deep: number) => {
          const cu = (u0 + u1) / 2, hw = (u1 - u0) / 2, P = (u: number, o: number, yy: number): V3 => [ax + ux * u + nor[0] * o, yy, az + uz * u + nor[2] * o];
          tr.box(ax + ux * cu + nor[0] * deep / 2, az + uz * cu + nor[2] * deep / 2, ux, uz, hw, deep / 2, y - 0.16, y + 0.03, old ? TRIM : WHITE, true);
          const k = (u1 - u0) / 1.0, kd = deep / 1.0;
          const at = B.s === 'tower' || B.s === 'concrete' ? 0.5 : 0; // rail sheet: left half iron, right half glass (packed in v)
          const q = (a: V3, b: V3, nn: V3, uu: number) => rail.quad([a, b, [b[0], b[1] + 1, b[2]], [a[0], a[1] + 1, a[2]]], nn, [[0, at + 0.01], [uu, at + 0.01], [uu, at + 0.49], [0, at + 0.49]], RAIL);
          q(P(u0, deep, y), P(u1, deep, y), nor, k);
          q(P(u0, 0, y), P(u0, deep, y), [-ux, 0, -uz], kd); q(P(u1, 0, y), P(u1, deep, y), [ux, 0, uz], kd);
        };
        for (let s = 0; s < storeys; s++) {
          const y = y0 + s * fh + 0.12;
          if (B.s === 'tower') balcony(0.4, l - 0.4, y, 1.3);
          else if (B.s === 'concrete') { if (l > 6) balcony(0.8, l - 0.8, y, 1); }
          else if (s === 0 || s === storeys - 2) balcony(0.5, l - 0.5, y, 0.85);
          else { const bw = l / bays; for (let b = 0; b < bays; b++) if (rand(ax + b, az + s) < 0.55) balcony((b + 0.5) * bw - 0.85, (b + 0.5) * bw + 0.85, y, 0.55); }
        }
      }
    }
    // Roof: the aerial photo laid over the footprint, at its scanned shape on landmarks.
    const roof = layer('roof');
    if (B.roof) {
      const { x, z, w, v } = B.roof, h = v.length / w, Y = (c: number, q: number) => B.t + Math.min(75, Math.max(0, v[q * w + c])) / 10;
      for (let q = 0; q < h - 1; q++) for (let c = 0; c < w - 1; c++) {
        const k = q * w + c;
        if (v[k] < 0 || v[k + 1] < 0 || v[k + w] < 0 || v[k + w + 1] < 0) continue;
        const P: V3[] = [[x + c, Y(c, q), z + q], [x + c + 1, Y(c + 1, q), z + q], [x + c + 1, Y(c + 1, q + 1), z + q + 1], [x + c, Y(c, q + 1), z + q + 1]];
        const nx = P[0][1] - P[1][1], nz = P[0][1] - P[3][1], nl = Math.hypot(nx, 1, nz);
        (nl > 1.35 ? layer('plain') : roof).quad(P as [V3, V3, V3, V3], [nx / nl, 1 / nl, nz / nl], P.map((p) => roofUV(p[0], p[2])), nl > 1.35 ? COPPER : ONE); // the photo smears on steep parts
      }
    }
    const pts = (f: number[]) => { const a: THREE.Vector2[] = []; for (let i = 0; i < f.length; i += 2) a.push(new THREE.Vector2(f[i], f[i + 1])); return a; };
    const outer = pts(B.p), holes = (B.h ?? []).map(pts), all = outer.concat(...holes), y = B.t - 0.05;
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(outer, holes)) {
      const P = [all[a], all[b], all[c]];
      roof.tri(P.map((q) => [q.x, y, q.y]) as [V3, V3, V3], [0, 1, 0], P.map((q) => roofUV(q.x, q.y)), ONE);
      if (B.o) layer('plain').tri(P.map((q) => [q.x, B.b, q.y]) as [V3, V3, V3], [0, -1, 0], [[0, 0], [1, 0], [1, 1]], TRIM); // underside over the road
    }
  }
  // Lift houses, plant and aerials, so near rooflines are not bare edges.
  for (const B of data.buildings) {
    if (B.d > 220 || B.roof || B.o || B.t - B.b < 9) continue;
    const poly: THREE.Vector2[] = []; for (let i = 0; i < B.p.length; i += 2) poly.push(new THREE.Vector2(B.p[i], B.p[i + 1]));
    const xs = poly.map((p) => p.x), zs = poly.map((p) => p.y), x0 = Math.min(...xs), z0 = Math.min(...zs), w = Math.max(...xs) - x0, h = Math.max(...zs) - z0;
    const l = Math.hypot(poly[1].x - poly[0].x, poly[1].y - poly[0].y) || 1, ux = (poly[1].x - poly[0].x) / l, uz = (poly[1].y - poly[0].y) / l, tr = layer('trim');
    for (let k = 0, put = 0; k < 14 && put < Math.min(6, 1 + (w * h) / 180); k++) {
      const x = x0 + w * rand(x0 + k, z0), z = z0 + h * rand(z0, x0 + k * 3), big = put === 0, hu = big ? 1.9 : 0.5 + rand(x, z) * 0.7, hv = big ? 1.5 : 0.5;
      if (![[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([a, b]) => inPoly(poly, x + ux * a * (hu + 1) - uz * b * (hv + 1), z + uz * a * (hu + 1) + ux * b * (hv + 1)))) continue;
      tr.box(x, z, ux, uz, hu, hv, B.t - 0.1, B.t + (big ? 2.8 : 0.9 + rand(z, x) * 0.5), big ? scale(TRIM, 0.85) : PLANT);
      if (big) tr.box(x + ux, z + uz, ux, uz, 0.03, 0.03, B.t + 2.7, B.t + 5.6, PLANT);
      put++;
    }
  }
  for (const l of data.landmarks ?? []) palaceFront(layer, l, ground.terrainHeight(l.x + Math.sin(l.yaw) * 9, l.z - Math.cos(l.yaw) * 9));
  return out;
}

const inPoly = (p: THREE.Vector2[], x: number, z: number) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i].y > z) !== (p[j].y > z) && x < ((p[j].x - p[i].x) * (z - p[i].y)) / (p[j].y - p[i].y) + p[i].x) c = !c; return c; };
const scale = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
export const tileOf = (s: Style) => FRONTS[s];
