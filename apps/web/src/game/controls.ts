import type { RawInput } from '@fz/sim/input';
import type { TouchControls } from './touch';
import type { RemotePad } from './remote';
import { binds, isAction, stickAxes, type BindId } from './bindings';
import { loadWheel, presetFor, readWheel, usbIds, type WheelMap } from './wheel';
import { mouseSteer } from './mouseSteer';

export type Action = 'shiftUp' | 'shiftDown' | 'camera' | 'reset' | 'help' | 'tuning' | 'aero' | 'telemetry' | 'mute' | 'pause' | 'rewind' | 'board' | 'compare' | 'hud' | 'slipstream';
export type Look = 'forward' | 'back' | 'left' | 'right';

export interface FrameInput {
  raw: RawInput;
  boost: boolean;
  look: Look;
  actions: Set<Action>;
  orbit: { x: number; y: number }; // camera pan, -1..1: gamepad right stick plus mouse-look
}

// Key and button layout: bindings.ts (rebindable).
const PREVENT = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageDown', 'Delete']);

/** On a wheel the paddles, pedals and steering come from its layout instead of the controller bindings. */
const WHEEL_OWNS: ReadonlySet<BindId> = new Set(['shiftUp', 'shiftDown', 'throttle', 'brake', 'steerLeft', 'steerRight']);
/** A wheel with no setup or preset yet: steering only. */
const STEER_ONLY: WheelMap = { steer: { axis: 0, left: -1 }, throttle: null, brake: null, up: 4, down: 5, rotation: 900, source: 'preset' };
const DEADZONE = 0.08;
const LOOK_DEADZONE = 0.15; // camera stick: wider, a worn stick's drift would slowly turn the view
/** How far a stick must move from where it rested when first seen before the pad counts as in use. */
const WAKE = 0.3;

/**
 * True once a pad has had deliberate input: a button pressed, or a stick moved well away from its resting
 * position. Until then the pad is ignored, so a drifting stick or a device Chrome exposes as a gamepad
 * (steering wheels, HOTAS, virtual pads) can't steer the car or turn the camera on its own.
 */
export function padWoken(pad: Pick<Gamepad, 'axes' | 'buttons'>, rest: readonly number[]): boolean {
  if (pad.buttons.some((b) => b.pressed || b.value > 0.5)) return true;
  return pad.axes.some((v, i) => Math.abs(v - (rest[i] ?? 0)) > WAKE);
}

const MOUSE_RANGE_PX = 600; // cursor travel for a full pan (half a turn round the car in chase view)
const MOUSE_HOLD_MS = 450; // the view holds this long after the mouse stops
const MOUSE_RETURN = 3.5; // 1/s, how fast it then eases back to centre

// Sim wheels show up as gamepads: told apart by the name the browser reports, or the maker's USB vendor id.
const WHEEL_NAME = /wheel|racing|driving force|\bG(25|27|29|920|923|PRO)\b|\bT(150|248|300|500|818|GX|MX|-GT)\b|fanatec|podium|clubsport|csl|moza|simucube|simagic|asetek|cammus|momo/i;
const WHEEL_VENDORS = ['0eb7', '346e', '2433']; // Fanatec, MOZA, Asetek
/** True when a gamepad's id names a racing wheel. */
export function isWheel(id: string): boolean {
  const vendor = usbIds(id)?.vendor;
  return WHEEL_NAME.test(id) || (!!vendor && WHEEL_VENDORS.includes(vendor));
}

