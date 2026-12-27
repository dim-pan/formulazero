import { describe, expect, it } from 'vitest';
import { boxOf, freeSpot, placeOf, readLayout, snap } from './hudPlace';

describe('HUD block places', () => {
  it('keeps a block at its own edge when the window resizes', () => {
    const corner = placeOf({ x: 1016, y: 540, w: 250, h: 160 }, 1, 1280, 720);
    expect(boxOf(corner, 250, 160, 1920, 1080)).toEqual({ x: 1656, y: 900, w: 250, h: 160 });
    const middle = placeOf({ x: 540, y: 20, w: 200, h: 50 }, 1, 1280, 720);
    expect(boxOf(middle, 200, 50, 1000, 600)).toEqual({ x: 400, y: 20, w: 200, h: 50 });
  });

  it('never leaves a block outside a smaller window', () => {
    const p = placeOf({ x: 420, y: 340, w: 200, h: 100 }, 1, 1280, 720);
    const b = boxOf({ ...p, x: 700, y: 500 }, 200, 100, 640, 360);
    expect(b.x + b.w).toBeLessThanOrEqual(640);
    expect(b.y).toBeGreaterThanOrEqual(0);
  });

  it('snaps to margins and neighbours, but only when close', () => {
    const other = { x: 300, y: 100, w: 100, h: 50 };
    expect(snap({ x: 18, y: 200, w: 80, h: 40 }, [other], 1280, 720)).toMatchObject({ x: 14, y: 200 });
    expect(snap({ x: 410, y: 103, w: 80, h: 40 }, [other], 1280, 720)).toMatchObject({ x: 406, y: 100 });
    expect(snap({ x: 700, y: 400, w: 80, h: 40 }, [other], 1280, 720)).toMatchObject({ x: 700, y: 400 });
  });

  it('finds the race column room when a moved block has its spot', () => {
    const at = { x: 1016, y: 202, w: 250, h: 330 }, map = { x: 1036, y: 202, w: 230, h: 158 }, session = { x: 14, y: 14, w: 280, h: 180 };
    expect(freeSpot(at, [], [session], 1280, 720)).toBe(at);
    expect(freeSpot(at, [map], [map, session], 1280, 720)).toMatchObject({ x: 1016, y: 366 }); // under the map
    const social = { x: 14, y: 485, w: 199, h: 33 }, gforce = { x: 1158, y: 552, w: 108, h: 108 }, dial = { x: 730, y: 490, w: 168, h: 192 };
    const all = [map, session, social, gforce, dial], to = freeSpot(at, [map], all, 1280, 700); // no edge is free
    for (const o of all) expect(to.x + to.w <= o.x || o.x + o.w <= to.x || to.y + to.h <= o.y || o.y + o.h <= to.y).toBe(true);
  });

  it('keeps a size without a place, and the ghost mark', () => {
    const place = { ax: 1, ay: -1, x: 14, y: 202, s: 1, ghost: true };
    expect(readLayout(JSON.stringify({ board: { place }, gforce: { s: 1.2 }, map: { s: 'x' } }), ['board', 'gforce', 'map'])).toEqual({ board: { place }, gforce: { s: 1.2 } });
  });

  it('drops what it cannot read from a stored layout', () => {
    const place = { ax: 1, ay: -1, x: 20, y: 30, s: 9 };
    expect(readLayout(JSON.stringify({ map: { place }, gear: { off: true }, tyres: { place: { ax: 5 } }, nope: { off: true } }), ['map', 'gear', 'tyres']))
      .toEqual({ map: { place: { ...place, s: 1.8 } }, gear: { off: true } });
    expect(readLayout('{oops', ['map'])).toEqual({});
    expect(readLayout('null', ['map'])).toEqual({});
  });
});
