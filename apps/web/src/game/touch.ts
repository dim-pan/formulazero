// Touch controls for phones and tablets: a slide pad for steering (left thumb), throttle and brake pedals
// (right thumb; slide up into the BOOST tab above throttle for boost), or tilt steering (touchSteer.ts), plus camera, rewind and restart buttons. Pointer events, so several fingers work at once.
import type { RawInput } from '@fz/sim/input';
import type { Action } from './controls';
import { TILT_RANGE_DEG } from './tilt';
import { pageTurn } from './viewSize';
import { STEER_SWITCH, bindSteerSwitch, touchSteer, type SteerMode } from './touchSteer';

/** Phones and tablets: a coarse primary pointer on a touch screen. */
export const isTouchDevice = () => {
  const force = new URLSearchParams(location.search).get('touch'); // ?touch=1 / ?touch=0 to try either layout anywhere
  if (force !== null) return force === '1';
  return matchMedia('(pointer: coarse)').matches && (navigator.maxTouchPoints > 0 || 'ontouchstart' in window);
};

const STEER_RANGE_PX = 70; // finger travel from where it landed to full lock
const PEDAL_RISE = 6; // per second: pedals ramp in like keys do, so a tap does not spin the rear
const PEDAL_FALL = 10;
const BOOST_OFF_PX = 14; // finger must slide this far back out of the BOOST tab to turn boost off

// Shared with the phone controller page (src/pad/).
/** Moves a pedal towards fully on or off. */
export const rampPedal = (x: number, on: boolean, dt: number) => (on ? Math.min(1, x + PEDAL_RISE * dt) : Math.max(0, x - PEDAL_FALL * dt));
/** Throttle with a BOOST tab: one finger holds throttle, and past `edge()` along `pos` (with hysteresis) adds boost. */
export function boostPedal(el: HTMLElement, pos: (e: PointerEvent) => number, edge: () => number, set: (gas: boolean, boost: boolean) => void) {
  let id: number | null = null, boost = false;
  const move = (e: PointerEvent) => {
    const p = pos(e), x = edge();
    boost = boost ? p < x + BOOST_OFF_PX : p < x;
    set(true, boost);
  };
  el.addEventListener('pointerdown', (e) => {
    if (id !== null) return;
    id = e.pointerId;
    el.setPointerCapture(e.pointerId);
    el.classList.add('down');
    boost = false;
    move(e);
  });
  el.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
  const off = (e: PointerEvent) => { if (e.pointerId !== id) return; id = null; boost = false; el.classList.remove('down'); set(false, false); };
  el.addEventListener('pointerup', off);
  el.addEventListener('pointercancel', off);
}

/** Calls set(true) while one pointer holds el down (a second finger's release doesn't count). */
export function holdPointer(el: HTMLElement, set: (on: boolean) => void) {
  let id: number | null = null;
  el.addEventListener('pointerdown', (e) => {
    if (id !== null) return;
    id = e.pointerId;
    el.setPointerCapture(e.pointerId);
    el.classList.add('down');
    set(true);
  });
  const off = (e: PointerEvent) => { if (e.pointerId !== id) return; id = null; el.classList.remove('down'); set(false); };
  el.addEventListener('pointerup', off);
  el.addEventListener('pointercancel', off);
}

