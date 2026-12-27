// Online time trial: anonymous player accounts, the leaderboard, and lap submission (Supabase).
import { createClient, isAuthRetryableFetchError, type SupabaseClient } from '@supabase/supabase-js';
import { NAME_RE, SEASONS, SIM_VERSION } from '@fz/sim/rules';
import { track } from './analytics';
import { PATCH } from './features';
import { BOARD_INPUTS, inputOf, type BoardInput } from './inputs';
import { notice } from './notice';
import { syncPatch } from './patchAccount';
import type { LinkState } from './patchLink';

/** `input`: the rank is on that input's board (the lap is a best there but not overall). */
export type SubmitResult = { rank: number; input?: BoardInput; recovered?: boolean; detail?: string; dailyError?: string } | { error: string; detail?: string };

export interface BoardRow {
  user_id: string;
  display_name: string;
  time_ms: number;
  device?: string | null;
  lap_id?: number;
  /** Where the lap's ghost is in the ghosts bucket, or null when it has none. */
  ghost_path?: string | null;
}

export interface BoardState {
  top: BoardRow[];
  near: BoardRow[]; // ranks near_from.. around yours, when outside the top
  near_from: number; // 0 when you are in the top or have no time
  rank: number | null;
  best: number | null;
  total: number;
  online: number;
}

/** Driver rating card: `rating` null before the first rated race; `rank` null while placing or as a guest. */
export interface MyRating { rating: number | null; races: number; wins: number; rank: number | null; total: number }
export interface RankRow { user_id: string; display_name: string; rating: number; races: number; wins: number; rank: number }

/** Daily challenge podiums on finished days: counts, days entered and the latest podiums. */
export interface Podiums { gold: number; silver: number; bronze: number; days: number; recent: { day: string; place: number; track: string; time_ms: number }[] }

export type Mood = 'up' | 'down' | 'bug';

/** A posted lap's ghost file (public, never changes), gzipped; null when unreachable or not here within `timeoutMs`. */
export async function fetchGhost(path: string, timeoutMs?: number): Promise<ArrayBuffer | null> {
  if (!url) return null;
  const res = await fetch(`${url}/storage/v1/object/public/ghosts/${path}`, timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}).catch(() => null);
  return res?.ok ? res.arrayBuffer().catch(() => null) : null; // the connection can drop mid-file
}

/** Where a ghost's inputs file is: next to it, under the same name. */
export const inputsPath = (ghostPath: string): string => ghostPath.replace(/\.bin\.gz$/, '.inputs.gz');

const SUBMIT_RETRIES = 3;

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

const returnUrl = () => location.origin + location.pathname + location.search;

/** The home screen's single reader client: never refreshes tokens, so it can't race the game's client. */
let reader: SupabaseClient | null = null;
/** One client for menu sign-in and sign-out, made on first use; no background refresh, only the game's client does that. */
let menuClient: SupabaseClient | null = null;
const menuDb = () => (menuClient ??= createClient(url!, key!, { auth: { autoRefreshToken: false } }));
/** On patch.gg, once per page before any session is read: signs in whoever is signed in to patch. */
let patched: Promise<void> | null = null;
const patchReady = () => {
  if (!PATCH) return null;
  if (!patched) {
    patched = syncPatch(menuDb()).then((msg) => { if (msg) notice(msg); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void reloadIfMoved(); });
  }
  return patched;
};
const patchUser = async () => (await menuDb().auth.getSession()).data.session?.user.id ?? null;
/** Checks the patch link again (it can change on our site while this page is open); the player stored after it. */
async function recheckPatch(): Promise<string | null> {
  await (patched = Promise.resolve(patchReady()).then(async () => { await syncPatch(menuDb()); }));
  return patchUser();
}
/** Back on the page: if the link moved to another player, start again as them. */
async function reloadIfMoved(): Promise<void> {
  const before = await patchUser();
  if (before && await recheckPatch() !== before) location.reload();
}

/**
 * Reads and clears an auth error a Google or Discord sign-in sent back in the URL. "identity_already_exists" means
 * the account chosen to save a guest already belongs to another player. Call before connecting.
 */
