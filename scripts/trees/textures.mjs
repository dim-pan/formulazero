// Generate raw bark and leaf-sprig photos for the park trees with fal.ai, plus cut-out leaves.
// Usage: node scripts/trees/textures.mjs   -> scripts/.cache/trees/*.png, then run textures.py
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';

const key = readFileSync(new URL('../../.env.local', import.meta.url), 'utf8').match(/^FAL_KEY=(.+)$/m)?.[1]?.trim();
if (!key) throw new Error('FAL_KEY missing from .env.local');
const out = new URL('../.cache/trees/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });

const BARK = 'seamless tileable texture, flat orthographic close-up photo of tree bark filling the whole frame, even overcast diffuse light, no shadows, no background, sharp detail, ';
const LEAF = 'botanical photo, a single leafy twig with about 12 leaves seen from above, flat lay, leaves fill most of the frame, isolated on a pure white background, even soft light, late summer, ';
const jobs = {
  'bark-oak': BARK + 'mature English oak bark, deep vertical furrows and ridges, grey-brown',
  'bark-plane': BARK + 'London plane tree bark, mottled jigsaw patches of cream, olive green and pale grey where the bark flakes off',
  'bark-hornbeam': BARK + 'European hornbeam bark, smooth silver-grey with faint darker vertical streaks',
  'bark-poplar': BARK + 'black poplar bark, dark grey with deep criss-cross ridges',
  'bark-robinia': BARK + 'black locust bark, thick interlacing rope-like ridges, brown-grey',
  'leaf-oak': LEAF + 'English oak leaves with rounded lobes, deep green',
  'leaf-plane': LEAF + 'London plane leaves, large palmate maple-like five-lobed leaves, mid green',
  'leaf-hornbeam': LEAF + 'hornbeam leaves, oval serrated leaves with parallel veins, fresh green',
  'leaf-poplar': LEAF + 'black poplar leaves, triangular diamond shaped glossy leaves, bright green',
  'leaf-robinia': LEAF + 'black locust compound pinnate leaves with many small oval leaflets, yellow-green',
};

async function run(model, input) {
  for (let k = 0; ; k++) {
    const r = await call(model, input);
    if (r !== 429 || k > 30) return r;
    await new Promise((ok) => setTimeout(ok, 5000)); // fal concurrency is shared with other jobs
  }
}

async function call(model, input) {
  const res = await fetch(`https://fal.run/${model}`, {
    method: 'POST',
    headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (res.status === 429) return 429;
  if (!res.ok) throw new Error(`${model} ${res.status} ${await res.text()}`);
  return res.json();
}

for (const [name, prompt] of Object.entries(jobs)) {
  const file = `${out}${name}.png`;
  if (!existsSync(file)) {
    const r = await run('fal-ai/flux/dev', { prompt, image_size: { width: 1024, height: 1024 }, num_images: 1, enable_safety_checker: true });
    writeFileSync(file, Buffer.from(await (await fetch(r.images[0].url)).arrayBuffer()));
  }
  if (name.startsWith('leaf') && !existsSync(`${out}${name}-cut.png`)) {
    const uri = `data:image/png;base64,${readFileSync(file).toString('base64')}`;
    const r = await run('fal-ai/birefnet', { image_url: uri, model: 'General Use (Heavy)', output_format: 'png' });
    writeFileSync(`${out}${name}-cut.png`, Buffer.from(await (await fetch(r.image.url)).arrayBuffer()));
  }
  console.log(name);
}
