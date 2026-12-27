import { afterEach, describe, expect, it, vi } from 'vitest';

const made = vi.hoisted(() => [] as { opts?: { auth?: { autoRefreshToken?: boolean } }; getSession: ReturnType<typeof vi.fn> }[]);
vi.mock('@supabase/supabase-js', () => ({
  createClient: (_u: string, _k: string, opts?: object) => {
    const c = { opts, getSession: vi.fn(async () => ({ data: { session: null } })) };
    made.push(c);
    return { auth: { getSession: c.getSession } };
  },
}));

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); made.length = 0; });

describe('Online.resume', () => {
  it('stores a sign-in coming back in the URL without a client that refreshes in the background', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://db.test');
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'k');
    vi.stubGlobal('location', { hash: '#access_token=a&refresh_token=b', search: '', origin: 'https://x.test', pathname: '/' });
    const { Online } = await import('./online');
    expect(await Online.resume('monza')).not.toBeNull();
    expect(made).toHaveLength(2); // the home reader and the menu client that reads the URL
    expect(made[1].getSession).toHaveBeenCalled();
    for (const c of made) expect(c.opts?.auth?.autoRefreshToken).toBe(false);
  });
});
