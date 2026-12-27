import type { CarState } from '@fz/sim/car';
import { ICONS } from './icons';
import type { CarParams } from '@fz/sim/params';
import { formatLap, type SectorStatus } from './laptimer';
import { Cluster } from './cluster';
import { mouseSteer, saveMouseSteer } from './mouseSteer';
import { HELP, rowKeys } from './controlsHelp';
import { binds } from './bindings';
import { KeybindEditor } from './keybinds';
import { esc } from './html';
import { tr } from './i18n';

export interface HudExtra {
  camera: string;
  device: string;
  aeroMode: string;
  fps: number;
  simMs: number;
  stepsPerFrame: number;
  boost: boolean;
  sound: string;
  energy: string; // strategy pill under the battery: QUALI, RACE, MAX or SAVE
}

export interface TimingView {
  lap: number; // 0 = out lap
  current: number | null;
  best: number | null;
  last: number | null;
  delta: number | null;
  /** The ghost out on track and your gap to it (s, + behind), or null. */
  ghost?: { name: string; gap: number | null; braked: { m: number; exact: boolean } | null } | null;
  sector: number;
  sectorStatus: SectorStatus[];
  lapJustFinished: boolean;
  valid: boolean;
  practice: boolean; // car setup changed: laps don't post
}

// Full controls screen, grouped. Each row: keyboard keys, controller buttons (omit if none), what it does.
const caps = (ks: string[], cls: string) => `<span class="hk ${cls}">${ks.map((k) => `<kbd>${esc(k)}</kbd>`).join('')}</span>`;
const helpHtml = () => HELP.map((g) => `
  <section class="help-group"><h3>${g.title}</h3>${g.rows.map((r) => {
    const { kb, pad } = rowKeys(r);
    return `<div class="help-row${pad ? '' : ' key-only'}">${caps(kb, 'k')}${caps(pad ?? [], 'p')}<span>${r.label}</span></div>`;
  }).join('')}
  </section>`).join('');
/** The key that opens the controls screen, for the help footer. */
const helpKey = () => binds.keyLabels('help')[0] ?? '';

// Phone as the controller (pad.html): what each control on the phone does.
const HELP_PHONE: { title: string; rows: [string[], string][] }[] = [
  { title: 'Drive', rows: [
    [['Tilt'], 'Steer: hold the phone sideways like a wheel'],
    [['Left thumb'], 'Brake'],
    [['Right thumb'], 'Throttle'],
    [['Slide left'], 'From throttle into BOOST: overtake boost'],
  ] },
  { title: 'Buttons', rows: [
    [['GEAR −', 'GEAR +'], 'Shift down / up'],
    [['CAM'], 'Next camera'],
    [['REWIND'], 'Rewind 3 s (invalidates the lap)'],
    [['RESTART'], 'Reset to the grid'],
    [['PAUSE'], 'Pause'],
  ] },
  { title: 'Steering', rows: [
    [['CENTRE'], 'Make the current tilt straight ahead'],
    [['TILT ⇄'], 'Switch to the slide pad (and back)'],
    [['Phone as Controller'], 'Pair a phone: button in the session panel'],
  ] },
];
const HELP_PHONE_HTML = HELP_PHONE.map((g) => `
  <section class="help-group"><h3>${g.title}</h3>${g.rows.map(([k, label]) =>
    `<div class="help-row">${caps(k, 'ph')}<span>${label}</span></div>`).join('')}
  </section>`).join('');
export type HelpTab = 'kb' | 'pad' | 'phone';

const TRACE_SAMPLES = 150;

/** A time gap as +0.214 / -0.214 s, or -- when there is none. */
const signed = (x: number | null): string => (x === null ? '--' : `${x >= 0 ? '+' : '-'}${Math.abs(x).toFixed(3)}`);

