import { describe, expect, it } from 'vitest';
import { GHOST_HZ, GhostPlayer, GhostRecorder, attachInputs, decodeGhost, encodeGhost, encodeInputs, gunzip } from './ghostTrace';

const L = 1000; // lap length, m
const V = 50; // m/s round a straight "lap" along x

/** A car at constant speed: lap distance x mod L, crossing the line every L / V s from t = 2 s. */
function drive(rec: GhostRecorder, from: number, to: number) {
  for (let t = from; t <= to; t += 1 / 60) {
    const x = (t - 2) * V;
    rec.push({ time: t, pos: { x, y: 0, z: 0 }, rot: { x: 0, y: 0, z: 0, w: 1 }, vel: { x: V, y: 0, z: 0 }, steer: 0.1,
      throttleApplied: x < 500 ? 1 : 0, brakeApplied: x >= 500 && x < 600 ? 0.8 : 0, mgukPower: x < 500 ? 350e3 : -200e3, aeroBlend: x < 500 ? 1 : 0 }, ((x % L) + L) % L);
  }
}

describe('ghost trace', () => {
  it('cuts a lap, survives encoding, and plays back position and gap', async () => {
    const rec = new GhostRecorder();
    drive(rec, 0, 2 + L / V + 1);
    const g = rec.cut(2, 2 + L / V, L, { track: 'test', simVersion: 2, lapMs: (L / V) * 1000 })!;
    expect(g).not.toBeNull();
    expect(g.header.n).toBeGreaterThan((L / V) * GHOST_HZ - 2);

    const back = decodeGhost(await gunzip((await encodeGhost(g)).slice().buffer))!;
    expect(back.header).toEqual(g.header);
    const p = new GhostPlayer(back, L);
    expect(p.at(10)!.pos.x).toBeCloseTo(10 * V, 1);
    expect(p.at(0)!.pos.x).toBeCloseTo(0, 1);
    expect(p.at(L / V)!.pos.x).toBeCloseTo(L, 0);
    expect(p.at(-1)).toBeNull();
    // Lap distance stays continuous over the line at both ends.
    expect(p.timeAt(5)).toBeCloseTo(0.1, 2);
    expect(p.timeAt(L - 5)).toBeCloseTo((L - 5) / V, 2);
    expect(p.timeAt(400)).toBeCloseTo(8, 2);
  });

  it('a rewind drops the samples after it', () => {
    const rec = new GhostRecorder();
    drive(rec, 0, 10);
    drive(rec, 7, 2 + L / V + 1); // rewound 3 s, then drove on
    expect(rec.cut(2, 2 + L / V, L, { track: 'test', simVersion: 2, lapMs: (L / V) * 1000 })).not.toBeNull();
  });

  it('no ghost when the lap is not fully sampled', () => {
    const rec = new GhostRecorder();
    drive(rec, 5, 2 + L / V + 1); // started recording mid-lap
    expect(rec.cut(2, 2 + L / V, L, { track: 'test', simVersion: 2, lapMs: (L / V) * 1000 })).toBeNull();
  });

  it('rejects a file that does not match its header', async () => {
    const rec = new GhostRecorder();
    drive(rec, 0, 30);
    const raw = await gunzip((await encodeGhost(rec.cut(2, 22, L, { track: 't', simVersion: 2, lapMs: 20000 })!)).slice().buffer);
    expect(decodeGhost(raw.subarray(0, raw.length - 4))).toBeNull();
  });

  const cutLap = () => {
    const rec = new GhostRecorder();
    drive(rec, 0, 2 + L / V + 1);
    return rec.cut(2, 2 + L / V, L, { track: 'test', simVersion: 2, lapMs: (L / V) * 1000 })!;
  };

  it('keeps the inputs in a file of their own, and plays them back', async () => {
    const g = cutLap();
    const bare = decodeGhost(await gunzip((await encodeGhost(g)).slice().buffer))!;
    expect(bare.header.inputs).toBe(true);
    const file = await gunzip((await encodeInputs(g)!).slice().buffer);
    const p = new GhostPlayer(attachInputs(bare, file), L);
    const on = p.at(5)!.inputs, off = p.at(11)!.inputs;
    expect([on.throttle, on.brake, on.aero, on.braking]).toEqual([1, 0, 1, false]);
    expect(on.kw).toBeCloseTo(350, -1);
    expect(off.brake).toBeCloseTo(0.8, 2);
    expect(off.kw).toBeCloseTo(-200, -1);
    expect(off.braking).toBe(true);
    expect(p.brakings).toHaveLength(1);
    expect(Math.abs(p.brakings[0].s0 - 500)).toBeLessThan(V / GHOST_HZ + 1);
    // Missing or another lap's file: the ghost still runs, with those channels unknown.
    for (const raw of [null, file.subarray(0, file.length - 1)]) {
      const x = new GhostPlayer(attachInputs(bare, raw), L).at(5)!.inputs;
      expect([x.throttle, x.brake, x.kw, x.aero]).toEqual([null, null, null, null]);
    }
  });

  // A slow first half (or a fast one) used to put samples between half time and half distance a whole lap out.
  it.each([[0.35], [0.65]])('the gap stays right when half distance comes at %f of the lap time', (share) => {
    const T = 20, at = (t: number) => (t < share * T ? (L / 2) * (t / (share * T)) : L / 2 + (L / 2) * ((t - share * T) / ((1 - share) * T)));
    const rec = new GhostRecorder();
    for (let t = -1; t <= T + 1; t += 1 / 60) {
      const x = t < 0 ? t * 25 : t > T ? L + (t - T) * 25 : at(t);
      rec.push({ time: t + 2, pos: { x, y: 0, z: 0 }, rot: { x: 0, y: 0, z: 0, w: 1 }, vel: { x: 25, y: 0, z: 0 }, steer: 0, throttleApplied: 1, brakeApplied: 0, mgukPower: 0, aeroBlend: 0 }, ((x % L) + L) % L);
    }
    const g = rec.cut(2, 2 + T, L, { track: 'test', simVersion: 2, lapMs: T * 1000 })!;
    const old = structuredClone(g); // as posted before the fix
    for (let i = 0; i < old.header.n; i++) {
      const t = old.rows[i * 13], s = ((old.rows[i * 13 + 1] % L) + L) % L;
      old.rows[i * 13 + 1] = t < T / 2 && s > L / 2 ? s - L : t > T / 2 && s < L / 2 ? s + L : s;
    }
    for (const p of [new GhostPlayer(g, L), new GhostPlayer(old, L)]) for (let t = 0.5; t < T; t += 0.25) expect(p.timeAt(at(t))).toBeCloseTo(t, 1);
  });
});
