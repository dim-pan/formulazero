// Quasi-steady-state lap-time estimate for calibration: a point mass on a racing line, with the
// car's own aero, tyre, power and energy limits. Not used at runtime.
import { mgukLimitKw, type AeroConfig, type CarParams } from '../params';
import { frictionCoeff } from '../tyre';

const G = 9.81;

export interface Path {
  ds: number; // m between points
  x: number[];
  y: number[];
  k: number[]; // signed curvature, 1/m
}

/** Path from a closed, roughly evenly spaced polyline. Curvature from circles through points +-stride apart. */
export function closedPath(pts: readonly [number, number][], stride = 3): Path {
  const n = pts.length;
  const x = pts.map((p) => p[0]), y = pts.map((p) => p[1]);
  let len = 0;
  for (let i = 0; i < n; i++) len += Math.hypot(x[(i + 1) % n] - x[i], y[(i + 1) % n] - y[i]);
  const k = x.map((_, i) => {
    const a = (i - stride + n) % n, c = (i + stride) % n;
    const ax = x[i] - x[a], ay = y[i] - y[a], bx = x[c] - x[i], by = y[c] - y[i];
    const cross = ax * by - ay * bx;
    return (2 * cross) / (Math.hypot(ax, ay) * Math.hypot(bx, by) * Math.hypot(x[c] - x[a], y[c] - y[a]));
  });
  return { ds: len / n, x, y, k };
}

export interface QssOptions {
  rechargePerLap: number; // J
  startSoc: number; // J
  overtake: boolean; // Overtake power curve available
  straightModeMaxLatG: number; // straight mode only below this lateral g (activation-zone proxy)
  tyreScale: number; // grip actually used vs the tyre model peak
  superclipKw: number; // max MGU-K harvest at full throttle ("superclip")
  clipKmh?: number; // superclip above this speed; optimised for lap time when omitted
  deployMask?: ArrayLike<number>; // per point: 1 where the MGU-K may deploy (default: everywhere)
  straightZones?: ArrayLike<number>; // per point: 1 inside straight-mode zones (default: lateral-g proxy)
}

export interface QssResult {
  time: number;
  v: number[]; // m/s per point
  t: number[]; // s at each point
  mode: ('corner' | 'straight' | 'brake')[];
  soc: number[];
  harvested: number;
  deployed: number;
  maxKmh: number;
  clipKmh: number;
}

interface Limits {
  m: number;
  frontStatic: number; // N
  rearStatic: number;
  a: number; // CG to front axle, m
  b: number; // CG to rear axle
  L: number;
}

function limits(p: CarParams): Limits {
  const L = p.front.x - p.rear.x;
  const W = p.mass * G;
  return { m: p.mass, frontStatic: (W * -p.rear.x) / L, rearStatic: (W * p.front.x) / L, a: p.front.x, b: -p.rear.x, L };
}

/** Axle grip (N), with lateral load transfer dFz moving load from the inside to the outside tyre. */
function axleGrip(p: CarParams, axle: 'front' | 'rear', load: number, scale: number, dFz = 0): number {
  const t = p[axle].tyre;
  const hi = load / 2 + dFz, lo = Math.max(0, load / 2 - dFz);
  return (frictionCoeff(t, hi) * hi + frictionCoeff(t, lo) * lo) * scale;
}

/** Lateral load transfer per axle at lateral acceleration ay, shared by static axle load. */
function transfer(p: CarParams, l: Limits, ay: number): { f: number; r: number } {
  const total = l.m * ay * p.cgHeight;
  return {
    f: (total * (l.frontStatic / (l.frontStatic + l.rearStatic))) / (2 * p.front.halfTrack),
    r: (total * (l.rearStatic / (l.frontStatic + l.rearStatic))) / (2 * p.rear.halfTrack),
  };
}

function axleLoads(p: CarParams, l: Limits, aero: AeroConfig, v: number): { front: number; rear: number; drag: number } {
  const q = 0.5 * p.aero.rho * v * v;
  const down = q * aero.clA;
  return { front: l.frontStatic + down * aero.balance, rear: l.rearStatic + down * (1 - aero.balance), drag: q * aero.cdA };
}

