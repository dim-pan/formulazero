// A room's race: lobby (ready up, host picks laps; public rooms start on a timer) -> countdown (everyone reports on the grid, five red lights, lights out) -> racing
// (laps counted here from each car's lap distance) -> results -> lobby. Pure logic, driven by Room.
import { limitsPenaltyMs } from '@fz/sim/track/limits';
import { PUBLIC_LAPS, RACE_LAPS, type RacePhase, type RaceView, type Standing } from '@fz/net/messages';

/** Gap between everyone being on the grid and the first red light, ms. */
const GRID_MS = 1500;
/** Lights start after this long even if someone never reports on the grid (a stuck or very slow client). */
const GRID_WAIT_MS = 15_000;
/** Five lights, one a second; then a random hold before lights out (as in real starts). */
const LIGHT_MS = 1000;
const HOLD_MIN_MS = 500;
const HOLD_MAX_MS = 2500;
/** Once the winner finishes, everyone else has this long to cross the line. */
const FINISH_WINDOW_MS = 60_000;
/** Results stay up this long before the room goes back to the lobby on its own. */
const RESULTS_MS = 90_000;
/** Public rooms: lights AUTO_WAIT_MS after a second driver loads, or LOCK_MS once everyone is ready, or FULL_MS once full
 *  (after the last arrival). Votes lock LOCK_MS before the start, which then holds; a new track loads (up to MOVE_WAIT_MS)
 *  and the lights go GO_MS after the last driver is in. Results stay up AUTO_RESULTS_MS; a dip below two drivers lasting JOIN_MS restarts the wait. */
const AUTO_WAIT_MS = 45_000, JOIN_MS = 10_000, LOCK_MS = 10_000, FULL_MS = 10_000, AUTO_RESULTS_MS = 20_000, MOVE_WAIT_MS = 45_000, GO_MS = 3_000;
/** Public rooms: after this many races without crossing the start line, a driver watches until they press Ready. */
const AFK_RACES = 2;
/** Most drivers ready (more than half, at least two) for this long starts the race without the rest (they watch). */
export const QUORUM_MS = 20_000;
/** Race again votes cast while spectating wait this long into the results, so everyone sees them (and the ratings), ms. */
export const RESULTS_SHOWN_MS = 6_000;
/** Left out of this many races in a row, a player is removed to free the seat; public rooms count AFK_RACES first, then watch two. */
export const AFK_KICK = 3;
const AFK_KICK_PUBLIC = AFK_RACES + 2;
/** Strikes counted per racer per race (more cannot change the result much). */
const MAX_STRIKES = 99;
/** Race time limit: twice the fastest believable time for the laps, plus a minute; whoever is out then is DNF. */
export const raceLimitMs = (laps: number, minLapMs: number) => laps * minLapMs * 2 + 60_000;
/** Longest a room can stay busy from Start: grid wait, lights, the time limit at the most laps, then results. */
export const maxRaceMs = (minLapMs: number) =>
  GRID_WAIT_MS + GRID_MS + 4 * LIGHT_MS + HOLD_MAX_MS + raceLimitMs(Math.max(...RACE_LAPS), minLapMs) + RESULTS_MS;

interface Racer {
  userId: string;
  /** Times this car crossed the start/finish line in the lap direction (the first one starts lap 1). */
  crossings: number;
  crossTimes: number[];
  lastS: number | null;
  lastT: number;
  /** Reached the far side of the lap since the last crossing (no cutting back over the line). */
  farSide: boolean;
  finishMs: number | null;
  /** Track-limits strikes reported by the car this race; `struck`: the last one may still be cancelled. */
  strikes: number;
  /** Strikes that were corner cuts. */
  cuts: number;
  struck: boolean;
  dnf: boolean;
  /** Left the race for good: classified behind everyone who stayed. */
  quit: boolean;
}

export interface RaceResult {
  laps: number;
  startedAt: number; // server ms (lights out)
  finishedAt: number;
  /** `started`: crossed the start line (left the grid); drivers who never did are not rated. */
  rows: { userId: string; slot: number; grid: number; position: number | null; status: 'finished' | 'dnf'; totalMs: number | null; lapsDone: number; lapTimesMs: number[]; started: boolean }[];
}

