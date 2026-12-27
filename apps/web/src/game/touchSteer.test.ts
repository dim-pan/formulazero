import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Motion } from './tilt';
import { TouchSteer, type SteerEnv, type TiltFail } from './touchSteer';

function setup(saved: string | null, answers: Motion[]) {
  const f = { saved, sensor: null as ((b: number, g: number, page: number, wide: boolean) => void) | null, tap: null as (() => void) | null, asked: 0, hidden: false, fails: [] as TiltFail[] };
  const env: SteerEnv = {
    load: () => f.saved,
    save: (m) => { f.saved = m; },
    ask: async () => answers[Math.min(f.asked++, answers.length - 1)],
    listen: (cb) => { f.sensor = cb; return () => { f.sensor = null; }; },
    onTap: (cb) => { f.tap = cb; return () => { f.tap = null; }; },
    hidden: () => f.hidden,
  };
  const s = new TouchSteer(env);
  s.onFail = (why) => f.fails.push(why);
  return { s, f };
}
const flush = () => vi.advanceTimersByTimeAsync(0);

describe('touch or tilt steering', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('is touch by default, and for unknown saved values', async () => {
    for (const saved of [null, 'junk']) {
      const { s, f } = setup(saved, ['granted']);
      await s.resume();
      expect([s.mode, s.steer, f.asked]).toEqual(['touch', null, 0]);
    }
  });
  it('tilts once the sensor reports, and remembers it', async () => {
    const { s, f } = setup(null, ['granted']);
    await s.choose('tilt');
    expect([s.live, f.saved]).toEqual([false, null]);
    f.sensor!(20, -90, 90, true);
    expect([s.live, f.saved]).toEqual([true, 'tilt']);
    expect(s.steer).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(f.fails).toEqual([]);
    await s.choose('touch');
    expect([s.steer, f.saved, f.sensor]).toEqual([null, 'touch', null]);
  });
  it('goes back to touch when motion access is refused, and does not ask on the next visit', async () => {
    const { s, f } = setup(null, ['denied']);
    await s.choose('tilt');
    expect([s.mode, f.saved, f.fails]).toEqual(['touch', 'touch', ['denied']]);
  });
  it('goes back to touch without a sensor, but not because the page was hidden', async () => {
    const { s, f } = setup('tilt', ['granted']);
    f.hidden = true;
    await s.resume();
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.mode).toBe('tilt');
    f.hidden = false;
    await vi.advanceTimersByTimeAsync(2000);
    expect([s.mode, f.fails, f.sensor]).toEqual(['touch', ['no-sensor'], null]);
    expect(f.saved).toBe('tilt'); // tried again next visit
  });
  it('asks at a tap on a later visit where iOS needs one', async () => {
    const { s, f } = setup('tilt', ['blocked', 'blocked', 'granted']);
    await s.resume();
    expect([s.mode, s.live]).toEqual(['tilt', false]);
    f.tap!(); // a scroll, say: not a tap to iOS
    await flush();
    expect(f.fails).toEqual([]);
    f.tap!();
    await flush();
    expect(f.tap).toBeNull();
    f.sensor!(0, -90, 90, true);
    expect(s.live).toBe(true);
  });
  it('waits for the next tap when iOS did not count this one', async () => {
    const { s, f } = setup(null, ['blocked', 'granted']);
    await s.choose('tilt');
    expect([s.mode, f.saved, f.fails]).toEqual(['tilt', null, []]);
    f.tap!();
    await flush();
    f.sensor!(0, -90, 90, true);
    expect(s.live).toBe(true);
  });
  it('turns a portrait page back in a hard corner, not for a phone held upright', async () => {
    const { s, f } = setup(null, ['granted']);
    await s.choose('tilt');
    f.sensor!(0, -90, 90, true);
    expect(s.pageTurn(90, false)).toBe(0);
    f.sensor!(60, -90, 0, false);
    expect(s.pageTurn(0, true)).toBe(90);
    f.sensor!(90, 0, 0, false);
    expect(s.pageTurn(0, true)).toBe(0);
  });
  it('keeps a failure until there is somewhere to show it', async () => {
    const { s, f } = setup('tilt', ['denied']);
    s.onFail = null;
    await s.resume();
    expect(f.fails).toEqual([]);
    s.onFail = (why) => f.fails.push(why);
    s.onFail = (why) => f.fails.push(why);
    expect(f.fails).toEqual(['denied']); // once
  });
  it('stays on touch when the player switches back while the prompt is up', async () => {
    const { s, f } = setup(null, ['granted']);
    const p = s.choose('tilt');
    await s.choose('touch');
    await p;
    expect([s.mode, f.sensor, f.fails]).toEqual(['touch', null, []]);
  });
});
