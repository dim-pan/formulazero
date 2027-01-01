import type { CarState } from '@fz/sim/car';

const W = 220;
const H = 150;
const PAD = 10;
const NS = 'http://www.w3.org/2000/svg';

/** Track map, rotated to fill the panel, with the car's live position and heading. World x = east, z = south. */
export class Minimap {
  private car: SVGGElement;
  private toMap: (x: number, z: number) => [number, number];
  private rot = 0;
  private sectorPaths: SVGPathElement[] = [];
  private others: SVGGElement;
  private ghost: SVGGElement;
  private arrow: SVGPathElement;
  private dots = new Map<number, { g: SVGGElement; label: SVGTextElement }>();

  constructor(root: HTMLElement, line: { x: ArrayLike<number>; z: ArrayLike<number> }, sectorStarts: number[] = []) {
    const n = line.x.length;
    // Pick the rotation that lets the circuit fill the panel at the largest scale.
    let best = { s: 0, rot: 0, minU: 0, minV: 0, spanU: 1, spanV: 1 };
    for (let deg = 0; deg < 180; deg += 2) {
      const r = (deg * Math.PI) / 180, c = Math.cos(r), sn = Math.sin(r);
      let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
      for (let i = 0; i < n; i += 4) {
        const u = line.x[i] * c - line.z[i] * sn, v = line.x[i] * sn + line.z[i] * c;
        minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v);
      }
      const sc = Math.min((W - 2 * PAD) / (maxU - minU), (H - 2 * PAD) / (maxV - minV));
      if (sc > best.s) best = { s: sc, rot: r, minU, minV, spanU: maxU - minU, spanV: maxV - minV };
    }
    const { s, rot, minU, minV, spanU, spanV } = best;
    this.rot = rot;
    const c = Math.cos(rot), sn = Math.sin(rot);
    const ou = (W - spanU * s) / 2, ov = (H - spanV * s) / 2;
    this.toMap = (x, z) => [ou + (x * c - z * sn - minU) * s, ov + (x * sn + z * c - minV) * s];

    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.classList.add('panel', 'minimap');
    let d = '';
    for (let i = 0; i < n; i += 2) {
      const [px, py] = this.toMap(line.x[i], line.z[i]);
      d += `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`;
    }
    d += 'Z';
    const path = (stroke: string, width: number) => {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', stroke);
      p.setAttribute('stroke-width', String(width));
      p.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(p);
    };
    path('rgba(0,0,0,0.55)', 6);
    path('rgba(238,242,245,0.9)', 2.6);
    // One overlay per sector (sectorStarts are sample indices), coloured by sector status.
    const bounds = [0, ...sectorStarts, n];
    for (let k = 0; k < bounds.length - 1; k++) {
      let sd = '';
      for (let i = bounds[k]; i <= Math.min(bounds[k + 1], n - 1); i++) {
        const [px, py] = this.toMap(line.x[i], line.z[i]);
        sd += `${i === bounds[k] ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`;
      }
      if (k === bounds.length - 2) { const [px, py] = this.toMap(line.x[0], line.z[0]); sd += `L${px.toFixed(1)},${py.toFixed(1)}`; }
      const sp = document.createElementNS(NS, 'path');
      sp.setAttribute('d', sd);
      sp.setAttribute('fill', 'none');
      sp.setAttribute('stroke-width', '2.6');
      sp.setAttribute('stroke-linejoin', 'round');
      sp.setAttribute('stroke', 'transparent');
      svg.appendChild(sp);
      this.sectorPaths.push(sp);
      if (k > 0) {
        const [nx, ny] = this.toMap(line.x[bounds[k]], line.z[bounds[k]]);
        const label = document.createElementNS(NS, 'text');
        label.setAttribute('x', String(nx + 5)); label.setAttribute('y', String(ny - 4));
        label.setAttribute('fill', 'rgba(238,242,245,0.75)'); label.setAttribute('font-size', '10');
        label.setAttribute('font-family', 'Saira Semi Condensed, system-ui'); label.setAttribute('font-weight', '700');
        label.textContent = String(k + 1);
        svg.appendChild(label);
      }
    }

    // Start/finish line, across the track at the first sample.
    const [sx, sy] = this.toMap(line.x[0], line.z[0]);
    const [tx, ty] = this.toMap(line.x[1], line.z[1]);
    const ang = Math.atan2(ty - sy, tx - sx);
    const sf = document.createElementNS(NS, 'line');
    sf.setAttribute('x1', String(sx - Math.sin(ang) * 6)); sf.setAttribute('y1', String(sy + Math.cos(ang) * 6));
    sf.setAttribute('x2', String(sx + Math.sin(ang) * 6)); sf.setAttribute('y2', String(sy - Math.cos(ang) * 6));
    sf.setAttribute('stroke', '#00c2b8'); sf.setAttribute('stroke-width', '2.5');
    svg.appendChild(sf);

