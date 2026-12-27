// A room: up to 12 players on one track, each owning a slot. Relays every car's latest state to the others.
import { MAX_CARS, encodeSnap, type PublicRoom, type RaceAction, type RaceView, type RatingSkip, type RoomInfo, type RosterEntry, type ServerMessage } from '@fz/net/messages';
import { ClockShift } from '@fz/net/shift';
import type { CarSnapshot } from '@fz/net/snapshot';
import { TRACKS, UUID_RE } from '@fz/sim/rules';
import { checkState, type CheckFail } from './checks';
import { Race, type RaceResult } from './race';
import { PLACEMENT_RACES, rateRace, ratedRows, type Rating, type RatingChange } from './rating';

export interface Peer {
  send(msg: ServerMessage): void;
  sendBinary(buf: ArrayBuffer): void;
  close(code: number, reason: string): void;
}

interface Player {
  userId: string;
  name: string;
  /** Driver rating (null: no rated race yet); `guest`: not signed in with Google. */
  rating: Rating | null;
  guest: boolean;
  slot: number;
  peer: Peer | null;
  disconnectedAt: number;
  last: CarSnapshot | null;
  lastBytes: Uint8Array | null;
  lastAt: number; // server ms the latest state arrived
  windowStart: number;
  windowCount: number;
  flaggedAt: Partial<Record<CheckFail, number>>;
  /** Maps this player's stamps onto the server's clock (fastest arrival lately, minus half their fastest round trip). */
  clock: ClockShift;
  /** Slots this player gets directly (peer-to-peer): not relayed to them. */
  direct: Set<number>;
}

/** A dropped player keeps their slot this long, so a reconnect lands back in the same car. */
export const RECONNECT_MS = 20_000;
/** States beyond this rate are dropped (clients send 60 Hz). */
const MAX_STATES_PER_S = 90;
/** While racing, standings go out at least this often (positions change continuously). */
const STANDINGS_MS = 500;
/** A lone public driver's wait estimate is re-sent this often, ms. */
const ESTIMATE_MS = 30_000;

export interface RoomOptions {
  maxCars?: number;
  /** Most players the server allows in a room; a track with fewer grid boxes caps it lower (public rooms move tracks). */
  seatCap?: number;
  contact?: boolean;
  /** Listed for anyone to join; no host, races start on a timer. */
  public?: boolean;
  /** Track lap length (m) and fastest believable lap (ms), for counting race laps. */
  lengthM: number;
  minLapMs: number;
  /** A race finished: the server saves it, with the rating changes once worked out (empty: not rated). */
  onResult?: (r: RaceResult, room: Room, ratings: Promise<RatingChange[]>) => void | Promise<void>;
  /** Stored ratings for these players (absent: none yet), read when a race is rated so the baseline is the saved one. */
  freshRatings?: (userIds: string[]) => Promise<Map<string, Rating>>;
  /** Public room: recent average wait for the next driver to arrive, s (null: no estimate yet). */
  nextDriverS?: () => number | null;
}

/** The rating with more races behind it (a save may not have landed yet); `b` undefined: unknown. */
const newer = (a: Rating | null, b: Rating | null | undefined): Rating | null => (b && (a?.races ?? 0) < b.races ? b : a);

export class Room {
  private players = new Map<string, Player>();
  readonly race: Race;
  maxCars: number;
  private readonly seatCap: number;
  readonly contact: boolean;
  readonly public: boolean;
  private raceSent = -1;
  /** Last known ratings (null: none yet; absent: unknown), for the roster and as a fallback baseline. */
  private ratings = new Map<string, Rating | null>();
  /** Players not signed in with Google (kept after they leave, for rating the race they left). */
  private guests = new Set<string>();
  private readonly freshRatings?: RoomOptions['freshRatings'];
  private readonly nextDriverS?: RoomOptions['nextDriverS'];
  private standingsAt = 0;

  constructor(readonly code: string, public track: string, private readonly now: () => number, o: RoomOptions) {
    this.maxCars = o.maxCars ?? MAX_CARS;
    this.seatCap = o.seatCap ?? this.maxCars;
    this.contact = o.contact ?? true;
    this.public = o.public ?? false;
    this.freshRatings = o.freshRatings;
    this.nextDriverS = o.nextDriverS;
    this.race = new Race(o.lengthM, o.minLapMs, now, Math.random, (r) => { const rated = this.rate(r); void o.onResult?.(r, this, rated); },
      this.public ? { maxCars: () => this.maxCars, track: () => this.track, tracks: Object.keys(TRACKS).filter((t) => !TRACKS[t].preview), move: (t) => this.move(t) } : null);
  }

