/** Where the crowd is, binned into cells, so the car can hear how many spectators are close by. */
const CELL = 20; // m
const NEAR = 15; // m, distance softening so standing next to a stand doesn't blow up
const FADE = 150; // m, air absorption and occlusion by other stands
const REF = 1500 / (25 ** 2 + NEAR ** 2) * Math.exp(-25 / FADE); // a full stand 25 m away = level 1

export class CrowdField {
  private cells: Float32Array; // x, z, count per occupied cell

  constructor(spots: { x: number; z: number }[]) {
    const bins = new Map<string, [number, number, number]>();
    for (const p of spots) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
      const k = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`;
      const b = bins.get(k);
      if (b) { b[0] += p.x; b[1] += p.z; b[2]++; } else bins.set(k, [p.x, p.z, 1]);
    }
    this.cells = new Float32Array(bins.size * 3);
    let i = 0;
    for (const [x, z, n] of bins.values()) { this.cells[i++] = x / n; this.cells[i++] = z / n; this.cells[i++] = n; }
  }

  /** Loudness (1 = beside a full stand) and stereo pan (-1 left .. 1 right) for a listener facing with right vector (rx, rz). */
  sample(x: number, z: number, rx: number, rz: number): { level: number; pan: number } {
    let sum = 0;
    let side = 0;
    const c = this.cells;
    for (let i = 0; i < c.length; i += 3) {
      const dx = c[i] - x, dz = c[i + 1] - z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 600 * 600) continue;
      const d = Math.sqrt(d2);
      const w = c[i + 2] / (d2 + NEAR * NEAR) * Math.exp(-d / FADE);
      sum += w;
      side += w * (dx * rx + dz * rz) / Math.max(d, 1);
    }
    // Incoherent voices add in power, so amplitude follows the square root.
    return { level: Math.min(1.6, Math.sqrt(sum / REF)), pan: sum > 0 ? side / sum : 0 };
  }
}
