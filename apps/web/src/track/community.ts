// Tracks made by players: fetches a published description (?map=t-<link>) or reads a draft held in the link itself
// (?map=draft#t=...), builds it here in the browser and registers it, so the rest of the game sees an ordinary track.
import * as THREE from 'three';
import { fetchJson } from '@fz/sim/track/fetchRetry';
import { buildCommunityTrack, landNoise, type CommunityScenery } from '@fz/sim/track/community';
import { START_BEFORE_LINE, type Track } from '@fz/sim/track/load';
import { LINK_RE, checkSpec, communityId, parseCommunityId, type Theme } from '@fz/sim/trackSpec';
import { setCommunityTrack, type Dressing } from './registry';

export const DRAFT_ID = 'draft';
export interface Community {
  id: string;
  /** Published tracks: the current link (playformula0.com/t/<link>) and who made it. */
  link: string | null;
  author: string | null;
  /** False on an older version, which only its id leads to. */
  latest: boolean;
  /** Tells drafts apart in this browser's saved bests. */
  key: string;
  theme: Theme;
  track: Track;
  scenery: CommunityScenery;
}
let current: Community | null = null;
/** The player-made track this page is on, or null. */
export const community = (): Community | null => current;
/** The scenery of a player-made track by id; null for the built-in ones. */
export const sceneryOf = (id: string): Community | null => (current?.id === id ? current : null);

export const isCommunityMap = (map: string | null): map is string => map === DRAFT_ID || (!!map && (parseCommunityId(map) !== null || (map.startsWith('t-') && LINK_RE.test(map.slice(2)))));
/** What ?map= holds for a track: a player-made one goes by its link, an older version of one by its id. */
export const mapParam = (id: string): string => (current?.id === id && current.link && current.latest ? `t-${current.link}` : id);

/** A shown message (not a crash): the link is broken, the track was removed, or the network is down. */
export class CommunityError extends Error {}

