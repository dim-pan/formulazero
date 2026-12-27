import { describe, expect, it } from 'vitest';
import { Car, idleControls } from './car';
import { collideCars, footprint, type OtherCar } from './contact';
import { qFromAxisAngle, qRotate, v3, type Vec3 } from './math';
import { car2026 } from './params';

const params = car2026();
const Y = v3(0, 1, 0);
const dt = 1 / 2000;

function car(x: number, z: number, heading: number, speed: number): Car {
  const c = new Car(params);
  c.reset(v3(x, 0, z), heading, speed);
  return c;
}

const view = (c: Car): OtherCar => ({ pos: { ...c.state.pos }, rot: { ...c.state.rot }, vel: { ...c.state.vel } });

/** Two clients, each resolving only its own car against the other's last state, like the networked game. */
function run(a: Car, b: Car, seconds: number, push: { a?: Partial<ReturnType<typeof idleControls>>; b?: Partial<ReturnType<typeof idleControls>> } = {}) {
  let worstOverlap = 0, impacts = 0;
  for (let t = 0; t < seconds; t += dt) {
    a.step(dt, { ...idleControls(), ...push.a });
    b.step(dt, { ...idleControls(), ...push.b });
    const va = view(a), vb = view(b);
    if (collideCars(a, [vb]) > 0) impacts++;
    collideCars(b, [va]);
    worstOverlap = Math.max(worstOverlap, overlap(a, b));
  }
  return { impacts, worstOverlap };
}

/** Rough overlap: how far a's nose or flanks sit inside b's footprint, m. */
function overlap(a: Car, b: Car): number {
  const f = footprint(params);
  const inv = { x: -b.state.rot.x, y: -b.state.rot.y, z: -b.state.rot.z, w: b.state.rot.w };
  let worst = 0;
  for (const p of [v3(f.front, 0, 0), v3(f.front, 0, f.half), v3(f.front, 0, -f.half), v3(f.rear, 0, 0)]) {
    const w = qRotate(a.state.rot, p);
    const local = qRotate(inv, v3(a.state.pos.x + w.x - b.state.pos.x, 0, a.state.pos.z + w.z - b.state.pos.z));
    if (local.x < f.front && local.x > f.rear && Math.abs(local.z) < f.half) {
      worst = Math.max(worst, Math.min(f.front - local.x, local.x - f.rear, f.half - Math.abs(local.z)));
    }
  }
  return worst;
}

const fwd = (c: Car): number => qRotate({ x: -c.state.rot.x, y: -c.state.rot.y, z: -c.state.rot.z, w: c.state.rot.w }, c.state.vel).x;
const momentum = (...cs: Car[]): Vec3 => cs.reduce((m, c) => v3(m.x + c.state.vel.x * params.mass, 0, m.z + c.state.vel.z * params.mass), v3());

describe('car-to-car contact', () => {
  it('a rear-end tap slows the hitter and pushes the car ahead, sharing momentum', () => {
    const length = footprint(params).front - footprint(params).rear;
    const a = car(0, 0, 0, 55), b = car(length + 0.5, 0, 0, 45); // 10 m/s closing, half a metre apart
    const before = momentum(a, b);
    const { impacts, worstOverlap } = run(a, b, 0.3);
    expect(impacts).toBeGreaterThan(0);
    expect(fwd(a)).toBeLessThan(fwd(b) + 0.5); // no longer closing
    expect(fwd(a)).toBeLessThan(52);
    expect(fwd(b)).toBeGreaterThan(47);
    const after = momentum(a, b);
    expect(Math.abs(after.x - before.x) / Math.abs(before.x)).toBeLessThan(0.08); // drag over 0.3 s, not the contact
    expect(worstOverlap).toBeLessThan(0.3);
  });

  it('two cars squeezing side by side are pushed apart and keep going', () => {
    const h = footprint(params).half;
    const a = car(0, -h - 0.1, 0, 60), b = car(0, h + 0.1, 0, 60); // 20 cm apart
    a.state.vel = v3(60, 0, 2); // drifting into each other at 4 m/s
    b.state.vel = v3(60, 0, -2);
    const { impacts, worstOverlap } = run(a, b, 0.5);
    expect(impacts).toBeGreaterThan(0);
    expect(b.state.pos.z - a.state.pos.z).toBeGreaterThan(2 * h - 0.15);
    expect(a.state.vel.z).toBeLessThanOrEqual(0.2);
    expect(b.state.vel.z).toBeGreaterThanOrEqual(-0.2);
    expect(Math.min(fwd(a), fwd(b))).toBeGreaterThan(55); // a side swipe barely slows either car
    expect(worstOverlap).toBeLessThan(0.3);
  });

  it('caps the speed change from a hard hit so a laggy contact cannot launch a car', () => {
    const length = footprint(params).front - footprint(params).rear;
    const a = car(0, 0, 0, 80), b = car(length - 0.2, 0, 0, 0); // 80 m/s into a stopped car, already overlapping
    const va = view(a), vb = view(b);
    collideCars(a, [vb]);
    collideCars(b, [va]);
    expect(80 - fwd(a)).toBeLessThanOrEqual(12.01);
    expect(fwd(b)).toBeLessThanOrEqual(12.01);
    expect(Math.hypot(b.state.vel.x, b.state.vel.z)).toBeGreaterThan(5);
  });

  it('a car that keeps pushing without reacting (lag, a replay) cannot shove us past a real shunt', () => {
    const length = footprint(params).front - footprint(params).rear;
    const b = car(length - 0.1, 0, 0, 0); // parked, just touched from behind
    let pusher = v3(0, 0, 0);
    for (let t = 0; t < 0.2; t += dt) {
      b.step(dt, idleControls());
      collideCars(b, [{ pos: pusher, rot: qFromAxisAngle(Y, 0), vel: v3(40, 0, 0) }]);
      pusher = v3(pusher.x + 40 * dt, 0, 0);
    }
    expect(fwd(b)).toBeGreaterThan(5);
    expect(fwd(b)).toBeLessThanOrEqual(15.5);
  });

  it('a car touching another at an angle turns as well as slows', () => {
    const a = car(-4, 2.6, 0.35, 40), b = car(0, 0, 0, 30); // heading 0.35 rad steers toward -z, into b's flank
    expect(run(a, b, 0.4).impacts).toBeGreaterThan(0);
    expect(Math.abs(a.state.angVel.y) + Math.abs(b.state.angVel.y)).toBeGreaterThan(0.05);
  });

  it('ignores cars that are apart, or on another level (a bridge)', () => {
    const a = car(0, 0, 0, 50);
    expect(collideCars(a, [{ pos: v3(10, 0, 0), rot: qFromAxisAngle(Y, 0), vel: v3() }])).toBe(0);
    expect(collideCars(a, [{ pos: v3(1, 8, 0), rot: qFromAxisAngle(Y, 0), vel: v3() }])).toBe(0);
    expect(fwd(a)).toBeCloseTo(50, 3);
  });
});
