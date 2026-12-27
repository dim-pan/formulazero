import { AuthRetryableFetchError, type SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { patchStep, syncPatch } from './patchAccount';

describe('patchStep', () => {
  it('leaves guests alone when nobody is signed in to patch', () => {
    expect(patchStep(null, null, 'none')).toBe('keep');
    expect(patchStep(null, null, 'guest')).toBe('keep');
  });
  it('signs a patch player in, from nothing or from a guest', () => {
    expect(patchStep('a', null, 'none')).toBe('sign_in');
    expect(patchStep('a', null, 'guest')).toBe('sign_in');
    expect(patchStep('a', 'a', 'guest')).toBe('sign_in');
  });
  it('keeps the session of the same player', () => expect(patchStep('a', 'a', 'account')).toBe('keep'));
  it("never keeps someone else's session", () => {
    expect(patchStep('b', 'a', 'account')).toBe('sign_in');
    expect(patchStep('b', null, 'account')).toBe('sign_in');
    expect(patchStep(null, 'a', 'account')).toBe('sign_out');
  });
});

describe('syncPatch', () => {
  const AUTH = 'sb-test-auth-token';
  let saved: Map<string, string>;
  const session = () => JSON.parse(saved.get(AUTH) ?? 'null') as { user: { id: string; is_anonymous: boolean }; access_token: string } | null;
  const put = (id: string, anon: boolean) => saved.set(AUTH, JSON.stringify({ user: { id, is_anonymous: anon }, access_token: `jwt-${id}` }));
  /** A database client whose session lives in `saved`; signing in gives the player "linked". */
  const client = (o: { unread?: boolean; down?: boolean; link?: string | null } = {}) => {
    const invoke = vi.fn(async () => (o.down ? { data: null, error: new Error('500') } : { data: { token_hash: 'h' }, error: null }));
    const rpc = async () => (o.link === undefined ? { data: null, error: new Error('down') } : { data: o.link, error: null });
    const db = { functions: { invoke }, rpc, auth: {
      getSession: async () => (o.unread ? { data: { session: null }, error: new AuthRetryableFetchError('offline', 0) } : { data: { session: session() }, error: null }),
      signOut: async () => { saved.delete(AUTH); return { error: null }; },
      verifyOtp: async () => { put('linked', false); return { error: null }; },
    } };
    return { db: db as unknown as SupabaseClient, invoke };
  };
  const onPatch = (getPlayer?: () => Promise<{ id: string } | null>) =>
    vi.stubGlobal('window', getPlayer ? { patch: { getPlayer, getPlayerToken: async () => 'token' } } : {});

  beforeEach(() => {
    saved = new Map();
    vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k),
      key: (i: number) => [...saved.keys()][i] ?? null, get length() { return saved.size; } });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('signs in, sending the guest to keep', async () => {
    put('guest', true);
    onPatch(async () => ({ id: 'a' }));
    const { db, invoke } = client();
    expect(await syncPatch(db)).toBeNull();
    expect(invoke).toHaveBeenCalledWith('patch-session', { body: { token: 'token' }, headers: { Authorization: 'Bearer jwt-guest' } });
    expect(session()?.user.id).toBe('linked');
  });
  it('stops when the stored guest cannot be read, and keeps them', async () => {
    put('guest', true);
    onPatch(async () => ({ id: 'a' }));
    const { db, invoke } = client({ unread: true });
    expect(await syncPatch(db)).toMatch(/guest/);
    expect(invoke).not.toHaveBeenCalled();
    expect(session()?.user.id).toBe('guest');
  });
  it('keeps the guest and says so when our server fails', async () => {
    put('guest', true);
    onPatch(async () => ({ id: 'a' }));
    expect(await syncPatch(client({ down: true }).db)).toMatch(/guest/);
    expect(session()?.user.id).toBe('guest');
  });
  it('drops a stored account when patch fails or is missing', async () => {
    for (const player of [async () => { throw new Error('down'); }, undefined]) {
      put('a', false);
      saved.set('fz.patch.player', 'a');
      onPatch(player);
      expect(await syncPatch(client().db)).toMatch(/guest/);
      expect(session()).toBeNull();
    }
  });
  it('drops a stored account when patch never answers', async () => {
    vi.useFakeTimers();
    put('a', false);
    onPatch(() => new Promise(() => {}));
    const done = syncPatch(client().db);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await done).toMatch(/guest/);
    expect(session()).toBeNull();
    vi.useRealTimers();
  });
  it('keeps a guest quietly when patch fails', async () => {
    put('guest', true);
    onPatch(async () => { throw new Error('down'); });
    expect(await syncPatch(client().db)).toBeNull();
    expect(session()?.user.id).toBe('guest');
  });
  it("keeps the same player's account through a brief outage", async () => {
    put('a', false);
    saved.set('fz.patch.player', 'a');
    onPatch(async () => ({ id: 'a' }));
    await syncPatch(client({ unread: true }).db);
    expect(session()?.user.id).toBe('a');
  });
  it('moves to the right player when the account was linked or unlinked on our site', async () => {
    for (const link of ['b', null]) {
      put('old', false);
      saved.set('fz.patch.player', 'a');
      onPatch(async () => ({ id: 'a' }));
      expect(await syncPatch(client({ link }).db)).toBeNull();
      expect(session()?.user.id).toBe('linked');
    }
  });
  it('stays signed in while the link stands, or cannot be checked', async () => {
    for (const link of ['a', undefined]) {
      put('mine', false);
      saved.set('fz.patch.player', 'a');
      onPatch(async () => ({ id: 'a' }));
      expect(await syncPatch(client({ link }).db)).toBeNull();
      expect(session()?.user.id).toBe('mine');
    }
  });
});
