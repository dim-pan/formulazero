// A race against two or four computer-driven rivals: the lights, the rivals' physics, contact, spins, laps and standings. Headless,
// so the tests run whole races. The caller steps the player's own car (Car.step and collideWalls) and calls in around it:
//
//   if (!race.takes(dt)) { car.step(...); wall = collideWalls(...); }   // false: the player is driving
//   race.step(dt, wall);
//
// The rivals drive the same car with the same physics as the player. What keeps them close is only how fast they choose to
// drive (pack.ts), and when the player crashes one of them sometimes gets caught up in it.
import { Car, idleControls } from '../car';
import { footprint } from '../contact';
import { clamp, qRotate, smooth01, v3 } from '../math';
import type { CarParams } from '../params';
import { inZones, type EnergyPlan } from '../strategy';
import { gridPose, sideOf } from '../track/grid';
import type { TrackGround } from '../track/ground';
import { limitsPenaltyMs, planTimes, PUSHED_S } from '../track/limits';
import type { RaceDriver } from '../track/raceDriver';
import { collideWalls } from '../track/walls';
import { Battery } from './battery';
import { bump, touching } from './bump';
import { cornersOf, nextCorner, type Corner } from './corners';
import { Follower, type Mark } from './follower';
import { Spin, roadSide } from './spin';
import { LEVEL, type Level, type LevelSpec } from './levels';
import { Hunts, type Means } from './hunt';
import { between, ROOM_AGAIN, shies, squashed } from './manners';
import { Pack } from './pack';
import { Rider, type Seen } from './rider';
import { Straights } from './straights';
import { shelterFrom, towed } from './tow';
import { Trail } from './trail';

const RIVAL_DT = 1 / 1000; // s, physics step of the rivals
const SETTLE = 1.2, LIGHT = 1, LIGHTS = 5, HOLD: readonly [number, number] = [0.6, 2]; // s on the grid, per light, and before they go out
const SPINS = 10; // m/s into a wall that spins a rival round (estimate)
const TROUBLE_EVERY = 12; // s before a player's next crash can catch anyone else up in it
const REJOIN = 60 / 3.6; // m/s, back on the road after a spin
const CLEAR = 2; // s nobody can touch a racer who has just rejoined, and longer until there is room
const GIVES = 0.4; // s at least that a rival which gave way to the player cannot be touched
const ASIDE = 1.5, OFF_ROAD = 1.2, HIT = 1.5, SLIDES = 0.57, WRONG_WAY = 0.5; // the player's accidents: m inside the edge they start again, m outside it, m/s into a wall, rad the car points off its way, and cosine to the road
const STUCK_V = 3, STUCK_FOR = 2.5, LOST_FOR = 6; // m/s, s: a rival going nowhere, or off the road this long, is put back
const JOIN_NEAR: readonly [number, number] = [-2.5, 6]; // s behind and ahead of a player who has crashed within which a rival may get caught up in it
const JOIN_AFTER: readonly [number, number] = [0.8, 5]; // s later
const AFTER = 5; // s the race runs on once the player has finished, or as long as their penalty: whoever is still out then is behind them
const COOL = 0.6, COOL_FOR = 9; // share of full speed after the flag, and s to ease down to it
const WAKE_EVERY = 1 / 50, WAKE_EASE = 0.25; // s between looks at who is in whose wake, and s to feel it come and go
const TACTICS = 6; // s after the start before anyone thinks further than the car in front
const KEEPS_ON = 0.88, WAITS = 4; // pace of one ahead of the player down the straights, and s ahead from which it waits there too
const FOLLOWS = 2.5; // s behind the player within which a rival saves its battery for them
const BEHIND = 0.6; // s behind the place it wants from which a rival spends some of its battery to get there
const HANDOVER = 2, WARNS = 0.25; // s the slipstream hold steers on once there is nobody left to follow, for the player to take over, and before it says so
const TURN_IN = 0.6, TURN_WARNS = 1.5, TURN_TAKES = 2.2; // s before a turn, or at the braking point for it, where it gives the steering back; s before that it says so, and stops taking hold: it never takes a turn for the player
const TURN_BRAKES = 25; // m/s^2 it counts on for that braking point: easily done, at the speed the player really has
const KINK = 1 / 250; // 1/m, no more than this is a straight
const TRIES = 2.5; // s of straight that are worth a try
const TIME_TO = 1.2; // s of straight left that let one which has caught the player come out from behind them
const FIGHTS_TOW = 0.05, FIGHTS_GAIN = 1, BATTLE = 12; // share of drag, m/s won, or m to somebody either way that mean the player is racing them
const TOW_LEFT = 0.3; // share of the player's own slipstream that one they sit behind gets from the car ahead of it: in a train all go equally quickly, and nobody would ever gain
const RUN_FOR = 5; // s on which it counts to keep the speed it has over the player
const CLEAR_BY = 2; // m ahead of the player that makes a pass
const SHY = { brake: 0.45, steer: 0.08, across: 11, stays: 0.4 }; // the most it does to stay clear of the player: share of the brakes, rad of steering, m/s^2 across the road; and how much of that before it comes no further over
const GUESS = 0.08, GUESS_MOST = 1.02; // pace more where the driver has not practised (player-made tracks): its plan there is that much slower, and the most of it
const GUESS_OWN = 0.95; // the most for a level that rides flat out all race: any quicker and they slide off linked corners
const PACE_TIMES = 0.85; // the gaps are counted at this pace

