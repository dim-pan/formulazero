// A headless game client: its own car's physics in the game's frame loop, and the real multiplayer code from
// @fz/net for everything on the wire (uplink, clock sync, both paths, prediction, smoothing, ghosting, contact).
import { MAX_PREDICT_MS, predict } from '@fz/net/interp';
import { CarInbox } from '@fz/net/inbox';
import { encodeState } from '@fz/net/messages';
import { RemoteTrack, sampleFeed, silent } from '@fz/net/remoteCar';
import type { CarSnapshot } from '@fz/net/snapshot';
import { SendPacer, snapshotOf } from '@fz/net/uplink';
import { Car, idleControls } from '@fz/sim/car';
import { collideCars, type OtherCar } from '@fz/sim/contact';
import { qRotate } from '@fz/sim/math';
import type { TrackGround } from '@fz/sim/track/ground';
import type { RaceDriver } from '@fz/sim/track/raceDriver';
import { collideWalls } from '@fz/sim/track/walls';
import { Link, NodeClock, Scheduler } from './world';

/** As the game (apps/web/src/game/main.ts): fixed physics steps, and frame time clamped after a hitch. */
export const DT = 1 / 2000;
const MAX_FRAME_S = 0.1;
/** As Peers.direct(): a direct link counts while updates arrived on it this recently. */
const DIRECT_FRESH_MS = 400;

/** How the client's screen refreshes (requestAnimationFrame timestamps, local ms). */
export interface FrameSpec {
  fps: number;
  /** Spread of each frame interval, ms (uniform +-jitterMs / 2). */
  jitterMs?: number;
  /** Long frames per minute (a GC pause, a tab switch) and their length, ms. */
  hitchesPerMin?: number;
  hitchMs?: number;
  /** Main-thread time from the frame's start until our update leaves (physics, rendering), ms [min, max]. */
  pipelineMs?: [number, number];
  /** The main thread is busy this long from each frame's start, ms: messages arriving meanwhile wait for it. */
  busyMs?: number;
}

/** Bench-only counterfactuals, to attribute error (the real code runs otherwise). */
export interface Ideal {
  /** The direct link's round trip is its true mean, constant (no noisy probe refreshed every 2 s). */
  linkRtt?: boolean;
  /** We stamp our updates with the true server time (no ClockSync error on the sending side). */
  senderClock?: boolean;
  /** We read the true server time when drawing and mapping (no ClockSync error on the viewing side). */
  viewerClock?: boolean;
}

/** What the client drew for the other car at one of its frames. */
export interface ViewFrame {
  /** True time our own car is drawn at this frame (frame time minus one physics step, as the game interpolates). */
  T: number;
  hidden: boolean;
  ghost: boolean;
  direct: boolean;
  /** Drawn position (after smoothing), the raw prediction it smooths, and the same prediction with perfect timing. */
  x: number; z: number;
  tx: number; tz: number;
  ix: number; iz: number;
  /** Prediction horizon past the newest update, ms (0: interpolated); capped: no update for longer than the cap. */
  extrapMs: number;
  capped: boolean;
  /** Our server-time estimate minus true server time (ms), and the newest update's stamp error (ms). */
  clockErr: number;
  stampErr: number;
  /** Drawing from the direct link: how far the car would move (ms of travel) on switching to the server path now. */
  pathGapMs: number;
  /** How old the newest update truly is, server ms (past the 150 ms cap, the data is stale). */
  trueAgeMs: number;
}

/** The car's true path: one sample per physics step, plus which local time each frame's state describes. */
class Trail {
  private cols = 7; // x, y, z, vx, vz, fx, fz
  private data = new Float32Array(7 * 65536);
  steps = 0;
  /** Per frame: local ms the state describes, and physics time (s) at that frame. */
  readonly frameLocal: number[] = [];
  readonly framePhys: number[] = [];

  push(c: Car): void {
    if ((this.steps + 1) * this.cols > this.data.length) {
      const d = new Float32Array(this.data.length * 2);
      d.set(this.data);
      this.data = d;
    }
    const s = c.state, f = qRotate(s.rot, { x: 1, y: 0, z: 0 }), fl = Math.hypot(f.x, f.z) || 1;
    this.data.set([s.pos.x, s.pos.y, s.pos.z, s.vel.x, s.vel.z, f.x / fl, f.z / fl], this.steps * this.cols);
    this.steps++;
  }

