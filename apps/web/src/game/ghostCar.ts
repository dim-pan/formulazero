// Time trial ghost: a see-through car driving a leaderboard lap, matched to your lap time, with a name tag, its
// inputs in a panel and its braking points marked on the road.
import * as THREE from 'three';
import type { CarParams } from '@fz/sim/params';
import { createCarMesh, type CarView } from './carMesh';
import { blankState, placeTag } from './multiplayer/remoteCars';
import type { TrackGround } from '@fz/sim/track/ground';
import type { GhostPlayer } from './ghostTrace';
import { BrakeCompare } from './ghostInputs';
import { settleGhost } from './ghostGround';
import { GhostMarks } from './ghostMarks';
import { GhostReadout } from './ghostReadout';

const OPACITY = 0.3;
const DETAILS_KEY = 'fz.ghost.details';
const BRAKED_S = 6; // s a braking comparison stays up

export class GhostCar {
  private view: CarView | null = null; // built on the first pick
  private state = blankState();
  private tag = document.createElement('div');
  private readout = new GhostReadout(() => this.toggleDetails());
  private marks: GhostMarks | null;
  private compare = new BrakeCompare();
  private v = new THREE.Vector3();
  private player: GhostPlayer | null = null;
  /** Picked mid-lap: swaps in at the next start so the gap never jumps. */
  private next: { player: GhostPlayer; name: string } | null = null;
  private lastLap: number | null = null;
  private lapT: number | null = null; // your lap time, s
  /** The shown ghost has driven this lap from the line (not picked mid-lap). */
  private fromStart = false;
  name = '';
  /** Its inputs are out, not the map: the player's choice, kept in this browser. */
  private details = (() => { try { return localStorage.getItem(DETAILS_KEY) !== '0'; } catch { return true; } })();

  constructor(private scene: THREE.Scene, private params: CarParams, hud: HTMLElement, private ground?: TrackGround, private onDetails: (shown: boolean) => void = () => {}) {
    this.marks = ground ? new GhostMarks(scene, ground) : null;
    const tags = document.createElement('div');
    tags.className = 'mp-tags';
    this.tag.className = 'mp-tag ghost-tag';
    this.tag.style.display = 'none';
    tags.appendChild(this.tag);
    hud.appendChild(tags);
    this.readout.show(this.details);
    (hud.querySelector('.map-slot') ?? hud).appendChild(this.readout.el);
  }

  private build(): CarView {
    const view = createCarMesh(this.params);
    view.setCockpitView(false);
    view.group.visible = false;
    const seen = new Set<THREE.Material>();
    const fade = () => view.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.castShadow = false;
      const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const m of mats) if (!seen.has(m)) { seen.add(m); m.transparent = true; m.opacity *= OPACITY; m.depthWrite = false; m.needsUpdate = true; }
    });
    fade();
    view.onPart(fade); // the gloves and helmet arrive later with materials of their own
    this.scene.add(view.group);
    return view;
  }

  get active(): boolean { return !!(this.player ?? this.next); }

  /** The ghost's lap time (s) when it raced the lap under way from the line, else null (for analytics). */
  get racedLap(): number | null { return this.player && this.fromStart ? this.player.lap : null; }

  /** Drives `player` from the next lap start (now, when no lap is under way). */
  set(player: GhostPlayer, name: string) {
    this.view ??= this.build();
    if (this.player && this.lastLap !== null) { this.next = { player, name }; return; }
    this.fromStart = this.lastLap === null;
    this.player = player;
    this.compare.reset();
    this.name = name;
    this.next = null;
  }

  private toggleDetails() {
    this.details = !this.details;
    this.readout.show(this.details);
    try { localStorage.setItem(DETAILS_KEY, this.details ? '1' : '0'); } catch { /* private mode: for this visit */ }
    this.onDetails(this.details);
  }

  clear() { this.player = this.next = null; this.lastLap = null; this.compare.reset(); this.marks?.update(null, null); this.hide(); }

  /** Your latest braking against the ghost's, m later (+) or earlier (-), for a few seconds after it; `exact`: from its recorded pedal. */
  get braked(): { m: number; exact: boolean } | null {
    const b = this.compare.last;
    return b && this.player && this.lapT !== null && this.lapT - b.t < BRAKED_S ? { m: b.m, exact: !!this.player.ghost.inputs } : null;
  }

  /**
   * Places the ghost `lapT` s into your lap number `lap` (lapT null: no lap under way) and returns your gap to it at lap
   * distance `s` (s, + behind), or null. `pedal`: your brake, 0-1; `speed`: forward, m/s. A queued ghost takes over when a new lap starts (not on a rewind).
   */
  update(lap: number, lapT: number | null, s: number | null, pedal: number, speed: number, camera: THREE.Camera, width: number, height: number): number | null {
    const onLap = lapT === null ? null : lap;
    if (this.next && (onLap === null || onLap !== this.lastLap)) { this.player = this.next.player; this.compare.reset(); this.name = this.next.name; this.next = null; }
    if (onLap === null) this.fromStart = false;
    else if (onLap !== this.lastLap) this.fromStart = !!this.player;
    this.lastLap = onLap;
    this.lapT = lapT;
    const brakings = onLap === null ? null : this.player?.brakings ?? null;
    this.marks?.update(brakings, s);
    if (brakings && s !== null) this.compare.update(brakings, s, lapT!, pedal, speed);
    const pose = lapT === null ? null : this.player?.at(lapT) ?? null;
    if (!pose || !this.view) { this.hide(); this.readout.idle(!this.player || !!this.player.ghost.inputs); return null; }
    const st = this.state;
    const dt = Math.max(0, Math.min(0.1, lapT! - st.time));
    st.time = lapT!;
    const on = this.ground ? settleGhost(pose.pos, pose.rot, this.ground, this.params) : pose;
    st.pos = on.pos;
    st.rot = on.rot;
    st.vel = pose.vel;
    st.steer = pose.steer;
    // Wings, brake glow and rear light from the recorded inputs; laps without them stay in corner mode.
    st.aeroBlend = pose.inputs.aero ?? 0;
    st.brakeApplied = pose.inputs.brake ?? 0;
    st.throttleApplied = pose.inputs.throttle ?? 0;
    st.mgukPower = (pose.inputs.kw ?? 0) * 1000;
    const fwd = Math.hypot(pose.vel.x, pose.vel.z);
    for (const w of st.wheels) { w.omega = fwd / 0.36; w.spin += w.omega * dt; w.load = 4000; }
    this.view.update(st);
    this.view.group.visible = true;
    placeTag(this.tag, this.view.group.position, this.name, camera, width, height, this.v, 0.85, 4);
    if (this.details) this.readout.update(pose.inputs, pose.steer);
    const at = s === null ? null : this.player!.timeAt(s);
    return at === null ? null : lapT! - at;
  }

  private hide() {
    if (this.view) this.view.group.visible = false;
    this.tag.style.display = 'none';
  }
}