export function takeAuthError(only?: string): string | null {
  const q = new URLSearchParams(location.search);
  const h = new URLSearchParams(location.hash.slice(1));
  const code = q.get('error_code') ?? h.get('error_code') ?? q.get('error') ?? h.get('error');
  if (!code || (only && code !== only)) return null; // `only`: take just that error, leave any other for the game
  for (const k of ['error', 'error_code', 'error_description']) q.delete(k);
  const search = q.toString();
  history.replaceState(null, '', location.pathname + (search ? `?${search}` : ''));
  return code;
}

const SIGNIN_KEY = 'fz.signin';
/** Remembers where a sign-in started, to report it once the page comes back signed in. */
const startSignIn = (from: string, how: string, provider: string) => {
  try { sessionStorage.setItem(SIGNIN_KEY, JSON.stringify({ from, how, provider, at: Date.now() })); } catch { /* private mode */ }
};

export type CommunityAction = 'approve' | 'skip' | 'hide' | 'remove';
/** A player-made track as listed; the last fields are for admins only. */
export interface CommunityCard {
  id: string; name: string; by: string; plays: number; version: number; outline: number[]; length_m: number; corners: number; theme: string;
  status?: 'link' | 'listed' | 'removed'; waiting?: boolean; approved_version?: number | null; approved_name?: string | null; updated_at?: string;
}
export interface CommunityPage { tracks: CommunityCard[]; total: number; admin?: boolean; waiting?: number | null }

export type Provider = 'google' | 'discord';
const PROVIDER_NAME: Record<Provider, string> = { google: 'Google', discord: 'Discord' };
/** How an emailed code is checked: a guest adding their email, or a sign-in. */
export type EmailCode = 'email_change' | 'email';
/** The provider of the sign-in started on this tab (Google if unknown). */
const lastProvider = (): Provider => {
  try { return JSON.parse(sessionStorage.getItem(SIGNIN_KEY) ?? '{}').provider === 'discord' ? 'discord' : 'google'; } catch { return 'google'; }
};
const emailError = (code?: string): string =>
  code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit' ? 'Too many tries, wait a minute and try again'
    : code === 'email_address_invalid' || code === 'validation_failed' ? 'Check the email address'
      : 'Could not send the code, try again';

export class Online {
  private db: SupabaseClient;
  userId: string | null = null;
  name: string | null = null;
  best: number | null = null; // this player's best accepted lap, ms
  /** Best accepted lap per input (keyboard, controller, wheel, phone), ms. */
  bestBy: Partial<Record<BoardInput, number>> = {};
  anonymous = true; // false once the player is tied to Google, Discord or an email
  email: string | null = null;
  /** The daily challenge day (YYYY-MM-DD) this player's laps and board are for, or null for the track's time trial. */
  daily: string | null = null;

  private constructor(readonly track: string, db?: SupabaseClient) {
    this.db = db ?? createClient(url!, key!);
  }

  /** Read-only access (no sign-in): leaderboard and the live count, for visitors who are not playing. */
  static guest(track: string): Online | null {
    return url && key ? new Online(track) : null;
  }

  /** Back from a sign-in: reports a sign-in started on this tab once the session is no longer anonymous. */
  private static signedIn(o: Online): void {
    try {
      const raw = sessionStorage.getItem(SIGNIN_KEY);
      if (!raw || o.anonymous || !o.userId) return;
      sessionStorage.removeItem(SIGNIN_KEY);
      const { from, how, provider = 'google', at } = JSON.parse(raw) as { from: string; how: string; provider?: string; at: number };
      track('google_signed_in', { from, how, provider, took_s: Math.round((Date.now() - at) / 1000) }); // name kept for old dashboards
    } catch { /* private mode */ }
  }

