import { describe, expect, it } from 'vitest';
import { Race, RESULTS_SHOWN_MS, type RaceResult } from './race';

const L = 4000; // m
const MIN_LAP = 60_000;

function setup() {
  let t = 0;
  const results: RaceResult[] = [];
  const race = new Race(L, MIN_LAP, () => t, () => 0.5, (r) => results.push(r));
  const players = [{ userId: 'a', slot: 0 }, { userId: 'b', slot: 1 }];
  race.syncPlayers(players.map((p) => p.userId));
  return { race, players, results, at: (ms: number) => { t = ms; race.tick(); }, now: () => t };
}

/** Feeds a car's lap distance from `from` m to `to` m (absolute, so laps add up) at `speed` m/s, 30 Hz. */
function drive(race: Race, id: string, start: { t: number; d: number }, to: number, speed: number, at: (ms: number) => void) {
  let t = start.t, d = start.d;
  while (d < to) {
    d = Math.min(to, d + speed / 30);
    t += 1000 / 30;
    at(t);
    race.onState(id, ((d % L) + L) % L, t);
  }
  return { t, d };
}

describe('race lobby', () => {
  it('lets only the host pick laps and start, and only once everyone is ready', () => {
    const { race, players } = setup();
    race.setLaps('b', 5);
    expect(race.laps).toBe(3);
    race.setLaps('a', 5);
    expect(race.laps).toBe(5);
    race.setReady('a', true);
    expect(race.start('a', players)).toBe(false); // b not ready
    race.setReady('b', true);
    expect(race.start('b', players)).toBe(false); // not the host
    expect(race.start('a', players)).toBe(true);
    expect(race.phase).toBe('countdown');
  });

  it('hands the host role on when the host leaves', () => {
    const { race } = setup();
    race.syncPlayers(['b']);
    expect(race.isHost('b')).toBe(true);
  });
});

