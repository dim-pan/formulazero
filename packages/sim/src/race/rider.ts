// One computer rider: the autopilot (track/raceDriver.ts) with eyes for the others. It rides the same racing line shifted to
// one side, and picks that side to get past whoever is in the way, leaves room for whoever is next to it, and follows when
// there is no way round. Now and then it gets a corner wrong. Every rider can do it all, by what is going on: with someone close
// behind it covers the inside once per straight, as the sport's rules allow; behind someone it sits in the slipstream; and when it
// hunts the player (hunt.ts) it pulls out of it to pass. The player is another matter than the rivals: it never touches them. It reads
// where they are heading, keeps a way out, and gives up a place rather than lean on them (manners.ts makes sure of the rest).
import type { Car, Controls } from '../car';
import { clamp, smooth01 } from '../math';
import { footprint } from '../contact';
import type { TrackGround } from '../track/ground';
import type { RaceDriver } from '../track/raceDriver';
import { nextCorner, type Corner } from './corners';
import type { LevelSpec } from './levels';
import type { Hunt } from './hunt';

/** Another racer as this rider sees it. */
export interface Seen {
  s: number; // lap distance, m
  side: number; // m to the right of the racing line
  v: number; // m/s
  /** Spinning: give it a wide berth. */
  down: boolean;
  /** The player: never touched, and more room, as nobody knows what they will do. */
  player: boolean;
  /** The player: m to the right of the middle of the road, and m/s they move to the right across it. It does not judge them by the racing line,
   *  which goes from one edge to the other down a straight: someone holding the middle would seem to be coming across all the time. */
  d: number;
  drift: number;
}

