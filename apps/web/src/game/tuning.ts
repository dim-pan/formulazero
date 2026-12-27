import GUI from 'lil-gui';
import { binds } from './bindings';
import type { CarParams } from '@fz/sim/params';
import { STEERING_PRESETS, type ShapingParams } from '@fz/sim/input';
import { TIERS, fullScale, gpu, graphics, graphicsTier, presetFor, saveGraphics, type AAMode } from './graphics';
import { debugOpts, saveDebug } from './debug';
import { RANGE_PX, mouseSteer, saveMouseSteer } from './mouseSteer';

const PRESET_KEY = 'fs.steeringPreset';
const FEEL_KEY = 'fs.carFeel.v1';

/** Settings panel, mounted inside the settings modal. Edits the params objects the sim reads every step. */
export function createTuning(
  p: CarParams, shaping: ShapingParams, audio: { engine: number; engineHiss: number; exterior: number; mguk: number; wind: number; tyres: number; surfaces: number; crowd: number }, onReset: () => void,
  container: HTMLElement, onSetupChange: () => void,
): GUI {
  const gui = new GUI({ container, autoPlace: false, title: 'Car, controls and audio', width: 520 });

  const a = gui.addFolder('Assists');
  a.add(p.assists, 'tc', { off: 0, '1 (least)': 1, '2': 2, '3': 3, '4': 4, '5 (most)': 5 }).name('traction control')
    .onChange((v: number | string) => { p.assists.tc = Number(v); });
  a.add(p.assists, 'abs').name('ABS');
  a.add(p.assists, 'autoShift').name('auto gearbox');
  a.add(p.assists, 'absSlip', 0.04, 0.3, 0.01).name('ABS slip target');
  // Car feel assists: each off gives the original behaviour. Saved between visits.
  const rec = (o: object) => o as Record<string, unknown>;
  const feel: [string, Record<string, unknown>, string, string][] = [
    ['keyboardSteering', rec(shaping), 'keyAssist', 'keyboard steering assist'],
    ['padSteering', rec(shaping), 'padAssist', 'pad/phone steering assist'],
    ['smoothEngineBrake', rec(p.assists), 'smoothEngineBrake', 'smooth engine braking'],
    ['coastStability', rec(p.assists), 'coastStability', 'coast stability'],
  ];
  try {
    const saved = JSON.parse(localStorage.getItem(FEEL_KEY) ?? '{}') as Record<string, unknown>;
    for (const [key, obj, field] of feel) if (typeof saved[key] === 'boolean') obj[field] = saved[key];
  } catch { /* storage unavailable */ }
  const saveFeel = () => {
    try { localStorage.setItem(FEEL_KEY, JSON.stringify(Object.fromEntries(feel.map(([key, obj, field]) => [key, obj[field]])))); } catch { /* storage unavailable */ }
  };
  for (const [, obj, field, label] of feel) a.add(obj, field).name(label).onChange(saveFeel);

  const s = gui.addFolder('Steering');
  // Presets first: pick a feel, then fine-tune any value below. The choice is remembered.
  const preset = { preset: 'Balanced' };
  try { const saved = localStorage.getItem(PRESET_KEY); if (saved && saved in STEERING_PRESETS) preset.preset = saved; } catch { /* storage unavailable */ }
  Object.assign(shaping, STEERING_PRESETS[preset.preset]);
  s.add(preset, 'preset', Object.keys(STEERING_PRESETS)).name('preset').onChange((name: string) => {
    Object.assign(shaping, STEERING_PRESETS[name]);
    s.controllersRecursive().forEach((c) => c.updateDisplay());
    try { localStorage.setItem(PRESET_KEY, name); } catch { /* storage unavailable */ }
  });
  // Mouse steering (switched on in Controls): cursor travel from centre to full lock.
  s.add(mouseSteer, 'range', RANGE_PX[0], RANGE_PX[1], 25).name('mouse travel to full lock (px)').onChange(saveMouseSteer);
  s.add(shaping, 'maxSteer', 0.1, 0.5, 0.01).name('lock (rad)');
  s.add(shaping, 'steerSpeedRef', 10, 60, 1).name('speed ref (m/s)');
  s.add(shaping, 'minSteerScale', 0.05, 0.5, 0.01).name('min lock at speed');
  s.add(shaping, 'steerRate', 0.5, 8, 0.1).name('key steer rate');
  s.add(shaping, 'steerReturnRate', 0.5, 10, 0.1).name('key return rate');
  s.add(shaping, 'throttleRate', 1, 20, 0.5).name('key throttle rate');
  s.add(shaping, 'brakeRate', 1, 20, 0.5).name('key brake rate');
  s.add(shaping, 'keyAssistSlip', 0.5, 1.3, 0.05).name('steer assist slip (x peak)');
  s.add(shaping, 'padSteerGain', 0.2, 1.2, 0.05).name('pad steering gain');
  s.add(shaping, 'padSteerCurve', 1, 3, 0.1).name('pad stick curve');
  s.add(shaping, 'padSpeedSensitivity', 0, 1, 0.05).name('pad speed sens.');
  s.add(shaping, 'padSteerRate', 1, 15, 0.5).name('pad steer speed');

  const t = gui.addFolder('Tyres');
  for (const [name, axle] of [['front', p.front], ['rear', p.rear]] as const) {
    t.add(axle.tyre, 'mu0', 1, 2.5, 0.01).name(`${name} peak mu`);
    t.add(axle.tyre, 'loadSens', 0, 0.3, 0.01).name(`${name} load sens.`);
  }

  const ae = gui.addFolder('Aero');
  ae.add(p.aero.corner, 'clA', 1, 6, 0.05).name('corner ClA');
  ae.add(p.aero.corner, 'cdA', 0.4, 2, 0.01).name('corner CdA');
  ae.add(p.aero.corner, 'balance', 0.3, 0.6, 0.005).name('corner balance');
  ae.add(p.aero.straight, 'clA', 0, 4, 0.05).name('straight ClA');
  ae.add(p.aero.straight, 'cdA', 0.3, 1.5, 0.01).name('straight CdA');

  const b = gui.addFolder('Brakes & diff');
  b.add(p.brakes, 'frontBias', 0.4, 0.75, 0.005).name('front bias');
  b.add(p.brakes, 'maxTorque', 4000, 22000, 200).name('max torque');
  b.add(p.diff, 'lockGain', 0, 200, 1).name('diff lock gain');
  b.add(p.diff, 'preload', 0, 400, 5).name('diff preload');
  b.add(p.diff, 'coastLockGain', 0, 300, 5).name('diff coast lock gain');
  b.add(p.diff, 'coastPreload', 0, 400, 5).name('diff coast preload');
  b.add(p.powertrain, 'overrunScale', 0.3, 1.2, 0.05).name('engine braking (smooth on)');

  const c = gui.addFolder('Chassis');
  c.add(p.front, 'arbRate', 0, 200000, 1000).name('front ARB');
  c.add(p.rear, 'arbRate', 0, 200000, 1000).name('rear ARB');
  const snd = gui.addFolder('Audio');
  snd.add(audio, 'engine', 0, 2, 0.05).name('engine volume');
  snd.add(audio, 'engineHiss', 0, 2, 0.05).name('engine hiss');
  snd.add(audio, 'exterior', 0, 2, 0.05).name('engine exterior (recorded)');
  snd.add(audio, 'mguk', 0, 3, 0.05).name('MGU-K whine');
  snd.add(audio, 'wind', 0, 3, 0.05).name('wind');
  snd.add(audio, 'tyres', 0, 3, 0.05).name('tyres and road');
  snd.add(audio, 'surfaces', 0, 3, 0.05).name('kerbs, grass, gravel');
  snd.add(audio, 'crowd', 0, 3, 0.05).name('crowd');

  const dbg = gui.addFolder('Debug');
  dbg.add(debugOpts, 'enabled').name('debug overlays').onChange(saveDebug);
  dbg.add(debugOpts, 'forces').name('tyre forces + surface drag').onChange(saveDebug);
  dbg.add(debugOpts, 'loads').name('wheel loads').onChange(saveDebug);
  dbg.add(debugOpts, 'velocity').name('contact speed').onChange(saveDebug);
  dbg.add(debugOpts, 'total').name('net tyre force').onChange(saveDebug);
  dbg.add(debugOpts, 'panel').name('tyre panel (friction circles)').onChange(saveDebug);

  for (const f of [t, ae, b, c]) f.onChange(onSetupChange); // car setup only: assists, steering and audio stay free
  const resetCtl = gui.add({ reset: onReset }, 'reset');
  const resetName = () => { const k = binds.keyLabels('reset')[0]; resetCtl.name(k ? `Reset car (${k})` : 'Reset car'); };
  resetName();
  binds.onChange(resetName);

  gui.folders.forEach((f) => f.close()); // all sections start closed
  return gui;
}

