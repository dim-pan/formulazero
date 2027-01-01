// Lap energy and active-aero strategy, computed from the track layout with the quasi-steady-state lap model.
//
// 2026 rules this follows (FIA Section B/C, 2026):
// - Straight-line mode (low-drag wings) is only available inside FIA-designated zones on the straights, every
//   lap; the wings return to corner mode under braking or at the end of the zone.
// - The energy store has a 4 MJ usable window and harvest is capped per lap (rechargePerLap), so over a run of
//   laps the MGU-K can only deploy about what it harvests. Where to spend it is a strategy choice: teams
//   simulate the lap-time gain per joule on each straight and spend energy where it buys the most time.
import { closedPath, qssLap, type Path, type QssOptions } from './calibration/qss';
import type { CarParams } from './params';

export interface Segment {
  kind: 'straight' | 'corner';
  label: string; // S1, S2... and T1, T2... in lap order
  s0: number; // lap distance, m
  s1: number;
}

export interface StraightPlan {
  label: string;
  s0: number;
  s1: number;
  deploy: number; // m of MGU-K deployment from the corner exit
  msPerMJ: number; // lap time gained per MJ by the last chunk allocated here
}

export interface EnergyPlan {
  step: number; // m between plan samples
  length: number; // lap length, m
  segments: Segment[];
  straightZones: [number, number][]; // [s0, s1] lap distances where straight mode is allowed
  clipZones: [number, number][]; // where superclipping is allowed: the same straights, right to their end
  deployZones: [number, number][]; // [s0, s1] where the MGU-K deploys
  straights: StraightPlan[];
  lapTime: number; // s, with the plan
  baseLapTime: number; // s, no deployment
  greedyLapTime: number; // s, deploying whenever charged (the old behaviour), same energy rules
  deployed: number; // J per lap
  harvested: number; // J per lap, braking plus superclip
  clipKmh: number; // superclip (harvest at full throttle) above this speed
  /** Per plan sample (every `step` m): energy still to come from here to the line, J at the store. */
  harvestAhead: Float32Array;
  deployAhead: Float32Array;
  endSoc: number; // J the plan aims to cross the line with (qualifying: small reserve; race: where it started)
  startSoc: number; // J the plan starts the lap with at the line (qualifying: full; race: half)
}

/** Spendable energy beyond the plan: battery plus expected harvest, minus planned use and the target (out lap: start charge). */
export function energySurplus(plan: EnergyPlan, s: number, soc: number, lapHarvestLeft: number, outLap = false): number {
  const n = plan.harvestAhead.length;
  const i = Math.floor((((s % plan.length) + plan.length) % plan.length) / plan.step) % n;
  return soc + Math.min(plan.harvestAhead[i], lapHarvestLeft) - plan.deployAhead[i] - (outLap ? plan.startSoc : plan.endSoc);
}

/** Deploy now: in a planned window (not before the first crossing, they belong to the previous lap) or on surplus. */
export function deployNow(plan: EnergyPlan, s: number, soc: number, lapHarvestLeft: number, outLap: boolean): boolean {
  return energySurplus(plan, s, soc, lapHarvestLeft, outLap) > 0 || (!outLap && inZones(plan.deployZones, s, plan.length));
}

const RESERVE = 0.2e6; // J kept in the store at the end of a qualifying lap, and of a race
const RACE_GIVE = 2e6; // J behind the plan at which a race window gives up all its power (estimate, from simulated laps)
const RACE_KEEPS = 0.4e6; // J a race window leaves in the store, for the boost (estimate)

/** J the plan spends over the next `to` m. */
export function plannedSpend(plan: EnergyPlan, s: number, to: number): number {
  const d = plan.deployAhead, at = (x: number) => d[Math.floor((((x % plan.length) + plan.length) % plan.length) / plan.step) % d.length];
  const a = at(s), b = at(s + to);
  return a >= b ? a - b : a + d[0] - b;
}

const RACE_SPARE = 0.25e6; // J over the plan from which a race car spends it: down to the plan in one go, not in flickers (estimate)

/** J a race car with this charge spends of `planned` J in a window: real laps recover less than the model, so behind the plan it spends less. */
export function raceSpend(planned: number, soc: number, surplus: number, keeps = RACE_KEEPS): number {
  return Math.max(0, Math.min(planned * (1 - Math.max(0, -surplus) / RACE_GIVE), soc - keeps));
}