  /** Physics time (s) of the state the car was in at local ms `l`; null past the last frame simulated. */
  physAt(l: number): number | null {
    const L = this.frameLocal, P = this.framePhys;
    if (!L.length || l > L[L.length - 1] || l < L[0]) return null;
    let lo = 0, hi = L.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L[m] <= l) lo = m; else hi = m; }
    if (L[hi] === L[lo]) return P[hi];
    return P[lo] + ((P[hi] - P[lo]) * (l - L[lo])) / (L[hi] - L[lo]);
  }

  /** Local ms at which the car was at physics time p (inverse of physAt). */
  localAt(p: number): number | null {
    const L = this.frameLocal, P = this.framePhys;
    if (!P.length || p > P[P.length - 1] || p < P[0]) return null;
    let lo = 0, hi = P.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m] <= p) lo = m; else hi = m; }
    if (P[hi] === P[lo]) return L[hi];
    return L[lo] + ((L[hi] - L[lo]) * (p - P[lo])) / (P[hi] - P[lo]);
  }

  /** The true state at physics time p (s), linear between steps. */
  at(p: number): { x: number; y: number; z: number; vx: number; vz: number; fx: number; fz: number } | null {
    const i = p / DT, i0 = Math.floor(i);
    if (i0 < 0 || i0 + 1 >= this.steps) return null;
    const u = i - i0, d = this.data, a = i0 * this.cols, b = a + this.cols;
    const l = (k: number) => d[a + k] + (d[b + k] - d[a + k]) * u;
    return { x: l(0), y: l(1), z: l(2), vx: l(3), vz: l(4), fx: l(5), fz: l(6) };
  }
}

export interface ClientOptions {
  name: string;
  clock: NodeClock;
  frames: FrameSpec;
  car: Car;
  driver: RaceDriver;
  ground: TrackGround;
  /** Cars collide in this room. */
  contact: boolean;
  /** True server time at true time T (unrounded), to measure clock errors. */
  serverTrue: (T: number) => number;
  /** The car waits (race lights) until this true time, ms: no physics, as the game's holdCar. */
  holdUntil?: number;
  /** Throttle floored (whenever the driver is off the brake) until this true time, ms: a launch. */
  floorUntil?: number;
  ideal?: Ideal;
  /** The server's re-stamp error for this sender's latest update, ms (bench bookkeeping). */
  serverStampErr?: (name: string) => number;
  /** The server's current shift for this sender's stamps, ms (bench bookkeeping, for the trace). */
  serverShift?: (name: string) => number;
  /** Record a trace row every this many ms (0: none). */
  traceEveryMs?: number;
}

/** One row of a client's trace: how each clock estimator stood, and what was drawn. */
export interface TraceRow {
  T: number;
  viewer: string;
  path: 'direct' | 'server';
  x: number;
  z: number;
  /** Timing error of the drawn prediction, ms (+: drawn ahead): our clock error minus the update's stamp error. */
  timingMs: number;
  clockErr: number;
  stampErr: number;
  /** The server's re-stamp error for the other car's latest update, ms. */
  serverStampErr: number;
  /** Our direct-link mapping of the other car's clock: the shift in use, the target it glides to, the link RTT. */
  shift: number;
  target: number;
  linkRtt: number;
  /** The server's shift for the other car's stamps, ms. */
  serverShift: number;
  /** The other car's own server-time estimate minus the truth, ms (what it stamps with). */
  senderClockErr: number;
}

export class BenchClient {
  readonly name: string;
  readonly clock: NodeClock;
  readonly inbox: CarInbox;
  readonly trail = new Trail();
  readonly views: ViewFrame[] = [];
  readonly trace: TraceRow[] = [];
  /** Local ms of each physics step on which our car touched the other car (as we see it). */
  readonly contacts: number[] = [];
  slot = -1;
  other!: BenchClient;
  /** WebSocket to the server and back, and our side of the direct link (null: none in this scenario). */
  up!: Link;
  down!: Link;
  p2p: Link | null = null;
  /** True time the direct link opens (ICE done). */
  p2pOpenAt = Infinity;
  /** Hands a state to the server, with the true time it describes (for the bench's bookkeeping). */
  toServer!: (buf: ArrayBuffer, T: number) => void;
  /** A message to the server's connection handler (ping, direct). */
  serverMessage!: (m: { type: 'ping'; t0: number; rtt?: number } | { type: 'direct'; slots: number[] }) => void;

  private car: Car;
  private acc = 0;
  private lastFrame = NaN;
  private pacer = new SendPacer();
  private track: RemoteTrack | null = null;
  private solid: OtherCar[] = [];
  private lastS = 0;
  private lastDirectMsg = -Infinity;
  private directSent = '';
  /** True time until which the main thread is busy with the current frame. */
  private busyUntil = 0;
  /** True time each received update describes (bench bookkeeping; never read by the netcode). */
  private trueOf = new WeakMap<CarSnapshot, number>();

