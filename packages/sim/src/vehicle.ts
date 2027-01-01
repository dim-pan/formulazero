// What every vehicle shares: the ground it drives on, its rigid body, its wheels and the driver's basic inputs.
// A vehicle (the hybrid open-wheeler in car.ts, later others) adds its own systems, state and inputs on top.
import { v3, type Quat, type Vec3 } from './math';
import type { SurfaceModel, SurfaceName } from './surface';

export const GRAVITY = 9.81;

export interface GroundSample {
  height: number;
  normal: Vec3;
  surface?: SurfaceModel; // default tarmac
}

export interface Ground {
  sample(x: number, z: number): GroundSample;
}

export const flatGround: Ground = { sample: () => ({ height: 0, normal: v3(0, 1, 0) }) };

/** The inputs every wheeled vehicle takes, after input shaping. */
export interface DriveControls {
  steer: number; // road-wheel angle, rad, positive = left
  throttle: number; // 0..1
  brake: number; // 0..1
  shiftUp: boolean; // edge-triggered
  shiftDown: boolean;
}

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

export const newWheel = (): WheelState => ({
  omega: 0, spin: 0, compression: 0, load: 0, kappa: 0, alpha: 0, fx: 0, fy: 0, contact: false, absScale: 1,
  surface: 'tarmac', sink: 0, vx: 0, slide: 0, grip: 1, dragX: 0, dragY: 0, tempSurface: 85, tempBulk: 85, peakScale: 1,
});

/** A rigid body in the world. */
export interface BodyState {
  time: number;
  pos: Vec3;
  rot: Quat;
  vel: Vec3;
  angVel: Vec3;
  gForce: Vec3; // body frame: x long, y vert, z lat (right +), in g
}

/** Mass properties a contact (wall, building, another vehicle) needs. */
export interface BodyParams {
  mass: number; // kg
  inertia: { roll: number; pitch: number; yaw: number }; // kg m^2 about body x, z, y
}

/** Anything contacts can push: a body with mass. */
export interface RigidBody {
  state: BodyState;
  params: BodyParams;
}

/** State every wheeled vehicle reports: what rendering, cameras, audio and the network read. */
export interface WheeledState extends BodyState {
  wheels: WheelState[];
  steer: number;
  gear: number;
  rpm: number;
  throttleApplied: number;
  brakeApplied: number;
}

/** A drivable vehicle: stepped by the game loop with its own controls type. */
export interface Vehicle<S extends WheeledState = WheeledState, C extends DriveControls = DriveControls> extends RigidBody {
  state: S;
  ground: Ground;
  step(dt: number, controls: C): void;
  /** Place at rest (or rolling at speed m/s) on the ground, facing heading (rad about y). */
  reset(pos?: Vec3, heading?: number, speed?: number): void;
  readonly speed: number;
  readonly forwardSpeed: number;
}
