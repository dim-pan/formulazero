// Rebindable keyboard and controller layout. Defaults are the built-in layout; the player's changes are saved in this browser.
import type { Action } from './controls';

export type DriveBind = 'throttle' | 'brake' | 'steerLeft' | 'steerRight' | 'boost' | 'lookBack' | 'lookLeft' | 'lookRight';
export type BindId = Action | DriveBind;

/** Keyboard keys per binding (KeyboardEvent.code), at most KB_SLOTS each. */
export type KeyMap = Record<BindId, string[]>;
/** Controller button per binding (standard mapping index), or none. */
export type PadMap = Record<BindId, number | null>;

export const KB_SLOTS = 2;
/** Esc always pauses and closes menus (and cancels a rebind), so it can't be moved or taken. */
export const LOCKED: ReadonlySet<BindId> = new Set(['pause']);
const RESERVED_KEYS = new Set(['Escape']);
/** Keys the browser or OS acts on (Cmd shortcuts, F5 reload, Tab focus...), or that send no code: never bound. */
const UNSAFE = /^$|^(Meta|OS)(Left|Right)$|^F\d+$|^(Tab|Backspace|ContextMenu|CapsLock|NumLock|ScrollLock|PrintScreen|Pause|Unidentified)$/;
/** A key that may be bound. */
export const bindable = (code: string): boolean => !RESERVED_KEYS.has(code) && !UNSAFE.test(code);
const STORE_KEY = 'fz.binds';

export const BIND_LABEL: Record<BindId, string> = {
  throttle: 'Throttle', brake: 'Brake · reverse', steerLeft: 'Steer left', steerRight: 'Steer right',
  reset: 'Restart', rewind: 'Rewind 3 s', pause: 'Pause',
  shiftUp: 'Shift up', shiftDown: 'Shift down',
  boost: 'Overtake boost', aero: 'Aero mode', slipstream: 'Hold the slipstream',
  camera: 'Next camera', lookBack: 'Look back', lookLeft: 'Look left', lookRight: 'Look right',
  board: 'Leaderboard', compare: 'Compare with your best lap', tuning: 'Settings', telemetry: 'Download telemetry', mute: 'Mute', hud: 'Hide / show HUD', help: 'Controls',
};

export const BIND_GROUPS: { title: string; ids: BindId[] }[] = [
  { title: 'Drive', ids: ['throttle', 'brake', 'steerLeft', 'steerRight'] },
  { title: 'Session', ids: ['reset', 'rewind', 'pause'] },
  { title: 'Gears', ids: ['shiftUp', 'shiftDown'] },
  { title: 'Energy & aero', ids: ['boost', 'aero', 'slipstream'] },
  { title: 'Camera', ids: ['camera', 'lookBack', 'lookLeft', 'lookRight'] },
  { title: 'Other', ids: ['board', 'compare', 'tuning', 'telemetry', 'mute', 'hud', 'help'] },
];
export const BIND_IDS: BindId[] = BIND_GROUPS.flatMap((g) => g.ids);
const DRIVE: ReadonlySet<BindId> = new Set<DriveBind>(['throttle', 'brake', 'steerLeft', 'steerRight', 'boost', 'lookBack', 'lookLeft', 'lookRight']);
export const isAction = (id: BindId): id is Action => !DRIVE.has(id);

// Keyboard layout follows the official 2026 game's defaults: Space/Shift gears, M overtake (E too: reachable while holding W), Q holds the slipstream,
// F straight mode, X rewind, Esc pause, C camera, End/Delete/Page Down to look around (B also looks back).
export const DEFAULT_KEYS: KeyMap = {
  throttle: ['KeyW', 'ArrowUp'], brake: ['KeyS', 'ArrowDown'], steerLeft: ['KeyA', 'ArrowLeft'], steerRight: ['KeyD', 'ArrowRight'],
  reset: ['KeyR'], rewind: ['KeyX'], pause: ['Escape'],
  shiftUp: ['Space'], shiftDown: ['ShiftLeft', 'ShiftRight'],
  boost: ['KeyM', 'KeyE'], aero: ['KeyF'], slipstream: ['KeyQ'],
  camera: ['KeyC'], lookBack: ['KeyB', 'End'], lookLeft: ['Delete'], lookRight: ['PageDown'],
  board: ['KeyL'], compare: ['KeyV'], tuning: ['KeyG'], telemetry: ['KeyT'], mute: ['KeyN'], hud: ['KeyU'], help: ['KeyH'],
};

