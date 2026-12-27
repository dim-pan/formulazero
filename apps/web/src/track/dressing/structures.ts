// Overhead structures and trackside furniture: start/finish gantry, footbridges carrying banners,
// the old-banking overpass, braking distance boards, marshal posts and lamp posts.
import type { TrackGround } from '@fz/sim/track/ground';
import { rgb, slotUV } from './barriers';
import { at, axes, Geo, type Frame, type RGB, type V3 } from './geo';
import { AD_SLOTS, linePoint, type Side } from './layout';
import { dressingFor } from '../registry';

const COL = {
  steel: rgb(0x8f959b), darkSteel: rgb(0x3b3f44), black: rgb(0x111214), concrete: rgb(0xb8b7b0),
  white: rgb(0xeeeeea), orange: rgb(0xe0641c), glass: rgb(0x1d2733), green: rgb(0x2f6b3a),
};
// Lamps are HDR vertex colours on an unlit material (bloom picks up the lit ones).
const LAMP = { off: [0.05, 0.004, 0.003] as RGB, green: [0.3, 6, 0.8] as RGB, amber: [4, 2.2, 0.2] as RGB };

// Ad vertex colour red = tyre-spray grime (barrierKit); off for raised banners and distance boards.
const NO_GRIME: [number, number, number] = [0, 1, 1];

export interface StructureGeos { solid: Geo; ads: Geo; lamps: Geo }

const sampleOf = (ground: TrackGround, s: number) => {
  const n = ground.n;
  return ((Math.round(s / ground.data.step) % n) + n) % n;
};
/** Barrier-line frame at lap distance s on one side. */
export const frameAt = (ground: TrackGround, s: number, side: Side): Frame => {
  const p = linePoint(ground, side, sampleOf(ground, s));
  return { x: p.x, y: p.y, z: p.z, ox: p.ox, oz: p.oz, tx: p.tx, tz: p.tz };
};

const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** A span across the track at s: from the left barrier plus `out` to the right barrier plus `out`. */
function span(ground: TrackGround, s: number, out: number) {
  const L = frameAt(ground, s, -1), R = frameAt(ground, s, 1);
  const a = at(L, out, 0), b = at(R, out, 0);
  const y = Math.max(L.y, R.y);
  a[1] = y; b[1] = y;
  const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const u: V3 = [(b[0] - a[0]) / len, 0, (b[2] - a[2]) / len]; // left to right
  const t: V3 = [L.tx, 0, L.tz]; // forward
  return { a, b, u, t, len, y, L, R };
}

/** Banner panels along a span face; tiles are 4:1, so `h` tall panels are 4h long. */
function bannerRow(ads: Geo, a: V3, u: V3, len: number, y0: number, h: number, facing: V3, seed: number) {
  const tile = 4 * h;
  const count = Math.max(1, Math.round(len / tile));
  const w = len / count;
  // Viewer looks along -facing, so their right is (facing.z, 0, -facing.x); text reads along +u if u points right.
  const reads = u[0] * facing[2] - u[2] * facing[0] > 0;
  for (let k = 0; k < count; k++) {
    const p0 = add(a, u, k * w), p1 = add(a, u, (k + 1) * w);
    const slot = AD_SLOTS.banner[(seed + (k >> 1)) % AD_SLOTS.banner.length];
    const [u0, v0, u1, v1] = slotUV(slot);
    const [ua, ub] = reads ? [u0, u1] : [u1, u0];
    ads.face([[p0[0], y0, p0[2]], [p1[0], y0, p1[2]], [p1[0], y0 + h, p1[2]], [p0[0], y0 + h, p0[2]]], facing, NO_GRIME,
      [[ua, v0], [ub, v0], [ub, v1], [ua, v1]]);
  }
}

