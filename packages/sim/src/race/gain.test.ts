// Behind a rival the player must gain: a slipstream that shows on the meter but not on the road is worth nothing. Staged on a long straight: the
// player comes onto it 20 m behind, at the same speed, both flat out and neither with anything in its battery.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Car, idleControls } from '../car';
import { footprint } from '../contact';
import { v3 } from '../math';
import { car2026 } from '../params';
import { centrelinePath, inZones, planEnergy } from '../strategy';
import { terrainFromBin, type TrackData } from '../track/data';
import { gridPose, sideOf } from '../track/grid';
import { TrackGround } from '../track/ground';
import { RaceDriver } from '../track/raceDriver';
import { racingLine } from '../track/racingLine';
import { collideWalls } from '../track/walls';
import { BotRace, type Racer } from './botRace';
import { cornersOf } from './corners';

const dir = 'public/track/brianza-park', data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData, bin = readFileSync(`${dir}/terrain.bin`);
const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength))), L = ground.length;
const offsets = (JSON.parse(readFileSync(`${dir}/raceline.json`, 'utf8')) as { offsets: number[] }).offsets;
const DT = 1 / 1000, GAP = 20;
const mod = (s: number) => ((s % L) + L) % L;
const plan = planEnergy(car2026(), centrelinePath(data.x, data.z), 'race');

/** `train`: the rival has another one just ahead of it. `from`: m before the brakes at the end of the longest straight.
 *  `quicker`, `behind`: m/s the player has on it, and m it is behind. */
function stage({ train = false, hold = false, from = 0, quicker = 0, behind = GAP } = {}) {
  const P = car2026(), driver = new RaceDriver(ground, racingLine(data, P, offsets), P), player = new Car(car2026(), ground), me = driver.copy(), long = footprint(P).front - footprint(P).rear;
  player.params.assists.autoShift = true;
  const race = new BotRace({ ground, params: car2026(), driver, player, rivals: 2, level: 'medium', laps: 9, seed: 3, plan });
  const box = gridPose(ground, race.box, footprint(P).front);
  player.reset(v3(box.x, 0, box.z), box.heading);
  race.place();
  while (race.held) race.tick(0.02);
  const step = (flat: boolean) => {
    const own = { ...me.drive(player), ...(flat && { throttle: 1, brake: 0 }) }, held = race.follow(DT); // as main.ts does
    const cmd = held ? { ...own, steer: held.steer } : own;
    player.step(DT, { ...idleControls(), ...cmd, deploy: false, shiftUp: false, shiftDown: false, aeroZone: inZones(plan.straightZones, race.player.s, L) });
    race.step(DT, collideWalls(player, ground));
  };
  while (race.time < 7) step(false); // they have stopped minding the start
  const corners = cornersOf(driver, L), length = (i: number) => mod(corners[i].brake - corners[(i + corners.length - 1) % corners.length].apex);
  const c = corners[corners.map((_, i) => i).sort((a, b) => length(b) - length(a))[0]], s0 = mod(c.brake - (from || 1000));
  const v0 = Math.min(driver.targetAt(s0, 0.95), 60);
  const put = (r: Racer, s: number, v: number) => {
    const p = sideOf(ground, mod(s), driver.offset[Math.round(mod(s) / data.step) % ground.n]);
    r.car.reset(v3(p.x, 0, p.z), p.heading, v);
    r.car.state.soc = 0;
    Object.assign(r, { spin: null, ghost: false, tow: 0, gain: 0 });
  };
  put(race.racers[1], s0 + long + behind, v0);
  put(race.racers[0], s0, v0 + quicker);
  put(race.racers[2], train ? s0 + 2 * (long + GAP) : s0 - 900, train ? v0 : 40);
  race.place();
  if (hold) expect(race.hold()).toBe(true);
  const rival = race.racers[1], gap = () => rival.progress - race.player.progress - long;
  return { race, player, rival, long, gap, step, left: () => mod(c.brake - race.player.s), t0: race.time };
}

describe('gaining on a rival in the slipstream', () => {
  it('catching someone with the turn near, it moves out beside their tail, and does not stay behind them', () => {
    const { race, rival, long, gap, step, t0 } = stage({ hold: true, from: 130, quicker: 7, behind: 13 });
    while (race.holding && race.time < t0 + 10) step(true);
    expect(race.time - t0).toBeGreaterThan(2);
    expect(Math.abs(race.player.side - rival.side)).toBeGreaterThan(2 * footprint(rival.car.params).half); // clear of their tail as the player takes over
    expect(gap()).toBeLessThan(0.5 * long);
  }, 60_000);

  it.each([false, true])('(in a train: %s) holding it on the throttle the player closes in and goes past, next to them and not through them', (train) => {
    const { race, rival, long, gap, step, left, t0 } = stage({ train, hold: true }), at: number[] = [];
    let between = Infinity, past = false;
    while (!past && left() > 20 && left() < L / 2) {
      step(true);
      if (Math.abs(gap() + long) < 0.95 * long) between = Math.min(between, Math.abs(race.player.side - rival.side) - 2 * footprint(rival.car.params).half);
      if (race.time - t0 > 1.5 * (at.length + 1)) at.push(gap());
      past = gap() < -long - 1;
    }
    expect(at[2]).toBeLessThan(0.8 * GAP); // 4.5 s on
    expect(past).toBe(true);
    expect(between).toBeGreaterThan(0.4);
  }, 60_000);

  it('somebody the player sits behind gets little of a slipstream from the car ahead of it', { timeout: 60_000 }, () => {
    const { race, rival, step } = stage({ train: true, hold: true });
    for (let k = 0; k < 2500; k++) step(true);
    expect(race.player.towBy).toBe(1);
    expect(race.player.tow).toBeGreaterThan(0.25);
    expect(rival.tow).toBeLessThan(0.4 * race.player.tow);
  });

  it('a rival opens its wings only where the player may', { timeout: 60_000 }, () => {
    const { race, rival, step } = stage({ hold: true }), out: number[] = [], inside: number[] = [];
    let since = 0; // s it has been outside a zone
    for (let k = 0; k < 20_000 && race.phase === 'race'; k++) {
      step(false);
      const may = inZones(plan.straightZones, rival.s, L);
      since = may ? 0 : since + DT;
      if (since > 1) out.push(rival.car.state.aeroBlend); else if (may) inside.push(rival.car.state.aeroBlend);
    }
    expect(Math.max(...inside)).toBe(1);
    expect(out.length).toBeGreaterThan(1000);
    expect(out.reduce((a, b) => Math.max(a, b), 0)).toBe(0);
  });

  it('knows when the player is racing somebody, and has no time to recharge', { timeout: 60_000 }, () => {
    const { race, step } = stage();
    for (let k = 0; k < 500; k++) step(true);
    expect(race.fighting).toBe(true);
    const { race: alone, step: on } = stage();
    for (const r of alone.racers.slice(1)) { const p = ground.poseAt(mod(alone.player.s + L / 2)); r.car.reset(v3(p.x, 0, p.z), p.heading, 30); }
    alone.place();
    for (let k = 0; k < 1500; k++) on(true);
    expect(alone.fighting).toBe(false);
  });
});
