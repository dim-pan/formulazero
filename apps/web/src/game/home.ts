// Home screen, shown before anything heavy loads. Tabs: Home (pick a mode, then a track), Leaderboard and Settings; the player's name opens their Profile.
// Mouse, keyboard (arrows / Enter / Esc) and controller (D-pad or stick, A, B) all work.
import { ROOM_CODE_RE } from '@fz/net/messages';
import { ACTIVE_TRACKS, DEFAULT_TRACK, activeTrack, trackInfo, type TrackInfo } from '../track/registry';
import { HELP, HELP_TOUCH, rowKeys } from './controlsHelp';
import { binds } from './bindings';
import { KeybindsModal } from './keybinds';
import { track as trackEvent } from './analytics';
import { padWoken } from './controls';
import { DISCORD_INVITE, DISCORD_LOGO } from './discord';
import { GITHUB_LOGO, GITHUB_REPO } from './github';
import { MULTIPLAYER, PATCH, PATCH_LINK, PATCH_LINK_HINT, SITE_ORIGIN } from './features';
import { FLAGS } from './flags';
import { TIERS, fullScale, graphics, graphicsTier, presetFor, saveGraphics } from './graphics';
import { esc } from './html';
import { PLACEMENT, RATE_RULES, rateSteps } from './ratingCopy';
import { INPUT_ICONS, inputMark } from './leaderboard';
import { bindDropdowns, dropdown, dropdownOpen, setDropdown } from './dropdown';
import { BOARD_INPUTS, INPUT_LABEL, type BoardInput } from './inputs';
import { DAY_MS, SEASONS, dailyChallenge, dailyEndsAt, dailyFinal, utcDay, type DailyChallenge } from '@fz/sim/rules';
import { formatLap } from './laptimer';
import { newRoomCode, publicRooms, roomInfo } from './multiplayer/client';
import type { PublicRoom } from '@fz/net/messages';
import type { BoardRow, MyRating, Online, Podiums, RankRow } from './online';
import { playingOnPhone } from './phoneLanding';
import { ART, TILE_COLOR, TRACK_ART, WINTER_ART } from './homeArt';
import { startSnow } from './snow';
import { LAPTOP_NOTE, hideLaptopNote, noteAction, showLaptopNote } from './laptopNote';
import { isTouchDevice } from './touch';
import { STEER_SWITCH, TILT_FAIL_TEXT, bindSteerSwitch, touchSteer } from './touchSteer';
import { TIMES_OF_DAY, loadTimeOfDay, saveTimeOfDay } from './timeOfDay';
import { lang, setLang, tr, type Lang } from './i18n';
import { openSignIn } from './signin';
import { storedAccount } from './storedAccount';
import { COMMUNITY_VIEW, communityTab } from './homeCommunity';
import { PATCH_LOGO, linkText, patchLogin, patchLogout, patchToken } from './patchLink';
import { BOT_LAPS, loadBotRace, saveBotRace, type BotRaceConfig } from './bots/config';
import { LEVELS, RIVAL_COUNTS, type Level } from '@fz/sim/race/levels';

export type HomeChoice =
  | { mode: 'trial'; track: string }
  | { mode: 'daily'; track: string; day: string }
  | { mode: 'race'; track: string; race: BotRaceConfig }
  | { mode: 'multiplayer'; track: string; room: string; created: boolean; contact: boolean; lobby?: HomeRoom;
      /** A public room (listed, no host). `online`: picked by Play online or from the public list. */
      public?: boolean; online?: boolean };
/**
 * The race room inside the menu: drawn into `mount` while the game loads behind. `close` fades the menu out at the
 * start; `open` brings it back at the room after a race (the game stays loaded behind it).
 */
export interface HomeRoom { mount: HTMLElement; close: () => void; open: () => void }
/** How the player used the menu, for the session_started event (set when they leave it). */
export interface HomeVisit { home_ms: number; views: string[]; mode_clicks: number; track_clicks: number }
export let homeVisit: HomeVisit | null = null;

/** What a link must name, per mode, to go straight in without the home screen. */
const SKIP_NEEDS: Record<string, (q: URLSearchParams) => boolean> = {
  trial: (q) => activeTrack(q.get('map')) !== null,
  race: (q) => activeTrack(q.get('map')) !== null,
  daily: (q) => { const c = dailyChallenge(q.get('day') ?? ''); return !!c && c.day === today() && activeTrack(q.get('map'))?.id === c.track; },
};

/** Daily challenge: today's (UTC) day, and how long it has left. */
const today = () => utcDay(Date.now());
/** Time left in a day's challenge, as "5h 12m". */
export const endsIn = (day: string): string => {
  const ms = Math.max(0, dailyEndsAt(day) - Date.now()), h = Math.floor(ms / 3_600_000), m = Math.floor((ms % 3_600_000) / 60_000);
  return h ? `${h}h ${m}m` : `${m}m`;
};
const dayLabel = (day: string): string => day === today() ? 'Today' : day === utcDay(Date.now() - DAY_MS) ? 'Yesterday'
  : new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
/** A playable challenge: today's, on a track this build has. */
const playableDaily = (day: string): DailyChallenge | null => { const c = dailyChallenge(day); return c && activeTrack(c.track) ? c : null; };
const LANGS: [Lang, string][] = [['en', 'English'], ['zh', '中文']];
const DAILY_SEEN_KEY = 'fz.daily.seen';
/** The last week's challenge days, newest first (the board's day picker). */
const lastDays = (): string[] => Array.from({ length: 7 }, (_, i) => utcDay(Date.now() - i * DAY_MS)).filter((d) => dailyChallenge(d));
/** An invite (?room=CODE) opens the menu straight at that race's room when multiplayer is on. */
export const inviteRoom = (q: URLSearchParams): string | null => {
  const code = q.get('room')?.toUpperCase() ?? '';
  return MULTIPLAYER && ROOM_CODE_RE.test(code) ? code : null;
};
/** True when the link's ?mode= has everything that mode needs; otherwise the home screen shows. */
export const linkSkipsHome = (q: URLSearchParams): boolean => SKIP_NEEDS[q.get('mode') ?? '']?.(q) ?? false;

/** The winter holiday look is on (index.html decides by date). */
const WINTER = document.documentElement.classList.contains('winter');
const img = (name: string) => `<div class="home-img" style="background-image:url('${ART}${WINTER && WINTER_ART.has(name) ? 'winter-' : ''}${name}.webp')"></div>`;

const LIVE_MS = 30_000;
/** Public room list refresh while the Multiplayer page is open. */
const ROOMS_MS = 5_000;
/** Drivers waiting in open lobbies, for the Multiplayer tile (a lone driver gives up after about half a minute). */
const WAITING_MS = 15_000;
const DRIVERS_MS = 10_000;
const safe = <T>(f: () => T, fallback: T): T => { try { return f(); } catch { return fallback; } };
/** Runs `f` once the next frame has painted (or after 250 ms in a background tab, where frames stop). */
function afterPaint(f: () => void) {
  let ran = false;
  const run = () => { if (!ran) { ran = true; f(); } };
  requestAnimationFrame(() => setTimeout(run, 0));
  setTimeout(run, 250);
}

/** Menu sounds (scripts: fal SFX). Browsers only let them play once the player has clicked or pressed a key. */
function sfx(name: string, volume: number): () => void {
  const a = new Audio(`${import.meta.env.BASE_URL}audio/ui-${name}.mp3`);
  a.preload = 'auto';
  a.volume = volume;
  return () => { a.currentTime = 0; void a.play().catch(() => {}); };
}

