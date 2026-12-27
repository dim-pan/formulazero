import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { MAX_CARS, PROTOCOL_VERSION, RACE_LAPS, decodeBinary, encodeState, type ServerMessage } from '@fz/net/messages';
import { CarFlag, type CarSnapshot } from '@fz/net/snapshot';
import { SIM_VERSION, TRACKS } from '@fz/sim/rules';
import { withDevTokens } from './auth';
import { devNames } from './profiles';
import { RESTART_CODE, startServer, type GameServer } from './server';
import { maxRaceMs, raceLimitMs } from './race';
import { checkState } from './checks';

let server: GameServer;
beforeEach(async () => { server = await startServer({ port: 0, verify: withDevTokens(null), names: devNames }); });
afterEach(async () => { await server.close(); });

const car = (over: Partial<CarSnapshot> = {}): CarSnapshot => ({
  t: Math.round(performance.now()), pos: { x: 0, y: 0, z: 0 }, rot: { x: 0, y: 0, z: 0, w: 1 }, vel: { x: 50, y: 0, z: 0 },
  steer: 0, throttle: 1, brake: 0, rpm: 10000, gear: 5, s: 100, lap: 1,
  wheels: [0, 1, 2, 3].map(() => ({ omega: 140, compression: 0.01 })), aeroBlend: 0, flags: 0,
  acc: { x: 0, y: 0, z: 0 }, angVel: { x: 0, y: 0, z: 0 }, ...over,
});

/** A test client that records every message it gets. */
async function client(id: string, room = 'ABCDEF', hello: Record<string, unknown> = {}) {
  const ws = new WebSocket(`ws://localhost:${server.port}`);
  const text: ServerMessage[] = [];
  const snaps: { t: number; slots: number[]; gear: number[] }[] = [];
  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      const m = decodeBinary(new Uint8Array(data as Buffer));
      if (m?.type === 'snap') snaps.push({ t: m.t, slots: m.cars.map((c) => c.slot), gear: m.cars.map((c) => c.snap.gear) });
    } else text.push(JSON.parse(data.toString()));
  });
  await new Promise((r) => ws.once('open', r));
  ws.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION, simVersion: SIM_VERSION, jwt: `dev:${id}`, room, track: 'brianza-park', ...hello }));
  const closed = new Promise<number>((r) => ws.once('close', (code) => r(code)));
  return { ws, text, snaps, closed, of: <T extends ServerMessage['type']>(type: T) => text.filter((m) => m.type === type) as Extract<ServerMessage, { type: T }>[] };
}

