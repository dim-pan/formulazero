// HTTP (health) and WebSocket entry point: authenticates each connection, then routes it to its room.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { WebSocketServer, type RawData } from 'ws';
import { MAX_CARS, PROTOCOL_VERSION, ROOM_CODE_RE, SEND_HZ, decodeBinary, parseClientMessage, type PublicRoom, type ServerMessage } from '@fz/net/messages';
import { SIM_VERSION, TRACKS, TRACK_ALIASES } from '@fz/sim/rules';
import type { Verify } from './auth';
import type { NameLookup } from './profiles';
import type { Rating, RatingChange } from './rating';
import { Arrivals } from './arrivals';
import { Room, type Peer } from './room';
import { maxRaceMs, type RaceResult } from './race';

export interface ServerOptions {
  port: number;
  verify: Verify;
  names: NameLookup;
  /** STUN/TURN servers handed to each player for direct links. */
  ice?: import('./ice').IceSource;
  /** A race finished (saved to the database in production; a drain waits for the save). */
  onResult?: (r: RaceResult, room: Room, ratings: RatingChange[]) => void | Promise<void>;
  /** Stored driver ratings (absent: none yet): shown when a player joins, and the baseline when a race is rated. */
  ratings?: (userIds: string[]) => Promise<Map<string, Rating>>;
  /** Allowed browser origins; empty allows any (tokens are still required). */
  origins?: (string | RegExp)[];
  /** Most players in one room (default and ceiling MAX_CARS), never above the track's grid. */
  maxPlayers?: number;
  /** Abuse caps (default LIMITS). */
  limits?: Partial<typeof LIMITS>;
  now?: () => number;
}

export interface GameServer {
  http: Server;
  rooms: Map<string, Room>;
  port: number;
  /** Longest a drain can take, ms: the longest race any track allows (see maxRaceMs). */
  drainMs: number;
  /**
   * Shutting down for a deploy: running races finish here, no new race starts, and the server keeps serving room
   * pages and joins meanwhile (the host may still route new players here). Once no race is running (or after
   * `drainMs`) every room closes and its players reconnect to the new server. Resolves when that is done.
   */
  drain(): Promise<void>;
  close(): Promise<void>;
}

/** WebSocket close code for a server restart: clients reconnect. */
export const RESTART_CODE = 1012;

const HELLO_TIMEOUT_MS = 5000;
/** Abuse caps, far above real use: a full race on one home or school network still fits. */
export const LIMITS = { sockets: 500, socketsPerIp: 40, rooms: 150, messagesPerS: 400 };
const DRAIN_MS = Math.max(...Object.values(TRACKS).map((t) => maxRaceMs(t.minLapMs)));
/** Rooms with nobody left are closed after this long. */
const EMPTY_ROOM_MS = 60_000;

