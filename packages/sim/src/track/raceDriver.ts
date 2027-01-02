// Racing driver for trailer footage: drives the measured racing line at the car's own grip limit.
// Technique, as top drivers do it:
// - minimum-curvature line from the measured one, kerb to kerb, so apexes come late and exits open up;
// - brake late at the limit (torque-capped brakes plus MGU-K regen), then trail off into the apex;
// - steer to the front tyres' peak slip, never past it, and catch the rear with a little counter-steer;
// - hold a balancing throttle mid-corner instead of lifting, squeeze to full as the steering unwinds;
// - fast sequential downshifts on the brakes, upshifts at the pole-lap shift point.
// Computer-driven rivals (race/) are copies of one driver, each with its own pace and its own shift off the line.
import type { Car, Controls } from '../car';
import { qConj, qRotate, v3 } from '../math';
import type { CarParams } from '../params';
import { peakSlip } from '../tyre';
import type { TrackGround } from './ground';
import type { RacingLine } from './racingLine';

// Driver tuning: estimates, tuned on the lap test (raceDriver.test.ts).
interface Style {
  look: readonly [number, number]; // pure-pursuit look-ahead, m + s * speed
  rearEase: number; // rear slip, fraction of peak, where the driver starts to ease the pedals
  trailEase: number; // same, for releasing the brake
  counter: number; // extra steer per rad of rear-over-front slip
  brakeGrip: number; // fraction of tyre peak (and brake torque) used under braking
  clA: number; // m^2, corner-mode wing + floor downforce it counts on
  kerb: number; // car centre past the white line, fraction of the kerb width (outside wheels on it)
  inside: number; // m the car's centre stays inside the white line without a kerb
}
/** One that has never seen the track, and one that has practised there: tuned by a search over the built-in circuits, on the line of cleanLine. */
const STRANGER: Style = { look: [3, 0.25], rearEase: 0.9, trailEase: 0.6, counter: 0.5, brakeGrip: 0.85, clA: 6.5, kerb: 0.45, inside: 0.8 };
const LOCAL: Style = { look: [3.2, 0.15], rearEase: 0.95, trailEase: 0.5, counter: 0.4, brakeGrip: 0.835, clA: 5, kerb: 0.25, inside: 0.87 };
const STEER_RATE = 2.5; // road-wheel rad/s
const BALANCE_THROTTLE = 0.4; // throttle held while the rear is sliding
const KERB_TAPER = 20; // m over which the line comes off the end of a kerb
const kerbUse = (kerb: number, { kerb: use, inside }: Style) => (kerb > 0.3 ? use * Math.min(kerb, 2) : -inside);
const RELAX_SPAN = 10, RELAX_ITERS = 1500, RELAX_STEP = 0.05; // line smoothing: m, iterations, gain
const CLEAN_SPAN = 9.5, CLEAN_MOST = 4, CLEAN_STEP = 0.1 / CLEAN_MOST, WALL_ROOM = 1.6; // the same for a driver who has practised: m, most weight of a bunched-up sample, gain, and m from the car's centre to a barrier
const HAIRPIN_R = 10, HAIRPIN_SPAN = 16; // m, a bend this tight over this far either side is a hairpin
const HAIRPIN_HOLD = 40; // m either side of one where the given line is kept
const LAT_GRIP = 0.95; // fraction of tyre peak used in corners
const CURV_SPAN = 10; // m either side for the curvature circle
const VERT_SPAN = 8; // m either side for the road's vertical curvature
const REGEN_W = 350e3; // W, MGU-K power limit (FIA 2026 regulations)
const PACES = Array.from({ length: 13 }, (_, i) => 0.5 + i * 0.05); // plans kept ready for riders of different speeds

/** m between the values of RaceDriverOptions.practice. */
export const PRACTICE_STEP = 20;

export interface RaceDriverOptions {
  /** Fraction of the planned corner speed the driver commits to (1 = the QSS limit). */
  readonly pace: number;
  /** What practice has taught it here: share of the planned corner speed to carry, each PRACTICE_STEP m round the lap (scripts/track/practice.ts).
   *  Without it the driver plays safe. */
  readonly practice?: readonly number[];
}

