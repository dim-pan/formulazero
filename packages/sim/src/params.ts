// Car parameters. Body frame: x forward, y up, z right. SI units unless named otherwise.

export interface TyreParams {
  radius: number; // m
  inertia: number; // kg m^2, wheel + tyre + brake disc
  mu0: number; // peak friction at nominal load
  fz0: number; // nominal load, N
  loadSens: number; // fractional mu drop per fz0 of extra load
  Bx: number; Cx: number; Ex: number; // Pacejka longitudinal shape
  By: number; Cy: number; Ey: number; // Pacejka lateral shape
  rollRes: number; // rolling resistance coefficient
}

export interface AxleParams {
  x: number; // axle position from CG along x, m (front +, rear -)
  halfTrack: number; // m
  hardpointY: number; // suspension top above CG, m
  restLength: number; // spring length at zero load, m
  springRate: number; // wheel rate incl. tyre, N/m
  damping: number; // N s/m
  bumpTravel: number; // compression before bump stop, m
  bumpRate: number; // N/m
  arbRate: number; // anti-roll bar, N/m of left-right compression difference
  tyre: TyreParams;
}

export interface AeroConfig {
  clA: number; // downforce coefficient x area, m^2
  cdA: number; // drag coefficient x area, m^2
  balance: number; // share of downforce on the front axle
}

// Floor downforce against ride height. Estimates: no 2026 floor data is public.
export interface GroundEffectParams {
  floorClA: number; // floor part of clA at refHeight, m^2 (same in both wing modes)
  staticHeight: number; // floor height above ground at rest, m
  refHeight: number; // floor height where the AeroConfig clA values apply, m
  gain: number; // floor downforce gain per m closer to the ground, fraction of floorClA
  peakHeight: number; // below this the floor starts to stall, m
  stallHeight: number; // fully stalled at and below this, m
  stallFraction: number; // floor downforce left when fully stalled, fraction of floorClA
}

export interface AeroParams {
  rho: number; // air density, kg/m^3
  corner: AeroConfig; // high-downforce mode
  straight: AeroConfig; // low-drag mode
  groundEffect: GroundEffectParams;
  switchTime: number; // s to move between modes
  autoMinKmh: number; // auto mode only opens the wings above this speed
}

export interface MgukParams {
  maxPower: number; // W
  maxCrankTorque: number; // N m
  efficiency: number; // battery to crank, each way
  overrideSpeedKmh: number; // boost keeps full power up to this speed
}

export interface PowertrainParams {
  icePowerCurve: [rpm: number, kW: number][];
  launchRpm: number; // clutch slips below this
  pedalExponent: number; // torque demand = pedal^n, progressive like a real pedal map
  revLimit: number;
  frictionBase: number; // engine braking N m
  frictionPerRpm: number; // N m per rpm
  overrunScale: number; // engine braking multiplier with the smooth engine braking assist
  engineBrakeFill: number; // s, time constant for engine braking to build up (torque fill after a downshift)
  overrunSlideMin: number; // engine braking fraction left once the rears pass peak slip angle, with coast stability
  engineInertia: number; // kg m^2 at the crank
  gearRatios: number[]; // overall ratio crank:wheel per gear
  reverseRatio: number; // overall ratio crank:wheel in reverse
  reverseThrottle: number; // pedal fraction available in reverse, for gentle low-speed control
  reverseMaxKmh: number; // reverse speed limiter
  reverseSelectTime: number; // s stopped with the brake held before reverse engages
  drivelineEff: number;
  autoUpRpm: number;
  autoDownRpm: number;
  mguk: MgukParams;
  esCapacity: number; // J usable state-of-charge window
  rechargePerLap: number; // J harvest limit per lap, measured at the DC bus
  rechargeResetDistance: number; // m; lap harvest counter resets after this if newLap() is never called
}

export interface BrakeParams {
  maxTorque: number; // total N m at full pedal
  frontBias: number;
}

export interface DiffParams {
  preload: number; // N m
  lockGain: number; // N m per rad/s of wheel speed difference
  rampFactor: number; // extra locking per N m of drive torque
  coastPreload: number; // N m, on overrun with coast stability on
  coastLockGain: number; // N m per rad/s, on overrun with coast stability on
  coastRamp: number; // extra locking per N m of overrun torque, with coast stability on
}

export interface AssistParams {
  abs: boolean;
  tc: number; // traction control level: 0 off, 1 (least) to 5 (most)
  autoShift: boolean;
  absSlip: number;
  absRearMargin: number; // rear ABS target as a fraction of the front's, keeps rear side grip
  smoothEngineBrake: boolean; // milder overrun that builds up gradually after a downshift
  coastStability: boolean; // coast diff locking and less overrun when the rear slides
}