export async function startServer(opts: ServerOptions): Promise<GameServer> {
  const now = opts.now ?? (() => Math.round(performance.now()));
  const maxPlayers = Math.min(MAX_CARS, opts.maxPlayers ?? MAX_CARS);
  // With no public room open, the list offers one empty room: everyone who picks it lands in the same room (no lonely duplicates).
  let openCode = newRoomCode();
  const openRoom = (): PublicRoom => {
    while (rooms.has(openCode)) openCode = newRoomCode(); // taken: the next one
    const track = Object.keys(TRACKS)[0];
    return { code: openCode, track, players: 0, maxCars: Math.min(maxPlayers, TRACKS[track].gridSlots), phase: 'lobby', contact: true };
  };
  const rooms = new Map<string, Room>();
  const emptySince = new Map<string, number>();
  const arrivals = new Arrivals(now);
  const limits = { ...LIMITS, ...opts.limits };
  const perIp = new Map<string, number>();
  let draining = false;
  /** Race results still being saved: a drain waits for them before the process exits. */
  const saving = new Set<Promise<void>>();
  const onResult = (r: RaceResult, room: Room, ratings: Promise<RatingChange[]>) => {
    const p = ratings.catch(() => []).then((ch) => opts.onResult?.(r, room, ch)).catch((e: unknown) => console.error('race result failed', e)).finally(() => saving.delete(p));
    saving.add(p);
  };

  const http = createServer((req, res) => {
    if (req.url === '/health') {
      const players = [...rooms.values()].reduce((n, r) => n + r.connected, 0);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, rooms: rooms.size, players, protocol: PROTOCOL_VERSION, draining, drainS: Math.ceil(DRAIN_MS / 1000) }));
      return;
    }
    // Public rooms with a free seat, best match first (see publicRooms).
    if (req.url === '/rooms' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
      const list = draining ? [] : publicRooms(rooms.values());
      res.end(JSON.stringify(draining || list.length ? list : [openRoom()]));
      return;
    }
    // Joining by code: the game looks up the room's track first, so it loads the right one.
    const room = /^\/rooms\/([^/]+)$/.exec(req.url ?? '')?.[1];
    if (room && ROOM_CODE_RE.test(room) && req.method === 'GET') {
      const r = rooms.get(room);
      res.writeHead(r ? 200 : 404, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
      res.end(JSON.stringify(r ? { ...r.info, players: r.connected } : { error: 'not_found' }));
      return;
    }
    res.writeHead(404).end();
  });

  const originOk = (req: IncomingMessage) => {
    const list = opts.origins ?? [];
    const origin = req.headers.origin;
    if (!list.length || !origin) return true; // bots and tests send no origin
    return list.some((o) => (typeof o === 'string' ? o === origin : o.test(origin)));
  };

  // Railway's proxy sets x-real-ip to the caller's address.
  const ipOf = (req: IncomingMessage) => String(req.headers['x-real-ip'] ?? req.socket.remoteAddress ?? '');
  const wss = new WebSocketServer({
    server: http, maxPayload: 4096,
    verifyClient: ({ req }: { req: IncomingMessage }, done: (ok: boolean, code?: number) => void) => {
      if (!originOk(req)) return done(false, 401);
      done(wss.clients.size < limits.sockets && (perIp.get(ipOf(req)) ?? 0) < limits.socketsPerIp, 429);
    },
  });

  wss.on('connection', (ws, req) => {
    const ip = ipOf(req);
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    let second = 0, count = 0;
    const send = (m: ServerMessage) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
    const peer: Peer = {
      send,
      sendBinary: (buf) => { if (ws.readyState === ws.OPEN && ws.bufferedAmount < 256 * 1024) ws.send(buf); },
      close: (code, reason) => ws.close(code, reason),
    };
    const fail = (code: Extract<ServerMessage, { type: 'error' }>['code'], message: string) => {
      send({ type: 'error', code, message });
      ws.close(4001, code);
    };
    let joined: { room: Room; userId: string } | null = null;
    let helloPending = false;
    const helloTimer = setTimeout(() => { if (!joined) ws.close(4002, 'no hello'); }, HELLO_TIMEOUT_MS);

    ws.on('message', async (data: RawData, isBinary: boolean) => {
      const s = Math.floor(now() / 1000);
      if (s !== second) { second = s; count = 0; }
      if (++count > limits.messagesPerS) return ws.terminate();
      if (isBinary) {
        if (!joined) return;
        const m = decodeBinary(toBytes(data));
        if (m?.type === 'state') joined.room.onState(joined.userId, m.snap, m.bytes);
        return;
      }
      const m = parseClientMessage(data.toString());
      if (!m) return fail('bad_message', 'Unknown message');
      if (m.type === 'ping') {
        if (joined && m.rtt !== undefined) joined.room.setRtt(joined.userId, m.rtt);
        return send({ type: 'pong', t0: m.t0, t: now() });
      }
      if (m.type === 'rtc') { if (joined) joined.room.signal(joined.userId, m.to, m.data); return; }
      if (m.type === 'direct') { if (joined) joined.room.setDirect(joined.userId, m.slots); return; }
      if (m.type === 'ready' || m.type === 'laps' || m.type === 'start' || m.type === 'lobby' || m.type === 'restart' || m.type === 'grid' || m.type === 'loaded' || m.type === 'vote' || m.type === 'limits') {
        if (joined) joined.room.raceAction(joined.userId, m);
        return;
      }
      if (m.type === 'leave') {
        if (joined) joined.room.leave(joined.userId);
        joined = null;
        ws.close(1000, 'left');
        return;
      }
      // hello
      if (joined || helloPending) return;
      helloPending = true;
      if (m.protocol !== PROTOCOL_VERSION || m.simVersion !== SIM_VERSION) return fail('update_required', 'Reload the page to update the game');
      const track = TRACK_ALIASES[m.track] ?? m.track;
      if (!TRACKS[track]) return fail('wrong_track', 'Unknown track');
      if (!ROOM_CODE_RE.test(m.room)) return fail('bad_message', 'Bad room code');
      const who = await opts.verify(m.jwt);
      if (!who) return fail('auth_failed', 'Sign-in expired, reload the page');
      const [name, rating] = await Promise.all([opts.names(who, m.fresh), opts.ratings?.([who.userId]).then((m) => m.get(who.userId) ?? null).catch(() => undefined)]);
      // Closed while we waited: joining now would leave a player whose disconnect already happened.
      if (ws.readyState !== ws.OPEN) return;
      let room = rooms.get(m.room);
      if (!room) {
        if (rooms.size >= limits.rooms) return fail('room_full', 'Too many races are open, try again in a minute');
        const rules = TRACKS[track];
        room = new Room(m.room, track, now, {
          maxCars: Math.min(maxPlayers, rules.gridSlots), seatCap: maxPlayers, contact: m.contact !== false, public: m.public === true && !rules.preview /* nobody else could see it */, lengthM: rules.lengthM, minLapMs: rules.minLapMs,
          onResult, freshRatings: opts.ratings, nextDriverS: () => arrivals.waitS(),
        });
        if (draining) room.race.drain();
        rooms.set(m.room, room);
      }
      if (room.track !== track) return fail('wrong_track', 'That race is on another track');
      const newcomer = room.public && room.slotOf(who.userId) === undefined;
      if (room.join(who.userId, name, peer, { rating, guest: who.anonymous }) === null) return fail('room_full', 'This race is full');
      if (newcomer) arrivals.add(who.userId);
      clearTimeout(helloTimer);
      joined = { room, userId: who.userId };
      if (opts.ice) void opts.ice().then((iceServers) => send({ type: 'ice', iceServers }));
    });

    ws.on('close', () => {
      clearTimeout(helloTimer);
      const left = (perIp.get(ip) ?? 1) - 1;
      if (left) perIp.set(ip, left); else perIp.delete(ip);
      if (joined) joined.room.disconnect(joined.userId, peer);
    });
    ws.on('error', () => ws.terminate());
  });

  const tick = setInterval(() => {
    const t = now();
    for (const [code, room] of rooms) {
      room.tick();
      if (room.size) emptySince.delete(code);
      else if (!emptySince.has(code)) emptySince.set(code, t);
      else if (t - emptySince.get(code)! > EMPTY_ROOM_MS) { rooms.delete(code); emptySince.delete(code); }
    }
  }, 1000 / SEND_HZ);

  await new Promise<void>((resolve) => http.listen(opts.port, resolve));
  const address = http.address();
  return {
    http,
    rooms,
    port: typeof address === 'object' && address ? address.port : opts.port,
    drainMs: DRAIN_MS,
    drain: () => new Promise<void>((resolve) => {
      draining = true;
      const end = now() + DRAIN_MS;
      for (const room of rooms.values()) room.race.drain();
      const check = () => {
        if (now() < end && [...rooms.values()].some((r) => !r.idle)) return;
        clearInterval(timer);
        for (const room of rooms.values()) room.closeAll(RESTART_CODE, 'restarting');
        rooms.clear();
        emptySince.clear();
        void Promise.allSettled([...saving]).then(() => resolve());
      };
      const timer = setInterval(check, 1000);
      check();
    }),
    close: async () => {
      clearInterval(tick);
      for (const ws of wss.clients) ws.terminate();
      await new Promise<void>((resolve) => wss.close(() => http.close(() => resolve())));
    },
  };
}

function toBytes(data: RawData): Uint8Array {
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data));
  return data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}


/** Public rooms someone can join now, best first: soonest next race (lobby, then results, then a race under way), then the fullest. */
const PHASE_RANK: Record<PublicRoom['phase'], number> = { lobby: 0, results: 1, racing: 2, countdown: 3 };
export function publicRooms(rooms: Iterable<Room>): PublicRoom[] {
  const rank = (r: PublicRoom) => PHASE_RANK[r.phase];
  return [...rooms].filter((r) => r.public && r.connected > 0 && r.free > 0).map((r) => r.listing)
    .sort((a, b) => rank(a) - rank(b) || b.players - a.players);
}

/** A room code like the game makes (no look-alike characters, matching ROOM_CODE_RE). */
function newRoomCode(): string {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}
