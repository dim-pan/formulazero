// When the player takes the steering back from the slipstream hold: the moment they steer. What they were steering already when it began
// does not count until they have let go of it, so it can be switched on while still straightening up. The pedals are theirs all along.
const STEERS = 0.15, TILTS = 0.35; // of full travel; a phone turned like a wheel is never quite still

export class Grab {
  /** `rest`: the steering held since the hold began, at the least it has been since. */
  constructor(private rest: number) {}

  taken(steer: number, phone = false): boolean {
    this.rest = this.rest * steer <= 0 ? 0 : Math.sign(steer) * Math.min(Math.abs(this.rest), Math.abs(steer));
    return Math.abs(steer - this.rest) > (phone ? TILTS : STEERS);
  }
}
