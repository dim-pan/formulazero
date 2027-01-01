// Track picker pieces shared by the game and the phone landing: flags (emoji flags show as letters on Windows) and links.
import { MENU_TRACKS, type Country, type TrackInfo } from '../track/registry';
import { track as trackEvent } from './analytics';

export const FLAGS: Record<Country, string> = {
  world: '<svg class="flag" viewBox="0 0 24 16" aria-label="Player-made track"><path fill="#0e6f69" d="M0 0h24v16H0z"/><path fill="none" stroke="#fff" stroke-width="1.4" d="M7 11.5c-2-3 .5-7 4-6.5 2.5.4 2 3 4.5 2.8 3-.2 3 4.2 0 4.2z"/></svg>',
  it: '<svg class="flag" viewBox="0 0 3 2" aria-label="Italy"><path fill="#009246" d="M0 0h1v2H0z"/><path fill="#fff" d="M1 0h1v2H1z"/><path fill="#ce2b37" d="M2 0h1v2H2z"/></svg>',
  ae: '<svg class="flag" viewBox="0 0 9 6" aria-label="United Arab Emirates"><path fill="#00732f" d="M0 0h9v2H0z"/><path fill="#fff" d="M0 2h9v2H0z"/><path fill="#000" d="M0 4h9v2H0z"/><path fill="#ff0000" d="M0 0h2.25v6H0z"/></svg>',
  gb: '<svg class="flag" viewBox="0 0 60 40" aria-label="United Kingdom"><path fill="#012169" d="M0 0h60v40H0z"/><path stroke="#fff" stroke-width="8" d="M0 0l60 40M60 0L0 40"/><path stroke="#c8102e" stroke-width="3" d="M0 0l60 40M60 0L0 40"/><path stroke="#fff" stroke-width="12" d="M30 0v40M0 20h60"/><path stroke="#c8102e" stroke-width="7" d="M30 0v40M0 20h60"/></svg>',
  be: '<svg class="flag" viewBox="0 0 3 2" aria-label="Belgium"><path fill="#000" d="M0 0h1v2H0z"/><path fill="#fdda24" d="M1 0h1v2H1z"/><path fill="#ef3340" d="M2 0h1v2H2z"/></svg>',
  es: '<svg class="flag" viewBox="0 0 3 2" aria-label="Spain"><path fill="#aa151b" d="M0 0h3v2H0z"/><path fill="#f1bf00" d="M0 .5h3v1H0z"/></svg>',
  at: '<svg class="flag" viewBox="0 0 3 2" aria-label="Austria"><path fill="#c8102e" d="M0 0h3v2H0z"/><path fill="#fff" d="M0 .667h3v.667H0z"/></svg>',
  mc: '<svg class="flag" viewBox="0 0 3 2" aria-label="Monaco"><path fill="#ce1126" d="M0 0h3v1H0z"/><path fill="#fff" d="M0 1h3v1H0z"/></svg>',
  br: '<svg class="flag" viewBox="0 0 20 14" aria-label="Brazil"><path fill="#009c3b" d="M0 0h20v14H0z"/><path fill="#ffdf00" d="M10 1.6 18.4 7 10 12.4 1.6 7z"/><circle fill="#002776" cx="10" cy="7" r="3.5"/></svg>',
};

/** This page's URL on another track, keeping every other query setting (?touch, ?lut, ...). */
export function trackHref(id: string): string {
  const q = new URLSearchParams(location.search);
  q.set('map', id);
  // Changing track leaves a multiplayer race (rooms are per track) for a time trial, without the home screen.
  if (q.has('room')) { q.delete('room'); q.set('mode', 'trial'); }
  if (q.get('mode') === 'daily') { q.delete('day'); q.set('mode', 'trial'); } // another track is a time trial

  return `${location.pathname}?${q}`;
}

/** The NEW label, the same everywhere. */
export const NEW_PILL = '<i class="new-pill">New</i>';
/** It, for a track that is new. */
export const newPill = (t: TrackInfo) => (t.isNew ? NEW_PILL : '');

/** One link per active track, the current one marked, then the way to player-made ones; data-track carries the id for analytics. */
export const trackLinks = (current: string) => MENU_TRACKS
  .map((t) => `<a href="${trackHref(t.id)}" data-track="${t.id}"${t.id === current ? ' class="on"' : ''}>${FLAGS[t.country]}<span>${t.name}</span>${newPill(t)}</a>`).join('') + `<a href="/?home=community" data-track="community">${FLAGS.world}<span>Community tracks</span></a>`;

export interface TrackPicker { readonly open: boolean; close(): void }

/**
 * Opens `panel` (hidden by default) from `trigger`; a press outside `root` closes it. Shared by the game's dropdown
 * and the phone landing's sheet. Keyboard opening moves focus to the current track; closing returns it.
 */
export function trackPicker(trigger: HTMLElement, panel: HTMLElement, root: HTMLElement, current: string, extra: Record<string, unknown> = {}): TrackPicker {
  let open = false;
  const set = (o: boolean, keyboard = false) => {
    if (o === open) return;
    open = o;
    panel.classList.toggle('hidden', !o);
    trigger.setAttribute('aria-expanded', String(o));
    if (o) {
      trackEvent('track_menu_opened', extra);
      if (keyboard) panel.querySelector<HTMLElement>('a.on, a')?.focus();
    } else if (panel.contains(document.activeElement)) trigger.focus();
  };
  trigger.setAttribute('aria-expanded', 'false');
  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    const keyboard = e.detail === 0; // Enter or Space, not a mouse click
    if (!keyboard) trigger.blur(); // so Space (shift up) can't re-trigger it while driving
    set(!open, keyboard);
  });
  document.addEventListener('pointerdown', (e) => { if (open && !root.contains(e.target as Node)) set(false); }, true);
  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); set(false); } }); // not a pause too
  panel.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest('a');
    if (a) trackEvent('track_changed', { from: current, to: a.dataset.track, ...extra });
  });
  return { get open() { return open; }, close: () => set(false) };
}
