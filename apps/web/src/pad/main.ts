// Phone controller page (pad.html): pairs with the game over WebRTC and streams tilt or slide-pad input every frame.
import { initAnalytics, track as trackEvent } from '../game/analytics';
import { boostPedal, holdPointer, rampPedal, slidePad } from '../game/touch';
import { CODE_RE, PAD_ACTIONS, decode, encodeAuth, encodeInput, hexToKey, keyToHex, type PadAction, type PadInput } from './protocol';
import { TILT_RANGE_DEG, TiltSteer, askMotion, screenAngle } from '../game/tilt';
import { ICE_SERVERS, IceQueue, joinRoom, randomId, signallingAvailable, type Room, type Signal } from './link';

const HELLO_EVERY_MS = 2000;
const GIVE_UP_MS = 30_000;

initAnalytics();
trackEvent('pad_opened');

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const codeEl = $<HTMLInputElement>('#code');
const msg = $('.msg');
const connectBtn = $<HTMLButtonElement>('#connect');
const stateEl = $('.state');
const wheel = $('.wheel');
const knob = $('.knob');

// Same id across reloads in this tab, so the game lets the phone straight back in.
const ID_KEY = 'fz.padId';
let myId = '';
try { myId = sessionStorage.getItem(ID_KEY) ?? ''; } catch { /* private mode */ }
if (!myId) { myId = randomId(); try { sessionStorage.setItem(ID_KEY, myId); } catch { /* ignore */ } }

const fromHash = location.hash.slice(1).toUpperCase();
if (CODE_RE.test(fromHash)) codeEl.value = fromHash;
codeEl.addEventListener('input', () => { codeEl.value = codeEl.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });

const say = (text: string) => { msg.textContent = text; };
const setState = (text: string, cls: '' | 'ok' | 'bad' = '', detail = '') => {
  stateEl.className = `state ${cls}`;
  stateEl.querySelector('span')!.textContent = text;
  stateEl.querySelector('small')!.textContent = detail;
};

// ---- Input ----
const input: PadInput = { seq: 0, steer: 0, throttle: 0, brake: 0, boost: false, action: 0, presses: 0 };
let gas = false, brakeOn = false;
let mode: 'tilt' | 'slide' = 'slide';
const tilt = new TiltSteer();
let slideSteer = 0;
let gotMotion = false;

// Controls drawn sideways in a portrait-locked page; touches are mapped back into their own (rotated) frame.
const drive = $('#drive');
let uiRot = 0; // degrees clockwise applied to #drive
function localX(e: PointerEvent): number {
  const a = (-uiRot * Math.PI) / 180;
  const dx = e.clientX - innerWidth / 2, dy = e.clientY - innerHeight / 2;
  return dx * Math.cos(a) - dy * Math.sin(a) + drive.offsetWidth / 2;
}
/** An element's left edge in #drive's own frame (offsets ignore the rotation). */
function leftIn(el: HTMLElement): number {
  let x = 0;
  for (let n: HTMLElement | null = el; n && n !== drive; n = n.offsetParent as HTMLElement | null) x += n.offsetLeft;
  return x;
}

const press = (a: PadAction) => { input.action = PAD_ACTIONS.indexOf(a); input.presses = (input.presses + 1) & 0xff; };

holdPointer($('.brake'), (v) => { brakeOn = v; });
// Throttle with a BOOST tab on its inner (left) side, like the touch controls: slide left into it for boost.
const throttlePart = $('.throttle');
boostPedal($('.gas'), localX, () => leftIn(throttlePart), (on, boost) => {
  gas = on;
  if (boost !== input.boost) document.body.classList.toggle('boosting', boost);
  input.boost = boost;
});
for (const b of document.querySelectorAll<HTMLElement>('[data-act]')) {
  b.addEventListener('pointerdown', () => { press(b.dataset.act as PadAction); b.classList.add('down'); });
  const up = () => b.classList.remove('down');
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
}
$('#centre').addEventListener('pointerdown', () => tilt.recentre());
document.addEventListener('contextmenu', (e) => e.preventDefault());

