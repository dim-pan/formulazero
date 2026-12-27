import { describe, expect, it } from 'vitest';
import { CAR_LOCK_DEG, WheelCalibrator, pedal, presetFor, readWheel, usbIds, validMap } from './wheel';

const G29_CHROME = 'Logitech G29 Driving Force Racing Wheel (STANDARD GAMEPAD Vendor: 046d Product: c24f)';
const G920_FIREFOX = '046d-c262-Logitech G920 Driving Force Racing Wheel';
const up = (n: number, pressed: number[] = []) => Array.from({ length: n }, (_, i) => ({ pressed: pressed.includes(i) }));

describe('wheel presets', () => {
  it('reads USB ids from Chrome and Firefox ids', () => {
    expect(usbIds(G29_CHROME)).toEqual({ vendor: '046d', product: 'c24f' });
    expect(usbIds(G920_FIREFOX)).toEqual({ vendor: '046d', product: 'c262' });
    expect(usbIds('Xbox 360 Controller (XInput STANDARD GAMEPAD)')).toBeNull();
  });

  it('maps a G29 by where its pedals rest: by usage in Chrome, packed on Linux', () => {
    // Chrome: X steer, Y clutch, Z gas, Rz brake at 0, 1, 2, 5; pedals released read +1.
    expect(presetFor(G29_CHROME, [0, 1, 1, 0, 0, 1])).toMatchObject({ throttle: { axis: 2 }, brake: { axis: 5 }, up: 4, down: 5 });
    // Packed (Rz at 3), with the D-pad hat after it resting at 0.
    expect(presetFor(G29_CHROME, [0, 1, 1, 1, 0, 0])).toMatchObject({ throttle: { axis: 2 }, brake: { axis: 3 } });
  });

  it('maps a G920 (gas Y, brake Z), and gives no preset when the pedals are not where expected', () => {
    expect(presetFor(G920_FIREFOX, [0, 1, 1, 1])).toMatchObject({ throttle: { axis: 1 }, brake: { axis: 2 } });
    expect(presetFor(G29_CHROME, [0, 0, 0, 0, 0, 0])).toBeNull(); // combined pedals or another layout: set it up
    expect(presetFor('Thrustmaster T300RS (Vendor: 044f Product: b66e)', [0, 1, 1])).toBeNull();
  });
});

describe('reading a wheel', () => {
  const m = presetFor(G29_CHROME, [0, 1, 1, 0, 0, 1])!;

  it('turns the wheel angle into the same angle of the car steering wheel, up to its lock', () => {
    // 900 degree wheel: axis -0.1 is 45 degrees left.
    expect(readWheel(m, [-0.1, 1, 1, 0, 0, 1]).steer).toBeCloseTo(45 / CAR_LOCK_DEG, 6);
    expect(readWheel(m, [0.5, 1, 1, 0, 0, 1]).steer).toBe(-1); // 225 degrees right: past the car's lock
    expect(readWheel({ ...m, rotation: 270 }, [-1, 1, 1, 0, 0, 1]).steer).toBe(1);
  });

  it('reads the pedals from released (+1) to floored (-1), with a deadzone at each end', () => {
    expect(readWheel(m, [0, 1, 0, 0, 0, 0.5])).toMatchObject({ throttle: expect.closeTo(0.5, 6), brake: expect.closeTo(0.234, 2) });
    expect(pedal(0.99, m.throttle)).toBe(0);
    expect(pedal(-0.99, m.throttle)).toBe(1);
  });
});

describe('wheel setup', () => {
  const run = (c: WheelCalibrator, axes: number[], s: number, buttons = up(8)) => { for (let t = 0; t < s; t += 1 / 60) c.feed(axes, buttons, 1 / 60); };

  it('learns steering, both pedals and the paddles from the driver', () => {
    const c = new WheelCalibrator();
    const rest = [0.02, 1, 1, 0, 0, 1]; // slightly off centre at rest is fine
    run(c, rest, 1);
    expect(c.step).toBe('left');
    run(c, [-0.3, 1, 1, 0, 0, 1], 0.5);
    expect(c.step).toBe('throttle');
    run(c, [0, 1, -0.95, 0, 0, 1], 0.3);
    run(c, rest, 0.2);
    expect(c.step).toBe('brake');
    run(c, [0, 1, 1, 0, 0, -1], 0.3);
    run(c, rest, 0.2);
    expect(c.step).toBe('up');
    run(c, rest, 0.1, up(8, [4]));
    run(c, rest, 0.1, up(8, [4, 5]));
    expect(c.step).toBe('done');
    expect(c.map).toMatchObject({ steer: { axis: 0, left: -1 }, throttle: { axis: 2, rest: 1, full: -0.95 }, brake: { axis: 5, rest: 1, full: -1 }, up: 4, down: 5 });
  });

  it('takes combined pedals (one axis, each pedal one way), and paddles can be skipped', () => {
    const c = new WheelCalibrator();
    run(c, [0, 0], 1);
    run(c, [0.4, 0], 0.5); // this wheel's axis rises turning left
    run(c, [0, -1], 0.2); run(c, [0, 0], 0.1);
    run(c, [0, -1], 0.2); run(c, [0, 0], 0.1); // the throttle again: not the brake
    expect(c.step).toBe('brake');
    run(c, [0, 1], 0.2); run(c, [0, 0], 0.1);
    c.skip(); c.skip();
    expect(c.step).toBe('done');
    expect(c.map).toMatchObject({ steer: { axis: 0, left: 1 }, throttle: { axis: 1, full: -1 }, brake: { axis: 1, full: 1 }, up: null, down: null });
    expect(readWheel(c.map, [0, 0.5])).toMatchObject({ throttle: 0, brake: expect.closeTo(0.5, 6) });
  });

  it('waits for hands and feet to be still before reading the rest positions', () => {
    const c = new WheelCalibrator();
    for (let k = 0; k < 120; k++) c.feed([k % 2 ? 0.1 : -0.1, 1], up(4), 1 / 60);
    expect(c.step).toBe('rest');
  });
});

describe('saved setups', () => {
  it('keeps a complete setup and drops old or damaged ones', () => {
    const m = presetFor(G29_CHROME, [0, 1, 1, 0, 0, 1])!;
    expect(validMap(JSON.parse(JSON.stringify(m)))).toEqual(m);
    expect(validMap({ ...m, steer: undefined })).toBeNull();
    expect(validMap({ ...m, throttle: { axis: 2 } })).toBeNull();
    expect(validMap({ ...m, rotation: 'x' })).toBeNull();
    expect(validMap(null)).toBeNull();
  });
});
