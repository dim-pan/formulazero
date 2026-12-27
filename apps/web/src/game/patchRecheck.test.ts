import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The patch page while the link moves to another player on our site.
let user: string, linkedTo: string, names: Record<string, string>, invoke: ReturnType<typeof vi.fn<(...a: unknown[]) => Promise<unknown>>>;
const sync = vi.fn(async () => { user = linkedTo; return null; });
vi.mock('./patchAccount', () => ({ syncPatch: () => sync() }));
vi.mock('@supabase/supabase-js', () => ({
  isAuthRetryableFetchError: () => false,
  createClient: () => {
    const rows = () => {
      let id = '';
      const q = { select: () => q, eq: (k: string, v: string) => { if (k === 'id') id = v; return q; },
        maybeSingle: async () => ({ data: names[id] ? { display_name: names[id] } : null }), then: (ok: (v: unknown) => void) => ok({ data: [] }),
        upsert: async (r: { id: string; display_name: string }) => (r.id === 'old' && linkedTo !== 'old' ? { error: { code: '42501' } } : (names[r.id] = r.display_name, { error: null })) };
      return q;
    };
    return { from: rows, functions: { invoke: (...a: unknown[]) => invoke(...a) },
      auth: { getSession: async () => ({ data: { session: { user: { id: user, is_anonymous: false } } }, error: null }) } };
  },
}));

describe('patch link moved while the page is open', () => {
  let visible: () => void;
  const reload = vi.fn();
  const load = async () => (await import('./online')).Online;
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('VITE_PATCH', '1');
    vi.stubEnv('VITE_SUPABASE_URL', 'http://x');
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'k');
    vi.stubGlobal('location', { hash: '', search: '', reload });
    vi.stubGlobal('document', { hidden: false, addEventListener: (_: string, f: () => void) => { visible = f; } });
    user = linkedTo = 'old';
    names = { old: 'Old', mine: 'Dimi' };
    invoke = vi.fn(async () => (user === 'old' ? { error: { context: new Response('{"error":"choose a name first"}', { status: 400 }) } } : { data: { rank: 1 } }));
    vi.clearAllMocks();
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('starts a game as the new player', async () => {
    const Online = await load();
    expect((await Online.resume('t'))?.userId).toBe('old');
    linkedTo = 'mine';
    expect(await Online.connect('t')).toMatchObject({ userId: 'mine', name: 'Dimi' });
  });
  it('posts the lap in hand to the new player', async () => {
    const o = (await (await load()).connect('t'))!;
    linkedTo = 'mine';
    expect(await o.submit(1, [1], '', 'keyboard')).toMatchObject({ rank: 1 });
    expect(o.userId).toBe('mine');
    expect(invoke).toHaveBeenCalledTimes(2);
  });
  it('never names the old player', async () => {
    const o = (await (await load()).connect('t'))!;
    linkedTo = 'mine';
    expect(await o.setName('Again')).toBeNull();
    expect(o).toMatchObject({ userId: 'mine', name: 'Dimi' });
  });
  it('reloads on coming back only when the player changed', async () => {
    await (await load()).connect('t');
    visible();
    await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 5));
    expect(reload).not.toHaveBeenCalled();
    linkedTo = 'mine';
    visible();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });
});
