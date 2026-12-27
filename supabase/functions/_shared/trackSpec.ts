// Community tracks: checks a track description (format 1) and works out its road. Shared by the game, the publish
// function and the creator kit. Plain TS, no imports. Published laps depend on this geometry: never change what an
// existing format 1 description produces, add a format 2 instead (trackSpec.test.ts pins it).

export const THEMES = ['meadow', 'forest', 'alpine', 'desert'] as const;
export type Theme = (typeof THEMES)[number];
export const RUNOFFS = ['grass', 'gravel', 'tarmac'] as const;
export type RunoffKind = (typeof RUNOFFS)[number];

export interface Segment {
  /** Straight length, or turn angle (deg) and radius (m, centre of the road). */
  straight?: number;
  left?: number;
  right?: number;
  radius?: number;
  climb?: number; // m gained over the segment
  width?: number; // m, road width
  bank?: number; // deg, into the corner
  runoff?: RunoffKind;
  barrier?: number; // m from the road edge to the barrier
}
export interface TrackSpec {
  format: 1;
  name: string;
  description?: string;
  theme: Theme;
  width: number;
  segments: Segment[];
}

export interface Corner { s0: number; s1: number; dir: -1 | 1; radius: number; angle: number }
/** The solved road: one value per sample, every `step` m, from the start line. x east, z south, y up; + is right. */
export interface TrackLayout {
  length: number;
  step: number;
  n: number;
  x: number[]; z: number[]; h: number[]; bank: number[]; halfWidth: number[];
  /** Curvature, 1/m, + turning right. */
  curv: number[];
  kerbL: number[]; kerbR: number[]; wallL: number[]; wallR: number[];
  /** Depth of gravel or tarmac past the kerb per side, m, and which it is. */
  runL: number[]; runR: number[]; kindL: RunoffKind[]; kindR: RunoffKind[];
  corners: Corner[];
  /** Metres from the start of the first straight to the start line. */
  startAt: number;
  /** A quick lap on this road, s (a simple car model). */
  lapS: number;
  /** Fastest believable lap, ms. */
  minLapMs: number;
}
export type SpecResult = { ok: true; spec: TrackSpec; layout: TrackLayout; notes: string[]; /** The same track with the straights that close the loop. */ closed: TrackSpec } | { ok: false; errors: string[] };

export const LIMITS = {
  segments: [4, 60], straight: [10, 2000], angle: [5, 270], radius: [15, 1000], climb: [-60, 60], width: [9, 18],
  bank: [0, 15], barrier: [3, 40], length: [1800, 9000],
} as const;
const START_STRAIGHT = 240; // m, room for the grid and the line
const MIN_STRAIGHT = 10; // m, how short closing the loop may make one
const MAX_GRADE = 0.14;
const EASE = 10; // m, box half-window of the corner entry and exit easing
const MAX_SPEC_BYTES = 20_000;

/** Names reach the page as text: letters, digits and light punctuation in any script. */
const NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .\-\u2019]{1,30}[\p{L}\p{M}\p{N}.]$/u;
// Real venues and series: tracks use invented names.
const TAKEN = /\b(f1|formula ?(1|one)|fia|monza|silverstone|interlagos|suzuka|yas marina|spa.?francorchamps|red bull ring|circuit de|catalunya|imola|zandvoort|hungaroring|nurburgring|nürburgring|cota|fuck\w*|shit\w*|cunt\w*|nigg\w*|fag\w*|nazi\w*|hitler|rape\w*)\b/iu;

const clampNum = (v: unknown, [lo, hi]: readonly [number, number]) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const wrap = (i: number, n: number) => ((i % n) + n) % n;
const round = (v: number, d = 0) => { const k = 10 ** d; return Math.round(v * k) / k + 0; };

