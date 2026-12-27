// Checks on the measurements taken from the aligned SkySat image (see docs/data-sources.md).
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { terrainFromBin, type TrackData } from './data';
import { TrackGround } from './ground';

const dir = 'public/track/brianza-park';
const data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData;
const bin = readFileSync(`${dir}/terrain.bin`);
const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
const georef = JSON.parse(readFileSync('scripts/track/data/skysat-georef.json', 'utf8'));
const N = data.x.length;

/** Kerb runs on one side: [first sample, samples] where the kerb is at least 0.5 m wide. */
function runs(k: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < N; i++) {
    if (k[i] < 0.5 || k[(i - 1 + N) % N] >= 0.5) continue;
    let g = 0;
    while (g < N && k[(i + g) % N] >= 0.5) g++;
    out.push([i, g]);
  }
  return out;
}

describe('image alignment', () => {
  it('fits the OSM centreline to within a couple of metres', () => {
    const r = georef.residual;
    expect(r.samples / r.of).toBeGreaterThan(0.5); // edge lines found on most of the lap
    expect(r.rms).toBeLessThan(2);
    expect(r.p95).toBeLessThan(3);
    for (const c of georef.control) if (c.offset !== null) expect(Math.abs(c.offset)).toBeLessThan(3);
  });

  it('has a plausible scale and no real shear (a near-nadir 0.8 m image)', () => {
    for (const m of georef.metresPerPixel) { expect(m).toBeGreaterThan(0.7); expect(m).toBeLessThan(0.9); }
    expect(Math.abs(georef.shearDeg)).toBeLessThan(0.5);
    expect(Math.abs(georef.rotationDeg)).toBeLessThan(2);
  });

  it('ships the draped image with its CC BY-SA credit', () => {
    expect(existsSync(`${dir}/${data.imagery.file}`)).toBe(true);
    expect(data.imagery.licence).toBe('CC BY-SA 4.0');
    expect(data.attribution.some((a) => a.includes('Planet Labs, Inc., CC BY-SA 4.0'))).toBe(true);
    // The image covers the whole circuit.
    for (let i = 0; i < N; i += 50) {
      expect(data.x[i]).toBeGreaterThan(data.imagery.x0);
      expect(data.x[i]).toBeLessThan(data.imagery.x0 + data.imagery.width);
      expect(data.z[i]).toBeGreaterThan(data.imagery.z0);
      expect(data.z[i]).toBeLessThan(data.imagery.z0 + data.imagery.height);
    }
  });
});

describe('measured track', () => {
  it('keeps the published lap length after centring on the imaged road', () => {
    expect(Math.abs(data.length - 5793)).toBeLessThan(10);
  });

  it('has widths in the published 10-12 m band', () => {
    const w = data.halfWidth.map((h) => h * 2);
    expect(Math.min(...w)).toBeGreaterThanOrEqual(9);
    expect(Math.max(...w)).toBeLessThanOrEqual(12.5);
    const sorted = [...w].sort((a, b) => a - b);
    const median = sorted[N >> 1];
    expect(median).toBeGreaterThan(9.8);
    expect(median).toBeLessThan(11);
    // The start straight is the widest part of the lap.
    const startStraight = w.slice(N - 100).concat(w.slice(0, 100));
    expect(Math.min(...startStraight)).toBeGreaterThan(11);
  });

  it('puts kerbs at the corners, both sides, with sane sizes', () => {
    const all = [...runs(data.kerbL), ...runs(data.kerbR)];
    expect(all.length).toBeGreaterThan(15);
    expect(all.length).toBeLessThan(60);
    for (const [, g] of all) { expect(g * data.step).toBeGreaterThanOrEqual(6); expect(g * data.step).toBeLessThan(250); }
    for (const k of [...data.kerbL, ...data.kerbR]) expect(k).toBeLessThanOrEqual(2);
    // Every chicane has kerbs on both sides: first (~650 m), second (~1850 m), left-right-left (~3700 m).
    for (const s0 of [650, 1850, 3700]) {
      const near = (k: number[]) => runs(k).some(([i]) => Math.abs(i * data.step - s0) < 200);
      expect(near(data.kerbL)).toBe(true);
      expect(near(data.kerbR)).toBe(true);
    }
    // No kerbs on the long straights.
    for (const s of [100, 4200]) {
      const i = Math.round(s / data.step);
      expect(data.kerbL[i] + data.kerbR[i]).toBe(0);
    }
  });

  it('classifies run-off as grass, tarmac, gravel and green paint behind kerbs', () => {
    const codes = [...data.runoffL, ...data.runoffR].map((r) => r.slice(0, 6)).join('');
    const share = (c: string) => codes.split(c).length / codes.length;
    expect(share('G')).toBeGreaterThan(0.3);
    expect(share('T')).toBeGreaterThan(0.05);
    expect(share('S')).toBeGreaterThan(0.02);
    expect(share('P')).toBeGreaterThan(0.002);
    // Paint only directly behind a kerb.
    for (let i = 0; i < N; i++) {
      for (const [codesArr, kerb] of [[data.runoffL, data.kerbL], [data.runoffR, data.kerbR]] as const) {
        if (codesArr[i].indexOf('P') > 0) throw new Error(`paint away from the kerb at sample ${i}`);
        if (codesArr[i][0] === 'P') expect(kerb[i]).toBeGreaterThan(0);
      }
    }
  });

  it('puts the start line and grid on the start straight, inside the track', () => {
    expect(Math.abs(data.startLine)).toBeLessThan(5);
    const G = data.grid;
    expect(G.slots).toBeGreaterThanOrEqual(20);
    const last = data.startLine - G.first - (G.slots - 1) * G.spacing;
    for (let k = 0; k < G.slots; k++) {
      const s = data.startLine - G.first - k * G.spacing;
      const p = ground.poseAt(s);
      const tp = ground.locate(p.x, p.z)!;
      const side = k % 2 === 0 ? G.firstSide : -G.firstSide;
      const q = { x: p.x + tp.nx * side * (G.offset + G.width / 2), z: p.z + tp.nz * side * (G.offset + G.width / 2) };
      expect(ground.surfaceAt(q.x, q.z)).toBe('tarmac');
    }
    expect(last).toBeGreaterThan(-200); // whole grid behind the line on the straight
  });
});
