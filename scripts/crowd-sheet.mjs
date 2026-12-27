// Generates generic spectator figures with fal.ai and strips the background.
// Usage: node scripts/crowd-sheet.mjs <outDir> [count] [stand,sit]. Writes stand<i>.png and sit<i>.png; scripts/crowd-atlas.py packs them.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const key = readFileSync(new URL('../.env.local', import.meta.url), 'utf8').match(/^FAL_KEY=(.+)$/m)?.[1]?.trim();
if (!key) throw new Error('FAL_KEY missing from .env.local');
const [out = 'scripts/.cache/crowd', count = '4', only = 'stand,sit'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });

async function run(model, body) {
  const res = await fetch(`https://fal.run/${model}`, {
    method: 'POST', headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${model}: ${res.status} ${await res.text()}`);
  return res.json();
}

const LOOKS = [
  'plain red t-shirts, plain red caps without any badge, jeans',
  'mixed casual summer clothes: white, navy, orange, yellow and green shirts, sunglasses, caps',
  'casual red and black hoodies and t-shirts (not team kit), one with a plain red-white-green striped scarf',
  'light shirts, shorts, sun hats, varied skin tones and ages, men and women',
];
// Standing fans for the fences, seated fans for the grandstands.
const POSES = {
  stand: 'standing side by side, full body from head to shoes, feet visible, facing the camera',
  sit: 'sitting side by side with wide gaps so nobody touches, on an invisible bench, full body from head to shoes, knees bent, hands on knees or clapping, facing the camera',
};
const prompt = (look, pose) => `A row of 6 different race spectators ${pose}, evenly spaced with clear gaps between them, `
  + `${look}. Plain flat pure white studio background, soft even daylight, photorealistic, `
  + `no logos, no badges, no patches, no team kit, no text, no brand marks, no numbers on clothing, no furniture, no children.`;
const jobs = Object.entries(POSES).filter(([k]) => only.split(',').includes(k)).flatMap(([kind, pose]) => LOOKS.slice(0, +count).map((look, i) => ({ kind, pose, look, i })));

await Promise.all(jobs.map(async ({ kind, pose, look, i }) => {
  const gen = await run('fal-ai/flux-pro/v1.1', { prompt: prompt(look, pose), image_size: { width: 1536, height: kind === 'stand' ? 896 : 640 }, num_images: 1, enable_safety_checker: true });
  const url = gen.images[0].url;
  const cut = await run('fal-ai/birefnet/v2', { image_url: url, model: 'General Use (Heavy)', output_format: 'png' });
  writeFileSync(join(out, `${kind}${i}.png`), Buffer.from(await (await fetch(cut.image.url)).arrayBuffer()));
  console.log(`${kind}${i}.png`);
}));
