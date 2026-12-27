import { afterEach, describe, expect, it, vi } from 'vitest';
import { blockInAppBrowser, browserIntentUrl, detectInAppBrowser, howToOpen, playUrl, withoutPlay } from './inAppBrowser';

const UA = {
  instagramIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 334.0.4.32.98 (iPhone14,5; iOS 17_5; en_US; en-US; scale=3.00; 1170x2532; 604907223)',
  instagramAndroid: 'Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.82 Mobile Safari/537.36 Instagram 330.0.0.40.92 Android (34/14; 480dpi; 1080x2340; samsung; SM-S918B; dm3q; qcom; en_GB; 597306268)',
  facebookIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/459.0.0.48.110;FBBV/580101478;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/17.4;FBSS/3;FBCR/;FBID/phone;FBLC/en_US;FBOP/80]',
  facebookAndroid: 'Mozilla/5.0 (Linux; Android 13; Pixel 7 Build/TQ3A.230805.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/116.0.5845.163 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/432.0.0.29.102;]',
  messengerIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 LightSpeed [FBAN/MessengerLiteForiOS;FBAV/430.0.0.32.112;FBBV/505327468;FBDV/iPhone13,2;FBMD/iPhone;FBSN/iOS;FBSV/16.6;FBSS/3;FBCR/;FBID/phone;FBLC/en_US;FBOP/0]',
  messengerAndroid: 'Mozilla/5.0 (Linux; Android 12; SM-G991B Build/SP1A.210812.016; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/115.0.5790.166 Mobile Safari/537.36 [FB_IAB/Orca-Android;FBAV/418.0.0.11.71;]',
  tiktokIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_32.5.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/en Region/GB BytedanceWebview/d8a21c6',
  tiktokAndroid: 'Mozilla/5.0 (Linux; Android 13; SM-A536B Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/117.0.5938.60 Mobile Safari/537.36 trill_310503 JsSdk/1.0 NetType/WIFI Channel/googleplay AppName/musical_ly app_version/31.5.3 ByteLocale/en-GB Region/GB BytedanceWebview/d8a21c6',
  linkedinIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.29.1180',
  twitterAndroid: 'Mozilla/5.0 (Linux; Android 13; Pixel 6 Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/118.0.5993.65 Mobile Safari/537.36 TwitterAndroid',
  safariIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  chromeIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  samsungAndroid: 'Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36',
  snapchatIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Snapchat/12.60.0.43 (like Safari/8616.1.15.10.1, panda)',
  lineAndroid: 'Mozilla/5.0 (Linux; Android 13; SM-G991B Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/119.0.6045.163 Mobile Safari/537.36 Line/13.21.1/IAB',
  instagramIpad: 'Mozilla/5.0 (iPad; CPU OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 307.0.0.34.111 (iPad13,1; iPadOS 17_1; en_GB; en-GB; scale=2.00; 1640x2360; 531375339)',
  // The X app on iOS adds no token of its own, so it reads as a plain WKWebView and cannot be detected.
  twitterIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  plainWebView: 'Mozilla/5.0 (Linux; Android 13; Pixel 7 Build/TQ3A.230805.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/116.0.0.0 Mobile Safari/537.36',
  desktopChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
};

describe('detectInAppBrowser', () => {
  it.each([
    ['instagramIos', 'instagram', 'ios'],
    ['instagramAndroid', 'instagram', 'android'],
    ['facebookIos', 'facebook', 'ios'],
    ['facebookAndroid', 'facebook', 'android'],
    ['messengerIos', 'messenger', 'ios'],
    ['messengerAndroid', 'messenger', 'android'],
    ['tiktokIos', 'tiktok', 'ios'],
    ['tiktokAndroid', 'tiktok', 'android'],
    ['linkedinIos', 'linkedin', 'ios'],
    ['twitterAndroid', 'twitter', 'android'],
    ['snapchatIos', 'snapchat', 'ios'],
    ['lineAndroid', 'line', 'android'],
    ['instagramIpad', 'instagram', 'ios'],
  ] as const)('%s', (key, app, platform) => {
    expect(detectInAppBrowser(UA[key])).toEqual({ app, platform });
  });

  it.each(['twitterIos', 'safariIos', 'chromeIos', 'chromeAndroid', 'samsungAndroid', 'plainWebView', 'desktopChrome'] as const)('%s is a real browser', (key) => {
    expect(detectInAppBrowser(UA[key])).toBeNull();
  });
});

