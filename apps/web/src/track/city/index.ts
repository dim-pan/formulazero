// A street circuit's city, built at load from city.json (scripts/track/street.mjs).
import * as THREE from 'three';
import { SunLight } from 'three/examples/jsm/lights/SunLight.js';
import { RetryTextureLoader } from '../../game/assets';
import { fetchBytes, fetchJson } from '@fz/sim/track/fetchRetry';
import type { TrackGround } from '@fz/sim/track/ground';
import { buildCity, FRONTS, type Layer } from './buildings';
import type { CityData } from './data';
import type { Mesher } from './mesher';
import { boats, lampPosts, palms } from './props';
import { buildStreet, hillGeometry, landGeometry } from './street';
import { createSea } from './water';

export interface City { group: THREE.Group; update(seconds: number, camera: THREE.Camera, scene: THREE.Scene): void }

/** Sunlight bounced off the streets onto walls and soffits, which the sky lighting alone leaves blue-black. */
function bounced<T extends THREE.MeshStandardMaterial>(mat: T, key: string): T {
  const own = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    own.call(mat, sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      #if NUM_SUN_LIGHTS > 0
        vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        float sunUp = max(dot(sunLights[0].direction, upV), 0.0);
        reflectedLight.indirectDiffuse += RECIPROCAL_PI * diffuseColor.rgb * sunLights[0].color * sunUp * vec3(0.46, 0.41, 0.33) * (0.5 - 0.42 * dot(normal, upV));
      #endif`);
  };
  mat.customProgramCacheKey = () => `city-${key}`;
  return mat;
}

const FILL = 0.12; // share of the sunlight on the ground (estimate)
const NIGHT_GLOW = 0.12; // lit windows after sunset, by eye against the exposure
const LAMPLIGHT = 0.3; // ambient level of the tunnel lamps, tuned by eye against the exposure

