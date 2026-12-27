// The bench's world: one true timeline (ms) with an event queue, drifting clocks, and lossy links between nodes.

/** Seeded uniform random numbers in [0, 1) (mulberry32), so every run of a scenario is identical. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Events on the true timeline, run in time order (ties in the order they were queued). */
export class Scheduler {
  now = 0;
  private heap: { at: number; seq: number; fn: () => void }[] = [];
  private seq = 0;

  at(at: number, fn: () => void): void {
    const h = this.heap;
    h.push({ at: Math.max(at, this.now), seq: this.seq++, fn });
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(h[i], h[p])) break;
      [h[i], h[p]] = [h[p], h[i]];
      i = p;
    }
  }

  /** Runs events until the queue is empty or the next one is after `end`. */
  run(end: number): void {
    const h = this.heap;
    while (h.length && h[0].at <= end) {
      const top = h[0], last = h.pop()!;
      if (h.length) {
        h[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < h.length && this.less(h[l], h[m])) m = l;
          if (r < h.length && this.less(h[r], h[m])) m = r;
          if (m === i) break;
          [h[i], h[m]] = [h[m], h[i]];
          i = m;
        }
      }
      this.now = top.at;
      top.fn();
    }
    this.now = end;
  }

  private less(a: { at: number; seq: number }, b: { at: number; seq: number }): boolean {
    return a.at < b.at || (a.at === b.at && a.seq < b.seq);
  }
}

/** A node's clock (performance.now on a client, the server's clock): its own zero and rate. */
export interface ClockSpec {
  /** Reading at true time 0, ms. */
  offsetMs: number;
  /** Rate error, parts per million (crystals are typically within +-50). */
  ppm: number;
}

export class NodeClock {
  constructor(readonly spec: ClockSpec) {}
  /** The clock's reading at true time T. */
  local(T: number): number { return this.spec.offsetMs + T * (1 + this.spec.ppm * 1e-6); }
  /** The true time at which the clock reads `l`. */
  trueAt(l: number): number { return (l - this.spec.offsetMs) / (1 + this.spec.ppm * 1e-6); }
}

/** One direction of a network path. */
export interface LinkSpec {
  /** Fixed one-way delay, ms. */
  latencyMs: number;
  /** Extra per-packet delay: uniform in 0..jitterMs, or with `jitterShape` k a gamma of mean jitterMs. */
  jitterMs?: number;
  /** Gamma shape (integer 1-4): few packets near the floor and a long upper tail, as on Wi-Fi and mobile links. */
  jitterShape?: number;
  /** Average share of packets lost, 0..1. */
  loss?: number;
  /** Mean length of a loss burst, packets (1: independent losses). */
  burst?: number;
}

/** A node's stalls (Wi-Fi scan, a full buffer): every link through it freezes together, then delivers at once. */
export class Stalls {
  private list: { from: number; to: number }[] = [];
  private scan = 0;

  constructor(private readonly perMin: number, private readonly ms: number, private readonly random: () => number) {}

  /** When a packet due at `at` gets through: past the end of every stall it lands in (they can overlap). */
  release(at: number, now: number): number {
    while (this.scan < at + 60_000) {
      this.scan += (-Math.log(1 - this.random()) * 60_000) / this.perMin;
      this.list.push({ from: this.scan, to: this.scan + this.ms });
    }
    while (this.list.length && this.list[0].to < now - 1000) this.list.shift();
    for (const s of this.list) if (at >= s.from && at < s.to) at = s.to; // sorted by start, so chains resolve in one pass
    return at;
  }
}

/** A link direction: 'tcp' (WebSocket) resends losses with head-of-line blocking, 'udp' (WebRTC) drops and reorders. */
export class Link {
  private lastArrival = 0;
  private bad = false;
  /** True-time windows when the path is down (a direct link failing): everything sent is lost. */
  readonly outages: { from: number; to: number }[] = [];
  sent = 0;
  lost = 0;

  constructor(
    readonly spec: LinkSpec, readonly kind: 'tcp' | 'udp', private readonly sched: Scheduler, private readonly random: () => number,
    /** Stalls of the nodes at either end. */
    private readonly stalls: Stalls[] = [],
  ) {}

  /** One packet's trip time if it went now, ms (as a round-trip probe would see it). */
  sampleDelay(): number {
    const j = this.spec.jitterMs ?? 0, k = Math.round(this.spec.jitterShape ?? 0);
    if (k < 1) return this.spec.latencyMs + this.random() * j;
    let g = 0;
    for (let i = 0; i < k; i++) g -= Math.log(1 - this.random());
    return this.spec.latencyMs + (g * j) / k;
  }

  /** Mean trip time, ms. */
  meanDelay(): number { return this.spec.latencyMs + (this.spec.jitterMs ?? 0) * (Math.round(this.spec.jitterShape ?? 0) >= 1 ? 1 : 0.5); }

  down(T: number): boolean { return this.outages.some((o) => T >= o.from && T < o.to); }

  send(deliver: () => void): void {
    const T = this.sched.now;
    this.sent++;
    if (this.down(T)) { this.lost++; return; }
    let at = T + this.sampleDelay();
    if (this.lose()) {
      this.lost++;
      if (this.kind === 'udp') return;
      at += 2 * this.spec.latencyMs + 40; // resent after the duplicate acks of the next few packets
    }
    at = this.afterStalls(at);
    if (this.kind === 'tcp') at = this.lastArrival = Math.max(at, this.lastArrival);
    this.sched.at(at, deliver);
  }

  /** Gilbert-Elliott: losses come in bursts of mean length `burst`, `loss` of the time. */
  private lose(): boolean {
    const p = this.spec.loss ?? 0;
    if (p <= 0) return false;
    const b = Math.max(1, this.spec.burst ?? 1);
    if (this.bad) this.bad = this.random() >= 1 / b;
    else this.bad = this.random() < p / (b * (1 - p));
    return this.bad;
  }

  /** Packets arriving during a stall (at either end) are held until no stall covers them. */
  private afterStalls(at: number): number {
    for (let prev = NaN; prev !== at;) {
      prev = at;
      for (const s of this.stalls) at = s.release(at, this.sched.now);
    }
    return at;
  }
}
