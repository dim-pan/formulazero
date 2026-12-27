// Fits the estimated aero and tyre values to the 2026 Monza qualifying data with the QSS lap model.
// Run: npm run fit. Prints the best values; copy them into packages/sim/src/params.ts by hand.
import { it } from 'vitest';
import { car2026, type CarParams } from '@fz/sim/params';
import { MONZA_2026, monzaMetrics } from '@fz/sim/calibration/monza';

interface Knob { name: string; get: (p: CarParams) => number; set: (p: CarParams, v: number) => void; lo: number; hi: number }

const tyres = (p: CarParams) => [p.front.tyre, p.rear.tyre];
const KNOBS: Knob[] = [
  { name: 'mu0', get: (p) => p.front.tyre.mu0, set: (p, v) => tyres(p).forEach((t) => { t.mu0 = v; }), lo: 1.4, hi: 2.4 },
  { name: 'loadSens', get: (p) => p.front.tyre.loadSens, set: (p, v) => tyres(p).forEach((t) => { t.loadSens = v; }), lo: 0.04, hi: 0.25 },
  { name: 'corner.clA', get: (p) => p.aero.corner.clA, set: (p, v) => { p.aero.corner.clA = v; }, lo: 2, hi: 7 },
  { name: 'corner.cdA', get: (p) => p.aero.corner.cdA, set: (p, v) => { p.aero.corner.cdA = v; }, lo: 0.6, hi: 1.6 },
  { name: 'corner.balance', get: (p) => p.aero.corner.balance, set: (p, v) => { p.aero.corner.balance = v; }, lo: 0.38, hi: 0.5 },
  { name: 'straight.clA', get: (p) => p.aero.straight.clA, set: (p, v) => { p.aero.straight.clA = v; }, lo: 0.5, hi: 4 },
  { name: 'straight.cdA', get: (p) => p.aero.straight.cdA, set: (p, v) => { p.aero.straight.cdA = v; }, lo: 0.4, hi: 1.2 },
];

const REF = MONZA_2026;
const apexRef = Object.values(REF.apexKmh);
// Chicane apexes get low weight: kerb use makes the line geometry least certain there.
const apexWeight = [0.25, 0.5, 1, 1, 1, 1];
// Pole-lap maximum: 342 km/h in OpenF1 car_data, 341 km/h reported (PlanetF1).
const TARGET_KMH = 341.5;

function build(x: number[]): CarParams {
  const p = car2026();
  p.aero.rho = REF.airDensity;
  KNOBS.forEach((k, i) => k.set(p, Math.min(k.hi, Math.max(k.lo, x[i]))));
  return p;
}

function loss(x: number[]): number {
  const p = build(x);
  const m = monzaMetrics(p);
  let e = ((m.lapS - REF.poleS) / 0.2) ** 2 + ((m.maxKmh - TARGET_KMH) / 3) ** 2;
  if (m.apexKmh.length !== apexRef.length) e += 100;
  apexRef.forEach((r, i) => { const v = m.apexKmh[i] ?? 0; e += apexWeight[i] * ((v - r) / (0.04 * r)) ** 2; });
  e += 0.25 * ((m.t1.distanceM - REF.t1Brake.distanceM) / 20) ** 2 + 0.25 * ((m.t1.entryKmh - REF.t1Brake.entryKmh) / 8) ** 2;
  // Brembo 3.8 g turn 1 peak (pre-event simulation), now reachable with the brake torque cap.
  e += 0.25 * ((m.t1.peakG - REF.t1Brake.peakG) / 0.4) ** 2;
  // Weak priors keep unidentified values near engineering estimates.
  e += ((p.front.tyre.loadSens - 0.12) / 0.05) ** 2 + ((p.aero.corner.balance - 0.44) / 0.03) ** 2;
  e += ((p.aero.straight.clA / p.aero.corner.clA - 0.45) / 0.15) ** 2;
  // ~2025 high-downforce ClA ~6 m^2, less the FIA's projected ~30 % for 2026 corner mode.
  e += ((p.aero.corner.clA - 4.3) / 1) ** 2;
  // Corner-mode L/D ~5 (estimate): cdA only shows in braking drag, so hold it loosely.
  e += ((p.aero.corner.clA / p.aero.corner.cdA - 5) / 1) ** 2;
  // Straight mode must cut drag.
  if (p.aero.straight.cdA > p.aero.corner.cdA) e += ((p.aero.straight.cdA - p.aero.corner.cdA) / 0.02) ** 2;
  KNOBS.forEach((k, i) => { if (x[i] < k.lo || x[i] > k.hi) e += 1e3 * (Math.max(k.lo - x[i], x[i] - k.hi) / (k.hi - k.lo)) ** 2; });
  return e;
}

function nelderMead(f: (x: number[]) => number, x0: number[], step: number[], iters: number): { x: number[]; f: number } {
  const n = x0.length;
  let simplex = [x0, ...x0.map((_, i) => x0.map((v, j) => (j === i ? v + step[i] : v)))].map((x) => ({ x, f: f(x) }));
  for (let it = 0; it < iters; it++) {
    simplex.sort((a, b) => a.f - b.f);
    const c = new Array(n).fill(0).map((_, j) => simplex.slice(0, n).reduce((s, p) => s + p.x[j], 0) / n);
    const w = simplex[n];
    const at = (t: number) => c.map((v, j) => v + t * (w.x[j] - v));
    const r = at(-1), fr = f(r);
    if (fr < simplex[0].f) {
      const e = at(-2), fe = f(e);
      simplex[n] = fe < fr ? { x: e, f: fe } : { x: r, f: fr };
    } else if (fr < simplex[n - 1].f) simplex[n] = { x: r, f: fr };
    else {
      const k = at(0.5), fk = f(k);
      if (fk < w.f) simplex[n] = { x: k, f: fk };
      else simplex = simplex.map((p, i) => (i === 0 ? p : (() => { const x = p.x.map((v, j) => (v + simplex[0].x[j]) / 2); return { x, f: f(x) }; })()));
    }
  }
  simplex.sort((a, b) => a.f - b.f);
  return simplex[0];
}

it('fits aero and tyres to the 2026 Monza qualifying lap', () => {
  const base = car2026();
  const x0 = KNOBS.map((k) => k.get(base));
  const t0 = Date.now();
  let best = nelderMead(loss, x0, KNOBS.map((k) => (k.hi - k.lo) * 0.15), 500);
  best = nelderMead(loss, best.x, KNOBS.map((k) => (k.hi - k.lo) * 0.05), 400);
  const p = build(best.x);
  const m = monzaMetrics(p);
  const out = {
    loss: +best.f.toFixed(3),
    seconds: (Date.now() - t0) / 1000,
    values: Object.fromEntries(KNOBS.map((k, i) => [k.name, +best.x[i].toFixed(3)])),
    lapS: +m.lapS.toFixed(3),
    maxKmh: +m.maxKmh.toFixed(1),
    apexKmh: m.apexKmh.map((v) => +v.toFixed(1)),
    apexRef,
    t1: m.t1,
    clipKmh: +m.result.clipKmh.toFixed(1),
    harvestedMJ: +(m.result.harvested / 1e6).toFixed(2),
    deployedMJ: +(m.result.deployed / 1e6).toFixed(2),
  };
  console.log(JSON.stringify(out, null, 1));
});
