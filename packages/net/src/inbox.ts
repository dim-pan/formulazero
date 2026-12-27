// A client's receive side: clock sync and every other car's feed, fed by server frames and direct links.
import { ClockSync } from './clock';
import { RemoteFeed } from './feed';
import { decodeBinary, type ClientMessage } from './messages';

/** Clock-sync ping interval, ms, and the faster one while the clock warms up (16 samples in about 4 s). */
export const PING_MS = 2000;
export const WARMUP_PING_MS = 250;

export class CarInbox {
  readonly clock = new ClockSync();
  /** Each other car, by slot: its updates over the server and over a direct link. */
  readonly cars = new Map<number, RemoteFeed>();

  /** `local`: the local clock, ms (performance.now in the game; simulated in the net bench). */
  constructor(private readonly local: () => number = () => performance.now()) {}

  /** Server time now, ms. */
  serverNow(): number { return this.clock.serverTime(this.local()); }

  /** Delay to the next clock-sync ping, ms: fast until the clock has a full window of samples, then every 2 s. */
  get pingDelayMs(): number { return this.clock.warm ? PING_MS : WARMUP_PING_MS; }

  /** A clock-sync ping for the server (with our round trip once known, for its re-stamping). */
  ping(): Extract<ClientMessage, { type: 'ping' }> {
    return { type: 'ping', t0: this.local(), ...(this.clock.synced ? { rtt: Math.round(this.clock.rtt) } : {}) };
  }

  pong(t0: number, t: number): void { this.clock.add(t0, t, this.local()); }

  /** A binary frame from the server. Server updates are already on the server's clock (it re-stamps them). */
  server(data: ArrayBuffer, you: number | null): void {
    const m = decodeBinary(data);
    if (m?.type !== 'snap') return;
    for (const { slot, snap } of m.cars) if (slot !== you) this.feed(slot).take('server', snap);
  }

  /** A car's update over its direct link: stamped by its own clock, mapped onto ours by the fastest arrival seen. */
  direct(slot: number, data: ArrayBuffer, you: number | null): void {
    const m = decodeBinary(data);
    if (m?.type !== 'state' || slot === you) return;
    const f = this.feed(slot);
    f.take('direct', { ...m.snap, t: f.mapDirect(m.snap.t, this.serverNow()) });
  }

  feed(slot: number): RemoteFeed {
    let f = this.cars.get(slot);
    if (!f) this.cars.set(slot, (f = new RemoteFeed(this.local)));
    return f;
  }
}
