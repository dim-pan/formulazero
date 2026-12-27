// Whether a remote car's drawn position is trusted enough to collide with.

/** A car just seen, or just corrected by more than DOUBT_M, can't be touched for this long: its position is a guess. */
export const DOUBT_MS = 400;
/** A correction this big (m) means the drawn car was about a car-width off. */
export const DOUBT_M = 1;

export class ContactTrust {
  private doubtUntil: number | null = null;

  /**
   * Once a frame. `local`: local ms; `fresh`: a new update arrived; `correction`: how far it moved the prediction (m);
   * `stale`: predicted past the cap. True when the car can be hit this frame.
   */
  update(local: number, fresh: boolean, correction: number, stale: boolean): boolean {
    if (this.doubtUntil === null || (fresh && correction > DOUBT_M)) this.doubtUntil = local + DOUBT_MS;
    return !stale && local >= this.doubtUntil;
  }
}
