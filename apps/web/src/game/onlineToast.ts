// Time trial: open public races under the session panel (or a prompt to start one), and a note when a driver waits alone.
import type { PublicRoom } from '@fz/net/messages';
import { ACTIVE_TRACKS } from '../track/registry';
import { track } from './analytics';
import type { Banners } from './banners';
import { FLAGS } from './flags';
import { newRoomCode, publicRooms } from './multiplayer/client';

// Lone drivers give up after about half a minute, so check often.
const POLL_MS = 15_000;
/** Rooms listed in the block. */
const ROWS = 3;
/** Closing the note hides it this long (saved in this browser). */
const SNOOZE_MS = 15 * 60_000;
const KEY = 'fz.onlineToast.until';
const snoozed = (): boolean => { try { return Date.now() < Number(localStorage.getItem(KEY) ?? 0); } catch { return false; } };

const ID = 'online';
const lone = (r: PublicRoom) => r.players === 1 && r.phase === 'lobby';
const status = (r: PublicRoom) => lone(r) ? 'waiting for you' : r.phase === 'lobby' ? 'starting soon' : r.phase === 'results' ? 'next race soon' : 'racing';
const trackLabel = (id: string) => { const t = ACTIVE_TRACKS.find((x) => x.id === id); return t ? `${FLAGS[t.country]}${t.name}` : id; };

export class OnlineToast {
  private room: PublicRoom | null = null;
  private rooms: PublicRoom[] | null = null;
  private seen = new Set<string>();
  private panelSeen = false;
  private panelHtml = '';
  private panel: HTMLElement | null = null;
  /** Last check, ms (checks run while driving, the first one as soon as the car is on track). */
  private polledAt = -Infinity;
  private wasActive = false;

  /** `active`: time trial on track (not in a race, menu or replay). `playable`: this version has the track. `here`: the track we drive. */
  constructor(private banners: Banners, private active: () => boolean, private playable: (track: string) => boolean, private here: () => string,
    /** False where no race can be hosted (player-made tracks): only races to join are listed. */
    private hosts = true) {}

  private join(room: PublicRoom, from: 'toast' | 'panel'): void {
    track(from === 'toast' ? 'online_toast_join' : 'online_panel_join', { track: room.track, players: room.players, phase: room.phase, lone: lone(room) });
    location.href = `/?room=${room.code}&map=${encodeURIComponent(room.track)}&public=1`;
  }

  /** No open race: start a public one on this track; Quick play sends the next players to it. */
  private create(): void {
    track('online_panel_create', { track: this.here() });
    location.href = `/?room=${newRoomCode()}&map=${encodeURIComponent(this.here())}&public=1`;
  }

  private close(room: PublicRoom): void {
    track('online_toast_closed', { players: room.players });
    try { localStorage.setItem(KEY, String(Date.now() + SNOOZE_MS)); } catch { /* private mode: hidden for this visit */ }
    this.show(null);
  }

  private async poll(): Promise<void> {
    this.polledAt = performance.now();
    if (document.hidden) { this.polledAt = -Infinity; return; } // checked again once the tab is back
    this.rooms = (await publicRooms()).filter((r) => this.playable(r.track) && r.players > 0);
    this.draw();
    const waiting = this.rooms.find(lone) ?? null;
    this.show(this.active() && !snoozed() ? waiting : null);
  }

  /** The block under the session panel: up to ROWS open races, lone drivers first; none: start one. */
  private draw(): void {
    const col = document.querySelector<HTMLElement>('.session-col');
    if (!col || !this.rooms) return;
    if (!this.panel) {
      this.panel = document.createElement('div');
      this.panel.className = 'mp-mini';
      this.panel.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('[data-code],[data-create]');
        if (!b) return;
        e.stopPropagation();
        const room = this.rooms?.find((r) => r.code === b.dataset.code);
        if (room) this.join(room, 'panel'); else this.create();
      });
    }
    this.panel.classList.toggle('hidden', !this.hosts && !this.rooms.length);
    if (this.panel.parentElement !== col) col.appendChild(this.panel);
    const list = [...this.rooms].sort((a, b) => Number(lone(b)) - Number(lone(a))).slice(0, ROWS);
    const online = this.rooms.reduce((n, r) => n + r.players, 0);
    // A driver alone in a lobby only races once someone joins: the whole block says so.
    const waiting = this.rooms.filter(lone).length;
    this.panel.classList.toggle('waiting', waiting > 0);
    const head = waiting
      ? `<div class="mp-mini-head"><em><i></i>${waiting === 1 ? '1 driver waiting for you' : `${waiting} drivers waiting for you`}</em></div>`
      : `<div class="mp-mini-head"><span>Multiplayer</span>${online ? `<em><i></i>${online} racing</em>` : ''}</div>`;
    const html = `${head}${list.length
      ? list.map((r) => `<button type="button" class="mp-mini-row${lone(r) ? ' lone' : ''}" data-code="${r.code}"><span>${trackLabel(r.track)}</span><em>${r.players}/${r.maxCars} &middot; ${status(r)}</em><b>${lone(r) ? 'Race them' : 'Join'}</b></button>`).join('')
      : '<button type="button" class="mp-mini-row cta" data-create="1"><span>No open races</span><em>Start one, others join you</em><b>Race</b></button>'}`;
    if (this.panelHtml !== html) { this.panelHtml = html; this.panel.innerHTML = html; } // the shown HTML may be translated
    if (!this.panelSeen) { this.panelSeen = true; track('online_panel_shown', { rooms: this.rooms.length, players: online }); }
  }

  /** A driver alone in a public room: a stressed note, since joining is what starts their race. */
  private show(room: PublicRoom | null): void {
    this.room = room;
    if (!room) { this.banners.hide(ID); return; }
    // Desktop already shows it in the green panel under the session panel; phones have no panel, so a banner.
    if (!document.body.classList.contains('is-touch')) return;
    if (!this.seen.has(room.code)) { this.seen.add(room.code); track('online_toast_shown', { track: room.track, players: room.players, phase: room.phase }); }
    this.banners.show({
      id: ID, live: true, tone: 'good', title: '1 driver waiting for you', queue: true,
      actions: [{ label: 'Race', run: () => this.join(room, 'toast') }],
      close: () => this.close(room),
    });
  }

  /** Each frame: hides the note at once when the player leaves the track (menus, pause); checks for races while driving. */
  update(): void {
    const active = this.active();
    if (active && !this.wasActive) this.polledAt = -Infinity; // back from a pause or menu: the list may be stale
    this.wasActive = active;
    if (!active) { if (this.room) this.show(null); return; }
    if (performance.now() - this.polledAt > POLL_MS) void this.poll();
  }
}