export class Race {
  phase: RacePhase = 'lobby';
  laps = 3;
  private hostId: string | null = null;
  private ready = new Set<string>();
  /** Players whose game has finished loading (shown on the room page; Ready waits for it on their side). */
  private loaded = new Set<string>();
  private racers = new Map<string, Racer>();
  private grid = new Map<string, number>(); // userId -> slot at the start
  /** userId -> grid box, drawn at random for each new race (a restart keeps it). */
  private boxes = new Map<string, number>();
  private lightsAt: number | null = null;
  private goAt: number | null = null;
  private leaderAt: number | null = null;
  private resultsAt = 0;
  /** Asked to race again before the results (while spectating): counted once the results have shown a while. */
  private earlyReady = new Set<string>();
  private finishOrder: string[] = [];
  /** Racers asking to restart; once every connected racer does, the race goes back to the grid. */
  private restartVotes = new Set<string>();
  /** Racers not yet on the grid (their game is up with the car in its box); the lights wait for them. */
  private gridWait = new Set<string>();
  private gridBy = 0;
  /** Bumped on every change, so the room only broadcasts when something moved. */
  version = 0;
  /** The server is shutting down: the race in progress runs to its end, but no new one starts. */
  private draining = false;
  /** Public room timer: when the lights go (null: fewer than two drivers), and what moves it. */
  private startsAt: number | null = null;
  private waitFrom: number | null = null;
  /** Since when fewer than two drivers are loaded (a reload dips briefly; only a longer gap restarts the wait). */
  private lowSince: number | null = null;
  private readySince: number | null = null;
  private fullSince: number | null = null;
  private arrivedAt = -Infinity;
  private present = new Set<string>();
  /** Majority ready: when the race starts with just the ready drivers (null: no majority, or everyone is ready). */
  private quorumAt: number | null = null;
  /** Players removed for being idle, for the room to disconnect. */
  private kicks: string[] = [];
  /** Races in a row each driver sat out (public: never crossed the line; any room: left out, not ready). */
  private idleRaces = new Map<string, number>();
  /** Public rooms: votes for the next race, counted when the timer runs out. */
  private trackVotes = new Map<string, string>();
  private lapVotes = new Map<string, number>();
  /** Votes are counted (LOCK_MS before the start): the next race's track and laps are set. */
  private locked = false;
  /** Moving to the voted track: the drivers loading it (they keep Ready), since when, and the start once they are in. */
  private moving: { ids: Set<string>; from: number } | null = null;
  private goAt2: number | null = null;
  /** The start the votes were locked for: it holds from then on (arrivals and readiness no longer move it). */
  private lockedFor: number | null = null;

  constructor(
    private lengthM: number,
    private minLapMs: number,
    private readonly now: () => number,
    private readonly random: () => number = Math.random,
    private readonly onResult: (r: RaceResult) => void = () => {},
    /** Public room (no host, starts on a timer): seat count, its track, the tracks it can vote for, and how to move. */
    private readonly auto: { maxCars: () => number; track: () => string; tracks: string[]; move: (track: string) => boolean } | null = null,
  ) {
    if (auto) this.laps = PUBLIC_LAPS;
  }

  /** Keeps a host (private rooms): the first player in, then whoever has been there longest. */
  syncPlayers(present: string[]): void {
    if (!this.auto && (!this.hostId || !present.includes(this.hostId))) { this.hostId = present[0] ?? null; this.version++; }
    if (present.some((id) => !this.present.has(id))) this.arrivedAt = this.now();
    this.present = new Set(present);
    for (const id of this.idleRaces.keys()) if (!this.present.has(id)) this.idleRaces.delete(id);
    for (const m of [this.trackVotes, this.lapVotes] as Map<string, unknown>[]) {
      for (const id of m.keys()) if (!this.present.has(id)) { m.delete(id); this.version++; }
    }
    for (const id of this.restartVotes) if (!present.includes(id)) { this.restartVotes.delete(id); this.version++; }
    for (const id of this.ready) if (!present.includes(id)) { this.ready.delete(id); this.version++; }
    for (const id of this.loaded) if (!present.includes(id)) { this.loaded.delete(id); this.version++; }
  }

  /** The server is restarting: no new race or restart from now on. */
  drain(): void {
    if (this.draining) return;
    this.draining = true;
    this.quorumAt = null; // no new race will start
    this.version++;
  }