/** Structure and ranges only. Every problem is listed, worded so an AI can fix it. */
export function parseSpec(raw: unknown): { spec: TrackSpec } | { errors: string[] } {
  const errors: string[] = [];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { errors: ['The track must be a JSON object.'] };
  if (JSON.stringify(raw).length > MAX_SPEC_BYTES) return { errors: ['The file is too big (20 KB at most).'] };
  const r = raw as Record<string, unknown>;
  for (const k of Object.keys(r)) if (!['format', 'name', 'description', 'theme', 'width', 'segments'].includes(k)) errors.push(`Unknown setting "${k}".`);
  if (r.format !== 1) errors.push('"format" must be 1.');
  const named = checkName(r.name), name = 'name' in named ? named.name : '';
  if ('error' in named) errors.push(named.error);
  let description: string | undefined;
  if (r.description !== undefined) {
    if (typeof r.description !== 'string' || r.description.length > 200) errors.push('"description" must be text of 200 characters at most.');
    else if (TAKEN.test(r.description)) errors.push('"description" uses a real venue, series or blocked word.');
    else description = r.description.trim();
  }
  if (!THEMES.includes(r.theme as Theme)) errors.push(`"theme" must be one of ${THEMES.join(', ')}.`);
  const width = r.width === undefined ? 12 : r.width;
  if (!clampNum(width, LIMITS.width)) errors.push(`"width" must be ${LIMITS.width.join(' to ')} m.`);
  const segments: Segment[] = [];
  if (!Array.isArray(r.segments) || r.segments.length < LIMITS.segments[0] || r.segments.length > LIMITS.segments[1]) {
    errors.push(`"segments" must be a list of ${LIMITS.segments.join(' to ')} pieces.`);
  } else {
    r.segments.forEach((v: unknown, i: number) => {
      const at = `Segment ${i + 1}`;
      if (typeof v !== 'object' || v === null || Array.isArray(v)) return void errors.push(`${at} must be an object.`);
      const g = v as Record<string, unknown>;
      const kinds = ['straight', 'left', 'right'].filter((k) => g[k] !== undefined);
      if (kinds.length !== 1) return void errors.push(`${at} needs exactly one of "straight", "left" or "right".`);
      const turn = kinds[0] !== 'straight';
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(g)) {
        if (k === 'runoff') { if (!RUNOFFS.includes(val as RunoffKind)) errors.push(`${at}: "runoff" must be one of ${RUNOFFS.join(', ')}.`); } else {
          const lim = k === 'left' || k === 'right' ? LIMITS.angle : k === 'straight' || k === 'climb' || k === 'width' || k === 'barrier' ? LIMITS[k]
            : turn && (k === 'radius' || k === 'bank') ? LIMITS[k] : null;
          if (!lim) { errors.push(`${at}: "${k}" does not apply to a ${turn ? 'corner' : 'straight'}.`); continue; }
          if (!clampNum(val, lim)) { errors.push(`${at}: "${k}" must be ${lim[0]} to ${lim[1]}.`); continue; }
        }
        out[k] = val;
      }
      if (turn && g.radius === undefined) errors.push(`${at}: a corner needs a "radius".`);
      segments.push(out as Segment);
    });
    if (segments[0] && segments[0].straight === undefined) errors.push('Segment 1 must be a straight: the start line is on it.');
  }
  if (errors.length) return { errors };
  return { spec: { format: 1, name, ...(description ? { description } : {}), theme: r.theme as Theme, width: width as number, segments } };
}

/** Circular box blur over +-half samples. */
function blur(a: ArrayLike<number>, half: number): Float64Array {
  const n = a.length, out = new Float64Array(n), h = Math.min(Math.round(half), (n - 1) >> 1);
  let sum = 0;
  for (let k = -h; k <= h; k++) sum += a[wrap(k, n)];
  for (let i = 0; i < n; i++) { out[i] = sum / (2 * h + 1); sum += a[wrap(i + h + 1, n)] - a[wrap(i - h, n)]; }
  return out;
}

interface Piece { len: number; turn: number; seg: Segment } // turn: rad, + right

