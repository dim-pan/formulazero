// Time-trial leaderboard panel and the one-time name prompt.
import { formatLap } from './laptimer';
import type { BoardRow } from './online';
import { trackInfo } from '../track/registry';
import { esc } from './html';
import { BOARD_INPUTS, INPUT_LABEL, inputOf, type BoardInput } from './inputs';
import { tr } from './i18n';


const svg = (body: string) => `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
export const INPUT_ICONS: Record<BoardInput, string> = {
  keyboard: svg('<rect x="1.5" y="4" width="13" height="8" rx="1.5"/><path d="M4 6.5h.01M6.5 6.5h.01M9 6.5h.01M11.5 6.5h.01M5 9.5h6"/>'),
  controller: svg('<path d="M5 4.5h6a3.5 3.5 0 0 1 3.4 4.3l-.6 2.6a1.6 1.6 0 0 1-2.8.6L9.6 10H6.4L5 12a1.6 1.6 0 0 1-2.8-.6l-.6-2.6A3.5 3.5 0 0 1 5 4.5z"/><path d="M5 6.5v2M4 7.5h2M10.5 7h.01M11.5 8.5h.01"/>'),
  wheel: svg('<circle cx="8" cy="8" r="6.2"/><circle cx="8" cy="8" r="1.6"/><path d="M2 7.2l4.4.4M14 7.2l-4.4.4M8 9.6V14"/>'),
  phone: svg('<rect x="4.5" y="1.5" width="7" height="13" rx="1.6"/><path d="M7.2 12.3h1.6"/>'),
};


/** Icon for the input a lap was set with; nothing for laps from before inputs were recorded. */
export const inputMark = (device: string | null | undefined): string => {
  const i = inputOf(device);
  return i ? ` <i class="board-input" title="${INPUT_LABEL[i]}">${INPUT_ICONS[i]}</i>` : '';
};

const INPUT_KEY = 'fz.board.input';
/** The board filter last picked in this browser (shared by the game and the home screen). */
export const storedInput = (): BoardInput | null => {
  try { const v = localStorage.getItem(INPUT_KEY); return BOARD_INPUTS.includes(v as BoardInput) ? v as BoardInput : null; } catch { return null; }
};
export const storeInput = (v: BoardInput | null) => { try { if (v) localStorage.setItem(INPUT_KEY, v); else localStorage.removeItem(INPUT_KEY); } catch { /* private mode */ } };

/** Filter pills: All, then each input. `on`: the shown filter (null: All). */
export const inputPills = (on: BoardInput | null, cls: string): string =>
  `<button type="button" class="${cls}${on === null ? ' on' : ''}" data-input="">All</button>` + BOARD_INPUTS.map((i) =>
    `<button type="button" class="${cls}${on === i ? ' on' : ''}" data-input="${i}" title="${INPUT_LABEL[i]}">${INPUT_ICONS[i]}<span>${INPUT_LABEL[i]}</span></button>`).join('');
/** The filter a pill stands for (null: All). */
export const pillInput = (b: HTMLElement): BoardInput | null => (b.dataset.input || null) as BoardInput | null;
/** Picks a filter: lights its pill under `root` and remembers it in this browser. */
export const pickInput = (root: ParentNode, v: BoardInput | null) => {
  for (const b of root.querySelectorAll<HTMLElement>('[data-input]')) b.classList.toggle('on', pillInput(b) === v);
  storeInput(v);
};


/** Google "G" in one colour (follows the text colour). Path: Simple Icons, CC0. */
export const GOOGLE_G = `<svg class="google-g" viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z"/></svg>`;

/** The real 2026 qualifying pole at a circuit (registry.ts), shown as a reference row; null until known. */
export const realPoleMs = (track: string): number | null => trackInfo(track)?.realPoleMs ?? null;