// Slide steering (no motion access), measured in the controls' own frame.
slidePad($('.steer'), localX, (v) => { slideSteer = v; });

window.addEventListener('deviceorientation', (e) => {
  if (e.beta === null || e.gamma === null) return;
  gotMotion = true;
  tilt.feed(e.beta, e.gamma, screenAngle());
  layout();
});

const modeBtn = $<HTMLButtonElement>('#steer-mode');
function setMode(m: 'tilt' | 'slide') {
  mode = m;
  document.body.classList.toggle('tilt', m === 'tilt');
  document.body.classList.toggle('slide', m === 'slide');
  modeBtn.textContent = m === 'tilt' ? 'TILT' : 'SLIDE';
  modeBtn.setAttribute('aria-label', m === 'tilt' ? 'Steering: tilt. Tap for the slide pad' : 'Steering: slide pad. Tap for tilt');
}

// Steering choice, tilt by default; kept on this phone.
const PREF_KEY = 'fz.padSteer';
const steerPref = (): 'tilt' | 'slide' => { try { return localStorage.getItem(PREF_KEY) === 'slide' ? 'slide' : 'tilt'; } catch { return 'tilt'; } };
const saveSteerPref = (m: 'tilt' | 'slide') => { try { localStorage.setItem(PREF_KEY, m); } catch { /* private mode */ } };

/** Tilt if motion access is (or gets) granted and the sensor reports; else the slide pad. Call from a tap. */
async function useTilt() {
  const asked = await askMotion();
  const motion = asked === 'blocked' ? 'denied' : asked;
  trackEvent('pad_motion', { result: motion });
  setMode(motion === 'granted' ? 'tilt' : 'slide');
  if (motion !== 'granted') stateEl.querySelector('small')!.textContent = 'Motion access is off';
  else setTimeout(() => { if (!gotMotion) setMode('slide'); }, 1500); // no sensor (desktop browsers)
}
modeBtn.addEventListener('click', () => {
  const next = mode === 'tilt' ? 'slide' : 'tilt';
  saveSteerPref(next);
  trackEvent('pad_steer_mode', { mode: next });
  if (next === 'tilt') void useTilt();
  else setMode('slide');
});

// ---- Link ----
let code = '';
let room: Room | null = null;
let leaving: Promise<void> = Promise.resolve();
let pc: RTCPeerConnection | null = null;
let dc: RTCDataChannel | null = null; // input, lossy
let ctl: RTCDataChannel | null = null; // key, auth and bye, reliable
let ice: IceQueue | null = null;
let helloTimer = 0;
let lookingSince = 0;
let accepted = false; // the game echoed our input: paired and authenticated
const sentAt = new Map<number, number>();
let rtt: number | null = null;

// The game issues a key on first pairing; this tab presents it to reconnect.
const KEY_KEY = 'fz.padKey';
function storedKey(): Uint8Array | null {
  try {
    const k = JSON.parse(sessionStorage.getItem(KEY_KEY) ?? 'null') as { code?: string; key?: string } | null;
    return k?.code === code && k.key ? hexToKey(k.key) : null;
  } catch { return null; }
}
function storeKey(key: Uint8Array | null) {
  try {
    if (key) sessionStorage.setItem(KEY_KEY, JSON.stringify({ code, key: keyToHex(key) }));
    else sessionStorage.removeItem(KEY_KEY);
  } catch { /* private mode */ }
}

const linkOpen = () => dc?.readyState === 'open';

let joiningRoom: Promise<void> | null = null;
function ensureRoom(): Promise<void> {
  joiningRoom ??= leaving
    .then(() => joinRoom(code, (s) => void onSignal(s)))
    .then((r) => { room = r; }, () => { /* offline: the next hello retries */ })
    .finally(() => { joiningRoom = null; });
  return joiningRoom;
}

