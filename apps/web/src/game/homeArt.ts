// Home screen art: tile pictures in public/home (scripts/home-tiles.mjs) and each tile's colour.
/** Where the tile pictures are served from. */
export const ART = `${import.meta.env.BASE_URL}home/`;
/** Tracks with a picture; the others get a plain tile. */
export const TRACK_ART = new Set(['brianza-park', 'dois-lagos', 'pearl-marina', 'goldstone', 'eau-bleue', 'sandia-park', 'bergspiel', 'port-azur']);
/** Tiles with a winter holiday picture (winter-<name>.webp). */
export const WINTER_ART = new Set(['time-trial', 'multiplayer', 'daily-challenge']);
/** Each tile's colour: the bar along its bottom when it is in play. */
export const TILE_COLOR: Record<string, string> = {
  trial: '#00c2b8', race: '#ff6a3d', daily: '#ffc53d', career: '#ff9f1c', multiplayer: '#ff3b3b', 'brianza-park': '#2ecc71', 'dois-lagos': '#ffd60a',
  'pearl-marina': '#4aa3ff', goldstone: '#e0b33a', 'eau-bleue': '#2f6fe4', 'sandia-park': '#ff5a7a', bergspiel: '#9b6cf0', 'port-azur': '#ff8a5c',
};
