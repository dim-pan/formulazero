import type { CarState } from '@fz/sim/car';
import { effectiveTyreTemp, mgukLimitKw, thermalGrip, type CarParams } from '@fz/sim/params';

const TYRES_W = 96; // tyre temperature panel left of the battery gauge
const H = 196;
const R = 70;
const LEFT = { x: 104 + TYRES_W, y: 98 };
const RIGHT = { x: 336 + TYRES_W, y: 98 };
const START = Math.PI * 0.75; // gauges open at the bottom: 270 degrees of sweep
const SWEEP = Math.PI * 1.5;
const LEDS = 16;
const FONT = '"Saira Semi Condensed", system-ui, sans-serif';
const PILL_COLORS: Record<string, string> = { QUALI: '#c77dff', RACE: '#eef2f5', MAX: '#ffb03b', SAVE: '#4be08a' }; // energy strategy pill

/** Each dial has a canvas of its own (x, y, width, height in the cluster), so the player can move them apart. */
const DIALS = { tyres: [0, 20, TYRES_W, 150], battery: [116, 4, 168, 192], gear: [283, 60, 66, 88], speed: [348, 4, 168, 192] } as const;
type Dial = keyof typeof DIALS;

/**
 * Twin-gauge driving cluster, with the four tyres' temperatures on the far left.
 * Left: battery charge, with an outer arc for the lap's remaining harvest allowance and an inner arc
 * for the MGU-K power available at this speed (the 2026 taper). Right: speed and rpm inside a ring of
 * rev lights. Centre: gear and energy mode. Bottom: brake and throttle. Top arcs: straight mode and
 * overtake.
 */
export class Cluster {
  private c!: CanvasRenderingContext2D; // the dial being drawn
  private dials = {} as Record<Dial, { canvas: HTMLCanvasElement; c: CanvasRenderingContext2D; sharp: number }>;

