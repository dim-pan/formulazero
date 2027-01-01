// The slipstream hold: while the player wants it, the game steers their machine in line behind the racer ahead, until they steer
// themselves. It only steers: the pedals are the player's alone, and it never takes any throttle off them, whatever the one ahead does.
// Who does not keep up drops out of the slipstream, and the hold ends. Who stays on the throttle gains, as the slipstream makes them
// quicker than the one ahead: having caught them, or when they slow down, it moves out beside them and the player goes by.
// It works on straights only: the turns are the player's to take (botRace.ts ends it before one, `toTurn`; straights.ts knows where they are).
import type { Car } from '../car';
import { footprint } from '../contact';
import { clamp } from '../math';
import type { TrackGround } from '../track/ground';
import type { RaceDriver } from '../track/raceDriver';
import { nextCorner, type Corner } from './corners';
import type { Seen } from './rider';
import { FROM } from './tow';

/** A rival as the hold sees it. */
export interface Mark extends Seen { id: number }

// Game choices, tuned on follower.test.ts.
const RANGE = 70; // m, nose to tail: how near the one ahead must be to take hold, and for the meter to show
const KEEPS = 1.2; // times that before it is lost
const CLOSE = 1.2; // m it leaves behind the one ahead as it moves out
const ROOM = 0.7; // m to whoever is alongside
const EDGE = 0.9; // m the machine's middle stays inside the white line when it leaves the racing line
const SWERVE = 4; // m/s across the road at most: a little more than the rivals (rider.ts), to stay with them
// Going by: it stays in the slipstream until it must move out to miss the one ahead, as that is where it gains.
const BESIDE = 0.9, CLEARS = 0.45; // m between the two as it goes by, and m that will do to be past their back
const LAG = 0.9, SPARE = 0.6; // s the machine trails the way it is steered, and m it moves out before it must: any later and it runs into them
const HURRY = 1.8; // times SWERVE, when the one ahead slows so suddenly that it would run into them
const SETTLES = 1; // s it stays with the side it chose
const GAINS = 0.3; // m/s it must be quicker by
const MOVES = 1; // m/s across the road from which the one ahead is on its way to a side: it takes the other
const FORESEES = 0.8, FORESEES_MOST = 2.5; // s ahead, and m at most, that it reads where they are moving to as it goes by
const LOOKS_ON = 3; // s of road ahead that must have room for the two of them
const TUCKS_IN = 6; // m behind them, and no longer quicker: it gives the move up
const CUT_IN = 0.15, PAST = 1; // s ahead of the one it passed before it moves in front of them, and m clear of their nose that make a pass
const BENDING = 0.6, FLAT = 1 / 500; // share of SWERVE left in a bend tighter than this, 1/m
const READS = 0.5, READS_MOST = 1.5; // s ahead, and m at most, that it reads where the one ahead is moving across to
const THINK = 1 / 40; // s between looks around

export class Follower {
  /** Nobody is left to follow: it steers on for the moment it takes to hand over. */
  lost = false;
  /** Because the player has gone by the last one there was. */
  past = false;
  private readonly driver: RaceDriver;
  private readonly long: number;
  private readonly wide: number;
  private lane: number; // m to the right of the racing line: where it is heading
  private hurry = false; // no time to move out at leisure
  private last: { o: number; side: number } | null = null; // where the one ahead was across the road
  private drift = 0; // m/s it moves to the right
  private lookIn = 0;
  private after: number | null = null; // the id of the one it follows
  private out: 1 | -1 | 0 = 0; // the side it goes by them on: 1 right, -1 left, 0 in line behind
  private since = Infinity; // s since that changed

  /** `side`: m to the right of the racing line the machine is now. */
  constructor(base: RaceDriver, private readonly car: Car, private readonly ground: TrackGround, private side: number, private readonly corners: readonly Corner[], private readonly toTurn: () => number) {
    const f = footprint(car.params);
    this.long = f.front - f.rear;
    this.wide = 2 * f.half;
    this.lane = side;
    this.driver = base.copy();
    this.driver.shift = (s) => this.inside(s, this.side);
  }

  /** The nearest racer still up in front of lap distance `s`, and the m between them, nose to tail; null when nobody is within `most` m. */
  private static ahead(s: number, others: readonly Mark[], long: number, lap: number, most: number): { o: Mark; gap: number } | null {
    let best: { o: Mark; gap: number } | null = null;
    for (const o of others) {
      const ds = (((o.s - s) % lap) + lap) % lap, gap = ds - long;
      if (!o.down && ds > 0.5 * long && gap < (best?.gap ?? most)) best = { o, gap };
    }
    return best;
  }