  /** Public room: the vote picked another track. Players reload onto it (their seats are held meanwhile). */
  private move(track: string): boolean {
    const rules = TRACKS[track];
    const seats = rules ? Math.min(this.seatCap, rules.gridSlots) : 0;
    // Every held seat needs a grid box there (slots are fixed): otherwise stay.
    if (!rules || [...this.players.values()].some((p) => p.slot >= seats)) return false;
    this.track = track;
    this.maxCars = seats;
    this.race.setTrack(rules.lengthM, rules.minLapMs);
    for (const p of this.players.values()) { p.last = null; p.lastBytes = null; }
    this.broadcast({ type: 'room', room: this.info });
    return true;
  }

  get info(): RoomInfo { return { code: this.code, track: this.track, maxCars: this.maxCars, contact: this.contact, public: this.public, limits: true, cuts: true }; }
  /** How it shows in the public room list. */
  get listing(): PublicRoom {
    return { code: this.code, track: this.track, players: this.connected, maxCars: this.maxCars, phase: this.race.phase, contact: this.contact };
  }
  /** Seats held, connected or reconnecting (a join needs one free). */
  get free(): number { return this.maxCars - this.players.size; }
  get size(): number { return this.players.size; }
  get connected(): number { return [...this.players.values()].filter((p) => p.peer).length; }

  /** Public races: rates account holders who left the grid from their stored ratings, leaving out unknown or unsigned ones. */
  private async rate(r: RaceResult): Promise<RatingChange[]> {
    if (!this.public) return [];
    let rows = ratedRows(r, (id) => UUID_RE.test(id));
    if (!rows.length) return [];
    const skipped: { userId: string; why: RatingSkip }[] = [];
    const skip = (keep: (id: string) => boolean, why: RatingSkip) => {
      const kept: typeof rows = [];
      for (const x of rows) if (keep(x.userId)) kept.push(x); else skipped.push({ userId: x.userId, why });
      rows = kept;
    };
    let base: Map<string, Rating | null>;
    try {
      if (!this.freshRatings) throw new Error('no store');
      const stored = await this.freshRatings(rows.map((x) => x.userId));
      // The newer of stored and ours: our last race's save may still be landing.
      base = new Map(rows.map((x) => [x.userId, newer(stored.get(x.userId) ?? null, this.ratings.get(x.userId))]));
    } catch {
      base = this.ratings; // unreadable: our last known ratings
      skip((id) => this.ratings.has(id), 'unknown');
    }
    if (rows.length < 2) rows = [];
    const changes = rateRace(rows, (id) => base.get(id) ?? null);
    if (!changes.length && !skipped.length) return [];
    for (const c of changes) {
      const now = { rating: c.after, races: c.races };
      this.ratings.set(c.userId, now);
      const p = this.players.get(c.userId);
      if (p) p.rating = now;
    }
    const seat = new Map(rows.map((x) => [x.userId, x.slot])); // the seat, not the grid box: the client matches it to the roster
    this.broadcast({ type: 'ratings', race: r.startedAt, skipped, changes: changes.map((c) =>
      ({ userId: c.userId, slot: seat.get(c.userId)!, before: c.before, after: c.after, ...(c.races < PLACEMENT_RACES ? { placement: c.races } : {}) })) });
    this.broadcastRoster();
    return changes;
  }

