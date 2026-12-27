import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });

const load = async (fetch: unknown) => {
  vi.stubEnv('VITE_SUPABASE_URL', 'http://localhost');
  vi.stubGlobal('fetch', fetch);
  return (await import('./online')).fetchGhost;
};

it('gives null when the connection drops part way through a ghost file', async () => {
  const get = await load(async () => ({ ok: true, arrayBuffer: () => Promise.reject(new TypeError('network')) }));
  expect(await get('a.inputs.gz')).toBeNull();
});

it('gives up on a stalled ghost file after the timeout', async () => {
  const get = await load((_url: string, o: RequestInit) => new Promise((_, no) => o.signal!.addEventListener('abort', () => no(o.signal!.reason))));
  expect(await get('a.inputs.gz', 20)).toBeNull();
});