describe('race start and laps', () => {
  function started() {
    const s = setup();
    s.race.setLaps('a', 3);
    s.race.setReady('a', true);
    s.race.setReady('b', true);
    s.race.start('a', s.players);
    s.race.onGrid('a'); s.race.onGrid('b');
    s.race.checkGrid(['a', 'b']);
    const v = s.race.view((id) => (id === 'a' ? 0 : 1));
    return { ...s, goAt: v.goAt!, lightsAt: v.lightsAt! };
  }

  it('shows five lights a second apart, then goes out after a random hold', () => {
    const { race, at, goAt, lightsAt } = started();
    expect(lightsAt).toBe(1500);
    expect(goAt - lightsAt).toBeGreaterThanOrEqual(4500);
    expect(goAt - lightsAt).toBeLessThanOrEqual(6500);
    at(goAt - 1);
    expect(race.phase).toBe('countdown');
    at(goAt);
    expect(race.phase).toBe('racing');
  });

  it('counts laps from the line, ranks by distance, and finishes the winner after the set laps', () => {
    const { race, at, goAt, results } = started();
    at(goAt);
    // Both start 10 m behind the line; a is faster.
    let a = { t: goAt, d: -10 }, b = { t: goAt, d: -18 };
    race.onState('a', L - 10, goAt);
    race.onState('b', L - 18, goAt);
    a = drive(race, 'a', a, L * 1.5, 70, at);
    b = drive(race, 'b', b, L * 1.2, 66, at);
    const mid = race.standings();
    expect(mid.map((s) => s.userId)).toEqual(['a', 'b']);
    expect(mid[0].laps).toBe(1);
    a = drive(race, 'a', a, L * 3 + 50, 70, at); // a crosses the line a 4th time: 3 laps done
    const fin = race.standings();
    expect(fin[0]).toMatchObject({ userId: 'a', finished: true, laps: 3 });
    expect(fin[0].totalMs).toBeGreaterThan(((L * 3 + 10) / 70) * 1000 - 100);
    expect(fin[0].bestLapMs).toBeCloseTo((L / 70) * 1000, -2);
    // b is behind and finishes on its next crossing, even a lap short (lapped cars finish too).
    b = drive(race, 'b', b, L * 3 + 50, 66, at);
    expect(race.phase).toBe('results');
    expect(results[0].rows.map((r) => [r.userId, r.position, r.status])).toEqual([['a', 1, 'finished'], ['b', 2, 'finished']]);
    expect(results[0].rows[0].lapTimesMs).toHaveLength(3);
  });

  it('adds track-limits penalties to the finish time and re-ranks: 4 strikes is +5 s', () => {
    const { race, at, goAt, results } = started();
    for (let k = 0; k < 4; k++) race.strike('a'); // before the start: not counted
    at(goAt);
    race.onState('a', L - 10, goAt);
    race.onState('b', L - 10, goAt);
    const a = drive(race, 'a', { t: goAt, d: -10 }, L, 70, at);
    for (let k = 0; k < 4; k++) race.strike('a');
    race.strike('b');
    const b = drive(race, 'b', { t: goAt, d: -10 }, L * 3 - 100, 69.5, at);
    drive(race, 'a', a, L * 3 + 50, 70, at); // a crosses first, about 1 s ahead
    race.strike('a'); // after the flag: not counted
    drive(race, 'b', b, L * 3 + 50, 69.5, at);
    const fin = race.standings();
    expect(fin.map((s) => [s.userId, s.strikes, s.penaltyMs])).toEqual([['b', 1, 0], ['a', 4, 5000]]);
    expect(fin[1].totalMs! - fin[0].totalMs!).toBeGreaterThan(3000);
    expect(results[0].rows.map((r) => [r.userId, r.position])).toEqual([['b', 1], ['a', 2]]);
  });

  it('takes back a cancelled strike, even after the flag, but only the last one', () => {
    const { race, at, goAt } = started();
    at(goAt);
    race.onState('b', L - 10, goAt);
    race.strike('b'); race.strike('b');
    race.strike('b', true);
    race.strike('b', true); // nothing left to take back: the first strike stood
    expect(race.standings().find((s) => s.userId === 'b')!.strikes).toBe(1);
    race.strike('b');
    drive(race, 'b', { t: goAt, d: -10 }, L * 3 + 50, 70, at); // finishes
    race.strike('b', true); // the cut at the finish was a spin
    race.strike('b'); // new strikes after the flag do not count
    expect(race.standings().find((s) => s.userId === 'b')!.strikes).toBe(1);
  });

  it('charges a cut 10 s at once, one per strike', () => {
    const { race, at, goAt } = started();
    at(goAt);
    race.onState('a', L - 10, goAt);
    race.cut('a'); // no strike to attach it to
    race.strike('a'); race.cut('a'); race.cut('a');
    race.strike('a', true); // the cut stands
    expect(race.standings().find((s) => s.userId === 'a')).toMatchObject({ strikes: 1, cuts: 1, penaltyMs: 10000 });
  });

  it('ignores going back and forth over the line, and undoes a crossing rewound over', () => {
    const { race, at, goAt } = started();
    at(goAt);
    race.onState('a', L - 10, goAt);
    let a = drive(race, 'a', { t: goAt, d: -10 }, 30, 60, at); // crossing 1: lap 1 starts
    // Reverse back over the line and forward again: no lap.
    race.onState('a', L - 5, a.t + 100);
    race.onState('a', 5, a.t + 200);
    expect(race.standings()[0].laps).toBe(0);
    a = drive(race, 'a', { t: a.t + 200, d: 5 }, L + 20, 60, at); // a real lap
    expect(race.standings().find((s) => s.userId === 'a')!.laps).toBe(1);
    race.onState('a', L - 3, a.t + 50); // rewound back over the line
    expect(race.standings().find((s) => s.userId === 'a')!.laps).toBe(0);
  });

  it('marks a racer who leaves as DNF and ends the race once everyone is done', () => {
    const { race, at, goAt, results } = started();
    at(goAt);
    race.drop('b');
    race.onState('a', L - 10, goAt);
    drive(race, 'a', { t: goAt, d: -10 }, L * 3 + 50, 70, at);
    expect(race.phase).toBe('results');
    expect(results[0].rows.map((r) => [r.userId, r.status])).toEqual([['a', 'finished'], ['b', 'dnf']]);
    race.toLobby('a');
    expect(race.phase).toBe('lobby');
  });
  it('classifies a driver who quit behind a slower one still out when the race is called', () => {
    const { race, at, goAt, results } = started();
    at(goAt);
    race.onState('a', L - 10, goAt);
    race.onState('b', L - 10, goAt);
    drive(race, 'a', { t: goAt, d: -10 }, L * 2.5, 70, at); // well ahead...
    race.drop('a'); // ...then quits
    drive(race, 'b', { t: goAt, d: -10 }, L * 0.5, 40, at);
    at(goAt + 10_000_000); // time limit: b is out as DNF too
    expect(results[0].rows.map((r) => r.userId)).toEqual(['b', 'a']);
  });
});