function gantry(g: StructureGeos, ground: TrackGround) {
  const sp = span(ground, dressingFor(ground.data.id).gantry, 1.2);
  const { a, b, u, t, len, y } = sp;
  const H0 = 6.4, H1 = 7.8, D = 1.4; // clear height, top chord, truss depth
  const back: V3 = [t[0] * D, 0, t[2] * D];
  for (const p of [a, b]) for (const d of [0, 1]) {
    const q = add(p, back, d);
    g.solid.beam([q[0], y - 0.5, q[2]], [q[0], y + H1 + 0.3, q[2]], 0.45, COL.steel);
  }
  // Box truss: four chords, verticals and diagonals every 1.5 m on both faces.
  for (const d of [0, 1]) for (const h of [H0, H1]) {
    const p = add(a, back, d), q = add(b, back, d);
    g.solid.beam([p[0], y + h, p[2]], [q[0], y + h, q[2]], 0.18, COL.steel);
  }
  const bays = Math.round(len / 1.5);
  for (let k = 0; k <= bays; k++) for (const d of [0, 1]) {
    const p = add(add(a, u, (k * len) / bays), back, d);
    g.solid.beam([p[0], y + H0, p[2]], [p[0], y + H1, p[2]], 0.08, COL.steel);
    if (k < bays) {
      const q = add(p, u, len / bays);
      g.solid.beam([p[0], y + H0, p[2]], [q[0], y + H1, q[2]], 0.06, COL.steel);
    }
  }
  // Fascia facing the approaching cars, with sponsor panels.
  const facing: V3 = [-t[0], 0, -t[2]];
  const f0 = add(a, facing, 0.12);
  bannerRow(g.ads, f0, u, len, y + H0 - 0.1, 1.5, facing, 4);
  // Start light pod under the centre: 5 columns of lamp pairs, plus the green "go" row.
  const mid = lerp3(a, b, 0.5);
  const podW = 3.2, podH = 1.1, podY = y + H0 - 0.15 - podH / 2;
  const fr: [V3, V3, V3] = [u, [0, 1, 0], [-t[0], 0, -t[2]]];
  g.solid.box([mid[0], podY, mid[2]], fr, [podW / 2, podH / 2, 0.25], COL.black);
  for (let c = 0; c < 5; c++) for (let r = 0; r < 3; r++) {
    const off = (c - 2) * 0.6;
    const p = add([mid[0], podY + 0.3 - r * 0.3, mid[2]], u, off);
    const q = add(p, facing, 0.26);
    const col = r === 2 && (c === 0 || c === 4) ? LAMP.green : LAMP.off;
    g.lamps.box(q, fr, [0.11, 0.11, 0.02], col);
  }
}

function footbridge(g: StructureGeos, ground: TrackGround, s: number, seed: number) {
  const sp = span(ground, s, 4.5);
  const { a, b, u, t, len, y } = sp;
  const H = 6.2, deck = 0.5, W = 2.6;
  const fr: [V3, V3, V3] = [u, [0, 1, 0], t];
  const mid = lerp3(a, b, 0.5);
  g.solid.box([mid[0], y + H + deck / 2, mid[2]], fr, [len / 2 + 1.5, deck / 2, W / 2], COL.darkSteel);
  // Banner parapets on both faces.
  for (const sgn of [-1, 1]) {
    const facing: V3 = [t[0] * sgn, 0, t[2] * sgn];
    const p = add(add(a, facing, W / 2 + 0.03), u, -1.5);
    bannerRow(g.ads, p, u, len + 3, y + H - 0.25, 2.0, facing, seed + (sgn > 0 ? 3 : 0));
  }
  // Stair towers at both ends: four posts, landings and a roof.
  for (const [end, dir] of [[a, -1], [b, 1]] as [V3, number][]) {
    const c = add(end, u, dir * 2.2);
    for (const du of [-1.4, 1.4]) for (const dt of [-1.4, 1.4]) {
      const q = add(add(c, u, du), t, dt);
      g.solid.beam([q[0], y - 0.3, q[2]], [q[0], y + H + 2.6, q[2]], 0.18, COL.steel);
    }
    for (const h of [H / 2, H + deck, H + 2.6]) g.solid.box([c[0], y + h, c[2]], fr, [1.5, 0.08, 1.5], COL.darkSteel);
    // Stair flights as sloped slabs.
    const s0 = add(add(c, t, -1.0), u, -1), s1 = add(add(c, t, 1.0), u, 1);
    g.solid.beam([s0[0], y, s0[2]], [s1[0], y + H / 2, s1[2]], 1.0, COL.steel, 0.15);
    g.solid.beam([s1[0], y + H / 2, s1[2]], [s0[0], y + H, s0[2]], 1.0, COL.steel, 0.15);
  }
}

