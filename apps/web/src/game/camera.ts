import { viewHeight, viewWidth } from './viewSize';
import * as THREE from 'three';
import type { CarState } from '@fz/sim/car';

export type CameraMode = 'chase' | 'cockpit' | 'tcam';
const MODES: CameraMode[] = ['chase', 'cockpit', 'tcam'];

const FWD = new THREE.Vector3(1, 0, 0);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
// Rotation about the car's up axis for each look direction (positive = toward the car's left).
const LOOK_YAW = { forward: 0, left: Math.PI / 2, right: -Math.PI / 2, back: Math.PI } as const;

export class CameraRig {
  camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.05, 12000);
  mode: CameraMode = 'chase';
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private initialised = false;
  private yaw = 0;
  /** Held look direction; applied on top of the smoothed heading. */
  lookAround: 'forward' | 'back' | 'left' | 'right' = 'forward';
  /** Driver's eye in the car frame, set from the car model. */
  cockpitEye = new THREE.Vector3(0.45, 0.49, 0);
  private head = new THREE.Vector3();
  /** Right-stick pan: target from the stick, smoothed; springs back when released. */
  orbitInput = { x: 0, y: 0 };
  private orbit = { yaw: 0, pitch: 0 };

  next() { this.mode = MODES[(MODES.indexOf(this.mode) + 1) % MODES.length]; this.initialised = false; }

  update(s: CarState, dt: number) {
    const cam = this.camera;
    this.q.set(s.rot.x, s.rot.y, s.rot.z, s.rot.w);
    const carPos = new THREE.Vector3(s.pos.x, s.pos.y, s.pos.z);
    const fwd = FWD.clone().applyQuaternion(this.q);
    const speed = Math.hypot(s.vel.x, s.vel.z);

    if (this.mode === 'chase') {
      // Stay locked to the car; only the heading is smoothed, between the nose and the direction of travel.
      const noseYaw = Math.atan2(fwd.z, fwd.x);
      const velYaw = Math.atan2(s.vel.z, s.vel.x);
      const target = speed > 5 ? noseYaw + wrap(velYaw - noseYaw) * 0.4 : noseYaw;
      this.yaw = this.initialised ? this.yaw + wrap(target - this.yaw) * (1 - Math.exp(-dt * 10)) : target;
      const k = 1 - Math.exp(-dt * 8);
      this.orbit.yaw += (this.orbitInput.x * Math.PI - this.orbit.yaw) * k;
      this.orbit.pitch += (-this.orbitInput.y * 0.5 - this.orbit.pitch) * k;
      const lookYaw = this.yaw - LOOK_YAW[this.lookAround] + this.orbit.yaw; // world yaw is atan2(z, x): left of the car is -z
      const dir = new THREE.Vector3(Math.cos(lookYaw), 0, Math.sin(lookYaw));
      const pitch = Math.max(-0.12, this.orbit.pitch);
      this.pos.copy(carPos).addScaledVector(dir, -6.2 * Math.cos(pitch)).add(new THREE.Vector3(0, 1.75 + 6.2 * Math.sin(pitch), 0));
      this.look.copy(carPos).addScaledVector(dir, 4).add(new THREE.Vector3(0, 0.6, 0));
      cam.position.copy(this.pos);
      cam.lookAt(this.look);
      cam.fov = 58 + Math.min(speed / 95, 1) * 10;
    } else {
      // Cockpit: driver's eye, with the head pushed a little by g-forces. T-cam: above the roll-hoop pod.
      let local: THREE.Vector3;
      if (this.mode === 'cockpit') {
        const target = new THREE.Vector3(-s.gForce.x * 0.006, -(s.gForce.y - 1) * 0.004, -s.gForce.z * 0.008);
        target.clampLength(0, 0.05);
        this.head.lerp(target, 1 - Math.exp(-dt * 4)); // slow enough to filter suspension buzz
        local = this.cockpitEye.clone().add(this.head);
      } else local = new THREE.Vector3(-0.005, 0.79, 0); // just ahead of and above the roll-hoop camera pod
      cam.position.copy(local.applyQuaternion(this.q).add(carPos));
      const k = 1 - Math.exp(-dt * 8);
      this.orbit.yaw += (this.orbitInput.x * 1.4 - this.orbit.yaw) * k;
      this.orbit.pitch += (-this.orbitInput.y * 0.4 - this.orbit.pitch) * k;
      const lookDir = fwd.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0).applyQuaternion(this.q), LOOK_YAW[this.lookAround] - this.orbit.yaw);
      const drop = this.mode === 'cockpit' ? -0.55 : 0.3; // cockpit looks slightly down the nose
      const ahead = cam.position.clone().addScaledVector(lookDir, 20).add(new THREE.Vector3(0, drop + this.orbit.pitch * 20, 0).applyQuaternion(this.q));
      cam.up.set(0, 1, 0).applyQuaternion(this.q);
      cam.lookAt(ahead);
      cam.fov = this.mode === 'cockpit' ? 66 : 64;
    }
    if (this.mode === 'chase') cam.up.set(0, 1, 0);
    cam.updateProjectionMatrix();
    this.initialised = true;
  }

  resize() { this.camera.aspect = viewWidth() / viewHeight(); this.camera.updateProjectionMatrix(); }
}
