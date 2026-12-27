// Load test: N bots join one room and stream a recorded autopilot lap at 30 Hz, each offset round the lap.
// Usage: npm run bots -w @fz/server -- [--url ws://localhost:8787] [--bots 8] [--room BOTSAA] [--secs 60] [--anon]
// Local servers need DEV_TOKENS=1; --anon signs each bot in to Supabase anonymously instead (real server).
// --race 1: the host bot sets that many laps and starts the race once everyone is ready (a hands-off race test).
// --late 40: race bots wait that many seconds after lights out before driving (so a player can finish first).
// --netsim 150,5 runs every bot over a simulated bad link (latency ms each way, loss %), like ?netsim= in the game.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import WebSocket from 'ws';
import { ClockSync } from '@fz/net/clock';
import { LagLine, parseNetSim } from '@fz/net/netsim';
import { PROTOCOL_VERSION, SEND_HZ, decodeBinary, encodeState, type RaceView, type ServerMessage } from '@fz/net/messages';
import type { CarSnapshot } from '@fz/net/snapshot';
import { Car, idleControls } from '@fz/sim/car';
import { car2026 } from '@fz/sim/params';
import { qRotate } from '@fz/sim/math';
import { SIM_VERSION } from '@fz/sim/rules';
import { terrainFromBin, type TrackData } from '@fz/sim/track/data';
import { TrackGround } from '@fz/sim/track/ground';
import { RaceDriver } from '@fz/sim/track/raceDriver';
import { gridPose } from '@fz/sim/track/grid';
import { racingLine } from '@fz/sim/track/racingLine';
import { collideWalls } from '@fz/sim/track/walls';

const { values: arg } = parseArgs({
  options: {
    url: { type: 'string', default: 'ws://localhost:8787' },
    bots: { type: 'string', default: '8' },
    room: { type: 'string', default: 'BQTSAA' },
    secs: { type: 'string', default: '60' },
    track: { type: 'string', default: 'brianza-park' },
    anon: { type: 'boolean', default: false },
    netsim: { type: 'string' },
    race: { type: 'string' },
    late: { type: 'string', default: '0' },
  },
});
const ROOT = new URL('../../../', import.meta.url);

type Frame = Omit<CarSnapshot, 't'>;
const grounds = new Map<string, { ground: TrackGround; data: TrackData; ref: number[] }>();
function loadGround(track: string) {
  let g = grounds.get(track);
  if (g) return g;
  const dir = new URL(`public/track/${track}/`, ROOT);
  const data = JSON.parse(readFileSync(new URL('track.json', dir), 'utf8')) as TrackData;
  const bin = readFileSync(new URL(data.terrain.file, dir));
  const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
  const ref = (JSON.parse(readFileSync(new URL('raceline.json', dir), 'utf8')) as { offsets: number[] }).offsets;
  grounds.set(track, (g = { ground, data, ref }));
  return g;
}

/** The autopilot driving `distance` m from a start pose, sampled at the send rate; cached (it takes a while). */
function record(track: string, key: string, start: (ground: TrackGround, target: (s: number) => number) => { x: number; z: number; heading: number; speed: number }, distance: (L: number) => number): Frame[] {
  const cache = new URL(`apps/server/.cache/${key}-${track}-v${SIM_VERSION}-p${PROTOCOL_VERSION}.json`, ROOT);
  if (existsSync(cache)) return JSON.parse(readFileSync(cache, 'utf8'));
  console.log(`recording ${key} on ${track}...`);
  const { ground, data, ref } = loadGround(track);
  const params = car2026();
  const driver = new RaceDriver(ground, racingLine(data, params, ref), params);
  const car = new Car(params, ground);
  const p = start(ground, (s) => driver.target(s));
  car.reset({ x: p.x, y: 0, z: p.z }, p.heading, p.speed);
  const dt = 1 / 2000, every = Math.round(2000 / SEND_HZ), goal = distance(ground.length);
  const out: Frame[] = [];
  let travelled = 0, lastS = ground.locate(p.x, p.z)!.s;
  for (let k = 0; travelled < goal && k < 2000 * 900; k++) {
    if (k % every === 0) {
      const s = car.state;
      out.push({
        pos: { ...s.pos }, rot: { ...s.rot }, vel: { ...s.vel }, steer: s.steer, throttle: s.throttleApplied, brake: s.brakeApplied,
        rpm: s.rpm, gear: s.gear, s: ground.locate(s.pos.x, s.pos.z)!.s, lap: 0, wheels: s.wheels.map((w) => ({ omega: w.omega, compression: w.compression })),
        aeroBlend: s.aeroBlend, flags: s.brakeApplied > 0.05 ? 1 : 0,
        acc: (() => { const g = qRotate(s.rot, s.gForce); return { x: g.x * 9.81, y: g.y * 9.81 - 9.81, z: g.z * 9.81 }; })(),
        angVel: { ...s.angVel },
      });
    }
    car.step(dt, { ...idleControls(), ...driver.drive(car) });
    collideWalls(car, ground);
    const here = ground.locate(car.state.pos.x, car.state.pos.z)!;
    let ds = here.s - lastS;
    if (ds < -ground.length / 2) ds += ground.length;
    if (ds > ground.length / 2) ds -= ground.length;
    travelled += ds;
    lastS = here.s;
  }
  mkdirSync(new URL('.', cache), { recursive: true });
  writeFileSync(cache, JSON.stringify(out));
  console.log(`recorded ${out.length} frames (${(out.length / SEND_HZ).toFixed(1)} s)`);
  return out;
}

