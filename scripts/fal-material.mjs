// Generate a seamless PBR material with fal Patina. Usage: node scripts/fal-material.mjs <outDir> <name> "<prompt>" [seed]
// Writes <outDir>/<name>_<map>.png for every map returned (basecolor, normal, roughness, ...).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const key = readFileSync(new URL('../.env.local', import.meta.url), 'utf8').match(/^FAL_KEY=(.+)$/m)?.[1]?.trim();
if (!key) throw new Error('FAL_KEY missing from .env.local');
const [outDir, name, prompt, seed] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });

const res = await fetch('https://fal.run/fal-ai/patina/material', {
  method: 'POST',
  headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    prompt, image_size: { width: 1024, height: 1024 }, tiling_mode: 'both', num_inference_steps: 8,
    enable_prompt_expansion: false, output_format: 'png', ...(seed ? { seed: +seed } : {}),
  }),
});
if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
const data = await res.json();
writeFileSync(`${outDir}/${name}.json`, JSON.stringify({ prompt, seed: data.seed, images: data.images.map(({ url, ...m }) => m) }, null, 2));
for (const [i, img] of data.images.entries()) {
  const tag = img.map_type ?? img.type ?? img.name ?? img.file_name?.replace(/\.\w+$/, '') ?? `img${i}`;
  writeFileSync(`${outDir}/${name}_${tag}.png`, Buffer.from(await (await fetch(img.url)).arrayBuffer()));
  console.log(`${name}_${tag}.png`, img.width ?? '', img.height ?? '');
}
