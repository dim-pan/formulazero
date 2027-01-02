import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Car } from '../car';
import { qRotate, v3 } from '../math';
import { car2026 } from '../params';
import type { SurfaceName } from '../surface';
import { terrainFromBin, type TrackData } from './data';
import { TrackGround } from './ground';
import { sideOf } from './grid';
import { BARRIER_FREE, BARRIER_GAP_S, BarrierTouch, LIMITS_MIN_OFF_S, TYRE_HALF_FRONT, TYRE_HALF_REAR, TrackLimits, limitsPenaltyMs, planTimes, tyresOff, type LimitsEvents } from './limits';

const DT = 1 / 240;
const ON: SurfaceName[] = ['tarmac', 'kerb', 'tarmac', 'kerb'];
const OFF: SurfaceName[] = ['kerb', 'runoffTarmac', 'kerb', 'paint'];

function drive(l: TrackLimits, surfaces: SurfaceName[], seconds: number, speed: number | ((k: number) => number), s = 100) {
  const events: LimitsEvents[] = [];
  const off = surfaces.every((x) => x !== 'tarmac');
  const n = Math.round(seconds / DT);
  for (let k = 0; k < n; k++) {
    const e = l.update(off, typeof speed === 'number' ? speed : speed(k / n), DT, () => s);
    if (Object.keys(e).length) events.push(e);
  }
  return events;
}

describe('barrier touch', () => {
  it('forgives light brushes, however many, as long as they are apart', () => {
    const b = new BarrierTouch();
    for (let k = 0; k < 5; k++) {
      expect(b.update(BARRIER_FREE * 0.8, 50, DT)).toBeNull();
      for (let t = 0; t < BARRIER_GAP_S * 1.5; t += DT) expect(b.update(0, 50, DT)).toBeNull();
    }
  });

  it('counts a hard hit, and a long scrape made of small ones, once each', () => {
    const b = new BarrierTouch();
    expect(b.update(BARRIER_FREE * 3, 50, DT)).toBe('leaned');
    expect(b.update(BARRIER_FREE * 3, 50, DT)).toBeNull(); // the same touch
    for (let t = 0; t < BARRIER_GAP_S * 1.5; t += DT) b.update(0, 50, DT);
    let told = 0;
    for (let k = 0; k < 40; k++) told += +(b.update(BARRIER_FREE * 0.1, 50, DT) === 'leaned');
    expect(told).toBe(1);
  });

  it('a reset forgets the touch in progress', () => {
    const b = new BarrierTouch();
    b.update(BARRIER_FREE * 0.8, 50, DT);
    expect(b.reset()).toBeNull();
    expect(b.update(BARRIER_FREE * 0.8, 50, DT)).toBeNull();
  });

  it('tells a lean that kept its speed from a crash, once the touch is over', () => {
    const run = (after: number) => {
      const b = new BarrierTouch(), seen: string[] = [];
      b.update(0, 50, DT);
      for (const hit of [BARRIER_FREE * 3, ...new Array(Math.ceil((BARRIER_GAP_S * 3) / DT)).fill(0)]) {
        const e = b.update(hit, after, DT);
        if (e) seen.push(e);
      }
      return seen;
    };
    expect(run(40)).toEqual(['leaned', 'kept']);
    expect(run(15)).toEqual(['leaned', 'lost']);
    const b = new BarrierTouch();
    b.update(0, 50, DT);
    b.update(BARRIER_FREE * 3, 10, DT);
    expect(b.reset(), 'respawned out of the crash').toBe('lost');
  });

  it('a scrape that goes on after a reset (a new lap) counts again', () => {
    const b = new BarrierTouch();
    const scrape = () => { let told = 0; for (let k = 0; k < 40; k++) told += +(b.update(BARRIER_FREE * 0.1, 50, DT) === 'leaned'); return told; };
    expect(scrape()).toBe(1);
    expect(scrape()).toBe(0); // the same touch
    b.reset();
    expect(scrape()).toBe(1);
  });
});

