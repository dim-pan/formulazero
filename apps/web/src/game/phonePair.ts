// "Phone as Controller" screen: QR and room code for the pad page, plus link status. The game pauses while it is open.
import qrcode from 'qrcode-generator';
import { RemotePad, type PadStatus } from './remote';
import { track as trackEvent } from './analytics';
import { publicOrigin } from './patch';

declare const __PAD_DEV_HOST__: string | null;

/** Where the phone should open the pad page. In dev on localhost, this machine's LAN address instead. */
function padBase(): string {
  const lan = typeof __PAD_DEV_HOST__ === 'string' ? __PAD_DEV_HOST__ : null;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const origin = local && lan ? `${location.protocol}//${lan}${location.port ? `:${location.port}` : ''}` : publicOrigin();
  return `${origin}/pad.html`;
}

const STATUS_TEXT: Record<PadStatus, string> = {
  off: 'Starting…',
  waiting: 'Waiting for your phone',
  connecting: 'Connecting…',
  connected: 'Phone connected. Tilt to steer, thumbs on the pedals.',
  lost: 'Phone disconnected. Wake it or reopen the page to reconnect.',
  failed: 'Could not connect. Put both on the same Wi-Fi and scan again.',
};

export class PhonePair {
  readonly pad = new RemotePad();
  private el: HTMLElement;
  isOpen = false;
  /** Called whenever the link status changes (for the HUD chip). */
  onChange: (s: PadStatus) => void = () => {};

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'modal-backdrop phone-modal hidden';
    this.el.innerHTML = `
      <div class="modal phone-pair" role="dialog" aria-modal="true" aria-label="Phone as Controller">
        <div class="modal-head"><span>PHONE AS CONTROLLER</span><button class="modal-close" type="button" aria-label="Close">✕</button></div>
        <div class="modal-body">
          <div class="pp-qr" aria-label="QR code to open the controller on your phone"></div>
          <div class="pp-text">
            <ol>
              <li>Scan the code with your phone's camera.</li>
              <li>Tap <b>Connect</b> and allow motion access.</li>
              <li>Hold the phone sideways like a wheel: tilt to steer, left thumb brakes, right thumb accelerates.</li>
            </ol>
            <div class="pp-code-row">Or open <span class="pp-url"></span> and enter <b class="pp-code">······</b></div>
            <div class="pp-status"><i></i><span></span></div>
            <button class="settings-btn pp-drop hidden" type="button">Disconnect phone</button>
          </div>
        </div>
        <div class="modal-foot">Same Wi-Fi works best · Esc to close · game paused</div>
      </div>`;
    document.body.appendChild(this.el);
    this.el.addEventListener('click', (e) => { if (e.target === this.el) this.toggle(); });
    this.el.querySelector('.modal-close')!.addEventListener('click', () => this.toggle());
    this.el.querySelector('.pp-drop')!.addEventListener('click', () => { this.pad.disconnect(); trackEvent('phone_disconnected', { reason: 'player' }); });
    this.pad.onStatus = (s) => {
      this.render();
      this.onChange(s);
      if (s === 'connected') { trackEvent('phone_paired', { ms: this.pad.connectMs }); this.autoClose(); }
      else if (s === 'failed') trackEvent('phone_pair_failed', { stage: 'webrtc' });
      else if (s === 'lost') trackEvent('phone_disconnected', { reason: 'lost' });
    };
  }

  toggle() {
    this.isOpen = !this.isOpen;
    this.el.classList.toggle('hidden', !this.isOpen);
    if (!this.isOpen) { void this.pad.setPairing(false); return; }
    trackEvent('phone_pair_opened', { status: this.pad.status });
    this.render();
    this.pad.setPairing(true).then(() => this.render(), () => {
      this.status('Phone pairing is offline right now. Try again in a minute.', 'bad');
      trackEvent('phone_pair_failed', { stage: 'signalling' });
    });
  }

  /** Close the screen shortly after a phone connects while it is open, so the player can drive. */
  private autoClose() {
    if (this.isOpen) setTimeout(() => { if (this.isOpen && this.pad.connected) this.toggle(); }, 1200);
  }

  private render() {
    const code = this.pad.code;
    const url = padBase();
    this.el.querySelector('.pp-url')!.textContent = url.replace(/^https?:\/\//, '');
    if (code) {
      this.el.querySelector('.pp-code')!.textContent = code;
      const box = this.el.querySelector<HTMLElement>('.pp-qr')!;
      if (box.dataset.code !== code) {
        const qr = qrcode(0, 'M');
        qr.addData(`${url}#${code}`);
        qr.make();
        box.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
        box.dataset.code = code;
      }
    }
    const s = this.pad.status;
    this.status(STATUS_TEXT[s], s === 'connected' ? 'ok' : s === 'failed' || s === 'lost' ? 'bad' : '');
    this.el.querySelector('.pp-drop')!.classList.toggle('hidden', !(s === 'connected' || s === 'lost'));
  }

  private status(text: string, cls: '' | 'ok' | 'bad') {
    const el = this.el.querySelector<HTMLElement>('.pp-status')!;
    el.className = `pp-status ${cls}`;
    el.querySelector('span')!.textContent = text;
  }
}
