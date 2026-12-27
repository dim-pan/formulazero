// What a client drew for the other car, compared with where that car truly was at the same true time.
import { MAX_EXTRAPOLATE_MS } from '@fz/net/interp';
import type { BenchClient } from './client';

export interface Pct { p50: number; p95: number; max: number }

export interface ViewStats {
  /** Frames measured (after warm-up), and the share where the car was hidden or a ghost. */
  frames: number;
  hiddenPct: number;
  ghostPct: number;
  directPct: number;
  /** |error| along the car's direction of travel and across it, m. */
  along: Pct;
  lateral: Pct;
  /** Mean signed along-track error, m (+: drawn ahead of the true car). */
  alongBias: number;
  /** RMS of the error above 2 Hz (along and across combined), m: the drawn car shaking relative to ours (big jumps excluded). */
  wobble: number;
  /** Forward/back direction changes of the along-track error by more than 5 cm, per minute (big jumps excluded). */
  reversalsPerMin: number;
  /** Big jumps: episodes with the car drawn more than 3 m from the true car, per minute; share of frames that far off. */
  jumpsPerMin: number;
  offPct: number;
  /** Share of frames where no update had arrived for longer than the 150 ms prediction cap (the car freezes). */
  cappedPct: number;
  /** RMS along-track error by source, m: clock/stamp timing, predictor, stale data (update older than the cap), smoothing. */
  parts: { timing: number; model: number; stale: number; smoothing: number };
  /** |timing error| (prediction horizon minus the true one), ms. */
  timingMs: Pct;
  /** Our server-time estimate minus the truth, and the stamp error of the update drawn from, ms (mean, RMS). */
  clockErr: { mean: number; rms: number };
  stampErr: { mean: number; rms: number };
  extrapMs: Pct;
  switches: number;
  /** How fast the timing error slides (RMS over 250 ms blocks), as along-track speed of the drawn car, m/s. */
  surge: number;
  /** While on the direct link: the server path's timing minus the direct path's (ms, mean and RMS), and RMS of that
   * times speed, m: how far the car moves when the drawn path switches. */
  pathGap: { mean: number; rms: number; metres: number };
}

export function pct(xs: number[]): Pct {
  if (!xs.length) return { p50: NaN, p95: NaN, max: NaN };
  const s = Float64Array.from(xs).sort();
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))];
  return { p50: at(0.5), p95: at(0.95), max: s[s.length - 1] };
}

/** The worse of the two directions for a metric (larger is worse). */
export const worst = (r: { aSeesB: ViewStats; bSeesA: ViewStats }, f: (v: ViewStats) => number) => Math.max(f(r.aSeesB), f(r.bSeesA));

/** Unit vector along the car's travel (its heading when slow), and its speed. */
export function alongAxis(t: { vx: number; vz: number; fx: number; fz: number }): { ux: number; uz: number; speed: number } {
  const speed = Math.hypot(t.vx, t.vz);
  return speed > 3 ? { ux: t.vx / speed, uz: t.vz / speed, speed } : { ux: t.fx, uz: t.fz, speed };
}

const rms = (xs: number[]) => (xs.length ? Math.sqrt(xs.reduce((a, x) => a + x * x, 0) / xs.length) : NaN);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : NaN);

/** Above this, an error series is "wobble"; below it, slow drift (half-window of the moving average, ms). */
const HP_HALF_MS = 250;
/** A forward/back change smaller than this is not counted, m. */
const REVERSAL_M = 0.05;
/** Frames further apart than this split a series (the car was hidden). */
const GAP_MS = 100;
/** A car drawn further than this from the truth is a big jump, m. */
const JUMP_M = 3;

