// Runs one scenario: two headless clients and the real server room, joined by simulated links on one timeline.
import { decodeBinary } from '@fz/net/messages';
import { Car } from '@fz/sim/car';
import { collideCars } from '@fz/sim/contact';
import { qFromAxisAngle } from '@fz/sim/math';
import { car2026 } from '@fz/sim/params';
import { gridPose } from '@fz/sim/track/grid';
import { RaceDriver } from '@fz/sim/track/raceDriver';
import { Room } from '../src/room';
import { BenchClient, DT, type FrameSpec, type Ideal, type TraceRow } from './client';
import { alongAxis, contactStats, viewStats, type ContactStats, type ViewStats } from './metrics';
import { loadTrack } from './track';
import { Link, NodeClock, Scheduler, Stalls, rng, type ClockSpec, type LinkSpec } from './world';

export interface Scenario {
  name: string;
  /** One line for the table. */
  about: string;
  seconds: number;
  /** Not measured: clock sync and the server's re-stamping settle, the direct link opens (s). */
  warmupS?: number;
  /** Each client's WebSocket leg to the server (both directions); `serverB` overrides it for B. */
  server: LinkSpec;
  serverB?: LinkSpec;
  /** Direct link A->B and B->A; null: none (server path only). */
  p2p: {
    ab: LinkSpec;
    ba: LinkSpec;
    /** When the link opens (ICE done), s. */
    openAtS?: number;
    /** The link fails for `forS` every `everyS` (both directions), so cars fall back to the server and return. */
    outages?: { everyS: number; forS: number };
  } | null;
  clocks?: { a?: ClockSpec; b?: ClockSpec; server?: ClockSpec };
  frames?: { a?: FrameSpec; b?: FrameSpec };
  /** A client's own stalls (Wi-Fi): its server legs and both direct directions freeze together. */
  stalls?: { a?: StallSpec; b?: StallSpec };
  /** 'flying': B `gapM` behind A at speed; 'grid': held `holdS`, then floored `floorS`; pace: share of corner speed. */
  cars?: { start?: 'flying' | 'grid'; gapM?: number; paceA?: number; paceB?: number; holdS?: number; floorS?: number };
  /** Cars collide (a contact room); default off: ghost mode, as the drawing is the same either way. */
  contact?: boolean;
  track?: string;
  seed?: number;
  /** Bench-only counterfactuals (see Ideal), to measure what each estimator contributes. */
  ideal?: Ideal;
  /** Record each client's trace every this many ms. */
  traceEveryMs?: number;
}

export interface StallSpec { perMin: number; ms: number }

export interface Result {
  scenario: Scenario;
  /** A's picture of B and B's picture of A. */
  aSeesB: ViewStats;
  bSeesA: ViewStats;
  contacts: ContactStats;
  /** Both clients' traces (with the along-track error filled in), when asked for. */
  trace: (TraceRow & { alongErr: number; speed: number })[];
  /** Wall-clock run time, ms. */
  runMs: number;
}

const DEFAULT_CLOCKS = {
  a: { offsetMs: 1_234.5, ppm: 5 },
  b: { offsetMs: 87_654.3, ppm: -5 },
  server: { offsetMs: 3_600_000, ppm: 0 },
};
/** A desktop browser: 60 Hz, the update leaves 2-6 ms into the frame, onmessage waits about 5 ms of frame work. */
export const DESKTOP: FrameSpec = { fps: 60, jitterMs: 0.4, pipelineMs: [2, 6], busyMs: 5 };

