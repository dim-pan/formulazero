// Display names for name tags, read from the public profiles table with the player's own token.
import type { Identity } from './auth';

/** `fresh`: skip the cache (the player just renamed). */
export type NameLookup = (who: Identity, fresh?: boolean) => Promise<string>;

const fallback = (userId: string) => `Driver ${userId.replace(/[^0-9a-f]/gi, '').slice(-4).toUpperCase() || '0000'}`;

export function profileNames(supabaseUrl: string, publishableKey: string): NameLookup {
  const cache = new Map<string, { name: string; at: number }>();
  return async (who, fresh = false) => {
    const hit = cache.get(who.userId);
    if (hit && !fresh && Date.now() - hit.at < 5 * 60_000) return hit.name;
    let name = hit?.name ?? fallback(who.userId); // kept when the lookup fails
    if (who.jwt) {
      try {
        const res = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(who.userId)}&select=display_name`, {
          headers: { apikey: publishableKey, authorization: `Bearer ${who.jwt}` },
          signal: AbortSignal.timeout(3000),
        });
        if (res.ok) name = ((await res.json()) as { display_name?: string }[])[0]?.display_name || fallback(who.userId);
      } catch { /* keep the last known name */ }
    }
    cache.set(who.userId, { name, at: Date.now() });
    return name;
  };
}

export const devNames: NameLookup = async (who) => (who.userId.startsWith('dev-') ? who.userId.slice(4) : fallback(who.userId));
