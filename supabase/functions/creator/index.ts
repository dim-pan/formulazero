// Creator kit backend: connects a computer to a player's account, and publishes their tracks.
// JWT checks are off for this function (config.toml): the kit has its own tokens, and each action checks what it needs.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { TRACKS, TRACK_ALIASES } from '../_shared/rules.ts';
import { LINK_RE, checkName, checkSpec, linkOf, outlineOf } from '../_shared/trackSpec.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const LINK_MINUTES = 10;
const MAX_WAITING = 5000; // sign-ins waiting for approval, everyone together; past it the oldest go
const TOKENS_PER_PLAYER = 5;
const PUBLISHES_PER_DAY = 30;
const TRACKS_PER_PLAYER = 50;
const MAX_BODY = 40_000;
const CODE_CHARS = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels or look-alikes

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

const hex = (b: Uint8Array) => Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
const secret = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const sha = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
const pick = (chars: string, n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (v) => chars[v % chars.length]).join('');
const bearer = (req: Request) => req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';

/** The signed-in player (a real account with a name), from the game's session. */
async function player(req: Request): Promise<{ id: string } | string> {
  const { data, error } = await admin.auth.getUser(bearer(req));
  if (error && (error.status ?? 500) >= 500) throw new Busy();
  if (error || !data.user) return 'not signed in';
  if (data.user.is_anonymous) return 'sign in with an account first';
  const profile = ok(await admin.from('profiles').select('id').eq('id', data.user.id).maybeSingle());
  return profile ? { id: data.user.id } : 'choose a name first';
}

/** The database did not answer: the caller should try again, not be told something is wrong with their request. */
class Busy extends Error {}
/** A query's data, or Busy when it failed. */
function ok<T>(r: { data: T; error: unknown }): T {
  if (r.error) { console.error(r.error); throw new Busy(); }
  return r.data;
}

const IDLE_DAYS = 90; // a kit unused this long signs in again
/** The player a creator kit token belongs to. */
async function tokenOwner(req: Request): Promise<string | null> {
  const t = bearer(req);
  if (!t.startsWith('fzt_')) return null;
  const since = new Date(Date.now() - IDLE_DAYS * 86_400_000).toISOString();
  return ok(await admin.from('creator_tokens').update({ last_used_at: new Date().toISOString() }).eq('token_hash', await sha(t)).gt('last_used_at', since).select('user_id').maybeSingle())?.user_id ?? null;
}

/** Whether a link leads to one of the player's own live tracks. */
async function isMine(link: string, owner: string | null): Promise<boolean> {
  if (!owner) return false;
  const at = ok(await admin.from('community_track_links').select('track').eq('link', link).maybeSingle());
  return !!at && !!ok(await admin.from('community_tracks').select('id').eq('id', at.track).eq('owner', owner).neq('status', 'removed').maybeSingle());
}

/** A name and its link for a track, or what is wrong. A name without Latin letters needs its link spelled out. */
function naming(rawName: unknown, rawLink: unknown): { name: string; link: string } | string {
  const n = checkName(rawName);
  if ('error' in n) return n.error;
  const link = linkOf(n.name) ?? (typeof rawLink === 'string' ? rawLink : null);
  if (!link) return 'That name has too few Latin letters for a link. Add one, e.g. --link north-ridge';
  if (!LINK_RE.test(link)) return 'The link must be 3 to 32 lower case letters, digits and dashes.';
  const words = checkName(link.replace(/-/g, ' '));
  if ('error' in words) return words.error;
  return RESERVED.has(link) ? taken(n.name) : { name: n.name, link };
}
const taken = (name: string) => `"${name}" is taken. Pick another name.`;
const RESERVED = new Set([...Object.keys(TRACKS), ...Object.keys(TRACK_ALIASES)]);

