import { describe, expect, it } from 'vitest';
import { InputShaper, defaultShaping } from './input';

const lock = (analog: boolean, speed: number) => {
  const sh = new InputShaper();
  let out = 0;
  for (let i = 0; i < 4000; i++) out = sh.update({ steer: 1, throttle: 0, brake: 0, analog }, speed, 1 / 2000).steer;
  return out;
};

describe('steering shaping', () => {
  it('gives full lock at a standstill on keyboard and gamepad', () => {
    const max = defaultShaping().maxSteer;
    expect(lock(false, 0)).toBeCloseTo(max, 5);
    expect(lock(true, 0)).toBeCloseTo(max, 5);
  });

  it('narrows lock steadily as speed rises', () => {
    for (const analog of [false, true]) {
      const l = [0, 10, 30, 60, 90].map((v) => lock(analog, v));
      for (let i = 1; i < l.length; i++) expect(l[i]).toBeLessThan(l[i - 1]);
      expect(l[4]).toBeLessThan(0.15 * l[0]);
    }
  });
});

describe('keyboard steering assist', () => {
  const win = { steerWindow: () => [-0.04, 0.05] as [number, number] };
  const held = (analog: boolean, on: boolean) => {
    const sh = new InputShaper();
    sh.p.keyAssist = on;
    let out = 0;
    for (let i = 0; i < 4000; i++) out = sh.update({ steer: 1, throttle: 0, brake: 0, analog }, 20, 1 / 2000, win).steer;
    return out;
  };

  it('caps keyboard lock at the car steering window, and off restores the plain shaper', () => {
    expect(held(false, true)).toBeCloseTo(0.05, 5);
    expect(held(false, false)).toBeGreaterThan(0.1);
  });

  it('leaves gamepad and wheel input unchanged', () => {
    expect(held(true, true)).toBe(held(true, false));
  });

  it('never countersteers: a window on the other side gives zero, not opposite lock', () => {
    const sh = new InputShaper();
    let out = 1;
    for (let i = 0; i < 2000; i++) out = sh.update({ steer: 1, throttle: 0, brake: 0, analog: false }, 20, 1 / 2000, { steerWindow: () => [-0.2, -0.1] }).steer;
    expect(out).toBe(0);
  });
});

describe('gamepad steering assist', () => {
  const win = { steerWindow: () => [-0.04, 0.05] as [number, number] };
  const stick = (x: number, on: boolean, w: { steerWindow(): [number, number] | null } = win) => {
    const sh = new InputShaper();
    sh.p.padAssist = on;
    let out = 0;
    for (let i = 0; i < 4000; i++) out = sh.update({ steer: x, throttle: 0, brake: 0, analog: true }, 20, 1 / 2000, w).steer;
    return out;
  };

  it('is off by default, so the stick is unchanged', () => {
    expect(defaultShaping().padAssist).toBe(false);
  });

  it('rescales the stick so full stick reaches the window and part stick a share of it', () => {
    expect(stick(1, true)).toBeCloseTo(0.05, 5);
    expect(stick(-1, true)).toBeCloseTo(-0.04, 5);
    const half = stick(0.5, true);
    expect(half).toBeCloseTo(0.05 * 0.5 ** defaultShaping().padSteerCurve, 5);
    expect(stick(1, false)).toBeGreaterThan(0.05);
  });

  it('never countersteers, and is plain stick when the car gives no window', () => {
    expect(stick(1, true, { steerWindow: () => [-0.2, -0.1] })).toBe(0);
    expect(stick(1, true, { steerWindow: () => null })).toBe(stick(1, false));
  });

  it('opens gradually when the window goes away, so lock never jumps', () => {
    const sh = new InputShaper();
    sh.p.padAssist = true;
    let w: [number, number] | null = [-0.04, 0.05];
    const src = { steerWindow: () => w };
    let out = 0, step = 0;
    for (let i = 0; i < 4000; i++) out = sh.update({ steer: 1, throttle: 0, brake: 0, analog: true }, 20, 1 / 2000, src).steer;
    w = null; // rear past its peak: the cap stands down
    for (let i = 0; i < 2000; i++) {
      const next = sh.update({ steer: 1, throttle: 0, brake: 0, analog: true }, 20, 1 / 2000, src).steer;
      step = Math.max(step, next - out);
      out = next;
    }
    expect(step).toBeLessThan(0.001); // rad per 0.5 ms step
    expect(out).toBeCloseTo(new InputShaper().update({ steer: 1, throttle: 0, brake: 0, analog: true }, 20, 1, src).steer, 2);
  });
});

describe('steering wheel', () => {
  it('applies the wheel angle 1:1 at any speed, with the pedals as pressed', () => {
    const max = defaultShaping().maxSteer;
    const sh = new InputShaper();
    for (const speed of [0, 40, 90]) {
      const out = sh.update({ steer: 0.25, throttle: 0.6, brake: 0.1, analog: true, wheel: true }, speed, 1 / 240);
      expect(out.steer).toBeCloseTo(0.25 * max, 9); // no curve, rate limit or speed scaling: the hands set the angle
      expect(out).toMatchObject({ throttle: 0.6, brake: 0.1 });
    }
    expect(sh.update({ steer: -3, throttle: 0, brake: 0, analog: true, wheel: true }, 50, 1 / 240).steer).toBeCloseTo(-max, 9);
  });

  it('ramps key pedals with mouse steering as on the keyboard, the steering still direct', () => {
    const p = defaultShaping();
    const sh = new InputShaper();
    const out = sh.update({ steer: 0.5, throttle: 1, brake: 0, analog: false, wheel: true }, 60, 0.1);
    expect(out.steer).toBeCloseTo(0.5 * p.maxSteer, 9);
    expect(out.throttle).toBeCloseTo(p.throttleRate * 0.1, 9);
    expect(sh.update({ steer: 0, throttle: 0, brake: 1, analog: false, wheel: true }, 60, 0.05)).toMatchObject({ throttle: Math.max(0, p.throttleRate * 0.1 - p.throttleRelease * 0.05), brake: p.brakeRate * 0.05 });
  });
});
