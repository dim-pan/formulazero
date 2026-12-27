// Trackside barriers extruded along the barrier lines: concrete walls with ad boards, Armco on
// posts, catch fences and tyre walls. Merged per material so the whole lap is a handful of draws.
import * as THREE from 'three';
import type { TrackGround } from '@fz/sim/track/ground';
import { at, axes, extrude, Geo, type Frame, type RGB, type V3 } from './geo';
import {
  AD_ATLAS, AD_SLOTS, DIM, fenceAt, isWall, kindAt, linePoint, tyreAt, TYRE_DEPTH, type BarrierKind, type Side,
} from './layout';

/** sRGB hex to linear RGB for vertex colours. */
export const rgb = (hex: number): RGB => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };

const COL = {
  concrete: rgb(0xd9dad6), concreteBack: rgb(0x9c9d99), yellowWall: rgb(0xf2c200), bannerWall: rgb(0x2a2f3a),
  rail: rgb(0xb4b8bc), post: rgb(0x7d8186), fencePost: rgb(0x8a8e92), tyre: rgb(0x161616),
};

// W-beam rail section about its centre: two bulges toward the track (o = 0), flanges behind.
const W_BEAM: [number, number][] = [
  [DIM.railDepth, -DIM.railH / 2], [0, -0.11], [0, -0.05], [0.055, 0], [0, 0.05], [0, 0.11], [DIM.railDepth, DIM.railH / 2],
];

interface Run { side: Side; kind: BarrierKind; fence: boolean; k0: number; frames: Frame[]; raw: Frame[] }

/** Consecutive samples with the same barrier type and fence on one side, as frames. */
function runs(ground: TrackGround): Run[] {
  const out: Run[] = [];
  const n = ground.n, step = ground.data.step;
  for (const side of [-1, 1] as Side[]) {
    let cur: Run | null = null;
    for (let k = 0; k <= n; k++) {
      const i = k % n, s = k * step;
      const kind = kindAt(s % ground.length, side, ground.data.street), fence = fenceAt(s % ground.length, side, ground.data.street);
      const lp = linePoint(ground, side, i);
      const shift = tyreAt(s % ground.length, side, ground.data.street) * TYRE_DEPTH;
      const raw: Frame = { x: lp.x, y: lp.y, z: lp.z, ox: lp.ox, oz: lp.oz, tx: lp.tx, tz: lp.tz };
      const f: Frame = { ...raw, x: lp.x + lp.ox * shift, z: lp.z + lp.oz * shift };
      if (cur && cur.kind === kind && cur.fence === fence) { cur.frames.push(f); cur.raw.push(raw); continue; }
      if (cur) { cur.frames.push(f); cur.raw.push(raw); } // share the boundary sample: no gaps
      if (k === n) break;
      cur = { side, kind, fence, k0: k, frames: [f], raw: [raw] };
      out.push(cur);
    }
  }
  return out;
}

/** Point and frame at arc length u along frames. */
function along(frames: Frame[], arc: number[], u: number): Frame {
  let k = 0;
  while (k < arc.length - 2 && arc[k + 1] < u) k++;
  const t = Math.min(1, Math.max(0, (u - arc[k]) / (arc[k + 1] - arc[k] || 1)));
  const a = frames[k], b = frames[k + 1];
  const L = (p: number, q: number) => p + (q - p) * t;
  return { x: L(a.x, b.x), y: L(a.y, b.y), z: L(a.z, b.z), ox: L(a.ox, b.ox), oz: L(a.oz, b.oz), tx: L(a.tx, b.tx), tz: L(a.tz, b.tz) };
}
const arcOf = (frames: Frame[]) => {
  let u = 0;
  return frames.map((f, k) => (k === 0 ? 0 : (u += Math.hypot(f.x - frames[k - 1].x, f.z - frames[k - 1].z))));
};

/** UV rectangle [u0, v0, u1, v1] of an atlas slot, inset against mip bleed. */
export function slotUV(slot: number, sub = 0, subs = 1): [number, number, number, number] {
  const c = slot % AD_ATLAS.cols, r = Math.floor(slot / AD_ATLAS.cols);
  const w = 1 / AD_ATLAS.cols, h = 1 / AD_ATLAS.rows, e = 6 / 2048;
  const u0 = c * w + (sub / subs) * w, u1 = c * w + ((sub + 1) / subs) * w;
  return [u0 + e, 1 - (r + 1) * h + e, u1 - e, 1 - r * h - e];
}

/** A flat board between two frames, facing the track, textured from an atlas slot. */
function board(g: Geo, a: Frame, b: Frame, o: number, y0: number, y1: number, uv: [number, number, number, number], side: Side): void {
  const n: V3 = [-(a.ox + b.ox) / 2, 0, -(a.oz + b.oz) / 2];
  // Text reads left to right from the track: forward on the left side, backward on the right.
  const [u0, v0, u1, v1] = uv;
  const ua = side < 0 ? u0 : u1, ub = side < 0 ? u1 : u0;
  g.face([at(a, o, y0), at(b, o, y0), at(b, o, y1), at(a, o, y1)], n, [1, 1, 1], [[ua, v0], [ub, v0], [ub, v1], [ua, v1]]);
}

const hash = (a: number, b: number) => {
  let h = (a * 374761393 + b * 668265263) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
};

export interface BarrierGeos { walls: Geo; ads: Geo; metal: Geo; fence: Geo; tyres: Float32Array }

