// Trailer cameras (dev only, ?trailer=1): broadcast-style lenses and rigs with an auto-cutting director.
// Loaded on demand, so normal play never pays for it. Lenses are full-frame equivalents (24 mm sensor height).
import * as THREE from 'three';
import type { CarState } from '@fz/sim/car';
import type { TrackGround } from '@fz/sim/track/ground';
import type { RaceDriver } from '@fz/sim/track/raceDriver';
import { parseTreesBin } from '../track/dressing/trees';
import { SPECIES } from '../track/dressing/treeGen';

export type ShotKind = 'tele' | 'kerb' | 'pass' | 'heli' | 'drone' | 'arm' | 'tcam' | 'wing' | 'cockpit';

const SHOTS: { kind: ShotKind; label: string }[] = [
  { kind: 'tele', label: 'Trackside telephoto' },
  { kind: 'kerb', label: 'Kerb cam' },
  { kind: 'pass', label: 'Corner exit pass-by' },
  { kind: 'heli', label: 'Helicopter' },
  { kind: 'drone', label: 'Drone chase' },
  { kind: 'arm', label: 'Tracking arm' },
  { kind: 'tcam', label: 'Onboard T-cam' },
  { kind: 'wing', label: 'Front wing' },
  { kind: 'cockpit', label: 'Driver POV' },
];
const ONBOARD = new Set<ShotKind>(['tcam', 'wing', 'cockpit']);

/** Vertical FOV in degrees for a full-frame focal length in mm. */
export const fovOf = (mm: number) => (2 * Math.atan(12 / mm) * 180) / Math.PI;

interface Shot { s0: number; kind: ShotKind; anchor: number; side: number; at?: THREE.Vector3 }
const STATIC = new Set<ShotKind>(['tele', 'kerb', 'pass']);

const UP = new THREE.Vector3(0, 1, 0);
const NECK_OFFSET = new THREE.Vector3(-0.09, -0.12, 0); // neck pivot from the eyes, car frame
const wrap = (x: number, L: number) => ((x % L) + L) % L;
// Smooth pseudo-random wobble in -1..1 from a few incommensurate sines.
const wobble = (t: number, f: number, seed: number) =>
  (Math.sin(t * f * 6.283 + seed) + 0.6 * Math.sin(t * f * 2.31 * 6.283 + seed * 1.7) + 0.3 * Math.sin(t * f * 5.13 * 6.283 + seed * 2.9)) / 1.9;

export class TrailerCams {
  /** Camera the director drives; copied onto the game camera each frame. */
  readonly camera = new THREE.PerspectiveCamera(40, 1, 0.05, 12000);
  auto = true;
  kind: ShotKind = 'tele';
  /** Current focal length, mm (shown on the panel). */
  mm = 35;
  private shots: Shot[];
  private shotIndex = -1;
  private shot: Shot = { s0: 0, kind: 'tele', anchor: 0, side: 1 };
  private fixed = new THREE.Vector3();
  private rigPos = new THREE.Vector3();
  private aim = new THREE.Vector3();
  private aimVel = new THREE.Vector3();
  private fresh = true;
  private time = 0;
  private seed = 1;
  private panel: HTMLElement;
  private uiHidden = false;
  private carQ = new THREE.Quaternion();
  private head = new THREE.Vector3();
  private headYaw = 0; private headPitch = 0; private headYawV = 0; private headPitchV = 0;
  private glance = { until: 0, next: 4, yaw: 0, pitch: 0, n: 0 };
  /** Driver's eye in the car frame, from the car model. */
  cockpitEye = new THREE.Vector3(0.45, 0.49, 0);

  private ray = new THREE.Raycaster();