// How it races: estimates, tuned on botRace.test.ts.
const ROOM = 0.7; // m between two racers side by side
const PLAYER_ROOM = 0.6; // m more for the player
const NEVER = 0.45; // m to the player it always keeps: nearer than that it drops back, or gets out of the way
const FORESEES = 0.45, FORESEES_MOST = 2.5; // s ahead, and m at most, that it reads where the player is heading
const REACTS = 0.05, REACTS_BRAKES = 0.1, STOPS = 32; // s behind the player it needs to stop when they do, on a straight and near the brakes, and m/s^2 both do
const LOOKS_ON = 1.05; // s along the road that must have room for the two of them
const BENDS = 22; // m/s^2 to the side from which a bend is a corner for a car, where the player needs the line, and not a kink in a straight
const TURNS = 0.3, TURN_ROOM = 0.6; // s before the brakes, and m more it wants then: that is where the player needs the road
const CLEARS = 0.9; // s to be clear of the player in which it goes on past them, with room now, whatever the road does next
const DODGE = 4.5; // m/s across the road out of the player's way
const DROPS = 5, DROPS_MOST = 0.35; // m/s slower than the player when it backs out from next to them, and at most this share of their speed
const CUT_IN = 0.2, NOSE = 2; // s ahead of the player before it moves in front of them, and m that must be free behind a car then
const DOWN_ROOM = 1.6; // m more round a car that has spun
const OFF_FROM = 1, TIGHTER = 1.1, SPAN = 9, SPAN_TIME = 0.28, EASES = 24, EASES_MOST = 0.8, INSIDE_LEAST = 0.55; // off the line by more than this (m) it slows where its way is tighter by this much (judged over m, or s, either side), braking this hard, m/s^2, and to no less than this share of the plan: it cuts the rest (side by side with the player it cannot)
const WIDE_BY = 0.9; // m more on the outside of a bend it takes flat out: the car runs that much wide of where it is steered, and the grass does the rest
const EDGE = 1.25; // m its middle stays inside the white line when it leaves the racing line: a car's wheels stay off the grass
const BARELY = 1 / 250; // 1/m, no bend tighter than this is taken flat out, however slowly the plan goes there
const OFF_LINE = 0.07, OFF_BY: readonly [number, number] = [0.8, 2.5]; // share of its speed it gives up in a bend when this far (m) off the line that speed was learnt on
const TURNS_ON = 0.15; // share of the brakes left to one that is already turning as hard as its tyres can: more, and it slides off the road
const STEP = 0.8, STEPS = 7; // m between the lanes it weighs up, and how many each way
const SWERVE = 2.8, PULLS_OUT = 4.2; // m/s across the road at most, and of a car that pulls out of the player's slipstream
const FOLLOW_BRAKE = 18; // m/s^2 it counts on when closing up behind someone
const SIGHT = 60; // m
const MIRROR = 1.5; // s: someone quicker behind who would be here this soon is not moved in front of
const ASTRAY = 3; // m from where it meant to be (pushed, or run wide): it carries on from where it is
const LIFT_FROM = 1.5, LIFT_OVER = 12, LIFT_MOST = 0.5; // m off the way it means to go where it lifts, m more to lift most, and how much
const WIDE_FROM = 0.5, WIDE_OVER = 5; // the same for a car side by side with the player in a corner: it does not run wide into them
// Defending, by the sport's own guidelines: one move per straight, none on the brakes, and room for whoever is alongside.
const LATEST = 0.7; // s before the braking point by which it must have made its move
const CLEAR = 3, NOTICE = 0.9; // m and s of closing that must be left behind it to move across
const DOOR = 0.6; // of a car's width left open on the inside: too little to go for
const AMONG = 0.45; // of the times it would defend from the player, those it does from another rival: a train of blockers gets nowhere
const WEARY = 0.7; // and of those left when its battery is empty: that is when it can be passed
const HOLD = 1.3, TUCK = 0.5, LOOK_IN = 0.35; // how much it cares to be in the lane it covers, in the tow, or on the inside
const TOW_FROM = 3, TOW_TO = 55; // m behind someone it tucks in
// Passing the player: it leaves the tow this near (m), or this much quicker (m/s) and this soon alongside (s), or this close (s) at the brakes.
const ALONGSIDE = 1.5; // m behind them at most, or it is back on the line for the corner
const OUT_HELD = 0.4, LEANS = 1.5; // or this close (s) when it could go quicker; and m/s the player moves to a side that makes the other one the way
const OUT_NEAR = 2.5, OUT_SPEED = 1.5, OUT_FOR = 2, OUT_BRAKES = 0.3, OUT_LOST = 4; // and tucks in again this many lengths back
const DECIDES = 0.15, ROUND = 0.2; // s before the brakes where a car next to the player makes up its mind (commits), and how far ahead of them, in lengths, it must be to go round the outside
const LOCK = 17; // m, the tightest it goes round a corner side by side: any less and the front runs wide, into the one next to it
const STRIKE_LANE = 0.9, WIDER = 0.5; // how much it cares to be in the lane it picked, and the gap it leaves, of a car's width
const NARROWER = 0.5, FARTHER = 1.5; // m less and more than that gap it lets the player's own weaving make it, before it moves
const MINDS = 1.2; // s it stays with the side it picked, unless that is shut
const SWINGS = 25; // m/s^2 a car's way across the road is started and stopped with: any harder and it steps out
const RUN_UP = 8; // m/s^2 it counts on to drop back to the speed of the one it is towed by, when it means to pull out
const DIVE = 0.02, POUNCE = 0.05, BOLDEST = 0.97, BOLDEST_GUESS = 1.02; // extra pace of an attacker close behind someone, and the most any of this adds up to
const OVERTAKE = 1; // s behind someone within which the rules allow the extra electric power (battery.ts)
const FLAT = 20; // m/s^2 to the side a car still takes flat out
const BENDING = 0.6; // share of SWERVE left in a bend, where the tyres are busy
// Speed won in the tow is above the plan, so it brakes earlier for the next corner.
const TOW_BRAKE = 22; // m/s^2 it counts on for that
const TOW_KEEPS = 5; // s after the tow it may still be quicker than planned
const BRAKING = 5; // m/s^2 of the plan slowing down from which it is on the brakes
const TOW_OVER = 0.2, STRAIGHT = 1 / 500; // share above the plan at most; 1/m, and only where the road is this straight
const TIGHT = 1 / 70, HOMING = 0.5; // 1/m of a bend a second ahead for which it wants to be back on the line, and how much
const FREE = 0.8; // s before the braking point up to which it drives out of a corner as hard as it can
const WANDER = 0.3; // m, nobody rides exactly the same line every time
const THINK = 1 / 40; // s between looks around

