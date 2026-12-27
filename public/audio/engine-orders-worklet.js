// Order-synthesis engine: harmonics of the four-stroke cycle frequency (rpm / 120) with
// amplitudes measured from a reference onboard recording, plus noise shaped to the measured
// spectrum between orders, and cycle-to-cycle combustion variation.
// processorOptions: { on: {orderDb, noiseDb, noiseBandsHz}, off: {...}, noiseGain }

const TWO_PI = Math.PI * 2;

class Biquad {
  constructor(f, q, sr) {
    const w = (TWO_PI * f) / sr;
    const a = Math.sin(w) / (2 * q);
    const a0 = 1 + a;
    this.b0 = a / a0; this.b2 = -a / a0; this.a1 = (-2 * Math.cos(w)) / a0; this.a2 = (1 - a) / a0;
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }
  run(x) {
    const y = this.b0 * x + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

class EngineOrdersProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 4000, minValue: 0, maxValue: 20000, automationRate: 'k-rate' },
      { name: 'throttle', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'cut', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'noise', defaultValue: 1, minValue: 0, maxValue: 4, automationRate: 'k-rate' },
      { name: 'roughness', defaultValue: -1, minValue: -1, maxValue: 2, automationRate: 'k-rate' }, // -1 = constructor default
    ];
  }

  constructor(options) {
    super();
    const o = options.processorOptions;
    const lin = (db) => Math.pow(10, db / 20);
    this.onAmp = o.on.orderDb.map(lin);
    this.offAmp = o.off.orderDb.map(lin);
    this.n = this.onAmp.length;
    // Noise bands at the geometric centre of each measured band.
    const edges = o.on.noiseBandsHz;
    this.bands = [];
    for (let i = 0; i < edges.length - 1; i++) {
      const fc = Math.sqrt(edges[i] * edges[i + 1]);
      if (fc > sampleRate * 0.45) break;
      const q = fc / (edges[i + 1] - edges[i]);
      const trim = lin(Math.min(12, (o.noiseTrimDb ?? [])[i] ?? 0)); // never boost a band by more than 12 dB
      this.bands.push({ f: new Biquad(fc, q, sampleRate), on: lin(o.on.noiseDb[i]) * trim, off: lin(o.off.noiseDb[i]) * trim });
    }
    this.noiseGain = o.noiseGain ?? 1;
    // Defaults measured for ~30 dB harmonic-to-noise: lively but not fuzzy.
    this.roughness = o.roughness ?? 0.5;
    this.phaseDrift = o.phaseDrift ?? 0.001;
    this.orderGain = o.orderGain ?? 1;
    this.phase = 0;
    this.drift = new Float64Array(this.n).map(() => Math.random() * TWO_PI);
    this.rpm = 4000; this.thr = 0; this.cutS = 0;
    this.cycleGain = 1; this.cycleTarget = 1;
    this.seed = 987654321;
  }

  rand() {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  process(_inputs, outputs, params) {
    const out = outputs[0][0];
    if (!out) return true;
    const sr = sampleRate;
    const rpmT = params.rpm[0], thrT = params.throttle[0], cutT = params.cut[0], noiseT = params.noise[0];
    const rough = params.roughness[0] >= 0 ? params.roughness[0] : this.roughness;
    const nyq = sr * 0.45;
    for (let i = 0; i < out.length; i++) {
      this.rpm += (rpmT - this.rpm) * 0.0015;
      this.thr += (thrT - this.thr) * 0.003;
      this.cutS += (cutT - this.cutS) * 0.01;
      const f0 = this.rpm / 120;
      this.phase += f0 / sr;
      if (this.phase >= 1) {
        this.phase -= 1;
        // Cycle-to-cycle combustion variation, stronger off throttle.
        this.cycleTarget = 1 + (this.rand() - 0.5) * (0.12 + 0.1 * (1 - this.thr)) * rough;
      }
      this.cycleGain += (this.cycleTarget - this.cycleGain) * 0.02;
      const t = this.thr;
      let s = 0;
      const base = TWO_PI * this.phase;
      for (let k = 0; k < this.n; k++) {
        const fk = (k + 1) * f0;
        if (fk > nyq) break;
        const a = this.offAmp[k] + (this.onAmp[k] - this.offAmp[k]) * t;
        if (a < 0.003) continue;
        this.drift[k] += (this.rand() - 0.5) * this.phaseDrift;
        s += a * Math.sin((k + 1) * base + this.drift[k]);
      }
      s *= this.cycleGain * this.orderGain;
      // Shaped noise; it follows the engine, so scale with load.
      const w = this.rand() * 2 - 1;
      let nz = 0;
      for (const b of this.bands) nz += b.f.run(w) * (b.off + (b.on - b.off) * t);
      s += nz * this.noiseGain * noiseT;
      out[i] = s * 0.08 * (1 - 0.85 * this.cutS);
    }
    return true;
  }
}

registerProcessor('engine-orders', EngineOrdersProcessor);