/** J a race car will spend over the next `to` m: its windows there, less what it cuts from their far end. */
export function raceSpendAhead(plan: EnergyPlan, s: number, to: number, soc: number, lapHarvestLeft: number, lastLap = false): number {
  const surplus = energySurplus(plan, s, soc, lapHarvestLeft) + (lastLap ? plan.endSoc - RESERVE : 0), L = plan.length;
  let sum = 0;
  for (const [a, b] of plan.deployZones) {
    const inside = inZones([[a, b]], s, L), from = inside ? s : a;
    if (!inside && (((a - s) % L) + L) % L >= to) continue;
    const whole = plannedSpend(plan, a, (b - a + L) % L);
    sum += Math.max(0, plannedSpend(plan, from, (b - from + L) % L) - (whole - raceSpend(whole, Infinity, surplus)));
  }
  return Math.min(sum, Math.max(0, soc - (lastLap ? RESERVE : RACE_KEEPS)));
}

/** When a car deploys on its plan. Race windows are cut to what the store can pay for, once, on the way in, and from their far end:
 *  power is worth the most out of the corner. */
export class Deployer {
  private window = -1;
  private cutAt = 0; // m into the window where its power ends
  private spare = false; // spending what it has over the plan
  private plan: EnergyPlan | null = null;

  /** `lastLap`: nothing to save for after this one. */
  now(plan: EnergyPlan, s: number, soc: number, lapHarvestLeft: number, outLap: boolean, lastLap = false): boolean {
    if (plan !== this.plan) { this.plan = plan; this.window = -1; this.spare = false; }
    const repeats = plan.endSoc >= plan.startSoc; // the race plan; a qualifying lap spends everything
    if (!repeats) return deployNow(plan, s, soc, lapHarvestLeft, outLap);
    const surplus = energySurplus(plan, s, soc, lapHarvestLeft, outLap) + (lastLap && !outLap ? plan.endSoc - RESERVE : 0);
    this.spare = this.spare ? surplus > 0 && soc > RESERVE : surplus > RACE_SPARE && soc > RACE_KEEPS;
    const w = outLap ? -1 : plan.deployZones.findIndex((z) => inZones([z], s, plan.length));
    if (w < 0) { this.window = -1; return this.spare; }
    const [a, b] = plan.deployZones[w], within = (x: number) => (((x - a) % plan.length) + plan.length) % plan.length, here = within(s);
    if (w !== this.window) {
      this.window = w;
      const planned = plannedSpend(plan, s, within(b) - here), spend = raceSpend(planned, soc, surplus, lastLap ? RESERVE : RACE_KEEPS);
      this.cutAt = spend < planned ? here : within(b);
      while (this.cutAt < within(b) && plannedSpend(plan, s, this.cutAt - here) < spend) this.cutAt += plan.step;
    }
    if (soc < RESERVE) this.cutAt = Math.min(this.cutAt, here); // spent faster than planned: no more in this one
    return here < this.cutAt;
  }
}

/** Share of the planned harvest a saving lap counts on: real laps recover less than the model (estimate, from simulated laps). */
const SAVE_HARVEST_SHARE = 0.5;

/** On a deleted lap: spend only what the harvest still to come puts back, so the store is full at the line (capacity in J). */
export function deployWhileSaving(plan: EnergyPlan, s: number, soc: number, lapHarvestLeft: number, capacity: number): boolean {
  const n = plan.harvestAhead.length;
  const i = Math.floor((((s % plan.length) + plan.length) % plan.length) / plan.step) % n;
  return soc + SAVE_HARVEST_SHARE * Math.min(plan.harvestAhead[i], lapHarvestLeft) > capacity;
}

const STEP = 5; // m
const STRAIGHT_RADIUS = 350; // m: flatter than this counts as straight
const MIN_STRAIGHT = 150; // m
const ZONE_MIN = 300; // m: straights at least this long get a straight-mode zone
const ZONE_START = 40; // m after the corner exit
const TURN_IN = 40; // m before the corner where the racing line already turns in (estimate)
const CHUNK = 40; // m of deployment added per greedy step
const EXIT_LEAD = 20; // m: deployment starts this far before the straight, on the corner exit
export const SUPERCLIP_KW = 350; // FIA April 2026 package: superclip peak raised from 250 to 350 kW

