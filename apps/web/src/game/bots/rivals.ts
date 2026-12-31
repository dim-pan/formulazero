// Draws the computer-driven rivals from their simulated state, with its battery over each.
import * as THREE from 'three';
import type { CarState } from '@fz/sim/car';
import type { CarParams } from '@fz/sim/params';
import type { Racer } from '@fz/sim/race/botRace';
import { createCarMesh, type CarView } from '../carMesh';
import { liveryForSlot } from '../car/liveries';
import { placeTag } from '../multiplayer/remoteCars';
import { Baked, movers } from './bake';

const GHOST = 0.35; // how visible a rival is that nobody can touch
const TAG_FAR = 0.85;
const SPECK = 0.002; // a part smaller than this share of the distance is about a pixel, and is left out
const QUIET = 12; // frames after the last downloaded part before the model is joined up (bake.ts)
const RECHECK = 120; // frames between looks for parts that move after all
const RANGES = [2.5, 4, 6, 10, 16, 26, 42, 70, 110, 180]; // m, where the choice is made again

/** The battery that shows over a rival (null: nothing). */
export type Shows = { charge: number; boosting: boolean; spent: boolean } | null;

interface Drawn { view: CarView; tag: HTMLElement; said: string; faded: boolean; range: number; frames: number; baked: Baked | null; moving: Set<THREE.Object3D>; mats: { m: THREE.Material; opacity: number; transparent: boolean; depthWrite: boolean }[] }

/** How a battery bar looks: running low, or being spent on an attack. */
export const chargeClass = (b: { boosting: boolean; spent: boolean }): string => `charge${b.spent ? ' low' : ''}${b.boosting ? ' boost' : ''}`;

const FLEX = 9; // poses
/** The racer in some other pose, a moment on: turning, braking, on its springs. */
function flex(s: CarState, k: number): CarState {
  const way = k % 2 ? 1 : -1, some = (k + 1) / FLEX;
  return {
    ...s, time: s.time + k * 0.05, steer: way * 0.1 * some, aeroBlend: some, brakeApplied: k % 3 === 0 ? some : 0, throttleApplied: k % 3 === 0 ? 0 : some, vel: { x: 30 + 5 * k, y: 0, z: way * 4 * some },
    wheels: s.wheels.map((w, i) => ({ ...w, compression: 0.01 * some * (i + 1), spin: k * 0.7, omega: 20 + 10 * k, contact: true })) as CarState['wheels'],
  };
}

export class Rivals {
  private readonly drawn: Drawn[];
  private readonly tags = document.createElement('div');
  private readonly v = new THREE.Vector3();
  private readonly shapes = new Map<string, THREE.BufferGeometry>();

  constructor(private scene: THREE.Scene, params: CarParams, hud: HTMLElement, count: number) {
    this.tags.className = 'mp-tags';
    hud.appendChild(this.tags);
    this.drawn = Array.from({ length: count }, (_, i) => {
      const view = createCarMesh(params, liveryForSlot(i + 1)), tag = document.createElement('div');
      view.setCockpitView(false);
      view.inside = false;
      scene.add(view.group);
      tag.className = 'mp-tag charge';
      this.tags.appendChild(tag);
      const d: Drawn = { view, tag, said: '', faded: false, range: -1, frames: 0, baked: null, moving: new Set(), mats: [] };
      view.onPart(() => { this.apart(d); d.moving.clear(); if (d.faded) { this.fade(d, false); } d.mats = []; }); // downloaded parts join the model later
      return d;
    });
  }

  /** `racers`: the rivals; `lead`: seconds their physics is behind the moment being drawn. */
  update(racers: readonly Racer[], lead: number, camera: THREE.Camera, width: number, height: number, shows: (r: Racer) => Shows): void {
    let busy = false; // one model joined up a frame at most
    racers.forEach((r, i) => {
      const d = this.drawn[i], S = r.car.state;
      const shown: CarState = { ...S, pos: { x: S.pos.x + S.vel.x * lead, y: S.pos.y + S.vel.y * lead, z: S.pos.z + S.vel.z * lead } };
      d.view.update(shown);
      if (!busy && !d.faded) busy = this.bake(d, shown);
      this.fade(d, r.ghost);
      this.trim(d, camera);
      d.baked?.follow();
      if (!placeTag(d.tag, d.view.group.position, null, camera, width, height, this.v, TAG_FAR, 3)) return;
      const b = shows(r), said = b ? `${chargeClass(b)} ${b.charge.toFixed(2)}` : '';
      if (said === d.said) return;
      d.said = said;
      d.tag.className = `mp-tag ${b ? chargeClass(b) : 'hidden'}`;
      if (b) d.tag.style.setProperty('--c', b.charge.toFixed(2));
    });
  }

  /** Joins the model up once all of it is there. True when it did some work. */
  private bake(d: Drawn, now: CarState): boolean {
    d.frames++;
    if (d.baked) {
      const strays = d.frames % RECHECK === 0 ? d.baked.strays() : [];
      if (!strays.length) return false;
      this.apart(d);
      strays.forEach((o) => d.moving.add(o));
    } else if (d.frames < QUIET) return false;
    // Everything that moves while driving is moved: the steering, the wheels, the wings.
    for (const o of movers(d.view.group, (k) => d.view.update(flex(now, k)), FLEX)) d.moving.add(o);
    d.view.update(now);
    d.baked = new Baked(d.view.group, d.moving, this.shapes);
    return true;
  }

  private apart(d: Drawn): void {
    d.baked?.undo();
    d.baked = null;
    d.range = -1;
    d.frames = 0;
  }

  /** Leaves out what is too small to see from here. By layers, as the model itself uses `visible`. */
  private trim(d: Drawn, camera: THREE.Camera): void {
    if (!d.baked) return;
    const dist = camera.position.distanceTo(d.view.group.position), range = RANGES.filter((x) => dist > x).length;
    if (range === d.range) return;
    d.range = range;
    const least = range ? RANGES[range - 1] * SPECK : 0;
    for (const { mesh, r } of d.baked.parts) if (r < least) mesh.layers.disableAll(); else mesh.layers.enable(0);
  }

  private fade(d: Drawn, on: boolean): void {
    if (d.faded === on) return;
    d.faded = on;
    if (!d.mats.length) d.view.group.traverse((o) => {
      const own = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      for (const m of Array.isArray(own) ? own : own ? [own] : []) if (!d.mats.some((x) => x.m === m)) d.mats.push({ m, opacity: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite });
    });
    for (const x of d.mats) {
      x.m.transparent = on || x.transparent;
      x.m.opacity = on ? x.opacity * GHOST : x.opacity;
      x.m.depthWrite = on ? false : x.depthWrite;
      x.m.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const d of this.drawn) { this.apart(d); this.scene.remove(d.view.group); d.view.dispose(); }
    for (const shape of this.shapes.values()) shape.dispose();
    this.tags.remove();
  }
}
