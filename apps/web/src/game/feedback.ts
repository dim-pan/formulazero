// Feedback and Share buttons above the minimap, the feedback form and the share menu.
import { formatLap } from './laptimer';
import type { Mood } from './online';
import { copyLink } from './copyLink';

const SITE = 'https://playformula0.com/';
const BUBBLE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4h0A1.5 1.5 0 0 1 4 14.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`;
const SHARE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M7.5 8.5L12 4l4.5 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 13v5.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
const MOODS: [Mood, string, string][] = [['up', '👍', 'Like it'], ['down', '👎', 'Not great'], ['bug', '🐛', 'Bug']];

export interface SocialHooks {
  send: (message: string, mood: Mood | null) => Promise<string | null>;
  best: () => number | null; // ms
  track: string;
  /** What Share links to: the game, or the player-made track being driven. */
  link?: string;
  touch: boolean;
  event: (name: string, props?: Record<string, unknown>) => void;
}

export class Social {
  private form: HTMLElement;
  private menu: HTMLElement;
  private text: HTMLTextAreaElement;
  private status: HTMLElement;
  private sendBtn: HTMLButtonElement;
  private mood: Mood | null = null;
  open = false;

  constructor(root: HTMLElement, private h: SocialHooks) {
    const bar = document.createElement('div');
    bar.className = 'social';
    bar.innerHTML = `<button class="settings-btn soc-btn soc-feedback" type="button" aria-label="Feedback">${BUBBLE}<span>Feedback</span></button>`
      + `<button class="settings-btn soc-btn soc-share" type="button" aria-label="Share">${SHARE}<span>Share</span></button>`;
    root.appendChild(bar);

    this.menu = document.createElement('div');
    this.menu.className = 'panel share-menu hidden';
    bar.appendChild(this.menu);

    this.form = document.createElement('div');
    this.form.className = 'modal-backdrop hidden';
    this.form.innerHTML = `
      <form class="modal fb-modal" aria-label="Send feedback">
        <div class="modal-head"><span>FEEDBACK</span><button class="modal-close" type="button" aria-label="Close feedback">✕</button></div>
        <div class="modal-body">
          <p>What do you think? Ideas, bugs, anything. We read every message.</p>
          <div class="fb-moods">${MOODS.map(([m, e, l]) => `<button type="button" data-mood="${m}" aria-label="${l}"><span>${e}</span>${l}</button>`).join('')}</div>
          <textarea class="name-input fb-text" maxlength="1000" rows="5" placeholder="Your feedback"></textarea>
          <div class="fb-row"><span class="fb-status"></span><button class="settings-btn fb-send" type="submit">Send</button></div>
        </div>
      </form>`;
    document.body.appendChild(this.form);
    this.text = this.form.querySelector('.fb-text')!;
    this.status = this.form.querySelector('.fb-status')!;
    this.sendBtn = this.form.querySelector('.fb-send')!;
    // Typing must not drive the car or trigger shortcuts (Esc still closes).
    for (const type of ['keydown', 'keyup'] as const) this.text.addEventListener(type, (e) => { if ((e as KeyboardEvent).key !== 'Escape') e.stopPropagation(); });
    this.form.addEventListener('click', (e) => { if (e.target === this.form) this.close(); });
    this.form.querySelector('.modal-close')!.addEventListener('click', () => this.close());
    this.form.querySelectorAll<HTMLButtonElement>('.fb-moods button').forEach((b) => b.addEventListener('click', () => {
      this.mood = this.mood === b.dataset.mood ? null : b.dataset.mood as Mood;
      this.form.querySelectorAll('.fb-moods button').forEach((x) => x.classList.toggle('on', (x as HTMLElement).dataset.mood === this.mood));
    }));
    this.form.querySelector('form')!.addEventListener('submit', (e) => { e.preventDefault(); void this.submit(); });

    const fbBtn = bar.querySelector<HTMLButtonElement>('.soc-feedback')!;
    fbBtn.addEventListener('click', (e) => { e.stopPropagation(); fbBtn.blur(); this.show(); });
    const shBtn = bar.querySelector<HTMLButtonElement>('.soc-share')!;
    shBtn.addEventListener('click', (e) => { e.stopPropagation(); shBtn.blur(); void this.share(); });
    document.addEventListener('pointerdown', (e) => { if (!this.menu.contains(e.target as Node)) this.menu.classList.add('hidden'); });
  }

  private show() {
    this.open = true;
    this.status.textContent = '';
    this.status.classList.remove('err');
    this.form.classList.remove('hidden');
    this.h.event('feedback_opened');
    setTimeout(() => this.text.focus(), 0);
  }

  close() {
    this.open = false;
    this.form.classList.add('hidden');
    this.text.blur();
  }

  private async submit() {
    const msg = this.text.value.trim();
    if (!msg) { this.say('Write a few words first', true); return; }
    this.sendBtn.disabled = true;
    this.say('Sending...', false);
    const err = await this.h.send(msg, this.mood).catch(() => 'Could not send, try again');
    this.sendBtn.disabled = false;
    if (err) { this.say(err, true); return; }
    this.h.event('feedback_sent', { mood: this.mood, length: msg.length });
    this.text.value = '';
    this.mood = null;
    this.form.querySelectorAll('.fb-moods button').forEach((x) => x.classList.remove('on'));
    this.say('Thanks! Sent.', false);
    setTimeout(() => { if (this.open) this.close(); }, 1200);
  }

  private say(s: string, err: boolean) { this.status.textContent = s; this.status.classList.toggle('err', err); }

  private shareText() {
    const best = this.h.best();
    if (best === null && this.h.link) return `Try ${this.h.track}, a track made by a player in FormulaZero. Free, in your browser.`;
    return best !== null
      ? `I set a ${formatLap(best / 1000)} lap at ${this.h.track} in FormulaZero. Can you beat it?`
      : 'Race a hybrid-era race car in your browser. Free, no download.';
  }

  private async share() {
    const text = this.shareText(), site = this.h.link ?? SITE;
    // Phones get the system share sheet; desktops get our menu.
    if (this.h.touch && navigator.share) {
      try { await navigator.share({ title: 'FormulaZero', text, url: site }); this.h.event('share_clicked', { via: 'native' }); } catch { /* cancelled */ }
      return;
    }
    if (!this.menu.classList.contains('hidden')) { this.menu.classList.add('hidden'); return; }
    const t = encodeURIComponent(text), u = encodeURIComponent(site);
    const links: [string, string][] = [
      ['x', `https://x.com/intent/post?text=${t}&url=${u}`],
      ['reddit', `https://www.reddit.com/submit?url=${u}&title=${t}`],
      ['whatsapp', `https://wa.me/?text=${encodeURIComponent(`${text} ${site}`)}`],
      ['facebook', `https://www.facebook.com/sharer/sharer.php?u=${u}`],
    ];
    const label: Record<string, string> = { x: 'X', reddit: 'Reddit', whatsapp: 'WhatsApp', facebook: 'Facebook' };
    this.menu.innerHTML = `<div class="share-head">SHARE</div>`
      + links.map(([k, href]) => `<a href="${href}" target="_blank" rel="noopener noreferrer" data-via="${k}">${label[k]}</a>`).join('')
      + `<button type="button" class="share-copy">Copy link</button>`;
    this.menu.querySelectorAll<HTMLAnchorElement>('a').forEach((a) => a.addEventListener('click', () => {
      this.h.event('share_clicked', { via: a.dataset.via });
      this.menu.classList.add('hidden');
    }));
    const copy = this.menu.querySelector<HTMLButtonElement>('.share-copy')!;
    copy.addEventListener('click', async () => {
      const ok = await copyLink(`${text} ${site}`, copy, copy, 'Copied!');
      this.h.event('share_clicked', { via: 'copy' });
      if (ok) setTimeout(() => this.menu.classList.add('hidden'), 900); // keep the fallback field up to copy by hand
    });
    // Pop up over the Share button itself, not at the bar's left edge.
    this.menu.classList.remove('hidden');
    const bar = this.menu.parentElement!, btn = bar.querySelector<HTMLElement>('.soc-share')!;
    this.menu.style.left = `${Math.min(btn.offsetLeft, innerWidth - bar.getBoundingClientRect().left - this.menu.offsetWidth - 14)}px`; // under its button, inside the window
  }
}
