import { describe, expect, it } from 'vitest';
import { waitEstimate } from './raceUi';

describe('lone driver wait estimate', () => {
  it('quotes the server average, but never more than 3 minutes', () => {
    expect(waitEstimate(20)).toBe('about 1 min');
    expect(waitEstimate(130)).toBe('about 2 min');
    expect(waitEstimate(40 * 60)).toBe('about 3 min');
    expect(waitEstimate(null)).toBe('about 3 min'); // no estimate yet
  });
});