export function runScenario(sc: Scenario): Result {
  const started = performance.now();
  const sched = new Scheduler();
  const random = rng(sc.seed ?? 1);
  const { ground, line } = loadTrack(sc.track ?? 'brianza-park');
  const params = car2026();
  const contact = sc.contact ?? false;
  let relaying = NaN; // true time of the state being relayed (bench bookkeeping)
  const serverClock = new NodeClock(sc.clocks?.server ?? DEFAULT_CLOCKS.server);
  const roomNow = () => Math.round(serverClock.local(sched.now));
  const room = new Room('BENCH1', 'bench', roomNow, { lengthM: ground.length, minLapMs: 60_000, contact });
  // Every update's re-stamp, relayed or not (the room hands each one to its race), against the truth.
  const serverStampErr = new Map<string, number>();
  const raceOnState = room.race.onState.bind(room.race);
  room.race.onState = (id, s, t) => { serverStampErr.set(id, t - serverClock.local(relaying)); raceOnState(id, s, t); };

  const grid = sc.cars?.start === 'grid';
  const holdUntil = grid ? (sc.cars?.holdS ?? 10) * 1000 : 0;
  const makeClient = (name: 'A' | 'B', s0: number, pace: number) => {
    const driver = new RaceDriver(ground, line, params, { pace });
    const car = new Car(params, ground);
    if (grid) {
      const p = gridPose(ground, name === 'A' ? 0 : 1, params.front.x + 0.9);
      car.reset({ x: p.x, y: 0, z: p.z }, p.heading, 0);
    } else {
      const p = ground.poseAt(s0);
      car.reset({ x: p.x, y: 0, z: p.z }, p.heading, driver.target(((s0 % ground.length) + ground.length) % ground.length));
    }
    const key = name === 'A' ? 'a' : 'b';
    return new BenchClient(sched, rng((sc.seed ?? 1) * 7919 + (name === 'A' ? 1 : 2)), {
      name, car, driver, ground, contact,
      clock: new NodeClock(sc.clocks?.[key] ?? DEFAULT_CLOCKS[key]),
      frames: sc.frames?.[key] ?? DESKTOP,
      serverTrue: (T) => serverClock.local(T),
      holdUntil, floorUntil: holdUntil + (sc.cars?.floorS ?? 0) * 1000,
      ideal: sc.ideal,
      serverStampErr: (n) => serverStampErr.get(n) ?? NaN,
      serverShift: (n) => room.shiftOf(n) ?? NaN,
      traceEveryMs: sc.traceEveryMs,
    });
  };
  const a = makeClient('A', 0, sc.cars?.paceA ?? 0.97);
  const b = makeClient('B', -(sc.cars?.gapM ?? 60), sc.cars?.paceB ?? 0.95);
  a.other = b;
  b.other = a;

  const stallsOf = (s?: StallSpec) => (s ? [new Stalls(s.perMin, s.ms, random)] : []);
  const stalls = { a: stallsOf(sc.stalls?.a), b: stallsOf(sc.stalls?.b) };

  // The server: the real room (re-stamping, relay rules) behind each client's WebSocket.
  for (const c of [a, b]) {
    const leg = c === b && sc.serverB ? sc.serverB : sc.server;
    const own = c === a ? stalls.a : stalls.b;
    c.up = new Link(leg, 'tcp', sched, random, own);
    c.down = new Link(leg, 'tcp', sched, random, own);
    const slot = room.join(c.name, c.name, {
      send: () => {},
      sendBinary: (buf) => { const T = relaying; c.down.send(() => c.fromServer(buf, T)); },
      close: () => {},
    });
    c.toServer = (buf, T) => c.up.send(() => {
      const m = decodeBinary(buf);
      if (m?.type !== 'state') return;
      relaying = T;
      room.onState(c.name, m.snap, m.bytes);
    });
    c.serverMessage = (m) => c.up.send(() => {
      if (m.type === 'direct') return room.setDirect(c.name, m.slots);
      if (m.rtt !== undefined) room.setRtt(c.name, m.rtt);
      const t = roomNow();
      c.down.send(() => c.pong(m.t0, t));
    });
    c.slot = slot!;
  }
  if (sc.p2p) {
    a.p2p = new Link(sc.p2p.ab, 'udp', sched, random, [...stalls.a, ...stalls.b]);
    b.p2p = new Link(sc.p2p.ba, 'udp', sched, random, [...stalls.a, ...stalls.b]);
    a.p2pOpenAt = b.p2pOpenAt = (sc.p2p.openAtS ?? 3) * 1000;
    const out = sc.p2p.outages;
    if (out) {
      for (let t = out.everyS; t < sc.seconds; t += out.everyS) {
        for (const l of [a.p2p, b.p2p]) l.outages.push({ from: t * 1000, to: (t + out.forS) * 1000 });
      }
    }
  }
  a.start(a.slot);
  b.start(b.slot);
  sched.run(sc.seconds * 1000);

  const from = (sc.warmupS ?? (grid ? holdUntil / 1000 : 10)) * 1000;
  return {
    scenario: sc,
    aSeesB: viewStats(a, b, from),
    bSeesA: viewStats(b, a, from),
    contacts: contactStats(trueTimes(a, a.contacts, from), trueTimes(b, b.contacts, from), trueContacts(a, b, from)),
    trace: [...withAlong(a.trace, b), ...withAlong(b.trace, a)].sort((x, y) => x.T - y.T),
    runMs: performance.now() - started,
  };
}

/** Trace rows with the along-track error and the remote car's true speed. */
function withAlong(rows: TraceRow[], remote: BenchClient) {
  return rows.flatMap((r) => {
    const p = remote.trail.physAt(remote.clock.local(r.T));
    const t = p === null ? null : remote.trail.at(p);
    if (!t) return [];
    const { ux, uz, speed } = alongAxis(t);
    return [{ ...r, alongErr: (r.x - t.x) * ux + (r.z - t.z) * uz, speed }];
  });
}

const trueTimes = (c: BenchClient, locals: number[], from: number) => locals.map((l) => c.clock.trueAt(l)).filter((T) => T >= from);

/** True times (1 ms grid) at which the real cars overlapped, by the same footprint test the game uses. */
function trueContacts(a: BenchClient, b: BenchClient, from: number): number[] {
  const params = car2026();
  const probe = new Car(params);
  const out: number[] = [];
  const steps = a.trail.steps;
  for (let n = 0; n < steps; n += 2) {
    const la = a.trail.localAt(n * DT);
    if (la === null) continue;
    const T = a.clock.trueAt(la);
    if (T < from) continue;
    const pa = a.trail.at(n * DT), pb0 = b.trail.physAt(b.clock.local(T));
    const pb = pb0 === null ? null : b.trail.at(pb0);
    if (!pa || !pb || Math.hypot(pa.x - pb.x, pa.z - pb.z) > 7.5) continue;
    const yaw = (f: { fx: number; fz: number }) => qFromAxisAngle({ x: 0, y: 1, z: 0 }, Math.atan2(-f.fz, f.fx));
    probe.state.pos = { x: pa.x, y: pa.y, z: pa.z };
    probe.state.rot = yaw(pa);
    probe.state.vel = { x: pa.vx, y: 0, z: pa.vz };
    probe.state.angVel = { x: 0, y: 0, z: 0 };
    probe.state.time = T / 1000;
    collideCars(probe, [{ pos: { x: pb.x, y: pb.y, z: pb.z }, rot: yaw(pb), vel: { x: pb.vx, y: 0, z: pb.vz } }]);
    if (probe.state.pos.x !== pa.x || probe.state.pos.z !== pa.z) out.push(T);
  }
  return out;
}
