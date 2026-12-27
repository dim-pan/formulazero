// Records a time-trial lap: checks it, stores the input replay, and writes it with the service role.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { MAX_REPLAY_BYTES, SUBMITS_PER_DAY, SUBMITS_PER_MINUTE, TRACK_ALIASES, checkLap, dailyChallenge, dailyOpen } from '../_shared/rules.ts';
import { replayHeader, setupChanged } from '../_shared/setup.ts';
import { parseCommunityId } from '../_shared/trackSpec.ts';
import { ghostInputsValid, ghostValid } from '../_shared/ghost.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

interface Submission {
  track: string;
  simVersion: number;
  timeMs: number;
  sectorsMs: number[];
  replay: string; // base64 of the gzipped replay
  device?: string; // keyboard, gamepad, wheel, touch or phone (phone as the controller)
  ghost?: string; // base64 of the gzipped ghost (the lap's sampled positions), for others to race
  ghostInputs?: string; // base64 of the ghost's gzipped pedals, battery power and wing mode
  challenge?: string; // YYYY-MM-DD: a daily challenge lap (that day's track)
}

const MAX_GHOST_BYTES = 600_000;
const MAX_INPUTS_BYTES = 150_000;

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const jwt = req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
  const { data: auth, error: authError } = await admin.auth.getUser(jwt);
  if (authError || !auth.user) return json({ error: 'not signed in' }, 401);
  const userId = auth.user.id;

  let body: Submission;
  try { body = await req.json(); } catch { return json({ error: 'bad request' }, 400); }
  const { simVersion, timeMs, sectorsMs, replay } = body;
  const track = typeof body.track === 'string' ? TRACK_ALIASES[body.track] ?? body.track : body.track;
  const device = ['keyboard', 'gamepad', 'wheel', 'touch', 'phone'].includes(body.device ?? '') ? body.device : null;
  if (typeof track !== 'string' || !Array.isArray(sectorsMs) || typeof replay !== 'string') return json({ error: 'bad request' }, 400);

  // Daily challenge: Google accounts only, on that day's track, while it is open. Otherwise the lap is still a time-trial lap.
  let day: string | null = null, dailyError: string | null = null;
  if (body.challenge !== undefined) {
    const c = typeof body.challenge === 'string' ? dailyChallenge(body.challenge) : null;
    if (!c || c.track !== track) dailyError = 'the daily challenge changed, reload the page'; // an older game build
    else if (auth.user.is_anonymous) dailyError = 'sign in to enter the daily challenge';
    else if (!dailyOpen(c.day, Date.now())) dailyError = "that day's challenge has ended";
    else day = c.day;
  }

  // A player-made track brings its own limit; one that was removed takes no more laps.
  let custom: { minLapMs: number } | undefined;
  const own = parseCommunityId(track);
  if (own) {
    const { data, error } = await admin.from('community_track_versions').select('min_lap_ms, community_tracks!inner(status)')
      .eq('track', own.id).eq('version', own.version).neq('community_tracks.status', 'removed').maybeSingle();
    if (error) return json({ error: 'could not check the track, try again' }, 500);
    if (!data) return json({ error: 'this track was removed' }, 404);
    custom = { minLapMs: data.min_lap_ms };
  }

  const { data: profile } = await admin.from('profiles').select('id').eq('id', userId).maybeSingle();
  if (!profile) return json({ error: 'choose a name first' }, 400);

  const since = new Date(Date.now() - 60_000).toISOString();
  const { count } = await admin.from('laps').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', since);
  if ((count ?? 0) >= SUBMITS_PER_MINUTE) return json({ error: 'too many submissions, try again in a minute' }, 429);
  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
  const { count: today } = await admin.from('laps').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', dayAgo);
  if ((today ?? 0) >= SUBMITS_PER_DAY) return json({ error: 'too many laps today, try again tomorrow' }, 429);

  const bytes = Uint8Array.from(atob(replay), (c) => c.charCodeAt(0));
  const header = bytes.length === 0 || bytes.length > MAX_REPLAY_BYTES ? null : await replayHeader(bytes);
  // Time-trial laps count on the stock car only: the replay says what it was driven on (assists are free).
  const reason = !header || header.simVersion !== simVersion ? 'bad replay'
    : checkLap(track, simVersion, timeMs, sectorsMs, custom) ?? (setupChanged(header.params, simVersion) ? 'car setup changed (reset to stock)' : null);

  const row = { user_id: userId, track, sim_version: simVersion, time_ms: timeMs, sectors_ms: sectorsMs, device, status: reason ? 'rejected' : 'accepted', reason, ...(day ? { challenge_day: day } : {}) };
  let { data: lap, error } = await admin.from('laps').insert(row).select('id').single();
  // A device the database doesn't allow yet (function deployed before its migration): keep the lap, drop the device.
  if (error?.code === '23514' && device) ({ data: lap, error } = await admin.from('laps').insert({ ...row, device: null }).select('id').single());
  // No challenge_day column yet (deployed before the daily migration): a plain time-trial lap.
  if (error?.code === '42703' && day) {
    const { challenge_day: _, ...plain } = row as typeof row & { challenge_day?: string };
    day = null;
    dailyError = 'the daily challenge is not open yet';
    ({ data: lap, error } = await admin.from('laps').insert(plain).select('id').single());
  }
  if (error || !lap) return json({ error: 'could not save lap' }, 500);
  if (reason) return json({ error: reason }, 422);

  const path = `${track}/v${simVersion}/${userId}/${lap.id}.bin.gz`;
  const up = await admin.storage.from('replays').upload(path, bytes, { contentType: 'application/gzip' });
  if (!up.error) await admin.from('laps').update({ replay_path: path }).eq('id', lap.id);

  // The ghost is only drawn, never ranked: kept when it is a well-formed sampling of this lap. Stored alongside the rank lookup.
  const ghostSaved = (async () => {
    if (typeof body.ghost !== 'string' || body.ghost.length > MAX_GHOST_BYTES * 1.4) return;
    try {
      const gz = Uint8Array.from(atob(body.ghost), (c) => c.charCodeAt(0));
      if (gz.length > MAX_GHOST_BYTES || !(await ghostValid(gz, { track, simVersion, lapMs: timeMs }))) return;
      const base = `${track}/v${simVersion}/${crypto.randomUUID()}`, ghostPath = `${base}.bin.gz`;
      // The inputs sit next to the ghost (same name), stored first so nobody looks for them too early. The ghost works without.
      if (typeof body.ghostInputs === 'string' && body.ghostInputs.length <= MAX_INPUTS_BYTES * 1.4) {
        try {
          const inputs = Uint8Array.from(atob(body.ghostInputs), (c) => c.charCodeAt(0));
          if (await ghostInputsValid(inputs, timeMs)) await admin.storage.from('ghosts').upload(`${base}.inputs.gz`, inputs, { contentType: 'application/gzip' });
        } catch { /* a ghost without inputs */ }
      }
      const put = await admin.storage.from('ghosts').upload(ghostPath, gz, { contentType: 'application/gzip' });
      if (!put.error) await admin.from('laps').update({ ghost_path: ghostPath }).eq('id', lap.id);
    } catch { /* lap stays posted without a ghost */ }
  })();

  // A challenge lap is ranked by the player's stored best of that day (as the board orders it: time, then who set it first).
  if (day) {
    const [{ data: best }] = await Promise.all([
      admin.from('daily_best').select('time_ms, created_at').eq('day', day).eq('user_id', userId).maybeSingle(), ghostSaved]);
    const t = best?.time_ms ?? timeMs, at = best?.created_at ?? new Date().toISOString();
    const { count: ahead } = await admin.from('daily_best').select('user_id', { count: 'exact', head: true }).eq('day', day)
      .or(`time_ms.lt.${t},and(time_ms.eq.${t},created_at.lt."${at}")`);
    return json({ id: lap.id, rank: (ahead ?? 0) + 1, daily: day });
  }

  // Ranked overall when this lap is the player's best; otherwise on the board of the input it is a best on.
  const [{ data: best }, { data: byInput }] = await Promise.all([
    admin.from('best_laps').select('lap_id').eq('track', track).eq('sim_version', simVersion).eq('user_id', userId).maybeSingle(),
    admin.from('best_laps_by_input').select('input, lap_id').eq('track', track).eq('sim_version', simVersion).eq('user_id', userId),
  ]);
  const input = best?.lap_id === lap.id ? null : byInput?.find((r) => r.lap_id === lap.id)?.input ?? null;
  const board = input ? admin.from('best_laps_by_input').select('user_id', { count: 'exact', head: true }).eq('input', input)
    : admin.from('leaderboard').select('user_id', { count: 'exact', head: true });
  const [{ count: faster }] = await Promise.all([board.eq('track', track).eq('sim_version', simVersion).lt('time_ms', timeMs), ghostSaved]);
  return json({ id: lap.id, rank: (faster ?? 0) + 1, ...(input ? { input } : {}), ...(dailyError ? { dailyError } : {}) });
});