    // Other players (multiplayer), under our own marker.
    this.others = document.createElementNS(NS, 'g');
    svg.appendChild(this.others);

    // Car marker: arrowhead pointing along the heading.
    this.car = document.createElementNS(NS, 'g');
    const arrow = this.arrow = document.createElementNS(NS, 'path');
    arrow.setAttribute('d', 'M8,0 L-6,6 L-3,0 L-6,-6 Z');
    arrow.setAttribute('fill', '#00e5d4');
    arrow.setAttribute('stroke', '#04201e');
    arrow.setAttribute('stroke-width', '1.5');
    this.car.appendChild(arrow);
    svg.appendChild(this.car);

    // The lap you race against (ghostCar.ts).
    this.ghost = document.createElementNS(NS, 'g');
    this.ghost.setAttribute('class', 'mm-ghost');
    // A pin over its place, so that it shows even right beside us.
    this.ghost.innerHTML = '<path d="M0,0L-2.5,-6h5z"/><path d="M-5.5,-6V-14.5a5.5,5.5 0 0 1 11,0V-6l-2.75,-2l-2.75,2l-2.75,-2z"/><circle cx="-2" cy="-14.5" r="1.1"/><circle cx="2" cy="-14.5" r="1.1"/>';
    this.ghost.style.display = 'none';
    svg.appendChild(this.ghost);
    root.appendChild(svg);
  }

  /** Our marker's colour (in multiplayer, our car's). */
  setColor(color: string) { this.arrow.setAttribute('fill', color); }

  /** Colour each sector: status colours for finished sectors, white for the live one. */
  setSectors(colors: (string | null)[]) {
    this.sectorPaths.forEach((p, k) => p.setAttribute('stroke', colors[k] ?? 'transparent'));
  }

  /** Other players as coloured dots with a short name; slots missing from the list are removed. */
  setOthers(cars: { slot: number; name: string; x: number; z: number; color: string }[]) {
    const seen = new Set<number>();
    for (const c of cars) {
      seen.add(c.slot);
      let d = this.dots.get(c.slot);
      if (!d) {
        const g = document.createElementNS(NS, 'g');
        const dot = document.createElementNS(NS, 'circle');
        dot.setAttribute('r', '6');
        dot.setAttribute('fill', c.color);
        dot.setAttribute('stroke', '#05070a');
        dot.setAttribute('stroke-width', '1.5');
        const label = document.createElementNS(NS, 'text');
        label.setAttribute('x', '8');
        label.setAttribute('y', '-6');
        label.setAttribute('fill', c.color);
        label.setAttribute('class', 'mm-name');
        g.append(dot, label);
        this.others.appendChild(g);
        this.dots.set(c.slot, (d = { g, label }));
      }
      const short = c.name.length > 8 ? `${c.name.slice(0, 7)}…` : c.name;
      if (d.label.textContent !== short) d.label.textContent = short;
      const [px, py] = this.toMap(c.x, c.z);
      d.g.setAttribute('transform', `translate(${px.toFixed(1)},${py.toFixed(1)})`);
    }
    for (const [slot, d] of this.dots) if (!seen.has(slot)) { d.g.remove(); this.dots.delete(slot); }
  }

  /** The ghost's place, or null when none is out. */
  setGhost(at: { x: number; z: number } | null) {
    this.ghost.style.display = at ? '' : 'none';
    if (!at) return;
    const [px, py] = this.toMap(at.x, at.z);
    this.ghost.setAttribute('transform', `translate(${px.toFixed(1)},${py.toFixed(1)})`);
  }

  update(s: CarState) {
    const [px, py] = this.toMap(s.pos.x, s.pos.z);
    // Heading of the body x axis projected on the ground; map y grows with world z.
    const q = s.rot;
    const fx = 1 - 2 * (q.y * q.y + q.z * q.z);
    const fz = 2 * (q.x * q.z - q.w * q.y);
    const deg = ((Math.atan2(fz, fx) + this.rot) * 180) / Math.PI;
    this.car.setAttribute('transform', `translate(${px.toFixed(1)},${py.toFixed(1)}) rotate(${deg.toFixed(1)})`);
  }
}
