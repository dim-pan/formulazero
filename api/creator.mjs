// The creator kit talks to this address, so the kit never names our backend.
import { backend } from './_track.mjs';

export async function POST(request) {
  const body = await request.text();
  if (body.length > 40_000) return Response.json({ error: 'too big' }, { status: 413 });
  const auth = request.headers.get('authorization');
  try {
    const res = await fetch(`${backend}/functions/v1/creator`, { method: 'POST', body, signal: AbortSignal.timeout(20_000), headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) } });
    return new Response(await res.text(), { status: res.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  } catch { return Response.json({ error: 'the track server did not answer, try again' }, { status: 502 }); }
}
