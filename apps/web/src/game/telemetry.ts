import type { CarState } from '@fz/sim/car';

const RATE = 100; // Hz
const SECONDS = 120;
const COLUMNS = ['t', 'x', 'z', 'speed_kmh', 'gear', 'rpm', 'throttle', 'brake', 'steer_deg', 'g_long', 'g_lat',
  'soc_mj', 'mguk_kw', 'aero', 'slip_rl', 'slip_rr', 'alpha_fl_deg', 'alpha_rl_deg'];

/** Ring buffer of recent telemetry, exportable as CSV. */
export class Telemetry {
  rows: number[][] = [];
  private acc = 0;

  sample(s: CarState, dt: number) {
    this.acc += dt;
    if (this.acc < 1 / RATE) return;
    this.acc -= 1 / RATE;
    const w = s.wheels;
    const deg = 180 / Math.PI;
    this.rows.push([
      s.time, s.pos.x, s.pos.z, Math.hypot(s.vel.x, s.vel.y, s.vel.z) * 3.6, s.gear, s.rpm, s.throttleApplied,
      s.brakeApplied, s.steer * deg, s.gForce.x, s.gForce.z, s.soc / 1e6, s.mgukPower / 1000, s.aeroBlend,
      w[2].kappa, w[3].kappa, w[0].alpha * deg, w[2].alpha * deg,
    ]);
    if (this.rows.length > RATE * SECONDS) this.rows.shift();
  }

  csv(): string {
    return [COLUMNS.join(','), ...this.rows.map((r) => r.map((v) => +v.toFixed(4)).join(','))].join('\n');
  }

  download() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([this.csv()], { type: 'text/csv' }));
    a.download = `telemetry-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
}
