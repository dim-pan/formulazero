// Input replay of a driving stint since the last reset: one row per rendered frame, enough to re-run the
// fixed-step sim deterministically (physics steps that frame, driver inputs, and discrete events).
import type { AeroMode } from '@fz/sim/car';
import type { RawInput } from '@fz/sim/input';

export const ReplayFlag = { Boost: 1, ShiftUp: 2, ShiftDown: 4, Aero: 8, Rewind: 16, Analog: 32, PlanReady: 64, Wheel: 128, Saving: 256 } as const;
/** The input as the replay stores it (32-bit floats): driving with this makes a stick or tilt lap re-run bit for bit. */
export const asStored = (raw: RawInput): RawInput =>
  ({ ...raw, steer: Math.fround(raw.steer), throttle: Math.fround(raw.throttle), brake: Math.fround(raw.brake) });

const COLS = 6; // steps, steer, throttle, brake, flags, energy mode index
const MAX_FRAMES = 60 * 60 * 20; // 20 minutes at 60 fps; longer stints cannot be submitted

export interface ReplayHeader {
  format: 1;
  simVersion: number;
  track: string;
  start: number; // m before the line where the stint starts at rest (older replays: 150)
  aero?: AeroMode; // aero mode at the start (older replays: unknown; F cycles it from there)
  params: unknown; // car parameters as driven (assists and setup)
  shaping: unknown; // steering and pedal shaping
}

export class ReplayRecorder {
  private rows = new Float32Array(COLS * 4096);
  private n = 0;
  header: ReplayHeader | null = null;

  get overflow() { return this.n >= MAX_FRAMES; }

  start(header: ReplayHeader) {
    this.header = structuredClone(header);
    this.n = 0;
  }

  frame(steps: number, raw: RawInput, flags: number, energyMode: number) {
    if (!this.header || this.overflow) return;
    if ((this.n + 1) * COLS > this.rows.length) {
      const grown = new Float32Array(this.rows.length * 2);
      grown.set(this.rows);
      this.rows = grown;
    }
    this.rows.set([steps, raw.steer, raw.throttle, raw.brake, flags | (raw.analog ? ReplayFlag.Analog : 0) | (raw.wheel ? ReplayFlag.Wheel : 0), energyMode], this.n * COLS);
    this.n++;
  }

  /** Gzipped JSON header line followed by the raw float rows, as base64. */
  async encode(): Promise<string> {
    const head = new TextEncoder().encode(JSON.stringify({ ...this.header, frames: this.n, cols: COLS }) + '\n');
    const body = new Uint8Array(this.rows.buffer, 0, this.n * COLS * 4);
    const stream = new Blob([head, body]).stream().pipeThrough(new CompressionStream('gzip'));
    return toBase64(new Uint8Array(await new Response(stream).arrayBuffer()));
  }
}

export function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