export class Rider {
  readonly driver: RaceDriver;
  /** Metres to the right of the racing line it rides now, and where it is heading. */
  side = 0;
  lane = 0;
  /** From the pack (pack.ts): RaceDriver pace and share of full speed. */
  pace = 0.8;
  cruise = 1;
  /** Extra pace while it is overcooking it: carries too much speed into the next corners. */
  over = 0;
  /** After the player's place (hunt.ts), whether it still races at all, and the share of its drag the slipstream takes off. */
  hunt: Hunt = null;
  racing = true;
  /** Lets the player by (pack.ts). */
  yields = false;
  tow = 0;
  /** The corner it has moved over to cover. */
  guard: Corner | null = null;
  private judged: Corner | null = null; // the last corner it decided about: once per straight
  private towAt = -Infinity;
  private extra = 0; // m/s over the plan it may carry
  private dive = 0; // extra pace, attacking or defending
  /** Pace out of the corners and down the straights: with the player just ahead that is where it gains on them, and ahead of them it does not
   *  crawl round the kinks in a straight that everybody takes flat out: it waits in the corners. */
  drives = 0;
  private free = false; // out of the last corner, and not on its way into the next
  /** Its battery is empty (battery.ts). */
  spent = false;
  /** Close enough behind someone to go for it. */
  chasing = false;
  /** The player is close behind, and it means to stay ahead. */
  pressed = false;
  private out = 0; // the side of the player it has pulled out to: 1 right, -1 left
  private outAt = -Infinity; // since when
  private slide = 0; // m/s it moves to the right
  private along = false; // next to the player down a straight it keeps its place on the road, not to the racing line
  private wasAlong = false;
  private now = 0;
  private turning = false; // on the brakes for a corner, or in it: the player may take the racing line
  private here = 0; // its lap distance
  /** Next to the player at the brakes, it has made up its mind: it keeps its side through the corner and brakes late. It no longer reckons with them
   *  taking the racing line, only with what they do: if they turn in on it, it is the one that gives way. Otherwise it backs off, in behind them. */
  private commits = false;
  private decided: Corner | null = null; // the last corner it made up its mind about
  private hugs = 30; // m from the middle of the road that it goes to its own side then
  private limit = Infinity; // m/s, behind someone it cannot pass
  private held = false; // the player's back is what keeps it from going quicker
  private dodges = false; // the player is right next to it, or coming its way
  private real = 0; // m to the right of the line it really is: a car trails the lane it steers for
  private lift = 1; // share of its speed while it is off the way it means to go
  private lookAt = 0;
  private readonly long: number;
  private readonly wide: number;
  private readonly phase: number;

  constructor(base: RaceDriver, private car: Car, private ground: TrackGround, private rnd: () => number, private craft: { corners: readonly Corner[]; defence: LevelSpec['defence']; nerve?: LevelSpec['nerve'] } | null = null) {
    const f = footprint(car.params);
    this.long = f.front - f.rear;
    this.wide = 2 * f.half;
    this.phase = rnd() * 6.28;
    this.driver = base.copy();
    this.driver.shift = (s) => (this.along ? this.inside(s, this.side + this.line(this.here) - this.line(s)) : this.side === 0 ? 0 : this.inside(s, this.side));
    this.driver.pacing = (s) => {
      // On the inside of a bend the way round is tighter than the line's.
      const tight = this.side * -this.driver.bendAt(s);
      return Math.min(this.limit, (this.driver.targetAt(s, Math.max(this.pace, Math.min(this.driver.practised ? BOLDEST : BOLDEST_GUESS, this.pace + this.dive), this.free ? this.drives : 0) + this.over) + this.extra) * this.cruise * this.lift * (1 - OFF_LINE * smooth01((Math.max(Math.abs(this.side), Math.abs(this.real)) - OFF_BY[0]) / (OFF_BY[1] - OFF_BY[0])) * Math.min(1, Math.abs(this.driver.bendAt(s)) / BARELY)) * Math.sqrt(clamp(1 - tight, 0.6, 1)));
    };
  }

  /** Down a straight it has caught the player, and would go quicker if they were not in front of it. */
  get stuck(): boolean { return this.held && this.free; }
  /** Close behind someone and going for it. */
  get attacking(): boolean { return this.hunt === 'strike'; }

  /** Metres from the middle of the road to the racing line at s, + right. */
  private line(s: number): number {
    const n = this.ground.n, f = s / this.ground.data.step, i = Math.floor(f), t = f - i, O = this.driver.offset;
    return O[((i % n) + n) % n] * (1 - t) + O[(((i + 1) % n) + n) % n] * t;
  }