describe('grid wait', () => {
  it('starts the lights only once every connected racer is on the grid, or after the wait', () => {
    const s = setup();
    s.race.setReady('a', true); s.race.setReady('b', true);
    s.race.start('a', s.players);
    const lights = () => s.race.view((id) => (id === 'a' ? 0 : 1)).lightsAt;
    s.race.onGrid('a');
    s.race.checkGrid(['a', 'b']);
    expect(lights()).toBeNull();
    expect(s.race.view((id) => (id === 'a' ? 0 : 1)).waiting).toEqual([1]);
    s.race.checkGrid(['a']); // b left
    expect(lights()).toBe(1500);

    const t = setup();
    t.race.setReady('a', true); t.race.setReady('b', true);
    t.race.start('a', t.players);
    t.at(14_000); t.race.checkGrid(['a', 'b']);
    expect(t.race.view(() => 0).lightsAt).toBeNull();
    t.at(15_000); t.race.checkGrid(['a', 'b']);
    expect(t.race.view(() => 0).lightsAt).toBe(16_500);
  });
});

describe('race restart and time limit', () => {
  const started = () => {
    const s = setup();
    s.race.setReady('a', true); s.race.setReady('b', true);
    s.race.start('a', s.players);
    s.race.onGrid('a'); s.race.onGrid('b');
    s.race.checkGrid(['a', 'b']);
    s.at(20_000);
    return s;
  };

  it('restarts from the grid only once every connected racer votes', () => {
    const { race, players, at } = started();
    expect(race.phase).toBe('racing');
    const goAt = race.view(() => 0).goAt;
    expect(race.voteRestart('a', true, players)).toBe(false);
    expect(race.view((id) => (id === 'a' ? 0 : 1)).restart).toEqual([0]);
    at(21_000);
    expect(race.voteRestart('b', true, players)).toBe(true);
    expect(race.phase).toBe('countdown');
    expect(race.view(() => 0).goAt).toBeNull(); // back to the grid: lights wait for everyone again
    expect(goAt).not.toBeNull();
    expect(race.view(() => 0).restart).toEqual([]);
  });

  it('ignores votes outside a race and counts only connected racers', () => {
    const { race, players } = setup();
    expect(race.voteRestart('a', true, players)).toBe(false);
    const s = started();
    expect(s.race.voteRestart('a', true, [players[0]])).toBe(true); // b dropped
    const t = started();
    t.race.voteRestart('a', true, t.players);
    expect(t.race.maybeRestart(t.players)).toBe(false);
    expect(t.race.maybeRestart([t.players[0]])).toBe(true); // the holdout left
  });

  it('calls the race at the time limit, unfinished cars DNF', () => {
    const { race, at, results } = started();
    const goAt = race.view(() => 0).goAt!;
    at(goAt + 3 * MIN_LAP * 2 + 60_000 + 1);
    expect(race.phase).toBe('results');
    expect(results[0].rows.every((r) => r.status === 'dnf')).toBe(true);
  });
});

describe('race while the server drains', () => {
  it('starts no race and restarts none, but lets the running race go on, and says so in the view', () => {
    const lobby = setup();
    for (const p of lobby.players) lobby.race.setReady(p.userId, true);
    lobby.race.drain();
    expect(lobby.race.start('a', lobby.players)).toBe(false);
    expect(lobby.race.view((id) => (id === 'a' ? 0 : 1)).updating).toBe(true);

    const { race, players } = setup();
    for (const p of players) race.setReady(p.userId, true);
    expect(race.start('a', players)).toBe(true);
    race.drain();
    race.voteRestart('a', true, players);
    expect(race.voteRestart('b', true, players)).toBe(false); // everyone voted, still no restart
    expect(race.phase).toBe('countdown');
  });
});

