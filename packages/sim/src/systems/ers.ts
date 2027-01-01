// Hybrid energy recovery (2026 rules): MGU-K deploy, superclip harvest at full throttle and brake regen, per-lap limits.
import { mgukLimitKw, type PowertrainParams } from '../params';

export interface HybridControls {
  boost: boolean; // MGU-K override
  /** Energy plan allows MGU-K deployment here (default true). Boost (Overtake) always deploys. */
  deploy?: boolean;
  /** Superclip: harvest at this MGU-K power (kW) at full throttle, as planned at the end of long straights. */
  superclipKw?: number;
}

export interface ErsState {
  soc: number; // J in the energy store
  lapRecharge: number; // J harvested this lap, at the DC bus
  lapDistance: number; // m travelled since the lap harvest counter reset
  mgukPower: number; // W, + deploy, - harvest
}

/** Start a new lap for the per-lap harvest limit. */
export function ersNewLap(S: ErsState): void {
  S.lapRecharge = 0;
  S.lapDistance = 0;
}

/** MGU-K crank torque (N m) and power (W) added on throttle, drawn from the store. */
export function ersDeploy(S: ErsState, pt: PowertrainParams, c: HybridControls, throttle: number, rpm: number, omegaT: number, vKmh: number, dt: number): { tk: number; power: number } | null {
  const m = pt.mguk;
  // Deploy where the plan allows it, unless superclipping here; Overtake (boost) always deploys.
  if (!(S.soc > 0 && throttle > 0 && rpm < pt.revLimit && (((c.deploy ?? true) && !c.superclipKw) || c.boost))) return null;
  const pk = throttle * mgukLimitKw(vKmh, c.boost, m) * 1000;
  const tk = Math.min(pk / omegaT, m.maxCrankTorque);
  const power = tk * omegaT;
  S.soc = Math.max(0, S.soc - (power / m.efficiency) * dt);
  return { tk, power };
}

/** Superclip: at full throttle near the end of a straight the MGU-K harvests instead (crank torque taken, N m), within the lap limit. */
export function ersSuperclip(S: ErsState, pt: PowertrainParams, c: HybridControls, throttle: number, rpm: number, omegaT: number, dt: number): { tk: number; power: number } | null {
  const m = pt.mguk;
  if (!(c.superclipKw && throttle > 0.9 && !c.boost && S.soc < pt.esCapacity && S.lapRecharge < pt.rechargePerLap && rpm < pt.revLimit)) return null;
  const tk = Math.min((c.superclipKw * 1000) / omegaT, m.maxCrankTorque);
  const power = tk * omegaT;
  const e = Math.min(power * m.efficiency * dt, pt.esCapacity - S.soc, pt.rechargePerLap - S.lapRecharge);
  S.soc += e;
  S.lapRecharge += e;
  return { tk, power };
}

/**
 * Brake regen: the MGU-K takes the first share of the rear friction braking. Returns the friction torque it
 * replaces, the axle torque it actually applies (backed off with ABS) and the power harvested, or null.
 */
export function ersRegen(
  S: ErsState, pt: PowertrainParams, brake: number, rearFriction: number, rearOmega: number, ratio: number, absScale: number, speed: number, dt: number,
): { demand: number; regen: number; power: number } | null {
  const m = pt.mguk;
  S.lapDistance += speed * dt;
  if (S.lapDistance > pt.rechargeResetDistance) ersNewLap(S);
  const lapBudget = pt.rechargePerLap - S.lapRecharge;
  if (!(brake > 0 && S.soc < pt.esCapacity && lapBudget > 0 && rearOmega > 5)) return null;
  const maxHarvest = Math.min(m.maxPower, lapBudget / (m.efficiency * dt));
  const demand = Math.min(rearFriction, maxHarvest / rearOmega, m.maxCrankTorque * ratio);
  // Brake-by-wire backs regen off with ABS so harvest can't lock the rears.
  const regen = demand * absScale;
  const power = regen * rearOmega;
  S.soc = Math.min(pt.esCapacity, S.soc + power * m.efficiency * dt);
  S.lapRecharge += power * m.efficiency * dt;
  return { demand, regen, power };
}
