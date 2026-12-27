// A track's physics world: ground, terrain and building footprints, plus the grid spot. Shared by the game
// and the server so both collide with the same buildings.
import { fetchTrack } from './data';
import { TrackGround } from './ground';
import { BuildingFootprints, type Footprint } from './buildings';
import { fetchRetry } from './fetchRetry';

export interface Track {
  ground: TrackGround;
  /** Hotlap start: at rest on the centreline, `startBefore(id)` m before the start/finish line. */
  spawn: { x: number; y: number; z: number; heading: number };
}

/** Metres before the line where a hotlap starts at rest: through the last corner, so the timed lap starts at speed. */
export const START_BEFORE_LINE: Record<string, number> = {
  'brianza-park': 950, // Parabolica entry
  'dois-lagos': 680, // last left-hander onto the climb to the line
  'pearl-marina': 380, // before the final corners
  goldstone: 500, // before the last fast corners
  'eau-bleue': 600, // before the final chicane
  'sandia-park': 450, // into the long final corner
  'port-azur': 420, // before the last hairpin
  bergspiel: 400, // before the last two right-handers
};
export const startBefore = (id: string): number => START_BEFORE_LINE[id] ?? 150;

/** `base` is the URL the track folders are served under, e.g. `/track`. */
export async function loadTrack(id: string, base: string): Promise<Track> {
  const [{ data, terrain }, buildings] = await Promise.all([fetchTrack(id, base), fetchFootprints(`${base}/${id}/buildings.json`)]);
  const ground = new TrackGround(data, terrain);
  ground.buildings = buildings;
  return { ground, spawn: ground.poseAt(-startBefore(id)) };
}

/** Building footprints for collision; null when the track has none. */
async function fetchFootprints(url: string): Promise<BuildingFootprints | null> {
  try {
    const res = await fetchRetry(url);
    if (!res.ok) return null;
    const { buildings } = JSON.parse(new TextDecoder().decode(res.body)) as { buildings: Footprint[] };
    return new BuildingFootprints(buildings);
  } catch {
    return null;
  }
}