/** Graphics folder: antialiasing and resolution apply live; the depth buffer needs a reload. */
export function addGraphics(gui: GUI, apply: { aa(aa: AAMode): void; scale(s: number): void; groundDetail(on: boolean): void; effects(on: boolean): void; shadowRes(px: number): void; stands(on: boolean): void }, frameMs: () => number): GUI {
  const g = gui.addFolder('Graphics');
  if (gui.folders[0] !== g) gui.folders[0].domElement.before(g.domElement); // first section; Debug then ends the list
  const aaOpts = gpu.msaaBroken ? { 'SMAA (MSAA not supported here)': 'smaa' } : { 'SMAA (post filter)': 'smaa', 'MSAA 2x': 'msaa2', 'MSAA 4x': 'msaa4' };
  const manual = () => { graphics.auto = false; saveGraphics(); };
  // Presets set everything below at once; picking one shows the tier the current mix adds up to.
  const preset = {
    get preset() { return TIERS[graphicsTier(graphics, graphics.scale ?? fullScale(), fullScale(), gpu.msaaBroken)]; },
    set preset(name: string) {
      const p = presetFor(TIERS.indexOf(name as (typeof TIERS)[number]), fullScale(), gpu.msaaBroken);
      Object.assign(graphics, p);
      apply.aa(p.aa); apply.groundDetail(p.groundDetail); apply.effects(p.effects); apply.shadowRes(p.shadowRes); apply.stands(p.stands); apply.scale(p.scale);
      manual();
    },
  };
  g.add(preset, 'preset', [...TIERS].reverse()).name('quality preset').listen();
  g.add(graphics, 'aa', aaOpts).name('antialiasing').listen()
    .onChange((v: AAMode) => { apply.aa(v); manual(); });
  const scale = { get scale() { return graphics.scale ?? Math.min(devicePixelRatio, 2); }, set scale(v: number) { graphics.scale = Number(v); } };
  g.add(scale, 'scale', [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]).name('resolution scale').listen()
    .onChange((v: number) => { apply.scale(Number(v)); manual(); });
  g.add(graphics, 'groundDetail').name('3D grass and gravel').listen()
    .onChange((v: boolean) => { apply.groundDetail(v); manual(); });
  g.add(graphics, 'effects').name('bloom and lens flare').listen()
    .onChange((v: boolean) => { apply.effects(v); manual(); });
  g.add(graphics, 'shadowRes', { High: 2048, Low: 1024 }).name('shadows').listen()
    .onChange((v: number) => { apply.shadowRes(Number(v)); manual(); });
  g.add(graphics, 'stands').name('grandstands and crowd').listen()
    .onChange((v: boolean) => { apply.stands(v); manual(); });
  const stat = { ms: '' };
  g.add(stat, 'ms').name('frame time').disable().listen();
  setInterval(() => { stat.ms = `${frameMs().toFixed(1)} ms`; }, 500);
  g.close();
  return g;
}

/** Loose settings (added anywhere) go in the top card, above the sections. */
export function settingsOnTop(gui: GUI): void {
  const first = gui.domElement.querySelector(':scope > .lil-children > .lil-gui'); // as shown (Graphics was moved up)
  if (!first) return;
  for (const c of gui.controllers) if (first.compareDocumentPosition(c.domElement) & Node.DOCUMENT_POSITION_FOLLOWING) first.before(c.domElement);
}
