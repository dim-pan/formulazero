import { describe, expect, it } from 'vitest';
import { matches, type PlayerContext, type Segment } from './segments';

const all: Segment = { tracks: null, devices: null, audience: null, signed_in: null };
const wheelVet: PlayerContext = { track: 'pearl-marina', device: 'wheel', audience: 'returning', signedIn: true };
const unknown: PlayerContext = { track: null, device: null, audience: null, signedIn: null };

describe('announcement targeting', () => {
  it('untargeted ones reach everyone, even players we know nothing about', () => {
    expect(matches(all, wheelVet) && matches(all, unknown)).toBe(true);
  });

  it('each set field must hold', () => {
    expect(matches({ ...all, tracks: ['pearl-marina'] }, wheelVet)).toBe(true);
    expect(matches({ ...all, tracks: ['dois-lagos'] }, wheelVet)).toBe(false);
    expect(matches({ ...all, devices: ['wheel', 'gamepad'] }, wheelVet)).toBe(true);
    expect(matches({ ...all, devices: ['touch'] }, wheelVet)).toBe(false);
    expect(matches({ ...all, audience: 'new' }, wheelVet)).toBe(false);
    expect(matches({ ...all, signed_in: false }, wheelVet)).toBe(false);
    expect(matches({ tracks: ['pearl-marina'], devices: ['wheel'], audience: 'returning', signed_in: true }, wheelVet)).toBe(true);
  });

  it('unknowns never match a targeted field', () => {
    for (const s of [{ tracks: ['pearl-marina'] }, { devices: ['keyboard'] }, { audience: 'new' }, { signed_in: false }]) {
      expect(matches({ ...all, ...s }, unknown)).toBe(false);
    }
  });
});
