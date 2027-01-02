// Races against the computer with a stand-in for the player: the autopilot at a given pace, blind to the others.
import { between } from './manners';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Car, idleControls } from '../car';
import { footprint } from '../contact';
import { qFromAxisAngle, qRotate, v3 } from '../math';
import { car2026 } from '../params';
import { terrainFromBin, type TrackData } from '../track/data';
import { gridPose, sideOf } from '../track/grid';
import { TrackGround } from '../track/ground';
import { RaceDriver } from '../track/raceDriver';
import { racingLine } from '../track/racingLine';
import { collideWalls } from '../track/walls';
import { BotRace } from './botRace';
import { touching } from './bump';
import { cornersOf, nextCorner } from './corners';
import { Spin } from './spin';
import { LEVEL, type Level } from './levels';
import { Rider, type Seen } from './rider';

const dir = 'public/track/bergspiel', data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData, bin = readFileSync(`${dir}/terrain.bin`);
const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
const { offsets, practice } = JSON.parse(readFileSync(`${dir}/raceline.json`, 'utf8')) as { offsets: number[]; practice: number[] };
const base = new RaceDriver(ground, racingLine(data, car2026(), offsets), car2026(), { practice });
const stranger = new RaceDriver(ground, racingLine(data, car2026(), offsets), car2026()); // without practice, as on a player-made track
const DT = 1 / 1000;

function start(o: { level?: Level; rivals?: number; seed?: number; laps?: number; pace?: number } = {}) {
  const params = car2026(), player = new Car(params, ground), rivals = o.rivals ?? 4;
  const race = new BotRace({ ground, params: car2026(), driver: base, player, rivals, level: o.level ?? 'medium', laps: o.laps ?? 1, seed: o.seed ?? 1 });
  const box = gridPose(ground, race.box, footprint(params).front), me = base.copy();
  player.reset(v3(box.x, 0, box.z), box.heading);
  race.place();
  me.pacing = (s) => base.targetAt(s, o.pace ?? 0.8);
  const lights: string[] = [];
  let stuck = 0;
  /** Runs until `until` s of racing. `knock`: a wall hit, m/s, for the first step. */
  const run = (until: number, each?: () => void, knock = 0) => {
    while (race.held) { const what = race.tick(0.02); if (what) lights.push(what); }
    for (let k = 0; race.time < until && race.phase !== 'over'; k++) {
      let wall = 0;
      if (!race.takes(DT)) {
        player.step(DT, { ...idleControls(), ...me.drive(player), ...(race.time < 0.3 && { throttle: 0 }) });
        wall = collideWalls(player, ground);
      }
      race.step(DT, k === 0 ? Math.max(wall, knock) : wall);
      stuck = player.forwardSpeed < 2 && race.time > 5 ? stuck + DT : 0;
      if (stuck > 2.5) { // the reset key
        const p = ground.poseAt(race.player.s);
        stuck = 0;
        player.reset(v3(p.x, 0, p.z), p.heading, 60 / 3.6);
        race.recovered();
      }
      if (k % 100 === 0) each?.();
    }
  };
  const gaps = () => race.racers.slice(1).map((r) => race.gap(r, race.player));
  return { race, player, me, run, gaps, lights };
}