/** Iron railing over glass panel, one metre wide, with see-through gaps. */
function railTexture(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(176,166,146,0.6)'; g.fillRect(0, 0, 128, 128); g.fillStyle = 'rgba(235,238,238,1)'; g.fillRect(0, 0, 128, 9); // top half: glass
  g.fillStyle = '#17191a'; g.fillRect(0, 132, 128, 10); g.fillRect(0, 240, 128, 8);
  for (let x = 5; x < 128; x += 16) g.fillRect(x, 132, 5, 116);
  g.strokeStyle = '#17191a'; g.lineWidth = 4; for (let x = 0; x <= 128; x += 32) { g.beginPath(); g.arc(x, 190, 12, 0, 7); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}

/** Fine speckle and slab joints for pavements, 4 m a tile. */
function pavingTexture(): THREE.Texture {
  const S = 512, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d')!, im = g.createImageData(S, S);
  for (let i = 0; i < S * S; i++) { const x = i % S, y = Math.floor(i / S), slab = ((Math.floor(x / 64) * 7 + Math.floor(y / 64) * 13) % 9) * 2, j = x % 64 < 2 || y % 64 < 2 ? -26 : 0, v = 104 + slab + j + (Math.sin(i * 12.9898) * 43758.5453 % 1) * 16; im.data.set([v, v * 0.97, v * 0.91, 255], i * 4); }
  g.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}

/** Turquoise water over a tiled bottom with dark lane lines. */
function poolTexture(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = 512; c.height = 1024;
  const g = c.getContext('2d')!; g.fillStyle = '#2f9fbe'; g.fillRect(0, 0, 512, 1024);
  for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${i % 2 ? '190,240,250' : '10,90,130'},0.06)`; g.beginPath(); g.ellipse((i * 197.3) % 512, (i * 331.7) % 1024, 6 + (i % 9), 2 + (i % 3), i, 0, 7); g.fill(); }
  g.fillStyle = 'rgba(12,52,84,0.75)'; for (let k = 0; k < 8; k++) g.fillRect(32 + k * 64 - 3, 40, 6, 944);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

/** Soft round patch for light on the road. */
function spotTexture(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!, r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [k, v] of [[0, 255], [0.35, 170], [0.7, 50], [1, 0]]) r.addColorStop(k, `rgb(${v},${v},${v})`);
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/** `onSkip`: the mountains failed to download; the city is built without them. */
export async function createCity(ground: TrackGround, renderer: THREE.WebGLRenderer, onSkip: (e: unknown) => void): Promise<City> {
  const base = import.meta.env.BASE_URL, dir = `${base}track/${ground.data.id}`, load = new RetryTextureLoader();
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const photoOf = async (url: string) => { const t = await load.loadAsync(url); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = aniso; return t; };
  const data = await fetchJson<CityData>(`${dir}/city.json`);
  const optional = <T>(p: Promise<T>): Promise<T | null> => p.catch((e: unknown) => { onSkip(e); return null; });
  const [photo, sea, hills, hillPhoto] = await Promise.all([
    photoOf(`${dir}/ground.jpg`), load.loadAsync(`${dir}/sea.png`),
    data.hills ? optional(fetchBytes(`${dir}/hills.bin`)) : null, data.hills ? optional(photoOf(`${dir}/hills.jpg`)) : null,
  ]);
  sea.flipY = false;
  const group = new THREE.Group(); group.name = 'city';
  const add = (m: Mesher, mat: THREE.Material, name: string, shadow = true) => {
    if (m.empty) return;
    const o = new THREE.Mesh(m.build(), mat); o.name = name; o.castShadow = shadow; o.receiveShadow = true; group.add(o);
  };
  const night = { value: 0 }; // 0 by day, 1 after dark
  const front = (name: string) => {
    const F = name in FRONTS ? FRONTS[name as keyof typeof FRONTS] : null, shuffle = F && name !== 'glass' && name !== 'plain';
    const map = load.load(`${base}textures/city/${name}.jpg`); map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = aniso;
    const mat = new THREE.MeshStandardMaterial({ map, bumpMap: map, bumpScale: 2.5, vertexColors: true, roughness: 0.9 });
    // Dark parts of a front are window glass: let them reflect the sky.
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uNight = night;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform float uNight;
          float cellHash(vec2 p) { return fract(sin(dot(mod(p, 289.0), vec2(12.9898, 78.233))) * 43758.5453); }
          ${shuffle ? `// Each window takes its picture from a random place in the sheet, so fronts do not repeat.
          vec2 cellUv(vec2 uv) {
            vec2 grid = vec2(${name === 'rose' ? 2 : F.bays}.0, ${F.rows}.0), c = floor(uv * grid), f = uv * grid - c;
            return (floor(vec2(${name === 'rose' ? 'mod(c.x, 2.0)' : 'cellHash(c) * grid.x'}, cellHash(c + 41.0) * grid.y)) + f) / grid;
          }` : 'vec2 cellUv(vec2 uv) { return uv; }'}`)
        .replace('#include <bumpmap_pars_fragment>', THREE.ShaderChunk.bumpmap_pars_fragment
          .replace('bumpMap, vBumpMapUv )', 'bumpMap, cellUv( vBumpMapUv ) )').replace('vBumpMapUv + dSTdx )', 'cellUv( vBumpMapUv + dSTdx ) )').replace('vBumpMapUv + dSTdy )', 'cellUv( vBumpMapUv + dSTdy ) )'))
        .replace('#include <map_fragment>', `vec4 sampledDiffuseColor = textureGrad(map, cellUv(vMapUv), dFdx(vMapUv), dFdy(vMapUv));
          diffuseColor *= sampledDiffuseColor;
          float glassy = 1.0 - smoothstep(0.015, 0.12, dot(sampledDiffuseColor.rgb, vec3(0.3, 0.6, 0.1)));
          vec2 room = floor(vMapUv * vec2(${F?.bays ?? 4}.0, ${F?.rows ?? 1}.0));
          ${F ? 'if (cellHash(room + 7.0) < 0.3) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.34, 0.3, 0.23), glassy * 0.55); // drawn curtains' : ''}`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.92, 0.14, glassy);')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          ${name === 'stone' || name === 'tunnel' ? '' : name === 'shops' ? `totalEmissiveRadiance += sampledDiffuseColor.rgb * smoothstep(2.0, 3.2, sampledDiffuseColor.r / max(sampledDiffuseColor.b, 0.002)) * uNight * ${NIGHT_GLOW * 3};` : `totalEmissiveRadiance += vec3(1.0, 0.62, 0.28) * uNight * glassy * step(cellHash(room + 19.0), 0.42) * (0.4 + 0.6 * cellHash(room + 3.0)) * ${NIGHT_GLOW};`}`);
    };
    return name === 'tunnel' ? mat : bounced(mat, `front-${name}`);
  };

  const plain = bounced(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), 'plain');
  // The photo is already sunlit: darken it to a surface colour.
  const land = new THREE.MeshStandardMaterial({ map: photo, roughness: 0.95, color: new THREE.Color(0.62, 0.6, 0.55) });
  land.onBeforeCompile = (sh) => {
    sh.uniforms.uSea = { value: sea };
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uSea;').replace('#include <map_fragment>', `#include <map_fragment>
      if (texture2D(uSea, vMapUv).r > 0.5) discard;
      // Grain near the camera, and real lawn green where the photo shows planting.
      vec2 gp = vMapUv * ${ground.data.imagery.width.toFixed(1)};
      float grain = fract(sin(dot(floor(gp * 9.0), vec2(12.9898, 78.233))) * 43758.5453), patch0 = fract(sin(dot(floor(gp * 2.3), vec2(39.3, 11.1))) * 24634.6345);
      float leafy = smoothstep(1.06, 1.22, diffuseColor.g / max(max(diffuseColor.r, diffuseColor.b * 1.08), 0.004));
      // Steep ground is not paved: scrub and pale rock, by a soft noise.
      vec3 upN = inverseTransformDirection(normalize(vNormal), viewMatrix);
      vec2 q0 = floor(gp / 3.0), q1 = smoothstep(0.0, 1.0, fract(gp / 3.0));
      #define H2(p) fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453)
      float soft = mix(mix(H2(q0), H2(q0 + vec2(1, 0)), q1.x), mix(H2(q0 + vec2(0, 1)), H2(q0 + vec2(1, 1)), q1.x), q1.y);
      float bank = smoothstep(0.95, 0.86, upN.y);
      vec3 scrub = mix(vec3(0.05, 0.068, 0.026), vec3(0.17, 0.155, 0.12), smoothstep(0.55, 0.85, soft * 0.8 + patch0 * 0.2)) * (0.75 + 0.5 * patch0);
      float lum = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
      // Bare ground becomes clean stone slabs: the photo carries its own shadows and smears up close.
      vec2 slab = abs(fract(gp / 1.2) - 0.5);
      float joint = 1.0 - 0.22 * smoothstep(0.47, 0.49, max(slab.x, slab.y)) * (1.0 - smoothstep(0.05, 0.3, max(fwidth(gp.x), fwidth(gp.y))));
      vec3 stone = vec3(0.155, 0.147, 0.132) * mix(0.62, 1.25, smoothstep(0.02, 0.22, lum)) * joint * (0.93 + 0.14 * patch0);
      vec3 planted = mix(diffuseColor.rgb, vec3(0.055, 0.085, 0.024) * (0.75 + 0.5 * patch0), 0.6);
      diffuseColor.rgb = mix(mix(mix(diffuseColor.rgb, stone, 0.7), planted, leafy), scrub, bank) * (0.92 + 0.16 * grain);`);
  };
  const roofs = new THREE.MeshStandardMaterial({ map: photo, roughness: 0.9, color: new THREE.Color(0.7, 0.67, 0.6) });
  const floor = new THREE.Mesh(landGeometry(ground), land); floor.receiveShadow = true; floor.name = 'land'; group.add(floor);

  const S = buildStreet(ground, data);
  add(S.paving, new THREE.MeshStandardMaterial({ map: pavingTexture(), roughness: 0.92 }), 'paving', false);
  add(S.verge, land, 'verge', false);
  add(S.stone, front('stone'), 'stone');
  add(S.tunnel, front('tunnel'), 'tunnel');
  add(S.plain, plain, 'concrete');
  add(S.glow, new THREE.MeshBasicMaterial({ vertexColors: true }), 'tunnelLamps', false);
  add(S.pool, new THREE.MeshStandardMaterial({ map: poolTexture(), roughness: 0.06 }), 'pool', false);
  const pools = new THREE.MeshBasicMaterial({ map: spotTexture(), color: new THREE.Color(0.02, 0.0155, 0.0105), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  if (!S.lamps.empty) { const o = new THREE.Mesh(S.lamps.build(), pools); o.name = 'tunnelLight'; group.add(o); }
  const posts = lampPosts(S.posts), bulbs = posts.children[1] as THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  bulbs.material.emissive.set(0xffd9a0); bulbs.material.emissiveIntensity = 0;
  group.add(posts);

  const rail = new THREE.MeshStandardMaterial({ map: railTexture(), alphaTest: 0.3, side: THREE.DoubleSide, roughness: 0.5 });
  const mats: Partial<Record<Layer, THREE.Material>> = { roof: roofs, trim: plain, plain, rail };
  for (const [name, m] of buildCity(ground, data)) add(m, mats[name] ?? front(name), name, name !== 'rail');

  const water = createSea(data.seaLevel);
  group.add(water.mesh, boats(data.boats, data.seaLevel), palms(data.palms, (x, z) => ground.terrainHeight(x, z)));
  if (hills && hillPhoto && data.hills) {
    const T = ground.terrain;
    const o = new THREE.Mesh(hillGeometry(data.hills, new Int16Array(hills), { x0: T.x0, z0: T.z0, w: (T.nx - 1) * T.cell, h: (T.nz - 1) * T.cell }), new THREE.MeshStandardMaterial({ map: hillPhoto, roughness: 1, color: new THREE.Color(0.5, 0.55, 0.38) }));
    o.name = 'hills'; group.add(o);
  }
  // Inside the tunnel the sky's light falls away and the lamps take over, as the eye would adapt.
  const lamps = new THREE.AmbientLight(0xffdcae, 0); group.add(lamps);
  // Streets between pale fronts are never as dark as open shade: a little warm fill that follows the sun.
  const fill = new THREE.AmbientLight(0xffe6c8, 0); group.add(fill);
  let sun: SunLight | null = null;
  const [t0, t1] = ground.data.street!.tunnel;
  let inside = 0;
  return {
    group,
    update: (t, camera, scene) => {
      water.update(t);
      const tp = ground.locate(camera.position.x, camera.position.z);
      const deep = tp && Math.abs(tp.d) < 12 && camera.position.y < ground.poseAt(tp.s).y + 6 ? Math.min(1, Math.max(0, Math.min(tp.s - t0, t1 - tp.s) / 25 + 0.2)) : 0;
      inside += (deep - inside) * 0.15;
      scene.environmentIntensity = 1 - 0.72 * inside;
      lamps.intensity = LAMPLIGHT * inside;
      if (!sun) scene.traverse((o) => { if (o instanceof SunLight) sun = o; });
      if (sun) {
        const c = sun.color; // its position is the unit direction to the sun
        night.value = 1 - THREE.MathUtils.smoothstep(sun.position.y, 0.03, 0.2);
        bulbs.material.emissiveIntensity = night.value * 0.5;
        fill.intensity = FILL * sun.intensity * Math.max(c.r, c.g, c.b) * Math.max(0, sun.position.y) * (1 - 0.93 * inside);
      }
    },
  };
}