const until = async (cond: () => boolean, ms = 2000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

describe('game server', () => {
  it('answers health checks', async () => {
    const res = await fetch(`http://localhost:${server.port}/health`);
    expect(await res.json()).toMatchObject({ ok: true, rooms: 0, players: 0, protocol: PROTOCOL_VERSION });
  });

  it('gives each player a slot and relays the other cars at the send rate', async () => {
    const a = await client('alice');
    const b = await client('bob');
    await until(() => a.of('welcome').length > 0 && b.of('welcome').length > 0);
    expect([a.of('welcome')[0].you, b.of('welcome')[0].you]).toEqual([0, 1]);
    await until(() => a.of('roster').some((m) => m.roster.length === 2));
    expect(a.of('roster').at(-1)!.roster.map((r) => r.name)).toEqual(['alice', 'bob']);

    for (let i = 0; i < 6; i++) {
      a.ws.send(encodeState(car({ gear: 4, pos: { x: i, y: 0, z: 0 } })));
      await new Promise((r) => setTimeout(r, 34));
    }
    await until(() => b.snaps.length >= 3);
    expect(b.snaps.at(-1)).toMatchObject({ slots: [0], gear: [4] }); // bob sees alice
    expect(a.snaps.length).toBe(0); // alice never gets her own car back
  });

  it('looks up a room\'s track by code', async () => {
    const a = await client('alice', 'RQQMSX');
    await until(() => a.of('welcome').length > 0);
    const found = await fetch(`http://localhost:${server.port}/rooms/RQQMSX`);
    expect(found.headers.get('access-control-allow-origin')).toBe('*');
    expect(await found.json()).toEqual({ code: 'RQQMSX', track: 'brianza-park', players: 1, maxCars: MAX_CARS, contact: true, public: false, limits: true, cuts: true });
    expect((await fetch(`http://localhost:${server.port}/rooms/ZZZZZZ`)).status).toBe(404);
  });

  it('keeps the creator\'s contact setting for everyone who joins', async () => {
    const a = await client('alice', 'NQCTXX', { contact: false });
    await until(() => a.of('welcome').length > 0);
    const b = await client('bob', 'NQCTXX'); // joiners cannot change it
    await until(() => b.of('welcome').length > 0);
    expect([a.of('welcome')[0].room.contact, b.of('welcome')[0].room.contact]).toEqual([false, false]);
  });

  it('runs a race: host picks laps and starts once everyone is ready, and keeps host through a reload', async () => {
    const a = await client('alice', 'RCQWXY');
    await until(() => a.of('welcome').length > 0);
    const b = await client('bob', 'RCQWXY');
    await until(() => b.of('race').length > 0);
    const race = () => b.of('race').at(-1)!.race;
    a.ws.send(JSON.stringify({ type: 'laps', laps: 5 }));
    b.ws.send(JSON.stringify({ type: 'laps', laps: 1 })); // not the host: ignored
    await until(() => race().laps === 5);
    a.ws.close(); // alice reloads
    await until(() => race().host === 0 && b.of('roster').some((m) => m.roster.find((r) => r.slot === 0)?.connected === false));
    const again = await client('alice', 'RCQWXY');
    await until(() => again.of('welcome').length > 0);
    expect(race().host).toBe(0);
    again.ws.send(JSON.stringify({ type: 'ready', ready: true }));
    again.ws.send(JSON.stringify({ type: 'start' })); // bob not ready yet
    await new Promise((r) => setTimeout(r, 100));
    expect(race().phase).toBe('lobby');
    b.ws.send(JSON.stringify({ type: 'ready', ready: true }));
    await until(() => race().ready.length === 2);
    again.ws.send(JSON.stringify({ type: 'start' }));
    await until(() => race().phase === 'countdown');
    expect(race().racers.sort()).toEqual([0, 1]);
    expect(race().lightsAt).toBeNull(); // waits for both on the grid
    again.ws.send(JSON.stringify({ type: 'grid' }));
    b.ws.send(JSON.stringify({ type: 'grid' }));
    await until(() => race().lightsAt !== null);
    expect(race().goAt! - race().lightsAt!).toBeGreaterThan(4000);
  });

  it('re-stamps updates onto the server clock, so a player whose clock is off still lines up', async () => {
    const a = await client('alice', 'CQKTST');
    const b = await client('bob', 'CQKTST');
    await until(() => b.of('welcome').length > 0);
    const got: number[] = [];
    b.ws.on('message', (data, isBinary) => {
      if (!isBinary) return;
      const m = decodeBinary(new Uint8Array(data as Buffer));
      if (m?.type === 'snap') got.push(m.cars[0].snap.t - Math.round(performance.now()));
    });
    for (let i = 0; i < 20; i++) {
      a.ws.send(encodeState(car({ t: Math.round(performance.now()) + 500, pos: { x: i, y: 0, z: 0 } }))); // clock 500 ms fast
      await new Promise((r) => setTimeout(r, 16));
    }
    await until(() => got.length >= 15);
    expect(Math.max(...got.slice(5).map(Math.abs))).toBeLessThan(25); // on the server's clock, not 500 ms ahead
  });

  it('passes WebRTC handshakes to the named player and stops relaying cars a player gets directly', async () => {
    const a = await client('alice', 'PQPTST');
    const b = await client('bob', 'PQPTST');
    const c = await client('carol', 'PQPTST');
    await until(() => c.of('welcome').length > 0);
    a.ws.send(JSON.stringify({ type: 'rtc', to: 1, data: { sdp: { type: 'offer', sdp: 'v=0' } } }));
    await until(() => b.of('rtc').length > 0);
    expect(b.of('rtc')[0]).toEqual({ type: 'rtc', from: 0, data: { sdp: { type: 'offer', sdp: 'v=0' } } });
    expect(c.of('rtc')).toHaveLength(0);
    b.ws.send(JSON.stringify({ type: 'direct', slots: [0] })); // bob now gets alice directly
    await new Promise((r) => setTimeout(r, 50));
    const before = { b: b.snaps.length, c: c.snaps.length };
    for (let i = 0; i < 5; i++) { a.ws.send(encodeState(car({ pos: { x: i, y: 0, z: 0 } }))); await new Promise((r) => setTimeout(r, 20)); }
    await until(() => c.snaps.length >= before.c + 5);
    expect(b.snaps.length).toBe(before.b); // not relayed to bob
  });

  it('gives each player STUN/TURN servers when it has them', async () => {
    const s2 = await startServer({ port: 0, verify: withDevTokens(null), names: devNames, ice: async () => [{ urls: 'stun:example' }] });
    const ws = new WebSocket(`ws://localhost:${s2.port}`);
    const got: ServerMessage[] = [];
    ws.on('message', (d, bin) => { if (!bin) got.push(JSON.parse(d.toString())); });
    await new Promise((r) => ws.once('open', r));
    ws.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION, simVersion: SIM_VERSION, jwt: 'dev:x', room: 'QCTSTX', track: 'brianza-park' }));
    await until(() => got.some((m) => m.type === 'ice'));
    expect(got.find((m) => m.type === 'ice')).toEqual({ type: 'ice', iceServers: [{ urls: 'stun:example' }] });
    ws.close();
    await s2.close();
  });

  it('sizes rooms by maxPlayers, never above MAX_CARS', async () => {
    for (const [maxPlayers, want] of [[3, 3], [MAX_CARS + 5, MAX_CARS]] as const) {
      const s2 = await startServer({ port: 0, verify: withDevTokens(null), names: devNames, maxPlayers });
      const ws = new WebSocket(`ws://localhost:${s2.port}`);
      const got: ServerMessage[] = [];
      ws.on('message', (d, bin) => { if (!bin) got.push(JSON.parse(d.toString())); });
      await new Promise((r) => ws.once('open', r));
      ws.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION, simVersion: SIM_VERSION, jwt: 'dev:x', room: 'QCTSTX', track: 'brianza-park' }));
      await until(() => got.some((m) => m.type === 'welcome'));
      expect(((await (await fetch(`http://localhost:${s2.port}/rooms/QCTSTX`)).json()) as { maxCars: number }).maxCars).toBe(want);
      ws.close();
      await s2.close();
    }
  });

  it('re-reads the name of a player who rejoins after a rename, in the same slot', async () => {
    const names = new Map([['dev-alice', 'Alice'], ['dev-bob', 'Bob']]);
    const fresh: boolean[] = [];
    const s2 = await startServer({ port: 0, verify: withDevTokens(null), names: async (who, f) => { fresh.push(!!f); return names.get(who.userId)!; } });
    const join = async (id: string, extra: Record<string, unknown> = {}) => {
      const ws = new WebSocket(`ws://localhost:${s2.port}`);
      const text: ServerMessage[] = [];
      ws.on('message', (d, bin) => { if (!bin) text.push(JSON.parse(d.toString())); });
      await new Promise((r) => ws.once('open', r));
      ws.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION, simVersion: SIM_VERSION, jwt: `dev:${id}`, room: 'RNMSTX', track: 'brianza-park', ...extra }));
      return { ws, text };
    };
    const rosterNames = (c: { text: ServerMessage[] }) => (c.text.filter((m) => m.type === 'roster').at(-1) as Extract<ServerMessage, { type: 'roster' }> | undefined)?.roster.map((r) => r.name);
    const a = await join('alice');
    const b = await join('bob');
    await until(() => rosterNames(b)?.join() === 'Alice,Bob');
    names.set('dev-alice', 'Ace');
    a.ws.close();
    await new Promise((r) => a.ws.once('close', r));
    const a2 = await join('alice', { fresh: true });
    await until(() => rosterNames(b)?.join() === 'Ace,Bob');
    const welcome = a2.text.find((m) => m.type === 'welcome') as Extract<ServerMessage, { type: 'welcome' }>;
    expect(welcome.you).toBe(0);
    expect(fresh).toEqual([false, false, true]);
    a2.ws.close();
    b.ws.close();
    await s2.close();
  });

  it('does not seat a player whose connection closed while their name was looked up', async () => {
    let release = () => {};
    const s2 = await startServer({ port: 0, verify: withDevTokens(null), names: (who) => new Promise((r) => { release = () => r(who.userId); }) });
    const ws = new WebSocket(`ws://localhost:${s2.port}`);
    await new Promise((r) => ws.once('open', r));
    ws.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION, simVersion: SIM_VERSION, jwt: 'dev:x', room: 'QCTSTX', track: 'brianza-park' }));
    await new Promise((r) => setTimeout(r, 50));
    ws.close();
    await new Promise((r) => ws.once('close', r));
    await new Promise((r) => setTimeout(r, 200)); // the server has seen the close too
    release();
    await new Promise((r) => setTimeout(r, 50));
    expect(s2.rooms.get('QCTSTX')?.connected ?? 0).toBe(0);
    await s2.close();
  });

  it('replies to pings with server time', async () => {
    const a = await client('alice');
    a.ws.send(JSON.stringify({ type: 'ping', t0: 42 }));
    await until(() => a.of('pong').length > 0);
    expect(a.of('pong')[0]).toMatchObject({ t0: 42 });
    expect(a.of('pong')[0].t).toBeGreaterThan(0);
  });

  it('keeps a dropped player\'s slot for a reconnect, and a second tab replaces the first', async () => {
    const a = await client('alice');
    await until(() => a.of('welcome').length > 0);
    const b = await client('bob');
    await until(() => b.of('welcome').length > 0);
    a.ws.close();
    await until(() => b.of('roster').some((m) => m.roster.find((r) => r.slot === 0)?.connected === false));
    const again = await client('alice');
    await until(() => again.of('welcome').length > 0);
    expect(again.of('welcome')[0].you).toBe(0);

    const tab2 = await client('alice');
    await until(() => tab2.of('welcome').length > 0);
    expect(await again.closed).toBe(4000);
    expect(again.of('error')[0].code).toBe('replaced');
  });

  it('rejects old clients, bad tokens, unknown tracks and full rooms', async () => {
    const old = await client('a', 'ABCDEF', { protocol: 0 });
    await old.closed;
    expect(old.of('error')[0].code).toBe('update_required');
    const anon = await client('a', 'ABCDEF', { jwt: 'not-a-token' });
    await anon.closed;
    expect(anon.of('error')[0].code).toBe('auth_failed');
    const where = await client('a', 'ABCDEF', { track: 'nowhere' });
    await where.closed;
    expect(where.of('error')[0].code).toBe('wrong_track');

    const full: Awaited<ReturnType<typeof client>>[] = [];
    for (let i = 0; i < MAX_CARS; i++) full.push(await client(`p${i}`, 'FVWXYZ')); // a full room
    await until(() => full.every((c) => c.of('welcome').length > 0));
    const late = await client('late', 'FVWXYZ');
    await late.closed;
    expect(late.of('error')[0].code).toBe('room_full');
  });

  it('flags a car that teleports', async () => {
    const a = await client('alice');
    const b = await client('bob');
    await until(() => b.of('welcome').length > 0);
    a.ws.send(encodeState(car()));
    await new Promise((r) => setTimeout(r, 40));
    a.ws.send(encodeState(car({ pos: { x: 500, y: 0, z: 0 } })));
    await until(() => b.of('flag').length > 0);
    expect(b.of('flag')[0]).toEqual({ type: 'flag', slot: 0, reason: 'teleport' });
  });
});

