// Park woodland: procedural tree meshes near the camera, baked multi-angle impostors beyond, with a
// dithered crossfade between them. Positions come from trees.bin (satellite canopy mask), falling back
// to the OSM woodland points in track.json.
import * as THREE from 'three';
import { RetryTextureLoader } from '../../game/assets';
import { fetchBytes } from '@fz/sim/track/fetchRetry';
import { guarded } from '../../game/frameStage';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { sceneryOf } from '../community';
import type { TrackGround } from '@fz/sim/track/ground';
import { SPECIES, buildTree, type TreeGeometry } from './treeGen';

const VARIANTS = 2; // per species
const NEAR = 120; // m, impostors beyond this
const FULL = 40; // m, full-detail meshes inside this, lite meshes out to NEAR
const FULL_BAND = 10; // m
const BAND = 20; // m, crossfade width
const SHADOW_R = 35; // m, trees within this cast detailed leaf shadows
const PROXY_R = 220; // m, beyond SHADOW_R out to this range trees cast through cheap crown proxies (matches the sun's shadow range)
const CELL = 32; // m, spatial grid for the near-set search
const AZIMUTHS = 16; // impostor views around each tree
const FRAME_W = 128, FRAME_H = 192; // px per impostor view
const SHADOW_LAYER = 5;

interface World { renderer: THREE.WebGLRenderer; scene: THREE.Scene; atmosphere: { sun: THREE.Light & { shadow: THREE.LightShadow } } }

interface Trees {
  n: number;
  x: Float32Array; y: Float32Array; z: Float32Array;
  variant: Uint8Array; scale: Float32Array; yaw: Float32Array; tint: Float32Array; // tint: rgb per tree
}

export interface TreePositions { x: number[]; z: number[]; sp: number[]; size: number[]; rot: number[]; tint: number[] }

/** trees.bin: 8 bytes per tree, int16 x and z in dm, then species, size, rotation and tint bytes. */
export function parseTreesBin(buf: ArrayBuffer): TreePositions {
  const out: TreePositions = { x: [], z: [], sp: [], size: [], rot: [], tint: [] };
  const v = new DataView(buf);
  for (let o = 0; o + 8 <= v.byteLength; o += 8) {
    out.x.push(v.getInt16(o, true) / 10); out.z.push(v.getInt16(o + 2, true) / 10);
    out.sp.push(v.getUint8(o + 4)); out.size.push(v.getUint8(o + 5)); out.rot.push(v.getUint8(o + 6)); out.tint.push(v.getUint8(o + 7));
  }
  return out;
}

async function loadPositions(ground: TrackGround): Promise<TreePositions> {
  const own = sceneryOf(ground.data.id);
  if (own) return own.scenery.trees;
  try {
    return parseTreesBin(await fetchBytes(`${import.meta.env.BASE_URL}track/${ground.data.id}/trees.bin`));
  } catch {
    const out: TreePositions = { x: [], z: [], sp: [], size: [], rot: [], tint: [] };
    const t = ground.data.trees;
    for (let k = 0; k < t.length / 2; k++) {
      out.x.push(t[k * 2]); out.z.push(t[k * 2 + 1]);
      out.sp.push(k % SPECIES.length); out.size.push((k * 97) % 256); out.rot.push((k * 61) % 256); out.tint.push((k * 31) % 256);
    }
    return out;
  }
}

