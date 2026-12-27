import { describe, expect, it } from 'vitest';
import { announcementsOn, paragraphs, unread, type Announcement } from './announcements';
import { parseCta } from './cta';

describe('announcements', () => {
  it('turns on per platform from VITE_ANNOUNCEMENTS', () => {
    expect(['desktop', 'mobile'].map((p) => announcementsOn('desktop', p as 'desktop'))).toEqual([true, false]);
    expect(['desktop', 'mobile'].map((p) => announcementsOn('mobile', p as 'desktop'))).toEqual([false, true]);
    expect(['both', 'BOTH', '1', 'true'].every((v) => announcementsOn(v, 'mobile') && announcementsOn(v, 'desktop'))).toBe(true);
    expect([undefined, '', '0', 'false', 'tablet'].some((v) => announcementsOn(v, 'desktop'))).toBe(false);
  });

  it('splits the details into paragraphs and escapes them', () => {
    expect(paragraphs('Season 1 is live.\n\nFresh boards <b>now</b>\nfor everyone.')).toBe('<p>Season 1 is live.</p><p>Fresh boards &#60;b&#62;now&#60;/b&#62;<br>for everyone.</p>');
  });

  it('parses button targets: links and game actions', () => {
    expect(parseCta('/?home')).toEqual({ kind: 'link', url: '/?home', local: true });
    expect(parseCta('https://x.io/a')).toEqual({ kind: 'link', url: 'https://x.io/a', local: false });
    expect(parseCta('game:settings')).toEqual({ kind: 'settings', section: null });
    expect(parseCta('game:settings/graphics')).toEqual({ kind: 'settings', section: 'graphics' });
    expect(parseCta('game:leaderboard')).toEqual({ kind: 'leaderboard' });
    expect(parseCta('game:multiplayer')).toEqual({ kind: 'multiplayer' });
    expect(parseCta('game:track/brianza-park')).toEqual({ kind: 'track', id: 'brianza-park' });
    expect(['//other.site/x', 'http://x.io', 'game:settings/nope', 'game:fly', 'game:track', 'game:mode/trial', 'javascript:alert(1)'].map(parseCta)).toEqual(Array(7).fill(null));
  });

  it('queues unread announcements newest first, skipping dismissed and untargeted ones', () => {
    const a = (id: number, more: Partial<Announcement> = {}) => ({ id, title: `#${id}`, summary: null, body: null, image_url: null, cta_label: null, cta_target: null,
      tracks: null, devices: null, audience: null, signed_in: null, ...more }) as Announcement;
    const live = [a(3), a(2, { tracks: ['pearl-marina'] }), a(1)];
    expect(unread(live, new Set(), null).map((x) => x.id)).toEqual([3, 1]); // no player yet: untargeted only
    expect(unread(live, new Set([3]), null).map((x) => x.id)).toEqual([1]);
    expect(unread(live, new Set([1, 3]), null)).toEqual([]);
  });

  it('skips an announcement whose button opens Multiplayer for players already in multiplayer', () => {
    const a = (id: number, cta_target: string | null) => ({ id, title: `#${id}`, summary: null, body: null, image_url: null, cta_label: cta_target ? 'Go' : null, cta_target,
      tracks: null, devices: null, audience: null, signed_in: null }) as Announcement;
    const live = [a(2, 'game:multiplayer'), a(1, 'game:leaderboard')];
    expect(unread(live, new Set(), null).map((x) => x.id)).toEqual([2, 1]);
    expect(unread(live, new Set(), null, true).map((x) => x.id)).toEqual([1]);
  });
});
