import { describe, expect, it } from 'vitest';
import { RemoteFeed } from './feed';
import { RemoteTrack, sampleFeed } from './remoteCar';
import { DOUBT_MS } from './trust';
import type { CarSnapshot } from './snapshot';

/** A car at 80 m/s along x, its updates every 16 ms; `jump` moves it on by that many metres from `jumpAt`. */
const snap = (t: number, jump = 0, jumpAt = Infinity): CarSnapshot => ({
  t, pos: { x: t * 0.08 + (t >= jumpAt ? jump : 0), y: 0, z: 0 }, rot: { x: 0, y: 0, z: 0, w: 1 }, vel: { x: 80, y: 0, z: 0 },
  steer: 0, throttle: 1, brake: 0, rpm: 0, gear: 7, s: 0, lap: 0, wheels: [], aeroBlend: 0, flags: 0,
  acc: { x: 0, y: 0, z: 0 }, angVel: { x: 0, y: 0, z: 0 },
});

/** Drives a feed and a track frame by frame (16 ms), updates arriving 20 ms late; returns touchable per frame. */
function drive(until: number, opts: { jump?: number; jumpAt?: number; silentFrom?: number } = {}) {
  let local = 0;
  const feed = new RemoteFeed(() => local);
  const track = new RemoteTrack();
  const out: { at: number; touchable: boolean }[] = [];
  for (local = 0; local < until; local += 16) {
    const t = local - 20;
    if (t >= 0 && t < (opts.silentFrom ?? Infinity)) feed.take('direct', snap(t, opts.jump, opts.jumpAt));
    const got = sampleFeed(feed, local);
    if (got) out.push({ at: local, touchable: track.place(feed, got, local, true).touchable });
  }
  return out;
}

describe('contact only where the position is trusted', () => {
  it('waits a moment after a car first appears', () => {
    const f = drive(1000);
    expect(f.filter((x) => x.at < DOUBT_MS).every((x) => !x.touchable)).toBe(true);
    expect(f.filter((x) => x.at > DOUBT_MS + 50).every((x) => x.touchable)).toBe(true);
  });

  it('switches contact off for a moment after a big correction, without ghosting the car', () => {
    const f = drive(2000, { jump: 2, jumpAt: 1000 });
    expect(f.filter((x) => x.at > 600 && x.at < 1000).every((x) => x.touchable)).toBe(true);
    const after = f.filter((x) => x.at >= 1040 && x.at < 1040 + DOUBT_MS - 50);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((x) => !x.touchable)).toBe(true);
    expect(f.filter((x) => x.at > 1100 + DOUBT_MS).every((x) => x.touchable)).toBe(true);
  });

  it('cannot be touched once predicted past the stale cap', () => {
    const f = drive(1600, { silentFrom: 1000 });
    expect(f.filter((x) => x.at > 1400).every((x) => !x.touchable)).toBe(true);
  });
});
