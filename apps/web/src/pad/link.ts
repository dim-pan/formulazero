// Pairing transport: Supabase Realtime carries the WebRTC handshake, then input goes over a direct data channel.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { roomChannel } from './protocol';

export const ICE_SERVERS: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
export const CHANNEL_OPTS: RTCDataChannelInit = { ordered: false, maxRetransmits: 0 };

/** Handshake messages; `from`/`to` are per-page ids. `fresh` marks a hello from a Connect tap, not a retry. */
export type Signal =
  | { type: 'hello'; from: string; fresh?: boolean }
  | { type: 'busy'; to: string }
  | { type: 'bye'; to: string }
  | { type: 'offer'; to: string; sdp: RTCSessionDescriptionInit }
  | { type: 'answer'; from: string; sdp: RTCSessionDescriptionInit }
  | { type: 'ice'; from?: string; to?: string; c: RTCIceCandidateInit };

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
let client: SupabaseClient | null = null;

/** False when the online backend is not configured (forks, tests). Creates nothing. */
export const signallingAvailable = () => !!url && !!key;

function realtime(): SupabaseClient | null {
  if (!url || !key) return null;
  // Broadcast only: no session, and never read sign-in tokens from the URL (that is the main client's job).
  client ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'fz-pad' } });
  return client;
}

export interface Room {
  send(s: Signal): void;
  leave(): Promise<void>;
}

/** Joins a pairing room; resolves once subscribed, rejects if the channel errors, times out or closes first. */
export function joinRoom(code: string, onSignal: (s: Signal) => void): Promise<Room> {
  const db = realtime();
  if (!db) return Promise.reject(new Error('online service not configured'));
  const ch = db.channel(roomChannel(code), { config: { broadcast: { self: false } } });
  return new Promise((resolve, reject) => {
    let done = false;
    try {
      ch.on('broadcast', { event: 'signal' }, ({ payload }) => onSignal(payload as Signal));
      ch.subscribe((status) => {
        if (done) return;
        if (status === 'SUBSCRIBED') {
          done = true;
          resolve({
            send: (s) => { void ch.send({ type: 'broadcast', event: 'signal', payload: s }); },
            leave: () => db.removeChannel(ch).then(() => {}, () => {}),
          });
        } else {
          done = true;
          void db.removeChannel(ch);
          reject(new Error(`realtime ${status.toLowerCase()}`));
        }
      });
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e))); // e.g. a channel still being removed
    }
  });
}

/** Buffers remote ICE candidates that arrive before the remote description is set. */
export class IceQueue {
  private queue: RTCIceCandidateInit[] = [];
  constructor(private pc: RTCPeerConnection) {}
  add(c: RTCIceCandidateInit) {
    if (this.pc.remoteDescription) void this.pc.addIceCandidate(c).catch(() => {});
    else this.queue.push(c);
  }
  flush() {
    for (const c of this.queue) void this.pc.addIceCandidate(c).catch(() => {});
    this.queue = [];
  }
}

export const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
