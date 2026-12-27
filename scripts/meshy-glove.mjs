// Gloved hand gripping a handle, from Meshy 7.1 on fal.ai. Usage: node scripts/meshy-helmet.mjs <outDir>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const key = readFileSync(new URL('../.env.local', import.meta.url), 'utf8').match(/^FAL_KEY=(.+)$/m)?.[1]?.trim();
if (!key) throw new Error('FAL_KEY missing from .env.local');
const out = process.argv[2] ?? 'scripts/.cache/glove';
mkdirSync(out, { recursive: true });
const H = { Authorization: `Key ${key}`, 'Content-Type': 'application/json' };
const MODEL = 'fal-ai/meshy/v7.1/text-to-3d';
const prompt = 'A single right hand in a white fireproof motorsport racing glove, tightly clenched fist gripping a short vertical black cylindrical handle 35 mm thick, fingers wrapped fully around the handle, thumb resting on top, realistic anatomy, fabric seams and knuckle padding, short black cuff, isolated object, no logos, no text';
const sub = await (await fetch(`https://queue.fal.run/${MODEL}`, {
  method: 'POST', headers: H,
  body: JSON.stringify({ prompt, target_polycount: 12000, should_remesh: true, topology: 'triangle', enable_pbr: true }),
})).json();
if (!sub.status_url) throw new Error(JSON.stringify(sub));
for (;;) {
  await new Promise((r) => setTimeout(r, 10000));
  const st = await (await fetch(sub.status_url, { headers: H })).json();
  if (st.status === 'COMPLETED') break;
  if (st.status !== 'IN_QUEUE' && st.status !== 'IN_PROGRESS') throw new Error(JSON.stringify(st));
}
const res = await (await fetch(sub.response_url, { headers: H })).json();
writeFileSync(`${out}/glove.glb`, Buffer.from(await (await fetch(res.model_glb.url)).arrayBuffer()));
console.log(`${out}/glove.glb`, Object.keys(res));