/** Road centre for these pieces: positions every ~2 m, and how far the end misses the start. */
function trace(pieces: Piece[]) {
  const length = pieces.reduce((a, p) => a + p.len, 0), n = Math.round(length / 2), step = length / n;
  // Curvature averaged exactly over each step, then eased, so the total turn is kept.
  const raw = new Float64Array(n);
  let s = 0;
  for (const p of pieces) {
    const k = p.turn / p.len, a = s, b = s + p.len;
    if (k !== 0) {
      for (let i = Math.floor(a / step); i < n && i * step < b; i++) {
        const lap = Math.min(b, (i + 1) * step) - Math.max(a, i * step);
        if (lap > 0) raw[i] += (k * lap) / step;
      }
    }
    s = b;
  }
  const curv = blur(blur(raw, EASE / step), EASE / step);
  const x = new Float64Array(n), z = new Float64Array(n), head = new Float64Array(n);
  let th = 0, px = 0, pz = 0;
  for (let i = 0; i < n; i++) {
    x[i] = px; z[i] = pz; head[i] = th;
    const mid = th + (curv[i] * step) / 2;
    px += Math.cos(mid) * step; pz += Math.sin(mid) * step;
    th += curv[i] * step;
  }
  return { length, n, step, curv, x, z, head, gx: px, gz: pz };
}

/** Which way a miss is, seen from the start line looking along the first straight. */
const miss = (gx: number, gz: number) => [
  Math.abs(gx) > 5 ? `${round(Math.abs(gx))} m ${gx > 0 ? 'ahead of' : 'behind'}` : '', Math.abs(gz) > 5 ? `${round(Math.abs(gz))} m to the ${gz > 0 ? 'right of' : 'left of'}` : '',
].filter(Boolean).join(' and ');

