import { describe, expect, it } from 'vitest';
import { car2026 } from './params';
import { gzipSync } from 'node:zlib';
import { SIM_VERSION } from './rules';
import { STOCK_SETUPS, replayHeader, setupChanged } from './setup';

const V = SIM_VERSION;

describe('stock setup for leaderboard laps', () => {
  it("accepts the car the game drives (append car2026() to this version's setups when the car changes)", () => {
    const { assists: _a, ...stock } = car2026();
    expect(STOCK_SETUPS[V]).toContainEqual(JSON.parse(JSON.stringify(stock)));
  });

  it('accepts the stock car with any assists, after a trip through JSON like a replay header', () => {
    const p = car2026();
    p.assists.tc = 0;
    p.assists.abs = false;
    expect(setupChanged(JSON.parse(JSON.stringify(p)), V)).toBe(false);
  });

  it('refuses any setup change', () => {
    const tyres = car2026();
    tyres.front.tyre.mu0 += 0.01;
    const aero = car2026();
    aero.aero.corner.clA *= 1.1;
    const missing = JSON.parse(JSON.stringify(car2026()));
    delete missing.diff;
    for (const p of [tyres, aero, missing, null, 'stock']) expect(setupChanged(p, V)).toBe(true);
  });

  it('refuses a version with no accepted setups', () => {
    expect(setupChanged(car2026(), V + 1)).toBe(true);
  });

  it('keeps accepting an earlier setup once a new one is appended for the same version', () => {
    const tuned = car2026();
    tuned.aero.corner.clA += 0.1;
    const { assists: _a, ...next } = JSON.parse(JSON.stringify(tuned));
    STOCK_SETUPS[V].push(next);
    try {
      expect(setupChanged(tuned, V)).toBe(false);
      expect(setupChanged(car2026(), V)).toBe(false);
    } finally { STOCK_SETUPS[V].pop(); }
  });
});

describe('replay header', () => {
  const replay = (header: unknown) => new Uint8Array(gzipSync(Buffer.concat([new TextEncoder().encode(JSON.stringify(header) + '\n'), Buffer.alloc(24 * 5000)])));

  it('reads the header line of a gzipped replay, as the game uploads it', async () => {
    const h = await replayHeader(replay({ format: 1, simVersion: V, track: 'brianza-park', params: car2026() }));
    expect(h?.simVersion).toBe(V);
    expect(setupChanged(h?.params, V)).toBe(false);
  });

  it('reads a header that spans several decompressed chunks', async () => {
    const h = await replayHeader(replay({ simVersion: V, pad: 'x'.repeat(40_000) }));
    expect(h?.simVersion).toBe(V);
  });

  it('is null for anything that is not a replay header', async () => {
    expect(await replayHeader(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(await replayHeader(new Uint8Array(gzipSync(new TextEncoder().encode('no header line'))))).toBeNull();
    expect(await replayHeader(replay([1, 2]))).toBeNull();
    expect(await replayHeader(new Uint8Array(gzipSync(Buffer.alloc(100_000, 'x'))))).toBeNull();
  });
});