describe('public rooms', () => {
  function pub(maxCars = 8) {
    let t = 0;
    let track = 'one';
    const moves: string[] = [];
    const race = new Race(L, MIN_LAP, () => t, () => 0.5, () => {}, { maxCars: () => maxCars, track: () => track, tracks: ['one', 'two', 'three'], move: (x) => { track = x; moves.push(x); return true; } });
    const ids = ['a', 'b', 'c'];
    const conn = (n: number) => ids.slice(0, n).map((userId, slot) => ({ userId, slot }));
    const sync = (n: number) => race.syncPlayers(ids.slice(0, n));
    return { race, conn, sync, moves, track: () => track, set: (ms: number) => { t = ms; } };
  }

  /** Three loaded drivers in the lobby, timer running. */
  function lobby() {
    const p = pub();
    p.sync(3);
    for (const id of ['a', 'b', 'c']) p.race.setLoaded(id, true);
    p.race.autoStart(p.conn(3));
    return p;
  }

  it('races the most voted laps, and draws a tie at random', () => {
    const p = lobby();
    p.race.vote('a', undefined, 5); p.race.vote('b', undefined, 5); p.race.vote('c', undefined, 10);
    expect(p.race.view((id) => ['a', 'b', 'c'].indexOf(id)).lapVotes).toHaveLength(3);
    p.set(60_000);
    expect(p.race.autoStart(p.conn(3))).toBe(true);
    expect(p.race.laps).toBe(5);
    const q = lobby();
    q.race.vote('a', undefined, 3); q.race.vote('b', undefined, 10);
    q.set(60_000); q.race.autoStart(q.conn(3));
    expect(q.race.laps).toBe(10); // the draw (random 0.5) picks the second of [3, 10]
  });

  it('locks the votes 10 s before the start, loads the new track keeping Ready, and goes 3 s after everyone is in', () => {
    const p = lobby();
    for (const id of ['a', 'b', 'c']) p.race.setReady(id, true); // everyone ready: start in 10 s, votes lock now
    p.race.vote('a', 'two'); p.race.vote('b', 'two'); p.race.vote('c', 'one'); p.race.vote('c', 'nowhere');
    p.race.autoStart(p.conn(3));
    expect(p.moves).toEqual(['two']);
    const v = () => p.race.view((id) => ['a', 'b', 'c'].indexOf(id));
    expect(v()).toMatchObject({ phase: 'lobby', startsAt: null, locked: true, loadingTrack: [0, 1, 2], ready: [0, 1, 2], loaded: [] });
    p.race.vote('a', 'three'); // locked: ignored
    expect(v().trackVotes).toEqual([]);
    p.set(5_000); p.race.setLoaded('a', true); p.race.setLoaded('b', true); p.race.autoStart(p.conn(3));
    expect(v().startsAt).toBeNull(); // c is still loading
    p.set(9_000); p.race.setLoaded('c', true); p.race.autoStart(p.conn(3));
    expect(v()).toMatchObject({ startsAt: 12_000, loadingTrack: null, ready: [0, 1, 2] });
    p.set(12_000);
    expect(p.race.autoStart(p.conn(3))).toBe(true);
    expect(p.race.phase).toBe('countdown');
    expect(p.moves).toEqual(['two']);
  });

  it('goes without a driver who takes too long to load the new track', () => {
    const p = lobby();
    p.race.vote('a', 'two'); p.race.vote('b', 'two');
    p.set(35_000); p.race.autoStart(p.conn(3)); // 10 s before the 45 s start: votes lock
    expect(p.moves).toEqual(['two']);
    p.set(40_000); p.race.setLoaded('a', true); p.race.setLoaded('b', true); p.race.autoStart(p.conn(3));
    expect(p.race.view(() => 0).startsAt).toBeNull();
    p.set(80_001); p.race.autoStart(p.conn(3));
    expect(p.race.view(() => 0).startsAt).toBe(83_001);
    p.set(83_001);
    expect(p.race.autoStart(p.conn(3))).toBe(true);
    expect(p.race.isRacer('c')).toBe(false);
  });

  it('draws a tied track at random, even against the current one', () => {
    const p = lobby();
    p.race.vote('a', 'one'); p.race.vote('b', 'two');
    p.set(60_000);
    p.race.autoStart(p.conn(3));
    expect(p.moves).toEqual(['two']); // random 0.5 picks the second of [one, two]
  });
  it('keeps the current track with no votes', () => {
    const p = lobby();
    p.set(60_000);
    expect(p.race.autoStart(p.conn(3))).toBe(true);
    expect(p.moves).toEqual([]);
  });

  it('has no host and fixed laps, and waits for a second loaded driver', () => {
    const { race, conn, sync, set } = pub();
    sync(1); race.setLoaded('a', true);
    race.setLaps('a', 10);
    expect(race.start('a', conn(1))).toBe(false);
    expect(race.laps).toBe(3);
    set(100_000);
    expect(race.autoStart(conn(1))).toBe(false);
    expect(race.view(() => 0)).toMatchObject({ host: null, auto: true, startsAt: null });
  });

  it('starts 45 s after a second driver loads; a late arrival watches', () => {
    const { race, conn, sync, set } = pub();
    sync(2); race.setLoaded('a', true); race.setLoaded('b', true);
    race.autoStart(conn(2));
    expect(race.view(() => 0).startsAt).toBe(45_000);
    set(40_000); sync(3); // c arrives with 5 s left, after the votes locked
    race.autoStart(conn(3));
    expect(race.view(() => 0).startsAt).toBe(45_000);
    set(45_000);
    expect(race.autoStart(conn(3))).toBe(true);
    expect(race.phase).toBe('countdown');
    expect(race.isRacer('c')).toBe(false); // still loading: watches this one
  });

  it('starts 10 s after everyone is ready, and 10 s after the room fills', () => {
    const a = pub();
    a.sync(2); a.race.setLoaded('a', true); a.race.setLoaded('b', true);
    a.race.autoStart(a.conn(2));
    a.set(2_000); a.race.setReady('a', true); a.race.setReady('b', true);
    a.race.autoStart(a.conn(2));
    expect(a.race.view(() => 0).startsAt).toBe(12_000);
    const f = pub(2);
    f.set(1_000); f.sync(2); f.race.setLoaded('a', true); f.race.setLoaded('b', true);
    f.race.autoStart(f.conn(2));
    expect(f.race.view(() => 0).startsAt).toBe(11_000);
  });

  it('sits out a driver who skipped two races until they press Ready', () => {
    const { race, conn, sync, set } = pub();
    sync(2); race.setLoaded('a', true); race.setLoaded('b', true);
    let t = 0;
    for (let n = 0; n < 2; n++) {
      race.autoStart(conn(2)); t = race.view(() => 0).startsAt!; set(t);
      race.autoStart(conn(2));
      race.onGrid('a'); race.onGrid('b'); race.checkGrid(['a', 'b']);
      t += 20_000; set(t); race.tick();
      race.onState('a', L - 5, t); race.onState('a', 5, t + 100); // a crosses the line; b never moves
      race.onGrid('a'); race.onGrid('b'); race.checkGrid(['a', 'b']);
      t += 20_000; set(t); race.tick();
      race.drop('a'); race.drop('b'); race.tick();
      expect(race.phase).toBe('results');
      t += 30_000; set(t); race.tick();
      expect(race.phase).toBe('lobby');
    }
    race.autoStart(conn(2));
    expect(race.view(() => 0).startsAt).toBeNull(); // b sits out: only one driver left
    race.setReady('b', true);
    race.autoStart(conn(2));
    expect(race.view(() => 0).startsAt).not.toBeNull();
  });
});

