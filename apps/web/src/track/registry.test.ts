import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TRACKS as LAP_RULES, TRACK_ALIASES } from '@fz/sim/rules';
import { TIMES_OF_DAY } from '../game/timeOfDay';
import { TRACKS } from './registry';
import { terrainFromBin, type TrackData } from '@fz/sim/track/data';
import { TrackGround } from '@fz/sim/track/ground';
import { START_BEFORE_LINE, startBefore } from '@fz/sim/track/load';
import { fenceSpots } from './dressing/crowd';
import { CrowdField } from '../game/crowdAudio';
import type { StandData } from './dressing/stands';
import { slowCorners } from './dressing/structures';

const loadGround = (dir: string) => {
  const d = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData, bin = readFileSync(`${dir}/terrain.bin`);
  return new TrackGround(d, terrainFromBin(d.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
};

describe('track registry', () => {
  it('has unique ids', () => {
    expect(new Set(TRACKS.map((t) => t.id)).size).toBe(TRACKS.length);
  });
  it('lists every built track, and only those', () => {
    const built = Object.keys(LAP_RULES).sort();
    expect(TRACKS.map((t) => t.id).sort()).toEqual(built);
  });
  for (const t of TRACKS) {
    describe(t.id, () => {
      const dir = `public/track/${t.id}`;
      let ground: TrackGround | undefined;
      const groundOf = () => (ground ??= loadGround(dir)); // built once, shared by the tests below
      it('ships every data file', () => {
        for (const f of ['track.json', 'terrain.bin', 'ground.jpg', 'buildings.json', 'raceline.json', 'trees.bin']) {
          expect(existsSync(`${dir}/${f}`), `${dir}/${f}`).toBe(true);
        }
      });
      it('matches its built data', () => {
        const d = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData;
        expect(d.id).toBe(t.id);
        expect(d.name).toBe(t.name);
        expect(d.geo, 'sky origin').toBeDefined();
        const ro = JSON.parse(readFileSync(`${dir}/raceline.json`, 'utf8')) as { offsets: number[] };
        expect(ro.offsets.length).toBe(d.x.length);
      });
      it('has a clock time for every time-of-day preset', () => {
        for (const name of Object.keys(TIMES_OF_DAY)) expect(t.clock[name as keyof typeof t.clock]).toMatch(/^\d\d:\d\d$/);
      });
      it('starts the hotlap at rest well before the line, on the road', () => {
        expect(START_BEFORE_LINE[t.id], 'hotlap start distance').toBeDefined();
        const g = groundOf(), back = startBefore(t.id), p = g.poseAt(-back);
        expect(back).toBeGreaterThanOrEqual(300);
        expect(back).toBeLessThan(g.length / 4);
        const at = g.locate(p.x, p.z)!;
        expect(Math.abs(at.s - (g.length - back))).toBeLessThan(5);
        expect(g.sample(p.x, p.z).surface?.name).toBe('tarmac');
      });
      it('places everything trackside within the lap', () => {
        const d = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData, L = d.length, P = t.dressing;
        const inLap = (s: number, what: string) => expect(s >= 0 && s < L, `${what} at ${s} m, lap ${L.toFixed(0)} m`).toBe(true);
        for (const z of P.fenceZones) { inLap(z.s0, 'fence zone start'); inLap(z.s1, 'fence zone end'); expect(z.s1).toBeGreaterThan(z.s0); }
        inLap(P.gantry, 'gantry');
        P.footbridges.forEach((s) => inLap(s, 'footbridge'));
        if (P.bankingBridge !== null) inLap(P.bankingBridge, 'banking bridge');
        if (P.distanceBoards !== 'auto') P.distanceBoards.forEach(([s]) => inLap(s, 'distance board'));
        P.cameraCranes.forEach(([s]) => inLap(s, 'camera crane'));
        if (P.lightPoles) { inLap(P.lightPoles.from, 'light poles'); expect(P.lightPoles.to - P.lightPoles.from).toBeLessThan(L); }
      });
      it('gives every fan a real position, and the crowd sound a real level', () => {
        const ground = groundOf(), d = ground.data;
        const stands = (JSON.parse(readFileSync(`${dir}/buildings.json`, 'utf8')) as { stands: StandData[] }).stands;
        const spots = fenceSpots(ground, stands);
        expect(spots.every((p) => Number.isFinite(p.x + p.y + p.z + p.yaw))).toBe(true);
        const field = new CrowdField([...spots, ...stands.map((s) => ({ x: s.x, z: s.z }))]);
        for (let i = 0; i < d.x.length; i += 50) {
          const c = field.sample(d.x[i], d.z[i], 1, 0);
          expect(Number.isFinite(c.level) && Number.isFinite(c.pan), `crowd sound at sample ${i}`).toBe(true);
        }
      });
      it('keeps the road from twisting under a car', () => {
        // Diagonal height mismatch under the four wheels (3.6 m x 1.6 m); a stiff car lifts a wheel on a few cm.
        const g = groundOf();
        const tw: number[] = [];
        for (let s = 0; s < g.length; s += 2) for (const off of [-2, 0, 2]) {
          const p = g.poseAt(s), q = g.poseAt(s + 0.5);
          const l = Math.hypot(q.x - p.x, q.z - p.z), ux = (q.x - p.x) / l, uz = (q.z - p.z) / l, nx = -uz, nz = ux;
          const cx = p.x + nx * off, cz = p.z + nz * off;
          const at = (a: number, b: number) => g.height(cx + ux * a + nx * b, cz + uz * a + nz * b);
          tw.push(Math.abs(at(1.8, -0.8) + at(-1.8, 0.8) - at(1.8, 0.8) - at(-1.8, -0.8)));
        }
        tw.sort((a, b) => a - b);
        // A street hairpin on a hill twists by geometry: slope x curvature x wheelbase x track.
        expect(tw[Math.floor(tw.length * 0.99)], '99th percentile twist, m').toBeLessThan(g.data.street ? 0.018 : 0.006);
        expect(tw[tw.length - 1], 'worst twist, m').toBeLessThan(g.data.street ? 0.025 : 0.02);
      });
      it('has a lap rule', () => {
        expect(LAP_RULES[t.id]?.minLapMs).toBeGreaterThan(30_000);
        expect(!!LAP_RULES[t.id]?.preview, 'hidden from the race server too').toBe(!!t.preview);
      });
    });
  }
});

describe('active tracks', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
  const load = async () => { vi.resetModules(); return import('./registry'); };
  it('loads only the tracks VITE_TRACKS lists', async () => {
    vi.stubEnv('VITE_TRACKS', 'brianza-park');
    const r = await load();
    expect(r.ACTIVE_TRACKS.map((t) => t.id)).toEqual(['brianza-park']);
    expect(r.activeTrack('dois-lagos')).toBeNull();
    expect(r.activeTrack('interlago')).toBeNull();
    expect(r.DEFAULT_TRACK.id).toBe('brianza-park');
  });
  it('ships every track when unset', async () => {
    vi.stubEnv('VITE_TRACKS', undefined);
    const r = await load();
    expect(r.ACTIVE_TRACKS.map((t) => t.id)).toEqual(TRACKS.filter((t) => !t.preview).map((t) => t.id));
    expect(r.DEFAULT_TRACK.id).toBe('brianza-park');
  });
  it('lists new tracks first in the pickers, without changing the default', async () => {
    vi.stubEnv('VITE_TRACKS', undefined);
    const r = await load(), menu = r.MENU_TRACKS, old = menu.findIndex((t) => !t.isNew);
    expect(menu.slice(old).some((t) => t.isNew)).toBe(false);
    expect([...menu].map((t) => t.id).sort()).toEqual(r.ACTIVE_TRACKS.map((t) => t.id).sort());
    expect(menu.filter((t) => !t.isNew)).toEqual(r.ACTIVE_TRACKS.filter((t) => !t.isNew));
    expect(r.DEFAULT_TRACK.id).toBe('brianza-park');
  });
  it('keeps a preview track out of the list but opens it by address', async () => {
    vi.stubEnv('VITE_TRACKS', undefined);
    const r = await load();
    for (const t of TRACKS.filter((x) => x.preview)) {
      expect(r.ACTIVE_TRACKS.some((x) => x.id === t.id)).toBe(false);
      expect(r.activeTrack(t.id)?.id).toBe(t.id);
    }
  });
  it('opens old links by their old track id', async () => {
    vi.stubEnv('VITE_TRACKS', undefined);
    expect((await load()).activeTrack('interlago')?.id).toBe('dois-lagos');
  });
  it('maps every old id to a real track', () => {
    for (const to of Object.values(TRACK_ALIASES)) expect(TRACKS.some((t) => t.id === to), to).toBe(true);
  });
  it('falls back to the first track when the list matches nothing', async () => {
    vi.stubEnv('VITE_TRACKS', 'nowhere');
    expect((await load()).ACTIVE_TRACKS.map((t) => t.id)).toEqual(['brianza-park']);
  });
});

describe('automatic braking boards', () => {
  it('finds the braking boards measured on the first circuit, on the same side', () => {
    const t = TRACKS.find((x) => x.id === 'brianza-park')!, P = t.dressing;
    const auto = slowCorners(loadGround('public/track/brianza-park'));
    if (P.distanceBoards === 'auto') throw new Error('expected measured boards');
    for (const [s, side] of P.distanceBoards) expect(auto.some(([a, sa]) => Math.abs(a - s) < 30 && sa === side), `board at ${s} m`).toBe(true);
  });
});
