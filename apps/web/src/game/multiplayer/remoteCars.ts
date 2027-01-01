// Draws the other players' cars from their snapshot buffers, with a name tag over each.
import * as THREE from 'three';
import type { CarState, WheelState } from '@fz/sim/car';
import type { CarParams } from '@fz/sim/params';
import type { Sampled } from '@fz/net/interp';
import { RemoteTrack, sampleFeed, silent } from '@fz/net/remoteCar';
import { CarFlag } from '@fz/net/snapshot';
import type { OtherCar } from '@fz/sim/contact';
import { createCarMesh, type CarView } from '../carMesh';
import { liveryForSlot, slotColor } from '../car/liveries';
import type { MpClient } from './client';

/** ?netdebug: show each car's last correction, prediction and the jitter margin on its tag. */
const NET_DEBUG = new URLSearchParams(location.search).has('netdebug');

interface Remote {
  view: CarView;
  tag: HTMLElement;
  state: CarState;
  /** Prediction, correction smoothing and ghosting (DOM-free, so the net bench runs the same code). */
  track: RemoteTrack;
  ghost: boolean;
  materials: { m: THREE.Material; opacity: number; transparent: boolean; depthWrite: boolean }[];
}

export class RemoteCars {
  private cars = new Map<number, Remote>();
  private tags: HTMLElement;
  private v = new THREE.Vector3();

  constructor(private scene: THREE.Scene, private params: CarParams, hud: HTMLElement, private ground?: { height(x: number, z: number): number }) {
    this.tags = document.createElement('div');
    this.tags.className = 'mp-tags';
    hud.appendChild(this.tags);
  }

  private solid: OtherCar[] = [];
  /** Cars drawn solid this frame, touchable or not (a respawned player stays a ghost until clear of these). */
  private present: OtherCar[] = [];
  /** Cars that leave a slipstream, in rooms without contact too. */
  private wakes: (OtherCar & { slot: number })[] = [];
  private map: { slot: number; name: string; x: number; z: number; color: string }[] = [];

  /**
   * Places every remote car where it is now, as sim racing games do: its newest update carried forward by its age
   * (speed, braking, yaw rate; stale past MAX_EXTRAPOLATE_MS). Each correction fades out instead of snapping. Both
   * players then see each other at the same moment, so side-by-side and contacts agree. Cars sit on the road
   * surface. What you hit (contact rooms) is exactly what is drawn. Nothing is drawn before the clock syncs.
   */
  update(mp: MpClient, camera: THREE.Camera, width: number, height: number, present: boolean, frameAt: number): void {
    // The frame's own time, not whenever this code runs (physics before it varies by milliseconds = centimetres).
    const now = mp.clock.serverTime(frameAt);
    const local = performance.now();
    const synced = mp.clock.synced;
    this.solid = [];
    this.present = [];
    this.wakes = [];
    this.map = [];
    const seen = new Set<number>();
    for (const r of mp.roster) {
      if (r.slot === mp.you) continue;
      const feed = mp.cars.get(r.slot);
      const got = synced && feed ? sampleFeed(feed, now) : null;
      if (!feed || !got) continue;
      const { t, sample } = got;
      seen.add(r.slot);
      const car = this.cars.get(r.slot) ?? this.add(r.slot);
      const hidden = silent(feed, local);
      car.view.group.visible = !hidden;
      if (hidden) { car.tag.style.display = 'none'; continue; }
      const { pose, pos, ghost, away, touchable } = car.track.place(feed, got, local, present);
      this.setGhost(car, ghost && present);
      toCarState(sample, car.state, t / 1000);
      car.state.pos = pos;
      car.state.rot = pose.rot;
      car.view.update(car.state);
      const other = { pos: { ...car.state.pos }, rot: { ...pose.rot }, vel: { ...pose.vel } };
      if (!ghost) this.present.push(other);
      if (touchable) this.solid.push(other);
      if (!away) this.wakes.push({ ...other, slot: r.slot });
      this.map.push({ slot: r.slot, name: r.name, x: pose.pos.x, z: pose.pos.z, color: slotColor(r.slot) });
      const debug = NET_DEBUG ? ` · ${feed.source} sw${feed.switches} · fix ${car.track.smoother.lastCorrection.toFixed(2)} m · +${Math.round(sample.extrapolatedMs)} ms` : '';
      this.placeTag(car, r.name + debug, slotColor(r.slot), sample.stale, camera, width, height);
    }
    for (const [slot, car] of this.cars) if (!seen.has(slot)) this.remove(slot, car);
  }

  /** Remote cars that can be hit right now (contact rooms: not ghosted, position trusted), as last drawn. */
  get contactCars(): OtherCar[] { return this.solid.map((o) => ({ pos: { ...o.pos }, rot: { ...o.rot }, vel: o.vel })); }

  /** Remote cars drawn solid (not ghosted), whether or not touchable this frame. */
  get solidCars(): OtherCar[] { return this.present; }

  /** Remote cars to slipstream: on track and up to date, contact or not. */
  get wakeCars(): readonly (OtherCar & { slot: number })[] { return this.wakes; }

  /** Other players for the minimap, as drawn this frame. */
  get mapCars() { return this.map; }

  /** A drawn car's state this frame (for following it with the camera), or null when it is not on screen. */
  stateOf(slot: number): CarState | null {
    const car = this.cars.get(slot);
    return car?.view.group.visible ? car.state : null;
  }