/** Where you braked against the ghost; ~ when its braking point is worked out from its speed. */
export const brakedText = (m: number, exact: boolean): string =>
  (Math.abs(m) < 2 ? 'Same braking point' : `Braked ${exact ? '' : '~'}${Math.round(Math.abs(m))} m ${m > 0 ? 'later' : 'earlier'}`);

export class Hud {
  private q: (s: string) => HTMLElement;
  private help: HTMLElement;
  private cluster: Cluster;
  private sectors: HTMLElement[];
  private trace: CanvasRenderingContext2D;
  private g: CanvasRenderingContext2D;
  private hist: [number, number, number][] = [];
  private gTrail: [number, number][] = [];

  constructor(root: HTMLElement, private p: CarParams, trackName: string | null, onSettings: () => void = () => {}, onLagging: () => void = () => {}) {
    // Prepended, not replacing: a multiplayer room page may already be up (it opens before the game loads).
    root.insertAdjacentHTML('afterbegin', `
      <div class="session-col"><div class="panel session">
        <div class="session-head"><button class="settings-btn home-btn" type="button" aria-label="Back to home">${ICONS.home}<span>Home</span></button><span class="mode-title">TIME TRIAL</span></div>
        <div class="track-name">${trackName ?? 'Test pad'}</div>
        <div class="gfx-row"><button class="gfx-tier" type="button" title="Graphics settings">Graphics <b></b></button><button class="lag-btn" type="button" title="Graphics settings">${ICONS.gauge}<span>Lag?</span></button><span class="fps"></span></div>
        <div class="session-btns"><button class="settings-btn gear-btn" type="button" aria-label="Settings" title="Settings">${ICONS.gear}</button><button class="settings-btn ctl-btn" type="button">${ICONS.keys}<span>Controls</span></button><button class="settings-btn line-hint" type="button"></button></div>
      </div></div>
      <div class="panel timing">
        <div class="sectors"><i></i><i></i><i></i></div>
        <div class="t-row main"><span class="lap">OUT LAP</span><span class="cur">-:--.---</span></div>
        <div class="t-row"><span class="lbl">BEST</span><span class="best">-:--.---</span></div>
        <div class="t-row"><span class="lbl">LAST</span><span class="last">-:--.---</span></div>
        <div class="t-row"><span class="lbl">DELTA</span><span class="delta">--</span></div>
        <div class="t-row ghost-row hidden"><span class="lbl ghost-name"></span><span class="delta ghost-gap">--</span></div>
      </div>
      <div class="cluster">
        <canvas class="trace hud-dial" width="300" height="48"></canvas>
        <div class="dials"></div>
        <div class="badges-slot"><div class="badges hud-dial"><span class="aero"></span><span class="tc"></span><span class="abs"></span></div></div>
      </div>
      <div class="map-slot"></div>
      <div class="panel gpanel"><canvas class="gmeter" width="120" height="120"></canvas></div>
      <div class="brand">FORMULAZERO</div>`);
    this.q = (s: string) => root.querySelector(s) as HTMLElement;
    this.cluster = new Cluster(this.q('.dials'), p);
    const btn = this.q('.session-btns .settings-btn');
    btn.addEventListener('click', (e) => { e.stopPropagation(); onSettings(); btn.blur(); });
    const ctl = this.q('.ctl-btn');
    ctl.addEventListener('click', (e) => { e.stopPropagation(); this.toggleHelp(); ctl.blur(); });
    const home = this.q('.home-btn');
    home.addEventListener('click', (e) => { e.stopPropagation(); home.blur(); this.onHome(); });
    const hint = this.q('.line-hint');
    hint.addEventListener('click', (e) => { e.stopPropagation(); this.onLineHint(); hint.blur(); });
    for (const sel of ['.gfx-tier']) this.q(sel).addEventListener('click', (e) => { e.stopPropagation(); onLagging(); (e.currentTarget as HTMLElement).blur(); });
    const lag = this.q('.lag-btn');
    lag.addEventListener('click', (e) => { e.stopPropagation(); onLagging(); lag.blur(); });
    // Controls screen: a modal on top of everything, like Settings. The game pauses while it is open.
    this.help = document.createElement('div');
    this.help.className = 'modal-backdrop help-modal hidden';
    this.help.innerHTML = `
      <div class="modal help" role="dialog" aria-modal="true" aria-label="Controls">
        <div class="modal-head"><span>CONTROLS</span>
          <div class="help-tabs"><button type="button" data-tab="kb">Keyboard</button><button type="button" data-tab="pad">Controller</button><button type="button" data-tab="phone">Phone</button></div>
          <button class="modal-close" type="button" aria-label="Close controls">✕</button></div>
        <div class="modal-body help-grid help-keys"></div>
        <div class="modal-body help-grid help-edit"></div>
        <div class="modal-body help-grid help-phone">${HELP_PHONE_HTML}</div>
        <div class="modal-foot"><span class="help-foot"></span><div class="help-foot-btns">
          <button class="settings-btn help-reset" type="button">Reset to defaults</button>
          <button class="settings-btn help-custom" type="button">Customize</button>
          <button class="settings-btn help-mouse" type="button" title="Steer by moving the mouse sideways, as in classic PC sims"></button>
          <button class="settings-btn help-wheel" type="button">Set up a racing wheel</button></div></div>
      </div>`;
    document.body.appendChild(this.help);
    this.help.addEventListener('click', (e) => { if (e.target === this.help) this.toggleHelp(); });
    this.help.querySelector('.modal-close')!.addEventListener('click', () => this.toggleHelp());
    this.help.querySelector('.help-wheel')!.addEventListener('click', () => { this.toggleHelp(); this.onWheelSetup(); });
    this.help.querySelector('.help-mouse')!.addEventListener('click', () => { mouseSteer.on = !mouseSteer.on; saveMouseSteer(); this.drawKeys(); });
    this.keybinds = new KeybindEditor(this.help.querySelector('.help-edit')!, (t) => { this.footHint = t; this.drawKeys(); });
    this.help.querySelector('.help-custom')!.addEventListener('click', () => this.setEditing(!this.help.classList.contains('editing')));
    this.help.querySelector('.help-reset')!.addEventListener('click', () => { this.keybinds.stop(); binds.reset(); });
    binds.onChange(() => this.drawKeys());
    this.drawKeys();
    this.help.querySelectorAll<HTMLButtonElement>('.help-tabs button').forEach((b) =>
      b.addEventListener('click', () => this.setHelpTab(b.dataset.tab as HelpTab)));
    this.sectors = Array.from(root.querySelectorAll('.sectors i'));
    this.trace = (this.q('.trace') as HTMLCanvasElement).getContext('2d')!;
    this.g = (this.q('.gmeter') as HTMLCanvasElement).getContext('2d')!;
  }

