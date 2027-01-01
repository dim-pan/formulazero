import { clamp } from './math';

/** Raw driver input from keyboard, gamepad, touch or a phone controller. */
export interface RawInput {
  steer: number; // -1..1, positive = left
  throttle: number; // 0..1
  brake: number; // 0..1
  analog: boolean; // true for gamepad axes, touch and phone; false for on/off keys
  wheel?: boolean; // a steering wheel (or mouse steering): steer is the fraction of full lock, applied 1:1 (no curve, rate or speed scaling); with analog false the pedals are keys and ramp as on the keyboard
}

export interface ShapingParams {
  maxSteer: number; // road-wheel lock, rad
  steerSpeedRef: number; // m/s where keyboard lock halves
  minSteerScale: number; // floor on the speed reduction
  steerRate: number; // keyboard steer travel per s (normalised)
  steerReturnRate: number;
  throttleRate: number; // keyboard pedal travel per s
  throttleRelease: number;
  brakeRate: number;
  brakeRelease: number;
  padSpeedSensitivity: number; // 0 = none, 1 = same as keyboard
  padSteerGain: number; // gamepad lock at speed, fraction of the keyboard lock; full lock at a standstill
  padSteerCurve: number; // stick response exponent: higher = finer control near centre
  padSteerRate: number; // max steering change per second (normalised); smooths twitchy sticks
  keyAssist: boolean; // keyboard: cap lock at the angle that gives about peak front grip
  keyAssistSlip: number; // that cap as a fraction of the front tyre's peak slip angle (estimate)
  padAssist: boolean; // gamepad/phone: full stick reaches the peak-grip lock, the stick's range rescaled to it
}

/** The car's measured steering window, for the keyboard assist (see Car.steerWindow). */
export interface SteerWindowSource {
  steerWindow(frac: number): [number, number] | null;
}

export const defaultShaping = (): ShapingParams => ({
  maxSteer: 0.3,
  steerSpeedRef: 25,
  minSteerScale: 0.1,
  steerRate: 1.7,
  steerReturnRate: 4,
  throttleRate: 4,
  throttleRelease: 8,
  brakeRate: 6,
  brakeRelease: 9,
  padSpeedSensitivity: 0.9,
  padSteerGain: 0.65,
  padSteerCurve: 2.2,
  padSteerRate: 4,
  keyAssist: true,
  keyAssistSlip: 0.85,
  padAssist: false,
});

/** Starting points for steering feel; every value stays adjustable afterwards. */
export const STEERING_PRESETS: Record<string, Partial<ShapingParams>> = {
  // Default: calm on the gamepad, precise near centre.
  Balanced: {
    maxSteer: 0.3, steerSpeedRef: 25, minSteerScale: 0.1, steerRate: 1.7, steerReturnRate: 4,
    padSteerGain: 0.65, padSteerCurve: 2.2, padSpeedSensitivity: 0.9, padSteerRate: 4,
  },
  // Forgiving: slower steering, more lock reduction at speed. Good for learning the track.
  Stable: {
    maxSteer: 0.28, steerSpeedRef: 22, minSteerScale: 0.085, steerRate: 1.3, steerReturnRate: 3.2,
    padSteerGain: 0.55, padSteerCurve: 2.5, padSpeedSensitivity: 0.95, padSteerRate: 3,
  },
  // Sharper turn-in and quicker corrections for confident drivers.
  Responsive: {
    maxSteer: 0.32, steerSpeedRef: 32, minSteerScale: 0.13, steerRate: 3.0, steerReturnRate: 6,
    padSteerGain: 0.9, padSteerCurve: 1.6, padSpeedSensitivity: 0.7, padSteerRate: 8,
  },
  // Close to direct: little filtering or speed reduction. Twitchy on a gamepad, closest to a wheel.
  Raw: {
    maxSteer: 0.34, steerSpeedRef: 40, minSteerScale: 0.2, steerRate: 4, steerReturnRate: 8,
    padSteerGain: 1.0, padSteerCurve: 1.0, padSpeedSensitivity: 0.3, padSteerRate: 15,
  },
};

const PAD_CAP_OPEN = 4; // 1/s, how fast the pad assist cap may open

const approach = (x: number, target: number, up: number, down: number, dt: number) =>
  target > x ? Math.min(target, x + up * dt) : Math.max(target, x - down * dt);

