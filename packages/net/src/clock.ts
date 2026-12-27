// Estimates the server clock from ping/pong samples: trusts the lowest-RTT samples, slews small changes.

interface Sample { offset: number; rtt: number }

export class ClockSync {
  private samples: Sample[] = [];
  private current: number | null = null;
  rtt = 0;
  private slowRun = 0;

  constructor(private readonly window = 16) {}

  /** t0, t1: local send and receive times; tServer: the server's time when it replied (all ms). */
  add(t0: number, tServer: number, t1: number): void {
    const rtt = Math.max(0, t1 - t0);
    this.samples.push({ offset: tServer + rtt / 2 - t1, rtt });
    if (this.samples.length > this.window) this.samples.shift();
    // Median offset of the faster half: queueing delay only ever adds to RTT, so fast samples are the honest ones.
    // A ping far slower than usual (a stall, a busy frame) says little about the clock: skip it once warmed up.
    const byRtt = [...this.samples].sort((a, b) => a.rtt - b.rtt);
    const typical = byRtt[byRtt.length >> 1].rtt;
    // Three slow ones in a row are the new normal (a worse connection), so they count again.
    const slow = this.samples.length >= 4 && rtt > typical * 2 + 20;
    this.slowRun = slow ? this.slowRun + 1 : 0;
    if (slow && this.slowRun < 3) { this.samples.pop(); return; }
    const fast = byRtt.slice(0, Math.max(1, Math.ceil(byRtt.length / 2)));
    const offsets = fast.map((s) => s.offset).sort((a, b) => a - b);
    const target = offsets[offsets.length >> 1];
    this.rtt = fast[fast.length >> 1].rtt;
    // Until the window is full (fast pings, a few seconds after joining) follow the estimate: one slow first ping
    // must not leave the clock off for minutes. After that, slew gently: every remote car moves with this offset.
    if (this.current === null || !this.warm || Math.abs(target - this.current) > 250) this.current = target;
    else this.current += (target - this.current) * 0.05;
  }

  /** The sample window is full: ping at the normal rate, and slew instead of following. */
  get warm(): boolean { return this.samples.length >= this.window; }

  get synced(): boolean { return this.current !== null; }
  get offset(): number { return this.current ?? 0; }
  /** Server time now, from a local clock reading. */
  serverTime(local: number): number { return local + this.offset; }
}