function hello(fresh = false) {
  const msg: Signal = { type: 'hello', from: myId, fresh };
  if (room) room.send(msg);
  else void ensureRoom().then(() => room?.send(msg));
  if (performance.now() - lookingSince > GIVE_UP_MS) {
    clearInterval(helloTimer);
    setState('Game not found', 'bad');
    showJoin("Couldn't find the game. Check the code on your computer and that its Phone as Controller screen is open.");
    trackEvent('pad_pair_failed', { stage: 'no_game' });
  }
}

function lookForGame(fresh = false) {
  lookingSince = performance.now();
  clearInterval(helloTimer);
  hello(fresh);
  helloTimer = window.setInterval(() => hello(), HELLO_EVERY_MS);
}

function closePeer() {
  for (const ch of [dc, ctl]) if (ch) { ch.onclose = ch.onmessage = ch.onopen = null; ch.close(); }
  pc?.close();
  pc = dc = ctl = ice = null;
  accepted = false;
}

async function onSignal(s: Signal) {
  if ((s.type === 'busy' || s.type === 'bye') && s.to === myId) {
    if (linkOpen()) return; // room messages are unauthenticated; a live link ignores them
    clearInterval(helloTimer);
    showJoin(s.type === 'bye' ? 'Disconnected on the computer. Tap Connect to pair again.' : 'That game already has a phone connected. Disconnect it on the computer first.');
  } else if (s.type === 'offer' && s.to === myId) {
    clearInterval(helloTimer);
    closePeer();
    const conn = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    pc = conn;
    ice = new IceQueue(conn);
    conn.onicecandidate = (e) => { if (e.candidate) room?.send({ type: 'ice', from: myId, c: e.candidate.toJSON() }); };
    conn.ondatachannel = (e) => {
      if (pc !== conn) return;
      const ch = e.channel;
      ch.binaryType = 'arraybuffer';
      if (ch.label === 'ctl') {
        ctl = ch;
        ch.onopen = () => { const k = storedKey(); if (k) ch.send(encodeAuth(k)); };
        ch.onmessage = (m) => {
          const d = decode(m.data as ArrayBuffer);
          if (d?.kind === 'key') storeKey(d.key);
          else if (d?.kind === 'bye') { storeKey(null); showJoin('Disconnected on the computer. Tap Connect to pair again.'); }
        };
        return;
      }
      dc = ch;
      ch.onopen = () => setState('Connecting');
      ch.onclose = () => { if (dc === ch) lost(); };
      ch.onmessage = (m) => {
        const d = decode(m.data as ArrayBuffer);
        if (d?.kind !== 'echo') return;
        if (!accepted) {
          accepted = true;
          setState('Connected', 'ok');
          trackEvent('pad_connected', { mode });
          void leaveRoom(); // not needed until the link drops
        }
        const t = sentAt.get(d.seq);
        if (t !== undefined) rtt = performance.now() - t;
      };
    };
    conn.onconnectionstatechange = () => { if (pc === conn && conn.connectionState === 'failed') lost(); };
    try {
      await conn.setRemoteDescription(s.sdp);
      ice.flush();
      await conn.setLocalDescription(await conn.createAnswer());
      room?.send({ type: 'answer', from: myId, sdp: conn.localDescription!.toJSON() });
      setTimeout(() => { if (pc === conn && !accepted) lost(); }, 8000); // answer, ICE or key went missing
    } catch {
      lost();
    }
  } else if (s.type === 'ice' && s.to === myId) {
    ice?.add(s.c);
  }
}

function leaveRoom() {
  const r = room;
  room = null;
  leaving = r ? r.leave() : Promise.resolve();
  return leaving;
}

function lost() {
  if (document.hidden) return; // reconnects when the page is visible again
  closePeer();
  setState('Reconnecting', 'bad');
  lookForGame();
}

