// Wheel setup: a modal that learns the wheel's layout step by step (WheelCalibrator), with a live readout of
// every raw axis and button so a wheel that reports oddly can still be seen working.
import { isWheel, padWoken } from './controls';
import { CAR_LOCK_DEG, ROTATIONS, WheelCalibrator, readWheel, saveWheel, type SetupStep, type WheelMap } from './wheel';

const STEPS: Record<SetupStep, string> = {
  rest: 'Let go of the wheel and the pedals',
  left: 'Turn the wheel to the left and hold it',
  throttle: 'Press the throttle all the way, then let go',
  brake: 'Press the brake all the way, then let go',
  up: 'Pull the upshift paddle (usually the right one)',
  down: 'Pull the downshift paddle',
  done: 'All set. Try it, then save',
};
const ORDER: SetupStep[] = ['rest', 'left', 'throttle', 'brake', 'up', 'down', 'done'];

export class WheelSetup {
  private el = document.createElement('div');
  private cal: WheelCalibrator | null = null;
  private pad: { id: string; index: number } | null = null;
  private raf = 0;
  private lastT = 0;
  /** Axes of each pad when this opened, to tell which one the driver is moving. */
  private seen = new Map<number, number[]>();
  /** Pad id and axis count the raw readout rows were built for. */
  private rawFor = '';

  /** `onSave`: the wheel's id and its new layout; `onClose`: the modal shut (saved or not). */
  constructor(private onSave: (id: string, m: WheelMap) => void, private onClose: () => void = () => {}) {
    this.el.className = 'modal-backdrop wheel-setup hidden';
    this.el.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-label="Wheel setup">
        <div class="modal-head"><span>WHEEL SETUP</span><button class="modal-close" type="button" aria-label="Close wheel setup">✕</button></div>
        <div class="modal-body">
          <div class="ws-name"></div>
          <ol class="ws-steps">${ORDER.slice(0, -1).map((s) => `<li data-step="${s}"></li>`).join('')}</ol>
          <div class="ws-now"></div>
          <div class="ws-live"></div>
          <label class="ws-rot">Wheel rotation (lock to lock, as set in its software)
            <select>${ROTATIONS.map((r) => `<option value="${r}">${r}°</option>`).join('')}</select></label>
          <div class="ws-raw"></div>
        </div>
        <div class="modal-foot ws-foot">
          <button class="settings-btn" type="button" data-ws="restart">Start over</button>
          <button class="settings-btn" type="button" data-ws="skip">Skip</button>
          <button class="settings-btn ws-save" type="button" data-ws="save">Save</button>
        </div>
      </div>`;
    document.body.appendChild(this.el);
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) return this.close();
      const t = e.target as HTMLElement;
      if (t.closest('.modal-close')) return this.close();
      const act = t.closest<HTMLElement>('[data-ws]')?.dataset.ws;
      if (act === 'restart') this.restart();
      else if (act === 'skip') this.cal?.skip();
      else if (act === 'save' && this.cal?.step === 'done' && this.pad) {
        saveWheel(this.pad.id, this.cal.map);
        this.onSave(this.pad.id, this.cal.map);
        this.close();
      }
    });
    this.select.addEventListener('change', () => { if (this.cal) this.cal.map.rotation = Number(this.select.value); });
  }

  get open(): boolean { return !this.el.classList.contains('hidden'); }
  private get select() { return this.el.querySelector('select')!; }

  /** Opens for a wheel (or the first wheel-like pad connected); `rotation`: the setting to start from. */
  show(pad: { id: string; index: number } | null, rotation = 900): void {
    this.pad = pad;
    this.seen.clear();
    this.select.value = String(ROTATIONS.includes(rotation) ? rotation : 900);
    this.el.classList.remove('hidden');
    this.restart();
    this.lastT = performance.now();
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  close(): void {
    if (!this.open) return;
    this.el.classList.add('hidden');
    cancelAnimationFrame(this.raf);
    this.onClose();
  }

  private restart(): void { this.cal = new WheelCalibrator(Number(this.select.value)); }

  private frame(t: number): void {
    if (!this.open) return;
    this.raf = requestAnimationFrame((n) => this.frame(n));
    const dt = Math.min(0.1, (t - this.lastT) / 1000);
    this.lastT = t;
    const pads = (navigator.getGamepads?.() ?? []).filter((p): p is Gamepad => !!p && p.connected);
    for (const p of pads) if (!this.seen.has(p.index)) this.seen.set(p.index, [...p.axes]);
    // The wheel we were opened for, else a wheel, else whichever pad is moving (a wheel can come and go while this is open).
    const pad = pads.find((p) => p.index === this.pad?.index && p.id === this.pad.id)
      ?? pads.find((p) => isWheel(p.id)) ?? pads.find((p) => padWoken(p, this.seen.get(p.index)!)) ?? null;
    if (pad && pad.id !== this.pad?.id) { this.pad = { id: pad.id, index: pad.index }; this.restart(); }
    this.draw(pad);
    if (pad && this.cal) this.cal.feed(pad.axes, pad.buttons, dt);
  }

  private draw(pad: Gamepad | null): void {
    const cal = this.cal!;
    const q = (s: string) => this.el.querySelector<HTMLElement>(s)!;
    q('.ws-name').textContent = pad ? pad.id : 'No wheel found. Connect it, then turn it or press a pedal.';
    const at = ORDER.indexOf(cal.step);
    this.el.querySelectorAll<HTMLElement>('.ws-steps li').forEach((li, i) => {
      li.className = i < at ? 'done' : i === at ? 'now' : '';
      li.textContent = STEPS[ORDER[i]];
    });
    q('.ws-now').textContent = STEPS[cal.step];
    q('[data-ws="skip"]').toggleAttribute('hidden', cal.step !== 'up' && cal.step !== 'down');
    q('.ws-save').toggleAttribute('disabled', cal.step !== 'done');
    const live = q('.ws-live');
    if (cal.step === 'done' && pad) {
      const w = readWheel(cal.map, pad.axes);
      live.textContent = `Steering ${Math.round(w.steer * CAR_LOCK_DEG)}° · Throttle ${Math.round(w.throttle * 100)}% · Brake ${Math.round(w.brake * 100)}%`;
    } else live.textContent = '';
    // Raw readout: every axis as a bar, and the buttons held now. Rows are built once per pad, then updated.
    const raw = q('.ws-raw');
    const key = pad ? `${pad.id}#${pad.axes.length}` : '';
    if (key !== this.rawFor) {
      this.rawFor = key;
      raw.innerHTML = pad ? `${pad.axes.map((_, i) => `<div class="ws-axis"><span>Axis ${i}</span><i><b></b></i><em></em></div>`).join('')}<div class="ws-btns"></div>` : '';
    }
    if (!pad) return;
    raw.querySelectorAll<HTMLElement>('.ws-axis').forEach((row, i) => {
      const v = pad.axes[i] ?? 0;
      const bar = row.querySelector('b')!;
      bar.style.left = `${((Math.min(v, 0) + 1) / 2) * 100}%`;
      bar.style.width = `${(Math.abs(v) / 2) * 100}%`;
      row.querySelector('em')!.textContent = v.toFixed(2);
    });
    const held = pad.buttons.map((b, i) => (b.pressed ? i : -1)).filter((i) => i >= 0);
    raw.querySelector('.ws-btns')!.textContent = `Buttons held: ${held.length ? held.join(', ') : 'none'}`;
  }
}
