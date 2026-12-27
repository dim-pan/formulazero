import { it } from 'vitest';
import { Car, idleControls } from '@fz/sim/car';
import { car2026, type CarParams } from '@fz/sim/params';
import { InputShaper, type ShapingParams } from '@fz/sim/input';
import { qRotate, v3 } from '@fz/sim/math';

// Keyboard manoeuvres for the oversteer table: npx vitest run -c scripts/vitest.config.ts car-feel (PAD=1: gamepad, full stick)
const DT = 1 / 2000;

interface Phase { until: number; steer: number; throttle: number }
const MANOEUVRES: [string, number, Phase[]][] = [
  ['90 km/h full left + full throttle', 90, [{ until: 4, steer: 1, throttle: 1 }]],
  ['140 km/h full left, throttle held', 140, [{ until: 4, steer: 1, throttle: 1 }]],
  ['200 km/h full left, throttle held', 200, [{ until: 4, steer: 1, throttle: 1 }]],
  ['140 km/h full left, coasting', 140, [{ until: 4, steer: 1, throttle: 0 }]],
  ['140 km/h full left, lift after 1 s', 140, [{ until: 1, steer: 1, throttle: 1 }, { until: 4, steer: 1, throttle: 0 }]],
  ['80 km/h, left then floor it', 80, [{ until: 1, steer: 1, throttle: 0 }, { until: 4, steer: 1, throttle: 1 }]],
];

export function run(v0: number, phases: Phase[], tune: (p: CarParams, s: ShapingParams) => void): string {
  const p = car2026();
  const sh = new InputShaper();
  tune(p, sh.p);
  const car = new Car(p);
  car.reset(v3(), 0, v0 / 3.6);
  let worst = 0;
  let yaw = 0;
  while (car.state.time < phases[phases.length - 1].until) {
    const ph = phases.find((f) => car.state.time < f.until)!;
    const cmd = sh.update({ steer: ph.steer, throttle: ph.throttle, brake: 0, analog: !!process.env.PAD }, car.forwardSpeed, DT, car);
    car.step(DT, { ...idleControls(), ...cmd });
    yaw += car.state.angVel.y * DT;
    const v = car.state.vel;
    if (Math.hypot(v.x, v.z) < 3) break;
    const f = qRotate(car.state.rot, v3(1, 0, 0));
    const beta = Math.abs(Math.atan2(f.x * v.z - f.z * v.x, f.x * v.x + f.z * v.z));
    worst = Math.max(worst, beta);
    if (worst > Math.PI / 2) return 'SPIN';
  }
  return `${((worst * 180) / Math.PI).toFixed(1)}°`;
}

type Config = [string, (p: CarParams, s: ShapingParams) => void];
const tc = (n: number, on: boolean): Config => [`TC ${n === 0 ? 'off' : n}${on ? ', all on' : ', all off'}`, (p, s) => {
  p.assists.tc = n;
  s.keyAssist = on;
  s.padAssist = on;
  p.assists.smoothEngineBrake = on;
  p.assists.coastStability = on;
}];

it('car feel table', () => {
  const sets: Config[][] = [
    [tc(0, false), tc(1, false), tc(3, false)],
    [tc(0, true), tc(1, true), tc(3, true)],
  ];
  const only = process.env.ONLY;
  if (only) {
    // ONLY=key,pad,engine,coast: one new setting on at a time
    for (const k of only.split(',')) sets.push([0, 1, 3].map((n) => [`TC ${n === 0 ? 'off' : n}, ${k} only`, (p, s) => {
      p.assists.tc = n;
      s.keyAssist = k === 'key';
      s.padAssist = k === 'pad';
      p.assists.smoothEngineBrake = k === 'engine';
      p.assists.coastStability = k === 'coast';
    }] as Config));
  }
  for (const cfgs of sets) {
    const rows = [`| Manoeuvre | ${cfgs.map((c) => c[0]).join(' | ')} |`, `|---|${cfgs.map(() => '---').join('|')}|`];
    for (const [name, v0, ph] of MANOEUVRES) rows.push(`| ${name} | ${cfgs.map((c) => run(v0, ph, c[1])).join(' | ')} |`);
    console.log(rows.join('\n'));
  }
});
