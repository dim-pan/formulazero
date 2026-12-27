// Building-front textures for street circuits with a fal image model: flat, evenly lit, repeating sections of facade.
// Usage: FAL_KEY=... node scripts/track/city-textures.mjs <rawDir> [name ...]; pack-city-textures.py then packs them.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const envFile = new URL('../../.env.local', import.meta.url);
const key = process.env.FAL_KEY ?? (existsSync(envFile) ? readFileSync(envFile, 'utf8').match(/^FAL_KEY=(.+)$/m)?.[1]?.trim() : undefined);
if (!key) throw new Error('FAL_KEY missing (env or .env.local)');
const [outDir, ...only] = process.argv.slice(2);
if (!outDir) throw new Error('usage: city-textures.mjs <rawDir> [name ...]');

const FLAT = 'Orthographic, perfectly flat front elevation photographed straight on, no perspective at all, all lines exactly horizontal and vertical. '
  + 'Soft, even overcast light with no cast sun shadows from other objects. The section fills the whole square frame edge to edge: no sky, no ground, no street, no roof line, no people, '
  + 'no plants touching the frame edges, no text, no signs, no logos. The left edge continues into the right edge and the top edge into the bottom edge, as a repeating texture. '
  + 'Real photograph, high detail, realistic weathering.';
const grid = (b, s) => `Exactly ${b} identical-width window bays across and exactly ${s} equal-height storeys up, evenly spaced on a strict grid.`;
const JOBS = {
  belle: `Texture of a Belle Epoque apartment building facade on the French Riviera: cream painted stone with fine mouldings and pilasters, tall French windows with white frames and pale grey louvred shutters, black wrought iron balconies. ${grid(4, 4)} ${FLAT}`,
  ochre: `Texture of an old Riviera town house facade: warm ochre and apricot stucco, slightly faded, tall windows with sage green louvred wooden shutters, some open and some closed, small iron railings, stone sills. ${grid(4, 4)} ${FLAT}`,
  rose: `Texture of an old Riviera town house facade: pale pink and off-white stucco with white stone window surrounds, tall windows with white and pale blue louvred wooden shutters, small iron balconies. ${grid(4, 4)} ${FLAT}`,
  tower: `Texture of a 1970s luxury seaside apartment tower facade in Monaco: continuous white concrete balcony bands across the full width of every storey with bronze tinted glass railings, recessed sliding glass doors with curtains and beige awnings in shade behind. ${grid(4, 4)} ${FLAT}`,
  concrete: `Texture of a 1980s residential tower facade by the sea: beige and light brown precast concrete, recessed loggia balconies with dark metal railings, sliding windows, a few outdoor chairs in shade. ${grid(4, 4)} ${FLAT}`,
  glass: `Texture of a modern luxury residential building facade: floor to ceiling glass panels reflecting a pale blue sky, thin white curved slab edges between storeys, clear glass balustrades, light curtains inside. ${grid(4, 4)} ${FLAT}`,
  ornate: `Texture of a grand Second Empire and Beaux-Arts casino palace facade: carved cream limestone, tall arched windows, garlands, engaged columns, sculpted keystones, balustrades. ${grid(4, 2)} ${FLAT}`,
  shops: `Texture of the ground floor of an elegant Riviera street: a row of exactly 4 equal shopfronts side by side, one storey tall filling the full height of the frame, cream stone piers between large display windows with dark frames, warm lights inside, plain unmarked cream awnings, no signs. ${FLAT}`,
  stone: `Texture of an old Mediterranean retaining wall: irregular blocks of pale grey and honey limestone with mortar joints, slight stains and a few tiny plants. Blocks about one twelfth of the frame wide. ${FLAT}`,
  tunnel: `Texture of the inner side wall of a road tunnel: smooth off-white painted concrete panels with vertical joints every quarter of the frame width, grey rubber and soot stains on the lower part, a thin cable tray near the top. ${FLAT}`,
};

mkdirSync(outDir, { recursive: true });
const H = { Authorization: `Key ${key}`, 'Content-Type': 'application/json' };
await Promise.all(Object.entries(JOBS).filter(([n]) => !only.length || only.includes(n)).map(async ([name, prompt]) => {
  const body = JSON.stringify({ prompt, num_images: 1, output_format: 'png', aspect_ratio: '1:1', resolution: '2K' });
  const sub = await (await fetch('https://queue.fal.run/fal-ai/nano-banana-pro', { method: 'POST', headers: H, body })).json();
  if (!sub.status_url) throw new Error(`${name}: ${JSON.stringify(sub).slice(0, 300)}`);
  for (;;) {
    await new Promise((r) => setTimeout(r, 4000));
    const st = await (await fetch(sub.status_url, { headers: H })).json();
    if (st.status === 'COMPLETED') break;
    if (st.status !== 'IN_QUEUE' && st.status !== 'IN_PROGRESS') throw new Error(`${name}: ${JSON.stringify(st).slice(0, 300)}`);
  }
  const res = await (await fetch(sub.response_url, { headers: H })).json();
  if (!res.images?.[0]) { console.error(`${name}: no image ${JSON.stringify(res).slice(0, 200)}`); return; }
  writeFileSync(join(outDir, `${name}.png`), Buffer.from(await (await fetch(res.images[0].url)).arrayBuffer()));
  console.log(name);
}));
