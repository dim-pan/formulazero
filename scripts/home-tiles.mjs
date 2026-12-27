// Home screen art with a fal image-edit model: each tile restaged from a reference (the game's car, or an in-game shot
// of the circuit taken with the trailer cameras), photoreal and cinematic. The backdrop photo is supplied, not generated.
// Usage: FAL_KEY=... node scripts/home-tiles.mjs <outDir> <tile>=<reference image> [...]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const envFile = new URL('../.env.local', import.meta.url);
const key = process.env.FAL_KEY ?? (existsSync(envFile) ? readFileSync(envFile, 'utf8').match(/^FAL_KEY=(.+)$/m)?.[1]?.trim() : undefined);
if (!key) throw new Error('FAL_KEY missing (env or .env.local)');
const MODEL = 'fal-ai/nano-banana-pro/edit';
const [outDir, ...jobs] = process.argv.slice(2);
if (!outDir || !jobs.length) throw new Error('usage: node scripts/home-tiles.mjs <outDir> <tile>=<reference> [...]');

const CAR = 'the open-wheel race car from the reference image (same teal and black livery, same shape)';
const LOOK = 'Real photograph, photorealistic and cinematic: shot on a full-frame cinema camera, natural light, rich contrast, shallow depth of field, '
  + 'subtle film grain, motorsport press-photo colour grade. No CGI or video-game look. No text, no logos, no sponsor names, no numbers, no watermark.';
// Real circuit names are only in the prompts (so the model knows the place); the product uses the unofficial names.
const WINTER = 'Relight and re-dress this exact photo as a real circuit on a cold, clear winter evening: same camera angle, composition, framing, cars and liveries. '
  + 'Realistic racing conditions: the whole racing surface and kerbs are clean, dry, dark grey asphalt on slick tyres, with no snow, ice, frost, spray or powder on the track or around the cars. '
  + 'Only a thin layer of old snow on the grass well away from the track, on roofs and on distant trees. Clear air, no falling snow.';