  /** occluders: fences, walls and boards that a static camera must see past (trees are too slow to test). */
  constructor(private ground: TrackGround, private driver: RaceDriver, private occluders: THREE.Object3D[] = []) {
    this.shots = this.plan();
    this.panel = this.buildPanel();
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Digit0') this.setAuto();
      const k = /^Digit([1-9])$/.exec(e.code);
      if (k) this.pick(SHOTS[Number(k[1]) - 1].kind);
      if (e.code === 'KeyU') this.toggleUi();
    });
  }

  /** Loads the tree crowns, then places every static camera once, so cuts never stall. */
  async prepare() {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}track/${this.ground.data.id}/trees.bin`);
      if (res.ok) this.indexTrees(parseTreesBin(await res.arrayBuffer()));
    } catch { /* no trees: fences and walls only */ }
    const L = this.ground.length;
    this.shots.forEach((sh, k) => {
      if (!STATIC.has(sh.kind)) return;
      const end = sh.s0 + wrap(this.shots[(k + 1) % this.shots.length].s0 - sh.s0, L);
      sh.at = this.spot(sh, end);
      // Still hidden at the start (trees along a straight): open the shot once the car comes into view.
      const room = end - sh.s0 - 120;
      for (let d = 0; d < room && (this.blocked(sh.at, this.linePoint(sh.s0)) || this.blocked(sh.at, this.linePoint(sh.s0 + 15))); d += 10) {
        sh.s0 = wrap(sh.s0 + 10, L);
      }
    });
  }

  // Tree crowns as vertical cylinders (base, top, radius) in a 20 m grid, for line-of-sight tests.
  private crowns = new Map<number, number[]>();
  private static CELL = 20;
  private indexTrees(t: ReturnType<typeof parseTreesBin>) {
    for (let i = 0; i < t.x.length; i++) {
      const sp = SPECIES[t.sp[i]] ?? SPECIES[0];
      const scale = t.sp[i] === 5 ? 0.55 + (t.size[i] / 255) * 0.8 : 0.75 + (t.size[i] / 255) * 0.5; // as trees.ts
      const y0 = this.ground.height(t.x[i], t.z[i]);
      const key = this.cellKey(Math.floor(t.x[i] / TrailerCams.CELL), Math.floor(t.z[i] / TrailerCams.CELL));
      const list = this.crowns.get(key) ?? [];
      list.push(t.x[i], t.z[i], y0 + sp.height * sp.bole * scale, y0 + sp.height * scale, sp.crownR * scale);
      this.crowns.set(key, list);
    }
  }
  private cellKey(cx: number, cz: number) { return (cx + 5000) * 10000 + (cz + 5000); }

  /** True if a tree crown (or its trunk) stands between two points. */
  private treeBlocks(a: THREE.Vector3, b: THREE.Vector3): boolean {
    const C = TrailerCams.CELL, dx = b.x - a.x, dz = b.z - a.z, len2 = dx * dx + dz * dz;
    const seen = new Set<number>();
    const steps = Math.ceil(Math.sqrt(len2) / (C / 2)) + 1;
    for (let k = 0; k <= steps; k++) {
      const px = a.x + (dx * k) / steps, pz = a.z + (dz * k) / steps;
      const cx = Math.floor(px / C), cz = Math.floor(pz / C);
      for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
        const key = this.cellKey(cx + ox, cz + oz);
        if (seen.has(key)) continue;
        seen.add(key);
        const list = this.crowns.get(key);
        if (!list) continue;
        for (let i = 0; i < list.length; i += 5) {
          const tx = list[i], tz = list[i + 1], base = list[i + 2], top = list[i + 3], r = list[i + 4];
          const u = Math.max(0, Math.min(1, ((tx - a.x) * dx + (tz - a.z) * dz) / Math.max(len2, 1e-6)));
          const d = Math.hypot(a.x + dx * u - tx, a.z + dz * u - tz);
          const y = a.y + (b.y - a.y) * u;
          if (d < r * 1.3 + 1 && y > base - 1.5 && y < top + 1) return true; // crown, padded for leaf cards
          if (d < 0.6 && y < base) return true; // trunk
        }
      }
    }
    return false;
  }

  /** True while the shot is an onboard one (for the cockpit model and engine sound). */
  get onboard(): boolean { return ONBOARD.has(this.kind); }

  setAuto() { this.auto = true; this.shotIndex = -1; this.refreshPanel(); }

  pick(kind: ShotKind) {
    this.auto = false;
    this.kind = kind;
    this.shot = { s0: 0, kind, anchor: NaN, side: 1 }; // anchored ahead of the car on the next update
    this.fresh = true;
    this.refreshPanel();
  }

  toggleUi() {
    this.uiHidden = !this.uiHidden;
    const hud = document.getElementById('hud');
    if (hud) hud.style.visibility = this.uiHidden ? 'hidden' : '';
    this.panel.style.visibility = this.uiHidden ? 'hidden' : '';
  }

  // Shot list for a lap from the speed plan: telephoto into each braking zone, a kerb or onboard shot
  // through the apex, a pass-by on the exit, and chase or onboard cameras down the straights.
  private plan(): Shot[] {
    const g = this.ground, n = g.n, step = g.data.step;
    const v = (i: number) => this.driver.target(wrap(i, n) * step);
    const win = Math.round(150 / step);
    const apexes: number[] = [];
    for (let i = 0; i < n; i++) {
      if (v(i) > 75) continue;
      let min = true;
      for (let k = -win; k <= win && min; k++) if (k && v(i + k) < v(i)) min = false;
      if (min && (!apexes.length || i - apexes[apexes.length - 1] > win)) apexes.push(i);
    }
    // Chicanes: apexes close together share one approach and one exit.
    const groups: number[][] = [];
    for (const a of apexes) {
      const last = groups[groups.length - 1];
      if (last && (a - last[last.length - 1]) * step < 220) last.push(a); else groups.push([a]);
    }
    if (groups.length > 1 && (groups[0][0] + n - groups[groups.length - 1].slice(-1)[0]) * step < 220) {
      groups[0] = [...groups.pop()!, ...groups[0]];
    }
    const shots: Shot[] = [];
    const straights: ShotKind[] = ['heli', 'cockpit', 'arm', 'tcam', 'drone', 'wing', 'cockpit', 'arm'];
    groups.forEach((grp, gi) => {
      const first = grp[0], last = grp[grp.length - 1];
      // Braking point: walk back while the speed keeps rising (looking 20 m ahead to skip chicane wiggles).
      let brake = first;
      const ahead = Math.round(20 / step);
      const higherBefore = (i: number) => { for (let k = 1; k <= ahead; k++) if (v(i - k) > v(i)) return true; return false; };
      while (higherBefore(brake) && (first - brake) * step < 900) brake--;
      const exit = last + Math.round(140 / step); // the car is past the pass-by camera
      const inside = (i: number) => Math.sign(this.driver.offset[wrap(i, n)]) || 1;
      const s = (i: number) => wrap(i, n) * step;
      shots.push({ s0: s(brake - Math.round(260 / step)), kind: 'tele', anchor: s(first - Math.round(40 / step)), side: -inside(first) });
      shots.push({ s0: s(Math.round(brake + 0.6 * (first - brake))), kind: (['kerb', 'cockpit', 'kerb', 'tcam'] as const)[gi % 4], anchor: s(first), side: inside(first) });
      shots.push({ s0: s(last + Math.round(10 / step)), kind: 'pass', anchor: s(last + Math.round(70 / step)), side: -inside(last) });
      // Straight to the next braking zone: one or two chase / onboard shots.
      const next = groups[(gi + 1) % groups.length][0];
      const gap = wrap(next - exit, n) * step;
      const k0 = straights[gi % straights.length], k1 = straights[(gi + 3) % straights.length];
      shots.push({ s0: s(exit), kind: k0, anchor: 0, side: gi % 2 ? 1 : -1 });
      if (gap > 1400) shots.push({ s0: s(exit + Math.round(gap / 2 / step)), kind: k1, anchor: 0, side: gi % 2 ? -1 : 1 });
    });
    shots.sort((a, b) => a.s0 - b.s0);
    const kept: Shot[] = [];
    for (const sh of shots) if (!kept.length || sh.s0 - kept[kept.length - 1].s0 > 40) kept.push(sh); // no flash cuts
    return kept;
  }

  /** Static camera spot for a shot: the first candidate near the preferred one with a clear view of the car's path. */
  /** The racing line at lap distance s, at car height. */
  private linePoint(s: number): THREE.Vector3 {
    const g = this.ground, i = Math.round(wrap(s, g.length) / g.data.step) % g.n;
    return new THREE.Vector3(this.driver.lx[i], g.height(this.driver.lx[i], this.driver.lz[i]) + 0.5, this.driver.lz[i]);
  }

  /** Static camera spot for a shot: the first candidate with a clear view of the car's path until `end`. */
  private spot(sh: Shot, end = sh.anchor + 40): THREE.Vector3 {
    const L = this.ground.length;
    // Every 25 m of the car's path while the shot is live, relative to the anchor.
    const span = (from: number, to: number) => {
      const out: number[] = [];
      for (let d = from; d <= to; d += 25) out.push(d - sh.anchor);
      return out;
    };
    const anchor = sh.s0 + wrap(sh.anchor - sh.s0, L); // unwrapped past s0
    const live = span(sh.s0, Math.min(end, anchor + 60)).map((o) => o + sh.anchor - anchor);
    // Telephoto: past the turn-in on the outside, looking head-on back up the braking zone, above the fences.
    if (sh.kind === 'tele') return this.place(wrap(sh.anchor + 70, L), sh.side, [18, 8, 30, 45], [8, 12, 18], live, sh.anchor);
    if (sh.kind === 'kerb') return this.place(sh.anchor, sh.side, [0.6], [0.25, 0.5], live, sh.anchor);
    return this.place(sh.anchor, sh.side, [3, 6], [1.3, 2.5], live, sh.anchor); // pass-by
  }

  /**
   * Camera `gap` metres beyond the road edge (kerb included) on `side`, h above the ground, near lap distance s.
   * A spot must sit in the run-off of this stretch (off the road, inside the walls, not nearer another part of the
   * lap: chicanes double back) and see the racing line at `look` metres from `ref` past the fences and walls.
   */
  private place(s: number, side: number, gaps: number[], heights: number[], look: number[], ref: number): THREE.Vector3 {
    const g = this.ground, D = g.data, L = g.length;
    const targets = look.map((o) => {
      const i = Math.round(wrap(ref + o, L) / D.step) % g.n;
      return new THREE.Vector3(this.driver.lx[i], g.height(this.driver.lx[i], this.driver.lz[i]) + 0.5, this.driver.lz[i]);
    });
    let best: THREE.Vector3 | null = null, bestBlocked = Infinity;
    for (const sd of [side, -side]) {
      for (const shift of [0, -15, 15, -30, 30, -50, 50, -80]) {
        for (const gap of gaps) {
          const si = wrap(s + shift, L), j = Math.round(si / D.step) % g.n;
          const edge = D.halfWidth[j] + (sd > 0 ? D.kerbR[j] : D.kerbL[j]);
          const d = sd * (edge + gap);
          const p = g.poseAt(si);
          const x = p.x - Math.sin(p.heading) * d, z = p.z + Math.cos(p.heading) * d; // right of the heading
          const tp = g.locate(x, z);
          if (!tp) continue;
          const ds = Math.abs(wrap(tp.s - si + L / 2, L) - L / 2);
          const wall = sd > 0 ? D.wallR[tp.j] : D.wallL[tp.j];
          if (ds > 8 || Math.abs(tp.d) > wall - 1 || Math.abs(tp.d) < D.halfWidth[tp.j] + 0.2) continue;
          for (const h of heights) {
            const at = new THREE.Vector3(x, g.height(x, z) + h, z);
            // Cheap tree test first; raycast the fences only for spots that can still win.
            let blocked = 0;
            for (const t of targets) if (this.treeBlocks(at, t)) blocked++;
            if (blocked >= bestBlocked) continue;
            for (const t of targets) if (!this.treeBlocks(at, t) && this.wallBlocks(at, t) && ++blocked >= bestBlocked) break;
            if (blocked < bestBlocked) { best = at; bestBlocked = blocked; }
            if (!blocked) return at;
          }
        }
      }
    }
    if (best) return best;
    const p = g.poseAt(s);
    return new THREE.Vector3(p.x, p.y + 6, p.z); // fallback: above the centreline
  }

  private blocked(from: THREE.Vector3, to: THREE.Vector3): boolean {
    return this.treeBlocks(from, to) || this.wallBlocks(from, to);
  }

  private wallBlocks(from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (!this.occluders.length) return false;
    const dir = to.clone().sub(from);
    const dist = dir.length();
    this.ray.set(from, dir.divideScalar(dist));
    this.ray.near = 0.2;
    this.ray.far = dist - 1;
    return this.ray.intersectObjects(this.occluders, false).length > 0;
  }

  private startShot(sh: Shot, carS: number) {
    const D = this.ground.data, L = this.ground.length;
    if (Number.isNaN(sh.anchor)) {
      // Manual pick: put a static camera ahead of the car, outside the next bend.
      const ahead = wrap(carS + (sh.kind === 'tele' ? 260 : 120), L);
      sh.anchor = ahead;
      sh.side = -(Math.sign(this.driver.offset[Math.round(ahead / D.step) % this.ground.n]) || 1);
    }
    if (STATIC.has(sh.kind)) this.fixed.copy(sh.at ?? this.spot(sh));
    this.shot = sh;
    this.kind = sh.kind;
    this.fresh = true;
    this.seed = 1 + Math.random() * 100;
    this.refreshPanel();
  }

  update(s: CarState, dt: number) {
    this.time += dt;
    const L = this.ground.length;
    const here = this.ground.locate(s.pos.x, s.pos.z);
    const carS = here ? here.s : 0;
    if (this.auto) {
      let i = this.shots.length - 1;
      for (let k = 0; k < this.shots.length; k++) if (this.shots[k].s0 <= carS) i = k;
      if (i !== this.shotIndex) { this.shotIndex = i; this.startShot({ ...this.shots[i] }, carS); }
    } else if (Number.isNaN(this.shot.anchor)) this.startShot(this.shot, carS);
    else if (['tele', 'kerb', 'pass'].includes(this.kind) && wrap(carS - this.shot.anchor, L) > 150 && wrap(carS - this.shot.anchor, L) < L / 2) {
      this.startShot({ ...this.shot, anchor: NaN, at: undefined }, carS); // car has gone by: set up the next one
    }

    const cam = this.camera;
    const car = new THREE.Vector3(s.pos.x, s.pos.y + 0.35, s.pos.z);
    const vel = new THREE.Vector3(s.vel.x, s.vel.y, s.vel.z);
    const speed = vel.length();
    this.carQ.set(s.rot.x, s.rot.y, s.rot.z, s.rot.w);
    const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(this.carQ);
    const pose = this.ground.poseAt(carS);
    const tfwd = new THREE.Vector3(Math.cos(pose.heading), 0, Math.sin(pose.heading));
    const tright = new THREE.Vector3(-tfwd.z, 0, tfwd.x);
    const t = this.time, seed = this.seed;
    let shake = 0, shakeF = 1, roll = 0;
    cam.up.copy(UP);

    // Operator framing: a critically damped follow of the car, so the car leads the pan slightly.
    const follow = (omega: number, lead: number) => {
      const goal = car.clone().addScaledVector(vel, lead + 2 / omega); // a damped spring trails a moving goal by 2v/omega
      if (this.fresh) { this.aim.copy(goal).addScaledVector(vel, -2 / omega); this.aimVel.copy(vel); } // start in step
      const acc = goal.sub(this.aim).multiplyScalar(omega * omega).addScaledVector(this.aimVel, -2 * omega);
      this.aimVel.addScaledVector(acc, dt);
      this.aim.addScaledVector(this.aimVel, dt);
      return this.aim;
    };
    const chase = (goal: THREE.Vector3, omega: number) => {
      goal.addScaledVector(vel, 1 / omega); // a first-order lag trails by v/omega
      if (this.fresh) this.rigPos.copy(goal).addScaledVector(vel, -1 / omega);
      else this.rigPos.lerp(goal, 1 - Math.exp(-dt * omega));
      return this.rigPos;
    };

    switch (this.kind) {
      case 'tele': {
        cam.position.copy(this.fixed);
        cam.lookAt(follow(9, 0.04));
        // Zoom rides the distance to frame a 7 m tall window around the car.
        const dist = cam.position.distanceTo(car);
        const want = THREE.MathUtils.clamp((24 * dist) / 7, 200, 600);
        this.mm = this.fresh ? want : this.mm + (want - this.mm) * (1 - Math.exp(-dt * 2));
        break;
      }
      case 'kerb': {
        cam.position.copy(this.fixed);
        cam.lookAt(follow(7, 0.02));
        this.mm = 16;
        break;
      }
      case 'pass': {
        cam.position.copy(this.fixed);
        cam.lookAt(follow(5.5, 0.0)); // a human whip-pan lags the car as it flashes by
        this.mm = 35;
        break;
      }
      case 'heli': {
        const goal = car.clone().addScaledVector(tfwd, -55).addScaledVector(tright, this.shot.side * 30).add(new THREE.Vector3(0, 42, 0));
        cam.position.copy(chase(goal, 1.2));
        cam.lookAt(follow(4, 0.02));
        this.mm = 85;
        break;
      }
      case 'drone': {
        const goal = car.clone().addScaledVector(tfwd, -13).add(new THREE.Vector3(0, 4.5, 0));
        cam.position.copy(chase(goal, 3.5));
        cam.lookAt(follow(6, 0.04));
        roll = THREE.MathUtils.clamp(-s.gForce.z * 0.035, -0.18, 0.18); // banks into the corner
        this.mm = 24;
        break;
      }
      case 'arm': {
        const goal = car.clone().addScaledVector(tfwd, 2.5).addScaledVector(tright, this.shot.side * 6).add(new THREE.Vector3(0, 0.7, 0));
        cam.position.copy(chase(goal, 6));
        cam.lookAt(follow(10, 0.0).clone().addScaledVector(tfwd, 0.8));
        this.mm = 28;
        break;
      }
      case 'cockpit': {
        // Driver's eye, the head pushed a little by g-forces (as the game's cockpit camera).
        const target = new THREE.Vector3(-s.gForce.x * 0.006, -(s.gForce.y - 1) * 0.004, -s.gForce.z * 0.008).clampLength(0, 0.05);
        this.head.lerp(target, this.fresh ? 1 : 1 - Math.exp(-dt * 4));
        const [yaw, pitch] = this.lookAround(s, carS, speed, fwd, dt);
        // Turn the head about the neck (behind and below the eyes), so the eyes swing as a real head does.
        const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, pitch, 'YZX'));
        const neck = this.cockpitEye.clone().add(NECK_OFFSET);
        const eye = this.cockpitEye.clone().add(this.head).sub(neck).applyQuaternion(turn).add(neck);
        const car = new THREE.Vector3(s.pos.x, s.pos.y, s.pos.z);
        cam.position.copy(eye).applyQuaternion(this.carQ).add(car);
        cam.up.copy(UP).applyQuaternion(turn).applyQuaternion(this.carQ);
        const dir = new THREE.Vector3(20, -0.55, 0).applyQuaternion(turn).applyQuaternion(this.carQ);
        cam.lookAt(cam.position.clone().add(dir));
        this.mm = 18;
        break;
      }
      case 'tcam':
      case 'wing': {
        const local = this.kind === 'tcam' ? new THREE.Vector3(-0.005, 0.79, 0) : new THREE.Vector3(2.75, 0.32, 0.32);
        cam.position.copy(local.applyQuaternion(this.carQ).add(new THREE.Vector3(s.pos.x, s.pos.y, s.pos.z)));
        cam.up.copy(UP).applyQuaternion(this.carQ);
        const drop = this.kind === 'tcam' ? 0.25 : -0.4;
        cam.lookAt(cam.position.clone().addScaledVector(fwd, 20).add(new THREE.Vector3(0, drop, 0).applyQuaternion(this.carQ)));
        this.mm = this.kind === 'tcam' ? 22 : 14;
        // Only the T-cam shakes: engine and road buzz on a hard mount. Every other rig is stabilised.
        if (this.kind === 'tcam') { shake = 0.004 + 0.004 * Math.min(speed / 90, 1); shakeF = 28; }
        break;
      }
    }
    // Shake as a small rotation, sized to the lens.
    const fov = fovOf(this.mm);
    const amp = shake * THREE.MathUtils.degToRad(Math.min(fov, 40)) * 0.5;
    cam.rotateY(amp * wobble(t, shakeF, seed));
    cam.rotateX(amp * wobble(t, shakeF * 1.13, seed + 3));
    if (roll) cam.rotateZ(roll);
    cam.fov = fov;
    this.fresh = false;
    if (Math.floor(t * 4) !== Math.floor((t - dt) * 4)) this.refreshPanel();
  }

  /**
   * Where the driver looks (yaw + left, pitch + up, rad): into the corner ahead a moment before turning in,
   * dipping under braking, and on straights quick glances down at the wheel display and across at a mirror.
   */
  private lookAround(s: CarState, carS: number, speed: number, fwd: THREE.Vector3, dt: number): [number, number] {
    const carYaw = Math.atan2(fwd.z, fwd.x);
    const ahead = this.ground.poseAt(carS + 15 + speed * 0.9).heading;
    const turn = Math.atan2(Math.sin(ahead - carYaw), Math.cos(ahead - carYaw)); // + right
    let yaw = THREE.MathUtils.clamp(-turn * 0.4, -0.45, 0.45);
    let pitch = THREE.MathUtils.clamp(s.gForce.x * 0.012, -0.06, 0.02); // braking g tips the head down
    const g = this.glance, t = this.time;
    if (t > g.until && t > g.next && Math.abs(turn) < 0.06 && speed > 50) {
      // Alternate a look down at the dash with a mirror check, every 6 to 10 s.
      const mirror = g.n % 2 === 1;
      g.yaw = mirror ? (g.n % 4 === 1 ? 0.62 : -0.62) : 0.04;
      g.pitch = mirror ? -0.1 : -0.34;
      g.until = t + (mirror ? 0.55 : 0.75);
      g.next = g.until + 6 + ((g.n * 2.3) % 4);
      g.n++;
    }
    if (t < g.until) { yaw = g.yaw; pitch = g.pitch; }
    // Eyes and neck: quick but smooth (critically damped), like a real head movement.
    const k = 14, step = Math.min(dt, 0.05);
    if (this.fresh) { this.headYaw = yaw; this.headPitch = pitch; this.headYawV = this.headPitchV = 0; }
    this.headYawV += ((yaw - this.headYaw) * k * k - 2 * k * this.headYawV) * step;
    this.headPitchV += ((pitch - this.headPitch) * k * k - 2 * k * this.headPitchV) * step;
    this.headYaw += this.headYawV * step;
    this.headPitch += this.headPitchV * step;
    return [this.headYaw, this.headPitch];
  }

  /** Writes the trailer view onto the game camera. */
  apply(target: THREE.PerspectiveCamera) {
    target.position.copy(this.camera.position);
    target.quaternion.copy(this.camera.quaternion);
    target.up.copy(this.camera.up);
    target.fov = this.camera.fov;
    target.updateProjectionMatrix();
  }

  private buildPanel(): HTMLElement {
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:50;font:12px/1.5 system-ui,sans-serif;color:#fff;' +
      'background:rgba(0,0,0,0.55);border-radius:6px;padding:8px 10px;user-select:none;min-width:190px';
    document.body.appendChild(el);
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('[data-shot]') as HTMLElement | null;
      if (!b) return;
      if (b.dataset.shot === 'auto') this.setAuto(); else if (b.dataset.shot === 'ui') this.toggleUi(); else this.pick(b.dataset.shot as ShotKind);
    });
    return el;
  }

  private lastPanel = '';
  refreshPanel() {
    const row = (key: string, id: string, label: string, on: boolean) =>
      `<div data-shot="${id}" style="cursor:pointer;padding:1px 4px;border-radius:3px;${on ? 'background:#e10600' : ''}">` +
      `<b style="display:inline-block;width:14px;opacity:.7">${key}</b>${label}</div>`;
    const html = `<div style="font-weight:700;letter-spacing:.08em;margin-bottom:4px">TRAILER CAMS · ${Math.round(this.mm)} mm</div>` +
      row('0', 'auto', 'Auto director', this.auto) +
      SHOTS.map((s, i) => row(String(i + 1), s.kind, s.label, this.kind === s.kind)).join('') +
      row('U', 'ui', 'Hide all UI (U again to show)', false);
    if (html !== this.lastPanel) { this.panel.innerHTML = html; this.lastPanel = html; }
  }
}
