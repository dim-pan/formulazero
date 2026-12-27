import { rmSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import basicSsl from '@vitejs/plugin-basic-ssl';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { allPages, fileFor } from './site/index';

// Same analytics routes as vercel.json, for local builds sent on purpose (VITE_POSTHOG_DEV=1).
const ph = (target: string, from: string) => ({ target, changeOrigin: true, rewrite: (p: string) => p.replace(from, '') });
const posthogProxy = {
  '/fz/static': ph('https://us-assets.i.posthog.com', '/fz'),
  '/fz/array': ph('https://us-assets.i.posthog.com', '/fz'),
  '/fz': ph('https://us.i.posthog.com', '/fz'),
};

const ROOT = fileURLToPath(new URL('.', import.meta.url)); // apps/web, wherever vite is started
const PORT = 5173;
// `npm run dev:phone`: HTTPS on the LAN, since phones only give motion sensors to secure pages.
const https = process.env.PAD_HTTPS === '1';
// The Wi-Fi or Ethernet address phones can reach: PAD_HOST overrides; else en*/eth*/wlan* first, skipping VPN and bridges.
const lanIp = process.env.PAD_HOST ?? Object.entries(networkInterfaces())
  .flatMap(([name, list]) => (list ?? []).filter((i) => i.family === 'IPv4' && !i.internal).map((i) => ({ name, ip: i.address })))
  .filter(({ name, ip }) => !/^(utun|tun|tap|bridge|docker|veth|vmnet|vboxnet|llw|awdl)/.test(name) && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip))
  .sort((a, b) => Number(!/^(en|eth|wlan|wl)/.test(a.name)) - Number(!/^(en|eth|wlan|wl)/.test(b.name)))[0]?.ip;

// `npm run build:patch`: the game alone, for patch.gg (no info pages, press kit or tags that point at our site).
const patch = process.env.VITE_PATCH === '1';
const PATCH_OUT = `${ROOT}dist-patch`;
const patchBuild = (): Plugin => ({
  name: 'patch-build',
  transformIndexHtml: (html) => html
    .replace(/\s*<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '')
    .replace(/\s*<link rel="(canonical|alternate|manifest|apple-touch-icon)"[^>]*>/g, '')
    .replace(/\s*<meta (property="og:|name="twitter:)[^>]*>/g, ''),
  closeBundle: () => {
    for (const f of ['press', 'announce', 'og-image.jpg', 'icon-512.png', 'apple-touch-icon.png', 'robots.txt', 'sitemap.xml', 'site.webmanifest']) {
      rmSync(`${PATCH_OUT}/${f}`, { recursive: true, force: true });
    }
  },
});

export default defineConfig(({ command }) => ({
  root: ROOT,
  // Track data and assets are shared with scripts and the server, and .env.local lives at the repo root.
  publicDir: '../../public',
  envDir: '../..',
  plugins: [...(https ? [basicSsl()] : []), ...(patch ? [patchBuild()] : [])],
  // Dev only: the QR code on the pairing screen points phones at this machine instead of localhost.
  define: {
    __PAD_DEV_HOST__: JSON.stringify(command === 'serve' ? lanIp ?? null : null),
    // The commit a build came from (Vercel sets it), so error reports can be matched to the exact code.
    __BUILD_ID__: JSON.stringify(process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? (command === 'serve' ? 'dev' : 'local')),
  },
  server: { port: PORT, proxy: posthogProxy },
  preview: { proxy: posthogProxy },
  // Info pages for search: plain HTML written by site/build.ts (npm run site).
  build: patch ? { outDir: PATCH_OUT, emptyOutDir: true, rollupOptions: { input: { main: `${ROOT}index.html` } } } : { rollupOptions: { input: {
    main: `${ROOT}index.html`, pad: `${ROOT}pad.html`,
    ...Object.fromEntries(allPages().map((p) => [p.path.replace(/^\/|\/$/g, '').replace(/\//g, '-'), `${ROOT}${fileFor(p.path)}`])),
  } } },
  test: { name: 'web', include: ['src/**/*.test.ts'], setupFiles: ['../../vitest.setup.ts'] },
}));
