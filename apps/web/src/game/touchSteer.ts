// How a phone steers the game on its own screen: the slide pad (default) or by tilting. The choice is kept on the device.
import { TiltSteer, askMotion, screenAngle, type Motion } from './tilt';
import type { PageTurn } from './viewSize';

export type SteerMode = 'touch' | 'tilt';
export type TiltFail = 'denied' | 'no-sensor';
export const TILT_FAIL_TEXT: Record<TiltFail, string> = {
  denied: 'No motion access: steering by touch',
  'no-sensor': 'No motion sensor found: steering by touch',
};

const KEY = 'fz.touchSteer';
const CHECK_MS = 250;
const TAP_PX = 12; // a finger that moved further was a swipe
const CHECKS = 6; // about 1.5 s with no reading: there is no sensor

/** What it needs from the browser, replaced in tests. */
export interface SteerEnv {
  load(): string | null;
  save(m: SteerMode): void;
  ask(): Promise<Motion>;
  /** Starts orientation readings; returns the stop function. */
  listen(cb: (beta: number, gamma: number, pageAngle: number, wide: boolean) => void): () => void;
  /** Runs cb on each tap until stopped. */
  onTap(cb: () => void): () => void;
  hidden(): boolean;
}

const browserEnv: SteerEnv = {
  load: () => { try { return localStorage.getItem(KEY); } catch { return null; } },
  save: (m) => { try { localStorage.setItem(KEY, m); } catch { /* private mode */ } },
  ask: askMotion,
  listen: (cb) => {
    const on = (e: DeviceOrientationEvent) => { if (e.beta !== null && e.gamma !== null) cb(e.beta, e.gamma, screenAngle(), innerWidth > innerHeight); };
    window.addEventListener('deviceorientation', on);
    return () => window.removeEventListener('deviceorientation', on);
  },
  onTap: (cb) => {
    const on = (e: Event) => { if (!(e.target as Element | null)?.closest?.('[data-steer]')) cb(); }; // the switch asks for itself
    for (const t of ['touchend', 'click']) window.addEventListener(t, on, { passive: true });
    return () => { for (const t of ['touchend', 'click']) window.removeEventListener(t, on); };
  },
  hidden: () => document.hidden,
};

export class TouchSteer {
  mode: SteerMode;
  /** The sensor is reporting, so tilting steers; until then the slide pad does. */
  live = false;
  private failed: ((why: TiltFail) => void) | null = null;
  private missed: TiltFail | null = null; // failed before anyone could show it
  private tilt = new TiltSteer();
  private listeners = new Set<() => void>();
  private stopSensor: (() => void) | null = null;
  private stopTaps: (() => void) | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private asking = false;

  constructor(private env: SteerEnv = browserEnv) { this.mode = env.load() === 'tilt' ? 'tilt' : 'touch'; }

  /** Steering while tilting (-1..1, positive right), else null. */
  get steer(): number | null { return this.live ? this.tilt.steer : null; }

  /** How far to turn a portrait page so it stays level with a phone still held sideways (iOS turns it in hard corners). */
  pageTurn(pageAngle: number, portrait: boolean): PageTurn {
    if (!portrait || !this.live || !this.tilt.sideways) return 0;
    const r = (this.tilt.held(pageAngle) - pageAngle + 360) % 360;
    return r === 90 || r === 270 ? r : 0;
  }

  /** Called when tilt could not be used and touch steering is back; with null, the next failure waits for a new handler. */
  set onFail(cb: ((why: TiltFail) => void) | null) {
    this.failed = cb;
    if (!cb || !this.missed) return;
    cb(this.missed);
    this.missed = null;
  }

  recentre(): void { this.tilt.recentre(); }

  /** Calls cb when the mode or `live` changes; returns the unsubscribe function. */
  onChange(cb: () => void): () => void { this.listeners.add(cb); return () => this.listeners.delete(cb); }

