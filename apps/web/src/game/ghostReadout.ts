// The ghost inputs panel: what its driver is doing, one row each for pedals, steering, battery and wings. A channel the
// lap does not have is left out. On desktop it takes the track map's place, with a button to swap them.
import type { GhostInputs } from './ghostInputs';
import { tr } from './i18n';

const FULL_STEER = 0.25; // rad of road wheel at the end of the steering bar: about the most real laps use
const KW_ON = 5; // as the driving cluster: deploying or harvesting past this
const row = (cls: string, label: string, body: string) => `<div class="gp-row ${cls}"><span>${label}</span>${body}</div>`;

export class GhostReadout {
  readonly el = document.createElement('div');
  private part: (sel: string) => HTMLElement;

  constructor(onToggle: () => void) {
    this.el.className = 'panel ghost-panel';
    this.el.innerHTML = `<div class="gp-head"><b></b><button type="button"></button></div><div class="gp-body">
      ${row('gp-throttle', 'Throttle', '<div class="gp-bar"><i></i></div>')}${row('gp-brake', 'Brake', '<div class="gp-bar"><i></i></div>')}
      ${row('gp-steer', 'Steering', '<div class="gp-bar"><i></i></div>')}${row('gp-energy', 'Battery', '<em></em>')}${row('gp-wing', 'Wings', '<em></em>')}
      <div class="gp-old">Older lap: no pedal data</div></div>`;
    this.part = (sel) => this.el.querySelector(sel) as HTMLElement;
    this.part('button').addEventListener('click', (e) => {
      e.stopPropagation();
      (e.currentTarget as HTMLElement).blur(); // so Space and Enter keep driving the car
      onToggle();
    });
    this.idle(true);
  }

  /** Off: the map is back (desktop) or the panel is folded (touch), with the button left to return. */
  show(on: boolean) {
    this.el.classList.toggle('off', !on);
    document.body.classList.toggle('ghost-inputs', on);
    const touch = document.body.classList.contains('is-touch');
    this.part('b').textContent = tr(on || touch ? 'Ghost inputs' : 'Track map');
    this.part('button').textContent = tr(touch ? (on ? 'Hide' : 'Show') : on ? 'Show map' : 'Ghost inputs');
  }

  /** Nobody driving: before its lap starts and once it has finished. `recorded`: the lap has pedal data. */
  idle(recorded: boolean) {
    const pedal = recorded ? 0 : null;
    this.update({ throttle: pedal, brake: pedal, braking: false, kw: null, aero: null }, 0);
  }

  update(x: GhostInputs, steer: number) {
    this.el.classList.toggle('estimated', x.throttle === null || x.brake === null);
    this.part('.gp-throttle i').style.transform = `scaleX(${(x.throttle ?? 0).toFixed(2)})`;
    this.part('.gp-brake i').style.transform = `scaleX(${(x.brake ?? (x.braking ? 1 : 0)).toFixed(2)})`;
    // Square root: the small angles used at speed still show. Positive steer is left.
    const turn = -Math.sign(steer) * Math.sqrt(Math.min(1, Math.abs(steer) / FULL_STEER));
    this.part('.gp-steer i').style.left = `${(50 + turn * 50).toFixed(1)}%`;
    this.label('.gp-energy em', x.kw === null ? '' : x.kw > KW_ON ? 'DEPLOY' : x.kw < -KW_ON ? 'HARVEST' : '');
    this.label('.gp-wing em', x.aero === null ? '' : x.aero > 0.5 ? 'STRAIGHT' : 'CORNER');
  }

  private label(sel: string, mode: string) {
    const e = this.part(sel);
    if (e.dataset.mode !== mode) { e.dataset.mode = mode; e.textContent = mode ? tr(mode) : '-'; }
  }
}