/** Turns digital key presses into smooth, speed-aware commands so the car is drivable. */
export class InputShaper {
  steer = 0;
  throttle = 0;
  brake = 0;
  padCap = 1; // pad assist: allowed fraction of full-stick lock; opens at a limited rate so lock never jumps

  constructor(public p: ShapingParams = defaultShaping()) {}

  /** Back to rest, as after a car reset. */
  reset(): void {
    this.steer = this.throttle = this.brake = 0;
    this.padCap = 1;
  }

  /** Carries on from the road-wheel angle somebody else was steering, so that taking over does not jerk the car. */
  adopt(steer: number, speed: number): void {
    const p = this.p, scale = Math.max(p.minSteerScale, 1 / (1 + (speed / p.steerSpeedRef) ** 2));
    this.steer = clamp(steer / (scale * p.maxSteer), -1, 1);
  }

  update(raw: RawInput, speed: number, dt: number, car?: SteerWindowSource): { steer: number; throttle: number; brake: number } {
    const p = this.p;
    // Lock narrows with speed (full at a standstill); steering also moves quicker when slow.
    const speedScale = Math.max(p.minSteerScale, 1 / (1 + (speed / p.steerSpeedRef) ** 2));
    const quick = 1 + speedScale;
    if (raw.wheel) {
      // The driver's hands set the angle, as in the real car: no filtering, the full lock at any speed.
      this.steer = clamp(raw.steer, -1, 1);
      this.throttle = raw.analog ? raw.throttle : approach(this.throttle, raw.throttle, p.throttleRate, p.throttleRelease, dt);
      this.brake = raw.analog ? raw.brake : approach(this.brake, raw.brake, p.brakeRate, p.brakeRelease, dt);
      this.padCap = 1;
      return { steer: this.steer * p.maxSteer, throttle: this.throttle, brake: this.brake };
    }
    if (raw.analog) {
      // Stick: response curve, then rate-limited so small twitches don't jerk the car.
      const target = Math.sign(raw.steer) * Math.abs(raw.steer) ** p.padSteerCurve;
      this.steer = approach(this.steer, target, p.padSteerRate * quick, p.padSteerRate * quick, dt);
      this.throttle = raw.throttle;
      this.brake = raw.brake;
      const fast = 1 - speedScale; // 0 at a standstill, toward 1 at speed
      const scale = (1 - p.padSpeedSensitivity * fast) * (1 - (1 - p.padSteerGain) * fast);
      const full = scale * p.maxSteer; // full-stick lock
      const win = p.padAssist ? car?.steerWindow(p.keyAssistSlip) : null;
      // Rescale the stick to the window (never countersteer); tightens at once, opens over about 0.25 s.
      const cap = win ? clamp(Math.max(0, this.steer > 0 ? win[1] : -win[0]) / full, 0, 1) : 1;
      this.padCap = !p.padAssist || cap < this.padCap ? cap : Math.min(cap, this.padCap + PAD_CAP_OPEN * dt);
      return { steer: this.steer * full * this.padCap, throttle: this.throttle, brake: this.brake };
    }
    const toward = Math.abs(raw.steer) > 0 && Math.sign(raw.steer) === Math.sign(this.steer || raw.steer);
    const rate = (toward ? p.steerRate : p.steerReturnRate) * quick;
    this.steer = approach(this.steer, raw.steer, rate, rate, dt);
    this.throttle = approach(this.throttle, raw.throttle, p.throttleRate, p.throttleRelease, dt);
    this.brake = approach(this.brake, raw.brake, p.brakeRate, p.brakeRelease, dt);
    let steer = clamp(this.steer, -1, 1) * speedScale * p.maxSteer;
    // Assist: a held key no longer winds on lock past peak front grip; it never adds lock or countersteers.
    const win = p.keyAssist ? car?.steerWindow(p.keyAssistSlip) : null;
    if (win) {
      const capped = steer > 0 ? Math.min(steer, Math.max(0, win[1])) : Math.max(steer, Math.min(0, win[0]));
      if (capped !== steer) this.steer = capped / (speedScale * p.maxSteer); // no wind-up, so release is instant
      steer = capped;
    }
    return {
      steer,
      throttle: this.throttle,
      brake: this.brake,
    };
  }
}