/**
 * Traction control levels, after the Bosch/Lamborghini F1 TC (Silicon Chip, April 1996: best slip
 * 12-15 % at low speed, under 2-6 % at high speed) and the rFactor 2 / ACC structure (slip target,
 * slip-angle limit and cut recovery move together). Values are estimates to tune.
 */
export interface TcLevel {
  slipLow: number; // slip ratio target at and below 80 km/h
  slipHigh: number; // slip ratio target at and above 250 km/h
  alphaMax: number; // rear slip angle at which the wheelspin allowance halves, rad (Infinity: none)
  combined: number; // combined slip (1 = tyre peak) above which drive is eased off gently
  recovery: number; // torque recovery rate, 1/s
}
export const TC_LEVELS: TcLevel[] = [
  { slipLow: 0.18, slipHigh: 0.08, alphaMax: Infinity, combined: 1.1, recovery: 6 },
  { slipLow: 0.15, slipHigh: 0.065, alphaMax: 0.157, combined: 1.0, recovery: 5 }, // 9 deg
  { slipLow: 0.12, slipHigh: 0.05, alphaMax: 0.14, combined: 0.9, recovery: 4 }, // 8 deg
  { slipLow: 0.1, slipHigh: 0.04, alphaMax: 0.122, combined: 0.85, recovery: 3 }, // 7 deg
  { slipLow: 0.08, slipHigh: 0.03, alphaMax: 0.105, combined: 0.8, recovery: 2 }, // 6 deg
];

/** Two-node tyre thermal model (tread surface and bulk), all estimates to calibrate. */
export interface TyreThermalParams {
  optimum: number; // C, bulk-weighted temperature of peak grip
  start: number; // C after the out-lap (blankets allow 70 C, 2026 FIA/Pirelli)
  ambient: number; // C air
  track: number; // C road surface
  surfaceCap: number; // J/K, tread skin
  bulkCap: number; // J/K, carcass and tread bulk
  surfaceToBulk: number; // W/K conduction
  airBase: number; // W/K surface convection at rest
  airPerMs: number; // W/K extra convection per m/s
  roadPerKn: number; // W/K to the road per kN of load
  slideShare: number; // share of sliding power that heats the tyre (rest goes into the road)
  rollingLoss: number; // bulk heating per N of load per m/s (hysteresis)
  surfaceMax: number; // C, tread surface ceiling: near it the rubber degrades and sheds heat instead (estimate)
  surfaceFade: number; // C below surfaceMax over which slide heating fades out (estimate)
}

/** Bulk-weighted tread temperature that sets grip. */
export function effectiveTyreTemp(w: { tempSurface: number; tempBulk: number }): number {
  return 0.7 * w.tempBulk + 0.3 * w.tempSurface;
}

/** Grip multiplier at an effective temperature: flat near the optimum, steeper just over it, worst stone cold. */
export function thermalGrip(t: number, p: TyreThermalParams): number {
  const d = t - p.optimum;
  if (Math.abs(d) <= 10) return 1 - 0.03 * (d / 10) ** 2;
  // Pirelli's working range is within ~3 % of peak; about 0.92 at 20 C cold, 0.80 at 40 C cold (estimate).
  if (d < 0) return Math.max(0.68, 0.97 - 0.0055 * (-d - 10));
  // Overheated: about 0.83 at 30 C over (estimate); a hot tyre slides more but stays drivable.
  return Math.max(0.7, 0.97 - 0.007 * (d - 10));
}

export interface CarParams {
  mass: number; // kg incl. driver and fuel
  cgHeight: number; // static CG height above ground, m
  inertia: { roll: number; yaw: number; pitch: number }; // kg m^2
  front: AxleParams;
  rear: AxleParams;
  aero: AeroParams;
  powertrain: PowertrainParams;
  brakes: BrakeParams;
  diff: DiffParams;
  assists: AssistParams;
  thermal: TyreThermalParams;
  slipVelocityFloor: number; // m/s, keeps slip maths stable near standstill
}

const G = 9.81;
const CG_HEIGHT = 0.27;

// Regulation references are to the FIA 2026 technical regulations (Section C, Issue 21,
// 2026-10-19) and sporting regulations (Section B, Issue 09). See docs/calibration.md.

/** Fuel energy flow limit, MJ/h (regulation C5.2.3 and C5.2.4). */
export function fuelFlowLimitMjH(rpm: number): number {
  return Math.min(3000, 0.27 * rpm + 165);
}

