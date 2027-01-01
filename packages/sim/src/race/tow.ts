// Slipstream: the hole a racer punches in the air. Whoever sits in it has less drag, so gains speed on a straight and can pull out
// and pass. Only races have it, against the computer or online, applied on top of the car's own physics: laps that count are driven without.
// The lost downforce of following closely ("dirty air") is left out: it would only punish the player for racing close.
import type { Car } from '../car';
import { lerp, type Vec3 } from '../math';
import { mgukLimitKw } from '../params';

// Game balance, about twice the real thing on purpose, so that it is felt and wins places: published figures for cars are 20 to 30 per
// cent less drag close behind and 10 to 15 km/h gained.
// tow.test.ts holds the gain to that.
const WAKE = { most: 0.6, fades: 60, half: 1.3, spreads: 0.03 }; // share of drag, m, m to either side, and m wider per m behind
const REACH = 120; // m, further back there is nothing to feel
export const FROM = 22; // m/s of the one ahead: below, no wake to speak of
const FULL = 40; // and above, all of it

/** Share of its drag a racer loses `behind` m (nose to tail) after another doing `v` m/s and `across` m to the side of its path. */
export function shelter(behind: number, across: number, v: number): number {
  if (behind < 0 || behind > REACH || v <= FROM) return 0;
  const w = WAKE, half = w.half + w.spreads * behind, off = Math.max(0, Math.abs(across) - half * 0.4) / half;
  return w.most * Math.exp(-behind / w.fades) * Math.exp(-1.5 * off * off) * Math.min(1, (v - FROM) / (FULL - FROM));
}

/** The same for a car `long` m long at `pos` behind `o`, in world coordinates. */
export function shelterFrom(pos: Vec3, o: { pos: Vec3; vel: Vec3 }, long: number): number {
  const v = Math.hypot(o.vel.x, o.vel.z);
  if (v <= FROM) return 0;
  const x = o.pos.x - pos.x, z = o.pos.z - pos.z, dx = o.vel.x / v, dz = o.vel.z / v;
  return shelter(x * dx + z * dz - long, z * dx - x * dz, v);
}

/** m/s^2 of drag the car has at `v` m/s with its wings as they are. */
function dragOf(car: Car, v: number): number {
  const A = car.params.aero;
  return (0.5 * A.rho * lerp(A.corner.cdA, A.straight.cdA, car.state.aeroBlend) * v * v) / car.params.mass;
}

/** Takes `share` of the drag off for this step. `gain`: m/s it is up on driving in clear air; returns that after the step. */
export function towed(car: Car, share: number, gain: number, dt: number): number {
  const V = car.state.vel, v = Math.hypot(V.x, V.z);
  if (v < 1) return 0;
  const drag = dragOf(car, v), push = drag * share * dt;
  V.x += (V.x / v) * push;
  V.z += (V.z / v) * push;
  // In clear air the extra is lost again to the drag it brings and the thinner drive of a fixed power; on the brakes at once.
  // The electric motor fades with speed by regulation, which takes back more.
  const P = car.params, m = P.powertrain.mguk, kw = (at: number) => mgukLimitKw(at * 3.6, false, m);
  const S = car.state, drives = S.mgukPower > 0 || (kw(v) <= 0 && S.soc > 0 && S.throttleApplied > 0.5); // or would, had the tow not taken it past the speed where the motor stops
  const fades = drives ? ((kw(v - gain) - kw(v)) * 1000) / (v * P.mass * Math.max(gain, 0.1)) : 0;
  const lost = (3 * drag) / v + 4 * car.state.brakeApplied + Math.max(0, fades);
  return Math.max(0, gain + push - gain * Math.min(1, lost * dt));
}