export class LeaderboardView {
  private panel: HTMLElement;
  private list: HTMLElement;
  private mine: HTMLElement;
  private status: HTMLElement;
  private prompt: HTMLElement;
  private input: HTMLInputElement;
  private error: HTMLElement;
  private onName: ((name: string) => Promise<string | null>) | null = null;
  private rowsById = new Map<string, HTMLLIElement>();
  private times = new Map<string, number>();
  private drawn = false;
  promptOpen = false;
  /** The board's input filter (null: all); kept in this browser. */
  filter: BoardInput | null = storedInput();
  /** The filter changed: fetch that board. */
  onInput: (() => void) | null = null;
  /** A ghost picked (null: the shown one turned off). */
  onGhost: ((row: BoardRow | null) => void) | null = null;
  /** The player whose ghost is out. */
  ghostOf: string | null = null;
  private rowData = new Map<string, BoardRow>();
  /** Board position of each shown player. */
  readonly ranks = new Map<string, number>();
  /** Close asked for (phones, where the board is a modal). */
  onClose: (() => void) | null = null;
  /** Where the board must end (y, px): rows are dropped until it fits above. */
  floor = () => innerHeight;
  private top = 0;
  private total = 0;
  /** The daily challenge's board (today's times, no input split). */
  private daily = false;

