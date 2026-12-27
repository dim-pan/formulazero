// The sea: a flat plane that reflects the sky, its ripples from two scrolling layers of one small wave map.
import * as THREE from 'three';

function waveMap(): THREE.DataTexture {
  const S = 256, h = new Float32Array(S * S), waves: [number, number, number, number][] = [];
  for (let k = 0; k < 26; k++) { const a = k * 2.4, f = 2 + (k * 1.9) % 22; waves.push([Math.round(Math.cos(a) * f), Math.round(Math.sin(a) * f), k * 1.3, 1 / (2 + f)]); }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let v = 0; for (const [p, q, f, a] of waves) v += Math.sin(((p * x + q * y) / S) * Math.PI * 2 + f) * a; h[y * S + x] = v; }
  const d = new Uint8Array(S * S * 4), at = (x: number, y: number) => h[((y + S) % S) * S + ((x + S) % S)];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const o = (y * S + x) * 4; d[o] = 128 + (at(x - 1, y) - at(x + 1, y)) * 210; d[o + 1] = 128 + (at(x, y - 1) - at(x, y + 1)) * 210; d[o + 2] = 255; d[o + 3] = 255; }
  const t = new THREE.DataTexture(d, S, S); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}

export function createSea(level: number): { mesh: THREE.Mesh; update(t: number): void } {
  const time = { value: 0 }, waves = { value: waveMap() };
  const mat = new THREE.MeshStandardMaterial({ color: 0x06222e, roughness: 0.14, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = time; sh.uniforms.uWaves = waves;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSea;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSea = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vSea; uniform float uTime; uniform sampler2D uWaves;')
      .replace('#include <normal_fragment_maps>', `
        vec2 w = (texture2D(uWaves, vSea.xz / 9.0 + uTime * vec2(0.012, 0.02)).xy + texture2D(uWaves, vSea.zx / 23.0 - uTime * vec2(0.009, 0.006)).xy + texture2D(uWaves, vSea.xz / 71.0 + uTime * 0.004).xy - 1.5) * 0.42;
        float far = length(vSea - cameraPosition);
        w *= 1.0 / (1.0 + far / 260.0);
        normal = normalize((viewMatrix * vec4(w.x, 1.0, w.y, 0.0)).xyz);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness + 0.16 * smoothstep(80.0, 900.0, length(vSea - cameraPosition));');
  };
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000), mat);
  mesh.rotation.x = -Math.PI / 2; mesh.position.y = level; mesh.receiveShadow = true; mesh.name = 'sea';
  return { mesh, update: (t) => { time.value = t; } };
}