  isHost(userId: string): boolean { return this.hostId === userId; }

  /** Lobby: ready to race. Results, or racing once finished: race again (only once their game has loaded). */
  setReady(userId: string, on: boolean): void {
    const done = this.phase === 'racing' && this.racers.get(userId)?.finishMs != null; // spectating: votes early
    if ((this.phase !== 'lobby' && this.phase !== 'results' && !done) || this.ready.has(userId) === on) return;
    if (on && this.phase !== 'lobby' && !this.loaded.has(userId)) return;
    if (on) { this.ready.add(userId); this.idleRaces.delete(userId); } else this.ready.delete(userId);
    if (on && done) this.earlyReady.add(userId); else this.earlyReady.delete(userId);
    this.version++;
  }

  /** Public room lobby: a vote for the next race's track and/or laps (a new vote replaces the old one). */
  vote(userId: string, track?: string, laps?: number): void {
    if (!this.auto || this.phase !== 'lobby' || this.locked) return;
    if (track && this.auto.tracks.includes(track) && this.trackVotes.get(userId) !== track) { this.trackVotes.set(userId, track); this.version++; }
    if (laps && (RACE_LAPS as readonly number[]).includes(laps) && this.lapVotes.get(userId) !== laps) { this.lapVotes.set(userId, laps); this.version++; }
  }

  /** The most voted option; no votes keeps the current one, a tie is drawn at random. */
  private winner<T>(votes: Iterable<T>, current: T): T {
    const n = new Map<T, number>();
    for (const v of votes) n.set(v, (n.get(v) ?? 0) + 1);
    if (!n.size) return current;
    const top = Math.max(...n.values());
    const tied = [...n].filter(([, c]) => c === top).map(([v]) => v);
    return tied[Math.floor(this.random() * tied.length) % tied.length];
  }

  /** The room moved to another track: lap counting follows it. */
  setTrack(lengthM: number, minLapMs: number): void { this.lengthM = lengthM; this.minLapMs = minLapMs; }

  /** Public rooms sit out drivers who skipped the last races, until they press Ready. */
  private sitsOut(userId: string): boolean { return !this.ready.has(userId) && (this.idleRaces.get(userId) ?? 0) >= AFK_RACES; }

  /** Results: once every loaded player (public rooms: not sitting out, at least two) asked to race again, a new race starts. */
  raceAgain(connected: { userId: string; slot: number }[]): boolean {
    if (this.draining || this.phase !== 'results') return false;
    const drivers = connected.filter((p) => this.loaded.has(p.userId) && !(this.auto && this.sitsOut(p.userId)));
    const shown = this.now() - this.resultsAt >= RESULTS_SHOWN_MS;
    const asked = (id: string) => this.ready.has(id) && (shown || !this.earlyReady.has(id));
    if (drivers.length >= (this.auto ? 2 : 1) && drivers.every((p) => asked(p.userId))) { this.begin(drivers, true); return true; }
    return this.quorum(drivers);
  }

  /** Private room lobby: most drivers ready for QUORUM_MS starts it without the host, who may be away. */
  hostless(connected: { userId: string; slot: number }[]): boolean {
    if (this.auto || this.draining || this.phase !== 'lobby') return false;
    return this.quorum(connected.filter((p) => this.loaded.has(p.userId)));
  }

  /** More than half of `drivers` (at least two) ready, but not all: after QUORUM_MS the ready ones race. */
  private quorum(drivers: { userId: string; slot: number }[]): boolean {
    const t = this.now();
    const ready = drivers.filter((p) => this.ready.has(p.userId));
    const on = ready.length >= 2 && ready.length * 2 > drivers.length && ready.length < drivers.length;
    const at = on ? this.quorumAt ?? t + QUORUM_MS : null;
    if (at !== this.quorumAt) { this.quorumAt = at; this.version++; }
    if (at === null || t < at) return false;
    this.begin(ready, true);
    return true;
  }

  /** Players to remove for being idle (each returned once). */
  takeKicks(): string[] { const k = this.kicks; this.kicks = []; return k; }

