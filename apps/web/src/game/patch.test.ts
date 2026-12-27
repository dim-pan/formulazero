import { describe, expect, it } from 'vitest';
import { outsideLink } from './patch';

const HERE = 'https://abc-production.patchusercontent.com/?map=goldstone';

describe('outsideLink', () => {
  it('names links that leave the frame', () => {
    expect(outsideLink('https://discord.gg/abc', HERE)).toBe('https://discord.gg/abc');
  });
  it('leaves links inside the game alone', () => {
    expect(outsideLink('/privacy.html', HERE)).toBeNull();
    expect(outsideLink('#', HERE)).toBeNull();
    expect(outsideLink('mailto:a@b.c', HERE)).toBeNull();
  });
});