describe('track limits', () => {
  it('on track reports nothing', () => {
    expect(drive(new TrackLimits(), ON, 2, 60)).toEqual([]);
  });

  it('leaving is reported at once; a moment off is no race strike', () => {
    const l = new TrackLimits();
    expect(drive(l, OFF, LIMITS_MIN_OFF_S / 2, 60, 250)).toEqual([{ left: 250 }]);
    expect(drive(l, ON, 0.5, 60)).toEqual([]);
  });

  it('a run wide at speed breaches, and the strike stands once back on track', () => {
    const l = new TrackLimits();
    expect(drive(l, OFF, 0.6, 60, 250)).toEqual([{ left: 250 }, { breach: true }]);
    expect(drive(l, ON, 0.1, 62)).toEqual([{ end: { gained: true, cut: false } }]);
  });

  it('a spin through the gravel is no race strike', () => {
    const l = new TrackLimits();
    drive(l, ['gravel', 'gravel', 'gravel', 'gravel'], 2, (f) => 50 * (1 - 0.8 * f));
    expect(drive(l, ON, 0.1, 10)).toEqual([{ end: { gained: false, cut: false } }]);
  });

  it('a reset says whether the excursion had breached, then forgets it', () => {
    const l = new TrackLimits();
    drive(l, OFF, 0.5, 60);
    expect(l.reset()).toBe('kept');
    expect(l.reset()).toBeNull();
    expect(drive(l, ON, 0.1, 60)).toEqual([]);
    drive(l, OFF, 2, (f) => 50 * (1 - 0.8 * f)); // a spin
    expect(l.reset()).toBe('lost');
  });

  it('beating the planned lap by a second or more off the track is a cut, also across the line', () => {
    const cut = (from: number, to: number) => {
      const l = new TrackLimits(planTimes(new Array(2900).fill(25), 2)); // a 5800 m lap at 25 m/s
      drive(l, OFF, 2, 60, from);
      return drive(l, ON, 0.1, 60, to)[0].end;
    };
    expect(cut(620, 620 + 120)).toEqual({ gained: true, cut: true }); // 4.8 s of lap in 2 s
    expect(cut(620, 620 + 60)).toEqual({ gained: true, cut: false }); // run wide
    expect(cut(5750, 70)).toEqual({ gained: true, cut: true });
    expect(cut(20, 5700)).toEqual({ gained: true, cut: false }); // backwards over the line
  });

  it('a cut costs 10 s at once, on top of the strikes', () => {
    expect(limitsPenaltyMs(1, 1)).toBe(10000);
    expect(limitsPenaltyMs(4, 2)).toBe(25000);
  });

  it('penalties: three warnings, then 5 s, and 5 s more every second strike', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => limitsPenaltyMs(n))).toEqual([0, 0, 0, 0, 5000, 5000, 10000, 10000, 15000]);
  });
});

describe('tyres past the white line', () => {
  const dir = 'public/track/brianza-park';
  const data = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData;
  const bin = readFileSync(`${dir}/terrain.bin`);
  const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
  const params = car2026();
  const S = 300; // main straight

  /** The car right of the line, turned `yaw` rad from the lap, its nearest wheel centre `past` m beyond the line. */
  function carAt(past: number, yaw = 0, surface: SurfaceName = 'kerb') {
    const car = new Car(params, ground);
    const nearest = () => Math.min(...[0, 1, 2, 3].map((i) => {
      const ax = i < 2 ? params.front : params.rear;
      const o = qRotate(car.state.rot, v3(ax.x, 0, (i % 2 === 0 ? -1 : 1) * ax.halfTrack));
      const p = ground.locate(car.state.pos.x + o.x, car.state.pos.z + o.z)!;
      return Math.abs(p.d) - ground.halfWidthAt(p);
    }));
    let d = ground.halfWidthAt(ground.locate(ground.poseAt(S).x, ground.poseAt(S).z)!) + 3;
    for (let k = 0; k < 3; k++) {
      const p = sideOf(ground, S, d);
      car.reset(v3(p.x, 0, p.z), p.heading + yaw);
      d += past - nearest();
    }
    for (const w of car.state.wheels) w.surface = surface;
    return car.state;
  }

  it('a wheel centre on the tarmac keeps the car on track', () => {
    const s = carAt(0.5);
    s.wheels[0].surface = 'tarmac';
    expect(tyresOff(s, params, ground)).toBe(false);
  });

  it('a tyre still touching the line keeps the car on track, though every wheel centre is past it', () => {
    expect(tyresOff(carAt(TYRE_HALF_FRONT * 0.5), params, ground)).toBe(false);
  });

  it('the wider rear tyre still touching keeps the car on track after the fronts have cleared', () => {
    expect(tyresOff(carAt(TYRE_HALF_FRONT + 0.01), params, ground)).toBe(false);
  });

  it('a car sideways to the lap reaches the line with the length of its tyres, not their width', () => {
    expect(tyresOff(carAt(TYRE_HALF_REAR + 0.05, Math.PI / 2), params, ground)).toBe(false);
    expect(tyresOff(carAt(params.rear.tyre.radius + 0.05, Math.PI / 2), params, ground)).toBe(true);
  });

  it('off once every tyre has wholly cleared the line', () => {
    expect(tyresOff(carAt(0.45), params, ground)).toBe(true);
  });
});