  /** Whether a slipstream could be held from here: someone near enough ahead, and quick enough to leave one. */
  static within(s: number, others: readonly Mark[], long: number, lap: number): boolean {
    const near = Follower.ahead(s, others, long, lap, RANGE)?.o;
    return !!near && near.v > FROM;
  }

  /** `side` m off the line at s, kept on the road. */
  private inside(s: number, side: number): number {
    const D = this.ground.data, n = this.ground.n, i = ((Math.round(s / D.step) % n) + n) % n, line = this.driver.offset[i], w = Math.max(0, D.halfWidth[i] - EDGE);
    return clamp(line + side, Math.min(-w, line), Math.max(w, line)) - line;
  }

  /** m/s it can move across the road at s. */
  private across(s: number): number { return Math.abs(this.driver.bendAt(s)) > FLAT ? SWERVE * BENDING : SWERVE; }

  /** Whether there is a way by the one ahead, `gap` m on, on their side `k` (1: right) for the next `seconds`: road, and nobody on it. `short`: m of road it may lack. */
  private fits(k: number, s: number, v: number, mark: Mark, others: readonly Mark[], seconds: number, short = 0): boolean {
    const L = this.ground.length, beside = k * (this.wide + BESIDE), moves = Math.abs(this.drift) > MOVES, line = (at: number) => this.driver.offset[((Math.round(at / this.ground.data.step) % this.ground.n) + this.ground.n) % this.ground.n];
    for (let t = 0; t <= seconds; t += 0.5) { // they ride on along the line as they do, or, leaving it, where they are on the road
      const at = s + v * t, lane = mark.side + (moves ? line(mark.s) - line(at) : 0) + beside;
      if (Math.abs(this.inside(at, lane) - lane) > BESIDE - CLEARS + short) return false;
    }
    return !others.some((o) => {
      const ahead = (((o.s - s) % L) + L) % L, ds = ahead > L / 2 ? ahead - L : ahead;
      if (o === mark || Math.abs(o.side - mark.side - beside) >= this.wide + CLEARS) return false;
      return ds > 0 ? ds - this.long < Math.max(2, (v - o.v) * seconds) : -ds - this.long < Math.max(1, (o.v - v) * 1.5);
    });
  }

  /** The side to go by the one ahead on, or 0 to stay behind them. `left`: s to the brakes; `inside`: which side that corner's is. */
  private way(s: number, real: number, v: number, mark: Mark, gap: number, left: number, inside: 1 | -1, others: readonly Mark[]): 1 | -1 | 0 {
    const over = real - mark.side, seconds = Math.min(left, LOOKS_ON), fits = (k: number, t = seconds, short = 0) => this.fits(k, s, v, mark, others, t, short);
    const leaves = Math.abs(this.drift) > MOVES ? (-Math.sign(this.drift) as 1 | -1) : 0;
    if (this.out) { // on its way: until they are out of reach again, the corner is here, or that side has closed
      if (gap < -0.3 * this.long) return this.out;
      if ((gap > TUCKS_IN && v < mark.v + GAINS) || left <= 0) return 0;
      if (this.since > SETTLES && leaves === -this.out && over * this.out < 0.5 * this.wide && fits(leaves, 1)) return leaves; // they are moving to that side, and it is not next to them yet
      const on = v > mark.v + GAINS && fits(this.out, 0.4, this.wide + BESIDE); // a tight one, still quicker
      return over * this.out > this.wide + CLEARS || fits(this.out, Math.min(seconds, 1)) || on ? this.out : 0;
    }
    const closing = v - mark.v;
    if (closing < GAINS) return 0;
    const swing = (this.wide + BESIDE) / this.across(s) + LAG, must = closing * swing + CLOSE + SPARE;
    if (gap > must) return 0;
    const first = leaves || (Math.abs(over) > 0.4 * this.wide ? (Math.sign(over) as 1 | -1) : inside); // the side they leave, where it is half out already, or down the inside
    if (fits(first) || fits(-first)) return fits(first) ? first : (-first as 1 | -1);
    // Tight either way: where there is most road and nobody on it, as staying behind them is no choice.
    const beside = this.wide + BESIDE, road = (k: number) => k * (this.inside(s + v * 0.5, k * 99) - mark.side), wider = road(first) >= road(-first) ? first : (-first as 1 | -1);
    return fits(wider, 0.4, beside) ? wider : fits(-wider, 0.4, beside) ? (-wider as 1 | -1) : 0;
  }

