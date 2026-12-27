// Checks a posted ghost file (gzipped JSON header line + float rows, apps/web/src/game/ghostTrace.ts) before it is
// stored at a public URL: it must be a well-formed sampling of exactly this lap.
const COLS = 13; // t, s, x, y, z, qx, qy, qz, qw, vx, vy, vz, steer
const MAX_RAW = 2_000_000;
const CHANNELS = 4; // bytes per sample in the inputs file (apps/web/src/game/ghostInputs.ts)

async function gunzipCapped(gz: Uint8Array<ArrayBuffer>): Promise<Uint8Array | null> {
  const reader = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_RAW) return null;
      chunks.push(value);
    }
  } catch { return null; } finally { reader.cancel().catch(() => {}); }
  const out = new Uint8Array(size);
  chunks.reduce((at, c) => (out.set(c, at), at + c.length), 0);
  return out;
}

/** True when `gz` is this lap's ghost: header matches, rows are finite, times rise from the line to the finish. */
export async function ghostValid(gz: Uint8Array<ArrayBuffer>, lap: { track: string; simVersion: number; lapMs: number }): Promise<boolean> {
  const raw = await gunzipCapped(gz);
  if (!raw) return false;
  const nl = raw.indexOf(10);
  if (nl < 0 || nl > 1000) return false;
  let h: Record<string, unknown>;
  try { h = JSON.parse(new TextDecoder().decode(raw.subarray(0, nl))); } catch { return false; }
  const n = h.n, hz = h.hz;
  if (h.format !== 1 || h.cols !== COLS || h.track !== lap.track || h.simVersion !== lap.simVersion || h.lapMs !== lap.lapMs) return false;
  if (typeof n !== 'number' || typeof hz !== 'number' || !Number.isInteger(n) || hz < 5 || hz > 60) return false;
  const lapS = lap.lapMs / 1000;
  if (n < 2 || n > (lapS + 1) * hz + 10 || raw.length - nl - 1 !== n * COLS * 4) return false;
  const rows = new Float32Array(raw.slice(nl + 1).buffer);
  for (let i = 0; i < rows.length; i++) if (!Number.isFinite(rows[i])) return false;
  for (let i = 1; i < n; i++) if (rows[i * COLS] <= rows[(i - 1) * COLS]) return false;
  return rows[0] <= 0.2 && rows[(n - 1) * COLS] >= lapS - 0.2 && rows[(n - 1) * COLS] <= lapS + 0.5;
}

/** True when `gz` is a lap's inputs file: a header for this lap time and a plausible number of whole samples. */
export async function ghostInputsValid(gz: Uint8Array<ArrayBuffer>, lapMs: number): Promise<boolean> {
  const raw = await gunzipCapped(gz);
  const nl = raw?.indexOf(10) ?? -1;
  if (!raw || nl < 0 || nl > 1000) return false;
  try {
    const h = JSON.parse(new TextDecoder().decode(raw.subarray(0, nl)));
    return h.format === 1 && h.lapMs === lapMs && Number.isInteger(h.n) && h.n >= 2 && h.n <= (lapMs / 1000 + 1) * 60 + 10
      && raw.length - nl - 1 === h.n * CHANNELS;
  } catch { return false; }
}