function prepare(ground: TrackGround, p: TreePositions): Trees {
  const n = p.x.length;
  const t: Trees = {
    n, x: new Float32Array(p.x), z: new Float32Array(p.z), y: new Float32Array(n), variant: new Uint8Array(n),
    scale: new Float32Array(n), yaw: new Float32Array(n), tint: new Float32Array(n * 3),
  };
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    t.y[i] = ground.height(t.x[i], t.z[i]) - 0.15;
    t.variant[i] = p.sp[i] * VARIANTS + (p.rot[i] & 1);
    // Trees 0.75-1.25 of the species height; understory varies more.
    t.scale[i] = p.sp[i] === 5 ? 0.55 + (p.size[i] / 255) * 0.8 : 0.75 + (p.size[i] / 255) * 0.5;
    if (ground.data.street) t.scale[i] = p.size[i] / 200; // measured height over the species height
    const leaf = ground.data.street ? [0.62, 0.583, 0.62] : [1, 1, 1]; // darker evergreen leaves by the sea
    t.yaw[i] = (p.rot[i] / 256) * Math.PI * 2;
    // Small hue and brightness spread per tree; a few already turning in early September.
    const h = p.tint[i] / 255;
    c.setRGB(0.88 + 0.24 * h, 0.9 + 0.16 * ((h * 7) % 1), 0.85 + 0.2 * ((h * 13) % 1));
    if (h > 0.94) c.setRGB(1.35, 1.1, 0.6);
    const st = SPECIES[p.sp[i]].tint;
    t.tint[i * 3] = c.r * st[0] * leaf[0]; t.tint[i * 3 + 1] = c.g * st[1] * leaf[1]; t.tint[i * 3 + 2] = c.b * st[2] * leaf[2];
  }
  return t;
}

function loadTexture(url: string, srgb: boolean, renderer: THREE.WebGLRenderer): Promise<THREE.Texture> {
  return new RetryTextureLoader().loadAsync(url).then((tex) => {
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return tex;
  });
}

// Interleaved gradient noise, shared by both LODs so their dithers are exact complements.
const DITHER = 'float treeDither() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); }';

// Log depth written per vertex instead of per fragment: exact for camera-facing quads and close enough
// for small leaf cards, and it keeps early depth rejection working through the foliage overdraw.
const LOG_DEPTH_VERTEX = `#include <logdepthbuf_vertex>
  #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
    gl_Position.z = (log2(1.0 + gl_Position.w) * uLogFC - 1.0) * gl_Position.w;
  #endif`;

// Wind: a slow bend that grows with height above the trunk base, scaled by gusts that roll across the park
// (neighbours move together), plus a faint flutter on leaf cards. Pure vertex maths: no extra draws or passes.
// The same bend is applied to near meshes, their leaf shadows and the impostors, so LODs line up.
const WIND = /* glsl */ `
  const vec2 WIND_DIR = vec2(0.8, 0.6);
  vec2 windBend(vec2 base, float h) {
    float ph = dot(base, WIND_DIR) * 0.03 - uTime * 0.65;
    float gust = 0.6 + 0.4 * sin(ph) * sin(ph * 0.41 + 1.7); // 0.2..1, travelling downwind
    float sway = 0.7 + 0.3 * sin(uTime * 1.6 + dot(base, vec2(0.37, 0.23)));
    float lean = max(h, 0.0) * max(h, 0.0) * 0.0009 * gust * sway; // ~0.3-0.35 m at the top of a 20 m tree
    return WIND_DIR * lean + vec2(-WIND_DIR.y, WIND_DIR.x) * lean * 0.35 * sin(uTime * 1.1 + base.x * 0.21);
  }
  vec3 windFlutter(vec3 p, vec2 base) {
    float ph = uTime * 7.0 + dot(p, vec3(3.1, 2.3, 1.7));
    float g = 0.6 + 0.4 * sin(dot(base, WIND_DIR) * 0.03 - uTime * 0.65);
    return vec3(sin(ph), sin(ph * 1.3) * 0.5, cos(ph * 0.9)) * 0.035 * g;
  }`;

/** World-space wind displacement for an instanced tree vertex, replacing three's project_vertex. */
const windProject = (flutter: boolean) => /* glsl */ `
  vec4 windBase = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vec4 windWorld = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
  windWorld.xz += windBend(windBase.xz, windWorld.y - windBase.y);
  ${flutter ? 'windWorld.xyz += windFlutter(transformed, windBase.xz) * smoothstep(1.0, 4.0, windWorld.y - windBase.y);' : ''}
  vec4 mvPosition = viewMatrix * windWorld;
  gl_Position = projectionMatrix * mvPosition;`;

// Leaves and bark have almost no gloss; grazing Fresnel on backlit cards otherwise reads as white.
const NO_SPECULAR = '#include <lights_physical_fragment>\nmaterial.specularColor = vec3(0.0); material.specularColorBlended = vec3(0.0); material.specularF90 = 0.0;';