  private look(s: number, real: number, v: number, others: readonly Mark[]): void {
    const L = this.ground.length, most = RANGE * KEEPS;
    // It stays with the one it began with, until the player has gone by them or they fall. Somebody coming past from behind does not take their place:
    // a player who lets the speed go would be handed from one to the next, and never drop out.
    const chosen = others.find((o) => o.id === this.after), way = chosen ? (((chosen.s - s) % L) + L) % L : 0, to = way > L / 2 ? way - L : way;
    const by = !!chosen && !chosen.down && to < -this.long - PAST;
    const mark = !chosen || chosen.down || by ? Follower.ahead(s, others, this.long, L, most) : to - this.long < most ? { o: chosen, gap: to - this.long } : null;
    if (mark && mark.o.id !== this.after) { this.after = mark.o.id; this.out = 0; this.since = Infinity; }
    this.lost = !mark;
    this.past = this.lost && by;
    this.hurry = false;
    const next = nextCorner(this.corners, s, L), left = this.toTurn(); // s to the brakes, or the turn
    if (mark) {
      const moved = this.last?.o === mark.o.id ? (mark.o.side - this.last.side) / THINK : 0;
      this.last = { o: mark.o.id, side: mark.o.side };
      this.drift += (moved - this.drift) * 0.2;
      const out = this.way(s, real, v, mark.o, mark.gap, left, next?.corner.inside ?? 1, others), k = out;
      this.since = out === this.out ? this.since + THINK : 0;
      this.out = out;
      const across = this.wide + CLEARS - k * (real - mark.o.side);
      this.hurry = !!k && mark.gap > -this.long && across > 0 && mark.gap < (v - mark.o.v) * (across / this.across(s) + LAG);
      let lane = mark.o.side + clamp(this.drift * READS, -READS_MOST, READS_MOST);
      if (k) { // next to them: more room when they come its way, but it does not go after them when they leave
        lane = mark.o.side + k * (this.wide + BESIDE + clamp(k * this.drift * FORESEES, 0, FORESEES_MOST));
        if (k * (real - mark.o.side) > this.wide + CLEARS) lane = k * Math.max(k * lane, k * this.side);
      }
      this.lane = this.inside(s + Math.max(8, v * 0.8), lane);
    }
    for (const o of others) {
      let ds = o.s - s;
      if (ds > L / 2) ds -= L; else if (ds < -L / 2) ds += L;
      const gap = ds - this.long, apart = Math.abs(real - o.side), passes = o === mark?.o && this.out !== 0, need = this.wide + ROOM;
      // Someone spinning: round them, on the side it is nearer to. Someone alongside: not across, nor into them, nor in front of their nose.
      const near = Math.abs(this.lane - o.side) < need;
      if (o.down && ds > 0 && gap < 80 && Math.abs(this.lane - o.side) < this.wide + 2 * ROOM) this.lane = this.inside(s, o.side + (real < o.side ? -1 : 1) * (this.wide + 2 * ROOM));
      else if (Math.abs(ds) < this.long + 0.8 && !(passes && gap > 0) && (Math.sign(this.lane - o.side) !== Math.sign(real - o.side) || near)) this.lane = passes ? this.inside(s, o.side + this.out * Math.max(need, Math.abs(real - o.side))) : real;
      else if (ds < 0 && -ds - this.long < CUT_IN * o.v && apart > this.wide && near) this.lane = real;
    }
  }

  /** The road-wheel angle for this physics step (rad, + left). `s`: its lap distance; `real`: m right of the line; `others`: asked only
   *  when it looks around. */
  steer(s: number, real: number, others: () => readonly Mark[], dt: number): { steer: number } {
    const v = Math.max(0, this.car.forwardSpeed);
    if ((this.lookIn -= dt) <= 0) { this.lookIn = THINK; this.look(s, real, v, others()); }
    const move = this.across(s) * (this.hurry ? HURRY : 1) * Math.min(1, v / 15) * dt;
    this.side += clamp(this.lane - this.side, -move, move);
    return { steer: this.driver.drive(this.car).steer };
  }
}