/** `viewer`'s picture of `remote`, measured from warm-up to the end. */
export function viewStats(viewer: BenchClient, remote: BenchClient, fromT: number): ViewStats {
  const along: number[] = [], lateral: number[] = [], dist: number[] = [], times: number[] = [];
  const timing: number[] = [], model: number[] = [], stale: number[] = [], smoothing: number[] = [], timingMs: number[] = [];
  const calmT: number[] = [], calmAlong: number[] = [], calmLat: number[] = [];
  const clockErr: number[] = [], stampErr: number[] = [], extrap: number[] = [];
  const timingT: number[] = [], timingErr: number[] = [], speeds: number[] = [], gapMs: number[] = [], gapM: number[] = [];
  let frames = 0, hidden = 0, ghost = 0, direct = 0, capped = 0;
  for (const v of viewer.views) {
    if (v.T < fromT) continue;
    const p = remote.trail.physAt(remote.clock.local(v.T));
    const truth = p === null ? null : remote.trail.at(p);
    if (!truth) continue;
    frames++;
    if (v.hidden) { hidden++; continue; }
    if (v.ghost) ghost++;
    if (v.direct) direct++;
    if (v.capped) capped++;
    const { ux, uz, speed } = alongAxis(truth);
    const al = (dx: number, dz: number) => dx * ux + dz * uz;
    const ex = v.x - truth.x, ez = v.z - truth.z;
    along.push(al(ex, ez));
    lateral.push(ex * -uz + ez * ux);
    dist.push(Math.hypot(ex, ez));
    if (dist[dist.length - 1] <= JUMP_M) { calmT.push(v.T); calmAlong.push(along[along.length - 1]); calmLat.push(lateral[lateral.length - 1]); }
    times.push(v.T);
    timing.push(al(v.tx - v.ix, v.tz - v.iz));
    (v.trueAgeMs > MAX_EXTRAPOLATE_MS ? stale : model).push(al(v.ix - truth.x, v.iz - truth.z));
    (v.trueAgeMs > MAX_EXTRAPOLATE_MS ? model : stale).push(0);
    smoothing.push(al(v.x - v.tx, v.z - v.tz));
    if (speed > 3) timingMs.push(Math.abs(timing[timing.length - 1] / speed) * 1000);
    clockErr.push(v.clockErr);
    stampErr.push(v.stampErr);
    if (Number.isFinite(v.stampErr)) { timingT.push(v.T); timingErr.push(v.clockErr - v.stampErr); speeds.push(speed); }
    if (Number.isFinite(v.pathGapMs)) { gapMs.push(v.pathGapMs); gapM.push((v.pathGapMs * speed) / 1000); }
    extrap.push(v.extrapMs);
  }
  const shown = along.length;
  const minutes = shown ? (times[shown - 1] - times[0]) / 60_000 : 0;
  return {
    frames,
    hiddenPct: frames ? (100 * hidden) / frames : NaN,
    ghostPct: shown ? (100 * ghost) / shown : NaN,
    directPct: shown ? (100 * direct) / shown : NaN,
    along: pct(along.map(Math.abs)),
    lateral: pct(lateral.map(Math.abs)),
    alongBias: mean(along),
    wobble: Math.hypot(rms(highPass(calmT, calmAlong)), rms(highPass(calmT, calmLat))),
    reversalsPerMin: minutes > 0 ? reversals(calmT, calmAlong) / minutes : NaN,
    jumpsPerMin: minutes > 0 ? jumps(dist) / minutes : NaN,
    offPct: shown ? (100 * dist.filter((d) => d > JUMP_M).length) / shown : NaN,
    cappedPct: shown ? (100 * capped) / shown : NaN,
    parts: { timing: rms(timing), model: rms(model), stale: rms(stale), smoothing: rms(smoothing) },
    timingMs: pct(timingMs),
    clockErr: { mean: mean(clockErr), rms: rms(clockErr) },
    stampErr: { mean: mean(stampErr), rms: rms(stampErr) },
    extrapMs: pct(extrap),
    switches: viewer.switches,
    surge: surge(timingT, timingErr, speeds),
    pathGap: { mean: mean(gapMs), rms: rms(gapMs), metres: rms(gapM) },
  };
}

