import { describe, expect, it } from 'vitest';
import { TILT_DEADZONE_DEG, TILT_RANGE_DEG, TiltSteer, heldSideways, landscapeSide, wheelAngle } from './tilt';

const deg = (r: number) => (r * 180) / Math.PI;

// Orientations built by hand from where world-up points in device axes (see wheelAngle).
describe('tilt wheel angle', () => {
  it('reads zero when level', () => {
    expect(deg(wheelAngle(0, 0, 90))).toBeCloseTo(0); // flat on a table
    expect(deg(wheelAngle(0, -90, 90))).toBeCloseTo(0); // upright like a wheel, landscape
    expect(deg(wheelAngle(0, 90, 270))).toBeCloseTo(0); // upright, the other landscape
  });
  it('follows a wheel turned clockwise, in either landscape orientation', () => {
    expect(deg(wheelAngle(20, -90, 90))).toBeCloseTo(20);
    expect(deg(wheelAngle(-20, 90, 270))).toBeCloseTo(20);
    expect(deg(wheelAngle(-20, -90, 90))).toBeCloseTo(-20);
  });
  it('works with the phone nearly flat: right edge down steers right', () => {
    expect(deg(wheelAngle(15, 0, 90))).toBeCloseTo(15);
    expect(deg(wheelAngle(-15, 0, 270))).toBeCloseTo(15);
  });
  it('is not affected by tipping the phone back', () => {
    // Upright wheel turned 20 degrees, then tipped back 50 degrees about the screen's horizontal axis.
    const phi = (20 * Math.PI) / 180, tip = (50 * Math.PI) / 180;
    // World up in device axes (landscape 90): rotate (cos phi, sin phi, 0) towards +z by the tip.
    const ux = Math.cos(phi) * Math.cos(tip), uy = Math.sin(phi), uz = Math.cos(phi) * Math.sin(tip);
    const beta = Math.asin(uy), gamma = Math.atan2(-ux, uz);
    expect(deg(wheelAngle(deg(beta), deg(gamma), 90))).toBeCloseTo(20);
  });
});

describe('landscape side from gravity', () => {
  it('reads which way the phone is held sideways', () => {
    expect(landscapeSide(0, -90, null)).toBe(90); // upright, top edge left
    expect(landscapeSide(0, 90, null)).toBe(270);
    expect(landscapeSide(-50, -40, null)).toBe(90); // tipped back, still that way round
  });
  it('holds through hard steering and when flat', () => {
    expect(landscapeSide(60, -90, 90)).toBe(90); // wheel turned 60 degrees: iOS may already show portrait
    expect(landscapeSide(100, -90, 90)).toBe(90); // past 90 degrees
    expect(landscapeSide(0, 0, 270)).toBe(270); // flat on a table
    expect(landscapeSide(0, 0, null)).toBeNull();
  });
  it('switches once the phone is clearly turned round', () => {
    expect(landscapeSide(0, 80, 90)).toBe(270);
  });
});

describe('tilt steering', () => {
  /** Holds one pose until the smoothing has settled. */
  const hold = (t: TiltSteer, beta: number, gamma: number, page = 90, wide = true) => { for (let i = 0; i < 40; i++) t.feed(beta, gamma, page, wide); return t.steer; };

  it('steers right when turned clockwise, with full lock past the range', () => {
    const t = new TiltSteer();
    expect(hold(t, 0, -90)).toBe(0);
    expect(hold(t, 1, -90)).toBeCloseTo(0); // inside the deadzone
    expect(hold(t, TILT_DEADZONE_DEG + TILT_RANGE_DEG / 2, -90)).toBeCloseTo(0.5);
    expect(hold(t, 60, -90)).toBeCloseTo(1);
    expect(hold(t, -60, -90)).toBeCloseTo(-1);
  });
  it('steers the same way in the other landscape direction', () => {
    expect(hold(new TiltSteer(), -20, 90, 270)).toBeCloseTo(hold(new TiltSteer(), 20, -90, 90));
  });
  it('makes the current angle straight ahead', () => {
    const t = new TiltSteer();
    hold(t, 12, -90);
    t.recentre();
    expect(hold(t, 12, -90)).toBeCloseTo(0);
    expect(hold(t, 32, -90)).toBeGreaterThan(0.5);
    expect(hold(t, -8, -90)).toBeLessThan(-0.5);
  });
  it('keeps steering when iOS turns the page to portrait in a hard corner', () => {
    const t = new TiltSteer();
    hold(t, 0, -90);
    expect(hold(t, 60, -90, 0, false)).toBeCloseTo(1);
  });
  it('follows the page when turned round nearly flat', () => {
    const t = new TiltSteer();
    hold(t, 0, 35, 270);
    // Screen 35 degrees above the table, now top edge left, wheel turned 20 degrees clockwise.
    expect(hold(t, 11.3, -33.3, 90)).toBeGreaterThan(0.2);
  });
  it('knows a hard turn from a phone held upright', () => {
    expect(heldSideways(60, -90, true)).toBe(true);
    expect(heldSideways(90, 0, true)).toBe(false);
    expect(heldSideways(30, 0, true)).toBe(false); // portrait in the lap
    expect(heldSideways(0, 0, true)).toBe(true); // flat: as before
  });
  it('works on a tablet whose natural orientation is landscape', () => {
    const t = new TiltSteer();
    expect(hold(t, 60, 0, 0)).toBeCloseTo(0); // upright and level
    expect(hold(t, 0, 20, 0)).toBeGreaterThan(0.4); // right edge down
  });
});
