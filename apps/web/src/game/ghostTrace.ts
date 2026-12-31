// A lap's driven line for ghost cars: position, rotation and velocity sampled ~20 times a second, keyed by lap time.
// Played back as recorded (not re-simulated), so a ghost stays valid when the physics changes.
import { slerp, type Quat } from '@fz/net/quat';
import { CHANNELS, estimatedBrakings, inputsAt, inputsFile, packInputs, readInputs, recordedBrakings, type Braking, type GhostInputs, type InputSource } from './ghostInputs';

export const GHOST_HZ = 20;
const COLS = 13; // t (s from the line), s (lap m), x, y, z, qx, qy, qz, qw, vx, vy, vz, steer
const MAX_ROWS = 60 * 30 * GHOST_HZ; // a 30-minute stint

export interface GhostHeader { format: 1; track: string; simVersion: number; lapMs: number; hz: number; n: number; cols: number;
  /** The lap's inputs were recorded; they are in a file of their own next to the ghost's. */
  inputs?: true }
/** `inputs`: CHANNELS bytes per row, when the lap has them. */
export interface Ghost { header: GhostHeader; rows: Float32Array; inputs?: Uint8Array }
export interface GhostPose { pos: { x: number; y: number; z: number }; rot: Quat; vel: { x: number; y: number; z: number }; steer: number; inputs: GhostInputs }
interface CarLike extends InputSource { time: number; pos: { x: number; y: number; z: number }; rot: Quat; vel: { x: number; y: number; z: number }; steer: number }

/** Lap distance made continuous: whole laps taken out where it wraps at the line, starting from just before it. */
function unwrap(rows: Float32Array, n: number, length: number) {
  for (let i = 0; i < n; i++) {
    const from = i ? rows[(i - 1) * COLS + 1] : 0;
    rows[i * COLS + 1] += length * Math.round((from - rows[i * COLS + 1]) / length);
  }
}

/** Samples the car through a stint; `cut` hands over one finished lap. */
export class GhostRecorder {
  private rows = new Float32Array(COLS * 2048);
  private inputs = new Uint8Array(CHANNELS * 2048);
  private n = 0;

  reset() { this.n = 0; }

  /** `time`: sim time, s. A rewind (time going back) drops the samples after it. */
  push(car: CarLike, s: number | null) {
    while (this.n > 0 && this.rows[(this.n - 1) * COLS] >= car.time) this.n--;
    if (this.n > 0 && car.time - this.rows[(this.n - 1) * COLS] < 1 / GHOST_HZ - 1e-6) return;
    if (this.n >= MAX_ROWS) return;
    if ((this.n + 1) * COLS > this.rows.length) {
      const grown = new Float32Array(this.rows.length * 2);
      grown.set(this.rows);
      this.rows = grown;
      const more = new Uint8Array(this.inputs.length * 2);
      more.set(this.inputs);
      this.inputs = more;
    }
    const { pos: p, rot: q, vel: v } = car;
    // Off the track map there is no lap distance: hold the last one so the gap lookup stays monotonic.
    const lapS = s ?? (this.n > 0 ? this.rows[(this.n - 1) * COLS + 1] : 0);
    this.rows.set([car.time, lapS, p.x, p.y, p.z, q.x, q.y, q.z, q.w, v.x, v.y, v.z, car.steer], this.n * COLS);
    packInputs(car, this.inputs, this.n);
    this.n++;
  }

  /**
   * The lap from `t0` to `t1` (sim time, s), one sample either side, with times from the line and lap distance
   * running from below 0 to above `length` (so it never wraps). Older samples are dropped.
   */
  cut(t0: number, t1: number, length: number, meta: { track: string; simVersion: number; lapMs: number }): Ghost | null {
    const dt = 1 / GHOST_HZ + 1e-6;
    let a = 0;
    while (a < this.n && this.rows[a * COLS] < t0 - dt) a++;
    let b = a;
    while (b < this.n && this.rows[b * COLS] <= t1 + dt) b++;
    const lap = t1 - t0;
    const rows = this.rows.slice(a * COLS, b * COLS);
    const inputs = this.inputs.slice(a * CHANNELS, b * CHANNELS);
    const n = b - a;
    for (let i = 0; i < n; i++) rows[i * COLS] -= t0;
    unwrap(rows, n, length);
    // Keep from the end of this lap on: the next lap starts there.
    let keep = a;
    while (keep < this.n && this.rows[keep * COLS] < t1 - dt) keep++;
    this.rows.copyWithin(0, keep * COLS, this.n * COLS);
    this.inputs.copyWithin(0, keep * CHANNELS, this.n * CHANNELS);
    this.n -= keep;
    if (n < 2 || rows[0] > 0.2 || rows[(n - 1) * COLS] < lap - 0.2) return null; // samples missing at either end
    return { header: { format: 1, ...meta, hz: GHOST_HZ, n, cols: COLS, inputs: true }, rows, inputs };
  }
}

/** Gzipped JSON header line followed by the float rows. */
export async function encodeGhost(g: Ghost): Promise<Uint8Array> {
  const head = new TextEncoder().encode(JSON.stringify(g.header) + '\n');
  return gzip([head, new Uint8Array(g.rows.buffer as ArrayBuffer, g.rows.byteOffset, g.header.n * COLS * 4)]);
}