describe('race again', () => {
  it('starts a new race from the results once every connected player asks', () => {
    const { race, players, at } = setup();
    race.setLoaded('a', true); race.setLoaded('b', true);
    race.setReady('a', true); race.setReady('b', true);
    race.start('a', players);
    expect(race.view(() => 0).ready).toEqual([]); // ready resets for the race
    race.onGrid('a'); race.onGrid('b'); race.checkGrid(['a', 'b']);
    at(20_000);
    race.drop('a'); race.drop('b'); at(21_000);
    expect(race.phase).toBe('results');
    race.setReady('a', true);
    expect(race.raceAgain(players)).toBe(false);
    expect(race.raceAgain([players[0]])).toBe(true); // b left
    expect(race.phase).toBe('countdown');
  });
});

describe('public room guards', () => {
  function pub() {
    let t = 0;
    const race = new Race(L, MIN_LAP, () => t, () => 0.5, () => {}, { maxCars: () => 8, track: () => 'one', tracks: ['one'], move: () => true });
    const ids = ['a', 'b', 'c'];
    const conn = (n: number) => ids.slice(0, n).map((userId, slot) => ({ userId, slot }));
    return { race, conn, set: (ms: number) => { t = ms; }, sync: (n: number) => race.syncPlayers(ids.slice(0, n)) };
  }

  it('keeps the start fixed once votes lock, however many arrive, and rides out a quick reload', () => {
    const { race, conn, set, sync } = pub();
    sync(2); race.setLoaded('a', true); race.setLoaded('b', true);
    race.autoStart(conn(2));
    expect(race.view(() => 0).startsAt).toBe(45_000);
    // c keeps leaving and coming back near the end
    for (const ms of [36_000, 40_000, 44_000]) { set(ms); race.syncPlayers(['a', 'b']); race.syncPlayers(['a', 'b', 'c']); race.autoStart(conn(3)); }
    expect(race.view(() => 0).startsAt).toBe(45_000);
    // b reloads: briefly not loaded, back within 10 s: the wait is kept
    set(20_000);
    const q = pub(); q.sync(2); q.race.setLoaded('a', true); q.race.setLoaded('b', true); q.race.autoStart(q.conn(2));
    q.set(30_000); q.race.setLoaded('b', false); q.race.autoStart(q.conn(2));
    q.set(36_000); q.race.setLoaded('b', true); q.race.autoStart(q.conn(2));
    expect(q.race.view(() => 0).startsAt).toBe(45_000);
  });

  it('needs two loaded drivers to race again in a public room, ignoring anyone still loading', () => {
    const { race, conn, set, sync } = pub();
    sync(3); for (const id of ['a', 'b']) race.setLoaded(id, true);
    race.autoStart(conn(2)); set(45_000); race.autoStart(conn(2));
    race.onGrid('a'); race.onGrid('b'); race.checkGrid(['a', 'b']);
    set(70_000); race.tick(); race.drop('a'); race.drop('b'); set(71_000); race.tick();
    expect(race.phase).toBe('results');
    race.setReady('c', true); // still loading: not taken
    expect(race.view((id) => ['a', 'b', 'c'].indexOf(id)).ready).toEqual([]);
    race.setReady('a', true);
    expect(race.raceAgain(conn(1))).toBe(false); // alone in a public room
    expect(race.raceAgain(conn(3))).toBe(false); // b has not asked
    race.setReady('b', true);
    expect(race.raceAgain(conn(3))).toBe(true); // c is loading: watches
    expect(race.isRacer('c')).toBe(false);
  });
});

