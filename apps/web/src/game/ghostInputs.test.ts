import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Car, idleControls } from '@fz/sim/car';
import { car2026 } from '@fz/sim/params';
import { terrainFromBin, type TrackData } from '@fz/sim/track/data';
import { TrackGround } from '@fz/sim/track/ground';
import { RaceDriver } from '@fz/sim/track/raceDriver';
import { racingLine } from '@fz/sim/track/racingLine';
import { BrakeCompare, CHANNELS, coastDecel, estimatedBrakings, nextBraking, packInputs, recordedBrakings, type Braking } from './ghostInputs';
import { brakedText } from './hud';
import { toZh } from './i18n';

const dir = new URL('../../../../public/track/brianza-park/', import.meta.url);

describe('ghost braking points', () => {
  it('read from the speed alone match the pedal on a simulated lap', { timeout: 60000 }, () => {
    const data = JSON.parse(readFileSync(new URL('track.json', dir), 'utf8')) as TrackData;
    const bin = readFileSync(new URL('terrain.bin', dir));
    const ref = (JSON.parse(readFileSync(new URL('raceline.json', dir), 'utf8')) as { offsets: number[] }).offsets;
    const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer));
    const params = car2026();
    const driver = new RaceDriver(ground, racingLine(data, params, ref), params);
    const car = new Car(params, ground);
    const start = ground.poseAt(100);
    car.reset({ x: start.x, y: 0, z: start.z }, start.heading, driver.target(100));
    const t: number[] = [], s: number[] = [], vel: { x: number; y: number; z: number }[] = [], packed: number[] = [];
    for (let k = 0, here = 100; here < 2900 && k < 120_000; k++) {
      if (k % 100 === 0) { // 20 Hz, as ghosts are sampled
        here = ground.locate(car.state.pos.x, car.state.pos.z)!.s;
        const row = new Uint8Array(CHANNELS);
        packInputs(car.state, row, 0);
        t.push(car.state.time); s.push(here); vel.push({ ...car.state.vel }); packed.push(...row);
      }
      car.step(1 / 2000, { ...idleControls(), ...driver.drive(car) });
    }
    const line = { n: t.length, t: (i: number) => t[i], s: (i: number) => s[i] };
    const all = recordedBrakings(line, Uint8Array.from(packed));
    const real = all.filter((b) => b.t1 - b.t0 > 0.5); // brushes of the pedal can be missed
    const guess = estimatedBrakings(line, (i) => vel[i]);
    expect(real.length).toBeGreaterThanOrEqual(4);
    for (const r of real) expect(Math.min(...guess.map((g) => Math.abs(g.s0 - r.s0)))).toBeLessThan(6);
    for (const g of guess) expect(Math.min(...all.map((r) => Math.abs(g.s0 - r.s0)))).toBeLessThan(6); // no braking where there was none
  });

  it('coasting never counts as braking', () => {
    const v = (t: number) => 90 - t * coastDecel(80);
    const line = { n: 60, t: (i: number) => i / 20, s: (i: number) => i * 4 };
    expect(estimatedBrakings(line, (i) => ({ x: v(i / 20), y: 0, z: 0 }))).toEqual([]);
  });

  const at = (s0: number): Braking => ({ s0, s1: s0 + 80, t0: s0 / 80, t1: s0 / 80 + 1 });
  const ghost = [at(500), at(1700)];
  const brakeAt = (c: BrakeCompare, s: number, hold = 0.5) => { for (let k = 0; k <= hold * 60; k++) c.update(ghost, s + k, s / 80 + k / 60, 1, 80); c.update(ghost, s + 60, s / 80 + hold + 0.1, 0, 80); };

  it('compares your braking with the nearest of the ghost\'s', () => {
    const c = new BrakeCompare();
    c.update(ghost, 400, 5, 0, 80);
    brakeAt(c, 512);
    expect(c.last!.m).toBeCloseTo(12, 5);
    brakeAt(c, 560); // a second press for the same corner
    expect(c.last!.m).toBeCloseTo(12, 5);
    brakeAt(c, 1000); // nowhere near a braking point of the ghost
    expect(c.last!.m).toBeCloseTo(12, 5);
    brakeAt(c, 1660, 0.05); // a brush
    brakeAt(c, 1690);
    expect(c.last!.m).toBeCloseTo(-10, 5);
    c.update(ghost, 5, 0.1, 0, 80); // new lap
    expect(c.last).toBeNull();
  });

  it('does not count a pedal already down after a rewind', () => {
    const c = new BrakeCompare();
    c.update(ghost, 400, 5, 0, 80);
    brakeAt(c, 505);
    expect(c.last!.m).toBeCloseTo(5, 5);
    for (let k = 0; k < 30; k++) c.update(ghost, 560 + k, 6 + k / 60, 1, 70); // back inside the braking zone
    expect(c.last).toBeNull();
    c.update(ghost, 600, 7, 0, 70);
    brakeAt(c, 1705);
    expect(c.last!.m).toBeCloseTo(5, 5);
  });

  it('does not count the brake held to stop or reverse', () => {
    const c = new BrakeCompare();
    c.update(ghost, 440, 1, 0, 0);
    for (let k = 0; k < 120; k++) c.update(ghost, 440 - k / 20, 1 + k / 60, 1, -3);
    expect(c.last).toBeNull();
    c.update(ghost, 440, 4, 0, 10);
    brakeAt(c, 508);
    expect(c.last!.m).toBeCloseTo(8, 5);
  });

  it('finds the next braking point ahead, over the line too', () => {
    expect(nextBraking(ghost, 400, 5000, 200, 4)).toBe(ghost[0]);
    expect(nextBraking(ghost, 502, 5000, 200, 4)).toBe(ghost[0]);
    expect(nextBraking(ghost, 510, 5000, 200, 4)).toBeNull();
    expect(nextBraking(ghost, 4900, 5000, 700, 4)).toBe(ghost[0]);
  });

  it('says it in English and Chinese', () => {
    expect(brakedText(8.4, true)).toBe('Braked 8 m later');
    expect(brakedText(-12, false)).toBe('Braked ~12 m earlier');
    expect(toZh(brakedText(8.4, true))).toBe('刹车晚 8 米');
    expect(toZh(brakedText(-12, false))).toBe('刹车早 ~12 米');
    expect(toZh(brakedText(1, true))).toBe('刹车点相同');
  });
});
