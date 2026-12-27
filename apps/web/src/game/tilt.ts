// Tilt steering shared by the phone controller page (src/pad/) and the on-screen controls: angle maths and motion access.
export const TILT_RANGE_DEG = 35; // wheel rotation for full lock
export const TILT_DEADZONE_DEG = 1.5;
const TILT_SMOOTH = 0.5; // per sensor event, ~60 Hz

/** Clockwise wheel angle (rad) of a phone held sideways, from gravity; works upright, tipped back or flat. */
export function wheelAngle(betaDeg: number, gammaDeg: number, screenDeg: number): number {
  const r = Math.PI / 180;
  const b = betaDeg * r, g = gammaDeg * r, s = screenDeg * r;
  // World up in device axes (x right, y top, z out of the screen in portrait).
  const ux = -Math.cos(b) * Math.sin(g);
  const uy = Math.sin(b);
  // The screen's rightward axis in device axes for this orientation.
  const right = ux * Math.cos(s) - uy * Math.sin(s);
  return Math.asin(Math.max(-1, Math.min(1, -right)));
}

/** Which way the phone is held sideways, from gravity (90 = top edge left); holds `prev` when flat or steering hard. */
export function landscapeSide(betaDeg: number, gammaDeg: number, prev: 90 | 270 | null): 90 | 270 | null {
  const r = Math.PI / 180;
  const ux = -Math.cos(betaDeg * r) * Math.sin(gammaDeg * r); // world up along the device's short axis
  if (Math.abs(ux) < 0.35) return prev;
  const side = ux > 0 ? 90 : 270;
  if (prev !== null && side !== prev && Math.abs(ux) < 0.6) return prev;
  return side;
}

/** Whether the phone is nearer sideways than upright: up to about 75 degrees of wheel turn; holds `prev` when flat. */
export function heldSideways(betaDeg: number, gammaDeg: number, prev: boolean): boolean {
  const r = Math.PI / 180;
  const ux = -Math.cos(betaDeg * r) * Math.sin(gammaDeg * r), uy = Math.sin(betaDeg * r);
  if (Math.hypot(ux, uy) < 0.35) return prev;
  return (Math.atan2(Math.abs(uy), Math.abs(ux)) * 180) / Math.PI < (prev ? 80 : 70);
}

/** Turns orientation events into steering, -1..1 with positive = right (clockwise). */
export class TiltSteer {
  steer = 0;
  private raw = 0;
  private centre = 0;
  private side: 90 | 270 | null = null;
  /** Held sideways, even while a hard turn makes iOS show the page in portrait. */
  sideways = false;

  /** How the phone is held sideways: from gravity when there is a sensor, else from the page, else top edge left. */
  held(pageAngle: number): 90 | 270 { return this.side ?? (pageAngle === 270 ? 270 : 90); }

  /** `wide`: the page is landscape at pageAngle; at 0 or 180 that is a tablet built landscape, so the page angle is used. */
  feed(beta: number, gamma: number, pageAngle: number, wide = false): void {
    // A landscape page says which side is up; gravity can't when the phone is nearly flat.
    this.side = wide && pageAngle === 90 ? 90 : wide && pageAngle === 270 ? 270 : landscapeSide(beta, gamma, this.side);
    this.sideways = heldSideways(beta, gamma, this.sideways);
    // Measured against the held side, not a portrait page, so an iOS rotation can't upset it.
    const angle = wide && pageAngle % 180 === 0 ? pageAngle : this.held(pageAngle);
    this.raw = (wheelAngle(beta, gamma, angle) * 180) / Math.PI;
    let deg = this.raw - this.centre;
    deg = Math.abs(deg) < TILT_DEADZONE_DEG ? 0 : deg - Math.sign(deg) * TILT_DEADZONE_DEG;
    const target = Math.max(-1, Math.min(1, deg / TILT_RANGE_DEG));
    this.steer += (target - this.steer) * TILT_SMOOTH;
  }

  /** Makes the current angle straight ahead. */
  recentre(): void { this.centre = this.raw; }
}

/** The page's rotation from the device's natural orientation: 0, 90, 180 or 270. */
export const screenAngle = (): number => {
  const a = screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0;
  return ((a % 360) + 360) % 360;
};

export type Motion = 'granted' | 'denied' | 'unavailable' | 'blocked';
/** Asks for the motion sensors. iOS only prompts from a tap: anywhere else it is 'blocked' until the player has answered. */
export async function askMotion(): Promise<Motion> {
  const DOE = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
  if (!DOE || !window.isSecureContext) return 'unavailable';
  if (typeof DOE.requestPermission !== 'function') return 'granted'; // Android: no prompt
  try { return (await DOE.requestPermission()) === 'granted' ? 'granted' : 'denied'; } catch { return 'blocked'; }
}
