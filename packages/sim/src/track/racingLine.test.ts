import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { car2026 } from '../params';
import { barrierLines } from './barrierLine';
import { terrainFromBin, type TrackData } from './data';
import { TrackGround } from './ground';
import { racingLine } from './racingLine';

const data = JSON.parse(readFileSync('public/track/brianza-park/track.json', 'utf8')) as TrackData;
const ref = (JSON.parse(readFileSync('public/track/brianza-park/raceline.json', 'utf8')) as { offsets: number[] }).offsets;
const line = racingLine(data, car2026(), ref);
const at = (a: Float32Array, s: number) => a[Math.round(s / data.step) % a.length];

describe('racing line guide', () => {
  it('stays on the road', () => {
    line.offset.forEach((d, i) => expect(Math.abs(d)).toBeLessThan(data.halfWidth[i]));
  });

  it('brakes for the first chicane, not on the main straight', () => {
    expect(at(line.brake, 200)).toBe(0);
    let peak = 0, warn = 0;
    for (let s = 400; s < 760; s += 2) { peak = Math.max(peak, at(line.brake, s)); warn = Math.max(warn, at(line.warn, s)); }
    expect(peak).toBe(1);
    expect(warn).toBeGreaterThan(0.9);
  });

  it('has a braking zone for each slow corner and lifts off nowhere else', () => {
    // Monza-style layout: about six to eight braking zones a lap.
    let zones = 0;
    for (let i = 0; i < line.brake.length; i++) if (line.brake[i] >= 0.5 && line.brake[(i || line.brake.length) - 1] < 0.5) zones++;
    expect(zones).toBeGreaterThanOrEqual(5);
    expect(zones).toBeLessThanOrEqual(10);
  });
});

describe('racing line shape on every track', () => {
  const load = (id: string) => {
    const D = JSON.parse(readFileSync(`public/track/${id}/track.json`, 'utf8')) as TrackData;
    const r = (JSON.parse(readFileSync(`public/track/${id}/raceline.json`, 'utf8')) as { offsets: number[] }).offsets;
    return { D, off: racingLine(D, car2026(), r).offset };
  };
  /** Tightest radius (m) of the line's own path, from headings 6 m apart. */
  const tightest = (D: TrackData, off: Float32Array) => {
    const n = off.length, w = (i: number) => ((i % n) + n) % n;
    const P = Array.from({ length: n }, (_, i) => {
      const a = w(i - 1), b = w(i + 1), tx = D.x[b] - D.x[a], tz = D.z[b] - D.z[a], l = Math.hypot(tx, tz);
      return [D.x[i] - (tz / l) * off[i], D.z[i] + (tx / l) * off[i]];
    });
    let r = Infinity;
    for (let i = 0; i < n; i++) {
      const a = P[w(i - 3)], b = P[i], c = P[w(i + 3)];
      const d = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
      const turn = Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
      r = Math.min(r, (Math.hypot(b[0] - a[0], b[1] - a[1]) + Math.hypot(c[0] - b[0], c[1] - b[1])) / 2 / Math.max(turn, 1e-9));
    }
    return r;
  };

  for (const id of ['brianza-park', 'dois-lagos', 'pearl-marina', 'goldstone', 'eau-bleue', 'sandia-park', 'bergspiel', 'port-azur']) {
    it(`${id}: no kinks tighter than a slow hairpin`, () => {
      const { D, off } = load(id);
      expect(tightest(D, off)).toBeGreaterThan(8);
    });
  }

  it('pearl-marina: stays wide into the hairpin, apexes, and runs wide out of it', () => {
    const { D, off } = load('pearl-marina');
    const at = (s: number) => off[Math.round(s / D.step)];
    for (let s = 1150; s <= 1240; s += 10) expect(at(s), `${s} m`).toBeGreaterThan(3); // right side on the approach
    expect(Math.min(...[1320, 1340, 1360].map(at))).toBeLessThan(-4); // left apex
    expect(at(1480)).toBeGreaterThan(3); // right side on the exit
  });

  // Players: "the racing line in yas marina T8 is weird" and the first corner at Dois Lagos: it cut across the road there.
  it('pearl-marina: swings right between the two parts of the chicane, then takes the second apex on the right', () => {
    const { D, off } = load('pearl-marina');
    const at = (s: number) => off[Math.round(s / D.step)];
    expect(at(2540)).toBeLessThan(-4); // left apex
    expect(at(2600)).toBeGreaterThan(4); // right apex
    expect(at(2660)).toBeLessThan(-4); // runs out to the left
  });

  it('dois-lagos: holds the first apex and does not cross back to the right before the corner ends', () => {
    const { D, off } = load('dois-lagos');
    const at = (s: number) => off[Math.round(s / D.step)];
    expect(at(240)).toBeGreaterThan(5); // wide on the right going in
    for (let s = 320; s <= 340; s += 5) expect(at(s), `${s} m`).toBeLessThan(-5);
    expect(at(360)).toBeLessThan(0);
  });
});

describe('road and barriers', () => {
  const data = (id: string) => JSON.parse(readFileSync(`public/track/${id}/track.json`, 'utf8')) as TrackData;

  // Players: "the track is tilted outward ... i feel like driving on ice".
  it('pearl-marina: no corner tilts outward', () => {
    const D = data('pearl-marina'), n = D.x.length, w = (i: number) => ((i % n) + n) % n;
    const h = (i: number) => Math.atan2(D.z[w(i + 1)] - D.z[w(i - 1)], D.x[w(i + 1)] - D.x[w(i - 1)]);
    for (let i = 0; i < n; i++) {
      const d = h(i + 5) - h(i - 5), k = Math.atan2(Math.sin(d), Math.cos(d)) / (10 * D.step); // + right
      if (Math.abs(k) > 1 / 150) expect(D.bank[i] * Math.sign(k), `${(i * D.step).toFixed(0)} m`).toBeLessThan(0.015);
    }
  });

  // Players: "you can remove the wall at monza t1 t4". A car that misses the braking point runs onto the escape road.
  it('brianza-park: no barrier straight on at the two chicanes', () => {
    const D = data('brianza-park'), bin = readFileSync('public/track/brianza-park/terrain.bin');
    const g = new TrackGround(D, terrainFromBin(D.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
    const lines = barrierLines(g), hit = { pen: 0, ox: 0, oz: 0 };
    // Metres a car going straight on from s, d right of the centreline, drives before its side is 1 m from a barrier.
    const clear = (s: number, d: number) => {
      const p = g.poseAt(s), fx = Math.cos(p.heading), fz = -Math.sin(p.heading);
      for (let u = 0; u < 200; u += 0.5) {
        const x = p.x - fz * d + fx * u, z = p.z + fx * d + fz * u, tp = g.locate(x, z)!;
        lines.penetration(tp.d < 0 ? -1 : 1, tp.j, x, z, hit);
        if (hit.pen > -2) return u;
      }
      return 200;
    };
    for (const d of [-4, -2, 0, 2, 4]) {
      expect(clear(600, d), `first chicane, ${d} m`).toBe(200); // through the escape road and back on the lap
      expect(clear(1828, d), `second chicane, ${d} m`).toBeGreaterThan(90); // up to the stands beside the escape road
    }
  });
});