function bankingBridge(g: StructureGeos, ground: TrackGround, s: number) {
  const sp = span(ground, s, 3);
  const { a, b, u, t, len, y } = sp;
  const H = 5.6, deck = 1.3, W = 14;
  const fr: [V3, V3, V3] = [u, [0, 1, 0], t];
  const mid = lerp3(a, b, 0.5);
  g.solid.box([mid[0], y + H + deck / 2, mid[2]], fr, [len / 2 + 6, deck / 2, W / 2], COL.concrete);
  for (const [end, dir] of [[a, -1], [b, 1]] as [V3, number][]) {
    const c = add(end, u, dir * 1.0);
    g.solid.box([c[0], y + (H - 1) / 2, c[2]], fr, [1.0, (H + 1) / 2, W / 2], COL.concrete);
  }
  for (const sgn of [-1, 1]) {
    const facing: V3 = [t[0] * sgn, 0, t[2] * sgn];
    bannerRow(g.ads, add(a, facing, W / 2 + 0.03), u, len, y + H + 0.1, 1.1, facing, 9);
  }
}

/** Slow corners reached from a straight: lap distance of the apex and the outside of the turn. */
export function slowCorners(ground: TrackGround): [number, Side][] {
  const D = ground.data, n = ground.n, k = Math.max(1, Math.round(6 / D.step));
  const head = (i: number) => Math.atan2(D.z[(i + 1) % n] - D.z[i], D.x[(i + 1) % n] - D.x[i]);
  const curv = Array.from({ length: n }, (_, i) => {
    const d = head((i + k) % n) - head((i - k + n) % n);
    return Math.atan2(Math.sin(d), Math.cos(d)) / (2 * k * D.step); // + turning right
  });
  const out: [number, Side][] = [];
  const reach = Math.round(150 / D.step), near = Math.round(25 / D.step);
  for (let i = 0; i < n; i++) {
    const c = Math.abs(curv[i]);
    if (c < 1 / 70) continue; // slow: radius under 70 m
    let peak = true;
    for (let j = -near; j <= near && peak; j++) if (Math.abs(curv[(i + j + n) % n]) > c) peak = false;
    if (!peak) continue;
    // Turn-in: back from the apex to where the bend opens wider than 300 m (at most 150 m).
    let entry = 1;
    while (entry < reach && Math.abs(curv[(i - entry + n) % n]) > 1 / 300) entry++;
    // From a straight: the 100 m before the turn-in is no tighter than 120 m radius.
    let straight = true;
    for (let j = entry; j <= entry + Math.round(100 / D.step) && straight; j++) if (Math.abs(curv[(i - j + n) % n]) > 1 / 120) straight = false;
    if (straight) out.push([((i - Math.max(0, entry - Math.round(40 / D.step)) + n) % n) * D.step, curv[i] > 0 ? -1 : 1]);
  }
  // One set of boards per corner: drop any within 200 m after the previous one.
  out.sort((a, b) => a[0] - b[0]);
  return out.filter(([s0], k) => k === 0 || s0 - out[k - 1][0] > 200);
}

