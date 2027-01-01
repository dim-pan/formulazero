// The player's own slipstream in an online race. Every game works out only its own car's, from the other cars as it draws them, as it
// does for contact (contact.ts): nothing about it goes over the network, and everyone has the same.
import type { Car } from '../car';
import { footprint } from '../contact';
import type { Vec3 } from '../math';
import { shelterFrom, towed } from './tow';

const EASE = 0.25; // s to feel it come and go, as in races against the computer: late packets do not make it flicker
const KNOCK = 0.5; // m/s lost in one physics step: no brakes do that, so it was a hit or a reset
const FIGHTS_TOW = 0.05, FIGHTS_GAIN = 1; // share of drag, or m/s won, that mean the player is racing someone

export class Wake {
  /** Share of the car's drag gone now. */
  share = 0;
  /** m/s up on driving in clear air. */
  gain = 0;
  private most = 0;
  private was = 0; // m/s after the last step
  private readonly long: number;

  constructor(private readonly car: Car) {
    const f = footprint(car.params);
    this.long = f.front - f.rear;
  }

  /** Once a frame: the cars that leave a wake. */
  look(others: readonly { pos: Vec3; vel: Vec3 }[]): void {
    this.most = 0;
    for (const o of others) this.most = Math.max(this.most, shelterFrom(this.car.state.pos, o, this.long));
  }

  /** One physics step, after the car's own. */
  step(dt: number): void {
    const knock = this.was - this.car.forwardSpeed;
    if (knock > KNOCK) this.gain = Math.max(0, this.gain - knock);
    this.share += (this.most - this.share) * Math.min(1, dt / EASE);
    if (this.share < 1e-4) this.share = 0;
    this.gain = this.share || this.gain ? towed(this.car, this.share, this.gain, dt) : 0;
    this.was = this.car.forwardSpeed;
  }

  clear(): void { this.share = this.gain = this.most = this.was = 0; }

  /** After a place: the car should not hold back to recharge now. */
  get fighting(): boolean { return this.share > FIGHTS_TOW || this.gain > FIGHTS_GAIN; }
}
