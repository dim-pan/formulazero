import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ghostInputsValid, ghostValid } from './ghost';

const LAP = { track: 'dois-lagos', simVersion: 2, lapMs: 70000 };
const HZ = 20, COLS = 13;

function file(opts: { header?: Record<string, unknown>; edit?: (rows: Float32Array) => void; n?: number } = {}) {
  const n = opts.n ?? 70 * HZ + 1;
  const rows = new Float32Array(n * COLS);
  for (let i = 0; i < n; i++) { rows[i * COLS] = i / HZ; rows[i * COLS + 1] = i * 5; rows[i * COLS + 8] = 1; }
  opts.edit?.(rows);
  const head = JSON.stringify({ format: 1, ...LAP, hz: HZ, n, cols: COLS, ...opts.header }) + '\n';
  const raw = Buffer.concat([new TextEncoder().encode(head), new Uint8Array(rows.buffer)]);
  return new Uint8Array(gzipSync(raw));
}

describe('posted ghost check', () => {
  it('accepts a sampling of this lap', async () => {
    expect(await ghostValid(file(), LAP)).toBe(true);
  });

  it('refuses another lap, broken rows or a file that is not one', async () => {
    expect(await ghostValid(file({ header: { lapMs: 69999 } }), LAP)).toBe(false);
    expect(await ghostValid(file({ header: { track: 'brianza-park' } }), LAP)).toBe(false);
    expect(await ghostValid(file({ edit: (r) => { r[50 * COLS + 2] = NaN; } }), LAP)).toBe(false);
    expect(await ghostValid(file({ edit: (r) => { r[50 * COLS] = 0; } }), LAP)).toBe(false); // time goes back
    expect(await ghostValid(file({ n: 40 * HZ }), LAP)).toBe(false); // stops before the finish
    expect(await ghostValid(file({ header: { n: 70 * HZ } }), LAP)).toBe(false); // header and rows disagree
    expect(await ghostValid(new Uint8Array(gzipSync(new TextEncoder().encode('hello\n'))), LAP)).toBe(false);
    expect(await ghostValid(new Uint8Array([1, 2, 3]), LAP)).toBe(false);
  });

  it('checks the inputs file that goes with it', async () => {
    const inputs = (h: Record<string, unknown> = {}, bytes = 1401 * 4) =>
      new Uint8Array(gzipSync(Buffer.concat([Buffer.from(JSON.stringify({ format: 1, lapMs: 70000, n: 1401, ...h }) + '\n'), Buffer.alloc(bytes)])));
    expect(await ghostInputsValid(inputs(), 70000)).toBe(true);
    expect(await ghostInputsValid(inputs(), 69000)).toBe(false);
    expect(await ghostInputsValid(inputs({}, 100), 70000)).toBe(false);
    expect(await ghostInputsValid(inputs({ n: 1e6 }, 4e6), 70000)).toBe(false);
    expect(await ghostInputsValid(new Uint8Array([1, 2, 3]), 70000)).toBe(false);
  });
});
