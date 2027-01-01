// Wire protocol: binary frames for the 60 Hz car states, JSON text frames for everything else.
import { SNAPSHOT_BYTES, readSnapshot, writeSnapshot, type CarSnapshot } from './snapshot';

/** Bump when the wire format or the race rules change; the server rejects other versions. */
export const PROTOCOL_VERSION = 9; // 2: acceleration and angular velocity; 3: race flow; 4: 60 Hz, relayed at once; 5: peer-to-peer; 6: restart vote, time limit; 7: lights wait for everyone on the grid; 8: random grid order; 9: slipstream
export const SEND_HZ = 60;
/** Most cars in one room; a track with fewer grid boxes caps it lower. */
export const MAX_CARS = 8; // hard room limit: each car sends to every other, so bandwidth and links grow with the room

export const Bin = { State: 1, Snap: 2 } as const;

/** Client -> server: this client's own car. */
export function encodeState(s: CarSnapshot): ArrayBuffer {
  const buf = new ArrayBuffer(1 + SNAPSHOT_BYTES);
  const v = new DataView(buf);
  v.setUint8(0, Bin.State);
  writeSnapshot(v, 1, s);
  return buf;
}

export interface SnapCar { slot: number; snap: CarSnapshot }

/** Server -> client: the latest state of other cars, stamped with server time. */
export function encodeSnap(tServer: number, cars: { slot: number; bytes: Uint8Array }[]): ArrayBuffer {
  const buf = new ArrayBuffer(6 + cars.length * (1 + SNAPSHOT_BYTES));
  const v = new DataView(buf);
  const bytes = new Uint8Array(buf);
  v.setUint8(0, Bin.Snap);
  v.setUint32(1, tServer >>> 0, true);
  v.setUint8(5, cars.length);
  let o = 6;
  for (const c of cars) {
    v.setUint8(o, c.slot);
    bytes.set(c.bytes, o + 1);
    o += 1 + SNAPSHOT_BYTES;
  }
  return buf;
}

export type BinaryMessage =
  | { type: 'state'; snap: CarSnapshot; bytes: Uint8Array }
  | { type: 'snap'; t: number; cars: SnapCar[] };

/** Decodes a binary frame; null when it is malformed. `bytes` is the raw snapshot, for relaying without re-encoding. */
export function decodeBinary(data: ArrayBuffer | Uint8Array): BinaryMessage | null {
  const u = data instanceof Uint8Array ? data : new Uint8Array(data);
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength);
  if (u.byteLength < 1) return null;
  const kind = v.getUint8(0);
  if (kind === Bin.State) {
    if (u.byteLength !== 1 + SNAPSHOT_BYTES) return null;
    return { type: 'state', snap: readSnapshot(v, 1), bytes: u.subarray(1) };
  }
  if (kind === Bin.Snap) {
    if (u.byteLength < 6) return null;
    const n = v.getUint8(5);
    if (u.byteLength !== 6 + n * (1 + SNAPSHOT_BYTES)) return null;
    const cars: SnapCar[] = [];
    for (let i = 0, o = 6; i < n; i++, o += 1 + SNAPSHOT_BYTES) cars.push({ slot: v.getUint8(o), snap: readSnapshot(v, o + 1) });
    return { type: 'snap', t: v.getUint32(1, true), cars };
  }
  return null;
}

/** `rating`: driver rating; `races`: rated races so far; `placement`: rated races while placing; `guest`: not signed in with Google. */
export interface RosterEntry { slot: number; userId: string; name: string; connected: boolean; rating?: number; races?: number; placement?: number; guest?: boolean }
/** Why a driver who raced was not rated: their rating could not be read, or a guest past placement must sign in. */
export type RatingSkip = 'unknown' | 'sign_in';
/** One driver's rating after a rated race (`placement`: races so far, while still placing). */
export interface RatingChange { userId: string; slot: number; before: number; after: number; placement?: number }
/** `contact`: cars collide (the room creator's choice); off, they pass through each other. `public`: listed for anyone to join. */
/** limits: the server counts track-limits strikes (older servers drop a client that sends one). cuts: it also charges corner cuts (older ones read a cut as another strike). */
export interface RoomInfo { code: string; track: string; maxCars: number; contact: boolean; public?: boolean; limits?: boolean; cuts?: boolean }
/** A public room with free seats, from GET /rooms (best match first). */
export interface PublicRoom { code: string; track: string; players: number; maxCars: number; phase: RacePhase; contact: boolean }
/** Public rooms race this many laps (no host to pick). */
export const PUBLIC_LAPS = 3;

