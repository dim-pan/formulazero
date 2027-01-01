// Where to draw (and collide with) a remote car this frame: its best path's newest update carried to now,
// with each correction faded by the decay smoother, and when it counts as a ghost.
import { MAX_PREDICT_MS, predict, type Sampled, type SnapshotBuffer } from './interp';
import type { RemoteFeed } from './feed';
import { DecaySmoother, type Pose } from './smooth';
import { CarFlag, type CarSnapshot, type Vec3 } from './snapshot';
import { ContactTrust } from './trust';

/** A car silent for this long is hidden until it sends again. */
export const HIDE_AFTER_MS = 2000;
/** No news for this long (by arrival time): the car is a ghost (no contact, see-through), parked where last seen. */
export const STALE_MS = 500;
/** Once ghosted, a car stays ghosted at least this long, so a late packet or two never makes it flicker. */
export const GHOST_HOLD_MS = 1000;

export interface FeedSample { t: number; buf: SnapshotBuffer; sample: Sampled }

/** The car at server time `now` from its best path (direct link when up, else the server), or null before any update. */
export function sampleFeed(feed: RemoteFeed, now: number): FeedSample | null {
  const buf = feed.buffer;
  const sample = buf.sample(now);
  return sample && { t: now, buf, sample };
}

/** The car has been silent long enough to hide (by arrival time, local ms). */
export const silent = (feed: RemoteFeed, local: number) => local - feed.arrived > HIDE_AFTER_MS;

export interface Placed {
  /** Pose to draw and collide with (position before setting it on the road). */
  pose: Pose;
  /** Drawn position: on the road at the update's height above it. */
  pos: Vec3;
  /** Passes through us (no contact) and drawn see-through: stale, ghosted by its sender, or contact off (`present` false). */
  ghost: boolean;
  /** The same whether or not contact is on: stale, or ghosted by its sender. */
  away: boolean;
  /** Can be hit this frame: not a ghost and its position trusted (see ContactTrust); drawn solid either way. */
  touchable: boolean;
}

/** One remote car's drawing state across frames. */
export class RemoteTrack {
  /** Fades each prediction correction out instead of showing it (what is drawn is what you hit). */
  readonly smoother = new DecaySmoother();
  /** The newest update used last frame (to measure what a new one changes). */
  private lastNewest: CarSnapshot | null = null;
  /** Local ms until which the car stays a ghost. */
  private ghostUntil = 0;
  /** Whether its drawn position is trusted enough to hit (not just appeared, corrected or stale). */
  private readonly trust = new ContactTrust();

  constructor(private readonly ground?: { height(x: number, z: number): number }) {}

  /**
   * A new update (or a switch of path) shifts the prediction: the decay smoother absorbs the shift and fades it.
   * Measured against the same predictor run from the previous newest update, so only real new information moves.
   * `local`: local ms; `present`: contact is on in this room.
   */
  place(feed: RemoteFeed, { t, buf, sample }: FeedSample, local: number, present: boolean): Placed {
    const newest = buf.newest!;
    const prev = this.lastNewest;
    const fresh = prev !== newest;
    const before = fresh && prev ? predict(prev, Math.min(MAX_PREDICT_MS, Math.max(0, t - prev.t)) / 1000) : undefined;
    this.lastNewest = newest;
    const pose = this.smoother.update(sample, local, before);
    if (sample.flags & CarFlag.Ghost || local - feed.arrived > STALE_MS) this.ghostUntil = local + GHOST_HOLD_MS;
    const away = local < this.ghostUntil, ghost = !present || away;
    const touchable = this.trust.update(local, fresh, this.smoother.lastCorrection, sample.stale) && !ghost;
    return { pose, pos: this.onRoad(pose.pos, newest), ghost, away, touchable };
  }

  /** Same height above the road as in the car's latest update, at the drawn position: no floating over crests. */
  private onRoad(p: Vec3, newest: { pos: Vec3 }): Vec3 {
    if (!this.ground) return p;
    const above = newest.pos.y - this.ground.height(newest.pos.x, newest.pos.z);
    return { x: p.x, y: this.ground.height(p.x, p.z) + above, z: p.z };
  }
}
