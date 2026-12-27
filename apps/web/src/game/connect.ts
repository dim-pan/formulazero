// ?connect=CODE: a player approves the creator kit on their computer to publish tracks as them.
import { track as trackEvent } from './analytics';
import { esc } from './html';
import { Online, takeAuthError } from './online';
import { openSignIn } from './signin';

export const CONNECT_RE = /^[B-DF-HJ-NP-TV-Z]{4}-[B-DF-HJ-NP-TV-Z]{4}$/;

/** Shows the approval over the backdrop; stays until the player leaves the page. */
export async function connectScreen(code: string): Promise<never> {
  document.documentElement.classList.remove('phone-first');
  document.getElementById('phone-landing')?.remove();
  const box = document.createElement('div');
  box.className = 'modal-backdrop connect-modal';
  document.body.append(box);
  const show = (title: string, body: string) => {
    box.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="${title}"><div class="modal-head"><span>${title}</span></div><div class="signin-body">${body}<p class="signin-err" role="alert"></p></div></div>`;
  };
  const button = (id: string, label: string) => `<button type="button" class="home-cta" data-act="${id}">${label}</button>`;
  const on = (id: string, f: () => void) => box.querySelector(`[data-act=${id}]`)!.addEventListener('click', f);
  const err = (m: string) => { box.querySelector('.signin-err')!.textContent = m; };

  const online = await Online.session('').catch(() => null);
  // The account picked already has a player: sign in to that one, as the home screen and the game do.
  let failed: string | null = null;
  if (online && takeAuthError('identity_already_exists')) {
    failed = await online.signInToExisting('identity_exists');
    if (!failed) return new Promise(() => {}); // on the way to the provider
  }
  const name = await online?.displayName().catch(() => undefined); // undefined: could not be read
  trackEvent('creator_connect_opened', { signed_in: !!online && !online.anonymous });
  if (!CONNECT_RE.test(code)) show('Connect creator kit', '<p>This link is incomplete. Run the login in your creator kit again.</p>');
  else if (!online) show('Connect creator kit', '<p>Sign-in is offline right now. Try again in a few minutes.</p>');
  else if (online.anonymous) {
    show('Connect creator kit', `<p>Sign in first. Tracks you publish carry your name.</p>${button('signin', 'Sign in')}`);
    on('signin', () => openSignIn({ online: async () => online, from: 'creator_kit' }));
    if (failed) err(failed);
  } else if (name === undefined) {
    show('Connect creator kit', `<p>Could not load your account. Check your connection and try again.</p>${button('retry', 'Try again')}`);
    on('retry', () => location.reload());
  } else if (!name) {
    show('Connect creator kit', `<p>Pick a name. It is shown on your tracks and lap times.</p>
      <form class="signin-form"><div class="signin-row"><input name="name" maxlength="16" autocomplete="off" spellcheck="false" placeholder="Your name" aria-label="Your name" /><button type="submit" class="home-cta">Save</button></div></form>`);
    box.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      void online.setName(box.querySelector('input')!.value).then((m) => { if (m) err(m); else location.reload(); });
    });
  } else {
    show('Connect creator kit', `<p>A creator kit wants to publish tracks as <b>${esc(name)}</b>.</p>
      <div class="connect-code">${esc(code)}</div>
      <p>Only allow this if you just started it, and the code matches the one on your computer.</p>${button('allow', 'Allow')}`);
    on('allow', () => {
      const b = box.querySelector<HTMLButtonElement>('[data-act=allow]')!;
      b.disabled = true;
      void online.approveKit(code).then((m) => {
        trackEvent('creator_connect_approved', { ok: !m });
        if (m) { b.disabled = false; err(m); } else show('Connected', '<p>Your creator kit is ready. You can close this tab.</p>');
      });
    });
  }
  return new Promise<never>(() => {});
}
