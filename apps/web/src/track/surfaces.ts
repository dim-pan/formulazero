// Physically based ground materials from fal Patina scans (scripts/pack-surfaces.py).
// Textures are sampled by world position in metres, so every surface is continuous across the
// ribbon and terrain. Two rotated samples blended by low-frequency noise hide tiling, and a
// distance-faded normal map gives grain without shimmer.
import * as THREE from 'three';
import { RetryTextureLoader } from '../game/assets';
import manifest from './surfaces.json';

export type SurfaceName = keyof typeof manifest;
const VERSION = Object.values(manifest).map((m) => m.meanLum).join('-').replace(/\./g, '');

export interface DrapeOptions {
  image: THREE.Texture;
  rect: THREE.Vector4; // x0, z0, width, depth of the aerial image in world metres
  gain: [number, number, number];
  saturation: number;
  near: number; // m: full scanned detail inside this
  far: number; // m: only the aerial image beyond this
  /** Share of the ground scan's own colour up close (default 0.5). */
  scan?: number;
}

export interface SurfaceOptions {
  /** uv-mapped overlay: 'lines' blends painted lines by alpha, 'tint' multiplies stripe colours. */
  mask?: { texture: THREE.Texture; mode: 'lines' | 'tint' };
  drape?: DrapeOptions;
  normalStrength?: number;
  side?: THREE.Side;
  /** Road only: per-sample wear texture (see wear.ts) over a lap of this length (m); uv is (across, s / 8). */
  wear?: { texture: THREE.Texture; length: number };
  /** Height map relief: cavity shading, plus parallax occlusion within pomRange m when pomDepth (m) > 0. */
  relief?: { pomDepth: number; pomRange: number; cavity: number };
  /** Ribbon only: per-vertex aEdge (m to a gravel boundary) and aLip (spill strips) attributes. */
  edges?: boolean;
}

