import {
  add, addScaled, clamp, cross, dot, len, lerp, normalize, qConj, qFromAxisAngle, qIdentity, qIntegrate, qMul,
  qRotate, scale, smooth01, sub, v3, type Quat, type Vec3,
} from './math';
import { footprint, resolveContact } from './contact';
import { effectiveTyreTemp, floorFactor, mgukLimitKw, TC_LEVELS, thermalGrip, type AxleParams, type CarParams } from './params';
import { peakSlip, tyreForces } from './tyre';
import { sinkFraction, TARMAC, type SurfaceModel, type SurfaceName } from './surface';

export const GRAVITY = 9.81;
const X = v3(1, 0, 0);
const Y = v3(0, 1, 0);
const Z = v3(0, 0, 1);

// Tyre core cooling, as a share of the tread's (estimates). It rises once the core is hot, so pushing lap after lap
// settles near 105 C instead of running away: hotter tyres slide more, which heats them more.
const CORE_AIR = 0.15, CORE_AIR_HOT = 0.1, CORE_HOT = 100; // share, share per C over CORE_HOT, C

export interface GroundSample {
  height: number;
  normal: Vec3;
  surface?: SurfaceModel; // default tarmac
}

export interface Ground {
  sample(x: number, z: number): GroundSample;
}

export const flatGround: Ground = { sample: () => ({ height: 0, normal: Y }) };

export type AeroMode = 'auto' | 'corner' | 'straight';

/** Commands after input shaping: what the car's systems receive. */
export interface Controls {
  steer: number; // road-wheel angle, rad, positive = left
  throttle: number; // 0..1
  brake: number; // 0..1
  boost: boolean; // MGU-K override
  aeroMode: AeroMode;
  /** Inside an FIA straight-mode zone (2026). When set, auto aero opens only here; unset keeps the speed rule (tests). */
  aeroZone?: boolean;
  /** Energy plan allows MGU-K deployment here (default true). Boost (Overtake) always deploys. */
  deploy?: boolean;
  /** Superclip: harvest at this MGU-K power (kW) at full throttle, as planned at the end of long straights. */
  superclipKw?: number;
  shiftUp: boolean; // edge-triggered
  shiftDown: boolean;
}

export const idleControls = (): Controls => ({
  steer: 0, throttle: 0, brake: 0, boost: false, aeroMode: 'auto', shiftUp: false, shiftDown: false,
});

export interface WheelState {
  omega: number; // rad/s
  spin: number; // accumulated angle for rendering
  compression: number; // m
  load: number; // N
  kappa: number;
  alpha: number;
  fx: number;
  fy: number;
  contact: boolean;
  absScale: number;
  surface: SurfaceName;
  sink: number; // gravel sinkage, m
  vx: number; // contact patch speed along the wheel, m/s
  slide: number; // contact patch sliding speed, m/s
  grip: number; // effective surface friction multiplier this step
  dragX: number; // surface drag along the wheel heading, N (grass, gravel)
  dragY: number; // surface drag to the wheel's left, N (gravel ploughing)
  tempSurface: number; // C, tread surface
  tempBulk: number; // C, tyre bulk
  peakScale: number; // peak slip moves by grip / stiffness on this surface (grass ~1.6, gravel more)
}

export interface CarState {
  time: number;
  pos: Vec3;
  rot: Quat;
  vel: Vec3;
  angVel: Vec3;
  wheels: WheelState[]; // FL, FR, RL, RR
  steer: number;
  gear: number; // 1..8, -1 = reverse
  reverseHold: number; // s stopped with the brake held, counting toward reverse
  rpm: number;
  soc: number; // J in the energy store
  lapRecharge: number; // J harvested this lap, at the DC bus
  lapDistance: number; // m travelled since the lap harvest counter reset
  mgukPower: number; // W, + deploy, - harvest
  aeroBlend: number; // 0 corner .. 1 straight
  rideHeight: number; // mean floor height above ground at the axles, m
  floorFactor: number; // floor downforce multiplier from ride height
  tcScale: number;
  throttleApplied: number;
  brakeApplied: number;
  gForce: Vec3; // body frame: x long, y vert, z lat (right +), in g
  shiftCooldown: number;
  engineBrake: number; // engine braking at the wheels, N m (smoothed when that assist is on)
  ebFill: number; // s left of the post-downshift engine braking fill
}

const newWheel = (): WheelState => ({
  omega: 0, spin: 0, compression: 0, load: 0, kappa: 0, alpha: 0, fx: 0, fy: 0, contact: false, absScale: 1,
  surface: 'tarmac', sink: 0, vx: 0, slide: 0, grip: 1, dragX: 0, dragY: 0, tempSurface: 85, tempBulk: 85, peakScale: 1,
});

export class Car {
  state: CarState;

  constructor(public params: CarParams, public ground: Ground = flatGround) {
    this.state = this.initialState();
    this.reset();
  }

