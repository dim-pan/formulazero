// /t-image/<link>/<version>: the picture in a track's link preview.
import { param, picture, trackOf } from './_track.mjs';

export async function GET(request) {
  let t;
  try { t = await trackOf(param(request, 'link', /^\/t-image\/([^/]+)/)); } catch (e) {
    console.error(e);
    return new Response('try again', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!t) return new Response('not found', { status: 404 });
  return new Response(picture(t.outline), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600, s-maxage=86400' } });
}
