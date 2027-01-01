// The player's own slipstream in an online race. Every game works out only its own car's, from the other cars as it draws them, as it
// does for contact (contact.ts): nothing about it goes over the network, and everyone has the same.
import type { Car } from '../car';
import { footprint } from '../contact';
import type { Vec3 } from '../math';
import { shelterFrom, towed } from './tow';

const EASE = 0.25; // s to feel it come and go, as in races against the computer: late packets do not make it flicker
const FIGHTS_TOW = 0.05, FIGHTS_GAIN = 1; // share of drag, or m/s won, that mean the player is racing someone
const FIGHTS_WITHIN = 25, FIGHTS_CHARGE = 0.25; // m between the cars, and share of the battery left: further back or lower, recharging matters more

export class Wake {
  /** Share of the car's drag gone now. */
  share = 0;
  /** m/s up on driving in clear air. */
  gain = 0;
  private most = 0;
  private close = false;
  private readonly long: number;

  constructor(private readonly car: Car) {
    const f = footprint(car.params);
    this.long = f.front - f.rear;
  }

  /** Once a frame: the cars that leave a wake. */
  look(others: readonly { pos: Vec3; vel: Vec3 }[]): void {
    this.most = 0;
    this.close = false;
    const { pos } = this.car.state;
    for (const o of others) {
      const share = shelterFrom(pos, o, this.long);
      if (share > this.most) this.most = share; // not Math.max: that would keep a NaN from a broken update
      if (Math.hypot(o.pos.x - pos.x, o.pos.z - pos.z) - this.long < FIGHTS_WITHIN) this.close = true;
    }
  }

  /** One physics step, after the car's own. `lost`: m/s it lost in it to a wall or another car. */
  step(dt: number, lost = 0): void {
    this.gain = Math.max(0, this.gain - lost);
    this.share += (this.most - this.share) * Math.min(1, dt / EASE);
    if (this.share < 1e-4) this.share = 0;
    this.gain = this.share || this.gain ? towed(this.car, this.share, this.gain, dt) : 0;
  }

  clear(): void { this.share = this.gain = this.most = 0; this.close = false; }

  /** After a place: the car should not hold back to recharge now. */
  get fighting(): boolean {
    const { state, params } = this.car;
    return this.close && state.soc > FIGHTS_CHARGE * params.powertrain.esCapacity && (this.share > FIGHTS_TOW || this.gain > FIGHTS_GAIN);
  }
}
