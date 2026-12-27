// Active aero (2026 rules): front and rear wings blend between corner and straight modes, plus floor ground effect.
import { add, addScaled, clamp, lerp, qRotate, scale, v3, type Vec3 } from '../math';
import { floorFactor, type AeroParams, type CarParams } from '../params';
import type { BodyState, Ground } from '../vehicle';

export type AeroMode = 'auto' | 'corner' | 'straight';

export interface AeroControls {
  aeroMode: AeroMode;
  /** Inside an FIA straight-mode zone (2026). When set, auto aero opens only here; unset keeps the speed rule (tests). */
  aeroZone?: boolean;
}

export interface AeroState {
  aeroBlend: number; // 0 corner .. 1 straight
  rideHeight: number; // mean floor height above ground at the axles, m
  floorFactor: number; // floor downforce multiplier from ride height
}

export const initialAero = (A: AeroParams): AeroState => ({ aeroBlend: 0, rideHeight: A.groundEffect.staticHeight, floorFactor: 1 });

/** Moves the wings toward the wanted mode and applies downforce at the axles and drag at the centre of mass. */
export function stepActiveAero(
  S: BodyState & AeroState, P: Pick<CarParams, 'aero' | 'front' | 'rear' | 'cgHeight'>, ground: Ground,
  c: AeroControls & { steer: number; throttle: number; brake: number }, dt: number, vKmh: number, speed: number,
  fwd: Vec3, up: Vec3, applyAt: (f: Vec3, point: Vec3) => void,
): void {
  const A = P.aero;
  let target = 0;
  if (c.aeroMode === 'straight') target = 1;
  else if (c.aeroMode === 'auto') {
    // Straight mode is allowed only inside designated zones and drops back to corner mode on the brakes.
    const allowed = c.aeroZone ?? (Math.abs(c.steer) < 0.012 && vKmh > A.autoMinKmh);
    const open = allowed && c.throttle > 0.95 && c.brake < 0.01;
    target = open ? 1 : 0;
  }
  S.aeroBlend = clamp(S.aeroBlend + clamp(target - S.aeroBlend, -dt / A.switchTime, dt / A.switchTime), 0, 1);
  const clA = lerp(A.corner.clA, A.straight.clA, S.aeroBlend);
  const cdA = lerp(A.corner.cdA, A.straight.cdA, S.aeroBlend);
  const bal = lerp(A.corner.balance, A.straight.balance, S.aeroBlend);
  // Ground effect: floor downforce depends on the mean floor height at the two axles.
  const ge = A.groundEffect;
  let rideSum = 0;
  for (const ax of [P.front, P.rear]) {
    const p = add(S.pos, qRotate(S.rot, v3(ax.x, ge.staticHeight - P.cgHeight, 0)));
    rideSum += p.y - ground.sample(p.x, p.z).height;
  }
  S.rideHeight = rideSum / 2;
  S.floorFactor = floorFactor(S.rideHeight, ge);
  const qDyn = 0.5 * A.rho * speed * speed;
  const downforce = qDyn * (clA + ge.floorClA * (S.floorFactor - 1));
  applyAt(scale(up, -downforce * bal), addScaled(S.pos, fwd, P.front.x));
  applyAt(scale(up, -downforce * (1 - bal)), addScaled(S.pos, fwd, P.rear.x));
  if (speed > 0.1) applyAt(scale(S.vel, (-qDyn * cdA) / speed), S.pos);
}