export function buildLayout(spec: TrackSpec): { layout: TrackLayout; notes: string[]; closed: TrackSpec } | { errors: string[] } {
  const notes: string[] = [], S = spec.segments;
  // One full turn, either way.
  const total = S.reduce((a, g) => a + (g.right ?? 0) - (g.left ?? 0), 0);
  if (Math.abs(Math.abs(total) - 360) > 30) {
    return { errors: [`The corners must add up to one full turn: 360 degrees more one way than the other. They add up to ${round(Math.abs(total))} (${total < 0 ? 'left' : 'right'}). Change some angles by ${round(Math.abs(360 - Math.abs(total)))} degrees in total.`] };
  }
  const f = 360 / Math.abs(total);
  if (Math.abs(f - 1) > 0.001) notes.push(`Corner angles scaled by ${round(f, 3)} to make exactly 360 degrees.`);
  const pieces: Piece[] = S.map((seg) => {
    if (seg.straight !== undefined) return { len: seg.straight, turn: 0, seg };
    const turn = (((seg.right ?? 0) - (seg.left ?? 0)) * f * Math.PI) / 180;
    return { len: Math.abs(turn) * seg.radius!, turn, seg };
  });
  const most = LIMITS.straight[1];
  const least = pieces.map((_, i) => (i === 0 ? START_STRAIGHT : MIN_STRAIGHT));
  if (pieces[0].len < START_STRAIGHT) { notes.push(`The first straight needs room for the grid: set to ${START_STRAIGHT} m.`); pieces[0].len = START_STRAIGHT; }

  // Close the loop by changing straights as little as possible, relative to their length.
  const want = pieces.map((p) => p.len);
  const first = trace(pieces);
  let t = first;
  for (let iter = 0; iter < 60 && Math.hypot(t.gx, t.gz) > 0.02; iter++) {
    const dirs: { k: number; cx: number; cz: number; w: number }[] = [];
    let th = 0;
    pieces.forEach((p, k) => {
      if (p.turn === 0) dirs.push({ k, cx: Math.cos(th), cz: Math.sin(th), w: Math.max(want[k], 40) ** 2 });
      th += p.turn;
    });
    let solved = false;
    let free = dirs;
    for (let round = 0; round < 8 && !solved; round++) {
      let a = 0, b = 0, d = 0;
      for (const { cx, cz, w } of free) { a += w * cx * cx; b += w * cx * cz; d += w * cz * cz; }
      const det = a * d - b * b;
      if (free.length < 2 || det < 1e-3 * a * d + 1e-6) break;
      const lx = (-t.gx * d + t.gz * b) / det, lz = (-t.gz * a + t.gx * b) / det;
      const next = free.map((q) => pieces[q.k].len + q.w * (q.cx * lx + q.cz * lz));
      const stuck = free.filter((q, i) => (next[i] < least[q.k] && pieces[q.k].len <= least[q.k] + 1e-6) || (next[i] > most && pieces[q.k].len >= most - 1e-6));
      if (stuck.length) { free = free.filter((q) => !stuck.includes(q)); continue; }
      free.forEach((q, i) => { pieces[q.k].len = Math.min(most, Math.max(least[q.k], next[i])); });
      solved = true;
    }
    if (!solved) break;
    t = trace(pieces);
  }
  if (Math.hypot(t.gx, t.gz) > 0.5) {
    return { errors: [`The loop does not close: as written, the lap ends ${miss(first.gx, first.gz) || 'near'} the start (looking along the first straight). Lengthening or shortening straights cannot fix it with these corners. Add a straight that heads back the other way, or change some angles.`] };
  }
  const changed = pieces.map((p, i) => ({ i, from: want[i], to: p.len })).filter((c) => Math.abs(c.to - c.from) > 1.5);
  if (changed.length) notes.push(`Straights changed to close the loop: ${changed.map((c) => `segment ${c.i + 1} ${round(c.from)} to ${round(c.to)} m`).join(', ')}.`);
  const far = changed.filter((c) => Math.abs(c.to - c.from) > 0.5 * c.from + 20).map((c) => c.i + 1);
  if (far.length) notes.push(`Segment${far.length > 1 ? 's' : ''} ${far.join(', ')} changed by more than half, so the lap may differ from the plan. Keep the result with fix, or change other angles and straights and check again.`);

  const { length, n, step } = t;
  if (length < LIMITS.length[0] || length > LIMITS.length[1]) return { errors: [`The lap is ${round(length)} m. It must be ${LIMITS.length[0]} to ${LIMITS.length[1]} m.`] };

  // Per-sample settings, still from the start of the first straight.
  const at = new Int32Array(n);
  const starts: number[] = [];
  { let s = 0; pieces.forEach((p, k) => { starts.push(s); s += p.len; for (let i = Math.ceil(starts[k] / step - 1e-9); i < n && i * step < s; i++) at[i] = k; }); }
  const per = (v: (p: Piece) => number) => Float64Array.from(at, (k) => v(pieces[k]));
  const half = blur(blur(per((p) => (p.seg.width ?? spec.width) / 2), 15 / step), 15 / step);
  const bank = blur(blur(per((p) => -Math.sign(p.turn) * Math.tan(((p.seg.bank ?? 2) * Math.PI) / 180)), 14 / step), 14 / step);

  // Heights: the leftover climb is spread over the lap, then crests and dips are rounded until a car stays on the road.
  const climbs = pieces.map((p) => p.seg.climb ?? 0), left = climbs.reduce((a, b) => a + b, 0);
  if (Math.abs(left) > 0.5) notes.push(`Climbs add up to ${round(left, 1)} m instead of 0: the difference is spread over the lap.`);
  const slope = per((p) => (p.seg.climb ?? 0) / p.len - left / length);
  let grade: Float64Array = slope;
  for (let w = 30; w <= 160; w += 10) {
    grade = blur(blur(slope, w / step), w / step);
    let bend = 0;
    for (let i = 0; i < n; i++) bend = Math.max(bend, Math.abs(grade[(i + 1) % n] - grade[i]) / step);
    if (bend < 1 / 900) break;
  }
  const steep = grade.reduce((a, g) => Math.max(a, Math.abs(g)), 0);
  if (steep > MAX_GRADE) return { errors: [`The road gets too steep (${round(steep * 100)}%). Keep climbs under ${MAX_GRADE * 100}%: spread them over longer segments.`] };
  const h = new Float64Array(n);
  for (let i = 1; i < n; i++) h[i] = h[i - 1] + ((grade[i - 1] + grade[i]) / 2) * step;
  const drift = h[n - 1] + ((grade[n - 1] + grade[0]) / 2) * step;
  for (let i = 0; i < n; i++) h[i] -= (drift * i) / n;

  // Kerbs: inside each corner, and outside where cars run wide on entry and exit.
  const kl = new Float64Array(n), kr = new Float64Array(n);
  const cornersAt: { a: number; b: number; dir: -1 | 1; radius: number; angle: number; seg: Segment }[] = [];
  pieces.forEach((p, k) => { if (p.turn) cornersAt.push({ a: starts[k], b: starts[k] + p.len, dir: p.turn > 0 ? 1 : -1, radius: p.seg.radius!, angle: Math.abs(p.turn), seg: p.seg }); });
  const paint = (arr: Float64Array, a: number, b: number, v: number) => { for (let i = Math.floor(a / step); i <= b / step; i++) arr[wrap(i, n)] = Math.max(arr[wrap(i, n)], v); };
  for (const c of cornersAt) {
    if (c.radius > 350 || c.angle < 0.12) continue;
    const inside = c.dir > 0 ? kr : kl, outside = c.dir > 0 ? kl : kr, L = c.b - c.a;
    paint(inside, c.a + Math.min(8, L * 0.2), c.b - Math.min(4, L * 0.1), 1.5);
    paint(outside, c.b - Math.min(12, L * 0.25), c.b + 30, 1.5);
    paint(outside, c.a - 28, c.a + 2, 1.2);
  }
  const kerb = (k: Float64Array) => blur(k, 6 / step).map((v) => (v < 0.2 ? 0 : v));
  const kerbL = kerb(kl), kerbR = kerb(kr);

  // Barriers: close on straights, back on the outside of corners. Run-off fills the outside up to them.
  const wl = new Float64Array(n), wr = new Float64Array(n), rl = new Float64Array(n), rr = new Float64Array(n);
  // Each side takes the run-off of the corner it belongs to most, so neighbours don't repaint each other.
  const kindL: RunoffKind[] = Array.from(at, () => 'grass'), kindR = [...kindL], pullL = new Float64Array(n), pullR = new Float64Array(n);
  for (let i = 0; i < n; i++) wl[i] = wr[i] = pieces[at[i]].seg.barrier ?? 9;
  for (const c of cornersAt) {
    const kind = c.seg.runoff ?? (c.radius > 250 ? 'grass' : spec.theme === 'desert' ? 'tarmac' : 'gravel');
    const deep = c.seg.barrier ?? Math.min(30, 12 + 900 / c.radius);
    const wall = c.dir > 0 ? wl : wr, band = c.dir > 0 ? rl : rr, kinds = c.dir > 0 ? kindL : kindR, pull = c.dir > 0 ? pullL : pullR;
    for (let i = Math.floor((c.a - 25) / step); i <= (c.b + 45) / step; i++) {
      const j = wrap(i, n), into = Math.min(1, (i * step - c.a + 25) / 40, (c.b + 45 - i * step) / 50);
      if (c.seg.barrier === undefined) wall[j] = Math.max(wall[j], deep * into);
      if (into > pull[j]) { pull[j] = into; kinds[j] = kind; band[j] = kind === 'grass' ? 0 : into * Math.max(4, deep - 2); }
    }
  }
  const smoothL = blur(blur(wl, 14 / step), 10 / step), smoothR = blur(blur(wr, 14 / step), 10 / step);

  // No side may reach past the halfway line to another part of the lap, or past its own corner's centre.
  const { x, z } = t, nx = new Float64Array(n), nz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = wrap(i - 1, n), b = (i + 1) % n, tx = x[b] - x[a], tz = z[b] - z[a], l = Math.hypot(tx, tz);
    nx[i] = -tz / l; nz[i] = tx / l;
  }
  const limit = (side: -1 | 1) => Float64Array.from(x, (_, i) => {
    let lim = 80;
    for (let j = 0; j < n; j += 2) {
      const gap = Math.min(wrap(j - i, n), wrap(i - j, n));
      if (gap < 4) continue;
      const dx = x[j] - x[i], dz = z[j] - z[i], along = (dx * nx[i] + dz * nz[i]) * side;
      if (along > 0.05) lim = Math.min(lim, (dx * dx + dz * dz) / (2 * along));
    }
    return lim;
  });
  const limL = limit(-1), limR = limit(1);
  const tight: number[] = [];
  const wallOf = (want: Float64Array, lim: Float64Array, k: Float64Array) => {
    const w = Float64Array.from(want, (v, i) => {
      const edge = half[i] + k[i];
      if (lim[i] < edge + 2) tight.push(i);
      return Math.max(edge + 1.6, Math.min(half[i] + Math.max(v, k[i] + 2), lim[i] - 0.5));
    });
    // Ease the squeezed stretches in: the smallest nearby value, blurred, never wider than allowed.
    const m = Math.round(8 / step), low = w.map((_, i) => { let v = Infinity; for (let q = -m; q <= m; q++) v = Math.min(v, w[wrap(i + q, n)]); return v; });
    return blur(low, m).map((v, i) => Math.max(half[i] + k[i] + 1.5, Math.min(v, lim[i] - 0.4)));
  };
  const wallL = wallOf(smoothL, limL, kerbL), wallR = wallOf(smoothR, limR, kerbR);
  if (tight.length) {
    const segs = [...new Set(tight.map((i) => at[i] + 1))];
    return { errors: [`The road runs into itself or is too tight at segment${segs.length > 1 ? 's' : ''} ${segs.slice(0, 8).join(', ')}. Tracks cannot cross. Leave at least 30 m between the centres of two parts of the lap, and keep corner radii well above half the road width.`] };
  }
  const depth = (band: Float64Array, wall: Float64Array, k: Float64Array, kinds: RunoffKind[]) => blur(band, 6 / step).map((v, i) => { const d = Math.min(v, wall[i] - half[i] - k[i]); return d < 1.5 || kinds[i] === 'grass' ? 0 : d; }); // the blur must not carry a neighbour's run-off onto grass
  const runL = depth(rl, wallL, kerbL, kindL), runR = depth(rr, wallR, kerbR, kindR);

  // Start the lap at the line, partway down the first straight so the grid fits behind it.
  const at0 = Math.round((pieces[0].len * 0.55) / step), startAt = at0 * step;
  const x0 = x[at0], z0 = z[at0], h0 = h[at0];
  const roll = (a: ArrayLike<number>, off = 0, d = 3) => Array.from({ length: n }, (_, i) => round(a[(i + at0) % n] - off, d));
  const curv = Float64Array.from(t.curv);
  const corners: Corner[] = cornersAt.map((c) => ({ s0: wrap(c.a - startAt, length), s1: wrap(c.b - startAt, length), dir: c.dir, radius: c.radius, angle: c.angle })).sort((a, b) => a.s0 - b.s0);
  const lapS = lapTime(curv, half, step, bank);
  return {
    notes,
    closed: { ...spec, segments: S.map((g, i) => (g.straight === undefined ? g : { ...g, straight: round(pieces[i].len) })) },
    layout: {
      length: round(length, 2), step: length / n, n, x: roll(x, x0, 2), z: roll(z, z0, 2), h: roll(h, h0), bank: roll(bank, 0, 4), halfWidth: roll(half, 0, 2),
      curv: roll(curv, 0, 6), kerbL: roll(kerbL, 0, 2), kerbR: roll(kerbR, 0, 2), wallL: roll(wallL, 0, 2), wallR: roll(wallR, 0, 2),
      runL: roll(runL, 0, 1), runR: roll(runR, 0, 1), kindL: kindL.map((_, i) => kindL[(i + at0) % n]), kindR: kindR.map((_, i) => kindR[(i + at0) % n]),
      corners, startAt: round(startAt, 1), lapS: round(lapS, 1), minLapMs: Math.round(lapS * 1000 * MIN_LAP),
    },
  };
}

