// Race screens: the room page (ready up, laps, host start), five start lights, the live standings tower and the
// results. Driven by the server's RaceView; rebuilt only when it changes (the lights update every frame).
import { RACE_LAPS, type RaceView, type RosterEntry, type Standing } from '@fz/net/messages';
import { track } from '../analytics';
import { copyText } from '../copyLink';
import type { MpClient, MpStatus } from './client';
import type { MpTracker } from './tracker';
import { slotColor } from '../car/liveries';
import { MENU_TRACKS } from '../../track/registry';
import { FLAGS, newPill } from '../flags';
import { ICONS } from '../icons';
import { GUEST_NUDGE, PLACEMENT } from '../ratingCopy';
import { tr } from '../i18n';

/** A driver's state on the room page: still loading the game, not ready, or ready. */
const driverState = (r: RaceView, slot: number, loaded = r.loaded.includes(slot)) =>
  !loaded ? '<b class="load">Loading...</b>' : r.ready.includes(slot) ? '<b class="ok">READY</b>' : '<b>not ready</b>';
/** Room page hint while the server restarts for an update (the room reconnects to the new one by itself). */
const UPDATING = 'The game server is updating. Races can start again in a moment.';
/** Votes per option. */
const tally = <T>(votes: T[]) => votes.reduce((m, v) => m.set(v, (m.get(v) ?? 0) + 1), new Map<T, number>());
/** The options winning now (more than one: a tie, drawn at random); with no votes, the current one. */
function winners<T>(n: Map<T, number>, current: T): T[] {
  if (!n.size) return [current];
  const top = Math.max(...n.values());
  return [...n].filter(([, c]) => c === top).map(([v]) => v);
}
/** Seconds until a server time, rounded up. */
const secsTo = (at: number, now: number) => Math.max(0, Math.ceil((at - now) / 1000));
/** Longest wait we quote, s: a longer (or unknown) wait shows as this, so lone drivers keep waiting. */
const WAIT_SHOWN_MAX_S = 3 * 60;

/** A lone public-room driver's wait for the next one, from the server's recent average, at most 3 min. */
export function waitEstimate(s: number | null | undefined): string {
  const shown = Math.min(s ?? WAIT_SHOWN_MAX_S, WAIT_SHOWN_MAX_S);
  return `about ${Math.max(1, Math.round(shown / 60))} min`;
}
/** How the wait is worked out, for its tooltip. */
const waitTip = (s: number | null | undefined) => s == null
  ? 'A rough guess: the server restarted recently, so it has not seen enough drivers arrive yet.'
  : 'From how often new drivers joined public races over the last hour.';
/** The estimated wait as a chip; hover, focus or tap shows how it is worked out. */
const etaChip = (s: number | null | undefined) =>
  `<span class="race-eta" tabindex="0" data-tip="${waitTip(s)}" aria-label="Estimated wait ${waitEstimate(s)}. ${waitTip(s)}">Est. wait <b>${waitEstimate(s)}</b><i aria-hidden="true">i</i></span>`;

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** Rating chip: placement progress or rating (muted for guests); `compact` shows established ratings only. */
export function ratingChip(p: Pick<RosterEntry, 'rating' | 'placement' | 'guest'> | undefined, compact = false): string {
  if (p?.rating === undefined) return '';
  if (p.placement !== undefined) return compact ? '' : `<em class="rt place" title="Placement: their rating shows after ${PLACEMENT} public races">Placing ${p.placement}/${PLACEMENT}</em>`;
  return `<em class="rt${p.guest ? ' guest' : ''}" title="${p.guest ? 'Driver rating (guest: sign in to appear on the global rankings)' : 'Driver rating'}">${p.rating}</em>`;
}

/** Whether this room's races change ratings, said up front. */
const rateTag = (auto: boolean) => auto
  ? '<span class="rate-tag on" title="Public races change driver ratings">Ranked</span>'
  : '<span class="rate-tag" title="Private races never change driver ratings">Unranked &middot; friends only</span>';

