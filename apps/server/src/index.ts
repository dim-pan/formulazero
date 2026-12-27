// Railway entry point. Env: PORT, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_KEY (saves race results),
// CF_TURN_KEY_ID + CF_TURN_API_TOKEN (relay for direct links), ALLOWED_ORIGINS, MAX_PLAYERS (per room, at most MAX_CARS), DEV_TOKENS (local only).
import { supabaseVerifier, withDevTokens } from './auth';
import { devNames, profileNames } from './profiles';
import { startServer } from './server';
import { MAX_CARS } from '@fz/net/messages';
import { ratingStore, resultSaver } from './results';
import { cloudflareIce } from './ice';

const env = process.env;
const supabaseUrl = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL;
const publishableKey = env.SUPABASE_PUBLISHABLE_KEY ?? env.VITE_SUPABASE_PUBLISHABLE_KEY;
const dev = env.DEV_TOKENS === '1';
if (!supabaseUrl && !dev) throw new Error('SUPABASE_URL is required');

const verify = supabaseUrl ? supabaseVerifier(supabaseUrl) : null;
const lookup = supabaseUrl && publishableKey ? profileNames(supabaseUrl, publishableKey) : devNames;
// Comma-separated exact origins; entries starting with ~ are regexes (e.g. Vercel previews).
const origins = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  .map((s) => (s.startsWith('~') ? new RegExp(s.slice(1)) : s));

const maxPlayers = Number(env.MAX_PLAYERS || MAX_CARS);
if (!Number.isInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > MAX_CARS) throw new Error(`MAX_PLAYERS must be 2 to ${MAX_CARS}`);

const server = await startServer({
  port: Number(env.PORT ?? 8787),
  verify: dev ? withDevTokens(verify) : verify!,
  names: async (who, fresh) => (who.userId.startsWith('dev-') ? devNames(who) : lookup(who, fresh)),
  origins,
  maxPlayers,
  ice: cloudflareIce(env.CF_TURN_KEY_ID, env.CF_TURN_API_TOKEN),
  ratings: supabaseUrl && publishableKey ? ratingStore(supabaseUrl, publishableKey) : undefined,
  onResult: supabaseUrl && env.SUPABASE_SERVICE_KEY
    ? resultSaver(supabaseUrl, env.SUPABASE_SERVICE_KEY, () => Math.round(performance.now()))
    : (r) => console.log(`race finished (not saved: no SUPABASE_SERVICE_KEY): ${r.rows.length} drivers`),
});
// Railway's RAILWAY_DEPLOYMENT_DRAINING_SECONDS must be at least drainS, or a deploy still cuts the longest races.
console.log(`game server on :${server.port}${dev ? ' (dev tokens on)' : ''}, maxPlayers ${maxPlayers}, drainS ${Math.ceil(server.drainMs / 1000)}`);

// Deploys (SIGTERM): let running races finish on this server first. Ctrl+C (SIGINT): stop at once.
let stopping = false;
process.on('SIGTERM', () => {
  if (stopping) return;
  stopping = true;
  console.log(`draining: ${server.rooms.size} rooms`);
  void server.drain().then(() => server.close()).then(() => process.exit(0));
});
process.on('SIGINT', () => { void server.close().then(() => process.exit(0)); });
