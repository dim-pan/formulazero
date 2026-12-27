// Trackside dressing for a loaded circuit: barriers, fences, tyre walls, ads, overhead structures
// and hero props. About ten draw calls for the whole lap.
import * as THREE from 'three';
import { RetryGLTFLoader, RetryTextureLoader } from '../../game/assets';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { TrackGround } from '@fz/sim/track/ground';
import { buildBarrierGeos, tyreStackGeometry } from './barriers';
import { buildStructureGeos, cranePlacements } from './structures';

const BASE = `${import.meta.env.BASE_URL}dressing`;

// Diamond wire mesh, 0.5 m per tile, as an alpha map (green channel) that mips down to a haze.
function fenceTexture(renderer: THREE.WebGLRenderer): THREE.Texture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.strokeStyle = 'rgba(255,255,255,0.6)';
  g.lineWidth = 1.2;
  const cell = S / 8;
  for (let k = -S; k <= 2 * S; k += cell) {
    g.beginPath(); g.moveTo(k, 0); g.lineTo(k + S, S); g.stroke();
    g.beginPath(); g.moveTo(k, S); g.lineTo(k + S, 0); g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, name: string, shadows = true): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.name = name;
  m.castShadow = shadows;
  m.receiveShadow = true;
  return m;
}

export function createBarrierKit(ground: TrackGround, renderer: THREE.WebGLRenderer): THREE.Group {
  const group = new THREE.Group();
  group.name = 'barrierKit';
  const B = buildBarrierGeos(ground);
  const S = buildStructureGeos(ground);

  const atlas = new RetryTextureLoader().load(`${BASE}/ads.webp`);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = renderer.capabilities.getMaxAnisotropy();

  const painted = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  // Galvanised steel and satin printed vinyl: both pick up the sky from the environment map, no extra passes.
  const metal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: ground.data.street ? 0.5 : 0.32, metalness: 0.85, /* tight corners aim the glint at the driver */  side: THREE.DoubleSide });
  const ads = new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.42, side: THREE.DoubleSide });
  ads.onBeforeCompile = (sh) => {
    // Weathering: tyre spray on the lower edge, patchy dust and sun fade, panel seams; the sheen breaks up too.
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 color;\nvarying vec3 vAdWorld;\nvarying float vAdGrime;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvAdWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvAdGrime = color.r;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vAdWorld;
        varying float vAdGrime;
        float adHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float adNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(adHash(i), adHash(i + vec2(1, 0)), u.x), mix(adHash(i + vec2(0, 1)), adHash(i + vec2(1, 1)), u.x), u.y);
        }
        // Varies along a wall in any horizontal direction (x + z alone is constant along one diagonal).
        float adNoise3(vec3 p) { return 0.5 * (adNoise(p.xy) + adNoise(p.zy + 17.3)); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec2 adTile = fract(vMapUv * vec2(2.0, 8.0)); // position on the board's tile, y = 0 at the bottom
        vec3 adP = vAdWorld;
        float adSpray = vAdGrime * (1.0 - smoothstep(0.0, 0.5, adTile.y)) * (0.5 + 0.5 * adNoise3(vec3(adP.x * 1.7, adTile.y * 5.0, adP.z * 1.7)));
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.55, 0.5, 0.45), adSpray * 0.6);
        float adDust = adNoise3(adP * vec3(0.3, 1.2, 0.3));
        vec3 adGrey = vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))) * vec3(1.03, 1.0, 0.95);
        diffuseColor.rgb = mix(diffuseColor.rgb, adGrey, 0.08 + 0.17 * adDust);
        diffuseColor.rgb *= 0.82 + 0.1 * adNoise3(adP * 6.0);
        // Seams at board joins; tiles are inset ~0.006 in u (slotUV), so the dark edge starts there.
        diffuseColor.rgb *= 0.72 + 0.28 * smoothstep(0.006, 0.012, adTile.x) * smoothstep(0.006, 0.012, 1.0 - adTile.x);`)
      .replace('#include <roughnessmap_fragment>', `
        float adN = adNoise3(adP * vec3(1.3, 3.9, 1.3));
        float roughnessFactor = roughness + 0.3 * smoothstep(0.45, 0.85, adN) + 0.25 * adSpray;`);
  };
  ads.customProgramCacheKey = () => 'ads-vinyl';
  const fence = new THREE.MeshStandardMaterial({
    color: 0x80868c, alphaMap: fenceTexture(renderer), transparent: true, depthWrite: false, side: THREE.DoubleSide,
    roughness: 0.5, metalness: 0.4,
  });
  const lamps = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });

  // Walls and structures share the painted material: one geometry each keeps culling bounds sane.
  group.add(
    mesh(B.walls.build(), painted, 'walls'),
    mesh(S.solid.build(), painted, 'structures'),
    mesh(mergeUv(B.ads, S.ads), ads, 'ads', false),
    mesh(B.metal.build(), metal, 'metal', false), // thin parts: shadows cost more than they show
    mesh(B.fence.build(true), fence, 'fence', false),
    mesh(S.lamps.build(), lamps, 'lamps', false),
  );

  const n = B.tyres.length / 3;
  if (n > 0) {
    const tyres = new THREE.InstancedMesh(tyreStackGeometry(), new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.92 }), n);
    const m = new THREE.Matrix4();
    for (let k = 0; k < n; k++) tyres.setMatrixAt(k, m.makeTranslation(B.tyres[k * 3], B.tyres[k * 3 + 1], B.tyres[k * 3 + 2]));
    tyres.name = 'tyres';
    tyres.receiveShadow = true;
    tyres.computeBoundingSphere();
    group.add(tyres);
  }

  loadCranes(ground, group);
  return group;
}

function mergeUv(a: { build(uv: boolean): THREE.BufferGeometry }, b: { build(uv: boolean): THREE.BufferGeometry }) {
  const ga = a.build(true), gb = b.build(true);
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'color', 'uv']) {
    const x = ga.getAttribute(name).array as Float32Array, y = gb.getAttribute(name).array as Float32Array;
    const z = new Float32Array(x.length + y.length);
    z.set(x); z.set(y, x.length);
    out.setAttribute(name, new THREE.BufferAttribute(z, ga.getAttribute(name).itemSize));
  }
  const ia = ga.index!.array, ib = gb.index!.array, off = ga.getAttribute('position').count;
  const idx = new Uint32Array(ia.length + ib.length);
  idx.set(ia);
  for (let k = 0; k < ib.length; k++) idx[ia.length + k] = ib[k] + off;
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

// TV camera cranes (Meshy 7.1, decimated, meshopt + WebP): one instanced draw.
function loadCranes(ground: TrackGround, group: THREE.Group) {
  const loader = new RetryGLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  loader.load(`${BASE}/camera-crane.glb`, (gltf) => {
    let src: THREE.Mesh | null = null;
    gltf.scene.traverse((o) => { if (!src && (o as THREE.Mesh).isMesh) src = o as THREE.Mesh; });
    if (!src) return;
    const srcMesh: THREE.Mesh = src;
    srcMesh.updateWorldMatrix(true, false);
    const geo = srcMesh.geometry.clone().applyMatrix4(srcMesh.matrixWorld);
    geo.computeBoundingBox();
    const bb = geo.boundingBox!;
    const SCALE = 3.2; // model spans 1.9 units; a trackside jib is about 6 m long
    const spots = cranePlacements(ground);
    const inst = new THREE.InstancedMesh(geo, srcMesh.material as THREE.Material, spots.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(SCALE, SCALE, SCALE);
    spots.forEach(({ p, yaw }, k) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      m.compose(new THREE.Vector3(p[0], p[1] - bb.min.y * SCALE, p[2]), q, sc);
      inst.setMatrixAt(k, m);
    });
    inst.name = 'cameraCranes';
    inst.castShadow = inst.receiveShadow = true;
    inst.computeBoundingSphere();
    group.add(inst);
  }, undefined, (e) => console.warn('camera crane not loaded', e));
}