  /** `side` m off the line at s, kept on the road. */
  private inside(s: number, side: number): number {
    const D = this.ground.data, n = this.ground.n, i = ((Math.round(s / D.step) % n) + n) % n, line = this.driver.offset[i], w = Math.max(0, D.halfWidth[i] - EDGE);
    const turn = this.driver.bendAt(s) * this.car.forwardSpeed ** 2, more = WIDE_BY * Math.min(1, Math.abs(turn) / FLAT); // + turning left: the outside is on the right
    const d = clamp(line + side, Math.min(-Math.max(0, w - (turn < 0 ? more : 0)), line), Math.max(Math.max(0, w - (turn > 0 ? more : 0)), line));
    return d - line;
  }

  /** The lane that shuts the inside of the coming corner, when someone behind is near enough to try it. */
  private cover(s: number, v: number, others: readonly Seen[]): number | null {
    const L = this.ground.length, next = this.craft && nextCorner(this.craft.corners, s, L);
    if (!next || !this.racing || this.hunt === 'strike') { this.guard = null; return null; }
    const { corner, toBrake } = next, { often, full, sight } = this.craft!.defence;
    if (this.guard !== corner) {
      this.guard = null;
      if (this.judged === corner || toBrake < v * LATEST || Math.abs(this.driver.bendAt(s)) > STRAIGHT) return null;
      const at = this.real, wants = this.door(s + v, corner), way = Math.sign(wants - at);
      for (const o of others) {
        let behind = s - o.s;
        if (behind > L / 2) behind -= L; else if (behind < -L / 2) behind += L;
        const gap = behind - this.long;
        if (o.down || (o.player && this.yields) || behind < 0 || gap > v * sight || o.v < v - 4) continue;
        // Too close to move across, or already on its way down that side: it has lost the inside, and leaves the room.
        if (gap < this.notice(o, v) || ((o.side - at) * way > 0.6 * this.wide && gap < 2.5 * this.long)) return null;
        this.judged = corner;
        if (this.rnd() < (o.player ? often : often * AMONG) * (this.spent ? WEARY : 1)) this.guard = corner;
        break;
      }
      if (!this.guard) return null;
    }
    return full * this.door(s + Math.max(8, v * 0.8), corner);
  }

  /** Metres that must be left to someone behind before it moves in front of them. */
  private notice(o: Seen, v: number): number { return Math.max(CLEAR, o.player ? CUT_IN * o.v : 0) + Math.max(0, o.v - v) * NOTICE; }

  /** Metres to the side between lane `at` and the player, where they are or where they are heading, whichever is nearer. */
  private apart(at: number, o: Seen): number {
    const now = this.along && o.player ? at + this.line(this.here) - o.d : at - o.side, then = now - (o.player && !o.down ? clamp(o.drift * FORESEES, -FORESEES_MOST, FORESEES_MOST) : 0);
    return now * then <= 0 ? 0 : Math.min(Math.abs(now), Math.abs(then));
  }

  /** Metres there are for it next to the player on their side `k` (1: right) over the next `seconds`, if they go on as they do: down a straight
   *  they hold their place on the road, in a corner they may also take the racing line from where they are. */
  private open(k: number, o: Seen, s: number, v: number, seconds: number): number {
    let least = Infinity;
    for (let t = 0; t <= seconds + 1e-6; t += 0.35) {
      const at = s + v * t, drift = clamp(o.drift * Math.min(t, FORESEES), -FORESEES_MOST, FORESEES_MOST), edge = this.inside(at, k * 30);
      least = Math.min(least, k * (edge - (o.d + drift - this.line(at))));
      if (this.turning) least = Math.min(least, k * (edge - this.inside(at, o.side)));
    }
    return least;
  }

