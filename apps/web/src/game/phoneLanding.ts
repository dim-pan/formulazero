// Phones get a landing screen instead of the game: FormulaZero is built for a keyboard or controller, and most
// phone visitors arrive from a shared link. It offers to send the link on to a computer, shows how many are racing
// right now and the top 5, and offers the touch version as the second button. Shown before any game assets load.
import { esc } from './html';
import { formatLap } from './laptimer';
import { Online, type BoardRow } from './online';
import { realPoleMs } from './leaderboard';
import { track as trackEvent } from './analytics';
import { copyLink } from './copyLink';
import { withoutPlay } from './inAppBrowser';
import { FLAGS, trackLinks, trackPicker } from './flags';
import { ACTIVE_TRACKS, activeTrack } from '../track/registry';
import { sendUrl } from '../track/community';

const SITE = 'https://playformula0.com';
const PLAY_KEY = 'fs.phonePlayAnyway.v1';

/** True once this tab chose to play on the phone (the landing's or the home screen's Play on phone, or ?play=1). */
export const playingOnPhone = () => { try { return sessionStorage.getItem(PLAY_KEY) === '1'; } catch { return false; } };
export function playOnPhone(from: string) {
  try { sessionStorage.setItem(PLAY_KEY, '1'); } catch { /* storage unavailable */ }
  trackEvent('phone_play_anyway', { from });
}

/** ?play=1 (the link from the in-app browser page) means they chose to play: remember it, drop it from the address bar. */
function rememberPlayLink() {
  const stripped = withoutPlay(location.href);
  if (!stripped) return;
  try { sessionStorage.setItem(PLAY_KEY, '1'); } catch { /* storage unavailable */ }
  try { history.replaceState(history.state, '', stripped); } catch { /* not allowed here */ }
}

/** Share sheet aimed at themselves (AirDrop to their Mac, Messages, Notes, email); without one, copies the link. */
export async function sendToLaptop(btn: HTMLElement, label: HTMLElement, from: string) {
  const url = sendUrl() ?? SITE;
  if (!navigator.share) {
    await copyLink(url, btn, label);
    trackEvent('phone_send_link', { result: 'copied', from });
    return;
  }
  try {
    await navigator.share({ title: 'FormulaZero', text: 'Race a hybrid-era race car in your browser:', url });
    trackEvent('phone_send_link', { result: 'shared', from });
  } catch { trackEvent('phone_send_link', { result: 'cancelled', from }); }
}

/** The home screen asks phones once they pick a track instead (see home.ts), so the landing is not shown. */
export function skipPhoneLanding() {
  rememberPlayLink();
  document.getElementById('phone-landing')?.remove();
  document.documentElement.classList.remove('phone-first');
}

/** Resolves once the player chooses to play on the phone anyway (immediately if they did before this session). */
export function phoneLanding(trackId: string): Promise<void> {
  rememberPlayLink();
  // index.html decides before first paint (class "phone-first") and holds the markup, so nothing flashes first.
  const el = document.getElementById('phone-landing');
  if (!el || !document.documentElement.classList.contains('phone-first')) { el?.remove(); return Promise.resolve(); }
  trackEvent('phone_landing_shown');

  // Track choice when more than one is on: a button with the current track opens a list (scales to many tracks).
  // Picking one reloads this page on that track (its board), then Play starts it.
  if (ACTIVE_TRACKS.length > 1) {
    const cur = activeTrack(trackId) ?? ACTIVE_TRACKS[0];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pl-tracks';
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.innerHTML = `${FLAGS[cur.country]}<span>${esc(cur.name)}</span><small>Change track</small><i aria-hidden="true">›</i>`;
    const sheet = document.createElement('div');
    sheet.className = 'pl-sheet hidden';
    sheet.innerHTML = `
      <div class="pl-sheet-card" role="dialog" aria-modal="true" aria-label="Choose track">
        <div class="pl-sheet-head"><span>CHOOSE TRACK</span><button class="pl-sheet-close" type="button" aria-label="Close">✕</button></div>
        <div class="pl-sheet-list">${trackLinks(trackId)}</div>
      </div>`;
    const picker = trackPicker(btn, sheet, sheet.querySelector<HTMLElement>('.pl-sheet-card')!, trackId, { phone: true });
    sheet.querySelector('.pl-sheet-close')!.addEventListener('click', () => picker.close());
    el.querySelector('.pl-card')!.classList.add('with-tracks');
    el.querySelector('.pl-card')!.appendChild(btn);
    el.appendChild(sheet);
  }

  const sendBtn = el.querySelector<HTMLElement>('.pl-send')!;
  sendBtn.addEventListener('click', () => void sendToLaptop(sendBtn, sendBtn.querySelector('span')!, 'landing'));

  // The same all-time board as in the game (top 10, total drivers, real pole for reference) and how many are racing
  // right now, in one read-only request (the visitor is not counted). Refreshed every 30 s; the count hides when
  // nobody is on. Landscape puts both in a right-hand column; portrait stacks them (see style.css).
  const online = Online.guest(trackId);
  let stopPresence: (() => void) | null = null;
  if (online) {
    const box = el.querySelector<HTMLElement>('.pl-board')!;
    const onlineEl = el.querySelector<HTMLElement>('.pl-online')!;
    const showCount = (n: number) => {
      onlineEl.classList.toggle('hidden', n < 1);
      onlineEl.classList.toggle('few', n < 2); // portrait only shows it once more than one person is racing
      onlineEl.querySelector('span')!.textContent = `${n} racing now`;
    };
    // The box shows a spinner from first paint; it fills in, or hides if there are no laps or the first read fails.
    const showBoard = (rows: BoardRow[], total: number) => {
      if (!rows.length) { box.classList.add('hidden'); return; }
      const lead = rows[0].time_ms;
      const gap = (t: number, first: boolean) => (first ? formatLap(t / 1000) : `+${((t - lead) / 1000).toFixed(3)}`);
      const items = rows.map((r, i) => ({ t: r.time_ms, html: `<li><b>${i + 1}</b><span><bdi>${esc(r.display_name)}</bdi></span><em>${gap(r.time_ms, i === 0)}</em></li>` }));
      const pole = realPoleMs(trackId);
      if (pole !== null) {
        const ref = `<li class="ref"><b>·</b><span>2026 real pole</span><em>${pole <= lead ? formatLap(pole / 1000) : gap(pole, false)}</em></li>`;
        const at = items.findIndex((x) => x.t > pole);
        if (at >= 0) items.splice(at, 0, { t: pole, html: ref });
      }
      box.querySelector('ol')!.innerHTML = items.map((x) => x.html).join('');
      box.querySelector('small')!.innerHTML = total > rows.length ? `<b>TOP ${rows.length}</b> OF ${total} DRIVERS` : `${total} DRIVER${total === 1 ? '' : 'S'}`;
      box.classList.remove('loading');
    };
    let first = true;
    const read = () => {
      if (document.hidden) return;
      online.state(10, false).then((s) => { showCount(s.online); showBoard(s.top, s.total); }, () => { if (first) box.classList.add('hidden'); })
        .finally(() => { first = false; });
    };
    read();
    const timer = window.setInterval(read, 30_000);
    stopPresence = () => clearInterval(timer);
  }

  el.querySelector('.pl-pad')?.addEventListener('click', () => trackEvent('phone_landing_pad', { from: 'landing' }));

  return new Promise((resolve) => {
    el.querySelector('.pl-play')!.addEventListener('click', () => {
      playOnPhone('landing');
      stopPresence?.();
      el.remove();
      document.documentElement.classList.remove('phone-first'); // brings the loading screen back
      resolve();
    });
  });
}