describe('state checks', () => {
  it('allows normal driving and announced respawns, flags speed and teleports', () => {
    const a = car();
    expect(checkState(a, car({ pos: { x: 1.7, y: 0, z: 0 } }), 33)).toBeNull();
    expect(checkState(a, car({ pos: { x: 300, y: 0, z: 0 }, flags: CarFlag.Respawning }), 33)).toBeNull();
    expect(checkState(a, car({ pos: { x: 300, y: 0, z: 0 } }), 33)).toBe('teleport');
    expect(checkState(null, car({ vel: { x: 200, y: 0, z: 0 } }), 0)).toBe('speed');
    expect(checkState(null, car({ pos: { x: NaN, y: 0, z: 0 } }), 0)).toBe('bad_state');
  });
});

describe('drain for a deploy', () => {
  it('closes everything at once when no race is running', async () => {
    const a = await client('alice');
    await until(() => a.of('welcome').length > 0);
    const drained = server.drain();
    expect(await a.closed).toBe(RESTART_CODE);
    await drained;
    expect(server.rooms.size).toBe(0);
  });

  it('keeps serving while a race runs: rejoins and new rooms work, nothing starts, all close once it ends', async () => {
    const a = await client('alice');
    await until(() => a.of('welcome').length > 0);
    const racing = server.rooms.get('ABCDEF')!;
    racing.race.phase = 'racing';
    let done = false;
    const drained = server.drain().then(() => { done = true; });
    const b = await client('bob'); // a racer reconnecting to the running race
    const c = await client('carol', 'QCTSTX'); // a new room, routed here by the host during the deploy
    await until(() => b.of('welcome').length > 0 && c.of('race').length > 0);
    expect(c.of('race').at(-1)!.race.updating).toBe(true);
    c.ws.send(JSON.stringify({ type: 'ready', ready: true }));
    c.ws.send(JSON.stringify({ type: 'start' }));
    await new Promise((r) => setTimeout(r, 1200));
    expect(server.rooms.get('QCTSTX')!.race.phase).toBe('lobby'); // Start is refused
    expect(done).toBe(false);
    racing.race.phase = 'lobby'; // the race ended
    expect(await c.closed).toBe(RESTART_CODE);
    expect(await a.closed).toBe(RESTART_CODE);
    await drained;
  });

  it('waits at most as long as the longest race any track allows', () => {
    const slowest = Math.max(...Object.values(TRACKS).map((t) => t.minLapMs));
    expect(server.drainMs).toBe(maxRaceMs(slowest));
    expect(server.drainMs).toBeGreaterThan(raceLimitMs(Math.max(...RACE_LAPS), slowest));
  });
});

