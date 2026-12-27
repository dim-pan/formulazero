// Controls overlay drawn over the live game the first time a player drives. Each control lights up while it is
// pressed, and the overlay fades away once the player has been driving for a little while (then it is not shown again).

import { binds, stickAxes, stickLabel, type BindId } from './bindings';

interface Control {
  ids: BindId[]; // bindings it shows and lights up for (keys and controller buttons)
  label: string;
  steer?: boolean; // also shown and lit by the steering stick
}

const CONTROLS: Control[] = [
  { ids: ['throttle'], label: 'Throttle' },
  { ids: ['brake'], label: 'Brake / reverse' },
  { ids: ['steerLeft', 'steerRight'], steer: true, label: 'Steer' },
  { ids: ['reset'], label: 'Restart (reset car)' },
  { ids: ['boost'], label: 'Overtake boost' },
  { ids: ['camera'], label: 'Camera' },
];
const keyText = (c: Control) => binds.keyLabels(...c.ids).join(' ');
const padText = (c: Control) => [c.steer ? stickLabel(binds.steerStick) : '', ...binds.padLabels(...c.ids)].filter(Boolean).join(' / ');

const SHOW_AFTER_INPUT = 1500; // ms of play before the countdown starts
const COUNTDOWN = 2; // s, shown as "Disappearing in 2, 1" before the fade
const AXIS_ON = 0.35;

const SEEN_KEY = 'fz.intro.seen';
/** True once this browser has driven past the controls overlay. */
export const introSeen = (): boolean => { try { return localStorage.getItem(SEEN_KEY) === '1'; } catch { return false; } };

export class IntroOverlay {
  private el: HTMLElement;
  private rows: HTMLElement[] = [];
  private keys = new Set<string>();
  private firstInput = 0;
  private done = false;

  /** `inputSeen` reports player input from any device (Controls.active), including ones not listed here. */
  /** `onPhone` opens the phone pairing screen; without it the phone link is not shown. */
  /** `onDone` runs once it has faded out. */
  constructor(root: HTMLElement, private inputSeen: () => boolean = () => false, onPhone?: () => void, private onDone?: () => void) {
    this.el = document.createElement('div');
    this.el.className = 'intro';
    this.el.innerHTML = `
      <div class="intro-title">CONTROLS <span class="intro-pad-tag hidden">· controller connected</span></div>
      <div class="intro-grid">${CONTROLS.map((c) => `
        <div class="intro-row">
          <kbd class="k"></kbd><kbd class="p"></kbd><span>${c.label}</span>
        </div>`).join('')}
      </div>
      <div class="intro-hint">
        <svg viewBox="0 0 48 32" aria-hidden="true"><path d="M14 4h20c5.5 0 9.6 3.9 10.6 9.4l1.9 10.4c.6 3.5-2 6.7-5.6 6.7-1.9 0-3.6-.9-4.7-2.5L33.4 24H14.6l-2.8 4c-1.1 1.6-2.8 2.5-4.7 2.5-3.6 0-6.2-3.2-5.6-6.7l1.9-10.4C4.4 7.9 8.5 4 14 4z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M13 11v8M9 15h8" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><circle cx="33" cy="12.5" r="1.9" fill="currentColor"/><circle cx="37.5" cy="17" r="1.9" fill="currentColor"/></svg>
        <span>Best played with a controller</span>
      </div>
      ${onPhone ? `<button class="intro-phone" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="6.5" width="19" height="11" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="18" cy="12" r="1" fill="currentColor"/></svg><span>Try your phone as a controller</span><i>›</i></button>` : ''}
      <div class="intro-count"></div>`;
    root.appendChild(this.el);
    this.el.querySelector('.intro-phone')?.addEventListener('click', (e) => { e.stopPropagation(); (e.currentTarget as HTMLElement).blur(); onPhone?.(); });
    this.rows = [...this.el.querySelectorAll<HTMLElement>('.intro-row')];
    this.labels();
    this.offBinds = binds.onChange(() => this.labels()); // rebound, or the keyboard layout became known

    window.addEventListener('keydown', (e) => { this.keys.add(e.code); this.input(); });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    requestAnimationFrame(this.tick);
  }

  private offBinds: () => void;

  private labels() {
    CONTROLS.forEach((c, i) => {
      const pad = padText(c);
      this.rows[i].classList.toggle('key-only', !pad);
      this.rows[i].querySelector('.k')!.textContent = keyText(c);
      this.rows[i].querySelector('.p')!.textContent = pad;
    });
  }

  private input() { if (!this.firstInput) this.firstInput = performance.now(); }

  private tick = () => {
    if (this.done) return;
    const now = performance.now();
    const pad = navigator.getGamepads?.().find((p) => p?.connected) ?? null;
    this.el.classList.toggle('with-pad', !!pad);
    this.el.querySelector('.intro-pad-tag')!.classList.toggle('hidden', !pad);
    this.el.querySelector('.intro-hint')!.classList.toggle('hidden', !!pad); // the hint is moot once one is plugged in
    this.el.querySelector('.intro-phone')?.classList.toggle('hidden', !!pad);
    CONTROLS.forEach((c, i) => {
      const onKey = c.ids.some((id) => binds.kb[id].some((k) => this.keys.has(k)));
      const onPad = !!pad && (c.ids.some((id) => { const b = binds.pad[id]; return b !== null && (pad.buttons[b]?.value ?? 0) > 0.2; }) ||
        (!!c.steer && Math.abs(pad.axes[stickAxes(binds.steerStick)[0]] ?? 0) > AXIS_ON));
      if (onPad) this.input();
      this.rows[i].classList.toggle('on', onKey || onPad);
    });
    if (this.inputSeen()) this.input();
    // Once the player is driving: count down, then fade out.
    if (this.firstInput) {
      const left = COUNTDOWN - (now - this.firstInput - SHOW_AFTER_INPUT) / 1000;
      const count = this.el.querySelector<HTMLElement>('.intro-count')!;
      if (left <= COUNTDOWN && left > 0) count.textContent = `Disappearing in ${Math.ceil(left)}`;
      if (left <= 0 && !this.el.classList.contains('fade')) {
        this.el.classList.add('fade');
        try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* private mode: shown again next time */ }
        setTimeout(() => { this.done = true; this.el.remove(); this.offBinds(); this.onDone?.(); }, 1000);
      }
    }
    requestAnimationFrame(this.tick);
  };
}
