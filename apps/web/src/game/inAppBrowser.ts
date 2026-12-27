// Detects social apps' in-app browsers (portrait-locked, bad at sign-in) and asks to reopen in a real browser.
import { track as trackEvent } from './analytics';
import { copyLink } from './copyLink';

export type InAppApp = 'instagram' | 'facebook' | 'messenger' | 'tiktok' | 'twitter' | 'linkedin' | 'snapchat' | 'line';
export type InAppPlatform = 'ios' | 'android' | 'other';
export interface InAppBrowser { app: InAppApp; platform: InAppPlatform }

// Order matters: Instagram and Messenger UAs can also carry Facebook tokens.
const APPS: [InAppApp, RegExp][] = [
  ['instagram', /\bInstagram\b/i],
  ['messenger', /FBAN\/Messenger|FB_IAB\/(MESSENGER|Orca)/i],
  ['facebook', /FBAN\/|FBAV\/|FB_IAB\//],
  ['tiktok', /musical_ly|BytedanceWebview|\bTikTok\b/i],
  ['twitter', /\bTwitter/i],
  ['linkedin', /LinkedInApp/i],
  ['snapchat', /Snapchat/i],
  ['line', /\bLine\/\d/],
];

const APP_NAMES: Record<InAppApp, string> = {
  instagram: 'Instagram', facebook: 'Facebook', messenger: 'Messenger', tiktok: 'TikTok',
  twitter: 'X', linkedin: 'LinkedIn', snapchat: 'Snapchat', line: 'LINE',
};

export function detectInAppBrowser(ua: string): InAppBrowser | null {
  const hit = APPS.find(([, re]) => re.test(ua));
  if (!hit) return null;
  const platform: InAppPlatform = /iPhone|iPad|iPod/.test(ua) ? 'ios' : /Android/.test(ua) ? 'android' : 'other';
  return { app: hit[0], platform };
}

/** Android intent link that opens this page in the default browser (the hash is dropped: it would clash with #Intent). */
export function browserIntentUrl(href: string): string {
  const u = new URL(href);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=${u.protocol.slice(0, -1)};end`;
}

// Meta apps have a "⋯ > Open in external browser" menu on iOS; for the rest, copying the link is the reliable way out.
const META: InAppApp[] = ['instagram', 'facebook', 'messenger'];
export function howToOpen(iab: InAppBrowser): string {
  if (iab.platform === 'android') return 'Tap <b>Open in browser</b> below, or <b>⋮</b> in the corner, then <b>Open in browser</b>';
  if (META.includes(iab.app)) return 'Tap <b>⋯</b> in the top corner, then <b>Open in external browser</b>';
  return 'Tap <b>Copy link</b>, then paste it into <b>Safari</b>';
}

const PLAY = 'play=1';
const params = (u: URL) => u.search.slice(1).split('&').filter(Boolean);

/** This page with ?play=1, which skips the phone landing and loads the game (the query is kept as is). The hash is dropped, except a draft's track, which moves to the query: Android's intent link has no room for a hash. */
export function playUrl(href: string): string {
  const u = new URL(href);
  const ps = params(u);
  if (!ps.includes(PLAY)) ps.push(PLAY);
  if (ps.includes('map=draft') && u.hash.startsWith('#t=') && !ps.some((p) => p.startsWith('t='))) ps.push(u.hash.slice(1));
  u.search = `?${ps.join('&')}`;
  u.hash = '';
  return u.toString();
}

/** The URL without play=1, or null when it has none. */
export function withoutPlay(href: string): string | null {
  const u = new URL(href);
  const ps = params(u);
  const rest = ps.filter((p) => p !== PLAY);
  if (rest.length === ps.length) return null;
  u.search = rest.length ? `?${rest.join('&')}` : '';
  return u.toString();
}

/** In an in-app browser, covers the screen with an unskippable "open in your browser" page and never resolves. */
export function blockInAppBrowser(ua = navigator.userAgent): Promise<void> {
  const iab = detectInAppBrowser(ua);
  if (!iab) return Promise.resolve();
  const props = { app: iab.app, platform: iab.platform };
  trackEvent('in_app_browser_shown', props);

  // Only the links handed out here skip the landing; the address bar stays as is, so the app's own Share does not.
  const link = playUrl(location.href);
  const android = iab.platform === 'android';
  const el = document.createElement('div');
  el.className = 'iab-full';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Open in your browser');
  el.innerHTML = `
    <div class="iab-card">
      <div class="pl-mark"><svg class="fz-logo" viewBox="0 0 1200 547" role="img" aria-label="FormulaZero"><use href="#fz-logo"/></svg></div>
      <strong tabindex="-1">Open in your browser to play</strong>
      <p>${APP_NAMES[iab.app]}'s browser keeps the game in portrait and makes sign-in fail.</p>
      <p class="iab-how">${howToOpen(iab)}</p>
      ${android ? `<a class="pl-send iab-open" href="${browserIntentUrl(link)}"><span>Open in browser</span></a>` : ''}
      <button class="${android ? 'pl-play' : 'pl-send'} iab-copy" type="button"><span>Copy link</span></button>
    </div>`;
  document.body.appendChild(el);
  el.querySelector<HTMLElement>('strong')!.focus();

  // A tap only; whether the app hands it to a browser is not observable from here.
  el.querySelector('.iab-open')?.addEventListener('click', () => trackEvent('in_app_browser_action', { ...props, action: 'open_tap' }));
  const copyBtn = el.querySelector<HTMLElement>('.iab-copy')!;
  copyBtn.addEventListener('click', async () => {
    const ok = await copyLink(link, copyBtn, copyBtn.querySelector('span')!);
    trackEvent('in_app_browser_action', { ...props, action: 'copy', copied: ok });
  });
  return new Promise(() => {});
}