  /** The most it may do, m/s, so as never to touch the player: `ds` m ahead of it, with `brakes` s to go to the next corner's braking point. */
  private heed(ds: number, o: Seen, s: number, v: number, brakes: number): number {
    const gap = ds - this.long, room = this.wide + NEVER, now = this.apart(this.real, o), turns = brakes < TURNS ? TURN_ROOM : 0;
    const has = now < room || this.commits ? now : Math.min(now, this.open(Math.sign(this.real - o.side) || 1, o, s, v, LOOKS_ON) - turns); // room now, but the road may close
    if (gap <= 0) {
      if (has >= room || ds < -0.45 * this.long) return Infinity; // room enough, or as good as past: on it goes
      if (now >= room && (ds + this.long) < CLEARS * (v - o.v)) return Infinity; // it will be gone before the room is
      return Math.max(4, o.v - Math.min(DROPS_MOST * o.v, DROPS * (1 + 2 * clamp((room - has) / NEVER, 0, 1)))); // too tight next to them: it gives up the place
    }
    if (has >= room && this.apart(this.side, o) >= room) return Infinity;
    // Behind them it could stop if they did, all the harder near a corner; or it is on its way out to the side, and will be there in time.
    const a = STOPS, late = a * (brakes < 1.2 ? REACTS_BRAKES : REACTS), free = Math.max(0, gap - 0.8);
    const stops = Math.sqrt(o.v * o.v + 2 * a * free + late * late) - late;
    const out = !o.down && this.apart(this.lane, o) >= room ? o.v + (0.8 * free * this.across(s)) / Math.max(0.3, room - has) : 0;
    return Math.max(o.down ? 4 : 0, Math.min(Math.max(stops, brakes > 0.3 ? out : 0), o.v + 25));
  }

  /** m/s it can move across the road at s. */
  private across(s: number): number { return Math.abs(this.driver.bendAt(s)) > STRAIGHT ? SWERVE * BENDING : this.out ? PULLS_OUT : SWERVE; }

  /** Metres between it and the player it goes past. */
  private beside(): number { return this.wide * (1 + WIDER) + PLAYER_ROOM; }