// Estimated brake thermal efficiency of the ICE against rpm (no MGU-H from 2026).
const ICE_EFFICIENCY: [rpm: number, eff: number][] = [
  [3000, 0.4], [5000, 0.44], [7000, 0.46], [9000, 0.475], [10500, 0.48],
  [11500, 0.48], [12500, 0.475], [13500, 0.46], [15000, 0.43],
];

// 2026-spec hybrid open-wheeler. Regulation figures say so; aero and tyre values are estimates
// fitted to the 2026 Monza qualifying data (docs/calibration.md).
export function car2026(): CarParams {
  // C4.1: 726 kg + nominal tyre mass in qualifying, driver included, no fuel. Nominal tyre mass
  // 46.4 kg is a secondary-source figure. Plus ~10 kg fuel for a qualifying lap (estimate).
  const mass = 726 + 46.4 + 10;
  const wheelbase = 3.4; // C2.3.3 maximum
  const frontShare = 0.455; // C4.2 needs 0.44 to 0.46 of minimum mass on the front axle
  const frontX = wheelbase * (1 - frontShare);
  const rearX = -(wheelbase * frontShare);

  // fz0 scales with tread width (2026: ~280 mm front, ~375 mm rear), so the wider rears keep
  // their grip under the heavier rear load instead of saturating first.
  const slick = (radius: number, inertia: number, fz0: number): TyreParams => ({
    radius,
    inertia,
    mu0: 2.007, // fitted to the 2026 Monza pole lap (docs/calibration.md)
    fz0,
    loadSens: 0.049, // fitted
    Bx: 14, Cx: 1.6, Ex: 0.1, // estimate, not identifiable from lap data
    By: 13, Cy: 1.45, Ey: 0.1, // estimate, not identifiable from lap data
    rollRes: 0.012, // estimate
  });

  const axle = (x: number, halfTrack: number, staticLoad: number, k: number, tyre: TyreParams): AxleParams => {
    const hardpointY = 0.2;
    // Rest length chosen so the static ride puts the CG at cgHeight.
    const staticComp = staticLoad / k;
    const restLength = CG_HEIGHT + hardpointY - tyre.radius + staticComp;
    const cornerMass = staticLoad / G;
    return {
      x,
      halfTrack,
      hardpointY,
      restLength,
      springRate: k,
      damping: 2 * 0.55 * Math.sqrt(k * cornerMass),
      bumpTravel: staticComp + 0.045,
      bumpRate: 1.2e6,
      arbRate: 60000,
      tyre,
    };
  };

  const frontLoad = (mass * G * frontShare) / 2;
  const rearLoad = (mass * G * (1 - frontShare)) / 2;

  return {
    mass,
    cgHeight: CG_HEIGHT,
    inertia: { roll: 260, yaw: 1100, pitch: 1150 },
    front: axle(frontX, 0.8, frontLoad, 170000, slick(0.3525, 1.1, 2600)),
    rear: axle(rearX, 0.775, rearLoad, 150000, slick(0.355, 1.4, 3480)),
    aero: {
      rho: 1.12, // 2026 Monza qualifying: 994.6 hPa, 34 C (FIA weather report)
      corner: { clA: 5.156, cdA: 1.076, balance: 0.456 }, // fitted
      straight: { clA: 1.757, cdA: 0.949, balance: 0.46 }, // clA, cdA fitted; balance estimate
      groundEffect: {
        floorClA: 1.4,
        staticHeight: 0.05,
        refHeight: 0.03, // roughly the height at 200 km/h
        gain: 15, // +1.5 % floor downforce per mm lower
        peakHeight: 0.015,
        stallHeight: 0.006,
        stallFraction: 0.6,
      },
      switchTime: 0.4,
      autoMinKmh: 160,
    },
    powertrain: {
      // Fuel energy flow limit x estimated efficiency: ~400 kW from 10,500 rpm.
      icePowerCurve: ICE_EFFICIENCY.map(([rpm, eff]) => [rpm, Math.round((fuelFlowLimitMjH(rpm) / 3.6) * eff)]),
      launchRpm: 9500,
      pedalExponent: 1.7, // estimate: progressive map for low-speed control
      revLimit: 15000, // estimate: no crank rpm cap in C5; C9.8.2 gear test uses 15,000 rpm
      frictionBase: 25,
      frictionPerRpm: 0.004,
      overrunScale: 1, // estimate; below 1 lets part-throttle kerb strikes spin with TC off
      engineBrakeFill: 0.1, // estimate: about 0.3 s to build up fully
      overrunSlideMin: 0.5, // estimate
      engineInertia: 0.03,
      // Measured from the 2026 Monza pole lap (OpenF1 car_data: rpm / wheel speed on power, 355 mm rear
      // radius): 8th gives ~11,700 rpm at 342 km/h. 1st-3rd from few samples, so less certain.
      gearRatios: [15.85, 12.1, 10.0, 7.91, 6.76, 5.98, 5.18, 4.61],
      reverseRatio: 18, // estimate: C9.8.3 requires a reverse gear; a little shorter than 1st
      reverseThrottle: 0.35, // estimate: game feel, enough to back out of a gravel trap
      reverseMaxKmh: 25, // estimate: game feel
      reverseSelectTime: 0.4, // game feel: a held brake at standstill selects reverse
      drivelineEff: 0.95,
      autoUpRpm: 12000, // pole lap upshifts at ~12,000 rpm in every gear (OpenF1)
      autoDownRpm: 9500,
      mguk: {
        maxPower: 350000, // C5.2.7
        maxCrankTorque: 500, // C5.2.11
        efficiency: 0.95, // estimate, each way
        overrideSpeedKmh: 337.5, // C5.2.8(ii): 7100 - 20v reaches 350 kW at 337.5 km/h
      },
      esCapacity: 4e6, // C5.2.9 state-of-charge window
      rechargePerLap: 5e6, // C5.2.10 allows 8.5 MJ; FIA set 5 MJ for 2026 Monza qualifying
      rechargeResetDistance: 5793, // Monza lap length
    },
    // Brembo 2026 Monza: 1,637 kW braking power at turn 1 and a 3.8 g peak. 3.8 g at 305 km/h less aero
    // drag leaves about 23.6 kN at the tyres, so about 8,400 N m in all (friction plus rear regen). Derived.
    brakes: { maxTorque: 8400, frontBias: 0.57 },
    // Coast values are estimates: more locking on overrun than on drive, as on a ramp diff.
    diff: { preload: 80, lockGain: 40, rampFactor: 0.25, coastPreload: 200, coastLockGain: 120, coastRamp: 0.5 },
    assists: { abs: true, tc: 3, autoShift: true, absSlip: 0.11, absRearMargin: 0.85, smoothEngineBrake: true, coastStability: true },
    // Estimates: tuned so push laps settle near the optimum (Pirelli 2019 windows: C4 90-120 C, C5 85-115 C);
    // 34 C air at 2026 Monza qualifying (FIA). Hot-lap mode: tyres start in the window.
    // Surface node ~1 mm of tread (1.15 kg/mm per tyre at cp ~1.3 kJ/kg K: 1.5 kJ/K); bulk and surface-to-bulk 130-210 W/K from
    // the F1 two-node fit (Tremlett & Limebeer 2016, via West 2020). Convection below the clean-air correlation
    // (~4.3 v^0.8 W/K, Farroni TRT) for wheel wake; rolling loss is a racing-slick Crr of ~0.011 (estimate).
    thermal: {
      optimum: 95, start: 95, ambient: 34, track: 45,
      surfaceCap: 1500, bulkCap: 17000, surfaceToBulk: 200,
      airBase: 10, airPerMs: 1.3, roadPerKn: 8, slideShare: 0.5, rollingLoss: 0.011,
      surfaceMax: 150, surfaceFade: 15,
    },
    slipVelocityFloor: 3,
  };
}

