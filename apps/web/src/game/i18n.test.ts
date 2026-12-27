import { describe, expect, it } from 'vitest';
import { pickLang, toZh } from './i18n';

describe('i18n', () => {
  it('picks Chinese when it is the first browser language; ?lang= or the saved choice wins', () => {
    const q = (s: string) => new URLSearchParams(s);
    expect(pickLang(q(''), null, ['zh-CN', 'en'])).toBe('zh');
    expect(pickLang(q(''), null, ['zh-TW', 'en'])).toBe('zh');
    expect(pickLang(q(''), null, ['en-US', 'zh-CN'])).toBe('en'); // Chinese as a second language keeps English
    expect(pickLang(q(''), null, ['en-GB'])).toBe('en');
    expect(pickLang(q(''), 'en', ['zh-CN'])).toBe('en');
    expect(pickLang(q('?lang=zh'), 'en', ['en-US'])).toBe('zh');
    expect(pickLang(q('?lang=fr'), null, ['en-US'])).toBe('en');
  });

  it('translates exact text, patterns with their parts, and each part of "a · b"', () => {
    expect(toZh('Time trial')).toBe('计时赛');
    expect(toZh('25 drivers')).toBe('25 名车手');
    expect(toZh('Lap not posted: track limits')).toBe('圈速未提交：超出赛道限制');
    expect(toZh('Bergspiel · Afternoon')).toBe('Bergspiel · 下午');
    expect(toZh('Loading the circuit · 42%')).toBe('正在加载赛道 · 42%');
    expect(toZh('Afternoon · ends in 14h 49m')).toBe('下午 · 14小时49分 后结束');
    expect(toZh('Some new text')).toBe('Some new text');
    expect(toZh('Waiting for 2 drivers to reach the grid...')).toBe('等待 2 名车手到达发车格…');
    expect(toZh('Race ends in 1:05')).toBe('比赛将在 1:05 后结束');
    expect(toZh('Race $&\'s ghost')).toBe('与 $& 的幽灵车比赛');
  });
});
