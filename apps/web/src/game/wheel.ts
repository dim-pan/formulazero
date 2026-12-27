// Sim racing wheels. No browser maps a wheel, so its axes come raw: steering, each pedal and the paddles sit
// wherever the browser and OS put them. Logitech's common wheels get a preset checked against what the pedals
// read at rest; any wheel can be learned by turning it and pressing each pedal (WheelCalibrator).

/** A pedal: its axis, and what that axis reads released and pressed to the floor. */
export interface PedalMap { axis: number; rest: number; full: number }

export interface WheelMap {
  /** Steering axis, and the sign it moves when turned left. */
  steer: { axis: number; left: 1 | -1 };
  throttle: PedalMap | null;
  brake: PedalMap | null;
  /** Paddle buttons. */
  up: number | null;
  down: number | null;
  /** Lock to lock, degrees, as set in the wheel's own software. */
  rotation: number;
  source: 'preset' | 'setup';
}

/** Steering wheel turn each way to the car's full road-wheel lock, degrees (estimate: about 270 lock to lock). */
export const CAR_LOCK_DEG = 135;
/** Lock-to-lock settings offered in setup; 900 is the Logitech default. */
export const ROTATIONS = [270, 360, 540, 720, 900, 1080];
const PEDAL_DEADZONE = 0.03;
/** Released pedals rest at one end of their axis. */
const PEDAL_REST = 0.9;

/** USB vendor and product ids from a gamepad id: Chrome "(Vendor: 046d Product: c24f)", Firefox "046d-c24f-...". */
export function usbIds(id: string): { vendor: string; product: string } | null {
  const m = /vendor:\s*([0-9a-f]{4})\s+product:\s*([0-9a-f]{4})/i.exec(id) ?? /^([0-9a-f]{1,4})-([0-9a-f]{1,4})-/i.exec(id);
  return m ? { vendor: m[1].toLowerCase().padStart(4, '0'), product: m[2].toLowerCase().padStart(4, '0') } : null;
}

// Logitech pedal axes by HID usage: G29 and G923 (PlayStation) gas Z, brake Rz; G920 and G923 (Xbox) gas Y, brake Z.
// Chrome indexes axes by usage (X 0, Y 1, Z 2, Rx 3, Ry 4, Rz 5); other browsers and Linux pack them (Rz then 3).
// Pedals read +1 released and -1 floored. Paddles: right (up) is button 4, left (down) 5.
const PS = ['c24f', 'c260', 'c266', 'c267'];
const XBOX = ['c261', 'c262', 'c26e'];
const LAYOUTS: Record<'ps' | 'xbox', { throttle: number; brake: number }[]> = {
  ps: [{ throttle: 2, brake: 5 }, { throttle: 2, brake: 3 }],
  xbox: [{ throttle: 1, brake: 2 }],
};

/**
 * A preset for a known Logitech wheel, or null. `rest`: the axes when the pad was first seen, hands and feet off;
 * a layout is used only if both its pedal axes rest at the released end.
 */
export function presetFor(id: string, rest: readonly number[]): WheelMap | null {
  const ids = usbIds(id);
  if (!ids || ids.vendor !== '046d') return null;
  const kind = PS.includes(ids.product) ? 'ps' : XBOX.includes(ids.product) ? 'xbox' : null;
  if (!kind) return null;
  const released = (a: number) => (rest[a] ?? 0) > PEDAL_REST;
  const l = LAYOUTS[kind].find((c) => released(c.throttle) && released(c.brake));
  if (!l) return null;
  return {
    steer: { axis: 0, left: -1 }, throttle: { axis: l.throttle, rest: 1, full: -1 }, brake: { axis: l.brake, rest: 1, full: -1 },
    up: 4, down: 5, rotation: 900, source: 'preset',
  };
}

/** How far a pedal is pressed, 0..1, with a small deadzone at each end. */
export function pedal(v: number | undefined, p: PedalMap | null): number {
  if (!p || v === undefined || p.full === p.rest) return 0;
  const x = (v - p.rest) / (p.full - p.rest);
  return Math.min(1, Math.max(0, (x - PEDAL_DEADZONE) / (1 - 2 * PEDAL_DEADZONE)));
}

/** Driver input from a wheel: steer is the fraction of the car's full lock (+ left), 1:1 with the wheel's angle. */
export function readWheel(m: WheelMap, axes: readonly number[]): { steer: number; throttle: number; brake: number } {
  const turned = (axes[m.steer.axis] ?? 0) * m.steer.left; // +1 at the wheel's full left lock
  const deg = turned * (m.rotation / 2);
  return {
    steer: Math.max(-1, Math.min(1, deg / CAR_LOCK_DEG)),
    throttle: pedal(axes[m.throttle?.axis ?? -1], m.throttle),
    brake: pedal(axes[m.brake?.axis ?? -1], m.brake),
  };
}

export type SetupStep = 'rest' | 'left' | 'throttle' | 'brake' | 'up' | 'down' | 'done';
const STILL = 0.02; // axis movement below this counts as still
const REST_S = 0.8; // hands and feet off this long to read the rest positions
const TURN = 0.08; // steering axis travel that counts as a turn (about 36 degrees on a 900 degree wheel)
const HOLD_S = 0.3;
const PRESS = 0.5; // pedal travel that counts as pressed (axis units)

