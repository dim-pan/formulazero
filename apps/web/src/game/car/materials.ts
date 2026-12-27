// Car materials. Scanned fabrics and carbon come from fal Patina (scripts/pack-car-materials.py) and are
// mapped triplanar in object space, so the procedural meshes need no UVs.
import * as THREE from 'three';
import { RetryTextureLoader } from '../assets';
import { LIVERIES, type Livery } from './liveries';

const loader = new RetryTextureLoader();
const base = `${import.meta.env.BASE_URL}textures/car/`;
function tex(name: string, srgb: boolean, onLoad?: (t: THREE.Texture) => void): THREE.Texture {
  const t = loader.load(`${base}${name}.webp?v=2`, onLoad);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Tiling texture for UV-mapped parts (sleeves). */
function repeatTex(name: string, u: number, v: number): THREE.Texture {
  const t = tex(name, false).clone();
  t.repeat.set(u, v);
  t.needsUpdate = true;
  return t;
}

/** Triplanar albedo/normal/roughness from a scanned set, tile in metres, in the mesh's object space. */
function triplanar(mat: THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial, name: string, tile: number, normalScale = 1, tint = new THREE.Color(1, 1, 1)) {
  const albedo = tex(`${name}_albedo`, true);
  const normal = tex(`${name}_normal`, false);
  const rough = tex(`${name}_rough`, false);
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      tpAlbedo: { value: albedo }, tpNormal: { value: normal }, tpRough: { value: rough },
      tpTile: { value: tile }, tpNormalScale: { value: normalScale }, tpTint: { value: tint },
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTpPos;\nvarying vec3 vTpNormal;\nvarying vec3 vTpM0;\nvarying vec3 vTpM1;\nvarying vec3 vTpM2;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTpPos = position;\nvTpNormal = normal;\nvTpM0 = normalMatrix[0];\nvTpM1 = normalMatrix[1];\nvTpM2 = normalMatrix[2];');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vTpPos; varying vec3 vTpNormal; varying vec3 vTpM0; varying vec3 vTpM1; varying vec3 vTpM2;
        uniform sampler2D tpAlbedo; uniform sampler2D tpNormal; uniform sampler2D tpRough;
        uniform float tpTile; uniform float tpNormalScale; uniform vec3 tpTint;
        vec3 tpW() { vec3 w = pow(abs(normalize(vTpNormal)), vec3(4.0)); return w / (w.x + w.y + w.z); }
        vec4 tpSample(sampler2D t) {
          vec3 w = tpW(); vec3 p = vTpPos / tpTile;
          return texture2D(t, p.zy) * w.x + texture2D(t, p.xz) * w.y + texture2D(t, p.xy) * w.z;
        }`)
      .replace('#include <map_fragment>', 'diffuseColor.rgb *= tpSample(tpAlbedo).rgb * tpTint;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * (0.55 + 0.9 * tpSample(tpRough).g);')
      .replace('#include <normal_fragment_maps>', `{
          vec3 w = tpW(); vec3 p = vTpPos / tpTile;
          vec3 nx = texture2D(tpNormal, p.zy).xyz * 2.0 - 1.0;
          vec3 ny = texture2D(tpNormal, p.xz).xyz * 2.0 - 1.0;
          vec3 nz = texture2D(tpNormal, p.xy).xyz * 2.0 - 1.0;
          vec3 n0 = normalize(vTpNormal);
          // Whiteout blend: detail normals swizzled into object space per projection axis.
          vec3 bx = vec3(0.0, nx.y, nx.x) * tpNormalScale;
          vec3 by = vec3(ny.x, 0.0, ny.y) * tpNormalScale;
          vec3 bz = vec3(nz.x, nz.y, 0.0) * tpNormalScale;
          vec3 nObj = normalize(n0 + bx * w.x + by * w.y + bz * w.z);
          normal = normalize(mat3(vTpM0, vTpM1, vTpM2) * nObj);
          #ifdef FLIP_SIDED
            normal = -normal;
          #endif
        }`);
  };
  mat.customProgramCacheKey = () => `tp-${name}`;
  return mat;
}

/** Livery: fal-designed artwork projected from the side (x, y) and from above (x, z) in car coordinates. */
function livery(mat: THREE.MeshPhysicalMaterial, art: { value: THREE.Texture }) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.lvArt = art;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLvPos;\nvarying vec3 vLvNormal;')
      // Body geometry is built in car coordinates, so object space is car space.
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLvPos = position;\nvLvNormal = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D lvArt; varying vec3 vLvPos; varying vec3 vLvNormal;`)
      .replace('#include <map_fragment>', `{
          // Car spans x -2.4..3.1 m (rear to nose) and y -0.27..0.75 m; the art runs nose (left) to tail.
          vec2 side = vec2((3.1 - vLvPos.x) / 5.5, (vLvPos.y + 0.27) / 1.02);
          vec2 top = vec2((3.1 - vLvPos.x) / 5.5, 0.38 + abs(vLvPos.z) / 5.0); // mirrored, calmer band
          float wy = smoothstep(0.2, 0.6, abs(normalize(vLvNormal).y)); // sloped upper surfaces count as top
          vec3 topArt = mix(vec3(0.045, 0.05, 0.055), texture2D(lvArt, top).rgb, 0.35); // darker top, colour on the flanks
          vec3 art = mix(pow(texture2D(lvArt, side).rgb, vec3(1.35)) * 1.15, topArt, wy); // deeper mid-tones
          // Faces looking along the car (nose, tail): a side projection smears there, so plain graphite.
          art = mix(art, vec3(0.05, 0.055, 0.06), smoothstep(0.55, 0.85, abs(normalize(vLvNormal).x)) * (1.0 - wy));
          diffuseColor.rgb *= art * 0.85;
        }`);
  };
  mat.customProgramCacheKey = () => 'livery';
  return mat;
}

