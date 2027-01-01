// A multiplayer session in the game: the server connection, own-car uplink, other cars and the room badge.
import { copyText } from '../copyLink';
import { publicOrigin } from '../patch';
import { viewHeight, viewWidth } from '../viewSize';
import type { Banners } from '../banners';
import type * as THREE from 'three';
import type { Car, CarState } from '@fz/sim/car';
import { Wake } from '@fz/sim/race/wake';
import { TowMeter } from '../towMeter';
import type { CarParams } from '@fz/sim/params';
import { SendPacer, snapshotOf } from '@fz/net/uplink';
import type { OtherCar } from '@fz/sim/contact';
import { MpClient } from './client';
import { RemoteCars } from './remoteCars';
import { RaceUi, raceTime } from './raceUi';
import { MpTracker, type MpVia } from './tracker';
import { ICONS } from '../icons';

/**
 * The room before the game has loaded: connection and room page, opened as soon as the room is known so players can
 * gather and invite while the track loads behind. `loading` is the load progress (0-1), null once loaded.
 */
export class Lobby {
  readonly client: MpClient;
  readonly race: RaceUi;
  /** Called on every room change; the session takes it over once the game is up. */
  onChange: () => void = () => this.race.update();
  private timer: number;
  /** Analytics for this room (see tracker.ts). */
  readonly tracker: MpTracker;

  constructor(readonly room: string, readonly track: string, token: () => Promise<string | null>, contact: boolean, trackName: string,
    onLeave: () => void, loading: () => number | null, home: { mount: HTMLElement; close: () => void; open: () => void } | null = null, created = false,
    rename?: (name: string) => Promise<string | null>, via: MpVia = 'invite', pub = false, signIn?: () => void) {
    this.client = new MpClient(room, track, token, () => { this.tracker.observe(); this.onChange(); }, contact, pub);
    this.tracker = new MpTracker(this.client, { track, via });
    this.race = new RaceUi(document.getElementById('hud')!, this.client, { trackName, link: () => this.link(), onLeave, loading, home, created, rename, tracker: this.tracker, signIn });
    // Until the game loop runs: keep the room page and its load progress current.
    this.timer = window.setInterval(() => {
      this.race.update();
      if (loading() === null) { this.client.markLoaded(); this.tracker.loaded(); window.clearInterval(this.timer); }
    }, 250);
  }

  /** Shareable link to this room on this track. */
  link(): string {
    const u = new URL('/', publicOrigin());
    u.searchParams.set('map', this.track);
    u.searchParams.set('room', this.room);
    return u.toString();
  }
}

export interface MpSessionOptions {
  lobby: Lobby;
  scene: THREE.Scene;
  params: CarParams;
  /** Our own car. */
  car: Car;
  hud: HTMLElement;
  banners: Banners;
  onLeave: () => void;
  /** The server gave us a grid box (first join only; a reconnect keeps driving). */
  onSlot: (slot: number) => void;
  /** Track surface height, to keep remote cars on the road. */
  ground?: { height(x: number, z: number): number };
  /** The race lights sequence began: put the car in the grid box drawn for this race (see gridBox). */
  onGrid: () => void;
}

/** After a respawn the car is a ghost this long, and longer while another car is this close. */
const RESPAWN_GHOST_MS = 1500;
/** After crossing the finish line, the car runs on this long before the camera moves to the racers still out, ms. */
const FINISH_WATCH_MS = 3000;
const CLEAR_M = 8;
/** Round trip to another car (over its direct link, else the server) above this makes our car a ghost, until it falls
 * below LAGGY_OFF_MS. Not the server ping: friends far from the server often race over a fast direct link. */
const LAGGY_ON_MS = 400;
const LAGGY_OFF_MS = 300;
/** Once our car is a ghost it stays one at least this long, so it never flickers for others. */
const GHOST_HOLD_MS = 1000;