/** Closed centreline path resampled every STEP metres, so path index i is lap distance i * STEP. */
export function centrelinePath(x: number[], z: number[]): Path {
  const n = x.length;
  const cum = [0];
  for (let i = 1; i <= n; i++) cum.push(cum[i - 1] + Math.hypot(x[i % n] - x[i - 1], z[i % n] - z[i - 1]));
  const len = cum[n];
  const m = Math.round(len / STEP);
  const pts: [number, number][] = [];
  let j = 0;
  for (let k = 0; k < m; k++) {
    const s = (k * len) / m;
    while (cum[j + 1] < s) j++;
    const t = (s - cum[j]) / (cum[j + 1] - cum[j]);
    const a = j % n, b = (j + 1) % n;
    pts.push([x[a] + (x[b] - x[a]) * t, z[a] + (z[b] - z[a]) * t]);
  }
  return closedPath(pts, 4);
}

/** Straights and corners in lap order, from smoothed curvature. */
export function segmentTrack(path: Path): Segment[] {
  const n = path.k.length;
  const w = 3;
  const flat = path.k.map((_, i) => {
    let acc = 0;
    for (let d = -w; d <= w; d++) acc += Math.abs(path.k[(i + d + n) % n]);
    return acc / (2 * w + 1) < 1 / STRAIGHT_RADIUS;
  });
  // Runs of flat points; short ones are part of the corner around them.
  const runs: [number, number][] = [];
  let i0 = flat.findIndex((f, i) => f && !flat[(i - 1 + n) % n]);
  if (i0 < 0) return [{ kind: 'corner', label: 'T1', s0: 0, s1: n * path.ds }];
  for (let c = 0, i = i0; c < n;) {
    if (flat[i % n]) {
      let e = i;
      while (flat[(e + 1) % n] && e - i < n) e++;
      if ((e - i + 1) * path.ds >= MIN_STRAIGHT) runs.push([i, e + 1]);
      c += e - i + 1;
      i = e + 1;
    } else { i++; c++; }
  }
  // Lap order from the start line: the straight crossing (or first after) the line is S1.
  const key = (r: [number, number]) => (r[1] % n < r[0] % n ? -1 : r[0] % n);
  runs.sort((a, b) => key(a) - key(b));
  const segs: Segment[] = [];
  let sN = 0, tN = 0;
  for (let r = 0; r < runs.length; r++) {
    const [a, b] = runs[r];
    const next = runs[(r + 1) % runs.length];
    segs.push({ kind: 'straight', label: `S${++sN}`, s0: (a % n) * path.ds, s1: (b % n) * path.ds });
    segs.push({ kind: 'corner', label: `T${++tN}`, s0: (b % n) * path.ds, s1: (next[0] % n) * path.ds });
  }
  return segs;
}

export type EnergyMode = 'qualifying' | 'race';

/**
 * Plans straight-mode zones and MGU-K deployment for one lap.
 * - qualifying: start with a full store and spend it plus the lap's harvest (a flying lap after an out-lap).
 * - race: energy-neutral, deploy only what the lap harvests back, so it can be repeated lap after lap.
 */
