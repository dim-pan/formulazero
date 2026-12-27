import { writeFileSync, mkdirSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { Car, idleControls, type Controls } from './car';
import { car2026, mgukLimitKw } from './params';
import { v3 } from './math';
import { MONZA_2026, monzaMetrics } from './calibration/monza';
import { InputShaper } from './input';

const DT = 1 / 2000;
const report: Record<string, string> = {};

function run(car: Car, seconds: number, ctl: (car: Car) => Partial<Controls>, stop?: (car: Car) => boolean): number {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    car.step(DT, { ...idleControls(), ...ctl(car) });
    if (stop?.(car)) return (i + 1) * DT;
  }
  return seconds;
}

const kmh = (car: Car) => car.forwardSpeed * 3.6;

afterAll(() => {
  const rows = Object.entries(report).map(([k, v]) => `| ${k} | ${v} |`).join('\n');
  mkdirSync('reports', { recursive: true });
  writeFileSync('reports/physics.md', `# Physics validation (2026-spec car, flat ground)\n\n| Metric | Value |\n|---|---|\n${rows}\n`);
});

describe('2026 car physics', () => {
  it('sits still and level at rest', () => {
    const car = new Car(car2026());
    run(car, 3, () => ({}));
    const s = car.state;
    const front = s.wheels[0].load + s.wheels[1].load;
    const total = s.wheels.reduce((a, w) => a + w.load, 0);
    report['static front weight share'] = `${((front / total) * 100).toFixed(1)} %`;
    report['static CG height'] = `${s.pos.y.toFixed(3)} m`;
    expect(car.speed).toBeLessThan(0.02);
    expect(front / total).toBeGreaterThan(0.43);
    expect(front / total).toBeLessThan(0.48);
    expect(Math.abs(s.pos.y - 0.27)).toBeLessThan(0.01);
  });

  it('accelerates like a 2026 car (0-100, 0-200)', () => {
    const car = new Car(car2026());
    const t100 = run(car, 10, () => ({ throttle: 1 }), (c) => kmh(c) >= 100);
    const t200 = t100 + run(car, 15, () => ({ throttle: 1 }), (c) => kmh(c) >= 200);
    report['0-100 km/h'] = `${t100.toFixed(2)} s`;
    report['0-200 km/h'] = `${t200.toFixed(2)} s`;
    expect(t100).toBeGreaterThan(2.0);
    expect(t100).toBeLessThan(3.2);
    expect(t200).toBeGreaterThan(3.8); // traction-limited launch on the wider 2026 rears
    expect(t200).toBeLessThan(7.0);
  });

  it('holds engine speed near the full-fuel-flow band when flat out', () => {
    // 2026 onboard audio (test, full throttle) suggests ~10,500-11,500 rpm; fuel flow is full from 10,500.
    const car = new Car(car2026());
    car.reset(v3(), 0, 190 / 3.6);
    let lo = Infinity, hi = 0;
    run(car, 12, (c) => {
      if (c.state.time > 0.5 && c.state.gear >= 5 && c.state.shiftCooldown === 0) {
        lo = Math.min(lo, c.state.rpm);
        hi = Math.max(hi, c.state.rpm);
      }
      return { throttle: 1, aeroMode: 'straight' };
    });
    report['flat-out rpm band, 5th-8th'] = `${lo.toFixed(0)}-${hi.toFixed(0)} rpm`;
    expect(lo).toBeGreaterThan(10000);
    expect(hi).toBeLessThan(12800); // 8th near top speed; Monza 2026 peaks were 12,300-12,500
  });

  it('reaches a plausible top speed in straight mode', () => {
    const car = new Car(car2026());
    car.reset(v3(), 0, 250 / 3.6);
    let top = 0;
    run(car, 60, (c) => { top = Math.max(top, kmh(c)); return { throttle: 1, aeroMode: 'straight', boost: true }; });
    report['top speed, straight mode + boost'] = `${top.toFixed(1)} km/h`;
    const car2 = new Car(car2026());
    car2.reset(v3(), 0, 250 / 3.6);
    let top2 = 0;
    run(car2, 60, (c) => { top2 = Math.max(top2, kmh(c)); return { throttle: 1, aeroMode: 'straight' }; });
    report['top speed, straight mode, no boost'] = `${top2.toFixed(1)} km/h`;
    report['speed after 60 s flat out, no boost'] = `${kmh(car2).toFixed(1)} km/h`;
    // 2026 Monza: 338.1 km/h qualifying trap, 343.9 km/h race maximum with tow (FIA).
    expect(top).toBeGreaterThan(338);
    expect(top).toBeLessThan(355);
    // ICE alone after the store runs dry: below the trap speeds, which need deployment.
    expect(kmh(car2)).toBeLessThan(MONZA_2026.speedTrapPoleKmh);
  });

  it('brakes hard from 300 km/h', () => {
    const car = new Car(car2026());
    car.reset(v3(), 0, 300 / 3.6);
    let peak = 0;
    const x0 = car.state.pos.x;
    const t = run(car, 10, (c) => {
      peak = Math.max(peak, -c.state.gForce.x);
      return { brake: 1, aeroMode: 'corner' };
    }, (c) => kmh(c) <= 100);
    report['300-100 km/h braking'] = `${t.toFixed(2)} s, ${(car.state.pos.x - x0).toFixed(1)} m`;
    report['peak braking'] = `${peak.toFixed(2)} g`;
    // Brembo's 2026 Monza preview simulates a 3.8 g peak into turn 1 (2025: 4.7 g); brake-torque limited.
    expect(peak).toBeGreaterThan(3.3);
    expect(peak).toBeLessThan(4.4);
  });

  it('pulls plausible lateral g at 200 km/h', () => {
    const car = new Car(car2026());
    car.reset(v3(), 0, 200 / 3.6);
    let peak = 0;
    let steer = 0;
    run(car, 8, (c) => {
      steer = Math.min(steer + 0.02 * DT, 0.12);
      peak = Math.max(peak, -c.state.gForce.z); // left turn pulls toward -z
      const err = 200 - kmh(c);
      return { steer, aeroMode: 'corner', throttle: Math.max(0, Math.min(1, 0.4 + err * 0.1)), brake: err < -5 ? 0.2 : 0 };
    });
    report['peak lateral g at 200 km/h'] = `${peak.toFixed(2)} g`;
    expect(peak).toBeGreaterThan(3.2);
    expect(peak).toBeLessThan(4.5);
  });

  it('harvests under braking and deploys under power', () => {
    const car = new Car(car2026());
    car.state.soc = 2e6;
    run(car, 5, () => ({ throttle: 1 }));
    const afterDeploy = car.state.soc;
    run(car, 3, () => ({ brake: 1 }));
    report['energy: deploy 5 s, then brake 3 s'] = `${(afterDeploy / 1e6).toFixed(2)} MJ -> ${(car.state.soc / 1e6).toFixed(2)} MJ`;
    expect(afterDeploy).toBeLessThan(2e6);
    expect(car.state.soc).toBeGreaterThan(afterDeploy);
  });

  it('applies the 2026 MGU-K speed taper', () => {
    const m = car2026().powertrain.mguk;
    expect(mgukLimitKw(250, false, m)).toBe(350);
    expect(mgukLimitKw(320, false, m)).toBe(200);
    expect(mgukLimitKw(340, false, m)).toBe(100);
    expect(mgukLimitKw(345, false, m)).toBe(0);
  });

  it('applies the 2026 Overtake power curve (C5.2.8 ii)', () => {
    const m = car2026().powertrain.mguk;
    expect(mgukLimitKw(337.5, true, m)).toBe(350);
    expect(mgukLimitKw(345, true, m)).toBe(7100 - 20 * 345);
    expect(mgukLimitKw(355, true, m)).toBe(0);
  });

  it('meets the 2026 mass, wheelbase and weight distribution rules', () => {
    const p = car2026();
    expect(p.mass - 10).toBeCloseTo(726 + 46.4, 6); // C4.1 qualifying minimum + nominal tyre mass
    expect(p.front.x - p.rear.x).toBeLessThanOrEqual(3.4); // C2.3.3
    const frontShare = -p.rear.x / (p.front.x - p.rear.x);
    expect(frontShare).toBeGreaterThanOrEqual(0.44); // C4.2
    expect(frontShare).toBeLessThanOrEqual(0.46);
    expect(p.powertrain.mguk.maxCrankTorque).toBeLessThanOrEqual(500); // C5.2.11
    const peakIce = Math.max(...p.powertrain.icePowerCurve.map(([, kw]) => kw));
    report['ICE peak (fuel flow x estimated efficiency)'] = `${peakIce} kW`;
    expect(peakIce).toBeGreaterThan(390);
    expect(peakIce).toBeLessThan(410);
  });

  it('superclips at full throttle within the lap harvest limit', () => {
    const car = new Car(car2026());
    car.reset(v3(), 0, 300 / 3.6);
    car.state.soc = 1e6;
    const before = car.state.soc;
    run(car, 2, () => ({ throttle: 1, aeroMode: 'straight', superclipKw: 350 }));
    const gained = car.state.soc - before;
    report['superclip 2 s at 350 kW'] = `${(gained / 1e6).toFixed(2)} MJ`;
    expect(car.state.mgukPower).toBeLessThan(-300e3);
    expect(gained).toBeGreaterThan(0.55e6); // ~0.67 MJ at 95 % efficiency
    expect(gained).toBeLessThan(0.75e6);
  });

  it('caps harvest at the per-lap recharge limit', () => {
    const car = new Car(car2026());
    const pt = car.params.powertrain;
    car.reset(v3(), 0, 300 / 3.6);
    car.state.soc = 0;
    car.state.lapRecharge = pt.rechargePerLap - 1e5; // 0.1 MJ of this lap's budget left
    run(car, 3, () => ({ brake: 1 }));
    report['harvest per lap limit'] = `${pt.rechargePerLap / 1e6} MJ (2026 Monza qualifying)`;
    expect(car.state.soc).toBeCloseTo(1e5, -3);
    car.newLap();
    car.reset(v3(), 0, 300 / 3.6);
    car.state.soc = 0;
    run(car, 3, () => ({ brake: 1 }));
    expect(car.state.soc).toBeGreaterThan(2e5);
  });

  it('is deterministic', () => {
    const drive = () => {
      const car = new Car(car2026());
      run(car, 4, (c) => ({ throttle: 1, steer: c.state.time > 2 ? 0.05 : 0 }));
      return car.state.pos;
    };
    expect(drive()).toEqual(drive());
  });
});

