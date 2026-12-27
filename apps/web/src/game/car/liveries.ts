// Car liveries: fal-generated artwork (scripts/fal.mjs, flux/dev) plus matching trim colours. Original, unbranded.
export interface Livery {
  /** Texture name under public/textures/car/. */
  art: string;
  /** Painted trim: nose tip, wing lips, helmet stripe. */
  accent: string;
  /** Glowing wheel-nut ring; also the player's colour in race UI (tags, minimap, standings). */
  glow: string;
}

export const LIVERIES: Livery[] = [
  { art: 'livery', accent: '#00a99e', glow: '#00c2b2' }, // teal, the original
  { art: 'livery_red', accent: '#cf1d2a', glow: '#ff3d3d' },
  { art: 'livery_orange', accent: '#e0600c', glow: '#ff7d1f' },
  { art: 'livery_yellow', accent: '#d9a900', glow: '#ffd21f' },
  { art: 'livery_lime', accent: '#5cbf1a', glow: '#8cff2e' },
  { art: 'livery_blue', accent: '#1f6ad8', glow: '#3a9dff' },
  { art: 'livery_purple', accent: '#6a32d0', glow: '#a066ff' },
  { art: 'livery_magenta', accent: '#d8137a', glow: '#ff45a6' },
];

/** Each grid slot races in its own livery (liveries.test.ts keeps one per slot up to MAX_CARS). */
export const liveryForSlot = (slot: number): Livery => LIVERIES[slot % LIVERIES.length];

/** A driver's colour in race UI (tags, minimap, room list, standings): their car's glow. */
export const slotColor = (slot: number): string => liveryForSlot(slot).glow;
