// The player's own HUD: every block can be moved, resized or hidden in an editor. Blocks nobody moved keep their
// stylesheet place (resized ones too); a moved one is lifted out of its parent and placed against the window.
import { tr } from './i18n';
import { boxOf, clampScale, freeSpot, placeOf, readLayout, snap, type Box, type Place, type Saved } from './hudPlace';

const KEY = 'fz.hud.layout';

/** `from`: the corner it grows from when resized in place; `top`: grows downwards; `keep`: holds buttons the game needs, so never hidden;
 *  `ghost`: its stock spot (px from its edges) and how far the stylesheet moves it while a ghost is out. */
interface Block { id: string; name: string; sel: string; from: string; top?: true; keep?: true; ghost?: { x: number; y: number; by: number } }
const NEAR = 40; // px from the stock spot that still counts as there
const RACE_H = 380; // px kept free for a full race's standings
const BLOCKS: Block[] = [
  { id: 'session', name: 'Track and menu', sel: '.session-col', from: 'left top', keep: true },
  { id: 'timing', name: 'Lap times', sel: '.timing', from: 'right top' },
  { id: 'discord', name: 'Discord', sel: '.discord-btn', from: 'right top', ghost: { x: 14, y: 166, by: 24 } },
  { id: 'board', name: 'Leaderboard', sel: '.board:not(.race-board)', from: 'right top', top: true, ghost: { x: 14, y: 202, by: 24 } },
  { id: 'race', name: 'Room and standings', sel: '.mp-col', from: 'right top', top: true, keep: true }, // in races
  { id: 'map', name: 'Map and ghost inputs', sel: '.map-slot', from: 'left bottom' },
  { id: 'social', name: 'Feedback and share', sel: '.social', from: 'left bottom', ghost: { x: 14, y: 182, by: 34 } },
  { id: 'tyres', name: 'Tyres', sel: '.dial-tyres', from: 'bottom' },
  { id: 'battery', name: 'Battery', sel: '.dial-battery', from: 'bottom' },
  { id: 'gear', name: 'Gear', sel: '.dial-gear', from: 'bottom' },
  { id: 'speed', name: 'Speed', sel: '.dial-speed', from: 'bottom' },
  { id: 'assists', name: 'Wing mode and assists', sel: '.badges', from: 'bottom' },
  { id: 'trace', name: 'Pedal trace', sel: '.trace', from: 'bottom' },
  { id: 'gforce', name: 'G-meter', sel: '.gpanel', from: 'right bottom' },
];

/** Drags with `el`: `move` gets the distance from the press; `free` (Alt held) asks for no snapping. A click moves nothing. */
function drag(el: HTMLElement, start: () => void, move: (dx: number, dy: number, free: boolean) => void) {
  el.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    start();
    el.setPointerCapture(e.pointerId);
    let far = false;
    const on = (m: PointerEvent) => {
      const dx = m.clientX - e.clientX, dy = m.clientY - e.clientY;
      far ||= Math.hypot(dx, dy) > 4;
      if (far) move(dx, dy, m.altKey);
    };
    const end = () => { el.removeEventListener('pointermove', on); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end); };
    el.addEventListener('pointermove', on);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  });
}

export class HudLayout {
  private els = new Map<string, HTMLElement>();
  private home = new Map<string, { mark: Comment; css: string }>(); // where a lifted block came from, and its own inline style
  private saved: Record<string, Saved>;
  private ui: HTMLElement | null = null;
  private handles = new Map<string, HTMLElement>();
  private picked: string | null = null;

  /** `onChange`: blocks moved, so anything fitted around them should refit. */
  constructor(private root: HTMLElement, private onChange: () => void, private event: (name: string, props?: Record<string, unknown>) => void) {
    let json: string | null = null;
    try { json = localStorage.getItem(KEY); } catch { /* storage unavailable */ }
    this.saved = readLayout(json, BLOCKS.map((b) => b.id));
    this.apply();
    addEventListener('resize', () => { this.apply(); this.drawHandles(); });
    document.fonts?.addEventListener('loadingdone', () => this.apply());
  }