/** A recording at fractional frame `at` (linear between frames; the lap wraps when `loop`). */
function frameAt(frames: Frame[], at: number, loop = true): Frame {
  const n = frames.length, i = Math.floor(at), u = at - i;
  const a = frames[loop ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i))];
  const b = frames[loop ? (((i + 1) % n) + n) % n : Math.min(n - 1, Math.max(0, i + 1))];
  const l = (x: number, y: number) => x + (y - x) * u;
  const v = (p: { x: number; y: number; z: number }, q: { x: number; y: number; z: number }) => ({ x: l(p.x, q.x), y: l(p.y, q.y), z: l(p.z, q.z) });
  const d = a.rot.x * b.rot.x + a.rot.y * b.rot.y + a.rot.z * b.rot.z + a.rot.w * b.rot.w < 0 ? -1 : 1;
  const r = { x: l(a.rot.x, b.rot.x * d), y: l(a.rot.y, b.rot.y * d), z: l(a.rot.z, b.rot.z * d), w: l(a.rot.w, b.rot.w * d) };
  const rl = Math.hypot(r.x, r.y, r.z, r.w);
  return { ...a, pos: v(a.pos, b.pos), vel: v(a.vel, b.vel), acc: v(a.acc, b.acc), rot: { x: r.x / rl, y: r.y / rl, z: r.z / rl, w: r.w / rl } };
}

/** One flying autopilot lap from the line (free-roam bots loop it). */
const recordLap = (track: string) => record(track, 'lap', (g, target) => ({ ...g.poseAt(0), speed: target(0) }), (L) => L);

/** A standing start from grid box `slot` and `laps` laps plus a run past the flag (race bots replay it at lights out). */
const recordStart = (track: string, slot: number, laps: number) => record(track, `grid${slot}-l${laps}`,
  (g) => ({ ...gridPose(g, slot, car2026().front.x + 0.9), speed: 0 }), (L) => (laps + 1) * L + 100);

async function anonToken(): Promise<string> {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('--anon needs SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY');
  const res = await fetch(`${url}/auth/v1/signup`, { method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: '{}' });
  const body = (await res.json()) as { access_token?: string };
  if (!body.access_token) throw new Error(`anonymous sign-in failed: ${res.status}`);
  return body.access_token;
}

interface Stats { snaps: number; carsSeen: number; gaps: number[]; rtt: number; errors: string[] }