export function buildBarrierGeos(ground: TrackGround): BarrierGeos {
  const walls = new Geo(), ads = new Geo(), metal = new Geo(), fence = new Geo();
  const tyres: number[] = [];
  let boardSerial = 0;

  for (const run of runs(ground)) {
    const { side, kind, frames } = run;
    const arc = arcOf(frames);
    const total = arc[arc.length - 1];
    let top: number; // height the fence starts from
    let fenceO: number;

    if (isWall(kind)) {
      const H = DIM.wallH[kind];
      top = H; fenceO = DIM.wallTop / 2;
      const face = kind === 'board' ? COL.yellowWall : kind === 'banner' ? COL.bannerWall : COL.concrete;
      extrude(walls, frames, [[0, -0.4], [0, H], [DIM.wallTop, H], [DIM.wallBase, -0.4]],
        (e) => (e === 0 ? face : e === 1 ? COL.concrete : COL.concreteBack));
      if (kind !== 'concrete') {
        // Boards cover the track face; sponsors change every ~45 m on banner walls.
        const L = DIM.boardLen;
        for (let u = 0; u + L <= total + 0.01; u += L) {
          const a = along(frames, arc, u), b = along(frames, arc, Math.min(u + L, total));
          const s0 = a.x * 0.37 + a.z * 0.61; // any position hash, stable per spot
          const slot = kind === 'board'
            ? AD_SLOTS.yellow[boardSerial++ % AD_SLOTS.yellow.length]
            : AD_SLOTS.banner[hash(Math.floor(s0 / 45), side + 2) % AD_SLOTS.banner.length];
          board(ads, a, b, -0.025, 0.06, H - 0.04, slotUV(slot), side);
        }
      }
    } else {
      const rails = kind === 'armco3' ? DIM.rails3 : DIM.rails2;
      top = 0; fenceO = 0.55;
      for (const hc of rails) extrude(metal, frames, W_BEAM.map(([o, y]) => [o, y + hc]), COL.rail);
      const postTop = rails[rails.length - 1] + DIM.railH / 2 + 0.05;
      for (let k = 0; k < frames.length - 1; k++) { // one post per 2 m sample, as on real installations
        const f = frames[k];
        metal.box(at(f, 0.15, (postTop - 0.6) / 2), axes(f), [0.06, (postTop + 0.6) / 2, 0.06], COL.post);
      }
    }

    if (run.fence) {
      // Catch fence: posts every 4 m, mesh from the barrier top, top section leaning toward the track.
      const yTop = DIM.fenceH, lean = DIM.fenceLean;
      extrudeFence(fence, frames, arc, fenceO, top, yTop, lean);
      for (let k = 0; k < frames.length; k += DIM.fenceEvery / DIM.postEvery) {
        const f = frames[k];
        const base = at(f, fenceO + 0.06, top - 0.05), mid = at(f, fenceO + 0.06, yTop), tip = at(f, fenceO + 0.06 - lean, yTop + 0.5);
        metal.beam(base, mid, 0.1, COL.fencePost);
        metal.beam(mid, tip, 0.08, COL.fencePost);
      }
    }

    // Tyre walls: a belt on the barrier line, two rows of five-high stacks behind it.
    const raw = run.raw, step = ground.data.step;
    const sOf = (k: number) => ((run.k0 + k) * step) % ground.length;
    for (let k = 0; k < raw.length - 1; k++) {
      if (tyreAt(sOf(k), side, ground.data.street) <= 0 && tyreAt(sOf(k + 1), side, ground.data.street) <= 0) continue;
      // Belts carry sponsor banners like the walls; one 4:1 tile spans two 2 m segments.
      const slot = AD_SLOTS.banner[hash(run.k0 + (k >> 3), side + 5) % AD_SLOTS.banner.length];
      board(ads, raw[k], raw[k + 1], -0.01, -0.05, 1.0, slotUV(slot, k % 2, 2), side);
      if (tyreAt(sOf(k), side, ground.data.street) < 0.6) continue;
      for (let u = 0.31; u < step; u += 0.62) {
        const t = u / step, a = raw[k], b2 = raw[k + 1];
        const f: Frame = { ...a, x: a.x + (b2.x - a.x) * t, y: a.y + (b2.y - a.y) * t, z: a.z + (b2.z - a.z) * t };
        for (const o of [0.33, 0.95]) tyres.push(...at(f, o, -0.05));
      }
    }
  }
  return { walls, ads, metal, fence, tyres: new Float32Array(tyres) };
}

function extrudeFence(g: Geo, frames: Frame[], arc: number[], o: number, y0: number, y1: number, lean: number): void {
  const n = frames.length;
  const strips: [number, number, number, number][] = [[o, y0, o, y1], [o, y1, o - lean, y1 + 0.5]];
  for (const [oa, ya, ob, yb] of strips) {
    const base = g.count;
    for (let k = 0; k < n; k++) {
      const f = frames[k];
      const nn: V3 = [-f.ox, 0, -f.oz];
      g.vert(at(f, oa, ya), nn, [1, 1, 1], arc[k], ya);
      g.vert(at(f, ob, yb), nn, [1, 1, 1], arc[k], yb);
    }
    for (let k = 0; k < n - 1; k++) {
      const a = base + k * 2;
      g.quad(a, a + 2, a + 3, a + 1, [-frames[k].ox, 0, -frames[k].oz]);
    }
  }
}

/** Five tyres stacked (0.6 m wide, 1.0 m tall). Low poly: the belt in front hides the sides. */
export function tyreStackGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.3, 0.3, 1.0, 8, 1, false);
  g.translate(0, 0.5, 0);
  return g;
}