  /** Adds a player, or hands their slot to a new connection; null when the room is full. `who`: their rating and account. */
  join(userId: string, name: string, peer: Peer, who: { rating?: Rating | null; guest?: boolean } = {}): number | null {
    const known = this.players.get(userId);
    if (known) {
      if (known.peer && known.peer !== peer) {
        known.peer.send({ type: 'error', code: 'replaced', message: 'Joined from another tab' });
        known.peer.close(4000, 'replaced');
      }
      Object.assign(known, { peer, name, disconnectedAt: 0, direct: new Set(), guest: who.guest ?? known.guest });
    } else {
      const used = new Set([...this.players.values()].map((p) => p.slot));
      let slot = 0;
      while (used.has(slot)) slot++;
      if (slot >= this.maxCars) return null;
      this.players.set(userId, {
        userId, name, rating: null, guest: who.guest ?? true, slot, peer, disconnectedAt: 0, last: null, lastBytes: null, lastAt: 0, windowStart: 0, windowCount: 0, flaggedAt: {},
        clock: new ClockShift(), direct: new Set(),
      });
    }
    const p = this.players.get(userId)!;
    if (p.guest) this.guests.add(userId); else this.guests.delete(userId);
    // The newer of the looked-up rating and ours (a save may not have landed yet); a failed lookup keeps ours.
    const had = this.ratings.get(userId);
    const best = who.rating === undefined ? had : newer(who.rating, had);
    if (best !== undefined) this.ratings.set(userId, best);
    p.rating = best ?? null;
    this.race.setLoaded(userId, false); // a new connection is a new page: loading until it says otherwise
    peer.send({ type: 'welcome', you: p.slot, room: this.info, roster: this.roster(), t: this.now() });
    this.broadcastRoster();
    this.syncRace();
    peer.send({ type: 'race', race: this.raceView() });
    return p.slot;
  }

  /** The connection dropped: keep the slot for RECONNECT_MS. Ignored if a newer connection took over. */
  disconnect(userId: string, peer: Peer): void {
    const p = this.players.get(userId);
    if (!p || p.peer !== peer) return;
    p.peer = null;
    p.disconnectedAt = this.now();
    this.broadcastRoster();
    this.syncRace();
  }

  leave(userId: string): void {
    if (this.players.delete(userId)) { this.race.drop(userId); this.broadcastRoster(); this.syncRace(); }
  }

  /** Room page and race controls from a player. */
  private live() { return [...this.players.values()].filter((p) => p.peer).map((p) => ({ userId: p.userId, slot: p.slot })); }

  raceAction(userId: string, m: RaceAction): void {
    if (!this.players.has(userId)) return;
    if (m.type === 'limits') { // frequent and often a no-op: the tick sends the view if it changed
      if (m.cut) this.race.cut(userId); else this.race.strike(userId, m.cancel === true);
      return;
    }
    if (m.type === 'ready') { this.race.setReady(userId, m.ready); this.race.raceAgain(this.live()); this.race.autoStart(this.live()); }
    else if (m.type === 'laps') this.race.setLaps(userId, m.laps);
    else if (m.type === 'lobby') this.race.toLobby(userId);
    else if (m.type === 'restart') this.race.voteRestart(userId, m.vote, this.live());
    else if (m.type === 'loaded') this.race.setLoaded(userId, true);
    else if (m.type === 'vote') this.race.vote(userId, m.track, m.laps);
    else if (m.type === 'grid') { this.race.onGrid(userId); this.race.checkGrid(this.live().map((p) => p.userId)); }
    else this.race.start(userId, this.live());
    this.sendRace();
  }

  /** A WebRTC handshake message for another player in this room. */
  signal(userId: string, to: number, data: import('@fz/net/messages').RtcSignal): void {
    const p = this.players.get(userId);
    const target = [...this.players.values()].find((o) => o.slot === to);
    if (p && target?.peer && target !== p) target.peer.send({ type: 'rtc', from: p.slot, data });
  }

  /** The player's measured round trip, from their pings. */
  setRtt(userId: string, rtt: number): void {
    const p = this.players.get(userId);
    if (p) p.clock.observeRtt(this.now(), rtt);
  }

  /** Which cars this player now receives directly. */
  setDirect(userId: string, slots: number[]): void {
    const p = this.players.get(userId);
    if (p) p.direct = new Set(slots);
  }

  /** Nobody is connected, or no race is under way (room page): nothing is lost if the room closes now. */
  get idle(): boolean { return !this.connected || this.race.phase === 'lobby'; }

  /** Closes every connection (players reconnect, to the new server on a restart). */
  closeAll(code: number, reason: string): void { for (const p of this.players.values()) p.peer?.close(code, reason); }

  /** Slot of a player, by user id. */
  slotOf(userId: string): number | undefined { return this.players.get(userId)?.slot; }
  /** The clock shift applied to a player's stamps, ms (null until their first update; debug readout). */
  shiftOf(userId: string): number | null { return this.players.get(userId)?.clock.shift ?? null; }
  userAt(slot: number): string | undefined { return [...this.players.values()].find((p) => p.slot === slot)?.userId; }

