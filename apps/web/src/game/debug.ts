import * as THREE from 'three';
import type { CarState } from '@fz/sim/car';
import type { CarParams } from '@fz/sim/params';
import { frictionCoeff } from '@fz/sim/tyre';

// Debug overlays (Settings > Debug): per-wheel tyre forces, loads and slip in the world, plus a panel
// with each tyre's friction circle, surface and numbers. Choices persist in localStorage.

const KEY = 'fs.debug';
export const debugOpts = {
  enabled: false,
  forces: true, // tyre force at each contact patch (green), surface drag (orange)
  loads: true, // vertical load (blue)
  velocity: false, // contact patch velocity (white) and sliding speed
  total: true, // net horizontal tyre force on the car (magenta)
  panel: true, // per-wheel numbers and friction circles
};
try { Object.assign(debugOpts, JSON.parse(localStorage.getItem(KEY) ?? '{}')); } catch { /* storage unavailable */ }
export const saveDebug = () => { try { localStorage.setItem(KEY, JSON.stringify(debugOpts)); } catch { /* storage unavailable */ } };

const N_PER_M = 4000; // arrow length: 1 m per 4 kN
const NAMES = ['FL', 'FR', 'RL', 'RR'];
const SURF_COLOURS: Record<string, string> = {
  tarmac: '#9aa0a6', kerb: '#ff4d4d', runoffTarmac: '#b8b8b8', paint: '#3fbf6a', grass: '#62c33b', gravel: '#c9a36b',
};

function arrow(color: number) {
  const a = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 1, color, 0.12, 0.07);
  a.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | undefined;
    if (m) { m.depthTest = false; m.transparent = true; m.toneMapped = false; }
    o.renderOrder = 999;
  });
  a.visible = false;
  return a;
}

export class DebugOverlay {
  readonly group = new THREE.Group();
  private force = [0, 1, 2, 3].map(() => arrow(0x2ee86b));
  private drag = [0, 1, 2, 3].map(() => arrow(0xff9a2e));
  private load = [0, 1, 2, 3].map(() => arrow(0x3d8bff));
  private vel = [0, 1, 2, 3].map(() => arrow(0xffffff));
  private total = arrow(0xff3df2);
  private panel: HTMLDivElement;
  private canvases: HTMLCanvasElement[] = [];
  private texts: HTMLDivElement[] = [];
  private summary: HTMLDivElement;
  private frame = 0;

  constructor(private params: CarParams, hud: HTMLElement) {
    this.group.add(...this.force, ...this.drag, ...this.load, ...this.vel, this.total);
    this.panel = document.createElement('div');
    this.panel.className = 'debug-panel';
    this.panel.innerHTML = '<div class="debug-title">TYRES · debug (Settings &gt; Debug)</div>';
    const grid = document.createElement('div');
    grid.className = 'debug-grid';
    for (let i = 0; i < 4; i++) {
      const cell = document.createElement('div');
      cell.className = 'debug-wheel';
      const c = document.createElement('canvas');
      c.width = c.height = 96;
      const t = document.createElement('div');
      cell.append(c, t);
      grid.append(cell);
      this.canvases.push(c);
      this.texts.push(t);
    }
    this.summary = document.createElement('div');
    this.summary.className = 'debug-summary';
    this.panel.append(grid, this.summary);
    hud.append(this.panel);
  }