/** Max lateral acceleration at speed v, limited by whichever axle saturates first. */
export function maxLatAccel(p: CarParams, aero: AeroConfig, v: number, scale: number): number {
  const l = limits(p);
  const ld = axleLoads(p, l, aero, v);
  let ay = 30;
  for (let i = 0; i < 4; i++) {
    const d = transfer(p, l, ay);
    const fy = Math.min(axleGrip(p, 'front', ld.front, scale, d.f) * (l.L / l.b), axleGrip(p, 'rear', ld.rear, scale, d.r) * (l.L / l.a));
    ay = fy / l.m;
  }
  return ay;
}

function cornerSpeed(p: CarParams, aero: AeroConfig, k: number, scale: number): number {
  const ak = Math.abs(k);
  if (ak < 1e-5) return 400 / 3.6;
  let lo = 5, hi = 120;
  for (let i = 0; i < 50; i++) {
    const v = (lo + hi) / 2;
    if (v * v * ak <= maxLatAccel(p, aero, v, scale)) lo = v; else hi = v;
  }
  return lo;
}

/** Remaining longitudinal force after lateral use, friction ellipse with equal axes. */
const ellipse = (cap: number, used: number, need: number) => cap * Math.sqrt(Math.max(0, 1 - (need / Math.max(used, 1e-9)) ** 2));

function icePowerAt(p: CarParams, v: number): number {
  const pt = p.powertrain;
  const wheel = v / p.rear.tyre.radius;
  let best = 0;
  for (const r of pt.gearRatios) {
    const rpm = (wheel * r * 60) / (2 * Math.PI);
    if (rpm > pt.revLimit || rpm < pt.launchRpm * 0.5) continue;
    const c = pt.icePowerCurve;
    let kw = c[c.length - 1][1];
    for (let i = 1; i < c.length; i++) {
      if (rpm <= c[i][0]) { kw = c[i - 1][1] + ((c[i][1] - c[i - 1][1]) * (rpm - c[i - 1][0])) / (c[i][0] - c[i - 1][0]); break; }
    }
    if (rpm < c[0][0]) kw = c[0][1];
    best = Math.max(best, kw * 1000);
  }
  return best;
}

