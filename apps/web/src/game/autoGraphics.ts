// Desktop auto graphics by whole tiers (Super low to Max): a start tier from pickStartTier, a loading test that
// steps down until a tier holds 30 fps, then a driving check. Only while the player hasn't picked settings by hand.
import { fullScale, gpu, graphics, presetFor, saveAutoTier, tierAbove, tierBelow, type Preset } from './graphics';

/** Loading test: a tier passes at this average with few frames slower than DIP_MS. */
export const PASS_FPS = 30;
export const DIP_MS = 40; // under 25 fps
export const MAX_DIP_SHARE = 0.1;
/** Driving: step down after SAMPLES seconds under this, below the pass bar so normal dips don't trigger it. */
export const DOWN_FPS = 24;
/** Driving: one step up per session, after UP_SECONDS straight at this or better. */
export const UP_FPS = 55;
export const UP_SECONDS = 20;
/** Still under this at Super low: the machine needs help we can't give, so show tips. */
export const HOPELESS_FPS = 15;
const SAMPLES = 3; // one per second
const SETTLE = 2; // seconds ignored after a change (shader compiles, new buffers)

export type TierMove = { tier: number; from: number } | 'hopeless' | null;
export interface TestResult { tier: number; fps: number; dips: number; pass: boolean }

/** Average fps and share of slow frames over a run of frame times; passes the loading test or not. */
export function judgeFrames(frameMs: number[]): Omit<TestResult, 'tier'> {
  const total = frameMs.reduce((a, b) => a + b, 0);
  const fps = frameMs.length && total > 0 ? (frameMs.length * 1000) / total : 0;
  const dips = frameMs.length ? frameMs.filter((m) => m > DIP_MS).length / frameMs.length : 1;
  return { fps, dips, pass: fps >= PASS_FPS && dips <= MAX_DIP_SHARE };
}

/** Decides tier changes from one frame-rate sample per second of driving. Pure, so it can be tested. */
export class TierGovernor {
  private fast = 0;
  private slow = 0;
  private settle = 0;
  private stuck = 0;
  /** A step down happened this session: no step up. */
  lowered = false;
  private raised = false;
  constructor(public tier: number, private msaaBroken = false) {}

  sample(fps: number): TierMove {
    if (this.settle > 0) { this.settle--; return null; }
    this.fast = fps >= UP_FPS ? this.fast + 1 : 0;
    this.slow = fps < DOWN_FPS ? this.slow + 1 : 0;
    if (this.tier === 0) {
      this.stuck = fps < HOPELESS_FPS ? this.stuck + 1 : 0;
      if (this.stuck >= 5) { this.stuck = -Infinity; return 'hopeless'; } // once per session
    }
    if (this.slow >= SAMPLES && this.tier > 0) { this.lowered = true; return this.move(tierBelow(this.tier, this.msaaBroken)); }
    if (this.fast >= UP_SECONDS && !this.lowered && !this.raised && this.tier < 4) {
      this.raised = true;
      return this.move(tierAbove(this.tier, this.msaaBroken));
    }
    return null;
  }

  /** Parked, paused, loading or hidden: start counting afresh. */
  idle(): void { this.fast = this.slow = 0; if (this.stuck > 0) this.stuck = 0; }

  move(tier: number): { tier: number; from: number } {
    const from = this.tier;
    this.tier = tier;
    this.fast = this.slow = 0;
    this.settle = SETTLE;
    return { tier, from };
  }
}

export interface AutoGraphicsHooks {
  fps(): number;
  /** Loading, paused, hidden or parked: the frame rate says nothing about driving then. */
  idle(): boolean;
  /** Apply the settings that changed; graphics is already updated. */
  apply(changed: Partial<Preset>): void;
  /** Fly the camera along the track (true) or hand it back to the car (false), for the loading test. */
  camera(on: boolean): void;
  onStep?(move: { tier: number; from: number }, fps: number, phase: 'loading' | 'driving'): void;
  onHopeless?(fps: number): void;
}

export interface AutoGraphics {
  readonly tier: number;
  /** The GPU isn't trusted at Max and no tier is saved for this machine: test during loading. */
  readonly needsTest: boolean;
  readonly results: TestResult[];
  /** Behind the loading screen: step down until a tier passes, within budgetMs. */
  test(budgetMs?: number): Promise<void>;
  /** Starts the per-second check while driving. */
  start(): void;
}

const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
/** Frame times (ms) over a window, after discarding the first discardMs. */
async function frameTimes(discardMs: number, ms: number): Promise<number[]> {
  let last = await frame();
  const t0 = last;
  while (last - t0 < discardMs) last = await frame();
  const out: number[] = [], t1 = last;
  while (last - t1 < ms) { const now = await frame(); out.push(now - last); last = now; }
  return out;
}

/** Null when the player (or the URL) chose the settings: then nothing here touches them. */
export function createAutoGraphics(h: AutoGraphicsHooks): AutoGraphics | null {
  if (!graphics.auto || gpu.startTier === null) return null;
  const gov = new TierGovernor(gpu.startTier, gpu.msaaBroken);
  const results: TestResult[] = [];
  const go = (move: { tier: number; from: number }, fps: number, phase: 'loading' | 'driving') => {
    const p = presetFor(move.tier, fullScale(), gpu.msaaBroken);
    const changed = Object.fromEntries(Object.entries(p).filter(([k, v]) => graphics[k as keyof Preset] !== v)) as Partial<Preset>;
    Object.assign(graphics, p, { auto: true });
    saveAutoTier();
    h.apply(changed);
    h.onStep?.(move, fps, phase);
  };
  return {
    get tier() { return gov.tier; },
    needsTest: gpu.source === 'test',
    results,
    async test(budgetMs = 5000) {
      const end = performance.now() + budgetMs;
      h.camera(true);
      try {
        while (graphics.auto && performance.now() < end) {
          const r = { tier: gov.tier, ...judgeFrames(await frameTimes(300, 1000)) };
          results.push(r);
          if (r.pass || gov.tier === 0) break;
          go(gov.move(tierBelow(gov.tier, gpu.msaaBroken)), r.fps, 'loading');
        }
      } finally { h.camera(false); }
      saveAutoTier();
    },
    start() {
      if (gpu.source !== 'saved') saveAutoTier(); // strong GPUs: remember Max for this machine
      const id = setInterval(() => {
        if (!graphics.auto) { clearInterval(id); return; } // the player took over in Settings
        if (h.idle()) { gov.idle(); return; }
        const fps = h.fps();
        const move = gov.sample(fps);
        if (move === 'hopeless') h.onHopeless?.(fps);
        else if (move) go(move, fps, 'driving');
      }, 1000);
    },
  };
}