export type Phase = 'grid' | 'lights' | 'race' | 'over';

/** Why a rival spun: a wall, its own mistake, or caught up in the player's crash. */
export type Cause = 'wall' | 'slip' | 'caught';

export interface Racer {
  /** 0 is the player. */
  readonly id: number;
  readonly car: Car;
  s: number; // lap distance, m
  d: number; // m from the centreline, + right
  /** Metres since the line the race started at; below 0 on the grid. */
  progress: number;
  /** Metres to the right of the racing line. */
  side: number;
  /** A rival's: it has lost it, and is not in control (spin.ts). */
  spin: Spin | null;
  spins: number;
  /** Nobody can touch it: it has just been put back on the road. */
  ghost: boolean;
  /** Finished laps, s each, and the race time it took the flag at (null: still racing). */
  laps: number[];
  finished: number | null;
  /** Share of its drag the slipstream takes off, whose it is (null: clear air), and the m/s it has won by it. */
  tow: number;
  towBy: number | null;
  gain: number;
}

interface Rival extends Racer {
  rider: Rider;
  battery: Battery;
  short: number; // s behind the place it wants
  go: number; // s after the lights it reacts
  slipEnds: number; // race time its mistake is over
  spinAt: number; // race time from which it spins in the next corner
  caught: boolean; // because of the player's crash, not its own mistake
  still: number;
  lost: number;
}

export interface Standing { id: number; place: number; gap: number | null; finished: number | null; best: number | null; laps: number; down: boolean }

/** `time`: with the penalty, s, in it. */
export interface Result { id: number; place: number; time: number; penalty: number; best: number | null; spins: number; estimated: boolean }

export interface RaceSetup {
  ground: TrackGround;
  params: CarParams;
  /** The autopilot for this track and car; every rival drives with a copy. */
  driver: RaceDriver;
  player: Car;
  rivals: number;
  level: Level;
  laps: number;
  seed: number;
  /** The track's energy plan for a race (strategy.ts): it can come later (planned). */
  plan?: EnergyPlan | null;
}

