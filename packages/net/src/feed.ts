// One remote car's updates, over the server and over a direct link: path choice and direct-link clock mapping.
import { SnapshotBuffer } from './interp';
import { ClockShift } from './shift';
import type { CarSnapshot } from './snapshot';

/** The other path must be this much newer (ms of data) before the drawn path switches. */
const SWITCH_MARGIN_MS = 30;

/** One remote car's updates: over the server and directly. */
export class RemoteFeed {
  readonly server = new SnapshotBuffer();
  readonly direct = new SnapshotBuffer();
  /** When the latest update arrived (local ms), any path: staleness by arrival, not the sender's clock. */
  arrived = -Infinity;
  /** Maps the sender's stamps on the direct link onto our clock (same estimator as the server's re-stamping). */
  readonly clockShift = new ClockShift();

  private chosen: 'direct' | 'server' = 'server';
  /** Times the drawn path changed (debug readout: should stay near zero once a direct link is up). */
  switches = 0;

  /** `local`: the local clock, ms (performance.now in the game; simulated in the net bench). */
  constructor(private readonly local: () => number = () => performance.now()) {}

  /**
   * The path to draw from: whichever has the newest data, never by arrival. Once a direct link is up the server stops
   * relaying this car, so its copy goes stale: during a link outage the car stays on its last direct update (and goes
   * stale) until the server's copy is actually newer. A switch needs the other path ahead by a margin, so the two never
   * alternate.
   */
  get source(): 'direct' | 'server' {
    const d = this.direct.newest?.t ?? -Infinity, s = this.server.newest?.t ?? -Infinity;
    const want = this.chosen === 'direct' ? (s > d + SWITCH_MARGIN_MS ? 'server' : 'direct') : (d > s + SWITCH_MARGIN_MS ? 'direct' : 'server');
    if (want !== this.chosen) { this.chosen = want; this.switches++; }
    return this.chosen;
  }
  get buffer(): SnapshotBuffer { return this[this.source]; }

  take(path: 'server' | 'direct', snap: CarSnapshot): void {
    this[path].push(snap);
    this.arrived = this.local();
  }

  /** A round-trip reading of the direct link, ms (WebRTC stats, one per ping): only the fastest lately is used. */
  observeLinkRtt(rtt: number): void { this.clockShift.observeRtt(this.local(), rtt); }

  /** The direct link's round trip in use, ms (fastest lately). */
  get linkRtt(): number { return this.clockShift.rtt; }

  /** The sender's stamp on the direct link, on our clock at the moment it describes. Glides, so nothing jumps. */
  mapDirect(t: number, now: number): number { return Math.round(this.clockShift.map(t, now)); }
}
