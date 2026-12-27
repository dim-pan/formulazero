// Sunlit height fog with shadow-map beams near the camera and screen-space sun rays (HDR, before bloom).
import * as THREE from 'three';
import { BlendFunction, Effect } from 'postprocessing';

export interface HazeSettings {
  /** Extinction at the haze base, 1/m (visibility ~3/density). */
  density: number;
  /** Haze layer scale height, m. */
  height: number;
  /** Forward-scattering asymmetry, 0..0.9. */
  g: number;
  /** Bright rays streaming from the sun through gaps (screen-space, additive). */
  rays: number;
  /** Mist thickness within the shadow range relative to the far haze; this is where the beams show. */
  beam: number;
  /** Brightness of the sunlit mist (keeps the glow around the sun graded rather than clipped). */
  glow: number;
  /** Sky light in the haze relative to the sun's (tint and strength). */
  ambient: THREE.Color;
}

// Estimates, tuned by eye at golden hour and sunset.
export const HAZE_DEFAULT: HazeSettings = { density: 0.0004, height: 35, g: 0.7, rays: 0.5, beam: 6, glow: 0.35, ambient: new THREE.Color(0.008, 0.01, 0.016) };

const SAMPLES = 32;
const STEPS = 40;
const SKY_DIST = 6000; // m of haze along a ray; far geometry is capped to it too, so it never out-hazes the sky
const RAY_FADE = 300; // m: sun rays build up along the view ray, so they stay off the near road (estimate, by eye)

const fragment = /* glsl */ `
  uniform highp sampler2D hzDepth;
  uniform vec3 hzCam, hzRight, hzUp, hzFwd;
  uniform vec2 hzTan;
  uniform float hzNear, hzFar, hzBase;
  uniform vec3 hzSunDir, hzSun, hzAmbient;
  uniform vec2 hzSunUv;
  uniform float hzSunVis, hzDensity, hzFalloff, hzG, hzRays, hzFull;

  float hzStd(float d) {
    #ifdef HZ_REVERSED
    return 1.0 - d;
    #else
    return d;
    #endif
  }
  // View depth from the depth buffer (log depth is three's fallback without reversed-Z).
  float hzViewDepth(float raw) {
    #ifdef HZ_LOG
    return exp2(raw * log2(hzFar + 1.0)) - 1.0;
    #else
    float d = hzStd(raw);
    return hzNear * hzFar / (hzFar - (hzFar - hzNear) * d);
    #endif
  }
  uniform highp sampler2DShadow hzShadow;
  uniform mat4 hzShadowM[2];
  uniform vec4 hzShadowRect[2];
  uniform float hzShadowRange, hzShadowOn, hzBeam, hzGlow;
  // 1 where the sun reaches this world point (nearest cascade that covers it), from the scene's own shadow map.
  float hzSunLit(vec3 wp) {
    if (hzShadowOn < 0.5) return 1.0;
    for (int c = 0; c < 2; c++) {
      vec4 sc = hzShadowM[c] * vec4(wp, 1.0);
      vec4 r = hzShadowRect[c];
      if (sc.x > r.x && sc.x < r.z && sc.y > r.y && sc.y < r.w && sc.z > 0.0 && sc.z < 1.0) {
        #ifdef HZ_REVERSED
        return texture(hzShadow, vec3(sc.xy, sc.z + 0.0005));
        #else
        return texture(hzShadow, vec3(sc.xy, sc.z - 0.0005));
        #endif
      }
    }
    return 1.0;
  }
  float hzPhase(float mu, float g) {
    float g2 = g * g;
    return (1.0 - g2) / (12.566371 * pow(1.0 + g2 - 2.0 * g * mu, 1.5));
  }

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    vec2 ndc = uv * 2.0 - 1.0;
    vec3 dir = normalize(hzFwd + hzRight * ndc.x * hzTan.x + hzUp * ndc.y * hzTan.y);
    float raw = texture2D(hzDepth, uv).r;
    bool sky = hzStd(raw) >= 0.999999;
    float dist = sky ? ${SKY_DIST.toFixed(1)} : min(hzViewDepth(raw) / max(dot(dir, hzFwd), 1e-3), ${SKY_DIST.toFixed(1)});

    // Optical depth through density(y) = hzDensity * exp(-(y - hzBase) / H), integrated along the ray.
    float dy = dir.y * hzFalloff;
    float base = hzDensity * exp(-(hzCam.y - hzBase) * hzFalloff);
    float od = abs(dy) > 1e-5 ? base * (1.0 - exp(-dy * dist)) / dy : base * dist;
    float T = exp(-od);
    float mu = dot(dir, hzSunDir);
    float phase = mix(hzPhase(mu, 0.45), hzPhase(mu, hzG), 0.35); // broad body plus a tight forward lobe: a softer glow around the sun
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); // interleaved gradient noise

    // Near mist marched through the sun's shadow map so casters cut beams; skipped (plain mist) with effects off.
    vec3 sunIn = vec3(0.0);
    float marchEnd = hzFull > 0.5 ? min(dist, hzShadowRange) : 0.0;
    float tPrev = 0.0, Tacc = 1.0;
    if (marchEnd > 0.0) {
      for (int i = 0; i < ${STEPS}; i++) {
        float f = (float(i) + jitter) / float(${STEPS});
        float t = marchEnd * f * f; // denser steps near the camera
        float ds = t - tPrev;
        tPrev = t;
        vec3 wp = hzCam + dir * t;
        float rho = hzDensity * hzBeam * exp(-(wp.y - hzBase) * hzFalloff);
        sunIn += vec3(hzSunLit(wp) * rho * Tacc * ds);
        Tacc *= exp(-rho * ds);
      }
    }
    // The rest of the ray, analytically and fully lit (thinner: the near mist is where the beams show).
    float odNear = abs(dy) > 1e-5 ? base * (1.0 - exp(-dy * marchEnd)) / dy : base * marchEnd;
    float Trem = exp(-max(od - odNear, 0.0));
    sunIn += vec3(Tacc * (1.0 - Trem));
    T = Tacc * Trem;
    // Scaled so the glow around the sun stays below the tone curve's shoulder: a soft gradient, not a clipped plateau.
    vec3 inscatter = hzSun * hzGlow * phase * sunIn + hzAmbient * (1.0 - T);

    // Rays: open sky just around the sun streaming out past whatever blocks it (screen space, additive).
    float glow = 0.0;
    if (hzSunVis > 0.0) {
      vec2 toSun = hzSunUv - uv;
      vec2 aspect = vec2(hzTan.x / hzTan.y, 1.0);
      for (int i = 0; i < ${SAMPLES}; i++) {
        vec2 p = uv + toSun * ((float(i) + jitter) / float(${SAMPLES}));
        if (all(greaterThanEqual(p, vec2(0.0))) && all(lessThanEqual(p, vec2(1.0)))) {
          glow += step(0.999999, hzStd(texture2D(hzDepth, p).r)) * exp(-length((p - hzSunUv) * aspect) * 7.0);
        }
      }
      glow *= hzSunVis * (1.0 - smoothstep(0.0, 1.1, length(toSun * aspect))) / float(${SAMPLES});
    }
    vec3 rays = hzSun * hzRays * glow * (1.0 - exp(-dist / ${RAY_FADE.toFixed(1)}));
    outputColor = vec4(inputColor.rgb * T + inscatter + rays, inputColor.a);
  }
`;

