// Facade atlas and the material for stands and buildings: weathered render, framed windows with reflective
// glass, rain streaks, splash grime at the base. Glass is masked in the atlas alpha; one draw call as before.
import * as THREE from 'three';

let seed = 3;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

/** Streaks running down from (x, y) on both canvases: soft dirt in colour, nothing in the mask. */
function streaks(g: CanvasRenderingContext2D, x0: number, x1: number, y: number, len: number, n: number) {
  for (let k = 0; k < n; k++) {
    const x = x0 + rand() * (x1 - x0), l = len * (0.4 + rand() * 0.6), w = 1 + rand() * 4;
    const gr = g.createLinearGradient(0, y, 0, y + l);
    gr.addColorStop(0, `rgba(70,66,60,${0.12 + rand() * 0.14})`);
    gr.addColorStop(1, 'rgba(70,66,60,0)');
    g.fillStyle = gr;
    g.fillRect(x, y, w, l);
  }
}

/** Fine render texture: speckle and soft blotches on white. */
function render(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  g.fillStyle = '#f4f2ee'; g.fillRect(x, y, w, h);
  for (let k = 0; k < 40; k++) {
    const r = 10 + rand() * 60;
    g.fillStyle = `rgba(${rand() < 0.5 ? '120,115,105' : '255,255,250'},${0.03 + rand() * 0.04})`;
    g.beginPath(); g.arc(x + rand() * w, y + rand() * h, r, 0, 7); g.fill();
  }
  for (let k = 0; k < 2500; k++) {
    const v = rand() < 0.5 ? 200 : 255;
    g.fillStyle = `rgba(${v},${v},${v - 6},0.25)`; g.fillRect(x + rand() * w, y + rand() * h, 1, 1);
  }
  // Floor slab line at the top of each storey tile, and a faint one at the bottom.
  g.fillStyle = 'rgba(90,86,80,0.22)'; g.fillRect(x, y, w, 5);
  g.fillStyle = 'rgba(90,86,80,0.12)'; g.fillRect(x, y + h - 3, w, 3);
}

/**
 * 2x2 atlas, 512 px cells: plain render, punched window, garage door, glass curtain wall.
 * RGB is the albedo (multiplied by the vertex colour), alpha is 1 on walls and 0 on glass.
 */
export function facadeAtlas(renderer: THREE.WebGLRenderer): THREE.Texture {
  const S = 1024, H = S / 2;
  const c = document.createElement('canvas'), m = document.createElement('canvas');
  c.width = c.height = m.width = m.height = S;
  const g = c.getContext('2d', { willReadFrequently: true })!, gm = m.getContext('2d', { willReadFrequently: true })!;
  gm.fillStyle = '#fff'; gm.fillRect(0, 0, S, S);
  seed = 3;
  // Plain (top-left).
  render(g, 0, 0, H, H);
  streaks(g, 20, H - 20, 6, 160, 10);
  // Window (top-right): reveal, frame, two-pane glass, sill with rain streaks below its ends.
  render(g, H, 0, H, H);
  const wx = H + 104, wy = 120, ww = H - 208, wh = H - 250;
  g.fillStyle = '#8f8c86'; g.fillRect(wx - 10, wy - 10, ww + 20, wh + 20); // reveal in shadow
  g.fillStyle = '#b9b7b2'; g.fillRect(wx - 10, wy + wh - 4, ww + 20, 14); // lit bottom reveal
  g.fillStyle = '#4a4e53'; g.fillRect(wx, wy, ww, wh); // frame
  const pane = (x: number, y: number, w: number, h: number) => {
    g.fillStyle = '#30363c'; g.fillRect(x, y, w, h);
    gm.fillStyle = '#000'; gm.fillRect(x, y, w, h);
  };
  pane(wx + 12, wy + 12, ww / 2 - 18, wh - 24);
  pane(wx + ww / 2 + 6, wy + 12, ww / 2 - 18, wh - 24);
  g.fillStyle = '#dedcd6'; g.fillRect(wx - 22, wy + wh + 10, ww + 44, 14); // sill
  g.fillStyle = 'rgba(60,56,50,0.35)'; g.fillRect(wx - 22, wy + wh + 24, ww + 44, 4); // its shadow
  streaks(g, wx - 20, wx + 10, wy + wh + 28, 150, 5);
  streaks(g, wx + ww - 10, wx + ww + 20, wy + wh + 28, 150, 5);
  // Garage door (bottom-left): steel frame, ribbed shutter, grime rising from the floor.
  render(g, 0, H, H, H);
  g.fillStyle = '#5b6067'; g.fillRect(24, H + 70, H - 48, H - 70);
  for (let y = H + 84; y < S; y += 14) { g.fillStyle = '#6c727a'; g.fillRect(32, y, H - 64, 6); g.fillStyle = '#4b5056'; g.fillRect(32, y + 6, H - 64, 2); }
  const gg = g.createLinearGradient(0, S - 90, 0, S);
  gg.addColorStop(0, 'rgba(50,46,40,0)'); gg.addColorStop(1, 'rgba(50,46,40,0.45)');
  g.fillStyle = gg; g.fillRect(24, S - 90, H - 48, 90);
  // Curtain wall (bottom-right): aluminium mullions and transoms, glass between.
  g.fillStyle = '#9aa1a8'; g.fillRect(H, H, H, H);
  for (let x = H; x < S; x += 128) for (let y = H; y < S; y += 256) {
    pane(x + 6, y + 6, 116, 244);
  }
  g.fillStyle = '#b8bec4';
  for (let x = H; x <= S; x += 128) g.fillRect(x - 3, H, 6, H);
  for (let y = H; y <= S; y += 256) g.fillRect(H, y - 4, H, 8);

  // Pack colour and mask into one RGBA texture (canvas alpha would be premultiplied away).
  const col = g.getImageData(0, 0, S, S).data, mask = gm.getImageData(0, 0, S, S).data;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    const src = y * S * 4, dst = (S - 1 - y) * S * 4; // flip: canvas row 0 is v = 1
    for (let x = 0; x < S * 4; x += 4) {
      data[dst + x] = col[src + x]; data[dst + x + 1] = col[src + x + 1]; data[dst + x + 2] = col[src + x + 2];
      data[dst + x + 3] = mask[src + x];
    }
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  tex.needsUpdate = true;
  return tex;
}

