// Keeps the rivals with the player. Each one is told where to be, some seconds ahead of the player or behind, and rides quicker or
// slower to get there: within its level's limits, on the same machine, so it never gains by anything but riding. The places
// change every so often, and when a rival has fought its way past the player (hunt.ts). Far ahead they wait; at the end they all go
// for the flag.
import { clamp, smooth01 } from '../math';
import type { LevelSpec } from './levels';

const PLACES: Record<number, readonly number[]> = { 2: [0.7, -0.6], 4: [1.4, 0.6, -0.5, -1.3] }; // s ahead of the player
const LOOSE = 0.25; // s either way
const SWAP: readonly [number, number] = [12, 25]; // s between two of them changing places
const ACROSS = 0.5; // share of the swaps that are across the player
const RETRY = 1.5; // s until it looks again for two that can
const PULL = 0.06, TRIM = 0.008; // pace per second out of place, and per second of that
const BURST = 0.06, CLOSED_UP = 0.35; // extra pace of one going for the player's place or closing up for it (until this near, s), within its level's quickest
const YIELD = 0.07; // pace off for one that is ahead of the player but belongs behind: back there it can attack again
const FINISH_SPREAD = 0.35; // s between the wanted places at the flag, front to back
const SETTLE = 6; // s after the start before anyone rides to a place
const FAR = 15; // s beyond the longest wait where they all but stop
const OWN_SPREAD = 0.01; // pace between one rival that races for itself and the next, so that they are not all alike
const WAITING = 0.6; // share of full speed while the player is down or getting going again

export class Pack {
  /** Seconds ahead of the player each rival wants to be. */
  readonly want: number[];
  private trim: number[];
  private swapAt: number;

  constructor(private spec: LevelSpec, count: number, private rnd: () => number) {
    const places = PLACES[count] ?? Array.from({ length: count }, (_, i) => 1.4 - (2.8 * i) / Math.max(1, count - 1));
    this.want = places.map((p) => p + (rnd() * 2 - 1) * LOOSE);
    this.trim = places.map(() => 0);
    this.swapAt = SETTLE + this.between(SWAP);
  }

  private between([a, b]: readonly [number, number]): number { return a + (b - a) * this.rnd(); }

  /** Rival i has got past: it takes the place just ahead of the player, from whoever had it. */
  take(i: number): void {
    let k = i;
    this.want.forEach((w, j) => { if (w > 0 && (this.want[k] <= 0 || w < this.want[k])) k = j; });
    [this.want[i], this.want[k]] = [this.want[k], this.want[i]];
  }

  /** Rival i, `gap` s ahead of the player, is on its way back behind them: it does not fight for the place. */
  yields(i: number, gap: number): boolean { return !this.spec.own && this.want[i] < 0 && gap > 0; }

  /** Now and then two neighbours in the order trade places: ahead of the player, behind, or either side of them. */
  update(t: number, keep: (k: number) => boolean = () => false): void {
    if (t < this.swapAt) return;
    this.swapAt = t + this.between(SWAP);
    const order = this.want.map((_, i) => i).sort((a, b) => this.want[b] - this.want[a]);
    // Half of the time the two either side of the player, so that everyone gets to chase them and to be chased.
    const behind = order.findIndex((i) => this.want[i] < 0), any = Math.floor(this.rnd() * (order.length - 1)), k = this.rnd() < ACROSS && behind > 0 ? behind - 1 : any, a = order[k], b = order[k + 1];
    if (keep(a) || keep(b)) { this.swapAt = t + RETRY; return; } // one of them is busy: soon, or the order never changes
    [this.want[a], this.want[b]] = [this.want[b], this.want[a]];
  }

  /**
   * How rival i rides now. `gap`: seconds it is ahead of the player; `t`: race time; `left`: share of the last lap still to go
   * (1 or more before it); `down`: the player has crashed or is getting going again;
   * `aim`: where it goes instead of its place while it hunts the player (hunt.ts).
   */
  ride(i: number, gap: number, t: number, left: number, down: boolean, dt: number, aim: number | null = null): { pace: number; cruise: number } {
    const { spec } = this, [slow, quick] = spec.pace;
    if (t < SETTLE) return { pace: spec.start, cruise: 1 };
    if (spec.own) return { pace: quick - OWN_SPREAD * i, cruise: 1 };
    const rank = this.want.filter((w) => w > this.want[i]).length, last = (this.want.length - 1) / 2;
    const flag = spec.finish + (last - rank) * (FINISH_SPREAD / Math.max(last, 0.5)) * 0.5;
    const place = aim ?? this.want[i], want = place + (Math.max(flag, aim ?? -Infinity) - place) * smooth01((0.7 - left) / 0.3);
    const off = clamp(want - gap, -6, 6);
    this.trim[i] = clamp(this.trim[i] + (down ? 0 : TRIM * off * dt), slow - spec.start, quick - spec.start);
    const [from, to, least] = spec.wait;
    let cruise = 1 - (1 - least) * smooth01((gap - from) / (to - from));
    cruise *= 1 - 0.6 * smooth01((gap - to) / FAR); // the player is stuck, or has gone to make tea: next to nothing
    if (down && gap > 0.4) cruise = Math.min(cruise, WAITING);
    return { pace: clamp(spec.start + this.trim[i] + PULL * off + (aim !== null && (aim > 0 || gap < -CLOSED_UP) ? BURST : 0) - (aim === null && left > 0.7 && this.yields(i, gap) ? YIELD : 0), slow, quick), cruise };
  }
}
