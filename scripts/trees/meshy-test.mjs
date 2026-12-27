// One-off: generate a low-poly tree with Meshy 7.1 to compare against the procedural trees.
// Usage: node scripts/trees/meshy-test.mjs <outDir> "<prompt>" [polycount]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const key = readFileSync(new URL('../../.env.local', import.meta.url), 'utf8').match(/^FAL_KEY=(.+)$/m)?.[1]?.trim();
const [out, prompt, poly = '6000'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const model = 'fal-ai/meshy/v7.1/text-to-3d';
const sub = await (await fetch(`https://queue.fal.run/${model}`, {
  method: 'POST',
  headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ prompt, mode: 'full', target_polycount: +poly, should_remesh: true, enable_pbr: true }),
})).json();
console.log('queued', sub.request_id);
for (;;) {
  await new Promise((r) => setTimeout(r, 10000));
  const st = await (await fetch(sub.status_url, { headers: { Authorization: `Key ${key}` } })).json();
  if (st.status === 'COMPLETED') break;
  if (st.status !== 'IN_QUEUE' && st.status !== 'IN_PROGRESS') throw new Error(JSON.stringify(st));
}
const res = await (await fetch(sub.response_url, { headers: { Authorization: `Key ${key}` } })).json();
writeFileSync(`${out}/result.json`, JSON.stringify(res, null, 1));
writeFileSync(`${out}/model.glb`, Buffer.from(await (await fetch(res.model_glb.url)).arrayBuffer()));
if (res.thumbnail?.url) writeFileSync(`${out}/thumb.png`, Buffer.from(await (await fetch(res.thumbnail.url)).arrayBuffer()));
console.log('done');
