import { describe, expect, it } from 'vitest';
import { clean, stripTokens } from './analytics';

describe('stripTokens', () => {
  it('keeps unpublished tracks and creator kit codes private', () => {
    expect(stripTokens('https://x.com/?map=draft&mode=trial#t=abc-_9')).toBe('https://x.com/?map=draft&mode=trial');
    expect(stripTokens('https://x.com/?map=draft&mode=trial&play=1&t=abc-_9')).toBe('https://x.com/?map=draft&mode=trial&play=1');
    expect(stripTokens('https://x.com/?connect=BCDF-GHJK')).toBe('https://x.com/?connect=x');
  });

  it('drops a hash carrying sign-in tokens', () => {
    expect(stripTokens('https://x.com/?home=daily#access_token=a&refresh_token=b')).toBe('https://x.com/?home=daily');
    expect(stripTokens('https://x.com/#provider_token=a')).toBe('https://x.com/');
  });
  it('drops token query params and keeps the rest', () => {
    expect(stripTokens('https://x.com/?a=1&access_token=x&b=2')).toBe('https://x.com/?a=1&b=2');
    expect(stripTokens('https://x.com/?access_token=x&refresh_token=y')).toBe('https://x.com/');
  });
  it('redacts tokens outside a URL', () => {
    expect(stripTokens('access_token=x')).toBe('[redacted]');
  });
  it('keeps other values', () => {
    expect(stripTokens('https://x.com/#front34')).toBe('https://x.com/#front34');
    expect(stripTokens(3)).toBe(3);
  });
});

describe('clean', () => {
  it('strips tokens in nested properties', () => {
    const props = { url: 'https://x.com/#access_token=a', nested: { urls: ['https://x.com/?refresh_token=b&c=1'] }, n: 1 };
    clean(props);
    expect(props).toEqual({ url: 'https://x.com/', nested: { urls: ['https://x.com/?c=1'] }, n: 1 });
  });
});
