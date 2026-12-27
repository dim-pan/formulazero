import { describe, expect, it } from 'vitest';
import { linkText } from './patchLink';

describe('linkText', () => {
  it('goes on when nothing is in the way', () => expect(linkText({ state: 'free' }, 'Dimi', 'mira')).toMatchObject({ ok: true, lines: { length: 2 } }));
  it('says what a merge moves, and what it does not', () => {
    const { ok, lines } = linkText({ state: 'merge', laps: 1 }, 'Dimi', 'mira');
    expect(ok).toBe(true);
    expect(lines.join(' ')).toMatch(/Your 1 lap there .*rating on patch won't move.*can't be undone/);
    expect(linkText({ state: 'merge', laps: 0 }, 'Dimi', 'mira').lines.join(' ')).not.toMatch(/0 lap/);
  });
  it('stops when either side is linked to someone else', () => {
    expect(linkText({ state: 'taken' }, 'Dimi', 'mira').ok).toBe(false);
    expect(linkText({ state: 'other' }, 'Dimi', 'mira').ok).toBe(false);
  });
});
