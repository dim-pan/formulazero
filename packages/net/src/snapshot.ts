// One car's state on the wire: what another client needs to draw, hear and predict it. 63 bytes, little-endian.
import { fromF16, toF16 } from './f16';
import { packQuat, unpackQuat, type Quat } from './quat';

export interface Vec3 { x: number; y: number; z: number }
export interface WheelSnap { omega: number; compression: number }

export interface CarSnapshot {
  t: number; // server ms
  pos: Vec3;
  rot: Quat;
  vel: Vec3; // m/s, world frame
  steer: number; // road-wheel angle, rad
  throttle: number; // 0..1
  brake: number; // 0..1
  rpm: number;
  gear: number; // -1 reverse, 0 neutral, 1..8
  s: number; // lap distance, m
  lap: number;
  wheels: WheelSnap[]; // FL, FR, RL, RR
  aeroBlend: number; // 0 corner .. 1 straight
  flags: number; // CarFlag bits
  /** World acceleration, m/s^2, and angular velocity, rad/s: for predicting through braking and corners. */
  acc: Vec3;
  angVel: Vec3;
}

export const CarFlag = { Brake: 1, Respawning: 2, Ghost: 4, Reverse: 8 } as const;

export const SNAPSHOT_BYTES = 63;
const STEER_MAX = 0.6; // rad; the car's road-wheel lock is well inside this
const COMP_STEP = 0.00025; // m per unit; 0..64 mm of travel

const u8 = (x: number) => Math.min(255, Math.max(0, Math.round(x * 255)));
const i8 = (x: number, max: number) => Math.min(127, Math.max(-127, Math.round((x / max) * 127)));

export function writeSnapshot(v: DataView, o: number, s: CarSnapshot): number {
  v.setUint32(o, s.t >>> 0, true);
  v.setFloat32(o + 4, s.pos.x, true);
  v.setFloat32(o + 8, s.pos.y, true);
  v.setFloat32(o + 12, s.pos.z, true);
  v.setUint32(o + 16, packQuat(s.rot), true);
  v.setUint16(o + 20, toF16(s.vel.x), true);
  v.setUint16(o + 22, toF16(s.vel.y), true);
  v.setUint16(o + 24, toF16(s.vel.z), true);
  v.setInt8(o + 26, i8(s.steer, STEER_MAX));
  v.setUint8(o + 27, u8(s.throttle));
  v.setUint8(o + 28, u8(s.brake));
  v.setUint16(o + 29, Math.min(65535, Math.max(0, Math.round(s.rpm))), true);
  v.setInt8(o + 31, Math.max(-128, Math.min(127, s.gear)));
  v.setFloat32(o + 32, s.s, true);
  v.setUint8(o + 36, s.lap & 0xff);
  for (let i = 0; i < 4; i++) {
    const w = s.wheels[i];
    v.setUint16(o + 37 + i * 3, toF16(w?.omega ?? 0), true);
    v.setUint8(o + 39 + i * 3, Math.min(255, Math.max(0, Math.round((w?.compression ?? 0) / COMP_STEP))));
  }
  v.setUint8(o + 49, u8(s.aeroBlend));
  v.setUint8(o + 50, s.flags & 0xff);
  for (const [k, vec] of [s.acc, s.angVel].entries()) {
    v.setUint16(o + 51 + k * 6, toF16(vec.x), true);
    v.setUint16(o + 53 + k * 6, toF16(vec.y), true);
    v.setUint16(o + 55 + k * 6, toF16(vec.z), true);
  }
  return o + SNAPSHOT_BYTES;
}

export function readSnapshot(v: DataView, o: number): CarSnapshot {
  const wheels: WheelSnap[] = [];
  for (let i = 0; i < 4; i++) {
    wheels.push({ omega: fromF16(v.getUint16(o + 37 + i * 3, true)), compression: v.getUint8(o + 39 + i * 3) * COMP_STEP });
  }
  return {
    t: v.getUint32(o, true),
    pos: { x: v.getFloat32(o + 4, true), y: v.getFloat32(o + 8, true), z: v.getFloat32(o + 12, true) },
    rot: unpackQuat(v.getUint32(o + 16, true)),
    vel: { x: fromF16(v.getUint16(o + 20, true)), y: fromF16(v.getUint16(o + 22, true)), z: fromF16(v.getUint16(o + 24, true)) },
    steer: (v.getInt8(o + 26) / 127) * STEER_MAX,
    throttle: v.getUint8(o + 27) / 255,
    brake: v.getUint8(o + 28) / 255,
    rpm: v.getUint16(o + 29, true),
    gear: v.getInt8(o + 31),
    s: v.getFloat32(o + 32, true),
    lap: v.getUint8(o + 36),
    wheels,
    aeroBlend: v.getUint8(o + 49) / 255,
    flags: v.getUint8(o + 50),
    acc: f16Vec(v, o + 51),
    angVel: f16Vec(v, o + 57),
  };
}

function f16Vec(v: DataView, o: number): Vec3 {
  return { x: fromF16(v.getUint16(o, true)), y: fromF16(v.getUint16(o + 2, true)), z: fromF16(v.getUint16(o + 4, true)) };
}
