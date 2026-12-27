// "Plays best on a laptop": phones see it once per tab before they drive, from the home screen or a direct link.
import { activeTrack } from '../track/registry';
import { track as trackEvent } from './analytics';
import { FLAGS } from './flags';
import { ART, TILE_COLOR, TRACK_ART } from './homeArt';
import { esc } from './html';
import { playOnPhone, sendToLaptop } from './phoneLanding';

const ICON_SEND = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M7.5 8.5L12 4l4.5 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 13v5.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const ICON_PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>';
const ICON_PAD = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="6.5" width="19" height="11" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="18" cy="12" r="1" fill="currentColor"/></svg>';

export const LAPTOP_NOTE = `
      <div class="home-note" aria-hidden="true"><div class="home-note-card" role="dialog" aria-modal="true" aria-labelledby="home-note-title">
        <div class="home-note-art"><b></b></div>
        <div class="home-note-body">
          <h3 id="home-note-title">Plays best on a laptop</h3>
          <p>Built for a keyboard or controller. Send yourself the link for later, or drive with touch controls now.</p>
          <div class="home-note-acts">
            <button class="home-cta" data-note="send">${ICON_SEND}<span>Send to my laptop</span></button>
            <button class="home-cta ghost" data-note="play">${ICON_PLAY}<span>Play on phone</span></button>
          </div>
          <a class="home-note-pad" data-note="pad" href="/pad.html">${ICON_PAD}<span>Use this phone as a controller</span></a>
        </div>
        <button class="home-note-close" data-note="close" aria-label="Back">&times;</button>
      </div></div>`;

/** Shows the note for a track: its picture and name on top, the phone landing's choices below. */
export function showLaptopNote(note: HTMLElement, id: string, from: string, props: Record<string, unknown> = {}) {
  const t = activeTrack(id);
  const art = note.querySelector<HTMLElement>('.home-note-art')!;
  art.style.backgroundImage = `url('${ART}${TRACK_ART.has(id) ? id : 'time-trial'}.webp')`;
  art.style.setProperty('--tile', TILE_COLOR[id] ?? '#00c2b8');
  art.querySelector('b')!.innerHTML = t ? `${FLAGS[t.country]}${esc(t.name)}` : '';
  note.classList.add('on');
  note.setAttribute('aria-hidden', 'false');
  trackEvent('phone_note_shown', { track: id, from, ...props });
}

export function hideLaptopNote(note: HTMLElement) {
  note.classList.remove('on');
  note.setAttribute('aria-hidden', 'true');
  note.querySelector('.copy-fallback')?.remove();
}

/** Handles a click in the note: send and pad act here; play and close are the caller's. Null when not in the note. */
export function noteAction(t: HTMLElement, note: HTMLElement, from: string): 'send' | 'pad' | 'play' | 'close' | null {
  const n = t.closest<HTMLElement>('[data-note]');
  const act = n?.dataset.note;
  if (act === 'send') { void sendToLaptop(n!, n!.querySelector('span')!, from); return 'send'; }
  if (act === 'pad') { trackEvent('phone_landing_pad', { from }); return 'pad'; } // the link opens the pad page
  if (act === 'play') { playOnPhone(from); return 'play'; }
  if (act === 'close' || t === note) return 'close';
  return null;
}

/** Direct links on phones: the note on its own over the home backdrop. Resolves once they choose to play here. */
export function laptopNoteFirst(id: string): Promise<void> {
  const el = document.createElement('div');
  el.className = 'home touch';
  el.innerHTML = LAPTOP_NOTE;
  document.body.appendChild(el);
  document.getElementById('loader')?.classList.add('ld-behind');
  const note = el.querySelector<HTMLElement>('.home-note')!;
  note.querySelector('.home-note-close')!.setAttribute('aria-label', 'Back to the menu');
  showLaptopNote(note, id, 'link');
  return new Promise((resolve) => {
    el.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t === note) return; // no menu behind it here: only the close button leaves
      const act = noteAction(t, note, 'link');
      if (act === 'close') {
        // The menu on this track; other parameters (utm tags and the like) stay.
        const u = new URL(location.href);
        u.searchParams.delete('mode');
        u.searchParams.delete('room');
        u.searchParams.set('map', id);
        location.href = u.toString();
      }
      if (act !== 'play') return;
      el.classList.add('fade');
      document.getElementById('loader')?.classList.remove('ld-behind');
      document.documentElement.classList.remove('home-first'); // the game's own loading screen from here
      setTimeout(() => el.remove(), 400);
      resolve();
    });
  });
}
