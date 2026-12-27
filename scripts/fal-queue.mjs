// Run any fal model through the queue API and save every media URL in the result.
// Usage: node scripts/fal-queue.mjs <model> <outPrefix> '<json input>'
import { readFileSync, writeFileSync } from 'node:fs';

const key = readFileSync(new URL('../.env.local', import.meta.url), 'utf8').match(/^FAL_KEY=(.+)$/m)?.[1]?.trim();
if (!key) throw new Error('FAL_KEY missing from .env.local');
const [model, prefix, input] = process.argv.slice(2);
const H = { Authorization: `Key ${key}`, 'Content-Type': 'application/json' };
const sub = await (await fetch(`https://queue.fal.run/${model}`, { method: 'POST', headers: H, body: input })).json();
if (!sub.status_url) throw new Error(JSON.stringify(sub).slice(0, 400));
for (;;) {
  await new Promise((r) => setTimeout(r, 8000));
  const st = await (await fetch(sub.status_url, { headers: H })).json();
  if (st.status === 'COMPLETED') break;
  if (st.status !== 'IN_QUEUE' && st.status !== 'IN_PROGRESS') throw new Error(JSON.stringify(st).slice(0, 400));
}
const res = await (await fetch(sub.response_url, { headers: H })).json();
const urls = JSON.stringify(res).match(/https:\/\/[^"]+\.(png|jpe?g|webp|mp4)/g) ?? [];
let i = 0;
for (const u of [...new Set(urls)]) {
  const ext = u.split('.').pop();
  const f = `${prefix}_${i++}.${ext}`;
  writeFileSync(f, Buffer.from(await (await fetch(u)).arrayBuffer()));
  console.log(f);
}
if (!urls.length) console.log(JSON.stringify(res).slice(0, 400));
