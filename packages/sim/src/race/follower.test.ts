// The slipstream hold in whole races, with the autopilot as a stand-in for the player until it takes over.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Car, idleControls } from '../car';
import { footprint } from '../contact';
import { v3 } from '../math';
import { car2026 } from '../params';
import { terrainFromBin, type TrackData } from '../track/data';
import { gridPose } from '../track/grid';
import { TrackGround } from '../track/ground';
import { RaceDriver } from '../track/raceDriver';
import { racingLine } from '../track/racingLine';
import { collideWalls } from '../track/walls';
import { BotRace } from './botRace';
import { Straights } from './straights';

const dir = 'public/track/bergspiel', data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData, bin = readFileSync(`${dir}/terrain.bin`);
const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
const offsets = (JSON.parse(readFileSync(`${dir}/raceline.json`, 'utf8')) as { offsets: number[] }).offsets;
const road = new Straights(ground);
const DT = 1 / 1000;

function start(seed = 2) {
  const params = car2026(), driver = new RaceDriver(ground, racingLine(data, params, offsets), params), player = new Car(car2026(), ground), me = driver.copy();
  const race = new BotRace({ ground, params: car2026(), driver, player, rivals: 4, level: 'medium', laps: 2, seed }), box = gridPose(ground, race.box, footprint(params).front);
  player.reset(v3(box.x, 0, box.z), box.heading);
  race.place();
  me.pacing = (s) => driver.targetAt(s, 0.95); // quick enough to keep up
  while (race.held) race.tick(0.02);
  const long = footprint(params).front - footprint(params).rear;
  /** m to the nearest racer ahead, nose to tail. */
  const gap = () => Math.min(...race.racers.slice(1).map((r) => (((r.s - race.player.s) % ground.length) + ground.length) % ground.length).filter((d) => d > long / 2)) - long;
  /** Runs until `until` s of racing, off the line a second late so that the others are in front. `asks`: takes hold whenever it can.
   *  `feet`: what the player does with the pedals, if not what a good lap needs. */
  const run = (until: number, asks: boolean, each?: () => void, feet?: () => { throttle: number; brake: number }) => {
    while (race.time < until) {
      let wall = 0;
      if (!race.takes(DT)) {
        if (asks && !race.holding && race.time > 4) race.hold();
        const own = { ...me.drive(player), ...(race.time < 1 && { throttle: 0 }), ...feet?.() }, held = race.follow(DT);
        const cmd = held ? { ...own, steer: held.steer } : own; // as main.ts does
        player.step(DT, { ...idleControls(), deploy: player.state.soc > 2e6, ...cmd, shiftUp: false, shiftDown: false });
        wall = collideWalls(player, ground);
      }
      race.step(DT, wall);
      each?.();
    }
  };
  /** Runs, asking for the hold, until it holds with this many seconds of straight still to go. */
  const holdFor = (seconds: number) => {
    const ok = () => race.holding && player.forwardSpeed > 40 && race.toTurn > seconds;
    for (let t = Math.max(6, race.time); t < 70 && !ok(); t += 0.25) run(t, true);
    expect(ok()).toBe(true);
  };
  return { race, player, run, gap, holdFor };
}

