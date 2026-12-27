// Rebinding screen inside the Controls modal: click a key or button slot, then press the new one.
import { BIND_GROUPS, BIND_LABEL, KB_SLOTS, LOCKED, binds, keyLabel, padLabel, stickAxes, type BindId, type Stick } from './bindings';
import { esc } from './html';

interface Listen { id: BindId; pad: boolean; slot: number }

const steers = (id: BindId): boolean => id === 'steerLeft' || id === 'steerRight';
const STICK_PUSH = 0.6; // how far a stick must move sideways to be picked for steering

export class KeybindEditor {
  private listen: Listen | null = null;
  private raf = 0;
  /** Controller buttons already held when listening started, `pad:button`: only a fresh press counts. */
  private held = new Set<string>();
  /** Stick x axes when listening started, `pad:axis`: a steering slot also takes a stick pushed sideways. */
  private rest = new Map<string, number>();

  /** `onHint`: the footer line while listening (null when done). */
  constructor(readonly el: HTMLElement, private onHint: (text: string | null) => void = () => {}) {
    el.addEventListener('click', (e) => {
      const st = (e.target as HTMLElement).closest<HTMLElement>('button[data-stick]');
      if (st) { this.stop(); return binds.setStick(binds.steerStick === 'left' ? 'right' : 'left'); }
      const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-bind]');
      if (!b) return this.stop();
      const l: Listen = { id: b.dataset.bind as BindId, pad: b.dataset.pad === '1', slot: Number(b.dataset.slot ?? 0) };
      const same = this.listen && this.listen.id === l.id && this.listen.pad === l.pad && this.listen.slot === l.slot;
      this.stop();
      if (!same) this.start(l);
    });
    binds.onChange(() => this.render());
    this.render();
  }

  /** Waiting for a controller button (not a key). */
  get padListen(): boolean { return !!this.listen?.pad; }

  stop(): void {
    if (!this.listen) return;
    this.listen = null;
    document.removeEventListener('keydown', this.onKey, true);
    cancelAnimationFrame(this.raf);
    this.onHint(null);
    binds.capturing = false;
    this.render();
  }

  private start(l: Listen): void {
    this.listen = l;
    binds.capturing = true;
    document.addEventListener('keydown', this.onKey, true);
    const what = !l.pad ? 'Press a key' : steers(l.id) ? 'Press a controller button or push a stick sideways' : 'Press a controller button';
    this.onHint(`${what} for ${BIND_LABEL[l.id]} · Backspace clears · Esc cancels`);
    if (l.pad) {
      this.held = new Set(this.pressed());
      this.rest = this.sticks();
      this.raf = requestAnimationFrame(this.poll);
    }
    this.render();
  }

  // Capture phase on the document: runs before the game's own key handlers and keeps the key from them.
  private onKey = (e: KeyboardEvent): void => {
    const l = this.listen;
    if (!l) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (e.code === 'Escape') return this.stop();
    if (e.code === 'Backspace') { if (l.pad) binds.setPad(l.id, null); else binds.setKey(l.id, l.slot, null); return this.stop(); }
    if (!l.pad && binds.setKey(l.id, l.slot, e.code)) this.stop(); // keys the browser owns (Cmd, F5, Tab) are ignored
  };

  private pressed(): string[] {
    const out: string[] = [];
    for (const p of navigator.getGamepads?.() ?? []) {
      if (p?.connected) p.buttons.forEach((b, i) => { if (b.pressed || b.value > 0.5) out.push(`${p.index}:${i}`); });
    }
    return out;
  }

  private sticks(): Map<string, number> {
    const out = new Map<string, number>();
    for (const p of navigator.getGamepads?.() ?? []) {
      if (p?.connected) for (const s of ['left', 'right'] as Stick[]) out.set(`${p.index}:${s}`, p.axes[stickAxes(s)[0]] ?? 0);
    }
    return out;
  }

  private poll = (): void => {
    const l = this.listen;
    if (!l?.pad) return;
    if (steers(l.id)) {
      for (const [k, v] of this.sticks()) {
        if (Math.abs(v - (this.rest.get(k) ?? v)) > STICK_PUSH) { binds.setStick(k.split(':')[1] as Stick); return this.stop(); }
      }
    }
    const now = this.pressed();
    const fresh = now.find((k) => !this.held.has(k));
    if (fresh) { binds.setPad(l.id, Number(fresh.split(':')[1])); return this.stop(); }
    this.held = new Set(now.filter((k) => this.held.has(k))); // released buttons count again when pressed
    this.raf = requestAnimationFrame(this.poll);
  };

  private slot(id: BindId, pad: boolean, slot: number, label: string | null): string {
    const l = this.listen;
    const on = l && l.id === id && l.pad === pad && l.slot === slot;
    return `<button type="button" class="bind${on ? ' listen' : ''}${label ? '' : ' empty'}" data-bind="${id}" data-pad="${pad ? 1 : 0}" data-slot="${slot}"
      title="${esc(BIND_LABEL[id])}">${on ? '…' : label ? esc(label) : '+'}</button>`;
  }

  render(): void {
    const f = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('button[data-bind], button[data-stick]');
    const keep = !f || !this.el.contains(f) ? null : f.dataset.stick ? `button[data-stick="${f.dataset.stick}"]`
      : `button[data-bind="${f.dataset.bind}"][data-pad="${f.dataset.pad}"][data-slot="${f.dataset.slot}"]`;
    this.el.innerHTML = BIND_GROUPS.map((g) => `
      <section class="help-group"><h3>${g.title}</h3>${g.ids.map((id) => {
        const kb = LOCKED.has(id) ? binds.kb[id].map((c) => `<kbd>${esc(keyLabel(c))}</kbd>`).join('')
          : Array.from({ length: KB_SLOTS }, (_, i) => this.slot(id, false, i, binds.kb[id][i] ? keyLabel(binds.kb[id][i], true) : null)).join('');
        const b = binds.pad[id];
        const stick = steers(id) ? `<button type="button" class="bind stick" data-stick="${id}" title="Steering stick: click to swap">${binds.steerStick === 'left' ? 'L stick' : 'R stick'}</button>` : '';
        const pad = LOCKED.has(id) ? '' : stick + this.slot(id, true, 0, b === null ? null : padLabel(b));
        return `<div class="help-row bind-row"><span class="hk k">${kb}</span><span class="hk p">${pad}</span><span>${BIND_LABEL[id]}</span></div>`;
      }).join('')}</section>`).join('');
    if (keep) this.el.querySelector<HTMLElement>(keep)?.focus(); // keyboard and controller users keep their place
  }
}

