import { describe, expect, it } from 'vitest';
import { ContactTrust, DOUBT_M, DOUBT_MS } from './trust';

describe('contact only where the position is trusted', () => {
  it('waits a moment after a car first appears', () => {
    const c = new ContactTrust();
    expect(c.update(1000, true, 0, false)).toBe(false);
    expect(c.update(1000 + DOUBT_MS - 16, true, 0.05, false)).toBe(false);
    expect(c.update(1000 + DOUBT_MS, true, 0.05, false)).toBe(true);
  });

  it('switches contact off for a moment after a big correction, not after small ones', () => {
    const c = new ContactTrust();
    c.update(0, true, 0, false);
    expect(c.update(1000, true, DOUBT_M * 0.5, false)).toBe(true);
    expect(c.update(1016, true, DOUBT_M * 2, false)).toBe(false);
    expect(c.update(1016 + DOUBT_MS - 16, false, DOUBT_M * 2, false)).toBe(false); // same correction, no new update
    expect(c.update(1016 + DOUBT_MS, false, DOUBT_M * 2, false)).toBe(true);
  });

  it('cannot be touched once predicted past the stale cap', () => {
    const c = new ContactTrust();
    c.update(0, true, 0, false);
    expect(c.update(1000, false, 0, true)).toBe(false);
  });
});
