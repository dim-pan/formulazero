// Energy plan off the main thread: about a second of lap simulation that would otherwise freeze input as the game starts.
import type { CarParams } from '@fz/sim/params';
import { centrelinePath, planEnergy, type EnergyMode } from '@fz/sim/strategy';

export interface PlanRequest { id: number; params: CarParams; x: number[]; z: number[]; mode: EnergyMode }

self.onmessage = (e: MessageEvent<PlanRequest>) => {
  const { id, params, x, z, mode } = e.data;
  try { self.postMessage({ id, plan: planEnergy(params, centrelinePath(x, z), mode) }); }
  catch (err) { self.postMessage({ id, error: String(err) }); }
};
