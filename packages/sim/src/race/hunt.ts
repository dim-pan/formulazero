// Rivals go after the player. Nobody has a fixed part: any rival that catches the player closes up into the slipstream (stalk), and from
// there pulls out and goes for the place (strike). Whether it works or not it then gives it a rest, and the next one has a go. A rival
// with more left in its battery than the player does not wait for its turn: it goes on the next straight. How a stalker and a striker
// ride is in rider.ts; how often they try is the level's. Game balance, all of it.
import type { LevelSpec } from './levels';

export type Hunt = 'stalk' | 'strike' | null;

const FROM = 6; // s after the start
const REACH = 1.8; // s behind the player from which a rival takes up the hunt
const NEAR = -0.2, PAST = 0.6; // s ahead of the player a stalker and a striker aim to be
const IN_TOW = 0.4; // s in the player's slipstream before it strikes
const PATIENCE = 6; // s of stalking before it strikes anyway
const STRIKES_FROM = -0.6; // s ahead of the player: further back it closes up first
const STRIKE = 11, LONGEST = 28, CLOSE = -0.45; // s before it gives the attempt up, s while it is this close, and s ahead that counts as close
const DONE = 0.2; // s ahead at which the pass is made
const AT_IT = -1; // s ahead of the player from which its power counts on them
const BEATEN = -0.03, LETS_GO = 2.5; // s ahead of the player and further back, and for this long, with nothing left: it lets go

/** What a rival has for an attack: which straight it is at the start of, if there is time on it for a try (`straight`: any number that is another on the next one),
 *  enough charge, how much more of it than the player, whether that gets it past before
 *  the next corner, whether there is nothing left, and how much of the way past its speed now takes it before that corner (1: all of it). */
export interface Means { fit: boolean; edge: number; able: boolean; dry: boolean; run?: number; straight?: number | null }
const ABLE: Means = { fit: true, edge: 0, able: true, dry: false };

export class Hunts {
  readonly now: Hunt[];
  private since: number[];
  private rest: number[];
  private towed: number[];
  private empty: number[];
  private judged: (number | null)[]; // the last straight it made up its mind about

  constructor(private spec: LevelSpec['hunt'], private count: number, private rnd: () => number) {
    this.now = Array.from({ length: count }, () => null);
    this.since = this.now.map(() => 0);
    this.rest = this.now.map((_, i) => FROM + i);
    this.towed = this.now.map(() => 0);
    this.empty = this.now.map(() => 0);
    this.judged = this.now.map(() => null);
  }

  private to(i: number, hunt: Hunt, t: number): void { this.now[i] = hunt; this.since[i] = t; this.towed[i] = this.empty[i] = 0; }
  private stop(i: number, t: number): void { const [a, b] = this.spec.rest; this.to(i, null, t); this.rest[i] = t + a + (b - a) * this.rnd(); }

  /**
   * Rival i at race time t, `gap` s ahead of the player. `inTow`: in the player's slipstream; `off`: nothing to hunt (the player is down, or
   * someone is home). Returns where it now aims to be, s ahead of the player, or null to keep its place in the pack; calls `passed` when it has got by.
   */
  update(i: number, t: number, gap: number, inTow: boolean, off: boolean, dt: number, passed: () => void, { fit, edge, able, dry, run = 0, straight = null }: Means = ABLE): number | null {
    if (off) { if (this.now[i]) this.stop(i, t); return null; }
    const half = Math.ceil(this.count / 2);
    if (this.now[i] !== 'strike' && t > FROM && ((fit && able && edge > this.spec.edge) || (run > 1 + this.spec.edge && t >= this.rest[i])) && gap < 0 && gap > AT_IT && this.now.filter((x) => x === 'strike').length < half) this.to(i, 'strike', t); // it has more left than they do, or comes out of their slipstream much quicker: now
    // Right behind them at the start of a straight: go for it, there and then, whatever is in the battery. That is what the slipstream is for.
    if (this.now[i] !== 'strike' && t > FROM && straight !== null && straight !== this.judged[i] && t >= this.rest[i] && gap < 0 && gap > AT_IT && this.now.filter((x) => x === 'strike').length < half) {
      this.judged[i] = straight;
      if (this.rnd() < this.spec.dares) this.to(i, 'strike', t);
    }
    if (!this.now[i]) {
      // Half the rivals at a time: the others race on, or there would be nobody left to chase, and three round one car end in a crash.
      if (!fit || t < this.rest[i] || gap >= 0 || gap < -REACH || this.now.filter(Boolean).length >= half) return null;
      this.to(i, 'stalk', t);
    }
    if (this.now[i] === 'stalk') {
      if (gap > DONE || gap < -1.5 * REACH) { this.stop(i, t); return null; }
      if (inTow) this.towed[i] += dt;
      if (t > this.since[i] + 3 * PATIENCE) this.stop(i, t); // it cannot get there: someone else's turn
      else if (gap > STRIKES_FROM && (this.towed[i] > IN_TOW || t > this.since[i] + PATIENCE) && (able || t > this.since[i] + 2 * PATIENCE)) { // on a straight that is long enough, or else where it can
        if (this.rnd() < this.spec.dares) this.to(i, 'strike', t); else this.stop(i, t);
      }
      return NEAR;
    }
    if (gap > DONE) { passed(); this.stop(i, t); return null; }
    this.empty[i] = dry && gap < BEATEN ? this.empty[i] + dt : 0;
    if (this.empty[i] > LETS_GO || t > this.since[i] + (gap > CLOSE ? LONGEST : STRIKE)) { this.stop(i, t); return null; }
    return PAST;
  }
}
