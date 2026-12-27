// Low-poly spectators from Meshy 7.1 on fal.ai (queue API) for the near level of detail of the crowd.
// Usage: node scripts/crowd-meshy.mjs <outDir> [name,name]. Writes stand<i>.glb and sit<i>.glb; then crowd-figures.mjs packs them.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const key = readFileSync(new URL('../.env.local', import.meta.url), 'utf8').match(/^FAL_KEY=(.+)$/m)?.[1]?.trim();
if (!key) throw new Error('FAL_KEY missing from .env.local');
const out = process.argv[2] ?? 'scripts/.cache/crowd-meshy';
mkdirSync(out, { recursive: true });
const H = { Authorization: `Key ${key}`, 'Content-Type': 'application/json' };
const MODEL = 'fal-ai/meshy/v7.1/text-to-3d';
const NO = 'low-poly game character, plain clothes, no logos, no text';
const FIGURES = [
  ['stand0', `Race spectator standing relaxed, arms down at the sides, adult man in a plain red t-shirt, jeans and a red cap, ${NO}`],
  ['stand1', `Race spectator standing relaxed, arms down at the sides, adult woman in a plain white shirt, shorts and sunglasses, ${NO}`],
  ['sit0', `Race spectator sitting on a bench, knees bent at 90 degrees, hands on knees, adult man in a plain red t-shirt and jeans, ${NO}`],
  ['sit1', `Race spectator sitting on a bench, knees bent at 90 degrees, hands on knees, adult woman in a plain yellow shirt and shorts, ${NO}`],
  ['sit2', `Race spectator sitting on a bench, knees bent, clapping, adult man in a plain white polo shirt, beige trousers and a sun hat, ${NO}`],
  ['sit3', `Race spectator sitting on a bench, knees bent, hands on knees, adult man in a plain black hoodie and dark jeans, ${NO}`],
  ['sit4', `Race spectator sitting on a bench, knees bent, hands on knees, adult woman in a plain navy t-shirt, shorts and a white cap, ${NO}`],
  ['sit5', `Race spectator sitting on a bench, knees bent, arms crossed, adult man in a plain red hoodie and grey trousers, ${NO}`],
  ['stand2', `Race spectator standing relaxed, arms down at the sides, adult man in a plain yellow t-shirt, shorts and sunglasses, ${NO}`],
  ['stand3', `Race spectator standing relaxed, arms crossed, adult man in a plain black t-shirt, jeans and a red cap, ${NO}`],
];
const only = process.argv[3]?.split(',');

async function job([name, prompt]) {
  const sub = await (await fetch(`https://queue.fal.run/${MODEL}`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ prompt, target_polycount: 600, should_remesh: true, topology: 'triangle', pose_mode: '' }),
  })).json();
  if (!sub.status_url) throw new Error(JSON.stringify(sub));
  for (;;) {
    await new Promise((r) => setTimeout(r, 10000));
    const st = await (await fetch(sub.status_url, { headers: H })).json();
    if (st.status === 'COMPLETED') break;
    if (st.status !== 'IN_QUEUE' && st.status !== 'IN_PROGRESS') throw new Error(JSON.stringify(st));
  }
  const res = await (await fetch(sub.response_url, { headers: H })).json();
  writeFileSync(join(out, `${name}.glb`), Buffer.from(await (await fetch(res.model_glb.url)).arrayBuffer()));
  console.log(`${name}.glb`);
}
await Promise.all(FIGURES.filter(([n]) => !only || only.includes(n)).map(job));