export class RaceDriver {
  private speed: Float64Array;
  /** Driven line, world x and z per centreline sample. */
  readonly lx: Float64Array;
  readonly lz: Float64Array;
  /** Driven line, m from the centreline (+ right). */
  readonly offset: Float64Array;
  /** Curvature of the driven line, 1/m, + turning left. */
  readonly bend: Float64Array;
  private throttle = 0;
  private brake = 0;
  private lastT = -1;
  readonly pace: number;
  private peakSlip: number;
  private rearPeak: number;
  /** The most the tyres hold round a bend this tight (1/m), on the level, m/s. */
  readonly holds: (tight: number) => number;
  /** The most the tyres give sideways at speed v, m/s^2. */
  readonly grips: (v: number) => number;
  /** It has practised on this track. */
  readonly practised: boolean;
  private style: Style;
  /** Speed plans by pace (PACES), shared by every copy of this driver. */
  private plans: Float64Array[] = [];
  private planFor: (pace: number) => Float64Array;
  /** Metres to the right of the line to drive at lap distance s: a racer going round someone (race/rider.ts). */
  shift: (s: number) => number = () => 0;
  /** Speed to aim for at lap distance s, given the planned one. */
  pacing: (s: number, planned: number) => number = (_s, planned) => planned;

  constructor(private ground: TrackGround, line: RacingLine, params: CarParams, opts: Partial<RaceDriverOptions> = {}) {
    const D = ground.data, n = ground.n;
    this.pace = opts.pace ?? 0.97;
    const learnt = opts.practice?.length ? opts.practice : null, style = this.style = learnt ? LOCAL : STRANGER;
    this.practised = !!learnt;
    // The fitted line has metre-scale kinks a real car cannot follow: relax it into a minimum-curvature
    // line that stays inside the white lines (outside wheels on the kerbs).
    const off = (learnt ? cleanLine : relaxLine)(D, Float64Array.from(line.offset), style);
    this.offset = off;
    this.lx = new Float64Array(n);
    this.lz = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n, b = (i + 1) % n;
      const tx = D.x[b] - D.x[a], tz = D.z[b] - D.z[a], l = Math.hypot(tx, tz);
      this.lx[i] = D.x[i] - (tz / l) * off[i];
      this.lz[i] = D.z[i] + (tx / l) * off[i];
    }
    // Speed: the QSS plan, capped where the smoothed line is tighter than the plan assumed, with braking
    // back from each cap at the grip the downforce gives at that speed.
    const A = params.aero, mu = params.front.tyre.mu0, m = params.mass, g = 9.81;
    const q = (0.5 * A.rho * style.clA) / m, drag = (0.5 * A.rho * A.corner.cdA) / m;
    const brakeCap = (style.brakeGrip * params.brakes.maxTorque) / params.rear.tyre.radius / m;
    const k = Math.max(1, Math.round(CURV_SPAN / D.step));
    let kap = new Float64Array(n), bend = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = (i - k + n) % n, c = (i + k) % n;
      const ax = this.lx[i] - this.lx[a], az = this.lz[i] - this.lz[a], bx = this.lx[c] - this.lx[i], bz = this.lz[c] - this.lz[i];
      const den = Math.hypot(ax, az) * Math.hypot(bx, bz) * Math.hypot(this.lx[c] - this.lx[a], this.lz[c] - this.lz[a]);
      bend[i] = (-2 * (ax * bz - az * bx)) / Math.max(den, 1e-9); // z is to the right of x: a left turn is negative there
      kap[i] = Math.abs(bend[i]);
    }
    kap = boxFilter(kap, Math.max(1, Math.round(4 / D.step)));
    this.bend = bend = boxFilter(bend, Math.max(1, Math.round(4 / D.step)));
    const ml = LAT_GRIP * mu, mb = style.brakeGrip * mu;
    // Vertical curvature (+ in a dip): a crest takes load off the tyres, v^2 * kv of it.
    const kv = Math.max(1, Math.round(VERT_SPAN / D.step));
    const hs = boxFilter(Float64Array.from(D.h), kv);
    const vert = Float64Array.from(hs, (_, i) => (hs[(i + kv) % n] - 2 * hs[i] + hs[(i - kv + n) % n]) / (kv * D.step) ** 2);
    const knows = Float64Array.from(kap, (_, i) => {
      if (!learnt) return 1;
      const f = (i * D.step) / PRACTICE_STEP, j = Math.floor(f), m = learnt.length;
      return learnt[j % m] * (1 - f + j) + learnt[(j + 1) % m] * (f - j);
    });
    const near = Math.round(60 / D.step), top = Float64Array.from(kap, (_, i) => { let m = 0; for (let j = -near; j <= near; j++) m = Math.max(m, line.speed[(i + j + n) % n]); return m; }); // the line it was planned on is not quite this one
    this.planFor = (pace) => {
      const speed = Float64Array.from(line.speed, (vp, i) => {
        const qv = q + vert[i]; // v^2 k = mu (g + (q + kv) v^2)
        const cap = kap[i] > ml * qv ? Math.sqrt((ml * g) / (kap[i] - ml * qv)) : Infinity;
        if (learnt && kap[i] > 1 / 800) return Math.min(cap * pace * knows[i], top[i]);
        return Math.min(kap[i] > 1 / 800 ? vp * pace : vp, cap); // pace is the margin kept in corners only
      });
      for (let pass = 0; pass < 2; pass++) {
        for (let i = n - 1; i >= 0; i--) {
          const j = (i + 1) % n, vn = speed[j];
          // Tyre-limited at low speed (only the grip the corner leaves: friction circle), torque-capped brakes
          // plus MGU-K regen at high speed; a downhill grade takes some of it away.
          const grip = mb * Math.max(g + (q + vert[i]) * vn * vn, 0.3 * g), lat = vn * vn * kap[i];
          const tyre = Math.sqrt(Math.max(grip * grip - lat * lat, 0.09 * grip * grip));
          const grade = (D.h[j] - D.h[i]) / D.step;
          const dec = Math.min(tyre, brakeCap + REGEN_W / (m * Math.max(vn, 10))) + drag * vn * vn + g * grade;
          speed[i] = Math.min(speed[i], Math.sqrt(vn * vn + 2 * Math.max(dec, 1) * D.step));
        }
      }
      return speed;
    };
    this.grips = (v) => ml * (g + q * v * v);
    this.holds = (k) => (k > ml * q ? Math.sqrt((ml * g) / (k - ml * q)) : Infinity);
    this.speed = this.planFor(this.pace);
    const t = params.front.tyre;
    this.peakSlip = peakSlip(t.By, t.Cy, t.Ey) * 0.9;
    const tr = params.rear.tyre;
    this.rearPeak = peakSlip(tr.By, tr.Cy, tr.Ey);
  }

  private at(a: Float64Array, s: number): number {
    const n = this.ground.n, f = s / this.ground.data.step;
    const i = Math.floor(f), t = f - i;
    return a[((i % n) + n) % n] * (1 - t) + a[(((i + 1) % n) + n) % n] * t;
  }

  /** Planned speed at lap distance s. */
  target(s: number): number { return this.at(this.speed, s); }

  /** Planned speed at lap distance s for a driver at `pace` (1: as fast as the plan dares), from 0.5 to 1.1. */
  targetAt(s: number, pace: number): number {
    if (!this.plans.length) this.plans.push(...PACES.map((p) => this.planFor(p))); // shared with every copy
    const f = Math.max(0, Math.min(PACES.length - 1.001, (pace - PACES[0]) / (PACES[1] - PACES[0]))), k = Math.floor(f);
    return this.at(this.plans[k], s) * (1 - (f - k)) + this.at(this.plans[k + 1], s) * (f - k);
  }

  /** Curvature of the line at lap distance s, 1/m, + turning left. */
  bendAt(s: number): number { return this.at(this.bend, s); }

  /** How tight the way it means to drive (its shift off the line included) is at lap distance s, 1/m, judged from `span` m either side. */
  tightAt(s: number, span: number): number {
    const a = this.aim(s - span), b = this.aim(s), c = this.aim(s + span), ux = b.x - a.x, uz = b.z - a.z, vx = c.x - b.x, vz = c.z - b.z;
    return (2 * Math.abs(ux * vz - uz * vx)) / Math.max(1e-9, Math.hypot(ux, uz) * Math.hypot(vx, vz) * Math.hypot(c.x - a.x, c.z - a.z));
  }

  /** Another driver on the same line and plans, with hands and feet of its own. */
  copy(): RaceDriver {
    return Object.assign(Object.create(RaceDriver.prototype) as RaceDriver, this, { throttle: 0, brake: 0, lastT: -1 });
  }

  /** The point to drive over at lap distance s, with the line's direction there (unit, world x and z). */
  private aim(s: number): { x: number; z: number; tx: number; tz: number } {
    const x = this.at(this.lx, s), z = this.at(this.lz, s), e = this.ground.data.step;
    const dx = this.at(this.lx, s + e) - this.at(this.lx, s - e), dz = this.at(this.lz, s + e) - this.at(this.lz, s - e), l = Math.hypot(dx, dz) || 1;
    const m = this.shift(s), tx = dx / l, tz = dz / l;
    return { x: x - tz * m, z: z + tx * m, tx, tz };
  }

  /** Commands for the car now: steer is the road-wheel angle (rad, + left). */
  drive(car: Car): Pick<Controls, 'steer' | 'throttle' | 'brake' | 'shiftUp' | 'shiftDown'> {
    const S = car.state;
    const dt = this.lastT < 0 ? 0 : Math.max(0, S.time - this.lastT);
    this.lastT = S.time;
    const tp = this.ground.locate(S.pos.x, S.pos.z);
    if (!tp) return { steer: 0, throttle: 0, brake: 1, shiftUp: false, shiftDown: false };
    const v = Math.max(car.forwardSpeed, 0);

    // Pure pursuit on the racing line; a longer look at speed keeps the car calm on the straights.
    const { style } = this, look = style.look[0] + style.look[1] * v;
    const to = this.aim(tp.s + look);
    const rel = qRotate(qConj(S.rot), v3(to.x - S.pos.x, 0, to.z - S.pos.z));
    const alpha = Math.atan2(-rel.z, rel.x);
    const wheelbase = car.params.front.x - car.params.rear.x;
    let steer = Math.atan((2 * wheelbase * Math.sin(alpha)) / Math.hypot(rel.x, rel.z));
    const aF = (S.wheels[0].alpha + S.wheels[1].alpha) / 2;
    const aR = (S.wheels[2].alpha + S.wheels[3].alpha) / 2;
    if (v > 8) {
      // Like a driver feeling the front: never wind on lock past the tyres' peak slip angle (no understeer scrub).
      const zeroSlip = S.steer - aF; // wheel angle that would point the fronts along their path
      steer = Math.max(zeroSlip - this.peakSlip, Math.min(zeroSlip + this.peakSlip, steer));
      // Catch the rear: when it slips more than the front, steer into the slide.
      const over = Math.abs(aR) - Math.abs(aF);
      if (over > 0) steer -= Math.sign(aR) * style.counter * over;
    }
    steer = Math.max(-0.3, Math.min(0.3, steer));
    // Hands have a finite speed: a smooth input keeps the rear settled through direction changes.
    if (dt) steer = S.steer + Math.max(-STEER_RATE * dt, Math.min(STEER_RATE * dt, steer - S.steer));

    // Speed: the plan a few tenths ahead, to cover brake build-up and pedal travel.
    const at = tp.s + v * 0.1, want = this.pacing(at, this.target(at));
    const err = v - want;
    let brake = 0, throttle = 0;
    if (err > 0.3) brake = Math.min(1, (err - 0.3) / 2.5); // threshold braking; ABS holds the limit
    else throttle = Math.min(1, (want - v + 0.5) / 1.5);
    // Feel the rear: as its slip nears the peak, bleed off the brake (trail-brake oversteer) and hold a
    // balancing throttle rather than lifting (lift-off oversteer), easing the throttle if it is the cause.
    const rearUse = Math.abs(aR) / this.rearPeak;
    const easeOf = (from: number) => Math.max(0, Math.min(1, (rearUse - from) / (1 - from)));
    brake *= 1 - easeOf(style.trailEase);
    const ease = easeOf(style.rearEase);
    if (ease > 0) throttle = brake > 0 ? 0 : Math.max(BALANCE_THROTTLE * ease, Math.min(throttle, 1 - ease));
    // Pedal rates: hit the brake hard, release it progressively (trail), squeeze the throttle on.
    const r = (cur: number, to: number, up: number, down: number) =>
      cur + Math.max(-down * dt, Math.min(up * dt, to - cur));
    this.brake = dt ? r(this.brake, brake, 20, 6) : brake;
    this.throttle = dt ? r(this.throttle, throttle, 3, 20) : throttle;
    if (this.brake > 0.02) this.throttle = 0;

    // Downshift as soon as the lower gear is under the shift point, as drivers do on the brakes.
    const ratios = car.params.powertrain.gearRatios;
    const g = S.gear;
    const lowerRpm = g > 1 ? (S.rpm * ratios[g - 2]) / ratios[g - 1] : Infinity;
    const pt = car.params.powertrain;
    const shiftDown = this.brake > 0.2 && rearUse < style.rearEase && lowerRpm < pt.autoUpRpm;
    const shiftUp = this.brake === 0 && S.rpm > pt.autoUpRpm && g < ratios.length;
    return { steer, throttle: this.throttle, brake: this.brake, shiftUp, shiftDown };
  }
}

