// Generate an image with fal.ai. Usage: node scripts/fal.mjs <model> <out.png> "<prompt>" [width] [height]
import { readFileSync, writeFileSync } from 'node:fs';

const key = readFileSync(new URL('../.env.local', import.meta.url), 'utf8').match(/^FAL_KEY=(.+)$/m)?.[1]?.trim();
if (!key) throw new Error('FAL_KEY missing from .env.local');
const [model, out, prompt, w = '1024', h = '1024'] = process.argv.slice(2);

const res = await fetch(`https://fal.run/${model}`, {
  method: 'POST',
  headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ prompt, image_size: { width: +w, height: +h }, num_images: 1, enable_safety_checker: true }),
});
if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
const data = await res.json();
const url = data.images?.[0]?.url;
if (!url) throw new Error(`no image: ${JSON.stringify(data).slice(0, 300)}`);
writeFileSync(out, Buffer.from(await (await fetch(url)).arrayBuffer()));
console.log(`${out} (${data.images[0].width}x${data.images[0].height})`);