describe('public rooms', () => {
  it('lists public rooms with a free seat, lobbies and fuller rooms first, never private ones', async () => {
    const a = await client('alice', 'PUBAAA', { public: true });
    const b = await client('bob', 'PUBBBB', { public: true });
    const c = await client('carol', 'PUBBBB', { public: true });
    const d = await client('dave', 'PRVCCC');
    await until(() => [a, b, c, d].every((x) => x.of('welcome').length > 0));
    expect(a.of('welcome')[0].room.public).toBe(true);
    expect(d.of('welcome')[0].room.public).toBe(false);
    const res = await fetch(`http://localhost:${server.port}/rooms`);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    const list = (await res.json()) as { code: string; players: number; phase: string }[];
    expect(list.map((r) => [r.code, r.players, r.phase])).toEqual([['PUBBBB', 2, 'lobby'], ['PUBAAA', 1, 'lobby']]); // no empty room while some are open
    expect(a.of('race').at(-1)!.race).toMatchObject({ auto: true, host: null, laps: 3 });
  });

  it('keeps a race on a preview track private, since nobody else could see it', async () => {
    const id = Object.keys(TRACKS).find((t) => TRACKS[t].preview);
    if (!id) return;
    const a = await client('alice', 'PUBAAA', { public: true, track: id });
    await until(() => a.of('welcome').length > 0);
    expect(a.of('welcome')[0].room.public).toBe(false);
    const list = (await (await fetch(`http://localhost:${server.port}/rooms`)).json()) as { code: string; players: number }[];
    expect(list.map((r) => r.players)).toEqual([0]); // still the shared empty room
  });

  it('offers one empty room only when no public room is open, the same code for everyone until it opens', async () => {
    const get = async () => (await (await fetch(`http://localhost:${server.port}/rooms`)).json()) as { code: string; players: number; phase: string }[];
    const [open] = await get();
    expect(open).toMatchObject({ players: 0, phase: 'lobby' });
    expect((await get())[0].code).toBe(open.code);
    const e = await client('erin', open.code, { public: true });
    await until(() => e.of('welcome').length > 0);
    expect((await get()).map((r) => [r.code, r.players])).toEqual([[open.code, 1]]);
  });
});