/** m:ss.mmm */
export function raceTime(ms: number | null): string {
  if (ms === null) return '--';
  const m = Math.floor(ms / 60000), s = (ms % 60000) / 1000;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

/** A note shown at the top of the room and results screens (announcements), which cover the in-game banners. */
export interface RoomNotice { id: number; title: string; summary?: string; more?: number; open: () => void; close: () => void }

export class RaceUi {
  private page: HTMLElement;
  private lights: HTMLElement;
  private tower: HTMLElement;
  private wait: HTMLElement;
  private shown: RaceView | null = null;
  private roster: RosterEntry[] = [];
  /** Who drove each slot in this race (by its goAt), so standings and results keep a driver who left, even if a newcomer takes the slot. */
  private racers = { goAt: null as number | null, by: new Map<number, { name: string; userId: string }>() };
  private copied = 0;
  private copiedWhat: 'link' | 'code' | null = null;
  /** The race room inside the menu (until the race starts), or null: the room page over the game. */
  private home: { mount: HTMLElement; close: () => void; open: () => void } | null;
  /** The menu's room, kept after the start so the room can go back to it once the race is over. */
  private menu: { mount: HTMLElement; close: () => void; open: () => void } | null;
  private dirty = false;
  /** The guest sign-in nudge was closed for this visit to the room page (it comes back after the next race). */
  private nudgeOff = false;
  private statusShown: MpStatus | null = null;
  /** Seconds left on the public room timer or the results, as last drawn. */
  private secShown: number | null = null;
  /** Load progress shown on the Ready button (whole percent), to re-render only when it moves. */
  private loadShown: number | null = -1;
  /** Editing our name in the room list (redraws wait, so typing is never wiped), with the last error. */
  private renaming: { error: string | null; draft: string } | null = null;
  /** Lights lit last frame (-1: not in a start), for the light and lights-out sounds. */
  private lit = -1;
  private roomNotice: RoomNotice | null = null;
  /** Plays a start sound: 'light' as each red light comes on, 'go' at lights out. */
  sound: (kind: 'light' | 'go') => void = () => {};

  constructor(hud: HTMLElement, private client: MpClient, private o: {
    trackName: string; link: () => string; onLeave: () => void;
    /** Game load progress, 0-1, or null once loaded: Ready waits for it, so a race only starts once everyone can drive. */
    loading?: () => number | null;
    /** We created this room (we will host it): shown before the server confirms. */
    created?: boolean;
    /** Draw the room into the menu (the game loads behind it); `close` leaves the menu when the race starts. */
    home?: { mount: HTMLElement; close: () => void; open: () => void } | null;
    /** Saves a new display name; returns an error message, or null once saved. */
    rename?: (name: string) => Promise<string | null>;
    /** Room analytics: the buttons pressed here. */
    tracker?: MpTracker;
    /** Opens the sign-in dialog, keeping this player's rating (guests only). */
    signIn?: () => void;
  }) {
    this.home = this.menu = o.home ?? null;
    if (this.home) this.listen(this.home.mount);
    this.page = document.createElement('div');
    this.page.className = 'race-page hidden';
    this.lights = document.createElement('div');
    this.lights.className = 'race-lights hidden';
    this.lights.innerHTML = '<i></i><i></i><i></i><i></i><i></i>';
    this.tower = document.createElement('div');
    this.tower.className = 'panel board race-board hidden'; // the time-trial leaderboard's place and look
    this.wait = document.createElement('div');
    this.wait.className = 'panel race-wait hidden';
    hud.append(this.lights, this.wait, this.tower);
    document.body.append(this.page); // outside #hud, so it can sit above the loading screen
    this.listen(this.page);
    this.tower.addEventListener('click', (e) => this.onClick(e));
  }

  /** Clicks, and the name form: typing in it must not drive the car or trigger game keys. */
  private listen(el: HTMLElement): void {
    el.addEventListener('click', (e) => this.onClick(e));
    el.addEventListener('submit', (e) => { e.preventDefault(); void this.saveName(e.target as HTMLFormElement); });
    for (const type of ['keydown', 'keyup'] as const) {
      el.addEventListener(type, (e) => {
        if (!(e.target instanceof HTMLInputElement)) return;
        e.stopPropagation();
        if (type === 'keydown' && e.key === 'Escape') this.endRename();
      });
    }
    el.addEventListener('input', (e) => { if (this.renaming && e.target instanceof HTMLInputElement) this.renaming.draft = e.target.value; });
  }

  /** The live standings panel, so the session can stack it under its room box. */
  get standings(): HTMLElement { return this.tower; }

  /** The room (in the menu or over the game) or the results screen is on screen. */
  get screenUp(): boolean { return !!this.home || this.blocking; }

  /** Sets the room's notice; cheap every frame (redraws only when it comes, goes or its +N count changes). */
  set notice(n: RoomNotice | null) {
    const changed = (n?.id ?? null) !== (this.roomNotice?.id ?? null) || (n?.more ?? 0) !== (this.roomNotice?.more ?? 0);
    this.roomNotice = n;
    if (changed) this.dirty = true;
  }

  private noticeHtml(): string {
    const n = this.roomNotice;
    return n ? `
      <div class="race-notice"><button type="button" class="race-notice-open" data-act="notice"><i class="race-notice-icon">${ICONS.megaphone}</i><b>${esc(n.title)}${n.more ? `<em class="banner-more">+${n.more}</em>` : ''}</b>${
        n.summary ? `<span>${esc(n.summary)}</span>` : ''}<em>More</em></button><button type="button" class="race-notice-x" data-act="notice-x" aria-label="Dismiss">&times;</button></div>` : '';
  }

  /** The room page or results screen is up (the car waits; game keys stay off). */
  get blocking(): boolean { return !this.page.classList.contains('hidden'); }

  /** Public room (no host, starts on a timer): known before the server answers when we open it. */
  private get auto(): boolean { return this.client.race?.auto ?? this.client.info?.public ?? this.client.pub; }

  /** Public rooms: seconds left before the race starts, or before the results close; null when no timer shows. */
  private secs(r: RaceView | null): number | null {
    if (r?.quorumAt != null && (r.phase === 'lobby' || r.phase === 'results')) return secsTo(r.quorumAt, this.client.serverNow());
    if (!r?.auto) return null;
    const at = r.phase === 'lobby' ? r.startsAt : r.phase === 'results' ? r.lobbyAt : null;
    return at == null ? null : secsTo(at, this.client.serverNow());
  }

  /** Every frame: lights from server time; screens only when the race or roster changed. */
  update(): void {
    const r = this.client.race;
    if (r && r.phase !== 'lobby' && this.nudgeOff) this.nudgeOff = false;
    const sec = this.secs(r);
    if (sec !== this.secShown) {
      // A timer appearing or going redraws; a tick only changes the number (a rebuild could swallow a click mid-press).
      if ((sec === null) !== (this.secShown === null)) this.dirty = true;
      else for (const root of [this.home?.mount, this.page]) {
        root?.querySelectorAll('[data-secs]').forEach((el) => { el.textContent = String(sec); });
        root?.querySelector('.race-timer')?.classList.toggle('soon', sec! <= 5);
      }
      this.secShown = sec;
    }
    const p = this.o.loading?.() ?? null, load = p === null ? null : Math.floor(p * 100);
    if (this.renaming && r && r.phase !== 'lobby') this.renaming = null; // the race started: the name stays as it was
    if (!this.home && this.menu && r?.phase === 'lobby') {
      // Back to the room after a race: the menu again, not a page over the track.
      this.home = this.menu;
      this.home.open();
      for (const e of [this.page, this.tower, this.wait, this.lights]) e.classList.add('hidden');
      this.shown = null;
    }
    if (this.home) {
      if (r && r.phase !== 'lobby') { this.home.close(); this.home = null; this.shown = null; } // started: off the menu, onto the grid
      else {
        if (!this.renaming && (r !== this.shown || this.client.roster !== this.roster || load !== this.loadShown || this.client.status !== this.statusShown || this.dirty)) {
          Object.assign(this, { shown: r, roster: this.client.roster, loadShown: load, statusShown: this.client.status, dirty: false });
          this.home.mount.innerHTML = this.homeRoom(r, load) + this.nudgeHtml(r);
        }
        return;
      }
    }
    this.page.classList.toggle('over-loader', load !== null); // above the loading screen while the game loads
    if (!r && load !== null && load !== this.loadShown) {
      // Not in the room yet: the code and invite link are already known, so show them at once.
      this.loadShown = load;
      this.page.classList.remove('hidden');
      this.page.innerHTML = this.connecting(load);
    }
    if (r && !this.renaming && (r !== this.shown || this.client.roster !== this.roster || load !== this.loadShown || this.client.status !== this.statusShown || this.dirty)) {
      Object.assign(this, { shown: r, roster: this.client.roster, loadShown: load, statusShown: this.client.status, dirty: false });
      this.render(r);
    }
    this.updateLights(r);
  }

  dispose(): void { this.page.remove(); this.lights.remove(); this.wait.remove(); this.tower.remove(); }

  /** Results: what this race did to our rating, big, above the table. */
  private myRating(r: RaceView): string {
    const you = this.client.you, me = you === null ? undefined : this.entry(you);
    const c = me ? this.client.ratings.get(me.userId) : undefined;
    if (!r.auto) return '<div class="rate-head muted">Private race: ratings unchanged.</div>';
    if (!c) {
      // Only what we know for sure; the ratings may still be on their way.
      const raced = you !== null && r.racers.includes(you), why = me ? this.client.ratingSkips.get(me.userId) : undefined;
      if (why === 'sign_in') return '<div class="rate-head muted">Not rated: sign in to keep racing ranked.</div>';
      if (why === 'unknown') return '<div class="rate-head muted">Not rated this time: your rating could not be read.</div>';
      return raced && r.racers.length < 2 ? '<div class="rate-head muted">Not rated: a rated race needs at least 2 drivers.</div>'
        : raced && this.client.ratings.size ? '<div class="rate-head muted">Not rated for you: you didn\'t leave the grid.</div>' : '';
    }
    if (c.placement !== undefined) {
      const left = PLACEMENT - c.placement;
      return `<div class="rate-head"><b>Placement race ${c.placement} of ${PLACEMENT} done</b><span>${left} more public race${left === 1 ? '' : 's'} to get your driver rating</span></div>`;
    }
    const d = c.after - c.before;
    return `<div class="rate-head"><b>Rating ${c.before} &rarr; ${c.after}</b><em class="${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d > 0 ? '+' : ''}${d}</em></div>`;
  }

  /** The rating change of whoever raced in this slot (by roster; a driver who has left, by slot). */
  private changeAt(slot: number) {
    const id = this.racers.by.get(slot)?.userId ?? this.entry(slot)?.userId;
    const c = id ? this.client.ratings.get(id) : undefined;
    return c?.slot === slot ? c : undefined;
  }

  private entry(slot: number): RosterEntry | undefined { return this.roster.find((p) => p.slot === slot); }

  /** Public room page, guests past a few rated races: sign in to save their score on the rankings (a click outside closes it, back next visit). */
  private nudgeHtml(r: RaceView | null): string {
    const me = this.client.you === null ? undefined : this.entry(this.client.you);
    if (!r?.auto || r.phase !== 'lobby' || this.nudgeOff || !this.o.signIn || !me?.guest || (me.races ?? 0) <= GUEST_NUDGE) return '';
    const score = me.rating !== undefined ? `Your ${me.rating} rating` : 'Your rating';
    return `<div class="modal-backdrop rate-nudge" data-act="nudge-close"><div class="modal" role="dialog" aria-modal="true" aria-label="Your score is not public">
      <div class="modal-head"><span>Your score is not public</span></div>
      <div class="rate-how-body"><p class="rate-gate"><b>${score}</b> is hidden from the global rankings.
        You've raced <b>${me.races}</b> public races, but nobody else can see it.</p>
        <p class="rate-gate dim">Sign in to put your name on the board and save your profile.</p>
        <div class="rate-how-acts"><button type="button" class="home-cta home-google" data-act="rate-signin">Sign in</button></div></div></div></div>`;
  }

  /** Guests in public rooms: sign in to keep the rating and join the global rankings. */
  private ratingCta(where: 'room' | 'results'): string {
    const me = this.client.you === null ? undefined : this.entry(this.client.you);
    if (!this.o.signIn || !me?.guest) return '';
    const rating = this.client.ratings.get(me.userId)?.after ?? me.rating;
    const lead = rating !== undefined && me.placement === undefined ? `You're rated <b>${rating}</b> as a guest.` : 'This race is rated.';
    return `<div class="rate-cta rate-cta-${where}"><span>${lead} Sign in to keep your rating and appear on the global rankings.</span>
      <button type="button" class="home-cta home-google rate-cta-btn" data-act="rate-signin">Sign in</button></div>`;
  }

  private name(slot: number): string {
    if (slot === this.client.you && this.savedName) return this.savedName;
    const phase = this.client.race?.phase;
    const raced = phase && phase !== 'lobby' ? this.racers.by.get(slot)?.name : undefined;
    return raced ?? this.roster.find((p) => p.slot === slot)?.name ?? `Car ${slot + 1}`;
  }

  private render(r: RaceView): void {
    if (r.phase !== 'lobby') {
      if (r.goAt !== this.racers.goAt) this.racers = { goAt: r.goAt, by: new Map() };
      for (const slot of r.racers) {
        const p = this.entry(slot);
        if (p && (!this.racers.by.has(slot) || this.racers.by.get(slot)!.userId === p.userId)) this.racers.by.set(slot, { name: p.name, userId: p.userId });
      }
    }
    const you = this.client.you;
    const host = r.host === you;
    const page = r.phase === 'lobby' ? this.roomPage(r, host) + this.nudgeHtml(r) : r.phase === 'results' ? this.results(r, host) : null;
    this.page.classList.toggle('hidden', !page);
    if (page) this.page.innerHTML = page;
    const racing = r.phase === 'countdown' || r.phase === 'racing';
    this.tower.classList.toggle('hidden', !racing || !r.standings.length);
    if (racing) this.tower.innerHTML = this.towerHtml(r);
  }

  private roomPage(r: RaceView, host: boolean): string {
    const you = this.client.you;
    const present = this.roster.filter((p) => p.connected);
    const allReady = present.length > 0 && present.every((p) => r.ready.includes(p.slot));
    const meReady = you !== null && r.ready.includes(you);
    const load = this.loadShown;
    const laps = r.auto ? this.votes(r)
      : host
      ? `<div class="race-laps">${RACE_LAPS.map((n) => `<button data-laps="${n}" class="${n === r.laps ? 'on' : ''}">${n}</button>`).join('')}</div>`
      : `<div class="race-laps-fixed">${r.laps} lap${r.laps === 1 ? '' : 's'}</div>`;
    return `
      <div class="race-card">${this.noticeHtml()}
        <div class="race-head"><span class="mode-title">${r.auto ? 'PUBLIC RACE' : 'RACE ROOM'}</span><span class="race-code">${esc(this.client.room)}</span></div>
        <div class="race-track">${esc(this.o.trackName)} · ${this.client.info?.contact === false ? 'no contact' : 'contact on'} ${rateTag(!!r.auto)}</div>
        ${r.auto ? '' : '<div class="race-label">LAPS</div>'}${laps}
        <div class="race-label">DRIVERS ${present.length}</div>
        <ol class="race-drivers">${present.map((p) => this.driverRow(r, p, you)).join('')}${present.length < 2 ? `
          <li class="empty"><span>${r.auto ? this.waitingRow(r) : 'Waiting for friends to join...'}</span></li>` : ''}
        </ol>${this.timer(r)}${r.auto ? this.ratingCta('room') : ''}
        <div class="race-actions">
          ${load !== null ? `<button class="home-cta race-loading" disabled style="--load:${load}%">Loading ${load}%</button>`
            : `<button class="home-cta ${meReady ? 'ghost' : ''}" data-act="ready">${meReady ? 'Not ready' : 'Ready'}</button>`}
          ${host ? `<button class="home-cta" data-act="start" ${allReady && !r.updating && this.client.status === 'live' ? '' : 'disabled'}>Start race</button>` : ''}
        </div>
        <div class="race-hint">${this.client.status === 'reconnecting' ? 'Connection lost. Reconnecting to the room...' : r.updating ? UPDATING : r.quorumAt != null ? this.quorumHint(r) : r.auto ? this.autoHint(r, present.length, allReady) : load !== null ? 'The game loads in the background. Invite your friends meanwhile.' : host ? (allReady ? 'Everyone is ready.' : 'Start unlocks when everyone is ready.') : 'The host starts the race once everyone is ready, or it starts soon after most are.'}</div>
        <div class="race-foot"><button data-act="copy">${Date.now() - this.copied < 1500 ? 'Link copied' : 'Copy invite link'}</button><button data-act="leave">Leave</button></div>
      </div>`;
  }

  /** Most drivers are ready: the race starts soon with just them. */
  private quorumHint(r: RaceView): string {
    const you = this.client.you, mine = you !== null && r.ready.includes(you);
    const press = r.phase === 'results' ? 'Race again' : 'Ready';
    return `Most drivers are ready: the race starts in <b data-secs>${this.secs(r)}</b>s${mine ? ' without the drivers who are not.' : `. Press ${press} to race, or you will watch this one.`}`;
  }

  /** Public room, one driver: the empty seat row, with the estimated wait when the server has one. */
  private waitingRow(r: RaceView): string {
    return `Waiting for drivers to join... <em class="race-eta">Est. wait <b>${waitEstimate(r.nextDriverS)}</b></em>`; // tip on the hint line below
  }

  /** Public room lobby: the start timer, or what it waits for. */
  private autoHint(r: RaceView, drivers: number, allReady: boolean): string {
    if (r.loadingTrack) return 'The vote picked this track: everyone is loading it. The lights go once they are in.';
    const s = this.secs(r);
    if (s === null) {
      if (drivers >= 2) return 'Waiting for drivers to finish loading...';
      return `The race starts soon after the next driver joins. ${etaChip(r.nextDriverS)}`;
    }
    if (r.locked) return 'Votes are in.';
    return allReady ? 'Everyone is ready.' : 'Everyone Ready starts it sooner. Votes lock 10 s before the start.';
  }

  /** Public room lobby: vote the next race's track and laps (counts beside each; ours highlighted). */
  private votes(r: RaceView): string {
    const you = this.client.you;
    const myTrack = r.trackVotes?.find((v) => v.slot === you)?.track, myLaps = r.lapVotes?.find((v) => v.slot === you)?.laps;
    const tracks = tally((r.trackVotes ?? []).map((v) => v.track)), laps = tally((r.lapVotes ?? []).map((v) => v.laps));
    // Outlined for everyone: what would win now (most votes; a tie is drawn at random when the votes lock).
    const winTrack = winners(tracks, this.client.info?.track ?? ''), winLaps = winners(laps, r.laps);
    const pill = (c: number | undefined) => (c ? `<em>${c}</em>` : '');
    const cls = (mine: boolean, win: boolean) => `${mine ? 'on' : ''}${win ? ' win' : ''}`;
    const off = r.locked ? 'disabled ' : '';
    return `
        <div class="race-label">${r.locked ? 'TRACK &middot; LOCKED' : 'VOTE TRACK'}</div>
        <div class="race-vote${r.locked ? ' locked' : ''}">${MENU_TRACKS.map((t) => `<button ${off}data-vote-track="${t.id}" class="${cls(t.id === myTrack, winTrack.includes(t.id))}">${FLAGS[t.country]}${esc(t.name)}${newPill(t)}${pill(tracks.get(t.id))}</button>`).join('')}</div>
        <div class="race-label">${r.locked ? 'LAPS &middot; LOCKED' : 'VOTE LAPS'}</div>
        <div class="race-vote${r.locked ? ' locked' : ''}">${RACE_LAPS.map((l) => `<button ${off}data-vote-laps="${l}" class="${cls(l === myLaps, winLaps.includes(l))}">${l}${pill(laps.get(l))}</button>`).join('')}</div>
        ${!r.locked && (winTrack.length > 1 || winLaps.length > 1) ? '<div class="race-tie">Tied votes are decided at random when the votes lock.</div>' : ''}`;
  }

  /** Lobby: the start countdown, big (public rooms, or most drivers ready). */
  private timer(r: RaceView | null): string {
    if (r?.auto && r.phase === 'lobby' && r.loadingTrack) {
      const done = r.loadingTrack.filter((s) => r.loaded.includes(s)).length;
      return `<div class="race-timer loading"><span>Loading ${esc(this.o.trackName)}</span><b>${done}/${r.loadingTrack.length}</b></div>`;
    }
    const s = r?.phase === 'lobby' && (r.auto || r.quorumAt != null) ? this.secs(r) : null;
    return s === null ? '' : `<div class="race-timer${s <= 5 ? ' soon' : ''}"><span>Race starts in</span><b data-secs>${s}</b></div>`;
  }

  /** The room inside the menu: invite on the left (code, share, copy), the race on the right (laps, drivers, ready). */
  private homeRoom(r: RaceView | null, load: number | null): string {
    const you = this.client.you, host = !!r && you !== null && r.host === you;
    const room = esc(this.client.room);
    const copied = (w: 'link' | 'code') => this.copiedWhat === w && Date.now() - this.copied < 1800;
    const share = typeof navigator.share === 'function';
    const present = this.roster.filter((p) => p.connected);
    const allReady = !!r && present.length > 0 && present.every((p) => r.ready.includes(p.slot));
    const meReady = !!r && you !== null && r.ready.includes(you);
    const loading = load !== null ? `<button class="home-cta race-loading" disabled style="--load:${load}%">Loading ${load}%</button>` : '';
    const failed = this.client.status === 'failed';
    // Before the server answers, the room is drawn from what we know (we host a room we created, laps default to 3,
    // we are its one driver), so the page never waits on the connection; controls unlock once it is live.
    const down = this.client.status === 'reconnecting';
    const live = !!r && !down;
    const laps = r?.laps ?? 3;
    const auto = this.auto;
    const hosting = !auto && (r ? host : !!this.o.created);
    // Until the room answers, laps and drivers are loading placeholders (nothing guessed).
    const drivers = r ? `${present.map((p) => this.driverRow(r, p, you)).join('')}${present.length < 2 ? `
          <li class="empty"><span>${auto ? this.waitingRow(r) : 'Waiting for friends to join...'}</span></li>` : ''}`
      : '<li class="skel"><i></i><span></span></li>';
    const race = `
        ${auto ? '' : `<div class="race-label">LAPS${r ? '' : ' <span class="race-spin"></span>'}</div>`}${auto ? '' : !r
          ? `<div class="race-laps skel">${RACE_LAPS.map(() => '<span></span>').join('')}</div>`
          : hosting
          ? `<div class="race-laps">${RACE_LAPS.map((n) => `<button data-laps="${n}" class="${n === laps ? 'on' : ''}">${n}</button>`).join('')}</div>`
          : `<div class="race-laps-fixed">${laps} lap${laps === 1 ? '' : 's'}</div>`}
        <div class="race-label">DRIVERS${r ? ` ${present.length}` : ' <span class="race-spin"></span>'}</div>
        <ol class="race-drivers">${drivers}
        </ol>${this.timer(r)}${auto ? this.ratingCta('room') : ''}
        <div class="race-actions">
          ${loading || `<button class="home-cta ${meReady ? 'ghost' : ''}" data-act="ready" ${live ? '' : 'disabled'}>${meReady ? 'Not ready' : 'Ready'}</button>`}
          ${hosting ? `<button class="home-cta" data-act="start" ${allReady && live && !r?.updating ? '' : 'disabled'}>Start race</button>` : ''}
        </div>
        ${failed && this.client.errorCode === 'sign_in' ? `<div class="race-actions"><button type="button" class="home-cta home-google" data-act="rate-signin">Sign in</button></div>` : ''}
        <div class="race-hint${failed ? ' bad' : ''}">${failed ? esc(this.client.error ?? 'Could not reach the room')
          : down ? 'Connection lost. Reconnecting to the room...'
          : !live ? 'Connecting to the room...'
          : r.updating ? UPDATING
          : load !== null ? 'The game is loading. Ready unlocks when it is done.'
          : r.quorumAt != null ? this.quorumHint(r)
          : auto ? this.autoHint(r, present.length, allReady)
          : host ? (allReady ? 'Everyone is ready.' : present.length < 2 ? 'Invite a friend, or start alone once you are ready.' : 'Start unlocks when everyone is ready.')
          : 'The host starts the race once everyone is ready, or it starts soon after most are.'}</div>`;
    return `
      <div class="home-bar"><button class="home-back" data-act="leave">&larr; Leave room</button><span>Multiplayer &middot; race room</span></div>${this.noticeHtml()}
      <div class="home-mp-cards">
        <div class="home-card home-invite${auto ? ' home-invite-public' : ''}">
          ${auto && r ? `<h3>Next race</h3>${this.votes(r)}<div class="race-label">INVITE FRIENDS</div>` : `<h3>${auto ? 'Public race' : 'Invite friends'}</h3>
          <p>${auto ? 'Anyone on Quick play can join. Friends can use the link or the code too.' : 'Send them the link. Or they can type the code under Multiplayer &rarr; Join a race.'}</p>`}
          <button class="home-room-code" data-act="copy-code" aria-label="Copy the race code">${room}<small>${copied('code') ? 'Code copied' : 'Click to copy'}</small></button>
          <div class="home-room-share">
            ${share ? '<button class="home-cta" data-act="share">Share invite</button>' : ''}
            <button class="home-cta${share ? ' ghost' : ''}" data-act="copy">${copied('link') ? 'Link copied' : 'Copy invite link'}</button>
          </div>
        </div>
        <div class="home-card home-room-race">
          <h3>${esc(this.o.trackName)}</h3><p>${this.client.info?.contact === false ? 'No contact' : 'Car contact on'}${auto && r ? ` &middot; ${laps} lap${laps === 1 ? '' : 's'}` : ''} ${rateTag(auto)}</p>
          ${race}
        </div>
      </div>`;
  }

  /** A driver in the room list: their car's colour, their name (ours can be changed), host tag and state. */
  private driverRow(r: RaceView, p: RosterEntry, you: number | null): string {
    const me = p.slot === you, edit = me ? this.renaming : null;
    const name = edit
      ? `<form class="race-rename"><input class="name-input" maxlength="16" autocomplete="off" spellcheck="false" aria-label="Your name" value="${esc(edit.draft)}" />
              <button type="submit">Save</button><button type="button" data-act="rename-cancel">Cancel</button>
              ${edit.error ? `<small class="name-error">${esc(edit.error)}</small>` : ''}</form>`
      : `<span><bdi>${esc(me && this.savedName ? this.savedName : p.name)}</bdi>${ratingChip(p)}${p.slot === r.host ? ' <em>HOST</em>' : ''}${me && this.o.rename ? ' <button class="race-rename-btn" data-act="rename">Change name</button>' : ''}</span>`;
    return `
          <li class="${me ? 'you' : ''}" style="--car:${slotColor(p.slot)}"><i></i>${name}
            ${edit ? '' : driverState(r, p.slot, me ? this.loadShown === null : undefined)}</li>`;
  }

  /** Draws the room now, even mid-edit (opening the name form, showing its error), and focuses the form. */
  private redraw(): void {
    if (this.home) this.home.mount.innerHTML = this.homeRoom(this.shown, this.loadShown);
    else if (this.shown) this.render(this.shown);
    const input = (this.home?.mount ?? this.page).querySelector<HTMLInputElement>('.race-rename input');
    input?.focus();
    input?.select();
  }

  private endRename(): void {
    this.renaming = null;
    this.dirty = true; // the next update draws the list again
  }

  /** Our new name, shown on our row right after saving (the server's copy follows when we rejoin). */
  private savedName: string | null = null;

  private async saveName(form: HTMLFormElement): Promise<void> {
    const input = form.querySelector('input'), rename = this.o.rename;
    if (!input || !rename || !this.renaming) return;
    form.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    const draft = input.value;
    const error = await rename(draft);
    if (!this.renaming) return; // cancelled, or the race started meanwhile
    if (error) { this.renaming = { error, draft }; this.redraw(); return; }
    this.savedName = draft.trim(); // shown at once; the room confirms it when we rejoin
    this.endRename();
    this.o.tracker?.renamed();
    this.client.refreshName(); // rejoin so the room picks up the new name
  }

  private connecting(load: number): string {
    return `
      <div class="race-card">
        <div class="race-head"><span class="mode-title">RACE ROOM</span><span class="race-code">${esc(this.client.room)}</span></div>
        <div class="race-track">${esc(this.o.trackName)}</div>
        <div class="race-hint">${this.client.status === 'failed' ? esc(this.client.error ?? 'Could not reach the room') : 'Connecting to the room...'}</div>
        <div class="race-actions"><button class="home-cta race-loading" disabled style="--load:${load}%">Loading ${load}%</button></div>
        <div class="race-foot"><button data-act="copy">${Date.now() - this.copied < 1500 ? 'Link copied' : 'Copy invite link'}</button><button data-act="leave">Leave</button></div>
      </div>`;
  }

  private results(r: RaceView, host: boolean): string {
    const winner = r.standings.find((s) => s.finished)?.totalMs ?? null;
    const you = this.client.you, again = you !== null && r.ready.includes(you);
    const present = this.roster.filter((p) => p.connected), want = present.filter((p) => r.ready.includes(p.slot)).length;
    const s = this.secs(r);
    // Votes to race again, and (public rooms) the countdown back to the room, which keeps running either way.
    const votes = present.length > 1 && want ? `${want} of ${present.length} want to race again. It starts once everyone does, or soon after most do.`
      : !r.auto && !host ? 'Or wait for the host to go back to the room.' : '';
    const note = [votes, s !== null ? `Back to the room in <span data-secs>${s}</span>s.` : ''].filter(Boolean).join(' ');
    const rated = this.client.ratings.size > 0;
    return `
      <div class="race-card">${this.noticeHtml()}
        <div class="race-head"><span class="mode-title">RESULTS</span><span class="race-code">${r.laps} LAP${r.laps === 1 ? '' : 'S'}</span></div>
        <div class="race-track">${esc(this.o.trackName)}</div>${this.myRating(r)}
        <table class="race-results"><thead><tr><th></th><th>Driver</th><th>Time</th><th>Best lap</th>${rated ? '<th>Rating</th>' : ''}</tr></thead><tbody>
        ${r.standings.map((s) => `<tr class="${s.slot === this.client.you ? 'you' : ''}" style="--car:${slotColor(s.slot)}">
          <td>${s.dnf ? 'DNF' : `P${s.pos}`}</td><td><i></i><bdi>${esc(this.name(s.slot))}</bdi></td>
          <td>${s.dnf ? `${s.laps} lap${s.laps === 1 ? '' : 's'}` : s.pos === 1 || winner === null ? raceTime(s.totalMs) : `+${((s.totalMs! - winner) / 1000).toFixed(3)}`}${penalty(s)}</td>
          <td>${raceTime(s.bestLapMs)}</td>${rated ? `<td>${ratingDelta(this.changeAt(s.slot))}</td>` : ''}</tr>`).join('')}
        </tbody></table>${r.auto ? this.ratingCta('results') : ''}
        <div class="race-actions">
          <button class="home-cta ${again ? 'ghost' : ''}" data-act="again" ${r.updating || this.loadShown !== null ? 'disabled' : ''}>${again ? 'Cancel race again' : 'Race again'}</button>
          ${host ? '<button class="home-cta ghost" data-act="lobby">Back to the room</button>' : ''}
        </div>
        <div class="race-hint">${r.updating ? UPDATING : r.quorumAt != null ? this.quorumHint(r) : note}</div>
      </div>`;
  }

  private towerHtml(r: RaceView): string {
    const leader = Math.max(0, ...r.standings.map((s) => s.laps));
    const lap = Math.min(r.laps, leader + 1);
    return `<div class="board-head"><span class="board-title">RACE<i class="board-live" title="Live"></i></span><span>LAP ${r.phase === 'countdown' ? '-' : lap}/${r.laps}</span></div>
      <ol class="board-list">${r.standings.map((s) => `
      <li data-slot="${s.slot}" class="${s.slot === this.client.you ? 'me' : ''}${s.dnf ? ' out' : ''}" style="--car:${slotColor(s.slot)}"><b>${s.dnf ? 'OUT' : s.pos}</b><i class="dot"></i>
        <span class="nm">${esc(this.name(s.slot))}${ratingChip(this.entry(s.slot), true)}</span><span>${s.finished ? raceTime(s.totalMs) : s.laps < leader ? `+${leader - s.laps} lap${leader - s.laps === 1 ? '' : 's'}` : ''}${penalty(s)}</span></li>`).join('')}${this.roster
        .filter((p) => p.connected && !r.racers.includes(p.slot)).map((p) => `
      <li class="wait${p.slot === this.client.you ? ' me' : ''}" style="--car:${slotColor(p.slot)}"><b>-</b><i class="dot"></i>
        <span class="nm">${esc(this.name(p.slot))}</span><span>NEXT RACE</span></li>`).join('')}</ol>
      ${this.towerFoot(r)}`;
  }

  /** Time left once the limit is near (the restart vote lives in the room box). */
  private towerFoot(r: RaceView): string {
    const left = r.endsAt !== null && r.phase === 'racing' ? r.endsAt - this.client.serverNow() : Infinity;
    return left < 120_000 ? `<div class="race-limit">Race ends in ${Math.max(0, Math.floor(left / 60000))}:${String(Math.max(0, Math.floor(left / 1000) % 60)).padStart(2, '0')}</div>` : '';
  }

  private updateLights(r: RaceView | null): void {
    const waiting = !!r && r.phase === 'countdown' && r.lightsAt === null;
    this.wait.classList.toggle('hidden', !waiting);
    if (waiting) {
      const n = r!.waiting.length, text = n ? `Waiting for ${n} driver${n === 1 ? '' : 's'} to reach the grid...` : 'Lights coming up...';
      if (this.wait.textContent !== tr(text)) this.wait.textContent = tr(text); // compared as shown (translated)
    }
    const on = !!r && r.lightsAt !== null && r.goAt !== null && (r.phase === 'countdown' || (r.phase === 'racing' && this.client.serverNow() - r.goAt! < 1500));
    this.lights.classList.toggle('hidden', !on);
    if (!on || !r) return;
    const t = this.client.serverNow();
    const lit = t >= r.goAt! ? 0 : t < r.lightsAt! ? 0 : Math.min(5, Math.floor((t - r.lightsAt!) / 1000) + 1);
    if (t < r.goAt!) { if (lit > Math.max(0, this.lit)) this.sound('light'); this.lit = lit; }
    else if (this.lit > 0) { this.sound('go'); this.lit = -1; }
    this.lights.classList.toggle('go', t >= r.goAt!);
    this.lights.querySelectorAll('i').forEach((el, k) => el.classList.toggle('on', k < lit));
  }

  private onClick(e: MouseEvent): void {
    const t = e.target as HTMLElement;
    const r = this.client.race;
    const laps = t.closest<HTMLElement>('[data-laps]')?.dataset.laps;
    const tr = this.o.tracker;
    if (laps) { tr?.action('mp_laps_set', { laps: Number(laps) }); return this.client.act({ type: 'laps', laps: Number(laps) }); }
    const vt = t.closest<HTMLElement>('[data-vote-track]')?.dataset.voteTrack, vl = t.closest<HTMLElement>('[data-vote-laps]')?.dataset.voteLaps;
    if (vt) { tr?.action('mp_vote', { track: vt }); return this.client.act({ type: 'vote', track: vt }); }
    if (vl) { tr?.action('mp_vote', { laps: Number(vl) }); return this.client.act({ type: 'vote', laps: Number(vl) }); }
    const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (act === 'ready') {
      const ready = !(r && this.client.you !== null && r.ready.includes(this.client.you));
      tr?.action('mp_ready', { ready, ready_count: (r?.ready.length ?? 0) + (ready ? 1 : -1) });
      this.client.act({ type: 'ready', ready });
    } else if (act === 'again') {
      const again = !(r && this.client.you !== null && r.ready.includes(this.client.you));
      tr?.action('mp_race_again', { again });
      this.client.act({ type: 'ready', ready: again });
    } else if (act === 'start') { tr?.action('mp_start_clicked', { laps: r?.laps ?? null }); this.client.act({ type: 'start' }); }
    else if (act === 'lobby') { tr?.action('mp_back_to_room_clicked'); this.client.act({ type: 'lobby' }); }
    else if (act === 'leave') { tr?.left(); this.o.onLeave(); }
    else if (act === 'rate-signin') { e.stopPropagation(); track('rating_signin_clicked', { from: this.client.race?.phase === 'results' ? 'mp_results' : t.closest('.rate-nudge') ? 'mp_nudge' : 'mp_room' }); this.o.signIn?.(); }
    else if (act === 'nudge-close') {
      if (t.closest('.modal') && !t.closest('[data-act=nudge-close]:not(.modal-backdrop)')) return; // a click inside the box
      track('signin_nudge_closed', { races: this.client.you === null ? null : this.entry(this.client.you)?.races ?? null });
      this.nudgeOff = true;
      this.dirty = true;
    }
    else if (act === 'notice') this.roomNotice?.open();
    else if (act === 'notice-x') this.roomNotice?.close();
    else if (act === 'rename') {
      this.renaming = { error: null, draft: this.roster.find((p) => p.slot === this.client.you)?.name ?? '' };
      this.redraw();
    } else if (act === 'rename-cancel') this.endRename();
    else if (act === 'copy' || act === 'copy-code') {
      const what = act === 'copy' ? 'link' : 'code';
      if (tr) tr.action('mp_invite_shared', { how: what, from: 'room' }); else track('mp_invite_shared', { how: what, room: this.client.room });
      void copyText(what === 'link' ? this.o.link() : this.client.room).then((ok) => {
        if (!ok) return;
        Object.assign(this, { copied: Date.now(), copiedWhat: what, dirty: true });
        if (!this.home) { if (r) this.render(r); else this.loadShown = -1; }
        setTimeout(() => { this.dirty = true; }, 1900); // back to the plain label
      });
    } else if (act === 'share') {
      if (tr) tr.action('mp_invite_shared', { how: 'share', from: 'room' }); else track('mp_invite_shared', { how: 'share', room: this.client.room });
      void navigator.share({ title: 'FormulaZero race', text: `Race me on FormulaZero. Code ${this.client.room}`, url: this.o.link() }).catch(() => {});
    }
  }
}

/** Track-limits time penalty tag (already in the time shown). */
const penalty = (s: Standing): string => s.penaltyMs
  ? ` <em class="race-pen" title="Track limits: ${s.strikes} strikes">+${s.penaltyMs / 1000}s</em>` : '';

/** New rating and the change, coloured: "1532 +16". */
const ratingDelta = (c: { before: number; after: number; placement?: number } | undefined): string => {
  if (!c) return '';
  const d = c.after - c.before;
  if (c.placement !== undefined) return `<span class="rt-d">Placing ${c.placement}/${PLACEMENT}</span>`;
  return `${c.after} <span class="rt-d ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d > 0 ? '+' : ''}${d}</span>`;
};
