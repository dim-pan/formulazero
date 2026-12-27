// Player-made tracks in Time trial's track choice: the approved ones for everyone. Admins also get every published track, to approve or remove.
import { communityId } from '@fz/sim/trackSpec';
import { track as trackEvent } from './analytics';
import { esc } from './html';
import type { CommunityAction, CommunityCard, CommunityPage, Online } from './online';

const KIT = 'https://github.com/dim-pan/formula-zero-creator-kit';
const ADMIN_KEY = 'fz.admin'; // only decides whether to ask for the waiting count early; the server checks every call
type Tab = 'popular' | 'new' | 'waiting' | 'all';
const TABS: [Tab, string][] = [['popular', 'Popular'], ['new', 'New'], ['waiting', 'To review'], ['all', 'All tracks']];
const isReview = (t: Tab) => t === 'waiting' || t === 'all';
const TINT: Record<string, string> = { meadow: '#2ecc71', forest: '#1f9d63', alpine: '#4aa3ff', desert: '#ff9f1c' };
const PAGE = 24;

export const COMMUNITY_VIEW = `<div class="home-com-root" hidden>
  <div class="home-bar"><div class="home-switch-row home-com-tabs" role="tablist" aria-label="Community tracks">${TABS.map(([id, label]) =>
    `<button type="button" class="home-pill" data-com="${id}"${isReview(id) ? ' hidden' : ''}>${label}${id === 'waiting' ? '<b class="home-count" hidden></b>' : ''}</button>`).join('')}</div>
    <input class="home-com-search" type="search" name="track-search" maxlength="40" autocomplete="off" spellcheck="false" placeholder="Search tracks or makers" aria-label="Search tracks or makers">
    <a class="home-com-make" href="${KIT}" target="_blank" rel="noopener">Make a track</a></div>
  <div class="home-com-scroll"><div class="home-com-list" role="list"></div><div class="home-board-status home-com-status"></div></div></div>`;

/** The lap drawn from its outline (x, z pairs). */
export function outlineSvg(o: number[]): string {
  const xs = o.filter((_, i) => i % 2 === 0), zs = o.filter((_, i) => i % 2 === 1);
  if (xs.length < 3) return '';
  const x0 = Math.min(...xs), z0 = Math.min(...zs), k = 100 / Math.max(Math.max(...xs) - x0, Math.max(...zs) - z0, 1);
  const pts = xs.map((x, i) => [Math.round((x - x0) * k * 10) / 10, Math.round((zs[i] - z0) * k * 10) / 10]);
  const w = Math.max(...pts.map((p) => p[0])), h = Math.max(...pts.map((p) => p[1]));
  return `<svg viewBox="${(w - 100) / 2 - 4} ${(h - 100) / 2 - 4} 108 108" aria-hidden="true"><path d="M${pts.map((p) => p.join(' ')).join('L')}Z"/><circle cx="${pts[0][0]}" cy="${pts[0][1]}" r="2.6"/></svg>`;
}

export const playsLabel = (n: number) => `${n.toLocaleString()} play${n === 1 ? '' : 's'}`;
/** Why a track waits, for the admin. */
export const waitingFor = (t: CommunityCard): string => t.approved_version == null ? 'New'
  : t.version !== t.approved_version ? `New version (v${t.approved_version} is shown)` : 'New name';

/** Whether an admin can approve what is shown: not in the game yet, or changed since (also after a skip). */
export const canApprove = (t: CommunityCard): boolean => t.status !== 'listed' || t.version !== t.approved_version || t.name !== t.approved_name;

const facts = (t: CommunityCard) => `<span class="home-com-facts"><span>${(t.length_m / 1000).toFixed(2)} km</span><span>${t.corners} corners</span><span class="home-com-plays">${playsLabel(t.plays)}</span></span>`;
const head = (t: CommunityCard) => `<div class="home-map">${outlineSvg(t.outline)}</div>
  <div class="home-tile-head"><b><bdi>${esc(t.name)}</bdi></b><span class="home-com-by">by <bdi>${esc(t.by)}</bdi></span></div>`;

