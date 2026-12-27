// The sign-in dialog every sign-in button opens: Google, Discord, or a code sent by email. It stacks over any open dialog.
import { track } from './analytics';
import { DISCORD_LOGO } from './discord';
import { PATCH } from './features';
import { lang } from './i18n';
import { GOOGLE_G } from './leaderboard';
import { notice } from './notice';
import type { EmailCode, Online, Provider } from './online';
import { patchSignIn } from './patchAccount';

export interface SignInOpts {
  /** The session to sign in on; null when sign-in is offline. */
  online: () => Promise<Online | null>;
  /** Where it was opened, for analytics. */
  from: string;
  /** Tie this guest (name, laps, rating) to the account. Default: whenever there is a guest session. */
  link?: boolean;
  /** One line above the buttons. */
  lead?: string;
  /** Called once sign-in really starts: a redirect to Google or Discord, or a code sent. */
  onStart?: (how: Provider | 'email') => void;
}

/** Where a sign-in failed: Google or Discord not starting, the code not sending, or the code not checking out. */
type Stage = Provider | 'send_code' | 'verify_code';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
let opened = 0;

/** Opens the sign-in dialog over everything else. */
export function openSignIn(opts: SignInOpts): void {
  if (PATCH) {
    void patchSignIn(opts.from, async () => { const o = await opts.online(); return o ? o.syncPatch() : 'Sign-in is offline right now'; })
      .then((msg) => { if (msg) notice(msg); });
    return;
  }
  const id = `signin-${++opened}`;
  const box = document.createElement('div');
  box.className = 'modal-backdrop signin-modal';
  box.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="${id}">
    <div class="modal-head"><span id="${id}">Sign in</span><button class="modal-close" type="button" aria-label="Close">✕</button></div>
    <div class="signin-body${lang === 'zh' ? ' email-first' : ''}">
      <p class="signin-lead">${opts.lead ?? 'Keep your name, lap times and driver rating on any device.'}</p>
      <div class="signin-oauth">
        <button type="button" class="signin-btn" data-provider="google">${GOOGLE_G}<span>Continue with Google</span></button>
        <button type="button" class="signin-btn" data-provider="discord">${DISCORD_LOGO}<span>Continue with Discord</span></button>
      </div>
      <div class="signin-or"><span>or</span></div>
      <form class="signin-form signin-email" novalidate>
        <label for="${id}-email">Email</label>
        <div class="signin-row"><input id="${id}-email" name="email" type="email" autocomplete="email" placeholder="you@example.com" />
          <button type="submit" class="home-cta">Send code</button></div>
      </form>
      <form class="signin-form signin-code" novalidate hidden>
        <label for="${id}-code">Code sent to <bdi class="signin-to"></bdi></label>
        <div class="signin-row"><input id="${id}-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="123456" />
          <button type="submit" class="home-cta">Sign in</button></div>
        <small>Not there? Check spam, or <button type="button" class="board-link" data-act="signin-again">send it again</button>
          · <button type="button" class="board-link" data-act="signin-back">use another email</button></small>
      </form>
      <p class="signin-err" role="alert"></p>
    </div></div>`;

  const q = <T extends HTMLElement>(s: string) => box.querySelector<T>(s)!;
  const emailForm = q<HTMLFormElement>('.signin-email'), codeForm = q<HTMLFormElement>('.signin-code');
  const emailIn = q<HTMLInputElement>('[name=email]'), codeIn = q<HTMLInputElement>('[name=code]'), err = q<HTMLElement>('.signin-err');
  let sent: { email: string; type: EmailCode } | null = null;
  let busy = false;

  const isTop = () => { const all = document.querySelectorAll('.modal-backdrop:not(.hidden)'); return all[all.length - 1] === box; };
  const close = () => { box.remove(); removeEventListener('keydown', onEsc, true); };
  const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape' && isTop()) { e.stopPropagation(); e.preventDefault(); close(); } };
  const say = (msg: string) => { err.textContent = msg; };
  /** Shows why sign-in stopped and reports it (the step and the message shown, never the email). */
  const fail = (stage: Stage, msg: string) => { say(msg); track('signin_failed', { from: opts.from, stage, reason: msg }); };
  /** Runs one request with the buttons locked; the message shows on failure. */
  const run = async (stage: Stage, step: (o: Online) => Promise<string | null>) => {
    if (busy) return;
    busy = true;
    box.classList.add('busy');
    say('');
    try {
      const o = await opts.online();
      const msg = o ? await step(o) : 'Sign-in is offline right now';
      if (msg) fail(stage, msg);
    } catch (e) { console.warn('sign-in failed', e); fail(stage, 'Something went wrong, try again'); } finally { busy = false; box.classList.remove('busy'); }
  };
  const sendCode = (email: string) => run('send_code', async (o) => {
    const r = await o.emailCode(email, opts.from, opts.link ?? o.canLink);
    if (r !== 'email' && r !== 'email_change') return r;
    sent = { email, type: r };
    q<HTMLElement>('.signin-to').textContent = email;
    emailForm.hidden = true;
    codeForm.hidden = false;
    codeIn.value = '';
    codeIn.focus();
    track('signin_code_sent', { from: opts.from, link: r === 'email_change' });
    opts.onStart?.('email');
    return null;
  });

  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t === box || t.closest('.modal-close')) return close();
    const p = t.closest<HTMLElement>('[data-provider]')?.dataset.provider as Provider | undefined;
    if (p) {
      track('signin_provider_clicked', { from: opts.from, provider: p });
      return void run(p, async (o) => { const msg = await o.oauth(p, opts.from, opts.link ?? o.canLink); if (!msg) opts.onStart?.(p); return msg; });
    }
    if (t.closest('[data-act=signin-back]')) { sent = null; codeForm.hidden = true; emailForm.hidden = false; say(''); emailIn.focus(); }
    else if (t.closest('[data-act=signin-again]') && sent) void sendCode(sent.email);
  });
  emailForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const email = emailIn.value.trim();
    if (!EMAIL_RE.test(email)) return fail('send_code', 'Check the email address');
    void sendCode(email);
  });
  codeForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = codeIn.value.replace(/\D/g, '');
    if (!sent || code.length < 6) return fail('verify_code', 'Enter the code from the email');
    const { email, type } = sent;
    void run('verify_code', async (o) => {
      const msg = await o.verifyEmail(email, code, type);
      if (msg) return msg;
      location.reload(); // every screen redraws signed in, as after Google
      return null;
    });
  });
  // Typing here must not drive the car or move the menu; Escape is handled above. Key-ups still reach the game, so a
  // key held when the dialog opened is let go.
  box.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); });

  addEventListener('keydown', onEsc, true);
  document.body.appendChild(box);
  if (document.pointerLockElement) document.exitPointerLock();
  // Google and Discord are blocked in China: email comes first there.
  (lang === 'zh' ? emailIn : q<HTMLElement>('[data-provider=google]')).focus();
  track('signin_opened', { from: opts.from });
}
