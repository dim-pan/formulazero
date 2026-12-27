// creator-kit/src/fz.ts
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

// supabase/functions/_shared/trackSpec.ts
var THEMES = ["meadow", "forest", "alpine", "desert"];
var RUNOFFS = ["grass", "gravel", "tarmac"];
var LIMITS = {
  segments: [4, 60],
  straight: [10, 2e3],
  angle: [5, 270],
  radius: [15, 1e3],
  climb: [-60, 60],
  width: [9, 18],
  bank: [0, 15],
  barrier: [3, 40],
  length: [1800, 9e3]
};
var START_STRAIGHT = 240;
var MIN_STRAIGHT = 10;
var MAX_GRADE = 0.14;
var EASE = 10;
var MAX_SPEC_BYTES = 2e4;
var NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .\-\u2019]{1,30}[\p{L}\p{M}\p{N}.]$/u;
var TAKEN = /\b(f1|formula ?(1|one)|fia|monza|silverstone|interlagos|suzuka|yas marina|spa.?francorchamps|red bull ring|circuit de|catalunya|imola|zandvoort|hungaroring|nurburgring|nürburgring|cota|fuck\w*|shit\w*|cunt\w*|nigg\w*|fag\w*|nazi\w*|hitler|rape\w*)\b/iu;
var clampNum = (v, [lo, hi]) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
var wrap = (i, n) => (i % n + n) % n;
var round = (v, d = 0) => {
  const k = 10 ** d;
  return Math.round(v * k) / k + 0;
};
function parseSpec(raw) {
  const errors = [];
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { errors: ["The track must be a JSON object."] };
  if (JSON.stringify(raw).length > MAX_SPEC_BYTES) return { errors: ["The file is too big (20 KB at most)."] };
  const r = raw;
  for (const k of Object.keys(r)) if (!["format", "name", "description", "theme", "width", "segments"].includes(k)) errors.push(`Unknown setting "${k}".`);
  if (r.format !== 1) errors.push('"format" must be 1.');
  const named = checkName(r.name), name2 = "name" in named ? named.name : "";
  if ("error" in named) errors.push(named.error);
  let description;
  if (r.description !== void 0) {
    if (typeof r.description !== "string" || r.description.length > 200) errors.push('"description" must be text of 200 characters at most.');
    else if (TAKEN.test(r.description)) errors.push('"description" uses a real venue, series or blocked word.');
    else description = r.description.trim();
  }
  if (!THEMES.includes(r.theme)) errors.push(`"theme" must be one of ${THEMES.join(", ")}.`);
  const width = r.width === void 0 ? 12 : r.width;
  if (!clampNum(width, LIMITS.width)) errors.push(`"width" must be ${LIMITS.width.join(" to ")} m.`);
  const segments = [];
  if (!Array.isArray(r.segments) || r.segments.length < LIMITS.segments[0] || r.segments.length > LIMITS.segments[1]) {
    errors.push(`"segments" must be a list of ${LIMITS.segments.join(" to ")} pieces.`);
  } else {
    r.segments.forEach((v, i) => {
      const at2 = `Segment ${i + 1}`;
      if (typeof v !== "object" || v === null || Array.isArray(v)) return void errors.push(`${at2} must be an object.`);
      const g = v;
      const kinds = ["straight", "left", "right"].filter((k) => g[k] !== void 0);
      if (kinds.length !== 1) return void errors.push(`${at2} needs exactly one of "straight", "left" or "right".`);
      const turn = kinds[0] !== "straight";
      const out = {};
      for (const [k, val] of Object.entries(g)) {
        if (k === "runoff") {
          if (!RUNOFFS.includes(val)) errors.push(`${at2}: "runoff" must be one of ${RUNOFFS.join(", ")}.`);
        } else {
          const lim = k === "left" || k === "right" ? LIMITS.angle : k === "straight" || k === "climb" || k === "width" || k === "barrier" ? LIMITS[k] : turn && (k === "radius" || k === "bank") ? LIMITS[k] : null;
          if (!lim) {
            errors.push(`${at2}: "${k}" does not apply to a ${turn ? "corner" : "straight"}.`);
            continue;
          }
          if (!clampNum(val, lim)) {
            errors.push(`${at2}: "${k}" must be ${lim[0]} to ${lim[1]}.`);
            continue;
          }
        }
        out[k] = val;
      }
      if (turn && g.radius === void 0) errors.push(`${at2}: a corner needs a "radius".`);
      segments.push(out);
    });
    if (segments[0] && segments[0].straight === void 0) errors.push("Segment 1 must be a straight: the start line is on it.");
  }
  if (errors.length) return { errors };
  return { spec: { format: 1, name: name2, ...description ? { description } : {}, theme: r.theme, width, segments } };
}
function blur(a, half) {
  const n = a.length, out = new Float64Array(n), h = Math.min(Math.round(half), n - 1 >> 1);
  let sum = 0;
  for (let k = -h; k <= h; k++) sum += a[wrap(k, n)];
  for (let i = 0; i < n; i++) {
    out[i] = sum / (2 * h + 1);
    sum += a[wrap(i + h + 1, n)] - a[wrap(i - h, n)];
  }
  return out;
}
function trace(pieces) {
  const length = pieces.reduce((a, p) => a + p.len, 0), n = Math.round(length / 2), step = length / n;
  const raw = new Float64Array(n);
  let s = 0;
  for (const p of pieces) {
    const k = p.turn / p.len, a = s, b = s + p.len;
    if (k !== 0) {
      for (let i = Math.floor(a / step); i < n && i * step < b; i++) {
        const lap = Math.min(b, (i + 1) * step) - Math.max(a, i * step);
        if (lap > 0) raw[i] += k * lap / step;
      }
    }
    s = b;
  }
  const curv = blur(blur(raw, EASE / step), EASE / step);
  const x = new Float64Array(n), z = new Float64Array(n), head = new Float64Array(n);
  let th = 0, px = 0, pz = 0;
  for (let i = 0; i < n; i++) {
    x[i] = px;
    z[i] = pz;
    head[i] = th;
    const mid = th + curv[i] * step / 2;
    px += Math.cos(mid) * step;
    pz += Math.sin(mid) * step;
    th += curv[i] * step;
  }
  return { length, n, step, curv, x, z, head, gx: px, gz: pz };
}
var miss = (gx, gz) => [
  Math.abs(gx) > 5 ? `${round(Math.abs(gx))} m ${gx > 0 ? "ahead of" : "behind"}` : "",
  Math.abs(gz) > 5 ? `${round(Math.abs(gz))} m to the ${gz > 0 ? "right of" : "left of"}` : ""
].filter(Boolean).join(" and ");
function buildLayout(spec) {
  const notes = [], S = spec.segments;
  const total = S.reduce((a, g) => a + (g.right ?? 0) - (g.left ?? 0), 0);
  if (Math.abs(Math.abs(total) - 360) > 30) {
    return { errors: [`The corners must add up to one full turn: 360 degrees more one way than the other. They add up to ${round(Math.abs(total))} (${total < 0 ? "left" : "right"}). Change some angles by ${round(Math.abs(360 - Math.abs(total)))} degrees in total.`] };
  }
  const f = 360 / Math.abs(total);
  if (Math.abs(f - 1) > 1e-3) notes.push(`Corner angles scaled by ${round(f, 3)} to make exactly 360 degrees.`);
  const pieces = S.map((seg) => {
    if (seg.straight !== void 0) return { len: seg.straight, turn: 0, seg };
    const turn = ((seg.right ?? 0) - (seg.left ?? 0)) * f * Math.PI / 180;
    return { len: Math.abs(turn) * seg.radius, turn, seg };
  });
  const most = LIMITS.straight[1];
  const least = pieces.map((_, i) => i === 0 ? START_STRAIGHT : MIN_STRAIGHT);
  if (pieces[0].len < START_STRAIGHT) {
    notes.push(`The first straight needs room for the grid: set to ${START_STRAIGHT} m.`);
    pieces[0].len = START_STRAIGHT;
  }
  const want = pieces.map((p) => p.len);
  const first = trace(pieces);
  let t = first;
  for (let iter = 0; iter < 60 && Math.hypot(t.gx, t.gz) > 0.02; iter++) {
    const dirs = [];
    let th = 0;
    pieces.forEach((p, k) => {
      if (p.turn === 0) dirs.push({ k, cx: Math.cos(th), cz: Math.sin(th), w: Math.max(want[k], 40) ** 2 });
      th += p.turn;
    });
    let solved = false;
    let free = dirs;
    for (let round2 = 0; round2 < 8 && !solved; round2++) {
      let a = 0, b = 0, d = 0;
      for (const { cx, cz, w } of free) {
        a += w * cx * cx;
        b += w * cx * cz;
        d += w * cz * cz;
      }
      const det = a * d - b * b;
      if (free.length < 2 || det < 1e-3 * a * d + 1e-6) break;
      const lx = (-t.gx * d + t.gz * b) / det, lz = (-t.gz * a + t.gx * b) / det;
      const next = free.map((q) => pieces[q.k].len + q.w * (q.cx * lx + q.cz * lz));
      const stuck = free.filter((q, i) => next[i] < least[q.k] && pieces[q.k].len <= least[q.k] + 1e-6 || next[i] > most && pieces[q.k].len >= most - 1e-6);
      if (stuck.length) {
        free = free.filter((q) => !stuck.includes(q));
        continue;
      }
      free.forEach((q, i) => {
        pieces[q.k].len = Math.min(most, Math.max(least[q.k], next[i]));
      });
      solved = true;
    }
    if (!solved) break;
    t = trace(pieces);
  }
  if (Math.hypot(t.gx, t.gz) > 0.5) {
    return { errors: [`The loop does not close: as written, the lap ends ${miss(first.gx, first.gz) || "near"} the start (looking along the first straight). Lengthening or shortening straights cannot fix it with these corners. Add a straight that heads back the other way, or change some angles.`] };
  }
  const changed = pieces.map((p, i) => ({ i, from: want[i], to: p.len })).filter((c) => Math.abs(c.to - c.from) > 1.5);
  if (changed.length) notes.push(`Straights changed to close the loop: ${changed.map((c) => `segment ${c.i + 1} ${round(c.from)} to ${round(c.to)} m`).join(", ")}.`);
  const far = changed.filter((c) => Math.abs(c.to - c.from) > 0.5 * c.from + 20).map((c) => c.i + 1);
  if (far.length) notes.push(`Segment${far.length > 1 ? "s" : ""} ${far.join(", ")} changed by more than half, so the lap may differ from the plan. Keep the result with fix, or change other angles and straights and check again.`);
  const { length, n, step } = t;
  if (length < LIMITS.length[0] || length > LIMITS.length[1]) return { errors: [`The lap is ${round(length)} m. It must be ${LIMITS.length[0]} to ${LIMITS.length[1]} m.`] };
  const at2 = new Int32Array(n);
  const starts = [];
  {
    let s = 0;
    pieces.forEach((p, k) => {
      starts.push(s);
      s += p.len;
      for (let i = Math.ceil(starts[k] / step - 1e-9); i < n && i * step < s; i++) at2[i] = k;
    });
  }
  const per = (v) => Float64Array.from(at2, (k) => v(pieces[k]));
  const half = blur(blur(per((p) => (p.seg.width ?? spec.width) / 2), 15 / step), 15 / step);
  const bank = blur(blur(per((p) => -Math.sign(p.turn) * Math.tan((p.seg.bank ?? 2) * Math.PI / 180)), 14 / step), 14 / step);
  const climbs = pieces.map((p) => p.seg.climb ?? 0), left = climbs.reduce((a, b) => a + b, 0);
  if (Math.abs(left) > 0.5) notes.push(`Climbs add up to ${round(left, 1)} m instead of 0: the difference is spread over the lap.`);
  const slope = per((p) => (p.seg.climb ?? 0) / p.len - left / length);
  let grade = slope;
  for (let w = 30; w <= 160; w += 10) {
    grade = blur(blur(slope, w / step), w / step);
    let bend = 0;
    for (let i = 0; i < n; i++) bend = Math.max(bend, Math.abs(grade[(i + 1) % n] - grade[i]) / step);
    if (bend < 1 / 900) break;
  }
  const steep = grade.reduce((a, g) => Math.max(a, Math.abs(g)), 0);
  if (steep > MAX_GRADE) return { errors: [`The road gets too steep (${round(steep * 100)}%). Keep climbs under ${MAX_GRADE * 100}%: spread them over longer segments.`] };
  const h = new Float64Array(n);
  for (let i = 1; i < n; i++) h[i] = h[i - 1] + (grade[i - 1] + grade[i]) / 2 * step;
  const drift = h[n - 1] + (grade[n - 1] + grade[0]) / 2 * step;
  for (let i = 0; i < n; i++) h[i] -= drift * i / n;
  const kl = new Float64Array(n), kr = new Float64Array(n);
  const cornersAt = [];
  pieces.forEach((p, k) => {
    if (p.turn) cornersAt.push({ a: starts[k], b: starts[k] + p.len, dir: p.turn > 0 ? 1 : -1, radius: p.seg.radius, angle: Math.abs(p.turn), seg: p.seg });
  });
  const paint = (arr, a, b, v) => {
    for (let i = Math.floor(a / step); i <= b / step; i++) arr[wrap(i, n)] = Math.max(arr[wrap(i, n)], v);
  };
  for (const c of cornersAt) {
    if (c.radius > 350 || c.angle < 0.12) continue;
    const inside = c.dir > 0 ? kr : kl, outside = c.dir > 0 ? kl : kr, L = c.b - c.a;
    paint(inside, c.a + Math.min(8, L * 0.2), c.b - Math.min(4, L * 0.1), 1.5);
    paint(outside, c.b - Math.min(12, L * 0.25), c.b + 30, 1.5);
    paint(outside, c.a - 28, c.a + 2, 1.2);
  }
  const kerb = (k) => blur(k, 6 / step).map((v) => v < 0.2 ? 0 : v);
  const kerbL = kerb(kl), kerbR = kerb(kr);
  const wl = new Float64Array(n), wr = new Float64Array(n), rl = new Float64Array(n), rr = new Float64Array(n);
  const kindL = Array.from(at2, () => "grass"), kindR = [...kindL], pullL = new Float64Array(n), pullR = new Float64Array(n);
  for (let i = 0; i < n; i++) wl[i] = wr[i] = pieces[at2[i]].seg.barrier ?? 9;
  for (const c of cornersAt) {
    const kind = c.seg.runoff ?? (c.radius > 250 ? "grass" : spec.theme === "desert" ? "tarmac" : "gravel");
    const deep = c.seg.barrier ?? Math.min(30, 12 + 900 / c.radius);
    const wall = c.dir > 0 ? wl : wr, band = c.dir > 0 ? rl : rr, kinds = c.dir > 0 ? kindL : kindR, pull = c.dir > 0 ? pullL : pullR;
    for (let i = Math.floor((c.a - 25) / step); i <= (c.b + 45) / step; i++) {
      const j = wrap(i, n), into = Math.min(1, (i * step - c.a + 25) / 40, (c.b + 45 - i * step) / 50);
      if (c.seg.barrier === void 0) wall[j] = Math.max(wall[j], deep * into);
      if (into > pull[j]) {
        pull[j] = into;
        kinds[j] = kind;
        band[j] = kind === "grass" ? 0 : into * Math.max(4, deep - 2);
      }
    }
  }
  const smoothL = blur(blur(wl, 14 / step), 10 / step), smoothR = blur(blur(wr, 14 / step), 10 / step);
  const { x, z } = t, nx = new Float64Array(n), nz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = wrap(i - 1, n), b = (i + 1) % n, tx = x[b] - x[a], tz = z[b] - z[a], l = Math.hypot(tx, tz);
    nx[i] = -tz / l;
    nz[i] = tx / l;
  }
  const limit = (side) => Float64Array.from(x, (_, i) => {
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
  const tight = [];
  const wallOf = (want2, lim, k) => {
    const w = Float64Array.from(want2, (v, i) => {
      const edge = half[i] + k[i];
      if (lim[i] < edge + 2) tight.push(i);
      return Math.max(edge + 1.6, Math.min(half[i] + Math.max(v, k[i] + 2), lim[i] - 0.5));
    });
    const m = Math.round(8 / step), low = w.map((_, i) => {
      let v = Infinity;
      for (let q = -m; q <= m; q++) v = Math.min(v, w[wrap(i + q, n)]);
      return v;
    });
    return blur(low, m).map((v, i) => Math.max(half[i] + k[i] + 1.5, Math.min(v, lim[i] - 0.4)));
  };
  const wallL = wallOf(smoothL, limL, kerbL), wallR = wallOf(smoothR, limR, kerbR);
  if (tight.length) {
    const segs = [...new Set(tight.map((i) => at2[i] + 1))];
    return { errors: [`The road runs into itself or is too tight at segment${segs.length > 1 ? "s" : ""} ${segs.slice(0, 8).join(", ")}. Tracks cannot cross. Leave at least 30 m between the centres of two parts of the lap, and keep corner radii well above half the road width.`] };
  }
  const depth = (band, wall, k, kinds) => blur(band, 6 / step).map((v, i) => {
    const d = Math.min(v, wall[i] - half[i] - k[i]);
    return d < 1.5 || kinds[i] === "grass" ? 0 : d;
  });
  const runL = depth(rl, wallL, kerbL, kindL), runR = depth(rr, wallR, kerbR, kindR);
  const at0 = Math.round(pieces[0].len * 0.55 / step), startAt = at0 * step;
  const x0 = x[at0], z0 = z[at0], h0 = h[at0];
  const roll = (a, off = 0, d = 3) => Array.from({ length: n }, (_, i) => round(a[(i + at0) % n] - off, d));
  const curv = Float64Array.from(t.curv);
  const corners = cornersAt.map((c) => ({ s0: wrap(c.a - startAt, length), s1: wrap(c.b - startAt, length), dir: c.dir, radius: c.radius, angle: c.angle })).sort((a, b) => a.s0 - b.s0);
  const lapS = lapTime(curv, half, step, bank);
  return {
    notes,
    closed: { ...spec, segments: S.map((g, i) => g.straight === void 0 ? g : { ...g, straight: round(pieces[i].len) }) },
    layout: {
      length: round(length, 2),
      step: length / n,
      n,
      x: roll(x, x0, 2),
      z: roll(z, z0, 2),
      h: roll(h, h0),
      bank: roll(bank, 0, 4),
      halfWidth: roll(half, 0, 2),
      curv: roll(curv, 0, 6),
      kerbL: roll(kerbL, 0, 2),
      kerbR: roll(kerbR, 0, 2),
      wallL: roll(wallL, 0, 2),
      wallR: roll(wallR, 0, 2),
      runL: roll(runL, 0, 1),
      runR: roll(runR, 0, 1),
      kindL: kindL.map((_, i) => kindL[(i + at0) % n]),
      kindR: kindR.map((_, i) => kindR[(i + at0) % n]),
      corners,
      startAt: round(startAt, 1),
      lapS: round(lapS, 1),
      minLapMs: Math.round(lapS * 1e3 * MIN_LAP)
    }
  };
}
var MIN_LAP = 0.8;
function lapTime(curv, half, step, bank) {
  const n = curv.length, VMAX = 93, vmax = new Float64Array(n), soft = blur(curv, 25 / step);
  for (let i = 0; i < n; i++) {
    const k = Math.abs(soft[i]) * (1 - 0.02 * (half[i] - 1));
    const tilt = bank ? Math.max(0, -Math.sign(soft[i]) * bank[i]) : 0, need = k * (1 - 17 / 9.81 * tilt);
    vmax[i] = need <= 55e-4 ? VMAX : Math.min(VMAX, Math.sqrt((17 + 9.81 * tilt) / (need - 55e-4)));
  }
  const v = Float64Array.from(vmax);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      v[j] = Math.min(v[j], Math.sqrt(v[i] ** 2 + 2 * step * Math.max(0.2, Math.min(14, 640 / Math.max(v[i], 10)) - 8e-4 * v[i] ** 2)));
    }
    for (let i = n - 1; i >= 0; i--) {
      const j = (i + 1) % n;
      v[i] = Math.min(v[i], Math.sqrt(v[j] ** 2 + 2 * step * (16 + 45e-4 * v[j] ** 2)));
    }
  }
  let s = 0;
  for (let i = 0; i < n; i++) s += step / Math.max(v[i], 1);
  return s;
}
function checkSpec(raw) {
  const p = parseSpec(raw);
  if ("errors" in p) return { ok: false, errors: p.errors };
  const b = buildLayout(p.spec);
  return "errors" in b ? { ok: false, errors: b.errors } : { ok: true, spec: p.spec, layout: b.layout, notes: b.notes, closed: b.closed };
}
var LINK_RE = /^(?=.{3,32}$)[a-z0-9]+(-[a-z0-9]+)*$/;
function linkOf(name2) {
  const s = name2.normalize("NFKD").replace(/[\u0300-\u036f'\u2019]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return LINK_RE.test(s) ? s : null;
}
function checkName(raw) {
  const name2 = typeof raw === "string" ? raw.trim().replace(/'/g, "’").replace(/\s+/g, " ") : "";
  if (!NAME.test(name2)) return { error: '"name" must be 3 to 32 letters, digits, spaces, dots, dashes or apostrophes.' };
  if (TAKEN.test(name2)) return { error: '"name" uses a real venue, series or blocked word. Invent a name.' };
  return { name: name2 };
}

// creator-kit/src/fz.ts
var SITE = (process.env.FZ_SITE ?? "https://playformula0.com").replace(/\/$/, "");
var API = process.env.FZ_API ?? `${SITE}/api/creator`;
var KIT = dirname(fileURLToPath(import.meta.url));
var TOKEN = process.env.FZ_TOKEN_FILE ?? join(homedir(), ".formulazero", "creator.json");
var PUBLISHED = join(KIT, "published.json");
var HELP = `FormulaZero creator kit

  node fz.mjs check <track.json>      find problems, show length and lap time
  node fz.mjs fix <track.json>        write the straights that close the loop into the file
  node fz.mjs preview <track.json>    drive it in the browser (private: the track is in the link)
  node fz.mjs login                   connect this computer to your FormulaZero account
  node fz.mjs name "Harbour Hook"     see if a name is free, and the link it gets
  node fz.mjs publish <track.json>    get a link anyone can open; again = a new version
  node fz.mjs publish <track.json> --update   a new version of your track with this name, from another folder or computer
  node fz.mjs rename <link> "Name"    change a track's name and link; lap times stay
  node fz.mjs get <link> [file]       download a published track to build on
  node fz.mjs remove <link>           take one of your tracks down
  node fz.mjs logout [--all]          disconnect this computer, or every computer you connected

Name without Latin letters? Add --link north-ridge to name, publish or rename.`;
var Stop = class extends Error {
  constructor(m, status = 0, yours = false) {
    super(m);
    this.status = status;
    this.yours = yours;
  }
  status;
  yours;
};
var stop = (m) => {
  throw new Stop(m);
};
var readJson = (p, none) => {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return none;
  }
};
function load(file) {
  if (!file) stop("Name a track file, e.g. tracks/harbour-hook.json");
  if (!existsSync(file)) stop(`No file at ${file}`);
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    stop(`${file} is not valid JSON: ${e.message}`);
  }
  const r = checkSpec(raw);
  if (!r.ok) return stop(`${file} has problems:
${r.errors.map((e) => `  - ${e}`).join("\n")}`);
  const L = r.layout, climb = Math.max(...L.h) - Math.min(...L.h);
  console.log(`${r.spec.name}: ${(L.length / 1e3).toFixed(2)} km, ${L.corners.length} corners, ${climb.toFixed(0)} m of height, about ${Math.floor(L.lapS / 60)}:${(L.lapS % 60).toFixed(1).padStart(4, "0")} a lap`);
  for (const n of r.notes) console.log(`  note: ${n}`);
  return r;
}
async function call(body, token2) {
  const res = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json", ...token2 ? { Authorization: `Bearer ${token2}` } : {} }, body: JSON.stringify(body) }).catch(() => {
    throw new Stop("Could not reach FormulaZero. Check the internet connection.", 503);
  });
  const out = await res.json().catch(() => ({ error: `the server answered ${res.status}` }));
  if (!res.ok) throw new Stop([`Failed: ${out.error}`, ...(out.problems ?? []).map((p) => `  - ${p}`)].join("\n"), res.status, out.yours === true);
  return out;
}
var token = () => readJson(TOKEN, {}).token ?? stop("Not connected yet. Run: node fz.mjs login");
var linkFrom = (link) => {
  const m = (link ?? "").match(/(?:\/t\/|[?&]map=t-|^)([a-z0-9]+(?:-[a-z0-9]+)*)\/?(?:[?&#].*)?$/);
  return m ? m[1] : stop("Give the track link, e.g. https://playformula0.com/t/harbour-hook");
};
function open(url) {
  console.log(url);
  if (process.env.FZ_NO_OPEN) return;
  const [cmd, args2] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : ["xdg-open", [url]];
  spawn(cmd, args2, { stdio: "ignore", detached: true }).on("error", () => console.log("Open that link in a browser.")).unref();
}
var commands = {
  check(file) {
    load(file);
    console.log(`Valid. Drive it with: node fz.mjs preview ${file}`);
  },
  fix(file) {
    const r = load(file);
    const lengths = r.closed.segments.filter((g) => g.straight !== void 0).map((g) => g.straight);
    let i = 0;
    writeFileSync(file, readFileSync(file, "utf8").replace(/("straight"\s*:\s*)[\d.eE+]+/g, (_, k) => `${k}${lengths[i++]}`));
    console.log("Straights written to the file.");
  },
  preview(file) {
    const { spec } = load(file);
    open(`${SITE}/?map=draft&mode=trial#t=${deflateRawSync(JSON.stringify(spec), { level: 9 }).toString("base64url")}`);
  },
  async login() {
    const { code, secret, expiresInS } = await call({ action: "connect" });
    console.log(`Your code is ${code}. Sign in on the page that opens, check the code matches and choose Allow.`);
    open(`${SITE}/?connect=${code}`);
    for (const end = Date.now() + expiresInS * 1e3; Date.now() < end; ) {
      await new Promise((r2) => setTimeout(r2, 3e3));
      const r = await call({ action: "poll", secret }).catch((e) => {
        if (e instanceof Stop && (e.status >= 500 || e.status === 429)) return { waiting: true };
        throw e;
      });
      if (r.waiting) continue;
      mkdirSync(dirname(TOKEN), { recursive: true });
      writeFileSync(TOKEN, JSON.stringify({ token: r.token }), { mode: 384 });
      chmodSync(TOKEN, 384);
      console.log(`Connected${r.name ? ` as ${r.name}` : ""}.`);
      return;
    }
    stop("Nobody approved the code in time. Run the login again.");
  },
  async name(name2) {
    if (!name2) stop('Give a name, e.g. node fz.mjs name "Harbour Hook"');
    const r = await call({ action: "name", name: name2, link: linkFlag }, readJson(TOKEN, {}).token);
    if (r.yours) stop(`${r.why} ${UPDATE_HOW}`);
    if (!r.free) stop(String(r.why));
    console.log(`"${name2}" is free: ${SITE}/t/${r.link}`);
  },
  async publish(file) {
    const { spec } = load(file), t = token(), all = readJson(PUBLISHED, {}), key = relative(KIT, resolve(file)).replace(/\\/g, "/");
    const update = all[key] ?? (updateFlag ? linkOf(spec.name) ?? linkFlag : void 0);
    const r = await call({ action: "publish", track: spec, ...update ? { update } : { link: linkFlag } }, t).catch((e) => {
      if (e.yours) stop(`${e.message} ${UPDATE_HOW}`);
      if (update && /not yours/.test(e.message)) stop(`${e.message}
To publish it as a new track, copy the file to a new name.`);
      throw e;
    });
    save({ ...all, [key]: r.link });
    if (r.name !== spec.name) console.log(`  note: the track keeps its name, ${r.name}. To change it: node fz.mjs rename ${r.link} "${spec.name}"`);
    console.log(`Published${r.version > 1 ? ` version ${r.version} (with a fresh leaderboard)` : ""}: ${SITE}/t/${r.link}`);
  },
  async logout() {
    const t = readJson(TOKEN, {}).token;
    if (t || allFlag) {
      await call({ action: "logout", all: allFlag }, t).catch((e) => {
        if (allFlag && e instanceof Stop && e.status === 401) stop("Nothing was disconnected: this computer is not connected itself. Run login first, then logout --all again.");
        throw e;
      });
    }
    rmSync(TOKEN, { force: true });
    console.log(allFlag ? "Every computer is disconnected." : "This computer is disconnected.");
  },
  async rename(link, name2) {
    const track = linkFrom(link);
    if (!name2) stop('Give the new name, e.g. node fz.mjs rename harbour-hook "Coastal Sprint"');
    const r = await call({ action: "rename", track, name: name2, link: linkFlag }, token());
    save(Object.fromEntries(Object.entries(readJson(PUBLISHED, {})).map(([k, v]) => [k, v === track ? String(r.link) : v])));
    console.log(`Now called ${r.name}: ${SITE}/t/${r.link}
Lap times are kept, and the old link still works.`);
  },
  async get(link, file) {
    const r = await call({ action: "get", track: linkFrom(link) });
    const to = file ?? join(KIT, "tracks", `${r.link}.json`);
    if (existsSync(to)) stop(`${to} already exists. Name another file.`);
    const s = r.track;
    const text = JSON.stringify({ ...s, segments: "@" }, null, 2).replace('"@"', () => `[
${s.segments.map((g) => `    ${JSON.stringify(g)}`).join(",\n")}
  ]`);
    writeFileSync(to, `${text}
`);
    console.log(`Saved to ${to}${r.by ? `. Made by ${r.by}: give your version its own name.` : ""}`);
  },
  async remove(link) {
    const track = linkFrom(link);
    await call({ action: "remove", track }, token());
    save(Object.fromEntries(Object.entries(readJson(PUBLISHED, {})).filter(([, v]) => v !== track)));
    console.log("Removed. Its link no longer works.");
  }
};
var UPDATE_HOW = "To make a file its next version (with a fresh leaderboard), publish it with --update.";
var save = (all) => writeFileSync(PUBLISHED, `${JSON.stringify(all, null, 2)}
`);
var argv = process.argv.slice(2);
var at = argv.indexOf("--link");
var linkFlag = at >= 0 ? argv.splice(at, 2)[1] : void 0;
var take = (flag) => {
  const i = argv.indexOf(flag);
  return i >= 0 && !!argv.splice(i, 1);
};
var updateFlag = take("--update");
var allFlag = take("--all");
var [name = "", ...args] = argv;
var run = Object.hasOwn(commands, name) ? commands[name] : null;
if (!run) {
  console.log(HELP);
  process.exitCode = name && name !== "help" ? 1 : 0;
} else {
  try {
    await run(...args);
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    console.error(e.message);
    process.exitCode = 1;
  }
}
