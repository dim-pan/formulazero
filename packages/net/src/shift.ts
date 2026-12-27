// Maps a sender's update stamps onto our clock: the fastest stamp-to-arrival gap is the fastest one-way trip plus the
// clock difference; half the fastest round trip takes the trip back out. Used by the server (re-stamping) and by
// each game for direct links, so both paths agree.

/** Fastest-gap window: long, so its minimum rarely moves; clock drift over it is a fraction of a millisecond. */
export const SHIFT_WINDOW_MS = 15_000;
/** Round-trip samples kept (one per ping, every 2 s): the fastest of the last minute, not the latest reading. */
export const RTT_WINDOW_MS = 60_000;
/** The shift slides at most this fast (ms per ms): 4 ms/s is 30 cm/s at 80 m/s, too slow to read as a surge. */
export const SHIFT_GLIDE = 0.004;
/** A target this far off is a different clock (first update, reload): take it at once. */
const SNAP_MS = 1000;
/** For this long after the first update the shift follows its target (the fastest gaps and first round trip arrive). */
const WARMUP_MS = 5000;

/** Sliding-window minimum (monotonic queue): O(1) amortised per sample. */
class WindowMin {
  private q: { at: number; v: number }[] = [];
  constructor(private readonly windowMs: number) {}
  add(at: number, v: number): void {
    while (this.q.length && this.q[this.q.length - 1].v >= v) this.q.pop();
    this.q.push({ at, v });
    while (this.q[0].at < at - this.windowMs) this.q.shift();
  }
  get min(): number { return this.q.length ? this.q[0].v : NaN; }
}

export class ClockShift {
  private gaps = new WindowMin(SHIFT_WINDOW_MS);
  private rtts = new WindowMin(RTT_WINDOW_MS);
  private lastAt = 0;
  /** The sender's latest stamp: one far behind it means their clock restarted (a page reload). */
  private lastT: number | null = null;
  private firstAt: number | null = null;
  /** The first round trip just arrived: the target moved by half of it, so take it at once. */
  private resnap = false;
  /** Offset added to the sender's stamps, ms; null before the first update. */
  shift: number | null = null;

  /** A round-trip measurement to the sender, ms, taken at `at` (our ms). */
  observeRtt(at: number, rtt: number): void {
    if (!(Number.isFinite(rtt) && rtt > 0)) return;
    if (!Number.isFinite(this.rtts.min)) this.resnap = true;
    this.rtts.add(at, rtt);
  }

  /** Fastest round trip lately, ms (0 until measured). */
  get rtt(): number { return Number.isFinite(this.rtts.min) ? this.rtts.min : 0; }

  /** Where the shift is heading: fastest gap lately minus half the fastest round trip. */
  get target(): number { return this.gaps.min - this.rtt / 2; }

  /** An update stamped `t` (sender's clock) arriving at `now` (ours): its stamp on our clock. */
  map(t: number, now: number): number {
    // A restarted clock (reload): the old fastest gap would map every new stamp far into the past for a whole window.
    if (this.lastT !== null && t < this.lastT - SNAP_MS) { this.gaps = new WindowMin(SHIFT_WINDOW_MS); this.shift = null; this.firstAt = null; }
    this.lastT = t;
    this.gaps.add(now, now - t);
    const target = this.target;
    const dt = this.lastAt ? now - this.lastAt : 0;
    this.lastAt = now;
    this.firstAt ??= now;
    const follow = this.shift === null || this.resnap || now - this.firstAt < WARMUP_MS || Math.abs(target - this.shift) > SNAP_MS;
    this.resnap = false;
    const step = dt * SHIFT_GLIDE;
    this.shift = follow ? target : this.shift! + Math.max(-step, Math.min(step, target - this.shift!));
    return t + this.shift;
  }
}
