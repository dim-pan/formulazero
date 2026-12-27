// Racing line drawn on the road: a thin, soft ribbon, neutral on throttle, amber before a braking point, red
// while braking. One draw call; off by default; the toggle persists per browser.
import * as THREE from 'three';
import type { TrackGround } from '@fz/sim/track/ground';
import type { RacingLine } from '@fz/sim/track/racingLine';

const KEY = 'fs.racingLine.v3';
const WIDTH = 0.7; // m
const LIFT = 0.04; // m above the road

let stored: string | null = null;
try { stored = localStorage.getItem(KEY); } catch { /* storage unavailable */ }
export const lineOpts = { show: stored === '1' };
/** The player has switched the line on or off themselves at some point (new players get a pulsing hint). */
export const lineChosen = stored !== null;
export const saveLine = () => { try { localStorage.setItem(KEY, lineOpts.show ? '1' : '0'); } catch { /* storage unavailable */ } };

const NEUTRAL = new THREE.Color('#e8f1f3'), AMBER = new THREE.Color('#f0b44c'), RED = new THREE.Color('#e8584f');

export function createRacingLine(ground: TrackGround, line: RacingLine): THREE.Mesh {
  const D = ground.data, n = ground.n;
  const pos = new Float32Array((n + 1) * 2 * 3), col = new Float32Array((n + 1) * 2 * 4), uv = new Float32Array((n + 1) * 2 * 2);
  const c = new THREE.Color();
  for (let k = 0; k <= n; k++) {
    const i = k % n, a = (i - 1 + n) % n, b = (i + 1) % n;
    const tx = D.x[b] - D.x[a], tz = D.z[b] - D.z[a], l = Math.hypot(tx, tz);
    const nx = -tz / l, nz = tx / l;
    const brake = line.brake[i], warn = line.warn[i] * (1 - brake);
    c.copy(NEUTRAL).lerp(AMBER, warn).lerp(RED, brake);
    const alpha = 0.14 + 0.08 * warn + 0.12 * brake; // barely there on throttle, clearer where it matters
    for (let side = 0; side < 2; side++) {
      const d = line.offset[i] + (side ? 1 : -1) * WIDTH / 2;
      const v = k * 2 + side;
      pos.set([D.x[i] + nx * d, ground.sectionHeight(i, 0, d) + LIFT, D.z[i] + nz * d], v * 3);
      col.set([c.r, c.g, c.b, alpha], v * 4);
      uv.set([side, 0], v * 2);
    }
  }
  const index: number[] = [];
  for (let k = 0; k < n; k++) { const v = k * 2; index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeBoundingSphere();

  // Soft edges: alpha falls off across the width.
  const edge = new Uint8Array(64 * 4);
  for (let x = 0; x < 64; x++) {
    const t = Math.abs(x / 63 - 0.5) * 2;
    edge.fill(Math.round(255 * Math.min(1, (1 - t) / 0.55)), x * 4, x * 4 + 4);
  }
  const alphaMap = new THREE.DataTexture(edge, 64, 1);
  alphaMap.magFilter = alphaMap.minFilter = THREE.LinearFilter;
  alphaMap.needsUpdate = true;

  // Lit like road paint, so it sits in the scene's exposure and time of day instead of glowing.
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    vertexColors: true, transparent: true, alphaMap, depthWrite: false, roughness: 0.6, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  }));
  mesh.name = 'racing-line';
  mesh.renderOrder = 3;
  mesh.visible = lineOpts.show;
  return mesh;
}