describe('race against the computer', () => {
  it('punishes the player: rivals come out of the slipstream and past', () => {
    const tries = new Set<number>(), defends = new Set<number>();
    let passes = 0;
    for (const seed of [1, 2]) {
      const { race, run } = start({ level: 'medium', pace: 0.82, laps: 2, seed });
      const towed = race.racers.map(() => -Infinity), past = new Set<number>();
      run(110, () => {
        for (const r of race.racers.slice(1)) {
          const ds = r.progress - race.player.progress, what = race.doing(r);
          if (r.towBy === 0 && r.tow > 0.06 && ds < 0) towed[r.id] = race.time;
          if (what === 'defend') defends.add(r.id);
          if (what === 'attack') tries.add(r.id);
          if (tries.has(r.id) && race.time < towed[r.id] + 20 && ds > 5) past.add(r.id); // side by side can last a few corners
        }
      });
      passes += past.size;
    }
    expect(tries.size).toBeGreaterThanOrEqual(3); // nobody has either as their part
    expect(defends.size).toBeGreaterThanOrEqual(3);
    expect(passes).toBeGreaterThanOrEqual(1);
  }, 180_000); // over a minute on a slow CI machine
  it('lines everyone up in their own box and starts them with five lights', () => {
    const { race, run, lights } = start({ rivals: 4 });
    const at = race.racers.map((r) => r.progress);
    expect(new Set(at.map((p) => Math.round(p))).size).toBe(5);
    expect(at.filter((p) => p > at[0])).toHaveLength(2); // the player starts in the middle
    expect(Math.max(...at)).toBeLessThan(0);
    run(3);
    expect(lights).toEqual(['light', 'light', 'light', 'light', 'light', 'go']);
    for (const r of race.racers) expect(r.car.forwardSpeed).toBeGreaterThan(8);
  });

  it('the rivals stay with a slow and a quick player', { timeout: 60_000 }, () => {
    for (const pace of [0.6, 0.95]) {
      const { run, gaps } = start({ pace });
      let near = 0, seen = 0, far = 0;
      run(45, () => { const g = gaps(); seen++; if (Math.min(...g.map(Math.abs)) < 3) near++; far = Math.max(far, ...g); });
      expect(near / seen).toBeGreaterThan(0.9);
      expect(far).toBeLessThan(9);
    }
  });

  it('when the player crashes the rivals ease off, and the race comes back together', { timeout: 60_000 }, () => {
    const { race, player, run, gaps } = start();
    run(20);
    const before = Math.max(...race.racers.slice(1).map((r) => r.car.forwardSpeed));
    expect(before).toBeGreaterThan(20);
    player.state.vel = v3(0, 0, 0); // stopped dead by the wall
    run(20.05, undefined, 30);
    expect(race.crashes.filter((c) => c.id === 0)).toEqual([]); // the wheel stays the player's
    let far = 0;
    run(50, () => { far = Math.max(far, ...gaps()); });
    expect(far).toBeLessThan(9);
    expect(Math.min(...gaps().map(Math.abs))).toBeLessThan(3);
    expect(player.forwardSpeed).toBeGreaterThan(5);
  });

  it('a knock the player drives on from puts nobody else in a spin', { timeout: 60_000 }, () => {
    for (const seed of [1, 2]) {
      const { race, run } = start({ seed });
      run(20);
      run(20.05, undefined, 30);
      run(27);
      expect(race.crashes.filter((c) => c.why === 'caught')).toEqual([]);
    }
  });

  it('finishes with everyone placed, in the order they crossed the line', { timeout: 60_000 }, () => {
    const { race, run } = start({ rivals: 2 });
    run(200);
    expect(race.phase).toBe('over');
    const res = race.results();
    expect(res.map((r) => r.place)).toEqual([1, 2, 3]);
    expect(res.map((r) => r.id).sort()).toEqual([0, 1, 2]);
    expect([...res].sort((a, b) => a.time - b.time)).toEqual(res);
    expect(res[2].time - res[0].time).toBeLessThan(15);
    expect(res[0].time).toBeGreaterThan(65); // no lap record either
  });

  it('strikes the player for track limits as online races do, and adds the penalty to their time', { timeout: 60_000 }, () => {
    const { race, run } = start({ rivals: 2 });
    expect(race.breach()).toBe(false); // on the grid
    run(5);
    Object.assign(race, { hitAt: -Infinity });
    for (const n of [1, 2, 3]) { expect(race.breach()).toBe(true); expect(race.stand()).toBe(n); }
    expect(race.breach()).toBe(true);
    race.cancel(); // a spin: it cost enough
    expect(race.stand()).toBe(0);
    expect(race.penalty).toBe(0); // three warnings
    race.breach();
    expect(race.stand()).toBe(4);
    expect(race.penalty).toBe(5);
    Object.assign(race, { hitAt: race.time }); // a rival has just run into them
    expect(race.breach()).toBe(false);
    expect(race.stand()).toBe(0);
    run(200);
    const me = race.results().find((r) => r.id === 0)!;
    expect(me.penalty).toBe(5);
    expect(me.time).toBeCloseTo(race.player.finished! + 5, 6);
    expect(race.standings().map((r) => r.id)).toEqual(race.results().map((r) => r.id));
  });

  it('a knock excuses leaving the track only when the rival gave it, and never a corner cut', () => {
    const knock = (mine: number, theirs: number) => {
      const { race, player } = start({ rivals: 2 }), other = race.racers[1], s = 2000;
      while (race.held) race.tick(0.02);
      const put = (car: Car, at: number, v: number) => { const p = sideOf(ground, at, 0); car.reset(v3(p.x, 0, p.z), p.heading, v); };
      put(player, s, mine);
      put(other.car, s + (mine > theirs ? 4.6 : -4.6), theirs);
      race.place();
      race.step(DT, 0);
      return race;
    };
    expect(knock(50, 40).breach()).toBe(true); // they ran into it
    const race = knock(40, 50);
    expect(race.breach()).toBe(false);
    expect(race.stand(true)).toBe(1); // but it gained them over a second
    expect(race.penalty).toBe(10);
  });

  it('runs on until a penalty is settled, with the board and the result in the same order', { timeout: 60_000 }, () => {
    const { race, player, run } = start({ rivals: 2, level: 'easy', pace: 0.9 });
    run(8);
    Object.assign(race, { strikes: 1, cuts: 1 }); // +10 s
    const s = race.length - 30, p = sideOf(ground, s, 0); // the flag well before the rivals
    player.reset(v3(p.x, 0, p.z), p.heading, 60);
    Object.assign(race.player, { s, progress: s });
    for (const r of race.racers.slice(1)) Object.assign(r, { s: s - 300 * r.id, progress: s - 300 * r.id });
    for (const r of race.racers.slice(1)) { const q = sideOf(ground, r.s, 0); r.car.reset(v3(q.x, 0, q.z), q.heading, 40); }
    run(60, () => { if (race.player.finished !== null) expect(race.standings().map((r) => r.id)).toEqual(race.results().map((r) => r.id)); });
    expect(race.phase).toBe('over');
    for (const r of race.results()) if (r.estimated) expect(r.time).toBeGreaterThan(race.player.finished! + 10);
    expect(race.results().find((r) => r.id === 0)!.place).toBeGreaterThan(1);
  });

  it('a strike open at the flag can still be settled', { timeout: 60_000 }, () => {
    const { race, run } = start({ rivals: 2 });
    run(8);
    Object.assign(race, { strikes: 3, hitAt: -Infinity });
    expect(race.breach()).toBe(true);
    Object.assign(race.player, { finished: race.time });
    expect(race.penalty).toBe(5);
    expect(race.breach()).toBe(false);
    race.cancel();
    expect(race.penalty).toBe(0);
  });

  // Everyone used to brake at once on the line.
  it('nobody spins while slowing after the flag', { timeout: 60_000 }, () => {
    const { race, player, me, run } = start();
    run(8);
    race.racers.forEach((r, i) => { // nose to tail, flat out, on the last straight
      const s = race.length - 150 - 12 * i, p = sideOf(ground, s, me.offset[Math.round(s / data.step) % ground.n]);
      r.car.reset(v3(p.x, 0, p.z), p.heading, 65);
      Object.assign(r, { s, progress: s, spin: null, ghost: false });
    });
    const before = race.crashes.length;
    while (race.player.finished === null || race.time < race.player.finished + 8) {
      if (!race.takes(DT)) player.step(DT, { ...idleControls(), ...me.drive(player) });
      race.step(DT, 0);
      expect(race.time).toBeLessThan(40);
    }
    expect(race.racers.every((r) => r.finished !== null)).toBe(true);
    expect(race.crashes.slice(before)).toEqual([]);
  });

  it('an attack costs the rival its battery, and the player with some left then gains on it down a straight', { timeout: 60_000 }, () => {
    const { race, run } = start({ level: 'medium', pace: 0.82, laps: 2 });
    const from = new Map<number, number>(), spent: number[] = [];
    run(70, () => {
      for (const r of race.racers.slice(1)) {
        const on = race.doing(r) === 'attack', { charge } = race.power(r);
        if (on && !from.has(r.id)) from.set(r.id, charge);
        if (!on && from.has(r.id)) { spent.push(from.get(r.id)! - charge); from.delete(r.id); }
      }
    });
    expect(spent.length).toBeGreaterThan(1);
    expect(Math.max(...spent)).toBeGreaterThan(0.15);
    // Side by side at 216 km/h, one with an empty battery and one with half of it: 5 s down the straight.
    const s = ground.length - 300, go = (soc: number, boost: boolean) => {
      const car = new Car(car2026(), ground), d = base.copy(), p = sideOf(ground, s, d.offset[Math.round(s / data.step) % ground.n]);
      car.params.assists.autoShift = true;
      car.reset(v3(p.x, 0, p.z), p.heading, 60);
      car.state.soc = soc * car.params.powertrain.esCapacity;
      for (let t = 0; t < 5; t += DT) car.step(DT, { ...idleControls(), ...d.drive(car), throttle: 1, brake: 0, shiftUp: false, shiftDown: false, deploy: boost, boost });
      const at = ground.locate(car.state.pos.x, car.state.pos.z)!.s;
      return at < s ? at + ground.length : at;
    };
    expect(go(0.5, true) - go(0.09, false)).toBeGreaterThan(footprint(car2026()).front * 4); // two car lengths and more
  });

  it('is the same race again with the same seed, and another with a new one', { timeout: 60_000 }, () => {
    const end = (seed: number) => { const { race, run } = start({ rivals: 2, seed }); run(15); return race.racers.map((r) => r.progress); };
    const one = end(5);
    expect(end(5)).toEqual(one);
    expect(end(6)).not.toEqual(one);
  });

  // The player takes a knock as everyone does (bump.ts).
  for (const [who, mine] of [['a rival runs into the player', false], ['the player runs into a rival', true], ['a rival runs into another', null]] as const) for (const by of [4, 14]) {
    it(`${who} at ${by} m/s: they share the knock, and both drive on`, () => {
      const { race, player, run } = start({ rivals: 2 });
      run(12);
      const [me, one, two] = race.racers, [front, back] = mine === null ? [one, two] : mine ? [one, me] : [me, one], s = race.length - 300, far = mine === null ? me : two;
      const p = ground.poseAt(s), q = ground.poseAt(s - 250), dir = qRotate(qFromAxisAngle(v3(0, 1, 0), p.heading), v3(1, 0, 0)), side = v3(-dir.z, 0, dir.x), long = footprint(player.params).front - footprint(player.params).rear;
      front.car.reset(v3(p.x + side.x * 0.8, 0, p.z + side.z * 0.8), p.heading, 45 - by);
      back.car.reset(v3(p.x - dir.x * (long + 0.05), 0, p.z - dir.z * (long + 0.05)), p.heading, 45);
      far.car.reset(v3(q.x, 0, q.z), q.heading, 25);
      for (const r of race.racers) { r.spin = null; r.ghost = false; }
      race.place();
      let ghost = false, into = Infinity, turned = 0, won = 0, lost = 0;
      for (const until = race.time + 0.5; race.time < until;) {
        const was = [front, back].map((r) => r.car.forwardSpeed);
        player.step(DT, idleControls());
        const mid = player.forwardSpeed;
        race.step(DT, 0);
        if (front === me) won += player.forwardSpeed - mid; else if (back === me) lost += mid - player.forwardSpeed;
        else { won += Math.max(0, front.car.forwardSpeed - was[0]); lost += Math.max(0, was[1] - back.car.forwardSpeed); }
        ghost ||= front.ghost || back.ghost;
        into = Math.min(into, between(front.car.state, back.car.state, footprint(player.params)).gap);
        turned = Math.max(turned, Math.abs(front.car.state.angVel.y), Math.abs(back.car.state.angVel.y));
      }
      if (front === me) { expect(won).toBeGreaterThan(0.4 * by); expect(won).toBeLessThan(0.65 * by); }
      if (back === me) { expect(lost).toBeGreaterThan(0.4 * by); expect(lost).toBeLessThan(0.65 * by); }
      expect(ghost).toBe(false);
      expect(into).toBeLessThan(0.02); // they do touch
      expect(into).toBeGreaterThan(-0.2); // and are not in each other
      expect(turned).toBeLessThan(0.85); // rad/s: nobody is sent spinning
      expect(race.crashes.filter((c) => c.t > race.time - 0.5)).toEqual([]);
    });
  }

  it.each(['stands still', 'spins'] as const)('a hit is a hit, however hard: the player does not go through a rival that %s', { timeout: 60_000 }, (what) => {
    const { race, player, run } = start({ rivals: 2 });
    run(12);
    const [, rival, far] = race.racers, s = race.length - 300, long = footprint(player.params).front - footprint(player.params).rear;
    const put = (car: Car, at: number, v: number) => { const p = ground.poseAt(at); car.reset(v3(p.x, 0, p.z), p.heading, v); };
    put(player, s, 50); put(rival.car, s + long + 0.5, 0); put(far.car, s - 250, 25);
    for (const r of race.racers) { r.spin = null; r.ghost = false; }
    race.place();
    if (what === 'spins') rival.spin = new Spin(rival.car, ground, 1);
    let ghost = false;
    for (let t = 0; t < 0.3; t += DT) { player.step(DT, idleControls()); race.step(DT, 0); ghost ||= rival.ghost; }
    expect(ghost).toBe(false);
    expect(player.forwardSpeed).toBeLessThan(32); // it costs them half their speed
    expect(rival.car.state.vel.x ** 2 + rival.car.state.vel.z ** 2).toBeGreaterThan(18 ** 2); // which the other one gets
  });

  it('rivals keep off a player who takes no notice of them', { timeout: 60_000 }, () => {
    let theirs = 0, seconds = 0;
    for (const seed of [1, 2]) {
      const { race, player, run } = start({ level: 'hard', pace: 0.85, laps: 2, seed }), step = race.step.bind(race), last = race.racers.map(() => -9);
      race.step = (dt, wall) => {
        for (const r of race.racers.slice(1)) {
          const t = r.ghost || race.player.ghost ? null : touching(player, r.car);
          if (!t) continue;
          const its = r.car.state.vel.x * t.nx + r.car.state.vel.z * t.nz, mine = -(player.state.vel.x * t.nx + player.state.vel.z * t.nz); // m/s each comes at the other
          if (race.time - last[r.id] > 1 && its + mine > 1 && its > mine) theirs++;
          last[r.id] = race.time;
        }
        step(dt, wall);
      };
      run(60);
      seconds += race.time;
      expect(race.crashes.filter((c) => c.id === 0)).toEqual([]);
    }
    expect((100 * theirs) / seconds).toBeLessThan(3);
  });

  it('a rival behind with more in its battery uses it down the straight, and goes past', { timeout: 60_000 }, () => {
    const cap = car2026().powertrain.esCapacity, corners = cornersOf(base, ground.length), brake = nextCorner(corners, 1900, ground.length)!.corner.brake;
    let past = 0;
    for (const seed of [1, 2, 3]) {
      const { race, run } = start({ seed, laps: 3, pace: 0.85 });
      run(12);
      const put = (id: number, s: number, soc: number, v: number) => {
        const r = race.racers[id], p = sideOf(ground, s, base.offset[Math.round(s / data.step) % ground.n]);
        r.car.reset(v3(p.x, 0, p.z), p.heading, v);
        r.car.state.soc = soc * cap;
      };
      race.racers.forEach((_, id) => put(id, id === 0 ? brake - 560 : id === 1 ? brake - 578 : brake - 700 - 40 * id, id === 1 ? 0.6 : 0.05, 50));
      race.place();
      let best = -Infinity, used = 0, looks = 0;
      const until = race.time + 9;
      run(until, () => {
        const d = race.racers[1].progress - race.player.progress;
        if (d < 0 && race.racers[1].s < brake - 60) { looks++; if (race.racers[1].car.state.mgukPower > 1e5) used++; }
        best = Math.max(best, d);
      });
      expect(used / looks).toBeGreaterThan(0.6);
      if (best > 0) past++;
    }
    expect(past).toBeGreaterThanOrEqual(2);
  });

  it('the slipstream makes the player really quicker, 14 km/h and more in 5 s', () => {
    const go = (tow: boolean) => {
      const { race, player, run } = start({ rivals: 2, laps: 3 });
      run(10);
      const s0 = 1420, me = base.copy(), put = (car: Car, s: number, v: number) => { const p = sideOf(ground, s, me.offset[Math.round(s / data.step) % ground.n]); car.reset(v3(p.x, 0, p.z), p.heading, v); };
      put(player, s0, 55);
      race.place();
      Object.assign(race.player, { tow: 0, gain: 0 });
      for (let t = 0; t < 5; t += DT) {
        race.racers.slice(1).forEach((r, i) => { put(r.car, i || !tow ? s0 - 400 - 60 * i : (race.player.s + footprint(player.params).front - footprint(player.params).rear + 14) % ground.length, player.forwardSpeed); r.spin = null; r.ghost = false; });
        player.step(DT, { ...idleControls(), ...me.drive(player), throttle: 1, brake: 0, deploy: false });
        race.step(DT, 0);
      }
      return { kmh: player.forwardSpeed * 3.6, gain: race.player.gain * 3.6 };
    };
    const clear = go(false), behind = go(true);
    expect(clear.gain).toBeLessThan(1);
    expect(behind.kmh - clear.kmh).toBeGreaterThan(14);
    expect(behind.kmh - clear.kmh).toBeLessThan(35);
    expect(Math.abs(behind.gain - (behind.kmh - clear.kmh))).toBeLessThan(4); // what the meter says
  });

  // What it is about: somebody in the middle of the road, on no battery, is attacked down the straight, and not touched.
  it('a player in the middle of the road without the battery is passed down the straight all the same', { timeout: 60_000 }, () => {
    const line = (s: number) => base.offset[Math.round(s / data.step) % ground.n], cap = car2026().powertrain.esCapacity;
    const brake = nextCorner(cornersOf(base, ground.length), 1900, ground.length)!.corner.brake;
    let out = 0, beside = 0, past = 0;
    for (const seed of [1, 2, 3, 4]) {
      const { race, player, me, run } = start({ seed, laps: 3, pace: 0.93 });
      run(12);
      const put = (id: number, s: number, soc: number) => { const p = sideOf(ground, s, id ? line(s) : 0), c = race.racers[id].car; c.reset(v3(p.x, 0, p.z), p.heading, 60); c.state.soc = soc * cap; };
      race.racers.forEach((_, id) => put(id, id === 0 ? brake - 620 : id === 1 ? brake - 634 : brake - 900 - 60 * id, 0.4));
      race.place();
      me.shift = (s) => -line(s);
      const long = footprint(player.params).front - footprint(player.params).rear;
      let was = { out: false, beside: false, past: false };
      while (race.player.s < brake - 20) {
        run(race.time + 0.1);
        const r = race.racers[1], ds = r.progress - race.player.progress;
        if (ds < 0 && Math.abs(r.d - race.player.d) > 1.5) was.out = true;
        if (Math.abs(ds) < long && Math.abs(r.d - race.player.d) > 1.8) was.beside = true;
        was.past = ds > 0;
      }
      if (was.out) out++; if (was.beside) beside++; if (was.past) past++;
      expect(race.crashes.filter((c) => c.id === 0)).toEqual([]);
    }
    expect(out).toBeGreaterThanOrEqual(3);
    expect(beside).toBeGreaterThanOrEqual(3);
    expect(past).toBeGreaterThanOrEqual(2);
  });

  it('puts the player back where they lost it, never further on, and times no lap twice', { timeout: 60_000 }, () => {
    const { race, player, run } = start({ rivals: 2, laps: 3 });
    run(14);
    const lost = race.player.progress;
    // Off across the grass, 90 m on.
    for (let k = 0; k < 1500; k++) {
      const s = lost + 0.06 * k, p = sideOf(ground, s, data.halfWidth[Math.round(s / data.step) % ground.n] + 4);
      player.state.pos = v3(p.x, player.state.pos.y, p.z);
      race.step(DT, 0);
    }
    expect(race.player.progress).toBeGreaterThan(lost + 80);
    const to = race.back(), at = ground.locate(to.x, to.z)!;
    expect(Math.abs(at.s - lost)).toBeLessThan(3);
    expect(Math.abs(at.d)).toBeLessThan(data.halfWidth[Math.round(at.s / data.step) % ground.n]);
    player.reset(v3(to.x, 0, to.z), to.heading, 60 / 3.6);
    race.recovered();
    expect(Math.abs(race.player.progress - lost)).toBeLessThan(3);
    // Over the line, and back behind it: the lap counts once.
    const go = (s: number) => { const p = ground.poseAt((s + ground.length) % ground.length); player.reset(v3(p.x, 0, p.z), p.heading, 30); race.step(DT, 0); };
    for (let s = race.player.s; s < ground.length + 20; s += 20) go(s);
    expect(race.player.laps).toHaveLength(1);
    expect(race.repeats).toBe(false);
    go(-15);
    expect(race.repeats).toBe(true);
    go(5);
    expect(race.repeats).toBe(false);
    expect(race.player.laps).toHaveLength(1);
  });
});