describe('2026 Monza qualifying lap (quasi-steady-state estimate)', () => {
  it('matches the pole time, trap speed and harvest limit', () => {
    const p = car2026();
    const m = monzaMetrics(p);
    const ref = MONZA_2026;
    const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, '0')}`;
    report['Monza QSS lap'] = `${fmt(m.lapS)} (pole ${fmt(ref.poleS)})`;
    report['Monza QSS top speed'] = `${m.maxKmh.toFixed(1)} km/h (trap ${ref.speedTrapPoleKmh} pole car, ${ref.speedTrapMaxKmh} max)`;
    report['Monza QSS apex speeds'] = `${m.apexKmh.map((v) => v.toFixed(0)).join(' / ')} km/h (FP2 ${Object.values(ref.apexKmh).join(' / ')})`;
    report['Monza QSS turn 1 braking'] = `${m.t1.entryKmh.toFixed(0)}->${m.t1.exitKmh.toFixed(0)} km/h, ${m.t1.distanceM.toFixed(0)} m, ${m.t1.timeS.toFixed(2)} s, peak ${m.t1.peakG.toFixed(1)} g (Brembo sim 318->87, 153 m, 3.22 s, 3.8 g)`;
    report['Monza QSS energy'] = `harvest ${(m.result.harvested / 1e6).toFixed(2)} MJ, deploy ${(m.result.deployed / 1e6).toFixed(2)} MJ, superclip above ${m.result.clipKmh.toFixed(0)} km/h`;
    expect(Math.abs(m.lapS - ref.poleS) / ref.poleS).toBeLessThan(0.01);
    expect(m.maxKmh).toBeGreaterThan(ref.speedTrapPoleKmh - 5);
    expect(m.maxKmh).toBeLessThan(ref.speedTrapMaxKmh + 5);
    expect(m.result.harvested).toBeLessThanOrEqual(ref.rechargePerLapJ + 1);
    expect(m.apexKmh).toHaveLength(6);
    // Corner geometry is the weakest input, chicanes most of all (kerb use).
    const tol = [0.2, 0.2, 0.15, 0.15, 0.15, 0.15];
    Object.values(ref.apexKmh).forEach((r, i) => expect(Math.abs(m.apexKmh[i] - r) / r).toBeLessThan(tol[i]));
  });
});

describe('steering direction', () => {
  it('turns left (yaw about +y) for positive steer', () => {
    const car = new Car(car2026());
    car.reset(v3(), 0, 30);
    run(car, 1, () => ({ steer: 0.1, throttle: 0.3 }));
    expect(car.state.angVel.y).toBeGreaterThan(0.2);
    expect(car.state.pos.z).toBeLessThan(-1); // left of a car facing +x is -z
  });
});

describe('short throttle tap from standstill', () => {
  it('keeps traction control calm and engine speed smooth', () => {
    const car = new Car(car2026());
    const shaper = new InputShaper();
    let minTc = 1;
    let maxRpmStep = 0;
    let prevRpm = car.state.rpm;
    run(car, 2, (c) => {
      const key = c.state.time > 0.2 && c.state.time < 0.35 ? 1 : 0; // 150 ms tap
      const cmd = shaper.update({ steer: 0, throttle: key, brake: 0, analog: false }, c.forwardSpeed, DT);
      minTc = Math.min(minTc, c.state.tcScale);
      maxRpmStep = Math.max(maxRpmStep, Math.abs(c.state.rpm - prevRpm));
      prevRpm = c.state.rpm;
      return cmd;
    });
    report['tap: min TC throttle scale'] = minTc.toFixed(2);
    report['tap: max rpm change per 0.5 ms step'] = maxRpmStep.toFixed(1);
    expect(minTc).toBeGreaterThan(0.6);
    expect(maxRpmStep).toBeLessThan(40); // no instant jumps in engine speed
  });
});

describe('reverse', () => {
  const settle = (car: Car) => run(car, 0.5, () => ({})); // let the car settle on its springs

  it('selects R after holding the brake at a standstill and backs up under the limiter', () => {
    const car = new Car(car2026());
    settle(car);
    run(car, 0.2, () => ({ brake: 1 }));
    expect(car.state.gear).toBe(1); // a short press is just braking
    run(car, 0.4, () => ({ brake: 1 }));
    expect(car.state.gear).toBe(-1);
    run(car, 8, () => ({ brake: 1 }));
    const back = -kmh(car);
    report['reverse: speed after 8 s on the brake pedal'] = `${back.toFixed(1)} km/h`;
    expect(back).toBeGreaterThan(15); // game feel: reverses out of a gravel trap
    expect(back).toBeLessThan(car.params.powertrain.reverseMaxKmh + 2);
  });

  it('brakes with the throttle in reverse, then goes back to 1st and drives forward', () => {
    const car = new Car(car2026());
    settle(car);
    run(car, 4, () => ({ brake: 1 }));
    expect(kmh(car)).toBeLessThan(-5);
    run(car, 3, () => ({ throttle: 1 }), (c) => c.state.gear === 1);
    expect(kmh(car)).toBeGreaterThan(-0.5 * 3.6 - 0.1); // stopped before 1st was selected
    run(car, 2, () => ({ throttle: 1 }));
    expect(car.state.gear).toBeGreaterThan(0);
    expect(kmh(car)).toBeGreaterThan(30);
  });

  it('never selects reverse while rolling', () => {
    const car = new Car(car2026());
    car.reset(v3(), 0, 30);
    run(car, 3, () => ({ brake: 1 }), (c) => c.speed < 2);
    run(car, 0.1, () => ({ brake: 1 }));
    expect(car.state.gear).toBeGreaterThan(0);
  });

  it('downshifting from 1st at a standstill selects R at once', () => {
    const car = new Car(car2026());
    settle(car);
    car.step(DT, { ...idleControls(), shiftDown: true });
    expect(car.state.gear).toBe(-1);
  });
});
