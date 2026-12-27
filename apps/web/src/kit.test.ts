// The creator kit and the track link pages, which live outside the workspaces.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkSpec, outlineOf } from '@fz/sim/trackSpec';

const TRACK = 'creator-kit/tracks/harbour-hook.json';
const kit = (...a: string[]) => execFileSync('node', ['creator-kit/fz.mjs', ...a], { encoding: 'utf8', env: { ...process.env, FZ_NO_OPEN: '1' } });
const get = async (file: string, url: string) => (await import(/* @vite-ignore */ `${process.cwd()}/api/${file}.mjs`) as { GET(r: Request): Promise<Response> }).GET(new Request(url));

describe('creator kit', () => {
  it('ships a bundle built from the current track code', () => {
    const now = execFileSync('node_modules/.bin/esbuild', ['creator-kit/src/fz.ts', '--bundle', '--platform=node', '--format=esm', '--target=node20', '--charset=utf8'], { encoding: 'utf8' });
    expect(readFileSync('creator-kit/fz.mjs', 'utf8') === now, 'run: npm run kit').toBe(true);
  });

  it('previews a track with the whole description in the link', () => {
    const url = kit('preview', TRACK).trim().split('\n').at(-1)!;
    const packed = new URLSearchParams(new URL(url).hash.slice(1)).get('t')!;
    const r = checkSpec(JSON.parse(readFileSync(TRACK, 'utf8')));
    expect(r.ok && JSON.parse(inflateRawSync(Buffer.from(packed, 'base64url')).toString())).toEqual(r.ok && r.spec);
  });
});

describe('track link pages', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const r = checkSpec(JSON.parse(readFileSync(TRACK, 'utf8')));
  const outline = r.ok ? outlineOf(r.layout) : [];
  const serve = (track: unknown) => vi.stubGlobal('fetch', async () => Response.json(track));
  const row = (name: string, by: string) => ({ version: 2, link: 'harbour-hook', outline, length_m: 3057, corners: 7, name, by });

  it('previews the track and goes to its current link, also from an old one', async () => {
    serve(row('Harbour Hook', '<b>"x"</b>'));
    const res = await get('track', 'https://x/t/old-name'), html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('location.replace("/?map=t-harbour-hook&mode=trial")');
    expect(html).toContain('Harbour Hook - a FormulaZero track');
    expect(html).not.toContain('<b>');
  });

  it('answers 404 for a removed track or a bad link', async () => {
    serve(null);
    expect((await get('track', 'https://x/t/gone')).status).toBe(404);
    expect((await get('track', 'https://x/api/track?link=a%22%3Cscript')).status).toBe(404);
  });

  it('draws the lap as a PNG', async () => {
    serve(row('Harbour Hook', 'x'));
    const res = await get('track-image', 'https://x/t-image/harbour-hook/2'), png = Buffer.from(await res.arrayBuffer());
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    if (process.env.PNG_OUT) (await import('node:fs')).writeFileSync(process.env.PNG_OUT, png);
  });
});
