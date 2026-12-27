// Shared by the track link pages. Standalone on purpose: Vercel runs these without the game's build.
import { deflateSync } from 'node:zlib';

const base = process.env.VITE_SUPABASE_URL, key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const backend = base;

/** The latest version of a shared track; null when there is none, throws when the backend is down. */
export async function trackOf(link) {
  if (!/^[a-z0-9-]{3,32}$/.test(link)) return null;
  const res = await fetch(`${base}/rest/v1/rpc/community_track?p_link=${link}`,
    { headers: { apikey: key }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`backend ${res.status}`);
  return res.json(); // null when there is none
}

/** The value from the rewrite's query, or from the path itself. */
export const param = (request, name, path) => {
  const u = new URL(request.url, 'http://localhost');
  return u.searchParams.get(name) ?? u.pathname.match(path)?.[1] ?? '';
};

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8);
  let c = 0xffffffff;
  for (const b of body) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE((c ^ 0xffffffff) >>> 0, body.length + 4);
  return out;
};

/** A 1200x630 picture of the lap: the road in white with the start line in teal. */
export function picture(outline) {
  const W = 1200, H = 630, PAD = 80, ROAD = 7;
  const px = [];
  for (let i = 0; i + 1 < outline.length; i += 2) px.push([outline[i], outline[i + 1]]);
  const xs = px.map((p) => p[0]), zs = px.map((p) => p[1]);
  const x0 = Math.min(...xs), z0 = Math.min(...zs), w = Math.max(...xs) - x0 || 1, h = Math.max(...zs) - z0 || 1;
  const k = Math.min((W - 2 * PAD) / w, (H - 2 * PAD) / h), ox = (W - w * k) / 2, oy = (H - h * k) / 2;
  const pts = px.map(([x, z]) => [ox + (x - x0) * k, oy + (z - z0) * k]);
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1) + 1 + x * 3; raw[o] = 10; raw[o + 1] = 13; raw[o + 2] = 18; }
  // A thick line with one pixel of soft edge.
  const line = (ax, ay, bx, by, r, col) => {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
    for (let y = Math.max(0, Math.floor(Math.min(ay, by) - r - 1)); y <= Math.min(H - 1, Math.max(ay, by) + r + 1); y++) {
      for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - r - 1)); x <= Math.min(W - 1, Math.max(ax, bx) + r + 1); x++) {
        const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / l2));
        const a = Math.min(1, Math.max(0, r + 0.5 - Math.hypot(x - ax - t * dx, y - ay - t * dy)));
        if (a <= 0) continue;
        const o = y * (W * 3 + 1) + 1 + x * 3;
        for (let c = 0; c < 3; c++) raw[o + c] = Math.max(raw[o + c], Math.round(raw[o + c] * (1 - a) + col[c] * a));
      }
    }
  };
  pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; line(p[0], p[1], q[0], q[1], ROAD, [238, 242, 245]); });
  const [a, b] = pts, d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / d, ny = (b[0] - a[0]) / d;
  // Drawn beyond the road on both sides, so it shows as a tick.
  for (const s of [-1, 1]) line(a[0] + s * nx * 14, a[1] + s * ny * 14, a[0] + s * nx * 30, a[1] + s * ny * 30, 4, [0, 200, 183]);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
