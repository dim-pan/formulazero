import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TRACKS as LAP_RULES } from '@fz/sim/rules';
import { TRACKS } from '../track/registry';
import { allPages, fileFor } from '../../site/index';
import { render } from '../../site/layout';
import { TRACK_PAGES } from '../../site/tracks';

const web = new URL('../../', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, web), 'utf8');
const pages = allPages();

describe('info pages', () => {
  it('match what site/build.ts writes (run npm run site -w @fz/web)', () => {
    for (const p of pages) expect(read(fileFor(p.path)), p.path).toBe(render(p));
    const sitemap = read('../../public/sitemap.xml');
    for (const p of pages) expect(sitemap).toContain(`https://playformula0.com${p.path}</loc>`);
  });
  it('cover every track, with its real length', () => {
    expect(TRACK_PAGES.map((t) => t.id).sort()).toEqual(TRACKS.filter((t) => !t.preview).map((t) => t.id).sort());
    for (const t of TRACK_PAGES) expect(Number(t.lengthKm)).toBeCloseTo(LAP_RULES[t.id].lengthM / 1000, 2);
  });
  it('never name a real venue or series', () => {
    for (const p of pages) expect(render(p), p.path).not.toMatch(/\bF1\b|Formula 1|Formula One|FIA|Monza|Interlagos|Yas Marina|Grand Prix/i);
  });
  it('link only to pages and files that exist', () => {
    const paths = new Set(['/', '/privacy.html', ...pages.map((p) => p.path)]);
    for (const p of pages) for (const [, href] of render(p).matchAll(/(?:href|src|poster)="(\/[^"?#]*)/g)) {
      if (href.startsWith('/src/')) continue;
      const known = paths.has(href) || existsSync(new URL(`../../public${href}`, web));
      expect(known, `${p.path} -> ${href}`).toBe(true);
    }
  });
});
