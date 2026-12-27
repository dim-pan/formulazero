// What a ghost's driver was doing: recorded pedals, battery and wings, and where the lap braked. Laps posted before these
// were recorded only have the driven line: their braking is read from how hard the car slowed, the rest stays unknown.
import { car2026 } from '@fz/sim/params';

export const CHANNELS = 4; // bytes per ghost sample: throttle, brake, MGU-K power, straight mode
const KW_STEP = 3; // kW per count of the power byte (128: none), so 350 kW fits
const HEADER = { format: 1, channels: 'throttle,brake,mguk,aero' } as const;

/** Null: this lap does not have the channel. */
export interface GhostInputs { throttle: number | null; brake: number | null; braking: boolean; kw: number | null; aero: number | null }
export interface InputSource { throttleApplied: number; brakeApplied: number; mgukPower: number; aeroBlend: number }

const byte = (x: number) => Math.max(0, Math.min(255, Math.round(x)));

export function packInputs(c: InputSource, out: Uint8Array, row: number): void {
  out.set([byte(c.throttleApplied * 255), byte(c.brakeApplied * 255), byte(c.mgukPower / 1000 / KW_STEP + 128), byte(c.aeroBlend * 255)], row * CHANNELS);
}

/** Inputs between samples `a` and `a + 1`, `u` of the way along. */
export function inputsAt(data: Uint8Array, a: number, u: number): { throttle: number; brake: number; kw: number; aero: number } {
  const v = (c: number) => data[a * CHANNELS + c] + (data[(a + 1) * CHANNELS + c] - data[a * CHANNELS + c]) * u;
  return { throttle: v(0) / 255, brake: v(1) / 255, kw: (v(2) - 128) * KW_STEP, aero: v(3) / 255 };
}

/** Header line and channel bytes, to be gzipped. */
export function inputsFile(data: Uint8Array, lapMs: number): Uint8Array<ArrayBuffer> {
  const head = new TextEncoder().encode(JSON.stringify({ ...HEADER, lapMs, n: data.length / CHANNELS }) + '\n');
  const out = new Uint8Array(head.length + data.length);
  out.set(head);
  out.set(data, head.length);
  return out;
}

/** The channels of an inputs file, or null when it is not for this lap (`lapMs`, `n` samples). */
export function readInputs(raw: Uint8Array, lapMs: number, n: number): Uint8Array | null {
  const nl = raw.indexOf(10);
  if (nl < 0) return null;
  try {
    const h = JSON.parse(new TextDecoder().decode(raw.subarray(0, nl)));
    if (h.format !== HEADER.format || h.channels !== HEADER.channels || h.lapMs !== lapMs || h.n !== n || raw.length - nl - 1 !== n * CHANNELS) return null;
    return raw.slice(nl + 1);
  } catch { return null; }
}

export const BRAKE_ON = 0.1; // pedal that counts as braking
const BRAKE_OFF = 0.05;
const REJOIN_S = 0.3; // a shorter lift of the pedal is the same braking
const MIN_S = 0.15; // a shorter touch is not a braking point

/** One braking: from lap distance `s0` to `s1` (m), lap times `t0` to `t1` (s). */
export interface Braking { s0: number; s1: number; t0: number; t1: number }

interface Line { n: number; t(i: number): number; s(i: number): number }

/** Brakings from a pedal trace: `level(i)` against `on` to start and `off` to end, crossings interpolated between samples. */
function brakings(l: Line, level: (i: number) => number, on: number, off: number): Braking[] {
  const out: Braking[] = [];
  let cur: Braking | null = null;
  const cross = (i: number, at: number) => {
    const a = level(i - 1), b = level(i), u = b === a ? 1 : Math.min(1, Math.max(0, (at - a) / (b - a)));
    return { t: l.t(i - 1) + (l.t(i) - l.t(i - 1)) * u, s: l.s(i - 1) + (l.s(i) - l.s(i - 1)) * u };
  };
  const close = () => {
    if (!cur) return;
    const last = out[out.length - 1];
    if (last && cur.t0 - last.t1 < REJOIN_S) { last.s1 = cur.s1; last.t1 = cur.t1; } else out.push(cur);
    cur = null;
  };
  for (let i = 1; i < l.n; i++) {
    if (!cur && level(i) >= on) { const p = cross(i, on); cur = { s0: p.s, s1: l.s(i), t0: p.t, t1: l.t(i) }; }
    else if (cur && level(i) < off) { const p = cross(i, off); cur.s1 = p.s; cur.t1 = p.t; close(); }
    else if (cur) { cur.s1 = l.s(i); cur.t1 = l.t(i); }
  }
  close();
  return out.filter((b) => b.t1 - b.t0 >= MIN_S);
}

export const recordedBrakings = (l: Line, data: Uint8Array): Braking[] => brakings(l, (i) => data[i * CHANNELS + 1] / 255, BRAKE_ON, BRAKE_OFF);

