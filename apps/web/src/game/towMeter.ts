// The slipstream meter under the top of the screen, and the wind past the edges of the view: in races against the computer and online.
const FULL = 0.45; // share of the drag gone where the meter is full

export class TowMeter {
  readonly el = document.createElement('div');
  private readonly wind = document.createElement('div');

  constructor(hud: HTMLElement) {
    this.el.className = 'panel tow-meter';
    this.el.innerHTML = '<span>SLIPSTREAM</span><i><u></u></i><b></b><em></em>';
    this.wind.className = 'tow-wind';
    this.wind.innerHTML = '<i></i>'.repeat(10);
    this.wind.setAttribute('aria-hidden', 'true');
    hud.prepend(this.wind); // under the panels
    hud.append(this.el);
  }

  /** `share`: of the drag gone; `gain`: m/s won; `running`: not paused. */
  draw(on: boolean, share: number, gain: number, running = true): void {
    this.el.classList.toggle('on', on);
    const full = on && running ? Math.min(1, share / FULL) : 0;
    this.wind.classList.toggle('on', full > 0.02); // off, it stands still: an animation nobody sees still costs frames
    this.wind.style.opacity = String(Math.round(full * 20) / 20);
    if (!on) return;
    this.el.style.setProperty('--tow', full.toFixed(2));
    const text = `+${Math.round(gain * 3.6)} km/h`, b = this.el.querySelector('b')!;
    if (b.textContent !== text) b.textContent = text;
  }

  dispose(): void { this.el.remove(); this.wind.remove(); }
}
