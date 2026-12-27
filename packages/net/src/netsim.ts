// Lag simulator for testing: delays every message by a base latency plus jitter, and drops a share of the
// unreliable ones (car states). Reliable messages keep their order, as over a real WebSocket.
// In the game: ?netsim=LATENCY,LOSS[,JITTER], e.g. ?netsim=150,5 adds 150 ms each way (300 ms more ping), 5 % loss.

export interface NetSim {
  /** Extra one-way delay, ms. */
  latencyMs: number;
  /** Spread around the latency, ms (each message gets latency +- jitter / 2). */
  jitterMs: number;
  /** Share of car states dropped, 0..1. */
  loss: number;
}

/** Parses "150,5" or "150,5,40" (latency ms, loss %, jitter ms); jitter defaults to a quarter of the latency. */
export function parseNetSim(text: string | null | undefined): NetSim | null {
  if (!text) return null;
  const [l, p, j] = text.split(',').map(Number);
  if (!Number.isFinite(l) || l < 0) return null;
  const loss = Number.isFinite(p) ? Math.min(100, Math.max(0, p)) / 100 : 0;
  return { latencyMs: l, jitterMs: Number.isFinite(j) && j >= 0 ? j : l / 4, loss };
}

export type Schedule = (fn: () => void, ms: number) => void;

/** One direction of a simulated link. */
export class LagLine {
  private lastReliable = 0;

  constructor(
    readonly sim: NetSim,
    private readonly now: () => number = () => performance.now(),
    private readonly schedule: Schedule = (fn, ms) => { setTimeout(fn, ms); },
    private readonly random: () => number = Math.random,
  ) {}

  /** Delivers after the simulated delay. Unreliable messages may be dropped or overtake each other. */
  send(deliver: () => void, reliable: boolean): void {
    if (!reliable && this.random() < this.sim.loss) return;
    const t = this.now();
    let at = t + Math.max(0, this.sim.latencyMs + (this.random() - 0.5) * this.sim.jitterMs);
    if (reliable) at = this.lastReliable = Math.max(at, this.lastReliable);
    this.schedule(deliver, at - t);
  }
}
