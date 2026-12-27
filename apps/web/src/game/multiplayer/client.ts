// Connection to the game server for one room: join, clock sync, own-car uplink, other cars' snapshot buffers.
// Cars come over the server (always) and, where a peer link is up, directly (faster); each car uses its best source.
import type { RemoteFeed } from '@fz/net/feed';
import { CarInbox } from '@fz/net/inbox';
import {
  PROTOCOL_VERSION, encodeState, type ErrorCode, type PublicRoom, type RaceView, type RatingChange, type RatingSkip, type RoomInfo, type RosterEntry,
  type ServerMessage, type RaceAction,
} from '@fz/net/messages';
import { Peers } from './peers';
import { LagLine, parseNetSim, type NetSim } from '@fz/net/netsim';
import type { CarSnapshot } from '@fz/net/snapshot';
import { SIM_VERSION } from '@fz/sim/rules';

/** Your game server (apps/server); without one, multiplayer is off (features.ts). */
export const GAME_SERVER_URL = (import.meta.env.VITE_GAME_SERVER_URL as string | undefined) ?? '';

export type MpStatus = 'connecting' | 'live' | 'reconnecting' | 'failed';

/** Errors that a reconnect cannot fix. */
const FATAL: ErrorCode[] = ['update_required', 'room_full', 'wrong_track', 'replaced', 'bad_message', 'idle', 'sign_in'];

export class MpClient {
  status: MpStatus = 'connecting';
  error: string | null = null;
  /** Why the room turned us away for good (set with `error` when `status` is 'failed'). */
  errorCode: ErrorCode | null = null;
  you: number | null = null;
  roster: RosterEntry[] = [];
  /** The room's settings, from the server once joined. */
  info: RoomInfo | null = null;
  /** The room's race: phase, host, laps, ready players, lights, standings. */
  race: RaceView | null = null;
  /** Last rated race's changes by user id (a slot can change hands), cleared when the next race starts. */
  ratings = new Map<string, RatingChange>();
  /** Drivers in that race left unrated, and why. */
  ratingSkips = new Map<string, RatingSkip>();
  /** Clock sync and the other cars' feeds (DOM-free, so the net bench runs the same code). */
  readonly inbox = new CarInbox();
  get clock() { return this.inbox.clock; }
  /** Each other car, by slot: its updates over the server and over a direct link, and how late they arrive. */
  get cars(): Map<number, RemoteFeed> { return this.inbox.cars; }
  /** Direct links to the other cars (null until the server sends STUN/TURN servers, or without WebRTC). */
  private peers: Peers | null = null;
  /** The direct slots last told to the server (it forgets them on each join). */
  private directSent = '';
  private ws: WebSocket | null = null;
  private retries = 0;
  private pingTimer = 0;
  private closed = false;
  /** Reloading onto the track the room voted for (analytics: not a real leave). */
  moving = false;
  /** Rejoining after a rename: ask the server to re-read our name, and ready up again if we were. */
  private rename: { readyAgain: boolean } | null = null;
  /** ?netsim=LATENCY,LOSS[,JITTER]: a simulated bad connection, for testing (both directions). */
  readonly netsim: NetSim | null = parseNetSim(new URLSearchParams(location.search).get('netsim'));
  private up = this.netsim ? new LagLine(this.netsim) : null;
  private down = this.netsim ? new LagLine(this.netsim) : null;

  constructor(
    readonly room: string,
    private readonly track: string,
    private readonly token: () => Promise<string | null>,
    private readonly onChange: () => void,
    /** Used only if this client creates the room (once joined, the room's own setting, so a restarted server keeps it). */
    private readonly contact = true,
    /** Creates a public room (same rule as contact: once joined, the room's own setting). */
    readonly pub = false,
    private readonly url = GAME_SERVER_URL,
  ) {
    void this.open();
  }

  /** Cars arriving over a direct link right now. */
  get directSlots(): number[] { return this.peers?.direct() ?? []; }
  routes(): Promise<Record<number, string>> { return this.peers?.routes() ?? Promise.resolve({}); }

  /** Server time now, ms. */
  serverNow(): number { return this.inbox.serverNow(); }

  get live(): boolean { return this.status === 'live' && this.clock.synced; }

  send(s: CarSnapshot): void {
    if (this.ws?.readyState !== WebSocket.OPEN || this.status !== 'live' || this.you === null) return;
    const buf = encodeState(s);
    this.out(buf, false); // the server always gets a copy: laps, checks, results, and cars without a direct link
    this.peers?.send(buf);
  }

  /** Our game has loaded: the room shows us as loaded (told again after each reconnect). */
  private gameLoaded = false;
  markLoaded(): void {
    if (this.gameLoaded) return;
    this.gameLoaded = true;
    this.act({ type: 'loaded' });
  }

