// Shown when the game still runs under 15 fps at the lowest settings: what the player can change outside the game.
import { gpu } from './graphics';

const isWin = /Windows/i.test(navigator.userAgent);
const isMac = /Mac OS X/i.test(navigator.userAgent) && !('ontouchend' in document);
// Software rendering: Chrome is drawing on the CPU, usually because hardware acceleration is off or blocked.
const software = () => /SwiftShader|Basic Render|llvmpipe|softpipe|Software/i.test(gpu.name);

function tips(): string[] {
  const t: string[] = [];
  if (software()) t.push('<b>Your browser is drawing on the CPU, not the graphics card.</b> In Chrome open <i>Settings → System</i>, turn on <i>Use graphics acceleration when available</i>, then relaunch Chrome.');
  if (isWin) {
    t.push('Plug in your charger and set <i>Windows Settings → System → Power &amp; battery → Power mode</i> to <i>Best performance</i>.');
    t.push('Laptops with two graphics chips: <i>Windows Settings → System → Display → Graphics</i>, pick your browser and choose <i>High performance</i>, then restart the browser.');
    if (!software()) t.push('Check <i>Settings → System → Use graphics acceleration when available</i> is on in Chrome or Edge.');
    t.push('Update your graphics driver (NVIDIA app, AMD Software or Intel Driver &amp; Support Assistant).');
  } else if (isMac) {
    t.push('Plug in your charger and turn off <i>Low Power Mode</i> (<i>System Settings → Battery</i>).');
  } else {
    t.push('Plug in your charger and turn off any battery saver mode.');
  }
  t.push('Close other tabs and apps, especially video calls, streams and other games.');
  t.push('A smaller browser window renders fewer pixels and runs faster.');
  return t;
}

/** Opens the tips; `onClose` runs when the player dismisses them. */
export function showSlowTips(fps: number, onClose: () => void): void {
  const el = document.createElement('div');
  el.className = 'modal-backdrop slow-tips';
  el.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-label="Running slowly">
      <div class="modal-head"><span>RUNNING SLOWLY</span><button class="modal-close" type="button" aria-label="Close">✕</button></div>
      <div class="modal-body">
        <p>We've turned the graphics all the way down and it's still about <b>${Math.round(fps)} fps</b>. This computer needs a hand. A few things that usually help:</p>
        <ul>${tips().map((t) => `<li>${t}</li>`).join('')}</ul>
      </div>
      <div class="modal-foot"><button class="settings-btn ok" type="button">Got it</button><span>game paused</span></div>
    </div>`;
  const close = () => { el.remove(); onClose(); };
  el.addEventListener('click', (e) => { if (e.target === el) close(); });
  el.querySelector('.modal-close')!.addEventListener('click', close);
  el.querySelector('.ok')!.addEventListener('click', close);
  document.body.appendChild(el);
}
