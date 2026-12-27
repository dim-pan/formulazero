import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SIM_VERSION, TRACKS, checkLap } from './rules';
import { checkSpec, communityId, lapTime, linkOf, outlineOf, parseCommunityId, type TrackSpec } from './trackSpec';
import { buildCommunityTrack } from './track/community';

const example = (f = 'harbour-hook') => JSON.parse(readFileSync(`creator-kit/tracks/${f}.json`, 'utf8')) as TrackSpec;
const errorsOf = (change: (s: Record<string, unknown> & TrackSpec) => void): string => {
  const s = example() as Record<string, unknown> & TrackSpec;
  change(s);
  const r = checkSpec(s);
  return r.ok ? '' : r.errors.join('\n');
};

describe('community track format', () => {
  it('builds a closed, even road that starts level at the line', () => {
    const r = checkSpec(example());
    if (!r.ok) throw new Error(r.errors.join());
    const L = r.layout;
    for (let i = 0; i < L.n; i++) {
      const j = (i + 1) % L.n, d = Math.hypot(L.x[j] - L.x[i], L.z[j] - L.z[i]);
      expect(Math.abs(d - L.step)).toBeLessThan(0.1); // no jump anywhere, the join included
      expect(Math.abs(L.h[j] - L.h[i]) / L.step).toBeLessThan(0.15);
      expect(L.wallL[i]).toBeGreaterThan(L.halfWidth[i] + L.kerbL[i] + 1);
      expect(L.wallR[i]).toBeGreaterThan(L.halfWidth[i] + L.kerbR[i] + 1);
    }
    expect([L.x[0], L.z[0], L.h[0]]).toEqual([0, 0, 0]);
  });

  // Posted laps depend on this road: if this fails, existing player tracks just changed shape. Add a new format instead.
  it('pins the road an existing description makes', () => {
    const r = checkSpec(example());
    if (!r.ok) throw new Error(r.errors.join());
    const L = r.layout, i = Math.round(L.n / 3), j = Math.round((2 * L.n) / 3);
    expect([L.n, L.length, L.minLapMs, ...[i, j].flatMap((k) => [L.x[k], L.z[k], L.h[k], L.wallL[k], L.wallR[k]])]).toMatchInlineSnapshot(`
      [
        1529,
        3057.64,
        34525,
        687.81,
        413.75,
        13.553,
        16.38,
        15.5,
        -166.89,
        456.98,
        0.002,
        15.5,
        15.5,
      ]
    `);
  });

  it('pins every example: the whole road and the ground beside it', { timeout: 60_000 }, () => {
    const of = (f: string) => {
      const r = checkSpec(JSON.parse(readFileSync(`creator-kit/tracks/${f}`, 'utf8')));
      if (!r.ok) throw new Error(r.errors.join());
      const { runoffL, runoffR } = buildCommunityTrack('c-test-v1', r.spec, r.layout).data;
      return createHash('sha256').update(JSON.stringify([r.layout, runoffL, runoffR])).digest('hex').slice(0, 16);
    };
    expect(Object.fromEntries(['dune-circuit', 'glacier-pass', 'harbour-hook', 'old-oak-ring'].map((n) => [n, of(`${n}.json`)]))).toMatchInlineSnapshot(`
      {
        "dune-circuit": "fd478eb92bf87277",
        "glacier-pass": "c910669e5ad0fe05",
        "harbour-hook": "76506f262c5644ac",
        "old-oak-ring": "36496e01f680b76e",
      }
    `);
  });

  it('never closes a loop with a straight that check refuses', () => {
    const r = checkSpec({ format: 1, name: 'Long Haul', theme: 'meadow', segments: [{ straight: 1950 }, { right: 90, radius: 100 }, { straight: 300 }, { right: 90, radius: 100 }, { straight: 1000 }, { straight: 1300 }, { right: 90, radius: 100 }, { straight: 300 }, { right: 90, radius: 100 }] });
    expect(r.ok, r.ok ? '' : r.errors.join()).toBe(true);
    if (r.ok) expect(checkSpec(r.closed).ok).toBe(true);
  });

  it('keeps each corner\u2019s own run-off in a chicane', () => {
    const s = { format: 1, name: 'Quick Flick', theme: 'meadow', segments: [
      { straight: 500 }, { right: 60, radius: 60, runoff: 'tarmac' }, { straight: 30 }, { left: 60, radius: 60, runoff: 'gravel' }, { straight: 200 },
      { right: 90, radius: 90 }, { straight: 400 }, { right: 90, radius: 90 }, { straight: 900 }, { right: 90, radius: 90 }, { straight: 480 }, { right: 90, radius: 90 }, { straight: 100 }] };
    const r = checkSpec(s);
    if (!r.ok) throw new Error(r.errors.join());
    const L = r.layout, [a, b] = L.corners, at = (m: number) => Math.round(m / L.step) % L.n;
    expect([L.kindL[at(a.s1 + 25)], L.kindR[at(b.s1 + 10)]]).toEqual(['tarmac', 'gravel']); // outside of a right is the left
  });

  it('paves nothing beside a corner with grass run-off that leads into a gravel one', () => {
    const r = checkSpec({ format: 1, name: 'Slow Tighten', theme: 'meadow', segments: [
      { straight: 600 }, { right: 40, radius: 300 }, { right: 50, radius: 60 }, { straight: 400 }, { right: 90, radius: 90 }, { straight: 900 }, { right: 90, radius: 90 }, { straight: 500 }, { right: 90, radius: 90 }] });
    if (!r.ok) throw new Error(r.errors.join());
    const L = r.layout, { runoffL } = buildCommunityTrack('c-test-v1', r.spec, L).data;
    expect(L.kindL).toContain('gravel');
    L.kindL.forEach((k, i) => { if (k === 'grass') expect(L.runL[i]).toBe(0); });
    expect(runoffL.join('')).not.toContain('T');
  });

  it('closes a loop that misses by moving straights, and says so', () => {
    const s = example();
    s.segments[0].straight! += 150;
    const r = checkSpec(s);
    expect(r.ok && r.notes.join()).toContain('Straights changed');
    if (r.ok) { const again = checkSpec(r.closed); expect(again.ok && again.notes).toEqual([]); }
  });

  it('explains what is wrong', () => {
    expect(errorsOf((s) => { s.segments[1].right = 200; })).toMatch(/one full turn/);
    expect(errorsOf((s) => { s.segments[1].radius = 4; })).toMatch(/Segment 2: "radius" must be 15 to 1000/);
    expect(errorsOf((s) => { s.segments[4].climb = 60; s.segments[6].climb = -60; })).toMatch(/too steep/);
    expect(errorsOf((s) => { (s.segments[0] as Record<string, unknown>).speed = 9; })).toMatch(/"speed" does not apply/);
    expect(errorsOf((s) => { s.theme = 'moon' as never; })).toMatch(/"theme" must be one of/);
    expect(errorsOf((s) => { s.name = 'Monza Copy'; })).toMatch(/Invent a name/);
    expect(errorsOf((s) => { s.name = '<img src=x>'; })).toMatch(/"name" must be/);
    expect(checkSpec(null).ok).toBe(false);
    expect(checkSpec({ format: 1, name: 'Tiny Loop', theme: 'meadow', segments: [{ straight: 100 }, { right: 180, radius: 30 }, { straight: 100 }, { right: 180, radius: 30 }] }).ok).toBe(false);
  });

  it('refuses a road that crosses itself', () => {
    const r = checkSpec({ format: 1, name: 'Cross Over', theme: 'meadow', segments: [
      { straight: 600 }, { right: 270, radius: 80 }, { straight: 700 }, { right: 270, radius: 80 }, { straight: 600 }, { left: 180, radius: 200 }] });
    expect(r.ok).toBe(false);
  });

  it('keeps the fastest believable lap under the built-in circuits\u2019 limits', () => {
    for (const [id, rule] of Object.entries(TRACKS)) {
      const d = JSON.parse(readFileSync(`public/track/${id}/track.json`, 'utf8')) as { x: number[]; z: number[]; halfWidth: number[]; step: number }, n = d.x.length;
      const head = (i: number) => Math.atan2(d.z[(i + 3) % n] - d.z[i % n], d.x[(i + 3) % n] - d.x[i % n]);
      const curv = d.x.map((_, i) => { const a = head(i) - head((i - 3 + n) % n); return Math.atan2(Math.sin(a), Math.cos(a)) / (3 * d.step); });
      const ratio = rule.minLapMs / 1000 / lapTime(curv, d.halfWidth, d.step);
      expect(ratio, id).toBeGreaterThan(0.8);
      expect(ratio, id).toBeLessThan(1);
    }
  });

  it('lets player-made laps be short, but not faster than their own limit', () => {
    const own = { minLapMs: 35_000 };
    expect(checkLap('c-k3f9q2x7ab-v1', SIM_VERSION, 40_000, [8_000, 16_000, 16_000], own)).toBeNull();
    expect(checkLap('c-k3f9q2x7ab-v1', SIM_VERSION, 30_000, [10_000, 10_000, 10_000], own)).not.toBeNull();
    expect(checkLap('c-k3f9q2x7ab-v1', SIM_VERSION, 40_000, [8_000, 16_000, 16_000])).not.toBeNull();
  });

  it('turns names into links', () => {
    expect(['Harbour Hook', 'Raven\u2019s Ladder', 'São Lua 2', 'A. B - C', '海岸赛道'].map(linkOf)).toEqual(['harbour-hook', 'ravens-ladder', 'sao-lua-2', 'a-b-c', null]);
  });

  it('round-trips ids and outlines', () => {
    expect(parseCommunityId(communityId('k3f9q2x7ab', 2))).toEqual({ id: 'k3f9q2x7ab', version: 2 });
    for (const bad of ['c--v1', 'brianza-park', 'c-k3f9q2x7ab-v0', 'c-K3F9Q2X7AB-v1', 'c-harbour-hook-v1']) expect(parseCommunityId(bad)).toBeNull();
    const r = checkSpec(example());
    if (r.ok) expect(outlineOf(r.layout).every((v) => v >= 0 && v <= 1000)).toBe(true);
  });
});