/** Lap time over a closed path, starting and ending at the same speed. */
export function qssLap(p: CarParams, path: Path, o: QssOptions): QssResult {
  const n = path.k.length;
  const ds = path.ds;
  const l = limits(p);
  const A = p.aero;
  const pt = p.powertrain;
  const mk = pt.mguk;
  const rr = p.front.tyre.rollRes;
  const vc = path.k.map((k) => cornerSpeed(p, A.corner, k, o.tyreScale));
  const vcStraight = path.k.map((k) => cornerSpeed(p, A.straight, k, o.tyreScale));

  // Braking limit, backward pass (corner mode, wings shut under braking), wrapped twice.
  const vb = vc.slice();
  // Brake system limit (friction plus rear regen), as in the car.
  const brakeCap = p.brakes.maxTorque / ((p.front.tyre.radius + p.rear.tyre.radius) / 2);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const v = vb[(i + 1) % n];
      const ld = axleLoads(p, l, A.corner, v);
      const ay = v * v * Math.abs(path.k[i]);
      const d = transfer(p, l, ay);
      const capF = axleGrip(p, 'front', ld.front, o.tyreScale, d.f), capR = axleGrip(p, 'rear', ld.rear, o.tyreScale, d.r);
      const latF = (l.m * ay * l.b) / l.L, latR = (l.m * ay * l.a) / l.L;
      const fx = Math.min(ellipse(capF, capF, latF) + ellipse(capR, capR, latR), brakeCap) + ld.drag + rr * (ld.front + ld.rear);
      vb[i] = Math.min(vc[i], Math.sqrt(v * v + (2 * fx * ds) / l.m));
    }
  }

  // Forward pass with the energy store: deploy whenever charged, harvest under braking, and
  // superclip (harvest at full throttle) above clipKmh while the lap budget lasts.
  const run = (v0: number, soc0: number, clipKmh: number) => {
    const v = new Array<number>(n);
    const t = new Array<number>(n);
    const soc = new Array<number>(n);
    const mode: QssResult['mode'] = new Array(n);
    let s = soc0, time = 0, harvested = 0, deployed = 0, vEnd = v0;
    v[0] = Math.min(v0, vb[0]);
    for (let i = 0; i < n; i++) {
      const nx = (i + 1) % n;
      const vi = v[i];
      const ay = vi * vi * Math.abs(path.k[i]);
      const inZone = o.straightZones ? o.straightZones[i] > 0 : ay < o.straightModeMaxLatG * G;
      const straightOk = inZone && vi <= vcStraight[i];
      const aero = straightOk ? A.straight : A.corner;
      const ld = axleLoads(p, l, aero, vi);
      const capR = axleGrip(p, 'rear', ld.rear, o.tyreScale, transfer(p, l, ay).r);
      const traction = ellipse(capR, capR, (l.m * ay * l.a) / l.L);
      const kmh = vi * 3.6;
      const room = Math.min(o.rechargePerLap - harvested, pt.esCapacity - s);
      const clip = kmh > clipKmh && room > 0 ? o.superclipKw * 1000 : 0;
      const deployOk = !o.deployMask || o.deployMask[i] > 0;
      const pk = clip > 0 ? -clip : s > 0 && deployOk ? mgukLimitKw(kmh, o.overtake, mk) * 1000 : 0;
      const drive = Math.min(((icePowerAt(p, vi) + pk) * pt.drivelineEff) / Math.max(vi, 5), traction);
      const fx = drive - ld.drag - rr * (ld.front + ld.rear);
      const vAcc = Math.sqrt(Math.max(1, vi * vi + (2 * fx * ds) / l.m));
      const vn = Math.min(vAcc, vb[nx]);
      const dt = (2 * ds) / (vi + vn);
      if (vn < vi - 1e-6 && vn < vAcc) {
        // Braking: harvest from the rear share, capped by power, lap budget and store.
        const fBrake = (l.m * (vi * vi - vn * vn)) / (2 * ds) - ld.drag;
        const e = Math.max(0, Math.min(Math.min(mk.maxPower, fBrake * (1 - p.brakes.frontBias) * vi) * mk.efficiency * dt, room));
        s += e;
        harvested += e;
        mode[i] = 'brake';
      } else if (clip > 0) {
        const e = Math.min(clip * mk.efficiency * dt, room);
        s += e;
        harvested += e;
        mode[i] = straightOk ? 'straight' : 'corner';
      } else {
        const frac = vAcc > vi ? Math.max(0, Math.min(1, (vn * vn - vi * vi) / (vAcc * vAcc - vi * vi))) : 0;
        const e = Math.min((pk * frac * dt) / mk.efficiency, s);
        s -= e;
        deployed += e;
        mode[i] = straightOk ? 'straight' : 'corner';
      }
      soc[i] = s;
      t[i] = time;
      time += dt;
      if (nx !== 0) v[nx] = vn;
      else vEnd = vn;
    }
    return { v, t, soc, mode, time, harvested, deployed, vEnd };
  };

  // The warm-up lap sets the flying-lap entry speed; the timed lap starts with startSoc.
  const lapAt = (clipKmh: number) => run(run(vb[0], o.startSoc, clipKmh).vEnd, o.startSoc, clipKmh);
  let clipKmh = o.clipKmh ?? 0;
  if (o.clipKmh === undefined) {
    // Grid scan, then golden-section refinement around the best clip speed (lap time is not unimodal).
    let best = 360, bestT = Infinity;
    for (let c = 240; c <= 360; c += 4) { const t = lapAt(c).time; if (t < bestT) { bestT = t; best = c; } }
    let lo = best - 4, hi = best + 4;
    const g = (Math.sqrt(5) - 1) / 2;
    let c = hi - g * (hi - lo), d = lo + g * (hi - lo);
    let fc = lapAt(c).time, fd = lapAt(d).time;
    for (let it = 0; it < 10; it++) {
      if (fc < fd) { hi = d; d = c; fd = fc; c = hi - g * (hi - lo); fc = lapAt(c).time; }
      else { lo = c; c = d; fc = fd; d = lo + g * (hi - lo); fd = lapAt(d).time; }
    }
    clipKmh = (lo + hi) / 2;
  }
  const lap = lapAt(clipKmh);
  return {
    time: lap.time, v: lap.v, t: lap.t, mode: lap.mode, soc: lap.soc,
    harvested: lap.harvested, deployed: lap.deployed, maxKmh: Math.max(...lap.v) * 3.6, clipKmh,
  };
}
