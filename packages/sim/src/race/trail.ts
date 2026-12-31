// Where the player's last accident happened: the last place they were still in control. The reset key puts them back there, never
// further on: sliding on past the crash, or across the inside of a corner, must not win any road.
export interface Place { s: number; d: number; progress: number }

const OVER_IT = 2.5; // s of driving in control after which an accident is behind them

export class Trail {
  private good: Place | null = null;
  private crash: Place | null = null;
  private calm = 0;

  /** One physics step. `fine`: on the road, pointing the right way and not hitting anything. */
  note(at: Place, fine: boolean, dt: number): void {
    if (!fine) { this.calm = 0; this.crash ??= this.good ?? { ...at }; return; }
    this.calm += dt;
    if (this.calm > OVER_IT) this.crash = null;
    if (!this.crash) this.good = { s: at.s, d: at.d, progress: at.progress };
  }

  /** Where to start again from: the accident, or where they are when there was none, or when they have got back behind it. */
  back(now: Place): Place { return this.crash && this.crash.progress < now.progress ? this.crash : now; }

  /** Put back on the road at `at`: that one is dealt with. */
  clear(at: Place): void { this.good = { ...at }; this.crash = null; this.calm = OVER_IT; }
}