const TILES = {
  'time-trial': `${CAR} at full speed on an empty race track at golden hour, low camera beside the track, panning motion blur on the background and wheels, warm sun flare, long shadows. ${LOOK}`,
  career: `${CAR} parked in a dark, moody pit garage, overhead strip lights, tyre blankets and tool trolleys around it, mechanics as soft silhouettes in the background. ${LOOK}`,
  multiplayer: `two of ${CAR} racing head to head, wheel to wheel into a braking zone at dusk: one in its teal and black livery, the other an identical car in a red and black livery. Low front three-quarter view, both cars sharp, dramatic side light. ${LOOK}`,
  'daily-challenge': `a gleaming silver and gold winner's trophy standing on a pit wall at golden hour, sharp in the foreground, with ${CAR} blurred on the main straight behind it, warm sun flare. ${LOOK}`,
  'brianza-park': 'Re-shoot this exact in-game view as a real aerial photograph of the first chicane at Monza (Variante del Rettifilo): same camera angle and composition, same chicane shape, '
    + 'the green, white and red kerbs, gravel traps, catch fencing and the old royal park trees, with the teal and black race car braking into the chicane, its red rain light on. '
    + `Golden-hour sunlight, long soft shadows, light haze, telephoto compression. Plain unbranded boards. ${LOOK}`,
  'dois-lagos': 'Re-shoot this exact in-game view as a real aerial photograph of the Senna S at Interlagos: same camera angle and composition, the track dropping downhill from the main straight '
    + 'into the left-right S, the pit building, kerbs, fencing and trees, the city of Sao Paulo hazy in the distance, with the teal and black race car in the S. '
    + `Warm late-afternoon light, light haze. Plain unbranded boards. ${LOOK}`,
  'pearl-marina': 'Re-shoot this exact in-game view as a real aerial photograph of a hairpin at Yas Marina in Abu Dhabi: same camera angle and composition, same corner shape, '
    + 'the red and white kerbs, the blue-painted asphalt run-off, the catch fencing and marshal post, desert sand and palms beyond, with the teal and black race car turning in, its red rain light on. '
    + `Low evening sun at twilight, warm glow, long soft shadows, telephoto compression. Plain unbranded boards. ${LOOK}`,
  goldstone: 'Re-shoot this exact in-game view as a real aerial photograph of the Maggotts and Becketts complex at Silverstone: same camera angle and composition, same S-bends, '
    + 'the red and white kerbs, wide run-off, catch fencing and grandstands on the flat old airfield in the English countryside, with the teal and black race car flicking through the bends. '
    + `Bright summer afternoon light, light haze, telephoto compression. Plain unbranded boards. ${LOOK}`,
  'eau-bleue': 'Re-shoot this exact in-game view as a real aerial photograph of the Eau Rouge and Raidillon climb at Spa-Francorchamps: same camera angle and composition, same steep uphill bends, '
    + 'the red and white kerbs, catch fencing and the grandstand on the hillside, the dense Ardennes forest all around, with the teal and black race car climbing the hill. '
    + `Soft late-afternoon light with long shadows from the forest, light haze, telephoto compression. Plain unbranded boards. ${LOOK}`,
  'sandia-park': 'Re-shoot this exact in-game view as a real aerial photograph of turns 1 and 2 at the Circuit de Barcelona-Catalunya near Montmelo: same camera angle and composition, same corners, '
    + 'the red and white kerbs, gravel traps, grandstands and buildings, dry Mediterranean hills beyond, with the teal and black race car braking into turn 1. '
    + `Warm late-afternoon Spanish sun, light haze, telephoto compression. Plain unbranded boards. ${LOOK}`,
  bergspiel: 'Re-shoot this exact in-game view as a real aerial photograph of the uphill run to turn 3 at the Red Bull Ring in Spielberg, Austria: same camera angle and composition, same climbing straight, '
    + 'the red and white kerbs, run-off, catch fencing and the grandstand on the hillside, green Styrian alpine meadows and forested mountains behind, with the teal and black race car climbing. '
    + `Clear golden-hour alpine light, long soft shadows, telephoto compression. Plain unbranded boards, no energy drink branding. ${LOOK}`,
  'port-azur': 'Re-shoot this exact in-game view as a real aerial photograph of the Grand Hotel hairpin on the street circuit in Monte Carlo, Monaco: same camera angle and composition, same tight corner shape, '
    + 'the red and white kerb, steel barriers and catch fencing right at the road edge, stone retaining walls, pale Riviera apartment buildings with balconies, palms and Mediterranean pines, with the teal and black race car turning through the hairpin. '
    + `Warm late-afternoon Riviera sun, long soft shadows, telephoto compression. Plain unbranded boards, no signs on the buildings. ${LOOK}`,
  // Winter holidays: the current tile restaged in snow (reference: that tile's own picture).
  'winter-background': `Restage this exact photo in winter at blue hour: same camera angle and composition, the grandstands, gantry and track edges under fresh snow, the racing surface cleared but frosty, warm festive string lights along the grandstand roofs and gantry, two snow-covered fir trees with warm lights beside the track. Clear air: no falling snow, no snowflakes, no specks in the sky (the game animates the snowfall). ${LOOK}`,
  'winter-time-trial': `${WINTER} The car at full speed with panning motion blur on the wheels and background, a dark treeline of fir trees with a few strung with warm lights, floodlit grandstand, deep blue dusk sky. ${LOOK}`,
  'winter-multiplayer': `${WINTER} Both cars wheel to wheel, one teal and black, the other red and black, brake discs glowing orange, a few sparks, floodlights and distant fir trees with warm string lights behind, blue dusk. ${LOOK}`,
  'winter-daily-challenge': `${WINTER} The silver and gold trophy on the pit wall with a simple red ribbon bow tied around its stem, a little snow on top of the wall, the same ornate two-handled lidded trophy as in the photo, the same teal and black car in the same place driving towards the camera, blurred, on bone-dry asphalt with nothing thrown up behind it, warm string lights out of focus along the grandstand, blue dusk. The gantry is plain dark with no boards. ${LOOK}`,
};

const H = { Authorization: `Key ${key}`, 'Content-Type': 'application/json' };
const mime = (p) => (p.endsWith('.png') ? 'image/png' : 'image/jpeg');
await Promise.all(jobs.map(async (job) => {
  const [name, ref] = job.split('=');
  if (!TILES[name]) throw new Error(`unknown tile ${name}`);
  const body = JSON.stringify({ prompt: TILES[name], image_urls: [`data:${mime(ref)};base64,${readFileSync(ref).toString('base64')}`], num_images: 1, output_format: 'png', aspect_ratio: '16:9' });
  const sub = await (await fetch(`https://queue.fal.run/${MODEL}`, { method: 'POST', headers: H, body })).json();
  if (!sub.status_url) throw new Error(`${name}: ${JSON.stringify(sub).slice(0, 400)}`);
  for (;;) {
    await new Promise((r) => setTimeout(r, 4000));
    const st = await (await fetch(sub.status_url, { headers: H })).json();
    if (st.status === 'COMPLETED') break;
    if (st.status !== 'IN_QUEUE' && st.status !== 'IN_PROGRESS') throw new Error(`${name}: ${JSON.stringify(st).slice(0, 400)}`);
  }
  const res = await (await fetch(sub.response_url, { headers: H })).json();
  const url = res.images?.[0]?.url;
  if (!url) throw new Error(`${name}: ${JSON.stringify(res).slice(0, 400)}`);
  writeFileSync(`${outDir}/${name}.png`, Buffer.from(await (await fetch(url)).arrayBuffer()));
  console.log(`${outDir}/${name}.png`);
}));