describe('locked votes', () => {
  it('keep the start they were locked for when someone arrives afterwards', () => {
    let t = 0;
    const race = new Race(L, MIN_LAP, () => t, () => 0.5, () => {}, { maxCars: () => 8, track: () => 'one', tracks: ['one'], move: () => true });
    race.syncPlayers(['a', 'b']);
    race.setLoaded('a', true); race.setLoaded('b', true);
    race.setReady('a', true); race.setReady('b', true);
    const conn = (ids: string[]) => ids.map((userId, slot) => ({ userId, slot }));
    race.autoStart(conn(['a', 'b']));
    expect(race.view(() => 0)).toMatchObject({ startsAt: 10_000, locked: true });
    t = 3_000; race.syncPlayers(['a', 'b', 'c']); race.autoStart(conn(['a', 'b', 'c'])); // c arrives: not ready, still loading
    expect(race.view(() => 0).startsAt).toBe(10_000);
    t = 10_000;
    expect(race.autoStart(conn(['a', 'b', 'c']))).toBe(true);
    expect(race.isRacer('c')).toBe(false);
  });
});

describe('majority ready', () => {
  function three() {
    let t = 0;
    const race = new Race(L, MIN_LAP, () => t, () => 0.5);
    const conn = ['a', 'b', 'c'].map((userId, slot) => ({ userId, slot }));
    race.syncPlayers(conn.map((p) => p.userId));
    for (const p of conn) race.setLoaded(p.userId, true);
    return { race, conn, set: (ms: number) => { t = ms; } };
  }
  const view = (race: Race) => race.view((id) => ['a', 'b', 'c'].indexOf(id));

  it('starts a private race with the ready drivers 20 s after most are ready, the host away', () => {
    const { race, conn, set } = three();
    race.setReady('b', true);
    race.hostless(conn);
    expect(view(race).quorumAt).toBeNull(); // one driver is not a majority
    race.setReady('c', true);
    race.hostless(conn);
    expect(view(race).quorumAt).toBe(20_000);
    set(19_999); expect(race.hostless(conn)).toBe(false);
    set(20_000); expect(race.hostless(conn)).toBe(true);
    expect(race.phase).toBe('countdown');
    expect(view(race).racers.sort()).toEqual([1, 2]); // a (the host) watches
  });

  it('drops the timer when the majority goes, and leaves an all-ready start to the host', () => {
    const { race, conn, set } = three();
    race.setReady('b', true); race.setReady('c', true);
    race.hostless(conn);
    race.setReady('c', false);
    race.hostless(conn);
    expect(view(race).quorumAt).toBeNull();
    race.setReady('a', true); race.setReady('c', true);
    set(60_000);
    expect(race.hostless(conn)).toBe(false);
    expect(view(race).quorumAt).toBeNull();
  });

  it('races again from the results with the majority, and removes a player left out three times', () => {
    const { race, conn, set } = three();
    let t = 0;
    for (let n = 0; n < 3; n++) {
      race.setReady('a', true); race.setReady('b', true);
      if (race.phase === 'lobby') race.hostless(conn); else race.raceAgain(conn);
      t += 20_000; set(t);
      expect(race.phase === 'lobby' ? race.hostless(conn) : race.raceAgain(conn)).toBe(true);
      expect(race.takeKicks()).toEqual(n === 2 ? ['c'] : []);
      race.onGrid('a'); race.onGrid('b'); race.checkGrid(['a', 'b']);
      t += 20_000; set(t); race.tick();
      race.drop('a'); race.drop('b'); race.tick();
      expect(race.phase).toBe('results');
    }
  });

  it('drops the majority countdown when the server starts draining', () => {
    const { race, conn } = three();
    race.setReady('b', true); race.setReady('c', true);
    race.hostless(conn);
    expect(view(race).quorumAt).not.toBeNull();
    race.drain();
    expect(view(race).quorumAt).toBeNull();
  });

  it('never removes the host of a private room for sitting races out', () => {
    const { race, conn, set } = three();
    let t = 0;
    for (let n = 0; n < 3; n++) {
      race.setReady('b', true); race.setReady('c', true);
      if (race.phase === 'lobby') race.hostless(conn); else race.raceAgain(conn);
      t += 20_000; set(t);
      expect(race.phase === 'lobby' ? race.hostless(conn) : race.raceAgain(conn)).toBe(true);
      race.onGrid('b'); race.onGrid('c'); race.checkGrid(['b', 'c']);
      t += 20_000; set(t); race.tick();
      race.drop('b'); race.drop('c'); race.tick();
    }
    expect(race.takeKicks()).toEqual([]); // a is the host
  });

  it('takes a player off the idle count once they press Ready', () => {
    const { race, conn, set } = three();
    let t = 0;
    for (let n = 0; n < 3; n++) {
      race.setReady('a', true); race.setReady('b', true);
      if (n === 2) race.setReady('c', true);
      if (race.phase === 'lobby') race.hostless(conn); else race.raceAgain(conn);
      t += 20_000; set(t);
      if (race.phase === 'lobby') race.hostless(conn); else race.raceAgain(conn);
      race.onGrid('a'); race.onGrid('b'); race.onGrid('c'); race.checkGrid(['a', 'b', 'c']);
      t += 20_000; set(t); race.tick();
      race.drop('a'); race.drop('b'); race.drop('c'); race.tick();
      expect(race.phase).toBe('results');
    }
    expect(race.takeKicks()).toEqual([]);
  });
});

