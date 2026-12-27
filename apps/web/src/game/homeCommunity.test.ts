import { describe, expect, it } from 'vitest';
import { canApprove, outlineSvg, playsLabel, waitingFor } from './homeCommunity';
import type { CommunityCard } from './online';

const card = (x: Partial<CommunityCard>): CommunityCard => ({ id: 'aaaaaaaaaa', name: 'Old Oak', by: 'Ann', plays: 0, version: 2, outline: [], length_m: 3000, corners: 9, theme: 'forest', ...x });

describe('community tracks', () => {
  it('says why a track waits for a review', () => {
    expect(waitingFor(card({ approved_version: null }))).toBe('New');
    expect(waitingFor(card({ approved_version: 1 }))).toContain('v1 is shown');
    expect(waitingFor(card({ approved_version: 2, approved_name: 'Oak' }))).toBe('New name');
  });
  it('lets a skipped version or name be approved later', () => {
    const listed = { status: 'listed', waiting: false, approved_version: 2, approved_name: 'Old Oak' } as const;
    expect(canApprove(card(listed))).toBe(false);
    expect(canApprove(card({ ...listed, approved_version: 1 }))).toBe(true);
    expect(canApprove(card({ ...listed, approved_name: 'Oak' }))).toBe(true);
    expect(canApprove(card({ status: 'link' }))).toBe(true);
  });
  it('counts plays in words', () => { expect([0, 1, 2].map(playsLabel)).toEqual(['0 plays', '1 play', '2 plays']); });
  it('draws a wide lap centred in a square, and nothing without one', () => {
    expect(outlineSvg([0, 0, 1000, 0, 1000, 500, 0, 500])).toContain('viewBox="-4 -29 108 108"');
    expect(outlineSvg([])).toBe('');
  });
});
