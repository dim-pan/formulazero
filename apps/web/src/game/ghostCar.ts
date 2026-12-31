// Time trial ghost: a see-through car driving a leaderboard lap or your own best (Compare), matched to your lap time,
// with a small mark over it (and a rival's name), its place on the track map, its inputs in a panel and its braking points marked on the road.
import * as THREE from 'three';
import type { CarParams } from '@fz/sim/params';
import { createCarMesh, type CarView } from './carMesh';
import { SeeThrough } from './seeThrough';
import { blankState, placeTag } from './multiplayer/remoteCars';
import type { TrackGround } from '@fz/sim/track/ground';
import { ICONS } from './icons';
import type { GhostPlayer } from './ghostTrace';
import { BrakeCompare } from './ghostInputs';
import { settleGhost } from './ghostGround';
import { GhostMarks } from './ghostMarks';
import { GhostReadout } from './ghostReadout';

const OPACITY = 0.65;
/** It fades out this close to the camera, so it never fills the view, and to your own car, where the two would flicker, m. */
const CAMERA_FADE = [1.5, 4], OWN_FADE = [0.4, 2];
const DETAILS_KEY = 'fz.ghost.details';
const BRAKED_S = 6; // s a braking comparison stays up

export class GhostCar {
  private view: CarView | null = null; // built on the first pick
  private look: SeeThrough | null = null;
  private state = blankState();
  private tag = document.createElement('div'); // a ghost icon, and whose lap it is unless it is your own
  private tagName = document.createElement('span');
  private readout = new GhostReadout(() => this.toggleDetails());
  private marks: GhostMarks | null;
  private compare = new BrakeCompare();
  private v = new THREE.Vector3();
  private player: GhostPlayer | null = null;
  /** Picked mid-lap: swaps in at the next start so the gap never jumps. */
  private next: { player: GhostPlayer; name: string; own: boolean } | null = null;
  private lastLap: number | null = null;
  private lapT: number | null = null; // your lap time, s
  /** The shown ghost has driven this lap from the line (not picked mid-lap). */
  private fromStart = false;
  name = '';
  /** Where it is on track now, for the map; null while it is not out. */
  place: { x: number; z: number } | null = null;
  /** The shown ghost is your own best lap (Compare). */
  private own = false;
  /** The player's choice between its inputs and the map, kept in this browser; null: none made yet. */
  private chosen = (() => { try { const v = localStorage.getItem(DETAILS_KEY); return v === null ? null : v !== '0'; } catch { return null; } })();
  /** Its inputs are out, not the map. Without a choice, only for a ghost picked on the board: your own is out from the start, and would cost everyone the map. */
  private get details(): boolean { return this.chosen ?? !this.own; }

  constructor(private scene: THREE.Scene, private params: CarParams, hud: HTMLElement, private ground?: TrackGround, private onDetails: (shown: boolean) => void = () => {}) {
    this.marks = ground ? new GhostMarks(scene, ground) : null;
    const tags = document.createElement('div');
    tags.className = 'mp-tags';
    this.tag.className = 'mp-tag ghost-tag';
    this.tag.style.display = 'none';
    this.tag.innerHTML = ICONS.ghost;
    this.tagName.dataset.noI18n = '';
    this.tag.appendChild(this.tagName);
    tags.appendChild(this.tag);
    hud.appendChild(tags);
    this.readout.show(this.details);
    (hud.querySelector('.map-slot') ?? hud).appendChild(this.readout.el);
  }

  private build(): CarView {
    const view = createCarMesh(this.params);
    view.setCockpitView(false);
    view.group.visible = false;
    const look = this.look = new SeeThrough(view.group);
    look.opacity = OPACITY;
    view.onPart(() => look.refresh()); // the gloves and helmet arrive later with materials of their own
    this.scene.add(view.group);
    return view;
  }

  get active(): boolean { return !!(this.player ?? this.next); }

  /** The ghost's lap time (s) when it raced the lap under way from the line, else null (for analytics). */
  get racedLap(): number | null { return this.player && this.fromStart ? this.player.lap : null; }

  /** Builds the ghost's car ahead of its first lap, so that a ghost coming out mid-drive does not stall a frame. */
  prepare() { this.view ??= this.build(); }

  /** One frame, by `render`, with a prepared ghost in it at `at`: the first one it is drawn in is slow, so that one goes behind the loading screen. */
  warm(render: () => void, at: THREE.Vector3) {
    if (this.view) { this.view.group.position.copy(at); this.view.group.visible = true; }
    render();
    if (this.view) this.view.group.visible = false;
  }

  /** Drives `player` from the next lap start (now, when no lap is under way). `own`: it is your own best lap. */
  set(player: GhostPlayer, name: string, own = false) {
    this.prepare();
    if (this.player && this.lastLap !== null) { this.next = { player, name, own }; return; }
    this.fromStart = this.lastLap === null;
    this.show(player, name, own);
  }

  private show(player: GhostPlayer, name: string, own: boolean) {
    this.player = player;
    this.compare.reset();
    this.name = name;
    this.next = null;
    this.own = own;
    this.tagName.textContent = own ? '' : name;
    this.readout.show(this.details);
  }

  private toggleDetails() {
    this.chosen = !this.details;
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
   * distance `s` (s, + behind), or null. `pedal`: your brake, 0-1; `speed`: forward, m/s; `own`: where you are drawn. A queued ghost
   * takes over when a new lap starts (not on a rewind).
   */
  update(lap: number, lapT: number | null, s: number | null, pedal: number, speed: number, own: THREE.Vector3, camera: THREE.Camera, width: number, height: number): number | null {
    const onLap = lapT === null ? null : lap;
    if (this.next && (onLap === null || onLap !== this.lastLap)) this.show(this.next.player, this.next.name, this.next.own);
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
    for (const w of st.wheels) { w.omega = fwd / this.params.rear.tyre.radius; w.spin += w.omega * dt; w.load = 4000; }
    this.view.update(st);
    const at0 = this.view.group.position, near = (d: number, [none, full]: number[]) => THREE.MathUtils.smoothstep(d, none, full);
    const seen = Math.min(near(camera.position.distanceTo(at0), CAMERA_FADE), near(own.distanceTo(at0), OWN_FADE));
    this.look!.opacity = OPACITY * seen;
    this.view.group.visible = seen > 0.01;
    placeTag(this.tag, this.view.group.position, null, camera, width, height, this.v, 0.85, 4);
    this.place = pose.pos;
    if (this.details) this.readout.update(pose.inputs, pose.steer);
    const at = s === null ? null : this.player!.timeAt(s);
    return at === null ? null : lapT! - at;
  }

  private hide() {
    this.place = null;
    if (this.view) this.view.group.visible = false;
    this.tag.style.display = 'none';
  }
}