describe('grid order', () => {
  it('draws the grid at random each race, not by join order, and a restart keeps it', () => {
    const rolls = [0, 0, 0.9, 0.9];
    const race = new Race(L, MIN_LAP, () => 0, () => rolls.shift() ?? 0, () => {});
    const players = [{ userId: 'a', slot: 0 }, { userId: 'b', slot: 1 }, { userId: 'c', slot: 2 }];
    race.syncPlayers(players.map((p) => p.userId));
    const slotOf = (id: string) => players.find((p) => p.userId === id)?.slot;
    const boxOf = (slot: number) => { const v = race.view(slotOf); return v.boxes[v.racers.indexOf(slot)]; };
    for (const p of players) race.setReady(p.userId, true);
    expect(race.start('a', players)).toBe(true);
    expect([0, 1, 2].map(boxOf)).toEqual([2, 0, 1]); // b, c, a
    for (const p of players) race.voteRestart(p.userId, true, players);
    expect([0, 1, 2].map(boxOf)).toEqual([2, 0, 1]);
  });

  it('a restart keeps every box, even with a driver gone', () => {
    const rolls = [0, 0, 0.9, 0.9];
    const race = new Race(L, MIN_LAP, () => 0, () => rolls.shift() ?? 0, () => {});
    const players = [{ userId: 'a', slot: 0 }, { userId: 'b', slot: 1 }, { userId: 'c', slot: 2 }];
    race.syncPlayers(players.map((p) => p.userId));
    const slotOf = (id: string) => players.find((p) => p.userId === id)?.slot;
    for (const p of players) race.setReady(p.userId, true);
    race.start('a', players);
    const left = players.filter((p) => p.userId !== 'b'); // b (box 0) leaves; a and c vote to restart
    for (const p of left) race.voteRestart(p.userId, true, left);
    const v = race.view(slotOf);
    expect(v.racers.map((s, i) => [s, v.boxes[i]])).toEqual([[0, 2], [2, 1]]);
  });

  it('results carry each driver\'s seat and grid box apart', () => {
    let t = 0;
    const results: RaceResult[] = [];
    const race = new Race(L, MIN_LAP, () => t, () => 0, (r) => results.push(r));
    const players = [{ userId: 'a', slot: 0 }, { userId: 'b', slot: 1 }];
    race.syncPlayers(['a', 'b']);
    race.setLaps('a', 1);
    race.setReady('a', true); race.setReady('b', true);
    race.start('a', players); // the draw swaps them: a box 1, b box 0
    race.onGrid('a'); race.onGrid('b');
    race.checkGrid(['a', 'b']);
    const goAt = race.view(() => 0).goAt!;
    const at = (ms: number) => { t = ms; race.tick(); };
    at(goAt);
    race.onState('a', L - 10, goAt); race.onState('b', L - 18, goAt);
    drive(race, 'a', { t: goAt, d: -10 }, L + 50, 70, at);
    drive(race, 'b', { t: goAt, d: -18 }, L + 50, 66, at);
    expect(results[0].rows.map((r) => [r.userId, r.slot, r.grid])).toEqual([['a', 0, 1], ['b', 1, 0]]);
  });
});

