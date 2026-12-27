// /t/<link>: a track's share link. Link previews read the tags; people go straight into the game.
import { param, trackOf } from './_track.mjs';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (status, cache, head, body) => new Response(
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">${head}`
  + `<style>body{margin:0;min-height:100vh;display:grid;place-content:center;text-align:center;background:#0a0d12;color:#eef2f5;font:16px system-ui,sans-serif}a{color:#00c8b7}</style></head><body>${body}</body></html>`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': cache } });

export async function GET(request) {
  const link = param(request, 'link', /^\/t\/([^/]+)\/?$/);
  let t;
  try { t = await trackOf(link); } catch (e) {
    console.error(e);
    return page(503, 'no-store', '<title>FormulaZero</title>', '<h1>Could not load this track</h1><p>Try again in a minute.</p>');
  }
  if (!t) return page(404, 'public, s-maxage=30', '<title>Track not found - FormulaZero</title>', '<h1>Track not found</h1><p>It may have been removed. <a href="/">Play FormulaZero</a></p>');
  const go = `/?map=t-${t.link}&mode=trial`, origin = 'https://playformula0.com';
  const title = esc(`${t.name} - a FormulaZero track`), about = esc(`${(t.length_m / 1000).toFixed(1)} km, ${t.corners} corners${t.by ? `, made by ${t.by}` : ''}. Set a lap in your browser, free.`);
  const img = `${origin}/t-image/${t.link}/${t.version}`;
  const meta = (k, v) => `<meta property="${k}" content="${v}">`;
  return page(200, 'public, s-maxage=30, stale-while-revalidate=60',
    `<title>${title}</title><meta name="description" content="${about}">${meta('og:title', title)}${meta('og:description', about)}${meta('og:type', 'website')}${meta('og:site_name', 'FormulaZero')}`
    + `${meta('og:url', `${origin}/t/${t.link}`)}${meta('og:image', img)}${meta('og:image:width', 1200)}${meta('og:image:height', 630)}<meta name="twitter:card" content="summary_large_image">`
    + `<script>location.replace(${JSON.stringify(go)})</script><noscript><meta http-equiv="refresh" content="0;url=${esc(go)}"></noscript>`,
    `<p>Loading ${esc(t.name)}. <a href="${esc(go)}">Open the track</a></p>`);
}