function boxFilter(a: Float64Array, r: number): Float64Array<ArrayBuffer> {
  const n = a.length;
  return Float64Array.from(a, (_, i) => {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += a[(i + k + n) % n];
    return sum / (2 * r + 1);
  });
}

/** How far past the white line the car's centre may go, m, left and right. */
function roadEdges(D: TrackGround['data'], style: Style): [Float64Array, Float64Array] {
  const n = D.x.length;
  // Road edges for the line: the kerb's extra width ends gradually, not in one sample, so the car is
  // already coming off it where it stops.
  const taper = Math.max(1, Math.round(KERB_TAPER / D.step));
  const edge = (kerb: number[]) => {
    const raw = Float64Array.from(kerb, (k) => kerbUse(k, style));
    return Float64Array.from(raw, (_, i) => {
      let m = raw[i];
      for (let k = 1; k <= taper; k++) m = Math.min(m, raw[(i + k) % n] + (raw[i] - raw[(i + k) % n]) * (k / taper), raw[(i - k + n) % n] + (raw[i] - raw[(i - k + n) % n]) * (k / taper));
      return m;
    });
  };
  return [edge(D.kerbL), edge(D.kerbR)];
}

/** Gain of the descent at each sample. Round a hairpin tighter than the smoothing span it gets stuck on the inside: keep the given line there. */
function hairpinHolds(D: TrackGround['data'], step: number): Float64Array {
  const n = D.x.length;
  const gain = new Float64Array(n).fill(step), c = Math.round(HAIRPIN_SPAN / D.step), hold = Math.round(HAIRPIN_HOLD / D.step);
  for (let i = 0; i < n; i++) {
    const a = (i - c + n) % n, b = (i + c) % n;
    const ux = D.x[i] - D.x[a], uz = D.z[i] - D.z[a], vx = D.x[b] - D.x[i], vz = D.z[b] - D.z[i];
    if ((Math.hypot(ux, uz) + Math.hypot(vx, vz)) / 2 > HAIRPIN_R * Math.abs(Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz))) continue;
    for (let j = -hold; j <= hold; j++) gain[(i + j + n) % n] = 0;
  }
  return gain;
}

