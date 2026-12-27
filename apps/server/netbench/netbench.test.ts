// Loose guard rails on multiplayer accuracy: the current netcode passes with room to spare, a regression does not.
// Tighten them as the netcode improves; `npm run netbench` prints the full numbers.
import { describe, expect, it } from 'vitest';
import { runScenario, type Scenario } from './bench';
import { highPass, jumps, reversals, worst } from './metrics';
import { SCENARIOS } from './scenarios';

const short = (name: string, seconds = 30): Scenario => ({ ...SCENARIOS.find((s) => s.name === name)!, seconds });

// Slow (simulated races): only with NETBENCH=1, as CI runs them; the metric tests below always run.
describe.runIf(process.env.NETBENCH)('net bench', () => {
  it('measures almost nothing on a perfect link with perfect clocks (the bench itself adds no error)', () => {
    const r = runScenario({
      name: 'ideal', about: '', seconds: 25, server: { latencyMs: 0 }, p2p: { ab: { latencyMs: 0 }, ba: { latencyMs: 0 }, openAtS: 1 },
      clocks: { a: { offsetMs: 0, ppm: 0 }, b: { offsetMs: 0, ppm: 0 }, server: { offsetMs: 0, ppm: 0 } },
      frames: { a: { fps: 60 }, b: { fps: 60 } },
    });
    expect(r.aSeesB.frames).toBeGreaterThan(800);
    // Whole-millisecond stamps and the half-step our own car is drawn behind leave a few centimetres at speed.
    expect(worst(r, (v) => v.along.p95)).toBeLessThan(0.1);
    expect(worst(r, (v) => v.lateral.p95)).toBeLessThan(0.05);
  }, 60_000);

  it('keeps a 20 ms direct link within half a metre', () => {
    const r = runScenario(short('p2p-20'));
    expect(worst(r, (v) => v.hiddenPct)).toBe(0);
    expect(worst(r, (v) => v.along.p95)).toBeLessThan(0.5);
    expect(worst(r, (v) => v.wobble)).toBeLessThan(0.05);
    expect(worst(r, (v) => v.jumpsPerMin)).toBe(0);
  }, 60_000);

  it('keeps a 50 ms direct link within a few metres', () => {
    const r = runScenario(short('p2p-50'));
    expect(worst(r, (v) => v.along.p95)).toBeLessThan(2);
    expect(worst(r, (v) => v.wobble)).toBeLessThan(0.1);
  }, 60_000);

  it('survives a standing start and the server path with loss', () => {
    const launch = runScenario(short('launch'));
    expect(worst(launch, (v) => v.along.p95)).toBeLessThan(1);
    const server = runScenario(short('server-only', 40));
    expect(worst(server, (v) => v.along.p95)).toBeLessThan(8); // update ages reach the 150 ms cap here
    expect(worst(server, (v) => v.hiddenPct)).toBe(0);
  }, 60_000);

  it('rides out a direct-link outage on its own updates, never the stale server copy', () => {
    const r = runScenario(short('path-flap', 45));
    expect(worst(r, (v) => v.switches)).toBeLessThanOrEqual(1); // server -> direct once, never back to stale data
    expect(worst(r, (v) => v.offPct)).toBeLessThan(3); // kept moving through the 1 s outages, not frozen
  }, 60_000);
});

describe('net bench metrics', () => {
  it('counts forward/back changes above 5 cm only', () => {
    const t = Array.from({ length: 40 }, (_, i) => i * 16);
    expect(reversals(t, t.map((_, i) => 0.2 * Math.sin(i / 3)))).toBeGreaterThan(3);
    expect(reversals(t, t.map((_, i) => 0.01 * Math.sin(i / 3)))).toBe(0);
    expect(reversals(t, t.map((_, i) => i * 0.1))).toBe(0);
  });

  it('high-pass keeps shake and drops slow drift', () => {
    const t = Array.from({ length: 600 }, (_, i) => i * 16);
    const drift = highPass(t, t.map((ms) => ms / 1000));
    expect(Math.max(...drift.slice(50, 550).map(Math.abs))).toBeLessThan(1e-6);
    const shake = highPass(t, t.map((_, i) => (i % 2 ? 0.1 : -0.1)));
    expect(Math.abs(shake[300])).toBeGreaterThan(0.09);
  });

  it('counts a jump once until the car is back close', () => {
    expect(jumps([0, 4, 5, 4, 2, 0.5, 0, 6, 0])).toBe(2);
  });
});
