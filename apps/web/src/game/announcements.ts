// In-game announcements: unread live ones queue newest first, as a banner that opens a modal with a Next button.
import type { Banners } from './banners';
import { esc } from './html';
import { track } from './analytics';
import type { RoomNotice } from './multiplayer/raceUi';
import { parseCta, type Cta } from './cta';
import { matches, type PlayerContext, type Segment } from './segments';

/** Runs in-game button actions; `available` false hides the button. */
export interface CtaRunner { available(c: Cta): boolean; run(c: Cta): void }

/** A screen that covers the banners (the race room, results) and shows the announcement itself. */
export interface NoticeSurface { readonly screenUp: boolean; notice: RoomNotice | null }

export interface Announcement extends Segment {
  id: number;
  title: string;
  summary: string | null;
  body: string | null;
  image_url: string | null;
  cta_label: string | null;
  cta_target: string | null;
}

export type Platform = 'desktop' | 'mobile';

/** VITE_ANNOUNCEMENTS: desktop, mobile, both (or 1). Unset or anything else: off. */
export function announcementsOn(flag: unknown, platform: Platform): boolean {
  const v = String(flag ?? '').trim().toLowerCase();
  return v === 'both' || v === '1' || v === 'true' || v === platform;
}

const POLL_MS = 5 * 60_000;
/** Nothing known about the player: only untargeted announcements match. */
const NOBODY: PlayerContext = { track: null, device: null, audience: null, signedIn: null };
const DISMISSED_KEY = 'fz.announce.dismissed';
const ID = 'announce';
// Clicks this soon after opening are the tap that opened it (touch sends a click after the banner's pointerup).
const GHOST_CLICK_MS = 500;


const storedDismissed = (): number[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((n): n is number => typeof n === 'number') : [];
  } catch { return []; }
};

