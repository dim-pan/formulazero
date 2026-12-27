// city.json, written by scripts/track/street.mjs.

export type Style = 'belle' | 'ochre' | 'rose' | 'tower' | 'concrete' | 'glass' | 'ornate' | 'plain';

export interface Building {
  id: string;
  s: Style;
  b: number; t: number; // m, foot and roof (world heights)
  d: number; // m from the lap
  p: number[]; // x, z pairs, outward normal on the right of each edge
  o?: 1; // stands over the tunnel: no foundation below its foot
  h?: number[][]; // courtyards, wound the other way
  roof?: { x: number; z: number; w: number; v: number[] }; // scanned roof on a 1 m grid, dm over t; -1 outside
}

/** A modelled front: centre of the facade line, direction along it. */
export interface Landmark { kind: 'palace'; x: number; z: number; yaw: number }

export interface CityData {
  landmarks?: Landmark[];
  seaLevel: number;
  buildings: Building[];
  shore: number[][]; // x, z lines along the quays
  piers: number[][];
  boats: number[]; // x, z, yaw, length, width
  pools?: number[][]; // x, z corners
  palms: number[]; // x, z, height
  hills?: { x0: number; z0: number; size: number; cell: number; n: number };
}
