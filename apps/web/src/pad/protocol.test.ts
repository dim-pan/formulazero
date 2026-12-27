import { describe, expect, it } from 'vitest';
import { CODE_RE, INPUT_BYTES, PAD_ACTIONS, decode, encodeAuth, encodeBye, encodeEcho, encodeInput, encodeKey, hexToKey, keyToHex, newKey, newRoomCode, sameKey, seqNewer } from './protocol';

describe('pad packets', () => {
  it('round-trips an input sample within quantisation', () => {
    const p = { seq: 65535, steer: -0.4321, throttle: 0.73, brake: 0.05, boost: true, action: PAD_ACTIONS.indexOf('rewind'), presses: 255 };
    const b = encodeInput(p);
    expect(b.byteLength).toBe(INPUT_BYTES);
    const m = decode(b);
    expect(m?.kind).toBe('input');
    if (m?.kind !== 'input') return;
    expect(m.input.seq).toBe(65535);
    expect(m.input.steer).toBeCloseTo(-0.4321, 4);
    expect(m.input.throttle).toBeCloseTo(0.73, 2);
    expect(m.input.brake).toBeCloseTo(0.05, 2);
    expect(m.input.boost).toBe(true);
    expect(PAD_ACTIONS[m.input.action]).toBe('rewind');
    expect(m.input.presses).toBe(255);
  });
  it('clamps out-of-range values', () => {
    const m = decode(encodeInput({ seq: 1, steer: 3, throttle: -1, brake: 2, boost: false, action: 0, presses: 0 }));
    expect(m?.kind === 'input' && [m.input.steer, m.input.throttle, m.input.brake]).toEqual([1, 0, 1]);
  });
  it('decodes echoes and rejects junk', () => {
    expect(decode(encodeEcho(70000))).toEqual({ kind: 'echo', seq: 70000 & 0xffff });
    expect(decode(new ArrayBuffer(1))).toBeNull();
  });
  it('orders sequence numbers across the u16 wrap', () => {
    expect(seqNewer(5, 3)).toBe(true);
    expect(seqNewer(3, 5)).toBe(false);
    expect(seqNewer(2, 65530)).toBe(true);
    expect(seqNewer(65530, 2)).toBe(false);
    expect(seqNewer(7, 7)).toBe(false);
  });
});

describe('room codes', () => {
  it('are 6 readable characters', () => {
    for (let i = 0; i < 50; i++) expect(newRoomCode()).toMatch(CODE_RE);
    expect(CODE_RE.test('ABC10I')).toBe(false); // no 0, 1, I, O, L
  });
});

describe('pairing key', () => {
  it('round-trips key, auth and bye messages', () => {
    const k = newKey();
    const a = decode(encodeKey(k)), b = decode(encodeAuth(k));
    expect(a?.kind).toBe('key');
    expect(b?.kind).toBe('auth');
    if (a?.kind === 'key' && b?.kind === 'auth') { expect(sameKey(a.key, k)).toBe(true); expect(sameKey(b.key, k)).toBe(true); }
    expect(decode(encodeBye())).toEqual({ kind: 'bye' });
  });
  it('stores as hex and compares exactly', () => {
    const k = newKey();
    expect(sameKey(hexToKey(keyToHex(k))!, k)).toBe(true);
    const other = k.slice(); other[15] ^= 1;
    expect(sameKey(other, k)).toBe(false);
    expect(hexToKey('nope')).toBeNull();
  });
});
