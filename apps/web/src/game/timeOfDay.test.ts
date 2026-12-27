import { afterEach, describe, expect, it, vi } from 'vitest';
import { TIMES_OF_DAY, loadTimeOfDay } from './timeOfDay';

describe('time of day', () => {
  afterEach(() => vi.unstubAllGlobals());
  const store = (v: string | null) => {
    const m = new Map<string, string>(v === null ? [] : [['fs.timeOfDay.v2', v]]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, x: string) => void m.set(k, x) });
    return m;
  };

  it('has no Dusk preset, and moves a saved Dusk to Sunset', () => {
    expect('Dusk' in TIMES_OF_DAY).toBe(false);
    const m = store('Dusk');
    expect(loadTimeOfDay()).toBe('Sunset');
    expect(m.get('fs.timeOfDay.v2')).toBe('Sunset');
  });

  it('keeps any other saved preset', () => {
    store('Golden hour');
    expect(loadTimeOfDay()).toBe('Golden hour');
  });
});
