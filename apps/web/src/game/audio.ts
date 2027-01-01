import type { CarState } from '@fz/sim/car';
import type { CameraMode } from './camera';
import type { CrowdField } from './crowdAudio';
import { qRotate } from '@fz/sim/math';
import { fetchBytes, fetchJson } from '@fz/sim/track/fetchRetry';

/**
 * Car audio. The engine is order synthesis (`public/audio/engine-orders-worklet.js`): harmonics
 * of the four-stroke cycle frequency with amplitudes and noise measured from a real 2026 onboard
 * recording (`scripts/measure-orders.py`). Idle is the same voice at idle rpm, so pulling away
 * never swaps sounds. Tyres and wind are filtered noise. Off-track surfaces are per wheel: kerb rumble
 * at speed / rib spacing, a grass swish, and gravel crunch (sparse grain clicks) with a low rumble.
 * Under load a real trackside recording of a V6 turbo hybrid (`scripts/build-engine-samples.py`)
 * is resampled to the rpm and its upper rasp (above 2.5 kHz) mixed over the synth. The MGU-K is its own voice: a high, vacuum-like whine (tone plus airy band noise) that follows its power.
 */
const MGUK_HZ_PER_RPM = 0.62; // estimate, tuned by ear: inverter/electrical whine, ~7 kHz at 11,000 rpm
const MGUK_MAX_W = 350e3; // regulation figure
const KERB_RIB = 0.5; // m between kerb ribs (estimate; rumble pitch = speed / spacing)
export class CarAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engine!: AudioWorkletNode;
  private engineGain!: GainNode;
  private engineTone!: BiquadFilterNode;
  private scrubGain!: GainNode;
  private squealGain!: GainNode;
  private squeal!: BiquadFilterNode;
  private roadGain!: GainNode;
  private windGain!: GainNode;
  private wind!: BiquadFilterNode;
  private kerbOsc!: OscillatorNode;
  private kerbBuzz!: OscillatorNode;
  private kerbGain!: GainNode;
  private kerbThudGain!: GainNode;
  private grassGain!: GainNode;
  private grass!: BiquadFilterNode;
  private gravel!: AudioBufferSourceNode;
  private gravelGain!: GainNode;
  private gravelLowGain!: GainNode;
  private ext: { src: AudioBufferSourceNode; rpm: number } | null = null;
  private extBus!: GainNode;
  private extTone!: BiquadFilterNode;
  private mguk!: OscillatorNode;
  private mguk2!: OscillatorNode;
  private mgukGain!: GainNode;
  private mgukAir!: BiquadFilterNode;
  private crowdGain: GainNode | null = null;
  private crowdTone!: BiquadFilterNode;
  private crowdPan!: StereoPannerNode;
  private cheerGain: GainNode | null = null;
  private badValueWarned = false;
  private crowdField: CrowdField | null = null;
  private blipUntil = 0;
  private lastGear = 1;
  private lastUpdate = 0;
  private created: AudioContext | null = null; // set at once, so taps while sounds load can still resume it
  muted = false;
  /** Live mix levels, exposed in the tuning panel. */
  levels = { engine: 1, engineHiss: 0.25, exterior: 1, mguk: 1, wind: 1, tyres: 1, surfaces: 1, crowd: 1 };

  get running() { return this.ctx?.state === 'running'; }
  /** The browser has not let sound play yet, or paused it (phones: only a finger lifting can start it). */
  get blocked() { return this.created?.state !== 'running'; }

  /** Where other racers' sound goes, once sound is on. */
  get bus(): { ctx: AudioContext; master: AudioNode } | null { return this.ctx ? { ctx: this.ctx, master: this.master } : null; }

  /** Must be called from a user gesture. */
  async start() {
    if (this.created) {
      // iOS only unlocks once a sound starts inside the gesture: a one-sample silent buffer does it.
      const c = this.created;
      if (c.state !== 'running') { const src = c.createBufferSource(); src.buffer = c.createBuffer(1, 1, 22050); src.connect(c.destination); src.start(); }
      await c.resume();
      return;
    }
    // iOS 17+: play through the silent switch like a video would, instead of the ringer channel.
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session) try { session.type = 'playback'; } catch { /* unsupported */ }
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.created = ctx;
    const chain = (node: AudioNode, ...rest: AudioNode[]) => {
      let n = node;
      for (const c of rest) { n.connect(c); n = c; }
      return n;
    };
    const gain = (v: number) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const filter = (type: BiquadFilterType, f: number, q = 0.7) => {
      const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b;
    };

    this.master = gain(this.muted || this.held ? 0 : 0.8);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -6; comp.ratio.value = 2; // gentle, so revs still get louder
    chain(this.master, comp, ctx.destination);

    // Engine: order synthesis from measured tables.
    const [tables] = await Promise.all([
      fetchJson<{ on: unknown; off: unknown; noiseTrimDb: number }>('/audio/engine-orders.json'),
      ctx.audioWorklet.addModule('/audio/engine-orders-worklet.js'),
    ]);
    this.engine = new AudioWorkletNode(ctx, 'engine-orders', {
      numberOfInputs: 0, outputChannelCount: [1],
      // The reference's noise floor includes its own wind and mic hiss, so keep engine noise well below it.
      processorOptions: { on: tables.on, off: tables.off, noiseTrimDb: tables.noiseTrimDb, noiseGain: 0.3 },
    });
    this.engineGain = gain(0);
    // Tone control: closes down at idle so the slow firing pulse sounds round rather than raspy.
    this.engineTone = filter('lowpass', 16000, 0.5);
    chain(this.engine, this.engineTone, this.engineGain, this.master);

    // Exterior loop: fetched and decoded off the main thread; the synth plays alone until it lands.
    // Only its upper rasp: below ~2.5 kHz it doubles the synth's harmonics at the same pitch and beats against them.
    this.extTone = filter('lowpass', 9000, 0.5);
    this.extBus = gain(0);
    chain(this.extTone, filter('highpass', 2500, 0.5), this.extBus, this.master);
    void this.loadExterior(ctx).catch((e: unknown) => console.error(e));

    // Noise sources for tyres, road and wind.
    const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const noise = () => { const n = ctx.createBufferSource(); n.buffer = noiseBuf; n.loop = true; n.start(); return n; };
    this.scrubGain = gain(0);
    chain(noise(), filter('bandpass', 700, 1.2), this.scrubGain, this.master);
    this.squeal = filter('bandpass', 1300, 12);
    this.squealGain = gain(0);
    chain(noise(), this.squeal, this.squealGain, this.master);
    this.roadGain = gain(0);
    chain(noise(), filter('lowpass', 260), this.roadGain, this.master);
    this.wind = filter('lowpass', 600, 0.5);
    this.windGain = gain(0);
    chain(noise(), this.wind, this.windGain, this.master);

    // MGU-K: a high whistle, a quieter tone a fifth above, and band noise around it for the vacuum-cleaner air.
    this.mguk = ctx.createOscillator();
    this.mguk2 = ctx.createOscillator();
    this.mgukAir = filter('bandpass', 7000, 6);
    this.mgukGain = gain(0);
    chain(this.mguk, gain(0.6), this.mgukGain);
    chain(this.mguk2, gain(0.15), this.mgukGain);
    chain(noise(), this.mgukAir, gain(1.6), this.mgukGain);
    this.mgukGain.connect(this.master);
    this.mguk.start(); this.mguk2.start();

    // Kerb rumble: a thump per rib. A square wave at the rib rate gates a body of low noise and a buzz,
    // so it reads as rapid hits (brrrrr) rather than a hum; a low bed sits under it.
    this.kerbOsc = ctx.createOscillator(); // rib-rate gate
    this.kerbOsc.type = 'square';
    this.kerbOsc.frequency.value = 40;
    this.kerbOsc.start();
    const gate = gain(0.5); // 0.5 + 0.5 x square: on/off each rib
    chain(this.kerbOsc, gain(0.5)).connect(gate.gain);
    this.kerbBuzz = ctx.createOscillator();
    this.kerbBuzz.type = 'sawtooth';
    this.kerbBuzz.frequency.value = 80;
    this.kerbBuzz.start();
    chain(noise(), filter('lowpass', 320, 0.9), gate);
    chain(this.kerbBuzz, filter('lowpass', 600, 1.2), gain(0.35), gate);
    this.kerbGain = gain(0);
    chain(gate, this.kerbGain, this.master);
    this.kerbThudGain = gain(0);
    chain(noise(), filter('lowpass', 120, 1), this.kerbThudGain, this.master);
    // Grass: a soft broadband swish.
    this.grass = filter('bandpass', 900, 0.6);
    this.grassGain = gain(0);
    chain(noise(), this.grass, this.grassGain, this.master);
    // Gravel: a loop of random stone clicks, pitched with speed, over a low rumble.
    const grains = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const gd = grains.getChannelData(0);
    for (let k = 0; k < 1400; k++) {
      const at = Math.floor(Math.random() * (gd.length - 400));
      const amp = 0.3 + 0.7 * Math.random() ** 2;
      const decay = 40 + Math.random() * 120;
      for (let j = 0; j < 400; j++) gd[at + j] += amp * (Math.random() * 2 - 1) * Math.exp(-j / decay * 4);
    }
    this.gravel = ctx.createBufferSource();
    this.gravel.buffer = grains;
    this.gravel.loop = true;
    this.gravel.start();
    this.gravelGain = gain(0);
    chain(this.gravel, filter('highpass', 900, 0.7), this.gravelGain, this.master);
    this.gravelLowGain = gain(0);
    chain(noise(), filter('lowpass', 140, 0.9), this.gravelLowGain, this.master);

    // Crowd: a recorded-style ambience loop (fal), louder the more spectators are close by.
    void fetchBytes('/audio/crowd.mp3').then((b) => ctx.decodeAudioData(b)).then((buf) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.start(0, Math.random() * buf.duration);
      this.crowdTone = filter('lowpass', 8000, 0.5);
      this.crowdPan = ctx.createStereoPanner();
      const g = gain(0);
      chain(src, this.crowdTone, this.crowdPan, g, this.master);
      this.crowdGain = g;
      // Cheering loop (fal, made seamless with periodic padding) that swells over the murmur on full throttle.
      return fetchBytes('/audio/cheer.mp3').then((b) => ctx.decodeAudioData(b)).then((cb) => {
        const cheer = ctx.createBufferSource();
        cheer.buffer = cb;
        cheer.loop = true;
        cheer.loopStart = 0.1;
        cheer.loopEnd = 9.9;
        cheer.start(0, 0.1 + Math.random() * 9.8);
        const cg = gain(0);
        chain(cheer, cg, this.crowdTone);
        this.cheerGain = cg;
      });
    }).catch((e: unknown) => console.error(e));

    // Silence the car when the game stops updating (hidden tab, paused loop) instead of droning on.
    document.addEventListener('visibilitychange', () => { if (document.hidden) void ctx.suspend(); else void ctx.resume(); });
    setInterval(() => {
      if (performance.now() - this.lastUpdate > 300) this.master.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
    }, 150);

    this.ctx = ctx;
  }

  private async loadExterior(ctx: AudioContext) {
    const m = await fetchJson<{ file: string; rpm: number; loopStart: number; loopEnd: number }>('/audio/engine-ext.json');
    const buf = await ctx.decodeAudioData(await fetchBytes(`/audio/${m.file}`));
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopStart = m.loopStart;
    src.loopEnd = m.loopEnd;
    src.connect(this.extTone);
    src.start(0, m.loopStart);
    this.ext = { src, rpm: m.rpm };
  }

  /** Silence kerb, grass and gravel at once (car reset or rewind), instead of letting them fade. */
  /** Race start tones: a short beep per red light, a longer higher one at lights out. */
  startTone(kind: 'light' | 'go') {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t = ctx.currentTime, len = kind === 'go' ? 0.7 : 0.22;
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = kind === 'go' ? 1320 : 660;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.12, t + 0.01);
    g.gain.setValueAtTime(0.12, t + len - 0.05);
    g.gain.linearRampToValueAtTime(0, t + len);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + len + 0.02);
  }

  cutSurfaces() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const g of [this.kerbGain, this.kerbThudGain, this.grassGain, this.gravelGain, this.gravelLowGain, this.scrubGain, this.squealGain]) {
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(0, t);
    }
  }

  /** Spectator positions for the current track, or null for none. */
  setCrowd(field: CrowdField | null) { this.crowdField = field; }

  toggleMute() {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted || this.held ? 0 : 0.8, this.ctx.currentTime, 0.05);
  }

  /** Silent while true (a menu is up): audio can still unlock on a click there, it just plays nothing yet. */
  held = false;

  update(s: CarState, camera: CameraMode) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    // setTargetAtTime throws on a non-finite value: skip it, but say so once.
    const set = (p: AudioParam, v: number, tc = 0.03) => {
      if (Number.isFinite(v)) p.setTargetAtTime(v, t, tc);
      else if (!this.badValueWarned) { this.badValueWarned = true; console.warn('audio: skipped a non-finite parameter value', v); }
    };
    this.lastUpdate = performance.now();
    set(this.master.gain, this.muted || this.held ? 0 : 0.8, 0.05);
    const speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
    const thr = s.throttleApplied;
    const cockpit = camera !== 'chase';

    // One engine voice throughout; quieter at idle, louder under load.
    const ep = this.engine.parameters;
    const blip = t < this.blipUntil; // downshift rev-match blip
    const rpm = Math.max(4000, s.rpm);
    // Idle: low revs and off throttle. It fades out by 6500 rpm, so the voice under load is unchanged.
    const idle = (1 - Math.min(1, Math.max(0, (rpm - 4500) / 2000))) * (1 - thr);
    set(ep.get('rpm')!, rpm, 0.008);
    // At idle, blend toward the on-throttle tone: the overrun table is the crackly lift-off sound.
    set(ep.get('throttle')!, blip ? Math.max(thr, 0.4) : Math.max(thr, 0.45 * idle), 0.015);
    set(ep.get('noise')!, this.levels.engineHiss * (0.3 + 0.7 * thr) * (1 - 0.6 * idle), 0.05);
    // Cycle-to-cycle variation at a 33 Hz cycle rate reads as hammering, so smooth it at idle.
    set(ep.get('roughness')!, 0.5 * (1 - 0.8 * idle), 0.05);
    set(this.engineTone.frequency, 700 * (16000 / 700) ** (1 - idle), 0.06);
    // Volume climbs with revs, so the engine gets loud as it winds up; idle sits well below it.
    const rev = Math.min(1, Math.max(0, (rpm - 4000) / 8300));
    const level = (0.22 - 0.14 * idle + 0.68 * rev ** 1.3 + 0.3 * thr) * (blip ? 1.18 : 1); // blip about +1.5 dB
    set(this.engineGain.gain, this.levels.engine * (cockpit ? 1.1 : 0.85) * level, 0.05);
    if (this.ext) {
      // One loop resampled to the rpm. It only sounds natural near its own pitch, so it fades in above ~6,500 rpm,
      // and it is the open exhaust under load: off throttle and at idle it drops out.
      set(this.ext.src.playbackRate, rpm / this.ext.rpm, 0.008);
      const band = Math.min(1, Math.max(0, (rpm - 6500) / 1500));
      // Off throttle it keeps a quieter overrun share that winds down with the revs instead of cutting out.
      const load = Math.max(blip ? 0.6 : 0, thr, 0.45) * (1 - idle);
      const target = this.levels.exterior * (cockpit ? 0.35 : 0.9) * band * load;
      set(this.extBus.gain, target, target < this.extBus.gain.value ? 0.18 : 0.04); // slow release, quick attack
      set(this.extTone.frequency, cockpit ? 4500 : 9000, 0.1);
    }
    // MGU-K whine: pitch from crank rpm, level from its power, clearest when harvesting under braking.
    const kw = Math.min(1, Math.abs(s.mgukPower) / MGUK_MAX_W);
    const fk = rpm * MGUK_HZ_PER_RPM;
    set(this.mguk.frequency, fk, 0.01);
    set(this.mguk2.frequency, 1.5 * fk, 0.01);
    set(this.mgukAir.frequency, fk, 0.01);
    set(this.mgukGain.gain, this.levels.mguk * (cockpit ? 0.06 : 0.035) * Math.sqrt(kw) * (s.mgukPower < 0 ? 1 : 0.75), 0.04);

    let slip = 0;
    let load = 0;
    for (const w of s.wheels) {
      if (!w.contact) continue;
      slip = Math.max(slip, Math.hypot(w.kappa / 0.1, w.alpha / 0.1));
      load += w.load;
    }
    const scrub = Math.max(0, Math.min(1, (slip - 0.4) / 0.8)) * Math.min(1, speed / 5);
    const squeal = Math.max(0, Math.min(1, (slip - 0.8) / 0.6)) * Math.min(1, speed / 8);
    set(this.scrubGain.gain, this.levels.tyres * 0.12 * scrub);
    set(this.squeal.frequency, 1100 + speed * 3);
    set(this.squealGain.gain, this.levels.tyres * 0.25 * squeal);
    set(this.roadGain.gain, this.levels.tyres * (load > 0 ? Math.min(0.08, speed / 1200) : 0), 0.1);
    // Off-track surfaces: load-weighted share of the car on each, faded in with speed.
    const on = { kerb: 0, grass: 0, gravel: 0 };
    let kerbWheels = 0;
    let slide = 0;
    for (const w of s.wheels) {
      if (!w.contact) continue;
      const share = Math.min(1, w.load / 3000) / 4;
      if (w.surface === 'kerb' || w.surface === 'grass' || w.surface === 'gravel') on[w.surface] += share;
      if (w.surface === 'kerb') kerbWheels++;
      if (w.surface === 'grass' || w.surface === 'gravel') slide = Math.max(slide, w.slide);
    }
    const lv = this.levels.surfaces;
    const fade = (v: number) => Math.min(1, v / 8);
    // Kerb: loud enough to hear over the engine; one wheel is clear, two are full strength.
    const rib = Math.min(120, Math.max(6, speed / KERB_RIB));
    const kerb = Math.min(1, kerbWheels / 2) * Math.min(1, speed / 4);
    set(this.kerbOsc.frequency, rib, 0.01);
    set(this.kerbBuzz.frequency, 2 * rib + 40, 0.01);
    set(this.kerbGain.gain, lv * 0.9 * kerb, 0.01);
    set(this.kerbThudGain.gain, lv * 0.35 * kerb, 0.01);
    set(this.grass.frequency, 500 + speed * 12, 0.05);
    set(this.grassGain.gain, lv * on.grass * (0.06 * fade(speed) + 0.012 * Math.min(10, slide)), 0.04);
    this.gravel.playbackRate.setTargetAtTime(0.5 + Math.min(1.5, speed / 30), t, 0.05);
    set(this.gravelGain.gain, lv * on.gravel * (0.18 * fade(speed) + 0.02 * Math.min(10, slide)), 0.04);
    set(this.gravelLowGain.gain, lv * on.gravel * 0.35 * fade(speed), 0.05);
    set(this.wind.frequency, 350 + speed * 14, 0.1);
    set(this.windGain.gain, this.levels.wind * (cockpit ? 0.04 : 0.025) * Math.min(1.2, (speed / 85) ** 2), 0.1);

    if (this.crowdGain) {
      const right = qRotate(s.rot, { x: 0, y: 0, z: 1 });
      const c = this.crowdField?.sample(s.pos.x, s.pos.z, right.x, right.z) ?? { level: 0, pan: 0 };
      // Helmet and bodywork muffle it in the cockpit; slow fade so passing a stand swells and ebbs.
      // Sitting still before a run (e.g. right after loading) the crowd stays in the background.
      const waiting = speed < 1 && thr < 0.05;
      set(this.crowdGain.gain, this.levels.crowd * (cockpit ? 0.22 : 0.3) * c.level * (waiting ? 0.35 : 1), waiting ? 0.8 : 0.5);
      set(this.crowdPan.pan, 0.7 * c.pan, 0.25);
      set(this.crowdTone.frequency, cockpit ? 2500 : 8000, 0.1);
      if (this.cheerGain) {
        // Flat out the nearby crowd erupts within about a second and settles a few seconds after a lift.
        const flatOut = thr > 0.9 && speed > 5;
        set(this.cheerGain.gain, flatOut ? 1.4 : 0, flatOut ? 0.35 : 1.2);
      }
    }

    if (s.gear !== this.lastGear) {
      // Measured from a real 2026 onboard: shifts are seamless. An upshift is a 6-8% pitch step
      // (which comes from the rpm itself) with only a ~1 dB, ~30 ms dip and no crack; a downshift
      // is a quick upward pitch step with a ~1.5 dB lift and no pops.
      if (s.gear > this.lastGear) {
        const cut = ep.get('cut')!;
        cut.cancelScheduledValues(t);
        cut.setValueAtTime(0.13, t); // engine output x0.89, about -1 dB
        cut.setTargetAtTime(0, t + 0.03, 0.01);
        if (this.ext) { // the same short dip on the exterior layer
          const g = this.extBus.gain;
          g.cancelScheduledValues(t);
          g.setTargetAtTime(g.value * 0.85, t, 0.005);
        }
      } else {
        this.blipUntil = t + 0.12;
      }
      this.lastGear = s.gear;
    }
  }
}