const fadeUniforms = { uNear: { value: NEAR }, uBand: { value: BAND }, uTime: { value: 0 }, uLogFC: { value: 1 } };
const NEVER: [number, number] = [-2, -1]; // fade band that is always complete

/**
 * Mesh LOD materials. Each level draws where lo <= dither < hi; lo rises across its fade-in band and hi
 * falls across its fade-out band, so neighbouring levels are exact complements with no gap or overlap.
 */
function nearMaterial(map: THREE.Texture, leaves: boolean, fadeIn: [number, number], fadeOut: [number, number]): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    map, roughness: leaves ? 0.92 : 1, metalness: 0, vertexColors: true,
    alphaTest: leaves ? 0.5 : 0, side: leaves ? THREE.DoubleSide : THREE.FrontSide,
  });
  const uFade = { value: new THREE.Vector4(...fadeIn, ...fadeOut) };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, fadeUniforms, { uFade });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime, uLogFC; uniform vec4 uFade;\nvarying vec2 vDraw;\n${WIND}`)
      .replace('#include <logdepthbuf_vertex>', LOG_DEPTH_VERTEX)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 treeBase = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float camD = distance(treeBase.xz, cameraPosition.xz);
        vDraw = vec2(1.0 - smoothstep(uFade.x, uFade.y, camD), 1.0 - smoothstep(uFade.z, uFade.w, camD));`)
      .replace('#include <project_vertex>', windProject(leaves));
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <logdepthbuf_fragment>', '')
      .replace('#include <lights_physical_fragment>', NO_SPECULAR)
      .replace('#include <common>', `#include <common>\nvarying vec2 vDraw;\n${DITHER}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        float dth = treeDither(); if (dth < vDraw.x || dth >= vDraw.y) discard;`)
      // Leaf normals point out of the crown on both faces, so skip the back-face flip.
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''));
  };
  m.customProgramCacheKey = () => (leaves ? 'tree-leaves' : 'tree-bark');
  return m;
}

