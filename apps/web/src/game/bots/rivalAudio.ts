// The two nearest rivals' engines: the player's own engine synthesis at their revs, placed
// left or right, quieter with distance and shifted by the Doppler effect as they come and go.
import * as THREE from 'three';
import type { Racer } from '@fz/sim/race/botRace';
import { fetchJson } from '@fz/sim/track/fetchRetry';

const VOICES = 2;
const NEAR = 5, FAR = 140; // m: full level inside the first, silent past the second
const LEVEL = 0.32; // of the player's own engine (estimate, set by ear)
const SOUND = 343; // m/s
const FADE = 0.06; // s

interface Voice { node: AudioWorkletNode; tone: BiquadFilterNode; gain: GainNode; pan: StereoPannerNode }

export class RivalAudio {
  private voices: Voice[] = [];
  private state: 'idle' | 'loading' | 'ready' | 'off' = 'idle';

  private async load(ctx: AudioContext, out: AudioNode): Promise<void> {
    this.state = 'loading';
    try {
      const engine = await this.engines(ctx);
      this.voices = engine.map((node) => {
        const tone = ctx.createBiquadFilter(), gain = ctx.createGain(), pan = ctx.createStereoPanner();
        tone.type = 'lowpass';
        gain.gain.value = 0;
        node.connect(tone).connect(gain).connect(pan).connect(out);
        return { node, tone, gain, pan };
      });
      this.state = 'ready';
    } catch (e) { this.state = 'off'; console.warn('rival engines failed to load', e); }
  }

  private async engines(ctx: AudioContext): Promise<AudioWorkletNode[]> {
    const [t] = await Promise.all([
      fetchJson<{ on: unknown; off: unknown; noiseTrimDb: unknown }>('/audio/engine-orders.json'),
      ctx.audioWorklet.addModule('/audio/engine-orders-worklet.js'),
    ]);
    return Array.from({ length: VOICES }, () => new AudioWorkletNode(ctx, 'engine-orders', { numberOfInputs: 0, outputChannelCount: [1], processorOptions: { on: t.on, off: t.off, noiseTrimDb: t.noiseTrimDb, noiseGain: 0.5 } }));
  }

  /** `bus`: the game's audio context and master level, once sound is on. `quiet`: paused, or behind a menu. */
  update(bus: { ctx: AudioContext; master: AudioNode } | null, rivals: readonly Racer[], camera: THREE.Camera, listener: { x: number; y: number; z: number }, quiet: boolean): void {
    if (!bus) return;
    if (this.state === 'idle') void this.load(bus.ctx, bus.master);
    if (this.state !== 'ready') return;
    const at = camera.position, e = camera.matrixWorld.elements, t = bus.ctx.currentTime;
    const near = rivals.map((r) => ({ r, d: Math.hypot(r.car.state.pos.x - at.x, r.car.state.pos.z - at.z) })).sort((a, b) => a.d - b.d);
    this.voices.forEach((v, i) => {
      const n = near[i], S = n?.r.car.state;
      const level = !S || quiet ? 0 : LEVEL * (1 - Math.min(1, Math.max(0, (n.d - NEAR) / (FAR - NEAR)))) ** 2 * (0.35 + 0.65 * S.throttleApplied);
      v.gain.gain.setTargetAtTime(level, t, FADE);
      if (!S) return;
      const dx = S.pos.x - at.x, dz = S.pos.z - at.z, l = Math.max(n.d, 0.5);
      const apart = ((S.vel.x - listener.x) * dx + (S.vel.z - listener.z) * dz) / l; // m/s, + going away
      const doppler = Math.min(1.25, Math.max(0.8, SOUND / (SOUND + apart)));
      const p = v.node.parameters;
      p.get('rpm')!.setTargetAtTime(Math.max(1500, S.rpm) * doppler, t, 0.02);
      p.get('throttle')!.setTargetAtTime(S.throttleApplied, t, 0.03);
      v.tone.frequency.setTargetAtTime(14000 / (1 + n.d / 25), t, FADE); // air and distance take the top off
      v.pan.pan.setTargetAtTime(Math.max(-0.85, Math.min(0.85, (dx * e[0] + dz * e[2]) / l)), t, FADE); // e: the camera's right
    });
  }
}