/** Modal paragraphs from plain text: blank lines split paragraphs, single newlines break lines. */
export const paragraphs = (text: string): string =>
  text.trim().split(/\n\s*\n/).map((p) => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`).join('');

/** Live announcements this player hasn't dismissed and is targeted by, newest first; in multiplayer, none that only send you there. */
export const unread = (live: Announcement[], dismissed: ReadonlySet<number>, p: PlayerContext | null, inMultiplayer = false): Announcement[] =>
  live.filter((x) => !dismissed.has(x.id) && matches(x, p ?? NOBODY) && !(inMultiplayer && parseCta(x.cta_target ?? '')?.kind === 'multiplayer'));

export class Announcements {
  /** The details modal is open (the game pauses behind it). */
  open = false;
  /** Live announcements for this platform, newest first. */
  private live: Announcement[] = [];
  /** Unread live ones for this player, newest first (rebuilt when live, dismissed or the player change). */
  private queue: Announcement[] = [];
  private queueKey = '';
  private dismissedVersion = 0;
  /** The one in the open modal (a poll may change the queue meanwhile). */
  private reading: Announcement | null = null;
  /** The Next count the open modal shows. */
  private shownMore = -1;
  private openedAt = -Infinity;
  private polledAt = -Infinity;
  private shownId: number | null = null;
  private modal = document.createElement('div');
  private dismissed = new Set(storedDismissed());
  /** The multiplayer room, when in one. */
  room: (() => NoticeSurface | null) | null = null;
  /** In-game actions (game:...); without it only links show a button. */
  actions: CtaRunner | null = null;
  /** Who is playing, for targeted announcements; without it only untargeted ones show. */
  player: (() => PlayerContext) | null = null;

  /** `active`: the player is on track and free to read (not loading, in a menu or a race). */
  constructor(private banners: Banners, private platform: Platform, private active: () => boolean,
    private api = { url: import.meta.env.VITE_SUPABASE_URL as string | undefined, key: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined }) {
    this.modal.className = 'modal-backdrop announce-modal hidden';
    document.body.appendChild(this.modal);
    this.modal.addEventListener('click', (e) => {
      if (performance.now() - this.openedAt < GHOST_CLICK_MS) return;
      const t = e.target as HTMLElement;
      if (t === this.modal || t.closest('.modal-close')) this.close();
      else if (t.closest('[data-announce="cta"]')) this.cta();
      else if (t.closest('[data-announce="next"]')) this.next();
    });
  }

  private get current(): Announcement | null { return this.queue[0] ?? null; }
  /** Unread waiting behind `a` (or behind the first in the queue). */
  private moreAfter(a: Announcement | null): number { return Math.max(0, this.queue.filter((x) => x.id !== a?.id).length - (a ? 0 : 1)); }
  /** Where `a` sits in the queue (1 = first) and the queue's length, for analytics. */
  private place(a: Announcement): { position: number; queue: number } { return { position: this.queue.findIndex((x) => x.id === a.id) + 1, queue: this.queue.length }; }

  /** Rebuilds the queue when the live list, dismissals or the player changed. */
  private refresh(): void {
    const p = this.player?.() ?? null;
    const mp = !!this.room;
    const key = `${this.live.length}:${this.live[0]?.id}:${this.dismissedVersion}:${p?.track}:${p?.device}:${p?.audience}:${p?.signedIn}:${mp}`;
    if (key === this.queueKey) return;
    this.queueKey = key;
    this.queue = unread(this.live, this.dismissed, p, mp);
  }

  /** Each frame: polls every few minutes, keeps the first unread announcement on screen while active. */
  update(): void {
    if (!this.api.url || !this.api.key) return;
    const room = this.room?.() ?? null;
    const inRoom = !!room?.screenUp;
    if (this.open && !inRoom && !this.active()) this.hideModal(); // e.g. a race countdown started: don't hold the car
    if (performance.now() - this.polledAt > POLL_MS && !document.hidden) void this.poll();
    this.refresh();
    if (this.open && this.reading && this.moreAfter(this.reading) !== this.shownMore) this.render(this.reading); // queue changed under the modal
    const a = this.current;
    const more = this.moreAfter(null);
    if (room) room.notice = inRoom && a ? { id: a.id, title: a.title, summary: a.summary ?? undefined, more, open: () => this.show(), close: () => this.dismiss(a, 'closed') } : null;
    if (!a || inRoom || !this.active()) {
      if (this.banners.has(ID)) this.banners.hide(ID);
      if (a && inRoom) this.noteShown(a, 'room');
      return;
    }
    this.banners.show({
      id: ID, icon: 'megaphone', title: a.title, detail: a.summary ?? undefined, more, open: () => this.show(),
      queue: true, onVisible: () => this.noteShown(a, 'banner'), // counted once it is on screen, not while it waits
      actions: [{ label: 'More', run: () => this.show() }], close: () => this.dismiss(a, 'closed'),
    });
  }

  /** Counts an announcement as seen once, where it first appeared. */
  private noteShown(a: Announcement, where: 'banner' | 'room' | 'next'): void {
    if (this.shownId !== a.id) { this.shownId = a.id; track('announcement_shown', { id: a.id, where, ...this.place(a) }); }
  }

  private async poll(): Promise<void> {
    this.polledAt = performance.now();
    try {
      // The table only lets players read what is live now; refresh() keeps the unread ones that fit this player.
      const res = await fetch(`${this.api.url}/rest/v1/announcements?select=id,title,summary,body,image_url,cta_label,cta_target,tracks,devices,audience,signed_in`
        + `&platforms=cs.%7B${this.platform}%7D&order=starts_at.desc,id.desc&limit=20`, { headers: { apikey: this.api.key! } });
      if (!res.ok) return;
      this.live = (await res.json()) as Announcement[];
      this.queueKey = '';
    } catch { /* offline: keep what we have */ }
  }

  /** Opens the first unread one from the banner or the room. */
  private show(): void {
    const a = this.current;
    if (!a) return;
    this.openedAt = performance.now();
    this.render(a);
    track('announcement_opened', { id: a.id, via: 'banner', ...this.place(a) });
  }

  /** Fills the modal with `a` and shows it; the Next button counts what waits behind it. */
  private render(a: Announcement): void {
    this.open = true;
    this.reading = a;
    this.shownMore = this.moreAfter(a);
    const cta = a.cta_label && this.ctaFor(a) ? `<button type="button" class="settings-btn announce-cta" data-announce="cta">${esc(a.cta_label)}</button>` : '';
    const next = this.shownMore ? `<button type="button" class="settings-btn" data-announce="next">Next (${this.shownMore} more)</button>` : '';
    this.modal.innerHTML = `
      <div class="modal announce" role="dialog" aria-modal="true" aria-label="${esc(a.title)}">
        <div class="modal-head"><span>${esc(a.title)}</span><button class="modal-close" type="button" aria-label="Close">✕</button></div>
        <div class="modal-body announce-body">
          ${a.image_url ? `<img class="announce-img" src="${esc(a.image_url)}" alt="" onerror="this.remove()">` : ''}
          <div class="announce-text">
            ${a.summary ? `<p class="announce-sum">${esc(a.summary)}</p>` : ''}
            ${a.body ? paragraphs(a.body) : ''}
            ${cta || next ? `<div class="announce-acts">${next}${cta}</div>` : ''}
          </div>
        </div>
      </div>`;
    this.modal.classList.remove('hidden');
  }

  close(): void {
    const a = this.reading;
    if (!this.open) return;
    this.hideModal();
    if (a) this.dismiss(a, 'read'); // read it: no need to keep the banner up
  }

  /** Marks this one read and opens the next unread one in its place (no click guard: the window was already open). */
  private next(): void {
    const a = this.reading;
    if (!a) return;
    this.dismiss(a, 'read');
    this.refresh();
    const to = this.current;
    track('announcement_next', { id: a.id, to: to?.id ?? null, left: this.queue.length });
    if (!to) { this.hideModal(); return; }
    this.noteShown(to, 'next');
    this.render(to);
    track('announcement_opened', { id: to.id, via: 'next', ...this.place(to) });
  }

  private hideModal(): void {
    this.open = false;
    this.reading = null;
    this.modal.classList.add('hidden');
  }

  private dismiss(a: Announcement, how: 'closed' | 'read'): void {
    if (this.dismissed.has(a.id)) return;
    const at = this.place(a);
    this.dismissed.add(a.id);
    this.dismissedVersion++;
    // Kept well past the poll's 20 live rows, so a long-running one never comes back after a reload.
    try { localStorage.setItem(DISMISSED_KEY, JSON.stringify([...this.dismissed].slice(-100))); } catch { /* private mode: hidden this visit */ }
    if (this.current?.id === a.id) this.banners.hide(ID);
    track('announcement_dismissed', { id: a.id, how, ...at });
  }

  /** The button's action, if it can run here. */
  private ctaFor(a: Announcement): Cta | null {
    const c = a.cta_target ? parseCta(a.cta_target) : null;
    return !c ? null : c.kind === 'link' ? c : this.actions?.available(c) ? c : null;
  }

  private cta(): void {
    const a = this.reading;
    const c = a && this.ctaFor(a);
    if (!a || !c) return;
    track('announcement_cta', { id: a.id, target: a.cta_target, kind: c.kind });
    this.close();
    if (c.kind !== 'link') this.actions!.run(c);
    // A same-site link in a race room opens beside it, so the player keeps their place.
    else if (c.local && !this.room?.()?.screenUp) location.href = c.url;
    else window.open(c.url, '_blank', 'noopener');
  }
}