// Standard-mapping buttons: 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 8 View, 9 Start, 10 L3, 11 R3, 12-15 D-pad.
export const DEFAULT_PAD: PadMap = {
  throttle: 7, brake: 6, steerLeft: null, steerRight: null,
  reset: 9, rewind: 8, pause: null,
  shiftUp: 5, shiftDown: 4,
  boost: 0, aero: 2, slipstream: 1,
  camera: 3, lookBack: 11, lookLeft: null, lookRight: null,
  board: null, compare: null, tuning: null, telemetry: null, mute: null, hud: null, help: null,
};

/** Which controller stick steers; the other one moves the camera. */
export type Stick = 'left' | 'right';
export const stickLabel = (s: Stick): string => (s === 'left' ? 'Left stick' : 'Right stick');
/** Standard-mapping axes: 0/1 left stick x/y, 2/3 right stick x/y. */
export const stickAxes = (s: Stick): [x: number, y: number] => (s === 'left' ? [0, 1] : [2, 3]);

const PAD_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Start', 'L3', 'R3', 'D-pad ↑', 'D-pad ↓', 'D-pad ←', 'D-pad →', 'Home'];
export const padLabel = (b: number): string => PAD_NAMES[b] ?? `Button ${b}`;

const KEY_NAMES: Record<string, string> = {
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc', Delete: 'Del', Insert: 'Ins',
  PageDown: 'PgDn', PageUp: 'PgUp', ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl',
  AltLeft: 'Alt', AltRight: 'Alt', MetaLeft: 'Cmd', MetaRight: 'Cmd', CapsLock: 'Caps', Backquote: '`', Minus: '-',
  Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
};
/** The printed key for a code on this keyboard's layout (Chrome tells us; else the US layout). */
let layout: ReadonlyMap<string, string> | null = null;

