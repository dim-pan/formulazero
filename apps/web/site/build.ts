// Writes the info pages (apps/web/<path>/index.html) and public/sitemap.xml. Run: npm run site -w @fz/web
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { allPages, fileFor, sitemap } from './index';
import { render } from './layout';

const web = fileURLToPath(new URL('../', import.meta.url));
const map = `${web}../../public/sitemap.xml`;
const today = process.env.SITEMAP_DATE ?? new Date().toISOString().slice(0, 10);
// Previous lastmod per path, kept for pages whose HTML has not changed.
const before = new Map(existsSync(map) ? [...readFileSync(map, 'utf8').matchAll(/<loc>https:\/\/[^/]+(\/[^<]*)<\/loc><lastmod>([^<]+)</g)].map((m) => [m[1], m[2]] as [string, string]) : []);
const pages = allPages();
const changed = new Set<string>();
for (const p of pages) {
  const file = web + fileFor(p.path), html = render(p);
  if (!existsSync(file) || readFileSync(file, 'utf8') !== html) changed.add(p.path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
}
writeFileSync(map, sitemap(pages, (path) => (changed.has(path) ? undefined : before.get(path)) ?? today));
console.log(`wrote ${pages.length} pages and the sitemap`);