describe('one rival at the wheel', () => {
  // On the last straight, where the racing line runs along the left edge: the only way past is on the right.
  const s = ground.length - 200, V = 60;
  const seat = () => {
    const car = new Car(car2026(), ground), p = sideOf(ground, s, stranger.offset[Math.round(s / data.step) % ground.n]);
    car.reset(v3(p.x, 0, p.z), p.heading, V);
    return new Rider(stranger, car, ground, () => 0.5);
  };
  const seen = (ds: number, side: number, v: number): Seen => ({ s: s + ds, side, d: 0, v, down: false, player: false, drift: 0 });

  it('goes round someone slower, but not across the nose of someone quicker coming past', () => {
    const lane = (...others: Seen[]) => { const r = seat(); r.ride(s, 0, 10, () => others, DT); return r.lane; };
    expect(lane(seen(25, 0, 45))).toBeGreaterThan(2);
    expect(3.5 - lane(seen(25, 0, 45), seen(-15, 3.5, 78))).toBeGreaterThan(2 * footprint(car2026()).half); // they still fit side by side
    expect(lane(seen(25, 0, 45), seen(-15, 3.5, 50))).toBeGreaterThan(2); // slower and behind: no reason to wait
  });

  it('brakes for the car it is still behind, though it has begun to pull out', () => {
    const pedals = (real: number) => { const r = seat(); r.moved(2.8); return r.ride(s, real, 10, () => [seen(8, 0, 30)], DT); };
    expect(pedals(0.3).brake).toBeGreaterThan(0.5); // steering for the next lane, not there yet
    expect(pedals(2.8).brake).toBe(0);
  });

  // Bergspiel's longest straight, well before the braking point.
  const corners = cornersOf(base, ground.length), to = nextCorner(corners, 1900, ground.length)!.corner, from = to.brake - 300;
  const guard = (level: Level, others: (t: number) => Seen[], seconds = 2.5) => {
    const car = new Car(car2026(), ground), p = sideOf(ground, from, base.offset[Math.round(from / data.step) % ground.n]);
    car.reset(v3(p.x, 0, p.z), p.heading, V);
    const r = new Rider(base, car, ground, () => 0.5, { corners, defence: LEVEL[level].defence });
    const lanes: number[] = [];
    for (let t = 0; t < seconds; t += DT) { r.ride(from, r.side, 10 + t, () => others(t), DT); lanes.push(r.side * to.inside); }
    return { r, lanes };
  };
  const at = (behind: number, side: number, v = V + 3): Seen => ({ s: from - behind, side, d: side + base.offset[Math.round((from - behind) / data.step) % ground.n], v, down: false, player: true, drift: 0 });

  it('covers the inside once with someone behind, and stays there', () => {
    const { r, lanes } = guard('hard', () => [at(25, 0)]);
    expect(r.guard).toBe(to);
    expect(lanes.at(-1)).toBeGreaterThan(2.5); // moved towards the inside
    for (let k = 1; k < lanes.length; k++) expect(lanes[k]).toBeGreaterThan(lanes[k - 1] - 1e-3); // one move, no weaving
    expect(guard('hard', () => []).r.guard).toBeNull(); // nobody there: rides its line
    expect(guard('easy', () => [at(25, 0)]).r.guard).toBeNull(); // too far back for a novice to notice
  });

  it('leaves room for someone already on the inside', () => {
    const { r, lanes } = guard('hard', () => [at(3, 4 * to.inside)]);
    expect(r.guard).toBeNull();
    expect(4 - Math.max(...lanes)).toBeGreaterThan(2 * footprint(car2026()).half);
  });

  it('does not start to move across on the brakes', () => {
    const car = new Car(car2026(), ground), s0 = to.brake - 10, p = ground.poseAt(s0);
    car.reset(v3(p.x, 0, p.z), p.heading, V);
    const r = new Rider(base, car, ground, () => 0.5, { corners, defence: LEVEL.hard.defence });
    r.ride(s0, 0, 10, () => [{ ...at(25, 0), s: s0 - 25 }], DT);
    expect(r.guard).toBeNull();
  });

  it('stays in the player\'s tow until it is close and quicker, then pulls out', () => {
    const lane = (behind: number, v: number) => {
      const car = new Car(car2026(), ground), p = sideOf(ground, from, base.offset[Math.round(from / data.step) % ground.n]);
      car.reset(v3(p.x, 0, p.z), p.heading, V);
      const r = new Rider(base, car, ground, () => 0.5, { corners, defence: LEVEL.medium.defence });
      r.hunt = 'strike';
      r.ride(from, 0, 10, () => [at(-behind, 0, v)], DT);
      return Math.abs(r.lane);
    };
    const wide = 2 * footprint(car2026()).half;
    expect(lane(30, V)).toBeLessThan(0.5 * wide); // out of the wind, no quicker: nothing to pull out for
    expect(lane(12, V - 6)).toBeGreaterThan(wide); // a run on the player: out and past, with room between them
    expect(lane(7, V)).toBeGreaterThan(wide); // on their gearbox
  });

  // Side by side with the player where the braking starts, on the inside, with the whole road for the two of them.
  describe('at the brakes next to the player', () => {
    const wide = 2 * footprint(car2026()).half, line = (s: number) => base.offset[Math.round(s / data.step) % ground.n], s0 = to.brake - 4;
    const beside = (dice: number, o: { player?: (t: number) => number; ds?: number; ride?: 'inside' | 'outside' } = {}) => {
      const car = new Car(car2026(), ground), k = (o.ride ?? 'inside') === 'inside' ? to.inside : -to.inside, me = -k * 1.8, its = k * 1.8, p = sideOf(ground, s0, its);
      car.reset(v3(p.x, 0, p.z), p.heading, V);
      const r = new Rider(base, car, ground, () => dice, { corners, defence: LEVEL.medium.defence, nerve: LEVEL.medium.nerve });
      r.hunt = 'strike';
      r.moved(its - line(s0));
      const limits: number[] = [];
      for (let t = 0; t < 0.6; t += DT) {
        const s = s0 + V * t, d = (o.player ?? (() => me))(t);
        r.ride(s, r.side, 10 + t, () => [{ s: s + (o.ds ?? 0), side: d - line(s), d, v: V, down: false, player: true, drift: o.player ? (o.player(t + 0.01) - d) / 0.01 : 0 }], DT);
        limits.push((r as unknown as { limit: number }).limit);
      }
      return { commits: (r as unknown as { commits: boolean }).commits, slowest: Math.min(...limits.slice(100)), lane: (r.lane + line(s0 + V * 0.6)) * k, me: me * k };
    };

    it('either keeps its nose in, on its own side, or backs off', () => {
      const on = beside(0.1), off = beside(0.99);
      expect(on.commits).toBe(true);
      expect(on.slowest).toBeGreaterThan(V - 1); // brakes for the corner, not for them
      expect(on.lane - on.me).toBeGreaterThan(wide + 0.5); // and leaves them room
      expect(off.commits).toBe(false);
    });

    it('gives way after all when the player turns in on it', () => {
      const shut = beside(0.1, { player: (t) => -to.inside * 1.8 + to.inside * 5 * Math.max(0, t - 0.1) });
      expect(shut.slowest).toBeLessThan(V - 3);
    });

    it('does not go down the inside from too far back, or round the outside unless it is ahead', () => {
      expect(beside(0.1, { ds: 14 }).commits).toBe(false);
      expect(beside(0.1, { ride: 'outside' }).commits).toBe(false);
      expect(beside(0.1, { ride: 'outside', ds: -3 }).commits).toBe(true);
    });
  });

  it('judges a player in the middle by the road, not the racing line that crosses it: it comes out and stays out', () => {
    const car = new Car(car2026(), ground), line = (s: number) => base.offset[Math.round(s / data.step) % ground.n], p = sideOf(ground, from, 0);
    car.reset(v3(p.x, 0, p.z), p.heading, V);
    const r = new Rider(base, car, ground, () => 0.5, { corners, defence: LEVEL.medium.defence, nerve: LEVEL.medium.nerve }), at: number[] = [];
    r.hunt = 'strike';
    r.moved(-line(from));
    for (let t = 0; t < 2.5; t += DT) { // 9 m behind and closing, 6 m/s quicker
      const s = from + V * t;
      r.ride(s, r.side, 10 + t, () => [{ s: s + 14 - 6 * t, side: -line(s), d: 0, v: V - 6, down: false, player: true, drift: 0 }], DT);
      at.push(r.side + line(s));
    }
    const end = at.at(-1)!, side = Math.sign(end);
    expect(Math.abs(end)).toBeGreaterThan(2 * footprint(car2026()).half + 0.45); // next to them, with room between
    expect(at.slice(800).every((d) => d * side > 2 * footprint(car2026()).half)).toBe(true); // and it has not gone back in, or swapped sides
  });

  it('lifts when it has run wide off the road', () => {
    const pedals = (real: number) => { const r = seat(); return r.ride(s, real, 10, () => [], DT); };
    expect(pedals(0).brake).toBe(0);
    expect(pedals(25).brake).toBeGreaterThan(0.5);
  });
});