  /** Metres from the middle of the road towards the inside of a corner that it can still steer round. */
  private tightest(c: Corner): number {
    const { x, z, step } = this.ground.data, n = this.ground.n, k = Math.max(1, Math.round(10 / step)), from = Math.round(c.brake / step);
    let most = 0;
    for (let j = 0; j < 400 / step; j += 2) {
      const i = (from + j) % n, a = (i - k + n) % n, b = (i + k) % n, ux = x[i] - x[a], uz = z[i] - z[a], vx = x[b] - x[i], vz = z[b] - z[i];
      most = Math.max(most, (c.inside * Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz)) / (k * step));
      if (((((i * step - c.apex) % this.ground.length) + this.ground.length) % this.ground.length) < 60 && j * step > 60) break; // round the apex
    }
    return Math.max(0, 1 / Math.max(most, 1e-4) - LOCK);
  }

  /** Metres off the line at s that leave less than a car's width on the inside of the corner. */
  private door(s: number, c: Corner): number {
    const D = this.ground.data, n = this.ground.n, i = ((Math.round(s / D.step) % n) + n) % n;
    return c.inside * Math.max(0, D.halfWidth[i] - (0.5 + DOOR) * this.wide - c.inside * this.driver.offset[i]);
  }

  /** How much quicker than planned it may be here, with speed from a tow: as long as it can still brake for what comes. */
  private carry(s: number): number {
    const pace = this.pace + this.over, here = this.driver.targetAt(s, pace), a = TOW_BRAKE;
    const flat = Math.max(STRAIGHT, Math.min(BARELY, FLAT / (here * here)));
    let most = here * (1 + TOW_OVER);
    for (let d = 0; d <= 60; d += 15) if (Math.abs(this.driver.bendAt(s + d)) > flat) return 0;
    // Back at the planned speed by the next bend that needs it: until there the road takes as much as it has.
    for (let d = 20, was = this.driver.targetAt(s + 10, pace); d <= 400; d += 10) {
      const v = this.driver.targetAt(s + d, pace), free = Math.abs(this.driver.bendAt(s + d)) <= flat && was * was - v * v < 20 * BRAKING;
      const may = free ? v * (1 + TOW_OVER) : v;
      most = Math.min(most, Math.sqrt(may * may + 2 * a * (d - 10)));
      was = v;
    }
    return Math.max(0, most - here);
  }

  /** The most it may do for the way it takes, m/s: off the line that can be tighter than the line it has a plan for. */
  private eased(s: number, v: number): number {
    if (Math.abs(this.side) < OFF_FROM && !this.commits) return Infinity; // (at the apex the line is on the inside too, but does not come from there)
    const a = EASES;
    let most = Infinity;
    for (let d = 4; d <= Math.max(20, v * 1.2); d += 9) {
      const mine = this.driver.tightAt(s + d, Math.max(SPAN, SPAN_TIME * v));
      if (mine > TIGHTER * Math.abs(this.driver.bendAt(s + d))) most = Math.min(most, Math.sqrt(Math.max((this.commits ? INSIDE_LEAST : EASES_MOST) * this.driver.targetAt(s + d, this.pace), Math.min(1, this.pace) * this.driver.holds(mine)) ** 2 + 2 * a * d));
    }
    return most;
  }

  /** Looks around and chooses a lane and a speed. `s`: its own lap distance. */
  private look(s: number, v: number, others: readonly Seen[]): void {
    const L = this.ground.length, near: { ds: number; o: Seen; need: number }[] = [];
    for (const o of others) {
      let ds = o.s - s;
      if (ds > L / 2) ds -= L; else if (ds < -L / 2) ds += L;
      if (ds > -this.long - 2 - Math.max(0, o.v - v) * MIRROR - (o.player ? CUT_IN * o.v : 0) && ds < SIGHT + (o.down ? 60 : 0)) near.push({ ds, o, need: this.wide + ROOM + (o.player ? PLAYER_ROOM : 0) + (o.down ? DOWN_ROOM : 0) });
    }
    let pull = Math.abs(this.driver.bendAt(s + v)) > TIGHT ? HOMING : 0.12;
    let home = WANDER * Math.sin(s / 90 + this.phase) + WANDER * 0.5 * Math.sin(s / 37 + 2 * this.phase);
    const covers = this.cover(s, v, others), on = this.craft && nextCorner(this.craft.corners, s, L);
    this.free = !!on && on.toBrake > v * FREE;
    this.turning = !on || on.toBrake < v * TURNS || Math.abs(this.driver.bendAt(s)) * v * v > BENDS || Math.abs(this.driver.bendAt(s)) > TIGHT;
    this.wasAlong = this.along;
    this.along = this.out !== 0 && (!this.turning || this.commits); // decided again below
    this.dive = 0;
    this.chasing = this.pressed = false;
    if (this.racing && this.craft && !this.yields) {
      const { sight, push } = this.craft.defence;
      if (near.some(({ ds, o }) => o.player && !o.down && ds < 0.5 * this.long && ds > -this.long - v * sight)
        || others.some((o) => { const ds = (((s - o.s) % L) + L) % L; return o.player && !o.down && ds < this.long + v * sight; })) { this.dive = this.spent ? 0 : push; this.pressed = true; }
    }
    if (covers !== null) { home = covers; pull = HOLD; }
    else if (this.craft && this.racing) {
      const next = nextCorner(this.craft.corners, s, L), prey = near.filter((x) => !x.o.down && x.ds > this.long).sort((a, b) => a.ds - b.ds)[0];
      const gap = prey ? prey.ds - this.long : Infinity;
      this.chasing = gap < v * OVERTAKE;
      const mark = this.hunt === 'strike' ? near.find((x) => x.o.player && !x.o.down) : undefined, off = mark ? mark.ds - this.long : Infinity, leans = LEANS;
      if (!mark || !next || off > this.long * OUT_LOST || (next.toBrake < 0 && off > (this.commits ? this.craft.nerve!.late : ALONGSIDE)) || off < -2 * this.long || (this.out && off > 0 && ((this.commits ? this.apart(this.real, mark.o) : this.open(this.out, mark.o, s, v, LOOKS_ON)) < this.wide + NEVER || (this.now >= this.outAt + MINDS && this.out * mark.o.drift > leans && (this.real - mark.o.side) * this.out < 0.5 * this.wide)))) this.out = 0; // or that side has closed
      if (mark && next && !this.out && off < this.long * OUT_LOST && off > -2 * this.long && next.toBrake > 0) {
        // It stays in the tow until it is quick enough to be alongside in a moment, or until the brakes are the only chance left.
        const closing = v - mark.o.v, meet = off / Math.max(0.1, closing);
        if (off < Math.max(OUT_NEAR, 2.5 + 1.3 * REACTS * v) || (this.held && off < v * OUT_HELD) || (closing > OUT_SPEED && meet < OUT_FOR) || (next.toBrake < v && off < v * OUT_BRAKES)) {
          // Down the inside of the next corner if there is room all the way, or else round the outside.
          const k = next.corner.inside, on = Math.min(9, next.toBrake / Math.max(v, 1) + 0.4), room = this.wide + NEVER + 0.3;
          const inside = this.open(k, mark.o, s, v, on), outside = this.open(-k, mark.o, s, v, on);
          this.out = inside >= room ? k : outside >= room ? -k : 0; // nowhere to go: it stays where it is
          if (Math.min(inside, outside) >= room) {
            // Two rivals at once come past on both sides, not in a queue on one.
            const taken = (side: number) => near.some(({ ds, o }) => !o.player && !o.down && ds > -0.5 * this.long && ds < mark.ds + 1.5 * this.long && side * (o.side - mark.o.side) > 0.5 * this.wide);
            if (this.out * mark.o.drift > leans || (taken(this.out) && !taken(-this.out))) this.out = -this.out; // or the side they leave free, not the one they take
          }
          this.outAt = this.now;
        }
      }
      if (mark && next && this.out && this.craft.nerve && next.toBrake < v * DECIDES && this.decided !== next.corner) {
        this.decided = next.corner;
        const { commits, late } = this.craft.nerve;
        this.commits = (this.out === next.corner.inside ? off < late : mark.ds < -ROUND * this.long) && this.rnd() < commits;
        this.hugs = this.out === next.corner.inside ? this.tightest(next.corner) : 30;
      }
      // Lost, or out of the corner: a straight again. Round the outside it ends at the apex, unless it is ahead by then: from there the player needs the road.
      if (!this.out || !this.turning || (this.commits && next && next.corner !== this.decided && this.out !== this.decided!.inside && mark!.ds > -0.5 * this.long)) this.commits = false;
      if (mark) { this.dive = POUNCE; this.chasing = true; }
      if (mark && this.out) {
        this.along = !this.turning || this.commits;
        const line = this.line(s), at = this.out * (this.lane + line - mark.o.d), wide = this.beside();
        const holds = this.wasAlong && at > wide - NARROWER && at < wide + FARTHER; // the player weaves a little: it does not
        home = this.commits ? this.inside(s, this.out * this.hugs - line) : this.along ? (holds ? this.lane : this.inside(s, mark.o.d + this.out * wide - line)) : this.inside(s + Math.max(8, v * 0.8), mark.o.side + this.out * this.beside());
        pull = STRIKE_LANE;
      } else if (next && next.toBrake > v * 1.2 && gap > TOW_FROM && gap < TOW_TO) { home = prey.o.player && !this.turning ? this.inside(s, prey.o.d - this.line(s)) : prey.o.side; pull = TUCK; } // out of the wind
      else if (next && gap < v * 0.5 && (this.hunt || !prey.o.player)) {
        this.dive = DIVE;
        if (next.toBrake < v * 1.2 && next.toBrake > 0) { home = 0.7 * this.door(s + v, next.corner); pull = LOOK_IN; }
      }
    }
    if (!this.out) this.along = this.commits = false;
    let best = home, least = Infinity;
    const ahead = this.along ? s : s + Math.max(8, v * 0.8);
    for (let k = -STEPS; k <= STEPS; k++) {
      const lane = this.inside(ahead, this.inside(s, home + k * STEP));
      let cost = pull * Math.abs(lane - home) + 0.3 * Math.abs(lane - this.lane);
      for (const { ds, o, need } of near) {
        const apart = this.apart(lane, o), much = o.player ? 2 : 1;
        // Quicker and still behind: do not move across its nose, but no need to make way for it either.
        if (ds < -this.long - 2) {
          if (this.guard && -ds - this.long > this.notice(o, v)) continue; // its one move: there is time for it
          const across = Math.sign(lane - o.side) !== Math.sign(this.real - o.side);
          if ((across || apart < need) && Math.abs(this.real - o.side) >= 0.7 * need) cost += across ? 6 : 5 * (1.2 - apart / need);
          continue;
        }
        if (apart < need) {
          // The sooner it gets there the more it matters; level with it, it matters most.
          const closing = v - o.v, meet = ds <= this.long ? 0 : closing > 0.5 ? (ds - this.long) / closing : 30;
          const soon = Math.max(clamp(1.4 - meet / 2.5, 0, 1), clamp(1 - (ds - this.long) / 12, 0, 0.8));
          cost += (1.2 - apart / need) * soon * (ds < 0 ? 5 : 7) * much;
        }
        // Never across the front of someone alongside.
        if (Math.abs(ds) < this.long + (o.player ? NOSE : 0.8) && Math.sign(lane - o.side) !== Math.sign(this.side - o.side)) cost += 30;
      }
      if (cost < least) { least = cost; best = lane; }
    }
    this.lane = best;
    this.limit = this.eased(s, v);
    this.dodges = this.held = false;
    const brakes = this.craft && nextCorner(this.craft.corners, s, L), runs = this.hunt !== null && !!brakes && brakes.toBrake > 0.5 * v;
    for (const { ds, o, need } of near) {
      if (o.player) {
        const most = this.heed(ds, o, s, v, brakes ? Math.max(0, brakes.toBrake) / Math.max(v, 1) : Infinity);
        this.held = most < v + 1;
        this.limit = Math.min(this.limit, most);
        if (Math.abs(ds) < this.long + 1 && this.apart(this.real, o) < need) this.dodges = true;
        continue;
      }
      if (ds < 0.4 * this.long || Math.min(Math.abs(this.side - o.side), Math.abs(this.real - o.side)) >= need * 0.8) continue;
      const gap = ds - this.long - 0.6;
      this.limit = Math.min(this.limit, gap > 0 ? runs && !o.down ? o.v + Math.sqrt(2 * RUN_UP * gap) : Math.sqrt(o.v * o.v + 2 * FOLLOW_BRAKE * gap) : Math.max(o.down ? 4 : 0, o.v - 1.5));
    }
  }

  /** Commands for this physics step. `s`: its lap distance; `real`: m right of the line; `t`: race time; `others`: asked only when it looks around. */
  ride(s: number, real: number, t: number, others: () => readonly Seen[], dt: number): Pick<Controls, 'steer' | 'throttle' | 'brake' | 'shiftUp' | 'shiftDown'> {
    const v = Math.max(0, this.car.forwardSpeed);
    if (this.along) { const shift = this.line(this.here) - this.line(s); this.side += shift; this.lane += shift; } // its place on the road stays, the line moves away under it
    this.here = s;
    this.now = t;
    this.real = real;
    if (Math.abs(real - this.side) > ASTRAY) this.side = real;
    const astray = Math.abs(real - this.inside(s, this.side));
    this.lift = 1 - LIFT_MOST * (this.commits ? clamp((astray - WIDE_FROM) / WIDE_OVER, 0, 1) : clamp((astray - LIFT_FROM) / LIFT_OVER, 0, 1));
    if (t >= this.lookAt) {
      this.lookAt = t + THINK;
      if (this.tow > 0.03 || this.chasing || this.pressed) this.towAt = t; // a tow, or a battery at work
      this.extra = t < this.towAt + TOW_KEEPS ? this.carry(s) : 0;
      this.look(s, v, others());
    }
    // A car goes across the road without a jerk: up to speed and to a stop again no quicker than the tyres like.
    const most = (this.dodges ? DODGE : this.across(s)) * Math.min(1, v / 15), to = this.lane - this.side;
    const wants = Math.sign(to) * Math.min(most, Math.sqrt(2 * SWINGS * Math.abs(to)));
    this.slide += clamp(wants - this.slide, -SWINGS * dt, SWINGS * dt);
    this.side = Math.abs(to) < 0.02 && Math.abs(this.slide) < 0.2 ? this.lane : this.side + this.slide * dt;
    const cmd = this.driver.drive(this.car), turning = Math.min(1, Math.abs(this.car.state.gForce.z * 9.81) / this.driver.grips(v));
    if (this.limit < this.driver.targetAt(s, this.pace)) cmd.brake = Math.min(cmd.brake, Math.max(TURNS_ON, Math.sqrt(1 - turning * turning))); // braking for a car ahead, not for the corner
    return cmd;
  }

  /** The player is too near for it to come any further over: it keeps to where it is on the road. */
  stay(): void {
    this.side = this.lane = this.inside(this.here, this.real);
    this.slide = 0;
  }

  /** Put somewhere else on the road, `side` m off the line. */
  moved(side: number): void {
    this.side = this.lane = this.real = side;
    this.limit = Infinity;
    this.lookAt = 0;
    this.guard = this.judged = this.decided = null;
    this.out = 0;
    this.commits = false;
    this.along = this.wasAlong = false;
    this.slide = 0;
    this.extra = this.tow = 0;
  }
}