  /** Read-only, as the stored player if any (never signs in); one shared client for the home screen. */
  static async resume(track: string): Promise<Online | null> {
    if (!url || !key) return null;
    await patchReady();
    reader ??= createClient(url, key, { auth: { autoRefreshToken: false, detectSessionInUrl: false } });
    if (/[#&]access_token=/.test(location.hash)) await Online.session(track); // stores a sign-in coming back in the URL first
    const o = new Online(track, reader);
    const { data } = await reader.auth.getSession();
    const user = data.session?.user;
    o.userId = user?.id ?? null;
    o.anonymous = user?.is_anonymous ?? true;
    o.email = user?.email ?? null;
    Online.signedIn(o);
    return o;
  }

  /** The stored session if any, never signing in: for sign-in and sign-out from the menu (no throwaway guest). */
  static async session(track: string): Promise<Online | null> {
    if (!url || !key) return null;
    await patchReady();
    const o = new Online(track, menuDb());
    const { data } = await o.db.auth.getSession();
    const user = data.session?.user;
    o.userId = user?.id ?? null;
    o.anonymous = user?.is_anonymous ?? true;
    o.email = user?.email ?? null;
    Online.signedIn(o);
    return o;
  }

  /** Signs in anonymously (or resumes the stored session). Null when the backend is not configured. */
  static async connect(track: string, daily: string | null = null): Promise<Online | null> {
    if (!url || !key) return null;
    await (PATCH && patched ? recheckPatch() : patchReady()); // the menu may have been open for a while
    const o = new Online(track);
    o.daily = daily;
    const { data, error: unread } = await o.db.auth.getSession();
    if (unread && isAuthRetryableFetchError(unread)) throw unread; // offline, not signed out: a new guest would replace this player
    let user = data.session?.user ?? null;
    if (!user) {
      const res = await o.db.auth.signInAnonymously();
      if (res.error) throw res.error;
      user = res.data.user;
    }
    o.userId = user!.id;
    o.anonymous = user!.is_anonymous ?? true;
    o.email = user!.email ?? null;
    Online.signedIn(o);
    const [{ data: profile }, { data: mine }, { data: byInput }] = await Promise.all([
      o.db.from('profiles').select('display_name').eq('id', o.userId).maybeSingle(),
      daily ? o.db.from('daily_best').select('time_ms').eq('day', daily).eq('user_id', o.userId).maybeSingle() : o.db.from('leaderboard').select('time_ms').eq('track', track).eq('sim_version', SIM_VERSION).eq('user_id', o.userId).maybeSingle(),
      daily ? Promise.resolve({ data: [] }) : o.db.from('best_laps_by_input').select('input, time_ms').eq('track', track).eq('sim_version', SIM_VERSION).eq('user_id', o.userId),
    ]);
    o.name = profile?.display_name ?? null;
    o.best = mine?.time_ms ?? null;
    for (const r of (byInput ?? []) as { input: BoardInput; time_ms: number }[]) o.seenBest(r.input, r.time_ms);
    return o;
  }

  /** The current access token (refreshed by the client), for the multiplayer server. */
  async accessToken(): Promise<string | null> {
    const { data } = await this.db.auth.getSession();
    return data.session?.access_token ?? null;
  }

  /** Every driver who has started the game: all accounts, anonymous ones included. */
  async driverCount(): Promise<number> {
    const { data, error } = await this.db.rpc('driver_count');
    if (error) throw error;
    return data as number;
  }

  /** Sets the display name; returns an error message, or null on success. */
  async setName(name: string): Promise<string | null> {
    name = name.trim();
    if (!NAME_RE.test(name)) return '3-16 letters, numbers, spaces, . _ -';
    const { error } = await this.db.from('profiles').upsert({ id: this.userId, display_name: name });
    if (error && error.code !== '23505' && await this.moved()) {
      const { data, error: unread } = await this.db.from('profiles').select('display_name').eq('id', this.userId).maybeSingle();
      if (unread) return 'Could not save the name'; // they may have one already: never write over it
      this.name = data?.display_name ?? null;
      return this.name ? null : this.setName(name);
    }
    if (error) return error.code === '23505' ? 'That name is taken' : 'Could not save the name';
    this.name = name;
    return null;
  }

  /** On patch: whether the link now leads to another player. If so, this goes on as them. */
  private async moved(): Promise<boolean> {
    const id = PATCH ? await recheckPatch() : null;
    if (!id || id === this.userId) return false;
    this.userId = id;
    return true;
  }

  /** A guest with a session: signing in ties them (name, laps, rating) to the account instead of replacing them. */
  get canLink(): boolean { return this.anonymous && !!this.userId; }

  /** Google or Discord, via a redirect and back. `link` ties this guest to it; otherwise signs in to that player. */
  async oauth(provider: Provider, from: string, link = this.canLink): Promise<string | null> {
    startSignIn(from, link ? 'link' : 'sign_in', provider);
    const opts = { provider, options: { redirectTo: returnUrl() } };
    const { error } = link ? await this.db.auth.linkIdentity(opts) : await this.db.auth.signInWithOAuth(opts);
    if (error) console.warn('oauth sign-in failed', provider, error);
    if (error?.code === 'manual_linking_disabled') return 'Saving accounts is switched off on the server';
    return error ? `Could not reach ${PROVIDER_NAME[provider]}, try again` : null;
  }

  /** The account picked to save this guest already has a player: signs in to it with the same provider. */
  signInToExisting(from: string): Promise<string | null> {
    return this.oauth(lastProvider(), from, false);
  }

  /**
   * Emails a one-time code. A guest gets the email added (keeping their laps); an email that already has a player,
   * or no guest, signs in instead. Returns how to check the code, or an error message.
   */
  async emailCode(email: string, from: string, link = this.canLink): Promise<EmailCode | string> {
    startSignIn(from, link ? 'link' : 'sign_in', 'email');
    if (link) {
      const { error } = await this.db.auth.updateUser({ email });
      if (!error) return 'email_change';
      if (error.code !== 'email_exists') return emailError(error.code);
      startSignIn(from, 'sign_in', 'email'); // that email already has a player: this is a sign-in, not a link
    }
    const { error } = await this.db.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
    return error ? emailError(error.code) : 'email';
  }

  /** Checks the emailed code; null once signed in. */
  async verifyEmail(email: string, token: string, type: EmailCode): Promise<string | null> {
    const { error } = await this.db.auth.verifyOtp({ email, token, type });
    if (!error) return null;
    console.warn('verifyOtp failed', error);
    if (error.code === 'otp_expired') return 'That code is wrong or has expired';
    return error.code === 'over_request_rate_limit' ? 'Too many tries, wait a minute and try again' : 'Could not check the code, try again';
  }

  async signOut() { await this.db.auth.signOut(); }

  /** Signs in the player signed in to patch.gg; a message on failure. */
  syncPatch(): Promise<string | null> { return syncPatch(this.db); }

  /** Whether a patch.gg account is linked to this player. */
  async patchLinked(): Promise<boolean> {
    const { data, error } = await this.db.rpc('my_patch_link');
    if (error) throw error;
    return !!data;
  }

  /** Links the patch account behind `token` to this player; without `confirm`, only says what it would do. */
  async linkPatch(token: string, confirm = false, merge = false): Promise<LinkState> {
    const { data, error } = await this.db.functions.invoke<LinkState>('patch-session', { body: { action: 'link', token, confirm, merge, user: this.userId } });
    if (error || !data) throw error ?? new Error('no answer');
    return data;
  }

  async unlinkPatch(): Promise<void> {
    const { error } = await this.db.functions.invoke('patch-session', { body: { action: 'unlink', user: this.userId } });
    if (error) throw error;
  }

  /** This player's display name, or null when they have none. Throws when it could not be read. */
  async displayName(): Promise<string | null> {
    if (!this.userId) return null;
    const { data, error } = await this.db.from('profiles').select('display_name').eq('id', this.userId).maybeSingle();
    if (error) throw error;
    return (this.name = data?.display_name ?? null);
  }

  /** This player's driver rating this season, with their rank (null while placing, or not on the rankings). */
  async myRating(season = SEASONS[0].version): Promise<MyRating> {
    const { data, error } = await this.db.rpc('mp_my_rating', { p_season: season });
    if (error) throw error;
    return data as MyRating;
  }

  /** A page of the global driver rankings, best first. */
  async rankings(from: number, count: number, season = SEASONS[0].version): Promise<RankRow[]> {
    const { data, error } = await this.db.rpc('mp_rankings', { p_season: season, p_from: from, p_count: count });
    if (error) throw error;
    return (data ?? []) as RankRow[];
  }

  /**
   * Everything the board shows, in one request: the top rows, your rank with two places either side when outside
   * the top, total drivers and players online. announce also checks this player in as at the wheel.
   */
  async state(top: number, announce: boolean, input: string | null = null, version = SIM_VERSION): Promise<BoardState> {
    const { data, error } = this.daily ? await this.db.rpc('daily_state', { p_day: this.daily, p_top: top, p_announce: announce, p_track: this.track })
      : await this.db.rpc('board_state', {
      p_track: this.track, p_version: version, p_top: top, p_announce: announce, ...(input ? { p_input: input } : {}),
    });
    if (error) throw error;
    return data as BoardState;
  }

  /** Rows `from`..`from + count - 1` (0-based) of the board (or one input's board), fastest first: for scrolling past the top. */
  async page(from: number, count: number, input: string | null = null, version = SIM_VERSION): Promise<BoardRow[]> {
    if (this.daily) {
      const { data, error } = await this.db.from('daily_leaderboard').select('user_id, display_name, time_ms, device')
        .eq('day', this.daily).order('time_ms').order('created_at').range(from, from + count - 1);
      if (error) throw error;
      return (data ?? []) as BoardRow[];
    }
    const q = input ? this.db.from('leaderboard_by_input').select('user_id, display_name, time_ms, device').eq('input', input)
      : this.db.from('leaderboard').select('user_id, display_name, time_ms, device');
    const { data, error } = await q.eq('track', this.track).eq('sim_version', version).order('time_ms').order('created_at').range(from, from + count - 1);
    if (error) throw error;
    return (data ?? []) as BoardRow[];
  }

  /** A driver's daily challenge podiums. */
  async podiums(userId: string): Promise<Podiums> {
    const { data, error } = await this.db.rpc('daily_podiums', { p_user: userId });
    if (error) throw error;
    return data as Podiums;
  }

  /** A page of approved player-made tracks. */
  async communityList(sort: 'popular' | 'new', offset: number, search = ''): Promise<CommunityPage> {
    const { data, error } = await this.db.rpc('community_list', { p_sort: sort, p_offset: offset, p_search: search });
    if (error) throw error;
    return data as CommunityPage;
  }

  /** Admins: tracks waiting for a decision, or every published one. */
  async communityReview(waiting: boolean, offset: number, search = ''): Promise<CommunityPage> {
    const { data, error } = await this.db.rpc('community_review', { p_waiting: waiting, p_offset: offset, p_search: search });
    if (error) throw error;
    return data as CommunityPage;
  }

  /** Admins: decides on a track as shown; false when its maker changed it meanwhile. */
  async communityDecide(t: CommunityCard, action: CommunityAction): Promise<boolean> {
    const { data, error } = await this.db.rpc('community_decide', { p_id: t.id, p_action: action, p_version: t.version, p_name: t.name });
    if (error) throw error;
    return data as boolean;
  }

  /** Counts a play of a player-made track (the server keeps one per signed-in player and day). */
  async communityPlay(id: string): Promise<void> {
    const { error } = await this.db.rpc('community_play', { p_id: id });
    if (error) throw error;
  }

  /** Lets the creator kit showing this code publish as this player; returns an error message, or null on success. */
  async approveKit(code: string): Promise<string | null> {
    const { error } = await this.db.functions.invoke('creator', { body: { action: 'approve', code } });
    if (!error) return null;
    const res = (error as { context?: Response }).context;
    const said = await res?.json?.().catch(() => null) as { error?: string } | null;
    return said?.error ?? 'Could not connect, try again';
  }

  /** Sends player feedback; returns an error message, or null on success. */
  async sendFeedback(message: string, mood: Mood | null, context: Record<string, unknown>): Promise<string | null> {
    const { error } = await this.db.rpc('submit_feedback', { p_message: message, p_mood: mood, p_context: context });
    if (!error) return null;
    if (error.code === 'P0001') return 'Thanks, that is plenty for now. Try again in an hour.';
    return 'Could not send, try again';
  }

  /** Rank of a time among each player's best, overall or on one input (1 = fastest). */
  async rankOf(timeMs: number, input: BoardInput | null = null): Promise<number> {
    if (this.daily) {
      const { count } = await this.db.from('daily_best').select('user_id', { count: 'exact', head: true }).eq('day', this.daily).lt('time_ms', timeMs);
      return (count ?? 0) + 1;
    }
    const q = input ? this.db.from('best_laps_by_input').select('user_id', { count: 'exact', head: true }).eq('input', input)
      : this.db.from('leaderboard').select('user_id', { count: 'exact', head: true });
    const { count } = await q.eq('track', this.track).eq('sim_version', SIM_VERSION).lt('time_ms', timeMs);
    return (count ?? 0) + 1;
  }

  /** A lap worth posting: faster than this player's best overall or on this input (each input has its own board). */
  beats(timeMs: number, device: string): boolean {
    if (this.daily) return this.best === null || timeMs < this.best; // today's best (a faster time-trial best never hides a daily best)
    const i = inputOf(device), mine = i ? this.bestBy[i] : undefined;
    return this.best === null || timeMs < this.best || (!!i && (mine === undefined || timeMs < mine));
  }

  /** Records a best of this player's on one input (from the server or a posted lap). */
  seenBest(input: BoardInput, timeMs: number) {
    if (!BOARD_INPUTS.includes(input)) return;
    const was = this.bestBy[input];
    if (was === undefined || timeMs < was) this.bestBy[input] = timeMs;
  }

  /** This player's best accepted time on one input, ms, or null. */
  async serverBestOn(input: BoardInput): Promise<number | null> {
    const { data } = await this.db.from('best_laps_by_input').select('time_ms')
      .eq('track', this.track).eq('sim_version', SIM_VERSION).eq('input', input).eq('user_id', this.userId).maybeSingle();
    return data?.time_ms ?? null;
  }

  /** This player's best accepted time on the server, ms, or null. */
  async serverBest(): Promise<number | null> {
    if (this.daily) {
      const { data } = await this.db.from('daily_best').select('time_ms').eq('day', this.daily).eq('user_id', this.userId).maybeSingle();
      return data?.time_ms ?? null;
    }
    const { data } = await this.db.from('leaderboard').select('time_ms')
      .eq('track', this.track).eq('sim_version', SIM_VERSION).eq('user_id', this.userId).maybeSingle();
    return data?.time_ms ?? null;
  }

  /**
   * Posts a lap. A deliberate rejection from the server is returned as is. Any other failure (dropped connection,
   * timeout, function crash) may still have saved the lap, so the leaderboard is checked before each of up to
   * three retries, with growing waits between them (1.5 s, 3 s, 6 s).
   */
  async submit(timeMs: number, sectorsMs: number[], replay: string, device: string, onRetry?: (retry: number, of: number) => void, ghost?: { ghost: string; ghostInputs?: string }): Promise<SubmitResult> {
    let detail = '';
    const input = this.daily ? null : inputOf(device); // daily boards have no input split
    for (let attempt = 0; attempt <= SUBMIT_RETRIES; attempt++) {
      if (attempt > 0) onRetry?.(attempt, SUBMIT_RETRIES);
      const { data, error } = await this.db.functions.invoke('submit-lap', {
        body: { track: this.track, simVersion: SIM_VERSION, timeMs, sectorsMs, replay, device, ...ghost, ...(this.daily ? { challenge: this.daily } : {}) },
      });
      if (!error && typeof data?.rank === 'number') {
        if ((this.best === null || timeMs < this.best) && typeof data.dailyError !== 'string') this.best = timeMs;
        if (input) this.seenBest(input, timeMs);
        // A challenge lap the server kept off the day's board (guest, or the day ended) is still a time-trial lap.
        if (typeof data.dailyError === 'string') return { rank: data.rank, dailyError: data.dailyError };
        return { rank: data.rank, ...(BOARD_INPUTS.includes(data.input) ? { input: data.input as BoardInput } : {}) };
      }
      const res = (error as { context?: Response } | null)?.context;
      const body = await res?.clone?.().json?.().catch(() => null);
      if (body?.error === 'choose a name first' && await this.moved()) return this.submit(timeMs, sectorsMs, replay, device, onRetry, ghost);
      if (res && res.status < 500 && body?.error) return { error: body.error, detail: `${res.status}` };
      detail = `${error?.name ?? 'BadResponse'}${res ? ` ${res.status}` : ''}: ${error?.message ?? JSON.stringify(data).slice(0, 80)}`;
      // Saved after all? Any posted lap is a best on its input, so that board shows it; one with no input, overall.
      const [all, mine] = await Promise.all([this.serverBest(), input ? this.serverBestOn(input) : null]).catch(() => [null, null]);
      const saved = input ? mine : all;
      if (saved !== null && saved <= timeMs) {
        if (all !== null && (this.best === null || all < this.best)) this.best = all;
        if (input) this.seenBest(input, saved);
        // Ranked overall when it is (or ties) the overall best, otherwise on its input's board.
        const on = input && all !== null && all < saved ? input : null;
        return { rank: await this.rankOf(saved, on), ...(on ? { input: on } : {}), recovered: true, detail };
      }
      if (attempt < SUBMIT_RETRIES) await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
    }
    return { error: 'could not reach the server, try again', detail };
  }
}
