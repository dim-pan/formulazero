// Verifies Supabase access tokens locally against the project's published signing keys (ES256 JWKS).
import { createRemoteJWKSet, jwtVerify } from 'jose';

export interface Identity { userId: string; anonymous: boolean; jwt: string | null }

export type Verify = (token: string) => Promise<Identity | null>;

export function supabaseVerifier(supabaseUrl: string): Verify {
  const issuer = `${supabaseUrl.replace(/\/$/, '')}/auth/v1`;
  const jwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
  return async (token) => {
    try {
      const { payload } = await jwtVerify(token, jwks, { issuer, audience: 'authenticated' });
      if (typeof payload.sub !== 'string') return null;
      return { userId: payload.sub, anonymous: payload.is_anonymous === true, jwt: token };
    } catch {
      return null;
    }
  };
}

/** Local testing only (DEV_TOKENS=1): accepts "dev:<id>" so bots can join without Supabase accounts. */
export function withDevTokens(verify: Verify | null): Verify {
  return async (token) => {
    const m = /^dev:([A-Za-z0-9_-]{1,32})$/.exec(token);
    if (m) return { userId: `dev-${m[1]}`, anonymous: true, jwt: null };
    return verify ? verify(token) : null;
  };
}
