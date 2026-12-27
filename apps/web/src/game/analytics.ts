// Product analytics (PostHog). A no-op when VITE_POSTHOG_KEY is not set, e.g. in tests or forks.
import posthog from 'posthog-js';
import { PATCH } from './features';

const key = import.meta.env.VITE_POSTHOG_KEY as string | undefined;
let ready = false;

// Dev servers and local previews (localhost:51xx) were most of the project's events and skewed every funnel.
// Set VITE_POSTHOG_DEV=1 to send from a local build on purpose, e.g. to test a new event.
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$|\.local$/;
const local = () => import.meta.env.DEV || LOCAL_HOST.test(location.hostname);
const sendLocal = import.meta.env.VITE_POSTHOG_DEV === '1';

const TOKENS = /(access_token|refresh_token|provider_token)=/;
/** Drops sign-in tokens from a URL (its hash and any token query params), so they never reach analytics. */
export const stripTokens = (v: unknown): unknown => {
  if (typeof v !== 'string') return v;
  // An unpublished track (a draft link's hash) and a creator kit code stay private too.
  v = v.replace(/([?&]map=draft\b[^#\s]*)#\S*/g, '$1').replace(/([?&]map=draft\b[^#\s]*?)&t=[^&#\s]*/g, '$1').replace(/([?&]connect=)[^&#\s]+/g, '$1x');
  if (!TOKENS.test(v as string)) return v;
  const out = (v as string).replace(/#.*$/, '').replace(/\?([^#]*)/, (_, q: string) => {
    const kept = q.split('&').filter((p) => !TOKENS.test(p)).join('&');
    return kept ? `?${kept}` : '';
  });
  return TOKENS.test(out) ? '[redacted]' : out;
};
/** Strips tokens from every string in an event's properties, nested objects included. */
export const clean = (props?: Record<string, unknown>, depth = 0): void => {
  for (const k in props ?? {}) {
    const v = props![k];
    if (v && typeof v === 'object' && depth < 4) clean(v as Record<string, unknown>, depth + 1);
    else props![k] = stripTokens(v);
  }
};

export function initAnalytics() {
  if (PATCH || !key || ready || (local() && !sendLocal)) return; // patch.gg games may not send analytics elsewhere
  posthog.init(key, {
    // Through our own domain (rewrites in vercel.json): blockers such as Brave Shields drop posthog.com requests.
    api_host: '/fz',
    ui_host: 'https://us.posthog.com',
    defaults: '2025-05-24',
    person_profiles: 'identified_only',
    persistence: 'localStorage',
    disable_session_recording: true, // the game is one WebGL canvas; replays would be empty and costly
    autocapture: false, // keyboard-driven game: explicit events only
    before_send: (e) => { if (e) { clean(e.properties); clean(e.$set); clean(e.$set_once); } return e; },
  });
  ready = true;
}

/** Sent with every event from now on (e.g. the UI language). */
export function setSuper(props: Record<string, unknown>) {
  if (ready) posthog.register(props);
}

const devLog = (event: string, props?: Record<string, unknown>) => { if (import.meta.env.DEV && !ready) console.debug('[analytics]', event, props ?? {}); };

export function track(event: string, props?: Record<string, unknown>) {
  if (ready) posthog.capture(event, props);
  else devLog(event, props);
}

/** For the page closing: sent at once as a beacon, which survives the unload. */
export function trackExit(event: string, props?: Record<string, unknown>) {
  if (ready) posthog.capture(event, props, { send_instantly: true, transport: 'sendBeacon' });
  else devLog(event, props);
}

/** Links events to the leaderboard player (anonymous Supabase user id). */
export function identify(userId: string, name: string | null) {
  if (ready) posthog.identify(userId, name ? { name } : undefined);
}
