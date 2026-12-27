import { describe, expect, it } from 'vitest';
import { asStored } from './replay';

describe('replay input precision', () => {
  it('drives with values the replay stores exactly', () => {
    // A stick past its deadzone and a phone tilt: neither fits a 32-bit float as computed.
    const raw = { steer: (0.37 - 0.08) / (1 - 0.08), throttle: 0.1 + 0.2, brake: 1 / 3, analog: true };
    expect(Float32Array.from([raw.steer])[0]).not.toBe(raw.steer);
    const s = asStored(raw);
    const kept = Float32Array.from([s.steer, s.throttle, s.brake]);
    expect([kept[0], kept[1], kept[2]]).toEqual([s.steer, s.throttle, s.brake]);
    expect(s.analog).toBe(true);
  });

  it('leaves keys and full pedals as they are', () => {
    expect(asStored({ steer: -1, throttle: 1, brake: 0, analog: false })).toEqual({ steer: -1, throttle: 1, brake: 0, analog: false });
  });
});
