import { describe, expect, it } from 'vitest';
import { isWheel, padWoken } from './controls';

const btn = (pressed = false, value = pressed ? 1 : 0) => ({ pressed, value, touched: pressed });
const pad = (axes: number[], buttons = Array.from({ length: 16 }, () => btn())) => ({ axes, buttons }) as unknown as Gamepad;

describe('gamepad wake', () => {
  it('ignores a resting pad, even with stick drift', () => {
    expect(padWoken(pad([0.12, -0.05, 0.2, 0]), [0.1, -0.05, 0.18, 0])).toBe(false);
  });
  it('ignores an axis that rests off centre, e.g. a pedal or throttle lever at -1', () => {
    expect(padWoken(pad([0, 0, -1, 0]), [0, 0, -1, 0])).toBe(false);
  });
  it('wakes on a stick moved from where it rested', () => {
    expect(padWoken(pad([-0.6, 0, 0, 0]), [0, 0, 0, 0])).toBe(true);
  });
  it('wakes on a button or a trigger', () => {
    const b = Array.from({ length: 16 }, () => btn());
    b[0] = btn(true);
    expect(padWoken(pad([0, 0, 0, 0], b), [0, 0, 0, 0])).toBe(true);
    const t = Array.from({ length: 16 }, () => btn());
    t[7] = btn(false, 0.8);
    expect(padWoken(pad([0, 0, 0, 0], t), [0, 0, 0, 0])).toBe(true);
  });
});

describe('isWheel', () => {
  it('tells sim wheels from gamepads by name or vendor', () => {
    const wheels = [
      'Logitech G29 Driving Force Racing Wheel (STANDARD GAMEPAD Vendor: 046d Product: c24f)',
      'G923 Racing Wheel for Xbox One and PC (Vendor: 046d Product: c26e)',
      'Thrustmaster T300RS Racing wheel (Vendor: 044f Product: b66e)',
      'FANATEC CSL Elite Wheel Base (Vendor: 0eb7 Product: 0e03)',
      '346e-0006-MOZA R5 Base',
      'Simucube 2 Pro (Vendor: 16d0 Product: 0d5a)',
    ];
    const pads = [
      'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
      'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',
      'Logitech Gamepad F310 (STANDARD GAMEPAD Vendor: 046d Product: c21d)',
      '054c-09cc-Wireless Controller',
      'Thrustmaster T.Flight Hotas X (Vendor: 044f Product: b108)',
    ];
    expect(wheels.filter((id) => !isWheel(id))).toEqual([]);
    expect(pads.filter(isWheel)).toEqual([]);
  });
});