  get open(): boolean { return !!this.ui; }

  /** Places every block again: after a resize, and when a ghost or a race comes or goes. */
  apply() {
    for (const b of BLOCKS) if (!this.els.has(b.id)) { const el = this.root.querySelector<HTMLElement>(b.sel); if (el) this.els.set(b.id, el); } // race blocks come later
    for (const b of BLOCKS) if (b.id !== 'race') this.applyOne(b);
    this.applyOne(BLOCKS.find((b) => b.id === 'race')!); // last: it looks for room among the others
    this.onChange();
  }

  private applyOne(b: Block) {
    const el = this.els.get(b.id);
    if (!el) return;
    const { off } = this.saved[b.id] ?? {}, p = this.saved[b.id]?.place ?? (b.id === 'race' ? this.racePlace(el) : undefined);
    el.classList.toggle('hud-block-off', !!off && !b.keep);
    if (!p) {
      const home = this.home.get(b.id), s = this.scale(b.id);
      if (home) {
        el.style.cssText = home.css;
        delete el.dataset.ay;
        home.mark.replaceWith(el);
        this.home.delete(b.id);
      }
      el.style.transform = s === 1 ? '' : `scale(${s})`;
      el.style.transformOrigin = s === 1 ? '' : b.from;
      if (s === 1) delete el.dataset.scale; else el.dataset.scale = String(s);
      return;
    }
    if (!this.home.has(b.id)) {
      const mark = document.createComment(b.id);
      el.style.transform = el.style.transformOrigin = '';
      el.replaceWith(mark);
      this.home.set(b.id, { mark, css: el.style.cssText });
      this.root.prepend(el); // under the banners and menus
    }
    el.dataset.scale = String(p.s);
    el.dataset.ay = String(p.ay);
    Object.assign(el.style, { position: 'absolute', margin: '0', transform: `${p.ax ? '' : 'translateX(-50%) '}scale(${p.s})`, transformOrigin: `${p.ay < 0 ? 'top' : 'bottom'} ${['left', 'center', 'right'][p.ax + 1]}` });
    // A block that is not showing has no size yet: it is kept inside the window once it does (on the next apply).
    const box = boxOf(p.ghost ? { ...p, y: p.y + this.ghostBy(b) } : p, el.offsetWidth * p.s, (b.id === 'board' ? 120 : el.offsetHeight) * p.s, innerWidth, innerHeight);
    el.style.left = p.ax > 0 ? 'auto' : p.ax === 0 ? `calc(50% + ${(box.x + box.w / 2 - innerWidth / 2).toFixed(1)}px)` : `${box.x}px`; // centred blocks by their middle: right at any size, 0 included
    el.style.right = p.ax > 0 ? `${innerWidth - box.x - box.w}px` : 'auto';
    el.style.top = p.ay < 0 ? `${box.y}px` : 'auto';
    el.style.bottom = p.ay < 0 ? 'auto' : `${innerHeight - box.y - box.h}px`;
  }

  private scale(id: string): number { return this.saved[id]?.place?.s ?? this.saved[id]?.s ?? 1; }
  private ghostBy(b: Block): number { return b.ghost && document.body.classList.contains('with-ghost') ? b.ghost.by : 0; }

  /** The place of a dragged block; one still by its stock spot is kept without the ghost's offset, and gets it back on drawing. */
  private place(b: Block, box: Box, s: number): Place {
    const p = placeOf(box, s, innerWidth, innerHeight, b.top), g = b.ghost, y = p.y - this.ghostBy(b);
    const right = b.from.startsWith('right') ? 1 : -1, low = b.from.endsWith('bottom') ? 1 : -1;
    return g && p.ax === right && p.ay === low && Math.abs(p.x - g.x) <= NEAR && Math.abs(y - g.y) <= NEAR ? { ...p, y, ghost: true } : p;
  }