/**
 * MGU-K power limit (kW) against car speed, regulation C5.2.8:
 * full power to 290 km/h, then 1800 - 5v to 340 km/h, then 6900 - 20v to zero at 345 km/h.
 * Overtake keeps full power to overrideSpeedKmh, then drops 20 kW per km/h (7100 - 20v, zero at 355).
 */
export function mgukLimitKw(speedKmh: number, override: boolean, m: MgukParams): number {
  const full = m.maxPower / 1000;
  if (override) return Math.max(0, Math.min(full, full - 20 * (speedKmh - m.overrideSpeedKmh)));
  if (speedKmh < 290) return full;
  if (speedKmh < 340) return Math.min(full, 1800 - 5 * speedKmh);
  return Math.max(0, 6900 - 20 * speedKmh);
}

/** Floor downforce multiplier at floor height h (m): rises as the floor nears the ground, then stalls. */
export function floorFactor(h: number, g: GroundEffectParams): number {
  const atPeak = 1 + g.gain * (g.refHeight - g.peakHeight);
  if (h >= g.peakHeight) return Math.max(0.2, 1 + g.gain * (g.refHeight - h));
  if (h <= g.stallHeight) return g.stallFraction;
  const t = (h - g.stallHeight) / (g.peakHeight - g.stallHeight);
  return g.stallFraction + (atPeak - g.stallFraction) * t;
}