/** A key's label; `side` tells left and right modifiers apart (the rebinding screen). */
export function keyLabel(code: string, side = false): string {
  if (side && /^(Shift|Control|Alt|Meta)(Left|Right)$/.test(code)) return `${code.endsWith('Left') ? 'L' : 'R'} ${KEY_NAMES[code]}`;
  const printed = layout?.get(code);
  if (printed && printed.trim()) return printed.toUpperCase(); // the map only has the printing keys
  if (KEY_NAMES[code]) return KEY_NAMES[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6).replace('Add', '+').replace('Subtract', '-').replace('Multiply', '*').replace('Divide', '/').replace('Decimal', '.')}`;
  return code;
}

/** Overrides as saved: only what differs from the defaults, so new defaults still reach players who changed other keys. */
interface Saved { kb?: Partial<Record<string, unknown>>; pad?: Partial<Record<string, unknown>>; stick?: unknown }

export class Bindings {
  kb: KeyMap = structuredClone(DEFAULT_KEYS);
  pad: PadMap = { ...DEFAULT_PAD };
  steerStick: Stick = 'left';
  /** The rebinding screen is waiting for a key or button: the game ignores input meanwhile. */
  capturing = false;
  private byCode = new Map<string, BindId[]>();
  private listeners = new Set<() => void>();

  constructor(saved: Saved | null = null) {
    if (saved) this.apply(saved);
    this.index();
  }

  /** Called after every change (and once the keyboard layout is known). */
  onChange(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  /** Bindings a key drives. */
  forCode(code: string): readonly BindId[] { return this.byCode.get(code) ?? []; }

  /** Sets one keyboard slot; a key used elsewhere moves here, and that binding takes this slot's old key. */
  setKey(id: BindId, slot: number, code: string | null): boolean {
    if (LOCKED.has(id) || slot < 0 || slot >= KB_SLOTS || (code !== null && !bindable(code))) return false;
    const old = this.kb[id][slot] ?? null;
    if (code) {
      for (const other of BIND_IDS) {
        const i = this.kb[other].indexOf(code);
        if (i < 0 || (other === id && i === slot)) continue;
        if (old && (other === id || !this.kb[other].includes(old))) this.kb[other][i] = old;
        else this.kb[other].splice(i, 1);
      }
    }
    const keys = this.kb[id].slice();
    if (code) keys[Math.min(slot, keys.length)] = code; else keys.splice(slot, 1);
    this.kb[id] = keys.filter((c, i) => !!c && keys.indexOf(c) === i).slice(0, KB_SLOTS);
    this.changed();
    return true;
  }

  /** Sets the controller button; a button used elsewhere moves here, and that binding takes this one's old button. */
  setPad(id: BindId, button: number | null): boolean {
    if (LOCKED.has(id)) return false;
    const old = this.pad[id];
    if (button !== null) for (const other of BIND_IDS) if (other !== id && this.pad[other] === button) this.pad[other] = old;
    this.pad[id] = button;
    this.changed();
    return true;
  }

  setStick(s: Stick): void {
    if (s === this.steerStick) return;
    this.steerStick = s;
    this.changed();
  }

  /** The stick that moves the camera. */
  get lookStick(): Stick { return this.steerStick === 'left' ? 'right' : 'left'; }

  reset(): void {
    this.kb = structuredClone(DEFAULT_KEYS);
    this.pad = { ...DEFAULT_PAD };
    this.steerStick = 'left';
    this.changed();
  }

  get custom(): boolean { const d = this.diff(); return Object.keys(d.kb ?? {}).length + Object.keys(d.pad ?? {}).length > 0 || !!d.stick; }

  /** Keyboard labels for some bindings, without repeats (both Shift keys read "Shift"). */
  keyLabels(...ids: BindId[]): string[] {
    const codes = Array.from({ length: KB_SLOTS }, (_, i) => ids.map((id) => this.kb[id][i])).flat(); // first keys first: A D ← →
    return [...new Set(codes.filter((c): c is string => !!c).map((c) => keyLabel(c)))];
  }
  /** Controller labels for some bindings. */
  padLabels(...ids: BindId[]): string[] { return ids.map((id) => this.pad[id]).filter((b): b is number => b !== null).map(padLabel); }

  /** Only what differs from the defaults. */
  diff(): Saved {
    const kb: Record<string, string[]> = {};
    const pad: Record<string, number | null> = {};
    for (const id of BIND_IDS) {
      if (this.kb[id].join() !== DEFAULT_KEYS[id].join()) kb[id] = this.kb[id];
      if (this.pad[id] !== DEFAULT_PAD[id]) pad[id] = this.pad[id];
    }
    return this.steerStick === 'left' ? { kb, pad } : { kb, pad, stick: this.steerStick };
  }

  /** The keyboard layout became known: labels may read differently. */
  relabel(): void { for (const fn of this.listeners) fn(); }

  private apply(s: Saved): void {
    if (s.stick === 'right') this.steerStick = 'right';
    const kbSet = new Set<BindId>(), padSet = new Set<BindId>();
    for (const id of BIND_IDS) {
      if (LOCKED.has(id)) continue;
      const k = s.kb?.[id];
      if (Array.isArray(k) && k.every((c) => typeof c === 'string' && bindable(c))) { this.kb[id] = (k as string[]).slice(0, KB_SLOTS); kbSet.add(id); }
      const p = s.pad?.[id];
      if (p === null || (typeof p === 'number' && Number.isInteger(p) && p >= 0 && p < 64)) { this.pad[id] = p; padSet.add(id); }
    }
    // The player's choices win over defaults that took the same key or button since (saved overrides only).
    const keys = new Set([...kbSet].flatMap((id) => this.kb[id]));
    const buttons = new Set([...padSet].map((id) => this.pad[id]).filter((b) => b !== null));
    for (const id of BIND_IDS) {
      if (!kbSet.has(id)) this.kb[id] = this.kb[id].filter((c) => !keys.has(c));
      const b = this.pad[id];
      if (!padSet.has(id) && b !== null && buttons.has(b)) this.pad[id] = null;
    }
  }

  private index(): void {
    this.byCode.clear();
    for (const id of BIND_IDS) for (const c of this.kb[id]) this.byCode.set(c, [...(this.byCode.get(c) ?? []), id]);
  }

  private changed(): void {
    this.index();
    save(this.diff());
    for (const fn of this.listeners) fn();
  }
}

function load(): Saved | null {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as Saved | null; } catch { return null; }
}
function save(s: Saved): void {
  try {
    if (!Object.keys(s.kb ?? {}).length && !Object.keys(s.pad ?? {}).length && !s.stick) localStorage.removeItem(STORE_KEY);
    else localStorage.setItem(STORE_KEY, JSON.stringify(s));
  } catch { /* storage unavailable */ }
}

/** The player's bindings, shared by the controls, the help screens and the hints. */
export const binds = new Bindings(load());

// Chrome reports the printed key for each code, so an AZERTY player sees Z where a US keyboard has W.
try {
  (navigator as Navigator & { keyboard?: { getLayoutMap(): Promise<ReadonlyMap<string, string>> } }).keyboard?.getLayoutMap()
    .then((m) => { layout = m; binds.relabel(); }).catch(() => {});
} catch { /* not supported */ }
