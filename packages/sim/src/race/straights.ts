// Where the road is straight, on any map: read from the shape of the road itself, not from how it is driven. A bend too slight to count as a
// turn is part of the straight it is in.
import type { TrackGround } from '../track/ground';

const STEP = 5, OVER = 30; // m between looks, and m over which the bend is measured
const RADIUS = 1000, TURNS = (12 * Math.PI) / 180; // m: any tighter and the road bends; and rad it must turn by, all in all, to be a turn (game choices)

export class Straights {
  private readonly to: Float32Array; // m from each step on to the next turn, 0 in one

  constructor(ground: TrackGround) {
    const n = Math.max(1, Math.floor(ground.length / STEP)), size = ground.length / n, k = Math.max(1, Math.round(OVER / 2 / size));
    const heading = Array.from({ length: n }, (_, i) => ground.poseAt(i * size).heading), at = (i: number) => heading[((i % n) + n) % n];
    const bend = heading.map((_, i) => { const d = at(i + k) - at(i - k); return Math.atan2(Math.sin(d), Math.cos(d)) / (2 * k * size); });
    const turn = new Uint8Array(n), way = (i: number) => { const b = bend[i % n]; return Math.abs(b) < 1 / RADIUS ? 0 : Math.sign(b); };
    let from = bend.findIndex((_, i) => way(i) === 0);
    if (from < 0) { turn.fill(1); from = 0; } // nothing but one bend
    for (let a = from; a < from + n;) {
      let b = a + 1, sum = bend[a % n] * size;
      while (b < from + n && way(b) === way(a)) sum += bend[b++ % n] * size;
      if (way(a) !== 0 && Math.abs(sum) > TURNS) for (let i = a; i < b; i++) turn[i % n] = 1;
      a = b;
    }
    this.to = new Float32Array(n).fill(Infinity);
    for (let i = 2 * n - 1; i >= 0; i--) this.to[i % n] = turn[i % n] ? 0 : this.to[(i + 1) % n] + size;
    this.size = size;
  }
  private readonly size: number;

  /** Metres of straight left at lap distance s, up to the next turn; 0 in a turn. */
  left(s: number): number {
    const n = this.to.length, x = s / this.size, i = Math.floor(x);
    return Math.max(0, this.to[((i % n) + n) % n] - (x - i) * this.size);
  }
}
