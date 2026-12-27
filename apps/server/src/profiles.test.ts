import { afterEach, describe, expect, it, vi } from 'vitest';
import { profileNames } from './profiles';

describe('profile names', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('serves the cached name unless asked to re-read it, and keeps the last name when a lookup fails', async () => {
    let name = 'Alice', down = false, calls = 0;
    vi.stubGlobal('fetch', async () => {
      calls++;
      if (down) throw new Error('down');
      return new Response(JSON.stringify([{ display_name: name }]), { status: 200 });
    });
    const lookup = profileNames('https://db.example', 'key');
    const who = { userId: 'u1', anonymous: true, jwt: 'jwt' };
    expect(await lookup(who)).toBe('Alice');
    name = 'Ace';
    expect(await lookup(who)).toBe('Alice'); // cached
    expect(await lookup(who, true)).toBe('Ace');
    down = true;
    expect(await lookup(who, true)).toBe('Ace');
    expect(calls).toBe(3);
  });
});
