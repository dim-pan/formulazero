// Practice laps for the computer rivals: how fast each corner of a track can be taken by the race driver (packages/sim/src/track/raceDriver.ts)
// in the real car. Every corner is tried a little quicker and a little slower, and what wins time cleanly stays. Writes `practice` into
// the track's raceline.json. Run it again after changing the car, a track or the driver: npx tsx scripts/track/practice.ts [track...]
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Car, idleControls } from '../../packages/sim/src/car';
import { qConj, qRotate, v3 } from '../../packages/sim/src/math';
import { car2026 } from '../../packages/sim/src/params';
import { Deployer, centrelinePath, inZones, planEnergy } from '../../packages/sim/src/strategy';
import { terrainFromBin } from '../../packages/sim/src/track/data';
import { TrackGround } from '../../packages/sim/src/track/ground';
import { PRACTICE_STEP, RaceDriver } from '../../packages/sim/src/track/raceDriver';
import { racingLine } from '../../packages/sim/src/track/racingLine';
import { collideWalls } from '../../packages/sim/src/track/walls';

const DT = 1 / 1000, ROUNDS = Number(process.env.ROUNDS ?? 40), START = 0.9, STEP = 0.05, FINEST = 0.006;
const WIDE = 0.9, KNOCK = 0.3, SLIDE = 0.17; // m past the white line (car centre), m/s into a wall and rad of sideslip that spoil a corner
const LEAST = 0.6, MOST = 1.3;
const BEND = 1 / 300, APART = 50; // 1/m that make a corner, and m at least between two

const sideslip = (car: Car) => { const v = qRotate(qConj(car.state.rot), car.state.vel); return Math.abs(Math.atan2(v.z, v.x)); };

for (const id of process.argv.slice(2).length ? process.argv.slice(2) : readdirSync('public/track')) {
  const dir = `public/track/${id}`, D = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')), bin = readFileSync(`${dir}/terrain.bin`), file = JSON.parse(readFileSync(`${dir}/raceline.json`, 'utf8'));
  const ground = new TrackGround(D, terrainFromBin(D.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer)), L = ground.length, P = car2026();
  const line = racingLine(D, P, file.offsets), plan = planEnergy(P, centrelinePath(D.x, D.z), 'race');
  const nodes = Math.round(L / PRACTICE_STEP), mod = (s: number) => ((s % L) + L) % L;
  // Every place where the line bends most, hardest first.
  const ref = new RaceDriver(ground, line, P, { practice: Array(nodes).fill(START) }), bend = (i: number) => Math.abs(ref.bendAt(i * 5)), apex: number[] = [];
  for (const i of Array.from({ length: Math.floor(L / 5) }, (_, k) => k).filter((k) => bend(k) > BEND).sort((a, b) => bend(b) - bend(a))) if (apex.every((a) => Math.abs(mod(i * 5 - a + L / 2) - L / 2) > APART)) apex.push(i * 5);
  apex.sort((a, b) => a - b);
  const C = apex.length;
  /** The corner each place belongs to: the nearest apex, by lap distance. */
  const owner = (s: number) => apex.reduce((best, a, j) => { const d = Math.abs(mod(s - a + L / 2) - L / 2), e = Math.abs(mod(s - apex[best] + L / 2) - L / 2); return d < e ? j : best; }, 0);
  const own = Array.from({ length: nodes }, (_, i) => owner(i * PRACTICE_STEP)), table = (m: number[]) => own.map((j) => Math.round(m[j] * 1000) / 1000);

  /** A flying lap: s from each apex's half-way point to the next-but-one's, and which corners went wrong. */
  const lap = (m: number[]) => {
    const me = new RaceDriver(ground, line, P, { practice: table(m), pace: 1 }), car = new Car(car2026(), ground), p = ground.poseAt(5), power = new Deployer();
    car.params.assists.autoShift = true;
    car.reset(v3(p.x, 0, p.z), p.heading, 50);
    const at = Array(C).fill(0), bad = Array(C).fill(false), last: number[] = [];
    let s = 5, laps = 0, t = 0, t0 = 0, time = Infinity, was = own[0], since = 0;
    while (laps < 2 && t < 400) {
      car.step(DT, { ...idleControls(), ...me.drive(car), shiftUp: false, shiftDown: false, deploy: power.now(plan, s, car.state.soc, P.powertrain.rechargePerLap - car.state.lapRecharge, false), aeroZone: inZones(plan.straightZones, s, L) });
      t += DT;
      const wall = collideWalls(car, ground), q = ground.locate(car.state.pos.x, car.state.pos.z);
      if (!q) break;
      if (q.s < s - L / 2) { car.newLap(); laps++; if (laps === 1) t0 = t; else time = t - t0; }
      s = q.s;
      const j = own[Math.floor(s / PRACTICE_STEP) % nodes], slip = car.forwardSpeed > 8 ? sideslip(car) : 0;
      if (j !== was) { last.push(was); was = j; since = t; }
      if (laps === 1) at[j] += DT;
      if (Math.abs(q.d) > D.halfWidth[Math.floor(s / D.step) % ground.n] + WIDE || wall > KNOCK || slip > SLIDE || (car.forwardSpeed < 5 && t > 3)) { bad[j] = true; if (t - since < 1 && last.length) bad[last[last.length - 1]] = true; }
      if (car.forwardSpeed < 2 && t > 3) break; // it has spun
    }
    return { at, bad, time };
  };

  const best = Array(C).fill(START), size = Array(C).fill(STEP), way = Array(C).fill(1);
  let now = lap(best);
  const first = now.time;
  for (let round = 0; round < ROUNDS * 3; round++) {
    // Every third corner at a time, so that each shows in its own time and its exit in the next one's.
    const group = round % 3, tried = best.map((m, j) => (j % 3 === group && (now.bad[j] || size[j] > FINEST) ? Math.min(MOST, Math.max(LEAST, m + (now.bad[j] ? -Math.max(size[j], 0.02) : way[j] * size[j]))) : m));
    if (tried.every((m, j) => m === best[j])) continue;
    const then = lap(tried), next = [...best];
    for (let j = group; j < C; j += 3) {
      if (tried[j] === best[j]) continue;
      const of = (l: typeof now) => l.at[j] + l.at[(j + 1) % C] * (C > 3 ? 1 : 0);
      if (now.bad[j] || (!then.bad[j] && Number.isFinite(then.time) && of(then) < of(now) - 0.002)) next[j] = tried[j];
      else { size[j] /= 2; way[j] *= -1; }
    }
    best.splice(0, C, ...next);
    now = lap(best);
  }
  while (!Number.isFinite(now.time) || now.bad.some(Boolean)) { // neighbours that were fine on their own
    const before = best.join();
    now.bad.forEach((b, j) => { if (b || !Number.isFinite(now.time)) best[j] = Math.max(LEAST, best[j] - 0.01); });
    if (best.join() === before) break;
    now = lap(best);
  }
  console.log(`${id}: ${first.toFixed(1)} -> ${now.time.toFixed(1)} s, ${best.map((m) => m.toFixed(2)).join(' ')}${now.bad.some(Boolean) ? ` still untidy at ${now.bad.flatMap((b, j) => (b ? [Math.round(apex[j])] : [])).join(', ')}` : ''}`);
  writeFileSync(`${dir}/raceline.json`, JSON.stringify({ ...file, practice: table(best) }));
}