  private raceView(): RaceView {
    const v = this.race.view((id) => this.slotOf(id));
    return this.public && this.connected < 2 ? { ...v, nextDriverS: this.nextDriverS?.() ?? null } : v;
  }
  // Everyone still holding a slot counts, so a host who reloads the page (back within RECONNECT_MS) stays host.
  private syncRace(): void { this.race.syncPlayers([...this.players.values()].map((p) => p.userId)); }
  private sendRace(): void {
    this.raceSent = this.race.version;
    this.standingsAt = this.now();
    this.broadcast({ type: 'race', race: this.raceView() });
  }

  /** A state from a player's own car. `bytes` is its wire form, relayed as is. */
  onState(userId: string, snap: CarSnapshot, bytes: Uint8Array): void {
    const p = this.players.get(userId);
    if (!p) return;
    const now = this.now();
    if (now - p.windowStart >= 1000) { p.windowStart = now; p.windowCount = 0; }
    if (++p.windowCount > MAX_STATES_PER_S) return;
    const copy = bytes.slice();
    // Players' clock estimates disagree by tens of ms, which at speed puts cars metres off. Re-stamp every update on
    // the server's clock at the moment it describes: the smallest stamp-to-arrival gap seen lately is the fastest
    // uplink plus their clock error; take away the uplink (half their round trip) and only the clock error remains.
    // Their frame-to-frame timing is kept exactly; only the offset is corrected, and it glides.
    const t = Math.round(p.clock.map(snap.t, now));
    snap = { ...snap, t };
    new DataView(copy.buffer).setUint32(0, t >>> 0, true);
    const fail = checkState(p.last, snap, p.last ? now - p.lastAt : 0);
    if (fail && now - (p.flaggedAt[fail] ?? -Infinity) > 5000) {
      p.flaggedAt[fail] = now;
      this.broadcast({ type: 'flag', slot: p.slot, reason: fail });
    }
    p.last = snap;
    p.lastBytes = copy;
    p.lastAt = now;
    this.race.onState(userId, snap.s, snap.t);
    // Forward at once rather than on the next tick: waiting for a 30 Hz batch added up to 33 ms.
    const frame = encodeSnap(now, [{ slot: p.slot, bytes: copy }]);
    for (const o of this.players.values()) if (o !== p && o.peer && !o.direct.has(p.slot)) o.peer.sendBinary(frame);
  }

  /** Called regularly: drops players gone past the reconnect window and sends race updates. */
  tick(): void {
    const now = this.now();
    let dropped = false;
    for (const [id, p] of this.players) {
      if (!p.peer && now - p.disconnectedAt > RECONNECT_MS) { this.players.delete(id); this.race.drop(id); dropped = true; }
    }
    if (dropped) this.broadcastRoster();
    this.syncRace();
    this.race.maybeRestart(this.live());
    this.race.autoStart(this.live());
    this.race.raceAgain(this.live());
    this.race.hostless(this.live());
    this.kickIdle();
    this.race.checkGrid(this.live().map((p) => p.userId));
    this.race.tick();
    // A lone public driver's wait estimate drifts as drivers arrive elsewhere: refreshed now and then.
    const lone = this.public && this.connected === 1 && this.race.phase === 'lobby' && now - this.standingsAt > ESTIMATE_MS;
    if (this.race.version !== this.raceSent || (this.race.phase === 'racing' && now - this.standingsAt > STANDINGS_MS) || lone) this.sendRace();
  }

  /** Removes players left out of too many races in a row, freeing their seats. */
  private kickIdle(): void {
    const ids = this.race.takeKicks();
    for (const id of ids) {
      const p = this.players.get(id);
      if (!p) continue;
      p.peer?.send({ type: 'error', code: 'idle', message: 'Removed from the room for being away. Join again to race.' });
      p.peer?.close(4001, 'idle');
      this.players.delete(id);
      this.race.drop(id);
    }
    if (ids.length) { this.broadcastRoster(); this.syncRace(); }
  }

  roster(): RosterEntry[] {
    return [...this.players.values()].sort((a, b) => a.slot - b.slot)
      .map((p) => ({
        slot: p.slot, userId: p.userId, name: p.name, connected: !!p.peer, ...(p.guest ? { guest: true } : {}),
        ...(p.rating ? { rating: p.rating.rating, races: p.rating.races, ...(p.rating.races < PLACEMENT_RACES ? { placement: p.rating.races } : {}) } : {}),
      }));
  }

  private broadcastRoster(): void { this.broadcast({ type: 'roster', roster: this.roster() }); }
  private broadcast(msg: ServerMessage): void { for (const p of this.players.values()) p.peer?.send(msg); }
}