interface Deps {
  db: () => Promise<Online | null>;
  /** Leaves the menu for a track. */
  open: (map: string) => void;
  confirm: (title: string, body: string, yes: string, run: () => void) => void;
  flash: (msg: string) => void;
  click: () => void;
}

export function communityTab(view: HTMLElement, badge: HTMLElement, d: Deps): { show: () => void; check: () => void } {
  const list = view.querySelector<HTMLElement>('.home-com-list')!, status = view.querySelector<HTMLElement>('.home-com-status')!;
  const scroller = view.querySelector<HTMLElement>('.home-com-scroll')!;
  let tab: Tab = 'popular', req = 0, busy = false, end = false, cards: CommunityCard[] = [], search = '', typing = 0;
  const input = view.querySelector<HTMLInputElement>('.home-com-search')!;

  const setWaiting = (n: number) => {
    const c = view.querySelector<HTMLElement>('.home-count')!;
    for (const b of [c, badge]) { b.textContent = String(n); b.hidden = !n; }
  };
  const setAdmin = (on: boolean) => {
    for (const b of view.querySelectorAll<HTMLElement>('[data-com]')) if (isReview(b.dataset.com as Tab)) b.hidden = !on;
    try { if (on) localStorage.setItem(ADMIN_KEY, '1'); else localStorage.removeItem(ADMIN_KEY); } catch { /* private mode */ }
    if (!on) badge.hidden = true;
  };
  const card = (t: CommunityCard) => {
    const tint = `style="--tile:${TINT[t.theme] ?? '#00c2b8'}"`;
    if (!isReview(tab)) return `<button type="button" class="home-tile home-com" role="listitem" data-id="${t.id}" ${tint}>${head(t)}<div class="home-com-foot">${facts(t)}<span class="home-chip">Drive</span></div></button>`;
    const gone = t.status === 'removed', listed = t.status === 'listed';
    const state = gone ? 'Removed' : t.waiting ? waitingFor(t) : listed ? (t.version !== t.approved_version ? `Approved (v${t.approved_version})` : canApprove(t) ? 'Approved (old name)' : 'Approved') : 'Link only';
    const btn = (act: string, label: string, cls = '') => `<button type="button" class="home-com-act ${cls}" data-do="${act}">${label}</button>`;
    return `<div class="home-tile home-com home-com-review${gone ? ' gone' : ''}" role="listitem" data-id="${t.id}" ${tint}>${head(t)}
      <div class="home-com-foot"><em class="home-com-state${t.waiting ? ' waiting' : ''}">${state}</em>${facts(t)}
        ${gone ? '' : `<div class="home-com-acts">${btn('drive', 'Drive')}${canApprove(t) ? btn('approve', 'Approve', 'yes') : ''}${t.waiting ? btn('skip', 'Skip') : ''}${listed ? btn('hide', 'Hide') : ''}${btn('remove', 'Remove', 'no')}</div>`}</div></div>`;
  };
  /** Adds the new cards after the ones shown, which keep their focus. */
  const draw = (fresh: CommunityCard[]) => {
    list.insertAdjacentHTML('beforeend', fresh.map(card).join(''));
    status.innerHTML = cards.length ? (end ? '' : 'Scroll for more')
      : search ? '<div class="home-board-empty"><b>No tracks found</b><span>Try another name.</span></div>'
      : isReview(tab) ? `<div class="home-board-empty"><b>${tab === 'waiting' ? 'Nothing to review' : 'No tracks published yet'}</b></div>`
        : '<div class="home-board-empty"><b>No community tracks yet</b><span>Describe one to your coding agent and be the first.</span></div>';
  };
  const load = async (more = false) => {
    if (more && (busy || end)) return;
    const mine = ++req, at = more ? cards.length : 0;
    busy = true;
    if (!more) { cards = []; end = false; list.innerHTML = ''; scroller.scrollTop = 0; }
    status.textContent = 'Loading…';
    try {
      const o = await d.db();
      if (mine !== req) return;
      if (!o) { status.textContent = 'Community tracks are offline right now.'; return; }
      const p: CommunityPage = tab === 'waiting' || tab === 'all' ? await o.communityReview(tab === 'waiting', at, search) : await o.communityList(tab, at, search);
      if (mine !== req) return;
      if (p.admin !== undefined) setAdmin(p.admin);
      if (p.waiting != null) setWaiting(p.waiting);
      const known = new Set(cards.map((c) => c.id)); // the order may have moved between pages
      const fresh = p.tracks.filter((c) => !known.has(c.id));
      cards = [...cards, ...fresh];
      end = p.tracks.length < PAGE;
      draw(fresh);
    } catch (e) {
      console.warn('community tracks failed', e);
      if (mine === req) status.textContent = 'Could not load the tracks.';
    } finally {
      if (mine === req) busy = false;
    }
  };
  const mark = () => { for (const b of view.querySelectorAll<HTMLElement>('[data-com]')) b.classList.toggle('on', b.dataset.com === tab); };
  const decide = async (t: CommunityCard, action: CommunityAction) => {
    const at = cards.findIndex((c) => c.id === t.id);
    try {
      const o = await d.db();
      if (!o) throw new Error('offline');
      const ok = await o.communityDecide(t, action);
      trackEvent('community_reviewed', { action, ok });
      if (!ok) d.flash('Its maker just changed this track. Look at it again.');
      await load();
      // The list was drawn again: back to the same place, unless they moved on.
      if (document.activeElement === document.body) list.children[Math.min(at, cards.length - 1)]?.querySelector<HTMLElement>('button')?.focus();
    } catch (e) { console.warn('community decision failed', e); d.flash('That did not work, try again'); }
  };

  view.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('.home-com-make')) return trackEvent('community_make_clicked');
    const pick = t.closest<HTMLElement>('[data-com]')?.dataset.com as Tab | undefined;
    if (pick) { if (pick !== tab) { d.click(); tab = pick; mark(); trackEvent('community_sort', { tab }); void load(); } return; }
    const c = cards.find((x) => x.id === t.closest<HTMLElement>('[data-id]')?.dataset.id);
    if (!c) return;
    const act = isReview(tab) ? t.closest<HTMLElement>('[data-do]')?.dataset.do : 'drive';
    if (act === 'drive') {
      trackEvent('community_track_clicked', { track: c.id, version: c.version, tab, plays: c.plays });
      return d.open(communityId(c.id, c.version));
    }
    if (!act) return;
    d.click();
    if (act === 'remove') return d.confirm('Remove track', `<p><b><bdi>${esc(c.name)}</bdi></b></p><p>Its links stop working for everyone, and its maker can't bring it back.</p>`, 'Remove', () => void decide(c, 'remove'));
    void decide(c, act as CommunityAction);
  });
  scroller.addEventListener('scroll', () => { if (scroller.scrollTop + scroller.clientHeight > scroller.scrollHeight - 300) void load(true); }, { passive: true });
  input.addEventListener('input', () => {
    clearTimeout(typing);
    typing = window.setTimeout(() => {
      if (input.value.trim() === search) return;
      search = input.value.trim();
      if (search) trackEvent('community_searched', { tab, length: search.length });
      void load();
    }, 250);
  });
  mark();
  return {
    show: () => void load(),
    /** For someone who was an admin last time: how many tracks wait. */
    check: () => {
      try { if (!localStorage.getItem(ADMIN_KEY)) return; } catch { return; }
      void d.db().then((o) => o?.communityReview(true, 0)).then((p) => { if (p?.waiting != null) setWaiting(p.waiting); }).catch(() => setAdmin(false));
    },
  };
}
