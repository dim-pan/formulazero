// Track limits (FIA sporting code): the white lines are the track's edge and kerbs lie outside it, so a car has
// left the track once no part of any tyre touches the line. Pure logic, fed once per physics step.
import type { CarState } from '../car';
import { qRotate, v3 } from '../math';
import type { CarParams } from '../params';
import type { TrackGround } from './ground';

/** Tread half-widths, m: 2026 slicks are about 280 mm wide front and 375 mm rear (FIA 2026 tyre sizes; estimate). */
export const TYRE_HALF_FRONT = 0.14;
export const TYRE_HALF_REAR = 0.19;

/** Every tyre is wholly past the white line: a tyre still touching the line keeps the car on track. */
export function tyresOff(state: CarState, params: CarParams, ground: TrackGround): boolean {
  // Cheap first: a wheel centre on the tarmac means the car is on track.
  if (state.wheels.some((w) => w.surface === 'tarmac')) return false;
  for (let i = 0; i < 4; i++) {
    const ax = i < 2 ? params.front : params.rear;
    const o = qRotate(state.rot, v3(ax.x, 0, (i % 2 === 0 ? -1 : 1) * ax.halfTrack));
    const p = ground.locate(state.pos.x + o.x, state.pos.z + o.z);
    if (!p) continue; // far from the lap: off
    // Plan-view footprint (tyre radius long, tread wide, steered on the front) projected on the track normal.
    const steer = i < 2 ? state.steer : 0;
    const h = qRotate(state.rot, v3(Math.cos(steer), 0, -Math.sin(steer)));
    const c = Math.min(1, Math.abs(h.x * p.nx + h.z * p.nz) / (Math.hypot(h.x, h.z) || 1));
    const reach = ax.tyre.radius * c + (i < 2 ? TYRE_HALF_FRONT : TYRE_HALF_REAR) * Math.sqrt(1 - c * c);
    if (Math.abs(p.d) - reach <= ground.halfWidthAt(p)) return false;
  }
  return true;
}

/** Off this long before it counts, s (filters a single-step flicker at the edge). Estimate. */
export const LIMITS_MIN_OFF_S = 0.1;
/** Race strikes: an excursion that lost over half its speed (a spin, the gravel) was its own penalty. Estimate. */
export const LIMITS_SLOWED = 0.5;
/** A cut this close before the line also deletes the next lap (it launched that lap), m. Estimate. */
export const LIMITS_NEXT_LAP_M = 200;
/** Strikes before the first time penalty, and the penalty per step after (FIA race director practice). */
export const LIMITS_WARNINGS = 3;
export const LIMITS_PENALTY_MS = 5000;
/** Further offences after the first penalty: one more 5 s per this many strikes. */
export const LIMITS_PENALTY_EVERY = 2;

/** An excursion this much quicker than the planned lap over the same stretch is a cut, not a run wide, s. Estimate. */
export const LIMITS_CUT_S = 1;
/** Penalty for each cut, on top of its strike (FIA 10 s penalty): more than the 5 s or so a chicane cut gains. */
export const LIMITS_CUT_MS = 10000;

/** Time penalty for a number of track-limits strikes and corner cuts in a race, ms. */
export function limitsPenaltyMs(strikes: number, cuts = 0): number {
  const cut = cuts * LIMITS_CUT_MS;
  if (strikes <= LIMITS_WARNINGS) return cut;
  return cut + (1 + Math.floor((strikes - LIMITS_WARNINGS - 1) / LIMITS_PENALTY_EVERY)) * LIMITS_PENALTY_MS;
}

/** Planned time between two lap distances from the racing line's speeds; 0 when `to` is behind `from`. */
export function planTimes(speed: ArrayLike<number>, step: number): (from: number, to: number) => number {
  const n = speed.length, at = new Float64Array(n + 1), L = n * step;
  for (let i = 0; i < n; i++) at[i + 1] = at[i] + step / Math.max(speed[i], 1);
  const time = (s: number) => { const f = Math.min(n - 1e-9, Math.max(0, s / step)), i = Math.floor(f); return at[i] + (at[i + 1] - at[i]) * (f - i); };
  return (from, to) => {
    const ds = (((to - from) % L) + L) % L;
    if (ds > L / 2) return 0;
    return to >= from ? time(to) - time(from) : time(to) - time(from) + at[n];
  };
}