  constructor(private readonly sched: Scheduler, private readonly random: () => number, private readonly o: ClientOptions) {
    this.name = o.name;
    this.clock = o.clock;
    this.car = o.car;
    this.inbox = new CarInbox(() => this.local());
    if (o.ideal?.viewerClock) this.inbox.clock.serverTime = (l: number) => o.serverTrue(this.clock.trueAt(l));
    this.trail.push(this.car);
    this.lastS = o.ground.locate(this.car.state.pos.x, this.car.state.pos.z)?.s ?? 0;
  }

  local(): number { return this.clock.local(this.sched.now); }

  /** Joined as `slot`: start the frame loop and the ping timer, as MpClient does on connect. */
  start(slot: number): void {
    this.slot = slot;
    this.lastFrame = this.local() - 1000 / this.o.frames.fps;
    this.frame();
    this.ping();
  }

  private ping(): void {
    this.serverMessage(this.inbox.ping());
    this.syncPeers();
    // Each direct link's round trip, as WebRTC's own probes measure it.
    if (this.p2p && this.sched.now >= this.p2pOpenAt) {
      this.inbox.feed(this.other.slot).observeLinkRtt(this.o.ideal?.linkRtt
        ? this.p2p.meanDelay() + this.other.p2p!.meanDelay() : this.p2p.sampleDelay() + this.other.p2p!.sampleDelay());
    }
    this.sched.at(this.clock.trueAt(this.local() + this.inbox.pingDelayMs), () => this.ping());
  }

  /** Tells the server which cars arrive directly (it stops relaying those), as MpClient.syncPeers. */
  private syncPeers(): void {
    if (!this.p2p) return;
    const direct = this.p2pOpen && this.local() - this.lastDirectMsg < DIRECT_FRESH_MS ? [this.other.slot] : [];
    const key = JSON.stringify(direct);
    if (key !== this.directSent) { this.directSent = key; this.serverMessage({ type: 'direct', slots: direct }); }
  }

  private get p2pOpen(): boolean { return !!this.p2p && this.sched.now >= this.p2pOpenAt; }

  /** Runs a message handler now, or once the main thread is free (onmessage waits for the frame's work). */
  private handle(fn: () => void): void {
    if (this.sched.now < this.busyUntil) this.sched.at(this.busyUntil, fn); else fn();
  }

  pong(t0: number, t: number): void { this.handle(() => this.inbox.pong(t0, t)); }

  /** A server frame (relayed states), with the true time of the state it carries. */
  fromServer(buf: ArrayBuffer, T: number): void {
    this.handle(() => {
      this.inbox.server(buf, this.slot);
      this.tag('server', T);
    });
  }

  /** A state over the direct link. */
  fromPeer(slot: number, buf: ArrayBuffer, T: number): void {
    this.handle(() => {
      this.lastDirectMsg = this.local();
      this.inbox.direct(slot, buf, this.slot);
      this.tag('direct', T);
    });
  }

  private tag(path: 'server' | 'direct', T: number): void {
    const n = this.inbox.cars.get(this.other.slot)?.[path].newest;
    if (n && !this.trueOf.has(n)) this.trueOf.set(n, T);
  }

  /** One rendered frame, as the game's frame(): physics steps, then the multiplayer update. */
  private frame(): void {
    const now = this.local();
    if (this.o.frames.busyMs) this.busyUntil = this.clock.trueAt(now + this.o.frames.busyMs);
    const realDt = Math.min((now - this.lastFrame) / 1000, MAX_FRAME_S);
    this.lastFrame = now;
    this.acc = this.sched.now < (this.o.holdUntil ?? 0) ? 0 : this.acc + realDt;
    const others = this.o.contact ? this.solid.map((o) => ({ pos: { ...o.pos }, rot: { ...o.rot }, vel: o.vel })) : null;
    const car = this.car;
    while (this.acc >= DT) {
      const cmd = { ...idleControls(), ...this.o.driver.drive(car) };
      if (this.sched.now < (this.o.floorUntil ?? 0) && cmd.brake === 0) cmd.throttle = 1;
      car.step(DT, cmd);
      collideWalls(car, this.o.ground);
      if (others?.length) {
        const { x, z } = car.state.pos;
        collideCars(car, others);
        if (car.state.pos.x !== x || car.state.pos.z !== z) this.contacts.push(now - (this.acc - DT) * 1000);
        for (const o of others) { o.pos.x += o.vel.x * DT; o.pos.y += o.vel.y * DT; o.pos.z += o.vel.z * DT; }
      }
      this.acc -= DT;
      this.trail.push(car);
    }
    const stateAt = now - this.acc * 1000;
    this.trail.frameLocal.push(stateAt);
    this.trail.framePhys.push((this.trail.steps - 1) * DT);
    const here = this.o.ground.locate(car.state.pos.x, car.state.pos.z);
    const s = here?.s ?? 0;
    if (s < this.lastS - this.o.ground.length / 2) car.newLap();
    this.lastS = s;

    // MpSession.update: send our car at a steady 60 Hz, stamped with the moment its state describes.
    if (this.inbox.clock.synced && this.pacer.due(now)) {
      // Our own clock at the moment the state describes, as MpSession stamps it.
      const t = this.o.ideal?.senderClock ? this.o.serverTrue(this.clock.trueAt(stateAt)) : stateAt;
      const buf = encodeState(snapshotOf(car.state, s, 0, Math.round(t), false, false));
      const T = this.clock.trueAt(stateAt);
      const send = () => {
        this.toServer(buf, T);
        if (this.p2pOpen) { const to = this.other, from = this.slot; this.p2p!.send(() => to.fromPeer(from, buf, T)); }
      };
      const p = this.o.frames.pipelineMs;
      if (p) this.sched.at(this.clock.trueAt(now + p[0] + this.random() * (p[1] - p[0])), send); else send();
    }
    this.drawOther(now);
    this.sched.at(this.clock.trueAt(now + this.nextInterval()), () => this.frame());
  }