export class MpSession {
  readonly client: MpClient;
  private remotes: RemoteCars;
  /** Right-hand column: the room box, then the race standings. */
  private col: HTMLElement;
  private badge: HTMLElement;
  private copiedAt = 0;
  private wake: Wake;
  private meter: TowMeter;
  private towShown = false;
  private running = false;
  private pacer = new SendPacer();
  private respawned = false;
  private placed: number | null = null;
  readonly race: RaceUi;
  private lastPhase: string | null = null;
  private respawnAt = -Infinity;
  /** Our car passes through others (and they through us) right now. */
  ghost = false;
  /** Why our car is a ghost, for the room badge. */
  ghostWhy: string | null = null;
  private ghostUntil = 0;
  private laggy = false;
  /** Frames to wait after taking the grid before telling the server we are on it (-1: nothing to send). */
  private gridDue = -1;
  /** Watching a race we joined too late for: the car we follow, and the box that says so. */
  private watchSlot: number | null = null;
  private watchEl: HTMLElement;
  /** Just finished: the result, then a countdown into watching the others. */
  private finishEl: HTMLElement;
  private finishShown = '';
  private watchShown = '';
  /** Racers we can follow this frame (set by watchState, once a frame). */
  private watchList: number[] = [];
  /** Said who we watch since watching began (a banner that fades, so a late joiner knows why they cannot drive). */
  private announced = false;
  /** When we saw our own finish this race (goAt), ms on our clock. */
  private finished: { goAt: number | null; at: number; on: boolean } | null = null;

  constructor(private o: MpSessionOptions) {
    this.wake = new Wake(o.car);
    this.meter = new TowMeter(o.hud);
    this.remotes = new RemoteCars(o.scene, o.params, o.hud, o.ground);
    this.client = o.lobby.client;
    this.race = o.lobby.race;
    this.col = document.createElement('div');
    this.col.className = 'mp-col';
    this.badge = document.createElement('div');
    this.badge.className = 'panel mp-badge';
    this.col.append(this.badge, this.race.standings);
    this.watchEl = document.createElement('div');
    this.watchEl.className = 'panel mp-watch hidden';
    this.finishEl = document.createElement('div');
    this.finishEl.className = 'panel mp-finish hidden';
    o.hud.append(this.col, this.watchEl, this.finishEl);
    this.badge.addEventListener('click', (e) => this.onClick(e));
    // pointerup, not click: phones may not send a click while the touch controls hold other fingers.
    this.watchEl.addEventListener('pointerup', (e) => {
      const d = (e.target as HTMLElement).closest<HTMLElement>('[data-watch]')?.dataset.watch;
      if (d === 'again') this.raceAgain();
      else if (d === 'leave') { this.o.lobby.tracker.left(); this.o.onLeave(); }
      else if (d) this.watchNext(d === 'prev' ? -1 : 1);
    });
    // Standings rows: watch that driver.
    this.race.standings.addEventListener('pointerup', (e) => {
      const slot = (e.target as HTMLElement).closest<HTMLElement>('[data-slot]')?.dataset.slot;
      if (slot !== undefined && this.watching) { this.watchSlot = Number(slot); this.o.lobby.tracker.action('mp_watch_switched', { how: 'standings' }); }
    });
    o.lobby.onChange = () => this.render();
    this.render();
  }

  /** The car jumped (reset, rewind): the next state says so, so the server does not flag a teleport. */
  noteRespawn(): void { this.wake.clear(); this.respawned = true; this.respawnAt = performance.now(); }
  /** The car was placed in its own grid box: a jump for the server's checks, but no ghosting (nobody is there). */
  noteGridPlacement(): void { this.respawned = true; }

  /** Track limits this race: strikes that stood, the server's count when the pending one was sent, and whether one is pending. */
  private lim = { goAt: null as number | null, stood: 0, base: 0, pending: false };

  /** We can be given a strike: racing, still running, and the server counts them. */
  private canStrike(): boolean {
    const r = this.client.race;
    if (!r || r.phase !== 'racing' || !this.racing || this.holdCar || !this.client.info?.limits) return false;
    if (this.lim.goAt !== r.goAt) this.lim = { goAt: r.goAt, stood: 0, base: 0, pending: false };
    return !this.ownStanding()?.finished;
  }

  private ownStanding() { return this.client.race?.standings.find((x) => x.slot === this.client.you); }

  /** Off the track long enough, or leaning on a barrier: the strike goes to the server now (a cut at the finish still counts). */
  limitsBreach(): boolean {
    if (this.lim.pending || !this.canStrike()) return false;
    this.lim.base = this.ownStanding()?.strikes ?? 0;
    this.lim.pending = true;
    this.client.act({ type: 'limits' });
    return true;
  }

