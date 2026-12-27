// STUN/TURN servers for players' direct links. TURN credentials come from Cloudflare Realtime (the key stays here);
// without a key, STUN only: most players still connect directly, the rest keep the server path.
import type { IceServer } from '@fz/net/messages';

const STUN_ONLY: IceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }];
/** Credentials last a few hours; reissue well before they run out. */
const TTL_S = 4 * 3600;

export type IceSource = () => Promise<IceServer[]>;

export function cloudflareIce(keyId: string | undefined, apiToken: string | undefined): IceSource {
  if (!keyId || !apiToken) return async () => STUN_ONLY;
  let cached: { at: number; servers: IceServer[] } | null = null;
  return async () => {
    if (cached && Date.now() - cached.at < (TTL_S / 2) * 1000) return cached.servers;
    try {
      const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`, {
        method: 'POST', headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ ttl: TTL_S }), signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const { iceServers } = (await res.json()) as { iceServers: IceServer[] };
      cached = { at: Date.now(), servers: iceServers };
      return iceServers;
    } catch (e) {
      console.error('TURN credentials failed, using STUN only', e);
      return STUN_ONLY;
    }
  };
}