/** Share of the model's lap that is still believable: the seven built-in circuits' limits sit above it (trackSpec.test.ts). */
const MIN_LAP = 0.8;

/** A point-mass lap (estimates, tuned to the built-in circuits): grip grows with speed, corners open up with road width. */
export function lapTime(curv: ArrayLike<number>, half: ArrayLike<number>, step: number, bank?: ArrayLike<number>): number {
  const n = curv.length, VMAX = 93, vmax = new Float64Array(n), soft = blur(curv, 25 / step);
  for (let i = 0; i < n; i++) {
    const k = Math.abs(soft[i]) * (1 - 0.02 * (half[i] - 1)); // using the width opens the corner
    // v^2 k = 17 + 0.0055 v^2 on the flat; banking adds its share of gravity and presses the car down (friction 17 / g).
    const tilt = bank ? Math.max(0, -Math.sign(soft[i]) * bank[i]) : 0, need = k * (1 - (17 / 9.81) * tilt);
    vmax[i] = need <= 0.0055 ? VMAX : Math.min(VMAX, Math.sqrt((17 + 9.81 * tilt) / (need - 0.0055)));
  }
  const v = Float64Array.from(vmax);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; v[j] = Math.min(v[j], Math.sqrt(v[i] ** 2 + 2 * step * Math.max(0.2, Math.min(14, 640 / Math.max(v[i], 10)) - 0.0008 * v[i] ** 2))); }
    for (let i = n - 1; i >= 0; i--) { const j = (i + 1) % n; v[i] = Math.min(v[i], Math.sqrt(v[j] ** 2 + 2 * step * (16 + 0.0045 * v[j] ** 2))); }
  }
  let s = 0;
  for (let i = 0; i < n; i++) s += step / Math.max(v[i], 1);
  return s;
}

