// The patch.gg build (VITE_PATCH=1, `npm run build:patch`): the game runs in a sandboxed frame there.
import { copyLink } from './copyLink';
import { PATCH, SITE_ORIGIN } from './features';

/** Where a link leads outside the frame, or null when it stays inside the game. Pure, for tests. */
export function outsideLink(href: string, here: string): string | null {
  const u = new URL(href, here);
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  return u.origin === new URL(here).origin ? null : u.toString();
}

/** The frame cannot open other sites, so a click on such a link copies it instead. */
export function startPatch(): void {
  if (!PATCH) return;
  document.documentElement.classList.add('on-patch');
  // The frame has no share sheet: without this the Share buttons fail silently instead of copying.
  try { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); } catch { /* keeps the browser's */ }
  document.addEventListener('click', (e) => {
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    const url = a && outsideLink(a.href, location.href);
    if (!a || !url) return;
    e.preventDefault();
    const label = a.querySelector<HTMLElement>('span') ?? a;
    if (label.dataset.was !== undefined) return; // still showing "Link copied"
    label.dataset.was = label.textContent ?? '';
    void copyLink(url, a, label).then(() => setTimeout(() => { label.textContent = label.dataset.was!; delete label.dataset.was; }, 2000));
  }, true);
}

/** A page on our own site for people outside the frame, e.g. an invite or the phone controller. */
export const publicOrigin = (): string => (PATCH ? SITE_ORIGIN : location.origin);