/** Sideways speed a barrier may take off the car in one touch before the lap is deleted, m/s: a light brush is fine,
 * leaning on it through a corner is not (estimate). */
export const BARRIER_FREE = 1;
/** Contacts closer together than this are one touch, s (estimate). */
export const BARRIER_GAP_S = 0.5;

/** Races: a barrier hit this soon after touching another car is not the driver's fault, s (estimate). */
export const PUSHED_S = 2;

/** `leaned`: the touch has helped the car more than BARRIER_FREE. Once it is over: `kept` its speed, or `lost` over half of it (a crash). */
export type BarrierEvent = 'leaned' | 'kept' | 'lost' | null;

/** Adds up one touch of the barrier; fed the impact speed from collideWalls and the car's speed once per physics step. */
export class BarrierTouch {
  private sum = 0;
  private clear = Infinity;
  private told = false;
  private last = 0;
  private entry = 0;
  private min = 0;

  update(impact: number, speed: number, dt: number): BarrierEvent {
    const before = this.last;
    this.last = speed;
    this.min = Math.min(this.min, speed);
    if (impact <= 0) {
      this.clear += dt;
      return this.told && this.clear > BARRIER_GAP_S ? this.end() : null;
    }
    if (this.clear > BARRIER_GAP_S) { this.sum = 0; this.entry = Math.max(before, speed); this.min = speed; }
    this.clear = 0;
    this.sum += impact;
    if (this.told || this.sum <= BARRIER_FREE) return null;
    this.told = true;
    return 'leaned';
  }

  private end(): BarrierEvent {
    this.told = false;
    return this.min >= this.entry * LIMITS_SLOWED ? 'kept' : 'lost';
  }

  /** Forget the touch in progress (respawn, rewind); how it ended if it had leaned. */
  reset(): BarrierEvent {
    const e = this.told ? this.end() : null;
    this.sum = this.last = 0;
    this.clear = Infinity;
    return e;
  }
}

export interface LimitsEvents {
  /** The car just left the track: its lap distance then, m (time trial deletes the lap at once). */
  left?: number;
  /** The excursion has lasted LIMITS_MIN_OFF_S: a race strike, until `end` says it was a spin or the gravel. */
  breach?: true;
  /** A breached excursion is over; `gained`: the car kept going, so the strike stands; `cut`: it also gained LIMITS_CUT_S or more. */
  end?: { gained: boolean; cut: boolean };
}

const NONE: LimitsEvents = Object.freeze({});

export class TrackLimits {
  /** Every tyre is wholly past the white line this step (from tyresOff). */
  off = false;
  private offS = 0;
  private flagged = false;
  private entrySpeed = 0;
  private minSpeed = 0;
  private entryS = 0;

  /** planS: planned time from one lap distance to another, s (planTimes); without it no excursion counts as a cut. */
  constructor(public planS: ((from: number, to: number) => number) | null = null) {}

  /** Feed one physics step; `off` from tyresOff. `lapS` is asked only as the car leaves the track or comes back. */
  update(off: boolean, speed: number, dt: number, lapS: () => number): LimitsEvents {
    const was = this.off;
    this.off = off;
    if (off && !was) {
      this.offS = 0;
      this.flagged = false;
      this.entrySpeed = this.minSpeed = speed;
      this.entryS = lapS();
      return { left: this.entryS };
    }
    if (off) {
      this.offS += dt;
      this.minSpeed = Math.min(this.minSpeed, speed);
      if (!this.flagged && this.offS >= LIMITS_MIN_OFF_S) { this.flagged = true; return { breach: true }; }
    } else if (was && this.flagged) {
      this.flagged = false;
      const gained = this.minSpeed >= this.entrySpeed * LIMITS_SLOWED;
      return { end: { gained, cut: gained && this.isCut(lapS()) } };
    }
    return NONE;
  }

  /** Would coming back at lap distance s have gained time on the planned lap? */
  isCut(s: number): boolean {
    return !!this.planS && this.planS(this.entryS, s) - this.offS >= LIMITS_CUT_S;
  }

  /** Forget the excursion in progress (respawn, rewind); how it ended if it had breached: `kept` its speed, or `lost` over half of it. */
  reset(): 'kept' | 'lost' | null {
    const ended = !this.off || !this.flagged ? null : this.minSpeed >= this.entrySpeed * LIMITS_SLOWED ? 'kept' : 'lost';
    this.off = this.flagged = false;
    this.offS = 0;
    return ended;
  }
}
