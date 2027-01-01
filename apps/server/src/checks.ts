// Loose sanity checks on client-reported states. Clients own their physics; this only catches the absurd.
import { CarFlag, type CarSnapshot } from '@fz/net/snapshot';

/** Well above the car's top speed (about 97 m/s with boost, more for a moment in a slipstream). */
export const MAX_SPEED = 120;

export type CheckFail = 'bad_state' | 'speed' | 'teleport';

/** dtMs: server time between the two states arriving. */
export function checkState(prev: CarSnapshot | null, next: CarSnapshot, dtMs: number): CheckFail | null {
  const { pos, vel } = next;
  if (![pos.x, pos.y, pos.z, vel.x, vel.y, vel.z, next.s].every(Number.isFinite)) return 'bad_state';
  const speed = Math.hypot(vel.x, vel.y, vel.z);
  if (speed > MAX_SPEED) return 'speed';
  if (prev && !(next.flags & CarFlag.Respawning)) {
    const moved = Math.hypot(pos.x - prev.pos.x, pos.y - prev.pos.y, pos.z - prev.pos.z);
    const vMax = Math.max(speed, Math.hypot(prev.vel.x, prev.vel.y, prev.vel.z));
    // Packets bunch up in transit, so allow twice the distance the faster speed covers, plus slack.
    const dt = Math.max(dtMs, 1000 / 30) / 1000;
    if (moved > 2 * vMax * dt + 5) return 'teleport';
  }
  return null;
}
