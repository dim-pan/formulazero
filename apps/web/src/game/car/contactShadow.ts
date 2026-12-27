import * as THREE from 'three';

// Contact shadow: soft darkening under the floor and at each tyre patch (sky occlusion the shadow map
// misses). Lives in the car frame on the surface through the four tyre contact points, so it needs no
// ground queries (TrackGround.locate keeps a search hint the physics shares).

const NX = 9, NZ = 5; // grid vertices along and across the car
const LIFT = 0.006; // m above the contact surface; polygonOffset does the rest
const FLOOR_DARK = 0.62; // peak darkening under the floor (tuned by eye)
const TYRE_DARK = 0.8; // peak darkening at a loaded tyre's contact patch (tuned by eye)
const TYRE_AO = 0.6; // sky light lost at the bottom of a loaded tyre (tuned by eye)

const vert = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vLocal;
void main() {
  vLocal = position.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`;

const frag = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec4 uFloor; // centre x, half length, half width, strength
uniform vec4 uWheel[4]; // x, z, half length, half width
uniform vec4 uWheelK; // per-wheel strength
uniform float uSteer;
varying vec2 vLocal;
float roundedRect(vec2 p, vec2 h, float r) {
  vec2 q = abs(p) - h + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float tyrePatch(int i, float steer) {
  vec2 d = vLocal - uWheel[i].xy;
  float c = cos(steer), s = sin(steer);
  d = vec2(c * d.x - s * d.y, s * d.x + c * d.y) / uWheel[i].zw;
  float e = length(d);
  // Wide soft falloff plus a tight dark core along the contact line.
  return 0.55 * pow(1.0 - smoothstep(0.0, 1.0, e), 2.0) + 0.45 * (1.0 - smoothstep(0.0, 0.42, e));
}
void main() {
  #include <logdepthbuf_fragment>
  float df = roundedRect(vLocal - vec2(uFloor.x, 0.0), uFloor.yz, 0.3);
  float a = uFloor.w * pow(1.0 - smoothstep(-0.55, 0.3, df), 1.5);
  float keep = 1.0 - a;
  keep *= 1.0 - uWheelK.x * tyrePatch(0, uSteer);
  keep *= 1.0 - uWheelK.y * tyrePatch(1, uSteer);
  keep *= 1.0 - uWheelK.z * tyrePatch(2, 0.0);
  keep *= 1.0 - uWheelK.w * tyrePatch(3, 0.0);
  gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0 - keep);
}`;

export interface ContactShadow {
  mesh: THREE.Mesh;
  /**
   * Re-fit to the tyre contact points (car frame, order FL FR RL RR). `contact` is 0..1 per wheel,
   * `floor` 0..1 fades the floor shadow as the car lifts away.
   */
  update(points: THREE.Vector3[], contact: number[], floor: number, steer: number): void;
}

export function createContactShadow(xMin: number, xMax: number, halfWidth: number,
  floorBox: { x0: number; x1: number; halfWidth: number }, tyres: { x: number; z: number; halfLen: number; halfWidth: number }[]): ContactShadow {
  const pos = new Float32Array(NX * NZ * 3);
  const idx: number[] = [];
  for (let i = 0; i < NX - 1; i++) for (let j = 0; j < NZ - 1; j++) {
    const a = i * NZ + j;
    idx.push(a, a + 1, a + NZ, a + 1, a + NZ + 1, a + NZ);
  }
  const geo = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(pos, 3);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', attr);
  geo.setIndex(idx);
  const xs = Array.from({ length: NX }, (_, i) => xMin + ((xMax - xMin) * i) / (NX - 1));
  const zs = Array.from({ length: NZ }, (_, j) => -halfWidth + (2 * halfWidth * j) / (NZ - 1));
  for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++) {
    const k = (i * NZ + j) * 3;
    pos[k] = xs[i]; pos[k + 2] = zs[j];
  }
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3((xMin + xMax) / 2, 0, 0), Math.hypot((xMax - xMin) / 2, halfWidth) + 1);

  const uniforms = {
    uFloor: { value: new THREE.Vector4((floorBox.x0 + floorBox.x1) / 2, Math.abs(floorBox.x1 - floorBox.x0) / 2, floorBox.halfWidth, 0) },
    uWheel: { value: tyres.map((t) => new THREE.Vector4(t.x, t.z, t.halfLen, t.halfWidth)) },
    uWheelK: { value: new THREE.Vector4() },
    uSteer: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    vertexShader: vert, fragmentShader: frag, uniforms,
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'contactShadow';
  mesh.renderOrder = -1; // before other transparent things (spray, glass)

  return {
    mesh,
    update(p, contact, floor, steer) {
      // Height across each axle at z, then along the car between the axles (extrapolated past them).
      const across = (l: THREE.Vector3, r: THREE.Vector3, z: number) => l.y + ((r.y - l.y) * (z - l.z)) / (r.z - l.z);
      const xF = (p[0].x + p[1].x) / 2, xR = (p[2].x + p[3].x) / 2;
      for (let j = 0; j < NZ; j++) {
        const yF = across(p[0], p[1], zs[j]), yR = across(p[2], p[3], zs[j]);
        for (let i = 0; i < NX; i++) pos[(i * NZ + j) * 3 + 1] = yR + ((yF - yR) * (xs[i] - xR)) / (xF - xR) + LIFT;
      }
      attr.needsUpdate = true;
      uniforms.uFloor.value.w = FLOOR_DARK * floor;
      uniforms.uWheelK.value.set(TYRE_DARK * contact[0], TYRE_DARK * contact[1], TYRE_DARK * contact[2], TYRE_DARK * contact[3]);
      uniforms.uSteer.value = steer;
    },
  };
}

/**
 * Loaded tyre look: the lower tread is pushed out by `squash` and clipped back at the unloaded radius,
 * leaving a flat contact patch with a slight bulge either side. The bottom stays where the physics puts it.
 * The lower tyre also loses sky light near the road (contact occlusion) while loaded.
 * Uniforms: uDown (spin-frame unit vector toward the ground), uSquash (m).
 */
export function squashTyre(mat: THREE.MeshStandardMaterial, radius: number, rimR: number) {
  const u = { uDown: { value: new THREE.Vector2(0, -1) }, uSquash: { value: 0 } };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec2 uDown;\nuniform float uSquash;\nvarying float vTyreAO;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      {
        float low = dot(transformed.xy, uDown) / ${radius.toFixed(4)}; // 1 at the contact patch, -1 on top
        vTyreAO = 1.0 - (uSquash > 0.0 ? ${TYRE_AO.toFixed(2)} : 0.0) * smoothstep(0.35, 1.0, low);
        float rad = length(transformed.xy);
        vec2 dir = transformed.xy / max(rad, 1e-4);
        float c = dot(dir, uDown);
        float grow = uSquash * smoothstep(0.55, 1.0, c) * smoothstep(${(rimR + 0.03).toFixed(4)}, ${(radius - 0.04).toFixed(4)}, rad);
        transformed.xy += dir * grow;
        float over = dot(transformed.xy, uDown) - ${radius.toFixed(4)};
        if (over > 0.0) transformed.xy -= uDown * over;
        transformed.z *= 1.0 + 0.6 * grow / ${radius.toFixed(4)}; // sidewalls bulge a touch under load
      }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vTyreAO;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      reflectedLight.indirectDiffuse *= vTyreAO;
      reflectedLight.indirectSpecular *= vTyreAO;
      reflectedLight.directDiffuse *= mix(1.0, vTyreAO, 0.5);`);
  };
  mat.customProgramCacheKey = () => `tyreSquash${radius.toFixed(4)}`;
  return u;
}