const loader = new RetryTextureLoader();
const cache = new Map<string, THREE.Texture>();
function tex(path: string, srgb: boolean, renderer: THREE.WebGLRenderer): THREE.Texture {
  const hit = cache.get(path);
  if (hit) return hit;
  // Version tag from the manifest so a re-pack is never served from the browser cache.
  const t = loader.load(`${import.meta.env.BASE_URL}textures/surfaces/${path}?v=${VERSION}`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  cache.set(path, t);
  return t;
}

/** A surface's packed map (albedo is sRGB), shared with the surface materials. */
export const surfaceTexture = (name: SurfaceName, map: 'albedo' | 'normal' | 'rough' | 'height', renderer: THREE.WebGLRenderer) =>
  tex(`${name}_${map}.webp`, map === 'albedo', renderer);
export const surfaceInfo = (name: SurfaceName) => manifest[name];

let white: THREE.DataTexture | null = null;
function whiteTexture(): THREE.Texture {
  if (!white) {
    white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    white.needsUpdate = true;
  }
  return white;
}

const GLSL_HELPERS = /* glsl */ `
  varying vec3 vSurfPos;
  varying vec3 vSurfNormal;
  uniform sampler2D surfAlbedo;
  uniform sampler2D surfNormalMap;
  uniform sampler2D surfRoughMap;
  uniform float surfTile;
  uniform float surfMeanLum;
  uniform float surfMeanRough;
  uniform float surfRoughness;
  uniform float surfNormalStrength;
  uniform int surfMaskMode;
  uniform sampler2D surfImage;
  uniform vec4 surfImageRect;
  uniform vec3 surfImageGain;
  uniform float surfImageSat;
  uniform vec2 surfDrapeRange;
  uniform int surfDrape;
  uniform float surfDrapeScan;
  uniform sampler2D surfWear;
  uniform float surfLapLength;
  uniform sampler2D surfHeightMap;
  uniform vec3 surfRelief; // pom depth m, pom range m, cavity strength
  #ifdef SURF_EDGES
  varying vec4 vSurfEdge;
  varying float vSurfLip;
  #endif

  float surfHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float surfNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(surfHash(i), surfHash(i + vec2(1, 0)), u.x), mix(surfHash(i + vec2(0, 1)), surfHash(i + vec2(1, 1)), u.x), u.y);
  }
  const float SURF_ROT = 1.13;
  vec2 surfUv1(vec2 w) { return w / surfTile; }
  vec2 surfUv2(vec2 w) { float c = cos(SURF_ROT), s = sin(SURF_ROT); return mat2(c, -s, s, c) * w / (surfTile * 1.71) + 0.37; }
  float surfBlend(vec2 w) { return smoothstep(0.3, 0.7, surfNoise(w * 0.045)); }
  vec4 surfSample(sampler2D t, vec2 w) { return mix(texture2D(t, surfUv1(w)), texture2D(t, surfUv2(w)), surfBlend(w)); }
  float surfHeight(vec2 w) { return surfSample(surfHeightMap, w).r; }
  mat2 surfRot() { float c = cos(SURF_ROT), s = sin(SURF_ROT); return mat2(c, -s, s, c); }
  // Explicit gradients: implicit ones are undefined inside the data-dependent loop below. The tiling blend
  // varies over tens of metres, so it is fixed per pixel and only blend zones pay for both samples.
  float surfHeightGrad(vec2 w, vec2 gx, vec2 gy, float blend) {
    float a = blend < 0.98 ? textureGrad(surfHeightMap, surfUv1(w), gx / surfTile, gy / surfTile).r : 0.0;
    if (blend <= 0.02) return a;
    mat2 R = surfRot();
    float k2 = 1.0 / (surfTile * 1.71);
    float b = textureGrad(surfHeightMap, surfUv2(w), R * gx * k2, R * gy * k2).r;
    return mix(a, b, blend);
  }
  // Parallax occlusion in world xz: march the view ray down through the height field (1 = top of the stones).
  vec2 surfParallax(vec2 w, vec3 V, float depth, vec2 gx, vec2 gy) {
    float vy = max(V.y, 0.15);
    vec2 delta = -V.xz / vy * depth;
    float steps = mix(6.0, 16.0, 1.0 - vy);
    float layer = 1.0 / steps, cur = 0.0;
    float blend = surfBlend(w);
    vec2 p = w, dp = delta * layer;
    float d = 1.0 - surfHeightGrad(p, gx, gy, blend), prevD = d;
    for (int k = 0; k < 16; k++) {
      if (cur >= d || float(k) >= steps) break;
      prevD = d - cur;
      p += dp; cur += layer;
      d = 1.0 - surfHeightGrad(p, gx, gy, blend);
    }
    float after = d - cur, before = prevD;
    float t = clamp(before / max(before - after, 1e-4), 0.0, 1.0);
    return mix(p - dp, p, t); // linear refine between the last two layers
  }
`;

export function surfaceMaterial(name: SurfaceName, renderer: THREE.WebGLRenderer, opts: SurfaceOptions = {}): THREE.MeshStandardMaterial {
  const m = manifest[name];
  const mat = new THREE.MeshStandardMaterial({
    map: opts.mask?.texture ?? whiteTexture(), // also provides vMapUv for the overlay
    roughness: 1,
    metalness: 0,
    side: opts.side ?? THREE.FrontSide,
  });
  const d = opts.drape;
  // Live: x = parallax depth, y = parallax range (0 turns it off), z = cavity strength.
  const relief = new THREE.Vector3(opts.relief?.pomDepth ?? 0, opts.relief?.pomRange ?? 0, opts.relief?.cavity ?? 0);
  mat.userData.relief = relief;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      surfAlbedo: { value: tex(`${name}_albedo.webp`, true, renderer) },
      surfNormalMap: { value: tex(`${name}_normal.webp`, false, renderer) },
      surfRoughMap: { value: tex(`${name}_rough.webp`, false, renderer) },
      surfTile: { value: m.tile },
      surfMeanLum: { value: m.meanLum },
      surfMeanRough: { value: m.meanRough },
      surfRoughness: { value: m.roughness },
      surfNormalStrength: { value: opts.normalStrength ?? 1 },
      surfMaskMode: { value: opts.mask ? (opts.mask.mode === 'lines' ? 1 : 2) : 0 },
      surfImage: { value: d?.image ?? whiteTexture() },
      surfImageRect: { value: d?.rect ?? new THREE.Vector4(0, 0, 1, 1) },
      surfImageGain: { value: new THREE.Vector3(...(d?.gain ?? [1, 1, 1])) },
      surfImageSat: { value: d?.saturation ?? 1 },
      surfDrapeRange: { value: new THREE.Vector2(d?.near ?? 0, d?.far ?? 1) },
      surfDrape: { value: d ? 1 : 0 },
      surfDrapeScan: { value: d?.scan ?? 0.5 },
      surfWear: { value: opts.wear?.texture ?? whiteTexture() },
      surfLapLength: { value: opts.wear?.length ?? 1 },
      surfHeightMap: { value: opts.relief ? tex(`${name}_height.webp`, false, renderer) : whiteTexture() },
      surfRelief: { value: relief },
    });
    if (opts.wear) sh.defines = { ...sh.defines, SURF_WEAR: '' };
    if (opts.relief) sh.defines = { ...sh.defines, SURF_RELIEF: '' };
    if (opts.relief?.pomDepth) sh.defines = { ...sh.defines, SURF_POM: '' };
    if (opts.edges) sh.defines = { ...sh.defines, SURF_EDGES: '' };
    if (name === 'gravel') sh.defines = { ...sh.defines, SURF_GRAVEL: '' };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vSurfPos;
        varying vec3 vSurfNormal;
        #ifdef SURF_EDGES
        attribute vec4 aEdge;
        attribute float aLip;
        varying vec4 vSurfEdge;
        varying float vSurfLip;
        #endif`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vSurfPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vSurfNormal = normalize(mat3(modelMatrix) * objectNormal);
        #ifdef SURF_EDGES
        vSurfEdge = aEdge;
        vSurfLip = aLip;
        #endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL_HELPERS}`)
      .replace('#include <map_fragment>', /* glsl */ `
        vec2 sw = vSurfPos.xz;
        float camDist = distance(vSurfPos, cameraPosition);
        float surfEdgeM = 99.0, surfLipT = 0.0;
        #ifdef SURF_EDGES
        surfEdgeM = min(min(vSurfEdge.x, vSurfEdge.y), min(vSurfEdge.z, vSurfEdge.w));
        if (vSurfLip > 0.5) {
          // Spill strip past a gravel bed: ragged outer edge, stones thinning out onto the neighbour.
          surfLipT = clamp(vSurfLip - 1.0, 0.0, 1.0);
          if (surfLipT > 0.3 + 0.7 * surfNoise(sw * 7.0) * surfNoise(sw * 2.3 + 5.0) * 1.6) discard;
        }
        #endif
        #ifdef SURF_POM
        {
          vec2 gx = dFdx(sw), gy = dFdy(sw);
          float pomFade = surfRelief.y > 0.0 ? 1.0 - smoothstep(surfRelief.y * 0.6, surfRelief.y, camDist) : 0.0;
          if (pomFade > 0.0) sw = surfParallax(sw, normalize(cameraPosition - vSurfPos), surfRelief.x * pomFade * (1.0 - surfLipT), gx, gy);
        }
        #endif
        vec2 surfW = sw; // shared with the roughness and normal chunks below
        vec3 scan = surfSample(surfAlbedo, sw).rgb;
        #ifdef SURF_RELIEF
        float surfH = surfHeight(sw);
        // Cavity: gaps between stones and blades hold shadow, strongest up close where they resolve.
        scan *= mix(1.0, smoothstep(0.0, 0.75, surfH) * 0.75 + 0.25, surfRelief.z * (1.0 - 0.6 * smoothstep(20.0, 120.0, camDist)));
        #endif
        #ifdef SURF_WEAR
        scan *= mix(0.96, 1.04, surfNoise(sw * 0.021)); // the road's variation comes from the racing line instead
        #else
        scan *= mix(0.86, 1.12, surfNoise(sw * 0.021)); // large-scale wear and patchiness
        #endif
        vec4 overlay = texture2D(map, vMapUv);
        vec3 col = scan;
        #if defined(SURF_EDGES) && !defined(SURF_GRAVEL)
        // Dust and grit kicked out of a neighbouring gravel bed.
        float grit = (1.0 - smoothstep(0.0, 1.2, surfEdgeM)) * (0.5 + 0.5 * surfNoise(sw * 3.0));
        col = mix(col, vec3(0.30, 0.27, 0.21), 0.45 * grit);
        #endif
        if (surfMaskMode == 1) col = mix(scan, vec3(0.78) * (0.85 + 0.15 * scan / max(surfMeanLum, 1e-3)), overlay.a);
        else if (surfMaskMode == 2) col = overlay.rgb * scan / max(surfMeanLum, 1e-3) * 0.62;
        if (surfDrape == 1) {
          vec3 aerial = texture2D(surfImage, (sw - surfImageRect.xy) / surfImageRect.zw).rgb;
          float aLum = dot(aerial, vec3(0.2126, 0.7152, 0.0722));
          aerial = max(mix(vec3(aLum), aerial, surfImageSat), 0.0) * surfImageGain;
          float detail = dot(col, vec3(0.2126, 0.7152, 0.0722)) / max(surfMeanLum, 1e-3);
          float nearW = 1.0 - smoothstep(surfDrapeRange.x, surfDrapeRange.y, camDist);
          // Up close: the scan, pulled halfway to the aerial image's local colour (with the scan's
          // detail on top). Far away: the aerial image alone.
          vec3 nearCol = mix(aerial * mix(1.0, detail, 0.85), col, surfDrapeScan);
          col = mix(aerial, nearCol, nearW);
        }
        float wearRough = 0.0;
        #ifdef SURF_WEAR
        {
          // Lap position and offset across the road from the ribbon uv: row 0 line/skid/dirt, row 1 corner/half width.
          float lapU = vMapUv.y * 8.0 / surfLapLength;
          vec4 W = texture2D(surfWear, vec2(lapU, 0.25));
          vec4 W2 = texture2D(surfWear, vec2(lapU, 0.75));
          float sM = vMapUv.y * 8.0, halfW = W2.g * 8.0;
          float across = vMapUv.x * 2.0 - 1.0, xM = across * halfW;
          float line = W.r * 2.0 - 1.0;
          float dl = across - line;
          float far = smoothstep(30.0, 90.0, camDist); // fine marks average out with distance
          float near = 1.0 - smoothstep(10.0, 28.0, camDist); // grain-sized marks only up close
          float pxM = max(length(fwidth(sw)), 1e-4); // metres per pixel here
          const vec3 LUM = vec3(0.2126, 0.7152, 0.0722);

          // Everything below hangs off the racing line, in metres across the road.
          float lineM = line * halfW, dM = xM - lineM;
          float near2 = 1.0 - smoothstep(8.0, 35.0, camDist); // centimetre detail only where it can resolve
          // Rubber laid by the field: centred on the two wheel tracks (about 1.6 m apart), wider through corners.
          float spread = 0.3 + 0.25 * W2.r;
          float wheelTracks = exp(-pow((abs(dM) - 0.8) / spread, 2.0));
          float band = exp(-pow(dM / (1.2 + spread), 2.0));
          float onLine = 0.65 * wheelTracks + 0.35 * band;
          // Fine striations along the direction of travel: 2.5 cm lanes, each a slightly different shade.
          float lf = sM * 0.08, li = floor(dM * 40.0);
          float lanes = mix(surfHash(vec2(li, floor(lf))), surfHash(vec2(li, floor(lf) + 1.0)), smoothstep(0.0, 1.0, fract(lf)));
          float rubber = onLine * (0.45 + 0.55 * W.g) * mix(1.0, 0.6 + 0.8 * lanes, near2);
          // Skid marks: single tyre-width streaks by each wheel track, in braking zones, darkening toward the corner.
          float skid = 0.0;
          float pw = max(fwidth(xM), 1e-4);
          for (int k = 0; k < 2; k++) {
            float side = k == 0 ? -1.0 : 1.0;
            float cS = floor(sM / 23.0), tS = fract(sM / 23.0);
            vec2 id = vec2(cS, side * 7.0);
            float h1 = surfHash(id), h2 = surfHash(id + 0.31), h3 = surfHash(id + 0.67);
            float centre = lineM + side * 0.8 + (h2 - 0.5) * 0.3; // stays on the tarmac with the line's 1.05 m edge margin
            float cov = smoothstep(-pw, pw, 0.15 - abs(xM - centre));
            float along = smoothstep(h3 * 0.5, h3 * 0.5 + 0.25, tS) * (1.0 - smoothstep(0.9, 1.0, tS)) * (0.4 + 0.6 * tS);
            float grain = mix(1.0, 0.65 + 0.35 * surfHash(vec2(floor((xM - centre) * 60.0), cS)), near2);
            skid += step(h1, W.g * 0.85) * cov * along * grain;
          }
          skid = mix(skid, 0.1 * W.g * wheelTracks, far);
          // Off the line the binder oxidises and collects dust: lighter and greyer, most at the edges.
          float offLine = 1.0 - clamp(onLine * 1.5, 0.0, 1.0);
          float edgeBand = smoothstep(0.8, 0.97, abs(across));
          float lum = dot(col, LUM);
          col = mix(col, vec3(lum) * 1.12, 0.25 * offLine + 0.2 * edgeBand);
          col *= 1.0 - 0.2 * rubber - 0.35 * skid;
          wearRough = -0.15 * rubber - 0.12 * skid + 0.05 * offLine; // the line is polished, its edges dull

          // Marbles: rubber crumbs thrown just off the line through corners, in clumps.
          float marbleAmt = W2.r * smoothstep(1.6, 2.4, abs(dM)) * smoothstep(0.35, 0.7, surfNoise(sw * 0.25 + 31.0));
          float marble = step(1.0 - 0.15 * marbleAmt, surfHash(floor(sw * 45.0) + 13.0)) * near;
          col *= 1.0 - 0.5 * marble - 0.04 * marbleAmt * far;
          wearRough += 0.15 * marble;

          // Rubber smeared over the white lines where the line runs to the edge in corners.
          float smear = W2.r * overlay.a * smoothstep(0.45, 0.8, surfNoise(vec2(sM * 0.6, across * 25.0))) * smoothstep(2.5, 1.0, abs(dM));
          col = mix(col, col * 0.35, 0.5 * smear);

          // Dirt: dust and loose stones dragged on from the run-off, thickest at the edge.
          float edge = max(smoothstep(-0.45, -1.0, across) * W.b, smoothstep(0.45, 1.0, across) * W.a);
          float dust = edge * mix(0.6, 1.0, surfNoise(sw * 0.7));
          // Stones only where gravel sheds (edge > ~0.25), faded out before they get smaller than a pixel.
          float stones = step(1.0 - 0.4 * smoothstep(0.25, 1.0, edge), surfHash(floor(sw * 40.0))) * (1.0 - smoothstep(8.0, 25.0, camDist));
          vec3 dirtCol = vec3(0.34, 0.31, 0.25); // near the gravel scan's tone
          col = mix(col, dirtCol * (0.75 + 0.5 * surfHash(floor(sw * 40.0) + 7.0)), clamp(dust * 0.4 + stones * 0.8, 0.0, 0.9));
          wearRough += 0.1 * dust;
        }
        #endif
        diffuseColor.rgb *= col;`)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        float roughnessFactor = clamp(surfRoughness + (surfSample(surfRoughMap, surfW).g - surfMeanRough) * 0.6 + wearRough, 0.05, 1.0);`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        {
          vec2 w = surfW;
          vec3 n1 = texture2D(surfNormalMap, surfUv1(w)).xyz * 2.0 - 1.0;
          vec3 n2 = texture2D(surfNormalMap, surfUv2(w)).xyz * 2.0 - 1.0;
          float c = cos(-SURF_ROT), s = sin(-SURF_ROT);
          n2.xy = mat2(c, -s, s, c) * n2.xy; // undo the second sample's rotation
          vec3 nt = normalize(mix(n1, n2, surfBlend(w)));
          float fade = surfNormalStrength * (1.0 - smoothstep(25.0, 140.0, distance(vSurfPos, cameraPosition)));
          nt.xy *= fade;
          vec3 N = normalize(vSurfNormal);
          vec3 T = normalize(vec3(1.0, 0.0, 0.0) - N * N.x);
          vec3 B = cross(T, N);
          vec3 nw = normalize(T * nt.x + B * nt.y + N * max(nt.z, 0.2));
          normal = normalize((viewMatrix * vec4(nw, 0.0)).xyz);
        }`);
  };
  mat.customProgramCacheKey = () =>
    `surface-${name}-${opts.mask?.mode ?? 'none'}-${d ? 'drape' : 'nodrape'}-${opts.wear ? 'wear' : ''}-${opts.relief ? (opts.relief.pomDepth ? 'pom' : 'cav') : ''}-${opts.edges ? 'edges' : ''}`;
  return mat;
}