const G = 9.81;
const CORNER_SHARE = 0.12; // deceleration from tyre slip per unit of cornering (estimate)
const MARGIN = 3; // m/s^2 past coasting before it counts as braking (estimate, checked against a simulated lap)

/** The hardest the stock car slows at `v` m/s without the brakes: wings, rolling and engine braking, m/s^2. */
export const coastDecel = (() => {
  const p = car2026(), a = p.aero, e = p.powertrain;
  return (v: number): number => {
    const q = 0.5 * a.rho * v * v, wheel = Math.max(v, 5) / p.rear.tyre.radius;
    const ratio = e.gearRatios.find((r) => (wheel * r * 60) / (2 * Math.PI) <= e.autoUpRpm) ?? e.gearRatios[e.gearRatios.length - 1];
    const rpm = (wheel * ratio * 60) / (2 * Math.PI);
    const engine = ((e.frictionBase + e.frictionPerRpm * rpm) * ratio) / p.rear.tyre.radius;
    return (q * a.corner.cdA + engine + p.rear.tyre.rollRes * (p.mass * G + q * a.corner.clA)) / p.mass;
  };
})();

/** Brakings read from the driven line alone: `vel(i)` is the velocity at sample i. Light brushes of the pedal are missed. */
export function estimatedBrakings(l: Line, vel: (i: number) => { x: number; y: number; z: number }): Braking[] {
  // How far past coasting each step between samples slowed, m/s^2 (gravity on slopes and cornering taken out).
  const over = new Float32Array(l.n);
  for (let i = 1; i < l.n; i++) {
    const a = vel(i - 1), b = vel(i), dt = Math.max(1e-3, l.t(i) - l.t(i - 1));
    const va = Math.hypot(a.x, a.y, a.z), vb = Math.hypot(b.x, b.y, b.z), v = (va + vb) / 2;
    if (v < 8) continue;
    const lat = Math.abs(a.x * b.z - a.z * b.x) / (v * dt);
    over[i] = (va - vb) / dt - (G * (a.y + b.y)) / 2 / v - coastDecel(v) - CORNER_SHARE * lat;
  }
  // A step's slowing belongs to the time between its two samples: average neighbours so each sample has its own.
  const at = (i: number) => (i + 1 < l.n ? (over[i] + over[i + 1]) / 2 : over[i]);
  return brakings(l, at, MARGIN, MARGIN / 2);
}

const MATCH_M = 100; // your braking is compared with a ghost's no further away than this
const MIN_SPEED = 8; // m/s forward: slower is stopping or reversing, not braking for a corner
const HOLD_S = 0.15; // pedal held this long before it counts, so a brush is ignored

/** Compares where you brake with where the ghost did. Feed it every frame of a lap. */
export class BrakeCompare {
  private t = -Infinity;
  private armed = false; // the pedal has been released since the reset, so the next press is a new braking
  private on: { s: number; t: number; done: boolean } | null = null;
  private used = new Set<Braking>();
  /** Your latest braking: metres later (+) or earlier (-) than the ghost, at lap time `t`. */
  last: { m: number; t: number } | null = null;

  reset() { this.t = -Infinity; this.armed = false; this.on = this.last = null; this.used.clear(); }

  /** `s`: lap distance, m; `t`: lap time, s (going back means a new lap or a rewind); `pedal`: 0-1; `speed`: forward, m/s. */
  update(ghost: readonly Braking[], s: number, t: number, pedal: number, speed: number): void {
    if (t < this.t) this.reset();
    this.t = t;
    if (pedal < BRAKE_OFF) { this.on = null; this.armed = true; }
    else if (this.armed && !this.on && pedal >= BRAKE_ON && speed >= MIN_SPEED) this.on = { s, t, done: false };
    if (!this.on || this.on.done || t - this.on.t < HOLD_S) return;
    this.on.done = true;
    const from = this.on.s;
    const near = ghost.reduce<Braking | null>((a, b) => (!a || Math.abs(b.s0 - from) < Math.abs(a.s0 - from) ? b : a), null);
    if (!near || Math.abs(near.s0 - from) > MATCH_M || this.used.has(near)) return; // each ghost braking once: the first press counts
    this.used.add(near);
    this.last = { m: from - near.s0, t };
  }
}

/** The ghost's next braking point within `ahead` m of lap distance `s` (or up to `past` m behind it), or null. */
export function nextBraking(ghost: readonly Braking[], s: number, length: number, ahead: number, past: number): Braking | null {
  let best: Braking | null = null, bestD = Infinity;
  for (const b of ghost) {
    const d = ((((b.s0 - s + past) % length) + length) % length) - past;
    if (d <= ahead && d < bestD) { best = b; bestD = d; }
  }
  return best;
}
