// Crowd as instanced camera-facing sprites from a fal-generated sheet of generic spectators
// (public/textures/crowd.png, scripts/crowd-sheet.mjs + crowd-atlas.py). One draw call for all of
// them, with idle sway, a cheer as the car passes and distance thinning for level of detail.
import * as THREE from 'three';
import type { TrackGround } from '@fz/sim/track/ground';
import type { Seat, StandData } from './stands';
import { dressingFor } from '../registry';

/** Sprite sheet layout written by scripts/crowd-atlas.py (public/textures/crowd.json). */
export interface AtlasMeta { cols: number; rows: number; width: number; height: number; stand: [number, number]; sit: [number, number] }
const LOD_NEAR = 240; // m, all spectators drawn inside this distance
const LOD_FAR = 1300; // m, none drawn beyond this

export interface CrowdStats { spectators: number; seated: number; fence: number }

function treeIndex(trees: number[]) {
  const cell = 4;
  const map = new Set<string>();
  for (let i = 0; i < trees.length; i += 2) map.add(`${Math.floor(trees[i] / cell)},${Math.floor(trees[i + 1] / cell)}`);
  return (x: number, z: number) => {
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (map.has(`${cx + a},${cz + b}`)) return true;
    return false;
  };
}

function insideStand(stands: StandData[], x: number, z: number, margin: number): boolean {
  for (const s of stands) {
    const fx = Math.cos(s.yaw), fz = Math.sin(s.yaw);
    const dx = x - s.x, dz = z - s.z;
    const along = dx * fz - dz * fx, across = dx * fx + dz * fz;
    if (Math.abs(along) < s.len / 2 + margin && Math.abs(across) < s.depth / 2 + margin) return true;
  }
  return false;
}

/** Standing spectators a few rows deep behind the wall, on the outside of each zone's corner. */
export function fenceSpots(ground: TrackGround, stands: StandData[]): Seat[] {
  const D = ground.data;
  const nearTree = treeIndex(D.trees);
  let seed = 99;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const out: Seat[] = [];
  for (const zone of dressingFor(D.id).fenceZones) {
    // Outside of the corner: opposite the sign of the mean heading change.
    const N = ground.n, at = (s: number) => ((Math.floor(s / D.step) % N) + N) % N, next = (i: number) => (i + 1) % N;
    const i0 = at(zone.s0), i1 = at(zone.s1);
    const a0 = Math.atan2(D.z[next(i0)] - D.z[i0], D.x[next(i0)] - D.x[i0]);
    const a1 = Math.atan2(D.z[next(i1)] - D.z[i1], D.x[next(i1)] - D.x[i1]);
    const turn = Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0));
    const side = turn > 0 ? -1 : 1; // +turn = turning right in x-east/z-south
    for (let s = zone.s0; s < zone.s1; s += 0.6) {
      const i = at(s);
      const tx = D.x[next(i)] - D.x[i], tz = D.z[next(i)] - D.z[i], tl = Math.hypot(tx, tz);
      const nx = -tz / tl, nz = tx / tl; // right normal
      const wall = side < 0 ? D.wallL[i] : D.wallR[i];
      for (let r = 0; r < zone.rows; r++) {
        if (rand() > 0.72 - r * 0.06) continue;
        const d = side * (wall + 2.2 + r * 0.85 + rand() * 0.3);
        const x = D.x[i] + nx * d + tx / tl * (rand() - 0.5) * 0.3, z = D.z[i] + nz * d + tz / tl * (rand() - 0.5) * 0.3;
        if (nearTree(x, z) || insideStand(stands, x, z, 3)) continue;
        const y = ground.height(x, z) + r * 0.22;
        if (!Number.isFinite(x + y + z)) continue; // never hand a bad position to the renderer or the crowd sound
        out.push({ x, y, z, yaw: Math.atan2(-side * nz, -side * nx), sit: false }); // rows stand on a low bank
      }
    }
  }
  return out;
}