  /** The race column, when the player has not placed it: the leaderboard's spot, or a free one if something was moved there. */
  private racePlace(el: HTMLElement): Place | undefined {
    const board = this.saved.board?.place, s = this.scale('race'), w = (el.offsetWidth || 250) * s;
    const at = board ? boxOf({ ...board, s }, w, RACE_H * s, innerWidth, innerHeight) : { x: innerWidth - 14 - w, y: 202, w, h: RACE_H * s };
    const seen = BLOCKS.filter((o) => o.id !== 'race' && !this.saved[o.id]?.off).map((o) => ({ moved: !!this.saved[o.id]?.place, box: this.box(o.id) })).filter((o): o is { moved: boolean; box: Box } => !!o.box);
    const to = freeSpot(at, seen.filter((o) => o.moved).map((o) => o.box), seen.map((o) => o.box), innerWidth, innerHeight);
    return to === at && !board ? undefined : placeOf(to, s, innerWidth, innerHeight, true);
  }

  private save() {
    try {
      if (Object.keys(this.saved).length) localStorage.setItem(KEY, JSON.stringify(this.saved)); else localStorage.removeItem(KEY);
    } catch { /* storage unavailable */ }
  }

  private box(id: string): Box | null {
    const r = this.els.get(id)?.getBoundingClientRect();
    return r && r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
  }

  private set(id: string, next: Saved | null) {
    if (next && (next.place || next.s || next.off)) this.saved[id] = next; else delete this.saved[id];
    this.apply();
    this.save();
    this.drawHandles();
  }

  private moveTo(id: string, x: number, y: number, snapped: boolean) {
    const b = this.box(id), block = BLOCKS.find((o) => o.id === id)!;
    if (!b) return;
    const others = snapped ? BLOCKS.filter((o) => o.id !== id && !this.saved[o.id]?.off).map((o) => this.box(o.id)).filter((o): o is Box => !!o) : [];
    const to = snapped ? snap({ ...b, x, y }, others, innerWidth, innerHeight) : { ...b, x, y };
    const inside = { ...to, x: Math.max(0, Math.min(innerWidth - b.w, to.x)), y: Math.max(0, Math.min(innerHeight - Math.min(b.h, 120), to.y)) };
    this.set(id, { off: this.saved[id]?.off, place: this.place(block, inside, this.scale(id)) });
  }

  private resize(id: string, by: number) {
    const { place, off } = this.saved[id] ?? {}, s = clampScale(this.scale(id) + by);
    if (s !== this.scale(id)) this.set(id, place ? { off, place: { ...place, s } } : { off, s: s === 1 ? undefined : s });
  }

  private hide(id: string) {
    if (!BLOCKS.find((b) => b.id === id)?.keep) this.set(id, { ...this.saved[id], off: !this.saved[id]?.off });
  }