  /** RemoteCars.update for the other car: where it is drawn (and hit) this frame. */
  private drawOther(frameAt: number): void {
    const synced = this.inbox.clock.synced;
    const now = this.inbox.clock.serverTime(frameAt);
    this.solid = [];
    const feed = this.inbox.cars.get(this.other.slot);
    const got = synced && feed ? sampleFeed(feed, now) : null;
    if (!feed || !got) { this.track = null; return; }
    // Both cars are compared at the moment our own car is drawn: the frame time minus one physics step.
    const T = this.clock.trueAt(frameAt - DT * 1000);
    const local = this.local();
    if (silent(feed, local)) { this.views.push({ T, hidden: true } as ViewFrame); return; }
    this.track ??= new RemoteTrack(this.o.ground);
    const { pose, pos, ghost, touchable } = this.track.place(feed, got, local, this.o.contact);
    if (touchable) this.solid.push({ pos: { ...pos }, rot: { ...pose.rot }, vel: { ...pose.vel } });

    // Bench bookkeeping: the same prediction with perfect clocks, and how far off each clock was.
    const newest = got.buf.newest!;
    const Ts = this.trueOf.get(newest) ?? NaN;
    const serverNowTrue = this.o.serverTrue(T);
    const trueAgeMs = serverNowTrue - this.o.serverTrue(Ts);
    const stampErr = newest.t - this.o.serverTrue(Ts);
    const direct = got.buf === feed.direct;
    const ideal = predict(newest, Math.min(MAX_PREDICT_MS, Math.max(0, trueAgeMs)) / 1000).pos;
    this.views.push({
      T, hidden: false, ghost, direct,
      x: pose.pos.x, z: pose.pos.z, tx: got.sample.pos.x, tz: got.sample.pos.z, ix: ideal.x, iz: ideal.z,
      extrapMs: got.sample.extrapolatedMs, capped: got.sample.stale, clockErr: now - serverNowTrue, stampErr, trueAgeMs,
      pathGapMs: direct && this.o.serverStampErr ? stampErr - this.o.serverStampErr(this.other.name) : NaN,
    });
    const every = this.o.traceEveryMs ?? 0;
    if (every > 0 && (!this.trace.length || T - this.trace[this.trace.length - 1].T >= every)) {
      const o = this.other;
      this.trace.push({
        T, viewer: this.name, path: direct ? 'direct' : 'server', x: pose.pos.x, z: pose.pos.z,
        timingMs: now - serverNowTrue - stampErr, clockErr: now - serverNowTrue, stampErr,
        serverStampErr: this.o.serverStampErr?.(o.name) ?? NaN,
        shift: feed.clockShift.shift ?? NaN, target: feed.clockShift.target, linkRtt: feed.linkRtt,
        serverShift: this.o.serverShift?.(o.name) ?? NaN,
        senderClockErr: o.clock.local(T) + o.inbox.clock.offset - serverNowTrue,
      });
    }
  }

  private nextInterval(): number {
    const f = this.o.frames;
    let ms = 1000 / f.fps + (this.random() - 0.5) * (f.jitterMs ?? 0);
    if (f.hitchesPerMin && this.random() < (f.hitchesPerMin * ms) / 60_000) ms += f.hitchMs ?? 100;
    return Math.max(1, ms);
  }

  /** Path switches seen by this client's feed of the other car. */
  get switches(): number { return this.inbox.cars.get(this.other.slot)?.switches ?? 0; }
}
