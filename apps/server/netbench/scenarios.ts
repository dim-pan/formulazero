// The bench's scenarios: network and machine conditions friends actually race on. Latencies are one way.
import { DESKTOP, type Scenario } from './bench';
import type { FrameSpec } from './client';
import type { LinkSpec } from './world';

/** A phone: 30 fps, the update leaves 8-25 ms into the frame, onmessage waits about 20 ms of frame work. */
const PHONE: FrameSpec = { fps: 30, jitterMs: 2, pipelineMs: [8, 25], busyMs: 20 };

const link = (latencyMs: number, jitterMs: number, extra: Partial<LinkSpec> = {}): LinkSpec => ({ latencyMs, jitterMs, ...extra });
/** A direct link of `ms` each way with `jit` jitter, the server path a bit longer (each leg 3/4 of it). */
const both = (ms: number, jit: number, extra: Partial<LinkSpec> = {}) => ({
  server: link(Math.round(ms * 0.75), jit, extra),
  p2p: { ab: link(ms, jit, extra), ba: link(ms, jit, extra) },
});

export const SCENARIOS: Scenario[] = [
  { name: 'p2p-20', about: 'direct 20 ms +0-5 jitter', seconds: 120, ...both(20, 5) },
  { name: 'p2p-50', about: 'direct 50 ms +0-15 jitter', seconds: 120, ...both(50, 15) },
  { name: 'p2p-100', about: 'direct 100 ms +0-30 jitter', seconds: 120, ...both(100, 30) },
  { name: 'loss-1%', about: 'p2p-50, 1% loss in bursts of 2 (WebSocket resends)', seconds: 120, ...both(50, 15, { loss: 0.01, burst: 2 }) },
  {
    name: 'wifi-stalls', about: 'p2p-50, B on Wi-Fi: 6 stalls/min of 250 ms, all its links at once', seconds: 120, ...both(50, 15),
    stalls: { b: { perMin: 6, ms: 250 } },
  },
  {
    name: 'drift-50ppm', about: 'p2p-50, clocks 50 ppm apart, 10 min', seconds: 600, ...both(50, 15),
    clocks: { a: { offsetMs: 1_234.5, ppm: 25 }, b: { offsetMs: 87_654.3, ppm: -25 } },
  },
  {
    name: 'path-flap', about: 'p2p-50, direct link drops for 1 s every 20 s', seconds: 120, ...both(50, 15),
    p2p: { ...both(50, 15).p2p, outages: { everyS: 20, forS: 1 } },
  },
  { name: 'server-only', about: 'no direct link, legs 40 ms, 1% loss', seconds: 120, server: link(40, 10, { loss: 0.01, burst: 2 }), p2p: null },
  {
    name: 'asym', about: 'direct 70 ms A->B, 30 ms B->A', seconds: 120, server: link(38, 10),
    p2p: { ab: link(70, 10), ba: link(30, 10) },
  },
  {
    name: 'hitches', about: 'p2p-50, both machines: 4 frame hitches/min of 150 ms', seconds: 120, ...both(50, 15),
    frames: { a: { ...DESKTOP, hitchesPerMin: 4, hitchMs: 150 }, b: { ...DESKTOP, hitchesPerMin: 4, hitchMs: 150 } },
  },
  {
    name: 'wifi-tail', about: 'direct 30 ms + long-tailed jitter (mean 15), both on Wi-Fi', seconds: 120,
    ...both(30, 15, { jitterShape: 2 }),
  },
  {
    name: 'phone-30fps', about: 'B on a phone: 30 fps, slow main thread; direct 40 ms + tailed jitter (mean 20)', seconds: 120,
    ...both(40, 20, { jitterShape: 2 }), frames: { a: DESKTOP, b: PHONE },
  },
  {
    name: 'launch', about: 'p2p-20, standing start side by side, throttle floored', seconds: 40, ...both(20, 5),
    cars: { start: 'grid', holdS: 10, floorS: 10 },
  },
  {
    name: 'contact', about: 'p2p-20, contact on, B (faster) on A\'s gearbox', seconds: 90, warmupS: 5, ...both(20, 5),
    contact: true, cars: { gapM: 10, paceA: 0.8, paceB: 1 },
  },
];

/** Shorter runs for CI and quick checks: same conditions, a fraction of the time. */
export function quick(s: Scenario): Scenario {
  return { ...s, seconds: Math.min(s.seconds, s.name.startsWith('drift') ? 120 : s.cars?.start === 'grid' ? 30 : 45) };
}
