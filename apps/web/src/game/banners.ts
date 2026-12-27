// In-game banners at the top of the screen. Most show at once; `queue` ones (announcements, invitations) show one at a
// time, the first shown first, and wait while `pause` is on (the controls overlay is up).
import { esc } from './html';
import { ICONS } from './icons';

export type BannerTone = 'info' | 'warn' | 'bad' | 'good';

export interface BannerAction {
  label: string;
  /** Key that does the same, shown on keyboard and gamepad devices (hidden on touch, where the button is the way). */
  key?: string;
  run: () => void;
}

export interface Banner {
  /** Showing a banner with the same id replaces it in place. */
  id: string;
  title: string;
  detail?: string;
  tone?: BannerTone;
  /** Pulsing dot before the title: something happening right now. */
  live?: boolean;
  /** Icon before the title. */
  icon?: keyof typeof ICONS;
  /** More of the same waiting behind this one: a +N pill after the title. */
  more?: number;
  /** The first is the main button; the others are plain text links. */
  actions?: BannerAction[];
  /** Shows a close button. */
  close?: () => void;
  /** Hides itself after this long, ms (informational banners). */
  ms?: number;
  /** The title and text are clickable (opens more about it). */
  open?: () => void;
  /** Can wait its turn: one queued banner shows at a time, none while paused. Urgent ones (crash, wheel) leave it off. */
  queue?: boolean;
  /** Runs once, when it first becomes visible (a queued banner may wait a while). */
  onVisible?: () => void;
}

const FADE_MS = 300;

interface Shown { spec: Banner; node: HTMLElement; html: string; timer: number | null; seen: boolean }

export class Banners {
  readonly el = document.createElement('div');
  private shown = new Map<string, Shown>();
  private paused = false;

  constructor(parent: HTMLElement) {
    this.el.className = 'banners';
    this.el.setAttribute('role', 'status');
    this.el.setAttribute('aria-live', 'polite');
    parent.appendChild(this.el);
    // pointerup, not click: phones may not send a click while the touch controls hold other fingers.
    this.el.addEventListener('pointerup', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-banner]');
      const node = b?.closest<HTMLElement>('.banner');
      const s = node && this.shown.get(node.dataset.id!);
      if (!b || !s) return;
      const act = b.dataset.banner!;
      if (act === 'close') { this.hide(s.spec.id); s.spec.close?.(); } else if (act === 'open') s.spec.open?.(); else s.spec.actions?.[Number(act)]?.run();
    });
  }

  /** Shows or updates a banner; cheap to call every frame (the DOM only changes when the content does). */
  show(b: Banner): void {
    const html = render(b);
    let s = this.shown.get(b.id);
    if (!s) {
      const node = document.createElement('div');
      node.dataset.id = b.id;
      this.el.appendChild(node);
      s = { spec: b, node, html: '', timer: null, seen: false };
      this.shown.set(b.id, s);
    }
    if (s.spec.title !== b.title) s.seen = false; // a new message under the same id is seen afresh
    s.spec = b;
    s.node.className = `banner tone-${b.tone ?? 'info'}`;
    if (html !== s.html) s.node.innerHTML = s.html = html;
    if (b.ms !== undefined) {
      if (s.timer !== null) clearTimeout(s.timer);
      s.timer = window.setTimeout(() => this.hide(b.id), b.ms);
    }
    this.arrange();
  }

  /** Holds prompts back (true) or lets the first one through (false). */
  pause(on: boolean): void { this.paused = on; this.arrange(); }

  /** Queued banners one at a time (the oldest, unless paused); every other banner shows. */
  private arrange(): void {
    let shown = false;
    for (const s of this.shown.values()) {
      const visible = !s.spec.queue || (!this.paused && !shown);
      s.node.hidden = !visible;
      if (visible && s.spec.queue) shown = true;
      if (visible && !s.seen) { s.seen = true; s.spec.onVisible?.(); }
    }
  }

  hide(id: string): void {
    const s = this.shown.get(id);
    if (!s) return;
    this.shown.delete(id);
    if (s.timer !== null) clearTimeout(s.timer);
    delete s.node.dataset.id; // a tap while it fades must not reach a new banner with the same id
    s.node.classList.add('out');
    window.setTimeout(() => s.node.remove(), FADE_MS);
    this.arrange();
  }

  has(id: string): boolean { return this.shown.has(id); }
}

function render(b: Banner): string {
  const acts = (b.actions ?? []).map((a, i) => `<button type="button" class="${i ? 'banner-link' : 'banner-act'}" data-banner="${i}">${
    a.key ? `<kbd>${esc(a.key)}</kbd>` : ''}${esc(a.label)}</button>`).join('');
  return `<div class="banner-text"${b.open ? ' data-banner="open" role="button" tabindex="-1"' : ''}><b>${b.live ? '<i></i>' : ''}${b.icon ? `<span class="banner-icon">${ICONS[b.icon]}</span>` : ''}${esc(b.title)}${b.more ? `<em class="banner-more">+${b.more}</em>` : ''}</b>${b.detail ? `<span>${esc(b.detail)}</span>` : ''}</div>${
    acts ? `<div class="banner-acts">${acts}</div>` : ''}${b.close ? '<button type="button" class="banner-x" data-banner="close" aria-label="Close">&times;</button>' : ''}`;
}