interface Outline { length: number; viewBox: string; d: string; start: [number, number] }
const outline = (id: string): Promise<Outline | null> =>
  fetch(`${import.meta.env.BASE_URL}track/${id}/outline.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);

const SAVED_PLAYER = '<small>Played before on another device? <button type="button" class="board-link" data-act="signin-existing">Sign in to your saved player</button></small>';
type View = 'modes' | 'tracks' | 'race' | 'mp' | 'room' | 'daily' | 'board' | 'profile' | 'settings';
const TAB_OF: Record<View, string> = { modes: 'home', tracks: 'home', race: 'home', mp: 'home', room: 'home', daily: 'home', board: 'board', profile: 'profile', settings: 'settings' };
/** Rivals' difficulty, as the race page puts it. */
const LEVEL_SAYS: Record<Level, [name: string, about: string]> = {
  easy: ['Easy', 'Relaxed pace. They wait if you fall behind.'],
  medium: ['Medium', 'Right with you all race. If you crash, they ease off.'],
  hard: ['Hard', 'Fast and pushy. They defend hard and forgive little.'],
};
/** The leaderboard's driver-rating board (beside the tracks' lap boards). */
const RANKINGS = 'rankings';
/** Top three on the rankings: a gold crown, then silver and bronze medals (`big` for the driver card). */
const PODIUM = ['#f5c542', '#c9d1d9', '#cd7f32'];
const podium = (rank: number, big = false): string => {
  const c = PODIUM[rank - 1];
  if (!c) return '';
  const art = rank === 1
    ? '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5L3 8z" fill="currentColor"/>'
    : '<circle cx="12" cy="14" r="6.5" fill="currentColor"/><path d="M8 3l2.5 5M16 3l-2.5 5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>';
  return `<svg class="podium${big ? ' big' : ''}" viewBox="0 0 24 24" style="color:${c}" role="img" aria-label="${['1st', '2nd', '3rd'][rank - 1]}">${art}</svg>`;
};
const STOPWATCH = '<svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="13.5" r="7.5"/><path d="M12 13.5V9.5M10 2.5h4M12 2.5v3.5M18.5 6.5l1.5-1.5"/></svg>';
const TROPHY = '<svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4v1.5A3.5 3.5 0 0 0 7.5 11M17 6h3v1.5a3.5 3.5 0 0 1-3.5 3.5M12 14v4M8 21h8M9.5 18h5"/></svg>';
const GLOBE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/></svg>';
const PERSON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></svg>';
const TRIAL = 'trial'; // the Time trial toggle: the track picked in its dropdown
/** The leaderboard's daily challenge board. */
const DAILY = 'daily';

/** The rebinding screen, made on first use. */
let keybinds: KeybindsModal | null = null;

export function homeScreen(initialTrack: string, invited: string | null = null): Promise<HomeChoice> {
  return new Promise((resolve) => {
    const phone = safe(isTouchDevice, false);
    // Phones stay quiet: there is no hover, and game audio plays even through the silent switch.
    const mute = () => {};
    const sound = phone ? { move: mute, select: mute, go: mute } : { move: sfx('move', 0.3), select: sfx('select', 0.45), go: sfx('go', 0.5) };
    const el = document.createElement('div');
    el.className = phone ? 'home touch' : 'home';
    const daily = playableDaily(today()), dailyTrack = daily ? activeTrack(daily.track)! : null;
    const dailyName = dailyTrack ? `${FLAGS[dailyTrack.country]}${dailyTrack.name}` : '';
    el.innerHTML = `
      ${WINTER ? `<div class="home-lights" aria-hidden="true">${'<i></i>'.repeat(phone ? 14 : 36)}</div>` : ''}
      <div class="home-col">
        <div class="home-top">
          <h1 class="home-mark"><svg class="fz-logo" viewBox="0 0 1200 547" role="img" aria-label="FormulaZero"><use href="#fz-logo"/></svg></h1>
          <nav class="home-tabs" role="tablist" aria-label="Menu">
            <button class="home-tab" role="tab" data-tab="home">Home</button>
            <button class="home-tab" role="tab" data-tab="board">Leaderboard</button>
            <button class="home-tab" role="tab" data-tab="settings">Settings</button>
          </nav>
          <div class="home-stats"><div class="home-drivers"><b><i class="home-ph"></i></b> drivers</div><div class="home-live"><i></i><span><i class="home-ph"></i> online</span></div></div>
          <div class="home-acct"><button type="button" class="home-signin" data-act="rate-signin"${storedAccount() ? ' hidden' : ''}>Sign in</button>
            <button type="button" class="home-me" data-tab="profile" title="Profile"${storedAccount() ? '' : ' hidden'}>${PERSON}<bdi><i class="home-ph"></i></bdi></button>
            <a class="home-github" href="${GITHUB_REPO}" target="_blank" rel="noopener" aria-label="Source code on GitHub">${GITHUB_LOGO}<span>GitHub</span></a>
            <div class="home-langdd" data-no-i18n>${dropdown('lang', 'Language / 语言', [{ value: 'en', label: 'English', short: 'EN' }, { value: 'zh', label: '中文' }], lang, GLOBE)}</div></div>
        </div>
        <div class="home-views">
        <section class="home-view home-modes" data-view="modes">
          <button class="home-tile home-trial" data-act="trial" style="--tile:${TILE_COLOR.trial}">${img('time-trial')}
            <div class="home-tile-head"><b>Time trial</b><span>Set laps &middot; climb the global leaderboard</span></div>
            <span class="home-chip">Choose track</span>
          </button>
          <button class="home-tile home-race-tile" data-act="race" style="--tile:${TILE_COLOR.race}">${img('race')}
            <div class="home-tile-head"><b>Race<i class="home-new">New</i></b><span>2 or 4 computer rivals</span></div>
            <span class="home-chip">Set up race</span>
          </button>
          ${daily ? `<button class="home-tile home-daily" data-act="daily" style="--tile:${TILE_COLOR.daily}">${img('daily-challenge')}
            <div class="home-tile-head"><b>Daily challenge<i class="home-new">New</i></b><span>${dailyName} &middot; ${daily.time}</span></div>
            <span class="home-chip">Ends in <i class="home-daily-ends">${endsIn(daily.day)}</i></span>
          </button>` : soon('daily', 'daily-challenge', 'Daily challenge', 'A new target every day &middot; earn the trophy', '', true)}
          ${soon('career', 'career', 'Career', "Build a driver's career, race by race", '', true)}
          ${MULTIPLAYER ? `<button class="home-tile home-wide" data-act="mp" style="--tile:${TILE_COLOR.multiplayer}">${img('multiplayer')}
            <div class="home-tile-head"><b>Multiplayer<i class="home-new">New</i><i class="home-new home-ranked">Ranked</i></b><span>Quick play &middot; race your friends</span></div>
            <div class="home-mp-go"><span class="home-chip">Quick play</span><span class="home-waiting" hidden><i></i><b></b></span></div>
          </button>` : soon('multiplayer', 'multiplayer', 'Multiplayer', 'Race your friends &middot; live rooms', 'home-wide', true)}
        </section>
        <section class="home-view" data-view="tracks">
          <div class="home-bar"><button class="home-back" data-act="back">&larr; Back</button><span>Time trial &middot; choose a track</span>
            <div class="home-switch-row" role="tablist" aria-label="Tracks"><button type="button" class="home-pill on" data-tracks="ours">Circuits</button><button type="button" class="home-pill" data-tracks="community">Community<b class="home-count home-com-badge" hidden></b></button></div></div>
          <div class="home-tracks" role="list">
            <button type="button" class="home-tile home-track home-com-card" data-tracks="community" role="listitem">
              <div class="home-tile-head"><b>Community</b><span class="home-len">Tracks made by players</span><i class="home-new">New</i></div><span class="home-chip">Browse</span></button>
            ${ACTIVE_TRACKS.map(trackCard).join('')}</div>
          ${COMMUNITY_VIEW}
        </section>
        <section class="home-view home-mp" data-view="race">
          <div class="home-bar"><button class="home-back" data-act="back">&larr; Back</button><span>Race the computer</span></div>
          <div class="home-mp-cards">
            <div class="home-card">
              <h3>Track</h3>
              <div class="home-mp-tracks" role="radiogroup" aria-label="Track">${ACTIVE_TRACKS.map((t) =>
                `<button class="home-mp-track" role="radio" data-mp-track="${t.id}">${FLAGS[t.country]}${t.name}</button>`).join('')}</div>
              <h3>Laps</h3>
              <div class="home-race-opts" role="radiogroup" aria-label="Laps">${BOT_LAPS.map((n) => `<button type="button" class="home-pill" role="radio" data-race-laps="${n}">${n}</button>`).join('')}</div>
            </div>
            <div class="home-card">
              <h3>Rivals</h3>
              <div class="home-race-opts" role="radiogroup" aria-label="Rivals">${RIVAL_COUNTS.map((n) => `<button type="button" class="home-pill" role="radio" data-race-rivals="${n}">${n} rivals</button>`).join('')}</div>
              <h3>Difficulty</h3>
              <div class="home-race-opts" role="radiogroup" aria-label="Difficulty">${LEVELS.map((l) => `<button type="button" class="home-pill" role="radio" data-race-level="${l}">${LEVEL_SAYS[l][0]}</button>`).join('')}</div>
              <p class="home-race-says"></p>
              <button class="home-cta" data-act="race-start">Start race</button>
            </div>
          </div>
        </section>
        <section class="home-view home-mp" data-view="mp">
          <div class="home-bar"><button class="home-back" data-act="back">&larr; Back</button><span>Multiplayer</span></div>
          <div class="home-mp-cards home-mp-three">
            <div class="home-card home-online">
              <h3><span class="home-title-text">Quick play</span><b class="home-rated">Ranked</b></h3><p>Race anyone, on any track. Jumps into the busiest open race, or opens one others can join.</p>
              <ul class="home-public" aria-label="Open races"></ul>
              <button type="button" class="home-rate" hidden></button>
              <button class="home-cta" data-act="online">Quick play</button>
            </div>
            <div class="home-card home-mp-small">
              <h3>Create a race</h3>
              <div class="home-mp-tracks" role="radiogroup" aria-label="Track">${ACTIVE_TRACKS.map((t) =>
                `<button class="home-mp-track" role="radio" data-mp-track="${t.id}">${FLAGS[t.country]}${t.name}</button>`).join('')}</div>
              <label class="home-switch" tabindex="0"><input type="checkbox" name="contact" checked><span></span>Car contact</label>
              <label class="home-switch" tabindex="0"><input type="checkbox" name="public"><span></span>Public (anyone can join &middot; ranked)</label>
              <button class="home-cta" data-act="create">Create race</button>
            </div>
            <div class="home-card home-mp-small">
              <h3>Join a race</h3>
              <form class="home-join"><input name="code" maxlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false"
                placeholder="Race code" aria-label="Race code"><button class="home-cta" type="submit">Join</button></form>
              <div class="home-error" role="alert"></div>
            </div>
          </div>
        </section>
        <section class="home-view home-mp" data-view="room">
          <div class="home-room"></div>
        </section>
        <section class="home-view" data-view="board">
          <div class="home-bar"><span class="home-board-title">Fastest laps</span><em class="home-board-total"></em><div class="home-switch-row" role="tablist" aria-label="Board"><button class="home-pill home-pill-rank" data-board="${RANKINGS}">Multiplayer</button><button class="home-pill" data-board="${TRIAL}">Time trial</button><button class="home-pill" data-board="${DAILY}">Daily challenge</button></div></div>
          <div class="home-filter-row"><div class="home-season-row" role="tablist" aria-label="Season">${SEASONS.map((x, i) =>
            `<button type="button" class="home-input home-season${i ? '' : ' on'}" data-season="${x.version}">${x.name}</button>`).join('')}</div>
            <div class="home-drop-row">${dropdown('track', 'Track', ACTIVE_TRACKS.map((t) => ({ value: t.id, label: t.name, icon: FLAGS[t.country] })), initialTrack)}${
              dropdown('input', 'Input', [{ value: '', label: 'All inputs' }, ...BOARD_INPUTS.map((i) => ({ value: i, label: INPUT_LABEL[i], icon: INPUT_ICONS[i] }))], '')}</div></div>
          <div class="home-filter-row home-day-row" hidden><div class="home-drop-row">${dropdown('day', 'Day', lastDays().map((d) => {
            const c = dailyChallenge(d), t = c && activeTrack(c.track);
            return { value: d, label: `${dayLabel(d)}${t ? ` &middot; ${t.name}` : ''}`, ...(t ? { icon: FLAGS[t.country] } : {}) };
          }), today())}</div><span class="home-day-what"></span></div>
          <div class="home-board"><div class="home-board-scroll"><ol class="home-board-list"></ol><div class="home-board-status"></div></div>
            <div class="home-board-me" hidden></div></div>
          <div class="home-board-cta" hidden></div>
        </section>
        ${daily ? `<section class="home-view home-daily-view" data-view="daily">
          <div class="home-bar"><button class="home-back" data-act="back">&larr; Back</button><span>Daily challenge</span></div>
          <div class="home-daily-cards">
            <div class="home-card home-daily-card" style="--tile:${TILE_COLOR[daily.track] ?? TILE_COLOR.daily}">${TRACK_ART.has(daily.track) ? img(daily.track) : img('daily-challenge')}
              <span class="home-daily-day">${dayLabel(daily.day)} &middot; ${new Date(`${daily.day}T12:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', timeZone: 'UTC' })}</span>
              <h3>${dailyName}</h3>
              <dl class="home-daily-facts">
                <div><dt>Time of day</dt><dd>${daily.time}</dd></div>
                <div><dt>Ends in</dt><dd class="home-daily-ends">${endsIn(daily.day)}</dd></div>
                <div><dt>Your best</dt><dd class="home-daily-mine">-</dd></div>
              </dl>
              <p>Same track and time of day for everyone. Your fastest lap today counts, stock car. Finish top 3 for a podium on your profile.</p>
              <div class="home-daily-go"><button class="home-cta" disabled>Loading&hellip;</button></div>
            </div>
            <div class="home-board home-daily-board"><div class="home-daily-head"><span>Today's leaderboard</span><em class="home-board-total home-daily-total"></em></div><div class="home-board-scroll"><ol class="home-board-list home-daily-list"></ol><div class="home-board-status home-daily-status"></div></div>
              <div class="home-board-me home-daily-me" hidden></div></div>
          </div>
        </section>` : ''}
        <section class="home-view home-profile" data-view="profile"><div class="home-profile-body"></div></section>
        <section class="home-view home-settings" data-view="settings">
          <div class="home-card"><h3>Graphics</h3><p>Quality preset. Auto picks one for your device and adjusts it as you drive.</p>
            <button class="home-pick" data-pick="gfx"><b></b><span>Change</span></button>
            <div class="home-options" data-setting="gfx">${['Auto', ...[...TIERS].reverse()].map((t) => `<button class="home-option" data-value="${t}">${t}</button>`).join('')}</div></div>
          <div class="home-card"><h3>Time of day</h3><p>Where the sun sits in time trial. Multiplayer races are always in the afternoon.</p>
            <button class="home-pick" data-pick="time"><b></b><span>Change</span></button>
            <div class="home-options" data-setting="time">${Object.keys(TIMES_OF_DAY).map((t) => `<button class="home-option" data-value="${t}">${t}</button>`).join('')}</div></div>
          <div class="home-card home-controls"><h3>Controls</h3>${controlsCard()}</div>
          <div class="home-card home-lang-card"><h3>Language</h3><div class="home-lang" data-no-i18n>${LANGS.map(([l, name]) =>
            `<button type="button" class="home-pill${l === lang ? ' on' : ''}" data-lang="${l}">${name}</button>`).join('')}</div></div>
        </section>
        </div>
        <div class="home-foot">
          <div class="home-hint"><kbd>Enter</kbd> select <kbd>&larr; &rarr; &uarr; &darr;</kbd> move <kbd>Esc</kbd> back</div>
          <div class="home-links">${PATCH ? '' : `<a href="${lang === 'zh' ? '/zh' : ''}/how-to-play/">How to play</a><a href="${lang === 'zh' ? '/zh' : ''}/tracks/">Tracks</a>`}<a href="/privacy.html">Privacy</a><a class="home-foot-github" href="${GITHUB_REPO}" target="_blank" rel="noopener">GitHub</a><a href="#" data-lang="${lang === 'zh' ? 'en' : 'zh'}" data-no-i18n>${lang === 'zh' ? 'English' : '中文'}</a><a href="https://x.com/builtbydimi" target="_blank" rel="noopener">@builtbydimi</a></div>
        </div>
      </div>
      <div class="home-sheet" aria-hidden="true"><div class="home-sheet-panel" role="dialog" aria-modal="true"><i></i><h4></h4><div class="home-options"></div></div></div>
      ${LAPTOP_NOTE}`;
    document.body.appendChild(el);
    trackEvent('home_shown', { device: phone ? 'touch' : 'desktop', width: innerWidth, height: innerHeight, track: initialTrack });
    const visit = { shown: performance.now(), views: new Set<View>(), modeClicks: 0, trackClicks: 0 };
    const modeClicked = (mode: string, available: boolean) => { visit.modeClicks++; trackEvent('home_mode_clicked', { mode, available }); };
    document.getElementById('loader')?.classList.add('ld-behind');

    // Track outlines arrive after the menu is up; the cards work without them.
    for (const t of ACTIVE_TRACKS) {
      void outline(t.id).then((o) => {
        const c = el.querySelector<HTMLElement>(`.home-track[data-track="${t.id}"]`);
        if (!o || !c) return;
        c.querySelector('.home-map')!.innerHTML = `<svg viewBox="${o.viewBox}" aria-hidden="true"><path d="${o.d}"/><circle cx="${o.start[0]}" cy="${o.start[1]}" r="2.6"/></svg>`;
        c.querySelector('.home-len')!.textContent = `${(o.length / 1000).toFixed(3)} km`;
      });
    }

    // Views. Home is two steps: the mode, then (for Time trial) the track.
    let view: View = 'modes';
    let onModes = () => {}; // set below: refreshes the Multiplayer tile's waiting pill
    // Time trial's track choice: our circuits, or player-made tracks.
    const pickTracks = (from: 'ours' | 'community') => {
      const box = el.querySelector<HTMLElement>('[data-view=tracks]')!, theirs = from === 'community';
      for (const b of box.querySelectorAll<HTMLElement>('.home-pill[data-tracks]')) b.classList.toggle('on', b.dataset.tracks === from);
      box.querySelector<HTMLElement>('.home-tracks')!.hidden = theirs;
      box.querySelector<HTMLElement>('.home-com-root')!.hidden = !theirs;
      if (theirs) com.show();
    };
    const show = (v: View, focus = true) => {
      view = v;
      if (v === 'tracks') pickTracks('ours');
      if (v === 'modes') onModes();
      visit.views.add(v);
      for (const s of el.querySelectorAll<HTMLElement>('.home-view')) s.classList.toggle('on', s.dataset.view === v);
      for (const t of el.querySelectorAll<HTMLElement>('.home-tab')) {
        const on = t.dataset.tab === TAB_OF[v];
        t.classList.toggle('on', on);
        t.setAttribute('aria-selected', String(on));
      }
      el.querySelector('.home-me')!.classList.toggle('on', v === 'profile');
      if (v === 'mp' || v === 'profile' || v === 'board' || v === 'daily') void loadAccount();
      if (v === 'daily') { dly.viewed = false; void loadDaily(); }
      if (v === 'board' && (bd.shown !== boardTrack || Date.now() - bd.at > BOARD_STALE_MS)) void loadBoard(boardTrack);
      else if (v === 'board') fill();
      if (focus) {
        const first = v === 'tracks' ? el.querySelector<HTMLElement>(`.home-track[data-track="${initialTrack}"]`)
          : v === 'mp' || v === 'race' ? el.querySelector<HTMLElement>(`[data-view=${v}] .home-mp-track.on`) : null;
        (first ?? focusables()[0])?.focus();
      }
    };

    // Leaderboard: a page at a time as you scroll; a returning player's row is highlighted, pinned until loaded.
    const PAGE = 25;
    const BOARD_STALE_MS = 60_000;
    let boardTrack = RANKINGS, trialTrack = initialTrack; // the board opens on the multiplayer rankings
    let boardInput: BoardInput | null = null; // All inputs until picked
    let boardSeason = SEASONS[0].version; // Season 0 is browsable here only; the game shows the current season
    let boardDay = today(); // the daily board's day
    const bd = {
      req: 0, loaded: 0, total: 0, busy: false, me: null as string | null, rank: null as number | null, shown: '', at: 0, end: false,
      /** Our own row is filled in below the list (a score of ours to show). */
      pinned: false,
      /** Rankings rows shown, by user id, for the driver card. */
      ranked: new Map<string, RankRow>(),
      online: null as Online | null,
    };
    const list = el.querySelector<HTMLElement>('.home-board-list')!, status = el.querySelector<HTMLElement>('.home-board-status')!;
    const scroller = el.querySelector<HTMLElement>('.home-board-scroll')!, meRow = el.querySelector<HTMLElement>('.home-board-me')!;
    const totalEl = el.querySelector<HTMLElement>('.home-board-total')!;
    const showTotal = () => { totalEl.textContent = bd.total ? `${bd.total.toLocaleString()} time${bd.total === 1 ? '' : 's'}` : ''; };
    const row = (r: BoardRow, rank: number) =>
      `<li class="${r.user_id === bd.me ? 'me' : ''}"><span>${rank}</span><b><bdi>${esc(r.display_name || 'Driver')}</bdi>${inputMark(r.device)}</b><em>${formatLap(r.time_ms / 1000)}</em></li>`;
    const emptyBoard = (icon: string, title: string, line: string) => `<div class="home-board-empty">${icon}<b>${title}</b><span>${line}</span></div>`;
    const showMe = () => { meRow.hidden = !bd.pinned || !!list.querySelector('li.me'); };
    const rankRow = (r: RankRow) => {
      bd.ranked.set(r.user_id, r);
      return `<li class="rk${r.rank <= 3 ? ' top' : ''}${r.user_id === bd.me ? ' me' : ''}" data-driver="${esc(r.user_id)}" tabindex="0"><span>${r.rank}</span><b><bdi>${esc(r.display_name || 'Driver')}</bdi>${podium(r.rank)}</b>
        <small>${r.races} race${r.races === 1 ? '' : 's'}</small><em>${r.rating}</em></li>`;
    };
    /** A ranked driver's card: rating, rank and race record this season. */
    const showDriver = (id: string) => {
      const r = bd.ranked.get(id);
      if (!r) return;
      trackEvent('home_driver_opened', { rank: r.rank, me: id === bd.me });
      const winPct = r.races ? Math.round((100 * r.wins) / r.races) : 0;
      dialog(`<bdi>${esc(r.display_name || 'Driver')}</bdi>`, `
        <div class="driver-card">
          <div class="driver-card-head">${podium(r.rank, true)}<div><b>#${r.rank}</b><span>${bd.total ? `of ${bd.total.toLocaleString()} ranked drivers &middot; ` : ''}${SEASONS[0].name}</span></div></div>
          <div class="home-prof-stats">
            <div><span>Driver rating</span><b>${r.rating}</b><em>${id === bd.me ? 'you' : 'multiplayer'}</em></div>
            <div><span>Races</span><b>${r.races}</b><em>public</em></div>
            <div><span>Wins</span><b>${r.wins}</b><em>${winPct}% of races</em></div>
          </div>
          <div class="driver-daily"></div>
        </div>`);
      const slot = [...document.querySelectorAll<HTMLElement>('.rate-how-modal .driver-daily')].pop(); // this card's own slot
      void import('./online').then(({ Online }) => Online.resume(initialTrack)).then((o) => o?.podiums(id)).then((p) => {
        if (p && slot?.isConnected && p.days) slot.innerHTML = `<h4 class="daily-pods-title">Daily challenge podiums</h4>${podiumStats(p)}`;
      }).catch(() => {});
    };
    /** A daily board row: podium marks on the top three, and a click opens the driver's daily podiums. */
    const dailyRow = (r: BoardRow, rank: number, me = bd.me) =>
      `<li class="rk dl${rank <= 3 ? ' top' : ''}${r.user_id === me ? ' me' : ''}" data-podium="${esc(r.user_id)}" data-name="${esc(r.display_name || 'Driver')}" tabindex="0"><span>${rank}</span><b><bdi>${esc(r.display_name || 'Driver')}</bdi>${podium(rank)}${inputMark(r.device)}</b><em>${formatLap(r.time_ms / 1000)}</em></li>`;
    const podiumStats = (p: Podiums) => `
      <div class="home-prof-stats daily-pods">
        <div><span>${podium(1)} Wins</span><b>${p.gold}</b><em>1st place</em></div>
        <div><span>${podium(2)} 2nd</span><b>${p.silver}</b><em>podiums</em></div>
        <div><span>${podium(3)} 3rd</span><b>${p.bronze}</b><em>podiums</em></div>
        <div><span>Days raced</span><b>${p.days}</b><em>daily challenges</em></div>
      </div>`;
    const recentPods = (p: Podiums) => p.recent.length ? `<ul class="daily-recent">${p.recent.slice(0, 5).map((x) => {
      const t = activeTrack(x.track);
      return `<li>${podium(x.place)}<b>${dayLabel(x.day)}</b><span>${t ? `${FLAGS[t.country]}${t.name}` : esc(x.track)}</span><em>${formatLap(x.time_ms / 1000)}</em></li>`;
    }).join('')}</ul>` : '';
    /** A driver's daily challenge record, from the daily board. */
    let podsReq = 0;
    const showPodiums = async (id: string, name: string) => {
      trackEvent('daily_podiums_opened', { me: id === bd.me || id === acct.userId });
      const req = ++podsReq;
      try {
        const { Online } = await import('./online');
        const o = await Online.resume(initialTrack);
        const p = o && await o.podiums(id);
        // Too late: another card was asked for, a dialog is up, or the menu has gone.
        if (!p || done || req !== podsReq || document.querySelector('.rate-how-modal')) return;
        dialog(`<bdi>${esc(name)}</bdi>`, `<div class="driver-card"><h4 class="daily-pods-title">Daily challenge podiums</h4>${podiumStats(p)}${recentPods(p)}</div>`);
      } catch (e) { console.warn('podiums failed', e); }
    };
    const loadBoard = async (id: string) => {
      boardTrack = id;
      const ranks = id === RANKINGS, isDaily = id === DAILY;
      for (const p of el.querySelectorAll<HTMLElement>('.home-pill[data-board]')) p.classList.toggle('on', p.dataset.board === (ranks ? RANKINGS : isDaily ? DAILY : TRIAL));
      if (ranks) bd.ranked.clear();
      if (!ranks && !isDaily) { trialTrack = id; setDropdown(el, 'track', id); }
      el.querySelector<HTMLElement>('.home-filter-row')!.hidden = ranks || isDaily;
      el.querySelector<HTMLElement>('.home-day-row')!.hidden = !isDaily;
      el.querySelector('.home-board-title')!.textContent = ranks ? 'Driver rating' : isDaily ? 'Daily challenge' : 'Fastest laps';
      if (ranks) return loadRankings();
      const ch = isDaily ? dailyChallenge(boardDay) : null;
      if (ch) el.querySelector('.home-day-what')!.innerHTML = `${ch.time} &middot; ${boardDay === today() ? `ends in ${endsIn(boardDay)}` : dailyFinal(boardDay, Date.now()) ? 'final' : 'closing'}`;
      const req = ++bd.req;
      Object.assign(bd, { loaded: 0, total: 0, busy: true, me: null, rank: null, pinned: false, online: null, shown: '', end: false });
      list.innerHTML = '';
      meRow.hidden = true;
      totalEl.textContent = '';
      scroller.scrollTop = 0;
      status.textContent = 'Loading…';
      try {
        const { Online } = await import('./online');
        const o = await Online.resume(ch?.track ?? id);
        if (req !== bd.req) return;
        if (!o) { status.textContent = 'The leaderboard is offline right now.'; return; }
        if (ch) o.daily = ch.day;
        const s = await o.state(PAGE, false, boardInput, boardSeason);
        if (req !== bd.req) return;
        showLive(s.online);
        Object.assign(bd, { online: o, me: o.userId, rank: s.rank, total: s.total, loaded: s.top.length, shown: id, at: Date.now(), end: s.top.length < PAGE });
        list.innerHTML = s.top.map((r, i) => (ch ? dailyRow(r, i + 1) : row(r, i + 1))).join('');
        showTotal();
        if (s.total) status.textContent = bd.end ? '' : 'Scroll for more';
        else if (ch) status.innerHTML = emptyBoard(TROPHY, boardDay === today() ? 'No times yet today' : 'Nobody raced this day', boardDay === today() ? 'Sign in and set the first one.' : 'Pick another day.');
        else status.innerHTML = emptyBoard(STOPWATCH, boardInput ? 'No laps on this input yet' : 'No laps yet', boardInput ? 'Try All inputs, or set the first one.' : 'Set the first one.');
        if (s.rank !== null && s.best !== null) {
          const name = [...s.top, ...s.near].find((r) => r.user_id === bd.me)?.display_name ?? 'You';
          meRow.innerHTML = `<span>${s.rank}</span><b><bdi>${esc(name)}</bdi><i>You</i></b><em>${formatLap(s.best / 1000)}</em>`;
          bd.pinned = true;
        }
        showMe();
      } catch {
        if (req === bd.req) status.textContent = 'Could not load the leaderboard.';
      } finally {
        if (req === bd.req) { bd.busy = false; if (bd.shown === id) fill(); }
      }
    };
    // Tall screens never scroll a short list: load until it overflows, only while the board is on screen.
    const fill = () => {
      if (view === 'board' && !done && scroller.clientHeight > 0 && !bd.end && scroller.scrollHeight <= scroller.clientHeight + 160) void loadMore();
    };
    // Driver rating: signed-in drivers with a chosen name, best first; your own row pinned below (with how to get on it).
    const loadRankings = async () => {
      const req = ++bd.req;
      Object.assign(bd, { loaded: 0, total: 0, busy: true, me: null, rank: null, pinned: false, online: null, shown: '', end: false });
      list.innerHTML = '';
      meRow.hidden = true;
      totalEl.textContent = '';
      scroller.scrollTop = 0;
      status.textContent = 'Loading…';
      try {
        const { Online } = await import('./online');
        const o = await Online.resume(initialTrack);
        if (req !== bd.req) return;
        if (!o) { status.textContent = 'The rankings are offline right now.'; return; }
        // mp_my_rating also gives the ranked total to visitors with no session, so ask whenever the account has none.
        const [rows, mine] = await Promise.all([o.rankings(0, PAGE), acct.loaded && acct.rating ? acct.rating : o.myRating().catch(() => null)]);
        if (req !== bd.req) return;
        Object.assign(bd, { online: o, me: o.userId, rank: mine?.rank ?? null, total: mine?.total ?? (rows.length < PAGE ? rows.length : 0), loaded: rows.length, shown: RANKINGS, at: Date.now(), end: rows.length < PAGE });
        list.innerHTML = rows.map(rankRow).join('');
        totalEl.textContent = bd.total ? `${bd.total.toLocaleString()} driver${bd.total === 1 ? '' : 's'}` : '';
        if (rows.length) status.textContent = bd.end ? '' : 'Scroll for more';
        else status.innerHTML = emptyBoard(TROPHY, 'No ranked drivers yet', 'Sign in and finish a public race to be the first.');
        if (mine && mine.rating !== null) {
          const why = mine.rank != null ? ''
            : acct.signedIn ? '<small>Choose a driver name (Change name in a race room) to show your score in the global leaderboard.</small>'
            : '<small><button type="button" class="board-link" data-act="rate-signin">Sign in</button> to show your score in the global leaderboard.</small>';
          meRow.innerHTML = `<span>${mine.rank ?? '-'}</span><b><bdi>${esc(acct.name ?? 'You')}</bdi><i>You</i></b><em>${mine.rating}</em>${why}`;
          bd.pinned = true;
        }
        showMe();
      } catch {
        if (req === bd.req) status.textContent = 'Could not load the rankings.';
      } finally {
        if (req === bd.req) { bd.busy = false; if (bd.shown === RANKINGS) fill(); }
      }
    };
    const loadMore = async () => {
      if (bd.busy || !bd.online || bd.end) return;
      const req = bd.req;
      bd.busy = true;
      status.textContent = 'Loading…';
      let ok = false;
      try {
        if (boardTrack === RANKINGS) {
          const ranks = await bd.online.rankings(bd.loaded, PAGE);
          if (req !== bd.req) return;
          list.insertAdjacentHTML('beforeend', ranks.map(rankRow).join(''));
          bd.loaded += ranks.length;
          bd.end = ranks.length < PAGE;
          showMe();
          ok = true;
          return;
        }
        const rows = await bd.online.page(bd.loaded, PAGE, boardInput, boardSeason);
        if (req !== bd.req) return;
        list.insertAdjacentHTML('beforeend', rows.map((r, i) => (boardTrack === DAILY ? dailyRow : row)(r, bd.loaded + i + 1)).join(''));
        bd.loaded += rows.length;
        bd.end = rows.length < PAGE; // the last page (the view may hold fewer rows than the count)
        showMe();
        ok = true;
        trackEvent('home_board_more', { track: boardTrack, rows: bd.loaded });
      } catch (e) { console.warn('leaderboard page failed', e); } finally { // the next scroll tries again
        if (req === bd.req) {
          bd.busy = false;
          showTotal();
          if (boardTrack === RANKINGS) totalEl.textContent = bd.total ? `${bd.total.toLocaleString()} driver${bd.total === 1 ? '' : 's'}` : '';
          status.textContent = bd.end ? '' : 'Scroll for more';
          if (ok) fill();
        }
      }
    };
    const nearEnd = () => { if (scroller.scrollTop + scroller.clientHeight > scroller.scrollHeight - 160) void loadMore(); };
    scroller.addEventListener('scroll', nearEnd, { passive: true });

    // Account and driver rating: the Multiplayer banner, the Profile and the prompt under the leaderboard.
    const acct = { loaded: false, busy: false, signedIn: false, name: null as string | null, email: null as string | null, rating: null as MyRating | null,
      userId: null as string | null, podiums: null as Podiums | null, patch: null as boolean | null }; // patch: linked, or null when unknown
    const rateBox = el.querySelector<HTMLElement>('.home-rate')!, profile = el.querySelector<HTMLElement>('.home-profile-body')!;
    const boardCta = el.querySelector<HTMLElement>('.home-board-cta')!;
    const signInBtn = (label = 'Sign in', act = 'rate-signin') => `<button type="button" class="home-cta home-google" data-act="${act}">${label}</button>`;
    /** Rated public races this season (0 with no rating yet). */
    const ratedRaces = () => (acct.rating?.rating == null ? 0 : acct.rating.races);
    /** patch accounts get an address nobody can receive at: never shown. */
    const madeUp = (email: string) => email.endsWith('@players.invalid');
    /** Linking a patch.gg account to this player, on the Profile; on patch, where to do it. */
    let marketsOpen = false;
    const patchRow = () => {
      if (PATCH) return PATCH_LINK_HINT && acct.email && madeUp(acct.email) ? `<small>Played before? Link your account at <a class="board-link" href="${SITE_ORIGIN}"><span>playformula0.com</span></a></small>` : '';
      if (!PATCH_LINK || acct.patch === null) return '';
      return `<div class="home-markets"><button type="button" class="home-markets-btn" data-act="markets" aria-expanded="${marketsOpen}">Link to other marketplaces</button>
        <div class="home-prof-patch"${marketsOpen ? '' : ' hidden'}>${acct.patch
          ? `<span class="home-patch-on">${PATCH_LOGO}<b>Linked to patch</b></span><button type="button" class="board-link" data-act="patch-unlink">Unlink</button>`
          : `<button type="button" class="home-cta home-google" data-act="patch-link">${PATCH_LOGO}<span>Link to patch</span></button><small>Play on patch.gg as this driver.</small>`}</div></div>`;
    };
    // One state drives every place: races so far (0, placing, rated) and whether the player is signed in.
    const drawAccount = () => {
      const r = acct.rating, races = ratedRaces(), left = Math.max(0, PLACEMENT - races);
      const placing = races > 0 && left > 0, rated = left === 0, more = `${left} more public race${left === 1 ? '' : 's'}`;
      const [title, line] = acct.signedIn
        ? rated ? [`Driver rating <em>${r!.rating}</em>`, r!.rank ? `#${r!.rank} of ${r!.total.toLocaleString()} on the global rankings` : 'Choose a driver name to appear on the global rankings']
          : placing ? [`Placement &middot; ${races} of ${PLACEMENT} races`, `${more} to get your driver rating`]
          : ['Get your driver rating', 'Finish a public race to get ranked.']
        : rated ? [`You're rated <em>${r!.rating}</em> as a guest`, 'Sign in to keep it and appear on the global rankings.']
          : placing ? [`Placement &middot; ${races} of ${PLACEMENT} races`, `${more} to your rating. Sign in so it's saved and ranked.`]
          : ['Get a driver rating', 'Finish a public race to get ranked.'];
      rateBox.hidden = !acct.loaded;
      el.querySelector<HTMLElement>('.home-signin')!.hidden = !acct.loaded || acct.signedIn;
      // The way to the profile: the player's name, or "Profile" for guests (its icon on phones).
      const me = el.querySelector<HTMLElement>('.home-me')!;
      me.hidden = !acct.loaded && !acct.signedIn;
      me.classList.toggle('guest', !acct.signedIn);
      me.querySelector('bdi')!.textContent = (acct.signedIn && acct.name) || 'Profile';
      rateBox.classList.toggle('in', acct.signedIn);
      // One button: rated players go to their profile, everyone else gets how it works (with sign-in for guests).
      rateBox.innerHTML = `<span class="home-rate-text"><b>${title}</b><span>${line}</span></span><i class="home-rate-go" aria-hidden="true"></i>`;
      if (acct.signedIn && rated) { rateBox.dataset.tab = 'profile'; delete rateBox.dataset.act; }
      else { rateBox.dataset.act = 'rate-how'; delete rateBox.dataset.tab; }
      // Under the leaderboard: guests are asked to sign in; signed-in players not rated yet are sent to a race.
      boardCta.hidden = !acct.loaded || (acct.signedIn && rated);
      boardCta.innerHTML = acct.signedIn
        ? `<span><b>Not ranked yet.</b> Finish a public race to get your driver rating.</span><button type="button" class="home-cta" data-act="online">Quick play</button>`
        : `<span><b>Not on the board yet?</b> Sign in to keep your lap times and get on the driver rankings.</span>${signInBtn()}`;
      const stats = races ? `
          <div class="home-prof-stats">
            <div><span>Driver rating</span><b>${rated ? r!.rating : `${races}/${PLACEMENT}`}</b><em>${rated ? (acct.signedIn ? SEASONS[0].name : 'guest, not on the rankings') : 'placement races'}</em></div>
            ${acct.signedIn ? `<div><span>Global rank</span><b>${r?.rank ? `#${r.rank}` : '-'}</b><em>${r?.rank ? `of ${r.total.toLocaleString()}` : rated ? 'choose a name' : 'after your first race'}</em></div>` : ''}
            <div><span>Races</span><b>${races}</b><em>public</em></div>
            <div><span>Wins</span><b>${r?.wins ?? 0}</b><em>${races ? `${Math.round((100 * (r?.wins ?? 0)) / races)}%` : ''}</em></div>
          </div>` : '';
      const how = '<button type="button" class="home-prof-how-btn" data-act="rate-how">How ratings work</button>';
      profile.innerHTML = acct.signedIn ? `
        <div class="home-card home-prof-card"><div class="home-prof-main">
          <div class="home-prof-head"><div><h3 data-no-i18n>${esc(acct.name ?? 'Driver')}</h3><p>${acct.email && !madeUp(acct.email) ? `Signed in as <bdi>${esc(acct.email)}</bdi>` : 'Signed in'}</p></div>${how}</div>${stats}
          ${acct.podiums ? `<h4 class="daily-pods-title">Daily challenge podiums</h4>${podiumStats(acct.podiums)}${recentPods(acct.podiums)}` : ''}
          ${rated ? '' : rateSteps({ signedIn: true, races })}
          <div class="home-prof-actions"><button type="button" class="home-cta" data-act="online">Quick play</button>${PATCH ? '' : '<button type="button" class="home-cta ghost" data-act="signout">Sign out</button>'}</div>
          ${patchRow()}
        </div></div>` : `
        <div class="home-card home-prof-card home-prof-guest"><div class="home-prof-main">
          <div class="home-prof-head"><div><h3>Get ranked</h3><p>Race other drivers in public races to earn a driver rating, and climb the global rankings.</p></div>${how}</div>${stats}
          ${rateSteps({ signedIn: false, races })}
          <div class="home-prof-actions">${signInBtn()}</div>
          ${PATCH ? '' : SAVED_PLAYER}
        </div></div>`;
    };
    // A dialog over the menu, closed by the X, a click outside, Escape or "Not now"; its sign-in button signs in.
    let dialogs = 0;
    const dialog = (title: string, body: string, onYes?: () => void, onClose?: () => void) => {
      const box = document.createElement('div');
      box.className = 'modal-backdrop rate-how-modal';
      const id = `dlg-${++dialogs}`; // labelled by its title, so a name title is never an attribute the translator sees
      box.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="${id}">
        <div class="modal-head"><span id="${id}">${title}</span><button class="modal-close" type="button" aria-label="Close">✕</button></div>
        <div class="rate-how-body">${body}</div></div>`;
      const close = () => { box.remove(); removeEventListener('keydown', onEsc, true); onClose?.(); };
      const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape' && box === [...document.querySelectorAll('.modal-backdrop:not(.hidden)')].pop()) { e.stopPropagation(); close(); } };
      box.addEventListener('click', (e) => {
        const t = e.target as HTMLElement;
        if (t === box || t.closest('.modal-close, [data-act=dialog-close]')) { sound.select(); close(); }
        else if (t.closest('[data-act=dialog-yes]')) { sound.select(); onYes?.(); close(); }
        else if (t.closest('[data-act=daily-open]')) { close(); sound.select(); show('daily'); }
        else if (t.closest('[data-act=rate-signin]')) { sound.select(); signIn(false, view); } // stacks over this dialog
        else if (t.closest('[data-act=signin-existing]')) { sound.select(); signIn(true, view); }
      });
      addEventListener('keydown', onEsc, true);
      document.body.appendChild(box);
      box.querySelector<HTMLElement>('.modal-close')!.focus();
    };
    const SWITCHED = 'You switched accounts in another tab, try again';
    const why = (e: unknown, msg: string) => (e instanceof Error && e.message === SWITCHED ? SWITCHED : msg);
    let linkTry = 0; // a newer click replaces one whose pop-up was closed
    const online = async () => {
      const o = await import('./online').then(({ Online }) => Online.resume(initialTrack));
      if (o?.userId !== acct.userId) { void loadAccount(true); throw new Error(SWITCHED); } // in another tab
      if (!o?.userId || o.anonymous) throw new Error('not signed in');
      return o;
    };
    const yesNo = (yes: string) => `<div class="rate-how-acts"><button type="button" class="home-cta ghost" data-act="dialog-close">Cancel</button><button type="button" class="home-cta" data-act="dialog-yes">${yes}</button></div>`;
    const paras = (lines: string[]) => lines.map((l) => `<p>${l}</p>`).join('');
    /** patch's sign-in, what linking would do, then their OK. */
    const linkPatch = async (btn: HTMLButtonElement) => {
      const mine = ++linkTry;
      btn.disabled = true;
      trackEvent('patch_link_click');
      try {
        const patchName = await patchLogin(() => { btn.disabled = false; });
        if (!patchName || mine !== linkTry) return;
        btn.disabled = true;
        const o = await online(), s = await o.linkPatch(await patchToken());
        if (mine !== linkTry) return;
        if (done) return patchLogout();
        if (s.state === 'linked') { patchLogout(); acct.patch = true; return drawAccount(); }
        const { ok, lines } = linkText(s, esc(acct.name ?? 'Driver'), esc(patchName));
        let going = false;
        dialog('Link patch account', `${paras(lines)}${ok ? yesNo('Link') : ''}`, () => {
          going = true;
          void (async () => {
            try {
              await online(); // still the driver named above
              const r = await o.linkPatch(await patchToken(), true, s.state === 'merge');
              if (!r.done && r.state !== 'linked') throw new Error(`not linked: ${r.state}`);
              trackEvent('patch_linked', { merged: s.state === 'merge', laps: s.laps ?? 0 });
              acct.patch = true;
              if (s.state === 'merge') await loadAccount(true); else drawAccount(); // their laps and podiums may have changed
            } catch (e) { console.warn('patch link failed', e); flash(why(e, 'Could not link your patch account, try again')); } finally { patchLogout(); }
          })();
        }, () => { if (!going) patchLogout(); });
      } catch (e) {
        console.warn('patch link failed', e);
        if (mine === linkTry) { patchLogout(); flash(why(e, 'Could not link your patch account, try again')); }
      } finally { btn.disabled = false; }
    };
    const unlinkPatch = () => dialog('Unlink patch account', `${paras(['Playing on patch will start a new driver.', 'This driver keeps its name, laps and rating here.', 'Your other devices will be signed out.'])}${yesNo('Unlink')}`, () => {
      void online().then((o) => o.unlinkPatch()).then(() => { trackEvent('patch_unlinked'); acct.patch = false; drawAccount(); })
        .catch((e) => { console.warn('patch unlink failed', e); flash(why(e, 'Could not unlink, try again')); });
    });
    const showRateHow = () => {
      const races = ratedRaces();
      dialog('How driver ratings work', `${rateSteps({ signedIn: acct.signedIn, races })}${RATE_RULES}
        ${acct.signedIn ? '' : `<div class="rate-how-acts">${signInBtn()}</div>${PATCH ? '' : SAVED_PLAYER}`}`);
    };
    const loadAccount = async (force = false) => {
      if (acct.busy || (acct.loaded && !force)) return;
      acct.busy = true;
      try {
        const { Online } = await import('./online');
        const o = await Online.resume(initialTrack);
        if (!o || done) return;
        const signedIn = !!o.userId && !o.anonymous;
        const [rating, name, podiums, patch] = await Promise.all([o.userId ? o.myRating().catch(() => null) : null, o.userId ? o.displayName().catch(() => null) : null,
          signedIn ? o.podiums(o.userId!).catch(() => null) : null, signedIn && PATCH_LINK ? o.patchLinked().catch(() => null) : null]);
        Object.assign(acct, { loaded: true, signedIn, name, email: o.email, rating, userId: o.userId, podiums, patch });
        drawAccount();
        drawDaily();
        dailyResult();
      } catch (e) { console.warn('account failed', e); } finally { acct.busy = false; }
    };
    // Daily challenge lobby: the challenge, today's board and the way in (signed-in drivers only).
    const dly = { req: 0, loaded: false, best: null as number | null, rank: null as number | null, total: 0, gate: false, viewed: false };
    const dailyList = el.querySelector<HTMLElement>('.home-daily-list'), dailyStatus = el.querySelector<HTMLElement>('.home-daily-status');
    const dailyMe = el.querySelector<HTMLElement>('.home-daily-me');
    const loadDaily = async () => {
      if (!daily || !dailyList || !dailyStatus || !dailyMe) return;
      const req = ++dly.req;
      if (!dly.loaded) dailyStatus.textContent = 'Loading…';
      try {
        const { Online } = await import('./online');
        const o = await Online.resume(daily.track);
        if (req !== dly.req || done) return;
        if (!o) { dailyStatus.textContent = 'The leaderboard is offline right now.'; return; }
        o.daily = daily.day;
        const s = await o.state(10, false);
        if (req !== dly.req || done) return;
        Object.assign(dly, { loaded: true, best: s.best, rank: s.rank, total: s.total });
        dailyList.innerHTML = [...s.top.map((r, i) => dailyRow(r, i + 1, o.userId)), ...s.near.map((r, k) => dailyRow(r, s.near_from + k, o.userId))].join('');
        dailyStatus.innerHTML = s.total ? '' : emptyBoard(TROPHY, 'No times yet today', 'Set the first one and lead the day.');
        el.querySelector('.home-daily-total')!.textContent = s.total ? `${s.total.toLocaleString()} driver${s.total === 1 ? '' : 's'}` : '';
        const mine = s.best !== null ? `${formatLap(s.best / 1000)} &middot; P${s.rank}` : '-';
        el.querySelector('.home-daily-mine')!.innerHTML = mine;
        dailyMe.hidden = true;
        if (!dly.viewed) dly.viewed = true; else { drawDaily(); return; } // once per visit to the lobby
        trackEvent('daily_lobby_view', { day: daily.day, track: daily.track, time_of_day: daily.time, signed_in: acct.loaded ? acct.signedIn : null, my_rank: s.rank, total: s.total });
        drawDaily();
      } catch (e) {
        console.warn('daily board failed', e);
        if (req === dly.req) dailyStatus.textContent = "Could not load today's board.";
      }
    };
    /** The lobby's main button: Start for signed-in drivers, sign-in for everyone else. */
    const drawDaily = () => {
      const go = el.querySelector<HTMLElement>('.home-daily-go');
      if (!go || !daily || !acct.loaded) return;
      if (acct.signedIn) {
        go.innerHTML = `<button type="button" class="home-cta" data-act="daily-start">${dly.best !== null ? 'Improve your time' : 'Start challenge'}</button>`;
        return;
      }
      go.innerHTML = `${signInBtn('Sign in to enter', 'daily-signin')}<small>The daily challenge is for signed-in drivers. Your name and laps carry over.</small>`;
      if (!dly.gate && view === 'daily') { dly.gate = true; trackEvent('daily_signin_gate', { day: daily.day }); }
    };
    /** A new UTC day while the menu is up: reload it at the same view, with the new challenge. */
    const newDay = () => {
      trackEvent('daily_rollover', { from: daily?.day, view });
      const u = new URL(location.href);
      if (view === 'daily') u.searchParams.set('home', 'daily');
      location.replace(u.toString());
    };
    /** Once, on the first visit after a podium day: how yesterday went. */
    const dailyResult = () => {
      const last = acct.podiums?.recent[0];
      if (!last || last.day !== utcDay(Date.now() - DAY_MS) || view !== 'modes' || invited || done) return;
      try { if (localStorage.getItem(DAILY_SEEN_KEY) === last.day) return; localStorage.setItem(DAILY_SEEN_KEY, last.day); } catch { return; }
      trackEvent('daily_win_seen', { day: last.day, place: last.place });
      const t = activeTrack(last.track);
      dialog(last.place === 1 ? "You won yesterday's daily challenge" : `P${last.place} in yesterday's daily challenge`, `
        <div class="daily-win">${podium(last.place, true)}<b>${formatLap(last.time_ms / 1000)}</b><span>${t ? `${FLAGS[t.country]}${t.name}` : ''}</span>
          <p>Saved to your profile.${daily ? " Today's challenge is up." : ''}</p>
          ${daily ? `<div class="rate-how-acts"><button type="button" class="home-cta" data-act="daily-open">Today's challenge</button></div>` : ''}</div>`);
    };
    // A short message at the bottom of the menu (a sign-in that could not start), gone after a few seconds.
    let flashTimer = 0;
    const flash = (msg: string) => {
      let n = el.querySelector<HTMLElement>('.home-flash');
      if (!n) { n = document.createElement('div'); n.className = 'home-flash'; n.setAttribute('role', 'status'); el.appendChild(n); }
      n.textContent = msg;
      n.hidden = false;
      clearTimeout(flashTimer);
      flashTimer = window.setTimeout(() => { n!.hidden = true; }, 5000);
    };
    void loadAccount();
    // The sign-in dialog: a guest is linked (rating and laps carry over); "existing" signs in to a saved player instead.
    const session = () => import('./online').then(({ Online }) => Online.session(initialTrack));
    const signIn = (existing: boolean, from: string) => {
      trackEvent('rating_signin_clicked', { from, existing });
      openSignIn({ online: session, from, link: existing ? false : undefined,
        lead: existing ? 'Sign in to the player you saved on another device.' : undefined });
    };
    // The account picked to save this guest is already a saved player: sign in to it instead (cleared so it can't loop).
    void import('./online').then(({ takeAuthError }) => {
      if (takeAuthError('identity_already_exists')) void session().then((o) => o?.signInToExisting('identity_exists')).then((err) => { if (err) flash(err); });
    });

    // Settings: saved before the game starts, so it loads with them.
    const full = fullScale();
    const gfxNow = () => (graphics.auto ? 'Auto' : TIERS[graphicsTier(graphics, graphics.scale ?? full, full)]);
    const markOptions = () => {
      const now = { gfx: gfxNow(), time: loadTimeOfDay() } as Record<string, string>;
      for (const g of el.querySelectorAll<HTMLElement>('.home-options')) {
        for (const o of g.querySelectorAll<HTMLElement>('.home-option')) {
          const on = o.dataset.value === now[g.dataset.setting!];
          o.classList.toggle('on', on);
          o.setAttribute('aria-pressed', String(on));
        }
      }
      for (const p of el.querySelectorAll<HTMLElement>('.home-pick')) p.querySelector('b')!.textContent = now[p.dataset.pick!];
    };
    // Phones: a setting opens a bottom sheet with its choices instead of listing them all.
    const sheet = el.querySelector<HTMLElement>('.home-sheet')!;
    const sheetOpen = () => sheet.classList.contains('on');
    const openSheet = (setting: string) => {
      const card = el.querySelector<HTMLElement>(`.home-pick[data-pick="${setting}"]`)!.closest<HTMLElement>('.home-card')!;
      sheet.querySelector('h4')!.textContent = card.querySelector('h3')!.textContent;
      const opts = sheet.querySelector<HTMLElement>('.home-options')!;
      opts.dataset.setting = setting;
      opts.innerHTML = card.querySelector('.home-options')!.innerHTML;
      sheet.classList.add('on');
      sheet.setAttribute('aria-hidden', 'false');
      opts.querySelector<HTMLElement>('.on, .home-option')?.focus();
    };
    const closeSheet = () => {
      sheet.classList.remove('on');
      sheet.setAttribute('aria-hidden', 'true');
    };
    const setOption = (setting: string, value: string) => {
      trackEvent('home_setting_changed', { setting: setting === 'gfx' ? 'graphics' : 'time_of_day', value });
      if (setting === 'time') saveTimeOfDay(value);
      else if (value === 'Auto') { graphics.auto = true; saveGraphics(); }
      else {
        Object.assign(graphics, presetFor(TIERS.indexOf(value as (typeof TIERS)[number]), full));
        graphics.auto = false;
        saveGraphics();
      }
      markOptions();
    };
    markOptions();

    let done = false;
    let stopSnow = () => {};
    let inRoom = false; // a race room is open: the menu's home view is the room from now on
    const homeView = (): View => (inRoom ? 'room' : 'modes');
    const finish = (c: HomeChoice) => {
      if (done) return;
      done = true;
      stopSnow();
      homeVisit = { home_ms: Math.round(performance.now() - visit.shown), views: [...visit.views], mode_clicks: visit.modeClicks, track_clicks: visit.trackClicks };
      if (c.mode === 'multiplayer') {
        // The menu stays up as the race room while the game loads behind it; it fades out when the race starts.
        inRoom = true;
        show('room');
        const lobby = { mount: el.querySelector<HTMLElement>('.home-room')!, close, open };
        return afterPaint(() => resolve({ ...c, lobby }));
      }
      close();
      afterPaint(() => resolve(c)); // the game's load runs after the menu's fade starts, not inside the click
    };
    const close = () => {
      cancelAnimationFrame(raf);
      clearInterval(liveTimer);
      clearInterval(waitingTimer);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(driversTimer);
      clearInterval(roomsTimer);
      clearInterval(endsTimer);
      cancelAnimationFrame(tween);
      window.removeEventListener('keydown', onKey, true);
      unbindDrops();
      topFit.disconnect();
      el.classList.add('fade');
      document.getElementById('loader')?.classList.remove('ld-behind');
      document.documentElement.classList.remove('home-first'); // the game's own loading screen from here
      const at = ++menuTurn;
      setTimeout(() => { if (at !== menuTurn) return; if (inRoom) el.hidden = true; else el.remove(); }, 400); // a room comes back after each race
    };
    let menuTurn = 0; // bumped on each close and open, so a late hide never hides a reopened menu
    const open = () => {
      menuTurn++;
      el.hidden = false;
      void el.offsetWidth; // let the fade run from hidden
      el.classList.remove('fade');
      window.addEventListener('keydown', onKey, true);
      raf = requestAnimationFrame(poll);
      show('room', false);
    };

    // How many are racing right now (all tracks), refreshed while the menu is open; hidden when nobody is.
    const live = el.querySelector<HTMLElement>('.home-live')!;
    const showLive = (n: number) => {
      live.hidden = n < 1;
      live.querySelector('span')!.textContent = `${n.toLocaleString()} online`;
    };
    let reader: Promise<Online | null> | null = null;
    const db = () => (reader ??= import('./online').then(({ Online }) => Online.resume(initialTrack)));
    const readLive = async () => {
      if (done || document.hidden) return;
      try {
        const o = await db();
        if (o && !done) showLive((await o.state(1, false)).online);
      } catch { reader = null; if (live.querySelector('.home-ph')) live.hidden = true; } // keeps the last count; tries again next time
    };
    void readLive();
    const liveTimer = window.setInterval(readLive, LIVE_MS);
    // Total drivers (everyone who has started the game), next to the count: counts up on load, rolls on as drivers join.
    const drivers = el.querySelector<HTMLElement>('.home-drivers')!, driversNum = drivers.querySelector('b')!;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (WINTER) stopSnow = startSnow(el);
    let shown = 0, tween = 0;
    const showDrivers = (n: number) => {
      if (n === shown) return;
      const from = shown, start = performance.now(), ms = calm ? 0 : from ? 900 : 1400;
      shown = n;
      drivers.hidden = false;
      driversNum.style.minWidth = `${n.toLocaleString().length}ch`; // no jitter while it counts
      if (from) { drivers.classList.remove('bump'); void drivers.offsetWidth; drivers.classList.add('bump'); }
      cancelAnimationFrame(tween);
      const step = (now: number) => {
        const k = ms ? Math.min(1, (now - start) / ms) : 1;
        driversNum.textContent = Math.round(from + (n - from) * (1 - (1 - k) ** 3)).toLocaleString();
        if (k < 1) tween = requestAnimationFrame(step);
      };
      step(start);
    };
    const readDrivers = async () => {
      if (done || document.hidden) return;
      try {
        const o = await db();
        const n = o && await o.driverCount();
        if (n && !done) showDrivers(n);
        else if (!shown) drivers.hidden = true; // no count to show: drop the placeholder
      } catch { if (!shown) drivers.hidden = true; } // keeps the last number
    };
    void readDrivers();
    const driversTimer = window.setInterval(readDrivers, DRIVERS_MS);

    // Player-made tracks load from their link, so picking one opens it as a page.
    const com = communityTab(el.querySelector<HTMLElement>('.home-com-root')!, el.querySelector<HTMLElement>('.home-com-badge')!, {
      db, flash, click: () => sound.select(),
      open: (map) => { sound.go(); location.href = `/?map=${map}&mode=trial`; },
      confirm: (title, body, yes, run) => dialog(title, `${body}${yesNo(yes)}`, run),
    });
    com.check();

    // Phones: going into a race or trial first says it plays best on a laptop, with the phone landing's choices (once per tab).
    const note = el.querySelector<HTMLElement>('.home-note')!;
    let pending: HomeChoice | null = null;
    const noteOpen = () => pending !== null;
    const openNote = (c: HomeChoice) => {
      pending = c;
      showLaptopNote(note, c.track, 'home', { mode: c.mode });
      if (el.classList.contains('kbd')) note.querySelector<HTMLElement>('.home-cta')?.focus();
    };
    const closeNote = () => {
      pending = null;
      hideLaptopNote(note);
    };
    const go = (c: HomeChoice) => {
      if (phone && !playingOnPhone()) { sound.select(); return openNote(c); }
      sound.go();
      finish(c);
    };

    // Play online: open public races (refreshed while the page is up), and the quick match.
    let openRooms: PublicRoom[] = [];
    const playable = (r: PublicRoom) => ACTIVE_TRACKS.some((t) => t.id === r.track);
    const trackName = (id: string) => { const t = ACTIVE_TRACKS.find((x) => x.id === id); return t ? `${FLAGS[t.country]}${t.name}` : id; };
    const publicList = el.querySelector<HTMLElement>('.home-public')!;
    const drawRooms = () => {
      publicList.innerHTML = openRooms.length ? openRooms.slice(0, 4).map((r) => `<li><span>${trackName(r.track)}</span>
        <em${r.players === 1 && r.phase === 'lobby' ? ' class="waiting"' : ''}>${r.players}/${r.maxCars} &middot; ${!r.players ? 'open, be the first' : r.players === 1 && r.phase === 'lobby' ? 'waiting for you' : r.phase === 'lobby' ? 'starting soon' : r.phase === 'results' ? 'next race soon' : 'racing'}</em><button data-join="${r.code}">Join</button></li>`).join('')
        : '<li class="empty">No open races right now. Start one and others join you.</li>';
    };
    const readRooms = async () => {
      if (done || document.hidden || view !== 'mp') return;
      openRooms = (await publicRooms()).filter(playable);
      if (!done) drawRooms();
    };
    const roomsTimer = window.setInterval(readRooms, ROOMS_MS);
    // The Multiplayer tile: drivers waiting in open lobbies get a live pill (the tile still opens the Multiplayer page).
    const mpTile = el.querySelector<HTMLElement>('.home-tile[data-act=mp]');
    let waitingShown = false;
    const readWaiting = async () => {
      if (!mpTile || done || document.hidden || view !== 'modes') return;
      const rooms = (await publicRooms()).filter(playable);
      if (done) return;
      const n = rooms.filter((r) => r.phase === 'lobby' && r.players < r.maxCars).reduce((s, r) => s + r.players, 0);
      const pill = mpTile.querySelector<HTMLElement>('.home-waiting')!, label = n === 1 ? '1 driver waiting' : `${n} drivers waiting`;
      const anim = pill.hidden && n ? 'enter' : !pill.hidden && n && pill.dataset.n !== String(n) ? 'bump' : ''; // pops in, or bumps on a new count
      pill.hidden = !n;
      pill.dataset.n = String(n);
      pill.querySelector('b')!.textContent = label;
      if (anim) { pill.classList.remove('enter', 'bump'); void pill.offsetWidth; pill.classList.add(anim); } // reflow restarts the animation
      if (n && !waitingShown) { waitingShown = true; trackEvent('home_waiting_shown', { drivers: n }); }
    };
    onModes = () => void readWaiting();
    void readWaiting();
    const waitingTimer = window.setInterval(readWaiting, WAITING_MS);
    const onVisible = () => { if (!document.hidden) void readWaiting(); };
    document.addEventListener('visibilitychange', onVisible);
    // The daily challenge's time left, and its board while the lobby is up.
    const endsTimer = window.setInterval(() => {
      if (!daily || document.hidden) return;
      if (today() !== daily.day && !done && view !== 'room') return newDay(); // past UTC midnight: today's challenge
      for (const e of el.querySelectorAll('.home-daily-ends')) e.textContent = endsIn(daily.day);
      if (view === 'daily') void loadDaily();
    }, 30_000);
    let matching = false;
    const playOnline = async () => {
      if (matching) return;
      matching = true;
      sound.select();
      const btn = el.querySelector<HTMLButtonElement>('[data-act=online]')!;
      btn.textContent = 'Finding a race...';
      openRooms = (await publicRooms()).filter(playable);
      matching = false;
      btn.textContent = 'Quick play';
      if (done) return;
      drawRooms();
      // A driver already in a lobby races as soon as someone joins: they come first.
      const best = openRooms.find((r) => r.phase === 'lobby' && r.players > 0 && r.players < r.maxCars) ?? openRooms[0];
      const fresh = trackInfo(mpTrack)?.preview ? DEFAULT_TRACK.id : mpTrack; // nobody else sees races on a hidden track
      trackEvent('home_mp_online', { result: best ? 'matched' : 'new', track: best?.track ?? fresh, players: best?.players ?? 0 });
      go(best ? { mode: 'multiplayer', track: best.track, room: best.code, created: false, contact: best.contact, public: true, online: true }
        : { mode: 'multiplayer', track: fresh, room: newRoomCode(), created: true, contact: true, public: true, online: true });
    };

    // Multiplayer: create a race on a track (car contact on or off), or join one by its code.
    let mpTrack = initialTrack;
    const markMpTrack = () => {
      for (const b of el.querySelectorAll<HTMLElement>('.home-mp-track')) {
        const on = b.dataset.mpTrack === mpTrack;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', String(on));
      }
    };
    markMpTrack();
    // A race against the computer: how many rivals, how good and how long (the track is picked as for multiplayer).
    let race = loadBotRace();
    const markRace = () => {
      const { raceRivals, raceLevel, raceLaps } = { raceRivals: String(race.rivals), raceLevel: race.level, raceLaps: String(race.laps) };
      for (const b of el.querySelectorAll<HTMLElement>('.home-race-opts .home-pill')) {
        const on = b.dataset.raceRivals === raceRivals || b.dataset.raceLevel === raceLevel || b.dataset.raceLaps === raceLaps;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', String(on));
      }
      el.querySelector('.home-race-says')!.textContent = LEVEL_SAYS[race.level][1];
    };
    markRace();
    const mpError = el.querySelector<HTMLElement>('.home-error')!, codeInput = el.querySelector<HTMLInputElement>('input[name=code]')!;
    codeInput.addEventListener('input', () => { codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); mpError.textContent = ''; });
    el.querySelector('.home-join')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const code = codeInput.value.trim();
      if (!ROOM_CODE_RE.test(code)) {
        trackEvent('home_mp_join', { result: 'invalid' });
        mpError.textContent = 'Race codes are 6 letters and numbers';
        codeInput.focus();
        return;
      }
      mpError.textContent = 'Finding the race...';
      // The room decides the track; an unknown code is a new, empty race on the chosen track.
      void roomInfo(code).then((info) => {
        if (done) return;
        if (info && !ACTIVE_TRACKS.some((t) => t.id === info.track)) {
          trackEvent('home_mp_join', { result: 'wrong_track', track: info.track });
          mpError.textContent = 'That race is on a track this version does not have';
          return;
        }
        trackEvent('home_mp_join', { result: info ? 'found' : 'new', track: info?.track ?? mpTrack, players: info?.players ?? 0 });
        mpError.textContent = '';
        go({ mode: 'multiplayer', track: info?.track ?? mpTrack, room: code, created: false, contact: info?.contact ?? true });
      });
    });

    if (phone) {
      bindSteerSwitch(el, (mode) => trackEvent('touch_steer_mode', { mode, from: 'home' }));
      touchSteer().onFail = (why) => { flash(TILT_FAIL_TEXT[why]); trackEvent('touch_tilt_failed', { why, from: 'home' }); };
    }
    // The Controls card shows the keys as bound now (phones have no keys on it).
    const off = binds.onChange(() => {
      const card = el.querySelector('.home-controls');
      if (!el.isConnected) off(); else if (card && !phone) card.innerHTML = `<h3>Controls</h3>${controlsCard()}`;
    });
    // The header row on narrow desktop windows: drop the driver count, then who is online, tighten the tabs, then shorten
    // the name (…). Too narrow even for that: the name becomes its icon, GitHub and language go (Settings and the footer
    // have the language) and the tabs share the row.
    const top = el.querySelector<HTMLElement>('.home-top')!;
    const STEPS = ['no-drivers', 'no-live', 'tight', 'squeeze'];
    const fits = () => top.scrollWidth <= top.clientWidth;
    const fitTop = () => {
      top.classList.remove(...STEPS, 'min-acct', 'tabs-fit');
      if (getComputedStyle(top).flexWrap !== 'nowrap') return; // phones and short windows wrap already
      for (const s of STEPS) { if (fits()) break; top.classList.add(s); }
      const me = top.querySelector<HTMLElement>('.home-me')!;
      if (top.classList.contains('squeeze') && (!fits() || (!me.hidden && me.getBoundingClientRect().width < 90))) {
        top.classList.replace('squeeze', 'min-acct');
        if (!fits()) top.classList.add('tabs-fit');
      }
    };
    const topFit = new ResizeObserver(() => fitTop());
    for (const n of [top, ...top.querySelectorAll<HTMLElement>('.home-drivers, .home-live, .home-me, .home-signin')]) topFit.observe(n);
    const unbindDrops = bindDropdowns(el, (name, value) => {
      sound.select();
      if (name === 'lang') { trackEvent('language_changed', { from: lang, to: value }); return setLang(value as Lang); }
      if (name === 'track') { trackEvent('home_board_track', { track: value }); return void loadBoard(value); }
      if (name === 'day') { boardDay = value; trackEvent('home_board_day', { day: value }); return void loadBoard(DAILY); }
      boardInput = (value || null) as BoardInput | null;
      trackEvent('home_board_input', { track: boardTrack, input: value || 'all' });
      void loadBoard(boardTrack);
    });
    el.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('.home-customize')) { sound.select(); trackEvent('keybinds_opened', { from: 'home' }); return (keybinds ??= new KeybindsModal()).show(); }
      const noteAct = noteAction(t, note, 'home');
      if (noteAct === 'play') { sound.go(); return finish(pending!); }
      if (noteAct === 'close') { sound.select(); return closeNote(); }
      if (noteAct) return;
      const langPick = t.closest<HTMLElement>('[data-lang]')?.dataset.lang as Lang | undefined;
      if (langPick) { e.preventDefault(); if (langPick !== lang) { trackEvent('language_changed', { from: lang, to: langPick }); setLang(langPick); } return; }
      const tab = t.closest<HTMLElement>('[data-tab]')?.dataset.tab;
      if (tab) {
        const to: View = tab === 'home' ? homeView() : (tab as View);
        if (to === view) return; // already there
        sound.select();
        trackEvent('home_tab_opened', { tab, from: view });
        return show(to);
      }
      const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act === 'trial') { sound.select(); modeClicked('trial', true); return show('tracks'); }
      const from = t.closest<HTMLElement>('[data-tracks]')?.dataset.tracks as 'ours' | 'community' | undefined;
      if (from) {
        if (t.closest('.home-pill.on')) return;
        sound.select();
        trackEvent('home_tracks_tab', { tab: from, by: t.closest('.home-com-card') ? 'card' : 'tab' });
        pickTracks(from);
        return el.querySelector<HTMLElement>(`.home-pill[data-tracks=${from}]`)?.focus();
      }
      if (act === 'back') { sound.select(); trackEvent('home_back', { from: view }); return show('modes'); }
      if (act === 'race') { sound.select(); modeClicked('race', true); return show('race'); }
      if (act === 'race-start') { trackEvent('home_race_start', { track: mpTrack, ...race }); return go({ mode: 'race', track: mpTrack, race }); }
      const set = t.closest<HTMLElement>('.home-race-opts .home-pill')?.dataset;
      if (set) {
        sound.select();
        race = { rivals: RIVAL_COUNTS.find((n) => String(n) === set.raceRivals) ?? race.rivals, level: LEVELS.find((l) => l === set.raceLevel) ?? race.level,
          laps: BOT_LAPS.find((n) => String(n) === set.raceLaps) ?? race.laps };
        saveBotRace(race);
        return markRace();
      }
      if (act === 'mp') { sound.select(); modeClicked('multiplayer', true); show('mp'); return void readRooms(); }
      if (act === 'daily' && daily) { sound.select(); modeClicked('daily', true); return show('daily'); }
      if (act === 'daily-start' && daily && today() !== daily.day) return newDay();
      if (act === 'daily-start' && daily) {
        trackEvent('daily_start', { day: daily.day, track: daily.track, time_of_day: daily.time, has_time: dly.best !== null, my_rank: dly.rank, total: dly.total });
        return go({ mode: 'daily', track: daily.track, day: daily.day });
      }
      if (act === 'daily-signin' && daily) {
        sound.select();
        trackEvent('daily_signin_click', { day: daily.day });
        const u = new URL(location.href); // back from Google or Discord at the lobby
        u.searchParams.set('home', 'daily');
        history.replaceState(null, '', u);
        return signIn(false, 'daily');
      }
      if (act === 'create') {
        const contact = el.querySelector<HTMLInputElement>('input[name=contact]')!.checked;
        const pub = el.querySelector<HTMLInputElement>('input[name=public]')!.checked && !trackInfo(mpTrack)?.preview;
        trackEvent('home_mp_create', { track: mpTrack, contact, public: pub });
        return go({ mode: 'multiplayer', track: mpTrack, room: newRoomCode(), created: true, contact, public: pub });
      }
      if (act === 'online') return void playOnline();
      if (act === 'rate-how') { sound.select(); trackEvent('rating_how_opened', { from: view }); return showRateHow(); }
      if (act === 'rate-signin' || act === 'signin-existing') { sound.select(); return signIn(act === 'signin-existing', view); }
      if (act === 'markets') {
        sound.select();
        marketsOpen = !marketsOpen;
        const btn = t.closest<HTMLElement>('.home-markets-btn')!;
        btn.setAttribute('aria-expanded', String(marketsOpen));
        (btn.nextElementSibling as HTMLElement).hidden = !marketsOpen;
        return;
      }
      if (act === 'patch-link') { sound.select(); return void linkPatch(t.closest<HTMLButtonElement>('button')!); }
      if (act === 'patch-unlink') { sound.select(); return unlinkPatch(); }
      if (act === 'signout') {
        sound.select();
        return void import('./online').then(({ Online }) => Online.session(initialTrack)).then((o) => o?.signOut()).then(() => location.reload());
      }
      const join = t.closest<HTMLElement>('[data-join]')?.dataset.join;
      if (join) {
        const room = openRooms.find((r) => r.code === join);
        if (!room) return;
        trackEvent('home_mp_online', { result: 'listed', track: room.track, players: room.players, phase: room.phase });
        return go({ mode: 'multiplayer', track: room.track, room: room.code, created: false, contact: room.contact, public: true, online: true });
      }
      const mpPick = t.closest<HTMLElement>('[data-mp-track]')?.dataset.mpTrack;
      if (mpPick) {
        sound.select();
        mpTrack = mpPick;
        visit.trackClicks++;
        trackEvent('home_track_clicked', { mode: view === 'race' ? 'race' : 'multiplayer', track: mpPick });
        return markMpTrack();
      }
      const id = t.closest<HTMLElement>('.home-track')?.dataset.track;
      if (id) {
        visit.trackClicks++;
        trackEvent('home_track_clicked', { mode: 'trial', track: id });
        return go({ mode: 'trial', track: id });
      }
      const seasonBtn = t.closest<HTMLElement>('.home-season');
      if (seasonBtn) {
        const v = Number(seasonBtn.dataset.season);
        if (v === boardSeason) return;
        sound.select();
        boardSeason = v;
        for (const b of el.querySelectorAll<HTMLElement>('.home-season')) b.classList.toggle('on', Number(b.dataset.season) === v);
        trackEvent('home_board_season', { track: boardTrack, season: v });
        return void loadBoard(boardTrack);
      }
      const driver = t.closest<HTMLElement>('[data-driver]')?.dataset.driver;
      if (driver) { sound.select(); return showDriver(driver); }
      const pod = t.closest<HTMLElement>('[data-podium]');
      if (pod) { sound.select(); return void showPodiums(pod.dataset.podium!, pod.dataset.name ?? 'Driver'); }
      const board = t.closest<HTMLElement>('[data-board]')?.dataset.board;
      if (board) {
        const id = board === TRIAL ? trialTrack : board;
        if (id === boardTrack) return;
        sound.select();
        trackEvent('home_board_mode', { mode: board === TRIAL ? 'trial' : board === DAILY ? 'daily' : 'multiplayer' });
        return void loadBoard(id);
      }
      const pick = t.closest<HTMLElement>('.home-pick')?.dataset.pick;
      if (pick) { sound.select(); return openSheet(pick); }
      const opt = t.closest<HTMLElement>('.home-option');
      if (opt) {
        sound.select();
        setOption(opt.closest<HTMLElement>('.home-options')!.dataset.setting!, opt.dataset.value!);
        if (sheetOpen()) setTimeout(closeSheet, 160);
        return;
      }
      if (t.closest('.home-github, .home-foot-github')) return trackEvent('github_clicked');
      const notify = t.closest<HTMLElement>('.home-notify')?.dataset.notify;
      if (notify) return trackEvent('discord_clicked', { from: 'home', mode: notify });
      const soonMode = t.closest<HTMLElement>('.home-tile.soon')?.dataset.mode; // not out yet: still worth knowing who tries it
      if (soonMode) return modeClicked(soonMode, false);
      if (t === sheet) closeSheet(); // tap outside the sheet
    });
    // Hover ticks on the menu tabs and the cards only; keyboard or pad use (.kbd) hides hover highlights until the mouse moves again.
    let hovered: Element | null = null;
    el.addEventListener('pointerover', (e) => {
      const t = (e.target as HTMLElement).closest('.home-tab, .home-tile:not([disabled])');
      if (t && t !== hovered && !el.classList.contains('kbd')) sound.move();
      hovered = t;
    });
    el.addEventListener('pointermove', () => el.classList.remove('kbd'));

    // Keyboard: arrows move focus in reading order; Enter/Space press (native); Esc goes back.
    const focusables = () => [...el.querySelectorAll<HTMLElement>(noteOpen() ? '.home-note [data-note]'
      : sheetOpen() ? '.home-sheet .home-option'
      : '.home-tab, .home-signin, .home-me, .home-view.on button:not([disabled]), .home-view.on .home-notify, .home-view.on .home-com-make, .home-view.on .home-com-search, .home-view.on .home-switch, .home-view.on input[name=code]')]
      .filter((b) => b.offsetParent !== null);
    // Nothing is selected at first; the first arrow or Enter goes to Time trial.
    const nothingFocused = () => !el.contains(document.activeElement) || document.activeElement === el;
    const primary = () => (view === 'modes' ? el.querySelector<HTMLElement>('.home-trial') : null);
    const move = (d: number) => {
      el.classList.add('kbd');
      const f = focusables();
      const i = f.indexOf(document.activeElement as HTMLElement);
      (i < 0 ? primary() ?? f[0] : f[(i + d + f.length) % f.length])?.focus();
      sound.move();
    };
    const press = () => {
      if (nothingFocused()) primary()?.click();
      else (document.activeElement as HTMLElement).click();
    };
    const back = () => {
      if (noteOpen()) closeNote();
      else if (sheetOpen()) closeSheet();
      else if (view !== homeView()) { sound.select(); show(homeView()); }
    };
    // On the leaderboard, up/down scroll the list (and load more); left/right move between tabs and tracks.
    const scrollBoard = (px: number) => { el.classList.add('kbd'); scroller.scrollBy({ top: px }); nearEnd(); };
    const onBoard = () => view === 'board' && !sheetOpen();
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return; // an input method (Chinese) is using the keys
      const field = e.target === codeInput || (e.target as HTMLElement).classList?.contains('home-com-search');
      if (field && !['ArrowUp', 'ArrowDown', 'Escape'].includes(e.key)) return; // typing a race code or a search
      // Any other text field (the race room's name form) handles its own keys: Backspace deletes, Escape cancels.
      if (!field && (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) return;
      if (dropdownOpen()) return; // an open dropdown takes the keys
      if (document.querySelector('.modal-backdrop:not(.hidden)')) return; // a dialog over the menu (announcement) takes the keys
      if ((e.key === 'Enter' || e.key === ' ') && document.activeElement?.classList.contains('home-switch')) { press(); e.preventDefault(); return; }
      if (onBoard() && (e.key === 'ArrowDown' || e.key === 'PageDown')) scrollBoard(e.key === 'PageDown' ? 480 : 120);
      else if (onBoard() && (e.key === 'ArrowUp' || e.key === 'PageUp')) scrollBoard(e.key === 'PageUp' ? -480 : -120);
      else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') move(1);
      else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') move(-1);
      else if (e.key === 'Escape' || e.key === 'Backspace') back();
      else if (e.key === 'Enter' && nothingFocused()) press();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);

    // Controller: the first pad with deliberate input (padWoken, as in the game) drives; acts on press, not hold.
    const padRest = new Map<number, readonly number[]>();
    let padIndex: number | null = null;
    let prev = { up: false, down: false, left: false, right: false, a: false, b: false };
    let raf = 0;
    const poll = () => {
      raf = requestAnimationFrame(poll);
      const pads = (navigator.getGamepads?.() ?? []).filter((p): p is Gamepad => !!p && p.connected);
      let pad = pads.find((p) => p.index === padIndex);
      if (!pad) {
        for (const p of pads) {
          if (!padRest.has(p.index)) padRest.set(p.index, [...p.axes]);
          else if (padWoken(p, padRest.get(p.index)!)) { padIndex = p.index; pad = p; break; }
        }
      }
      if (!pad) return;
      const ax = pad.axes[0] ?? 0, ay = pad.axes[1] ?? 0;
      const now = {
        up: !!pad.buttons[12]?.pressed || ay < -0.6, down: !!pad.buttons[13]?.pressed || ay > 0.6,
        left: !!pad.buttons[14]?.pressed || ax < -0.6, right: !!pad.buttons[15]?.pressed || ax > 0.6,
        a: !!pad.buttons[0]?.pressed, b: !!pad.buttons[1]?.pressed,
      };
      if (keybinds?.open) { // the rebinding screen has the controller
        const edge = (k: keyof typeof now) => now[k] && !prev[k];
        keybinds.padInput(edge('up') || edge('left') ? -1 : edge('down') || edge('right') ? 1 : 0, edge('a'), edge('b'));
        prev = now;
        return;
      }
      if (onBoard() && (now.up || now.down)) scrollBoard(now.up ? -12 : 12); // held: keeps scrolling
      else {
        if ((now.up && !prev.up) || (now.left && !prev.left)) move(-1);
        if ((now.down && !prev.down) || (now.right && !prev.right)) move(1);
      }
      if (now.a && !prev.a) press();
      if (now.b && !prev.b) back();
      prev = now;
    };
    raf = requestAnimationFrame(poll);
    // An invite link (or a reload onto the track a room voted for): straight into that race's room, drawn at once with no
    // menu first and no entry animation, so it reads as the same screen. Phones get the laptop note first, as for any race.
    if (invited) el.classList.add('still');
    else if (new URLSearchParams(location.search).get('home') === 'mp') { show('mp', false); void readRooms(); } // an announcement's Multiplayer button
    else if (new URLSearchParams(location.search).get('home') === 'race') show('race', false); // back from a race against the computer
    else if (new URLSearchParams(location.search).get('home') === 'daily' && daily) show('daily', false); // back from a challenge, or from a sign-in
    else if (new URLSearchParams(location.search).get('home') === 'community') { show('tracks', false); pickTracks('community'); } // back from a player's track
    else show('modes', false);
    if (invited) go({ mode: 'multiplayer', track: initialTrack, room: invited, created: false, contact: true, public: new URLSearchParams(location.search).get('public') === '1' });
  });
}

/** Phones get the on-screen touch controls; everything else the keyboard and controller bindings. */
function controlsCard(): string {
  if (safe(isTouchDevice, false)) {
    return `<p>On-screen controls while you drive.</p><div class="home-steer"><b>Steering</b>${STEER_SWITCH}</div><div class="home-keys">${HELP_TOUCH.map(([c, label]) =>
      `<div class="home-key"><span><kbd>${tr(c)}</kbd></span><b>${label}</b></div>`).join('')}</div>`;
  }
  const help = binds.keyLabels('help')[0];
  return `<p>Keyboard &middot; controller.${help ? ` Press ${esc(help)} in the game for the full list.` : ''}</p><button type="button" class="home-customize"><b>Customize keys</b><span>${binds.custom ? 'Changed' : 'Default'}</span></button><div class="home-keys">${HELP.filter((g) => g.title !== 'Other').map((g) => g.rows.map((r) => {
    const { kb, pad } = rowKeys(r);
    return `<div class="home-key"><span>${kb.map((x) => `<kbd>${esc(x)}</kbd>`).join('')}${pad ? `<em>${esc(pad.join(' / '))}</em>` : ''}</span><b>${r.label}</b></div>`;
  }).join('')).join('')}</div>`;
}

/** A circuit on the track screen: its picture, its layout, and Drive. */
const trackCard = (t: TrackInfo) => `
  <button class="home-tile home-track" data-track="${t.id}" role="listitem" style="--tile:${TILE_COLOR[t.id] ?? '#00c2b8'}">${TRACK_ART.has(t.id) ? img(t.id) : ''}
    <div class="home-tile-head"><b>${FLAGS[t.country]}${t.name}</b><span class="home-len">Circuit</span></div>
    <div class="home-map"></div>
    <span class="home-chip">Drive</span>
  </button>`;

/** A mode that isn't out yet: shown, not selectable; `notify` adds the Discord "Get notified" link. */
const soon = (color: string, art: string, name: string, about: string, cls = '', notify = false) => `
  <div class="home-tile soon ${cls}" aria-disabled="true" data-mode="${color}" style="--tile:${TILE_COLOR[color]}">${img(art)}
    <div class="home-tile-head"><b>${name}</b><span>${about}</span></div>
    <div class="home-soon-row"><span class="home-chip"><i>Coming </i>soon</span>${notify ? `
      <a class="home-notify" data-notify="${art}" href="${DISCORD_INVITE}" target="_blank" rel="noopener" aria-label="Get notified on Discord">${DISCORD_LOGO}<span>Get notified</span></a>` : ''}</div>
  </div>`;
