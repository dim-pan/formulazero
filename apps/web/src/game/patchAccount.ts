// Accounts on patch.gg: whoever is signed in to patch is signed in here, as the player linked to them on our server.
import { isAuthRetryableFetchError, type SupabaseClient } from '@supabase/supabase-js';
import { storedAccount } from './storedAccount';

interface PatchPlayer { id: string; name?: string; handle?: string | null }
interface PatchApi {
  getPlayer(): Promise<PatchPlayer | null>;
  signIn(options?: { reason?: string }): Promise<PatchPlayer | null>;
  getPlayerToken(): Promise<string | null>;
  signOut?(): Promise<void>; // only off patch.gg
}
export const patchApi = (): PatchApi | undefined => (window as unknown as { patch?: PatchApi }).patch;

/** The patch player the stored session belongs to. */
const PLAYER_KEY = 'fz.patch.player';
const stored = (): string | null => { try { return localStorage.getItem(PLAYER_KEY); } catch { return null; } };
const store = (id: string | null) => {
  try { if (id) localStorage.setItem(PLAYER_KEY, id); else localStorage.removeItem(PLAYER_KEY); } catch { /* storage blocked */ }
};

/** What to do with the stored session, given who is signed in to patch now. Pure, for tests. */
export function patchStep(player: string | null, last: string | null, session: 'none' | 'guest' | 'account'): 'keep' | 'sign_in' | 'sign_out' {
  if (!player) return session === 'account' ? 'sign_out' : 'keep';
  return session === 'account' && last === player ? 'keep' : 'sign_in';
}

export const within = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('patch did not answer')), ms))]);

/** Whether this account is still the patch player's: they can link or unlink it on our site. No answer counts as yes. */
async function stillLinked(db: SupabaseClient, player: string): Promise<boolean> {
  try {
    const { data, error } = await within(Promise.resolve(db.rpc('my_patch_link')), 4000);
    return !!error || data === player;
  } catch { return true; }
}

/**
 * Makes the stored session match the patch player. Never throws: on failure they play on as a guest, with their guest
 * player kept for the next try. Returns a message to show, or null.
 */
export async function syncPatch(db: SupabaseClient): Promise<string | null> {
  // This browser only: the player stays signed in on their other devices.
  const signOut = async () => { await db.auth.signOut({ scope: 'local' }); store(null); };
  let player: PatchPlayer | null | undefined; // undefined: patch has not said
  try {
    const patch = patchApi();
    if (!patch) throw new Error('patch is not here');
    player = await within(patch.getPlayer(), 5000);
    const { data: { session }, error: unread } = await db.auth.getSession();
    if (unread && isAuthRetryableFetchError(unread)) throw unread; // there may be a guest we could not read: keep them
    const kind = !session ? 'none' : session.user.is_anonymous ? 'guest' : 'account';
    const step = patchStep(player?.id ?? null, stored(), kind);
    if (step === 'keep' && (kind !== 'account' || await stillLinked(db, player!.id))) return null;
    if (kind === 'account') await signOut(); // never leave one person's player to the next
    if (step === 'sign_out') return null;
    const token = await within(patch.getPlayerToken(), 5000);
    if (!token) throw new Error('no patch token');
    const headers = kind === 'guest' ? { Authorization: `Bearer ${session!.access_token}` } : undefined;
    for (let tries = 3; ; tries--) { // another tab signing in at the same moment uses up our hash
      const { data, error } = await within(db.functions.invoke<{ token_hash: string }>('patch-session', { body: { token }, headers }), 10_000);
      if (error || !data) throw error ?? new Error('no answer');
      const { error: failed } = await db.auth.verifyOtp({ token_hash: data.token_hash, type: 'magiclink' });
      if (!failed) break;
      if (tries <= 1) throw failed;
      await new Promise((r) => setTimeout(r, 200 + Math.random() * 600));
    }
    store(player!.id);
    return null;
  } catch (e) {
    console.warn('patch sign-in failed', e);
    const same = !!player && stored() === player.id;
    const left = !same && storedAccount(); // not known to be theirs: play as a guest instead
    if (left) await signOut().catch((err) => console.warn('patch sign-out failed', err));
    return player || left ? 'Could not sign in with patch. Playing as a guest for now.' : null;
  }
}

/** A sign-in button on patch: patch's own sign-in, then every screen redraws signed in. Returns a message on failure. */
export async function patchSignIn(from: string, sync: () => Promise<string | null>): Promise<string | null> {
  const failed = 'Could not sign in with patch, try again';
  try {
    const patch = patchApi();
    if (!patch) return failed;
    if (!await patch.signIn({ reason: from.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40) })) return null; // they'd rather not
    if (await sync()) return failed; // no reload: whatever they were doing goes on
    location.reload();
    return null;
  } catch (e) { console.warn('patch sign-in failed', e); return failed; }
}