  edit() {
    if (this.ui) return;
    document.body.classList.remove('hud-off');
    document.body.classList.add('hud-edit');
    const ui = this.ui = document.createElement('div');
    ui.className = 'hud-editor';
    ui.innerHTML = `<div class="he-bar" role="dialog" aria-label="Edit HUD"><div class="he-title"><b>Edit HUD</b><span>Drag a block to move it. Pick one to resize or hide it.</span></div>
      <div class="he-row"><span class="he-name"></span><button type="button" data-do="smaller" aria-label="Smaller">−</button><em></em><button type="button" data-do="bigger" aria-label="Bigger">+</button>
      <button type="button" data-do="hide"></button><button type="button" data-do="undo">Reset block</button><i></i><button type="button" data-do="reset">Reset all</button><button type="button" class="he-done" data-do="done">Done</button></div></div>`;
    document.body.appendChild(ui);
    ui.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-do]')?.dataset.do, id = this.picked;
      if (act === 'done') this.close();
      else if (act === 'reset') { this.saved = {}; this.apply(); this.save(); this.drawHandles(); }
      else if (id && act === 'undo') this.set(id, null);
      else if (id && act === 'hide') this.hide(id);
      else if (id && act) this.resize(id, act === 'bigger' ? 0.1 : -0.1);
    });
    for (const b of BLOCKS) this.addHandle(b);
    // The bar moves too, to reach what is under it.
    const bar = ui.querySelector<HTMLElement>('.he-bar')!;
    let at = { x: 0, y: 0 }, was = at;
    drag(ui.querySelector('.he-title')!, () => { was = at; }, (dx, dy) => { at = { x: was.x + dx, y: was.y + dy }; bar.style.translate = `${at.x}px ${at.y}px`; });
    addEventListener('keydown', this.onKey, true);
    this.apply(); // blocks the camera hides are showing now
    this.pick(null);
    this.event('hud_edit_opened');
  }

  close() {
    if (!this.ui) return;
    removeEventListener('keydown', this.onKey, true);
    this.ui.remove();
    this.ui = null;
    this.handles.clear();
    document.body.classList.remove('hud-edit');
    this.apply();
    const ids = Object.keys(this.saved);
    this.event('hud_edit_closed', { moved: ids.filter((id) => this.saved[id].place).length, hidden: ids.filter((id) => this.saved[id].off) });
  }

  private addHandle(b: Block) {
    const h = document.createElement('button');
    h.type = 'button';
    h.className = 'he-block';
    h.innerHTML = '<span></span>';
    h.firstElementChild!.textContent = tr(b.name);
    h.setAttribute('aria-label', tr(b.name));
    h.addEventListener('focus', () => this.pick(b.id));
    let from: Box | null = null;
    drag(h, () => { this.pick(b.id); from = this.box(b.id); }, (dx, dy, free) => { if (from) this.moveTo(b.id, from.x + dx, from.y + dy, !free); });
    h.addEventListener('wheel', (e) => { e.preventDefault(); this.pick(b.id); this.resize(b.id, e.deltaY < 0 ? 0.05 : -0.05); }, { passive: false });
    this.handles.set(b.id, h);
    this.ui!.prepend(h);
  }

  private pick(id: string | null) { this.picked = id; this.drawHandles(); }

  private drawHandles() {
    if (!this.ui) return;
    for (const [id, h] of this.handles) {
      const b = this.box(id);
      h.style.display = b ? '' : 'none';
      if (b) Object.assign(h.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
      h.classList.toggle('on', id === this.picked);
      h.classList.toggle('off', !!this.saved[id]?.off);
    }
    const b = BLOCKS.find((o) => o.id === this.picked), saved = b && this.saved[b.id];
    this.ui.querySelector('.he-name')!.textContent = tr(b?.name ?? 'No block picked');
    this.ui.querySelector('.he-row em')!.textContent = b ? `${Math.round(this.scale(b.id) * 100)}%` : '';
    this.ui.querySelector('[data-do=hide]')!.textContent = tr(saved?.off ? 'Show' : 'Hide');
    for (const x of this.ui.querySelectorAll<HTMLButtonElement>('[data-do]')) {
      const act = x.dataset.do;
      x.disabled = act === 'done' ? false : act === 'reset' ? !Object.keys(this.saved).length : !b || (act === 'hide' && !!b.keep) || (act === 'undo' && !saved);
    }
  }

  /** The keyboard edits instead of driving. */
  private onKey = (e: KeyboardEvent) => {
    if (e.key === 'Tab' || ((e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement).closest?.('.he-bar'))) { e.stopImmediatePropagation(); return; }
    if (e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === 'Escape') { this.close(); return; }
    const id = this.picked, b = id && this.box(id), step = e.shiftKey ? 1 : 10;
    if (!id || !b) return;
    const to: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (to[e.key]) this.moveTo(id, b.x + to[e.key][0], b.y + to[e.key][1], false);
    else if (e.key === '+' || e.key === '=') this.resize(id, 0.05);
    else if (e.key === '-') this.resize(id, -0.05);
    else if (e.key === 'Delete' || e.key === 'Backspace') this.hide(id);
  };
}