  private initialState(): CarState {
    return {
      time: 0, pos: v3(), rot: qIdentity(), vel: v3(), angVel: v3(),
      wheels: [newWheel(), newWheel(), newWheel(), newWheel()],
      steer: 0, gear: 1, reverseHold: 0, rpm: 0, soc: this.params.powertrain.esCapacity, lapRecharge: 0, lapDistance: 0, mgukPower: 0, aeroBlend: 0,
      rideHeight: this.params.aero.groundEffect.staticHeight, floorFactor: 1,
      tcScale: 1, throttleApplied: 0, brakeApplied: 0, gForce: v3(), shiftCooldown: 0, engineBrake: 0, ebFill: 0,
    };
  }

  /** Place the car at rest (or rolling at speed m/s) on the ground, facing heading (rad about y). */
  reset(pos: Vec3 = v3(), heading = 0, speed = 0): void {
    const P = this.params;
    const s = this.initialState();
    // Sit the car on the slope under its wheels: placed level on a hill, the uphill suspension would fire it into the air.
    const yaw = qFromAxisAngle(Y, heading), fwd = qRotate(yaw, X), right = qRotate(yaw, Z);
    const at = (x: number, z: number) => this.ground.sample(pos.x + fwd.x * x + right.x * z, pos.z + fwd.z * x + right.z * z).height;
    const f = P.front, r = P.rear;
    const fl = at(f.x, -f.halfTrack), fr = at(f.x, f.halfTrack), rl = at(r.x, -r.halfTrack), rr = at(r.x, r.halfTrack);
    const front = (fl + fr) / 2, rear = (rl + rr) / 2;
    const pitch = Math.atan((front - rear) / (f.x - r.x));
    const roll = Math.atan(((fr - fl) / (2 * f.halfTrack) + (rr - rl) / (2 * r.halfTrack)) / 2);
    s.rot = qMul(yaw, qMul(qFromAxisAngle(Z, pitch), qFromAxisAngle(X, -roll)));
    const ground = rear + ((front - rear) * -r.x) / (f.x - r.x); // the slope's height under the centre of mass
    s.pos = addScaled(v3(pos.x, ground, pos.z), qRotate(s.rot, Y), P.cgHeight);
    s.vel = scale(qRotate(s.rot, X), speed);
    s.wheels.forEach((w, i) => {
      w.omega = speed / (i < 2 ? P.front.tyre.radius : P.rear.tyre.radius);
      w.tempSurface = w.tempBulk = P.thermal.start;
    });
    if (speed > 0) {
      // Pick the gear that puts the engine in its power band.
      const wheelOmega = speed / P.rear.tyre.radius;
      const ratios = P.powertrain.gearRatios;
      let g = ratios.length;
      for (let i = 0; i < ratios.length; i++) {
        if ((wheelOmega * ratios[i] * 60) / (2 * Math.PI) < P.powertrain.autoUpRpm) { g = i + 1; break; }
      }
      s.gear = g;
    }
    this.state = s;
  }

  /** Times the body (not a tyre) has come down on the ground (one per touchdown): for tests and telemetry. */
  bodyHits = 0;
  private bodyTouching = false;
  private corners: Vec3[] | null = null;

  /**
   * Only the wheels touch the ground, so a car tipped past its tyres (a roll, a kerb launch, a wall) would sink
   * through the floor and the suspension would later fire it out. The body's corners hold it on the surface.
   */
  private bodyOnGround(): void {
    const S = this.state, P = this.params;
    if (!this.corners) {
      // Body box in the car frame (estimates for the 2026 car): the footprint's outer tyre faces and wing tips at the
      // height of the centre of mass, so an upright car never touches (its tyres hold it 0.2 m or more up), and the
      // halo top. On its side the car rests about a metre out, on its roof on the halo.
      const { front: nose, rear: tail, half } = footprint(P);
      this.corners = [];
      for (const z of [-half, half]) {
        this.corners.push(v3(P.front.x, 0, z), v3(P.rear.x, 0, z), v3(P.front.x, BODY_TOP, z), v3(P.rear.x, BODY_TOP, z));
        this.corners.push(v3(nose, 0, z * 0.9), v3(tail, 0, z * 0.8), v3(nose, 0.3, z * 0.9), v3(tail, BODY_TOP, z * 0.8));
      }
    }
    // Every corner well clear of the ground plane under the car (the usual case): nothing beyond one ground sample.
    const g0 = this.ground.sample(S.pos.x, S.pos.z);
    let low = 0;
    for (const c of this.corners) low = Math.min(low, dot(g0.normal, qRotate(S.rot, c)));
    if (g0.normal.y * (S.pos.y - g0.height) + low > 0.1) { this.bodyTouching = false; return; }
    let deepest = 0, at: Vec3 | null = null, n: Vec3 = Y;
    for (const c of this.corners) {
      const w = add(S.pos, qRotate(S.rot, c));
      const g = this.ground.sample(w.x, w.z);
      // Vertical depth to depth along the surface normal, so a steep bank does not push the car out too far.
      const pen = (g.height - w.y) * g.normal.y;
      if (pen > deepest) { deepest = pen; at = w; n = g.normal; }
    }
    if (!at) { this.bodyTouching = false; return; }
    if (!this.bodyTouching) this.bodyHits++;
    this.bodyTouching = true;
    resolveContact(this, at, n, deepest, { restitution: BODY_RESTITUTION, friction: BODY_MU });
  }