/**
 * Learns a wheel's layout from the driver: hands and feet off, turn left, press the throttle and let go, the same
 * for the brake, then each paddle. Feed it every frame; the paddles can be skipped.
 */
export class WheelCalibrator {
  step: SetupStep = 'rest';
  private rest: number[] = [];
  private restBtn: boolean[] = [];
  private last: number[] = [];
  private held = 0;
  private peak: { axis: number; v: number } | null = null;
  readonly map: WheelMap;

  constructor(rotation = 900) {
    this.map = { steer: { axis: 0, left: -1 }, throttle: null, brake: null, up: null, down: null, rotation, source: 'setup' };
  }

  /** One frame of the pad's state; returns true when the step changed. */
  feed(axes: readonly number[], buttons: readonly { pressed: boolean }[], dt: number): boolean {
    const before = this.step;
    const moved = axes.some((v, i) => Math.abs(v - (this.last[i] ?? v)) > STILL);
    this.last = [...axes];
    if (this.step === 'rest') {
      this.held = moved ? 0 : this.held + dt;
      if (this.held >= REST_S) { this.rest = [...axes]; this.restBtn = buttons.map((b) => b.pressed); this.next(); }
    } else if (this.step === 'left') {
      const a = this.mostMoved(axes, []);
      this.held = a && Math.abs(a.d) > TURN ? this.held + dt : 0;
      if (a && this.held >= HOLD_S) { this.map.steer = { axis: a.i, left: a.d > 0 ? 1 : -1 }; this.next(); }
    } else if (this.step === 'throttle' || this.step === 'brake') {
      const skip = [this.map.steer.axis];
      const a = this.mostMoved(axes, skip);
      const t = this.map.throttle;
      // A combined-pedal axis is fine for the brake, but only pressed the other way from the throttle.
      const sameWay = (i: number, d: number) => this.step === 'brake' && t !== null && t.axis === i && Math.sign(d) === Math.sign(t.full - t.rest);
      if (a && Math.abs(a.d) > PRESS && !sameWay(a.i, a.d) && (!this.peak || Math.abs(a.d) >= Math.abs(this.peak.v - this.rest[this.peak.axis]))) this.peak = { axis: a.i, v: axes[a.i] };
      // Recorded once it is let go again: the full reading is the deepest seen.
      if (this.peak && Math.abs((axes[this.peak.axis] ?? 0) - this.rest[this.peak.axis]) < PRESS / 2) {
        this.map[this.step] = { axis: this.peak.axis, rest: this.rest[this.peak.axis], full: this.peak.v };
        this.peak = null;
        this.next();
      }
    } else if (this.step === 'up' || this.step === 'down') {
      const b = buttons.findIndex((x, i) => x.pressed && !this.restBtn[i] && i !== this.map.up);
      if (b >= 0) { this.map[this.step] = b; this.next(); }
    }
    return this.step !== before;
  }

  /** Paddles only: leave this one unset. */
  skip(): void { if (this.step === 'up' || this.step === 'down') this.next(); }

  private next(): void {
    const order: SetupStep[] = ['rest', 'left', 'throttle', 'brake', 'up', 'down', 'done'];
    this.step = order[order.indexOf(this.step) + 1];
    this.held = 0;
  }

  private mostMoved(axes: readonly number[], skip: number[]): { i: number; d: number } | null {
    let best: { i: number; d: number } | null = null;
    axes.forEach((v, i) => {
      if (skip.includes(i)) return;
      const d = v - (this.rest[i] ?? 0);
      if (!best || Math.abs(d) > Math.abs(best.d)) best = { i, d };
    });
    return best;
  }
}

const KEY = 'fz.wheel.';
/** The setup saved for this wheel model in this browser. */
export function loadWheel(id: string): WheelMap | null {
  try { const s = localStorage.getItem(KEY + id); return s ? validMap(JSON.parse(s)) : null; } catch { return null; }
}
const isInt = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isPedal = (p: unknown): boolean => p === null || (typeof p === 'object' && isInt((p as PedalMap).axis)
  && Number.isFinite((p as PedalMap).rest) && Number.isFinite((p as PedalMap).full));
/** A stored setup if it has every field a WheelMap needs, else null (old or damaged entries are ignored). */
export function validMap(m: unknown): WheelMap | null {
  const w = m as WheelMap | null;
  if (!w || typeof w !== 'object' || !w.steer || !isInt(w.steer.axis) || (w.steer.left !== 1 && w.steer.left !== -1)) return null;
  if (!isPedal(w.throttle) || !isPedal(w.brake) || !Number.isFinite(w.rotation) || w.rotation <= 0) return null;
  if ((w.up !== null && !isInt(w.up)) || (w.down !== null && !isInt(w.down))) return null;
  return w;
}
export function saveWheel(id: string, m: WheelMap): void {
  try { localStorage.setItem(KEY + id, JSON.stringify(m)); } catch { /* private mode: kept for this visit only */ }
}
