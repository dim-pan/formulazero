// Racing-glove and gauntlet detail painted in the shader from bind-pose position (the hand model has no
// design UVs): white gloves with stitched seams, a printed maker's mark and sponsor lettering. Hand frame: +x is the back of the right hand (the left
// hand is mirrored), y runs from the wrist (+0.078) to the fingertips (-0.134), metres.
import * as THREE from 'three';

/** Canvas art: the glove maker's mark for the back of the hand, and the lettering round the cuff. */
function art(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
let handArt: THREE.CanvasTexture | null = null, cuffArt: THREE.CanvasTexture | null = null;
const getHandArt = () => (handArt ??= art(512, 256, (g) => {
  // Maker's mark: chevron emblem over the @builtbydimi wordmark, as on the trackside boards.
  g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.beginPath(); g.moveTo(206, 70); g.lineTo(256, 112); g.lineTo(306, 70); g.lineTo(306, 96); g.lineTo(256, 138); g.lineTo(206, 96); g.closePath(); g.fill();
  g.font = '700 50px Arial, sans-serif'; g.fillText('@builtbydimi', 256, 190, 470);
}));
const getCuffArt = () => (cuffArt ??= art(1024, 256, (g) => {
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const x of [256, 768]) {
    g.fillStyle = '#d7261e'; g.font = 'italic 900 70px Arial Black, Arial, sans-serif'; g.fillText('@builtbydimi', x, 120, 480);
  }
}));

const COLOURS = `
  const vec3 gdWhite = vec3(1.0);
  const vec3 gdGraphite = vec3(0.045, 0.055, 0.065);
  float gdBand(float v, float a, float b) { float e = 0.0018; return smoothstep(a - e, a + e, v) * (1.0 - smoothstep(b - e, b + e, v)); }
`;

const GAUNTLET_LOCAL = 0.085 / 1.1; // gauntlet length in the wrist joint's units (the joint is scaled 1.1)

const HAND = `
  uniform sampler2D gdArt;
  float gdStitch(float v, float at, float along) { // dashed seam line at v = at
    return (1.0 - smoothstep(0.0006, 0.0012, abs(v - at))) * step(0.5, fract(along * 700.0));
  }
  vec3 gloveDesign(vec3 p, float side) {
    float d = p.x * side, y = p.y, z = p.z * side;
    float back = smoothstep(0.002, 0.008, d);
    float palm = 1.0 - smoothstep(-0.012, -0.004, d);
    vec3 c = gdWhite;
    // Stitched seams: round the back-of-hand panel, across the knuckles, down the back of each finger.
    float seams = back * max(max(gdStitch(y, -0.022, z), gdStitch(y, 0.044, z)), gdStitch(y, -0.046, z));
    float finger = smoothstep(0.86, 0.94, abs(fract((z + 0.05) / 0.0195) - 0.5) * 2.0);
    seams = max(seams, back * finger * (1.0 - smoothstep(-0.05, -0.044, y)) * step(0.5, fract(y * 700.0)));
    seams = max(seams, gdStitch(y, 0.056, z + d)); // wrist seam all round
    c *= 1.0 - 0.45 * seams;
    // Maker's mark printed in graphite across the back of the hand.
    vec2 au = vec2((z + 0.045) / 0.09, (y + 0.018) / 0.05);
    if (side > 0.0) au.x = 1.0 - au.x; // the left hand is a mirrored model: unmirror the print on the right
    if (au.x > 0.0 && au.x < 1.0 && au.y > 0.0 && au.y < 1.0) c = mix(c, gdGraphite, back * texture2D(gdArt, au).a);
    // Palm and finger insides: a pale silicone grip print.
    float dots = 1.0 - step(0.33, length(fract(vec2(y, z) * 260.0) - 0.5));
    c *= 1.0 - palm * dots * 0.22;
    return c;
  }
`;

const CUFF = `
  uniform sampler2D gdArt;
  vec3 gauntletDesign(vec3 p) {
    float t = p.z / ${GAUNTLET_LOCAL.toFixed(4)}; // 0 at the wrist joint .. 1 at the open end
    float a = atan(p.x, p.y);
    vec3 c = gdWhite;
    // Seams: one where the cuff meets the glove, one under the rolled top edge.
    float seam = (1.0 - smoothstep(0.012, 0.03, abs(t - 0.28))) + (1.0 - smoothstep(0.012, 0.03, abs(t - 0.9)));
    c *= 1.0 - 0.4 * min(seam, 1.0) * step(0.5, fract(a * 24.0));
    // Sponsor lettering round the cuff.
    vec2 au = vec2(0.5 - a / 6.2832, (0.8 - t) / 0.42); // reads upright from the driver's seat
    if (au.y > 0.0 && au.y < 1.0) { vec4 g = texture2D(gdArt, au); c = mix(c, g.rgb, g.a); }
    return c;
  }
`;

/** Clone of the triplanar glove material with the design multiplied into its albedo. */
function designed(base: THREE.Material, key: string, fn: string, call: string, artTex: THREE.Texture): THREE.Material {
  const mat = base.clone() as THREE.MeshPhysicalMaterial;
  mat.sheen = 0.35; // soft fabric sheen, a little below the plain glove's
  const prev = base.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev.call(base, sh, r);
    sh.uniforms.gdArt = { value: artTex };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${COLOURS}\n${fn}`)
      .replace('diffuseColor.rgb *= tpSample(tpAlbedo).rgb * tpTint;', `diffuseColor.rgb *= tpSample(tpAlbedo).rgb * tpTint;\ndiffuseColor.rgb *= ${call};`);
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

export const gloveMaterial = (base: THREE.Material, side: number) =>
  designed(base, `glove-design-${side}`, HAND, `gloveDesign(vTpPos, ${side.toFixed(1)})`, getHandArt());

export const gauntletMaterial = (base: THREE.Material) =>
  designed(base, 'gauntlet-design', CUFF, 'gauntletDesign(vTpPos)', getCuffArt());
