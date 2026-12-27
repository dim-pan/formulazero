// Generates small hero props with Meshy 7.1 on fal.ai into scripts/.cache/props/<id>.glb.
// Usage: node scripts/dressing/gen-props.mjs, then optimise into public/dressing/ with gltf-transform:
//   simplify --ratio 0.5 --error 0.002, resize --width 512 --height 512, webp --quality 80, meshopt.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const key = readFileSync(new URL('../../.env.local', import.meta.url), 'utf8').match(/^FAL_KEY=(.+)$/m)?.[1]?.trim();
if (!key) throw new Error('FAL_KEY missing from .env.local');
const OUT = join(import.meta.dirname, '..', '.cache', 'props');
mkdirSync(OUT, { recursive: true });
const H = { Authorization: `Key ${key}`, 'Content-Type': 'application/json' };

const PROPS = [
  ['camera-crane', 'a trackside television camera crane: steel telescopic jib arm on a wheeled tripod base, broadcast camera head on the end, counterweights, grey and black, no logos'],
];

async function gen(id, prompt) {
  const file = join(OUT, `${id}.glb`);
  if (existsSync(file)) return;
  const model = 'fal-ai/meshy/v7.1/text-to-3d';
  const sub = await (await fetch(`https://queue.fal.run/${model}`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ prompt, art_style: 'realistic', topology: 'triangle', target_polycount: 6000, enable_pbr: false, should_remesh: true }),
  })).json();
  if (!sub.status_url) throw new Error(JSON.stringify(sub));
  for (;;) {
    await new Promise((r) => setTimeout(r, 10000));
    const st = await (await fetch(sub.status_url, { headers: H })).json();
    if (st.status === 'COMPLETED') break;
    if (st.status !== 'IN_QUEUE' && st.status !== 'IN_PROGRESS') throw new Error(JSON.stringify(st));
  }
  const out = await (await fetch(sub.response_url, { headers: H })).json();
  console.log(JSON.stringify(out).slice(0, 600));
  const url = out.model_glb?.url ?? out.model_urls?.glb?.url ?? out.model_urls?.glb;
  if (!url) throw new Error('no glb');
  writeFileSync(file, Buffer.from(await (await fetch(url)).arrayBuffer()));
  console.log(file);
}

for (const [id, prompt] of PROPS) await gen(id, prompt);
