// Phone-as-controller wire format. Plain TS, no DOM, shared by the phone page and the game.

/** Discrete buttons the phone can press; the index is the wire id. Same strings as the game's Action type. */
export const PAD_ACTIONS = ['camera', 'rewind', 'reset', 'pause', 'shiftUp', 'shiftDown', 'aero'] as const;
export type PadAction = (typeof PAD_ACTIONS)[number];

/** One input sample from the phone. */
export interface PadInput {
  seq: number; // u16, wraps
  steer: number; // -1..1, positive = left (the sim's sign)
  throttle: number; // 0..1
  brake: number; // 0..1
  boost: boolean;
  /** Last button and a press counter, repeated in every packet so a lost one loses no press. */
  action: number;
  presses: number; // u8, wraps
}

const INPUT = 0;
const ECHO = 1;
const KEY = 2; // game -> phone: reconnect key for this pairing
const AUTH = 3; // phone -> game: proves it is the paired phone
const BYE = 4; // game -> phone: unpaired on the computer
export const INPUT_BYTES = 10;
export const KEY_BYTES = 16;

export function encodeInput(p: PadInput): ArrayBuffer {
  const b = new ArrayBuffer(INPUT_BYTES);
  const v = new DataView(b);
  v.setUint8(0, INPUT);
  v.setUint16(1, p.seq & 0xffff);
  v.setInt16(3, Math.round(Math.max(-1, Math.min(1, p.steer)) * 32767));
  v.setUint8(5, Math.round(Math.max(0, Math.min(1, p.throttle)) * 255));
  v.setUint8(6, Math.round(Math.max(0, Math.min(1, p.brake)) * 255));
  v.setUint8(7, p.boost ? 1 : 0);
  v.setUint8(8, p.action & 0xff);
  v.setUint8(9, p.presses & 0xff);
  return b;
}

/** The game echoes a sequence number back so the phone can show the round trip. */
export function encodeEcho(seq: number): ArrayBuffer {
  const b = new ArrayBuffer(3);
  const v = new DataView(b);
  v.setUint8(0, ECHO);
  v.setUint16(1, seq & 0xffff);
  return b;
}

const withKey = (type: number, key: Uint8Array) => {
  const b = new Uint8Array(1 + KEY_BYTES);
  b[0] = type;
  b.set(key.subarray(0, KEY_BYTES), 1);
  return b.buffer;
};
/** Sent over the encrypted data channel only, never through the signalling room. */
export const encodeKey = (key: Uint8Array) => withKey(KEY, key);
export const encodeAuth = (key: Uint8Array) => withKey(AUTH, key);
export const encodeBye = () => new Uint8Array([BYE]).buffer;

export const newKey = () => crypto.getRandomValues(new Uint8Array(KEY_BYTES));
export const keyToHex = (k: Uint8Array) => Array.from(k, (x) => x.toString(16).padStart(2, '0')).join('');
export const hexToKey = (h: string) => (/^[0-9a-f]{32}$/.test(h) ? Uint8Array.from(h.match(/../g)!, (x) => parseInt(x, 16)) : null);
/** Constant-time compare, so timing doesn't leak the key. */
export function sameKey(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

export type PadMessage =
  | { kind: 'input'; input: PadInput }
  | { kind: 'echo'; seq: number }
  | { kind: 'key' | 'auth'; key: Uint8Array }
  | { kind: 'bye' };

export function decode(b: ArrayBuffer): PadMessage | null {
  const v = new DataView(b);
  if (b.byteLength >= INPUT_BYTES && v.getUint8(0) === INPUT) {
    return {
      kind: 'input',
      input: {
        seq: v.getUint16(1), steer: v.getInt16(3) / 32767, throttle: v.getUint8(5) / 255, brake: v.getUint8(6) / 255,
        boost: (v.getUint8(7) & 1) === 1, action: v.getUint8(8), presses: v.getUint8(9),
      },
    };
  }
  if (b.byteLength >= 3 && v.getUint8(0) === ECHO) return { kind: 'echo', seq: v.getUint16(1) };
  const t = b.byteLength ? v.getUint8(0) : -1;
  if ((t === KEY || t === AUTH) && b.byteLength >= 1 + KEY_BYTES) return { kind: t === KEY ? 'key' : 'auth', key: new Uint8Array(b.slice(1, 1 + KEY_BYTES)) };
  if (t === BYE) return { kind: 'bye' };
  return null;
}

/** True when sequence a is newer than b, allowing for u16 wrap. */
export const seqNewer = (a: number, b: number) => ((a - b) & 0xffff) !== 0 && ((a - b) & 0xffff) < 0x8000;

/** Room codes: no 0/O, 1/I/L, so they can be read off a screen and typed. */
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LEN = 6;
export const CODE_RE = new RegExp(`^[${CODE_CHARS}]{${CODE_LEN}}$`);

export function newRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LEN));
  return Array.from(bytes, (x) => CODE_CHARS[x % CODE_CHARS.length]).join('');
}

/** Realtime channel used to pair a phone with a game. */
export const roomChannel = (code: string) => `fzpad:${code}`;
