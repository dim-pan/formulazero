// What a rival does with its car's battery. It is the player's own battery, under the same rules (car.ts, params.ts): charged on the
// brakes, spent down the straights, with the extra power of an attack only for whoever is close behind someone. Riding along, a rival
// follows the track's own energy plan (strategy.ts), as the player's car does: every track gives back and asks for energy in other
// places, and the plan knows where a joule buys the most time on this one. On top of that come the fights. An attack spends what there
// is on the straight in front of it, so every pass has a price: the rival is behind its plan then, short of power until it has caught
// up, and that is when it can be passed back. How empty it runs itself, and how soon it is over it, is the level's (game balance).
import type { Car, Controls } from '../car';
import { smooth01 } from '../math';
import { deployNow, inZones, SUPERCLIP_KW, type EnergyPlan } from '../strategy';
import type { LevelSpec } from './levels';

const SAVES = 0.5; // share of a full battery kept without a plan
const READY = 0.2; // charged enough to attack
const CHASE = 0.12; // how far below its plan it goes for a place from another rival, and what it always keeps for the player
const KEEPS = 0.3;
const FIGHTS = 0.28; // charge it keeps behind the player for when it comes to the fight, unless they have less
const CLOSE_UP = 0.4; // charge it keeps for the attack when it has fallen back and wants to be in touch again
const SPENT = 0.2, RECOVERED = 0.26; // charge below which it is short of power, and from which it is over it
const BEHIND = 0.1; // this far below its plan it counts as having spent something: it wins that back bit by bit
const ASIDE = 0.05; // it never means to save more than this above what it has: some of what the brakes give it always uses
const EMPTIES = 0.35; // laps before the flag from which it uses up what it has
const FLAT_OUT = 0.95; // throttle from which the extra power is worth it
const USABLE = 2, WORTH = 0.4; // s of straight that make it worth spending on, and share of the track's longest: what there is goes where it wins most
const TOO_LATE = 0.5; // s before the brakes from which spending more wins nothing
const CLIP_FROM = 60, CLIP_KW = 200; // m/s from which it charges with its foot down when nobody is near, as cars do at the end of a straight, and how hard
const GAINS = 2.6; // m/s^2 the power of an attack and the slipstream win on someone who is not using theirs (estimate, from simulated races)
const SHOWS = 50e3; // W that count as deploying

/** Going for the player's place, for another rival's, holding its own, getting back in touch, or saving up behind the player. */
export type Job = 'attack' | 'chase' | 'defend' | 'close' | 'follow' | null;

/** What it needs to know: where it is on the lap (m), s to the next braking point, and laps to the flag. `alone`: nobody close behind; `near`: close enough behind
 *  someone for the rules to allow the extra power; `theirs`:
 *  what the player has left, as a share of a full battery; `longest`: s of the track's longest straight. */
export interface Riding { s: number; throttle: number; toBrake: number; alone: boolean; near: boolean; left: number; theirs: number; longest: number }

export class Battery {
  /** Short of power: it has spent what it had, and is saving up again. */
  spent = false;
  /** Using the extra power of an attack now. */
  boosting = false;
  /** The track's energy plan, once it is worked out. */
  plan: EnergyPlan | null = null;
  private usable = false; // on a straight worth spending on
  private debt = 0; // share of a full battery it is allowed to be behind its plan

  constructor(private spec: LevelSpec['battery'], private car: Car) {}

  /** Share of a full battery. */
  get charge(): number { return this.car.state.soc / this.car.params.powertrain.esCapacity; }
  /** Has what an attack takes. */
  get ready(): boolean { return this.charge > READY; }
  /** An attack has used up what it may. */
  get dry(): boolean { return this.charge < this.spec.least + 0.02; }

  /** Metres it wins on the player with an attack from here to the next braking point, `to` m on and `seconds` away, `faster` m/s quicker
   *  already. Their car uses its battery where the plan says, if it has any (`theirs`, share of a full one): the straights where it does
   *  not are the ones to attack on. */
  wins(s: number, to: number, seconds: number, faster: number, theirs: number): number {
    const { mguk, esCapacity } = this.car.params.powertrain, full = (esCapacity * mguk.efficiency) / mguk.maxPower; // s of full power in a full battery
    const mine = Math.min(seconds, Math.max(0, this.charge - this.spec.least) * full), other = Math.min(seconds, Math.min(theirs, this.uses(s, to)) * full);
    const more = Math.max(-seconds, mine - other), after = Math.max(0, seconds - Math.max(mine, other)); // s of power it has over them, and s at the speed that gave
    return faster * seconds + Math.sign(more) * 0.5 * GAINS * more * more + GAINS * more * after;
  }