const actions: Record<string, (body: Record<string, unknown>, req: Request) => Promise<Response>> = {
  /** The kit asks for a code to show the player. */
  async connect() {
    await admin.from('creator_links').delete().lt('expires_at', new Date().toISOString());
    const { count } = await admin.from('creator_links').select('code', { count: 'exact', head: true });
    if ((count ?? 0) >= MAX_WAITING) {
      const { data: old } = await admin.from('creator_links').select('code').is('user_id', null).order('expires_at').limit(100);
      if (old?.length) await admin.from('creator_links').delete().in('code', old.map((l) => l.code));
    }
    const code = `${pick(CODE_CHARS, 4)}-${pick(CODE_CHARS, 4)}`, s = secret();
    const { error } = await admin.from('creator_links').insert({ code, secret_hash: await sha(s), expires_at: new Date(Date.now() + LINK_MINUTES * 60_000).toISOString() });
    return error ? json({ error: 'could not start, try again' }, 500) : json({ code, secret: s, expiresInS: LINK_MINUTES * 60 });
  },

  /** The player says yes to that code in the game. */
  async approve(body, req) {
    const who = await player(req);
    if (typeof who === 'string') return json({ error: who }, 401);
    if (typeof body.code !== 'string') return json({ error: 'bad request' }, 400);
    const data = ok(await admin.from('creator_links').update({ user_id: who.id }).eq('code', body.code.toUpperCase()).is('user_id', null)
      .gt('expires_at', new Date().toISOString()).select('code').maybeSingle());
    return data ? json({ ok: true }) : json({ error: 'That code is wrong or has expired. Run the login again.' }, 404);
  },

  /** The kit collects its token. The token follows from the kit's secret, so asking again after a lost answer works. */
  async poll(body) {
    if (typeof body.secret !== 'string') return json({ error: 'bad request' }, 400);
    const link = ok(await admin.from('creator_links').select('user_id').eq('secret_hash', await sha(body.secret)).gt('expires_at', new Date().toISOString()).maybeSingle());
    if (!link) return json({ error: 'that sign-in expired, run the login again' }, 410);
    if (!link.user_id) return json({ waiting: true });
    const token = `fzt_${await sha(`token:${body.secret}`)}`;
    ok(await admin.from('creator_tokens').upsert({ token_hash: await sha(token), user_id: link.user_id }, { onConflict: 'token_hash', ignoreDuplicates: true }));
    // Keep the newest few; older computers sign in again.
    const old = ok(await admin.from('creator_tokens').select('token_hash').eq('user_id', link.user_id).order('created_at', { ascending: false }).range(TOKENS_PER_PLAYER, 100));
    if (old?.length) await admin.from('creator_tokens').delete().in('token_hash', old.map((t) => t.token_hash));
    const { data: profile } = await admin.from('profiles').select('display_name').eq('id', link.user_id).maybeSingle();
    return json({ token, name: profile?.display_name ?? null });
  },

  /** Disconnects this kit, or every kit of the player. */
  async logout(body, req) {
    const owner = await tokenOwner(req);
    // This kit's token is already void; for every kit we need to know whose they are.
    if (!owner) return body.all === true ? json({ error: 'not connected, run the login first' }, 401) : json({ ok: true });
    ok(await admin.from('creator_links').delete().eq('user_id', owner)); // or a recent sign-in could collect its token again
    const mine = admin.from('creator_tokens').delete().eq('user_id', owner);
    ok(await (body.all === true ? mine : mine.eq('token_hash', await sha(bearer(req)))));
    return json({ ok: true });
  },

  /** Whether a name can still be used. */
  async name(body, req) {
    const n = naming(body.name, body.link);
    if (typeof n === 'string') return json({ free: false, why: n });
    const owner = await tokenOwner(req), free = ok(await admin.rpc('track_link_free', { p_link: n.link, p_owner: owner }));
    if (free) return json({ free, link: n.link });
    return json({ free, link: n.link, ...(await isMine(n.link, owner) ? { yours: true, why: YOURS } : { why: taken(n.name) }) });
  },

  /** A new track, or a new version of one of the player's own. A new version keeps the track's name. */
  async publish(body, req) {
    const owner = await tokenOwner(req);
    if (!owner) return json({ error: 'not connected, run the login first' }, 401);
    const r = checkSpec(body.track);
    if (!r.ok) return json({ error: 'the track has problems', problems: r.errors }, 422);
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const counts = await Promise.all([
      admin.from('community_track_versions').select('track, community_tracks!inner(owner)', { count: 'exact', head: true }).eq('community_tracks.owner', owner).gte('created_at', since),
      admin.from('community_tracks').select('id', { count: 'exact', head: true }).eq('owner', owner).neq('status', 'removed'),
    ]);
    const [today, mine] = counts.map((r) => { if (r.error) throw new Busy(); return r.count ?? 0; });
    if (today >= PUBLISHES_PER_DAY) return json({ error: `that is ${PUBLISHES_PER_DAY} publishes today, try again tomorrow` }, 429);
    const update = typeof body.update === 'string' ? body.update : null;
    if (!update && mine >= TRACKS_PER_PLAYER) return json({ error: `you have ${TRACKS_PER_PLAYER} tracks already` }, 429);
    const n = update ? { name: r.spec.name, link: update } : naming(r.spec.name, body.link);
    if (typeof n === 'string') return json({ error: n }, 409);
    const L = r.layout;
    const { data, error } = await admin.rpc('publish_community_track', {
      p_owner: owner, p_new_id: update ? null : pick('abcdefghijklmnopqrstuvwxyz0123456789', 10), p_link: n.link, p_name: n.name,
      p_spec: r.spec, p_outline: outlineOf(L), p_length: Math.round(L.length), p_corners: L.corners.length, p_min_lap: L.minLapMs,
    });
    if (error?.code === '23505' && await isMine(n.link, owner)) return json({ error: YOURS, yours: true }, 409);
    return error ? failed(error, n.name) : json(data);
  },

  /** A new name and link for one of the player's own tracks. Laps stay, and old links lead to it. */
  async rename(body, req) {
    const owner = await tokenOwner(req);
    if (!owner) return json({ error: 'not connected, run the login first' }, 401);
    if (typeof body.track !== 'string') return json({ error: 'bad request' }, 400);
    const n = naming(body.name, body.link);
    if (typeof n === 'string') return json({ error: n }, 409);
    const { error } = await admin.rpc('rename_community_track', { p_link: body.track, p_name: n.name, p_new_link: n.link, p_owner: owner });
    return error ? failed(error, n.name) : json(n);
  },

  /** A published track's description, to build on. */
  async get(body) {
    if (typeof body.track !== 'string') return json({ error: 'bad request' }, 400);
    const t = ok(await admin.rpc('community_track', { p_link: body.track }));
    return t ? json({ track: t.spec, version: t.version, link: t.link, by: t.by }) : json({ error: 'no track at that link' }, 404);
  },

  /** The player takes one of their tracks down. */
  async remove(body, req) {
    const owner = await tokenOwner(req);
    if (!owner) return json({ error: 'not connected, run the login first' }, 401);
    if (typeof body.track !== 'string') return json({ error: 'bad request' }, 400);
    const at = ok(await admin.from('community_track_links').select('track').eq('link', body.track).maybeSingle());
    const data = ok(await admin.from('community_tracks').update({ status: 'removed' }).eq('id', at?.track ?? '').eq('owner', owner).neq('status', 'removed').select('id').maybeSingle());
    return data ? json({ ok: true }) : json({ error: NOT_YOURS }, 404);
  },
};

const YOURS = 'You already have a track with this name.';
const NOT_YOURS = 'that track is not yours, or was removed';
/** What a refused publish or rename means, from the database's error code. */
function failed(e: { code?: string }, name: string): Response {
  if (e.code === '23505') return json({ error: taken(name) }, 409);
  if (e.code === 'P0002') return json({ error: NOT_YOURS }, 403);
  if (e.code === 'P0003') return json({ error: 'this track was renamed by a moderator, so its name is fixed' }, 403);
  if (e.code === 'P0004') return json({ error: 'this track has had 5 names already' }, 429);
  console.error(e);
  return json({ error: 'could not save the track, try again' }, 500);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const text = await req.text();
  if (text.length > MAX_BODY) return json({ error: 'too big' }, 413);
  let body: Record<string, unknown>;
  try { body = JSON.parse(text); } catch { return json({ error: 'bad request' }, 400); }
  const run = typeof body?.action === 'string' && Object.hasOwn(actions, body.action) ? actions[body.action] : null;
  if (!run) return json({ error: 'unknown action' }, 400);
  try { return await run(body, req); } catch (e) { if (!(e instanceof Busy)) console.error(e); return json({ error: 'the track server is busy, try again in a moment' }, 503); }
});
