// Offline render of the order-synthesis worklet, for measuring against the reference.
// Usage: node scripts/render-engine.mjs out.wav rpm throttle seconds [noiseGain]
import { readFileSync, writeFileSync } from 'node:fs';

const [out, rpm = '11424', thr = '1', secs = '6', noiseGain = '1', roughness = '0.5', phaseDrift = '0.001'] = process.argv.slice(2);
const SR = 44100;
let Proc;
globalThis.sampleRate = SR;
globalThis.AudioWorkletProcessor = class {};
globalThis.registerProcessor = (_n, c) => { Proc = c; };
await import('../public/audio/engine-orders-worklet.js');
const tables = JSON.parse(readFileSync(new URL('../public/audio/engine-orders.json', import.meta.url)));
const p = new Proc({ processorOptions: { on: tables.on, off: tables.off, noiseTrimDb: tables.noiseTrimDb, noiseGain: +noiseGain, roughness: +roughness, phaseDrift: +phaseDrift } });
p.rpm = +rpm; p.thr = +thr;
const n = Math.round(+secs * SR);
const data = new Float32Array(n);
const params = { rpm: [+rpm], throttle: [+thr], cut: [0], noise: [+noiseGain] };
for (let i = 0; i < n; i += 128) {
  const block = new Float32Array(Math.min(128, n - i));
  p.process([], [[block]], params);
  data.set(block, i);
}
let peak = 0; for (const v of data) peak = Math.max(peak, Math.abs(v));
const pcm = Buffer.alloc(44 + n * 2);
pcm.write('RIFF', 0); pcm.writeUInt32LE(36 + n * 2, 4); pcm.write('WAVE', 8); pcm.write('fmt ', 12);
pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22); pcm.writeUInt32LE(SR, 24);
pcm.writeUInt32LE(SR * 2, 28); pcm.writeUInt16LE(2, 32); pcm.writeUInt16LE(16, 34); pcm.write('data', 36); pcm.writeUInt32LE(n * 2, 40);
for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.round((data[i] / (peak || 1)) * 0.9 * 32767), 44 + i * 2);
writeFileSync(out, pcm);
console.log(out, 'peak', peak.toFixed(3));
