// Grandstands, buildings, podium and crowd around the circuit. One call from the game once a track loads.
import * as THREE from 'three';
import { RetryTextureLoader } from '../../game/assets';
import { fetchBytes, fetchJson, fetchRetry } from '@fz/sim/track/fetchRetry';
import { guarded } from '../../game/frameStage';
import { sceneryOf } from '../community';
import type { TrackGround } from '@fz/sim/track/ground';
import { facadeAtlas } from './facade';
import { createCrowd, createFlags, fenceSpots, type AtlasMeta, type CrowdStats } from './crowd';
import { NEAR, NearCrowd, type FigureMeta } from './figures';
import { buildStructures, type DressingData } from './stands';

export async function createDressing(ground: TrackGround, renderer: THREE.WebGLRenderer, scene: THREE.Scene): Promise<THREE.Group> {
  const base = `${import.meta.env.BASE_URL}`;
  const group = new THREE.Group();
  group.name = 'dressing';
  const own = sceneryOf(ground.data.id)?.scenery;
  let data: DressingData;
  if (own) data = { stands: own.stands, buildings: own.buildings, podium: null, attribution: '' };
  else {
    const res = await fetchRetry(`${base}track/${ground.data.id}/buildings.json`);
    if (!res.ok) return group; // tracks without building data
    data = JSON.parse(new TextDecoder().decode(res.body)) as DressingData;
  }
  const { mesh, seats } = buildStructures(ground, data, facadeAtlas(renderer));
  const [sheet, atlas, figures, bin] = await Promise.all([
    new RetryTextureLoader().loadAsync(`${base}textures/crowd.png`),
    fetchJson<AtlasMeta>(`${base}textures/crowd.json`),
    fetchJson<FigureMeta[]>(`${base}crowd/figures.json`),
    fetchBytes(`${base}crowd/figures.bin`),
  ]);
  sheet.colorSpace = THREE.SRGBColorSpace;
  sheet.anisotropy = 4;

  const fence = fenceSpots(ground, data.stands);
  const all = seats.concat(fence);
  let seed = 11;
  const phase = Float32Array.from(all, () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const near = new NearCrowd(all, phase, figures, bin);
  // Refill the 3D crowd for the main camera before the render list is built (see NearCrowd.update).
  const prev = scene.onBeforeRender;
  scene.onBeforeRender = (...args) => {
    prev.apply(scene, args);
    const camera = args[2];
    if (group.visible && (camera as THREE.PerspectiveCamera).isPerspectiveCamera) guarded('render:crowd', () => near.update(camera));
  };
  const crowd = createCrowd(all, phase, sheet, atlas, { value: NEAR });
  group.add(mesh, near.group, crowd, createFlags(all, 70));
  group.userData.stats = { spectators: all.length, seated: seats.length, fence: fence.length } satisfies CrowdStats;
  group.userData.near = near;
  group.userData.spectators = all;
  return group;
}
