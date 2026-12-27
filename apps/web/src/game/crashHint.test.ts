import { describe, expect, it } from 'vitest';
import { CrashHint, CrashWatch } from './crashHint';
import type { Banner, Banners } from './banners';

const run = (w: CrashWatch, s: number, speed: number, facing = 1, off = false) => { let on = false; for (let t = 0; t < s; t += 1 / 60) on = w.update(1 / 60, speed, facing, off); return on; };

describe('CrashWatch', () => {
  it('shows after a sudden stop from racing speed', () => {
    const w = new CrashWatch();
    expect(run(w, 3, 60)).toBe(false);
    expect(run(w, 0.5, 1)).toBe(false);
    expect(run(w, 1, 1)).toBe(true);
  });
  it('stays hidden sitting on the grid', () => expect(run(new CrashWatch(), 10, 0)).toBe(false));
  it('shows when facing the wrong way, hides once driving off', () => {
    const w = new CrashWatch();
    expect(run(w, 2, 8, -1)).toBe(true);
    expect(run(w, 0.1, 30, 1)).toBe(false);
  });
  it('shows when stopped on grass or gravel', () => expect(run(new CrashWatch(), 2.5, 0, 1, true)).toBe(true));
  it('clears on rewind', () => {
    const w = new CrashWatch();
    run(w, 3, 60); run(w, 2, 0);
    w.clear();
    expect(w.shown).toBe(false);
    expect(run(w, 2, 0)).toBe(false);
  });
});

describe('CrashHint close button', () => {
  it('turns the hint off for that mode only', () => {
    let shown: Banner | null = null;
    const banners = { show: (b: Banner) => { shown = b; }, hide: () => { shown = null; }, has: () => shown !== null } as unknown as Banners;
    const hint = new CrashHint(banners, () => {});
    const crash = (race: boolean) => { for (let t = 0; t < 2.5; t += 1 / 60) hint.update(1 / 60, true, 0, -1, false, 'keyboard', race); return shown as Banner | null; };
    crash(false)!.close!(); // closed in a time trial
    hint.clear();
    expect(crash(false)).toBeNull();
    expect(crash(true)?.actions?.[0].label).toBe('Rewind'); // races still get it
  });
});