/** The whole check: what the game, the server and the kit all call. */
export function checkSpec(raw: unknown): SpecResult {
  const p = parseSpec(raw);
  if ('errors' in p) return { ok: false, errors: p.errors };
  const b = buildLayout(p.spec);
  return 'errors' in b ? { ok: false, errors: b.errors } : { ok: true, spec: p.spec, layout: b.layout, notes: b.notes, closed: b.closed };
}

/** A small outline of the lap for previews: x, z pairs scaled into 0..1000, y down. */
export function outlineOf(l: TrackLayout, points = 160): number[] {
  const minX = Math.min(...l.x), minZ = Math.min(...l.z), span = Math.max(Math.max(...l.x) - minX, Math.max(...l.z) - minZ) || 1;
  const out: number[] = [];
  for (let k = 0; k < points; k++) { const i = Math.floor((k * l.n) / points); out.push(Math.round(((l.x[i] - minX) / span) * 1000), Math.round(((l.z[i] - minZ) / span) * 1000)); }
  return out;
}

/** Community track ids, one per published version: laps belong to these. A track's id never changes, its name may. */
export const communityId = (id: string, version: number): string => `c-${id}-v${version}`;
export const parseCommunityId = (s: string): { id: string; version: number } | null => {
  const m = /^c-([a-z0-9]{10})-v([1-9]\d{0,3})$/.exec(s);
  return m ? { id: m[1], version: Number(m[2]) } : null;
};

/** The end of a track's address, playformula0.com/t/<link>. */
export const LINK_RE = /^(?=.{3,32}$)[a-z0-9]+(-[a-z0-9]+)*$/;
/** The link a name gets: "Harbour Hook" -> harbour-hook. Null when it has too few Latin letters or digits for one. */
export function linkOf(name: string): string | null {
  const s = name.normalize('NFKD').replace(/[\u0300-\u036f'\u2019]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return LINK_RE.test(s) ? s : null;
}

/** A track's name as shown, or what is wrong with it. Built-in circuits' names are not free either. */
export function checkName(raw: unknown): { name: string } | { error: string } {
  const name = typeof raw === 'string' ? raw.trim().replace(/'/g, '\u2019').replace(/\s+/g, ' ') : '';
  if (!NAME.test(name)) return { error: '"name" must be 3 to 32 letters, digits, spaces, dots, dashes or apostrophes.' };
  if (TAKEN.test(name)) return { error: '"name" uses a real venue, series or blocked word. Invent a name.' };
  return { name };
}