let connecting = false;
async function connect() {
  if (connecting) return; // Enter and the button can both fire
  const c = codeEl.value.trim().toUpperCase();
  if (!CODE_RE.test(c)) { say('Enter the 6-character code shown on your computer.'); return; }
  if (!signallingAvailable()) { say('The online service is not configured on this build.'); return; }
  connecting = true;
  connectBtn.disabled = true;
  say('');
  try {
    if (steerPref() === 'tilt') await useTilt(); // first, while the tap still counts as a user gesture
    else setMode('slide');
    void keepAwake();
    document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {}); // Android only; iOS has none
    history.replaceState(null, '', `#${c}`);
    code = c;
    await leaveRoom();
    await ensureRoom();
    if (!room) {
      connectBtn.disabled = false;
      say('Could not reach the pairing service. Check your connection and try again.');
      trackEvent('pad_pair_failed', { stage: 'signalling' });
      return;
    }
    $('#join').classList.add('hidden');
    setState('Looking for the game');
    lookForGame(true); // pairs in the background while the player reads the lock screen
    if (lockOk) showDrive();
    else { $('#lock').classList.remove('hidden'); trackEvent('pad_lock_shown'); }
  } finally {
    connecting = false;
  }
}

// Asked once per page load, before the controls first appear.
let lockOk = false;
function showDrive() {
  $('#lock').classList.add('hidden');
  drive.classList.remove('hidden');
  layout();
}
$('#lock-ok').addEventListener('click', () => { lockOk = true; showDrive(); trackEvent('pad_lock_ok', { page: screenAngle() }); });

function showJoin(text: string) {
  clearInterval(helloTimer);
  void leaveRoom();
  closePeer();
  connectBtn.disabled = false;
  drive.classList.add('hidden');
  $('#lock').classList.add('hidden');
  $('#join').classList.remove('hidden');
  say(text);
}

connectBtn.addEventListener('click', () => void connect());
codeEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') void connect(); });

// Keep the screen on while driving; the lock is dropped whenever the page is hidden, so take it again.
async function keepAwake() {
  try { await (navigator as unknown as { wakeLock?: { request(t: 'screen'): Promise<unknown> } }).wakeLock?.request('screen'); } catch { /* unsupported or denied */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !code || !$('#join').classList.contains('hidden')) return;
  void keepAwake();
  if (!linkOpen()) lost();
});

// Rotate the controls to sit landscape under the thumbs (90 degrees with portrait lock; follows iOS rotation without).
let layoutKey = '';
function layout() {
  const r = (tilt.held(screenAngle()) - screenAngle() + 360) % 360;
  const key = `${r} ${innerWidth} ${innerHeight}`;
  if (key === layoutKey) return;
  layoutKey = key;
  uiRot = r;
  drive.classList.toggle('rotated', r !== 0);
  if (r === 0) { drive.style.cssText = ''; return; }
  const swap = r % 180 !== 0;
  const w = swap ? innerHeight : innerWidth, h = swap ? innerWidth : innerHeight;
  drive.style.cssText = `inset:auto;left:${(innerWidth - w) / 2}px;top:${(innerHeight - h) / 2}px;width:${w}px;height:${h}px;transform:rotate(${r}deg)`;
}

window.addEventListener('resize', layout);
screen.orientation?.addEventListener('change', layout);

// ---- Send loop: one packet per frame ----
let last = performance.now();
function frame(now: number) {
  layout();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  input.throttle = rampPedal(input.throttle, gas, dt);
  input.brake = rampPedal(input.brake, brakeOn, dt);
  const steer = mode === 'tilt' ? tilt.steer : slideSteer;
  input.steer = -steer; // positive is left in the sim; tilting clockwise steers right
  wheel.style.transform = `rotate(${(steer * TILT_RANGE_DEG).toFixed(1)}deg)`;
  knob.style.transform = `translateX(${(slideSteer * 100).toFixed(1)}%)`;
  if (dc?.readyState === 'open' && dc.bufferedAmount < 1024) {
    input.seq = (input.seq + 1) & 0xffff;
    dc.send(encodeInput(input));
    sentAt.set(input.seq, now);
    sentAt.delete((input.seq - 120) & 0xffff);
    if (accepted && rtt !== null && input.seq % 30 === 0) setState('Connected', 'ok', `${Math.round(rtt)} ms`);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
setMode('slide');
