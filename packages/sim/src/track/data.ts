// Track data produced offline by scripts/track/build.mjs. Pure TS, no three.js.
import { fetchBytes, fetchJson } from './fetchRetry';

/** Run-off codes: S gravel (sand), T tarmac, P green-painted tarmac, G grass. */
export interface TrackData {
  id: string;
  name: string;
  version: number;
  attribution: string[];
  length: number; // m
  step: number; // m between samples
  baseElevation: number; // m above sea level of y = 0
  utmOrigin: [number, number];
  runoffCell: number; // m per run-off code
  x: number[]; z: number[]; h: number[]; bank: number[]; halfWidth: number[];
  kerbL: number[]; kerbR: number[]; wallL: number[]; wallR: number[];
  hWallL: number[]; hWallR: number[]; runoffL: string[]; runoffR: string[];
  /** Run-off reached from two parts of the lap: its height is the plane h = a + b x + c z. */
  open?: { side: 'L' | 'R'; s0: number; s1: number; plane: [number, number, number] }[];
  /** Barriers with a line of their own round an escape road: one x, z pair per sample from i0, in place of the wall offset. */
  barriers?: { side: 'L' | 'R'; i0: number; pts: number[] }[];
  terrain: { file: string; x0: number; z0: number; cell: number; nx: number; nz: number; scale: number };
  trees: number[]; // x, z pairs
  /** Lap distance (m) of the painted start/finish line. */
  startLine: number;
  /** Grid slots: `slots` positions, the first `first` m behind the line, then every `spacing` m,
   * alternating sides starting with `firstSide` (-1 left), centred `offset` m off the centreline. */
  grid: { slots: number; first: number; spacing: number; firstSide: number; offset: number; width: number };
  /** World origin for the sky and sun (start/finish line, height above the ellipsoid). */
  geo?: { lat: number; lon: number; height: number };
  /** Aligned aerial image over the terrain tile, north-up in world axes. */
  imagery: { file: string; x0: number; z0: number; width: number; height: number; licence: string };
  /** Kerb block colours (1 m each, repeating) and painted run-off colour; absent: tricolour kerbs, green paint. */
  /** Street circuit: a city drawn from city.json, and the tunnel's lap distances (m). */
  street?: { tunnel: [number, number] };
  look?: { kerb: string[]; paint: string | null; /** No stones or dust from the run-off on the road. */ cleanEdges?: boolean };
}

export interface Terrain {
  x0: number; z0: number; cell: number; nx: number; nz: number;
  heights: Float32Array; // m, row-major, row = z
}

export function terrainFromBin(meta: TrackData['terrain'], buf: ArrayBuffer): Terrain {
  const raw = new Int16Array(buf);
  const heights = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) heights[i] = raw[i] * meta.scale;
  return { x0: meta.x0, z0: meta.z0, cell: meta.cell, nx: meta.nx, nz: meta.nz, heights };
}

export async function fetchTrack(id: string, base = '/track'): Promise<{ data: TrackData; terrain: Terrain }> {
  const data = await fetchJson<TrackData>(`${base}/${id}/track.json`);
  const buf = await fetchBytes(`${base}/${id}/${data.terrain.file}`);
  return { data, terrain: terrainFromBin(data.terrain, buf) };
}