  onLineHint = () => {};
  onHome = () => {};
  onWheelSetup = () => {};
  private keybinds!: KeybindEditor;
  private footHint: string | null = null;

  /** Redraws everything that names a key: the help rows and the footer. */
  private drawKeys() {
    this.help.querySelector('.help-keys')!.innerHTML = helpHtml();
    const editing = this.help.classList.contains('editing');
    const foot = this.help.querySelector('.help-foot')!;
    if (this.footHint || editing) foot.textContent = this.footHint ?? 'Click a key to change it';
    else foot.innerHTML = `${[helpKey(), 'Esc'].filter(Boolean).map((k) => `<kbd>${esc(k)}</kbd>`).join('')} close · game paused`;
    this.help.querySelector('.help-custom')!.textContent = editing ? 'Done' : 'Customize';
    this.help.querySelector<HTMLElement>('.help-reset')!.hidden = !editing || !binds.custom;
    const m = this.help.querySelector<HTMLElement>('.help-mouse')!;
    m.textContent = `Mouse steering: ${mouseSteer.on ? 'On' : 'Off'}`;
    m.classList.toggle('on', mouseSteer.on);
  }

  private setEditing(on: boolean) {
    if (!on) this.keybinds.stop();
    this.help.classList.toggle('editing', on);
    this.drawKeys();
  }