function liveryArt(l: Livery, onLoad?: (t: THREE.Texture) => void): THREE.Texture {
  const art = tex(l.art, true, onLoad);
  art.wrapS = art.wrapT = THREE.ClampToEdgeWrapping;
  return art;
}

/** Plain graphite until a livery is picked (a multiplayer car waits for its grid slot). */
function blankArt(): THREE.Texture {
  const t = new THREE.DataTexture(new Uint8Array([46, 48, 52, 255]), 1, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** `l`: the livery, or null to leave the car graphite until applyLivery picks one. */
export function createMaterials(l: Livery | null = LIVERIES[0]) {
  const art = { value: l ? liveryArt(l) : blankArt() };
  const trim = l ?? LIVERIES[0];
  const carbon = triplanar(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.05, clearcoat: 0.9, clearcoatRoughness: 0.12 }), 'carbon', 0.03, 0.5, new THREE.Color(0.55, 0.55, 0.58));
  // Floor and diffuser: near-black carbon; the lighter matte read like asphalt and the floor looked see-through.
  const floorCarbon = triplanar(new THREE.MeshPhysicalMaterial({ color: 0x4a4b50, roughness: 0.6, metalness: 0.05 }), 'carbon', 0.03, 0.4, new THREE.Color(0.5, 0.5, 0.52));
  const carbonMatte = triplanar(new THREE.MeshPhysicalMaterial({ color: 0xcfcfcf, roughness: 0.75, metalness: 0.05 }), 'carbon', 0.03, 0.4, new THREE.Color(0.5, 0.5, 0.52));
  return {
    floorCarbon,
    // Livery: deep graphite metallic with a coloured accent, unbranded.
    paint: livery(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.32, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.04 }), art),
    liveryArt: art,
    /** The livery shown (or being loaded); null while still graphite. */
    livery: l,
    plainPaint: new THREE.MeshPhysicalMaterial({ color: 0x17191d, roughness: 0.38, metalness: 0.55, clearcoat: 1, clearcoatRoughness: 0.06 }),
    accent: new THREE.MeshPhysicalMaterial({ color: trim.accent, roughness: 0.3, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 }),
    white: new THREE.MeshPhysicalMaterial({ color: 0xe9ebec, roughness: 0.3, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06 }),
    carbon,
    carbonMatte,
    inlet: new THREE.MeshStandardMaterial({ color: 0x030304, roughness: 0.95 }),
    interior: new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.85 }),
    padding: triplanar(new THREE.MeshPhysicalMaterial({ color: 0x2a3340, roughness: 0.9 }), 'suede', 0.12, 0.8),
    suede: triplanar(new THREE.MeshPhysicalMaterial({ color: 0x9a9a9a, roughness: 0.95 }), 'suede', 0.06, 0.9),
    glove: triplanar(new THREE.MeshPhysicalMaterial({ color: 0xd8dadc, roughness: 0.9, sheen: 0.5, sheenRoughness: 0.8, sheenColor: new THREE.Color(0xffffff) }), 'glove', 0.08, 0.7),
    gloveGrip: new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.8 }),
    // Driver suit body (torso, legs): quilted aramid scanned by fal, tinted to the suit's graphite.
    suitBody: triplanar(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.92, sheen: 0.15, sheenRoughness: 0.8, sheenColor: new THREE.Color(0x334455) }), 'suitQuilt', 0.045, 1.0, new THREE.Color('#2b3542')), // sRGB, matches the sleeve base under the light quilt albedo
    quiltNormal: repeatTex('suitQuilt_normal', 6, 3),
    knitNormal: repeatTex('suitKnit_normal', 8, 1),
    // Fine aramid twill and rib knit (fal Patina) for the swept sleeves and legs: u round (0..1), v along in tiles.
    twillNormal: repeatTex('suitTwill_normal', 5, 1),
    ribNormal: repeatTex('suitRib_normal', 10, 1),
    suit: triplanar(new THREE.MeshPhysicalMaterial({ color: 0x8fa1b6, roughness: 0.9, sheen: 0.4, sheenRoughness: 0.8, sheenColor: new THREE.Color(0x8899aa) }), 'suit', 0.05, 0.8),
    sidewall: new THREE.MeshStandardMaterial({ color: 0x1d1d1f, roughness: 0.75 }),
    band: new THREE.MeshStandardMaterial({ color: 0xd9c13a, roughness: 0.6 }),
    rim: new THREE.MeshPhysicalMaterial({ color: 0x0a0b0d, roughness: 0.2, metalness: 0.5, clearcoat: 1, clearcoatRoughness: 0.05 }),
    nut: new THREE.MeshStandardMaterial({ color: trim.glow, roughness: 0.3, metalness: 0.2, emissive: trim.glow, emissiveIntensity: 0.6 }),
    nutMetal: new THREE.MeshStandardMaterial({ color: 0x2b2d31, roughness: 0.3, metalness: 1 }),
    disc: new THREE.MeshStandardMaterial({ color: 0x2a2523, roughness: 0.7, emissive: 0xff3a05, emissiveIntensity: 0 }),
    titanium: new THREE.MeshStandardMaterial({ color: 0x8c9096, roughness: 0.3, metalness: 1 }),
    helmet: new THREE.MeshPhysicalMaterial({ color: 0xf2f2ef, roughness: 0.18, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03 }),
    helmetAccent: new THREE.MeshPhysicalMaterial({ color: trim.accent, roughness: 0.2, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.03 }),
    visor: new THREE.MeshPhysicalMaterial({ color: 0x0b0a10, roughness: 0.03, metalness: 0.9, clearcoat: 1, iridescence: 0.8, iridescenceIOR: 1.6 }),
    mirror: new THREE.MeshStandardMaterial({ color: 0xb8c0c8, roughness: 0.02, metalness: 1 }),
    plastic: new THREE.MeshStandardMaterial({ color: 0x101113, roughness: 0.55 }),
    aluminium: new THREE.MeshStandardMaterial({ color: 0xa8acb2, roughness: 0.35, metalness: 1 }),
    rainLight: new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff1a1a, emissiveIntensity: 0 }),
  };
}

export type CarMaterials = ReturnType<typeof createMaterials>;

/** Repaints a built car: trim and glow at once, the art once its image is in (never a blank body meanwhile). */
export function applyLivery(m: CarMaterials, l: Livery): void {
  if (m.livery === l) return;
  m.livery = l;
  m.accent.color.set(l.accent);
  m.helmetAccent.color.set(l.accent);
  m.nut.color.set(l.glow);
  m.nut.emissive.set(l.glow);
  liveryArt(l, (art) => {
    if (m.livery !== l) return art.dispose(); // repainted again while this loaded
    m.liveryArt.value.dispose();
    m.liveryArt.value = art;
  });
}