async function unpackDraft(hash: string): Promise<unknown> {
  const t = new URLSearchParams(hash.replace(/^#/, '')).get('t');
  if (!t || t.length > 30_000) throw new CommunityError('This track link is incomplete. Copy the whole link and try again.');
  try {
    const bytes = Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const dec = new TextDecoder();
    let text = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      text += dec.decode(value, { stream: true });
      if (text.length > 60_000) throw new Error('too big');
    }
    return JSON.parse(text + dec.decode());
  } catch { throw new CommunityError('This track link is broken. Copy the whole link and try again.'); }
}

interface Published { id: string; link: string; by: string; version: number; latest: boolean; spec: unknown }

/** By link (?map=t-<link>, its latest version) or by the id laps are stored under. */
async function fetchPublished(map: string): Promise<Published> {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined, key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
  if (!url || !key) throw new CommunityError('Player tracks are offline right now.');
  const c = parseCommunityId(map), which = c ? `p_id=${c.id}&p_version=${c.version}` : `p_link=${map.slice(2)}`;
  const res = await fetch(`${url}/rest/v1/rpc/community_track?${which}`, { headers: { apikey: key }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!res?.ok) throw new CommunityError('Could not load this track. Check your connection and reload.');
  const t = (await res.json()) as Published | null;
  if (!t) throw new CommunityError('This track is not available. It may have been removed.');
  return t;
}

const hashOf = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };

/** The share link of the player track being driven, null on drafts and built-in circuits. */
export const communityUrl = () => (!current?.link ? null : `https://playformula0.com/${current.latest ? `t/${current.link}` : `?map=${current.id}&mode=trial`}`);

/** Where to send someone for the track on this page, a draft included (its track is in the hash); null on built-in circuits. */
export const sendUrl = () => (current?.id === DRAFT_ID ? `https://playformula0.com/?map=${DRAFT_ID}&mode=trial${location.hash}` : communityUrl());

/** Local times that put the sun at a like height as on the built-in circuits (community.test.ts). */
export const CLOCKS = {
  green: { Morning: '08:00', Midday: '13:00', Afternoon: '16:00', 'Golden hour': '19:30', Sunset: '20:20' },
  desert: { Morning: '06:30', Midday: '11:30', Afternoon: '14:30', 'Golden hour': '17:15', Sunset: '18:00' },
};

/** Loads and registers the player-made track in the address bar. Throws CommunityError with a message to show. */
export async function loadCommunity(map: string, hash: string): Promise<Community> {
  const draft = map === DRAFT_ID, made = draft ? null : await fetchPublished(map);
  const id = made ? communityId(made.id, made.version) : DRAFT_ID, author = made?.by ?? null;
  const r = checkSpec(made ? made.spec : await unpackDraft(hash));
  if (!r.ok) throw new CommunityError(draft ? `This track does not work yet. ${r.errors[0]}` : 'This track no longer works in this version of the game.');
  const { ground, scenery } = buildCommunityTrack(id, r.spec, r.layout);
  START_BEFORE_LINE[id] = scenery.startBefore;
  const L = r.layout, corners = [...L.corners].sort((a, b) => a.radius - b.radius);
  const dressing: Dressing = {
    standRows: 12, fenceZones: corners.slice(0, 3).map((c) => ({ s0: c.s1 + 10, s1: c.s1 + 70, rows: 3 })), gantry: 0,
    footbridges: L.length > 3000 ? [L.length * 0.5] : [], bankingBridge: null, distanceBoards: 'auto', marshalEvery: 380,
    lightPoles: null, cameraCranes: corners.slice(0, 2).map((c) => [c.s0, c.dir < 0 ? 1 : -1]),
  };
  setCommunityTrack({
    id, name: r.spec.name, country: 'world', credits: draft ? 'Private draft' : `Track by ${author ?? 'a player'}`,
    raceDay: { date: '2026-06-20', utcOffset: r.spec.theme === 'desert' ? 3 : 2 },
    clock: r.spec.theme === 'desert' ? CLOCKS.desert : CLOCKS.green, realPoleMs: null, dressing,
  }, map);
  current = {
    id, link: made?.link ?? null, author, latest: made?.latest ?? false, key: draft ? `${DRAFT_ID}-${hashOf(JSON.stringify(r.spec))}` : id,
    theme: r.spec.theme, scenery, track: { ground, spawn: ground.poseAt(-scenery.startBefore) },
  };
  return current;
}

/** Racing line offsets: measured for the built-in circuits, solved here for player-made ones. `practice`: what the computer rivals have learnt there. */
export interface Raceline { offsets: number[]; practice?: number[] }
export const racelineOf = (id: string): Promise<Raceline | null> => {
  const own = sceneryOf(id);
  return own ? Promise.resolve({ offsets: own.scenery.line }) : fetchJson<Raceline>(`${import.meta.env.BASE_URL}track/${id}/raceline.json`);
};

/** Land colours (sRGB) in the range of the aerial photos the built-in circuits use, and how much of the grass scan shows up close. */
export const LAND: Record<Theme, { low: [number, number, number]; high: [number, number, number]; scan: number; far: number }> = {
  meadow: { low: [70, 88, 58], high: [98, 108, 74], scan: 0.5, far: 0x48573a },
  forest: { low: [52, 68, 46], high: [78, 90, 60], scan: 0.5, far: 0x3d4b33 },
  alpine: { low: [66, 88, 54], high: [104, 112, 84], scan: 0.5, far: 0x4a5a40 },
  desert: { low: [150, 122, 92], high: [178, 150, 116], scan: 0.06, far: 0x8c7355 },
};

/** Stands in for the aerial photo: soft patches of the theme's land colours. */
export function landTexture(c: Community): THREE.CanvasTexture {
  const { low, high } = LAND[c.theme], im = c.track.ground.data.imagery, size = 512;
  const el = document.createElement('canvas');
  el.width = el.height = size;
  const g = el.getContext('2d')!, img = g.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const wx = im.x0 + (x / size) * im.width, wz = im.z0 + (y / size) * im.height;
    const t = Math.min(1, Math.max(0, 0.5 + 0.35 * landNoise(wx, wz, 150, 11) + 0.25 * landNoise(wx, wz, 45, 12) + 0.12 * landNoise(wx, wz, 12, 13)));
    const k = (y * size + x) * 4;
    for (let q = 0; q < 3; q++) img.data[k + q] = low[q] + (high[q] - low[q]) * t;
    img.data[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(el);
}
