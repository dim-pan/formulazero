// Track ground and racing line for the bench's drivers, loaded once per track.
import { readFileSync } from 'node:fs';
import { car2026 } from '@fz/sim/params';
import { terrainFromBin, type TrackData } from '@fz/sim/track/data';
import { TrackGround } from '@fz/sim/track/ground';
import { racingLine, type RacingLine } from '@fz/sim/track/racingLine';

const ROOT = new URL('../../../', import.meta.url);
const cache = new Map<string, { ground: TrackGround; line: RacingLine }>();

export function loadTrack(track: string): { ground: TrackGround; line: RacingLine } {
  let t = cache.get(track);
  if (t) return t;
  const dir = new URL(`public/track/${track}/`, ROOT);
  const data = JSON.parse(readFileSync(new URL('track.json', dir), 'utf8')) as TrackData;
  const bin = readFileSync(new URL(data.terrain.file, dir));
  const ground = new TrackGround(data, terrainFromBin(data.terrain, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
  const ref = (JSON.parse(readFileSync(new URL('raceline.json', dir), 'utf8')) as { offsets: number[] }).offsets;
  cache.set(track, (t = { ground, line: racingLine(data, car2026(), ref) }));
  return t;
}
