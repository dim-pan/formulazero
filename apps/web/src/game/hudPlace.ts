// Where a HUD block sits, measured from the window edges it is nearest to, so it stays put when the window resizes.
export type Side = -1 | 0 | 1;
/** `x`, `y`: px from the edge (`ax` 0: from the middle); `ax`, `ay`: -1 left/top, 1 right/bottom; `s`: scale. */
export interface Place { ax: Side; ay: -1 | 1; x: number; y: number; s: number; ghost?: true } // ghost: still by its stock spot, so it makes room for a ghost's row
export interface Box { x: number; y: number; w: number; h: number }

export const MIN_SCALE = 0.6;
export const MAX_SCALE = 1.8;
export const EDGE = 14; // px the stock HUD keeps from the window edges
const GAP = 6;
const SNAP = 8;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(Math.max(lo, hi), v));
export const clampScale = (s: number) => clamp(Math.round(s * 20) / 20, MIN_SCALE, MAX_SCALE);

/** `top`: always measured from the top (blocks that grow downwards). */
export function placeOf(b: Box, s: number, vw: number, vh: number, top = false): Place {
  const cx = b.x + b.w / 2;
  const ax: Side = cx < vw / 3 ? -1 : cx > (vw * 2) / 3 ? 1 : 0;
  const ay = top || b.y + b.h / 2 < vh / 2 ? -1 : 1;
  return { ax, ay, s, x: Math.round(ax < 0 ? b.x : ax > 0 ? vw - b.x - b.w : cx - vw / 2), y: Math.round(ay < 0 ? b.y : vh - b.y - b.h) };
}

/** The box a place gives a block that measures `w` x `h` px as drawn, kept inside the window. */
export function boxOf(p: Place, w: number, h: number, vw: number, vh: number): Box {
  const x = p.ax < 0 ? p.x : p.ax > 0 ? vw - p.x - w : vw / 2 + p.x - w / 2;
  return { x: clamp(x, 0, vw - w), y: clamp(p.ay < 0 ? p.y : vh - p.y - h, 0, vh - h), w, h };
}

/** Pulls a dragged box onto the window margins, its middle, or the edges of `others`, when close. */
export function snap(b: Box, others: readonly Box[], vw: number, vh: number): Box {
  const near = (v: number, to: number[]) => to.reduce((best, t) => (Math.abs(t - v) < Math.abs(best - v) ? t : best), v + SNAP + 1);
  const xs = [EDGE, vw - EDGE - b.w, vw / 2 - b.w / 2], ys = [EDGE, vh - EDGE - b.h, vh / 2 - b.h / 2];
  for (const o of others) {
    xs.push(o.x, o.x + o.w - b.w, o.x + o.w + GAP, o.x - GAP - b.w);
    ys.push(o.y, o.y + o.h - b.h, o.y + o.h + GAP, o.y - GAP - b.h);
  }
  const x = near(b.x, xs), y = near(b.y, ys);
  return { ...b, x: Math.abs(x - b.x) <= SNAP ? x : b.x, y: Math.abs(y - b.y) <= SNAP ? y : b.y };
}

const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
/** Where `b` can go without covering `moved` blocks: its own spot, else at a side edge or beside another block, wherever it covers least. */
export function freeSpot(b: Box, moved: readonly Box[], all: readonly Box[], vw: number, vh: number): Box {
  const covers = (to: Box, boxes: readonly Box[]) => boxes.reduce((sum, o) => sum + overlap(to, o), 0);
  if (!covers(b, moved)) return b;
  const xs = [vw - EDGE - b.w, EDGE, ...all.flatMap((o) => [o.x - GAP - b.w, o.x + o.w + GAP]).filter((x) => x >= 0 && x + b.w <= vw)];
  const ys = [b.y, EDGE, ...all.map((o) => o.y + o.h + GAP)].filter((y) => y + b.h <= vh);
  let best = b, least = Infinity;
  for (const x of xs) for (const y of ys) {
    const to = { ...b, x, y };
    const cost = covers(to, all) + 3 * covers(to, moved) + (xs.indexOf(x) > 1 ? 1000 : 0) + Math.abs(y - b.y) + Math.abs(x - b.x); // px²; a free edge is best, then the nearest
    if (cost < least) { best = to; least = cost; }
  }
  return best;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export interface Saved { place?: Place; s?: number; off?: boolean } // s: resized where it stands, without a place
/** A stored layout with anything unknown or malformed dropped. */
export function readLayout(json: string | null, ids: readonly string[]): Record<string, Saved> {
  const out: Record<string, Saved> = {};
  try {
    const v = JSON.parse(json ?? '{}') as Record<string, Saved> | null;
    for (const id of ids) {
      const b = v?.[id], p = b?.place;
      const ok = p && [-1, 0, 1].includes(p.ax) && [-1, 1].includes(p.ay) && num(p.x) && num(p.y) && num(p.s);
      const place: Place | null = ok ? { ax: p.ax, ay: p.ay, x: p.x, y: p.y, s: clampScale(p.s), ...(p.ghost === true ? { ghost: true } : {}) } : null;
      const next: Saved = { ...(place ? { place } : num(b?.s) ? { s: clampScale(b.s) } : {}), ...(b?.off === true ? { off: true } : {}) };
      if (Object.keys(next).length) out[id] = next;
    }
  } catch { /* unreadable: the stock layout */ }
  return out;
}