  /** Start a new lap for the per-lap harvest limit. */
  newLap(): void {
    this.state.lapRecharge = 0;
    this.state.lapDistance = 0;
  }

  /**
   * Reverse, arcade style: holding the brake at a standstill selects R, then the brake pedal drives backwards
   * and the throttle brakes. Throttle at a standstill (or an upshift) goes back to 1st; a downshift from 1st
   * at a standstill selects R straight away. Returns the controls with the pedals mapped for reverse.
   */
  private selectReverse(dt: number, c: Controls): Controls {
    const S = this.state;
    const pt = this.params.powertrain;
    const stopped = Math.abs(this.forwardSpeed) < 0.5;
    if (S.gear > 0) {
      S.reverseHold = stopped && c.brake > 0.5 && c.throttle < 0.05 ? S.reverseHold + dt : 0;
      if (stopped && (S.reverseHold >= pt.reverseSelectTime || (c.shiftDown && S.gear === 1))) {
        S.gear = -1;
        S.reverseHold = 0;
        S.shiftCooldown = 0.1;
        c = { ...c, shiftDown: false };
      }
    } else if ((stopped || this.forwardSpeed > 0) && (c.throttle > 0.05 || c.shiftUp)) {
      S.gear = 1;
      S.shiftCooldown = 0.1;
      return { ...c, shiftUp: false };
    }
    if (S.gear > 0) return c;
    // Reverse: brake pedal drives, throttle brakes; gentle power, a speed limiter, no hybrid deploy or straight mode.
    const backKmh = -this.forwardSpeed * 3.6;
    const limiter = clamp((pt.reverseMaxKmh - backKmh) / 4, 0, 1);
    return {
      ...c, throttle: c.brake * pt.reverseThrottle * limiter, brake: c.throttle,
      boost: false, deploy: false, superclipKw: 0, aeroMode: 'corner', shiftUp: false, shiftDown: false,
    };
  }

  /** Tread surface and bulk temperatures: sliding heats the surface, rolling the bulk; air and road cool. */
  private heatTyre(w: WheelState, slidePower: number, v: number, dt: number) {
    const T = this.params.thermal;
    const toBulk = T.surfaceToBulk * (w.tempSurface - w.tempBulk);
    const air = (T.airBase + T.airPerMs * v) * (w.tempSurface - T.ambient);
    const road = T.roadPerKn * (w.load / 1000) * (w.tempSurface - T.track);
    const fade = clamp((T.surfaceMax - w.tempSurface) / T.surfaceFade, 0, 1); // heat input saturates near the ceiling
    w.tempSurface += ((T.slideShare * slidePower * fade - toBulk - air - road) / T.surfaceCap) * dt;
    const bulkAir = (CORE_AIR + CORE_AIR_HOT * Math.max(0, w.tempBulk - CORE_HOT)) * (T.airBase + T.airPerMs * v) * (w.tempBulk - T.ambient);
    w.tempBulk += ((toBulk + T.rollingLoss * w.load * v - bulkAir) / T.bulkCap) * dt;
  }

  /** Ground under a tyre, averaged over the contact patch length so kerb edges are climbed, not hit. */
  private samplePatch(p: Vec3, fwd: Vec3): GroundSample {
    const h = 0.1; // m, about half a slick's contact length
    const c = this.ground.sample(p.x, p.z);
    const a = this.ground.sample(p.x + fwd.x * h, p.z + fwd.z * h);
    const b = this.ground.sample(p.x - fwd.x * h, p.z - fwd.z * h);
    return {
      height: (a.height + 2 * c.height + b.height) / 4,
      normal: normalize(add(add(a.normal, b.normal), scale(c.normal, 2))),
      surface: c.surface,
    };
  }