describe('browserIntentUrl', () => {
  it('keeps host, path and query, drops the hash, names no browser', () => {
    expect(browserIntentUrl('https://playformula0.com/?map=dois-lagos#x')).toBe('intent://playformula0.com/?map=dois-lagos#Intent;scheme=https;end');
  });
  it('keeps the port and http scheme for local testing', () => {
    expect(browserIntentUrl('http://192.168.1.5:5173/play')).toBe('intent://192.168.1.5:5173/play#Intent;scheme=http;end');
  });
});

describe('howToOpen', () => {
  it('points Meta apps on iOS at their menu', () => {
    expect(howToOpen({ app: 'instagram', platform: 'ios' })).toContain('Open in external browser');
  });
  it('falls back to copy and paste for other iOS apps', () => {
    expect(howToOpen({ app: 'tiktok', platform: 'ios' })).toContain('Copy link');
  });
  it('points Android at the open button', () => {
    expect(howToOpen({ app: 'tiktok', platform: 'android' })).toContain('Open in browser');
    expect(howToOpen({ app: 'tiktok', platform: 'android' })).not.toContain('Chrome');
  });
});

describe('playUrl', () => {
  it('carries a draft\'s track in the query, also into the Android link', () => {
    const u = playUrl('https://playformula0.com/?map=draft&mode=trial#t=ab-_1');
    expect(u).toBe('https://playformula0.com/?map=draft&mode=trial&play=1&t=ab-_1');
    expect(browserIntentUrl(u)).toContain('&t=ab-_1#Intent');
  });

  it('adds play=1, keeps other params, drops the hash', () => {
    expect(playUrl('https://playformula0.com/?map=dois-lagos#x')).toBe('https://playformula0.com/?map=dois-lagos&play=1');
  });
  it('adds a query when there is none', () => {
    expect(playUrl('https://playformula0.com/')).toBe('https://playformula0.com/?play=1');
  });
  it('does not repeat play', () => {
    expect(playUrl('https://playformula0.com/?play=1')).toBe('https://playformula0.com/?play=1');
  });
  it('leaves the rest of the query encoded as it was', () => {
    expect(playUrl('https://playformula0.com/?q=a%20b')).toBe('https://playformula0.com/?q=a%20b&play=1');
  });
});

describe('withoutPlay', () => {
  it('drops play=1 and keeps the rest', () => {
    expect(withoutPlay('https://playformula0.com/?map=dois-lagos&play=1&q=a%20b')).toBe('https://playformula0.com/?map=dois-lagos&q=a%20b');
  });
  it('drops an emptied query', () => {
    expect(withoutPlay('https://playformula0.com/?play=1')).toBe('https://playformula0.com/');
  });
  it('is null without play=1', () => {
    expect(withoutPlay('https://playformula0.com/?map=dois-lagos')).toBeNull();
  });
});

// No DOM in this repo's Vitest: a minimal fake document covers what the block touches.
describe('blockInAppBrowser', () => {
  afterEach(() => vi.unstubAllGlobals());

  const fakeDom = () => {
    const appended: { className: string; innerHTML: string }[] = [];
    const node = () => ({ addEventListener: vi.fn(), focus: vi.fn(), querySelector: () => node() });
    const el = { className: '', innerHTML: '', setAttribute: vi.fn(), querySelector: () => node() };
    vi.stubGlobal('document', { createElement: () => el, body: { appendChild: (e: typeof el) => appended.push(e) } });
    vi.stubGlobal('location', { href: 'https://playformula0.com/?map=dois-lagos' });
    const replaceState = vi.fn();
    vi.stubGlobal('history', { state: null, replaceState });
    return { appended, replaceState };
  };

  it('resolves at once in a real browser and adds nothing', async () => {
    const { appended } = fakeDom();
    await expect(blockInAppBrowser(UA.safariIos)).resolves.toBeUndefined();
    expect(appended).toHaveLength(0);
  });

  it('covers the page and never settles in an in-app browser', async () => {
    const { appended, replaceState } = fakeDom();
    let settled = false;
    void blockInAppBrowser(UA.instagramAndroid).then(() => { settled = true; }, () => { settled = true; });
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false);
    expect(appended).toHaveLength(1);
    expect(appended[0].className).toBe('iab-full');
    expect(appended[0].innerHTML).toContain('intent://playformula0.com/?map=dois-lagos&play=1#Intent');
    expect(replaceState).not.toHaveBeenCalled(); // the address bar keeps no landing-skipping link
  });
});