describe('ranked races', () => {
  it('lets a guest with many rated races into public rooms (signing in is a nudge, never a gate)', async () => {
    await server.close();
    server = await startServer({
      port: 0, verify: withDevTokens(null), names: devNames,
      ratings: async (ids) => new Map(ids.filter((id) => id === 'dev-placed').map((id) => [id, { rating: 1520, races: 5 }])),
    });
    const placed = await client('placed', 'PUBAAA', { public: true });
    await until(() => placed.of('welcome').length > 0);
    expect(placed.of('error')).toEqual([]);
    const fresh = await client('fresh', 'PUBAAA', { public: true });
    await until(() => fresh.of('welcome').length > 0);
    const friends = await client('placed', 'PRVAAA');
    await until(() => friends.of('welcome').length > 0);
 
  });

  it('let a guest who finishes placement mid-session reconnect to the room they are in', async () => {
    await server.close();
    let races = 0;
    server = await startServer({
      port: 0, verify: withDevTokens(null), names: devNames,
      ratings: async (ids) => new Map(ids.map((id) => [id, { rating: 1500, races }])),
    });
    const first = await client('g', 'PUBBBB', { public: true });
    await until(() => first.of('welcome').length > 0);
    races = 5; // placement done while in the room
    first.ws.close();
    await first.closed;
    const back = await client('g', 'PUBBBB', { public: true });
    await until(() => back.of('welcome').length > 0 || back.of('error').length > 0);
    expect(back.of('error')).toEqual([]);
  });

  it('caps connections per address, open races and messages', async () => {
    await server.close();
    server = await startServer({ port: 0, verify: withDevTokens(null), names: devNames, limits: { socketsPerIp: 2, rooms: 1, messagesPerS: 20 } });
    const a = await client('alice', 'AAAAAA');
    await until(() => a.of('welcome').length > 0);
    const b = await client('bob', 'BBBBBB'); // a second race
    await until(() => b.of('error').length > 0);
    expect(b.of('error')[0].code).toBe('room_full');
    await b.closed;
    const c = await client('carol', 'AAAAAA'); // bob's place is free again
    await until(() => c.of('welcome').length > 0);
    const refused = new WebSocket(`ws://localhost:${server.port}`);
    expect(await new Promise((r) => refused.once('error', (e) => r(e.message)))).toContain('429');
    for (let i = 0; i < 60; i++) c.ws.send(JSON.stringify({ type: 'ping', t0: i }));
    await c.closed;
    expect(a.ws.readyState).toBe(WebSocket.OPEN);
  });
});