/** Repeatable random numbers, 0..1 (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class BotRace {
  phase: Phase = 'grid';
  /** Seconds since the lights went out. */
  time = 0;
  /** Red lights lit, 0 to 5. */
  lights = 0;
  readonly racers: Racer[];
  readonly length: number; // m
  /** The player's own grid box. */
  readonly box: number;
  /** Everyone who spun, in order. */
  readonly crashes: { id: number; t: number; why: Cause }[] = [];
  private readonly rivals: Rival[];
  private readonly spec: LevelSpec;
  private readonly pack: Pack;
  private readonly hunts: Hunts;
  private readonly long: number;
  private readonly rnd: () => number;
  private readonly at: Float64Array; // s from the line to each metre step at PACE_TIMES
  private did: Float32Array; // m/s the player last did at each place on the track
  private readonly lap: number;
  private readonly longest: number; // s of the longest straight
  private readonly cool: RaceDriver; // drives the player's car after the flag
  private clock = 0;
  private strikes = 0; // the player's, for track limits and barriers, and the corners they cut
  private cuts = 0;
  private pending = false; // the last strike may yet be taken back
  private excused = false; // the last one did not count, as a rival had just hit them
  private hitAt = -Infinity; // when a rival last ran into the player
  private go: number;
  private owed = 0;
  private wakeAt = 0;
  private slow = 0; // s the player has been crawling
  private troubleAt = -Infinity;
  private follower: Follower | null = null; // steers the player's machine while they hold the slipstream (follower.ts)
  private lostFor = 0;
  private zones: [number, number][] | null = null; // where the rules let a car open its wings: the player's does no more than that either
  private ghostFor: number[];
  private readonly corners: readonly Corner[];
  private readonly slowest: readonly { apex: number; v: number }[]; // m, m/s: each corner's slowest point
  private readonly foot: ReturnType<typeof footprint>;
  private readonly road: Straights;
  private readonly trail = new Trail();
  private furthest = -Infinity; // m, the most the player's progress has been

  constructor(private readonly o: RaceSetup) {
    const { ground, params, driver, player } = o;
    this.rnd = random(o.seed);
    const level = LEVEL[o.level], more = (pace: number) => (driver.practised ? pace : Math.min(level.own ? GUESS_OWN : GUESS_MOST, pace + GUESS));
    this.spec = { ...level, pace: [more(level.pace[0]), more(level.pace[1])], start: more(level.start) };
    this.length = ground.length;
    this.box = Math.floor(o.rivals / 2);
    this.pack = new Pack(this.spec, o.rivals, this.rnd);
    this.hunts = new Hunts(this.spec.hunt, o.rivals, this.rnd);
    const f = this.foot = footprint(params), craft = { corners: this.corners = cornersOf(driver, ground.length), defence: this.spec.defence, nerve: this.spec.nerve };
    this.long = f.front - f.rear;
    this.road = new Straights(ground);
    this.slowest = this.corners.map((c) => ({ apex: c.apex, v: driver.targetAt(c.apex, 1) }));
    this.go = SETTLE + LIGHTS * LIGHT + this.between(HOLD);
    this.cool = driver.copy();
    this.cool.pacing = (_s, planned) => planned * this.easing(this.player);
    const step = ground.data.step, n = ground.n, times = planTimes(Float64Array.from({ length: n }, (_, i) => driver.targetAt(i * step, PACE_TIMES)), step);
    this.at = Float64Array.from({ length: n + 1 }, (_, i) => times(0, i === n ? 0 : i * step));
    for (let i = 1; i <= n; i++) if (this.at[i] <= this.at[i - 1]) this.at[i] = this.at[i - 1] + step / Math.max(driver.targetAt(i * step, PACE_TIMES), 1); // planTimes stops at half a lap
    this.lap = this.at[n];
    this.did = new Float32Array(n);
    this.longest = this.corners.reduce((most, c) => Math.max(most, this.straight({ s: c.apex + 1 } as Racer)), 0);
    const racer = (id: number, car: Car): Racer => ({ id, car, s: 0, d: 0, progress: 0, side: 0, spin: null, spins: 0, ghost: false, laps: [], finished: null, tow: 0, towBy: null, gain: 0 });
    const boxes = Array.from({ length: o.rivals + 1 }, (_, i) => i).filter((i) => i !== this.box);
    this.rivals = boxes.map((box, i) => {
      const car = new Car(structuredClone(params), ground), p = gridPose(ground, box, footprint(params).front);
      car.params.assists = { ...car.params.assists, autoShift: true };
      car.reset(v3(p.x, 0, p.z), p.heading);
      return { ...racer(i + 1, car), rider: new Rider(driver, car, ground, this.rnd, craft), battery: new Battery(this.spec.battery, car), short: 0, go: this.between(this.spec.reaction), slipEnds: -1, spinAt: Infinity, caught: false, still: 0, lost: 0 };
    });
    this.racers = [racer(0, player), ...this.rivals];
    this.ghostFor = this.racers.map(() => 0);
    this.planned(o.plan ?? null);
    this.place();
  }

  /** The track's energy plan has been worked out. */
  planned(plan: EnergyPlan | null): void { this.zones = plan?.straightZones ?? null; for (const r of this.rivals) r.battery.plan = plan; }

  private between([a, b]: readonly [number, number]): number { return a + (b - a) * this.rnd(); }

  get player(): Racer { return this.racers[0]; }
  /** The player's car stays where it is: the lights are not out yet. */
  get held(): boolean { return this.phase === 'grid' || this.phase === 'lights'; }

  /** The player's car has been put in its grid box: count everyone's distance from there. */
  place(): void {
    for (const r of this.racers) {
      const p = this.o.ground.locate(r.car.state.pos.x, r.car.state.pos.z);
      if (!p) continue;
      r.s = p.s;
      r.d = p.d;
      r.progress = p.s > this.length / 2 ? p.s - this.length : p.s;
      r.side = p.d - this.lineAt(p.s);
    }
    for (const r of this.rivals) r.rider.moved(r.side);
    this.trail.clear(this.player);
    this.furthest = this.player.progress;
  }

  private lineAt(s: number): number { const n = this.o.ground.n; return this.o.driver.offset[((Math.round(s / this.o.ground.data.step) % n) + n) % n]; }

  /** Runs the lights, in real time. Returns what just happened. */
  tick(dt: number): 'light' | 'go' | null {
    if (!this.held) return null;
    this.clock += dt;
    if (this.clock >= this.go) { this.phase = 'race'; this.lights = 0; return 'go'; }
    const lit = clamp(Math.floor((this.clock - SETTLE) / LIGHT) + 1, 0, LIGHTS);
    if (lit <= this.lights) return null;
    this.phase = 'lights';
    this.lights = lit;
    return 'light';
  }

  /** Seconds from the start line at the pace gaps are counted in. */
  private secondsTo(progress: number): number {
    const laps = Math.floor(progress / this.length), f = (progress - laps * this.length) / this.o.ground.data.step, i = Math.min(Math.floor(f), this.at.length - 2);
    return laps * this.lap + this.at[i] + (this.at[i + 1] - this.at[i]) * (f - i);
  }

  /** Seconds racer a is ahead of racer b. */
  gap(a: Racer, b: Racer): number { return this.secondsTo(a.progress) - this.secondsTo(b.progress); }

  /**
   * Moves the player's car when nobody is driving it: cooling down after the flag. False: the player drives, and the caller steps it.
   */
  takes(dt: number): boolean {
    const p = this.player;
    if (this.held) return true;
    if (p.finished === null) return false;
    p.car.step(dt, { ...idleControls(), ...this.cool.drive(p.car) });
    collideWalls(p.car, this.o.ground);
    return true;
  }

  /** The rivals the slipstream hold can see: also one that turns see-through for a moment to give way, but not one just put back on the road. */
  private marks(): Mark[] { return this.rivals.filter((r) => !(r.ghost && this.ghostFor[r.id] > GIVES) && r.finished === null).map((r) => ({ ...this.seen(r), id: r.id })); }

  /** Seconds of straight the player has left before a turn is theirs to take: to its braking point, or to where the road turns; 0 from there on. */
  get toTurn(): number {
    const p = this.player, v = Math.max(p.car.forwardSpeed, 10), L = this.length, a = TURN_BRAKES
    let left = this.road.left(p.s) - TURN_IN * v;
    for (const c of this.slowest) left = Math.min(left, (((c.apex - p.s) % L) + L) % L - Math.max(0, v * v - c.v * c.v) / (2 * a)); // all of them: a hard one can hide behind an easy one
    return Math.max(0, left / v);
  }
  private turnNear = false;
  /** Whether that is less than `seconds` off: sooner than it looks while they still gain speed, as the braking point comes to meet them. */
  private turnIn(seconds: number): boolean {
    const gains = Math.max(0, this.player.car.state.gForce.x) * 9.81;
    return this.toTurn < seconds * (1 + gains / TURN_BRAKES);
  }
  /** The player is in a turn, or as good as: nothing holds the slipstream for them there. */
  get turning(): boolean { return this.turnIn(TURN_TAKES); }

  /** Someone is near enough ahead for the player to be in their slipstream: what the meter shows, and what the hold needs. */
  get inTow(): boolean {
    const p = this.player;
    return this.phase === 'race' && p.finished === null && Follower.within(p.s, this.marks(), this.long, this.length);
  }
  /** And there is straight left to hold on to it. */
  get canHold(): boolean { return !this.turning && this.inTow; }
  /** The game is steering the player in a slipstream. */
  get holding(): boolean { return this.follower !== null; }
  /** It has nobody to follow any more. */
  private get losing(): boolean { return this.holding && this.lostFor > WARNS; }
  /** Why it is about to give the steering back: a turn is coming, the player has gone past the last one there was, or has dropped out of range. Null: it is not. */
  get ending(): 'turn' | 'past' | 'lost' | null { return !this.follower ? null : this.turnNear ? 'turn' : !this.losing ? null : this.follower.past ? 'past' : 'lost'; }

  /** The player is after somebody's place, or next to them: no time to recharge the battery with the foot down, as the energy plan does at
   *  the end of a straight. A rival in a fight does not either (battery.ts). */
  get fighting(): boolean {
    const p = this.player;
    return this.phase === 'race' && p.finished === null && (this.holding || p.tow > FIGHTS_TOW || p.gain > FIGHTS_GAIN || this.rivals.some((r) => !r.spin && Math.abs(r.progress - p.progress) < BATTLE));
  }

  /** The player asks to be kept in the slipstream ahead. False: there is none in range. */
  hold(): boolean {
    if (!this.holding && this.canHold) { this.follower = new Follower(this.o.driver, this.player.car, this.o.ground, this.player.side, this.corners, () => this.toTurn); this.lostFor = 0; this.turnNear = false; }
    return this.holding;
  }
  /** The player steers again. */
  letGo(): void { this.follower = null; }

  /** How the player's machine is steered this step while the slipstream is held, their own pedals moving it; null when they steer. It ends by itself when there is
   *  nobody left to follow, and always before a turn. */
  follow(dt: number): ReturnType<Follower['steer']> | null {
    const f = this.follower, p = this.player;
    if (!f) return null;
    this.turnNear ||= this.turnIn(TURN_WARNS); // and it stays said
    this.lostFor = f.lost || this.losing ? this.lostFor + dt : 0; // once it has said so it ends, whoever comes into range meanwhile
    if (p.finished !== null || this.lostFor > HANDOVER || this.toTurn <= 0) { this.letGo(); return null; }
    return f.steer(p.s, p.side, () => this.marks(), dt);
  }

  /** Share of full speed for a racer who has finished: easing down, as on a slowing-down lap. */
  private easing(r: Racer): number { return 1 - (1 - COOL) * smooth01((this.time - (r.finished ?? this.time)) / COOL_FOR); }

  /** Back on the road where it stopped, rolling, and untouchable until there is room. */
  private rejoin(r: Rival): void {
    const g = this.o.ground, old = r.car.state, s = g.locate(old.pos.x, old.pos.z)?.s ?? r.s, at = sideOf(g, s, roadSide(g, old.pos.x, old.pos.z));
    r.car.reset(v3(at.x, 0, at.z), at.heading, REJOIN);
    const now = r.car.state;
    Object.assign(now, { time: old.time, soc: old.soc, lapRecharge: old.lapRecharge, lapDistance: old.lapDistance });
    now.wheels.forEach((wheel, i) => Object.assign(wheel, { tempSurface: old.wheels[i].tempSurface, tempBulk: old.wheels[i].tempBulk }));
    this.locate(r);
    r.rider.moved(r.side);
    this.untouchable(r);
  }

  private untouchable(r: Racer, seconds = CLEAR): void {
    r.ghost = true;
    this.ghostFor[r.id] = Math.max(seconds, this.ghostFor[r.id]);
  }

  /** Where the player starts again from with the reset key: where their accident happened, on the road, and never further on than they are. */
  back(): { x: number; z: number; heading: number } {
    const g = this.o.ground, { s, d } = this.trail.back(this.player), n = g.n, w = Math.max(0, g.data.halfWidth[((Math.round(s / g.data.step) % n) + n) % n] - ASIDE);
    return sideOf(g, s, clamp(d, -w, w));
  }

  /** The player has gone back over the line they had crossed already: that lap is counted, and is not timed again. */
  get repeats(): boolean { return Math.floor(this.furthest / this.length) > Math.floor(this.player.progress / this.length); }

  /** The player has left the track or leans on a barrier: a strike, as in races online. False: it does not count, as a rival has just hit them. */
  breach(): boolean {
    if (this.pending || this.held || this.player.finished !== null) return false;
    this.excused = this.time < this.hitAt + PUSHED_S;
    if (this.excused) return false;
    this.strikes++;
    return this.pending = true;
  }
  /** That strike stands: how many there are now, 0 if there was none. `cut`: it gained them time too, which counts even after a knock. */
  stand(cut = false): number {
    if (cut && this.excused) this.strikes++;
    else if (!this.pending) return 0;
    this.pending = this.excused = false;
    if (cut) this.cuts++;
    return this.strikes;
  }
  /** It was a spin or a crash, and cost them enough. */
  cancel(): void { this.excused = false; if (this.pending) { this.pending = false; this.strikes--; } }
  /** Seconds added to the player's time for their strikes. */
  get penalty(): number { return limitsPenaltyMs(this.strikes, this.cuts) / 1000; }
  /** Race time it took the flag at, or is on course for, with the penalty. */
  private ends(r: Racer): number { return (r.finished ?? this.time + Math.max(0.1, this.secondsTo(this.o.laps * this.length) - this.secondsTo(r.progress))) + (r.id ? 0 : this.penalty); }
  /** What the order goes by: once the player is home, the same times as the result. */
  private home(r: Racer): number { return this.final ? this.final.find((f) => f.id === r.id)!.time : r.finished === null && this.player.finished === null ? Infinity : this.ends(r); }

  /** The player put their own car back on the road (the reset key). */
  recovered(): void {
    const p = this.player;
    this.letGo();
    this.locate(p);
    this.trail.clear(p);
    this.untouchable(p);
    if (this.phase === 'race' && p.finished === null) this.trouble();
  }

  private locate(r: Racer): void {
    const S = r.car.state, p = this.o.ground.locate(S.pos.x, S.pos.z);
    if (!p) return;
    let ds = p.s - r.s;
    if (ds > this.length / 2) ds -= this.length; else if (ds < -this.length / 2) ds += this.length;
    const before = r.progress;
    r.progress += ds;
    r.s = p.s;
    r.d = p.d;
    r.side = p.d - this.lineAt(p.s);
    // Over the line: the lap is timed to where the front wheel met it within this step.
    const lap = r.laps.length + 1;
    if (r.finished === null && this.phase !== 'grid' && before < lap * this.length && r.progress >= lap * this.length) {
      const late = (r.progress - lap * this.length) / Math.max(1, Math.hypot(S.vel.x, S.vel.z)), at = this.time - late;
      r.laps.push(at - r.laps.reduce((a, b) => a + b, 0));
      if (r.id) r.car.newLap(); // what the brakes may give back is counted by the lap, for the player too
      if (r.laps.length >= this.o.laps) r.finished = at;
    }
  }

  private seen(r: Racer): Seen {
    const S = r.car.state, v = Math.hypot(S.vel.x, S.vel.z);
    return { s: r.s, side: r.side, d: r.d, v, down: !!r.spin, player: r.id === 0, drift: r.id ? 0 : this.drift(r) };
  }

  /** m/s a racer moves to the right across the road. */
  private drift(r: Racer): number {
    const S = r.car.state, p = this.o.ground.locate(S.pos.x, S.pos.z);
    return p ? S.vel.x * p.nx + S.vel.z * p.nz : 0;
  }

  /** Whether the player is in control: on the road, pointing the way they go and the way the road goes, and not into a wall. */
  private inControl(p: Racer, wall: number): boolean {
    if (wall > HIT || this.slow > 1) return false;
    const S = p.car.state, g = this.o.ground, v = Math.hypot(S.vel.x, S.vel.z), nose = qRotate(S.rot, v3(1, 0, 0));
    if (Math.abs(p.d) > g.data.halfWidth[Math.floor(p.s / g.data.step) % g.n] + OFF_ROAD) return false;
    const h = g.poseAt(p.s).heading, l = Math.hypot(nose.x, nose.z) || 1;
    if ((nose.x * Math.cos(h) - nose.z * Math.sin(h)) / l < WRONG_WAY) return false;
    return v < 6 || (nose.x * S.vel.x + nose.z * S.vel.z) / (l * v) > Math.cos(SLIDES);
  }

  /** Its driver loses it: it spins, away from what hit it. (The player always has the wheel of their own car: a knock is only trouble once it has
   *  stopped them, see step.) */
  private lose(r: Rival, why: Cause): void {
    if (r.spin) return;
    const S = r.car.state, right = qRotate(S.rot, v3(0, 0, 1));
    r.spin = new Spin(r.car, this.o.ground, S.vel.x * right.x + S.vel.z * right.z < 0 ? -1 : 1);
    r.spins++;
    this.crashes.push({ id: r.id, t: this.time, why });
  }

  /** The player is in trouble: whoever is near may get caught up in it, and the rest take it easy (pack.ts). */
  private trouble(): void {
    if (this.time < this.troubleAt + TROUBLE_EVERY) return;
    this.troubleAt = this.time;
    let most = Math.floor(this.rivals.length / 2);
    for (const r of this.rivals) {
      const gap = this.gap(r, this.player);
      if (most <= 0 || r.spin || r.finished !== null || gap < JOIN_NEAR[0] || gap > JOIN_NEAR[1] || this.rnd() > this.spec.join / 2 ** r.spins) continue;
      r.spinAt = this.time + this.between(JOIN_AFTER);
      r.caught = true;
      most--;
    }
  }

  /** Who is in whose slipstream. */
  private wakes(): void {
    for (const r of this.racers) {
      const S = r.car.state;
      let most = 0, by: number | null = null;
      if (!r.ghost && !r.spin) for (const o of this.racers) {
        if (o === r || o.ghost || o.spin) continue;
        const share = shelterFrom(S.pos, o.car.state, this.long);
        if (share > most) { most = share; by = o.id; }
      }
      if (r.id && this.player.towBy === r.id) most = Math.min(most, TOW_LEFT * this.player.tow); // the player comes first in racers
      r.tow += (most - r.tow) * (WAKE_EVERY / WAKE_EASE);
      r.towBy = most > 0.02 ? by : null;
    }
  }

  /** What rival r is up to, when it shows: covering the inside, in someone's tow, or lining up a pass. */
  doing(r: Racer): 'defend' | 'tow' | 'attack' | null {
    const rider = this.rivals[r.id - 1]?.rider;
    if (!rider || r.spin || r.finished !== null) return null;
    if (rider.guard) return 'defend';
    if (rider.attacking) return 'attack';
    return r.tow > 0.06 ? 'tow' : null;
  }

  /** A racer's battery: its share of a full one, whether it is using the extra power of an attack, and whether it is spent. */
  power(r: Racer): { charge: number; boosting: boolean; spent: boolean } {
    const b = this.rivals[r.id - 1]?.battery;
    return { charge: r.car.state.soc / r.car.params.powertrain.esCapacity, boosting: b?.boosting ?? false, spent: b?.spent ?? false };
  }

  /** Seconds the rivals' physics is behind the player's. */
  get behind(): number { return this.owed; }

  /** The player has hardly moved for a second: they have crashed, or are stuck. */
  get playerDown(): boolean { return this.slow > 1; }

  /** One physics step of everyone else, after the player's own. `wall`: how hard the player hit a wall in it, m/s. */
  step(dt: number, wall = 0): void {
    if (this.held) return;
    const p = this.player;
    this.time += dt;
    this.locate(p);
    if (p.finished !== null) { if (this.time > p.finished + Math.max(AFTER, this.penalty) || this.racers.every((r) => r.finished !== null)) this.close(); }
    else {
      const S = p.car.state, slow = Math.hypot(S.vel.x, S.vel.z) < 0.35 * this.o.driver.targetAt(p.s, 0.5) && this.time > 6;
      if (slow && this.slow <= 1 && this.slow + dt > 1) this.trouble(); // spun, or stuck in the gravel
      this.slow = slow ? this.slow + dt : 0;
    }
    this.furthest = Math.max(this.furthest, p.progress);
    this.trail.note(p, this.inControl(p, wall), dt);
    this.did[this.spot(p.s)] = p.car.forwardSpeed;
    if (this.time >= this.wakeAt) { this.wakeAt = this.time + WAKE_EVERY; this.wakes(); }
    p.gain = p.finished !== null ? 0 : towed(p.car, p.tow, p.gain, dt);
    this.fade(p, dt);
    this.owed += dt;
    if (this.owed >= RIVAL_DT - 1e-9) { const h = this.owed; this.owed = 0; for (const r of this.rivals) this.stepRival(r, h); this.touch(); }
  }

  private fade(r: Racer, dt: number): void {
    if (!r.ghost || (this.ghostFor[r.id] -= dt) > 0) return;
    r.ghost = this.racers.some((o) => o !== r && between(o.car.state, r.car.state, this.foot).gap < ROOM_AGAIN);
  }

  private stepRival(r: Rival, dt: number): void {
    const { car, rider } = r, S = car.state;
    if (r.id === 1) this.pack.update(this.time, (k) => this.hunts.now[k] === 'strike');
    this.fade(r, dt);
    if (r.spin) {
      if (r.spin.step(dt)) { r.spin = null; this.rejoin(r); }
      this.locate(r);
      return;
    }
    this.temper(r, dt);
    const cmd = rider.ride(r.s, r.side, this.time, () => this.racers.filter((o) => o !== r && !o.ghost).map((o) => this.seen(o)), dt), waits = this.time < r.go;
    if (!r.ghost && !this.player.ghost && !waits) this.shy(r, cmd);
    const to = this.gap(r, this.player), job = rider.attacking ? 'attack' : rider.pressed ? 'defend' : r.short > BEHIND ? 'close' : to < 0 && to > -FOLLOWS ? 'follow' : rider.chasing ? 'chase' : null;
    const power = r.battery.use(job, { s: r.s, throttle: cmd.throttle, toBrake: this.straight(r), alone: !rider.pressed, near: rider.chasing, longest: this.longest, left: this.o.laps - r.progress / this.length, theirs: this.player.car.state.soc / this.player.car.params.powertrain.esCapacity }, dt);
    car.step(dt, { ...idleControls(), ...cmd, ...power, ...(this.zones && { aeroZone: inZones(this.zones, r.s, this.length) }), ...(waits && { throttle: 0 }), shiftUp: false, shiftDown: false }); // it has an automatic gearbox
    r.gain = towed(car, r.tow, r.gain, dt);
    const wall = collideWalls(car, this.o.ground);
    this.locate(r);
    const speed = Math.hypot(S.vel.x, S.vel.z);
    if (wall > SPINS) this.lose(r, 'wall');
    else if (this.time > r.spinAt && speed > 12) {
      // The rear lets go in the next real corner, or on its own if none comes.
      if (Math.abs(S.gForce.z) > 1.8 || this.time > r.spinAt + 6) { r.spinAt = Infinity; this.lose(r, r.caught ? 'caught' : 'slip'); }
    }
    // Going nowhere, or lost in the scenery: back on the road.
    r.still = speed < STUCK_V && this.time > 6 ? r.still + dt : 0;
    r.lost = Math.abs(r.d) > this.o.ground.data.halfWidth[Math.floor(r.s / this.o.ground.data.step) % this.o.ground.n] + 1 ? r.lost + dt : 0;
    if (r.still > STUCK_FOR || r.lost > LOST_FOR) { r.still = r.lost = 0; this.rejoin(r); }
  }

  /** A rival's car about to run into the player eases off and leans away a little, as a driver would. */
  private shy(r: Rival, cmd: ReturnType<Rider['ride']>): void {
    const how = shies(r.car.state, this.player.car.state, this.foot);
    if (!how) return;
    cmd.throttle *= Math.max(0, 1 - 2 * how.brake);
    cmd.brake = Math.max(cmd.brake, SHY.brake * how.brake);
    if (Math.abs(how.steer) > SHY.stays) r.rider.stay();
    const v = Math.max(r.car.forwardSpeed, 5), base = r.car.params.front.x - r.car.params.rear.x;
    cmd.steer = clamp(cmd.steer + Math.sign(how.steer) * Math.min(SHY.steer, (Math.abs(how.steer) * SHY.across * base) / (v * v)), -0.3, 0.3);
  }

  /** Index of the place at lap distance s in the track's data. */
  private spot(s: number): number { const n = this.o.ground.n; return ((Math.floor(s / this.o.ground.data.step) % n) + n) % n; }

  /** Seconds of straight a rival has before it: to the next braking point. */
  private straight(r: Racer): number {
    const c = nextCorner(this.corners, r.s, this.length);
    return !c ? 60 : c.toBrake > 0 ? (this.secondsTo(r.s + c.toBrake) - this.secondsTo(r.s)) * PACE_TIMES : 0;
  }

  /** The player is on the last lap. */
  get lastLap(): boolean { return this.player.progress >= (this.o.laps - 1) * this.length; }

  /** What it has for an attack on the player. */
  private means(r: Rival): Means | undefined {
    const b = r.battery, p = this.player;
    const c = nextCorner(this.corners, r.s, this.length), to = Math.max(0, c?.toBrake ?? 0), seconds = this.straight(r);
    let ahead = p.progress - r.progress;
    ahead -= Math.round(ahead / this.length) * this.length;
    const run = r.rider.stuck && seconds > TIME_TO ? Infinity : seconds > 0.5 ? ((r.car.forwardSpeed - p.car.forwardSpeed) * Math.min(seconds, RUN_FOR)) / (Math.max(0, ahead) + this.long) : 0;
    const straight = c && seconds > TRIES && Math.abs(this.o.driver.bendAt(r.s)) < KINK ? c.corner.brake : null;
    // Who is quicker: against what the player did at this very place, as out of a corner the one ahead always is. And the metres
    // between them grow with the speed, to what they come to at the end of the straight.
    const faster = r.car.forwardSpeed - (this.did[this.spot(r.s)] || p.car.forwardSpeed);
    const need = -this.gap(r, p) * PACE_TIMES * this.o.driver.targetAt(r.s + to, PACE_TIMES) + this.long + CLEAR_BY;
    return { fit: b.ready, dry: b.dry, edge: b.charge - p.car.state.soc / p.car.params.powertrain.esCapacity, run, straight, able: b.wins(r.s, to, seconds, faster, p.car, this.lastLap) > need };
  }

  /** How it drives from here on: what the pack asks of it, and its own mistakes. */
  private temper(r: Rival, dt: number): void {
    const { rider } = r, p = this.player, total = this.o.laps * this.length;
    if (r.finished !== null) { rider.cruise = Math.min(rider.cruise, this.easing(r)); rider.over = 0; rider.racing = false; rider.hunt = null; r.spinAt = Infinity; return; } // home: no more mistakes
    const ref = p.finished === null ? p : r, left = (total - ref.progress) / this.length; // the player is home: ride your own race to the flag
    const gap = this.gap(r, p), i = r.id - 1;
    const aim = this.hunts.update(i, this.time, gap, r.towBy === 0 && r.tow > 0.05, this.playerDown || p.finished !== null || r.ghost, dt, () => this.pack.take(i),
this.means(r));
    const { pace, cruise } = this.pack.ride(i, p.finished === null ? gap : this.pack.want[i], this.time, left, this.playerDown, dt, aim);
    r.short = (aim ?? this.pack.want[i]) - gap;
    rider.tow = r.tow;
    rider.spent = r.battery.spent;
    rider.drives = !this.playerDown && gap > -FOLLOWS && (gap < 0 || rider.attacking) ? this.spec.pace[1] : this.playerDown || gap > WAITS ? 0 : Math.min(KEEPS_ON, this.spec.pace[1]);
    rider.hunt = this.hunts.now[i];
    rider.racing = this.time > TACTICS;
    rider.yields = aim === null && left > 0.7 && this.pack.yields(i, gap);
    rider.pace = pace;
    rider.cruise = cruise;
    if (this.time > r.slipEnds) rider.over = 0;
    if (this.time > 8 && this.time > r.slipEnds && this.rnd() < (this.spec.slips / 60) * dt) {
      if (this.rnd() < this.spec.slipFalls) { r.spinAt = this.time; r.caught = false; }
      else rider.over = 0.12;
      r.slipEnds = this.time + 3;
    }
  }

  /** Cars against each other, once each has moved: the same knock for everyone, the player too (bump.ts). Only a racer who has just rejoined, or
   *  is squashed against a wall (manners.ts), cannot be touched. */
  private touch(): void {
    const p = this.player, all = this.racers;
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j];
      if (a.ghost || b.ghost) continue;
      if (squashed(a.car.state, b.car.state, this.foot)) { this.untouchable(a === p || b.progress < a.progress ? b : a, GIVES); continue; }
      const v = p.car.forwardSpeed, t = a === p ? touching(a.car, b.car) : null, A = a.car.state.vel, B = b.car.state.vel;
      const theirs = !!t && (A.x + B.x) * t.nx + (A.z + B.z) * t.nz > 0; // the rival moves into the player more than the player into it
      if (bump(a.car, b.car) <= 0 || a !== p) continue;
      if (theirs) this.hitAt = this.time;
      p.gain = Math.max(0, p.gain - Math.max(0, v - p.car.forwardSpeed)); // speed won in the tow, and lost again
    }
  }

  /** The order now, leader first; gaps in seconds to the leader (null for the leader). */
  standings(): Standing[] {
    const order = [...this.racers].sort((a, b) => (this.home(a) === this.home(b) ? 0 : this.home(a) - this.home(b)) || b.progress - a.progress), first = order[0];
    return order.map((r, i) => ({
      id: r.id, place: i + 1, finished: r.finished === null ? null : this.home(r), best: r.laps.length ? Math.min(...r.laps) : null, laps: r.laps.length, down: !!r.spin,
      gap: i === 0 ? null : this.home(r) < Infinity ? this.home(r) - this.home(first) : Math.max(0, this.gap(first, r)),
    }));
  }

  private final: Result[] | null = null;
  private close(): void {
    this.final ??= this.results();
    this.phase = 'over';
  }

  /** The result: those still on the road when it closed get the time they were on course for. */
  results(): Result[] {
    if (this.final) return this.final;
    return this.racers
      .map((r) => ({ id: r.id, time: this.ends(r), penalty: r.id ? 0 : this.penalty, best: r.laps.length ? Math.min(...r.laps) : null, spins: r.spins, estimated: r.finished === null }))
      .sort((a, b) => a.time - b.time)
      .map((r, i) => ({ ...r, place: i + 1 }));
  }
}