describe('slipstream hold', () => {
  it('steers down the straights only, never through a turn, and says so before it gives the steering back', () => {
    const { race, player, run } = start(1);
    let held = 0, least = Infinity, warned = 0, inTurn = 0, could = 0;
    const before: number[] = []; // s of warning before each end, whatever the reason it gave
    let was = false;
    run(75, true, () => {
      const left = road.left(race.player.s);
      if (left === 0) { inTurn++; if (race.canHold || race.holding) could++; }
      if (race.holding) { held++; least = Math.min(least, left / player.forwardSpeed); }
      if (was && !race.holding && warned > 0) before.push(warned);
      warned = race.ending ? warned + DT : 0;
      was = race.holding;
    });
    expect(held * DT).toBeGreaterThan(8);
    expect(inTurn * DT).toBeGreaterThan(15);
    expect(could).toBe(0);
    expect(least).toBeGreaterThan(0.5);
    expect(before.length).toBeGreaterThan(0);
    expect(Math.min(...before)).toBeGreaterThan(1);
  }, 60_000);

  it('does not move it forward: off the throttle it slows, and the hold ends', () => {
    const { race, player, run, holdFor } = start(1);
    holdFor(4);
    const v = player.forwardSpeed, from = race.time;
    let ended = Infinity, top = 0;
    run(from + 12, false, () => { top = Math.max(top, player.forwardSpeed); if (!race.holding) ended = Math.min(ended, race.time - from); }, () => ({ throttle: 0, brake: 0 }));
    expect(top).toBeLessThan(v + 0.5);
    expect(ended).toBeLessThan(12);
  }, 60_000);

  it.each([14, 8])('when the one %i m ahead slows down (9 m/s^2 and its drag) it goes round them, and takes nothing off the throttle', { timeout: 60_000 }, (gap) => {
    const { race, player } = start(1), long = footprint(player.params).front - footprint(player.params).rear, rival = race.racers[1];
    const place = (car: Car, x: number) => { const p = ground.poseAt(x); car.reset(v3(p.x, 0, p.z), p.heading, 65); };
    const from = [...Array(ground.n).keys()].map((k) => k * data.step).reduce((a, b) => (road.left(b) > road.left(a) ? b : a), 0) + 150;
    for (const r of race.racers) { place(r.car, from - 400 - 30 * r.id); r.spin = null; r.ghost = false; }
    place(player, from);
    place(rival.car, from + long + gap);
    race.place();
    expect(race.hold()).toBe(true);
    let least = Infinity, ghost = false, past = false;
    const v0 = player.forwardSpeed;
    for (let t = 0; t < 4 && !past; t += DT) {
      const held = race.follow(DT);
      if (held) expect(Object.keys(held)).toEqual(['steer']);
      player.step(DT, { ...idleControls(), throttle: 1, steer: held?.steer ?? 0, shiftUp: false, shiftDown: false });
      const V = rival.car.state.vel, v = Math.hypot(V.x, V.z);
      if (v > 30) { V.x *= 1 - (9 * DT) / v; V.z *= 1 - (9 * DT) / v; }
      race.step(DT, collideWalls(player, ground));
      least = Math.min(least, player.forwardSpeed);
      ghost ||= rival.ghost && !rival.spin;
      past = race.player.progress > rival.progress + long;
    }
    expect(past).toBe(true);
    expect(least).toBeGreaterThan(v0 - 1);
    expect(ghost).toBe(false);
    expect(rival.spins).toBe(0); // round them, not into them
  });

  it.each([true, false])('running into a rival costs the player speed, whether the hold steers (%s) or not', { timeout: 60_000 }, (hold) => {
    const { race, player } = start(1), long = footprint(player.params).front - footprint(player.params).rear, rival = race.racers[1];
    const place = (car: Car, x: number, v: number) => { const p = ground.poseAt(x); car.reset(v3(p.x, 0, p.z), p.heading, v); };
    const from = [...Array(ground.n).keys()].map((k) => k * data.step).reduce((a, b) => (road.left(b) > road.left(a) ? b : a), 0) + 150;
    for (const r of race.racers) { place(r.car, from - 400 - 30 * r.id, 50); r.spin = null; r.ghost = false; }
    place(player, from, 60);
    place(rival.car, from + long + 0.1, 53);
    race.place();
    if (hold) expect(race.hold()).toBe(true);
    let lost = 0;
    for (let t = 0; t < 0.2; t += DT) {
      player.step(DT, { ...idleControls(), throttle: 1, shiftUp: false, shiftDown: false });
      const v = player.forwardSpeed;
      race.step(DT, 0);
      lost += Math.max(0, v - player.forwardSpeed);
    }
    expect(lost).toBeGreaterThan(2);
  });

  it('only takes hold with someone near enough ahead, and never on the grid', { timeout: 60_000 }, () => {
    const { race, run, holdFor } = start();
    expect(race.hold()).toBe(false); // nobody is quick enough yet to leave a slipstream
    holdFor(4);
    race.letGo();
    run(race.time + DT, false);
    for (const r of race.racers.slice(1)) { r.s = (race.player.s + 80) % ground.length; }
    expect(race.canHold).toBe(false); // 70 m is as far as it reaches
    race.racers[1].s = (race.player.s + 20) % ground.length;
    race.racers[1].car.state.vel = { ...race.player.car.state.vel };
    race.racers[1].spin = null;
    expect(race.hold()).toBe(true);
    race.letGo();
    expect(race.follow(DT)).toBeNull();
  });

  it('stays with a rival that turns see-through to give way, not with one just put back on the road', { timeout: 60_000 }, () => {
    const { race, holdFor } = start();
    holdFor(4);
    race.letGo();
    Object.assign(race.racers[1], { s: (race.player.s + 20) % ground.length, spin: null }).car.state.vel = { ...race.player.car.state.vel };
    const ghosts = (race as unknown as { ghostFor: number[] }).ghostFor;
    for (const r of race.racers.slice(1)) { r.ghost = true; ghosts[r.id] = 0.3; }
    expect(race.canHold).toBe(true);
    for (const r of race.racers.slice(1)) ghosts[r.id] = 2;
    expect(race.canHold).toBe(false);
  });

  it('hands over a moment after the one ahead is gone, and says so first', { timeout: 60_000 }, () => {
    const { race, run, holdFor } = start();
    holdFor(6);
    for (const r of race.racers.slice(1)) r.finished = 1; // nobody left to follow
    const from = race.time;
    run(from + 1, false);
    expect(race.holding).toBe(true);
    expect(race.ending).toBe('lost'); // it says so first
    for (const r of race.racers.slice(1)) r.finished = null; // someone in range again: it has said it ends, so it does
    run(from + 2.3, false);
    expect(race.holding).toBe(false);
  });
});

describe('where the road is straight', () => {
  it.each(['bergspiel', 'brianza-park', 'dois-lagos', 'eau-bleue', 'goldstone', 'pearl-marina', 'port-azur', 'sandia-park'])('%s: a straight never turns by much, and no turn is left out', (map) => {
    const d = `public/track/${map}`, t = JSON.parse(readFileSync(`${d}/track.json`, 'utf8')) as TrackData, b = readFileSync(`${d}/terrain.bin`);
    const g = new TrackGround(t, terrainFromBin(t.terrain, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))), r = new Straights(g);
    const turned = (a: number, c: number) => { const x = g.poseAt(c % g.length).heading - g.poseAt(a).heading; return Math.abs(Math.atan2(Math.sin(x), Math.cos(x))) * 57.3; };
    let straight = 0;
    for (let s = 0; s < g.length; s += 5) {
      const left = r.left(s);
      if (left > 0) straight++;
      if (left > 60) expect(turned(s, s + 60)).toBeLessThan(20); // nowhere on one does the road turn away
    }
    expect(straight * 5).toBeGreaterThan(400);
    expect(straight * 5).toBeLessThan(0.85 * g.length);
  });
});