/** The ghost's inputs, gzipped, or null when it has none. */
export const encodeInputs = (g: Ghost): Promise<Uint8Array> | null => (g.inputs ? gzip([inputsFile(g.inputs, g.header.lapMs)]) : null);

/** Adds an unzipped inputs file to its ghost; one that is not this lap's is ignored. */
export function attachInputs(g: Ghost, raw: Uint8Array | null): Ghost {
  return { ...g, inputs: (raw && readInputs(raw, g.header.lapMs, g.header.n)) ?? undefined };
}

async function gzip(parts: Uint8Array<ArrayBuffer>[]): Promise<Uint8Array> {
  const stream = new Blob(parts).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function decodeGhost(raw: Uint8Array): Ghost | null {
  const nl = raw.indexOf(10);
  if (nl < 0) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(raw.subarray(0, nl))) as GhostHeader;
    if (header.format !== 1 || header.cols !== COLS || raw.length - nl - 1 !== header.n * COLS * 4 || header.n < 2) return null;
    const rows = new Float32Array(header.n * COLS);
    new Uint8Array(rows.buffer).set(raw.subarray(nl + 1));
    return { header, rows };
  } catch { return null; }
}

/** A lap read back from storage is whole: written by this format, with all its rows. */
export function isGhost(x: unknown): x is Ghost {
  const g = x as Ghost | null | undefined, h = g?.header;
  return !!h && h.format === 1 && h.cols === COLS && h.n >= 2 && h.lapMs > 0 && g.rows instanceof Float32Array && g.rows.length === h.n * COLS
    && (g.inputs === undefined || (g.inputs instanceof Uint8Array && g.inputs.length === h.n * CHANNELS));
}

/** Unzips a ghost file; one the server already unzipped (Content-Encoding: gzip) comes back as is. */
export async function gunzip(gz: ArrayBuffer): Promise<Uint8Array> {
  const head = new Uint8Array(gz, 0, Math.min(2, gz.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return new Uint8Array(gz);
  const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Reads a ghost at any lap time, interpolating between samples. */
export class GhostPlayer {
  private i = 0; // search hint: playback moves forward
  private j = 0;
  readonly lap: number;
  /** Where the lap braked, in lap order. */
  readonly brakings: Braking[];

  /** `length`: the track's lap length, m. */
  constructor(readonly ghost: Ghost, length: number) {
    this.lap = ghost.header.lapMs / 1000;
    unwrap(ghost.rows, ghost.header.n, length); // older ghosts are a whole lap out around half distance
    const line = { n: ghost.header.n, t: (i: number) => this.col(i, 0), s: (i: number) => this.col(i, 1) };
    this.brakings = ghost.inputs ? recordedBrakings(line, ghost.inputs)
      : estimatedBrakings(line, (i) => ({ x: this.col(i, 9), y: this.col(i, 10), z: this.col(i, 11) }));
  }

  private col(i: number, c: number) { return this.ghost.rows[i * COLS + c]; }

  /** The ghost's pose `t` s after its start, or null outside its lap. Hermite on position, slerp on rotation. */
  at(t: number): GhostPose | null {
    const n = this.ghost.header.n;
    if (t < this.col(0, 0) || t > Math.max(this.col(n - 1, 0), this.lap)) return null;
    t = Math.min(t, this.col(n - 1, 0)); // the last sample can fall a frame short of the line
    if (this.col(this.i, 0) > t) this.i = 0;
    while (this.i < n - 2 && this.col(this.i + 1, 0) <= t) this.i++;
    const a = this.i, b = a + 1;
    const ta = this.col(a, 0), h = Math.max(1e-6, this.col(b, 0) - ta);
    const u = Math.min(1, Math.max(0, (t - ta) / h));
    const u2 = u * u, u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
    const axis = (p: number, v: number) => h00 * this.col(a, p) + h10 * h * this.col(a, v) + h01 * this.col(b, p) + h11 * h * this.col(b, v);
    const lerp = (c: number) => this.col(a, c) + (this.col(b, c) - this.col(a, c)) * u;
    const q = (i: number): Quat => ({ x: this.col(i, 5), y: this.col(i, 6), z: this.col(i, 7), w: this.col(i, 8) });
    return {
      pos: { x: axis(2, 9), y: axis(3, 10), z: axis(4, 11) },
      rot: slerp(q(a), q(b), u),
      vel: { x: lerp(9), y: lerp(10), z: lerp(11) },
      steer: lerp(12),
      inputs: {
        ...(this.ghost.inputs ? inputsAt(this.ghost.inputs, a, u) : { throttle: null, brake: null, kw: null, aero: null }),
        braking: this.brakings.some((x) => t >= x.t0 && t < x.t1),
      },
    };
  }

  /** When the ghost passed lap distance `s` m, s from its start, or null outside its lap. */
  timeAt(s: number): number | null {
    const n = this.ghost.header.n;
    if (s < this.col(0, 1) || s > this.col(n - 1, 1)) return null;
    if (this.col(this.j, 1) > s) this.j = 0;
    while (this.j < n - 2 && this.col(this.j + 1, 1) <= s) this.j++;
    const a = this.j, b = a + 1;
    const sa = this.col(a, 1), ds = this.col(b, 1) - sa;
    const u = ds > 1e-6 ? Math.min(1, Math.max(0, (s - sa) / ds)) : 0;
    return this.col(a, 0) + (this.col(b, 0) - this.col(a, 0)) * u;
  }
}
