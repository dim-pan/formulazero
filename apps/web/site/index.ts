// Every info page, for the build script, Vite's inputs and the sitemap.
import { guidePages } from './guides';
import { infoPages } from './info';
import type { Page } from './layout';
import { playPages } from './play';
import { trackPages } from './tracks';

export const allPages = (): Page[] => [...trackPages(), ...playPages(), ...guidePages(), ...infoPages()];

/** The HTML file for a page path, relative to apps/web: /tracks/x/ -> tracks/x/index.html. */
export const fileFor = (path: string) => `${path.replace(/^\//, '')}index.html`;

/** lastmod(path) gives each URL's date; the home page and privacy notice are not built here. */
export function sitemap(pages: Page[], lastmod: (path: string) => string): string {
  const urls = [['/', lastmod('/')], ...pages.map((p) => [p.path, lastmod(p.path)]), ['/privacy.html', '2026-11-07']];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([p, d]) => `  <url><loc>https://playformula0.com${p}</loc><lastmod>${d}</lastmod></url>`).join('\n')}
</urlset>
`;
}