/**
 * Sprites for everyone; within `near` metres of the camera they are skipped and the 3D figures
 * (figures.ts) take over. phase is the per-spectator hash both use.
 */
export function createCrowd(all: Seat[], phase: Float32Array, tex: THREE.Texture, atlas: AtlasMeta, near: { value: number }): THREE.Mesh {
  const n = all.length;
  const quad = new THREE.PlaneGeometry(1, 1);
  quad.translate(0, 0.5, 0);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.getAttribute('position'));
  geo.setAttribute('normal', quad.getAttribute('normal'));
  geo.setAttribute('uv', quad.getAttribute('uv'));
  const pos = new Float32Array(n * 3);
  const info = new Float32Array(n * 4);
  let seed = 3;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const box = new THREE.Box3();
  all.forEach((p, i) => {
    pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
    box.expandByPoint(new THREE.Vector3(p.x, p.y, p.z));
    const [first, count] = p.sit ? atlas.sit : atlas.stand;
    info[i * 4] = first + Math.floor(rand() * count);
    info[i * 4 + 1] = phase[i]; // also the LOD hash
    info[i * 4 + 2] = 0.92 + rand() * 0.14; // size
    info[i * 4 + 3] = 0.8 + rand() * 0.3; // brightness
  });
  geo.setAttribute('aPos', new THREE.InstancedBufferAttribute(pos, 3));
  geo.setAttribute('aInfo', new THREE.InstancedBufferAttribute(info, 4));
  geo.instanceCount = n;
  box.expandByScalar(3);
  geo.boundingBox = box;
  geo.boundingSphere = box.getBoundingSphere(new THREE.Sphere());

  const uniforms = { uTime: { value: 0 }, uCheer: { value: new THREE.Vector3(1e6, 0, 1e6) }, uNear: near };
  const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, roughness: 0.9, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = `attribute vec3 aPos;\nattribute vec4 aInfo;\nuniform float uTime;\nuniform vec3 uCheer;\nuniform float uNear;\nvarying float vTint;\nvarying float vH;\n${sh.vertexShader}`
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        float cell = aInfo.x;
        float col = mod(cell, ${atlas.cols}.0), row = floor(cell / ${atlas.cols}.0);
        vMapUv = vec2((col + uv.x) / ${atlas.cols}.0, 1.0 - (row + 1.0 - uv.y) / ${atlas.rows}.0);
        vTint = aInfo.w;
        vH = uv.y;`)
      .replace('#include <beginnormal_vertex>', `
        vec3 toCam = cameraPosition - aPos; toCam.y = 0.0;
        toCam = normalize(toCam + vec3(1e-4, 0.0, 0.0));
        vec3 objectNormal = normalize(toCam + vec3(0.0, 0.8, 0.0));`)
      .replace('#include <begin_vertex>', `
        float dist = distance(cameraPosition, aPos);
        float keep = dist < ${LOD_FAR}.0 ? clamp(1.0 - (dist - ${LOD_NEAR}.0) / ${LOD_FAR - LOD_NEAR}.0, 0.12, 1.0) : 0.0;
        float alive = step(fract(aInfo.y * 7.31), keep) * step(uNear, dist);
        // Survivors grow a little with distance so thinned stands still read as full.
        float grow = 1.0 + 0.6 * (1.0 - keep);
        float phase = aInfo.y * 6.2832;
        float sway = sin(uTime * (1.3 + aInfo.y) + phase) * 0.03;
        float near = smoothstep(90.0, 15.0, distance(uCheer.xz, aPos.xz));
        float jump = near * max(0.0, sin(uTime * 8.0 + phase * 3.0)) * 0.22;
        vec3 right = vec3(toCam.z, 0.0, -toCam.x);
        float k = aInfo.z * grow;
        vec3 transformed = aPos + right * (position.x * ${atlas.width} * k + sway) + vec3(0.0, position.y * ${atlas.height} * k + jump, 0.0);
        transformed = mix(aPos, transformed, alive);`);
    // Darker toward the feet, where the row in front shades them.
    sh.fragmentShader = `varying float vTint;\nvarying float vH;\n${sh.fragmentShader}`
      .replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb *= vTint * mix(0.6, 1.05, smoothstep(0.0, 0.55, vH));');
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'crowd';
  mesh.onBeforeRender = (_r, _s, camera) => {
    uniforms.uTime.value = performance.now() / 1000;
    uniforms.uCheer.value.copy(camera.position); // the camera rides with the car
  };
  return mesh;
}

/** Fictional waving flags held up in the crowd: one draw call, cloth wave in the vertex shader. */
export function createFlags(spots: Seat[], every: number): THREE.Mesh {
  const picks = spots.filter((_, i) => i % every === 0);
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d')!;
  const designs: ((x: number) => void)[] = [
    (x) => { g.fillStyle = '#1b6e3c'; g.fillRect(x, 0, 64, 64); g.fillStyle = '#f4f4f4'; g.beginPath(); g.arc(x + 32, 32, 16, 0, 7); g.fill(); },
    (x) => { g.fillStyle = '#c8262e'; g.fillRect(x, 0, 64, 64); g.fillStyle = '#f3c623'; g.fillRect(x, 24, 64, 16); },
    (x) => { g.fillStyle = '#1d4fa3'; g.fillRect(x, 0, 64, 64); g.fillStyle = '#f4f4f4'; g.beginPath(); g.moveTo(x, 64); g.lineTo(x + 64, 0); g.lineTo(x + 64, 64); g.fill(); },
    (x) => { g.fillStyle = '#f3c623'; g.fillRect(x, 0, 64, 64); g.fillStyle = '#222'; g.fillRect(x, 0, 22, 64); g.fillStyle = '#c8262e'; g.fillRect(x + 42, 0, 22, 64); },
  ];
  designs.forEach((d, i) => d(i * 64));
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;

  const cloth = new THREE.PlaneGeometry(1.2, 0.8, 8, 1);
  cloth.translate(0.6, 0, 0);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = cloth.index;
  for (const k of ['position', 'normal', 'uv']) geo.setAttribute(k, cloth.getAttribute(k));
  const pos = new Float32Array(picks.length * 4);
  picks.forEach((p, i) => { pos.set([p.x, p.y + 2.3, p.z, i % designs.length], i * 4); });
  geo.setAttribute('aPos', new THREE.InstancedBufferAttribute(pos, 4));
  geo.instanceCount = picks.length;
  const box = new THREE.Box3().setFromArray(picks.flatMap((p) => [p.x, p.y, p.z])).expandByScalar(4);
  geo.boundingSphere = box.getBoundingSphere(new THREE.Sphere());

  const uniforms = { uTime: { value: 0 } };
  const mat = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.8 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = `attribute vec4 aPos;\nuniform float uTime;\n${sh.vertexShader}`
      .replace('#include <uv_vertex>', `#include <uv_vertex>\n vMapUv = vec2((aPos.w + uv.x) / 4.0, uv.y);`)
      .replace('#include <begin_vertex>', `
        float ph = aPos.x * 0.37 + aPos.z * 0.21;
        float yaw = ph + sin(uTime * 0.7 + ph) * 0.6;
        float wave = sin(position.x * 5.0 - uTime * 6.0 + ph) * 0.12 * position.x;
        vec3 local = vec3(position.x, position.y + 0.4, wave);
        vec3 transformed = aPos.xyz + vec3(local.x * cos(yaw) - local.z * sin(yaw), local.y, local.x * sin(yaw) + local.z * cos(yaw));`);
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'flags';
  mesh.onBeforeRender = () => { uniforms.uTime.value = performance.now() / 1000; };
  return mesh;
}