  /** Steer angles (min, max, rad, + left) keeping front slip within frac of its peak; null when slow or the rear is gone. */
  steerWindow(frac: number): [number, number] | null {
    const S = this.state;
    const ax = this.params.front;
    const inv = qConj(S.rot);
    const vB = qRotate(inv, add(S.vel, cross(S.angVel, qRotate(S.rot, v3(ax.x, 0, 0)))));
    if (vB.x < 5) return null;
    // Rear past its peak slip angle: no cap, since a saturated front is what keeps a sliding car balanced.
    const rt = this.params.rear.tyre;
    const [fl, fr, rl, rr] = S.wheels;
    if (Math.max(Math.abs(rl.alpha) / rl.peakScale, Math.abs(rr.alpha) / rr.peakScale) > peakSlip(rt.By, rt.Cy, rt.Ey)) return null;
    const theta = Math.atan2(-vB.z, vB.x); // front axle velocity angle, + left
    let a = frac * peakSlip(ax.tyre.By, ax.tyre.Cy, ax.tyre.Ey) * Math.max(fl.peakScale, fr.peakScale); // off-track the peak is wider
    // Slow on grass or gravel: open the cap gradually (fully by 18 km/h) so the car can turn back onto the track.
    const offTrack = [fl, fr].some((w) => w.surface === 'grass' || w.surface === 'gravel');
    if (offTrack) a *= 1 + 4 * clamp((OPEN_KMH / 3.6 - vB.x) / (OPEN_KMH / 3.6 - 5), 0, 1);
    // Kinematic lock for the current yaw rate: never cap below it, so a sliding rear doesn't pull the lock off.
    const kin = ((this.params.front.x - this.params.rear.x) * qRotate(inv, S.angVel).y) / vB.x;
    return [Math.min(theta - a, kin), Math.max(theta + a, kin)];
  }

  get speed(): number { return len(this.state.vel); }
  get forwardSpeed(): number { return dot(this.state.vel, qRotate(this.state.rot, X)); }

