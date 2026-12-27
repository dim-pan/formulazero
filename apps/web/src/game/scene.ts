import * as THREE from 'three';
import { RetryTextureLoader } from './assets';
import { createAtmosphere, type Atmosphere } from './atmosphere';
import { checkGpu, graphics, pickStartTier } from './graphics';

export interface World {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  atmosphere: Atmosphere;
}

// Reversed-Z makes three call updateProjectionMatrix on every camera; the atmosphere precompute uses bare ones.
const camProto = THREE.Camera.prototype as THREE.Camera & { updateProjectionMatrix?: () => void };
if (!camProto.updateProjectionMatrix) camProto.updateProjectionMatrix = () => {};

export function createWorld(canvas: HTMLCanvasElement, camera: THREE.PerspectiveCamera, opts: { testPad?: boolean; phone?: boolean } = {}): World {
  // Reversed-Z needs EXT_clip_control; three falls back to the log depth buffer without it.
  const renderer = new THREE.WebGLRenderer({
    canvas, depth: false, logarithmicDepthBuffer: true, reversedDepthBuffer: true, powerPreference: 'high-performance',
  });
  checkGpu(renderer.getContext()); // before the atmosphere picks its antialiasing
  pickStartTier(!!opts.phone); // desktop auto graphics: starting tier from the GPU
  // Desktops cap at 2x; phones render at their native density (up to 3x) and step down if the frame rate drops.
  renderer.setPixelRatio(graphics.scale ?? Math.min(window.devicePixelRatio, opts.phone ? 3 : 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  // Radiance is physical; exposure and AgX tone mapping happen in the post chain.
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.toneMappingExposure = 6.5; // with Neutral tone mapping, matched to onboard footage
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const atmosphere = createAtmosphere(renderer, scene, camera);
  if (opts.testPad ?? true) scene.add(createPad(renderer), createCones());
  return { renderer, scene, atmosphere };
}

// A 5 km x 1.5 km asphalt test pad with painted grid lines so speed reads clearly.
function createPad(renderer: THREE.WebGLRenderer): THREE.Group {
  const group = new THREE.Group();
  const tile = 1.2; // metres covered by one texture repeat
  const tex = new RetryTextureLoader().load('/textures/asphalt.jpg');
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5000 / tile, 1500 / tile);
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0 });
  // Break up visible tiling by modulating with the same texture at a much larger scale.
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      vec3 macro = texture2D(map, vMapUv * 0.0137).rgb;
      diffuseColor.rgb *= mix(0.75, 1.25, smoothstep(0.15, 0.45, dot(macro, vec3(0.333))));`,
    );
  };
  const pad = new THREE.Mesh(new THREE.PlaneGeometry(5000, 1500), mat);
  pad.rotation.x = -Math.PI / 2;
  pad.position.set(2000, 0, 0);
  pad.receiveShadow = true;
  group.add(pad);

  // Painted grid, 20 m squares.
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(240,240,232,0.85)';
  g.fillRect(0, 0, size, 2);
  g.fillRect(0, 0, 2, size);
  const lines = new THREE.CanvasTexture(c);
  lines.colorSpace = THREE.SRGBColorSpace;
  lines.wrapS = lines.wrapT = THREE.RepeatWrapping;
  lines.repeat.set(5000 / 20, 1500 / 20);
  lines.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const paint = new THREE.Mesh(
    new THREE.PlaneGeometry(5000, 1500),
    new THREE.MeshStandardMaterial({ map: lines, transparent: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  paint.rotation.x = -Math.PI / 2;
  paint.position.set(2000, 0.002, 0);
  paint.receiveShadow = true;
  group.add(paint);
  return group;
}

// Gates down the straight, a slalom and a skidpad circle.
function createCones(): THREE.InstancedMesh {
  const points: [number, number][] = [];
  for (let x = 100; x <= 4400; x += 100) points.push([x, 9], [x, -9]);
  for (let i = 0; i < 16; i++) points.push([150 + i * 22, 45 + (i % 2 ? 5 : -5)]);
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    points.push([300 + Math.cos(a) * 50, -110 + Math.sin(a) * 50]);
  }
  const geo = new THREE.ConeGeometry(0.18, 0.7, 14);
  geo.translate(0, 0.35, 0);
  const mat = new THREE.MeshStandardMaterial({ color: 0xff5a1f, roughness: 0.6 });
  const mesh = new THREE.InstancedMesh(geo, mat, points.length);
  const m = new THREE.Matrix4();
  points.forEach(([x, z], i) => mesh.setMatrixAt(i, m.makeTranslation(x, 0, z)));
  mesh.castShadow = true;
  return mesh;
}
