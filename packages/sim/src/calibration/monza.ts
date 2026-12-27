// 2026 Monza reference data and the calibration lap. Sources are listed in docs/calibration.md.
import { MONZA_RACELINE } from './monzaTrack';
import { closedPath, qssLap, type Path, type QssOptions, type QssResult } from './qss';
import type { CarParams } from '../params';

/** Published 2026 Italian round figures (qualifying unless stated). */
export const MONZA_2026 = {
  poleS: 81.786, // FIA qualifying classification
  speedTrapMaxKmh: 338.1, // FIA qualifying maximum speeds, fastest car
  speedTrapPoleKmh: 334.6, // same, pole car
  rechargePerLapJ: 5e6, // FIA qualifying harvest limit for this event
  airDensity: 1.12, // FIA weather report: 994.6 hPa, 34 C, 34 % RH
  // Pole lap minimum speeds (OpenF1 car_data, session 11357, car 10, lap 17), km/h, in lap order.
  apexKmh: { rettifilo: 71, roggia: 118, lesmo1: 205, lesmo2: 184, ascari: 186, parabolica: 211 },
  // Turn 1 on the pole lap (OpenF1, ~3.7 Hz, distance integrated from speed): 305 -> 82 km/h in ~127 m.
  t1Brake: { entryKmh: 305, exitKmh: 82, timeS: 2.9, distanceM: 127, peakG: 3.8 }, // peak g: Brembo 2026 simulation
} as const;

let cached: Path | undefined;
export function monzaPath(): Path {
  if (!cached) {
    cached = closedPath(MONZA_RACELINE, 4); // +-20 m chord: about the car length plus kerb use
  }
  return cached;
}

export const qualifyingOptions = (p: CarParams): QssOptions => ({
  rechargePerLap: MONZA_2026.rechargePerLapJ,
  startSoc: p.powertrain.esCapacity, // full after the out-lap
  overtake: true, // available at all times in qualifying (B7.2.3)
  straightModeMaxLatG: 1.5,
  tyreScale: 1,
  superclipKw: 350, // FIA April 2026 package: superclip peak raised from 250 to 350 kW
});

export interface MonzaMetrics {
  lapS: number;
  maxKmh: number;
  apexKmh: number[]; // local speed minima in lap order
  t1: { entryKmh: number; exitKmh: number; timeS: number; distanceM: number; peakG: number };
  result: QssResult;
}

/** Run the qualifying lap and pull out the figures that have published counterparts. */
export function monzaMetrics(p: CarParams, opts: Partial<QssOptions> = {}): MonzaMetrics {
  const path = monzaPath();
  const r = qssLap(p, path, { ...qualifyingOptions(p), ...opts });
  const v = r.v.map((x) => x * 3.6);
  const n = v.length;
  // Local minima over a +-150 m window, below 230 km/h.
  const w = Math.round(150 / path.ds);
  const minima: number[] = [];
  for (let i = 0; i < n; i++) {
    let isMin = v[i] < 230;
    for (let j = -w; j <= w && isMin; j++) if (j !== 0 && v[(i + j + n) % n] < v[i]) isMin = false;
    if (isMin && (minima.length === 0 || i - minima[minima.length - 1] > w)) minima.push(i);
  }
  // Turn 1 braking: from where braking starts after the top speed down to the first slow point.
  const back = Math.round(800 / path.ds);
  let i0 = minima[0];
  for (let j = 1; j <= back; j++) { const k = (minima[0] - j + n) % n; if (v[k] > v[i0]) i0 = k; }
  while (r.mode[i0] !== 'brake' && i0 !== minima[0]) i0 = (i0 + 1) % n;
  let i1 = i0;
  while (v[(i1 + 1) % n] < v[i1]) i1 = (i1 + 1) % n;
  let peakG = 0;
  for (let j = i0; j !== i1; j = (j + 1) % n) {
    const a = r.v[j] ** 2 - r.v[(j + 1) % n] ** 2;
    peakG = Math.max(peakG, a / (2 * path.ds * 9.81));
  }
  const t1 = {
    peakG,
    entryKmh: v[i0],
    exitKmh: v[i1],
    timeS: r.t[i1] - r.t[i0],
    distanceM: ((i1 - i0 + n) % n) * path.ds,
  };
  return { lapS: r.time, maxKmh: r.maxKmh, apexKmh: minima.map((i) => v[i]), t1, result: r };
}