async function bot(i: number, lap: Omit<CarSnapshot, 't'>[], endAt: number): Promise<Stats> {
  const stats: Stats = { snaps: 0, carsSeen: 0, gaps: [], rtt: 0, errors: [] };
  const jwt = arg.anon ? await anonToken() : `dev:bot${i}`;
  const ws = new WebSocket(arg.url!);
  const clock = new ClockSync();
  const sim = parseNetSim(arg.netsim);
  const up = sim ? new LagLine(sim) : null, down = sim ? new LagLine(sim) : null;
  const out = (data: string | ArrayBuffer, reliable: boolean) => {
    const send = () => { if (ws.readyState === ws.OPEN) ws.send(data); };
    if (up) up.send(send, reliable); else send();
  };
  let lastSnapAt = 0;
  let you: number | null = null;
  let race: RaceView | null = null;
  let grid: { box: number; frames: Frame[] } | null = null;
  let wasDriving = false;
  let present = 0;
  let raceLogged = false;
  ws.on('message', (data, isBinary) => {
    if (down) down.send(() => handle(data, isBinary), !isBinary); else handle(data, isBinary);
  });
  const handle = (data: WebSocket.RawData, isBinary: boolean) => {
    const now = performance.now();
    if (isBinary) {
      const m = decodeBinary(new Uint8Array(data as Buffer));
      if (m?.type !== 'snap') return;
      stats.snaps++;
      stats.carsSeen = Math.max(stats.carsSeen, m.cars.length);
      if (lastSnapAt) stats.gaps.push(now - lastSnapAt);
      lastSnapAt = now;
      return;
    }
    const m = JSON.parse(data.toString()) as ServerMessage;
    if (m.type === 'pong') clock.add(m.t0, m.t, now);
    if (m.type === 'error') stats.errors.push(m.code);
    // Bots are always ready to race (they drive their recorded lap); again after each race.
    if (m.type === 'welcome') { you = m.you; out(JSON.stringify({ type: 'loaded' }), true); }
    if (m.type === 'race') race = m.race;
    if (m.type === 'roster') present = m.roster.filter((r) => r.connected).length;
    if (m.type === 'race' && arg.race && m.race.phase === 'lobby' && m.race.host === you && you !== null) {
      if (m.race.laps !== Number(arg.race)) out(JSON.stringify({ type: 'laps', laps: Number(arg.race) }), true);
      else if (present >= Number(arg.bots) && m.race.ready.length >= present) out(JSON.stringify({ type: 'start' }), true);
    }
    if (m.type === 'race' && m.race.phase === 'results' && !raceLogged) {
      raceLogged = true;
      console.log(`bot${i} results: ${m.race.standings.map((s) => `P${s.pos} slot${s.slot} ${s.dnf ? 'DNF' : s.totalMs}`).join(', ')}`);
    }
    if (m.type === 'race' && m.race.phase === 'lobby' && you !== null && !m.race.ready.includes(you)) out(JSON.stringify({ type: 'ready', ready: true }), true);
    // On the grid at once: the lights wait for every racer to say so.
    if (m.type === 'race' && m.race.phase === 'countdown' && you !== null && m.race.waiting.includes(you)) out(JSON.stringify({ type: 'grid' }), true);
  };
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  out(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION, simVersion: SIM_VERSION, jwt, room: arg.room, track: arg.track }), true);
  const ping = setInterval(() => out(JSON.stringify({ type: 'ping', t0: performance.now() }), true), 2000);
  out(JSON.stringify({ type: 'ping', t0: performance.now() }), true);
  // Spread the bots round the lap so they are not stacked on one spot.
  let k = Math.floor((i / Number(arg.bots)) * lap.length);
  let startT: number | null = null;
  await new Promise<void>((done) => {
    const send = setInterval(() => {
      if (Date.now() > endAt || ws.readyState !== ws.OPEN) { clearInterval(send); done(); return; }
      if (arg.race) {
        // Like a real driver: in its grid box until lights out, then a standing start; back to the box after.
        if (you === null) return;
        // The box the server drew for this race (our seat's box before one is drawn).
        const i = race ? race.racers.indexOf(you) : -1;
        const box = i >= 0 ? race!.boxes[i] : you;
        if (grid?.box !== box) grid = { box, frames: recordStart(arg.track!, box, Number(arg.race)) };
        const t = clock.serverTime(performance.now());
        const from = race?.goAt != null ? race.goAt + Number(arg.late) * 1000 : null;
        const driving = !!race && race.phase === 'racing' && from !== null && race.racers.includes(you) && t >= from;
        const at = driving ? Math.min(grid.frames.length - 1, (t - from!) / (1000 / SEND_HZ)) : 0;
        const f = frameAt(grid.frames, at, false);
        const jumped = driving !== wasDriving && !driving; // back to the box: tell the server it is a respawn
        wasDriving = driving;
        out(encodeState({ ...f, t: Math.round(t), flags: f.flags | (jumped ? 2 : 0) }), false);
        return;
      }
      // Free running: the recording interpolated to this exact moment, stamped with it (as a game stamps its physics).
      if (!clock.synced) return;
      const t = clock.serverTime(performance.now());
      startT ??= t - k * (1000 / SEND_HZ);
      const pos = (t - startT) / (1000 / SEND_HZ);
      const f = frameAt(lap, pos);
      const wrapped = Math.floor(pos) % lap.length === 0;
      out(encodeState({ ...f, t: Math.round(t), flags: f.flags | (wrapped ? 2 : 0) }), false);
    }, 1000 / SEND_HZ);
  });
  clearInterval(ping);
  stats.rtt = clock.rtt;
  ws.close();
  return stats;
}

const lap = recordLap(arg.track!);
const n = Number(arg.bots);
const endAt = Date.now() + Number(arg.secs) * 1000;
console.log(`${n} bots -> ${arg.url} room ${arg.room} for ${arg.secs} s`);
const all = await Promise.all(Array.from({ length: n }, (_, i) => bot(i, lap, endAt)));
const gaps = all.flatMap((s) => s.gaps).sort((a, b) => a - b);
const pct = (p: number) => gaps[Math.min(gaps.length - 1, Math.floor(p * gaps.length))]?.toFixed(1);
console.log(`snaps per bot: ${all.map((s) => s.snaps).join(' ')}`);
console.log(`most cars in one snap: ${Math.max(...all.map((s) => s.carsSeen))} (expect ${n - 1})`);
console.log(`snap interval ms: p50 ${pct(0.5)}  p95 ${pct(0.95)}  p99 ${pct(0.99)}  (target ${(1000 / SEND_HZ).toFixed(1)})`);
console.log(`rtt ms: ${all.map((s) => s.rtt.toFixed(0)).join(' ')}`);
const errors = all.flatMap((s) => s.errors);
if (errors.length) console.log(`errors: ${errors.join(', ')}`);
process.exit(errors.length ? 1 : 0);