  /** The server charges corner cuts. */
  get chargesCuts(): boolean { return !!this.client.info?.cuts; }

  /** The pending strike stands (back on track at speed, or reset mid-cut): this race's count, 0 if none was pending. `cut`: charged at once. */
  limitsStand(cut = false): number {
    if (!this.lim.pending) return 0;
    this.lim.pending = false;
    if (cut) this.client.act({ type: 'limits', cut: true });
    // The server's count survives a reload; ours covers strikes it has not echoed yet.
    return this.lim.stood = Math.max(this.lim.stood, this.lim.base) + 1;
  }

  /** The pending strike was a spin or a trip through the gravel: the server takes it back. */
  limitsCancel(): void {
    if (!this.lim.pending) return;
    this.lim.pending = false;
    this.client.act({ type: 'limits', cancel: true });
  }

  /** The race phase, or null before the room told us. */
  get phase() { return this.client.race?.phase ?? null; }
  /** We are in the current race (not watching it). */
  get racing(): boolean { const r = this.client.race; return !!r && this.client.you !== null && r.racers.includes(this.client.you); }
  /** The car waits: on the room page and results, during the lights, and while watching someone else's race. */
  get holdCar(): boolean {
    const r = this.client.race;
    if (!r) return true;
    if (r.phase === 'lobby' || r.phase === 'results') return true;
    if (!this.racing) return true;
    return r.phase === 'countdown' || this.client.serverNow() < r.goAt! || this.doneRacing;
  }

  /** Our grid box in the race under way (drawn each race), or null outside one (the seat's box then). */
  get gridBox(): number | null {
    const r = this.client.race, i = r && this.client.you !== null ? r.racers.indexOf(this.client.you) : -1;
    return r && i >= 0 && (r.phase === 'countdown' || r.phase === 'racing') ? r.boxes[i] ?? null : null;
  }

  /** Watching: joined after the start (we race the next one), or finished while others still run. */
  get watching(): boolean {
    const r = this.client.race;
    return !!r && this.client.you !== null && (r.phase === 'countdown' || r.phase === 'racing') && (!this.racing || this.doneRacing);
  }

  /**
   * We finished this race and someone was still running: we watch until the results. Once on it stays on (a dropped
   * packet or the last car finishing does not bring our parked car back onto the track).
   */
  get doneRacing(): boolean {
    const r = this.client.race;
    if (!r || r.phase !== 'racing' || !this.racing || !this.ownStanding()?.finished) return false;
    if (this.finished?.goAt !== r.goAt) this.finished = { goAt: r.goAt, at: performance.now(), on: false };
    if (!this.finished.on && performance.now() - this.finished.at > FINISH_WATCH_MS && this.stillOut().length > 0) {
      this.finished.on = true;
      this.o.lobby.tracker.action('mp_spectate_started', { after_finish: true, position: this.ownStanding()?.pos ?? null });
    }
    return this.finished.on;
  }

  /** Racers still out (not finished, not retired) whose car we can see, in race order. */
  private stillOut(): number[] {
    const r = this.client.race;
    if (!r) return [];
    const order = r.standings.length ? r.standings.filter((s) => !s.dnf && !s.finished).map((s) => s.slot) : r.racers;
    return order.filter((s) => s !== this.client.you && this.remotes.stateOf(s) !== null);
  }

  /** Racers we can follow now, in race order: those still running first. */
  private watchable(): number[] {
    const r = this.client.race;
    if (!r) return [];
    const run = this.stillOut();
    if (run.length) return run;
    const order = r.standings.length ? r.standings.filter((s) => !s.dnf).map((s) => s.slot) : r.racers;
    return order.filter((s) => s !== this.client.you && this.remotes.stateOf(s) !== null);
  }

  /** The car to follow with the camera while watching (the leader until we pick another), or null. */
  watchState(): CarState | null {
    if (!this.watching) { this.watchSlot = null; this.watchList = []; return null; }
    const list = this.watchList = this.watchable();
    if (this.watchSlot === null || !list.includes(this.watchSlot)) this.watchSlot = list[0] ?? null;
    return this.watchSlot === null ? null : this.remotes.stateOf(this.watchSlot);
  }