/** Stands and buildings: vertex-coloured atlas, glass from the alpha mask, grime by height above the ground. */
export function facadeMaterial(atlas: THREE.Texture): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: atlas, roughness: 0.85, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aLift;\nvarying float vLift;\nvarying vec3 vFacWorld;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvLift = aLift;\nvFacWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vLift; varying vec3 vFacWorld;
        float facHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float facNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(facHash(i), facHash(i + vec2(1, 0)), u.x), mix(facHash(i + vec2(0, 1)), facHash(i + vec2(1, 1)), u.x), u.y);
        }`)
      .replace('#include <map_fragment>', `
        vec4 facTex = texture2D(map, vMapUv);
        float facGlass = 1.0 - facTex.a;
        float facAlong = vFacWorld.x + vFacWorld.z; // runs along any wall that is not diagonal to both axes
        // Walls: large stains, vertical weathering streaks and splash grime near the ground.
        float stain = facNoise(vFacWorld.xz * 0.08 + vFacWorld.y * 0.05);
        float streak = facNoise(vec2(facAlong * 1.7, vFacWorld.y * 0.12)) * (0.6 + 0.8 * facNoise(vec2(facAlong * 0.4, 3.0)));
        float splash = 1.0 - smoothstep(0.0, 1.4, vLift);
        float plinth = 1.0 - step(0.45, vLift); // darker concrete base course
        vec3 wall = facTex.rgb * mix(0.8, 1.05, stain) * (1.0 - 0.2 * smoothstep(0.5, 0.9, streak)) * (1.0 - 0.22 * splash) * (1.0 - 0.3 * plinth);
        // Glass: dark interiors that vary smoothly from window to window.
        float room = facNoise(vec2(facAlong * 0.35, vFacWorld.y * 0.3));
        vec3 inside = facTex.rgb * mix(0.4, 1.0, room);
        diffuseColor.rgb *= mix(wall, inside, facGlass);
        float facRough = mix(clamp(0.82 + 0.12 * (stain - 0.5) + 0.1 * splash, 0.6, 1.0), 0.06, facGlass);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = facRough;')
      // Each pane sits a fraction of a degree off true, so neighbours reflect slightly different sky.
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec2 paneId = floor(vec2(facAlong * 0.8, vFacWorld.y * 0.35));
        vec3 tilt = vec3(facHash(paneId) - 0.5, facHash(paneId + 3.1) - 0.5, 0.0) * 0.05;
        normal = normalize(normal + tilt * facGlass);`)
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = 0.0;')
      // Coated glass reflects far more than bare glass's 4%: lift its F0 so it mirrors the sky.
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor = mix(material.specularColor, vec3(0.3), facGlass);\nmaterial.specularColorBlended = mix(material.specularColorBlended, vec3(0.3), facGlass);');
  };
  mat.customProgramCacheKey = () => 'facade-v3';
  return mat;
}
