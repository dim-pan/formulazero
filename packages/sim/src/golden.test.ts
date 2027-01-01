// Bit-exact guard: a long scripted drive through every car system must give the same state as before a refactor.
// Laps, ghosts and leaderboards depend on the sim being deterministic, so a structural change must not move a bit.
// If a physics change is intended, update the fingerprints (and think about SIM_VERSION).
import { describe, expect, it } from 'vitest';
import { Car, idleControls, type Controls, type Ground } from './car';
import { car2026, type CarParams } from './params';
import { v3 } from './math';
import { SURFACES } from './surface';

const DT = 1 / 2000;

// Processors round the last digit differently (Macs are arm64, CI is x64), so each has its own fingerprints.
const GOLDEN = process.arch === 'arm64'
  ? { flat: 'df842f3cc936eaf5', bumpy: '954e1d3d15062d8d', noAssists: '31a29a11ff560c92', dropped: 'df789dfdffabd32c' }
  : { flat: 'c61a43782e68ede4', bumpy: '3ace7a6268f58eff', noAssists: '59e952aa35cdcf35', dropped: 'b888d2d9d96336a9' };

/** Wavy ground with a gravel band, a grass band and a kerb strip, so suspension, surfaces and sinkage all work. */
const bumpy: Ground = {
  sample(x, z) {
    const height = 0.03 * Math.sin(x * 0.7) * Math.cos(z * 0.9) + 0.002 * x;
    const nx = -(0.03 * 0.7 * Math.cos(x * 0.7) * Math.cos(z * 0.9) + 0.002), nz = 0.03 * 0.9 * Math.sin(x * 0.7) * Math.sin(z * 0.9);
    const l = Math.hypot(nx, 1, nz);
    const band = ((Math.floor(x / 60) % 4) + 4) % 4;
    const surface = band === 1 ? SURFACES.gravel : band === 2 ? SURFACES.grass : z > 3 ? SURFACES.kerb : SURFACES.tarmac;
    return { height, normal: v3(nx / l, 1 / l, nz / l), surface };
  },
};

/** Driver inputs over time: launch, shifts, aero modes, boost, superclip, braking, cornering, reverse. */
function script(t: number): Controls {
  const c = idleControls();
  if (t < 6) { c.throttle = 1; c.aeroZone = t > 3; }
  else if (t < 8) { c.throttle = 1; c.boost = true; c.aeroMode = 'straight'; }
  else if (t < 9) { c.throttle = 1; c.superclipKw = 250; }
  else if (t < 10) { c.throttle = 1; c.deploy = false; c.shiftDown = t > 9.5 && t < 9.501; }
  else if (t < 11.5) { c.brake = 1; c.aeroMode = 'corner'; }
  else if (t < 15) { c.throttle = 0.6; c.steer = 0.08 * Math.sin(t * 2); c.shiftUp = t > 13 && t < 13.001; }
  else if (t < 17) { c.brake = 0.8; c.steer = 0.05; }
  else if (t < 20) { c.brake = 1; } // stop, then select reverse by holding the brake
  else if (t < 21) { c.brake = 0.7; c.steer = -0.2; } // reverse
  else { c.throttle = 0.4; }
  return c;
}

const hash = (s: string) => {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 0x01000193); b = Math.imul(b + s.charCodeAt(i), 0x5bd1e995) ^ (b >>> 13); }
  return ((a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0'));
};

/** Which systems the drive reached, so the fingerprint is known to cover them. */
const seen = new Set<string>();

/** Fingerprints the full state every 0.5 s of a 22 s drive. */
function drive(ground: Ground, tweak?: (p: CarParams) => void, start = v3()): string {
  const p = car2026();
  tweak?.(p);
  const car = new Car(p, ground);
  car.reset(start, 0.1, 0);
  let acc = '';
  const steps = 22 / DT;
  for (let i = 0; i < steps; i++) {
    const c = script(i * DT);
    car.step(DT, c);
    const S = car.state;
    if (S.mgukPower > 0) seen.add(c.boost ? 'boost' : 'deploy');
    if (S.mgukPower < 0) seen.add(c.throttle > 0.9 ? 'superclip' : 'regen');
    if (S.aeroBlend === 1) seen.add('straight');
    if (S.gear < 0 && car.forwardSpeed < -0.5) seen.add('reverse');
    if (S.gear > 5) seen.add('high gear');
    if (S.tcScale < 1) seen.add('tc');
    if (S.wheels.some((w) => w.absScale < 1)) seen.add('abs');
    for (const w of S.wheels) { if (w.sink > 0.005) seen.add('gravel sink'); if (w.contact) seen.add(w.surface); }
    if (i % 1000 === 999) acc = hash(acc + JSON.stringify(car.state) + car.bodyHits);
  }
  return acc;
}

describe('sim determinism (golden)', () => {
  it('flat ground, default assists', () => expect(drive({ sample: () => ({ height: 0, normal: v3(0, 1, 0) }) })).toBe(GOLDEN.flat));
  it('bumpy mixed surfaces, default assists', () => expect(drive(bumpy)).toBe(GOLDEN.bumpy));
  it('bumpy, assists off', () => expect(drive(bumpy, (p) => {
    p.assists.abs = false; p.assists.tc = 0; p.assists.autoShift = false; p.assists.coastStability = false; p.assists.smoothEngineBrake = false;
  })).toBe(GOLDEN.noAssists));
  it('dropped from height and rolled onto its body', () => {
    const p = car2026();
    const car = new Car(p, bumpy);
    car.reset(v3(5, 2, 0), 0, 30);
    car.state.pos.y += 1.5;
    car.state.angVel = v3(9, 0.5, 1); // tumbling
    let acc = '';
    for (let i = 0; i < 6000; i++) {
      car.step(DT, { ...idleControls(), throttle: i < 2000 ? 1 : 0 });
      if (i % 500 === 499) acc = hash(acc + JSON.stringify(car.state) + car.bodyHits);
    }
    expect(acc).toBe(GOLDEN.dropped);
    expect(car.bodyHits).toBeGreaterThan(0);
  });
  it('the drives reached every system', () => {
    expect([...seen].sort()).toEqual(['abs', 'boost', 'deploy', 'grass', 'gravel', 'gravel sink', 'high gear', 'kerb', 'regen', 'reverse', 'straight', 'superclip', 'tarmac', 'tc']);
  });
});