  /** Follow the next (1) or previous (-1) racer. */
  watchNext(dir: 1 | -1): void {
    const list = this.watchable();
    if (!list.length) return;
    const i = this.watchSlot === null ? -1 : list.indexOf(this.watchSlot);
    this.watchSlot = list[(i + dir + list.length) % list.length];
    this.o.lobby.tracker.action('mp_watch_switched', { how: 'button' });
  }

  /** Cars collide in this room (the creator's choice). */
  get contact(): boolean { return this.client.info?.contact ?? false; }

  /** The cars our car can hit this frame, or null when contact is off or our car is a ghost. */
  contactCars(): OtherCar[] | null { return this.contact && !this.ghost ? this.remotes.contactCars : null; }

  /** Once a frame, before the physics. `running`: our car is not paused (the race goes on either way). */
  clock(_dt: number, running: boolean): void { this.running = running; }

  /** One physics step, after our car's own: its slipstream. */
  step(dt: number, _wall: number, lost: number): void { this.wake.step(dt, lost); }

  /** In a slipstream, or still quicker from one: our car does not recharge with the foot down now (main.ts). */
  get fighting(): boolean { return this.wake.fighting; }

  /** Nothing to save the battery for after this lap. */
  get lastLap(): boolean {
    const r = this.client.race;
    return !!r && r.phase === 'racing' && this.racing && (this.ownStanding()?.laps ?? 0) >= r.laps - 1;
  }

  /** Whose slipstream we can be in: racers still running, while we race and are no ghost. */
  private drawTow(): void {
    const r = this.client.race, done = (slot: number) => !r!.racers.includes(slot) || r!.standings.some((s) => s.slot === slot && (s.finished || s.dnf));
    if (!r || r.phase !== 'racing' || this.holdCar || this.ownStanding()?.finished) this.wake.clear();
    else this.wake.look(this.ghost ? [] : this.remotes.wakeCars.filter((c) => !done(c.slot)));
    const { share, gain } = this.wake;
    this.towShown = this.towShown ? share > 0.03 || gain > 1 : share > 0.06; // it does not blink at the edge of one
    this.meter.draw(this.towShown, share, gain, this.running);
  }

  /**
   * Once a frame: send our car at the send rate and move the others. `wrongWay`: driving against the lap.
   * `frameAt`: this frame's timestamp (others are drawn exactly at it, as our own car is); `stateAt`: the moment our
   * car's physics state describes (frame time minus the unsimulated remainder), which is what our update is stamped with.
   */
  update(car: CarState, s: number, lap: number, camera: THREE.Camera, wrongWay: boolean, frameAt: number, stateAt: number): void {
    const now = frameAt;
    const crowded = this.remotes.solidCars.some((o) => Math.hypot(o.pos.x - car.pos.x, o.pos.z - car.pos.z) < CLEAR_M);
    // Fresh off a respawn (and until clear of other cars), laggy, or driving the wrong way: pass through.
    if (now - this.respawnAt > RESPAWN_GHOST_MS && !crowded) this.respawnAt = -Infinity;
    const rtt = this.client.clock.synced ? this.client.pathRtt() : 0;
    this.laggy = this.laggy ? rtt > LAGGY_OFF_MS : rtt > LAGGY_ON_MS;
    const why = this.respawnAt > -Infinity ? 'just reset' : this.laggy ? 'high ping' : wrongWay ? 'wrong way' : null;
    if (why) { this.ghostUntil = now + GHOST_HOLD_MS; this.ghostWhy = why; }
    const ghost = now < this.ghostUntil;
    if (ghost !== this.ghost) { this.ghost = ghost; this.render(); }
    // A steady 60 Hz: the next send is due a fixed interval after the last one was due, not after it went out.
    // Watching: our car stays off the track for everyone (a parked car would sit in the racers' way).
    if (this.client.live && !this.watching && this.pacer.due(now)) {
      // Stamped with the moment the state describes, on our own clock: the server and direct receivers map it onto
      // theirs. Our clock sync stays out of it, so its corrections never move our car on other screens.
      this.client.send(snapshotOf(car, s, lap, Math.round(stateAt), this.respawned, this.ghost));
      this.respawned = false;
    }
    this.remotes.update(this.client, camera, viewWidth(), viewHeight(), this.contact, frameAt);
    this.drawTow();
    const phase = this.phase;
    const r = this.client.race;
    if (phase === 'countdown' && this.lastPhase !== 'countdown' && this.racing) { this.o.onGrid(); this.gridDue = 3; }
    // A few frames on the grid (the game is up and drawing): tell the server, which starts the lights once all are.
    if (this.gridDue >= 0 && phase === 'countdown' && r?.waiting.includes(this.client.you ?? -1) && this.gridDue-- === 0) this.client.act({ type: 'grid' });
    if (phase !== 'countdown') this.gridDue = -1;
    this.lastPhase = phase;
    this.race.update();
    this.badge.classList.toggle('hidden', this.race.blocking);
    this.drawWatch();
  }

