// Braking distance boards before corners. Standard set is 150/100/50 m to the corner; heavier stops add
// 200 m, and the biggest (from top speed) add 250 and 300 m. Zones come from the track's own curvature.
import * as THREE from 'three';
import type { TrackGround } from '@fz/sim/track/ground';
import type { TrackData } from '@fz/sim/track/data';

export interface BrakingZone {
  s: number; // lap distance of the corner entry, m
  boards: number[]; // distances before the entry, m
  side: -1 | 1; // which side of the track the boards stand (outside of the approach): -1 left, +1 right
  approachKmh: number;
  cornerKmh: number;
}

const LAT_G = 3.6; // corner speed estimate for a 2026 car, g
const BRAKE_G = 4.5; // average braking from speed, g
const VMAX = 95; // m/s
/** Power-limited acceleration, m/s^2: strong at low speed, fading toward top speed. */
const accel = (v: number) => Math.max(0.3, 13 * (1 - v / VMAX));

/**
 * Braking zones from a simple speed plan: accelerate out of every corner, brake back from every corner,
 * and wherever the braking limit cuts below the acceleration curve the car is on the brakes. The zone
 * ends at turn-in, where the plan stops slowing; boards count down to that point.
 */
export function findBrakingZones(D: TrackData): BrakingZone[] {
  const n = D.x.length, step = D.step;
  const k = Math.round(8 / step);
  const corner = new Float64Array(n), turn = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - k + n) % n, b = (i + k) % n;
    const h1 = Math.atan2(D.z[i] - D.z[a], D.x[i] - D.x[a]);
    const h2 = Math.atan2(D.z[b] - D.z[i], D.x[b] - D.x[i]);
    const dh = Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1));
    turn[i] = -dh; // track x/z to sim heading: positive = left-hander
    corner[i] = Math.min(VMAX, Math.sqrt((LAT_G * 9.81) / Math.max(Math.abs(dh) / (k * step), 1e-4)));
  }
  const fwd = Float64Array.from(corner), back = Float64Array.from(corner);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i <= n; i++) {
      const j = i % n, p = i - 1;
      fwd[j] = Math.min(corner[j], Math.sqrt(fwd[p] * fwd[p] + 2 * accel(fwd[p]) * step));
    }
    for (let i = n - 1; i >= 0; i--) {
      const q = (i + 1) % n;
      back[i] = Math.min(corner[i], Math.sqrt(back[q] * back[q] + 2 * BRAKE_G * 9.81 * step));
    }
  }
  const plan = Float64Array.from(fwd, (f, i) => Math.min(f, back[i]));
  const braking = (i: number) => back[i] < fwd[i] - 0.5;
  const zones: BrakingZone[] = [];
  for (let i = 0; i < n; i++) {
    if (!braking(i) || braking((i - 1 + n) % n)) continue;
    // Walk to turn-in: where the planned speed stops falling.
    let e = i;
    while (plan[(e + 1) % n] < plan[e % n] - 1e-6 && e - i < n) e++;
    const vIn = plan[i], vOut = plan[e % n];
    if ((vIn - vOut) * 3.6 < 40) continue; // a lift, not a braking zone
    let dirSum = 0;
    // Direction of the first turn only (a chicane's second part must not flip it): 40 m before to 10 m after turn-in.
    for (let m = -Math.round(40 / step); m < Math.round(10 / step); m++) dirSum += turn[(e + m + n) % n];
    const drop = vIn - vOut;
    const boards = drop > 50 ? [300, 250, 200, 150, 100, 50] : drop > 28 ? [200, 150, 100, 50] : [150, 100, 50];
    // Left-hander: the car approaches on the right, so the boards stand on the right.
    zones.push({ s: (e % n) * step, boards, side: dirSum > 0 ? 1 : -1, approachKmh: vIn * 3.6, cornerKmh: vOut * 3.6 });
  }
  return zones;
}

const boardTextures = new Map<number, THREE.CanvasTexture>();
function boardTexture(m: number): THREE.CanvasTexture {
  const hit = boardTextures.get(m);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = 256; c.height = 192;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0d0f12';
  g.fillRect(0, 0, 256, 192);
  g.strokeStyle = '#f4f4f4';
  g.lineWidth = 10;
  g.strokeRect(9, 9, 238, 174);
  g.fillStyle = '#f4f4f4';
  g.font = 'bold 128px "Arial Narrow", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(m), 128, 102);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  boardTextures.set(m, t);
  return t;
}

/** Board meshes for every braking zone, standing just outside the kerb and facing the approaching car. */
export function createBrakeMarkers(ground: TrackGround): THREE.Group {
  const group = new THREE.Group();
  group.name = 'brake-markers';
  const D = ground.data;
  const backMat = new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.6 });
  const postMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.4, metalness: 0.8 });
  const boardGeo = new THREE.BoxGeometry(0.06, 1.2, 1.6); // about 1.6 x 1.2 m, like trackside boards
  const postGeo = new THREE.CylinderGeometry(0.04, 0.04, 1, 10);
  for (const z of findBrakingZones(D)) {
    for (const dist of z.boards) {
      const s = z.s - dist;
      const pose = ground.poseAt(s);
      const fx = Math.cos(pose.heading), fz = -Math.sin(pose.heading); // direction of travel
      const rx = -fz, rz = fx; // right of travel
      const j = Math.floor((((s % ground.length) + ground.length) % ground.length) / D.step) % ground.n;
      const edge = D.halfWidth[j] + (z.side < 0 ? D.kerbL[j] : D.kerbR[j]);
      const wall = z.side < 0 ? D.wallL[j] : D.wallR[j];
      const off = (D.street ? wall + 0.3 : Math.min(edge + 3, wall - 0.8)) * z.side; // on the fence where the barrier is close
      const x = pose.x + rx * off, zz = pose.z + rz * off;
      const y = ground.height(x, zz) + (D.street ? 0.75 : 0);
      const board = new THREE.Mesh(boardGeo, [new THREE.MeshStandardMaterial({ map: boardTexture(dist), roughness: 0.5 }), backMat, backMat, backMat, backMat, backMat]);
      board.position.set(x, y + 1.25, zz);
      // +x face (the printed one) toward the approaching car, turned 15 degrees in toward the track.
      board.rotation.y = pose.heading + Math.PI - z.side * 0.26;
      const post = new THREE.Mesh(postGeo, postMat);
      post.scale.y = 0.7;
      post.position.set(x, y + 0.35, zz);
      board.castShadow = post.castShadow = true;
      group.add(board, post);
    }
  }
  return group;
}