  /** Ghost cars are see-through: they pass through you and you through them. */
  private setGhost(car: Remote, on: boolean): void {
    if (car.ghost === on) return;
    car.ghost = on;
    if (!car.materials.length) {
      car.view.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
        for (const m of mats) if (!car.materials.some((x) => x.m === m)) car.materials.push({ m, opacity: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite });
      });
    }
    for (const x of car.materials) {
      x.m.transparent = on || x.transparent;
      x.m.opacity = on ? x.opacity * 0.35 : x.opacity;
      x.m.depthWrite = on ? false : x.depthWrite;
      x.m.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const [slot, car] of this.cars) this.remove(slot, car);
    this.tags.remove();
  }

  get count(): number { return [...this.cars.values()].filter((c) => c.view.group.visible).length; }

  private add(slot: number): Remote {
    const view = createCarMesh(this.params, liveryForSlot(slot));
    view.setCockpitView(false);
    this.scene.add(view.group);
    const tag = document.createElement('div');
    tag.className = 'mp-tag';
    this.tags.appendChild(tag);
    const car: Remote = { view, tag, state: blankState(), track: new RemoteTrack(this.ground), ghost: false, materials: [] };
    this.cars.set(slot, car);
    return car;
  }

  private remove(slot: number, car: Remote): void {
    this.scene.remove(car.view.group);
    car.view.dispose();
    car.tag.remove();
    this.cars.delete(slot);
  }

  private placeTag(car: Remote, name: string, color: string, stale: boolean, camera: THREE.Camera, width: number, height: number): void {
    if (!placeTag(car.tag, car.view.group.position, name, camera, width, height, this.v, 1)) return;
    car.tag.style.borderColor = color;
    car.tag.classList.toggle('stale', stale);
  }
}

/**
 * Puts a name tag over a car at `p` when it is in front of the camera and within 400 m (`minDist` m away at least);
 * returns whether it is shown. `v`: scratch vector; `label`: the element holding the name.
 */
export function placeTag(tag: HTMLElement, p: THREE.Vector3, name: string | null, camera: THREE.Camera, width: number, height: number, v: THREE.Vector3, maxOpacity: number, minDist = 0): boolean {
  // Behind the camera a projected point flips onto the screen: only tag cars in front (camera looks down -z).
  const ahead = v.set(p.x, p.y + 1.6, p.z).applyMatrix4(camera.matrixWorldInverse).z < -0.5;
  v.set(p.x, p.y + 1.6, p.z).project(camera);
  const dist = camera.position.distanceTo(p);
  const on = ahead && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 && dist < 400 && dist > minDist;
  tag.style.display = on ? '' : 'none';
  if (!on) return false;
  if (name !== null) { // null: the tag has its own content
    if (!('noI18n' in tag.dataset)) tag.dataset.noI18n = ''; // a player's name, never translated
    if (tag.textContent !== name) tag.textContent = name;
  }
  tag.style.transform = `translate(${((v.x + 1) / 2) * width}px, ${((1 - v.y) / 2) * height}px) translate(-50%, -100%)`;
  tag.style.opacity = String(Math.max(0.35, Math.min(maxOpacity, 1.4 - dist / 300)));
  return true;
}

const wheel = (): WheelState => ({
  omega: 0, spin: 0, compression: 0, load: 0, kappa: 0, alpha: 0, fx: 0, fy: 0, contact: true, absScale: 1, surface: 'tarmac',
  sink: 0, vx: 0, slide: 0, grip: 1, dragX: 0, dragY: 0, tempSurface: 90, tempBulk: 90, peakScale: 1,
});

export function blankState(): CarState {
  return {
    time: 0, pos: { x: 0, y: 0, z: 0 }, rot: { x: 0, y: 0, z: 0, w: 1 }, vel: { x: 0, y: 0, z: 0 }, angVel: { x: 0, y: 0, z: 0 },
    wheels: [wheel(), wheel(), wheel(), wheel()], steer: 0, gear: 1, reverseHold: 0, rpm: 0, soc: 0, lapRecharge: 0, lapDistance: 0,
    mgukPower: 0, aeroBlend: 0, rideHeight: 0.06, floorFactor: 1, tcScale: 1, throttleApplied: 0, brakeApplied: 0,
    gForce: { x: 0, y: 1, z: 0 }, shiftCooldown: 0, engineBrake: 0, ebFill: 0,
  };
}

/** Fills the fields the car model reads; the rest stay at neutral values. */
function toCarState(s: Sampled, out: CarState, time: number): void {
  const dt = Math.max(0, time - out.time);
  out.time = time;
  out.pos = s.pos;
  out.rot = s.rot;
  out.vel = s.vel;
  out.steer = s.steer;
  out.gear = s.gear;
  out.rpm = s.rpm;
  out.aeroBlend = s.aeroBlend;
  out.throttleApplied = s.throttle;
  out.brakeApplied = s.flags & CarFlag.Brake ? Math.max(s.brake, 0.3) : s.brake;
  s.wheels.forEach((w, i) => {
    const o = out.wheels[i];
    o.omega = w.omega;
    o.spin += w.omega * Math.min(dt, 0.1);
    o.compression = w.compression;
    o.load = 4000;
  });
}
