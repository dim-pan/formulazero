// "Link patch account" on our own site: patch's sign-in in a pop-up, then our server ties that account to this player.
import { PATCH, PATCH_GAME_ID } from './features';
import { patchApi, within } from './patchAccount';

/** patch's mark, as their header draws it on a dark background. */
export const PATCH_LOGO = '<svg viewBox="0 0 7 7" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="M1 1h6v6H1z"/><path fill="#F53CD1" d="M0 0h3v3H0z"/></svg>';

/** What linking did or would do (see link_patch_player). */
export interface LinkState { state: 'free' | 'merge' | 'linked' | 'taken' | 'other'; laps?: number; done?: boolean }

let script: Promise<void> | null = null;
/** patch's script, loaded only when someone asks to link. */
const load = (): Promise<void> => (script ??= new Promise<void>((ok, no) => {
  const s = document.createElement('script');
  s.src = 'https://cdn.patch.gg/sdk/v1/patch.js';
  s.dataset.game = PATCH_GAME_ID;
  s.onload = () => ok();
  s.onerror = () => { script = null; s.remove(); no(new Error('patch script did not load')); };
  document.head.append(s);
}));

/** Asks them to sign in with patch: their name there, or null if they'd rather not. */
export async function patchLogin(onOpen?: () => void): Promise<string | null> {
  if (!PATCH) await within(load(), 15_000); // patch refuses a build that holds its script's address
  patchLogout(); // whoever left a sign-in in this browser: always ask
  onOpen?.(); // no answer comes if they close the pop-up's window
  const p = await patchApi()!.signIn({ reason: 'link_account' });
  return p && (p.name || p.handle || 'your patch account');
}

export async function patchToken(): Promise<string> {
  const token = await within(patchApi()!.getPlayerToken(), 10_000);
  if (!token) throw new Error('no patch token');
  return token;
}

/** patch's own sign-in on this site is only needed while linking. */
export const patchLogout = (): void => { void patchApi()?.signOut?.()?.catch(() => {}); };

/** What to tell the player before linking (`ok`: they can go on). `driver` and `patch` are already escaped. */
export function linkText(s: LinkState, driver: string, patch: string): { ok: boolean; lines: string[] } {
  if (s.state === 'taken') return { ok: false, lines: ['That patch account is already linked to another driver.', 'Sign in as that driver here and unlink it first.'] };
  if (s.state === 'other') return { ok: false, lines: ['This driver is already linked to another patch account.', 'Unlink it first.'] };
  const lines = [`<b data-no-i18n>${patch}</b> <i aria-hidden="true">&rarr;</i> <b data-no-i18n>${driver}</b>`, 'Playing on patch will use this driver: same name, laps and rating.'];
  if (s.state === 'merge') {
    lines.push(s.laps ? `You already played on patch. Your ${s.laps} lap${s.laps === 1 ? '' : 's'} there will move to this driver.` : 'You already played on patch as another driver.',
      "Your driver rating on patch won't move, and this can't be undone.");
  }
  return { ok: true, lines };
}