export class HazeEffect extends Effect {
  settings: HazeSettings = { ...HAZE_DEFAULT, ambient: HAZE_DEFAULT.ambient.clone() };
  /** World y of the haze base (the track's lowest ground). */
  base = 0;
  /** Overall amount of mist and rays (time of day); scales density and rays together. */
  strength = 1;
  /** Beams from the shadow map and rays around the sun (about 3 ms at 1440p); off: plain mist only. */
  full = true;
  private sunUv = new THREE.Vector2();
  /** Cascaded sun shadows (three's SunLightShadow internals): atlas depth, per-cascade matrices and viewports. */
  private bindShadow() {
    const sh = this.sun.shadow as unknown as {
      map: THREE.WebGLRenderTarget | null; _matrices?: THREE.Matrix4[]; _viewports?: THREE.Vector4[]; _frameExtents?: THREE.Vector2; camera: { far: number };
    } | undefined;
    const u = this.uniforms;
    const tex = sh?.map?.depthTexture;
    const ok = !!(tex && tex.compareFunction !== null && sh?._matrices?.length === 2 && sh._viewports && sh._frameExtents);
    u.get('hzShadowOn')!.value = ok ? 1 : 0;
    if (sh && sh.camera.far > 0) u.get('hzShadowRange')!.value = sh.camera.far; // the cascades' range
    if (!ok) return;
    u.get('hzShadow')!.value = tex;
    const M = u.get('hzShadowM')!.value as THREE.Matrix4[], R = u.get('hzShadowRect')!.value as THREE.Vector4[];
    const fe = sh!._frameExtents!;
    for (let c = 0; c < 2; c++) {
      M[c].copy(sh!._matrices![c]);
      const v = sh!._viewports![c];
      // Atlas rect of this cascade in shadow uv (viewports are in map-size units, already inset).
      R[c].set(v.x / fe.x, v.y / fe.y, (v.x + v.z) / fe.x, (v.y + v.w) / fe.y);
    }
  }
  private v4 = new THREE.Vector4();