  constructor(host: HTMLElement, private p: CarParams) {
    for (const id of Object.keys(DIALS) as Dial[]) {
      const [x, y, w, h] = DIALS[id], canvas = document.createElement('canvas');
      canvas.className = `hud-dial dial-${id}`;
      Object.assign(canvas.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
      host.appendChild(canvas);
      this.dials[id] = { canvas, c: canvas.getContext('2d')!, sharp: 0 };
    }
  }

  /** Clears a dial and draws on it from here on, in cluster coordinates. */
  private on(id: Dial): CanvasRenderingContext2D {
    const d = this.dials[id], [x, y, w, h] = DIALS[id];
    const sharp = Math.min(window.devicePixelRatio || 1, 2) * Math.max(1, Number(d.canvas.dataset.scale ?? 1)); // enlarged dials stay crisp
    if (sharp !== d.sharp) {
      d.sharp = sharp;
      d.canvas.width = Math.round(w * sharp);
      d.canvas.height = Math.round(h * sharp);
      d.c.setTransform(sharp, 0, 0, sharp, -x * sharp, -y * sharp);
    }
    this.c = d.c;
    d.c.clearRect(x, y, w, h);
    return d.c;
  }

  draw(s: CarState, boost: boolean, energy = '') {
    const pt = this.p.powertrain;
    const kph = Math.max(0, Math.hypot(s.vel.x, s.vel.y, s.vel.z) * 3.6);
    const kw = s.mgukPower / 1000;

    // Left gauge: battery, with the overtake arc on top.
    let c = this.on('battery');
    if (boost && kw > 5) this.topArc(LEFT, 'rgba(255, 215, 70, 0.95)');
    const soc = Math.max(0, Math.min(1, s.soc / pt.esCapacity));
    this.arc(LEFT, R, 1, 'rgba(255,255,255,0.10)', 10);
    this.arc(LEFT, R, soc, soc > 0.25 ? '#c8e64a' : '#ffb03b', 10);
    const harvestLeft = Math.max(0, 1 - s.lapRecharge / pt.rechargePerLap);
    this.arc(LEFT, R + 11, 1, 'rgba(255,255,255,0.08)', 3);
    this.arc(LEFT, R + 11, harvestLeft, '#4da3ff', 3);
    const available = mgukLimitKw(kph, boost, pt.mguk) / (pt.mguk.maxPower / 1000);
    this.arc(LEFT, R - 12, 1, 'rgba(255,255,255,0.08)', 3);
    this.arc(LEFT, R - 12, available, '#00c2b8', 3);
    this.text('BATT', LEFT.x, LEFT.y - 20, 11, 'rgba(238,242,245,0.6)', 700);
    this.text(`${(soc * 100).toFixed(0)}%`, LEFT.x, LEFT.y + 12, 34, soc > 0.25 ? '#e9f58a' : '#ffb03b', 700);
    this.text(`${(s.soc / 1e6).toFixed(2)} MJ`, LEFT.x, LEFT.y + 34, 11, 'rgba(238,242,245,0.55)', 600);
    if (energy) this.pill(energy, LEFT.x, LEFT.y + 54);
    // ERS status dot: green deploying, blue harvesting.
    c.beginPath();
    c.arc(LEFT.x - 48, LEFT.y + 58, 6, 0, Math.PI * 2);
    c.fillStyle = kw > 5 ? '#2ee86b' : kw < -5 ? '#4da3ff' : 'rgba(255,255,255,0.15)';
    c.fill();

    this.bar(LEFT.x - 46, H - 10, 92, s.brakeApplied, '#ff4d5e');

    // Right gauge: rev lights around speed and rpm, with the straight mode arc on top.
    c = this.on('speed');
    if (s.aeroBlend > 0.05) this.topArc(RIGHT, `rgba(0, 230, 210, ${0.9 * s.aeroBlend})`);
    const lit = Math.max(0, Math.min(LEDS, Math.round(((s.rpm - 9000) / (pt.autoUpRpm - 9000)) * LEDS)));
    const flash = lit >= LEDS && Math.floor(s.time * 12) % 2 === 0;
    for (let i = 0; i < LEDS; i++) {
      const a0 = START + (i / LEDS) * SWEEP + 0.03;
      const a1 = START + ((i + 1) / LEDS) * SWEEP - 0.03;
      const on = i < lit;
      const col = flash ? '#4d7dff' : i < 6 ? '#2ee86b' : i < 11 ? '#ff3b3b' : '#b14cff';
      c.beginPath();
      c.arc(RIGHT.x, RIGHT.y, R, a0, a1);
      c.strokeStyle = on ? col : 'rgba(255,255,255,0.10)';
      c.lineWidth = 10;
      c.shadowColor = on ? col : 'transparent';
      c.shadowBlur = on ? 8 : 0;
      c.stroke();
    }
    c.shadowBlur = 0;
    this.text(kph.toFixed(0), RIGHT.x, RIGHT.y + 10, 40, '#eef2f5', 700);
    this.text('KPH', RIGHT.x, RIGHT.y - 26, 11, 'rgba(238,242,245,0.6)', 700);
    this.text(`${(Math.round(s.rpm / 10) * 10).toLocaleString('en-US')}`, RIGHT.x, RIGHT.y + 34, 14, 'rgba(238,242,245,0.7)', 600);
    this.text('RPM', RIGHT.x, RIGHT.y + 49, 9, 'rgba(238,242,245,0.45)', 700);

    this.bar(RIGHT.x - 46, H - 10, 92, s.throttleApplied, '#2ee86b');

    // Centre: gear and energy mode.
    this.on('gear');
    const mid = (LEFT.x + RIGHT.x) / 2;
    this.text(s.gear < 0 ? 'R' : String(s.gear), mid, RIGHT.y + 14, 58, '#eef2f5', 700);
    const mode = boost && kw > 5 ? ['OVERTAKE', '#ffd23f'] : kw < -5 ? ['HARVEST', '#4da3ff'] : kw > 5 ? ['DEPLOY', '#2ee86b'] : ['', ''];
    if (mode[0]) this.text(mode[0], mid, RIGHT.y + 40, 11, mode[1], 700);

    this.on('tyres');
    this.tyres(s);
  }

  /** Tyres from above: cold blue, in the window green, hot red; surface temperature and grip %. */
  private tyres(s: CarState) {
    const c = this.c;
    const T = this.p.thermal;
    this.text('TYRES', 48, 30, 11, 'rgba(238,242,245,0.6)', 700);
    s.wheels.forEach((w, i) => {
      const x = i % 2 === 0 ? 14 : 52, y = i < 2 ? 44 : 112;
      const eff = effectiveTyreTemp(w);
      const d = (eff - T.optimum) / 25; // -1 cold .. 0 optimum .. +1 hot
      const col = d < -0.4 ? '#4da3ff' : d < -0.15 ? '#3fd0c9' : d <= 0.15 ? '#2ee86b' : d <= 0.4 ? '#ffd23f' : '#ff4d5e';
      c.fillStyle = 'rgba(255,255,255,0.08)';
      c.fillRect(x, y, 30, 52);
      c.fillStyle = col;
      c.globalAlpha = 0.85;
      c.fillRect(x + 3, y + 3, 24, 46);
      c.globalAlpha = 1;
      this.text(`${w.tempSurface.toFixed(0)}°`, x + 15, y + 18, 12, '#0b0f12', 700);
      this.text(`${Math.round(thermalGrip(eff, T) * 100)}%`, x + 15, y + 36, 10, 'rgba(11,15,18,0.8)', 700);
    });
  }

  private arc(o: { x: number; y: number }, r: number, frac: number, color: string, width: number) {
    if (frac <= 0) return;
    const c = this.c;
    c.beginPath();
    c.arc(o.x, o.y, r, START, START + SWEEP * Math.min(1, frac));
    c.strokeStyle = color;
    c.lineWidth = width;
    c.lineCap = 'round';
    c.stroke();
    c.lineCap = 'butt';
  }

  /** Outlined pill with a short label, centred on (x, y). */
  private pill(label: string, x: number, y: number) {
    const c = this.c;
    const col = PILL_COLORS[label] ?? '#eef2f5';
    c.font = `700 10px ${FONT}`;
    const w = c.measureText(label).width + 14, h = 15;
    c.beginPath();
    c.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
    c.fillStyle = 'rgba(11,15,18,0.55)';
    c.fill();
    c.strokeStyle = col;
    c.lineWidth = 1.5;
    c.stroke();
    this.text(label, x, y + 0.5, 10, col, 700);
  }

  private bar(x: number, y: number, w: number, frac: number, color: string) {
    const c = this.c;
    c.fillStyle = 'rgba(255,255,255,0.10)';
    c.fillRect(x, y, w, 5);
    c.fillStyle = color;
    c.fillRect(x, y, w * Math.max(0, Math.min(1, frac)), 5);
  }

  /** A crisp status arc over the top of a gauge (a soft glow looked smudged over a transparent HUD). */
  private topArc(o: { x: number; y: number }, color: string) {
    const c = this.c;
    c.beginPath();
    c.arc(o.x, o.y, R + 20, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55);
    c.strokeStyle = color;
    c.lineWidth = 4;
    c.lineCap = 'round';
    c.stroke();
    c.lineCap = 'butt';
  }

  private text(t: string, x: number, y: number, size: number, color: string, weight: number) {
    const c = this.c;
    c.font = `${weight} ${size}px ${FONT}`;
    c.fillStyle = color;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(t, x, y);
  }
}