  /** Public rooms: moves the start timer and starts the race when it runs out. `connected`: players online. */
  autoStart(connected: { userId: string; slot: number }[]): boolean {
    if (!this.auto) return false;
    const t = this.now();
    const set = (v: number | null) => { if (v !== this.startsAt) { this.startsAt = v; this.version++; } };
    if (this.phase !== 'lobby' || this.draining) {
      this.waitFrom = this.readySince = this.fullSince = this.goAt2 = this.lockedFor = null;
      this.locked = false;
      this.moving = null;
      set(null);
      return false;
    }
    const drivers = connected.filter((p) => !this.sitsOut(p.userId));
    const loaded = drivers.filter((p) => this.loaded.has(p.userId));
    if (this.moving) {
      // Loading the voted track: wait for everyone who was in (or MOVE_WAIT_MS), then a short go.
      const ids = this.moving.ids;
      // Seats held, not just connected: they drop off while their page reloads.
      if ([...ids].some((id) => this.present.has(id) && !this.loaded.has(id)) && t - this.moving.from < MOVE_WAIT_MS) { set(null); return false; }
      this.moving = null;
      this.version++;
      if (loaded.length >= 2) this.goAt2 = t + GO_MS;
    }
    if (this.goAt2 !== null && loaded.length >= 2) {
      set(this.goAt2);
      if (t < this.goAt2) return false;
      this.begin(loaded, true);
      return true;
    }
    if (loaded.length < 2) {
      this.readySince = this.fullSince = this.goAt2 = null;
      this.lowSince ??= t;
      if (t - this.lowSince > JOIN_MS) { this.waitFrom = this.lockedFor = null; this.locked = false; }
      set(null);
      return false;
    }
    this.lowSince = null;
    this.waitFrom ??= t;
    const allReady = drivers.every((p) => this.ready.has(p.userId));
    this.readySince = allReady ? this.readySince ?? t : null;
    this.fullSince = this.present.size >= this.auto.maxCars() ? this.fullSince ?? t : null; // seats held, as the room list counts
    let at = this.waitFrom + AUTO_WAIT_MS;
    if (this.readySince !== null) at = Math.min(at, this.readySince + LOCK_MS);
    if (this.fullSince !== null) at = Math.min(at, Math.max(this.fullSince, this.arrivedAt) + FULL_MS);
    if (this.locked && this.lockedFor !== null) at = this.lockedFor;
    set(at);
    if (!this.locked && t >= at - LOCK_MS) {
      // Count the votes now, so a new track loads before the start rather than after it.
      this.locked = true;
      this.lockedFor = at;
      this.laps = this.winner(this.lapVotes.values(), this.laps);
      const track = this.winner(this.trackVotes.values(), this.auto.track());
      this.trackVotes.clear();
      this.lapVotes.clear();
      this.version++;
      if (track !== this.auto.track() && this.auto.move(track)) {
        // Players reload onto it, keeping Ready
        this.moving = { ids: new Set(loaded.map((p) => p.userId)), from: t };
        this.loaded.clear();
        set(null);
        return false;
      }
    }
    if (t < at) return false;
    this.begin(loaded, true);
    return true;
  }

  /** A player's game finished loading (true), or they connected afresh and are loading again (false). */
  setLoaded(userId: string, on: boolean): void {
    if (this.loaded.has(userId) === on) return;
    // A reload onto a voted track keeps Ready (they asked to race; the room moved, not them).
    if (on) this.loaded.add(userId); else { this.loaded.delete(userId); if (!this.moving) this.ready.delete(userId); }
    this.version++;
  }

  setLaps(userId: string, laps: number): void {
    if (this.auto || this.phase !== 'lobby' || !this.isHost(userId)) return;
    this.laps = laps;
    this.version++;
  }

  /** Host only, from the lobby, once everyone connected is ready. Returns whether the race started. */
  start(userId: string, connected: { userId: string; slot: number }[]): boolean {
    if (this.auto || this.draining || this.phase !== 'lobby' || !this.isHost(userId) || !connected.length) return false;
    if (!connected.every((p) => this.ready.has(p.userId))) return false;
    this.begin(connected);
    return true;
  }