/** The rebinding screen on its own (the home screen's Controls card opens it): Keyboard and Controller tabs. */
export class KeybindsModal {
  private el = document.createElement('div');
  private editor: KeybindEditor;
  private hint: string | null = null;

  constructor() {
    this.el.className = 'modal-backdrop help-modal editing keybinds-modal hidden';
    this.el.innerHTML = `
      <div class="modal help" role="dialog" aria-modal="true" aria-label="Customize controls">
        <div class="modal-head"><span>CUSTOMIZE CONTROLS</span>
          <div class="help-tabs"><button type="button" data-tab="kb">Keyboard</button><button type="button" data-tab="pad">Controller</button></div>
          <button class="modal-close" type="button" aria-label="Close">✕</button></div>
        <div class="modal-body help-grid help-edit"></div>
        <div class="modal-foot"><span class="help-foot"></span><div class="help-foot-btns">
          <button class="settings-btn help-reset" type="button">Reset to defaults</button>
          <button class="settings-btn help-done" type="button">Done</button></div></div>
      </div>`;
    document.body.appendChild(this.el);
    this.editor = new KeybindEditor(this.el.querySelector('.help-edit')!, (t) => { this.hint = t; this.draw(); });
    this.el.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t === this.el || t.closest('.modal-close, .help-done')) return this.close();
      const tab = t.closest<HTMLElement>('[data-tab]')?.dataset.tab;
      if (tab) this.tab(tab === 'pad');
      if (t.closest('.help-reset')) { this.editor.stop(); binds.reset(); }
    });
    // Esc closes (while listening, the editor takes it first to cancel).
    window.addEventListener('keydown', (e) => { if (this.open && e.code === 'Escape') { e.preventDefault(); this.close(); } });
    binds.onChange(() => this.draw());
    this.draw();
  }

  get open(): boolean { return !this.el.classList.contains('hidden'); }

  show(): void {
    this.tab(!!navigator.getGamepads?.().some((p) => p?.connected));
    this.el.classList.remove('hidden');
    this.draw();
  }

  close(): void {
    this.editor.stop();
    this.el.classList.add('hidden');
  }

  /** Controller use from the home screen's pad loop: D-pad or stick moves focus, A presses, B closes. */
  padInput(move: -1 | 0 | 1, a: boolean, b: boolean): void {
    if (binds.capturing) { if (b && !this.editor.padListen) this.editor.stop(); return; } // a pad slot takes the button itself
    if (b) return this.close();
    const btns = [...this.el.querySelectorAll<HTMLElement>('button')].filter((x) => x.offsetParent !== null);
    if (move) {
      const i = btns.indexOf(document.activeElement as HTMLElement);
      btns[i < 0 ? 0 : (i + move + btns.length) % btns.length]?.focus();
    }
    if (a && btns.includes(document.activeElement as HTMLElement)) (document.activeElement as HTMLElement).click();
  }

  private tab(pad: boolean): void {
    this.editor.stop();
    this.el.classList.toggle('pad', pad);
    this.el.querySelectorAll<HTMLElement>('.help-tabs button').forEach((b) => b.classList.toggle('on', (b.dataset.tab === 'pad') === pad));
  }

  private draw(): void {
    this.el.querySelector('.help-foot')!.textContent = this.hint ?? 'Click a key to change it';
    this.el.querySelector<HTMLElement>('.help-reset')!.hidden = !binds.custom;
  }
}