  constructor(private camera: THREE.PerspectiveCamera, private sun: { position: THREE.Vector3; color: THREE.Color; intensity: number; shadow?: unknown },
    depth: { reversed: boolean; log: boolean }) {
    const defines = new Map<string, string>();
    if (depth.reversed) defines.set('HZ_REVERSED', '1');
    else if (depth.log) defines.set('HZ_LOG', '1');
    super('HazeEffect', fragment, {
      blendFunction: BlendFunction.SET,
      defines,
      uniforms: new Map<string, THREE.Uniform>([
        ['hzDepth', new THREE.Uniform(null)], ['hzShadow', new THREE.Uniform(null)], ['hzShadowOn', new THREE.Uniform(0)],
        ['hzShadowM', new THREE.Uniform([new THREE.Matrix4(), new THREE.Matrix4()])],
        ['hzShadowRect', new THREE.Uniform([new THREE.Vector4(), new THREE.Vector4()])], ['hzShadowRange', new THREE.Uniform(200)], ['hzBeam', new THREE.Uniform(1)], ['hzGlow', new THREE.Uniform(1)],
        ['hzCam', new THREE.Uniform(new THREE.Vector3())], ['hzRight', new THREE.Uniform(new THREE.Vector3())],
        ['hzUp', new THREE.Uniform(new THREE.Vector3())], ['hzFwd', new THREE.Uniform(new THREE.Vector3())],
        ['hzTan', new THREE.Uniform(new THREE.Vector2())], ['hzNear', new THREE.Uniform(0.1)], ['hzFar', new THREE.Uniform(1000)],
        ['hzBase', new THREE.Uniform(0)], ['hzSunDir', new THREE.Uniform(new THREE.Vector3())], ['hzSun', new THREE.Uniform(new THREE.Vector3())],
        ['hzAmbient', new THREE.Uniform(new THREE.Vector3())], ['hzSunUv', new THREE.Uniform(new THREE.Vector2())],
        ['hzSunVis', new THREE.Uniform(0)], ['hzDensity', new THREE.Uniform(0)], ['hzFalloff', new THREE.Uniform(0)],
        ['hzG', new THREE.Uniform(0.7)], ['hzRays', new THREE.Uniform(0)], ['hzFull', new THREE.Uniform(1)],
      ]),
    });
  }

  override update(_renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget) {
    const u = this.uniforms, c = this.camera, s = this.settings;
    // The scene depth on the composer's input (the effect pass's own depth binding reads empty under reversed-Z).
    u.get('hzDepth')!.value = inputBuffer.depthTexture;
    this.bindShadow();
    c.updateMatrixWorld();
    const e = c.matrixWorld.elements;
    (u.get('hzCam')!.value as THREE.Vector3).setFromMatrixPosition(c.matrixWorld);
    (u.get('hzRight')!.value as THREE.Vector3).set(e[0], e[1], e[2]).normalize();
    (u.get('hzUp')!.value as THREE.Vector3).set(e[4], e[5], e[6]).normalize();
    (u.get('hzFwd')!.value as THREE.Vector3).set(-e[8], -e[9], -e[10]).normalize();
    const ty = Math.tan(THREE.MathUtils.degToRad(c.fov) / 2) / c.zoom;
    (u.get('hzTan')!.value as THREE.Vector2).set(ty * c.aspect, ty);
    u.get('hzNear')!.value = c.near;
    u.get('hzFar')!.value = c.far;
    u.get('hzBase')!.value = this.base;
    const sunDir = (u.get('hzSunDir')!.value as THREE.Vector3).copy(this.sun.position).normalize();
    // Sun illuminance (scene units): the haze scatters it with the HG phase, so it is physically matched to lit surfaces.
    const E = this.sun.intensity;
    (u.get('hzSun')!.value as THREE.Vector3).set(this.sun.color.r * E, this.sun.color.g * E, this.sun.color.b * E);
    (u.get('hzAmbient')!.value as THREE.Vector3).set(s.ambient.r * E, s.ambient.g * E, s.ambient.b * E);
    u.get('hzDensity')!.value = s.density * this.strength;
    u.get('hzFalloff')!.value = 1 / s.height;
    u.get('hzG')!.value = s.g;
    u.get('hzRays')!.value = s.rays * this.strength;
    u.get('hzBeam')!.value = s.beam;
    u.get('hzGlow')!.value = s.glow;
    // Sun on screen: its direction through the view and projection (w = 0, a point at infinity).
    this.v4.set(sunDir.x, sunDir.y, sunDir.z, 0).applyMatrix4(c.matrixWorldInverse).applyMatrix4(c.projectionMatrix);
    let vis = 0;
    if (this.v4.w > 0) {
      this.sunUv.set(this.v4.x / this.v4.w * 0.5 + 0.5, this.v4.y / this.v4.w * 0.5 + 0.5);
      const off = Math.max(Math.abs(this.sunUv.x - 0.5), Math.abs(this.sunUv.y - 0.5)) - 0.5; // > 0 off screen
      vis = 1 - THREE.MathUtils.smoothstep(off, 0, 0.35);
    }
    (u.get('hzSunUv')!.value as THREE.Vector2).copy(this.sunUv);
    u.get('hzSunVis')!.value = this.full ? vis : 0;
    u.get('hzFull')!.value = this.full ? 1 : 0;
  }
}