  /** A racer's restart vote (countdown or racing). Restarts from the grid once every connected racer agrees. */
  voteRestart(userId: string, on: boolean, connected: { userId: string; slot: number }[]): boolean {
    if ((this.phase !== 'countdown' && this.phase !== 'racing') || !this.racers.has(userId) || this.restartVotes.has(userId) === on) return false;
    if (on && this.racers.get(userId)!.finishMs !== null) return false; // finished: a restart would wipe their result
    if (on) this.restartVotes.add(userId); else this.restartVotes.delete(userId);
    this.version++;
    return this.maybeRestart(connected);
  }

  /** Restarts once every connected racer has voted (also when a holdout leaves). */
  maybeRestart(connected: { userId: string; slot: number }[]): boolean {
    if (this.draining || !this.restartVotes.size || (this.phase !== 'countdown' && this.phase !== 'racing')) return false;
    if (!connected.filter((p) => this.racers.has(p.userId)).every((p) => this.restartVotes.has(p.userId))) return false;
    this.begin(connected, false, true);
    return true;
  }

  /** `leaveOut`: a new race (not a restart), so loaded players left out of it count an idle race. `restart`: same grid as before. */
  private begin(connected: { userId: string; slot: number }[], leaveOut = false, restart = false): void {
    const t = this.now();
    if (leaveOut) {
      const racing = new Set(connected.map((p) => p.userId));
      for (const id of this.loaded) {
        if (racing.has(id) || !this.present.has(id) || id === this.hostId) continue; // never removes a private room's host
        const n = (this.idleRaces.get(id) ?? 0) + 1;
        this.idleRaces.set(id, n);
        if (n >= (this.auto ? AFK_KICK_PUBLIC : AFK_KICK)) this.kicks.push(id);
      }
    }
    this.quorumAt = null;
    this.phase = 'countdown';
    this.lightsAt = this.goAt = this.startsAt = null;
    this.waitFrom = this.readySince = this.fullSince = null;
    this.earlyReady.clear();
    this.ready.clear(); // Ready now means "race again" until the results are back
    this.locked = false;
    this.lockedFor = null;
    this.moving = null;
    this.goAt2 = null;
    this.gridWait = new Set(connected.map((p) => p.userId));
    this.gridBy = t + GRID_WAIT_MS;
    this.racers.clear();
    this.grid.clear();
    this.finishOrder = [];
    this.leaderAt = null;
    this.restartVotes.clear();
    const order = connected.map((p) => p.userId);
    if (restart) {
      // Same boxes as before (a gap stays where someone left); anyone new takes the first free one.
      const kept = new Map(order.filter((id) => this.boxes.has(id)).map((id) => [id, this.boxes.get(id)!]));
      const taken = new Set(kept.values());
      let free = 0;
      for (const id of order) if (!kept.has(id)) { while (taken.has(free)) free++; kept.set(id, free); taken.add(free); }
      this.boxes = kept;
    } else {
      for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(this.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
      this.boxes = new Map(order.map((id, i) => [id, i]));
    }
    for (const p of connected) {
      this.racers.set(p.userId, { userId: p.userId, crossings: 0, crossTimes: [], lastS: null, lastT: 0, farSide: false, finishMs: null, strikes: 0, cuts: 0, struck: false, dnf: false, quit: false });
      this.grid.set(p.userId, p.slot);
    }
    this.version++;
  }

  /** Host only: from results back to the room page. */
  toLobby(userId: string): void {
    if (this.phase === 'results' && this.isHost(userId)) this.reset();
  }

  /** A racer left for good. */
  drop(userId: string): void {
    const r = this.racers.get(userId);
    if (r && r.finishMs === null && !r.dnf) { r.dnf = r.quit = true; this.version++; }
  }

  /** A racer's game is up with the car in its grid box. */
  onGrid(userId: string): void {
    if (this.phase === 'countdown' && this.lightsAt === null && this.gridWait.delete(userId)) this.version++;
  }

  /** Starts the lights once every connected racer is on the grid (or the wait ran out). */
  checkGrid(connected: string[]): void {
    if (this.phase !== 'countdown' || this.lightsAt !== null) return;
    const t = this.now();
    if ([...this.gridWait].some((id) => connected.includes(id)) && t < this.gridBy) return;
    this.gridWait.clear();
    this.lightsAt = t + GRID_MS;
    this.goAt = this.lightsAt + 4 * LIGHT_MS + HOLD_MIN_MS + this.random() * (HOLD_MAX_MS - HOLD_MIN_MS);
    this.version++;
  }

  /** When the race is called (server ms), whoever has not finished. */
  get endsAt(): number | null { return this.goAt === null ? null : this.goAt + raceLimitMs(this.laps, this.minLapMs); }

  isRacer(userId: string): boolean { return this.racers.has(userId); }

  /** A state from a car: s is its lap distance (0 at the line), t the server time it describes. */
  onState(userId: string, s: number, t: number): void {
    const r = this.racers.get(userId);
    if (!r || this.phase !== 'racing' || r.finishMs !== null || r.dnf) { if (r) { r.lastS = s; r.lastT = t; } return; }
    const L = this.lengthM;
    if (s > L * 0.35 && s < L * 0.65) r.farSide = true;
    if (r.lastS !== null) {
      const forward = r.lastS > L * 0.75 && s < L * 0.25;
      const back = r.lastS < L * 0.25 && s > L * 0.75;
      if (forward && t >= this.goAt!) {
        // The first crossing starts lap 1 (the grid is behind the line); later ones need a trip round the lap.
        const at = r.lastT + (t - r.lastT) * ((L - r.lastS) / (L - r.lastS + s));
        const prev = r.crossTimes[r.crossTimes.length - 1];
        if (r.crossings === 0 || (r.farSide && at - prev >= this.minLapMs * 0.9)) {
          r.crossings++;
          r.crossTimes.push(at);
          r.farSide = false;
          const done = r.crossings - 1;
          if (done >= this.laps || (this.leaderAt !== null && done > 0)) this.finish(r, at);
          this.version++;
        }
      } else if (back && r.crossings > 0) {
        // Rolled back over the line (a rewind): that crossing no longer counts.
        r.crossings--;
        r.crossTimes.pop();
        this.version++;
      }
    }
    r.lastS = s;
    r.lastT = t;
  }

  /** A track-limits strike from a racer still running (its own report: clients own their physics), or its cancel
   * (the excursion was a spin), which still counts after the flag so a cut into a spin at the finish is not charged. */
  strike(userId: string, cancel = false): void {
    const r = this.racers.get(userId);
    if (!r || this.phase !== 'racing' || r.dnf) return;
    if (cancel) { if (r.struck) { r.struck = false; r.strikes--; this.version++; } return; }
    if (r.finishMs !== null || r.strikes >= MAX_STRIKES) return;
    r.strikes++;
    r.struck = true;
    this.version++;
  }

  /** The last strike cut a corner. One charge per strike, and like a cancel it still counts after the flag. */
  cut(userId: string): void {
    const r = this.racers.get(userId);
    if (!r || this.phase !== 'racing' || r.dnf || !r.struck) return;
    r.struck = false;
    r.cuts++;
    this.version++;
  }

  private finish(r: Racer, at: number): void {
    r.finishMs = at - this.goAt!;
    this.finishOrder.push(r.userId);
    this.leaderAt ??= this.now();
  }

  tick(): void {
    const t = this.now();
    if (this.phase === 'countdown' && this.goAt !== null && t >= this.goAt) { this.phase = 'racing'; this.version++; }
    if (this.phase === 'racing') {
      const open = [...this.racers.values()].filter((r) => r.finishMs === null && !r.dnf);
      const late = t > this.endsAt!;
      if (!open.length || late || (this.leaderAt !== null && t - this.leaderAt > FINISH_WINDOW_MS)) {
        for (const r of open) r.dnf = true;
        this.phase = 'results';
        this.restartVotes.clear();
        this.resultsAt = t;
        if (this.auto) for (const r of this.racers.values()) this.idleRaces.set(r.userId, r.crossings ? 0 : (this.idleRaces.get(r.userId) ?? 0) + 1);
        this.version++;
        this.onResult(this.result(t));
      }
    }
    if (this.phase === 'results' && t > this.lobbyAt) this.reset();
  }

  /** When the results go back to the lobby on their own. */
  private get lobbyAt(): number { return this.resultsAt + (this.auto ? AUTO_RESULTS_MS : RESULTS_MS); }

  /** Back to the lobby; whoever pressed Race again stays ready. */
  private reset(): void {
    this.phase = 'lobby';
    this.quorumAt = null;
    this.restartVotes.clear();
    this.lightsAt = this.goAt = null;
    this.version++;
  }

  /** Race order: finishers (laps, then time with penalties), then distance covered; DNFs after, quitters last. */
  standings(): (Standing & { userId: string })[] {
    const L = this.lengthM;
    const total = (r: Racer) => r.finishMs! + limitsPenaltyMs(r.strikes, r.cuts);
    const progress = (r: Racer) => (r.crossings === 0 ? (r.lastS ?? 0) - L : (r.crossings - 1) * L + (r.lastS ?? 0));
    const list = [...this.racers.values()].sort((a, b) => {
      if (a.quit !== b.quit) return a.quit ? 1 : -1;
      if (a.dnf !== b.dnf) return a.dnf ? 1 : -1;
      const fa = a.finishMs !== null ? this.finishOrder.indexOf(a.userId) : -1, fb = b.finishMs !== null ? this.finishOrder.indexOf(b.userId) : -1;
      if (fa >= 0 || fb >= 0) return fa < 0 ? 1 : fb < 0 ? -1 : (b.crossings - a.crossings) || (total(a) - total(b)) || fa - fb;
      return progress(b) - progress(a);
    });
    return list.map((r, i) => {
      const lapTimes = r.crossTimes.slice(1).map((c, k) => c - r.crossTimes[k]);
      return {
        userId: r.userId, slot: this.grid.get(r.userId)!, pos: i + 1, laps: Math.max(0, r.crossings - 1), finished: r.finishMs !== null,
        totalMs: r.finishMs !== null ? Math.round(total(r)) : null, bestLapMs: lapTimes.length ? Math.round(Math.min(...lapTimes)) : null, dnf: r.dnf,
        ...(r.strikes ? { strikes: r.strikes, penaltyMs: limitsPenaltyMs(r.strikes, r.cuts), ...(r.cuts ? { cuts: r.cuts } : {}) } : {}),
      };
    });
  }

  view(slotOf: (userId: string) => number | undefined): RaceView {
    return {
      phase: this.phase,
      host: this.hostId !== null ? slotOf(this.hostId) ?? null : null,
      laps: this.laps,
      ready: [...this.ready].map(slotOf).filter((s): s is number => s !== undefined),
      loaded: [...this.loaded].map(slotOf).filter((s): s is number => s !== undefined),
      racers: [...this.racers.keys()].map((id) => this.grid.get(id)!),
      boxes: [...this.racers.keys()].map((id) => this.boxes.get(id)!),
      lightsAt: this.lightsAt,
      goAt: this.goAt,
      endsAt: this.endsAt,
      waiting: [...this.gridWait].map(slotOf).filter((s): s is number => s !== undefined),
      restart: [...this.restartVotes].map(slotOf).filter((s): s is number => s !== undefined),
      updating: this.draining,
      standings: this.standings().map(({ userId: _u, ...s }) => s),
      auto: !!this.auto,
      locked: this.locked,
      loadingTrack: this.moving ? [...this.moving.ids].map(slotOf).filter((s): s is number => s !== undefined) : null,
      trackVotes: [...this.trackVotes].map(([id, track]) => ({ slot: slotOf(id), track })).filter((v): v is { slot: number; track: string } => v.slot !== undefined),
      lapVotes: [...this.lapVotes].map(([id, laps]) => ({ slot: slotOf(id), laps })).filter((v): v is { slot: number; laps: number } => v.slot !== undefined),
      startsAt: this.startsAt,
      quorumAt: this.quorumAt,
      lobbyAt: this.phase === 'results' ? this.lobbyAt : null,
    };
  }

  private result(t: number): RaceResult {
    return {
      laps: this.laps, startedAt: this.goAt!, finishedAt: t,
      rows: this.standings().map((s) => {
        const r = this.racers.get(s.userId)!;
        return {
          userId: s.userId, slot: s.slot, grid: this.boxes.get(s.userId)!, position: s.finished ? s.pos : null, status: s.finished ? 'finished' : 'dnf', totalMs: s.totalMs,
          lapsDone: s.laps, lapTimesMs: r.crossTimes.slice(1).map((c, k) => Math.round(c - r.crossTimes[k])), started: r.crossings > 0,
        };
      }),
    };
  }
}