describe('after the finish', () => {
  function raced() {
    let t = 0;
    const results: RaceResult[] = [];
    const race = new Race(L, MIN_LAP, () => t, () => 0.5, (r) => results.push(r));
    const players = [{ userId: 'a', slot: 0 }, { userId: 'b', slot: 1 }];
    race.syncPlayers(['a', 'b']);
    race.setLoaded('a', true); race.setLoaded('b', true);
    race.setLaps('a', 1);
    race.setReady('a', true); race.setReady('b', true);
    race.start('a', players);
    race.onGrid('a'); race.onGrid('b');
    race.checkGrid(['a', 'b']);
    const goAt = race.view(() => 0).goAt!;
    const at = (ms: number) => { t = ms; race.tick(); };
    at(goAt);
    race.onState('a', L - 10, goAt); race.onState('b', L - 18, goAt);
    drive(race, 'a', { t: goAt, d: -10 }, L + 50, 70, at); // a finishes
    const b = drive(race, 'b', { t: goAt, d: -18 }, L * 0.5, 60, at); // b still running
    return { race, results, at, b };
  }

  it('lets a finished driver vote to race again while others still run, but not one still running', () => {
    const { race } = raced();
    race.setReady('b', true);
    race.setReady('a', true);
    expect(race.view((id) => (id === 'a' ? 0 : 1)).ready).toEqual([0]);
  });

  it('holds a race-again vote cast while spectating until the results have shown a while', () => {
    const { race, at, b } = raced();
    race.setReady('a', true);
    drive(race, 'b', b, L + 50, 60, at); // b finishes: results
    expect(race.phase).toBe('results');
    const t0 = race.view(() => 0).lobbyAt!; // the results' own clock: lobbyAt is resultsAt + RESULTS_MS
    race.setReady('b', true);
    const players = [{ userId: 'a', slot: 0 }, { userId: 'b', slot: 1 }];
    expect(race.raceAgain(players)).toBe(false); // a's early vote waits
    at(t0 - 90_000 + RESULTS_SHOWN_MS);
    expect(race.raceAgain(players)).toBe(true);
  });

  it('ignores a restart vote from a driver who has finished', () => {
    const { race } = raced();
    expect(race.voteRestart('a', true, [{ userId: 'a', slot: 0 }, { userId: 'b', slot: 1 }])).toBe(false);
    expect(race.view(() => 0).restart).toEqual([]);
  });

  it('keeps a finished driver\'s time and place when they leave before the results', () => {
    const { race, results, at, b } = raced();
    race.syncPlayers(['b']);
    race.drop('a');
    drive(race, 'b', b, L + 50, 60, at);
    expect(results[0].rows.map((r) => [r.userId, r.position, r.status])).toEqual([['a', 1, 'finished'], ['b', 2, 'finished']]);
  });
});