  setLineHint(on: boolean) {
    const b = this.q('.line-hint');
    b.innerHTML = `${ICONS.route}<span>Line</span>`;
    b.title = `${on ? 'Hide' : 'Show'} the optimal racing line`;
    b.setAttribute('aria-pressed', String(on));
    b.classList.toggle('on', on);
    b.classList.remove('flash'); // the pulse would mask the on/off look
  }

  /** Pulses the racing line button a few times. */
  flashLineHint() {
    const b = this.q('.line-hint');
    b.classList.remove('flash');
    void b.offsetWidth; // restart the animation
    b.classList.add('flash');
    b.addEventListener('animationend', () => b.classList.remove('flash'), { once: true });
  }

  /** Graphics tier chip: name plus 0 (super low) to 4 (max) for its colour. */
  setGfxTier(name: string, level: number) {
    const b = this.q('.gfx-tier');
    b.querySelector('b')!.textContent = tr(name).toUpperCase();
    b.dataset.level = String(level);
  }
  get helpOpen() { return !this.help.classList.contains('hidden'); }

  /** True while a paired phone is driving; the controls screen then opens on its tab. */
  phoneActive: () => boolean = () => false;

  toggleHelp() {
    // Opens on the tab for what is in use: phone, a plugged-in controller, else keyboard.
    if (!this.helpOpen) this.setHelpTab(this.phoneActive() ? 'phone' : navigator.getGamepads?.().some((p) => p?.connected) ? 'pad' : 'kb');
    if (this.helpOpen) this.setEditing(false);
    this.help.classList.toggle('hidden');
  }