  /** Share of a full battery the plan spends on the next `to` m. */
  private uses(s: number, to: number): number {
    const p = this.plan;
    if (!p) return 0;
    const n = p.deployAhead.length, at = (x: number) => p.deployAhead[Math.floor((((x % p.length) + p.length) % p.length) / p.step) % n], a = at(s), b = at(s + to);
    return (a >= b ? a - b : a + p.deployAhead[0] - b) / this.car.params.powertrain.esCapacity;
  }

  /** Share of a full battery the plan has here. */
  private planned(s: number): number {
    const p = this.plan;
    if (!p) return SAVES;
    const n = p.harvestAhead.length, i = Math.floor((((s % p.length) + p.length) % p.length) / p.step) % n;
    return (p.endSoc - p.harvestAhead[i] + p.deployAhead[i]) / this.car.params.powertrain.esCapacity;
  }

  /** What it does with it in this physics step. */
  use(job: Job, on: Riding, dt: number): Pick<Controls, 'deploy' | 'boost' | 'superclipKw'> {
    const { spec, charge, plan, car } = this, P = car.params.powertrain, planned = this.planned(on.s), last = smooth01(on.left / EMPTIES);
    // Behind the player every straight worth it is one to gain on: it uses what it has, from the start, where speed pays off the longest.
    const late = on.toBrake < TOO_LATE;
    if (late) this.usable = false; else if (on.toBrake > Math.max(USABLE, WORTH * on.longest)) this.usable = true;
    const holds = this.usable ? Math.max(spec.least, Math.min(FIGHTS, on.theirs)) : Math.max(spec.least, Math.min(Math.max(planned, spec.saves), on.theirs));
    if (charge < SPENT) this.spent = true; else if (charge > RECOVERED) this.spent = false;
    // Having spent more than planned it starts again from what is left, and saves up bit by bit.
    this.debt = Math.max(0, planned - charge - ASIDE, this.debt - spec.recovers * dt);
    if (planned - charge < BEHIND && !this.spent) this.debt = 0;
    let deploy: boolean;
    if (job === 'attack') deploy = !late && charge > spec.least * last;
    else if (job === 'chase') deploy = !late && charge > Math.max(KEEPS, planned - CHASE) * last;
    else if (job === 'defend') deploy = !late && charge > Math.min(spec.guards, Math.max(planned - this.debt, spec.least)) * last;
    else if (job === 'close') deploy = !late && charge > (this.usable ? Math.max(spec.least, Math.min(FIGHTS, on.theirs)) : CLOSE_UP) * last;
    else if (job === 'follow') deploy = !late && charge > holds * last;
    else if (this.debt > 0 || !plan) deploy = charge > (planned - this.debt) * last;
    else deploy = deployNow(plan, on.s, car.state.soc, P.rechargePerLap - car.state.lapRecharge, false) || charge > planned * last;
    if (job && on.throttle < FLAT_OUT) deploy = false; // the tyres are the limit there: it would only be burnt
    const boost = (job === 'attack' || job === 'chase' || (job === 'follow' && on.near)) && on.throttle > FLAT_OUT && deploy;
    this.boosting = boost && car.state.mgukPower > SHOWS;
    // Charging with its foot down: where the plan does it, and wherever there is time for it when it is empty.
    const planClips = !!plan && !job && inZones(plan.clipZones, on.s, plan.length) && car.forwardSpeed * 3.6 > plan.clipKmh;
    const clips = on.left > EMPTIES && !deploy && (planClips || (this.spent && on.alone && job !== 'attack' && job !== 'close' && job !== 'follow' && car.forwardSpeed > CLIP_FROM));
    return { deploy, boost, superclipKw: clips ? (planClips ? SUPERCLIP_KW : CLIP_KW) : 0 };
  }
}