/** Slide pad: reports -1..1 from where one finger landed, measured along `pos`; 0 when released. */
export function slidePad(el: HTMLElement, pos: (e: PointerEvent) => number, set: (v: number) => void) {
  let id: number | null = null, start = 0;
  el.addEventListener('pointerdown', (e) => {
    if (id !== null) return;
    id = e.pointerId;
    start = pos(e);
    el.setPointerCapture(e.pointerId);
    set(0);
  });
  el.addEventListener('pointermove', (e) => { if (e.pointerId === id) set(Math.max(-1, Math.min(1, (pos(e) - start) / STEER_RANGE_PX))); });
  const end = (e: PointerEvent) => { if (e.pointerId === id) { id = null; set(0); } };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

export class TouchControls {
  private steerTarget = 0;
  private gas = false;
  private brakeOn = false;
  private boostOn = false;
  private throttle = 0;
  private brake = 0;
  private pending = new Set<Action>();
  private last = performance.now();
  private knob: HTMLElement;
  private wheel: SVGElement;
  private steering = touchSteer();
  used = false;
  /** The HOME button: back to the home screen (races ask first). */
  onHome = () => {};
  /** The player picked touch or tilt on the switch. */
  onSteerMode: (m: SteerMode) => void = () => {};

  constructor(root: HTMLElement) {
    const ui = document.createElement('div');
    ui.className = 'touch-ui';
    ui.innerHTML = `
      <div class="t-steer"><div class="t-steer-track"><i class="t-knob"></i></div><span>STEER</span></div>
      <div class="t-mode">${STEER_SWITCH}</div>
      <button class="t-btn t-centre" type="button" aria-label="Make the current tilt straight ahead">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M3 12h7M14 12h7M12 14v7"/></svg>CENTRE</button>
      <div class="t-pedals">
        <button class="t-pedal t-brake" type="button" aria-label="Brake">BRAKE</button>
        <button class="t-pedal t-gas" type="button" aria-label="Throttle, slide up for boost"><span class="t-boost-tab">BOOST</span><small class="t-swipe">▲ SWIPE</small>THROTTLE</button>
      </div>
      <div class="t-boost-badge">BOOST ACTIVE</div>
      <div class="t-top">
        <button class="t-btn t-home" type="button" aria-label="Back to home">HOME</button>
        <button class="t-btn" data-act="camera" type="button" aria-label="Change camera">CAM</button>
        <button class="t-btn" data-act="rewind" type="button" aria-label="Rewind 3 seconds">REWIND</button>
        <button class="t-btn" data-act="reset" type="button" aria-label="Restart from the grid">RESTART</button>
        <button class="t-btn t-board" data-act="board" type="button" aria-label="Show or hide the leaderboard">LEADERBOARD</button>
      </div>`;
    root.appendChild(ui);
    this.knob = ui.querySelector('.t-knob')!;
    const centre = ui.querySelector<HTMLElement>('.t-centre')!;
    this.wheel = centre.querySelector('svg')!;
    holdPointer(centre, (on) => { if (on) this.steering.recentre(); });
    bindSteerSwitch(ui, (m) => { this.used = true; this.onSteerMode(m); });
    const layout = () => ui.classList.toggle('tilting', this.steering.live);
    this.steering.onChange(layout);
    layout();

    slidePad(ui.querySelector<HTMLElement>('.t-steer')!, (e) => e.clientX, (v) => { this.steerTarget = v; this.used = true; });
    holdPointer(ui.querySelector<HTMLElement>('.t-brake')!, (v) => { this.brakeOn = v; this.used = true; });
    // Throttle pedal with a BOOST tab on top: finger on the tab (pressed there or slid up into it) adds boost.
    const gas = ui.querySelector<HTMLElement>('.t-gas')!;
    const along = (x: number, y: number) => (pageTurn() === 90 ? -x : pageTurn() === 270 ? x : y); // down the pedal, also on a turned page
    const edge = () => { const r = gas.getBoundingClientRect(); return Math.min(along(r.left, r.top), along(r.right, r.bottom)); };
    boostPedal(gas, (e) => along(e.clientX, e.clientY), edge, (on, boost) => {
      this.gas = on;
      this.used = true;
      if (boost !== this.boostOn) ui.classList.toggle('boosting', boost);
      this.boostOn = boost;
    });
    for (const b of ui.querySelectorAll<HTMLElement>('[data-act]')) {
      b.addEventListener('pointerdown', () => { this.pending.add(b.dataset.act as Action); b.classList.add('down'); this.used = true; });
      const up = () => b.classList.remove('down');
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
    }
    ui.querySelector('.t-home')!.addEventListener('click', () => this.onHome());
    // No page scrolling, zooming or long-press menus while driving.
    ui.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Steering comes from the phone's tilt. */
  get tilting(): boolean { return this.steering.live; }

  /** Raw input for this frame; steering is analog, pedals ramp in. */
  poll(): { raw: RawInput; boost: boolean; actions: Set<Action> } {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.throttle = rampPedal(this.throttle, this.gas, dt);
    this.brake = rampPedal(this.brake, this.brakeOn, dt);
    this.knob.style.transform = `translateX(${(this.steerTarget * 100).toFixed(1)}%)`;
    const tilt = this.steering.steer;
    if (tilt !== null) this.wheel.style.transform = `rotate(${(tilt * TILT_RANGE_DEG).toFixed(1)}deg)`;
    const actions = this.pending;
    this.pending = new Set();
    // Positive steer is left in the sim; dragging right or tilting clockwise steers right.
    return { raw: { steer: -(tilt ?? this.steerTarget), throttle: this.throttle, brake: this.brake, analog: true }, boost: this.boostOn, actions };
  }
}
