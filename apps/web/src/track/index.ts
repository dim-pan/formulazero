import { sceneryOf } from './community';
import { loadTrack as loadTrackFrom, type Track } from '@fz/sim/track/load';

export { TrackGround } from '@fz/sim/track/ground';
export { collideWalls } from '@fz/sim/track/walls';
export type { Track };

export const loadTrack = (id: string): Promise<Track> => {
  const own = sceneryOf(id);
  return own ? Promise.resolve(own.track) : loadTrackFrom(id, `${import.meta.env.BASE_URL}track`);
};