  /** The watching box: who we follow, arrows to switch, and that we race next. */
  /** Finished, watching: vote to race the next one now (toggles), as Race again does on the results. */
  private raceAgain(): void {
    const r = this.client.race, you = this.client.you;
    if (!r || you === null) return;
    const again = !r.ready.includes(you);
    this.o.lobby.tracker.action('mp_race_again', { again, from: 'spectating' });
    this.client.act({ type: 'ready', ready: again });
  }

  /** Just crossed the line: our result and a countdown into watching (or waiting for the results when nobody is left). */
  private drawFinish(): void {
    const r = this.client.race, me = this.ownStanding();
    const fresh = !!r && r.phase === 'racing' && this.racing && !!me?.finished && !this.doneRacing && !!this.finished;
    this.finishEl.classList.toggle('hidden', !fresh);
    document.body.classList.toggle('mp-finished', fresh);
    if (!fresh) { this.finishShown = ''; return; }
    const left = Math.max(1, Math.ceil((this.finished!.at + FINISH_WATCH_MS - performance.now()) / 1000));
    const out = r!.standings.some((s) => s.slot !== this.client.you && !s.finished && !s.dnf); // by standings: steady through packet gaps
    const next = out ? `Spectating the others in <b>${left}</b>` : 'Waiting for the results';
    const html = `<small>Race complete</small><b class="mp-finish-pos">P${me!.pos}<em> of ${r!.racers.length}</em></b>
      <div class="mp-finish-times"><span>Time <b>${raceTime(me!.totalMs)}</b></span>${me!.bestLapMs !== null ? `<span>Best lap <b>${raceTime(me!.bestLapMs)}</b></span>` : ''}</div>
      ${me!.penaltyMs ? `<div class="mp-finish-pen">Includes +${me!.penaltyMs / 1000} s track limits</div>` : ''}
      <div class="mp-finish-next">${next}</div>`;
    if (html !== this.finishShown) this.finishEl.innerHTML = this.finishShown = html;
  }

  private drawWatch(): void {
    this.drawFinish();
    const on = this.watching && this.watchSlot !== null;
    this.watchEl.classList.toggle('hidden', !on);
    document.body.classList.toggle('mp-watching', on);
    if (!this.watching) this.announced = false;
    if (!on) return;
    const name = this.client.roster.find((p) => p.slot === this.watchSlot)?.name ?? `Car ${this.watchSlot! + 1}`;
    const pos = this.racing ? this.ownStanding()?.pos ?? null : null; // set: we finished in that place
    if (!this.announced) {
      this.announced = true;
      if (pos === null) this.o.banners.show({ id: 'watch', title: `You are watching ${name}`, detail: 'You will join when this race ends', ms: 4500 });
    }
    const many = this.watchList.length > 1;
    const again = pos !== null && this.client.you !== null && !!this.client.race?.ready.includes(this.client.you);
    const key = `${this.watchSlot}|${name}|${many}|${pos}|${again}`;
    if (key === this.watchShown) return;
    this.watchShown = key;
    this.watchEl.innerHTML = `<div class="mp-watch-row">${many ? '<button type="button" data-watch="prev" aria-label="Previous driver">&lsaquo;</button>' : ''}
      <div><small>${pos !== null ? `Finished P${pos} &middot; watching` : 'Watching &middot; you race next'}</small><b>${escapeHtml(name)}</b></div>
      ${many ? '<button type="button" data-watch="next" aria-label="Next driver">&rsaquo;</button>' : ''}</div>${pos !== null ? `
      <div class="mp-watch-acts"><button type="button" class="settings-btn${again ? ' on' : ''}" data-watch="again">${again ? 'Racing again &check;' : 'Race again'}</button><button type="button" class="settings-btn" data-watch="leave">Leave</button></div>` : ''}`;
  }