  step(dt: number, controls: Controls): void {
    const P = this.params;
    const S = this.state;
    const pt = P.powertrain;
    const c = this.selectReverse(dt, controls);
    const fwd = qRotate(S.rot, X);
    const up = qRotate(S.rot, Y);
    const left = scale(qRotate(S.rot, Z), -1); // body z points right
    const speed = len(S.vel);
    const vKmh = this.forwardSpeed * 3.6;

    let force = v3(0, -P.mass * GRAVITY, 0);
    let torque = v3();
    const applyAt = (f: Vec3, point: Vec3) => {
      force = add(force, f);
      torque = add(torque, cross(sub(point, S.pos), f));
    };

    // Aero: active front and rear wings blend between corner and straight modes.
    const A = P.aero;
    let target = 0;
    if (c.aeroMode === 'straight') target = 1;
    else if (c.aeroMode === 'auto') {
      // Straight mode is allowed only inside designated zones and drops back to corner mode on the brakes.
      const allowed = c.aeroZone ?? (Math.abs(c.steer) < 0.012 && vKmh > A.autoMinKmh);
      const open = allowed && c.throttle > 0.95 && c.brake < 0.01;
      target = open ? 1 : 0;
    }
    S.aeroBlend = clamp(S.aeroBlend + clamp(target - S.aeroBlend, -dt / A.switchTime, dt / A.switchTime), 0, 1);
    const clA = lerp(A.corner.clA, A.straight.clA, S.aeroBlend);
    const cdA = lerp(A.corner.cdA, A.straight.cdA, S.aeroBlend);
    const bal = lerp(A.corner.balance, A.straight.balance, S.aeroBlend);
    // Ground effect: floor downforce depends on the mean floor height at the two axles.
    const ge = A.groundEffect;
    let rideSum = 0;
    for (const ax of [P.front, P.rear]) {
      const p = add(S.pos, qRotate(S.rot, v3(ax.x, ge.staticHeight - P.cgHeight, 0)));
      rideSum += p.y - this.ground.sample(p.x, p.z).height;
    }
    S.rideHeight = rideSum / 2;
    S.floorFactor = floorFactor(S.rideHeight, ge);
    const qDyn = 0.5 * A.rho * speed * speed;
    const downforce = qDyn * (clA + ge.floorClA * (S.floorFactor - 1));
    applyAt(scale(up, -downforce * bal), addScaled(S.pos, fwd, P.front.x));
    applyAt(scale(up, -downforce * (1 - bal)), addScaled(S.pos, fwd, P.rear.x));
    if (speed > 0.1) applyAt(scale(S.vel, (-qDyn * cdA) / speed), S.pos);

    // Suspension: one ray per corner from the hardpoint down the body's up axis.
    const axles: AxleParams[] = [P.front, P.front, P.rear, P.rear];
    const hps: Vec3[] = [];
    const cps: Vec3[] = [];
    const normals: Vec3[] = [];
    const comps: number[] = [];
    const surfs: SurfaceModel[] = [];
    for (let i = 0; i < 4; i++) {
      const ax = axles[i];
      const side = i % 2 === 0 ? -1 : 1; // left wheels at -z
      const hp = add(S.pos, qRotate(S.rot, v3(ax.x, ax.hardpointY, side * ax.halfTrack)));
      const g = this.samplePatch(hp, fwd);
      const upDotN = dot(up, g.normal);
      const w = S.wheels[i];
      let comp = -1;
      let dist = ax.restLength + ax.tyre.radius;
      if (upDotN > 0.2) {
        dist = (hp.y - g.height) * g.normal.y / upDotN;
        comp = ax.restLength - (dist - ax.tyre.radius);
      }
      w.contact = comp > 0;
      let load = 0;
      if (w.contact) {
        const vhp = add(S.vel, cross(S.angVel, sub(hp, S.pos)));
        const compRate = -dot(vhp, g.normal) / upDotN;
        load = ax.springRate * comp + ax.damping * compRate;
        if (comp > ax.bumpTravel) load += ax.bumpRate * (comp - ax.bumpTravel);
        load = Math.max(0, load);
      }
      w.compression = Math.max(0, comp);
      w.load = load;
      hps.push(hp);
      cps.push(addScaled(hp, up, -dist));
      normals.push(g.normal);
      comps.push(Math.max(0, comp));
      surfs.push(g.surface ?? TARMAC);
      w.surface = (g.surface ?? TARMAC).name;
    }
    for (const [l, r, ax] of [[0, 1, P.front], [2, 3, P.rear]] as const) {
      const wl = S.wheels[l], wr = S.wheels[r];
      if (wl.contact && wr.contact) {
        const f = ax.arbRate * (comps[l] - comps[r]);
        wl.load = Math.max(0, wl.load + f);
        wr.load = Math.max(0, wr.load - f);
      }
    }
    for (let i = 0; i < 4; i++) applyAt(scale(up, S.wheels[i].load), hps[i]);

    // Gearbox.
    S.shiftCooldown = Math.max(0, S.shiftCooldown - dt);
    const wl = S.wheels[2], wr = S.wheels[3];
    const rearOmega = (wl.omega + wr.omega) / 2;
    const ratioOf = (gear: number) => (gear < 0 ? -pt.reverseRatio : pt.gearRatios[gear - 1]);
    const rpmAt = (gear: number) => (rearOmega * ratioOf(gear) * 60) / (2 * Math.PI);
    const nGears = pt.gearRatios.length;
    if (S.shiftCooldown === 0 && S.gear > 0) {
      if (c.shiftUp && S.gear < nGears) { S.gear++; S.shiftCooldown = 0.05; }
      else if (c.shiftDown && S.gear > 1 && rpmAt(S.gear - 1) < pt.revLimit) { S.gear--; S.shiftCooldown = 0.05; S.ebFill = 3 * pt.engineBrakeFill; }
      else if (P.assists.autoShift) {
        if (rpmAt(S.gear) > pt.autoUpRpm && S.gear < nGears) { S.gear++; S.shiftCooldown = 0.08; }
        else if (S.gear > 1 && rpmAt(S.gear) < pt.autoDownRpm && rpmAt(S.gear - 1) < pt.autoUpRpm - 400) {
          S.gear--; S.shiftCooldown = 0.08; S.ebFill = 3 * pt.engineBrakeFill;
        }
      }
    }
    const ratio = ratioOf(S.gear);
    const rpm = rpmAt(S.gear);
    // Engine speed: locked to the wheels once the clutch is in; while it slips, the engine
    // revs toward a throttle-dependent target with some inertia instead of jumping.
    if (rpm >= pt.launchRpm) S.rpm = rpm;
    else {
      const target = Math.max(rpm, lerp(4000, pt.launchRpm, c.throttle));
      S.rpm += (target - S.rpm) * Math.min(1, dt / 0.12);
    }

    // Traction control: cuts torque when a driven tyre passes its combined-slip target, so
    // wheelspin or a power slide can't use up the rear's lateral grip. Near standstill, where
    // slip ratios are noisy, it acts on slip speed instead.
    // The slip target falls with speed and the level sets it, the rear slip-angle limit and the recovery.
    const rearT = P.rear.tyre;
    const vxRear = Math.max(0, this.forwardSpeed);
    const tcOn = P.assists.tc > 0;
    const lvl = TC_LEVELS[clamp(Math.round(P.assists.tc), 1, TC_LEVELS.length) - 1];
    const slipTarget = lerp(lvl.slipLow, lvl.slipHigh, clamp((vxRear * 3.6 - 80) / 170, 0, 1));
    const kp = peakSlip(rearT.Bx, rearT.Cx, rearT.Ex);
    const ap = peakSlip(rearT.By, rearT.Cy, rearT.Ey);
    let excess = 0; // a driven tyre on the ground spinning past target: fast cut
    let slide = 0; // a driven tyre near its combined grip limit (power oversteer): gentle easing
    let airborne = 0; // a wheel spinning up in the air: gentle cut, so it doesn't land spinning
    for (const w of [wl, wr]) {
      const slipSpeed = w.omega * rearT.radius - vxRear;
      if (slipSpeed <= 0) continue;
      // Near standstill (and in the air, where slip ratio reads 0) act on slip speed instead.
      const allowed = Math.max(slipTarget * vxRear, 0.6);
      if (!w.contact) { airborne = Math.max(airborne, (slipSpeed - allowed) / allowed); continue; }
      if (vxRear < 8) { excess = Math.max(excess, (slipSpeed - allowed) / allowed); continue; }
      slide = Math.max(slide, (Math.hypot(w.kappa / kp, Math.abs(w.alpha) / ap) - lvl.combined) / 0.3);
      // Friction circle: the more the rear slides sideways, the less wheelspin is allowed (never under a half).
      const side = Math.min(1, Math.abs(w.alpha) / lvl.alphaMax);
      excess = Math.max(excess, w.kappa / (slipTarget * Math.max(0.5, Math.sqrt(1 - side * side))) - 1);
    }
    if (tcOn && excess > 0) S.tcScale = Math.max(0.1, S.tcScale - dt * 60 * Math.min(excess, 2));
    else if (tcOn && slide > 0) S.tcScale = Math.max(0.1, S.tcScale - dt * 10 * Math.min(slide, 2));
    else if (tcOn && airborne > 0) S.tcScale = Math.max(0.3, S.tcScale - dt * 4 * Math.min(airborne, 1));
    else S.tcScale = Math.min(1, S.tcScale + dt * lvl.recovery);
    // Cut torque, never below 10 %: a full cut mid-slide acts like a lift and snaps the rear round.
    const tcCut = tcOn ? clamp(S.tcScale - 1.2 * Math.max(0, excess) - 0.3 * Math.max(0, slide), 0.1, 1) : 1;
    const throttle = c.throttle ** pt.pedalExponent * tcCut;
    S.throttleApplied = throttle;

    // ICE: below launch rpm the clutch slips, so torque comes from the launch rpm point.
    const rpmT = clamp(rpm, pt.launchRpm, pt.revLimit);
    const omegaT = (rpmT * 2 * Math.PI) / 60;
    let crank = rpm < pt.revLimit ? (throttle * interpKw(pt.icePowerCurve, rpmT) * 1000) / omegaT : 0;
    // Engine braking follows the driver's pedal: a TC cut reduces drive, it does not add a lift.
    let engineBrake = rpm > 4400 ? (1 - c.throttle ** pt.pedalExponent) * (pt.frictionBase + pt.frictionPerRpm * rpm) : 0;
    const ast = P.assists;
    if (ast.coastStability) {
      // Overrun eases off as the rears approach their peak slip angle, down to overrunSlideMin.
      const aR = Math.max(Math.abs(wl.alpha), Math.abs(wr.alpha)) / ap;
      engineBrake *= 1 - (1 - pt.overrunSlideMin) * smooth01((aR - 0.6) / 0.5);
    }
    if (ast.smoothEngineBrake) {
      // Overrun scaled by overrunScale; after a downshift its wheel torque rises gradually (torque fill) instead of stepping.
      const wheel = engineBrake * pt.overrunScale * Math.abs(ratio);
      const fill = S.ebFill > 0 ? Math.min(1, dt / pt.engineBrakeFill) : 1;
      S.engineBrake = wheel < S.engineBrake ? wheel : S.engineBrake + (wheel - S.engineBrake) * fill;
      S.ebFill = Math.max(0, S.ebFill - dt);
      engineBrake = S.engineBrake / Math.abs(ratio);
    } else S.engineBrake = engineBrake * Math.abs(ratio);
    crank -= engineBrake;

    // MGU-K deploy.
    const m = pt.mguk;
    let deploy = 0;
    // Deploy where the plan allows it, unless superclipping here; Overtake (boost) always deploys.
    if (S.soc > 0 && throttle > 0 && rpm < pt.revLimit && (((c.deploy ?? true) && !c.superclipKw) || c.boost)) {
      const pk = throttle * mgukLimitKw(vKmh, c.boost, m) * 1000;
      const tk = Math.min(pk / omegaT, m.maxCrankTorque);
      crank += tk;
      deploy = tk * omegaT;
      S.soc = Math.max(0, S.soc - (deploy / m.efficiency) * dt);
    }
    // Superclip: at full throttle near the end of a straight the MGU-K harvests instead, within the lap limit.
    let clip = 0;
    if (deploy === 0 && c.superclipKw && throttle > 0.9 && !c.boost && S.soc < pt.esCapacity && S.lapRecharge < pt.rechargePerLap && rpm < pt.revLimit) {
      const tk = Math.min((c.superclipKw * 1000) / omegaT, m.maxCrankTorque);
      crank -= tk;
      clip = tk * omegaT;
      const e = Math.min(clip * m.efficiency * dt, pt.esCapacity - S.soc, pt.rechargePerLap - S.lapRecharge);
      S.soc += e;
      S.lapRecharge += e;
    }
    let driveAxle = crank * ratio * pt.drivelineEff;

    // Brakes, with MGU-K harvest taking the first share of the rear braking.
    const tb = c.brake * P.brakes.maxTorque;
    S.brakeApplied = c.brake;
    let rearFriction = tb * (1 - P.brakes.frontBias);
    let harvest = 0;
    S.lapDistance += speed * dt;
    if (S.lapDistance > pt.rechargeResetDistance) this.newLap();
    const lapBudget = pt.rechargePerLap - S.lapRecharge;
    if (c.brake > 0 && S.soc < pt.esCapacity && lapBudget > 0 && rearOmega > 5) {
      const maxHarvest = Math.min(m.maxPower, lapBudget / (m.efficiency * dt));
      const demand = Math.min(rearFriction, maxHarvest / rearOmega, m.maxCrankTorque * ratio);
      rearFriction -= demand;
      // Brake-by-wire backs regen off with ABS so harvest can't lock the rears.
      const regen = demand * (P.assists.abs ? Math.min(wl.absScale, wr.absScale) : 1);
      driveAxle -= regen;
      harvest = regen * rearOmega;
      S.soc = Math.min(pt.esCapacity, S.soc + harvest * m.efficiency * dt);
      S.lapRecharge += harvest * m.efficiency * dt;
    }
    S.mgukPower = deploy - harvest - clip;

    // Limited-slip differential.
    const d = P.diff;
    // Coast stability: on overrun (engine braking or regen, against the gear's drive direction) the diff blends to coast locking.
    const coast = P.assists.coastStability ? smooth01((-driveAxle * Math.sign(ratio)) / COAST_BLEND_NM) : 0;
    const lockMax = lerp(d.preload + d.rampFactor * Math.abs(driveAxle), d.coastPreload + d.coastRamp * Math.abs(driveAxle), coast);
    const lock = clamp(lerp(d.lockGain, d.coastLockGain, coast) * (wl.omega - wr.omega), -lockMax, lockMax);
    const driveTorque = [0, 0, driveAxle / 2 - lock / 2, driveAxle / 2 + lock / 2];
    const brakeTorque = [tb * P.brakes.frontBias / 2, tb * P.brakes.frontBias / 2, rearFriction / 2, rearFriction / 2];

    // Tyres.
    S.steer = c.steer;
    for (let i = 0; i < 4; i++) {
      const w = S.wheels[i];
      const ax = axles[i];
      const sf = surfs[i];
      if (!w.contact || w.load <= 0) {
        w.fx = 0; w.fy = 0; w.kappa = 0; w.alpha = 0; w.vx = 0; w.slide = 0; w.dragX = 0; w.dragY = 0;
        if (!sf.gravel) w.sink = 0;
        continue;
      }
      const n = normals[i];
      const steer = i < 2 ? c.steer : 0;
      const heading = add(scale(fwd, Math.cos(steer)), scale(left, Math.sin(steer)));
      const fg = normalize(addScaled(heading, n, -dot(heading, n)));
      const lg = cross(fg, n);
      const vc = add(S.vel, cross(S.angVel, sub(cps[i], S.pos)));
      const vx = dot(vc, fg);
      const vy = dot(vc, lg);
      const denom = Math.max(Math.abs(vx), P.slipVelocityFloor);
      w.kappa = (w.omega * ax.tyre.radius - vx) / denom;
      w.alpha = Math.atan(vy / denom);
      w.vx = vx;
      w.slide = Math.hypot(w.omega * ax.tyre.radius - vx, vy);
      let grip = sf.grip;
      let rollC = sf.rollDrag;
      let side = 0;
      const gv = sf.gravel;
      if (gv) {
        // Sinkage relaxes toward a load- and speed-dependent depth over digLength of travel; wheelspin digs.
        const v = Math.hypot(vx, vy);
        const eq = gv.sink0 * Math.pow(w.load / ax.tyre.fz0, 0.6) / (1 + (v / gv.skimSpeed) ** 2)
          * (1 + 0.5 * Math.min(1, w.slide / 10));
        w.sink += (eq - w.sink) * (1 - Math.exp((-Math.max(v, 2) / gv.digLength) * dt));
        const f = sinkFraction(gv, w.sink);
        grip = gv.skimGrip + (gv.dugGrip - gv.skimGrip) * f;
        // Compaction and bulldozing ahead of the tyre (more with a locked wheel), plough sideways.
        rollC += gv.dragPerSink * w.sink * (1 + gv.wedge * clamp(-w.kappa, 0, 1));
        side = gv.plough * w.sink;
      } else {
        // Leaving the gravel: the tyre climbs out within half a metre.
        w.sink *= Math.exp((-Math.max(Math.abs(vx), 2) / 0.5) * dt);
      }
      const heat = thermalGrip(effectiveTyreTemp(w), P.thermal);
      grip *= heat;
      w.peakScale = grip / (sf.stiffness * heat);
      const f = tyreForces(ax.tyre, w.load, w.kappa, w.alpha, grip, sf.stiffness * heat, sf.slide);
      w.fx = f.fx;
      w.fy = f.fy;
      // Surface drag acts at the contact patch against its motion, smoothed to zero at a standstill.
      w.grip = grip;
      w.dragX = -rollC * w.load * (vx / (Math.abs(vx) + 0.3));
      w.dragY = -side * w.load * (vy / (Math.abs(vy) + 1));
      applyAt(add(scale(fg, w.fx + w.dragX), scale(lg, w.fy + w.dragY)), cps[i]);
      this.heatTyre(w, Math.abs(f.fx * (w.omega * ax.tyre.radius - vx)) + Math.abs(f.fy * vy), Math.abs(vx), dt);
    }

    // ABS: PI control of brake torque on slip, settling at the torque that holds the target slip.
    const absI = new Array<number>(4).fill(1);
    for (let i = 0; i < 4; i++) {
      const w = S.wheels[i];
      if (P.assists.abs && c.brake > 0.05 && w.contact) {
        // Rears get a lower slip target, and lower again while cornering, so they keep side grip.
        let target = P.assists.absSlip;
        if (i >= 2) {
          const t = axles[i].tyre;
          const sy = Math.abs(w.alpha) / peakSlip(t.By, t.Cy, t.Ey);
          target *= P.assists.absRearMargin * Math.sqrt(clamp(1 - sy * sy, 0.25, 1));
        }
        const err = (w.kappa + target) / target; // > 0: less slip than target
        const rate = err < -1 ? 40 : 14; // release faster when the wheel is well past locking
        w.absScale = clamp(w.absScale + dt * rate * err, 0.03, 1);
        absI[i] = clamp(w.absScale + 0.25 * err, 0, 1);
      } else {
        w.absScale = Math.min(1, w.absScale + dt * 12);
        absI[i] = w.absScale;
      }
    }

    // Wheel spin.
    const reflected = (pt.engineInertia * ratio * ratio) / 2;
    for (let i = 0; i < 4; i++) {
      const w = S.wheels[i];
      const ax = axles[i];
      const r = ax.tyre.radius;
      const inertia = ax.tyre.inertia + (i >= 2 ? reflected : 0);
      const roll = w.contact ? ax.tyre.rollRes * w.load * r * Math.sign(w.omega) : 0;
      w.omega += ((driveTorque[i] - w.fx * r - roll) / inertia) * dt;
      const tb = brakeTorque[i] * (P.assists.abs ? absI[i] : 1);
      const dw = (tb / inertia) * dt;
      w.omega = Math.abs(w.omega) <= dw ? 0 : w.omega - Math.sign(w.omega) * dw;
      w.spin += w.omega * dt;
    }

    // Rigid body integration (semi-implicit Euler).
    const accel = scale(force, 1 / P.mass);
    S.vel = addScaled(S.vel, accel, dt);
    const inv = qConj(S.rot);
    const wB = qRotate(inv, S.angVel);
    const tB = qRotate(inv, torque);
    const I = P.inertia;
    const Iw = v3(I.roll * wB.x, I.yaw * wB.y, I.pitch * wB.z);
    const gyro = cross(wB, Iw);
    const wB2 = v3(
      wB.x + ((tB.x - gyro.x) / I.roll) * dt,
      wB.y + ((tB.y - gyro.y) / I.yaw) * dt,
      wB.z + ((tB.z - gyro.z) / I.pitch) * dt,
    );
    S.angVel = qRotate(S.rot, wB2);
    S.pos = addScaled(S.pos, S.vel, dt);
    S.rot = qIntegrate(S.rot, S.angVel, dt);
    this.bodyOnGround();
    S.gForce = scale(qRotate(inv, addScaled(accel, Y, GRAVITY)), 1 / GRAVITY);
    S.time += dt;
  }
}

/** Body on the ground (estimates): the halo top sits this far above the centre of mass; carbon scraping on tarmac or
 * grass grips like this and barely bounces. */
const BODY_TOP = 0.7;
const BODY_MU = 0.5;
const BODY_RESTITUTION = 0.1;

const COAST_BLEND_NM = 150; // axle N m over which the diff blends from drive to coast locking
const OPEN_KMH = 45; // off-track, the steering cap starts opening below this

function interpKw(curve: [number, number][], rpm: number): number {
  if (rpm <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [r1, p1] = curve[i];
    if (rpm <= r1) {
      const [r0, p0] = curve[i - 1];
      return p0 + ((p1 - p0) * (rpm - r0)) / (r1 - r0);
    }
  }
  return curve[curve.length - 1][1];
}