export function planEnergy(p: CarParams, path: Path, mode: EnergyMode = 'qualifying'): EnergyPlan {
  const n = path.k.length;
  const length = n * path.ds;
  const segments = segmentTrack(path);
  const straights = segments.filter((s) => s.kind === 'straight');
  const span = (s: Segment) => ((s.s1 - s.s0 + length) % length) || length;

  const zonesTo = (end: (s: Segment) => number): [number, number][] =>
    straights.filter((s) => span(s) >= ZONE_MIN).map((s) => [(s.s0 + ZONE_START) % length, (end(s) + length) % length]);
  const clipZones = zonesTo((s) => s.s1);
  const maskOf = (zones: [number, number][]) => { const mask = new Uint8Array(n); for (const [a, b] of zones) fill(mask, a, b, length, path.ds); return mask; };

  // Harvest comes from braking and from superclipping at the end of the long straights, up to the per-lap
  // limit; the superclip speed is chosen for the best lap first, then deployment is allocated around it.
  const base = {
    rechargePerLap: p.powertrain.rechargePerLap, startSoc: mode === 'qualifying' ? p.powertrain.esCapacity : p.powertrain.esCapacity / 2, overtake: false,
    straightModeMaxLatG: 0, tyreScale: 1, superclipKw: SUPERCLIP_KW, straightZones: maskOf(clipZones),
  };
  // End each zone early enough that the wings have finished closing when the car turns in, even flat out.
  const vMax = qssLap(p, path, base).v;
  const straightZones = zonesTo((s) => s.s1 - TURN_IN - p.aero.switchTime * vMax[Math.round(s.s1 / path.ds) % n]);
  base.straightZones = maskOf(straightZones);
  const clipKmh = qssLap(p, path, base).clipKmh;
  const options = (deployMask?: Uint8Array): QssOptions => ({ ...base, clipKmh, deployMask });
  const deploy = straights.map(() => 0);
  const maskFor = (d: number[]) => {
    const mask = new Uint8Array(n);
    straights.forEach((s, i) => { if (d[i] > 0) fill(mask, s.s0 - EXIT_LEAD, s.s0 - EXIT_LEAD + Math.min(d[i], span(s)), length, path.ds); });
    return mask;
  };
  const evalPlan = (d: number[]) => qssLap(p, path, options(maskFor(d)));

  const none = evalPlan(deploy);
  const greedy = qssLap(p, path, options());
  let cur = none;
  const gain = straights.map(() => 0);
  // Greedy allocation: each step gives one more chunk to the straight with the best lap time per joule,
  // until deployment would exceed the budget (race: what the lap harvests back; qualifying: that plus the store).
  for (;;) {
    let best = -1, bestScore = 0, bestRes = cur;
    straights.forEach((s, i) => {
      if (deploy[i] >= span(s) + EXIT_LEAD) return;
      const trial = deploy.slice();
      trial[i] += CHUNK;
      const r = evalPlan(trial);
      const dE = r.deployed - cur.deployed, dt = cur.time - r.time;
      if (dE > 1e3 && dt > 0 && dt / dE > bestScore) { best = i; bestScore = dt / dE; bestRes = r; }
    });
    const budget = bestRes.harvested + (mode === 'qualifying' ? p.powertrain.esCapacity - RESERVE : 0);
    if (best < 0 || bestRes.deployed > budget) break;
    deploy[best] += CHUNK;
    gain[best] = bestScore * 1e6 * 1e3; // ms per MJ
    cur = bestRes;
  }

  const deployZones: [number, number][] = [];
  straights.forEach((s, i) => { if (deploy[i] > 0) deployZones.push([(s.s0 - EXIT_LEAD + length) % length, (s.s0 - EXIT_LEAD + Math.min(deploy[i], span(s)) + length) % length]); });
  return {
    step: path.ds, length, segments, straightZones, clipZones, deployZones,
    straights: straights.map((s, i) => ({ label: s.label, s0: s.s0, s1: s.s1, deploy: deploy[i], msPerMJ: gain[i] })),
    lapTime: cur.time, baseLapTime: none.time, greedyLapTime: greedy.time, deployed: cur.deployed, harvested: cur.harvested, clipKmh,
    ...ahead(cur.soc, base.startSoc), endSoc: mode === 'qualifying' ? RESERVE : base.startSoc, startSoc: base.startSoc,
  };
}

/** Suffix sums of harvest and deployment from the planned state-of-charge trace. */
function ahead(soc: number[], startSoc: number): { harvestAhead: Float32Array; deployAhead: Float32Array } {
  const n = soc.length;
  const harvestAhead = new Float32Array(n), deployAhead = new Float32Array(n);
  let h = 0, d = 0;
  for (let i = n - 1; i >= 0; i--) {
    const delta = soc[i] - (i > 0 ? soc[i - 1] : startSoc);
    if (delta > 0) h += delta; else d -= delta;
    harvestAhead[i] = h;
    deployAhead[i] = d;
  }
  return { harvestAhead, deployAhead };
}

/** True if lap distance s lies inside any [a, b] zone (zones may wrap past the line). */
export function inZones(zones: [number, number][], s: number, length: number): boolean {
  const x = ((s % length) + length) % length;
  return zones.some(([a, b]) => (a <= b ? x >= a && x < b : x >= a || x < b));
}

function fill(mask: Uint8Array, a: number, b: number, length: number, ds: number) {
  const n = mask.length;
  const span = ((b - a) % length + length) % length || length;
  const i0 = Math.round((((a % length) + length) % length) / ds);
  for (let k = 0; k < Math.round(span / ds); k++) mask[(i0 + k) % n] = 1;
}
