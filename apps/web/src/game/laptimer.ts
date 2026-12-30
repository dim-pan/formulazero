// Lap and sector timing along the track's distance coordinate. Pure logic, no DOM or three.js.

export type SectorStatus = 'none' | 'personal' | 'session' | 'slower';

export type InvalidWhy = 'rewind' | 'limits' | 'barrier';

export interface BestLap {
  time: number;
  sectors: number[];
  trace: number[]; // lap time at every TRACE_STEP metres
}

const TRACE_STEP = 10;

export class LapTimer {
  lap = 0; // 0 = out lap
  lapStart = 0;
  sector = 0;
  sectorStart = 0;
  sectorTimes: (number | null)[] = [null, null, null];
  sectorStatus: SectorStatus[] = ['none', 'none', 'none'];
  lastLap: number | null = null;
  lastLapValid = false;
  lastLapWhy: InvalidWhy | null = null;
  lastSectors: number[] = [];
  sessionBest: BestLap | null = null;
  bestSectors: (number | null)[] = [null, null, null]; // all-time, per sector
  lastCompleted = -Infinity; // sim time of the last finished lap, for the HUD flash
  lapsDone = 0; // finished laps ever; sim time restarts at 0 on reset, so this is what detects a new lap
  valid = true; // false after a rewind, track limits or a barrier hit: the lap still counts but cannot set a best
  why: InvalidWhy | null = null;
  nextInvalid = false; // a cut or barrier hit just before the line also deletes the lap it launched
  nextWhy: InvalidWhy = 'limits';
  trace: number[] = [];
  prevS: number | null = null;
  prevT = 0;

  constructor(
    readonly length: number,
    readonly sectorEnds: [number, number] = [length / 3, (2 * length) / 3],
    public allTimeBest: BestLap | null = null,
  ) {
    if (allTimeBest) this.bestSectors = [...allTimeBest.sectors];
  }

  reset() {
    this.lap = 0;
    this.nextInvalid = false;
    this.sector = 0;
    this.sectorTimes = [null, null, null];
    this.sectorStatus = ['none', 'none', 'none'];
    this.trace = [];
    this.prevS = null;
  }

  /** Feed the car's distance along the lap (0..length) and the sim time. */
  update(s: number, t: number): void {
    const L = this.length;
    const prevS = this.prevS;
    this.prevS = s;
    const prevT = this.prevT;
    this.prevT = t;
    if (prevS === null) return;

    let ds = s - prevS;
    if (ds < -L / 2) ds += L; // wrapped forward over the line
    else if (ds > L / 2) ds -= L; // wrapped backward
    if (ds <= 0) return; // stationary or reversing: no timing events
    const crossed = s < prevS; // forward over the start/finish line
    const at = (dist: number) => prevT + (t - prevT) * (dist / ds); // interpolated crossing time

    // Sector lines inside this step.
    for (let k = 0; k < 2; k++) {
      const b = this.sectorEnds[k];
      const passes = crossed ? b > prevS || b <= s : prevS < b && b <= s;
      if (passes && this.lap > 0 && this.sector === k) {
        const d = crossed && b <= s ? L - prevS + b : b - prevS;
        this.closeSector(k, at(d));
      }
    }

    if (crossed) {
      const tc = at(L - prevS);
      if (this.lap > 0 && this.sector === 2) this.finishLap(tc);
      this.lap += 1;
      this.lapStart = tc;
      this.sector = 0;
      this.sectorStart = tc;
      this.sectorTimes = [null, null, null];
      this.sectorStatus = ['none', 'none', 'none'];
      this.trace = [];
      this.valid = !this.nextInvalid;
      this.why = this.nextInvalid ? this.nextWhy : null;
      this.nextInvalid = false;
    }

    if (this.lap > 0) {
      const idx = Math.floor(s / TRACE_STEP);
      while (this.trace.length <= idx) this.trace.push(t - this.lapStart);
    }
  }

  private closeSector(k: number, t: number) {
    const time = t - this.sectorStart;
    this.sectorTimes[k] = time;
    const allTime = this.bestSectors[k];
    const session = this.sessionBest?.sectors[k];
    if (!this.valid) { this.sectorStatus[k] = 'slower'; this.sector = k + 1; this.sectorStart = t; this.sectorTimes[k] = time; return; }
    this.sectorStatus[k] = allTime === null || time < allTime ? 'personal' : session !== undefined && time < session ? 'session' : 'slower';
    if (allTime === null || time < allTime) this.bestSectors[k] = time;
    this.sector = k + 1;
    this.sectorStart = t;
  }

  private finishLap(t: number) {
    this.closeSector(2, t);
    const time = t - this.lapStart;
    this.lastLap = time;
    this.lastCompleted = t;
    this.lapsDone++;
    this.lastLapValid = this.valid;
    this.lastLapWhy = this.why;
    this.lastSectors = this.sectorTimes.map((x) => x ?? 0);
    if (!this.valid) return;
    const lap: BestLap = { time, sectors: this.sectorTimes.map((x) => x ?? 0), trace: this.trace.slice() };
    if (!this.sessionBest || time < this.sessionBest.time) this.sessionBest = lap;
    if (!this.allTimeBest || time < this.allTimeBest.time) this.allTimeBest = lap;
  }

  /** Mark the current lap invalid; a rewind wins as the reason shown. */
  invalidate(why: InvalidWhy = 'rewind') {
    if (this.lap === 0) return;
    if (this.valid || why === 'rewind') this.why = why;
    this.valid = false;
  }

  /** Deleted for track limits or a barrier hit. A rewound lap is not: rewinding is for practising a corner at its normal speed. */
  get deletedByLimits(): boolean {
    return this.lap > 0 && !this.valid && (this.why === 'limits' || this.why === 'barrier');
  }

  /** Capture the in-lap state for rewind; bests are deliberately left out. */
  snapshot() {
    const { lap, lapStart, sector, sectorStart, sectorTimes, sectorStatus, trace, prevS, prevT, nextInvalid, nextWhy } = this;
    return structuredClone({ lap, lapStart, sector, sectorStart, sectorTimes, sectorStatus, trace, prevS, prevT, nextInvalid, nextWhy });
  }

  restore(snap: ReturnType<LapTimer['snapshot']>) {
    Object.assign(this, structuredClone(snap));
  }

  /** Current lap time, or null on the out lap. */
  current(t: number): number | null {
    return this.lap > 0 ? t - this.lapStart : null;
  }

  /** Live gap to the all-time best lap at this point of the lap (negative = ahead). */
  delta(s: number, t: number): number | null {
    const best = this.allTimeBest;
    const cur = this.current(t);
    if (!best || cur === null) return null;
    const x = s / TRACE_STEP;
    const i = Math.floor(x);
    if (i + 1 >= best.trace.length) return null;
    const ref = best.trace[i] + (best.trace[i + 1] - best.trace[i]) * (x - i);
    return cur - ref;
  }
}

export function formatLap(t: number | null): string {
  if (t === null || !isFinite(t)) return '-:--.---';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

export function loadBest(key: string): BestLap | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as BestLap) : null;
  } catch {
    return null;
  }
}

export function saveBest(key: string, best: BestLap | null): void {
  if (!best) return;
  try { localStorage.setItem(key, JSON.stringify(best)); } catch { /* storage unavailable */ }
}
