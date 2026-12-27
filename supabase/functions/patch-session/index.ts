// Signs a patch.gg player in: checks patch's token, finds (or makes) their player, and answers a one-time sign-in hash.
// From our own site it links a patch account to the signed-in player instead (action 'link'), or unlinks it ('unlink').
import { createClient, type User } from 'npm:@supabase/supabase-js@2';
import { createRemoteJWKSet, decodeJwt, jwtVerify } from 'npm:jose@6';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const GAME_ID = Deno.env.get('PATCH_GAME_ID') ?? '01a2b7b2-43ea-7748-b38d-47d5988ad157';
const KEYS = createRemoteJWKSet(new URL(Deno.env.get('PATCH_KEYS_URL') ?? 'https://patch.gg/api/v1/games/keys'));
const TEST_PLAYERS = Deno.env.get('PATCH_TEST_PLAYERS') === '1'; // only on a copy of the database

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** The patch player a token is for, or null when it isn't a valid token for this game. */
async function playerOf(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, KEYS, {
      issuer: 'https://patch.gg', audience: GAME_ID, algorithms: ['ES256'], requiredClaims: ['sub', 'exp'],
    });
    return payload.sbx && !TEST_PLAYERS ? null : payload.sub || null;
  } catch { return null; }
}

/** The guest already playing in this browser, if any: signing in keeps their name, laps and rating. */
async function guestOf(req: Request): Promise<User | null> {
  const jwt = req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
  try { if (!decodeJwt(jwt).sub) return null; } catch { return null; } // the project's own key, not a player's session
  const { data, error } = await admin.auth.getUser(jwt);
  // Only a session that is really gone means no guest. Anything else stops here: a new account would leave them behind.
  if (error && error.code !== 'session_not_found' && error.code !== 'user_not_found') throw error;
  return data.user?.is_anonymous ? data.user : null;
}

/** patch never shares an email, and every account needs one to sign in: a random address nobody can receive at. */
const newEmail = () => `patch-${crypto.randomUUID()}@players.invalid`;

const linkedUser = async (player: string): Promise<string | null> => {
  const { data, error } = await admin.from('patch_links').select('user_id').eq('player_id', player).maybeSingle();
  if (error) throw error;
  return data?.user_id ?? null;
};

/** Links the player to a user; false when either is already linked (two tabs at once). */
const link = async (player: string, userId: string): Promise<boolean> => {
  const { error } = await admin.from('patch_links').insert({ player_id: player, user_id: userId });
  if (error && error.code !== '23505') throw error;
  return !error;
};

async function userFor(player: string, req: Request): Promise<string> {
  const known = await linkedUser(player);
  if (known) return known;
  const guest = await guestOf(req);
  if (guest && await link(player, guest.id)) return guest.id;
  const { data, error } = await admin.auth.admin.createUser({ email: newEmail(), email_confirm: true });
  if (error) throw error;
  if (await link(player, data.user.id)) return data.user.id;
  await admin.auth.admin.deleteUser(data.user.id); // another tab linked first
  const winner = await linkedUser(player);
  if (!winner) throw new Error('link lost');
  return winner;
}

const bearer = (req: Request) => req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';

/** The full account asking, or null: linking is for players signed in on our site. `expected`: the one their page shows. */
async function accountOf(req: Request, expected: unknown): Promise<User | null> {
  const { data } = await admin.auth.getUser(bearer(req));
  return data.user && !data.user.is_anonymous && data.user.id === expected ? data.user : null;
}

async function linkPlayer(req: Request, player: string, expected: unknown, confirm: boolean, merge: boolean): Promise<Response> {
  const user = await accountOf(req, expected);
  if (!user) return json({ error: 'not signed in' }, 401);
  const { data, error } = await admin.rpc('link_patch_player', { p_player: player, p_user: user.id, p_confirm: confirm, p_merge: merge });
  if (error) throw error;
  return json(data);
}

async function unlink(req: Request, expected: unknown): Promise<Response> {
  const user = await accountOf(req, expected);
  if (!user) return json({ error: 'not signed in' }, 401);
  const { data: only, error } = await admin.rpc('patch_only', { p_user: user.id });
  if (error) throw error;
  if (only) return json({ error: 'patch is the only way into this account' }, 409);
  const { error: failed } = await admin.from('patch_links').delete().eq('user_id', user.id);
  if (failed) throw failed;
  // Ends what patch still holds. Safe to try again: every other session goes, the one asking stays.
  const { error: held } = await admin.auth.admin.signOut(bearer(req), 'others');
  if (held) throw held;
  return json({ state: 'unlinked' });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  let body: { token?: unknown; action?: unknown; confirm?: unknown; merge?: unknown; user?: unknown } | null;
  try { body = await req.json(); } catch { return json({ error: 'bad request' }, 400); }
  if (body?.action === 'unlink') {
    try { return await unlink(req, body.user); } catch (e) {
      console.error('patch unlink failed', e instanceof Error ? e.message : e);
      return json({ error: 'could not unlink' }, 500);
    }
  }
  const token = body?.token;
  if (typeof token !== 'string') return json({ error: 'bad request' }, 400);
  const player = await playerOf(token);
  if (!player) return json({ error: 'not signed in to patch' }, 401);

  try {
    if (body?.action === 'link') return await linkPlayer(req, player, body.user, body.confirm === true, body.merge === true);
    const id = await userFor(player, req);
    let { data: { user }, error } = await admin.auth.admin.getUserById(id);
    if (error || !user) throw error ?? new Error('no user');
    if (!user.email || user.is_anonymous) { // a guest just linked: make them a full account
      ({ data: { user }, error } = await admin.auth.admin.updateUserById(id, { email: user.email || newEmail(), email_confirm: true }));
      if (error || !user) throw error ?? new Error('no user');
    }
    const made = await admin.auth.admin.generateLink({ type: 'magiclink', email: user.email! });
    if (made.error) throw made.error;
    return json({ token_hash: made.data.properties.hashed_token });
  } catch (e) {
    console.error('patch sign-in failed', e instanceof Error ? e.message : e);
    return json({ error: 'could not sign in' }, 500);
  }
});