/** Minimum-curvature relaxation: gradient descent on the summed squared second difference, clamped to the road. */
function relaxLine(D: TrackGround['data'], off: Float64Array, style: Style): Float64Array<ArrayBuffer> {
  const n = off.length, k = Math.max(1, Math.round(RELAX_SPAN / D.step));
  const nx = new Float64Array(n), nz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n;
    const tx = D.x[b] - D.x[a], tz = D.z[b] - D.z[a], l = Math.hypot(tx, tz);
    nx[i] = -tz / l; nz[i] = tx / l;
  }
  const [eL, eR] = roadEdges(D, style);
  const limL = Float64Array.from(eL, (e, i) => D.halfWidth[i] + e), limR = Float64Array.from(eR, (e, i) => D.halfWidth[i] + e);
  const gain = hairpinHolds(D, RELAX_STEP);
  const o = Float64Array.from(off);
  const px = new Float64Array(n), pz = new Float64Array(n), lx = new Float64Array(n), lz = new Float64Array(n);
  for (let it = 0; it < RELAX_ITERS; it++) {
    for (let i = 0; i < n; i++) { px[i] = D.x[i] + nx[i] * o[i]; pz[i] = D.z[i] + nz[i] * o[i]; }
    for (let i = 0; i < n; i++) {
      const a = (i - k + n) % n, b = (i + k) % n;
      lx[i] = px[a] + px[b] - 2 * px[i]; lz[i] = pz[a] + pz[b] - 2 * pz[i];
    }
    for (let i = 0; i < n; i++) {
      const a = (i - k + n) % n, b = (i + k) % n;
      const gx = lx[a] + lx[b] - 2 * lx[i], gz = lz[a] + lz[b] - 2 * lz[i];
      o[i] = Math.max(-limL[i], Math.min(limR[i], o[i] - gain[i] * (gx * nx[i] + gz * nz[i])));
    }
  }
  return o;
}

