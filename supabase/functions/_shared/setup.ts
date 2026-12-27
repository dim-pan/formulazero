// Accepted car setups for time-trial laps, per sim version: submit-lap refuses a lap whose replay was driven on
// anything else. Plain TS, no imports. Assists and steering feel are free.

type Setup = Record<string, unknown>;

// car2026() without assists as of sim version 2.
const V2: Setup = {
  "mass": 782.4,
  "cgHeight": 0.27,
  "inertia": {
    "roll": 260,
    "yaw": 1100,
    "pitch": 1150
  },
  "front": {
    "x": 1.8529999999999998,
    "halfTrack": 0.8,
    "hardpointY": 0.2,
    "restLength": 0.12777141623529417,
    "springRate": 170000,
    "damping": 6050.9319282239485,
    "bumpTravel": 0.055271416235294114,
    "bumpRate": 1200000,
    "arbRate": 60000,
    "tyre": {
      "radius": 0.3525,
      "inertia": 1.1,
      "mu0": 2.007,
      "fz0": 2600,
      "loadSens": 0.049,
      "Bx": 14,
      "Cx": 1.6,
      "Ex": 0.1,
      "By": 13,
      "Cy": 1.45,
      "Ey": 0.1,
      "rollRes": 0.012
    }
  },
  "rear": {
    "x": -1.547,
    "halfTrack": 0.775,
    "hardpointY": 0.2,
    "restLength": 0.12894354160000004,
    "springRate": 150000,
    "damping": 6220.653181137814,
    "bumpTravel": 0.058943541599999996,
    "bumpRate": 1200000,
    "arbRate": 60000,
    "tyre": {
      "radius": 0.355,
      "inertia": 1.4,
      "mu0": 2.007,
      "fz0": 3480,
      "loadSens": 0.049,
      "Bx": 14,
      "Cx": 1.6,
      "Ex": 0.1,
      "By": 13,
      "Cy": 1.45,
      "Ey": 0.1,
      "rollRes": 0.012
    }
  },
  "aero": {
    "rho": 1.12,
    "corner": {
      "clA": 5.156,
      "cdA": 1.076,
      "balance": 0.456
    },
    "straight": {
      "clA": 1.757,
      "cdA": 0.949,
      "balance": 0.46
    },
    "groundEffect": {
      "floorClA": 1.4,
      "staticHeight": 0.05,
      "refHeight": 0.03,
      "gain": 15,
      "peakHeight": 0.015,
      "stallHeight": 0.006,
      "stallFraction": 0.6
    },
    "switchTime": 0.4,
    "autoMinKmh": 160
  },
  "powertrain": {
    "icePowerCurve": [
      [
        3000,
        108
      ],
      [
        5000,
        185
      ],
      [
        7000,
        263
      ],
      [
        9000,
        342
      ],
      [
        10500,
        400
      ],
      [
        11500,
        400
      ],
      [
        12500,
        396
      ],
      [
        13500,
        383
      ],
      [
        15000,
        358
      ]
    ],
    "launchRpm": 9500,
    "pedalExponent": 1.7,
    "revLimit": 15000,
    "frictionBase": 25,
    "frictionPerRpm": 0.004,
    "overrunScale": 1,
    "engineBrakeFill": 0.1,
    "overrunSlideMin": 0.5,
    "engineInertia": 0.03,
    "gearRatios": [
      15.85,
      12.1,
      10,
      7.91,
      6.76,
      5.98,
      5.18,
      4.61
    ],
    "reverseRatio": 18,
    "reverseThrottle": 0.35,
    "reverseMaxKmh": 25,
    "reverseSelectTime": 0.4,
    "drivelineEff": 0.95,
    "autoUpRpm": 12000,
    "autoDownRpm": 9500,
    "mguk": {
      "maxPower": 350000,
      "maxCrankTorque": 500,
      "efficiency": 0.95,
      "overrideSpeedKmh": 337.5
    },
    "esCapacity": 4000000,
    "rechargePerLap": 5000000,
    "rechargeResetDistance": 5793
  },
  "brakes": {
    "maxTorque": 8400,
    "frontBias": 0.57
  },
  "diff": {
    "preload": 80,
    "lockGain": 40,
    "rampFactor": 0.25,
    "coastPreload": 200,
    "coastLockGain": 120,
    "coastRamp": 0.5
  },
  "thermal": {
    "optimum": 95,
    "start": 95,
    "ambient": 34,
    "track": 45,
    "surfaceCap": 1500,
    "bulkCap": 17000,
    "surfaceToBulk": 200,
    "airBase": 10,
    "airPerMs": 1.3,
    "roadPerKn": 8,
    "slideShare": 0.5,
    "rollingLoss": 0.011,
    "surfaceMax": 150,
    "surfaceFade": 15
  },
  "slipVelocityFloor": 3
};

/**
 * Accepted setups by sim version. The game's car2026() must be in its version's list (setup.test.ts checks it).
 * To change a version's stock car, append the new setup: laps on the earlier one keep counting.
 */
export const STOCK_SETUPS: Record<number, Setup[]> = { 2: [V2] };

const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
};

/** True when car parameters (as driven) match none of the version's accepted setups, assists aside. */
export function setupChanged(params: unknown, simVersion: number): boolean {
  if (typeof params !== 'object' || params === null) return true;
  const { assists: _assists, ...setup } = params as Setup;
  return !(STOCK_SETUPS[simVersion] ?? []).some((s) => same(setup, s));
}

/** The replay's JSON header line (track, version, car parameters as driven), or null when it can't be read. */
export async function replayHeader(gz: Uint8Array<ArrayBuffer>): Promise<Record<string, unknown> | null> {
  try {
    const reader = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (size < 65_536) {
        const { value, done } = await reader.read();
        if (done) return null;
        const nl = value.indexOf(10);
        chunks.push(nl >= 0 ? value.subarray(0, nl) : value);
        size += value.length;
        if (nl >= 0) {
          const line = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
          chunks.reduce((at, c) => (line.set(c, at), at + c.length), 0);
          const head = JSON.parse(new TextDecoder().decode(line));
          return typeof head === 'object' && head !== null && !Array.isArray(head) ? head : null;
        }
      }
    } finally { reader.cancel().catch(() => {}); }
  } catch { /* not gzip or not JSON */ }
  return null;
}
