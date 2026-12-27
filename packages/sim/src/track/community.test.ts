// Every example in the creator kit must be a circuit the race driver can lap cleanly, with nothing standing on the road.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Car, idleControls } from '../car';
import { car2026 } from '../params';
import { checkSpec } from '../trackSpec';
import { buildCommunityTrack } from './community';
import { gridBoxes } from './grid';
import { RaceDriver } from './raceDriver';
import { racingLine } from './racingLine';
import { collideWalls } from './walls';
import { computeWear } from './wear';

const DIR = 'creator-kit/tracks';
describe.each(readdirSync(DIR).filter((f) => f.endsWith('.json')))('example track %s', (file) => {
  const r = checkSpec(JSON.parse(readFileSync(`${DIR}/${file}`, 'utf8')));
  if (!r.ok) throw new Error(r.errors.join('\n'));
  const { ground, data, scenery } = buildCommunityTrack('c-test-v1', r.spec, r.layout);

  it('closes as written', () => { expect(r.notes).toEqual([]); });

  it('keeps scenery and grid clear of the road', () => {
    const t = scenery.trees;
    t.x.forEach((x, i) => { const p = ground.locate(x, t.z[i]); if (p) expect(Math.abs(p.d)).toBeGreaterThan(ground.wallAt(p)); });
    for (const b of scenery.buildings) for (const [x, z] of b.poly) { const p = ground.locate(x, z); if (p) expect(Math.abs(p.d)).toBeGreaterThan(ground.wallAt(p)); }
    for (const b of gridBoxes(ground)) expect(Math.abs(r.layout.curv[Math.round((b.s + data.length) / data.step) % data.x.length])).toBeLessThan(0.001);
    expect(scenery.stands.length).toBeGreaterThan(0);
  });

  it('never has gravel or sand touching the road', () => {
    for (const side of [data.runoffL, data.runoffR]) for (const c of side) {
      expect(c.slice(0, 2)).not.toContain('S');
      if (r.spec.theme === 'desert') expect(c.slice(0, 2)).toBe('TT');
    }
    const w = computeWear(data);
    expect(Math.max(...w.dirtL, ...w.dirtR)).toBeLessThan(0.2); // the road shader draws stones above 0.25
  });

  it('is driven cleanly from the start spot, slower than the fastest believable lap', { timeout: 120000 }, () => {
    const params = car2026(), line = racingLine(data, params, scenery.line);
    // 5% under the limit: this checks the road, and flat out the driver can spin while braking into linked corners.
    line.speed.forEach((v, i) => { line.speed[i] = v * 0.95; });
    const driver = new RaceDriver(ground, line, params), car = new Car(params, ground);
    const p = ground.poseAt(-scenery.startBefore), dt = 1 / 2000;
    car.reset({ x: p.x, y: 0, z: p.z }, p.heading, 0);
    let last = ground.length - scenery.startBefore, gone = 0, t = 0, start = -1, impacts = 0, off = 0;
    while (t < 200 && gone < scenery.startBefore + ground.length) {
      car.step(dt, { ...idleControls(), ...driver.drive(car) });
      if (collideWalls(car, ground) > 0) impacts++;
      t += dt;
      const q = ground.locate(car.state.pos.x, car.state.pos.z)!;
      let ds = q.s - last;
      if (Math.abs(ds) > ground.length / 2) ds -= Math.sign(ds) * ground.length;
      gone += ds; last = q.s;
      if (start < 0 && gone >= scenery.startBefore) start = t;
      if (Math.abs(q.d) - ground.halfWidthAt(q) - params.front.halfTrack > 0) off += dt;
    }
    console.log(`${file}: ${(t - start).toFixed(1)} s (quick estimate ${r.layout.lapS} s, limit ${(r.layout.minLapMs / 1000).toFixed(1)} s), off road ${off.toFixed(2)} s, impacts ${impacts}`);
    expect(gone).toBeGreaterThanOrEqual(scenery.startBefore + ground.length);
    expect(impacts).toBe(0);
    expect(off).toBeLessThan(0.3);
    expect((t - start) * 1000).toBeGreaterThan(r.layout.minLapMs);
  });
});
