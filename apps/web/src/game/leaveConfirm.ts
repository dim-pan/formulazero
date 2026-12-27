// "Leave the game?" modal for the HUD home button in multiplayer. Keyboard and controller drive it while open.

export class LeaveConfirm {
  private el: HTMLElement;
  private btns: HTMLButtonElement[];
  private raf = 0;

  constructor(private onLeave: () => void, private onCancel: () => void = () => {}) {
    this.el = document.createElement('div');
    this.el.className = 'modal-backdrop leave-modal hidden';
    this.el.innerHTML = `
      <div class="modal leave" role="alertdialog" aria-modal="true" aria-labelledby="leave-q">
        <div class="modal-head"><span id="leave-q">Leave the game?</span><button class="modal-close" type="button" aria-label="Cancel">✕</button></div>
        <div class="modal-body"><p>Are you sure you want to leave the game? You'll drop out of this room.</p></div>
        <div class="modal-foot"><button class="settings-btn leave-cancel" type="button">Cancel</button><button class="settings-btn leave-ok" type="button">Leave game</button></div>
      </div>`;
    document.body.appendChild(this.el);
    this.btns = [this.el.querySelector('.leave-cancel')!, this.el.querySelector('.leave-ok')!];
    this.el.addEventListener('click', (e) => { if (e.target === this.el) this.cancel(); });
    this.el.querySelector('.modal-close')!.addEventListener('click', () => this.cancel());
    this.btns[0].addEventListener('click', () => this.cancel());
    this.btns[1].addEventListener('click', () => this.confirm());
    // Captured on the window while open, so Esc works wherever focus is and never reaches the game.
    addEventListener('keydown', (e) => {
      if (!this.open) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Tab') { this.move(); e.preventDefault(); }
      else if (e.key === 'Escape') { this.cancel(); e.preventDefault(); }
      else if (e.key === 'Enter' || e.key === ' ') { this.press(); e.preventDefault(); } // the game's keyup cancels Space's native click
      else return;
      e.stopPropagation();
    }, true);
  }

  get open() { return !this.el.classList.contains('hidden'); }

  show() {
    if (this.open) return;
    this.el.classList.remove('hidden');
    this.btns[0].focus(); // Cancel first: Enter by accident never leaves
    this.pollPad();
  }

  close() {
    this.el.classList.add('hidden');
    cancelAnimationFrame(this.raf);
  }

  private cancel() { this.close(); this.onCancel(); }
  private confirm() { this.close(); this.onLeave(); }

  /** Presses the focused button; Cancel when focus is elsewhere. */
  private press() { (document.activeElement === this.btns[1] ? this.btns[1] : this.btns[0]).click(); }

  private move() {
    const i = this.btns.indexOf(document.activeElement as HTMLButtonElement);
    this.btns[i === 0 ? 1 : 0].focus();
  }

  // Controller: d-pad or stick switches, A presses the focused button, B cancels. Acts on press, not hold.
  private pollPad() {
    let prev: Record<string, boolean> | null = null;
    const poll = () => {
      if (!this.open) return;
      this.raf = requestAnimationFrame(poll);
      // Every connected pad: a wheel at index 0 must not hide the controller. Wheels' steering axis is not a d-pad.
      const pads = (navigator.getGamepads?.() ?? []).filter((p): p is Gamepad => !!p && p.connected);
      if (!pads.length) return;
      const any = (f: (p: Gamepad) => boolean) => pads.some(f);
      const now = { a: any((p) => !!p.buttons[0]?.pressed), b: any((p) => !!p.buttons[1]?.pressed),
        side: any((p) => !!p.buttons[14]?.pressed || !!p.buttons[15]?.pressed || (p.mapping === 'standard' && Math.abs(p.axes[0] ?? 0) > 0.6)) };
      if (prev) { // buttons already down when it opened are ignored
        if (now.side && !prev.side) this.move();
        if (now.a && !prev.a) this.press();
        else if (now.b && !prev.b) this.cancel();
      }
      prev = now;
    };
    this.raf = requestAnimationFrame(poll);
  }
}
