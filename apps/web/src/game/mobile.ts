// Phone and tablet setup (after the landing's "play anyway"): landscape-only play (a rotate screen in portrait),
// and fullscreen with a landscape lock where the browser allows it.

import { screenAngle } from './tilt';
import { touchSteer } from './touchSteer';
import { pageTurn, setPageTurn, viewHeight, viewWidth } from './viewSize';

export class MobileShell {
  private rotate: HTMLElement;

  constructor() {
    document.body.classList.add('is-touch');
    this.rotate = document.createElement('div');
    this.rotate.className = 'rotate-screen';
    this.rotate.innerHTML = `
      <div class="rotate-card">
        <div class="rotate-phone" aria-hidden="true"><i></i></div>
        <div class="rotate-title">Turn your phone sideways</div>
        <div class="rotate-sub">FormulaZero plays in landscape</div>
      </div>`;
    document.body.appendChild(this.rotate);
    // Android browsers allow fullscreen and an orientation lock after a tap; iOS ignores both.
    const goFull = () => {
      const el = document.documentElement;
      if (!document.fullscreenElement && el.requestFullscreen) {
        el.requestFullscreen({ navigationUI: 'hide' })
          .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
          .catch(() => {});
      }
    };
    window.addEventListener('pointerup', goFull, { passive: true });
  }

  /** True while the game is in portrait and waiting for the player to rotate. */
  get portrait() { return viewHeight() > viewWidth(); }

  /** Draws the page turned while a hard tilt has iOS showing it in portrait. True when that changed. */
  level(): boolean {
    const t = touchSteer().pageTurn(screenAngle(), window.innerHeight > window.innerWidth);
    if (t === pageTurn()) return false;
    setPageTurn(t);
    document.body.classList.toggle('turned', t !== 0);
    document.body.style.setProperty('--turn', `${t}deg`);
    return true;
  }

  /** Called once loading has finished: the rotate screen only appears from then on. */
  ready() {
    document.body.classList.add('game-ready');
  }
}
