// Generate a sound effect with fal (ElevenLabs SFX v2). Usage: node scripts/fal-sfx.mjs <out.mp3> <seconds> "<prompt>" [loop]
import { readFileSync, writeFileSync } from 'node:fs';

const key = readFileSync(new URL('../.env.local', import.meta.url), 'utf8').match(/^FAL_KEY=(.+)$/m)?.[1]?.trim();
if (!key) throw new Error('FAL_KEY missing from .env.local');
const [out, seconds, text, loop = 'true'] = process.argv.slice(2);

const res = await fetch('https://fal.run/fal-ai/elevenlabs/sound-effects/v2', {
  method: 'POST',
  headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ text, duration_seconds: +seconds, loop: loop === 'true', prompt_influence: 0.65, output_format: 'mp3_44100_192' }),
});
if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
const url = (await res.json()).audio?.url;
if (!url) throw new Error('no audio returned');
writeFileSync(out, Buffer.from(await (await fetch(url)).arrayBuffer()));
console.log(out);
