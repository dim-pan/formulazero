// Hard rivals on a player-made track, where nobody has practised.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { Car, idleControls } from '../car';
import { footprint } from '../contact';
import { v3 } from '../math';
import { car2026 } from '../params';
import { buildCommunityTrack } from '../track/community';
import { gridPose } from '../track/grid';
import { RaceDriver } from '../track/raceDriver';
import { racingLine } from '../track/racingLine';
import { collideWalls } from '../track/walls';
import { checkSpec } from '../trackSpec';
import { BotRace } from './botRace';

const DT = 1 / 1000;

it.each(['old-oak-ring', 'glacier-pass'])('hard rivals stay on the road at %s', { timeout: 180_000 }, (name) => {
  const r = checkSpec(JSON.parse(readFileSync(`creator-kit/tracks/${name}.json`, 'utf8')));
  if (!r.ok) throw new Error(r.errors.join('\n'));
  const { ground, data, scenery } = buildCommunityTrack('c-test-v1', r.spec, r.layout), params = car2026();
  const base = new RaceDriver(ground, racingLine(data, params, scenery.line), params), player = new Car(car2026(), ground);
  const race = new BotRace({ ground, params, driver: base, player, rivals: 4, level: 'hard', laps: 1, seed: 1 });
  const box = gridPose(ground, race.box, footprint(params).front), me = base.copy();
  player.reset(v3(box.x, 0, box.z), box.heading);
  race.place();
  me.pacing = (s) => base.targetAt(s, 0.7);
  while (race.held) race.tick(0.02);
  const rivals = race.racers.slice(1);
  let off = 0;
  while (rivals.some((x) => x.finished === null) && race.time < 90) {
    player.step(DT, { ...idleControls(), ...me.drive(player) });
    race.step(DT, collideWalls(player, ground));
    for (const x of rivals) if (!x.spin && Math.abs(x.d) > data.halfWidth[Math.floor(x.s / data.step) % ground.n] + 1) off += DT;
  }
  expect(rivals.every((x) => x.finished !== null)).toBe(true);
  expect(race.crashes.filter((c) => c.why === 'wall')).toEqual([]);
  expect(off).toBeLessThan(1);
});
