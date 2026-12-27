// Multiplayer analytics: follows the room as the server reports it (joins, reconnects, race starts and results) so
// each step of the funnel is one event per player. Buttons pressed in the room are tracked where they are handled.
import type { RaceView } from '@fz/net/messages';
import { track, trackExit } from '../analytics';
import type { MpClient } from './client';

/** How the player reached the room: created it, typed its code, or opened an invite link. */
export type MpVia = 'create' | 'join' | 'invite' | 'online' | 'track_vote';

export class MpTracker {
  private opened = performance.now();
  private joinedAt = 0;
  private joined = false;
  private downAt = 0;
  private failed = false;
  private phase: RaceView['phase'] | null = null;
  private countdownAt = 0;
  private lightsSeen = false;
  private races = 0;
  /** The race about to start was called by most drivers being ready (not everyone). */
  private quorum = false;
  /** The rating change already reported, so each race's result goes out once. */
  private ratedFor: unknown = null;
  /** A rename rejoins the room on purpose: that drop is not a reconnect. */
  private renaming = false;

  constructor(private client: MpClient, private ctx: { track: string; via: MpVia }) {
    // Closing the tab mid-room: sent as a beacon, which survives the unload.
    addEventListener('pagehide', () => { if (this.joined && !this.client.moving) trackExit('mp_left_room', { ...this.base(), how: 'closed', in_room_s: this.inRoomS() }); });
  }

  /** Room, track and how they got here: on every event. */
  base(): Record<string, unknown> {
    const r = this.client.race;
    return { room: this.client.room, track: this.ctx.track, via: this.ctx.via, players: this.players(), phase: r?.phase ?? null };
  }

  /** A button in the room (ready, laps, start, restart vote, back to the room). */
  action(event: string, props: Record<string, unknown> = {}): void { track(event, { ...this.base(), ...props }); }

  /** The player left with the Leave button, or the HUD home button (the page then navigates away). */
  left(how: 'button' | 'home' = 'button'): void { trackExit('mp_left_room', { ...this.base(), how, in_room_s: this.inRoomS() }); this.joined = false; }

  /** We saved a new name; the room rejoins to pick it up. */
  renamed(): void { this.renaming = true; track('mp_name_changed', this.base()); }

  /** Our game finished loading in the background. */
  loaded(): void { track('mp_game_loaded', { ...this.base(), load_ms: Math.round(performance.now() - this.opened) }); }

  /** On every change the client reports. */
  observe(): void {
    const c = this.client;
    if (c.status === 'failed' && !this.failed) {
      this.failed = true;
      track('mp_connection_failed', { ...this.base(), error: c.error, code: c.errorCode, joined: this.joined });
      if (c.errorCode === 'idle') track('mp_removed_idle', { ...this.base(), in_room_s: this.inRoomS(), races: this.races });
      if (c.errorCode === 'sign_in') track('mp_sign_in_required', this.base());
    }
    if (c.status === 'reconnecting' && this.joined && !this.downAt) this.downAt = performance.now();
    if (c.status === 'live' && c.you !== null && c.race) {
      if (!this.joined) {
        this.joined = true;
        this.joinedAt = performance.now();
        track('mp_room_joined', { ...this.base(), join_ms: Math.round(this.joinedAt - this.opened), host: c.race.host === c.you, contact: c.info?.contact ?? null });
      } else if (this.downAt) {
        if (!this.renaming) track('mp_reconnected', { ...this.base(), down_ms: Math.round(performance.now() - this.downAt) });
        this.downAt = 0;
        this.renaming = false;
      }
    }
    const r = c.race;
    if (!r) return;
    const racing = c.you !== null && r.racers.includes(c.you);
    // Whether the race about to start was called by most drivers (not everyone) being ready.
    if (r.phase === 'lobby' || r.phase === 'results') this.quorum = r.quorumAt != null && r.ready.length < this.players();
    // Our rating change for the race just rated (public rooms), by user: a slot can change hands.
    const me = c.you !== null ? c.roster.find((p) => p.slot === c.you) : undefined;
    const mine = me ? c.ratings.get(me.userId) : undefined;
    if (mine && mine !== this.ratedFor) {
      this.ratedFor = mine;
      track('mp_race_rated', { ...this.base(), before: mine.before, after: mine.after, delta: mine.after - mine.before, placement: mine.placement ?? null, guest: !!me?.guest });
    }
    if (r.phase !== this.phase) {
      const from = this.phase;
      this.phase = r.phase;
      if (r.phase === 'countdown') {
        this.countdownAt = performance.now();
        this.lightsSeen = false;
        this.races++;
        track('mp_race_started', {
          ...this.base(), laps: r.laps, racers: r.racers.length, racing, restart: from === 'countdown' || from === 'racing', race_no: this.races,
          auto: !!r.auto, quorum: this.quorum && r.racers.length < this.players(), left_out: Math.max(0, this.players() - r.racers.length),
        });
        this.quorum = false;
      } else if (r.phase === 'results' && racing) {
        const me = r.standings.find((s) => s.slot === c.you);
        const finished = r.standings.filter((s) => s.finished).length;
        track('mp_race_finished', {
          ...this.base(), laps: r.laps, racers: r.racers.length, finishers: finished, position: me?.finished ? me.pos : null,
          status: me?.finished ? 'finished' : 'dnf', laps_done: me?.laps ?? 0, total_ms: me?.totalMs ?? null, best_lap_ms: me?.bestLapMs ?? null,
          won: !!me?.finished && me.pos === 1,
        });
      } else if (r.phase === 'lobby' && from === 'results') track('mp_back_in_room', this.base());
    }
    // Start pressed to lights: how long the grid waited for everyone's game.
    if (r.phase === 'countdown' && r.lightsAt !== null && !this.lightsSeen && this.countdownAt) {
      this.lightsSeen = true;
      track('mp_grid_ready', { ...this.base(), wait_ms: Math.round(performance.now() - this.countdownAt), racers: r.racers.length });
    }
  }

  private players(): number { return this.client.roster.filter((p) => p.connected).length; }
  private inRoomS(): number { return this.joinedAt ? Math.round((performance.now() - this.joinedAt) / 1000) : 0; }
}