/** Race lengths the host can pick on the room page. */
export const RACE_LAPS = [1, 3, 5, 10] as const;

export type RacePhase = 'lobby' | 'countdown' | 'racing' | 'results';

export interface Standing {
  slot: number;
  /** 1-based race position. */
  pos: number;
  /** Laps completed. */
  laps: number;
  finished: boolean;
  /** Race time at the finish with any time penalty added, ms (finished cars). */
  totalMs: number | null;
  /** Track-limits strikes this race, and the time penalty they earned, ms. */
  strikes?: number;
  /** Corner cuts among them, each with its own penalty. */
  cuts?: number;
  penaltyMs?: number;
  bestLapMs: number | null;
  /** Left the race before finishing. */
  dnf: boolean;
}

/** Everything the room page, start lights, standings tower and results screen need. Times are server ms. */
export interface RaceView {
  phase: RacePhase;
  /** Slot of the host (picks laps, starts the race), null when the room is empty or public. */
  host: number | null;
  laps: number;
  /** Slots marked ready (lobby). */
  ready: number[];
  /** Slots whose game has finished loading (the others show as loading). */
  loaded: number[];
  /** Slots racing (countdown onwards); others watch until the next race. */
  racers: number[];
  /** Grid box of each racer, in `racers` order (drawn at random each race). */
  boxes: number[];
  /** First red light, and lights out (the start). */
  lightsAt: number | null;
  goAt: number | null;
  /** The race is called at this time (unfinished cars are DNF). */
  endsAt: number | null;
  /** Racers whose game is not yet on the grid (countdown, before the lights). */
  waiting: number[];
  /** Slots voting to restart the race from the grid. */
  restart: number[];
  /** The server is restarting for an update: the running race finishes, but no new one can start here. */
  updating: boolean;
  standings: Standing[];
  /** Public room: no host, the server starts races on a timer. */
  auto?: boolean;
  /** Public room lobby: when the race starts by itself (server ms), null while waiting for a second driver. */
  startsAt?: number | null;
  /** Most drivers are ready: the race starts at this time (server ms) with just them; the others watch. */
  quorumAt?: number | null;
  /** Results: when the room goes back to the lobby by itself (server ms). */
  lobbyAt?: number | null;
  /** Public room with one driver: recent average wait for the next driver, s (absent or null: no estimate). */
  nextDriverS?: number | null;
  /** Public room lobby: votes counted (the next race's track and laps are set). */
  locked?: boolean;
  /** Public room lobby: moving to the voted track; the drivers loading it (progress is who of them is in `loaded`). */
  loadingTrack?: number[] | null;
  /** Public room lobby: each driver's vote for the next race's track and laps (counted when the timer runs out). */
  trackVotes?: { slot: number; track: string }[];
  lapVotes?: { slot: number; laps: number }[];
}

export type ClientMessage =
  /** fresh: re-read our display name instead of the server's cached one (a rejoin after a rename). */
  | { type: 'hello'; protocol: number; simVersion: number; jwt: string; room: string; track: string; contact?: boolean; fresh?: boolean; public?: boolean }
  /** rtt: the client's current round-trip estimate, ms (the server uses half of it as the uplink time). */
  | { type: 'ping'; t0: number; rtt?: number }
  /** Lobby: ready to race. Results: race again (a new race starts once every connected player says so). */
  | { type: 'ready'; ready: boolean }
  | { type: 'laps'; laps: number }
  | { type: 'start' }
  | { type: 'lobby' }
  /** Our game has finished loading (sent again after each reconnect). */
  | { type: 'loaded' }
  /** Our game is up with the car in its grid box: the lights start once every racer says so. */
  | { type: 'grid' }
  /** Vote to restart the race from the grid (it restarts once every connected racer votes). */
  | { type: 'restart'; vote: boolean }
  /** Public room lobby: vote for the next race's track and/or laps. */
  | { type: 'vote'; track?: string; laps?: number }
  /** Racing: all four wheels past the white line for a moment (a track-limits strike); cancel: it was a spin, take it back. */
  | { type: 'limits'; cancel?: boolean; cut?: boolean }
  /** WebRTC handshake for a direct link to another car (offer, answer or ICE candidate), relayed by the server. */
  | { type: 'rtc'; to: number; data: RtcSignal }
  /** Cars this client now receives directly; the server stops relaying those to it. */
  | { type: 'direct'; slots: number[] }
  | { type: 'leave' };

