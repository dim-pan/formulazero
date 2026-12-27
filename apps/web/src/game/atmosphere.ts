import * as THREE from 'three';
import { BlendFunction, EffectComposer, EffectPass, RenderPass, SMAAEffect, ToneMappingEffect, ToneMappingMode, BloomEffect, Effect, HueSaturationEffect } from 'postprocessing';
import {
  AerialPerspectiveEffect, AtmosphereParameters, PrecomputedTexturesGenerator, PrecomputedTexturesLoader, type PrecomputedTextures, SkyMaterial, SunDirectionalLight, getSunDirectionECEF,
} from '@takram/three-atmosphere';
import { Ellipsoid, Geodetic, radians } from '@takram/three-geospatial';
import { DitheringEffect, LensFlareEffect } from '@takram/three-geospatial-effects';
import { SunLight } from 'three/examples/jsm/lights/SunLight.js';
import { gpu, graphics, msaaSamples, type AAMode } from './graphics';
import { HazeEffect } from './haze';

// World frame: +x east, +y up, +z south, metres from a geodetic origin near the start line.
/** Geodetic origin of the world frame; the first circuit's unless the track sets its own (setOrigin). */
export const ORIGIN = { lat: 45.6189632, lon: 9.2811729, height: 230 };
export const setOrigin = (o: { lat: number; lon: number; height: number }) => { Object.assign(ORIGIN, o); };
// Race-day afternoon in early September (15:00 local).
export const DEFAULT_DATE = new Date('2026-09-06T13:00:00Z');

export interface Atmosphere {
  /** Cascaded-shadow sun (three's SunLight); colour and direction come from the physical atmosphere. */
  sun: SunLight;
  bloom: BloomEffect;
  flare: LensFlareEffect;
  /** Low haze and light shafts (settings are live). */
  haze: HazeEffect;
  composer: EffectComposer;
  setDate(date: Date | number): void;
  follow(target?: THREE.Vector3): void;
  render(dt: number): void;
  /** Resolves once the sky, sun colour and ambient light exist; the scene renders black until then. */
  ready: Promise<void>;
  /** Where the sky tables came from: built on this GPU, or the library's pre-baked ones. */
  lutSource(): 'gpu' | 'baked';
  setAA(aa: AAMode): void;
  /** Drop the composer's frame and depth buffers so they are rebuilt on the next frame. */
  rebuildBuffers(): void;
  /** Bloom, lens flare and the haze's beams and rays on or off. */
  setEffects(on: boolean): void;
  /** Shadow map size per cascade. */
  setShadowRes(px: number): void;
  resize(w: number, h: number): void;
}

// Aerial perspective works in float32 ECEF km, where one ULP at Earth radius is ~0.5 m, so a pixel
// that close to the camera (cockpit bodywork) gives normalize(0) = NaN. Skip it below this range,
// where transmittance is ~1 and inscatter ~0 anyway.
export const AERIAL_MIN_DISTANCE = 5; // m
/** Shadow range, m: two cascades fitted to the view out to this distance (sharp near, coarser far). */
export const SHADOW_RANGE = 220;
/** Aerosol scattering relative to the default (clear) atmosphere. */
export const AEROSOL = 2.5;
/** Radiance cap before bloom: only the sun disc exceeds it, and uncapped its bloom washes out the road facing a low sun (by eye). */
export const BLOOM_MAX = 300;
/** Depth bias in metres along the light. three's bias is in shadow-depth units, and the cascades span 300-600 m,
 * so a fixed -0.0003 lifted shadows ~10 cm off their casters (tyres looked like they floated). */
export const SHADOW_BIAS_M = 0.02;
/** Shadow bias for a cascade depth range (far - near, m). */
export const shadowBias = (depthRange: number) => -SHADOW_BIAS_M / Math.max(depthRange, 1);
const INSCATTER_CALL = 'applyTransmittanceInscatter(positionECEF, shadowLength, radiance);';

export function guardNearInscatter(shader: string): string {
  if (!shader.includes(INSCATTER_CALL)) throw new Error('AerialPerspectiveEffect shader changed; re-check the near-camera guard');
  return shader.replace(INSCATTER_CALL, `if (length(viewPosition) > ${AERIAL_MIN_DISTANCE.toFixed(1)}) ${INSCATTER_CALL}`);
}

const DEPTH_READ = 'float depth = readDepthValue(depthBuffer, uv);';
class NearSafeAerialPerspectiveEffect extends AerialPerspectiveEffect {
  constructor(camera: THREE.Camera, reversed: boolean, atmosphere: AtmosphereParameters) {
    super(camera, {}, atmosphere);
    let fs = guardNearInscatter(this.getFragmentShader());
    // Reversed-Z stores 1 - standard depth; the effect expects standard depth.
    if (reversed) {
      if (!fs.includes(DEPTH_READ)) throw new Error('AerialPerspectiveEffect shader changed; re-check the depth read');
      fs = fs.replace(DEPTH_READ, 'float depth = 1.0 - readDepthValue(depthBuffer, uv);');
    }
    this.setFragmentShader(fs);
  }
}

