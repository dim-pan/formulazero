import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Car, idleControls } from '../car';
import { car2026 } from '../params';
import { qConj, qRotate, v3 } from '../math';
import { terrainFromBin, type TrackData } from './data';
import { KERB_RAMP, SURFACES, TrackGround, kerbProfile } from './ground';
import { collideWalls } from './walls';
import { Autopilot } from './autopilot';

const loadGround = (dir: string) => {
  const d = JSON.parse(readFileSync(`${dir}/track.json`, 'utf8')) as TrackData, bin = readFileSync(`${dir}/terrain.bin`);
  return new TrackGround(d, terrainFromBin(d.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
};
const ground = loadGround('public/track/brianza-park'), data = ground.data;

describe('track ground', () => {
  it('matches the published lap length (5.793 km)', () => {
    expect(Math.abs(ground.length - 5793) / 5793).toBeLessThan(0.005);
  });

  it('round-trips lap distance through locate', () => {
    for (let s = 0; s < ground.length; s += 97) {
      const p = ground.poseAt(s);
      const tp = ground.locate(p.x, p.z)!;
      const ds = Math.abs(tp.s - s);
      expect(Math.min(ds, ground.length - ds)).toBeLessThan(0.05);
      expect(Math.abs(tp.d)).toBeLessThan(0.05);
    }
  });

  it('follows the DTM elevation profile on the centreline', () => {
    const abs: number[] = [];
    let sq = 0;
    let worst = 0;
    for (let i = 0; i < ground.n; i += 5) {
      const x = data.x[i], z = data.z[i];
      const h = ground.height(x, z);
      expect(Math.abs(h - data.h[i])).toBeLessThan(0.01); // stored smoothed profile
      const dev = h - ground.terrainHeight(x, z); // raw DTM
      sq += dev * dev;
      worst = Math.max(worst, Math.abs(dev));
      abs.push(h + data.baseElevation);
    }
    // Smoothing irons out DTM noise; the worst spots are the two underpasses below the old banking.
    expect(Math.sqrt(sq / abs.length)).toBeLessThan(0.6);
    expect(worst).toBeLessThan(3.5);
    // The park sits at about 180-190 m; the lap rises about 13 m from the start straight to the far end.
    expect(Math.min(...abs)).toBeGreaterThan(175);
    expect(Math.max(...abs)).toBeLessThan(195);
    expect(Math.max(...abs) - Math.min(...abs)).toBeGreaterThan(8);
    expect(Math.max(...abs) - Math.min(...abs)).toBeLessThan(20);
  });

  it('is continuous across and along the drivable area (inside the walls)', () => {
    let worstAcross = 0;
    let worstAlong = 0;
    for (let s = 0; s < ground.length; s += 23) {
      const p = ground.poseAt(s);
      const tp = ground.locate(p.x, p.z)!;
      const wl = data.wallL[tp.j] - 0.1, wr = data.wallR[tp.j] - 0.1;
      let prev = ground.height(p.x - tp.nx * wl, p.z - tp.nz * wl);
      for (let d = -wl + 0.05; d <= wr; d += 0.05) {
        const h = ground.height(p.x + tp.nx * d, p.z + tp.nz * d);
        worstAcross = Math.max(worstAcross, Math.abs(h - prev));
        prev = h;
      }
    }
    for (const d of [-9, -5, 0, 4, 7]) {
      let prev: [number, number, number] | null = null;
      for (let s = 0; s < ground.length; s += 0.1) {
        const p = ground.poseAt(s);
        const tp = ground.locate(p.x, p.z)!;
        const x = p.x + tp.nx * d, z = p.z + tp.nz * d;
        const h = ground.height(x, z);
        // Slope between consecutive points (offset paths bunch up or skip on the inside of tight corners).
        if (prev) {
          const dist = Math.hypot(x - prev[0], z - prev[1]);
          if (dist > 0.02 && dist < 0.5) worstAlong = Math.max(worstAlong, Math.abs(h - prev[2]) / dist);
        }
        prev = [x, z, h];
      }
    }
    // No steps or cliffs: slopes stay below 30 % (kerb crowns are the steepest part).
    expect(worstAcross).toBeLessThan(0.015);
    expect(worstAlong).toBeLessThan(0.3);
  });

  it('has no height steps off the centreline on steep corners', () => {
    // Dois Lagos, 11 % downhill: closest-point projection put a 10-25 mm step under a wheel every 2 m on the inside.
    const g = loadGround('public/track/dois-lagos');
    let worst = 0;
    for (const off of [-3, -1.2, 1.2, 3]) {
      const hs: number[] = [];
      for (let s = 0; s < g.length; s += 0.25) {
        const p = g.poseAt(s), tp = g.locate(p.x, p.z)!;
        hs.push(g.height(p.x + tp.nx * off, p.z + tp.nz * off));
      }
      for (let i = 1; i < hs.length - 1; i++) worst = Math.max(worst, Math.abs(hs[i - 1] - 2 * hs[i] + hs[i + 1]));
    }
    expect(worst, 'height second difference over 0.25 m, m').toBeLessThan(0.003);
  });

  it('reports surfaces and grip', () => {
    const p = ground.poseAt(1000);
    expect(ground.surfaceAt(p.x, p.z)).toBe('tarmac');
    const seen = new Set<string>();
    for (let s = 0; s < ground.length; s += 4) {
      const q = ground.poseAt(s);
      const tp = ground.locate(q.x, q.z)!;
      for (let d = -40; d <= 40; d += 1.5) seen.add(ground.surfaceAt(q.x + tp.nx * d, q.z + tp.nz * d));
    }
    // Gravel from OSM, tarmac run-off and grass from the aligned image, paint behind the kerbs.
    expect([...seen].sort()).toEqual(['grass', 'gravel', 'kerb', 'paint', 'runoffTarmac', 'tarmac']);
    expect(SURFACES.gravel.gravel!.dugGrip).toBeLessThan(SURFACES.tarmac.grip);
    const g = ground.sample(p.x, p.z);
    // Painted run-off ('Q') grips like tarmac run-off; only the strip behind a kerb ('P') is road paint.
    const painted = loadGround('public/track/dois-lagos');
    const i = painted.data.runoffR.findIndex((r) => r[2] === 'Q');
    expect(i).toBeGreaterThanOrEqual(0);
    const q = painted.poseAt(i * painted.data.step), tq = painted.locate(q.x, q.z)!;
    const dq = painted.data.halfWidth[i] + painted.data.kerbR[i] + 2.5 * painted.data.runoffCell;
    expect(painted.surfaceAt(q.x + tq.nx * dq, q.z + tq.nz * dq)).toBe('runoffTarmac');
    expect(g.surface?.name).toBe("tarmac");
    expect(g.normal.y).toBeGreaterThan(0.99);
  });

  it('samples fast enough for 2 kHz x 4 wheels', () => {
    const pts: [number, number][] = [];
    for (let s = 0; s < ground.length; s += ground.length / 8000) {
      const p = ground.poseAt(s);
      pts.push([p.x + 0.8, p.z - 0.6]);
    }
    for (const [x, z] of pts) ground.sample(x, z); // warm up
    // Best CPU time of several passes: wall-clock flakes when parallel test files share the CPU.
    let msPerSimSecond = Infinity;
    for (let r = 0; r < 7; r++) {
      const t0 = process.cpuUsage();
      for (const [x, z] of pts) ground.sample(x, z);
      const dt = process.cpuUsage(t0);
      msPerSimSecond = Math.min(msPerSimSecond, (dt.user + dt.system) / 1000);
    }
    // One simulated second (8000 wheel samples) must cost well under a frame; CI machines are slower and shared.
    expect(msPerSimSecond).toBeLessThan(process.env.CI ? 25 : 8);
  });
});

describe('kerb profile', () => {
  it('rises over a short ramp to a flat raised top and drops back at the outer edge', () => {
    const k = 1.5;
    expect(kerbProfile(0, k)).toBe(0);
    expect(kerbProfile(k, k)).toBe(0);
    expect(kerbProfile(KERB_RAMP / 2, k)).toBeCloseTo(0.5, 5);
    for (let u = KERB_RAMP; u <= k - KERB_RAMP; u += 0.1) expect(kerbProfile(u, k)).toBe(1);
  });
  it('keeps narrow kerb ends smooth (ramps share the width)', () => {
    expect(kerbProfile(0.1, 0.3)).toBe(1);
    expect(kerbProfile(0.05, 0.3)).toBeCloseTo(0.5, 5);
  });
});

describe('car on the track', () => {
  const spawn = ground.poseAt(-150);

  it('settles on the start straight and accelerates', () => {
    const car = new Car(car2026(), ground);
    car.reset(v3(spawn.x, 0, spawn.z), spawn.heading);
    for (let i = 0; i < 2000 * 4; i++) car.step(1 / 2000, { ...idleControls(), throttle: 1 });
    const tp = ground.locate(car.state.pos.x, car.state.pos.z)!;
    expect(car.forwardSpeed * 3.6).toBeGreaterThan(120);
    expect(Math.abs(tp.d)).toBeLessThan(3);
    expect(car.state.wheels.every((w) => w.contact)).toBe(true);
  });

  it('runs straight hands-off down the start straight', () => {
    // Noisy DTM crossfall used to flip sign along the straight and pull the car side to side.
    const car = new Car(car2026(), ground);
    car.reset(v3(spawn.x, 0, spawn.z), spawn.heading);
    let maxYaw = 0, maxLat = 0;
    for (let i = 0; i < 2000 * 9; i++) {
      car.step(1 / 2000, { ...idleControls(), throttle: 1 });
      if (i > 2000) { maxYaw = Math.max(maxYaw, Math.abs(car.state.angVel.y)); maxLat = Math.max(maxLat, Math.abs(car.state.gForce.z)); }
    }
    expect(car.forwardSpeed * 3.6).toBeGreaterThan(300);
    expect(maxYaw * 57.3).toBeLessThan(0.5); // deg/s
    expect(maxLat).toBeLessThan(0.03); // g
  });

  it('is kept inside the walls', () => {
    const car = new Car(car2026(), ground);
    car.reset(v3(spawn.x, 0, spawn.z), spawn.heading, 50);
    let maxOut = -Infinity;
    for (let i = 0; i < 2000 * 4; i++) {
      car.step(1 / 2000, { ...idleControls(), throttle: 0.6, steer: 0.08 });
      collideWalls(car, ground);
      const tp = ground.locate(car.state.pos.x, car.state.pos.z)!;
      maxOut = Math.max(maxOut, Math.abs(tp.d) - ground.wallAt(tp));
    }
    expect(maxOut).toBeLessThan(0);
  });

  it('can be driven a full lap end to end', { timeout: 60000 }, () => {
    const car = new Car(car2026(), ground);
    car.reset(v3(spawn.x, 0, spawn.z), spawn.heading);
    const pilot = new Autopilot(ground);
    const start = ground.locate(spawn.x, spawn.z)!.s;
    let travelled = 0;
    let lastS = start;
    let worstWall = -Infinity;
    let impacts = 0;
    let t = 0;
    while (travelled < ground.length && t < 200) {
      car.step(1 / 2000, { ...idleControls(), ...pilot.drive(car) });
      if (collideWalls(car, ground) > 0) impacts++;
      t += 1 / 2000;
      const tp = ground.locate(car.state.pos.x, car.state.pos.z)!;
      let ds = tp.s - lastS;
      if (ds < -ground.length / 2) ds += ground.length;
      travelled += ds;
      lastS = tp.s;
      worstWall = Math.max(worstWall, Math.abs(tp.d) - ground.wallAt(tp));
    }
    console.log(`autopilot lap: ${t.toFixed(1)} s, closest wall ${(-worstWall).toFixed(2)} m, impacts ${impacts}`);
    expect(travelled).toBeGreaterThanOrEqual(ground.length);
    expect(impacts).toBe(0);
    expect(t).toBeLessThan(130);
  });
  it('rides the kerbs round a lap without spinning', { timeout: 60000 }, () => {
    // Aim the outside wheels onto the kerb wherever there is one: the car must scrub over them, not spin.
    const car = new Car(car2026(), ground);
    car.reset(v3(spawn.x, 0, spawn.z), spawn.heading);
    const pilot = new Autopilot(ground);
    let worst = 0, kerbTime = 0, travelled = 0, lastS = ground.locate(spawn.x, spawn.z)!.s;
    for (let t = 0; travelled < ground.length && t < 150; t += 1 / 2000) {
      const S = car.state;
      const tp = ground.locate(S.pos.x, S.pos.z)!;
      const look = 6 + 0.35 * Math.max(car.forwardSpeed, 0);
      const p = ground.poseAt(tp.s + look);
      const tq = ground.locate(p.x, p.z)!;
      const kL = data.kerbL[tq.j], kR = data.kerbR[tq.j], hw = data.halfWidth[tq.j];
      const ht = car.params.front.halfTrack;
      // Outside wheels just onto the kerb (the pursuit driver runs a little wide on top of this).
      const off = kR > 0.3 && kR >= kL ? hw + 0.3 - ht : kL > 0.3 ? -(hw + 0.3 - ht) : 0;
      const rel = qRotate(qConj(S.rot), v3(p.x + tq.nx * off - S.pos.x, 0, p.z + tq.nz * off - S.pos.z));
      const steer = Math.atan((2 * 3.4 * Math.sin(Math.atan2(-rel.z, rel.x))) / Math.hypot(rel.x, rel.z));
      const c = pilot.drive(car);
      car.step(1 / 2000, { ...idleControls(), ...c, steer: Math.max(-0.3, Math.min(0.3, steer)) });
      collideWalls(car, ground);
      if (S.wheels.some((w) => w.surface === 'kerb')) kerbTime += 1 / 2000;
      const vb = qRotate(qConj(S.rot), S.vel);
      if (Math.abs(vb.x) > 10) worst = Math.max(worst, Math.abs(Math.atan2(vb.z, Math.abs(vb.x))) * 180 / Math.PI);
      let ds = tp.s - lastS;
      if (ds < -ground.length / 2) ds += ground.length;
      travelled += ds;
      lastS = tp.s;
    }
    console.log(`kerb-riding lap: ${kerbTime.toFixed(1)} s on kerbs, worst sideslip ${worst.toFixed(1)} deg`);
    expect(travelled).toBeGreaterThanOrEqual(ground.length);
    expect(kerbTime).toBeGreaterThan(3);
    expect(worst).toBeLessThan(12);
  });

  it('stays stable for a keyboard driver with on/off pedals at a strong pace', { timeout: 60000 }, () => {
    // Full throttle and full brake only, cornering at 2.6 g: the rear must not step out on exits.
    const car = new Car(car2026(), ground);
    car.reset(v3(spawn.x, 0, spawn.z), spawn.heading);
    const pilot = new Autopilot(ground, 2.6, 3.5);
    let worst = 0, travelled = 0, lastS = ground.locate(spawn.x, spawn.z)!.s;
    for (let t = 0; travelled < ground.length && t < 120; t += 1 / 2000) {
      const c = pilot.drive(car);
      car.step(1 / 2000, { ...idleControls(), ...c, throttle: c.throttle > 0.05 ? 1 : 0, brake: c.brake > 0.05 ? 1 : 0 });
      collideWalls(car, ground);
      const vb = qRotate(qConj(car.state.rot), car.state.vel);
      if (Math.abs(vb.x) > 10) worst = Math.max(worst, Math.abs(Math.atan2(vb.z, Math.abs(vb.x))) * 180 / Math.PI);
      const s = ground.locate(car.state.pos.x, car.state.pos.z)!.s;
      let ds = s - lastS;
      if (ds < -ground.length / 2) ds += ground.length;
      travelled += ds;
      lastS = s;
    }
    console.log(`keyboard-style lap: worst sideslip ${worst.toFixed(1)} deg`);
    expect(travelled).toBeGreaterThanOrEqual(ground.length);
    expect(worst).toBeLessThan(10);
  });
});