/** Room page and race controls. */
export type RaceAction = Extract<ClientMessage, { type: 'ready' | 'laps' | 'start' | 'lobby' | 'restart' | 'grid' | 'loaded' | 'vote' | 'limits' }>;

export type RtcSignal = { sdp: { type: 'offer' | 'answer'; sdp: string } } | { candidate: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null } };

/** STUN/TURN servers for direct links (TURN credentials are short-lived, issued per player). */
export interface IceServer { urls: string | string[]; username?: string; credential?: string }

export type ServerMessage =
  | { type: 'welcome'; you: number; room: RoomInfo; roster: RosterEntry[]; t: number }
  | { type: 'pong'; t0: number; t: number }
  | { type: 'roster'; roster: RosterEntry[] }
  | { type: 'flag'; slot: number; reason: string }
  | { type: 'race'; race: RaceView }
  | { type: 'ice'; iceServers: IceServer[] }
  | { type: 'rtc'; from: number; data: RtcSignal }
  /** The room changed (a public room voted for another track): players on the old track reload onto the new one. */
  | { type: 'room'; room: RoomInfo }
  /** A public race's rating changes. `race`: its start (server ms), to match it; `skipped`: drivers left unrated, and why. */
  | { type: 'ratings'; race?: number; changes: RatingChange[]; skipped?: { userId: string; why: RatingSkip }[] }
  | { type: 'error'; code: ErrorCode; message: string };

export type ErrorCode = 'bad_message' | 'auth_failed' | 'update_required' | 'room_full' | 'wrong_track' | 'replaced' | 'idle' | 'sign_in';

/** Parses a JSON text frame from a client; null when it is not a known message. */
export function parseClientMessage(text: string): ClientMessage | null {
  let m: unknown;
  try { m = JSON.parse(text); } catch { return null; }
  if (!m || typeof m !== 'object') return null;
  const o = m as Record<string, unknown>;
  switch (o.type) {
    case 'hello':
      return typeof o.jwt === 'string' && typeof o.room === 'string' && typeof o.track === 'string'
        && typeof o.protocol === 'number' && typeof o.simVersion === 'number'
        ? { type: 'hello', protocol: o.protocol, simVersion: o.simVersion, jwt: o.jwt, room: o.room, track: o.track, contact: o.contact !== false, fresh: o.fresh === true, public: o.public === true } : null;
    case 'ping':
      return typeof o.t0 === 'number' && Number.isFinite(o.t0)
        ? { type: 'ping', t0: o.t0, ...(typeof o.rtt === 'number' && o.rtt >= 0 && o.rtt < 5000 ? { rtt: o.rtt } : {}) } : null;
    case 'ready':
      return typeof o.ready === 'boolean' ? { type: 'ready', ready: o.ready } : null;
    case 'laps':
      return typeof o.laps === 'number' && (RACE_LAPS as readonly number[]).includes(o.laps) ? { type: 'laps', laps: o.laps } : null;
    case 'rtc': {
      const d = o.data as Record<string, unknown> | undefined;
      const ok = typeof o.to === 'number' && !!d && typeof d === 'object' && JSON.stringify(d).length < 8000 && ('sdp' in d || 'candidate' in d);
      return ok ? { type: 'rtc', to: o.to as number, data: d as RtcSignal } : null;
    }
    case 'direct':
      return Array.isArray(o.slots) && o.slots.length <= MAX_CARS && o.slots.every((x) => Number.isInteger(x)) ? { type: 'direct', slots: o.slots as number[] } : null;
    case 'restart':
      return typeof o.vote === 'boolean' ? { type: 'restart', vote: o.vote } : null;
    case 'vote': {
      const track = typeof o.track === 'string' && /^[a-z0-9-]{1,40}$/.test(o.track) ? o.track : undefined;
      const laps = typeof o.laps === 'number' && (RACE_LAPS as readonly number[]).includes(o.laps) ? o.laps : undefined;
      return track || laps ? { type: 'vote', ...(track ? { track } : {}), ...(laps ? { laps } : {}) } : null;
    }
    case 'limits':
      return o.cancel === true ? { type: 'limits', cancel: true } : o.cut === true ? { type: 'limits', cut: true } : { type: 'limits' };
    case 'grid':
    case 'loaded':
    case 'start':
    case 'lobby':
    case 'leave':
      return { type: o.type };
    default:
      return null;
  }
}

/** Room codes: 6 characters without look-alikes (no 0/O, 1/I/L). */
export const ROOM_CODE_RE = /^[A-HJKMNP-Z2-9]{6}$/;