// Guard for bloom: its mip chain spreads one NaN/Inf pixel over the whole frame (NaN fails every compare), and the sun's.
class SanitizeEffect extends Effect {
  constructor() {
    super('SanitizeEffect', `
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        bool ok = all(lessThan(abs(inputColor), vec4(65000.0)));
        vec3 c = ok ? inputColor.rgb : vec3(0.0);
        float peak = max(c.r, max(c.g, c.b));
        outputColor = vec4(peak > ${BLOOM_MAX.toFixed(1)} ? c * (${BLOOM_MAX.toFixed(1)} / peak) : c, ok ? inputColor.a : 1.0);
      }`, { blendFunction: BlendFunction.SET });
  }
}

export function worldToECEF(): THREE.Matrix4 {
  const origin = new Geodetic(radians(ORIGIN.lon), radians(ORIGIN.lat), ORIGIN.height).toECEF();
  const east = new THREE.Vector3();
  const north = new THREE.Vector3();
  const up = new THREE.Vector3();
  Ellipsoid.WGS84.getEastNorthUpVectors(origin, east, north, up);
  return new THREE.Matrix4().makeBasis(east, up, north.negate()).setPosition(origin);
}

/** Bloom, lens flare and shadow resolution follow the graphics options (phones default to the cheap ones). */
export function createAtmosphere(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): Atmosphere {
  const toECEF = worldToECEF();
  const originECEF = new THREE.Vector3().setFromMatrixPosition(toECEF);

  // Hazier than the clear-sky default so a low sun warms the whole sky (estimates, by eye); baked tables use the default.
  const air = new AtmosphereParameters();
  air.mieScattering.multiplyScalar(AEROSOL);
  air.mieExtinction.multiplyScalar(AEROSOL * 1.1); // dust absorbs a little too
  air.groundAlbedo.setScalar(0.25);
  const skyMaterial = new SkyMaterial();
  skyMaterial.uniforms.ATMOSPHERE.value = air.toUniform().value;
  skyMaterial.worldToECEFMatrix.copy(toECEF);
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), skyMaterial);
  sky.frustumCulled = false;
  sky.renderOrder = 1000; // draw last to save overdraw
  // The sky quad sits at the far plane, which is depth 0 under reversed-Z.
  if (renderer.capabilities.reversedDepthBuffer) skyMaterial.vertexShader = skyMaterial.vertexShader.replace('gl_Position = vec4(position.xy, 1.0, 1.0);', 'gl_Position = vec4(position.xy, 0.0, 1.0);');
  scene.add(sky);

  // Takram's sun light computes the sun's colour through the atmosphere; it is not added to the scene.
  // The scene light is three's SunLight, whose cascaded shadows follow the view, so shadows are drawn
  // across the whole visible range without moving a box around.
  const sunSource = new SunDirectionalLight({ distance: 1 }, air);
  sunSource.worldToECEFMatrix.copy(toECEF);
  const sun = new SunLight();
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(graphics.shadowRes); // per cascade
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = SHADOW_RANGE;
  sun.shadow.bias = shadowBias(SHADOW_RANGE);
  sun.shadow.normalBias = 0.04;
  sun.shadow.radius = 2;
  scene.add(sun);
  const syncSun = () => {
    sunSource.update();
    sun.position.subVectors(sunSource.position, sunSource.target.position).normalize();
    sun.color.copy(sunSource.color);
    sun.intensity = sunSource.intensity;
  };

  const aerial = new NearSafeAerialPerspectiveEffect(camera, renderer.capabilities.reversedDepthBuffer, air);
  aerial.worldToECEFMatrix.copy(toECEF);

  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
  composer.addPass(new RenderPass(scene, camera));
  const haze = new HazeEffect(camera, sun, { reversed: renderer.capabilities.reversedDepthBuffer, log: renderer.capabilities.logarithmicDepthBuffer });
  composer.addPass(new EffectPass(camera, aerial, haze, new SanitizeEffect()));
  // Convolution effects (bloom, flare, SMAA) each need their own pass.
  const bloom = new BloomEffect({ intensity: 0.6, luminanceThreshold: 0.9, luminanceSmoothing: 0.2, mipmapBlur: true });
  const flare = new LensFlareEffect();
  const bloomPass = new EffectPass(camera, bloom), flarePass = new EffectPass(camera, flare);
  composer.addPass(bloomPass);
  composer.addPass(flarePass);
  const setEffects = (on: boolean) => { bloomPass.enabled = flarePass.enabled = on; haze.full = on; };
  setEffects(graphics.effects);
  composer.addPass(new EffectPass(camera, new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL }) /* matches onboard footage contrast; AgX was too flat */,
    new HueSaturationEffect({ saturation: -0.22 }) /* Neutral runs saturated; pull back to broadcast-like colour */, new DitheringEffect()));
  // MSAA replaces SMAA when on. SMAA is the last pass, so it is removed (not disabled) to hand screen output back.
  const smaaPass = new EffectPass(camera, new SMAAEffect());
  const setAA = (aa: AAMode) => {
    composer.multisampling = msaaSamples(aa);
    const has = composer.passes.includes(smaaPass);
    if (aa === 'smaa' && !has) composer.addPass(smaaPass);
    if (aa !== 'smaa' && has) composer.removePass(smaaPass);
  };
  setAA(graphics.aa);

  // Sky tables (transmittance, scattering, irradiance). Built on the GPU in about a second on most machines, but
  // Direct3D (Windows) takes 30 s+ to compile those shaders, so it loads the library's pre-baked tables instead
  // (same default atmosphere, ~7.7 MB). ?lut=gpu|baked overrides for testing.
  // The sun light keeps `air`: its colour reads only radii and irradiance, which match the default.
  const useDefaultAir = () => {
    skyMaterial.uniforms.ATMOSPHERE.value = AtmosphereParameters.DEFAULT.toUniform().value;
    aerial.uniforms.get('ATMOSPHERE')!.value = AtmosphereParameters.DEFAULT.toUniform().value;
  };
  const useTables = (t: PrecomputedTextures) => {
    Object.assign(skyMaterial, t);
    Object.assign(aerial, t);
    sunSource.transmittanceTexture = t.transmittanceTexture;
  };
  let lutSource: 'gpu' | 'baked' = 'gpu';
  const loadBaked = () => new Promise<void>((resolve, reject) => {
    useDefaultAir();
    lutSource = 'baked';
    new PrecomputedTexturesLoader().setType(renderer)
      .load(`${import.meta.env.BASE_URL}atmosphere/`, (t) => { useTables(t); resolve(); }, undefined, reject);
  });
  // Baked tables that will not download (7 MB on slow links): build them here after all, however long it takes.
  const bakedOrGpu = () => loadBaked().catch((e: unknown) => {
    console.warn('[atmosphere] baked sky tables failed, building on the GPU', e);
    lutSource = 'gpu';
    const generator = new PrecomputedTexturesGenerator(renderer);
    useTables(generator.textures);
    return generator.update(AtmosphereParameters.DEFAULT).then(() => undefined); // the air loadBaked switched to
  });
  const buildOnGpu = () => {
    const generator = new PrecomputedTexturesGenerator(renderer);
    useTables(generator.textures);
    // A GPU that is still compiling after 15 s gets the baked tables instead.
    const slow = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('sky tables took over 15 s')), 15_000));
    return Promise.race([generator.update(air), slow]).then(() => undefined, (e: unknown) => {
      console.warn('[atmosphere] GPU sky tables failed, loading baked ones', e);
      return loadBaked();
    });
  };
  const lutParam = new URLSearchParams(location.search).get('lut');
  const tablesReady = (lutParam ? lutParam === 'baked' : gpu.d3d) ? bakedOrGpu() : buildOnGpu();

  // Sky-lit reflections and ambient: render the sky into a PMREM once textures exist.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), skyMaterial);
  envSky.frustumCulled = false;
  envScene.add(envSky);
  let envTarget: THREE.WebGLRenderTarget | null = null;
  const refreshEnv = () => {
    envTarget?.dispose();
    envTarget = pmrem.fromScene(envScene, 0, 0.1, 1000);
    scene.environment = envTarget.texture;
  };

  const sunDir = new THREE.Vector3();
  const setDate = (date: Date | number) => {
    getSunDirectionECEF(date, sunDir, originECEF);
    skyMaterial.sunDirection.copy(sunDir);
    sunSource.sunDirection.copy(sunDir);
    aerial.sunDirection.copy(sunDir);
    if (ready) refreshEnv();
  };
  let ready = false;
  // Drops the composer's frame buffers so they are rebuilt (used by the black-frame self-check).
  const rebuildBuffers = () => {
    const c = composer as unknown as { inputBuffer: THREE.WebGLRenderTarget; outputBuffer: THREE.WebGLRenderTarget; depthRenderTarget?: THREE.WebGLRenderTarget | null };
    c.inputBuffer.dispose();
    c.outputBuffer.dispose();
    c.depthRenderTarget?.dispose();
  };
  const whenReady = tablesReady.then(() => { ready = true; refreshEnv(); }).catch((e: unknown) => console.error(e));
  setDate(DEFAULT_DATE);

  return {
    sun,
    bloom,
    flare,
    haze,
    composer,
    setDate,
    follow() {
      syncSun(); // cascades fit themselves to the view camera; only colour and direction need updating
      // Rescale the bias to the near cascade's depth range from the last frame (it moves with the casters in view).
      const near = (sun.shadow as unknown as { _cameras?: THREE.OrthographicCamera[] })._cameras?.[0];
      if (near && near.far > near.near) sun.shadow.bias = shadowBias(near.far - near.near);
    },
    render(dt) { composer.render(dt); },
    ready: whenReady,
    lutSource: () => lutSource,
    setAA,
    rebuildBuffers,
    setEffects,
    setShadowRes(px) {
      sun.shadow.mapSize.setScalar(px);
      sun.shadow.map?.dispose();
      sun.shadow.map = null; // three rebuilds it at the new size
    },
    resize(w, h) { composer.setSize(w, h); },
  };
}