  /** The player picks a mode. Call it from a tap: iOS only asks for motion access then. */
  async choose(m: SteerMode): Promise<void> {
    if (m === 'touch') { this.env.save('touch'); this.toTouch(); return; }
    if (this.mode === 'tilt' && (this.live || this.asking || this.stopSensor)) return;
    this.mode = 'tilt';
    this.changed();
    await this.start();
  }

  /** Page load with tilt saved: starts at once, or at the first tap where iOS has to ask again. */
  async resume(): Promise<void> { if (this.mode === 'tilt') await this.start(); }

  private async start(): Promise<void> {
    if (this.asking || this.stopSensor) return;
    this.asking = true;
    const motion = await this.env.ask();
    this.asking = false;
    if (this.mode !== 'tilt') return; // switched back while the prompt was up
    if (motion === 'granted') this.listen();
    else if (motion === 'blocked') this.stopTaps ??= this.env.onTap(() => void this.start()); // not asked yet: try the next tap
    else if (motion === 'unavailable') this.fail('no-sensor');
    else { this.env.save('touch'); this.fail('denied'); } // refused: don't ask again on every visit
  }

  private listen(): void {
    this.stopTaps?.();
    this.stopTaps = null;
    this.stopSensor = this.env.listen((beta, gamma, pageAngle, wide) => {
      this.tilt.feed(beta, gamma, pageAngle, wide);
      if (this.live) return;
      clearInterval(this.timer);
      this.live = true;
      this.env.save('tilt'); // kept once it is known to work
      this.changed();
    });
    // Counted in ticks, so a busy or hidden page doesn't look like a missing sensor.
    let n = 0;
    this.timer = setInterval(() => { if (!this.env.hidden() && ++n >= CHECKS) this.fail('no-sensor'); }, CHECK_MS);
  }

  private fail(why: TiltFail): void { this.toTouch(); if (this.failed) this.failed(why); else this.missed = why; }

  private toTouch(): void {
    clearInterval(this.timer);
    this.stopSensor?.();
    this.stopTaps?.();
    this.stopSensor = this.stopTaps = null;
    this.live = false;
    this.mode = 'touch';
    this.tilt = new TiltSteer();
    this.changed();
  }

  private changed(): void { for (const cb of this.listeners) cb(); }
}

let shared: TouchSteer | null = null;
/** The one the home screen and the game share. */
export const touchSteer = (): TouchSteer => (shared ??= new TouchSteer());

/** The TOUCH / TILT switch. */
export const STEER_SWITCH = `<div class="steer-switch" role="group" aria-label="Steering">
  <button type="button" data-steer="touch">TOUCH</button><button type="button" data-steer="tilt">TILT</button></div>`;

/** Wires every switch inside root and keeps it showing the current mode. */
export function bindSteerSwitch(root: HTMLElement, onPick: (m: SteerMode) => void): void {
  const s = touchSteer();
  const buttons = [...root.querySelectorAll<HTMLElement>('[data-steer]')];
  const draw = () => {
    for (const b of buttons) {
      const on = b.dataset.steer === s.mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
  };
  for (const b of buttons) {
    const m = b.dataset.steer as SteerMode;
    const pick = () => { if (m !== s.mode) onPick(m); void s.choose(m); }; // again on TILT: retries a pending prompt
    // touchend too: no click comes while another finger holds a pedal.
    let from: Touch | null = null;
    b.addEventListener('touchstart', (e) => { from = e.changedTouches[0]; }, { passive: true });
    b.addEventListener('touchend', (e) => {
      e.preventDefault();
      const to = [...e.changedTouches].find((t) => t.identifier === from?.identifier);
      if (from && to && Math.hypot(to.clientX - from.clientX, to.clientY - from.clientY) <= TAP_PX) pick();
    });
    b.addEventListener('click', pick);
  }
  s.onChange(draw);
  draw();
}