  private setHelpTab(tab: HelpTab) {
    this.keybinds?.stop(); // a slot waiting for input would be hidden on the new tab
    this.help.classList.toggle('pad', tab === 'pad');
    this.help.classList.toggle('phone', tab === 'phone');
    this.help.querySelectorAll<HTMLElement>('.help-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  }

  update(s: CarState, x: HudExtra, t: TimingView | null) {
    // In the cockpit the steering wheel display carries this, so the dial cluster would only hide it.
    document.body.classList.toggle('in-cockpit', x.camera === 'cockpit');
    const kph = Math.max(0, Math.hypot(s.vel.x, s.vel.y, s.vel.z) * 3.6);
    this.cluster.draw(s, x.boost, x.energy);
    const aero = this.q('.aero');
    aero.textContent = s.aeroBlend > 0.5 ? 'STRAIGHT MODE' : 'CORNER MODE';
    aero.className = `aero ${s.aeroBlend > 0.5 ? 'on' : ''}`;
    this.q('.tc').textContent = this.p.assists.tc > 0 ? `TC ${this.p.assists.tc}` : 'TC OFF';
    this.q('.abs').textContent = `ABS ${this.p.assists.abs ? 'ON' : 'OFF'}`;

    this.q('.fps').textContent = `${x.fps.toFixed(0)} FPS`;

    if (t) this.updateTiming(t);
    this.drawTrace(s, kph);
    this.drawG(s.gForce.z, s.gForce.x);
  }

  private lapHtml = '';

  private updateTiming(t: TimingView) {
    // Practice laps never post, so INVALID only matters outside practice.
    const tag = t.practice ? '<em class="lap-practice">PRACTICE</em>' : t.lap > 0 && !t.valid ? '<em class="lap-bad">INVALID</em>' : '';
    const lap = `${t.lap === 0 ? 'OUT LAP' : `LAP ${t.lap}`}${tag}`;
    if (lap !== this.lapHtml) this.q('.lap').innerHTML = this.lapHtml = lap;
    const cur = this.q('.cur');
    // Hold the finished lap time on screen briefly after crossing the line.
    cur.textContent = t.lapJustFinished ? formatLap(t.last) : formatLap(t.current);
    cur.className = `cur ${t.lapJustFinished ? 'flash' : ''}`;
    this.q('.best').textContent = formatLap(t.best);
    this.q('.last').textContent = formatLap(t.last);
    const d = this.q('.delta');
    d.textContent = signed(t.delta);
    d.className = `delta ${t.delta === null ? '' : t.delta < 0 ? 'ahead' : 'behind'}`;
    // Gap to the ghost at this point of the lap.
    const g = t.ghost ?? null;
    this.q('.ghost-row').classList.toggle('hidden', !g);
    if (g) {
      // Just after you brake, the name makes way for how that compared.
      const name = g.braked ? tr(brakedText(g.braked.m, g.braked.exact)) : `VS ${g.name.toUpperCase()}`;
      const nm = this.q('.ghost-name');
      if (nm.textContent !== name) nm.textContent = name;
      nm.classList.toggle('braked', !!g.braked);
      const gg = this.q('.ghost-gap');
      gg.textContent = signed(g.gap);
      gg.className = `delta ghost-gap ${g.gap === null ? '' : g.gap < 0 ? 'ahead' : 'behind'}`;
    }
    this.sectors.forEach((el, k) => {
      const st = t.sectorStatus[k];
      // Prefixed: a bare 'session' class would pick up the session panel's styles.
      el.className = st !== 'none' ? `sec-${st}` : k === t.sector && t.lap > 0 ? 'sec-live' : '';
    });
  }

  private drawTrace(s: CarState, kph: number) {
    this.hist.push([s.throttleApplied, s.brakeApplied, kph]);
    if (this.hist.length > TRACE_SAMPLES) this.hist.shift();
    const c = this.trace;
    const w = 300, h = 48;
    c.clearRect(0, 0, w, h);
    const line = (idx: number, color: string, scale: number) => {
      c.strokeStyle = color;
      c.lineWidth = 2;
      c.beginPath();
      this.hist.forEach((v, i) => {
        const px = (i / (TRACE_SAMPLES - 1)) * w;
        const py = h - 3 - (v[idx] / scale) * (h - 6);
        if (i) c.lineTo(px, py); else c.moveTo(px, py);
      });
      c.stroke();
    };
    line(2, 'rgba(238,242,245,0.55)', 360);
    line(1, '#ff4d5e', 1);
    line(0, '#2ee86b', 1);
  }

  private drawG(lat: number, long: number) {
    const c = this.g;
    const r = 52, cx = 60, cy = 60, max = 6;
    this.gTrail.push([lat, long]);
    if (this.gTrail.length > 90) this.gTrail.shift();
    c.clearRect(0, 0, 120, 120);
    c.strokeStyle = 'rgba(255,255,255,0.16)';
    for (const g of [2, 4, 6]) { c.beginPath(); c.arc(cx, cy, (g / max) * r, 0, Math.PI * 2); c.stroke(); }
    c.beginPath(); c.moveTo(cx - r, cy); c.lineTo(cx + r, cy); c.moveTo(cx, cy - r); c.lineTo(cx, cy + r); c.stroke();
    // Dot shows the direction of acceleration: right = turning right, up = accelerating.
    const px = (v: [number, number]) => [cx + (v[0] / max) * r, cy - (v[1] / max) * r];
    c.strokeStyle = 'rgba(0,194,184,0.55)';
    c.beginPath();
    this.gTrail.forEach((v, i) => { const [x, y] = px(v); if (i) c.lineTo(x, y); else c.moveTo(x, y); });
    c.stroke();
    const [x, y] = px([lat, long]);
    c.fillStyle = '#00e5d4';
    c.beginPath(); c.arc(x, y, 4, 0, Math.PI * 2); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.75)';
    c.font = '600 12px "Saira Semi Condensed", system-ui';
    c.fillText(`${Math.hypot(lat, long).toFixed(1)} G`, 4, 116);
  }
}