  constructor(root: HTMLElement, private track: string) {
    this.panel = document.createElement('div');
    this.panel.className = 'panel board';
    this.panel.innerHTML = `<div class="board-head"><span class="board-title">LEADERBOARD<i class="board-live" title="Live"></i></span><span class="board-key">L</span><button type="button" class="modal-close board-close" aria-label="Close">✕</button></div><div class="board-online hidden"><i></i><span></span></div><div class="board-filter">${inputPills(storedInput(), 'board-pill')}</div><div class="board-body"><div class="board-sub"></div><ol class="board-list"></ol><ol class="board-list board-mine"></ol><div class="board-practice hidden"><span>Practice: car setup changed this run, laps aren't posted</span><button type="button" class="settings-btn">Reset to stock</button></div><div class="board-status"></div><div class="board-account hidden"></div></div>`;
    // Phones: the live count sits in the header, beside the title.
    if (document.body.classList.contains('is-touch')) this.panel.querySelector('.board-title')!.after(this.panel.querySelector('.board-online')!);
    // Phones: a backdrop behind the board, which shows as a modal there.
    const backdrop = document.createElement('div');
    backdrop.className = 'board-backdrop';
    root.append(backdrop, this.panel);
    this.panel.querySelector('.board-close')!.addEventListener('click', () => this.onClose?.());
    // A touch that starts on the backdrop: the tap that opened the board lifts over it and must not close it.
    backdrop.addEventListener('pointerdown', () => this.onClose?.());
    addEventListener('resize', () => this.fit());
    document.fonts?.addEventListener('loadingdone', () => this.fit()); // late font weights change row heights
    this.panel.querySelector('.board-filter')!.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-input]');
      if (!b) return;
      b.blur(); // so Space and Enter keep driving the car
      this.setInput(pillInput(b));
    });
    // A row's ghost button: race that lap, or put the ghost away.
    this.panel.querySelector('.board-body')!.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('.board-ghost');
      if (!b) return;
      b.blur(); // so Space and Enter keep driving the car
      const id = b.closest('li')?.dataset.id;
      const row = id ? this.rowData.get(id) : undefined;
      if (!row) return;
      this.onGhost?.(this.ghostOf === row.user_id ? null : row);
    });
    this.list = this.panel.querySelector('.board-list')!;
    this.mine = this.panel.querySelector('.board-mine')!;
    this.status = this.panel.querySelector('.board-status')!;

    this.prompt = document.createElement('div');
    this.prompt.className = 'modal-backdrop hidden';
    this.prompt.innerHTML = `
      <form class="modal name-modal" aria-label="Choose a name">
        <div class="modal-head"><span>NEW PERSONAL BEST</span></div>
        <div class="modal-body">
          <p>Pick a name for the leaderboard. It is shown next to your times.</p>
          <input class="name-input" maxlength="16" autocomplete="off" spellcheck="false" placeholder="Your name" />
          <div class="name-error"></div>
          <button class="settings-btn" type="submit">Post my lap</button>
        </div>
      </form>`;
    document.body.appendChild(this.prompt);
    this.input = this.prompt.querySelector('.name-input')!;
    this.error = this.prompt.querySelector('.name-error')!;
    // Typing a name must not drive the car or trigger shortcuts.
    for (const type of ['keydown', 'keyup'] as const) this.input.addEventListener(type, (e) => e.stopPropagation());
    this.prompt.querySelector('form')!.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = await this.onName?.(this.input.value);
      this.error.textContent = err ?? '';
      if (!err) this.closePrompt();
    });
  }

  toggle() { this.panel.classList.toggle('hidden'); this.fit(); }

  /** Shows today's daily challenge board: its own title, `about` (track, time of day, time left) under it, no input filter. */
  setDaily(about: string) {
    this.daily = true;
    this.filter = null;
    this.panel.classList.add('daily');
    this.panel.querySelector('.board-title')!.firstChild!.textContent = 'DAILY CHALLENGE';
    this.panel.querySelector<HTMLElement>('.board-filter')!.style.display = 'none';
    let note = this.panel.querySelector<HTMLElement>('.board-daily');
    if (!note) { note = document.createElement('div'); note.className = 'board-daily'; this.panel.querySelector('.board-filter')!.after(note); }
    note.innerHTML = about;
    this.fit();
  }

  get shown(): boolean { return !this.panel.classList.contains('hidden'); }

  setInput(input: BoardInput | null) {
    if (input === this.filter) return;
    this.filter = input;
    pickInput(this.panel.querySelector('.board-filter')!, input);
    this.drawn = false; // a different board: rows swap without the new-time flash
    this.onInput?.();
  }

  /**
   * The account row: "save" offers to tie a named anonymous player to an account, "restore" lets a fresh visitor sign
   * back in to a saved player, "saved" shows the account with a sign-out link.
   */
  setAccount(mode: 'none' | 'save' | 'restore' | 'saved', email: string | null, act: { signIn: () => void; signOut: () => void }) {
    const el = this.panel.querySelector<HTMLElement>('.board-account')!;
    el.classList.toggle('hidden', mode === 'none');
    el.innerHTML = mode === 'save'
      ? `<button class="settings-btn board-google" type="button">Save my account</button><small>Keep your name and times on any device</small>`
      : mode === 'restore'
        ? `<small>Played before? <button class="board-link" type="button">Sign in</button></small>`
        : mode === 'saved'
          ? `<small>${email ? `Signed in as <bdi>${esc(email)}</bdi>` : 'Signed in'} · <button class="board-link" type="button">Sign out</button></small>`
          : '';
    el.querySelector('button')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur(); // so Space and Enter keep driving the car
      (mode === 'saved' ? act.signOut : act.signIn)();
    });
  }

  setStatus(text: string) { this.status.textContent = text; }

  /** Lights the ghost button of the player whose ghost is out (null: none). */
  setGhost(userId: string | null) {
    this.ghostOf = userId;
    for (const li of this.panel.querySelectorAll<HTMLElement>('li[data-id]')) li.querySelector('.board-ghost')?.classList.toggle('on', li.dataset.id === userId);
  }

  /** Practice (setup changed): says laps don't post, with a button back to the stock car. */
  setPractice(on: boolean) { this.panel.querySelector('.board-practice')!.classList.toggle('hidden', !on); }

  onStock(reset: () => void) {
    this.panel.querySelector('.board-practice button')!.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur(); // so Space and Enter keep driving the car
      reset();
    });
  }

  /** Shows how many players are in the game right now (you included). */
  setOnline(n: number) {
    const el = this.panel.querySelector<HTMLElement>('.board-online')!;
    el.classList.toggle('hidden', n < 1);
    const label = el.querySelector('span')!;
    const text = n === 1 ? 'Just you on track' : `${n} racing now`;
    if (label.textContent !== tr(text)) { // compared as shown (translated)
      label.textContent = tr(text);
      el.classList.remove('bump');
      void el.offsetWidth;
      el.classList.add('bump');
    }
  }

  /** Pulses the live dot while the board is being fetched. */
  setRefreshing(on: boolean) { this.panel.classList.toggle('refreshing', on); }

  /**
   * Draws the top rows, then the player's own block below a divider when they are not among them: their row with
   * two places either side (`near`, starting at rank `nearFrom`), or a last-place row with no time before their first
   * lap. `total` is how many players have a time.
   * Rows are keyed by player, so changes animate: rows slide to their new place and new or improved times flash.
   */
  render(rows: BoardRow[], me: string | null, myBest: number | null, myName: string | null, near: BoardRow[] = [], nearFrom = 0, total = rows.length) {
    this.total = total;
    const before = new Map<string, number>();
    for (const [id, li] of this.rowsById) before.set(id, li.getBoundingClientRect().top);
    const lead = rows[0]?.time_ms;
    const gap = (pos: number, t: number | null) => (t === null ? '-:--.---' : pos === 1 || lead === undefined ? formatLap(t / 1000) : `+${((t - lead) / 1000).toFixed(3)}`);
    type Entry = { id: string; pos: number | null; name: string; t: number | null; device: string | null; ghost?: boolean };
    const entry = (r: BoardRow, pos: number): Entry => ({ id: r.user_id, pos, name: r.display_name, t: r.time_ms, device: r.device ?? null, ghost: !!r.ghost_path });
    this.rowData = new Map([...rows, ...near].map((r) => [r.user_id, r]));
    this.ranks.clear();
    rows.forEach((r, i) => this.ranks.set(r.user_id, i + 1));
    near.forEach((r, k) => { if (!this.ranks.has(r.user_id)) this.ranks.set(r.user_id, nearFrom + k); });
    const top = rows.map((r, i) => entry(r, i + 1));
    const mineInTop = !!me && rows.some((r) => r.user_id === me);
    let own: Entry[] = [];
    if (me && !mineInTop) {
      if (myBest === null) own = [{ id: me, pos: total + 1, name: myName ?? 'You', t: null, device: null }];
      else {
        own = near.map((r, k) => entry(r, nearFrom + k)).filter((e) => e.pos! > rows.length && !top.some((t) => t.id === e.id));
        // The neighbours query can miss us on a tie or a lap that landed between the two queries.
        if (!own.some((e) => e.id === me)) own.push({ id: me, pos: null, name: myName ?? 'You', t: myBest, device: null });
      }
    }

    const next = new Map<string, HTMLLIElement>();
    const frag = document.createDocumentFragment();
    const pinned = document.createDocumentFragment();
    if (!top.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = this.filter ? 'No laps on this input yet.' : 'No laps yet. Set the first time.';
      frag.appendChild(li);
    }
    // Reference row: the real pole lap, in its place among the top rows, without a position.
    const pole = realPoleMs(this.track);
    const ref = document.createElement('li');
    ref.className = 'ref';
    if (pole !== null) {
      const refGap = lead === undefined || lead >= pole ? formatLap(pole / 1000) : `+${((pole - lead) / 1000).toFixed(3)}`;
      ref.innerHTML = `<b>·</b><span class="nm">2026 real pole</span><span class="tm">${refGap}</span>`;
    }
    let refPlaced = pole === null;
    const draw = (e: Entry, into: DocumentFragment) => {
      const li = this.rowsById.get(e.id) ?? document.createElement('li');
      li.className = e.id === me ? 'me' : '';
      li.dataset.id = e.id;
      const ghost = e.ghost ? `<button type="button" class="board-ghost${this.ghostOf === e.id ? ' on' : ''}" title="Race this lap's ghost" aria-label="Race ${esc(e.name)}'s ghost">Ghost</button>` : '';
      li.innerHTML = `<b>${e.pos ?? '–'}</b><span class="nm">${esc(e.name)}${inputMark(e.device)}</span>${ghost}<span class="tm">${gap(e.pos ?? 0, e.t)}</span>`;
      const old = this.times.get(e.id);
      if (e.t !== null && this.drawn && (old === undefined || e.t < old)) {
        li.classList.remove('flash');
        void li.offsetWidth; // restart the animation
        li.classList.add('flash');
      }
      if (e.t !== null) this.times.set(e.id, e.t);
      next.set(e.id, li);
      into.appendChild(li);
    };
    for (const e of top) {
      if (!refPlaced && e.t! > pole!) { frag.appendChild(ref); refPlaced = true; }
      draw(e, frag);
    }
    if (!refPlaced) frag.appendChild(ref);
    for (const e of own) draw(e, pinned);
    this.list.replaceChildren(frag);
    this.mine.replaceChildren(pinned);
    this.rowsById = next;
    this.fit();

    // Slide rows from where they were to where they are now.
    for (const [id, li] of next) {
      const from = before.get(id);
      if (from === undefined) continue;
      const dy = from - li.getBoundingClientRect().top;
      if (Math.abs(dy) < 1) continue;
      li.style.transition = 'none';
      li.style.transform = `translateY(${dy}px)`;
      void li.offsetWidth;
      li.style.transition = 'transform 0.45s cubic-bezier(0.2, 0.8, 0.2, 1)';
      li.style.transform = '';
    }
    this.drawn = true;
  }

  /**
   * Drops rows until the board ends above `floor`: the pole reference, your outer neighbours, top rows from 10 down
   * to 4, then your inner neighbours. The top 3 and your own row always stay.
   */
  fit() {
    const tops = [...this.list.children] as HTMLElement[], mine = [...this.mine.children] as HTMLElement[];
    for (const li of [...tops, ...mine]) li.classList.remove('cut');
    const ranked = tops.filter((li) => !li.classList.contains('ref') && !li.classList.contains('empty'));
    this.top = ranked.length;
    const visible = this.panel.offsetParent !== null && !this.panel.classList.contains('hidden');
    if (visible) {
      const me = mine.findIndex((li) => li.classList.contains('me'));
      const outer = mine.filter((_, i) => Math.abs(i - me) > 1), inner = mine.filter((_, i) => Math.abs(i - me) === 1);
      // Below you goes before above you: the row above is the time to beat.
      const order = [...tops.filter((li) => li.classList.contains('ref')), ...outer.reverse(), ...ranked.slice(3).filter((li) => !li.classList.contains('me')).reverse(), ...inner.reverse()];
      const limit = this.floor() - 8;
      for (const li of order) {
        if (this.panel.getBoundingClientRect().bottom <= limit) break;
        li.classList.add('cut');
        if (ranked.includes(li)) this.top--;
      }
    }
    const sub = this.panel.querySelector<HTMLElement>('.board-sub')!;
    const on = this.filter ? `${INPUT_LABEL[this.filter].toLowerCase()} ` : '';
    const n = this.total;
    const when = this.daily ? ' today' : '';
    sub.innerHTML = n > this.top ? `<b>TOP ${this.top}</b> of ${n} ${on}drivers${when}` : n ? `${n} ${on}driver${n === 1 ? '' : 's'}${when}` : '';
  }

  /** Asks for a name; `submit` returns an error to show, or null when the name was saved. */
  askName(submit: (name: string) => Promise<string | null>) {
    this.onName = submit;
    this.promptOpen = true;
    this.prompt.classList.remove('hidden');
    setTimeout(() => this.input.focus(), 0);
  }

  private closePrompt() {
    this.promptOpen = false;
    this.prompt.classList.add('hidden');
    this.input.blur();
  }
}