/** Bake every variant from AZIMUTHS directions into albedo and normal atlases (rows = variants). */
function bakeImpostors(renderer: THREE.WebGLRenderer, geos: TreeGeometry[], barkTex: THREE.Texture, leafTex: THREE.Texture) {
  const W = AZIMUTHS * FRAME_W, H = geos.length * FRAME_H;
  const mk = (type: THREE.TextureDataType) => {
    const rt = new THREE.WebGLRenderTarget(W, H, { type, depthBuffer: true, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    rt.texture.colorSpace = THREE.NoColorSpace;
    return rt;
  };
  const albedo = mk(THREE.HalfFloatType), normal = mk(THREE.UnsignedByteType);
  const albedoMats = [barkTex, leafTex].map((map) => new THREE.ShaderMaterial({
    uniforms: { map: { value: map } },
    vertexColors: true,
    vertexShader: 'varying vec2 vUv; varying vec3 vAo; void main() { vUv = uv; vAo = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    // Linear albedo; transparent texels stay black so mip averages can be un-premultiplied.
    fragmentShader: `uniform sampler2D map; uniform vec3 tint; varying vec2 vUv; varying vec3 vAo;
      void main() { vec4 c = texture2D(map, vUv); if (c.a < 0.5) discard; gl_FragColor = vec4(c.rgb * vAo, 1.0); }`,
    side: THREE.DoubleSide,
  }));
  const normalMats = [barkTex, leafTex].map((map) => new THREE.ShaderMaterial({
    uniforms: { map: { value: map } },
    vertexShader: 'varying vec2 vUv; varying vec3 vN; void main() { vUv = uv; vN = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D map; varying vec2 vUv; varying vec3 vN;
      void main() { if (texture2D(map, vUv).a < 0.5) discard; gl_FragColor = vec4(normalize(vN) * 0.5 + 0.5, 1.0); }`,
    side: THREE.DoubleSide,
  }));
  const scene = new THREE.Scene();
  const bark = new THREE.Mesh(), leaves = new THREE.Mesh();
  scene.add(bark, leaves);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  const frames: THREE.Vector4[] = []; // per variant: frame width, height (m), 0, 0
  const prevTarget = renderer.getRenderTarget();
  const prevClear = renderer.getClearColor(new THREE.Color()), prevAlpha = renderer.getClearAlpha();
  renderer.setClearColor(0x000000, 0);
  for (const [rt, mats] of [[albedo, albedoMats], [normal, normalMats]] as const) {
    rt.scissorTest = false;
    rt.viewport.set(0, 0, W, H);
    renderer.setRenderTarget(rt);
    renderer.clear();
    rt.scissorTest = true;
    geos.forEach((g, v) => {
      const fw = Math.max(2 * g.radius * 1.15, (g.height * 1.04 * FRAME_W) / FRAME_H);
      const fh = (fw * FRAME_H) / FRAME_W;
      if (rt === albedo) frames.push(new THREE.Vector4(fw, fh, 0, 0));
      bark.geometry = g.bark; leaves.geometry = g.leaves;
      bark.material = mats[0]; leaves.material = mats[1];
      cam.left = -fw / 2; cam.right = fw / 2; cam.top = fh; cam.bottom = 0;
      cam.updateProjectionMatrix();
      for (let a = 0; a < AZIMUTHS; a++) {
        const th = (a / AZIMUTHS) * Math.PI * 2;
        cam.position.set(Math.cos(th) * 100, 0, Math.sin(th) * 100);
        cam.lookAt(0, 0, 0);
        const x = a * FRAME_W, y = H - (v + 1) * FRAME_H; // viewport origin is bottom-left
        rt.viewport.set(x, y, FRAME_W, FRAME_H);
        rt.scissor.set(x, y, FRAME_W, FRAME_H);
        renderer.setRenderTarget(rt); // picks up the target's viewport and scissor
        renderer.render(scene, cam);
      }
    });
  }
  albedo.scissorTest = normal.scissorTest = false;
  renderer.setRenderTarget(prevTarget);
  renderer.setClearColor(prevClear, prevAlpha);
  [...albedoMats, ...normalMats].forEach((m) => m.dispose());
  return { albedo, normal, frames };
}

function impostorMesh(t: Trees, atlas: ReturnType<typeof bakeImpostors>): THREE.Mesh<THREE.InstancedBufferGeometry> {
  const quad = new THREE.PlaneGeometry(1, 1);
  quad.translate(0, 0.5, 0);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.getAttribute('position'));
  geo.setAttribute('uv', quad.getAttribute('uv'));
  geo.setAttribute('normal', quad.getAttribute('normal'));
  // Filled front to back by sortImpostors().
  geo.setAttribute('iPos', new THREE.InstancedBufferAttribute(new Float32Array(t.n * 3), 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('iData', new THREE.InstancedBufferAttribute(new Float32Array(t.n * 4), 4).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('iTint', new THREE.InstancedBufferAttribute(new Float32Array(t.n * 3), 3).setUsage(THREE.DynamicDrawUsage));
  geo.instanceCount = t.n;

  const nv = atlas.frames.length;
  const m = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, fadeUniforms, {
      uAlbedo: { value: atlas.albedo.texture }, uNormalAtlas: { value: atlas.normal.texture }, uFrames: { value: atlas.frames },
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uNear, uBand, uLogFC, uTime; uniform vec4 uFrames[${nv}];
        ${WIND}
        attribute vec3 iPos; attribute vec4 iData; attribute vec3 iTint;
        varying vec2 vA0, vA1; varying float vBlend, vYaw, vFarFade; varying vec3 vTint;`)
      .replace('#include <begin_vertex>', `
        vec2 toCam = cameraPosition.xz - iPos.xz;
        float dist = length(toCam);
        vec2 d = toCam / max(dist, 1e-3);
        vFarFade = smoothstep(uNear - uBand, uNear, dist);
        int v = int(iData.x + 0.5);
        vec2 fs = uFrames[v].xy * iData.y * (vFarFade > 0.0 ? 1.0 : 0.0);
        vec3 right = vec3(d.y, 0.0, -d.x);
        vec3 transformed = iPos + right * position.x * fs.x + vec3(0.0, position.y * fs.y, 0.0);
        transformed.xz += windBend(iPos.xz, position.y * fs.y); // same bend as the near meshes: no pop at the hand-off
        // View direction in the tree's own frame picks the two nearest baked azimuths.
        float c = cos(iData.z), s = sin(iData.z);
        vec2 dl = vec2(c * d.x - s * d.y, s * d.x + c * d.y);
        float f = fract(atan(dl.y, dl.x) / 6.2831853) * ${AZIMUTHS}.0;
        float k0 = floor(f), k1 = mod(k0 + 1.0, ${AZIMUTHS}.0);
        vBlend = f - k0;
        vec2 cell = vec2(1.0 / ${AZIMUTHS}.0, 1.0 / ${nv}.0);
        vec2 q = vec2(position.x + 0.5, position.y);
        float row = ${nv}.0 - 1.0 - float(v);
        vA0 = (vec2(k0, row) + q) * cell;
        vA1 = (vec2(k1, row) + q) * cell;
        vYaw = iData.z; vTint = iTint;`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
      .replace('#include <logdepthbuf_vertex>', LOG_DEPTH_VERTEX);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <logdepthbuf_fragment>', '')
      .replace('#include <lights_physical_fragment>', NO_SPECULAR)
      .replace('#include <common>', `#include <common>
        uniform sampler2D uAlbedo, uNormalAtlas;
        varying vec2 vA0, vA1; varying float vBlend, vYaw, vFarFade; varying vec3 vTint;
        ${DITHER}`)
      .replace('#include <map_fragment>', `
        vec4 ac = mix(texture2D(uAlbedo, vA0), texture2D(uAlbedo, vA1), vBlend);
        if (ac.a < 0.4 || treeDither() < 1.0 - vFarFade) discard;
        diffuseColor.rgb *= ac.rgb / ac.a * vTint;`)
      .replace('#include <normal_fragment_begin>', `
        vec4 nc = mix(texture2D(uNormalAtlas, vA0), texture2D(uNormalAtlas, vA1), vBlend);
        vec3 nl = normalize(nc.rgb / max(nc.a, 1e-3) * 2.0 - 1.0);
        float cy = cos(vYaw), sy = sin(vYaw);
        vec3 nw = vec3(cy * nl.x + sy * nl.z, nl.y, -sy * nl.x + cy * nl.z);
        vec3 normal = normalize((viewMatrix * vec4(nw, 0.0)).xyz);
        vec3 nonPerturbedNormal = normal;
        float faceDirection = 1.0;`);
  };
  m.customProgramCacheKey = () => 'tree-impostor';
  const mesh = new THREE.Mesh(geo, m);
  mesh.frustumCulled = false;
  mesh.name = 'tree-impostors';
  return mesh;
}

export interface TreeStats { near: number; shadow: number; far: number }

/** Builds the woodland, adds it to the scene and keeps the near set current on every render. */
export async function createTrees(ground: TrackGround, world: World): Promise<{ group: THREE.Group; stats: TreeStats }> {
  const { renderer, scene } = world;
  const base = `${import.meta.env.BASE_URL}textures/trees/`;
  const [positions, barkTex, leafTex] = await Promise.all([
    loadPositions(ground), loadTexture(`${base}bark.jpg`, true, renderer), loadTexture(`${base}leaves.webp`, true, renderer),
  ]);
  barkTex.wrapS = barkTex.wrapT = THREE.RepeatWrapping;
  const t = prepare(ground, positions);

  const geos: TreeGeometry[] = [];
  const lite: TreeGeometry[] = [];
  SPECIES.forEach((sp) => {
    for (let v = 0; v < VARIANTS; v++) { geos.push(buildTree(sp, v + 1)); lite.push(buildTree(sp, v + 1, true)); }
  });
  const atlas = bakeImpostors(renderer, geos, barkTex, leafTex);

  const group = new THREE.Group();
  group.name = 'trees';
  const impostors = impostorMesh(t, atlas);
  impostors.renderOrder = 2; // after the near meshes that hide most of it
  group.add(impostors);

  // Near meshes (visible, no shadow) and shadow-only casters on their own layer.
  const fullIn = NEVER, fullOut: [number, number] = [FULL - FULL_BAND / 2, FULL + FULL_BAND / 2];
  const liteIn = fullOut, liteOut: [number, number] = [NEAR - BAND, NEAR];
  const barkMat = nearMaterial(barkTex, false, fullIn, fullOut), leafMat = nearMaterial(leafTex, true, fullIn, fullOut);
  const liteBarkMat = nearMaterial(barkTex, false, liteIn, liteOut), liteLeafMat = nearMaterial(leafTex, true, liteIn, liteOut);
  const shadowBarkMat = nearMaterial(barkTex, false, NEVER, [1e5, 2e5]), shadowLeafMat = nearMaterial(leafTex, true, NEVER, [1e5, 2e5]);
  const depthMat = new THREE.MeshDepthMaterial({ map: leafTex, alphaTest: 0.5, side: THREE.DoubleSide });
  // Leaf shadows move with the leaves (dappled light shifting on the track); bark shadows stay put.
  depthMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = fadeUniforms.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\n${WIND}`)
      .replace('#include <project_vertex>', windProject(true));
  };
  depthMat.customProgramCacheKey = () => 'tree-leaf-depth-wind';
  world.atmosphere.sun.shadow.camera.layers.enable(SHADOW_LAYER);
  const cap = 1500;
  const mk = (g: THREE.BufferGeometry, mat: THREE.Material, capacity: number, shadow: boolean) => {
    const m = new THREE.InstancedMesh(g, mat, capacity);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.count = 0;
    m.frustumCulled = false;
    if (shadow) { m.layers.set(SHADOW_LAYER); m.castShadow = true; }
    m.renderOrder = 1;
    group.add(m);
    return m;
  };
  const coloured = (m: THREE.InstancedMesh) => {
    m.setColorAt(0, new THREE.Color()); // allocates instanceColor
    m.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    return m;
  };
  const speciesOf = geos.map((_, v) => Math.floor(v / VARIANTS));
  const near = geos.map((g, v) => {
    const sp = SPECIES[Math.floor(v / VARIANTS)];
    // Shadows use the lite meshes: the silhouette is the same and it halves the shadow pass.
    const shadowLeaves = mk(lite[v].leaves, shadowLeafMat, 300, true);
    shadowLeaves.customDepthMaterial = depthMat;
    return {
      sp,
      bark: mk(g.bark, barkMat, 300, false), leaves: coloured(mk(g.leaves, leafMat, 300, false)),
      liteBark: mk(lite[v].bark, liteBarkMat, cap, false), liteLeaves: coloured(mk(lite[v].leaves, liteLeafMat, cap, false)),
      shadowBark: mk(lite[v].bark, shadowBarkMat, 300, true), shadowLeaves,
    };
  });

  // Crown proxies for distant tree shadows: each species' crown silhouette as a lathe, plus its trunk.
  // About 200 triangles a tree, so hundreds can cast every frame without the leaf cards.
  const proxyMat = new THREE.MeshBasicMaterial();
  const proxies = SPECIES.map((sp) => {
    const prof: THREE.Vector2[] = [];
    for (let k = 0; k <= 10; k++) {
      const tt = k / 10;
      prof.push(new THREE.Vector2(Math.max(0.05, sp.crownR * sp.shape(tt)), sp.height * (sp.bole + (1 - sp.bole) * tt)));
    }
    const crown = new THREE.LatheGeometry(prof, 12);
    const trunk = new THREE.CylinderGeometry(sp.trunkR * 0.8, sp.trunkR, sp.height * sp.bole + 0.5, 6);
    trunk.translate(0, (sp.height * sp.bole + 0.5) / 2, 0);
    const geo = mergeGeometries([crown.toNonIndexed(), trunk.toNonIndexed()]);
    const m = new THREE.InstancedMesh(geo, proxyMat, 4000);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.count = 0;
    m.frustumCulled = false;
    m.layers.set(SHADOW_LAYER);
    m.castShadow = true;
    group.add(m);
    return m;
  });

  // Spatial grid of tree indices.
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < t.n; i++) { minX = Math.min(minX, t.x[i]); maxX = Math.max(maxX, t.x[i]); minZ = Math.min(minZ, t.z[i]); maxZ = Math.max(maxZ, t.z[i]); }
  const gnx = Math.ceil((maxX - minX) / CELL) + 1, gnz = Math.ceil((maxZ - minZ) / CELL) + 1;
  const cellStart = new Uint32Array(gnx * gnz + 1);
  const cellOf = (i: number) => Math.floor((t.z[i] - minZ) / CELL) * gnx + Math.floor((t.x[i] - minX) / CELL);
  for (let i = 0; i < t.n; i++) cellStart[cellOf(i) + 1]++;
  for (let c = 0; c < gnx * gnz; c++) cellStart[c + 1] += cellStart[c];
  const order = new Uint32Array(t.n), fill = cellStart.slice(0, -1);
  for (let i = 0; i < t.n; i++) order[fill[cellOf(i)]++] = i;

  // Front-to-back order by grid cell, refreshed as the camera moves, so early-z rejects hidden layers.
  const cellIds = Array.from({ length: gnx * gnz }, (_, c) => c);
  const cellD = new Float32Array(gnx * gnz);
  let sortX = Infinity, sortZ = Infinity;
  const sortImpostors = (cx: number, cz: number) => {
    sortX = cx; sortZ = cz;
    for (let c = 0; c < gnx * gnz; c++) {
      cellD[c] = Math.hypot(minX + ((c % gnx) + 0.5) * CELL - cx, minZ + (Math.floor(c / gnx) + 0.5) * CELL - cz);
    }
    cellIds.sort((a, b) => cellD[a] - cellD[b]);
    const g = impostors.geometry;
    const P = g.getAttribute('iPos') as THREE.InstancedBufferAttribute, D = g.getAttribute('iData') as THREE.InstancedBufferAttribute;
    const C = g.getAttribute('iTint') as THREE.InstancedBufferAttribute;
    const pa = P.array as Float32Array, da = D.array as Float32Array, ca = C.array as Float32Array;
    let o = 0;
    for (const c of cellIds) for (let k = cellStart[c]; k < cellStart[c + 1]; k++) {
      const i = order[k];
      pa[o * 3] = t.x[i]; pa[o * 3 + 1] = t.y[i]; pa[o * 3 + 2] = t.z[i];
      da[o * 4] = t.variant[i]; da[o * 4 + 1] = t.scale[i]; da[o * 4 + 2] = t.yaw[i];
      ca[o * 3] = t.tint[i * 3]; ca[o * 3 + 1] = t.tint[i * 3 + 1]; ca[o * 3 + 2] = t.tint[i * 3 + 2];
      o++;
    }
    P.needsUpdate = D.needsUpdate = C.needsUpdate = true;
  };

  const stats: TreeStats = { near: 0, shadow: 0, far: t.n };
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), sphere = new THREE.Sphere();
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3(), col = new THREE.Color();
  const up = new THREE.Vector3(0, 1, 0);
  const t0 = performance.now();
  const R = NEAR + 2;

  const picked = new Uint32Array(8000), pickedD = new Float32Array(t.n);
  const update = (camera: THREE.Camera) => {
    fadeUniforms.uTime.value = (performance.now() - t0) / 1000;
    fadeUniforms.uLogFC.value = 2 / Math.log2((camera as THREE.PerspectiveCamera).far + 1);
    if (Math.hypot(camera.position.x - sortX, camera.position.z - sortZ) > 40) sortImpostors(camera.position.x, camera.position.z);
    pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(pv);
    for (const n of near) n.bark.count = n.leaves.count = n.liteBark.count = n.liteLeaves.count = n.shadowBark.count = n.shadowLeaves.count = 0;
    stats.near = stats.shadow = 0;
    const cx = camera.position.x, cz = camera.position.z;
    const c0 = Math.max(0, Math.floor((cx - R - minX) / CELL)), c1 = Math.min(gnx - 1, Math.floor((cx + R - minX) / CELL));
    const r0 = Math.max(0, Math.floor((cz - R - minZ) / CELL)), r1 = Math.min(gnz - 1, Math.floor((cz + R - minZ) / CELL));
    // Gather, then fill front to back so early-z rejects hidden leaf cards.
    let m = 0;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const cell = r * gnx + c;
      for (let k = cellStart[cell]; k < cellStart[cell + 1]; k++) {
        const i = order[k];
        const dx = t.x[i] - cx, dz = t.z[i] - cz, d2 = dx * dx + dz * dz;
        if (d2 <= R * R && m < picked.length) { picked[m] = i; pickedD[i] = d2; m++; }
      }
    }
    const list = picked.subarray(0, m).sort((a, b) => pickedD[a] - pickedD[b]);
    {
      for (const i of list) {
        const d2 = pickedD[i];
        const n = near[t.variant[i]];
        const s = t.scale[i];
        q.setFromAxisAngle(up, t.yaw[i]);
        pos.set(t.x[i], t.y[i], t.z[i]);
        scl.set(s, s, s);
        mtx.compose(pos, q, scl);
        if (d2 < SHADOW_R * SHADOW_R && n.shadowBark.count < 300) {
          n.shadowBark.setMatrixAt(n.shadowBark.count++, mtx);
          n.shadowLeaves.setMatrixAt(n.shadowLeaves.count++, mtx);
          stats.shadow++;
        }
        sphere.center.set(t.x[i], t.y[i] + n.sp.height * s * 0.55, t.z[i]);
        sphere.radius = Math.max(n.sp.height * 0.55, n.sp.crownR) * s;
        if (!frustum.intersectsSphere(sphere)) continue;
        col.fromArray(t.tint, i * 3);
        const fd = FULL + FULL_BAND / 2;
        if (d2 < fd * fd && n.bark.count < 300) {
          n.bark.setMatrixAt(n.bark.count, mtx); n.leaves.setMatrixAt(n.leaves.count, mtx); n.leaves.setColorAt(n.leaves.count, col);
          n.bark.count++; n.leaves.count++;
        }
        const ld = FULL - FULL_BAND / 2;
        if (d2 > ld * ld && n.liteBark.count < cap) {
          n.liteBark.setMatrixAt(n.liteBark.count, mtx); n.liteLeaves.setMatrixAt(n.liteLeaves.count, mtx); n.liteLeaves.setColorAt(n.liteLeaves.count, col);
          n.liteBark.count++; n.liteLeaves.count++;
        }
        stats.near++;
      }
    }
    // Distant shadow casters: every tree from SHADOW_R out to PROXY_R, as crown proxies.
    for (const p of proxies) p.count = 0;
    {
      const pr0 = Math.max(0, Math.floor((cz - PROXY_R - minZ) / CELL)), pr1 = Math.min(gnz - 1, Math.floor((cz + PROXY_R - minZ) / CELL));
      const pc0 = Math.max(0, Math.floor((cx - PROXY_R - minX) / CELL)), pc1 = Math.min(gnx - 1, Math.floor((cx + PROXY_R - minX) / CELL));
      for (let r = pr0; r <= pr1; r++) for (let c = pc0; c <= pc1; c++) {
        const cell = r * gnx + c;
        for (let k = cellStart[cell]; k < cellStart[cell + 1]; k++) {
          const i = order[k];
          const dx = t.x[i] - cx, dz = t.z[i] - cz, d2 = dx * dx + dz * dz;
          if (d2 < SHADOW_R * SHADOW_R || d2 > PROXY_R * PROXY_R) continue;
          const p = proxies[speciesOf[t.variant[i]]];
          if (p.count >= 4000) continue;
          const s = t.scale[i];
          q.setFromAxisAngle(up, t.yaw[i]);
          mtx.compose(pos.set(t.x[i], t.y[i], t.z[i]), q, scl.set(s, s, s));
          p.setMatrixAt(p.count++, mtx);
        }
      }
      for (const p of proxies) { p.visible = p.count > 0; if (p.visible) p.instanceMatrix.needsUpdate = true; }
    }
    for (const n of near) for (const m of [n.bark, n.leaves, n.liteBark, n.liteLeaves, n.shadowBark, n.shadowLeaves]) {
      m.visible = m.count > 0; // empty meshes still cost a draw call each
      if (!m.visible) continue;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  };

  // Refresh the near set once per frame, before the shadow and main passes, for the main camera only.
  const prev = scene.onBeforeRender;
  scene.onBeforeRender = (...args) => {
    prev.apply(scene, args);
    const camera = args[2];
    if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) guarded('render:trees', () => update(camera));
  };
  scene.add(group);
  return { group, stats };
}
