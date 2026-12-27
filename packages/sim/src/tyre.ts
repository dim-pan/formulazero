import type { TyreParams } from './params';
import { smooth01 } from './math';

/** Pacejka "magic formula" shape, normalised to a peak of 1. */
export function magic(x: number, B: number, C: number, E: number): number {
  const bx = B * x;
  return Math.sin(C * Math.atan(bx - E * (bx - Math.atan(bx))));
}

const peakCache = new Map<string, number>();

/** Slip value where the magic formula peaks, found numerically and cached. */
export function peakSlip(B: number, C: number, E: number): number {
  const key = `${B}|${C}|${E}`;
  const hit = peakCache.get(key);
  if (hit !== undefined) return hit;
  let best = 0;
  let bestX = 0.1;
  for (let x = 0.0005; x < 1; x += 0.0005) {
    const f = magic(x, B, C, E);
    if (f > best) { best = f; bestX = x; }
  }
  peakCache.set(key, bestX);
  return bestX;
}

/** Load-sensitive peak friction coefficient. */
export function frictionCoeff(t: TyreParams, fz: number): number {
  return t.mu0 * Math.max(0.5, 1 - (t.loadSens * (fz - t.fz0)) / t.fz0);
}

/**
 * Combined-slip tyre forces. kappa is slip ratio, alpha slip angle (rad, positive when the
 * contact patch slides left). Returns fx along the wheel heading and fy to the wheel's left.
 * Surface scaling as in the Magic Formula user factors: grip scales the peak (lambda_mu), stiffness
 * the slip stiffness (lambda_K), so peak slip moves by grip / stiffness; slide drops friction past the peak.
 */
export function tyreForces(
  t: TyreParams, fz: number, kappa: number, alpha: number, grip = 1, stiffness = 1, slide = 0,
): { fx: number; fy: number } {
  if (fz <= 0 || grip <= 0) return { fx: 0, fy: 0 };
  const kp = peakSlip(t.Bx, t.Cx, t.Ex);
  const ap = peakSlip(t.By, t.Cy, t.Ey);
  const k = stiffness / grip;
  const sx = (kappa * k) / kp;
  const sy = (alpha * k) / ap;
  const s = Math.hypot(sx, sy);
  if (s < 1e-9) return { fx: 0, fy: 0 };
  let d = grip * frictionCoeff(t, fz) * fz;
  if (slide > 0 && s > 1) d *= 1 - slide * smooth01((s - 1) / 2);
  return {
    fx: d * magic(s * kp, t.Bx, t.Cx, t.Ex) * (sx / s),
    fy: -d * magic(s * ap, t.By, t.Cy, t.Ey) * (sy / s),
  };
}