function distanceBoards(g: StructureGeos, ground: TrackGround) {
  // Low boards just in front of the barrier, facing the approaching cars (frame 037).
  const boards = dressingFor(ground.data.id).distanceBoards;
  for (const [sc, side] of boards === 'auto' ? slowCorners(ground) : boards) {
    [150, 100, 50].forEach((d, k) => {
      const f = frameAt(ground, sc - d, side);
      const c = at(f, -0.35, 0);
      const facing: V3 = [-f.tx, 0, -f.tz];
      const right: V3 = [f.ox * side, 0, f.oz * side]; // the driver's right, as they face the board
      for (const off of [-0.35, 0.35]) g.solid.beam(add(c, right, off), add(add(c, right, off), [0, 1, 0], 0.4), 0.06, COL.steel);
      g.solid.box([c[0], c[1] + 0.9, c[2]], [right, [0, 1, 0], facing], [0.52, 0.52, 0.03], COL.white);
      const [u0, v0, u1, v1] = slotUV(AD_SLOTS.distance, k, 4);
      const p = add(c, facing, 0.035);
      const l = add(p, right, -0.5), r = add(p, right, 0.5);
      g.ads.face([[l[0], c[1] + 0.4, l[2]], [r[0], c[1] + 0.4, r[2]], [r[0], c[1] + 1.4, r[2]], [l[0], c[1] + 1.4, l[2]]], facing, NO_GRIME,
        [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
    });
  }
}

function marshalPosts(g: StructureGeos, ground: TrackGround) {
  let side: Side = 1;
  for (let s = dressingFor(ground.data.id).marshalEvery / 2; s < ground.length; s += dressingFor(ground.data.id).marshalEvery, side = (-side) as Side) {
    const f = frameAt(ground, s, side);
    const ax = axes(f);
    const c = at(f, 3.2, 0);
    g.solid.box([c[0], c[1] + 1.15, c[2]], ax, [1.2, 1.3, 1.0], COL.white);
    g.solid.box([c[0], c[1] + 2.5, c[2]], ax, [1.45, 0.08, 1.25], COL.orange);
    // Window band facing the track.
    const w = at(f, 2.18, 1.6);
    g.solid.box(w, ax, [0.95, 0.35, 0.02], COL.glass);
    // Flag light panel on a pole beside the barrier, facing approaching cars.
    const p = at(f, 1.0, 0, -2);
    g.solid.beam(p, [p[0], p[1] + 3.2, p[2]], 0.1, COL.darkSteel);
    const pane: V3 = [p[0], p[1] + 3.2, p[2]];
    const fr: [V3, V3, V3] = [[f.ox, 0, f.oz], [0, 1, 0], [-f.tx, 0, -f.tz]];
    g.solid.box(pane, fr, [0.5, 0.35, 0.06], COL.black);
    g.lamps.box(add(pane, [-f.tx, 0, -f.tz], 0.07), fr, [0.42, 0.27, 0.01], LAMP.off);
  }
}

function lampPosts(g: StructureGeos, ground: TrackGround) {
  const poles = dressingFor(ground.data.id).lightPoles;
  if (!poles) return;
  const { from, to, every } = poles;
  for (let s = from; s < to; s += every) for (const side of [-1, 1] as Side[]) {
    const f = frameAt(ground, s % ground.length, side);
    const base = at(f, 4.5, -0.3);
    const top: V3 = [base[0], base[1] + 14.3, base[2]];
    g.solid.beam(base, top, 0.28, COL.steel);
    const arm = at(f, 3.2, 14);
    g.solid.beam(top, arm, 0.12, COL.steel);
    g.solid.box(arm, axes(f), [0.35, 0.12, 0.6], COL.darkSteel);
  }
}

export function buildStructureGeos(ground: TrackGround): StructureGeos {
  const g: StructureGeos = { solid: new Geo(), ads: new Geo(), lamps: new Geo() };
  gantry(g, ground);
  const d = dressingFor(ground.data.id);
  d.footbridges.forEach((s, k) => footbridge(g, ground, s, k * 3 + 1));
  if (d.bankingBridge !== null) bankingBridge(g, ground, d.bankingBridge);
  distanceBoards(g, ground);
  marshalPosts(g, ground);
  lampPosts(g, ground);
  return g;
}

/** Spots for the camera cranes: position on the ground and yaw to face the track. */
export function cranePlacements(ground: TrackGround): { p: V3; yaw: number }[] {
  return dressingFor(ground.data.id).cameraCranes.map(([s, side]) => {
    const f = frameAt(ground, s, side);
    return { p: at(f, 4.5, 0), yaw: Math.atan2(f.oz, -f.ox) };
  });
}

export { COL as STRUCTURE_COLOURS };