/** RMS rate of change of the timing error between 250 ms block means, times speed: m/s of surge. */
const BLOCK_MS = 250;
export function surge(t: number[], timingMs: number[], speed: number[]): number {
  const blocks: { t: number; x: number; v: number }[] = [];
  let i = 0;
  while (i < t.length) {
    const start = t[i];
    let n = 0, x = 0, v = 0;
    for (; i < t.length && t[i] < start + BLOCK_MS; i++) { n++; x += timingMs[i]; v += speed[i]; }
    blocks.push({ t: start, x: x / n, v: v / n });
  }
  const rates: number[] = [];
  for (let k = 1; k < blocks.length; k++) {
    const dt = blocks[k].t - blocks[k - 1].t;
    if (dt > 2 * BLOCK_MS) continue;
    rates.push(((blocks[k].x - blocks[k - 1].x) / dt) * ((blocks[k].v + blocks[k - 1].v) / 2)); // ms/ms * m/s
  }
  return rms(rates);
}

/** Series minus its centred moving average (zero phase), within runs of frames without gaps. */
export function highPass(t: number[], x: number[]): number[] {
  const out: number[] = [];
  let start = 0;
  for (let i = 1; i <= t.length; i++) {
    if (i < t.length && t[i] - t[i - 1] <= GAP_MS) continue;
    let lo = start, hi = start, sum = 0;
    for (let k = start; k < i; k++) {
      while (hi < i && t[hi] <= t[k] + HP_HALF_MS) sum += x[hi++];
      while (t[lo] < t[k] - HP_HALF_MS) sum -= x[lo++];
      out.push(x[k] - sum / (hi - lo));
    }
    start = i;
  }
  return out;
}

/** Direction changes of x by more than REVERSAL_M (hysteresis), within runs of frames without gaps. */
export function reversals(t: number[], x: number[]): number {
  let n = 0, dir = 0, hi = x[0], lo = x[0];
  for (let i = 1; i < x.length; i++) {
    if (t[i] - t[i - 1] > GAP_MS) { dir = 0; hi = lo = x[i]; continue; }
    hi = Math.max(hi, x[i]);
    lo = Math.min(lo, x[i]);
    if (dir >= 0 && x[i] < hi - REVERSAL_M) { if (dir > 0) n++; dir = -1; lo = x[i]; }
    else if (dir <= 0 && x[i] > lo + REVERSAL_M) { if (dir < 0) n++; dir = 1; hi = x[i]; }
  }
  return n;
}

/** Episodes of |x| above JUMP_M (ending once it falls below half of that). */
export function jumps(x: number[]): number {
  let n = 0, inJump = false;
  for (const v of x) {
    if (!inJump && Math.abs(v) > JUMP_M) { n++; inJump = true; } else if (inJump && Math.abs(v) < JUMP_M / 2) inJump = false;
  }
  return n;
}

export interface ContactStats {
  /** Contact episodes each side felt, and the true ones (the real cars overlapping). */
  a: number;
  b: number;
  truth: number;
  /** Episodes both sides felt (starts within MATCH_MS), and the gap between their starts, ms. */
  matched: number;
  oneSided: number;
  startGapMs: Pct;
}

/** Contacts closer than this belong to one episode, ms. */
const EPISODE_GAP_MS = 100;
const MATCH_MS = 150;

/** Start times of contact episodes, from contact moments (true ms, sorted). */
export function episodes(ts: number[]): number[] {
  const out: number[] = [];
  let last = -Infinity;
  for (const t of ts) {
    if (t - last > EPISODE_GAP_MS) out.push(t);
    last = t;
  }
  return out;
}

export function contactStats(a: number[], b: number[], truth: number[]): ContactStats {
  const ea = episodes(a), eb = episodes(b), et = episodes(truth);
  const used = new Set<number>();
  const gaps: number[] = [];
  for (const t of ea) {
    let best = -1;
    for (let i = 0; i < eb.length; i++) if (!used.has(i) && Math.abs(eb[i] - t) <= MATCH_MS && (best < 0 || Math.abs(eb[i] - t) < Math.abs(eb[best] - t))) best = i;
    if (best >= 0) { used.add(best); gaps.push(Math.abs(eb[best] - t)); }
  }
  return { a: ea.length, b: eb.length, truth: et.length, matched: gaps.length, oneSided: ea.length + eb.length - 2 * gaps.length, startGapMs: pct(gaps) };
}