  /** Room page and race controls (the server checks who may do what). */
  act(m: RaceAction): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.out(JSON.stringify(m), true);
  }

  /** Rejoins at once so the room shows our new name (the server keeps our slot through a reconnect). */
  refreshName(): void {
    if (this.closed || this.status === 'failed') return;
    const r = this.race;
    this.rename = { readyAgain: !!r && this.you !== null && r.ready.includes(this.you) };
    this.ws?.close();
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.pingTimer);
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: 'leave' }));
    this.ws?.close();
    this.peers?.dispose();
  }

  private async open(): Promise<void> {
    // A failed or hung token refresh (phones waking up) retries like a dropped socket, rather than leaving the room stuck.
    const jwt = await Promise.race([this.token(), new Promise<undefined>((r) => setTimeout(r, 8000))]).catch(() => undefined);
    if (this.closed) return;
    if (jwt === undefined) { window.setTimeout(() => void this.open(), Math.min(10_000, 1000 * 2 ** this.retries++)); return; }
    if (!jwt) return this.fail('Not signed in');
    const ws = new WebSocket(this.url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      this.out(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION, simVersion: SIM_VERSION, jwt, room: this.room, track: this.track, contact: this.info?.contact ?? this.contact, public: this.info?.public ?? this.pub, ...(this.rename ? { fresh: true } : {}) }), true);
      clearTimeout(this.pingTimer);
      this.pingLoop();
    };
    ws.onmessage = (e) => {
      const text = typeof e.data === 'string';
      const deliver = () => (text ? this.onText(e.data as string) : this.onBinary(e.data as ArrayBuffer));
      if (this.down) this.down.send(deliver, text); else deliver();
    };
    ws.onclose = () => {
      clearTimeout(this.pingTimer);
      if (this.closed || this.status === 'failed') return;
      this.status = 'reconnecting'; // `you` stays: the server keeps our slot (and host) through a reconnect
      this.onChange();
      const wait = this.rename ? 0 : Math.min(10_000, 1000 * 2 ** this.retries++);
      window.setTimeout(() => void this.open(), wait);
    };
  }

  /** Pings now, then again after the inbox's delay (fast while the clock warms up). */
  private pingLoop(): void {
    this.ping();
    this.pingTimer = window.setTimeout(() => this.pingLoop(), this.inbox.pingDelayMs);
  }

  private ping(): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.out(JSON.stringify(this.inbox.ping()), true);
    }
    this.syncPeers();
    void this.measureLinks();
  }

  /** Keeps a direct link to every other connected car and tells the server which ones arrive directly. */
  private syncPeers(): void {
    if (!this.peers || this.you === null) return;
    this.peers.sync(this.you, this.roster.filter((r) => r.connected && r.slot !== this.you).map((r) => r.slot));
    const slots = this.peers.direct().sort((a, b) => a - b);
    const key = slots.join(',');
    if (key !== this.directSent && this.ws?.readyState === WebSocket.OPEN) {
      this.directSent = key;
      this.out(JSON.stringify({ type: 'direct', slots }), true);
    }
  }

  /** Sends now, or through the lag simulator. Car states are unreliable there (may be dropped), the rest are not. */
  private out(data: string | ArrayBuffer, reliable: boolean): void {
    const ws = this.ws;
    const send = () => { if (ws?.readyState === WebSocket.OPEN) ws.send(data); };
    if (this.up) this.up.send(send, reliable); else send();
  }

  private onText(text: string): void {
    const m = JSON.parse(text) as ServerMessage;
    switch (m.type) {
      case 'pong':
        this.inbox.pong(m.t0, m.t);
        return;
      case 'welcome':
        if (this.gameLoaded) this.out(JSON.stringify({ type: 'loaded' }), true);
        if (this.rename?.readyAgain) this.out(JSON.stringify({ type: 'ready', ready: true }), true);
        this.rename = null;
        this.you = m.you;
        this.info = m.room;
        this.roster = m.roster;
        this.status = 'live';
        this.directSent = ''; // a new connection relays everything until told again
        this.retries = 0;
        this.error = null;
        break;
      case 'roster':
        this.roster = m.roster;
        for (const slot of this.cars.keys()) if (!m.roster.some((r) => r.slot === slot)) this.cars.delete(slot);
        this.syncPeers();
        break;
      case 'ice':
        if (!this.peers && typeof RTCPeerConnection !== 'undefined') {
          this.peers = new Peers(m.iceServers, (to, data) => this.out(JSON.stringify({ type: 'rtc', to, data }), true),
            (slot, data) => this.onDirect(slot, data));
          this.syncPeers();
        }
        return;
      case 'rtc':
        void this.peers?.handle(m.from, m.data);
        return;
      case 'room':
        this.info = m.room;
        if (m.room.track !== this.track) return this.moveTrack(m.room.track);
        break;
      case 'error':
        // The room is on another track (a public room voted to move while we were away): follow it, once.
        if (m.code === 'wrong_track' && this.mayMove()) return void roomInfo(this.room).then((r) => (r ? this.moveTrack(r.track) : this.fail(m.message)));
        if (FATAL.includes(m.code)) { this.errorCode = m.code; return this.fail(m.message); }
        this.error = m.message;
        break;
      case 'race':
        if (m.race.phase === 'countdown' && this.race?.phase !== 'countdown') { this.ratings = new Map(); this.ratingSkips = new Map(); }
        this.race = m.race;
        break;
      case 'ratings':
        if (m.race !== undefined && m.race !== this.race?.goAt) break; // a late one for the race before
        this.ratings = new Map(m.changes.map((c) => [c.userId, c]));
        this.ratingSkips = new Map((m.skipped ?? []).map((x) => [x.userId, x.why]));
        break;
      case 'flag':
        return;
    }
    this.onChange();
  }

  private onBinary(data: ArrayBuffer): void { this.inbox.server(data, this.you); }

  /** A car's update over its direct link. */
  private onDirect(slot: number, data: ArrayBuffer): void { this.inbox.direct(slot, data, this.you); }

  /** Each direct link's round trip, for mapping its updates onto true event time. */
  private async measureLinks(): Promise<void> {
    if (!this.peers) return;
    const rtts = await this.peers.rtts();
    for (const [slot, rtt] of Object.entries(rtts)) this.feed(Number(slot)).observeLinkRtt(rtt);
  }

  feed(slot: number): RemoteFeed { return this.inbox.feed(slot); }

  /** Worst round trip to another connected car over the path it actually uses (direct link, else the server), ms. */
  pathRtt(): number {
    const direct = new Set(this.directSlots);
    let worst = 0;
    for (const p of this.roster) {
      if (!p.connected || p.slot === this.you) continue;
      const link = direct.has(p.slot) ? this.feed(p.slot).linkRtt : Infinity;
      worst = Math.max(worst, Number.isFinite(link) ? link : this.clock.rtt);
    }
    return worst;
  }

  /** The room moved to another track: reload onto it (the server holds our seat meanwhile). */
  private moveTrack(track: string): void {
    this.closed = true;
    this.moving = true;
    try { sessionStorage.setItem(MOVED_KEY, `${this.room}:${Date.now()}`); } catch { /* the guard just does not apply */ }
    const pub = this.info?.public ?? this.pub;
    location.replace(`/?room=${this.room}&map=${encodeURIComponent(track)}${pub ? '&public=1' : ''}`);
  }

  /** Not just reloaded for this room: a second wrong-track reply right after a move is a real error, not a loop. */
  private mayMove(): boolean {
    try {
      const [room, at] = (sessionStorage.getItem(MOVED_KEY) ?? '').split(':');
      return room !== this.room || Date.now() - Number(at) > 15_000;
    } catch { return false; }
  }

  private fail(message: string): void {
    this.status = 'failed';
    this.error = message;
    this.closed = true;
    clearTimeout(this.pingTimer);
    this.ws?.close();
    this.peers?.dispose();
    this.peers = null;
    this.onChange();
  }
}

const MOVED_KEY = 'fz.mp.moved';
/** This page is a reload onto the track `room` just voted for (analytics: not a new join). */
export function justMoved(room: string | null): boolean {
  try {
    const [r, at] = (sessionStorage.getItem(MOVED_KEY) ?? '').split(':');
    return !!room && r === room && Date.now() - Number(at) < 60_000;
  } catch { return false; }
}

/** Room codes avoid look-alike characters (no 0/O, 1/I/L), matching the server's ROOM_CODE_RE. */
export function newRoomCode(): string {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

/** GET from the game server over HTTP: the JSON, or null on any failure (unreachable, 404, timeout). */
async function serverGet<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${GAME_SERVER_URL.replace(/^ws/, 'http')}${path}`, { signal: AbortSignal.timeout(4000), cache: 'no-store' });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/** A live room's settings and head count, or null when no race has that code (or the server is unreachable). */
export const roomInfo = (code: string) => serverGet<RoomInfo & { players: number }>(`/rooms/${code}`);

/** Public rooms with a free seat, best match first; empty when there are none or the server is unreachable. */
export const publicRooms = async (): Promise<PublicRoom[]> => (await serverGet<PublicRoom[]>('/rooms')) ?? [];
