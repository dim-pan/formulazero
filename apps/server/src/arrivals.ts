// Drivers arriving in public rooms: how long a driver waiting alone can expect before the next one joins.

/** Arrivals counted over this long, ms. */
export const ARRIVAL_WINDOW_MS = 60 * 60_000;
/** No estimate until the server has seen this much (a fresh deploy knows nothing yet), ms. */
export const MIN_HISTORY_MS = 10 * 60_000;

export class Arrivals {
  /** Each driver's latest arrival, so reloads and room hops in the window count once. */
  private last = new Map<string, number>();
  private readonly since: number;

  constructor(private readonly now: () => number) { this.since = now(); }

  add(userId: string): void {
    const t = this.now();
    this.prune(t);
    if (!this.last.has(userId)) this.last.set(userId, t);
  }

  /** Average gap between drivers arriving recently, s; null while the history is too short. */
  waitS(): number | null {
    const t = this.now();
    const span = Math.min(ARRIVAL_WINDOW_MS, t - this.since);
    if (span < MIN_HISTORY_MS) return null;
    this.prune(t);
    return Math.round(span / Math.max(this.last.size, 0.5) / 1000); // none yet: at least twice the span
  }

  private prune(t: number): void {
    for (const [id, at] of this.last) if (t - at > ARRIVAL_WINDOW_MS) this.last.delete(id);
  }
}