/** Keyboard + Gamepad API. The last device touched drives the car. */
export class Controls {
  private keys = new Set<string>();
  private pending = new Set<Action>();
  private padPrev: boolean[] = [];
  private usingPad = false;
  /** The pad driving the car is a sim wheel; checked when that pad changes. */
  private padIsWheel = false;
  private padId = '';
  /** Each wheel's layout once known: its saved setup, else a preset. */
  private wheelMaps = new Map<string, WheelMap>();
  /** Wheels whose saved setup has been looked up. */
  private wheelLoaded = new Set<string>();
  /** The wheel in use, if any, whether its pedals are known, and its rotation. */
  wheel: { id: string; index: number; ready: boolean; rotation: number } | null = null;
  private usingRemote = false;
  /** Axes of each pad when first seen, and the pads that have since had real input (see padWoken). */
  private padRest = new Map<number, number[]>();
  private padAwake = new Set<number>();
  private mouse = { x: 0, y: 0 };
  private mouseMoved = 0;
  /** Mouse steering: the steering position (-1..1, positive left) while the cursor is captured, and the held buttons. */
  private msteer = 0;
  private mbuttons = new Set<number>();
  /** The cursor is captured for mouse steering. */
  mouseLocked = false;
  private usingMouse = false;
  /** A menu or the board is open and needs the cursor: no capture. */
  cursorNeeded = false;
  /** When the browser last refused to capture the cursor (it does for a moment after Esc lets go). */
  lockRefusedAt = 0;
  private lastPoll = performance.now();
  /** On-screen controls on touch devices; they drive the car once touched. */
  touch: TouchControls | null = null;
  /** A phone paired as the controller (src/pad/); drives the car once it is used. */
  remote: RemotePad | null = null;
  /** True when the last poll had player input from any device: a pedal, steering, boost or a button. */
  active = false;
  /** Overrides input for scripted test drives. */
  scripted: Partial<RawInput & { boost: boolean }> | null = null;

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (e.repeat || binds.capturing) return;
      this.usingPad = false;
      this.usingRemote = false;
      this.keys.add(e.code);
      for (const id of binds.forCode(e.code)) if (isAction(id)) this.pending.add(id);
      if (PREVENT.has(e.code) || binds.forCode(e.code).length) e.preventDefault(); // bound keys never scroll, focus or search
    });
    window.addEventListener('keyup', (e) => { this.keys.delete(e.code); if (PREVENT.has(e.code) || binds.forCode(e.code).length) e.preventDefault(); });
    window.addEventListener('blur', () => this.keys.clear());
    // Mouse steering: a click on the game captures the cursor; sideways travel then sets the steering, like a wheel.
    window.addEventListener('mousedown', (e) => {
      if (!mouseSteer.on) return;
      if (!this.mouseLocked) {
        const t = e.target;
        if (e.button === 0 && !this.cursorNeeded && t instanceof HTMLCanvasElement && !t.closest('#hud, .panel, .modal')) {
          void t.requestPointerLock?.()?.catch?.(() => { this.lockRefusedAt = performance.now(); });
        }
        return;
      }
      this.mbuttons.add(e.button);
      this.takeMouse();
      e.preventDefault();
    });
    window.addEventListener('mouseup', (e) => this.mbuttons.delete(e.button));
    window.addEventListener('contextmenu', (e) => { if (this.mouseLocked) e.preventDefault(); });
    document.addEventListener('pointerlockchange', () => {
      this.mouseLocked = !!document.pointerLockElement && mouseSteer.on;
      this.msteer = 0; // capture starts centred; losing it hands steering back to the keys
      this.mbuttons.clear();
      if (this.mouseLocked) { this.takeMouse(); this.lockRefusedAt = 0; } else this.usingMouse = false;
    });
    // Mouse-look: moving the cursor over the game pans the camera; when the mouse rests, it eases back to centre.
    window.addEventListener('mousemove', (e) => {
      if (this.mouseLocked) {
        if (!e.movementX) return;
        this.msteer = Math.max(-1, Math.min(1, this.msteer - e.movementX / mouseSteer.range));
        this.takeMouse(); // moving the mouse takes the wheel back from a pad or phone
        return;
      }
      if ((e.target as HTMLElement | null)?.closest?.('.modal, .panel, button')) return; // menus and HUD panels
      this.mouse.x = Math.max(-1, Math.min(1, this.mouse.x + e.movementX / MOUSE_RANGE_PX));
      this.mouse.y = Math.max(-1, Math.min(1, this.mouse.y + e.movementY / MOUSE_RANGE_PX));
      this.mouseMoved = performance.now();
    });
  }

  private key(id: BindId) { return binds.kb[id].some((c) => this.keys.has(c)); }
  private btn(pad: Gamepad, id: BindId): number { const b = binds.pad[id]; return b === null ? 0 : pad.buttons[b]?.value ?? 0; }

  /** Edge-triggered controller actions; `skip`: bindings the device handles itself. */
  private padEdges(pad: Gamepad, actions: Set<Action>, skip: ReadonlySet<BindId> | null): void {
    for (const id of Object.keys(binds.pad) as BindId[]) {
      const b = binds.pad[id];
      if (b === null || !isAction(id) || skip?.has(id)) continue;
      const down = !!pad.buttons[b]?.pressed;
      if (down && !this.padPrev[b] && !binds.capturing) { actions.add(id); this.usingPad = true; this.usingRemote = false; }
      this.padPrev[b] = down;
    }
  }

  poll(): FrameInput {
    const actions = this.pending;
    this.pending = new Set();
    const kb: RawInput = {
      steer: (this.key('steerLeft') ? 1 : 0) - (this.key('steerRight') ? 1 : 0),
      throttle: this.key('throttle') ? 1 : 0,
      brake: this.key('brake') ? 1 : 0,
      analog: false,
    };
    let raw = kb;
    let boost = this.key('boost');
    let look: Look = this.key('lookBack') ? 'back' : this.key('lookLeft') ? 'left' : this.key('lookRight') ? 'right' : 'forward';

    // Mouse-look returns to centre once the cursor has been still for a moment.
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastPoll) / 1000);
    this.lastPoll = now;
    if (now - this.mouseMoved > MOUSE_HOLD_MS) {
      const k = Math.exp(-dt * MOUSE_RETURN);
      this.mouse.x *= k;
      this.mouse.y *= k;
    }
    const orbit = { x: this.mouse.x, y: this.mouse.y };
    if (this.mouseLocked && this.usingMouse) {
      // The mouse holds the wheel; keys or mouse buttons (left throttle, right brake) are on/off pedals, ramped by the shaper.
      const throttle = Math.max(kb.throttle, this.mbuttons.has(0) ? 1 : 0), brake = Math.max(kb.brake, this.mbuttons.has(2) ? 1 : 0);
      raw = { steer: this.msteer, throttle, brake, analog: false, wheel: true };
    }
    const pads = (navigator.getGamepads?.() ?? []).filter((p): p is Gamepad => !!p && p.connected);
    let pad = pads.find((p) => this.padAwake.has(p.index)) ?? null;
    if (!pad) {
      for (const p of pads) {
        if (!this.padRest.has(p.index)) this.padRest.set(p.index, [...p.axes]);
        if (padWoken(p, this.padRest.get(p.index)!)) { this.padAwake.add(p.index); pad = p; break; }
      }
    }
    this.wheel = null;
    if (pad && pad.id !== this.padId) { this.padId = pad.id; this.padIsWheel = isWheel(pad.id) || !!this.savedWheel(pad.id); }
    if (pad && this.padIsWheel) {
      const m = this.wheelMap(pad);
      this.wheel = { id: pad.id, index: pad.index, ready: !!m.throttle && !!m.brake, rotation: m.rotation };
      const w = readWheel(m, pad.axes);
      if (Math.abs(w.steer) > 0.05 || w.throttle > 0.05 || w.brake > 0.05) { this.usingPad = true; this.usingRemote = false; this.usingMouse = false; }
      const shifts: [number | null, Action][] = [[m.up, 'shiftUp'], [m.down, 'shiftDown']];
      for (const [b, a] of shifts) {
        if (b === null) continue;
        const down = !!pad.buttons[b]?.pressed;
        if (down && !this.padPrev[b] && !binds.capturing) { actions.add(a); this.usingPad = true; this.usingRemote = false; }
        this.padPrev[b] = down;
      }
      this.padEdges(pad, actions, WHEEL_OWNS);
      if (this.usingPad) {
        raw = { ...w, analog: true, wheel: true };
        boost = boost || this.btn(pad, 'boost') > 0.5;
      }
    } else if (pad) {
      const dz = (v: number) => (Math.abs(v) < LOOK_DEADZONE ? 0 : (Math.sign(v) * (Math.abs(v) - LOOK_DEADZONE)) / (1 - LOOK_DEADZONE));
      const [lx, ly] = stickAxes(binds.lookStick);
      orbit.x = Math.max(-1, Math.min(1, orbit.x + dz(pad.axes[lx] ?? 0)));
      orbit.y = Math.max(-1, Math.min(1, orbit.y + dz(pad.axes[ly] ?? 0)));
      // Look back (R3 by default): straight back, ignoring the stick's own pan.
      if (this.btn(pad, 'lookBack') > 0.5) { look = 'back'; orbit.x = orbit.y = 0; }
      else if (this.btn(pad, 'lookLeft') > 0.5) look = 'left';
      else if (this.btn(pad, 'lookRight') > 0.5) look = 'right';
      // The chosen stick steers; buttons bound to steering (the D-pad, say) steer fully while held.
      const digital = (this.btn(pad, 'steerRight') > 0.5 ? 1 : 0) - (this.btn(pad, 'steerLeft') > 0.5 ? 1 : 0);
      const x = digital || (pad.axes[stickAxes(binds.steerStick)[0]] ?? 0);
      const rt = this.btn(pad, 'throttle');
      const lt = this.btn(pad, 'brake');
      if (Math.abs(x) > DEADZONE || rt > 0.05 || lt > 0.05) { this.usingPad = true; this.usingRemote = false; this.usingMouse = false; }
      this.padEdges(pad, actions, null);
      if (this.usingPad) {
        const s = Math.abs(x) < DEADZONE ? 0 : (Math.sign(x) * (Math.abs(x) - DEADZONE)) / (1 - DEADZONE);
        raw = { steer: -s, throttle: rt, brake: lt, analog: true }; // response curve is applied in InputShaper
        boost = boost || this.btn(pad, 'boost') > 0.5;
      }
    }
    if (this.touch?.used && !this.usingPad && !this.usingMouse) {
      const t = this.touch.poll();
      raw = t.raw;
      boost = boost || t.boost;
      for (const a of t.actions) actions.add(a);
    }
    // Phone controller: takes over when its pedals or boost are used, until a key or the pad is touched.
    if (this.remote) {
      const r = this.remote.poll();
      if (r.touched) { this.usingRemote = true; this.usingPad = false; this.usingMouse = false; }
      for (const a of r.actions) actions.add(a);
      if (this.usingRemote) { raw = r.raw; boost = r.boost; }
    }
    // Tilt steering never rests at exactly zero, so it alone doesn't count as input.
    const tilting = this.usingRemote || (this.device === 'touch' && !!this.touch?.tilting);
    const steered = Math.abs(raw.steer) > 0.1 && !tilting;
    this.active = actions.size > 0 || boost || raw.throttle > 0.05 || raw.brake > 0.05 || steered;
    if (this.scripted) {
      raw = { ...raw, ...this.scripted, analog: true };
      boost = this.scripted.boost ?? boost;
    }
    return { raw, boost, look, actions, orbit };
  }

  /** A wheel's saved setup, read from storage once. */
  private savedWheel(id: string): WheelMap | null {
    if (!this.wheelLoaded.has(id)) {
      this.wheelLoaded.add(id);
      const m = loadWheel(id);
      if (m) this.wheelMaps.set(id, m);
    }
    return this.wheelMaps.get(id) ?? null;
  }

  /** A wheel's layout. A preset needs the pedals released, so it is retried each poll until it matches. */
  private wheelMap(pad: Gamepad): WheelMap {
    const m = this.savedWheel(pad.id) ?? presetFor(pad.id, pad.axes);
    if (!m) return STEER_ONLY;
    this.wheelMaps.set(pad.id, m);
    return m;
  }

  /** A wheel's setup changed: use it from now on. */
  setWheel(id: string, m: WheelMap): void {
    this.wheelLoaded.add(id);
    this.wheelMaps.set(id, m);
    if (id === this.padId) this.padIsWheel = true;
  }

  /** The mouse steering position (-1..1, positive left) while it drives the car, else null. */
  get mouseSteering(): number | null { return this.usingMouse && this.mouseLocked ? this.msteer : null; }

  private takeMouse(): void { this.usingMouse = true; this.usingPad = this.usingRemote = false; }

  /** Lets the cursor go (a menu opened or mouse steering was switched off). */
  releaseMouse(): void { if (document.pointerLockElement) document.exitPointerLock(); }

  /** Fires an action as if its key was pressed (on-screen buttons outside the touch controls). */
  press(a: Action): void { this.pending.add(a); }

  get device(): string {
    return this.scripted ? 'script' : this.usingRemote ? 'phone' : this.usingPad ? (this.padIsWheel ? 'wheel' : 'gamepad') : this.touch?.used ? 'touch' : 'keyboard';
  }
}