  /** Other players for the minimap: slot, name, position, colour. */
  minimapCars() { return this.remotes.mapCars; }

  /** Shareable link to this room on this track. */
  link(): string { return this.o.lobby.link(); }

  private render(): void {
    const c = this.client;
    if (c.you !== null && c.you !== this.placed) { this.placed = c.you; this.o.onSlot(c.you); }
    const drivers = c.roster.filter((r) => r.connected).length;
    const state = c.status === 'live' ? `${drivers} driver${drivers === 1 ? '' : 's'}${c.clock.synced ? ` · ${Math.round(c.clock.rtt)} ms` : ''}${c.info ? ` · contact ${c.info.contact ? 'on' : 'off'}` : ''}${this.ghost && this.contact ? ` · you are a ghost (${this.ghostWhy})` : ''}${NET_DEBUG && c.live ? ` · direct ${c.directSlots.length}/${Math.max(0, drivers - 1)}` : ''}${c.netsim ? ` · netsim +${c.netsim.latencyMs * 2} ms, ${Math.round(c.netsim.loss * 100)} % loss` : ''}`
      : c.status === 'failed' ? (c.error ?? 'Disconnected') : c.status === 'reconnecting' ? 'Reconnecting...' : 'Connecting...';
    const copied = performance.now() - this.copiedAt < 1500;
    this.badge.innerHTML = `
      <div class="mp-head"><span class="mode-title">MULTIPLAYER</span><span class="mp-code">${escapeHtml(c.room)}</span></div>
      <div class="mp-state${c.status === 'failed' ? ' bad' : ''}">${state}</div>
      <div class="mp-actions"><button class="settings-btn" data-act="copy">${ICONS.link}<span>${copied ? 'Copied' : 'Invite'}</span></button><button class="settings-btn" data-act="leave">${ICONS.exit}<span>Leave</span></button></div>${this.restartButton()}`;
  }

  /** The restart vote, for drivers in the race while it runs. */
  private restartButton(): string {
    const r = this.client.race, you = this.client.you;
    if (!r || you === null || !r.racers.includes(you) || (r.phase !== 'countdown' && r.phase !== 'racing') || this.ownStanding()?.finished) return '';
    const voted = r.restart.includes(you), n = r.racers.filter((s) => this.client.roster.some((p) => p.slot === s && p.connected)).length;
    const label = voted ? `Cancel restart (${r.restart.length}/${n})` : r.restart.length ? `Agree to restart (${r.restart.length}/${n})` : 'Vote to restart';
    return `<button class="settings-btn mp-restart${voted ? ' on' : ''}" data-act="restart">${ICONS.restart}<span>${label}</span></button>`;
  }

  private onClick(e: MouseEvent): void {
    const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
    const t = this.o.lobby.tracker;
    if (act === 'copy') {
      t.action('mp_invite_shared', { how: 'link', from: 'race' });
      void copyText(this.link()).then((ok) => { if (!ok) return; this.copiedAt = performance.now(); this.render(); setTimeout(() => this.render(), 1600); });
    } else if (act === 'leave') { t.left(); this.o.onLeave(); }
    else if (act === 'restart') {
      const r = this.client.race, you = this.client.you;
      if (r && you !== null) {
        const vote = !r.restart.includes(you);
        t.action('mp_restart_vote', { vote, votes: r.restart.length + (vote ? 1 : -1) });
        this.client.act({ type: 'restart', vote });
      }
    }
  }

  dispose(): void {
    this.client.close();
    this.remotes.dispose();
    this.meter.dispose();
    this.race.dispose();
    this.col.remove();
    this.watchEl.remove();
    this.finishEl.remove();
    document.body.classList.remove('mp-finished');
    this.o.banners.hide('watch');
    document.body.classList.remove('mp-watching');
  }
}

const NET_DEBUG = new URLSearchParams(location.search).has('netdebug');
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