  update(s: CarState) {
    const on = debugOpts.enabled;
    this.group.visible = on;
    this.panel.style.display = on && debugOpts.panel ? '' : 'none';
    if (!on) return;
    const P = this.params;
    const q = new THREE.Quaternion(s.rot.x, s.rot.y, s.rot.z, s.rot.w);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const net = new THREE.Vector3();
    const centre = new THREE.Vector3(s.pos.x, s.pos.y, s.pos.z);
    s.wheels.forEach((w, i) => {
      const ax = i < 2 ? P.front : P.rear;
      const side = i % 2 === 0 ? -1 : 1;
      const steer = i < 2 ? s.steer : 0;
      const c = new THREE.Vector3(ax.x, -P.cgHeight + 0.02, side * ax.halfTrack).applyQuaternion(q).add(centre);
      const head = new THREE.Vector3(Math.cos(steer), 0, -Math.sin(steer)).applyQuaternion(q);
      const left = new THREE.Vector3(-Math.sin(steer), 0, -Math.cos(steer)).applyQuaternion(q);
      const f = head.clone().multiplyScalar(w.fx).addScaledVector(left, w.fy);
      const d = head.clone().multiplyScalar(w.dragX).addScaledVector(left, w.dragY);
      net.add(f).add(d);
      const set = (a: THREE.ArrowHelper, v: THREE.Vector3, show: boolean, origin = c) => {
        const l = v.length();
        a.visible = show && l > 0.02;
        if (!a.visible) return;
        a.position.copy(origin);
        a.setDirection(v.clone().divideScalar(l));
        a.setLength(l, Math.min(0.15, l * 0.4), Math.min(0.08, l * 0.25));
      };
      set(this.force[i], f.divideScalar(N_PER_M), debugOpts.forces && w.contact);
      set(this.drag[i], d.divideScalar(N_PER_M), debugOpts.forces && w.contact);
      set(this.load[i], up.clone().multiplyScalar(w.load / N_PER_M), debugOpts.loads && w.contact);
      // Contact velocity: wheel heading speed plus slide, scaled 1 m per 20 m/s.
      const slip = head.clone().multiplyScalar(w.vx / 20);
      set(this.vel[i], slip, debugOpts.velocity && w.contact, c.clone().addScaledVector(up, 0.05));
    });
    this.total.position.copy(centre).addScaledVector(up, 0.6);
    const nl = net.length() / N_PER_M;
    this.total.visible = debugOpts.total && nl > 0.02;
    if (this.total.visible) { this.total.setDirection(net.normalize()); this.total.setLength(nl, 0.2, 0.1); }

    // Panel at ~15 Hz: friction circle per tyre (force / available grip) and the numbers behind it.
    if (!debugOpts.panel || this.frame++ % 4) return;
    s.wheels.forEach((w, i) => {
      const ax = i < 2 ? P.front : P.rear;
      const max = w.contact ? w.grip * frictionCoeff(ax.tyre, w.load) * w.load : 0;
      const g = this.canvases[i].getContext('2d')!;
      const R = 40, cx = 48, cy = 48;
      g.clearRect(0, 0, 96, 96);
      g.strokeStyle = SURF_COLOURS[w.surface] ?? '#888';
      g.lineWidth = 3;
      g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
      if (max > 0) {
        // Up = longitudinal (drive), right = lateral (to the car's right, so -fy).
        const px = cx + (-w.fy / max) * R, py = cy - (w.fx / max) * R;
        const use = Math.hypot(w.fx, w.fy) / max;
        g.strokeStyle = use > 0.98 ? '#ff4d4d' : '#2ee86b'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(cx, cy); g.lineTo(px, py); g.stroke();
        g.fillStyle = g.strokeStyle; g.beginPath(); g.arc(px, py, 4, 0, Math.PI * 2); g.fill();
      }
      const kN = (v: number) => (v / 1000).toFixed(1);
      this.texts[i].innerHTML =
        `<b>${NAMES[i]}</b> <span style="color:${SURF_COLOURS[w.surface]}">${w.surface}</span>${w.contact ? '' : ' <i>air</i>'}<br>` +
        `Fz ${kN(w.load)} kN · grip ×${w.grip.toFixed(2)}<br>` +
        `Fx ${kN(w.fx)} Fy ${kN(w.fy)} kN<br>` +
        `κ ${w.kappa.toFixed(3)} α ${(w.alpha * 57.3).toFixed(1)}°<br>` +
        `tyre ${w.tempSurface.toFixed(0)}/${w.tempBulk.toFixed(0)} °C · slide ${w.slide.toFixed(1)} m/s` + (w.sink > 0.001 ? ` · sink ${(w.sink * 1000).toFixed(0)} mm` : '') +
        (w.dragX || w.dragY ? `<br>drag ${kN(Math.hypot(w.dragX, w.dragY))} kN` : '');
    });
    const kmh = Math.hypot(s.vel.x, s.vel.z) * 3.6;
    this.summary.textContent =
      `${kmh.toFixed(0)} km/h · yaw ${(s.angVel.y * 57.3).toFixed(1)}°/s · g lat ${s.gForce.z.toFixed(2)} long ${s.gForce.x.toFixed(2)} · ` +
      `TC ${(s.tcScale * 100).toFixed(0)}% · ride ${(s.rideHeight * 1000).toFixed(0)} mm`;
  }
}