/** The same for a driver who has practised, by the bend alone: the second difference across the path, per metre driven. Along the path the samples bunch up
 *  on the inside of a turn, and minding that, as relaxLine does, keeps the line off the apex. Stays clear of the barriers too. */
function cleanLine(D: TrackGround['data'], off: Float64Array, style: Style): Float64Array<ArrayBuffer> {
  const n = off.length, k = Math.max(1, Math.round(CLEAN_SPAN / D.step)), nx = new Float64Array(n), nz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n, tx = D.x[b] - D.x[a], tz = D.z[b] - D.z[a], l = Math.hypot(tx, tz);
    nx[i] = -tz / l; nz[i] = tx / l;
  }
  const [eL, eR] = roadEdges(D, style), gain = hairpinHolds(D, CLEAN_STEP);
  const limL = Float64Array.from(eL, (e, i) => Math.min(D.halfWidth[i] + e, D.wallL[i] - WALL_ROOM)), limR = Float64Array.from(eR, (e, i) => Math.min(D.halfWidth[i] + e, D.wallR[i] - WALL_ROOM));
  const o = Float64Array.from(off), y = Float64Array.from(off), moved = new Float64Array(n);
  const px = new Float64Array(n), pz = new Float64Array(n), lx = new Float64Array(n), lz = new Float64Array(n);
  let pull = 1;
  for (let it = 0; it < RELAX_ITERS; it++) {
    for (let i = 0; i < n; i++) { px[i] = D.x[i] + nx[i] * y[i]; pz[i] = D.z[i] + nz[i] * y[i]; }
    for (let i = 0; i < n; i++) {
      const a = (i - k + n) % n, b = (i + k) % n, tx = px[b] - px[a], tz = pz[b] - pz[a], l = Math.hypot(tx, tz) || 1;
      const across = ((px[a] + px[b] - 2 * px[i]) * -tz + (pz[a] + pz[b] - 2 * pz[i]) * tx) / l;
      const w = Math.min(CLEAN_MOST, ((2 * k * D.step) / l) ** 3);
      lx[i] = (w * across * -tz) / l; lz[i] = (w * across * tx) / l;
    }
    let back = 0;
    for (let i = 0; i < n; i++) {
      const a = (i - k + n) % n, b = (i + k) % n, was = o[i];
      const gx = lx[a] + lx[b] - 2 * lx[i], gz = lz[a] + lz[b] - 2 * lz[i];
      o[i] = Math.max(-limL[i], Math.min(limR[i], y[i] - gain[i] * (gx * nx[i] + gz * nz[i])));
      moved[i] = o[i] - was;
      back += (y[i] - o[i]) * moved[i];
    }
    // Momentum (accelerated descent), dropped when it runs uphill.
    const next = back > 0 ? 1 : (1 + Math.sqrt(1 + 4 * pull * pull)) / 2, m = back > 0 ? 0 : (pull - 1) / next;
    for (let i = 0; i < n; i++) y[i] = o[i] + m * moved[i];
    pull = next;
  }
  return o;
}
